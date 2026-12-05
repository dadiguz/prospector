import { requireApiV1, type Actor } from "@/lib/auth/actor";
import type { Scope } from "@/lib/api-keys";
import { ErrorServicio } from "@/lib/servicios";

/**
 * Envoltura de cada ruta /api/v1: autentica (llave psk_ o sesión), revisa el permiso y
 * convierte ErrorServicio en { error } con su código. Todo en JSON.
 */
export async function api(scope: Scope, fn: (actor: Actor) => Promise<unknown>, status = 200): Promise<Response> {
  const { actor, error } = await requireApiV1(scope);
  if (error) return error;
  try {
    const data = await fn(actor);
    return Response.json(data, { status, headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ErrorServicio) return Response.json({ error: e.message }, { status: e.status });
    console.error("api/v1:", e);
    return Response.json({ error: "Error interno." }, { status: 500 });
  }
}

/** Id numérico de la ruta; si no lo es, 404 (como en el resto de la app). */
export async function idDe(params: Promise<{ id: string }>): Promise<number> {
  const raw = (await params).id;
  if (!/^\d{1,9}$/.test(raw)) throw new ErrorServicio("No encontrado.", 404);
  return Number(raw);
}

/** Cuerpo JSON (objeto). */
export async function cuerpo(req: Request): Promise<Record<string, unknown>> {
  const b: unknown = await req.json().catch(() => undefined);
  if (!b || typeof b !== "object" || Array.isArray(b)) throw new ErrorServicio("El cuerpo debe ser un objeto JSON.");
  return b as Record<string, unknown>;
}

export const bool = (v: string | null) => v === "1" || v === "true" || v === "si" || v === "sí";
