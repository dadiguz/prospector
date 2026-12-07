import { requireActorApi } from "@/lib/auth/actor";
import { NextResponse, type NextRequest } from "next/server";
import { authUrl } from "@/lib/gmail/oauth";
import { clavePerfil, readProfileDe } from "@/lib/profile";

/** Inicia el consentimiento de Google para conectar el Gmail de un perfil (?perfil=estandar|mio|<id>). */
export async function GET(req: NextRequest) {
  const sesion = await requireActorApi();
  if (sesion.error) return sesion.error;
  const volver = (msg: string) => NextResponse.redirect(new URL(`/ajustes?gmail=${encodeURIComponent(msg)}`, req.nextUrl.origin));
  const cual = req.nextUrl.searchParams.get("perfil") || "estandar";
  if (!(await readProfileDe(cual, sesion.actor.id))) return volver("Primero guarda ese perfil.");
  try {
    return NextResponse.redirect(await authUrl(req.nextUrl.origin, clavePerfil(cual, sesion.actor.id)));
  } catch (e) {
    return volver((e as Error).message);
  }
}
