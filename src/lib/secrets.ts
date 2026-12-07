import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { dataDir } from "./paths";
import { get, run } from "./db";
import { leerPreferencias, type Cual } from "./preferencias";
import { usuarioEnCurso } from "./quien";

/**
 * Secretos (API key de Claude, token de Gmail): sección 14.3.
 * En el servidor (Dokploy):
 *   1) Variable de entorno (ANTHROPIC_API_KEY).
 *   2) En la base, cifrado con AES-256-GCM usando APP_SECRET (variable de entorno).
 * En una Mac sin APP_SECRET (modo local de antes):
 *   3) Llavero del sistema, o archivo cifrado en la carpeta de datos.
 * Nunca en el repo, en logs ni en el perfil; en la base solo cifrado.
 *
 * La API key de Claude tiene una estándar (compartida; la guardada en la base gana a la del entorno)
 * y cada cuenta puede guardar la suya y elegir usarla (solo con APP_SECRET).
 */
const SERVICE = "Prospector";
export type SecretName = "anthropic_api_key" | "gmail_oauth";
export type DondeSecreto = "entorno" | "base_cifrada" | "llavero" | "archivo_cifrado";

const ENV: Partial<Record<SecretName, string>> = { anthropic_api_key: "ANTHROPIC_API_KEY" };

/* ---------- Cifrado con APP_SECRET (servidor) ---------- */

function appKey(): Buffer | null {
  const s = process.env.APP_SECRET;
  return s && s.length >= 16 ? crypto.createHash("sha256").update(s).digest() : null;
}

