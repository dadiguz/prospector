import { kvJson, kvSet } from "./kv";

/**
 * Qué usa cada cuenta. Llave: la estándar (compartida, la cambia cualquiera) o la suya.
 * Perfil: "estandar", "mio" (privado) o el id de otro perfil compartido (p. ej. uno importado).
 */
export type Cual = "estandar" | "mio";
export type Preferencias = { perfil: string; llave: Cual };

const clave = (uid: number) => `preferencias:u${uid}`;
const DEFECTO: Preferencias = { perfil: "estandar", llave: "estandar" };

export async function leerPreferencias(uid: number | null): Promise<Preferencias> {
  if (!uid) return DEFECTO;
  const p = await kvJson<Partial<Preferencias>>(clave(uid));
  return {
    perfil: typeof p?.perfil === "string" && p.perfil ? p.perfil : "estandar",
    llave: p?.llave === "mio" ? "mio" : "estandar",
  };
}

export async function usar(uid: number, que: keyof Preferencias, cual: string) {
  await kvSet(clave(uid), JSON.stringify({ ...(await leerPreferencias(uid)), [que]: cual }));
}
