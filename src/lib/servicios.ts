import { z } from "zod";
import { audit, get, insert, json, run, tx } from "./db";
import { readProfile, readSettings } from "./profile";
import { buildDraft, contactBlocker, validatorContext } from "./drafts";
import { blocks, validateEmail, type Issue } from "./validator";
import * as gmailApi from "./gmail/api";
import { GmailNotConnected } from "./gmail/oauth";
import { imagenesDeMensaje, nombreLoteDeMensaje } from "./lotes";
import { startSearchJob, type CanalBusqueda } from "./search/engine";
import { NoApiKeyError } from "./llm";

/**
 * Lógica compartida por las acciones de la pantalla (personas) y la API /api/v1 (agentes).
 * Cada función recibe quién la hace; lo que crea o envía queda a su nombre.
 * Los errores de negocio son ErrorServicio (mensaje para mostrar + código HTTP).
 */

export type Autor = { id: number; correo: string };

export class ErrorServicio extends Error {
  constructor(message: string, public status: 403 | 404 | 409 | 422 = 422) {
    super(message);
  }
}

/** Valida con zod; el primer problema sale como ErrorServicio 422 ("campo: mensaje"). */
export function validar<T extends z.ZodType>(esquema: T, datos: unknown): z.output<T> {
  const r = esquema.safeParse(datos);
  if (r.success) return r.data;
  const i = r.error.issues[0];
  throw new ErrorServicio(`${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}`);
}

export async function requirePerfil() {
  const p = await readProfile();
  if (!p) throw new ErrorServicio("Completa tu perfil primero.", 409);
  return p;
}

/* ---------- Borradores ---------- */

/** Crea el borrador de correo de un prospecto (plantilla del proyecto, sin IA). Devuelve el id del mensaje. */
export async function crearBorrador(yo: Autor, prospectId: number, sinVariables = true): Promise<number> {
  const profile = await requirePerfil();
  const p = await get<{ project_id: number; estado: string; lista: string }>("SELECT project_id, estado, lista FROM prospects WHERE id = ?", prospectId);
  if (!p) throw new ErrorServicio("Prospecto no encontrado.", 404);
  if (p.lista === "descartado") throw new ErrorServicio("está descartado.");
  if (!["investigado", "en_espera"].includes(p.estado)) throw new ErrorServicio(p.estado === "borrador" ? "ya tiene borrador." : "ya fue contactado.");
  if (await get("SELECT 1 FROM messages WHERE prospect_id = ? AND estado IN ('borrador','aprobado')", prospectId))
    throw new ErrorServicio("Ya tiene un borrador.");
  const d = await buildDraft(prospectId, profile, { sinVariables });
  if (!d.para) throw new ErrorServicio("No tiene correo verificado. Úsalo como contacto de WhatsApp.");
  const blocker = await contactBlocker(d.para, p.project_id, prospectId);
  if (blocker) throw new ErrorServicio(blocker);
  return await tx(async () => {
    const id = await insert(
      `INSERT INTO messages (prospect_id, canal, direccion, template_id, template_version, para, asunto, cuerpo, cuerpo_original, validacion_json, estado, creado_por)
       VALUES (?, 'correo', 'salida', ?, ?, ?, ?, ?, ?, ?, 'borrador', ?)`,
      prospectId, d.templateId, d.templateVersion, d.para, d.asunto, d.cuerpo, d.cuerpo, JSON.stringify(d.issues), yo.id,
    );
    await run("UPDATE prospects SET estado = 'borrador', actualizado_en = datetime('now') WHERE id = ?", prospectId);
    return id;
  });
}

