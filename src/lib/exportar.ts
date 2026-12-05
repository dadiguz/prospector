import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/**
 * "Exportar todo": con Postgres vuelve en el paso 5 (respaldo con todas las tablas y archivos).
 * Se conservan el zip y la lectura de la carpeta de datos para entonces.
 * Nunca incluye secretos (llavero, archivo cifrado, sal) ni los logs.
 */
export const NO_EXPORTAR = new Set([
  "secretos.enc.json",
  ".sal",
  "logs",
  "respaldos",
  "prospector.db",
  "prospector.db-wal",
  "prospector.db-shm",
  "prospector.db.importando",
]);

type Entrada = { nombre: string; datos: Buffer };

export function archivos(dir: string, base = ""): Entrada[] {
  const out: Entrada[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!base && NO_EXPORTAR.has(e.name)) continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...archivos(abs, rel));
    else if (e.isFile()) out.push({ nombre: `archivos/${rel}`, datos: fs.readFileSync(abs) });
  }
  return out;
}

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

export async function exportarTodo(): Promise<Buffer> {
  throw new Error("Disponible pronto en la versión con Postgres.");
}