function cifrar(key: Buffer, texto: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return JSON.stringify({ iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") });
}

function descifrar(key: Buffer, guardado: string): string | null {
  try {
    const { iv, tag, data } = JSON.parse(guardado);
    const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** De quién es un secreto: nadie (el estándar), una cuenta (número) o una clave libre (p. ej. "p:estandar" para el Gmail de un perfil). */
export type Dueno = number | string | null | undefined;
const sufijo = (d: Dueno) => (typeof d === "number" ? `u${d}` : d || "");
const kvKey = (name: SecretName, d?: Dueno) => (sufijo(d) ? `secreto:${name}:${sufijo(d)}` : `secreto:${name}`);

/* ---------- Modo local de antes: llavero o archivo cifrado ---------- */

async function keyring() {
  try {
    const mod = await import("@napi-rs/keyring");
    return mod.Entry;
  } catch {
    return null;
  }
}

const vaultFile = () => path.join(dataDir(), "secretos.enc.json");
function vaultKey(): Buffer {
  const saltFile = path.join(dataDir(), ".sal");
  if (!fs.existsSync(saltFile)) fs.writeFileSync(saltFile, crypto.randomBytes(32), { mode: 0o600 });
  const salt = fs.readFileSync(saltFile);
  return crypto.scryptSync(`${os.userInfo().username}@${os.hostname()}`, salt, 32);
}
function readVault(): Record<string, string> {
  try {
    if (!fs.existsSync(vaultFile())) return {};
    return JSON.parse(descifrar(vaultKey(), fs.readFileSync(vaultFile(), "utf8")) ?? "{}");
  } catch {
    return {};
  }
}
function writeVault(v: Record<string, string>) {
  fs.writeFileSync(vaultFile(), cifrar(vaultKey(), JSON.stringify(v)), { mode: 0o600 });
}

async function getLocal(name: SecretName): Promise<string | null> {
  const Entry = await keyring();
  if (Entry) {
    try {
      const v = new Entry(SERVICE, name).getPassword();
      if (v) return v;
    } catch {
      /* sin llavero: usar archivo */
    }
  }
  return readVault()[name] ?? null;
}

/* ---------- API ---------- */

async function guardadoEnBase(name: SecretName, d?: Dueno): Promise<string | null> {
  const key = appKey();
  if (!key) return null;
  const guardado = (await get<{ value: string }>("SELECT value FROM kv WHERE key = ?", kvKey(name, d)))?.value;
  return guardado ? descifrar(key, guardado) : null;
}

const delEntorno = (name: SecretName) => (ENV[name] ? process.env[ENV[name]!] || null : null);

/** La estándar o la de una cuenta, sin mirar qué eligió nadie. */
export async function getSecretDe(name: SecretName, cual: Cual, uid: number | null): Promise<string | null> {
  if (cual === "mio") return uid ? guardadoEnBase(name, uid) : null;
  if (appKey()) return (await guardadoEnBase(name)) ?? delEntorno(name);
  return delEntorno(name) ?? getLocal(name);
}

/** La que se usa ahora: la de la cuenta en curso si eligió la suya y existe; si no, la estándar. */
export async function getSecret(name: SecretName): Promise<string | null> {
  if (name === "anthropic_api_key") {
    const uid = await usuarioEnCurso();
    if ((await leerPreferencias(uid)).llave === "mio") {
      const mia = await getSecretDe(name, "mio", uid);
      if (mia) return mia;
    }
  }
  return getSecretDe(name, "estandar", null);
}

/** De dónde sale la estándar (para mostrarlo en Ajustes y saber si se puede borrar). */
export async function origenEstandar(name: SecretName): Promise<"base" | "entorno" | "local" | null> {
  if (appKey() && (await guardadoEnBase(name))) return "base";
  if (delEntorno(name)) return "entorno";
  if (!appKey() && (await getLocal(name))) return "local";
  return null;
}

/** Secreto de un dueño concreto (sin respaldo al estándar). Sin APP_SECRET, en el archivo cifrado local. */
export async function getSecretPara(name: SecretName, d: Dueno): Promise<string | null> {
  if (!sufijo(d)) return getSecretDe(name, "estandar", null);
  if (appKey()) return guardadoEnBase(name, d);
  return readVault()[`${name}:${sufijo(d)}`] ?? null;
}

/** ¿Se pueden guardar llaves por cuenta? (hace falta APP_SECRET para cifrarlas). */
export const llavesPorCuenta = () => Boolean(appKey());

export async function setSecret(name: SecretName, value: string, d: Dueno = null): Promise<DondeSecreto> {
  const key = appKey();
  if (key) {
    await run(
      "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, actualizado_en = datetime('now')",
      kvKey(name, d), cifrar(key, value),
    );
    return "base_cifrada";
  }
  if (typeof d === "number") throw new Error("Para guardar una llave propia hace falta APP_SECRET.");
  if (sufijo(d)) {
    writeVault({ ...readVault(), [`${name}:${sufijo(d)}`]: value });
    return "archivo_cifrado";
  }
  const Entry = await keyring();
  if (Entry) {
    try {
      new Entry(SERVICE, name).setPassword(value);
      const v = readVault();
      if (name in v) {
        delete v[name];
        writeVault(v);
      }
      return "llavero";
    } catch {
      /* cae al archivo cifrado */
    }
  }
  writeVault({ ...readVault(), [name]: value });
  return "archivo_cifrado";
}

export async function deleteSecret(name: SecretName, d: Dueno = null) {
  if (appKey() || typeof d === "number") {
    await run("DELETE FROM kv WHERE key = ?", kvKey(name, d));
    return;
  }
  if (sufijo(d)) {
    const v = readVault();
    delete v[`${name}:${sufijo(d)}`];
    writeVault(v);
    return;
  }
  const Entry = await keyring();
  if (Entry) {
    try {
      new Entry(SERVICE, name).deleteCredential();
    } catch {
      /* no existía */
    }
  }
  const v = readVault();
  if (name in v) {
    delete v[name];
    writeVault(v);
  }
}

/**
 * Pasa los secretos del modo local (llavero o archivo) a la base cifrada.
 * Se usa al migrar al servidor: corre en la Mac con APP_SECRET igual al del servidor.
 */
export async function copiarSecretosLocales(): Promise<SecretName[]> {
  const key = appKey();
  if (!key) throw new Error("Falta APP_SECRET.");
  const copiados: SecretName[] = [];
  for (const name of ["anthropic_api_key", "gmail_oauth"] as SecretName[]) {
    const v = await getLocal(name);
    if (v) {
      await setSecret(name, v);
      copiados.push(name);
    }
  }
  return copiados;
}

/** sk-ant-…a1b2 */
export function mask(secret: string): string {
  return secret.length <= 12 ? "••••" : `${secret.slice(0, 7)}…${secret.slice(-4)}`;
}
