import { api, idDe } from "@/lib/api-v1";
import { busqueda } from "@/lib/servicios-api";

export async function GET(_req: Request, ctx: RouteContext<"/api/v1/busquedas/[id]">) {
  return api("leer", async () => busqueda(await idDe(ctx.params)));
}
