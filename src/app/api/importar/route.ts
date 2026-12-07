import { requireActorApi } from "@/lib/auth/actor";
import { connection } from "next/server";
import { importarTodo, leerZip } from "@/lib/importar";
import { esRespaldoV1, importarV1 } from "@/lib/importar-v1";

/** Recibe un .zip de "Exportar todo" (de esta versión o de la de SQLite) y reemplaza los datos (guarda antes una copia de lo actual). */
export async function POST(req: Request) {
  const sesion = await requireActorApi();
  if (sesion.error) return sesion.error;
  await connection();
  const fd = await req.formData().catch(() => null);
  const f = fd?.get("archivo");
  if (!(f instanceof File) || f.size === 0) return Response.json({ error: "Elige el .zip del respaldo." }, { status: 400 });
  try {
    const buf = Buffer.from(await f.arrayBuffer());
    const entradas = leerZip(buf);
    if (esRespaldoV1(entradas)) {
      const r = await importarV1(entradas, sesion.actor.id);
      return Response.json({ ok: true, prospectos: r.prospectos, perfil: r.perfil });
    }
    const r = await importarTodo(buf);
    return Response.json({ ok: true, prospectos: r.prospectos });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
