import { api, cuerpo } from "@/lib/api-v1";
import { registrarSeguimiento } from "@/lib/servicios";

/** Agenda un seguimiento: { prospecto, tipo: correo|whatsapp|llamada|retomar, fecha: AAAA-MM-DD, motivo }. */
export async function POST(req: Request) {
  return api("escribir", async (actor) => ({ id: await registrarSeguimiento(actor, await cuerpo(req)) }), 201);
}
