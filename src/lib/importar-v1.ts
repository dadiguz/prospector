import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { get, run, tx } from "@/lib/db";
import { TABLAS_CON_AUTOR } from "@/lib/db/migrations";
import { esquema, exportarTodo, qi } from "@/lib/exportar";
import { guardarArchivo } from "@/lib/archivos";
import { dataDir } from "@/lib/paths";
import { ProfileSchema, agregarCompartido, type Profile } from "@/lib/profile";

/**
 * Importa los datos de la versión con SQLite (la de la Mac): un .zip con prospector.db y los archivos
 * de la carpeta de datos, ya sea el de "Exportar todo" de esa versión o la carpeta ~/.prospector comprimida.
 * Reemplaza las tablas que trae (guarda antes una copia de lo actual); usuarios, llaves y secretos se quedan.
 * El perfil que traiga se agrega a los perfiles compartidos y lo histórico queda a nombre de esa cuenta.
 */
const NO_COPIAR = new Set(["users", "accounts", "sessions", "verification_tokens", "api_keys", "kv", "_migrations"]);

export const esRespaldoV1 = (entradas: Map<string, Buffer>) => [...entradas.keys()].some((n) => n === "prospector.db" || n.endsWith("/prospector.db"));

/** Archivos del respaldo por ruta relativa a la carpeta de datos (sin "archivos/" ni la carpeta raíz del zip). */
function archivosDe(entradas: Map<string, Buffer>): { db: Buffer; wal?: Buffer; archivos: Map<string, Buffer> } {
  const nombreDb = [...entradas.keys()].filter((n) => n === "prospector.db" || n.endsWith("/prospector.db")).sort((a, b) => a.length - b.length)[0];
  const prefijo = nombreDb.slice(0, -"prospector.db".length);
  const archivos = new Map<string, Buffer>();
  for (const [n, datos] of entradas) {
    if (!n.startsWith(prefijo) || n.includes("__MACOSX") || /(^|\/)\.DS_Store$/.test(n)) continue;
    const rel = n.slice(prefijo.length).replace(/^archivos\//, "");
    if (/^prospector\.db/.test(rel) || /^(logs|respaldos)\//.test(rel)) continue;
    archivos.set(rel, datos);
  }
  return { db: entradas.get(nombreDb)!, wal: entradas.get(`${nombreDb}-wal`), archivos };
}

const valor = (v: unknown, bytea: boolean) =>
  v instanceof Uint8Array ? `\\x${Buffer.from(v).toString("hex")}` : typeof v === "bigint" ? v.toString() : bytea && typeof v === "string" ? `\\x${Buffer.from(v).toString("hex")}` : v;

export async function importarV1(entradas: Map<string, Buffer>, importador: number): Promise<{ prospectos: number; respaldo: string; perfil: string | null }> {
  const { db, wal, archivos } = archivosDe(entradas);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prosp-v1-"));
  try {
    fs.writeFileSync(path.join(tmp, "prospector.db"), db);
    if (wal) fs.writeFileSync(path.join(tmp, "prospector.db-wal"), wal);
    const src = new DatabaseSync(path.join(tmp, "prospector.db"));
    try {
      const e = await esquema();
      const tablas = (src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
        .map((r) => r.name)
        .filter((t) => !NO_COPIAR.has(t));
      const sobran = tablas.filter((t) => !e.columnas.has(t));
      if (sobran.length) throw new Error(`El respaldo trae tablas que esta versión no tiene: ${sobran.join(", ")}.`);
      if (!tablas.includes("projects")) throw new Error("El respaldo no trae proyectos.");

      // Copia de lo actual antes de reemplazar.
      const respaldos = path.join(dataDir(), "respaldos");
      fs.mkdirSync(respaldos, { recursive: true, mode: 0o700 });
      const respaldo = path.join(respaldos, `antes-de-importar-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`);
      fs.writeFileSync(respaldo, await exportarTodo(), { mode: 0o600 });

      const perfil: Profile | null = (() => {
        const raw = archivos.get("perfil.json");
        if (!raw) return null;
        try {
          const p = ProfileSchema.safeParse(JSON.parse(raw.toString("utf8")));
          return p.success ? p.data : null;
        } catch {
          return null;
        }
      })();

      await tx(async () => {
        const orden = e.orden.filter((t) => tablas.includes(t));
        await run(`TRUNCATE ${orden.map(qi).join(", ")} RESTART IDENTITY CASCADE`);
        for (const t of orden) {
          const colsPg = new Map(e.columnas.get(t)!.map((c) => [c.nombre, c.tipo]));
          const cols = (src.prepare("SELECT name FROM pragma_table_info(?)").all(t) as { name: string }[]).map((c) => c.name);
          const faltan = cols.filter((c) => !colsPg.has(c));
          if (faltan.length) throw new Error(`El respaldo trae columnas que esta versión no tiene en ${t}: ${faltan.join(", ")}.`);
          const filas = src.prepare(`SELECT ${cols.map(qi).join(", ")} FROM ${qi(t)}${colsPg.has("id") ? " ORDER BY id" : ""}`).all() as Record<string, unknown>[];
          const lista = cols.map(qi).join(", ");
          for (let i = 0; i < filas.length; i += 500) {
            const lote = filas.slice(i, i + 500).map((f) => Object.fromEntries(cols.map((c) => [c, valor(f[c], colsPg.get(c) === "bytea")])));
            try {
              await run(
                `INSERT INTO ${qi(t)} (${lista}) OVERRIDING SYSTEM VALUE SELECT ${lista} FROM jsonb_populate_recordset(NULL::${qi(t)}, ?::jsonb)`,
                JSON.stringify(lote),
              );
            } catch (err) {
              throw new Error(`Al importar ${t} (filas ${i + 1}–${i + lote.length}): ${(err as Error).message.split("\n")[0]}`);
            }
          }
          if (e.conSecuencia.has(t)) await run(`SELECT setval(pg_get_serial_sequence(?, 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) FROM ${qi(t)}`, qi(t));
        }
        const mal: string[] = [];
        for (const t of orden) {
          const a = Number((src.prepare(`SELECT COUNT(*) n FROM ${qi(t)}`).get() as { n: number | bigint }).n);
          const b = (await get<{ n: number }>(`SELECT COUNT(*) n FROM ${qi(t)}`))!.n;
          if (a !== b) mal.push(`${t} ${a} → ${b}`);
        }
        if (mal.length) throw new Error(`No se importó nada: los conteos no cuadran (${mal.join(", ")}).`);

        // Lo histórico es de la cuenta del perfil que trae el respaldo (se crea si no existe); si no trae, de quien importa.
        let dueno = importador;
        if (perfil) {
          const correo = perfil.correo.trim().toLowerCase();
          await run("INSERT INTO users (name, email) VALUES (?, ?) ON CONFLICT (email) DO NOTHING", perfil.nombre.trim() || correo.split("@")[0], correo);
          dueno = (await get<{ id: number }>("SELECT id FROM users WHERE email = ?", correo))!.id;
        }
        const cols = new Set(orden);
        for (const t of TABLAS_CON_AUTOR) if (cols.has(t)) await run(`UPDATE ${qi(t)} SET creado_por = ? WHERE creado_por IS NULL`, dueno);
        if (cols.has("messages")) await run("UPDATE messages SET enviado_por = ? WHERE enviado_por IS NULL AND estado = 'enviado' AND direccion = 'salida'", dueno);
        if (cols.has("audit_log")) await run("UPDATE audit_log SET usuario_id = ? WHERE usuario_id IS NULL", dueno);

        // Archivos: ajustes y marca solo si aquí no hay; brochures y lotes a la tabla de archivos.
        const kvs: [string, string][] = [["ajustes", "ajustes.json"], ["marca", "brochure.json"], ["marca:logo.svg", "marca/logo.svg"], ["marca:isotipo.svg", "marca/isotipo.svg"]];
        for (const [clave, rel] of kvs) {
          const v = archivos.get(rel);
          if (v) await run("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING", clave, v.toString("utf8"));
        }
        for (const [rel, datos] of archivos) {
          const m = /^(brochures|lotes)\/([^/]+)\/([^/]+)$/.exec(rel);
          if (m && !m[2].endsWith(".tmp")) await guardarArchivo(`${m[1]}/${m[2]}`, m[3], datos);
        }
      });

      const idPerfil = perfil ? await agregarCompartido(perfil) : null;
      const n = (await get<{ c: number }>("SELECT COUNT(*) c FROM prospects"))?.c ?? 0;
      return { prospectos: n, respaldo, perfil: idPerfil ? perfil!.nombre : null };
    } finally {
      src.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
