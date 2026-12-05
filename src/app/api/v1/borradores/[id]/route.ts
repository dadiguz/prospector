import { z } from "zod";
import { api, cuerpo, idDe } from "@/lib/api-v1";
import { borrador } from "@/lib/servicios-api";
import { editarBorrador, validar } from "@/lib/servicios";

export async function GET(_req: Request, ctx: RouteContext<"/api/v1/borradores/[id]">) {
  return api("leer", async () => borrador(await idDe(ctx.params)));
}

const Cambios = z.object({
  asunto: z.string({ message: "debe ser texto." }).trim().min(1, "no puede ir vacío.").max(300, "máximo 300 caracteres.").optional(),
  cuerpo: z.string({ message: "debe ser texto." }).trim().min(1, "no puede ir vacío.").max(20000, "demasiado largo.").optional(),
});

/** Cambia asunto y/o cuerpo. Se vuelve a validar y regresa a "borrador" (hay que aprobarlo otra vez). */
export async function PATCH(req: Request, ctx: RouteContext<"/api/v1/borradores/[id]">) {
  return api("escribir", async (actor) => {
    const id = await idDe(ctx.params);
    const c = validar(Cambios, await cuerpo(req));
    const actual = await borrador(id);
    await editarBorrador(actor, id, c.asunto ?? actual.asunto, c.cuerpo ?? actual.cuerpo);
    return borrador(id);
  });
}
