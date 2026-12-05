import { createHash, randomBytes } from "node:crypto";
import { all, get, insert, run } from "./db";
import { DOMINIO } from "@/auth.config";

/** Permisos de una llave. "enviar" nunca va por defecto: hay que marcarlo al crearla. */
export const SCOPES = ["leer", "escribir", "enviar"] as const;
export type Scope = (typeof SCOPES)[number];

export const hashLlave = (llave: string) => createHash("sha256").update(llave).digest("hex");
const PATRON = /^psk_[A-Za-z0-9_-]{43}$/;

/** Usuario agente (no puede entrar con Google: su correo no es del dominio). Lo crea si no existe. */
export async function agentePorNombre(nombre: string): Promise<number> {
  const slug = nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "agente";
  const correo = `${slug}@agentes.${DOMINIO}`;
  const fila = await get<{ id: number; tipo: string }>(
    `INSERT INTO users (name, email, tipo) VALUES (?, ?, 'agente')
     ON CONFLICT (email) DO UPDATE SET name = excluded.name RETURNING id, tipo`,
    nombre.trim(), correo,
  );
  if (!fila || fila.tipo !== "agente") throw new Error("Ese nombre ya es de una persona.");
  return fila.id;
}

/** Crea una llave para el agente. Devuelve la llave completa: solo se muestra esta vez. */
export async function crearLlave(agenteId: number, nombre: string, scopes: Scope[], creadoPor: number): Promise<{ id: number; llave: string }> {
  const llave = `psk_${randomBytes(32).toString("base64url")}`;
  const unicos = [...new Set<Scope>(["leer", ...scopes])];
  const id = await insert(
    "INSERT INTO api_keys (user_id, nombre, prefijo, hash, scopes, creado_por) VALUES (?, ?, ?, ?, ?::text[], ?)",
    agenteId, nombre, llave.slice(0, 8), hashLlave(llave), `{${unicos.join(",")}}`, creadoPor,
  );
  return { id, llave };
}

export async function revocarLlave(id: number) {
  await run("UPDATE api_keys SET revocada_en = now() WHERE id = ? AND revocada_en IS NULL", id);
}

export type LlaveFila = {
  id: number; nombre: string; prefijo: string; scopes: string[]; creado_en: Date; ultimo_uso: Date | null; revocada_en: Date | null;
  agente_id: number; agente: string; avatar: string | null;
};
export async function listarLlaves(): Promise<LlaveFila[]> {
  return all<LlaveFila>(
    `SELECT k.id, k.nombre, k.prefijo, k.scopes, k.creado_en, k.ultimo_uso, k.revocada_en, u.id agente_id, u.name agente, u.image avatar
     FROM api_keys k JOIN users u ON u.id = k.user_id ORDER BY k.revocada_en IS NOT NULL, k.id DESC`,
  );
}

/** Valida una llave del header Authorization. Marca el último uso (a lo más una vez por minuto). */
export async function usuarioDeLlave(llave: string) {
  if (!PATRON.test(llave)) return null;
  const r = await get<{ key_id: number; scopes: string[]; id: number; email: string; name: string | null; image: string | null }>(
    `SELECT k.id key_id, k.scopes, u.id, u.email, u.name, u.image FROM api_keys k JOIN users u ON u.id = k.user_id
     WHERE k.hash = ? AND k.revocada_en IS NULL AND u.tipo = 'agente'`,
    hashLlave(llave),
  );
  if (!r) return null;
  await run("UPDATE api_keys SET ultimo_uso = now() WHERE id = ? AND (ultimo_uso IS NULL OR ultimo_uso < now() - interval '1 minute')", r.key_id);
  return r;
}
