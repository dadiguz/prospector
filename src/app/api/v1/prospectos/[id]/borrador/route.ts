import { api, cuerpo, idDe } from "@/lib/api-v1";
import { borrador } from "@/lib/servicios-api";
import { crearBorrador } from "@/lib/servicios";

/** Crea el borrador de correo del prospecto con la plantilla del proyecto. No envía. */
export async function POST(req: Request, ctx: RouteContext<"/api/v1/prospectos/[id]/borrador">) {
  return api("escribir", async (actor) => {
    const id = await idDe(ctx.params);
    const b = req.headers.get("content-length") === "0" ? {} : await cuerpo(req).catch(() => ({}) as Record<string, unknown>);
    return borrador(await crearBorrador(actor, id, b.sinVariables !== false));
  }, 201);
}
