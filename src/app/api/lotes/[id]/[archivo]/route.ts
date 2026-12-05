import { requireActorApi } from "@/lib/auth/actor";
import { connection } from "next/server";
import { carpetaLote } from "@/lib/lotes";
import { leerArchivo } from "@/lib/archivos";

export async function GET(_: Request, ctx: RouteContext<"/api/lotes/[id]/[archivo]">) {
  const sesion = await requireActorApi();
  if (sesion.error) return sesion.error;
  await connection();
  const { id, archivo } = await ctx.params;
  if (!/^\d{1,9}$/.test(id) || !/^img-\d+\.jpg$/.test(archivo)) return new Response("No encontrado", { status: 404 });
  const f = await leerArchivo(carpetaLote(Number(id)), archivo);
  if (!f) return new Response("No encontrado", { status: 404 });
  return new Response(new Uint8Array(f.datos), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" } });
}
