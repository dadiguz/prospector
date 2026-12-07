import { z } from "zod";
import { kvJson, kvSet } from "./kv";
import { leerPreferencias } from "./preferencias";
import { usuarioEnCurso } from "./quien";

/** Perfil (sección 14.2). Estándar en kv "perfil"; el de cada cuenta en "perfil:u<id>". Nunca en el repo. */
export const ProfileSchema = z.object({
  nombre: z.string().trim().min(2, "Escribe tu nombre completo"),
  correo: z.string().trim().email("Correo no válido"),
  telefono: z.string().trim().min(8, "Incluye lada, por ejemplo +52 …"),
  empresa: z.string().trim().min(1, "Escribe tu empresa"),
  puesto: z.string().trim().default(""),
});
export type Profile = z.infer<typeof ProfileSchema>;

/**
 * Perfiles: el estándar (kv "perfil"), otros compartidos (kv "perfiles", p. ej. los que llegan al importar)
 * y el privado de cada cuenta (kv "perfil:u<id>", solo lo ve y usa su dueño). Cualquiera edita los compartidos.
 */
export type PerfilCompartido = Profile & { id: string };

const parse = (v: unknown): Profile | null => {
  const p = ProfileSchema.safeParse(v);
  return p.success ? p.data : null;
};

async function otrosCompartidos(): Promise<PerfilCompartido[]> {
  const lista = (await kvJson<unknown[]>("perfiles")) ?? [];
  return lista.flatMap((x) => {
    const p = parse(x);
    const id = (x as { id?: unknown })?.id;
    return p && typeof id === "string" && id ? [{ ...p, id }] : [];
  });
}

/** Los compartidos, el estándar primero. */
export async function perfilesCompartidos(): Promise<PerfilCompartido[]> {
  const estandar = await readProfileDe("estandar", null);
  return [...(estandar ? [{ ...estandar, id: "estandar" }] : []), ...(await otrosCompartidos())];
}

/** Un perfil por su id: "estandar", "mio" (el de uid) o el id de un compartido. */
export async function readProfileDe(cual: string, uid: number | null): Promise<Profile | null> {
  if (cual === "estandar") return parse(await kvJson("perfil", "perfil.json"));
  if (cual === "mio") return uid ? parse(await kvJson(`perfil:u${uid}`)) : null;
  return parse((await otrosCompartidos()).find((x) => x.id === cual) ?? null);
}

/** Clave estable de un perfil (para su Gmail): "estandar", el id de un compartido, o "u<id>" para el privado. */
export const clavePerfil = (cual: string, uid: number | null) => (cual === "mio" ? `u${uid}` : cual);

/** Qué perfil usa quien está en curso: el que eligió si existe; si no, el estándar. */
export async function perfilEnUso(): Promise<{ cual: string; uid: number | null; clave: string; perfil: Profile | null }> {
  const uid = await usuarioEnCurso();
  const cual = (await leerPreferencias(uid)).perfil;
  if (cual !== "estandar") {
    const elegido = await readProfileDe(cual, uid);
    if (elegido) return { cual, uid, clave: clavePerfil(cual, uid), perfil: elegido };
  }
  return { cual: "estandar", uid, clave: "estandar", perfil: await readProfileDe("estandar", null) };
}

export async function readProfile(): Promise<Profile | null> {
  return (await perfilEnUso()).perfil;
}

export async function writeProfile(p: Profile, cual = "estandar", uid: number | null = null) {
  if (cual === "estandar") return kvSet("perfil", JSON.stringify(p));
  if (cual === "mio") {
    if (!uid) throw new Error("Falta el usuario.");
    return kvSet(`perfil:u${uid}`, JSON.stringify(p));
  }
  const lista = await otrosCompartidos();
  if (!lista.some((x) => x.id === cual)) throw new Error("Ese perfil ya no existe.");
  await kvSet("perfiles", JSON.stringify(lista.map((x) => (x.id === cual ? { ...p, id: cual } : x))));
}

/** Agrega un compartido (o actualiza el que tenga el mismo correo). Si no hay estándar, queda como estándar. */
export async function agregarCompartido(p: Profile): Promise<string> {
  const estandar = await readProfileDe("estandar", null);
  if (!estandar) {
    await kvSet("perfil", JSON.stringify(p));
    return "estandar";
  }
  const mismo = (a: Profile) => a.correo.trim().toLowerCase() === p.correo.trim().toLowerCase();
  if (mismo(estandar)) return "estandar";
  const lista = await otrosCompartidos();
  const previo = lista.find(mismo);
  const id = previo?.id ?? `c${Date.now().toString(36)}`;
  await kvSet("perfiles", JSON.stringify(previo ? lista.map((x) => (x.id === id ? { ...p, id } : x)) : [...lista, { ...p, id }]));
  return id;
}

export async function borrarCompartido(id: string) {
  if (id === "estandar" || id === "mio") throw new Error("Ese perfil no se puede borrar.");
  await kvSet("perfiles", JSON.stringify((await otrosCompartidos()).filter((x) => x.id !== id)));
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
