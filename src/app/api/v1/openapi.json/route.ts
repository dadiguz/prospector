import { openapi } from "@/lib/openapi";

/** Pública (sin llave): solo describe la API. */
export function GET() {
  return Response.json(openapi);
}
