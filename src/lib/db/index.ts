import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, types, type PoolClient } from "pg";
import { migrations } from "./migrations";

/**
 * Base de datos: Postgres (DATABASE_URL). El SQL de la app se escribe con "?" como en SQLite;
 * aquí se traduce a $1, $2… Las funciones de SQLite que usa la app (datetime, json_extract,
 * json_each, group_concat…) existen en Postgres gracias a la primera migración.
 */

// COUNT(*) y SUM() devuelven bigint/numeric: como número, igual que antes.
types.setTypeParser(20, (v) => Number(v));
types.setTypeParser(1700, (v) => Number(v));
// Comparaciones y EXISTS devuelven boolean en Postgres; en SQLite eran 1/0 y así las espera la app.
types.setTypeParser(16, (v) => (v === "t" ? 1 : 0));

type Estado = { pool?: Pool; listo?: Promise<void>; migraciones?: number };
const g = globalThis as unknown as { __prospectorPg?: Estado };
const estado = (g.__prospectorPg ??= {});
const enTx = new AsyncLocalStorage<PoolClient>();

function pool(): Pool {
  if (!estado.pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("Falta DATABASE_URL (Postgres).");
    // Zona para datetime(..., 'localtime') de las funciones de compatibilidad: va en el arranque de cada conexión.
    const zona = (process.env.TZ_APP ?? "America/Mexico_City").replace(/[^\w/+-]/g, "");
    estado.pool = new Pool({ connectionString: url, max: Number(process.env.DB_POOL ?? 10), options: `-c app.zona=${zona}` });
    // Una conexión inactiva que se cae no debe tumbar el proceso; la siguiente consulta abre otra.
    estado.pool.on("error", (e) => console.error("Postgres:", e.message));
  }
  return estado.pool;
}

