import { api, idDe } from "@/lib/api-v1";
import { borrador } from "@/lib/servicios-api";
import { aprobarBorrador } from "@/lib/servicios";

/** Aprueba el borrador (queda listo para enviar). No envía. */
export async function POST(_req: Request, ctx: RouteContext<"/api/v1/borradores/[id]/aprobar">) {
  return api("escribir", async (actor) => {
    const id = await idDe(ctx.params);
    await aprobarBorrador(actor, id);
    return borrador(id);
  });
}
