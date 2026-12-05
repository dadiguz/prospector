import { all, run, tx } from "./db";
import { ASIGNAR_HISTORICO } from "./db/migrations";

/** Una persona o agente del equipo, para avatares y filtros. */
export type Persona = { id: number; nombre: string; correo: string; avatar: string | null; tipo: "humano" | "agente" };

/**
 * Asigna lo que no tiene autor a quien tiene el perfil (crea su usuario si falta). Idempotente:
 * solo toca filas sin autor. La usan migrar-a-postgres y la importación de respaldos de antes de la autoría.
 */
export async function asignarHistorico() {
  await tx(async () => {
    for (const sql of ASIGNAR_HISTORICO.split(";\n")) await run(sql);
  });
}

/** Todo el equipo (personas y agentes), en orden de alta. */
export async function equipo(): Promise<Persona[]> {
  return all<Persona>(
    `SELECT id, COALESCE(NULLIF(name, ''), split_part(email, '@', 1)) nombre, email correo, image avatar, tipo
     FROM users WHERE email IS NOT NULL ORDER BY tipo DESC, id`,
  );
}

/** Mapa id → persona, para pintar avatares sin una consulta por fila. */
export async function equipoPorId(): Promise<Map<number, Persona>> {
  return new Map((await equipo()).map((p) => [p.id, p]));
}

/** "Míos": prospectos que trajo mi búsqueda o carga, o que yo envié o seguí. SQL para `p.id IN (...)`. */
export const SQL_MIOS = `SELECT id FROM prospects WHERE creado_por = ?
  UNION SELECT prospect_id FROM messages WHERE enviado_por = ? OR creado_por = ?
  UNION SELECT prospect_id FROM followups WHERE creado_por = ?
  UNION SELECT m.prospect_id FROM reply_events r JOIN messages m ON m.id = r.message_id WHERE r.creado_por = ?`;

/** Filtro por persona (o "Míos" con mi id) sobre una columna de prospect id; null = sin filtro. */
export const personaSql = (col: string) => `(?::integer IS NULL OR ${col} IN (${SQL_MIOS}))`;
export const personaParams = (uid: number | null) => [uid, uid, uid, uid, uid, uid];
