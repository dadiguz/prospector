import type { NextRequest } from "next/server";
import { api, bool } from "@/lib/api-v1";
import { prospectos } from "@/lib/servicios-api";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  return api("leer", async (actor) => {
    const filas = await prospectos({ proyecto: q.get("proyecto"), lista: q.get("lista"), canal: q.get("canal"), mios: bool(q.get("mios")), q: q.get("q") }, actor.id);
    return { total: filas.length, prospectos: filas };
  });
}
