/**
 * Pasa los datos de Prosp de SQLite a Postgres.
 *   DATABASE_URL=postgres://… npm run migrar-a-postgres -- [ruta/a/prospector.db] [--forzar]
 * Sin ruta usa PROSPECTOR_HOME/prospector.db (o ~/.prospector/prospector.db).
 *
 * 1. Copia cada tabla conservando los ids (en orden de llaves foráneas) y ajusta los contadores de id.
 * 2. Compara los conteos de cada tabla; si alguno no cuadra, no guarda nada.
 * 3. Importa de la carpeta de datos (la del archivo SQLite): perfil, ajustes, marca, logos,
 *    brochures/<id>/ y lotes/<id>/.
 * 4. Con APP_SECRET, copia los secretos locales (llavero o archivo cifrado) a la base cifrada.
 *
 * Si la base de destino ya tiene proyectos, se niega a menos que se pase --forzar (borra lo que haya).
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Client } from "pg";
import { dbPath } from "../src/lib/paths";

type Fila = Record<string, unknown>;
const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

/** Orden en que se pueden insertar las tablas sin romper llaves foráneas (padres primero). */
function ordenPorLlaves(tablas: string[], deps: Map<string, Set<string>>): string[] {
  const out: string[] = [];
  const visitando = new Set<string>();
  const hecho = new Set<string>();
  const visitar = (t: string) => {
    if (hecho.has(t)) return;
    if (visitando.has(t)) throw new Error(`Ciclo de llaves foráneas en ${t}.`);
    visitando.add(t);
    for (const p of deps.get(t) ?? []) if (p !== t && tablas.includes(p)) visitar(p);
    visitando.delete(t);
    hecho.add(t);
    out.push(t);
  };
  for (const t of [...tablas].sort()) visitar(t);
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const forzar = args.includes("--forzar");
  const rutaArg = args.find((a) => !a.startsWith("--"));
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Falta DATABASE_URL (la base Postgres de destino).");

  const archivo = path.resolve(rutaArg ?? dbPath());
  if (!fs.existsSync(archivo)) throw new Error(`No existe ${archivo}.`);
  // La carpeta de datos es la del archivo: de ahí salen perfil.json, marca/, brochures/…
  process.env.PROSPECTOR_HOME = path.dirname(archivo);

  // La capa de datos de la app (con las migraciones de Postgres) se carga después de fijar la carpeta.
  const db = await import("../src/lib/db");
  await db.get("SELECT 1"); // aplica las migraciones si la base está vacía

  const src = new DatabaseSync(archivo, { readOnly: true });
  const pg = new Client({ connectionString: url });
  await pg.connect();
  try {
    const tablasPg = (await pg.query<{ t: string }>(
      "SELECT table_name t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND table_name <> '_migrations'",
    )).rows.map((r) => r.t);
    const tablasSqlite = (src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_migrations'").all() as { name: string }[]).map((r) => r.name);

    const soloSqlite = tablasSqlite.filter((t) => !tablasPg.includes(t));
    if (soloSqlite.length) throw new Error(`Tablas que no existen en Postgres: ${soloSqlite.join(", ")}.`);

    const yaHay = Number((await pg.query<{ n: string }>("SELECT COUNT(*) n FROM projects")).rows[0].n);
    if (yaHay > 0 && !forzar) throw new Error(`La base de destino ya tiene ${yaHay} proyecto(s). Usa --forzar para borrarla y copiar de nuevo.`);

    const deps = new Map<string, Set<string>>();
    for (const r of (await pg.query<{ hija: string; padre: string }>(`
      SELECT tc.table_name hija, ccu.table_name padre
      FROM information_schema.table_constraints tc
      JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = current_schema()`)).rows) {
      if (!deps.has(r.hija)) deps.set(r.hija, new Set());
      deps.get(r.hija)!.add(r.padre);
    }
    const orden = ordenPorLlaves(tablasPg, deps);

    const columnasPg = new Map<string, Map<string, string>>();
    for (const r of (await pg.query<{ t: string; c: string; tipo: string }>(
      "SELECT table_name t, column_name c, data_type tipo FROM information_schema.columns WHERE table_schema = current_schema()",
    )).rows) {
      if (!columnasPg.has(r.t)) columnasPg.set(r.t, new Map());
      columnasPg.get(r.t)!.set(r.c, r.tipo);
    }
    const conId = new Set([...columnasPg].filter(([, cols]) => cols.has("id")).map(([t]) => t));

    const conteos: { tabla: string; sqlite: number; postgres: number }[] = [];
    await pg.query("BEGIN");
    try {
      if (yaHay > 0 || forzar) await pg.query(`TRUNCATE ${tablasPg.map(q).join(", ")} RESTART IDENTITY CASCADE`);

      for (const t of orden) {
        if (!tablasSqlite.includes(t)) continue;
        const colsPg = columnasPg.get(t)!;
        const colsSqlite = (src.prepare(`SELECT name FROM pragma_table_info(?)`).all(t) as { name: string }[]).map((c) => c.name);
        const faltan = colsSqlite.filter((c) => !colsPg.has(c));
        if (faltan.length) throw new Error(`Columnas de ${t} que no existen en Postgres: ${faltan.join(", ")}.`);
        const cols = colsSqlite;
        const bytea = cols.map((c) => colsPg.get(c) === "bytea");
        const filas = src.prepare(`SELECT ${cols.map(q).join(", ")} FROM ${q(t)}${conId.has(t) ? " ORDER BY id" : ""}`).all() as Fila[];
        // Lotes de filas por INSERT (Postgres acepta hasta 65 535 parámetros).
        const porLote = Math.max(1, Math.floor(30_000 / cols.length));
        for (let i = 0; i < filas.length; i += porLote) {
          const lote = filas.slice(i, i + porLote);
          const valores: unknown[] = [];
          const tuplas = lote.map((f) => {
            const ps = cols.map((c, k) => {
              const v = f[c];
              valores.push(v instanceof Uint8Array ? Buffer.from(v) : typeof v === "bigint" ? v.toString() : bytea[k] && typeof v === "string" ? Buffer.from(v) : v);
              return `$${valores.length}`;
            });
            return `(${ps.join(", ")})`;
          });
          try {
            await pg.query(`INSERT INTO ${q(t)} (${cols.map(q).join(", ")}) VALUES ${tuplas.join(", ")}`, valores);
          } catch (e) {
            throw new Error(`Al copiar ${t} (filas ${i + 1}–${i + lote.length}): ${(e as Error).message}`);
          }
        }
        if (conId.has(t)) {
          await pg.query(`SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) FROM ${q(t)}`, [t]);
        }
      }

      for (const t of [...tablasSqlite].sort()) {
        const a = Number((src.prepare(`SELECT COUNT(*) n FROM ${q(t)}`).get() as { n: number }).n);
        const b = Number((await pg.query<{ n: string }>(`SELECT COUNT(*) n FROM ${q(t)}`)).rows[0].n);
        conteos.push({ tabla: t, sqlite: a, postgres: b });
      }
      const mal = conteos.filter((c) => c.sqlite !== c.postgres);
      if (mal.length) throw new Error(`Los conteos no cuadran: ${mal.map((c) => `${c.tabla} ${c.sqlite} → ${c.postgres}`).join(", ")}.`);
      await pg.query("COMMIT");
    } catch (e) {
      await pg.query("ROLLBACK").catch(() => {});
      throw e;
    }

    console.log(`Origen: ${archivo}`);
    console.log("Tabla                  SQLite   Postgres");
    for (const c of conteos) console.log(`${c.tabla.padEnd(22)} ${String(c.sqlite).padStart(7)} ${String(c.postgres).padStart(10)}`);
    console.log("Conteos iguales en todas las tablas.");
  } finally {
    src.close();
    await pg.end();
  }

  // Archivos de la carpeta de datos → base (kv y archivos). Si la clave ya existe en la base, se respeta.
  const { kvGet } = await import("../src/lib/kv");
  const { importarArchivosViejos } = await import("../src/lib/archivos");
  const kvs: [string, string][] = [
    ["perfil", "perfil.json"],
    ["ajustes", "ajustes.json"],
    ["marca", "brochure.json"],
    ["marca:logo.svg", path.join("marca", "logo.svg")],
    ["marca:isotipo.svg", path.join("marca", "isotipo.svg")],
  ];
  for (const [clave, rel] of kvs) {
    const estaba = await db.get("SELECT 1 FROM kv WHERE key = ?", clave);
    const v = await kvGet(clave, rel);
    console.log(`kv ${clave}: ${estaba ? "ya estaba en la base" : v != null ? `importado de ${rel}` : "no hay"}`);
  }
  await importarArchivosViejos();
  // Autoría: lo copiado es de quien tiene el perfil (se crea su usuario; Google lo encuentra por correo al entrar).
  const { asignarHistorico } = await import("../src/lib/autoria");
  await asignarHistorico();
  const dueno = await db.get<{ email: string }>("SELECT u.email FROM users u JOIN kv ON kv.key = 'perfil' AND u.email = lower(trim(kv.value::json->>'correo'))");
  console.log(`autoría: ${dueno ? `lo histórico quedó a nombre de ${dueno.email}` : "sin perfil; nada asignado"}`);
  const archivos = await db.all<{ carpeta: string; n: number }>("SELECT carpeta, COUNT(*) n FROM archivos GROUP BY carpeta ORDER BY carpeta");
  console.log(`archivos: ${archivos.length ? archivos.map((a) => `${a.carpeta} (${a.n})`).join(", ") : "ninguno"}`);

  if (process.env.APP_SECRET) {
    const { copiarSecretosLocales } = await import("../src/lib/secrets");
    const copiados = await copiarSecretosLocales();
    console.log(`Secretos copiados a la base cifrada: ${copiados.length ? copiados.join(", ") : "ninguno"}`);
  } else {
    console.log("Sin APP_SECRET: los secretos no se copiaron.");
  }
  await db.cerrarDb();
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
