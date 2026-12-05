import type { NextRequest } from "next/server";
import { api, cuerpo } from "@/lib/api-v1";
import { busqueda, busquedas } from "@/lib/servicios-api";
import { iniciarBusqueda } from "@/lib/servicios";

export async function GET(req: NextRequest) {
  return api("leer", async () => ({ busquedas: await busquedas(req.nextUrl.searchParams.get("proyecto")) }));
}

/** Lanza una búsqueda (usa Claude y cuesta dinero, hasta el presupuesto indicado). */
export async function POST(req: Request) {
  return api("escribir", async (actor) => busqueda(await iniciarBusqueda(actor, await cuerpo(req))), 201);
}
