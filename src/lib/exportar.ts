import zlib from "node:zlib";
import { all, tx } from "@/lib/db";
import { migrations } from "@/lib/db/migrations";

/**
 * "Exportar todo": un .zip con manifiesto.json (formato, versión del esquema, fecha y filas por tabla)
 * y tablas/<tabla>.json con las filas de cada tabla (bytea en base64). Todo sale de la misma foto de la
 * base. Nunca incluye secretos (las claves kv "secreto:…").
 */
export const FORMATO = 2; // 1 era el respaldo con el archivo SQLite
export const ES_SECRETO = "secreto:%";

export type Manifiesto = {
  app: "prosp";
  formato: number;
  esquema: number;
  fecha: string;
  tablas: Record<string, { filas: number; columnas: string[]; bytea: string[] }>;
};

export type Esquema = {
  /** Tablas de la app (sin _migrations) en orden de llaves foráneas: padres primero. */
  orden: string[];
  columnas: Map<string, { nombre: string; tipo: string }[]>;
  /** Tablas cuya columna id tiene secuencia (identity). */
  conSecuencia: Set<string>;
};

export const qi = (id: string) => `"${id.replace(/"/g, '""')}"`;

export async function esquema(): Promise<Esquema> {
  const tablas = (await all<{ t: string }>(
    "SELECT table_name t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' AND table_name <> '_migrations' ORDER BY table_name",
  )).map((r) => r.t);
  const deps = new Map<string, Set<string>>();
  for (const r of await all<{ hija: string; padre: string }>(
    `SELECT tc.table_name hija, ccu.table_name padre
     FROM information_schema.table_constraints tc
     JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
     WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = current_schema()`,
  )) {
    if (!deps.has(r.hija)) deps.set(r.hija, new Set());
    deps.get(r.hija)!.add(r.padre);
  }
  const orden: string[] = [];
  const visitando = new Set<string>();
  const visitar = (t: string) => {
    if (orden.includes(t)) return;
    if (visitando.has(t)) throw new Error(`Ciclo de llaves foráneas en ${t}.`);
    visitando.add(t);
    for (const p of deps.get(t) ?? []) if (p !== t && tablas.includes(p)) visitar(p);
    visitando.delete(t);
    orden.push(t);
  };
  for (const t of tablas) visitar(t);

  const columnas = new Map<string, { nombre: string; tipo: string }[]>();
  for (const r of await all<{ t: string; c: string; tipo: string }>(
    "SELECT table_name t, column_name c, data_type tipo FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY table_name, ordinal_position",
  )) {
    if (!tablas.includes(r.t)) continue;
    if (!columnas.has(r.t)) columnas.set(r.t, []);
    columnas.get(r.t)!.push({ nombre: r.c, tipo: r.tipo });
  }
  const conSecuencia = new Set<string>();
  for (const t of tablas) {
    if (!columnas.get(t)?.some((c) => c.nombre === "id")) continue;
    const s = await all<{ s: string | null }>("SELECT pg_get_serial_sequence(?, 'id') s", qi(t));
    if (s[0]?.s) conSecuencia.add(t);
  }
  return { orden, columnas, conSecuencia };
}

type Entrada = { nombre: string; datos: Buffer };

/** Zip mínimo (deflate), suficiente para Finder, Windows y Excel. */
export function zip(entradas: Entrada[]): Buffer {
  const partes: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const ahora = new Date();
  const hora = (ahora.getHours() << 11) | (ahora.getMinutes() << 5) | (ahora.getSeconds() >> 1);
  const fecha = ((ahora.getFullYear() - 1980) << 9) | ((ahora.getMonth() + 1) << 5) | ahora.getDate();
  for (const { nombre, datos } of entradas) {
    const n = Buffer.from(nombre, "utf8");
    const comp = zlib.deflateRawSync(datos);
    const crc = zlib.crc32(datos);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nombres en UTF-8
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(hora, 10);
    local.writeUInt16LE(fecha, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(datos.length, 22);
    local.writeUInt16LE(n.length, 26);
    partes.push(local, n, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt16LE(hora, 12);
    c.writeUInt16LE(fecha, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(datos.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + comp.length;
  }
  const dir = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(entradas.length, 8);
  fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(dir.length, 12);
  fin.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, dir, fin]);
}

/** Todas las tablas a un .zip (manifiesto.json + tablas/<tabla>.json). */
export async function exportarTodo(): Promise<Buffer> {
  return tx(async () => {
    // Una sola foto de la base aunque alguien escriba mientras tanto.
    await all("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const e = await esquema();
    const m: Manifiesto = { app: "prosp", formato: FORMATO, esquema: Math.max(...migrations.map((x) => x.id)), fecha: new Date().toISOString(), tablas: {} };
    const entradas: Entrada[] = [];
    for (const t of e.orden) {
      const cols = e.columnas.get(t)!;
      const bytea = cols.filter((c) => c.tipo === "bytea").map((c) => c.nombre);
      const orden = e.conSecuencia.has(t) ? " ORDER BY id" : "";
      const filtro = t === "kv" ? " WHERE x.key NOT LIKE ?" : "";
      const filas = (await all<{ f: Record<string, unknown> }>(
        `SELECT to_jsonb(x) f FROM ${qi(t)} x${filtro}${orden}`,
        ...(filtro ? [ES_SECRETO] : []),
      )).map((r) => r.f);
      for (const f of filas) {
        for (const c of bytea) {
          const v = f[c];
          if (typeof v === "string" && v.startsWith("\\x")) f[c] = Buffer.from(v.slice(2), "hex").toString("base64");
        }
      }
      m.tablas[t] = { filas: filas.length, columnas: cols.map((c) => c.nombre), bytea };
      entradas.push({ nombre: `tablas/${t}.json`, datos: Buffer.from(JSON.stringify(filas)) });
    }
    return zip([{ nombre: "manifiesto.json", datos: Buffer.from(JSON.stringify(m, null, 2)) }, ...entradas]);
  });
}
