import { all, get, json } from "./db";
import { getProject, listProjects, listProspects, listReplies, type Canal } from "./queries";
import { readSettings } from "./profile";
import { coincide } from "./text";
import { ErrorServicio } from "./servicios";
import type { Issue } from "./validator";

/**
 * Lecturas de la API /api/v1 (para agentes). Reusan las consultas de la pantalla; aquí solo se
 * eligen los campos y se les da forma estable en JSON. Autoría: ids de users (creado_por, enviado_por…).
 */

const AUTOR = (col: string) =>
  `(SELECT json_build_object('id', u.id, 'nombre', COALESCE(NULLIF(u.name, ''), split_part(u.email, '@', 1)), 'tipo', u.tipo) FROM users u WHERE u.id = ${col})`;
// pg ya entrega el json como objeto.
const autor = (s: unknown) => (s ?? null) as { id: number; nombre: string; tipo: string } | null;

async function proyectoPorSlug(slug: string | null) {
  if (!slug) throw new ErrorServicio("Falta el parámetro proyecto (slug).");
  const p = await getProject(slug);
  if (!p) throw new ErrorServicio("Proyecto no encontrado.", 404);
  return p;
}

export async function proyectos() {
  return (await listProjects()).map((p) => ({
    slug: p.slug, nombre: p.nombre, idea: p.idea, contactados: p.contactados, respuestas: p.respuestas, interesados: p.interesados, borradores: p.borradores,
  }));
}

export async function proyecto(slug: string) {
  const p = await proyectoPorSlug(slug);
  const segmentos = await all<{ id: number; nombre: string; definicion: string; consultas_json: string; prospectos: number; enviados: number }>(
    `SELECT s.id, s.nombre, s.definicion, s.consultas_json,
       (SELECT COUNT(*) FROM prospects p WHERE p.segment_id = s.id) prospectos,
       (SELECT COUNT(*) FROM messages m JOIN prospects p ON p.id = m.prospect_id WHERE p.segment_id = s.id AND m.estado = 'enviado') enviados
     FROM segments s WHERE s.project_id = ? AND s.estado = 'activo' ORDER BY s.id`,
    p.id,
  );
  return {
    slug: p.slug, nombre: p.nombre, idea: p.idea, propuesta_valor: p.propuesta_valor, voz: p.voz,
    segmentos: segmentos.map((s) => ({ id: s.id, nombre: s.nombre, definicion: s.definicion, consultas: json<string[]>(s.consultas_json, []), prospectos: s.prospectos, enviados: s.enviados })),
  };
}

/* ---------- Búsquedas ---------- */

const SQL_BUSQUEDA = `
  SELECT j.id, j.estado, j.mensaje, j.creado_en, j.actualizado_en, j.presupuesto_json, j.actividad_json, r.etiqueta, pr.slug proyecto, ${AUTOR("j.creado_por")} autor,
    (SELECT COUNT(*) FROM prospects p WHERE p.search_run_id = j.search_run_id) encontrados,
    (SELECT COUNT(*) FROM prospects p WHERE p.search_run_id = j.search_run_id AND p.lista = 'A') lista_a,
    (SELECT COUNT(*) FROM prospects p WHERE p.search_run_id = j.search_run_id AND p.lista = 'B') lista_b,
    (SELECT COUNT(*) FROM prospects p WHERE p.search_run_id = j.search_run_id AND p.lista = 'solo_wa_ig') sin_correo,
    (SELECT COUNT(*) FROM prospects p WHERE p.search_run_id = j.search_run_id AND p.lista = 'descartado') descartados,
    COALESCE((SELECT SUM(costo_usd) FROM usage_log u WHERE u.job_id = j.id), 0) costo
  FROM jobs j JOIN projects pr ON pr.id = j.project_id LEFT JOIN search_runs r ON r.id = j.search_run_id`;
