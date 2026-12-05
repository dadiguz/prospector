import { requireActorApi } from "@/lib/auth/actor";
import { PLANTILLA_PROYECTO, toMarkdown } from "@/lib/project-md";

export async function GET() {
  const sesion = await requireActorApi();
  if (sesion.error) return sesion.error;
  return new Response(toMarkdown(PLANTILLA_PROYECTO), {
    headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": 'attachment; filename="plantilla-proyecto.md"' },
  });
}
