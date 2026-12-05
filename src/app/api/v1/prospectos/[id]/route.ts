import { api, idDe } from "@/lib/api-v1";
import { prospecto } from "@/lib/servicios-api";

export async function GET(_req: Request, ctx: RouteContext<"/api/v1/prospectos/[id]">) {
  return api("leer", async () => prospecto(await idDe(ctx.params)));
}