type FilaBusqueda = {
  id: number; estado: string; mensaje: string | null; creado_en: string; actualizado_en: string; presupuesto_json: string; actividad_json: string;
  etiqueta: string | null; proyecto: string; autor: string | null; encontrados: number; lista_a: number; lista_b: number; sin_correo: number; descartados: number; costo: number;
};
const formaBusqueda = (r: FilaBusqueda, detalle = false) => {
  const b = json<{ usd?: number; cuantos?: number; segmentId?: number; canal?: string; pais?: string; indicaciones?: string }>(r.presupuesto_json, {});
  return {
    id: r.id, proyecto: r.proyecto, estado: r.estado, etiqueta: r.etiqueta, mensaje: r.mensaje, creado_en: r.creado_en, actualizado_en: r.actualizado_en,
    autor: autor(r.autor), segmento: b.segmentId ?? null, cuantos: b.cuantos ?? null, canal: b.canal ?? "correo", pais: b.pais ?? "México",
    presupuesto_usd: b.usd ?? null, costo_usd: Math.round(r.costo * 100) / 100,
    resultados: { total: r.encontrados, A: r.lista_a, B: r.lista_b, sin_correo: r.sin_correo, descartados: r.descartados },
    ...(detalle ? { indicaciones: b.indicaciones ?? "", actividad: json<{ t: string; texto: string }[]>(r.actividad_json, []).slice(-15) } : {}),
  };
};

export async function busquedas(slug: string | null) {
  const p = await proyectoPorSlug(slug);
  return (await all<FilaBusqueda>(`${SQL_BUSQUEDA} WHERE j.project_id = ? AND j.tipo = 'busqueda' ORDER BY j.id DESC LIMIT 50`, p.id)).map((r) => formaBusqueda(r));
}

export async function busqueda(id: number) {
  const r = await get<FilaBusqueda>(`${SQL_BUSQUEDA} WHERE j.id = ?`, id);
  if (!r) throw new ErrorServicio("Búsqueda no encontrada.", 404);
  return formaBusqueda(r, true);
}

/* ---------- Prospectos ---------- */

const LISTAS = ["todos", "A", "B", "solo_wa_ig", "descartado"];

export async function prospectos(f: { proyecto: string | null; lista?: string | null; canal?: string | null; mios?: boolean; q?: string | null }, yo: number) {
  const p = await proyectoPorSlug(f.proyecto);
  const lista = f.lista ?? "todos";
  if (!LISTAS.includes(lista)) throw new ErrorServicio(`lista: usa ${LISTAS.join(", ")}.`);
  if (f.canal && f.canal !== "correo" && f.canal !== "whatsapp") throw new ErrorServicio("canal: usa correo o whatsapp.");
  const { rows } = await listProspects(p.id, lista, false, null, (f.canal as Canal) || null, f.mios ? yo : null);
  return rows
    .filter((r) => !f.q || coincide(f.q, r.nombre, r.ciudad, r.estado_mx, r.correo, r.whatsapp, r.etiqueta))
    .map((r) => ({
      id: r.id, nombre: r.nombre, ciudad: r.ciudad, estado_mx: r.estado_mx, lista: r.lista, estado: r.estado, score: r.score,
      correo: r.correo, whatsapp: r.whatsapp, busqueda: r.etiqueta, tiene_borrador: r.tiene_borrador > 0, creado_en: r.creado_en,
      creado_por: r.creado_por, enviado_por: r.enviado_por,
    }));
}