/** Edita asunto y cuerpo; vuelve a validar y regresa a "borrador" (hay que aprobarlo otra vez). */
export async function editarBorrador(_yo: Autor, id: number, asunto: string, cuerpo: string): Promise<Issue[]> {
  const m = await get<{ project_id: number; ficha_json: string; estado: string }>(
    "SELECT p.project_id, p.ficha_json, m.estado FROM messages m JOIN prospects p ON p.id = m.prospect_id WHERE m.id = ? AND m.direccion = 'salida'", id);
  if (!m) throw new ErrorServicio("Borrador no encontrado.", 404);
  if (!["borrador", "aprobado"].includes(m.estado)) throw new ErrorServicio("Este borrador ya no se puede editar.", 409);
  const issues = validateEmail(asunto, cuerpo, await validatorContext(m.project_id, json(m.ficha_json, {})));
  // La edición guarda el antes (cuerpo_original) y el después: alimenta el aprendizaje de estilo (6.8).
  await run("UPDATE messages SET asunto = ?, cuerpo = ?, validacion_json = ?, estado = 'borrador' WHERE id = ?", asunto, cuerpo, JSON.stringify(issues), id);
  return issues;
}

/** Marca un borrador como aprobado (listo para enviar). No envía. */
export async function aprobarBorrador(yo: Autor, id: number) {
  const m = await get<{ estado: string; para: string | null; validacion_json: string; prospect_id: number; project_id: number }>(
    "SELECT m.estado, m.para, m.validacion_json, m.prospect_id, p.project_id FROM messages m JOIN prospects p ON p.id = m.prospect_id WHERE m.id = ? AND m.direccion = 'salida'", id);
  if (!m) throw new ErrorServicio("Borrador no encontrado.", 404);
  if (!["borrador", "aprobado"].includes(m.estado)) throw new ErrorServicio("Este borrador ya no se puede aprobar.", 409);
  if (!m.para) throw new ErrorServicio("No tiene destinatario.");
  if (blocks(json(m.validacion_json, []))) throw new ErrorServicio("Tiene reglas sin resolver; edítalo primero.");
  const b = await contactBlocker(m.para, m.project_id, m.prospect_id);
  if (b) throw new ErrorServicio(b);
  await run("UPDATE messages SET estado = 'aprobado', aprobado_por = ? WHERE id = ?", yo.correo, id);
  await audit(yo, "borrador_aprobado", `${id} · ${m.para}`);
}

export type BatchRow = { id: number; prospect_id: number; para: string; estado: string; validacion_json: string; nombre: string; asunto: string; cuerpo: string; gmail_draft_id: string | null };

/**
 * Revisión previa a cualquier envío: estado, validador, duplicados y lista de supresión.
 * Recibe exactamente la lista que el usuario vio (sección 9, "aprobación por lote").
 */
export async function checkBatch(projectId: number, messageIds: number[]): Promise<{ rows: BatchRow[] } | { error: string }> {
  const ids = z.array(z.number().int()).min(1).parse(messageIds);
  const problems: string[] = [];
  const rows: BatchRow[] = [];
  for (const id of ids) {
    const r = await get<BatchRow & { para: string | null }>(
      `SELECT m.id, m.prospect_id, m.para, m.estado, m.validacion_json, m.asunto, m.cuerpo, m.gmail_draft_id, o.nombre
       FROM messages m JOIN prospects p ON p.id = m.prospect_id JOIN organizations o ON o.id = p.organization_id WHERE m.id = ? AND p.project_id = ?`, id, projectId);
    if (!r || !["borrador", "aprobado"].includes(r.estado)) { problems.push("Un borrador cambió; recarga la lista."); continue; }
    if (!r.para) { problems.push(`${r.nombre}: sin destinatario.`); continue; }
    if (blocks(json(r.validacion_json, []))) problems.push(`${r.nombre}: tiene reglas sin resolver.`);
    const b = await contactBlocker(r.para, projectId, r.prospect_id);
    if (b) problems.push(`${r.nombre}: ${b}`);
    rows.push(r as BatchRow);
  }
  return problems.length ? { error: problems.join(" ") } : { rows };
}

export const gmailLabel = async (projectId: number) => {
  const p = (await get<{ nombre: string; config_json: string }>("SELECT nombre, config_json FROM projects WHERE id = ?", projectId))!;
  return json<{ gmail?: { etiqueta?: string } }>(p.config_json, {}).gmail?.etiqueta ?? `Prospección/${p.nombre}`;
};

