import { api, idDe } from "@/lib/api-v1";
import { get } from "@/lib/db";
import { borrador } from "@/lib/servicios-api";
import { ErrorServicio, enviarPorGmail } from "@/lib/servicios";

/** Envía el borrador por Gmail (buzón compartido). Solo con llaves que tengan el permiso "enviar". */
export async function POST(_req: Request, ctx: RouteContext<"/api/v1/borradores/[id]/enviar">) {
  return api("enviar", async (actor) => {
    const id = await idDe(ctx.params);
    const m = await get<{ project_id: number }>("SELECT p.project_id FROM messages m JOIN prospects p ON p.id = m.prospect_id WHERE m.id = ?", id);
    if (!m) throw new ErrorServicio("Borrador no encontrado.", 404);
    const r = await enviarPorGmail(actor, m.project_id, [id]);
    if (r.error) throw new ErrorServicio(r.error, 422);
    return { mensaje: r.message, borrador: await borrador(id) };
  });
}
