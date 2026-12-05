import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { dataDir } from "./paths";
import { get, run } from "./db";

/**
 * Secretos (API key de Claude, token de Gmail): sección 14.3.
 * En el servidor (Dokploy):
 *   1) Variable de entorno (ANTHROPIC_API_KEY).
 *   2) En la base, cifrado con AES-256-GCM usando APP_SECRET (variable de entorno).
 * En una Mac sin APP_SECRET (modo local de antes):
 *   3) Llavero del sistema, o archivo cifrado en la carpeta de datos.
 * Nunca en el repo, en logs ni en el perfil; en la base solo cifrado.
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

const kvKey = (name: SecretName) => `secreto:${name}`;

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

export async function getSecret(name: SecretName): Promise<string | null> {
  const env = ENV[name] ? process.env[ENV[name]!] : undefined;
  if (env) return env;
  const key = appKey();
  if (key) {
    const guardado = (await get<{ value: string }>("SELECT value FROM kv WHERE key = ?", kvKey(name)))?.value;
    if (guardado) return descifrar(key, guardado);
    return null;
  }
  return getLocal(name);
}

/** Dónde quedaría guardado (para mostrarlo en Ajustes). */
export function dondeSecreto(name: SecretName): DondeSecreto | null {
  if (ENV[name] && process.env[ENV[name]!]) return "entorno";
  return appKey() ? "base_cifrada" : null;
}

export async function setSecret(name: SecretName, value: string): Promise<DondeSecreto> {
  const key = appKey();
  if (key) {
    await run(
      "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, actualizado_en = datetime('now')",
      kvKey(name), cifrar(key, value),
    );
    return "base_cifrada";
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

export async function deleteSecret(name: SecretName) {
  if (appKey()) {
    await run("DELETE FROM kv WHERE key = ?", kvKey(name));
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
