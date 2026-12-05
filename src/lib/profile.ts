import { z } from "zod";
import { kvJson, kvSet } from "./kv";

/** Perfil del usuario (sección 14.2). Vive en la base (kv "perfil"), nunca en el repo. */
export const ProfileSchema = z.object({
  nombre: z.string().trim().min(2, "Escribe tu nombre completo"),
  correo: z.string().trim().email("Correo no válido"),
  telefono: z.string().trim().min(8, "Incluye lada, por ejemplo +52 …"),
  empresa: z.string().trim().min(1, "Escribe tu empresa"),
  puesto: z.string().trim().default(""),
});
export type Profile = z.infer<typeof ProfileSchema>;

export async function readProfile(): Promise<Profile | null> {
  const p = ProfileSchema.safeParse(await kvJson("perfil", "perfil.json"));
  return p.success ? p.data : null;
}

export async function writeProfile(p: Profile) {
  await kvSet("perfil", JSON.stringify(p));
}

/** Ajustes no secretos: presupuesto, tope diario, modelos por nivel. */
export const SettingsSchema = z.object({
  topeDiario: z.number().int().min(1).max(200).default(30),
  presupuestoBusquedaUsd: z.number().min(0.1).max(100).default(3),
  busquedasWebPorCandidato: z.number().int().min(1).max(10).default(4),
  modoEconomico: z.boolean().default(false),
  busquedasSimultaneas: z.number().int().min(1).max(5).default(3),
  diasSeguimiento: z.number().int().min(1).max(60).default(7),
  modelos: z
    .object({
      alto: z.string().default("claude-opus-5-5"),
      medio: z.string().default("claude-sonnet-5-5"),
      bajo: z.string().default("claude-haiku-5-5"),
    })
    .default({ alto: "claude-opus-5-5", medio: "claude-sonnet-5-5", bajo: "claude-haiku-5-5" }),
});
export type Settings = z.infer<typeof SettingsSchema>;

export async function readSettings(): Promise<Settings> {
  const s = SettingsSchema.safeParse(await kvJson("ajustes", "ajustes.json") ?? {});
  return s.success ? s.data : SettingsSchema.parse({});
}

export async function writeSettings(s: Settings) {
  await kvSet("ajustes", JSON.stringify(s));
}