export async function upsertGmailDraft(r: BatchRow, fromName: string, label: string): Promise<string> {
  if (r.gmail_draft_id && (await gmailApi.draftExists(r.gmail_draft_id))) {
    const d = await gmailApi.updateDraft(r.gmail_draft_id, { to: r.para, subject: r.asunto, body: r.cuerpo, fromName, images: await imagenesDeMensaje(r.id) });
    await run("UPDATE messages SET gmail_message_id = ?, gmail_thread_id = ? WHERE id = ?", d.messageId, d.threadId, r.id);
    return d.draftId;
  }
  const d = await gmailApi.createDraft({ to: r.para, subject: r.asunto, body: r.cuerpo, fromName, labelName: label, images: await imagenesDeMensaje(r.id) });
  await run("UPDATE messages SET gmail_draft_id = ?, gmail_message_id = ?, gmail_thread_id = ? WHERE id = ?", d.draftId, d.messageId, d.threadId, r.id);
  return d.draftId;
}

/** Revisa en Gmail si ya hubo hilos con ese correo o dominio (sección 3.4, regla 1). */
export async function gmailPriorProblems(rows: BatchRow[]): Promise<string[]> {
  const out: string[] = [];
  for (const r of rows) {
    const t = await gmailApi.priorThread(r.para);
    const own = (await get<{ c: number }>("SELECT COUNT(*) c FROM messages WHERE id = ? AND gmail_thread_id = ?", r.id, t ?? ""))!.c;
    if (t && !own) out.push(`${r.nombre}: ya hay un hilo en Gmail con ${r.para} o su dominio.`);
  }
  return out;
}

/* ---------- Envío ---------- */

export type ResultadoEnvio = { ok?: boolean; enviados?: number; message?: string; error?: string; detener?: boolean };

/**
 * Envía por Gmail. La pantalla manda uno por uno para mostrar el avance; `verificar` revisa
 * solo el primero de la tanda (redirecciones y firma), como antes.
 */
export async function enviarPorGmail(yo: Autor, projectId: number, messageIds: number[], opts: { verificar?: boolean } = {}): Promise<ResultadoEnvio> {
  const verificar = opts.verificar ?? true;
  const profile = await requirePerfil();
  const check = await checkBatch(projectId, messageIds);
  // Hilo previo, supresión o reglas solo afectan a ese correo.
  if ("error" in check) return { error: check.error };
  const label = await gmailLabel(projectId);
  const tanda = `Tanda ${new Date().toLocaleDateString("es-MX", { day: "2-digit", month: "short" })}`;
  const enviados: string[] = [];
  let verificacion = "";
  try {
    const prior = await gmailPriorProblems(check.rows);
    if (prior.length) return { error: prior.join(" ") };
    const from = await gmailApi.account();
    const firma = Boolean(await gmailApi.signature());
    for (const r of check.rows) {
      const draftId = await upsertGmailDraft(r, profile.nombre, label);
      const s = await gmailApi.sendDraft(draftId, label);
      await run(
        "UPDATE messages SET estado = 'enviado', enviado_en = datetime('now','localtime'), aprobado_por = ?, enviado_por = ?, tanda = ?, gmail_message_id = ?, gmail_thread_id = ?, enviado_desde = ? WHERE id = ?",
        from, yo.id, await nombreLoteDeMensaje(r.id) ?? tanda, s.messageId, s.threadId, from.toLowerCase(), r.id,
      );
      await run("UPDATE prospects SET estado = 'enviado', actualizado_en = datetime('now') WHERE id = ?", r.prospect_id);
      await audit(yo, "correo_enviado", `${r.para} · ${r.asunto} · desde ${from}`);
      enviados.push(r.para);
      if (enviados.length === 1 && verificar) {
        const v = await gmailApi.verifySent(s.messageId, firma);
        verificacion = v.ok ? "El primero salió limpio: sin redirecciones y con firma." : `Revisa el primero: ${v.problemas.join("; ")}.`;
        await run("UPDATE messages SET verificacion = ? WHERE id = ?", verificacion, r.id);
        if (!firma) verificacion += " Tu cuenta de Gmail no tiene firma configurada.";
      }
    }
  } catch (e) {
    // Gmail desconectado, límite de Gmail, caída del servicio o sin red: no tiene caso seguir con los demás.
    const st = e instanceof gmailApi.GmailError ? e.status : 0;
    const detener = e instanceof GmailNotConnected || st === 429 || st === 401 || st >= 500 || /quota|rate ?limit|límite|fetch failed|network/i.test((e as Error).message);
    return { error: `${enviados.length ? `Se enviaron ${enviados.length}; luego falló: ` : ""}${(e as Error).message}`, detener };
  }
  return { ok: true, enviados: enviados.length, message: `${enviados.length} enviado(s) desde ${await gmailApi.account()}. ${verificacion}` };
}

