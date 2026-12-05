import { AsyncLocalStorage } from "node:async_hooks";
import { DatabaseSync } from "node:sqlite";
import { dbPath } from "../paths";
import { migrations } from "./migrations";

type Db = DatabaseSync;
const g = globalThis as unknown as { __prospectorDb?: Db; __prospectorMigrated?: number };

function migrate(db: Db) {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  const applied = new Set(
    (db.prepare("SELECT id FROM _migrations").all() as { id: number }[]).map((r) => r.id),
  );
  for (const m of migrations) {
    if (applied.has(m.id)) continue;
    db.exec("BEGIN");
    try {
      db.exec(m.sql);
      db.prepare("INSERT INTO _migrations (id, name) VALUES (?, ?)").run(m.id, m.name);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}

/** Conexión única por proceso. Las migraciones corren al abrir. */
export function db(): Db {
  if (!g.__prospectorDb) {
    const conn = new DatabaseSync(dbPath());
    conn.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    g.__prospectorDb = conn;
  }
  // También con la conexión ya abierta (recargas en desarrollo): aplica migraciones nuevas.
  if (g.__prospectorMigrated !== migrations.length) {
    migrate(g.__prospectorDb);
    g.__prospectorMigrated = migrations.length;
  }
  return g.__prospectorDb;
}

/** Cierra la conexión (para reemplazar el archivo de la base); la siguiente llamada a db() la reabre y migra. */
export function closeDb() {
  g.__prospectorDb?.close();
  g.__prospectorDb = undefined;
  g.__prospectorMigrated = undefined;
}

// Transacciones asíncronas sobre una sola conexión: un candado en cadena de promesas
// hace que nunca se mezclen dos. Mientras una está abierta, las consultas de fuera
// esperan a que termine (las de dentro se reconocen por el contexto asíncrono).
const enTx = new AsyncLocalStorage<object>();
let cola: Promise<void> = Promise.resolve();
let abierta: Promise<void> | null = null;
let actual: object | null = null;

const dentro = () => actual !== null && enTx.getStore() === actual;

async function turno() {
  while (abierta && !dentro()) await abierta;
}

export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  // Anidada: corre dentro de la transacción que ya está abierta.
  if (dentro()) return fn();
  const previa = cola;
  let soltar!: () => void;
  const mia = new Promise<void>((r) => (soltar = r));
  cola = previa.then(() => mia);
  await previa;
  const token = {};
  abierta = mia;
  actual = token;
  try {
    return await enTx.run(token, async () => {
      const d = db();
      d.exec("BEGIN");
      try {
        const r = await fn();
        d.exec("COMMIT");
        return r;
      } catch (e) {
        d.exec("ROLLBACK");
        throw e;
      }
    });
  } finally {
    abierta = null;
    actual = null;
    soltar();
  }
}

// node:sqlite devuelve filas sin prototipo; React no las deja pasar a componentes de cliente.
// Se copian a objetos normales aquí para que ninguna pantalla tenga que acordarse.
export async function all<T>(sql: string, ...params: SqlParam[]): Promise<T[]> {
  await turno();
  return db().prepare(sql).all(...params).map((r) => ({ ...r })) as T[];
}
export async function get<T>(sql: string, ...params: SqlParam[]): Promise<T | undefined> {
  await turno();
  const r = db().prepare(sql).get(...params);
  return (r ? { ...r } : undefined) as T | undefined;
}
export async function run(sql: string, ...params: SqlParam[]): Promise<{ changes: number }> {
  await turno();
  const r = db().prepare(sql).run(...params);
  return { changes: Number(r.changes) };
}
/** INSERT que devuelve el id de la fila nueva. */
export async function insert(sql: string, ...params: SqlParam[]): Promise<number> {
  await turno();
  return Number(db().prepare(sql).run(...params).lastInsertRowid);
}
export type SqlParam = string | number | bigint | null | Uint8Array;

export async function audit(quien: string, que: string, detalle = ""): Promise<void> {
  await run("INSERT INTO audit_log (quien, que, detalle) VALUES (?, ?, ?)", quien, que, detalle);
}

export const json = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
