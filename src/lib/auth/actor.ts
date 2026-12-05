import { cache } from "react";
import { connection } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/auth";
import { get } from "@/lib/db";
import { usuarioDeLlave, type Scope } from "@/lib/api-keys";

/**
 * Quién hace la petición: una persona (sesión de Google en la cookie) o un agente
 * (`Authorization: Bearer psk_...`, solo en /api). `scopes` solo aplica a agentes.
 */
export type Actor = { id: number; correo: string; nombre: string; avatar: string | null; tipo: "humano" | "agente"; scopes?: Scope[] };

export class NoAutorizado extends Error {
  status = 401;
  constructor() {
    super("No autorizado. Inicia sesión.");
  }
}

/** El actor de la petición actual, o null. Una sola lectura por petición. */
export const getActor = cache(async (): Promise<Actor | null> => {
  // Siempre en la petición: auth() puede renovar la cookie (valores aleatorios), nunca en el prerender.
  await connection();
  const bearer = (await headers()).get("authorization");
  if (bearer) {
    // Con header no se mira la cookie: la llave decide.
    const m = /^Bearer\s+(psk_\S+)$/i.exec(bearer.trim());
    const u = m ? await usuarioDeLlave(m[1]) : null;
    if (!u) return null;
    return { id: u.id, correo: u.email, nombre: u.name || u.email.split("@")[0], avatar: u.image, tipo: "agente", scopes: u.scopes as Scope[] };
  }
  const s = await auth();
  const id = Number(s?.user?.id);
  if (!s?.user?.email || !Number.isInteger(id) || id <= 0) return null;
  // El JWT puede sobrevivir a su usuario (base importada o borrada): se valida contra la tabla.
  const u = await get<{ email: string | null; name: string | null; image: string | null; tipo: string }>("SELECT email, name, image, tipo FROM users WHERE id = ?", id);
  if (!u?.email || u.tipo !== "humano") return null;
  return { id, correo: u.email, nombre: u.name || u.email.split("@")[0], avatar: u.image ?? null, tipo: "humano" };
});

/** Para server actions y páginas: solo personas con sesión; si no, un error 401. */
export async function requireActor(): Promise<Actor> {
  const a = await getActor();
  if (!a || a.tipo !== "humano") throw new NoAutorizado();
  return a;
}

/** Para rutas /api de la app (personas): `const { error } = await requireActorApi(); if (error) return error;` */
export async function requireActorApi(): Promise<{ actor: Actor; error?: undefined } | { actor?: undefined; error: Response }> {
  const actor = await getActor();
  return actor?.tipo === "humano" ? { actor } : { error: Response.json({ error: "No autorizado" }, { status: 401 }) };
}

/** Para /api/v1: persona o agente; a los agentes se les revisa el permiso de la llave. */
export async function requireApiV1(scope: Scope): Promise<{ actor: Actor; error?: undefined } | { actor?: undefined; error: Response }> {
  const actor = await getActor();
  if (!actor) return { error: Response.json({ error: "No autorizado. Usa Authorization: Bearer psk_…" }, { status: 401 }) };
  if (actor.tipo === "agente" && !actor.scopes?.includes(scope))
    return { error: Response.json({ error: `La llave no tiene permiso para ${scope}.` }, { status: 403 }) };
  return { actor };
}
