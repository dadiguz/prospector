/**
 * Migraciones de Postgres. Cada entrada se aplica una vez, en orden, dentro de una transacción.
 * Nunca edites una migración ya publicada: agrega una nueva.
 * La 1 crea funciones con nombre y comportamiento de SQLite (datetime, json_extract, group_concat…)
 * para que el SQL de la app corra igual. String.raw: las barras invertidas del SQL se quedan tal cual.
 */
/**
 * Lo creado antes de que hubiera usuarios es de quien tiene el perfil (kv "perfil"): se crea su fila en
 * users si falta (Auth.js la encuentra por correo cuando entra con Google) y se le asigna lo que no tiene autor.
 * Lo usa la migración 4 y asignarHistorico() (migrar-a-postgres, importar respaldos viejos). Sentencias separadas por ";\n".
 */
const DUENO = `(SELECT u.id FROM users u JOIN kv ON kv.key = 'perfil' AND u.email = lower(trim(kv.value::json->>'correo')))`;
/** Tablas con columna creado_por. */
export const TABLAS_CON_AUTOR = ["search_runs", "jobs", "prospects", "reply_events", "followups", "lotes", "cargas", "labels", "messages"];
export const ASIGNAR_HISTORICO = [
  `INSERT INTO users (name, email)
   SELECT COALESCE(NULLIF(trim(value::json->>'nombre'), ''), split_part(value::json->>'correo', '@', 1)), lower(trim(value::json->>'correo'))
   FROM kv WHERE key = 'perfil' AND position('@' in COALESCE(value::json->>'correo', '')) > 1
   ON CONFLICT (email) DO NOTHING`,
  ...TABLAS_CON_AUTOR.map(
    (t) => `UPDATE ${t} SET creado_por = ${DUENO} WHERE creado_por IS NULL`,
  ),
  `UPDATE messages SET enviado_por = ${DUENO} WHERE enviado_por IS NULL AND estado = 'enviado' AND direccion = 'salida'`,
  `UPDATE audit_log SET usuario_id = ${DUENO} WHERE usuario_id IS NULL`,
].join(";\n");

