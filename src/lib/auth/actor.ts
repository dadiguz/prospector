import { cache } from "react";
import { connection } from "next/server";
import { auth } from "@/auth";

/** Quién hace la petición. Hoy solo personas (login con Google); las llaves de API (agentes) llegan después. */
export type Actor = { id: number; correo: string; nombre: string; avatar: string | null; tipo: "humano" };

export class NoAutorizado extends Error {
  status = 401;
  constructor() {
    super("No autorizado. Inicia sesión.");
  }
}

/** El actor de la sesión actual, o null. Una sola lectura por petición. */
export const getActor = cache(async (): Promise<Actor | null> => {
  // Siempre en la petición: auth() puede renovar la cookie (valores aleatorios), nunca en el prerender.
  await connection();
  const s = await auth();
  const id = Number(s?.user?.id);
  const correo = s?.user?.email;
  if (!correo || !Number.isInteger(id) || id <= 0) return null;
  return { id, correo, nombre: s.user.name || correo.split("@")[0], avatar: s.user.image ?? null, tipo: "humano" };
});

/** Para server actions: el actor o un error 401. */
export async function requireActor(): Promise<Actor> {
  const a = await getActor();
  if (!a) throw new NoAutorizado();
  return a;
}

/** Para rutas /api: `const { error } = await requireActorApi(); if (error) return error;` */
export async function requireActorApi(): Promise<{ actor: Actor; error?: undefined } | { actor?: undefined; error: Response }> {
  const actor = await getActor();
  return actor ? { actor } : { error: Response.json({ error: "No autorizado" }, { status: 401 }) };
}