/* ---------- Búsquedas ---------- */

export const BusquedaInput = z.object({
  segmento: z.coerce.number({ message: "Falta el segmento (id)." }).int().positive("Falta el segmento (id)."),
  cuantos: z.coerce.number({ message: "debe ser un número." }).int("debe ser entero.").default(10).transform((n) => Math.max(1, Math.min(25, n))),
  presupuesto: z.coerce.number({ message: "debe ser un número (US$)." }).optional(),
  canal: z.enum(["correo", "whatsapp", "cualquiera"], { message: "usa correo, whatsapp o cualquiera." }).default("correo"),
  indicaciones: z.string({ message: "debe ser texto." }).max(2000, "máximo 2000 caracteres.").default(""),
  pais: z.string({ message: "debe ser texto." }).max(60, "demasiado largo.").default("México"),
});

/** Lanza una búsqueda (cuesta dinero: usa Claude). Devuelve el id del job. */
export async function iniciarBusqueda(yo: Autor, input: z.input<typeof BusquedaInput> | Record<string, unknown>): Promise<number> {
  await requirePerfil();
  const b = validar(BusquedaInput, input);
  const presupuesto = Math.max(0.2, Math.min(50, b.presupuesto ?? (await readSettings()).presupuestoBusquedaUsd));
  if (!(await get("SELECT 1 FROM segments WHERE id = ? AND estado = 'activo'", b.segmento))) throw new ErrorServicio("Segmento no encontrado.", 404);
  try {
    return await startSearchJob(yo, b.segmento, b.cuantos, presupuesto, b.canal as CanalBusqueda, b.indicaciones, b.pais);
  } catch (e) {
    if (e instanceof NoApiKeyError) throw new ErrorServicio(e.message, 409);
    throw e;
  }
}

/* ---------- Seguimientos ---------- */

export const SeguimientoInput = z.object({
  prospecto: z.coerce.number({ message: "falta el id del prospecto." }).int().positive("falta el id del prospecto."),
  tipo: z.enum(["correo", "whatsapp", "llamada", "retomar"], { message: "usa correo, whatsapp, llamada o retomar." }),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha va como AAAA-MM-DD.").nullish(),
  motivo: z.string({ message: "debe ser texto." }).trim().max(500, "máximo 500 caracteres.").default(""),
});

/** Agenda un seguimiento (llamada, correo, WhatsApp o retomar) a nombre de quien lo pide. */
export async function registrarSeguimiento(yo: Autor, input: z.input<typeof SeguimientoInput> | Record<string, unknown>): Promise<number> {
  const f = validar(SeguimientoInput, input);
  if (!(await get("SELECT 1 FROM prospects WHERE id = ?", f.prospecto))) throw new ErrorServicio("Prospecto no encontrado.", 404);
  return insert("INSERT INTO followups (prospect_id, tipo, fecha, motivo, creado_por) VALUES (?, ?, ?, ?, ?)", f.prospecto, f.tipo, f.fecha ?? null, f.motivo, yo.id);
}