async function migrar() {
  const c = await pool().connect();
  try {
    // Un solo proceso migra a la vez (por si hay más de una réplica).
    await c.query("SELECT pg_advisory_lock(424242)");
    await c.query(`CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const hechas = new Set((await c.query<{ id: number }>("SELECT id FROM _migrations")).rows.map((r) => r.id));
    for (const m of migrations) {
      if (hechas.has(m.id)) continue;
      await c.query("BEGIN");
      try {
        await c.query(m.sql);
        await c.query("INSERT INTO _migrations (id, name) VALUES ($1, $2)", [m.id, m.name]);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      }
    }
  } finally {
    await c.query("SELECT pg_advisory_unlock(424242)").catch(() => {});
    c.release();
  }
}

function listo(): Promise<void> {
  // También tras una recarga en desarrollo con migraciones nuevas (el estado vive en globalThis).
  if (!estado.listo || estado.migraciones !== migrations.length) {
    estado.migraciones = migrations.length;
    estado.listo = migrar().catch((e) => {
      estado.listo = undefined;
      throw e;
    });
  }
  return estado.listo;
}

/** Copia del SQL con el contenido de comillas y comentarios tapado, para buscar palabras clave sin tocar textos. */
function tapar(sql: string): string {
  let out = "";
  let comilla: string | null = null;
  let comentario = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (comentario) {
      if (ch === "\n") comentario = false;
      out += ch === "\n" ? ch : " ";
    } else if (comilla) {
      if (ch === comilla) {
        comilla = null;
        out += ch;
      } else out += " ";
    } else if (ch === "'" || ch === '"') {
      comilla = ch;
      out += ch;
    } else if (ch === "-" && sql[i + 1] === "-") {
      comentario = true;
      out += " ";
    } else out += ch;
  }
  return out;
}

const insertar = (s: string, en: number, txt: string) => s.slice(0, en) + txt + s.slice(en);
const FIN_ORDEN = /^(LIMIT|OFFSET|FETCH|UNION|EXCEPT|INTERSECT|FOR|RETURNING)\b/i;

/**
 * SQLite pone los NULL primero en orden ascendente y al final en descendente; Postgres al revés.
 * Se agrega NULLS FIRST/LAST a cada término de cada ORDER BY para que el orden no cambie.
 */
function nullsComoSqlite(sql: string): string {
  const posiciones = [...tapar(sql).matchAll(/\bORDER\s+BY\b/gi)].map((m) => m.index + m[0].length);
  for (const ini of posiciones.reverse()) {
    const t = tapar(sql);
    const terminos: [number, number][] = [];
    let desde = ini;
    let prof = 0;
    let i = ini;
    for (; i < t.length; i++) {
      const ch = t[i];
      if (ch === "(") prof++;
      else if (ch === ")") {
        if (prof === 0) break;
        prof--;
      } else if (prof === 0 && ch === ",") {
        terminos.push([desde, i]);
        desde = i + 1;
      } else if (prof === 0 && ch === ";") break;
      else if (prof === 0 && /\s/.test(t[i - 1]) && FIN_ORDEN.test(t.slice(i, i + 12))) break;
    }
    terminos.push([desde, i]);
    for (const [a, b] of terminos.reverse()) {
      const termino = t.slice(a, b);
      if (!termino.trim() || /\bNULLS\s+(FIRST|LAST)\s*$/i.test(termino)) continue;
      const fin = a + termino.trimEnd().length;
      sql = insertar(sql, fin, /\bDESC\s*$/i.test(termino) ? " NULLS LAST" : " NULLS FIRST");
    }
  }
  return sql;
}

const traducidas = new Map<string, string>();

/**
 * SQL de SQLite → Postgres: "?" → "$n" fuera de comillas; LIKE → ILIKE (en SQLite no distingue
 * mayúsculas); INSERT OR IGNORE → ON CONFLICT DO NOTHING; NULLS FIRST/LAST como en SQLite.
 */
export function aPostgres(sql: string): string {
  const hecha = traducidas.get(sql);
  if (hecha) return hecha;
  const t = tapar(sql);
  let out = "";
  let n = 0;
  for (let i = 0; i < sql.length; i++) {
    if (t[i] === "?") out += `$${++n}`;
    else if (/^LIKE\b/i.test(t.slice(i, i + 5)) && !/\w/.test(t[i - 1] ?? "")) out += "I" + sql[i];
    else out += sql[i];
  }
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(out)) {
    out = out.replace(/^(\s*)INSERT\s+OR\s+IGNORE\s+INTO/i, "$1INSERT INTO");
    const r = /\bRETURNING\b/i.exec(tapar(out));
    out = r ? insertar(out, r.index, "ON CONFLICT DO NOTHING ") : `${out.trimEnd().replace(/;$/, "")} ON CONFLICT DO NOTHING`;
  }
  out = nullsComoSqlite(out);
  if (traducidas.size < 5000) traducidas.set(sql, out);
  return out;
}

export type SqlParam = string | number | bigint | boolean | null | Uint8Array;
const conv = (p: SqlParam) => (typeof p === "bigint" ? p.toString() : p instanceof Uint8Array && !Buffer.isBuffer(p) ? Buffer.from(p) : p);

async function q(sql: string, params: SqlParam[]) {
  await listo();
  const c = enTx.getStore() ?? pool();
  try {
    return await c.query(aPostgres(sql), params.map(conv));
  } catch (e) {
    (e as Error).message = `${(e as Error).message}\nSQL: ${sql.replace(/\s+/g, " ").slice(0, 300)}`;
    throw e;
  }
}

export async function all<T>(sql: string, ...params: SqlParam[]): Promise<T[]> {
  return (await q(sql, params)).rows as T[];
}
export async function get<T>(sql: string, ...params: SqlParam[]): Promise<T | undefined> {
  return (await q(sql, params)).rows[0] as T | undefined;
}
export async function run(sql: string, ...params: SqlParam[]): Promise<{ changes: number }> {
  return { changes: (await q(sql, params)).rowCount ?? 0 };
}
/** INSERT que devuelve el id nuevo (0 si un INSERT OR IGNORE no insertó nada). */
export async function insert(sql: string, ...params: SqlParam[]): Promise<number> {
  const r = await q(`${sql.trimEnd().replace(/;$/, "")} RETURNING id`, params);
  return Number(r.rows[0]?.id ?? 0);
}

/** Transacción: todo lo que corra dentro (aunque sea en otras funciones) usa la misma conexión. */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  if (enTx.getStore()) return fn();
  await listo();
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const r = await enTx.run(c, fn);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Cliente para @auth/pg-adapter: el mismo pool, con las migraciones ya aplicadas. Su SQL va tal cual (sin traducir). */
export const pgAuth = {
  async query(sql: string, params?: unknown[]) {
    await listo();
    return pool().query(sql, params);
  },
} as unknown as Pool;

export async function cerrarDb() {
  await estado.pool?.end();
  estado.pool = undefined;
  estado.listo = undefined;
}

/** Quién hace algo: una persona o agente (id de users + correo) o un texto ("owner", "asistente", un correo). */
export type Quien = string | { id: number; correo: string };

export async function audit(quien: Quien, que: string, detalle = "") {
  const [texto, id] = typeof quien === "string" ? [quien, null] : [quien.correo, quien.id];
  await run("INSERT INTO audit_log (quien, que, detalle, usuario_id) VALUES (?, ?, ?, ?)", texto, que, detalle, id);
}

export const json = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