export const migrations: { id: number; name: string; sql: string }[] = [
  {
    id: 1,
    name: "compat",
    sql: String.raw`
-- Funciones con nombre y comportamiento de SQLite, para que el SQL de la app corra igual en Postgres.
-- Fechas: texto 'YYYY-MM-DD HH:MM:SS' en UTC, como datetime('now') de SQLite.
CREATE OR REPLACE FUNCTION _sqlite_ts(base text, mods text[]) RETURNS timestamp LANGUAGE plpgsql STABLE AS $$
DECLARE t timestamp; m text;
BEGIN
  IF base IS NULL THEN RETURN NULL; END IF;
  IF lower(base) = 'now' THEN t := (now() AT TIME ZONE 'UTC');
  ELSE BEGIN t := replace(base, 'Z', '')::timestamp; EXCEPTION WHEN others THEN RETURN NULL; END;
  END IF;
  FOREACH m IN ARRAY coalesce(mods, '{}') LOOP
    m := lower(trim(m));
    IF m = 'localtime' THEN t := (t AT TIME ZONE 'UTC') AT TIME ZONE coalesce(nullif(current_setting('app.zona', true), ''), 'America/Mexico_City');
    ELSIF m = 'utc' THEN NULL;
    ELSIF m = 'start of day' THEN t := date_trunc('day', t);
    ELSIF m = 'start of month' THEN t := date_trunc('month', t);
    ELSIF m ~ '^[+-]?\s*[0-9.]+\s+[a-z]+$' THEN t := t + m::interval;
    END IF;
  END LOOP;
  RETURN t;
END $$;

CREATE OR REPLACE FUNCTION datetime(base text, VARIADIC mods text[] DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS
$$ SELECT to_char(_sqlite_ts(base, mods), 'YYYY-MM-DD HH24:MI:SS') $$;
CREATE OR REPLACE FUNCTION date(base text, VARIADIC mods text[] DEFAULT '{}') RETURNS text LANGUAGE sql STABLE AS
$$ SELECT to_char(_sqlite_ts(base, mods), 'YYYY-MM-DD') $$;
CREATE OR REPLACE FUNCTION julianday(base text, VARIADIC mods text[] DEFAULT '{}') RETURNS double precision LANGUAGE sql STABLE AS
$$ SELECT extract(epoch FROM _sqlite_ts(base, mods)) / 86400.0 + 2440587.5 $$;

-- JSON guardado como texto.
CREATE OR REPLACE FUNCTION json_extract(doc text, ruta text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN doc IS NULL OR doc = '' THEN NULL ELSE (doc::jsonb) #>> string_to_array(regexp_replace(ruta, '^\$\.?', ''), '.') END $$;
CREATE OR REPLACE FUNCTION json_each(doc text) RETURNS TABLE (key text, value text) LANGUAGE sql IMMUTABLE AS
$$ SELECT e.key::text, e.value FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(coalesce(nullif(doc,''),'[]')::jsonb) = 'array' THEN coalesce(nullif(doc,''),'[]')::jsonb ELSE '[]'::jsonb END) WITH ORDINALITY e(value, key) $$;
CREATE OR REPLACE FUNCTION json_array_length(doc text) RETURNS integer LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN doc IS NULL OR doc = '' THEN 0 ELSE jsonb_array_length(doc::jsonb) END $$;

-- Agregados.
CREATE OR REPLACE FUNCTION _gc_sfunc(acc text, val text, sep text) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN val IS NULL THEN acc WHEN acc IS NULL THEN val ELSE acc || sep || val END $$;
CREATE OR REPLACE FUNCTION _gc_sfunc1(acc text, val text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT _gc_sfunc(acc, val, ',') $$;
DROP AGGREGATE IF EXISTS group_concat(text, text);
CREATE AGGREGATE group_concat(text, text) (sfunc = _gc_sfunc, stype = text);
DROP AGGREGATE IF EXISTS group_concat(text);
CREATE AGGREGATE group_concat(text) (sfunc = _gc_sfunc1, stype = text);
CREATE OR REPLACE FUNCTION _sumb(acc bigint, val boolean) RETURNS bigint LANGUAGE sql IMMUTABLE AS
$$ SELECT coalesce(acc, 0) + CASE WHEN val THEN 1 ELSE 0 END $$;
DROP AGGREGATE IF EXISTS sum(boolean);
CREATE AGGREGATE sum(boolean) (sfunc = _sumb, stype = bigint);
`,
  },
  {
    id: 2,
    name: "esquema",
    sql: String.raw`
CREATE TABLE projects (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  nombre TEXT NOT NULL,
  idea TEXT NOT NULL DEFAULT '',
  propuesta_valor TEXT NOT NULL DEFAULT '',
  voz TEXT NOT NULL DEFAULT '',
  metrica_principal TEXT NOT NULL DEFAULT '',
  conversion TEXT NOT NULL DEFAULT '',
  meta_actual TEXT NOT NULL DEFAULT '',
  config_json TEXT NOT NULL DEFAULT '{}',
  estado TEXT NOT NULL DEFAULT 'activo',
  creado_en TEXT NOT NULL DEFAULT datetime('now')
);
CREATE TABLE project_sources (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('dir','archivo','url','texto')),
  ruta TEXT NOT NULL,
  hash TEXT,
  ultima_lectura TEXT,
  exclusiones_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE product_facts (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  afirmacion TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('si_afirmar','no_afirmar','no_mencionar','pendiente')),
  evidencia TEXT NOT NULL DEFAULT '',
  terminos_json TEXT NOT NULL DEFAULT '[]',
  verificado_en TEXT,
  verificado_por TEXT
);
CREATE TABLE hooks (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  clave TEXT NOT NULL,
  nombre TEXT NOT NULL,
  formula TEXT NOT NULL,
  multiplicador INTEGER NOT NULL DEFAULT 100,
  redondeo INTEGER NOT NULL DEFAULT 100,
  frase TEXT NOT NULL,
  supuestos_json TEXT NOT NULL DEFAULT '[]',
  condicion TEXT NOT NULL DEFAULT '',
  UNIQUE (project_id, clave)
);
CREATE TABLE disqualifiers (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  regla TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('duro','blando')),
  deteccion TEXT NOT NULL DEFAULT '',
  origen TEXT NOT NULL DEFAULT ''
);
CREATE TABLE icp_attributes (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  clave TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  peso INTEGER NOT NULL,
  origen TEXT NOT NULL DEFAULT 'manual' CHECK (origen IN ('manual','aprendido')),
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (project_id, clave, version)
);
CREATE TABLE templates (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  clave TEXT NOT NULL,
  canal TEXT NOT NULL DEFAULT 'correo',
  asunto TEXT NOT NULL DEFAULT '',
  cuerpo TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  estado TEXT NOT NULL DEFAULT 'activa'
);
CREATE TABLE segments (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  definicion TEXT NOT NULL,
  consultas_json TEXT NOT NULL DEFAULT '[]',
  hook_id INTEGER REFERENCES hooks(id),
  template_id INTEGER REFERENCES templates(id),
  responsable TEXT,
  estado TEXT NOT NULL DEFAULT 'activo'
);
CREATE TABLE territories (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  usuario TEXT NOT NULL,
  incluidos_json TEXT NOT NULL DEFAULT '["*"]',
  excluidos_json TEXT NOT NULL DEFAULT '[]',
  excepciones_json TEXT NOT NULL DEFAULT '[]',
  vigente_desde TEXT NOT NULL DEFAULT date('now'),
  motivo TEXT NOT NULL DEFAULT ''
);
CREATE TABLE organizations (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  nombre TEXT NOT NULL,
  nombre_norm TEXT NOT NULL,
  dominios_json TEXT NOT NULL DEFAULT '[]',
  ciudad TEXT,
  estado TEXT,
  pais TEXT NOT NULL DEFAULT 'MX',
  tipo TEXT
);
CREATE INDEX organizations_nombre_norm ON organizations(nombre_norm);
CREATE TABLE contacts (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  nombre TEXT,
  cargo TEXT,
  canal TEXT NOT NULL CHECK (canal IN ('correo','whatsapp','telefono','instagram')),
  valor TEXT NOT NULL,
  tipo_buzon TEXT CHECK (tipo_buzon IN ('nominal','operativo','generico')),
  url_fuente TEXT,
  fecha_visto TEXT,
  mx_ok INTEGER,
  estado TEXT NOT NULL DEFAULT 'valido' CHECK (estado IN ('valido','reboto','no_usar')),
  nota TEXT
);
CREATE INDEX contacts_valor ON contacts(valor);
CREATE TABLE search_runs (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  segment_id INTEGER REFERENCES segments(id),
  etiqueta TEXT NOT NULL,
  algorithm_version_id INTEGER,
  enfoque TEXT NOT NULL DEFAULT '',
  territorio TEXT NOT NULL DEFAULT '',
  pedidos INTEGER NOT NULL DEFAULT 10,
  limites_json TEXT NOT NULL DEFAULT '[]',
  fecha TEXT NOT NULL DEFAULT datetime('now'),
  origen TEXT NOT NULL DEFAULT 'busqueda' CHECK (origen IN ('busqueda','importado','manual'))
);
CREATE TABLE prospects (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  organization_id INTEGER NOT NULL REFERENCES organizations(id),
  segment_id INTEGER REFERENCES segments(id),
  search_run_id INTEGER REFERENCES search_runs(id),
  ficha_json TEXT NOT NULL DEFAULT '{}',
  atributos_json TEXT NOT NULL DEFAULT '{}',
  score INTEGER,
  score_detalle_json TEXT NOT NULL DEFAULT '[]',
  score_version INTEGER,
  lista TEXT NOT NULL CHECK (lista IN ('A','B','solo_wa_ig','descartado')),
  motivo_descarte TEXT,
  estado TEXT NOT NULL DEFAULT 'investigado',
  responsable TEXT,
  no_contactar_antes_de TEXT,
  creado_en TEXT NOT NULL DEFAULT datetime('now'),
  actualizado_en TEXT NOT NULL DEFAULT datetime('now')
);
CREATE INDEX prospects_project ON prospects(project_id, lista, estado);
CREATE TABLE evidence (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  que_demuestra TEXT NOT NULL DEFAULT '',
  cita TEXT,
  fecha_leido TEXT,
  tipo TEXT NOT NULL DEFAULT 'verificado' CHECK (tipo IN ('verificado','suposicion'))
);
CREATE TABLE messages (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id),
  canal TEXT NOT NULL DEFAULT 'correo',
  direccion TEXT NOT NULL DEFAULT 'salida' CHECK (direccion IN ('salida','entrada')),
  template_id INTEGER REFERENCES templates(id),
  template_version INTEGER,
  para TEXT,
  asunto TEXT NOT NULL DEFAULT '',
  cuerpo TEXT NOT NULL DEFAULT '',
  cuerpo_original TEXT,
  validacion_json TEXT NOT NULL DEFAULT '[]',
  estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador','aprobado','enviado','fallo','descartado')),
  tanda TEXT,
  con_enlaces INTEGER NOT NULL DEFAULT 0,
  gmail_draft_id TEXT,
  gmail_message_id TEXT,
  gmail_thread_id TEXT,
  aprobado_por TEXT,
  enviado_en TEXT,
  creado_en TEXT NOT NULL DEFAULT datetime('now')
, verificacion TEXT, seguimiento TEXT, lote_id INTEGER);
CREATE INDEX messages_estado ON messages(estado);
CREATE TABLE reply_events (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  fecha TEXT,
  clasificacion TEXT NOT NULL CHECK (clasificacion IN
    ('interesado','acuse','no_ahora','no','rebote','auto_respuesta','vacia','baja','otro')),
  confianza DOUBLE PRECISION,
  resumen TEXT NOT NULL DEFAULT '',
  quien_respondio TEXT,
  en_copia TEXT,
  pide TEXT CHECK (pide IN ('info','llamada','reunion','nada')),
  sugerencia TEXT,
  revisado_por_humano INTEGER NOT NULL DEFAULT 0
, gmail_message_id TEXT, creado_en TEXT);
CREATE TABLE followups (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('correo','whatsapp','llamada','retomar')),
  fecha TEXT,
  motivo TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'pendiente'
);
CREATE TABLE labels (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'usuario' CHECK (tipo IN ('sistema','usuario')),
  gmail_label_id TEXT, color TEXT, search_run_id INTEGER REFERENCES search_runs(id) ON DELETE CASCADE,
  UNIQUE (project_id, nombre)
);
CREATE TABLE label_links (
  label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
  prospect_id INTEGER REFERENCES prospects(id) ON DELETE CASCADE,
  message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE
);
CREATE TABLE suppression_list (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  valor TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('correo','dominio','telefono')),
  alcance TEXT NOT NULL DEFAULT 'global' CHECK (alcance IN ('proyecto','global')),
  project_id INTEGER REFERENCES projects(id),
  motivo TEXT NOT NULL,
  fecha TEXT NOT NULL DEFAULT datetime('now'),
  UNIQUE (valor, alcance, project_id)
);
CREATE TABLE algorithm_versions (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fecha TEXT NOT NULL DEFAULT datetime('now'),
  cambios_json TEXT NOT NULL,
  evidencia TEXT NOT NULL DEFAULT '',
  aprobado_por TEXT
);
CREATE TABLE blocked_hosts (
  host TEXT PRIMARY KEY,
  motivo TEXT NOT NULL,
  fecha TEXT NOT NULL DEFAULT datetime('now'),
  no_reintentar_antes TEXT
);
CREATE TABLE jobs (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  search_run_id INTEGER REFERENCES search_runs(id),
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','en_curso','hecho','fallo','en_pausa','cancelado')),
  presupuesto_json TEXT NOT NULL DEFAULT '{}',
  consumo_json TEXT NOT NULL DEFAULT '{}',
  reanudar_despues TEXT,
  mensaje TEXT,
  creado_en TEXT NOT NULL DEFAULT datetime('now'),
  actualizado_en TEXT NOT NULL DEFAULT datetime('now')
, actividad_json TEXT NOT NULL DEFAULT '[]');
CREATE TABLE job_steps (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  orden INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  clave TEXT NOT NULL,
  entrada_json TEXT NOT NULL DEFAULT '{}',
  salida_json TEXT,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','en_curso','hecho','fallo','en_pausa','omitido')),
  error TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  actualizado_en TEXT NOT NULL DEFAULT datetime('now'),
  UNIQUE (job_id, clave)
);
CREATE TABLE usage_log (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  job_id INTEGER,
  paso TEXT NOT NULL,
  proveedor TEXT NOT NULL,
  modelo TEXT NOT NULL,
  tokens_entrada INTEGER NOT NULL DEFAULT 0,
  tokens_salida INTEGER NOT NULL DEFAULT 0,
  tokens_cache INTEGER NOT NULL DEFAULT 0,
  busquedas_web INTEGER NOT NULL DEFAULT 0,
  costo_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  duracion_ms INTEGER NOT NULL DEFAULT 0,
  fecha TEXT NOT NULL DEFAULT datetime('now')
);
CREATE TABLE audit_log (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  quien TEXT NOT NULL,
  que TEXT NOT NULL,
  detalle TEXT NOT NULL DEFAULT '',
  fecha TEXT NOT NULL DEFAULT datetime('now')
);
CREATE UNIQUE INDEX reply_events_gmail ON reply_events(gmail_message_id) WHERE gmail_message_id IS NOT NULL;
CREATE TABLE gmail_seen (
  gmail_message_id TEXT PRIMARY KEY,
  motivo TEXT NOT NULL,
  fecha TEXT NOT NULL DEFAULT datetime('now')
);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, actualizado_en TEXT NOT NULL DEFAULT datetime('now'));
CREATE UNIQUE INDEX labels_run ON labels(search_run_id) WHERE search_run_id IS NOT NULL;
CREATE UNIQUE INDEX label_links_prospect ON label_links(label_id, prospect_id) WHERE prospect_id IS NOT NULL;
CREATE TABLE vistas (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seccion TEXT NOT NULL,
  visto_en TEXT NOT NULL,
  PRIMARY KEY (project_id, seccion)
);
CREATE TABLE cargas (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  titulo TEXT NOT NULL,
  archivos TEXT NOT NULL DEFAULT '',
  total INTEGER NOT NULL DEFAULT 0,
  registros_json TEXT NOT NULL,
  ideas_json TEXT NOT NULL DEFAULT '[]',
  asignado_json TEXT NOT NULL DEFAULT '{}',
  agregados_json TEXT NOT NULL DEFAULT '[]',
  segmentos_json TEXT NOT NULL DEFAULT '{}',
  creado_en TEXT NOT NULL DEFAULT datetime('now'),
  actualizado_en TEXT NOT NULL DEFAULT datetime('now')
);
CREATE TABLE lotes (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  imagenes_json TEXT NOT NULL DEFAULT '[]',
  creado_en TEXT NOT NULL DEFAULT datetime('now')
);
CREATE TABLE archivos (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  carpeta TEXT NOT NULL,
  nombre TEXT NOT NULL,
  mime TEXT NOT NULL,
  datos BYTEA NOT NULL,
  actualizado_en TEXT NOT NULL DEFAULT datetime('now'),
  UNIQUE (carpeta, nombre)
);
ALTER TABLE messages ADD FOREIGN KEY (lote_id) REFERENCES lotes(id);
`,
  },
  {
    // Usuarios del login (Auth.js): esquema de @auth/pg-adapter, con llaves foráneas y correo único.
    id: 3,
    name: "usuarios",
    sql: String.raw`
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255),
  email VARCHAR(255) UNIQUE,
  "emailVerified" TIMESTAMPTZ,
  image TEXT
);
CREATE TABLE accounts (
  id SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(255) NOT NULL,
  provider VARCHAR(255) NOT NULL,
  "providerAccountId" VARCHAR(255) NOT NULL,
  refresh_token TEXT,
  access_token TEXT,
  expires_at BIGINT,
  id_token TEXT,
  scope TEXT,
  session_state TEXT,
  token_type TEXT,
  UNIQUE (provider, "providerAccountId")
);
CREATE TABLE sessions (
  id SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires TIMESTAMPTZ NOT NULL,
  "sessionToken" VARCHAR(255) NOT NULL UNIQUE
);
CREATE TABLE verification_token (
  identifier TEXT NOT NULL,
  expires TIMESTAMPTZ NOT NULL,
  token TEXT NOT NULL,
  PRIMARY KEY (identifier, token)
);
`,
  },
  {
    // Autoría: quién creó cada cosa (personas o agentes). Lo histórico es de quien tiene el perfil.
    id: 4,
    name: "autoria",
    sql: String.raw`
ALTER TABLE users ADD COLUMN tipo TEXT NOT NULL DEFAULT 'humano' CHECK (tipo IN ('humano','agente'));
ALTER TABLE search_runs ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE jobs ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE prospects ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE reply_events ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE followups ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE lotes ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE cargas ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE labels ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE messages ADD COLUMN enviado_por INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE audit_log ADD COLUMN usuario_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX prospects_creado_por ON prospects(creado_por);
CREATE INDEX messages_creado_por ON messages(creado_por);
CREATE INDEX messages_enviado_por ON messages(enviado_por);
CREATE INDEX reply_events_creado_por ON reply_events(creado_por);
CREATE INDEX followups_creado_por ON followups(creado_por);
CREATE INDEX search_runs_creado_por ON search_runs(creado_por);
CREATE INDEX jobs_creado_por ON jobs(creado_por);
${ASIGNAR_HISTORICO}
`,
  },
  {
    // Llaves de API para agentes (psk_...): solo se guarda el sha256; el prefijo sirve para reconocerlas.
    id: 5,
    name: "api_keys",
    sql: String.raw`
CREATE TABLE api_keys (
  id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  prefijo TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['leer','escribir']::TEXT[],
  creado_por INTEGER REFERENCES users(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_uso TIMESTAMPTZ,
  revocada_en TIMESTAMPTZ,
  CHECK (scopes <@ ARRAY['leer','escribir','enviar']::TEXT[])
);
CREATE INDEX api_keys_user ON api_keys(user_id);
`,
  },
  {
    // Desde qué Gmail salió cada correo: cada perfil lee las respuestas de su propia cuenta.
    id: 6,
    name: "enviado_desde",
    sql: String.raw`ALTER TABLE messages ADD COLUMN IF NOT EXISTS enviado_desde TEXT;`,
  },
];
