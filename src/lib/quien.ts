import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Quién está trabajando, para elegir su perfil y su llave (o los estándar).
 * En una petición sale de la sesión; en trabajos de fondo (búsquedas) se fija con `comoUsuario`.
 */
const enCurso = new AsyncLocalStorage<{ uid: number | null }>();

export function comoUsuario<T>(uid: number | null | undefined, fn: () => Promise<T>): Promise<T> {
  // Siempre se fija (aunque sea null) para no heredar al usuario de otro trabajo que lo arrancó.
  return enCurso.run({ uid: uid ?? null }, fn);
}

export async function usuarioEnCurso(): Promise<number | null> {
  const fijo = enCurso.getStore();
  if (fijo) return fijo.uid;
  try {
    const { getActor } = await import("./auth/actor");
    return (await getActor())?.id ?? null;
  } catch (e) {
    // Fuera de una petición (scripts, arranque) no hay sesión; las señales internas de Next se respetan.
    (await import("next/navigation").catch(() => null))?.unstable_rethrow(e);
    return null;
  }
}
