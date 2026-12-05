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
function importarViejos() {
  if (get("SELECT 1 FROM kv WHERE key = 'archivos_importados'")) return;
  tx(() => {
    for (const raiz of ["brochures", "lotes"]) {
      const base = path.join(dataDir(), raiz);
      if (!fs.existsSync(base)) continue;
      for (const sub of fs.readdirSync(base)) {
        const dir = path.join(base, sub);
        if (!fs.statSync(dir).isDirectory() || sub.endsWith(".tmp")) continue;
        for (const n of fs.readdirSync(dir)) {
          const f = path.join(dir, n);
          const st = fs.statSync(f);
          if (!st.isFile()) continue;
          guardarArchivo(`${raiz}/${sub}`, n, fs.readFileSync(f));
          run("UPDATE archivos SET actualizado_en = ? WHERE carpeta = ? AND nombre = ?", st.mtime.toISOString().slice(0, 19).replace("T", " "), `${raiz}/${sub}`, n);
        }
      }
    }
    run("INSERT INTO kv (key, value) VALUES ('archivos_importados', datetime('now'))");
  });
}

export function guardarArchivo(carpeta: string, nombre: string, datos: Buffer | Uint8Array, mime = mimeDe(nombre)) {
  run(
    `INSERT INTO archivos (carpeta, nombre, mime, datos) VALUES (?, ?, ?, ?)
     ON CONFLICT(carpeta, nombre) DO UPDATE SET mime = excluded.mime, datos = excluded.datos, actualizado_en = datetime('now')`,
    carpeta, nombre, mime, new Uint8Array(datos),
  );
}

export function leerArchivo(carpeta: string, nombre: string): { datos: Buffer; mime: string; actualizado: string } | null {
  importarViejos();
  const r = get<{ datos: Uint8Array; mime: string; actualizado_en: string }>(
    "SELECT datos, mime, actualizado_en FROM archivos WHERE carpeta = ? AND nombre = ?", carpeta, nombre);
  return r ? { datos: Buffer.from(r.datos), mime: r.mime, actualizado: r.actualizado_en } : null;
}

export function listarArchivos(carpeta: string): { nombre: string; actualizado: string }[] {
  importarViejos();
  return all<{ nombre: string; actualizado_en: string }>("SELECT nombre, actualizado_en FROM archivos WHERE carpeta = ? ORDER BY nombre", carpeta)
    .map((r) => ({ nombre: r.nombre, actualizado: r.actualizado_en }));
}

export function borrarArchivo(carpeta: string, nombre: string) {
  run("DELETE FROM archivos WHERE carpeta = ? AND nombre = ?", carpeta, nombre);
}

export function borrarCarpeta(carpeta: string) {
  run("DELETE FROM archivos WHERE carpeta = ?", carpeta);
}

/** Reemplaza el contenido de una carpeta con los archivos de un directorio local (por ejemplo, uno temporal). */
export function subirDirectorio(carpeta: string, dir: string, filtro: (nombre: string) => boolean = () => true) {
  const nombres = fs.readdirSync(dir).filter((n) => filtro(n) && fs.statSync(path.join(dir, n)).isFile());
  tx(() => {
    borrarCarpeta(carpeta);
    for (const n of nombres) guardarArchivo(carpeta, n, fs.readFileSync(path.join(dir, n)));
  });
}
