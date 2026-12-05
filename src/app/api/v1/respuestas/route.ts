import type { NextRequest } from "next/server";
import { api, bool } from "@/lib/api-v1";
import { respuestas } from "@/lib/servicios-api";

/** vista: con (con respuesta), seguir (toca seguimiento), sin (sin respuesta), rebotes. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  return api("leer", async (actor) => ({ respuestas: await respuestas({ proyecto: q.get("proyecto"), vista: q.get("vista"), mios: bool(q.get("mios")) }, actor.id) }));
}
