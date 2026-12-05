import { requireActorApi } from "@/lib/auth/actor";
import { connection } from "next/server";
import { exportarTodo } from "@/lib/exportar";

/** Descarga todos los datos: un .zip con un JSON por tabla y un manifiesto. Sin secretos. */
export async function GET() {
  const sesion = await requireActorApi();
  if (sesion.error) return sesion.error;
  await connection();
  const fecha = new Date().toISOString().slice(0, 10);
  let datos: Buffer;
  try {
    datos = await exportarTodo();
  } catch (e) {
    return new Response(e instanceof Error ? e.message : String(e), { status: 501, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  return new Response(new Uint8Array(datos), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="prosp-${fecha}.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