export async function prospecto(id: number) {
  const p = await get<{ id: number; proyecto: string; nombre: string; ciudad: string | null; estado_mx: string | null; lista: string; estado: string; score: number | null;
    ficha_json: string; motivo_descarte: string | null; creado_en: string; autor: string | null }>(
    `SELECT p.id, pr.slug proyecto, o.nombre, o.ciudad, o.estado estado_mx, p.lista, p.estado, p.score, p.ficha_json, p.motivo_descarte, p.creado_en, ${AUTOR("p.creado_por")} autor
     FROM prospects p JOIN organizations o ON o.id = p.organization_id JOIN projects pr ON pr.id = p.project_id WHERE p.id = ?`, id);
  if (!p) throw new ErrorServicio("Prospecto no encontrado.", 404);
  const contactos = await all<{ canal: string; valor: string; estado: string | null }>(
    "SELECT c.canal, c.valor, c.estado FROM contacts c JOIN prospects p ON p.organization_id = c.organization_id WHERE p.id = ? ORDER BY c.id", id);
  const evidencia = await all<{ url: string; que_demuestra: string; cita: string | null; tipo: string }>(
    "SELECT url, que_demuestra, cita, tipo FROM evidence WHERE prospect_id = ? ORDER BY id", id);
  const mensajes = await all<{ id: number; canal: string; estado: string; para: string | null; asunto: string; enviado_en: string | null; creado_en: string; creado_por: string | null; enviado_por: string | null }>(
    `SELECT m.id, m.canal, m.estado, m.para, m.asunto, m.enviado_en, m.creado_en, ${AUTOR("m.creado_por")} creado_por, ${AUTOR("m.enviado_por")} enviado_por
     FROM messages m WHERE m.prospect_id = ? AND m.direccion = 'salida' ORDER BY m.id`, id);
  const respuestas = await all<{ id: number; message_id: number; clasificacion: string; fecha: string | null; resumen: string; pide: string | null }>(
    "SELECT r.id, r.message_id, r.clasificacion, r.fecha, r.resumen, r.pide FROM reply_events r JOIN messages m ON m.id = r.message_id WHERE m.prospect_id = ? ORDER BY r.id", id);
  const seguimientos = await all<{ id: number; tipo: string; fecha: string | null; motivo: string; estado: string; autor: string | null }>(
    `SELECT f.id, f.tipo, f.fecha, f.motivo, f.estado, ${AUTOR("f.creado_por")} autor FROM followups f WHERE f.prospect_id = ? ORDER BY f.id`, id);
  const { ficha_json, autor: a, ...resto } = p;
  return {
    ...resto, encontrado_por: autor(a), ficha: json<Record<string, unknown>>(ficha_json, {}), contactos, evidencia,
    mensajes: mensajes.map((m) => ({ ...m, creado_por: autor(m.creado_por), enviado_por: autor(m.enviado_por) })),
    respuestas, seguimientos: seguimientos.map((f) => ({ ...f, autor: autor(f.autor) })),
  };
}

/* ---------- Borradores ---------- */

export async function borrador(id: number) {
  const m = await get<{ id: number; prospecto: number; proyecto: string; estado: string; para: string | null; asunto: string; cuerpo: string; validacion_json: string; aprobado_por: string | null; creado_en: string; autor: string | null }>(
    `SELECT m.id, m.prospect_id prospecto, pr.slug proyecto, m.estado, m.para, m.asunto, m.cuerpo, m.validacion_json, m.aprobado_por, m.creado_en, ${AUTOR("m.creado_por")} autor
     FROM messages m JOIN prospects p ON p.id = m.prospect_id JOIN projects pr ON pr.id = p.project_id WHERE m.id = ? AND m.direccion = 'salida'`, id);
  if (!m) throw new ErrorServicio("Borrador no encontrado.", 404);
  const problemas = json<Issue[]>(m.validacion_json, []);
  return {
    id: m.id, prospecto: m.prospecto, proyecto: m.proyecto, estado: m.estado, para: m.para, asunto: m.asunto, cuerpo: m.cuerpo,
    aprobado_por: m.aprobado_por, creado_en: m.creado_en, creado_por: autor(m.autor), problemas, bloquea_envio: problemas.some((i) => i.nivel === "error"),
  };
}

/* ---------- Respuestas ---------- */

const VISTAS = ["con", "seguir", "sin", "rebotes"];

export async function respuestas(f: { proyecto: string | null; vista?: string | null; mios?: boolean }, yo: number) {
  const p = await proyectoPorSlug(f.proyecto);
  const vista = f.vista ?? "con";
  if (!VISTAS.includes(vista)) throw new ErrorServicio(`vista: usa ${VISTAS.join(", ")}.`);
  const lr = await listReplies(p.id, null, f.mios ? yo : null);
  if (vista === "con" || vista === "rebotes")
    return lr.replies
      .filter((r) => (vista === "rebotes") === (r.clasificacion === "rebote"))
      .map((r) => ({
        id: r.id, prospecto: r.prospect_id, mensaje: r.message_id, nombre: r.nombre, para: r.para, clasificacion: r.clasificacion, fecha: r.fecha,
        resumen: r.resumen, quien_respondio: r.quien_respondio, pide: r.pide, revisada: r.revisado_por_humano === 1, sugerencia: r.sugerencia,
        enviado_por: r.enviado_por, seguimiento_por: r.seguido_por,
      }));
  const dias = (await readSettings()).diasSeguimiento;
  return lr.sinRespuesta
    .filter((s) => vista === "sin" || s.dias >= dias)
    .map((s) => ({ mensaje: s.message_id, nombre: s.nombre, para: s.para, canal: s.canal, dias: s.dias, tanda: s.tanda, sugerencia_seguimiento: s.seguimiento, enviado_por: s.enviado_por }));
}
