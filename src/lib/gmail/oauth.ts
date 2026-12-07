import crypto from "node:crypto";
import { z } from "zod";
import { getSecretPara, setSecret, deleteSecret } from "../secrets";
import { perfilEnUso } from "../profile";

/**
 * OAuth de Google para la API de Gmail (sección 3.4, camino "API directa").
 * Cada perfil conecta su propio Gmail; se envía y se leen respuestas con el Gmail del perfil en uso.
 * Cliente OAuth: el del login (AUTH_GOOGLE_ID/SECRET, tipo Web) si existe; si no, el que se guarde en Ajustes.
 * Tokens cifrados por perfil (secreto "gmail_oauth:p:<perfil>"), nunca en archivos del repo.
 */
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.modify"]; // leer hilos, borradores, enviar, etiquetas. No borra.

const Cliente = z.object({ clientId: z.string(), clientSecret: z.string() });
const Conexion = z.object({
  refreshToken: z.string().optional(),
  email: z.string().optional(),
  conectadoEn: z.string().optional(),
  clientId: z.string().optional(),
});
export type GmailStored = z.infer<typeof Cliente> & z.infer<typeof Conexion>;

const duenoDe = (perfil: string) => `p:${perfil}`;
const leer = <T extends z.ZodType>(raw: string | null, s: T): z.output<T> | null => {
  if (!raw) return null;
  try {
    return s.parse(JSON.parse(raw));
  } catch {
    return null;
  }
};

/** El cliente OAuth y de dónde sale: "app" (variables del servidor) o "guardado" (Ajustes). */
export async function clienteOAuth(): Promise<(z.infer<typeof Cliente> & { origen: "app" | "guardado" }) | null> {
  const id = process.env.GMAIL_CLIENT_ID || process.env.AUTH_GOOGLE_ID;
  const secret = process.env.GMAIL_CLIENT_SECRET || process.env.AUTH_GOOGLE_SECRET;
  if (id && secret) return { clientId: id, clientSecret: secret, origen: "app" };
  const g = leer(await getSecretPara("gmail_oauth", null), Cliente);
  return g ? { ...g, origen: "guardado" } : null;
}

/** La conexión de un perfil. El estándar hereda la conexión de antes (un solo Gmail para todo). */
async function conexion(perfil: string) {
  const c = leer(await getSecretPara("gmail_oauth", duenoDe(perfil)), Conexion);
  if (c?.refreshToken || perfil !== "estandar") return c;
  const vieja = leer(await getSecretPara("gmail_oauth", null), Conexion);
  return vieja?.refreshToken ? vieja : c;
}

const clavePorDefecto = async (perfil?: string) => perfil ?? (await perfilEnUso()).clave;

/** Cliente + conexión del perfil (por defecto, el que está en uso). */
export async function readGmail(perfil?: string): Promise<GmailStored | null> {
  const cli = await clienteOAuth();
  if (!cli) return null;
  const c = await conexion(await clavePorDefecto(perfil));
  // Un token emitido para otro cliente no sirve con este.
  if (c?.clientId && c.clientId !== cli.clientId) return { clientId: cli.clientId, clientSecret: cli.clientSecret };
  return { clientId: cli.clientId, clientSecret: cli.clientSecret, ...(c ?? {}) };
}

export async function saveClient(clientId: string, clientSecret: string) {
  await setSecret("gmail_oauth", JSON.stringify({ clientId, clientSecret }));
}

export async function gmailStatus(perfil?: string): Promise<{ configurado: boolean; conectado: boolean; email?: string; clienteDeApp: boolean }> {
  const cli = await clienteOAuth();
  const g = await readGmail(perfil);
  return { configurado: Boolean(cli), conectado: Boolean(g?.refreshToken), email: g?.email, clienteDeApp: cli?.origen === "app" };
}

