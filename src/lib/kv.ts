import fs from "node:fs";
import path from "node:path";
import { get, run } from "./db";
import { dataDir } from "./paths";

/**
 * Valores sueltos guardados en la base (tabla kv): perfil, ajustes, marca.
 * Si la clave no existe y hay un archivo viejo en la carpeta de datos, se importa una vez.
 */
export async function kvGet(key: string, archivoViejo?: string): Promise<string | null> {
  const v = (await get<{ value: string }>("SELECT value FROM kv WHERE key = ?", key))?.value;
  if (v != null) return v;
  if (!archivoViejo) return null;
  try {
    const f = path.join(dataDir(), archivoViejo);
    if (!fs.existsSync(f)) return null;
    const contenido = fs.readFileSync(f, "utf8");
    await kvSet(key, contenido);
    return contenido;
  } catch {
    return null;
  }
}

export async function kvSet(key: string, value: string) {
  await run(
    "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, actualizado_en = datetime('now')",
    key, value,
  );
}

export async function kvJson<T>(key: string, archivoViejo?: string): Promise<T | null> {
  const v = await kvGet(key, archivoViejo);
  if (v == null) return null;
  try {
    return JSON.parse(v) as T;
  } catch {
    return null;
  }
}
