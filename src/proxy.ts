import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import authConfig from "@/auth.config";

// Instancia ligera (sin base): solo lee el JWT de la cookie. Es un filtro optimista;
// cada server action y cada ruta /api vuelve a validar la sesión con requireActor().
const { auth } = NextAuth(authConfig);

const PUBLICAS = ["/login", "/api/auth", "/api/salud", "/api/v1/openapi.json"];

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const publica = PUBLICAS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  if (req.auth) {
    if (pathname === "/login") return NextResponse.redirect(new URL("/", req.nextUrl.origin));
    return NextResponse.next();
  }
  if (publica) return NextResponse.next();
  const api = pathname.startsWith("/api/");
  // Llaves de API (agentes): las valida la ruta.
  if (api && req.headers.get("authorization")?.startsWith("Bearer ")) return NextResponse.next();
  // APIs y server actions: 401 en vez de redirección.
  if (api || req.headers.has("next-action")) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", req.nextUrl.origin));
});

export const config = {
  // Fuera: estáticos de Next y archivos con extensión (icon.svg, imágenes de public/).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|woff2?)$).*)"],
};
