import { connection } from "next/server";
import { get } from "@/lib/db";

/** Healthcheck (Docker / Dokploy): responde 200 si la base contesta. Sin sesión. */
export async function GET() {
  await connection();
  try {
    await get("SELECT 1 AS ok");
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
