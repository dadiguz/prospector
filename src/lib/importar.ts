import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { all, get, run, tx } from "@/lib/db";
import { migrations } from "@/lib/db/migrations";
import { dataDir } from "@/lib/paths";
import { ES_SECRETO, FORMATO, esquema, exportarTodo, qi, type Manifiesto } from "@/lib/exportar";
import { asignarHistorico } from "@/lib/autoria";

/**
 * Importa un .zip hecho con "Exportar todo": valida el respaldo, guarda antes una copia de lo actual
 * en la carpeta de datos (respaldos/) y en UNA transacción vacía las tablas, inserta las filas con sus
 * ids, ajusta los contadores y compara los conteos; si algo no cuadra no se guarda nada.
 * Los secretos actuales (kv "secreto:…") se conservan: el respaldo nunca los trae.
 */
export function leerZip(buf: Buffer): Map<string, Buffer> {
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw new Error("El archivo no es un .zip válido.");
  const total = buf.readUInt16LE(fin + 10);
  let p = buf.readUInt32LE(fin + 16);
  const out = new Map<string, Buffer>();
  for (let k = 0; k < total; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("El .zip está dañado.");
    const metodo = buf.readUInt16LE(p + 10);
    const comp = buf.readUInt32LE(p + 20);
    const nLen = buf.readUInt16LE(p + 28);
    const eLen = buf.readUInt16LE(p + 30);
    const cLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nombre = buf.subarray(p + 46, p + 46 + nLen).toString("utf8");
    p += 46 + nLen + eLen + cLen;
    if (nombre.endsWith("/")) continue;
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const datos = buf.subarray(ini, ini + comp);
    if (metodo === 0) out.set(nombre, Buffer.from(datos));
    else if (metodo === 8) out.set(nombre, zlib.inflateRawSync(datos));
    else throw new Error("El .zip usa una compresión no soportada.");
  }
  return out;
}

type Fila = Record<string, unknown>;

function validar(entradas: Map<string, Buffer>) {
  const nombres = [...entradas.keys()];
  if (entradas.has("prospector.db") || nombres.some((n) => n.startsWith("tablas/") && n.endsWith(".csv"))) {
    throw new Error("Este respaldo es de la versión anterior (con SQLite) y no se puede importar aquí. Para pasar esos datos usa npm run migrar-a-postgres con el archivo prospector.db.");
  }
  const raw = entradas.get("manifiesto.json");
  if (!raw) throw new Error("El archivo no es un respaldo de Prosp.");
  let m: Manifiesto;
  try {
    m = JSON.parse(raw.toString("utf8")) as Manifiesto;
  } catch {
    throw new Error("El respaldo está dañado (manifiesto.json).");
  }
  if (m?.app !== "prosp" || typeof m.tablas !== "object" || !m.tablas) throw new Error("El archivo no es un respaldo de Prosp.");
  if (m.formato !== FORMATO) throw new Error(`Este respaldo tiene un formato que esta versión no conoce (${String(m.formato)}).`);
  if (m.esquema > Math.max(...migrations.map((x) => x.id))) throw new Error("El respaldo es de una versión más nueva de Prosp. Actualiza la app antes de importarlo.");
  const filas = new Map<string, Fila[]>();
  for (const [t, info] of Object.entries(m.tablas)) {
    const b = entradas.get(`tablas/${t}.json`);
    if (!b) throw new Error(`Al respaldo le falta la tabla ${t}.`);
    let datos: unknown;
    try {
      datos = JSON.parse(b.toString("utf8"));
    } catch {
      throw new Error(`El respaldo está dañado (tabla ${t}).`);
    }
    if (!Array.isArray(datos) || datos.length !== info.filas) throw new Error(`La tabla ${t} del respaldo no tiene las filas que dice el manifiesto.`);
    filas.set(t, datos as Fila[]);
  }
  return { m, filas };
}

export async function importarTodo(zip: Buffer): Promise<{ prospectos: number; respaldo: string }> {
  const { m, filas } = validar(leerZip(zip));
  const e = await esquema();
  for (const [t, info] of Object.entries(m.tablas)) {
    const cols = e.columnas.get(t);
    if (!cols) throw new Error(`El respaldo trae una tabla que esta versión no tiene: ${t}.`);
    const faltan = info.columnas.filter((c) => !cols.some((x) => x.nombre === c));
    if (faltan.length) throw new Error(`El respaldo trae columnas que esta versión no tiene en ${t}: ${faltan.join(", ")}.`);
  }
  if (!m.tablas.projects) throw new Error("El respaldo no trae proyectos.");

  // Copia de lo actual antes de reemplazar.
  const respaldos = path.join(dataDir(), "respaldos");
  fs.mkdirSync(respaldos, { recursive: true, mode: 0o700 });
  const respaldo = path.join(respaldos, `antes-de-importar-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`);
  fs.writeFileSync(respaldo, await exportarTodo(), { mode: 0o600 });

  await tx(async () => {
    const secretos = await all<{ key: string; value: string }>("SELECT key, value FROM kv WHERE key LIKE ?", ES_SECRETO);
    await run(`TRUNCATE ${e.orden.map(qi).join(", ")} RESTART IDENTITY CASCADE`);
    for (const t of e.orden) {
      const info = m.tablas[t];
      if (!info) continue;
      const lista = info.columnas.map(qi).join(", ");
      const todas = filas.get(t)!;
      for (let i = 0; i < todas.length; i += 500) {
        const lote = todas.slice(i, i + 500).map((f) => {
          if (!info.bytea.length) return f;
          const g = { ...f };
          for (const c of info.bytea) if (typeof g[c] === "string") g[c] = `\\x${Buffer.from(g[c], "base64").toString("hex")}`;
          return g;
        });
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
    for (const s of secretos) await run("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING", s.key, s.value);

    const mal: string[] = [];
    for (const t of e.orden) {
      const esperado = m.tablas[t]?.filas ?? 0;
      const filtro = t === "kv" ? " WHERE key NOT LIKE ?" : "";
      const n = (await get<{ n: number }>(`SELECT COUNT(*) n FROM ${qi(t)}${filtro}`, ...(filtro ? [ES_SECRETO] : [])))!.n;
      if (n !== esperado) mal.push(`${t} ${esperado} → ${n}`);
    }
    if (mal.length) throw new Error(`No se importó nada: los conteos no cuadran (${mal.join(", ")}).`);
    // Respaldo de antes de la autoría: lo histórico es de quien tiene el perfil.
    if (m.esquema < 4) await asignarHistorico();
  });

  const n = (await get<{ c: number }>("SELECT COUNT(*) c FROM prospects"))?.c ?? 0;
  return { prospectos: n, respaldo };
}
