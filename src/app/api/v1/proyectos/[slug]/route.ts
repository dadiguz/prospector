import { api } from "@/lib/api-v1";
import { proyecto } from "@/lib/servicios-api";

export async function GET(_req: Request, ctx: RouteContext<"/api/v1/proyectos/[slug]">) {
  return api("leer", async () => proyecto((await ctx.params).slug));
}
