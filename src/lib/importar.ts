import zlib from "node:zlib";

/**
 * Importa un .zip hecho con "Exportar todo". Con Postgres queda pendiente (paso 5);
 * se conserva la lectura del zip.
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

/** Con Postgres vuelve en el paso 5: restaurar un respaldo con todas las tablas y archivos. */
export async function importarTodo(zip: Buffer): Promise<{ prospectos: number; respaldo: string }> {
  leerZip(zip);
  throw new Error("Disponible pronto en la versión con Postgres.");
}
