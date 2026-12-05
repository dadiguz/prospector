import fs from "node:fs";
import path from "node:path";
import { all, get, run, tx } from "./db";
import { dataDir } from "./paths";

/**
 * Archivos binarios (PDF e imágenes de brochures, imágenes de tandas) guardados en la base.
 * Se agrupan por carpeta ("brochures/12", "lotes/3"). Lo que había en la carpeta de datos vieja se importa una vez.
 */

const MIME: Record<string, string> = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".json": "application/json", ".html": "text/html", ".svg": "image/svg+xml" };
const mimeDe = (nombre: string) => MIME[path.extname(nombre).toLowerCase()] ?? "application/octet-stream";

/** Importa una sola vez lo que había en disco (brochures/<id>/ y lotes/<id>/). */
export async function importarArchivosViejos() {
  if (await get("SELECT 1 FROM kv WHERE key = 'archivos_importados'")) return;
  await tx(async () => {
    // Otra llamada pudo importarlos mientras esta esperaba su turno.
    if (await get("SELECT 1 FROM kv WHERE key = 'archivos_importados'")) return;
    for (const raiz of ["brochures", "lotes"]) {
      // Carpeta de datos (fuera del proyecto): que el trazado de archivos del build no la siga.
      const base = path.join(/*turbopackIgnore: true*/ dataDir(), raiz);
      if (!fs.existsSync(base)) continue;
      for (const sub of fs.readdirSync(base)) {
        const dir = path.join(base, sub);
        if (!fs.statSync(dir).isDirectory() || sub.endsWith(".tmp")) continue;
        for (const n of fs.readdirSync(dir)) {
          const f = path.join(dir, n);
          const st = fs.statSync(f);
          if (!st.isFile()) continue;
          await guardarArchivo(`${raiz}/${sub}`, n, fs.readFileSync(f));
          await run("UPDATE archivos SET actualizado_en = ? WHERE carpeta = ? AND nombre = ?", st.mtime.toISOString().slice(0, 19).replace("T", " "), `${raiz}/${sub}`, n);
        }
      }
    }
    await run("INSERT INTO kv (key, value) VALUES ('archivos_importados', datetime('now'))");
  });
}

export async function guardarArchivo(carpeta: string, nombre: string, datos: Buffer | Uint8Array, mime = mimeDe(nombre)) {
  await run(
    `INSERT INTO archivos (carpeta, nombre, mime, datos) VALUES (?, ?, ?, ?)
     ON CONFLICT(carpeta, nombre) DO UPDATE SET mime = excluded.mime, datos = excluded.datos, actualizado_en = datetime('now')`,
    carpeta, nombre, mime, new Uint8Array(datos),
  );
}

export async function leerArchivo(carpeta: string, nombre: string): Promise<{ datos: Buffer; mime: string; actualizado: string } | null> {
  await importarArchivosViejos();
  const r = await get<{ datos: Uint8Array; mime: string; actualizado_en: string }>(
    "SELECT datos, mime, actualizado_en FROM archivos WHERE carpeta = ? AND nombre = ?", carpeta, nombre);
  return r ? { datos: Buffer.from(r.datos), mime: r.mime, actualizado: r.actualizado_en } : null;
}

export async function listarArchivos(carpeta: string): Promise<{ nombre: string; actualizado: string }[]> {
  await importarArchivosViejos();
  return (await all<{ nombre: string; actualizado_en: string }>("SELECT nombre, actualizado_en FROM archivos WHERE carpeta = ? ORDER BY nombre", carpeta))
    .map((r) => ({ nombre: r.nombre, actualizado: r.actualizado_en }));
}

export async function borrarArchivo(carpeta: string, nombre: string) {
  await run("DELETE FROM archivos WHERE carpeta = ? AND nombre = ?", carpeta, nombre);
}

export async function borrarCarpeta(carpeta: string) {
  await run("DELETE FROM archivos WHERE carpeta = ?", carpeta);
}

/** Reemplaza el contenido de una carpeta con los archivos de un directorio local (por ejemplo, uno temporal). */
export async function subirDirectorio(carpeta: string, dir: string, filtro: (nombre: string) => boolean = () => true) {
  const nombres = fs.readdirSync(dir).filter((n) => filtro(n) && fs.statSync(path.join(dir, n)).isFile());
  await tx(async () => {
    await borrarCarpeta(carpeta);
    for (const n of nombres) await guardarArchivo(carpeta, n, fs.readFileSync(path.join(dir, n)));
  });
}