/* PKCE + state en memoria (un solo proceso; expiran a los 10 minutos). */
type Pendiente = { verifier: string; redirectUri: string; at: number; perfil: string };
const g = globalThis as unknown as { __gmailPending?: Map<string, Pendiente>; __gmailTokens?: Map<string, { token: string; exp: number }> };
const pending = (g.__gmailPending ??= new Map());
const tokens = (g.__gmailTokens ??= new Map());

export async function authUrl(origin: string, perfil: string): Promise<string> {
  const cfg = await clienteOAuth();
  if (!cfg) throw new Error("Falta el cliente OAuth de Google.");
  const state = crypto.randomBytes(24).toString("base64url");
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const redirectUri = `${origin}/api/gmail/callback`;
  for (const [k, v] of pending) if (Date.now() - v.at > 10 * 60_000) pending.delete(k);
  pending.set(state, { verifier, redirectUri, at: Date.now(), perfil });
  const p = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GMAIL_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

/** Guarda la conexión en el perfil que la pidió. Devuelve el correo conectado y el perfil. */
export async function handleCallback(state: string, code: string): Promise<{ email: string; perfil: string }> {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || Date.now() - p.at > 10 * 60_000) throw new Error("La solicitud expiró o no es válida. Vuelve a conectar desde Ajustes.");
  const cfg = await clienteOAuth();
  if (!cfg) throw new Error("Falta el cliente OAuth de Google.");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: p.redirectUri,
      grant_type: "authorization_code",
      code_verifier: p.verifier,
    }),
  });
  const tok = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !tok.access_token) throw new Error(`Google rechazó la conexión: ${tok.error_description ?? tok.error ?? res.status}`);
  if (!tok.refresh_token) throw new Error("Google no entregó un token de actualización. Quita el acceso de Prospector en tu cuenta de Google y vuelve a conectar.");
  tokens.set(p.perfil, { token: tok.access_token, exp: Date.now() + (tok.expires_in ?? 3600) * 1000 - 60_000 });
  const prof = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { authorization: `Bearer ${tok.access_token}` } });
  const email = ((await prof.json()) as { emailAddress?: string }).emailAddress ?? "";
  await setSecret("gmail_oauth", JSON.stringify({ refreshToken: tok.refresh_token, email, conectadoEn: new Date().toISOString(), clientId: cfg.clientId }), duenoDe(p.perfil));
  return { email, perfil: p.perfil };
}

export class GmailNotConnected extends Error {
  constructor() {
    super("Gmail no está conectado en este perfil. Conéctalo en Ajustes.");
  }
}

export async function accessToken(perfil?: string): Promise<string> {
  const clave = await clavePorDefecto(perfil);
  const cache = tokens.get(clave);
  if (cache && cache.exp > Date.now()) return cache.token;
  const cfg = await readGmail(clave);
  if (!cfg?.refreshToken) throw new GmailNotConnected();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: "refresh_token" }),
  });
  const tok = (await res.json()) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !tok.access_token) {
    if (tok.error === "invalid_grant") {
      await deleteSecret("gmail_oauth", duenoDe(clave));
      throw new Error("Google revocó el acceso. Vuelve a conectar Gmail en Ajustes.");
    }
    throw new Error(`No se pudo renovar el acceso a Gmail (${tok.error ?? res.status}).`);
  }
  tokens.set(clave, { token: tok.access_token, exp: Date.now() + (tok.expires_in ?? 3600) * 1000 - 60_000 });
  return tok.access_token;
}

/** Revoca el acceso en Google y borra la conexión del perfil. */
export async function disconnect(perfil: string) {
  const cfg = await readGmail(perfil);
  if (cfg?.refreshToken) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(cfg.refreshToken)}`, { method: "POST" }).catch(() => null);
  }
  tokens.delete(perfil);
  await deleteSecret("gmail_oauth", duenoDe(perfil));
  if (perfil === "estandar") {
    // La conexión de antes (sin perfil) también se quita; el cliente guardado se conserva.
    const cli = leer(await getSecretPara("gmail_oauth", null), Cliente);
    if (cli) await saveClient(cli.clientId, cli.clientSecret);
  }
}
