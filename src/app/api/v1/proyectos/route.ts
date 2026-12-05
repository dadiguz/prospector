import { api } from "@/lib/api-v1";
import { proyectos } from "@/lib/servicios-api";

export async function GET() {
  return api("leer", async () => ({ proyectos: await proyectos() }));
}
