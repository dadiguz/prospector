import { requireActorApi } from "@/lib/auth/actor";
import { type NextRequest } from "next/server";
import { get } from "@/lib/db";
import { carpetaBrochure } from "@/lib/brochure";
import { leerArchivo } from "@/lib/archivos";

/** Sirve el PDF o una página del brochure de un prospecto. Solo esos nombres de archivo. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/brochure/[prospecto]/[archivo]">) {
  const sesion = await requireActorApi();
  if (sesion.error) return sesion.error;
  const { prospecto, archivo } = await ctx.params;
  const id = Number(prospecto);
  if (!/^\d{1,9}$/.test(prospecto) || !/^(brochure\.pdf|pagina-[1-6]\.png)$/.test(archivo)) return new Response("No encontrado", { status: 404 });
  const f = await leerArchivo(carpetaBrochure(id), archivo);
  if (!f) return new Response("No encontrado", { status: 404 });
  const org = await get<{ nombre: string }>("SELECT o.nombre FROM prospects p JOIN organizations o ON o.id = p.organization_id WHERE p.id = ?", id);
  const base = (org?.nombre ?? "brochure").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  const pdf = archivo.endsWith(".pdf");
  const nombre = pdf ? `${base}.pdf` : `${base}-${archivo}`;
  const descargar = req.nextUrl.searchParams.has("descargar");
  return new Response(new Uint8Array(f.datos), {
    headers: {
      "content-type": pdf ? "application/pdf" : "image/png",
      "content-disposition": `${descargar ? "attachment" : "inline"}; filename="${nombre}"`,
      "cache-control": "no-store",
    },
  });
}
