/** Descripción OpenAPI 3.1 de /api/v1 (para agentes como Grok). Servida en /api/v1/openapi.json. */

const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const json = (schema: object) => ({ content: { "application/json": { schema } } });
const err = (d: string) => ({ description: d, ...json(ref("Error")) });
const ERR = { 401: err("Sin llave o llave inválida/revocada."), 403: err("La llave no tiene el permiso necesario.") };
const id = (nombre = "id") => ({ name: nombre, in: "path", required: true, schema: { type: "integer" } });
const q = (name: string, description: string, schema: object = { type: "string" }, required = false) => ({ name, in: "query", required, description, schema });
const proyectoQ = q("proyecto", "Slug del proyecto (GET /proyectos).", { type: "string" }, true);
const mios = q("mios", "true: solo lo que trajo, envió o siguió este agente.", { type: "boolean" });

const Autor = { type: ["object", "null"], properties: { id: { type: "integer" }, nombre: { type: "string" }, tipo: { enum: ["humano", "agente"] } } };

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "Prosp API para agentes",
    version: "1.0.0",
    description:
      "Lee proyectos y prospectos, lanza búsquedas, crea y aprueba borradores, agenda seguimientos. Todo queda a nombre del agente dueño de la llave. Errores: { error } en español.",
  },
  servers: [{ url: "/api/v1" }],
  security: [{ llave: [] }],
  paths: {
    "/proyectos": { get: { summary: "Proyectos", operationId: "listarProyectos", responses: { 200: { description: "Lista", ...json({ type: "object", properties: { proyectos: { type: "array", items: ref("ProyectoResumen") } } }) }, ...ERR } } },
    "/proyectos/{slug}": {
      get: {
        summary: "Proyecto con sus segmentos", operationId: "verProyecto",
        parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
        responses: { 200: { description: "Proyecto", ...json(ref("Proyecto")) }, ...ERR, 404: err("No existe.") },
      },
    },
    "/busquedas": {
      get: { summary: "Búsquedas de un proyecto (las 50 más recientes)", operationId: "listarBusquedas", parameters: [proyectoQ], responses: { 200: { description: "Lista", ...json({ type: "object", properties: { busquedas: { type: "array", items: ref("Busqueda") } } }) }, ...ERR } },
      post: {
        summary: "Lanzar una búsqueda (usa Claude; cuesta hasta el presupuesto)", operationId: "lanzarBusqueda", description: "Permiso: escribir.",
        requestBody: { required: true, ...json(ref("NuevaBusqueda")) },
        responses: { 201: { description: "Búsqueda creada (en curso o en cola)", ...json(ref("Busqueda")) }, ...ERR, 404: err("Segmento no encontrado."), 409: err("Falta la API key de Claude o el perfil."), 422: err("Datos inválidos.") },
      },
    },
    "/busquedas/{id}": { get: { summary: "Estado y resultados de una búsqueda", operationId: "verBusqueda", parameters: [id()], responses: { 200: { description: "Búsqueda", ...json(ref("Busqueda")) }, ...ERR, 404: err("No existe.") } } },
    "/prospectos": {
      get: {
        summary: "Prospectos de un proyecto (hasta 300)", operationId: "listarProspectos",
        parameters: [
          proyectoQ,
          q("lista", "todos (sin descartados), A, B, solo_wa_ig, descartado.", { enum: ["todos", "A", "B", "solo_wa_ig", "descartado"] }),
          q("canal", "Solo con correo o con WhatsApp.", { enum: ["correo", "whatsapp"] }),
          mios,
          q("q", "Texto: nombre, ciudad, correo, búsqueda."),
        ],
        responses: { 200: { description: "Lista", ...json({ type: "object", properties: { total: { type: "integer" }, prospectos: { type: "array", items: ref("ProspectoResumen") } } }) }, ...ERR, 422: err("Filtro inválido.") },
      },
    },
    "/prospectos/{id}": { get: { summary: "Ficha completa: contactos, evidencia, mensajes, respuestas y seguimientos", operationId: "verProspecto", parameters: [id()], responses: { 200: { description: "Prospecto", ...json({ type: "object" }) }, ...ERR, 404: err("No existe.") } } },
    "/prospectos/{id}/borrador": {
      post: {
        summary: "Crear el borrador de correo (plantilla del proyecto). No envía.", operationId: "crearBorrador", description: "Permiso: escribir.",
        parameters: [id()],
        requestBody: { required: false, ...json({ type: "object", properties: { sinVariables: { type: "boolean", default: true, description: "Quita frases con datos que faltan." } } }) },
        responses: { 201: { description: "Borrador", ...json(ref("Borrador")) }, ...ERR, 404: err("No existe."), 409: err("Falta el perfil."), 422: err("No se puede: descartado, ya tiene borrador, sin correo, en lista de supresión…") },
      },
    },
    "/borradores/{id}": {
      get: { summary: "Ver borrador", operationId: "verBorrador", parameters: [id()], responses: { 200: { description: "Borrador", ...json(ref("Borrador")) }, ...ERR, 404: err("No existe.") } },
      patch: {
        summary: "Editar asunto y/o cuerpo (vuelve a 'borrador')", operationId: "editarBorrador", description: "Permiso: escribir.",
        parameters: [id()],
        requestBody: { required: true, ...json({ type: "object", properties: { asunto: { type: "string" }, cuerpo: { type: "string" } } }) },
        responses: { 200: { description: "Borrador", ...json(ref("Borrador")) }, ...ERR, 404: err("No existe."), 409: err("Ya no se puede editar."), 422: err("Datos inválidos.") },
      },
    },
    "/borradores/{id}/aprobar": {
      post: {
        summary: "Aprobar (listo para enviar). No envía.", operationId: "aprobarBorrador", description: "Permiso: escribir. Falla si tiene reglas que bloquean o el contacto está bloqueado.",
        parameters: [id()],
        responses: { 200: { description: "Borrador aprobado", ...json(ref("Borrador")) }, ...ERR, 404: err("No existe."), 409: err("Ya no se puede aprobar."), 422: err("Reglas sin resolver o contacto bloqueado.") },
      },
    },
    "/borradores/{id}/enviar": {
      post: {
        summary: "Enviar por Gmail (buzón compartido)", operationId: "enviarBorrador", description: "Permiso: enviar (apagado por defecto; se marca al crear la llave). Revisa hilos previos, supresión y reglas.",
        parameters: [id()],
        responses: { 200: { description: "Enviado", ...json({ type: "object", properties: { mensaje: { type: "string" }, borrador: ref("Borrador") } }) }, ...ERR, 404: err("No existe."), 422: err("No se envió (motivo en error).") },
      },
    },
    "/respuestas": {
      get: {
        summary: "Respuestas y correos sin respuesta", operationId: "listarRespuestas",
        parameters: [proyectoQ, q("vista", "con (con respuesta), seguir (toca seguimiento), sin (sin respuesta), rebotes.", { enum: ["con", "seguir", "sin", "rebotes"], default: "con" }), mios],
        responses: { 200: { description: "Lista", ...json({ type: "object", properties: { respuestas: { type: "array", items: { type: "object" } } } }) }, ...ERR, 422: err("Vista inválida.") },
      },
    },
    "/seguimientos": {
      post: {
        summary: "Agendar un seguimiento", operationId: "agendarSeguimiento", description: "Permiso: escribir.",
        requestBody: { required: true, ...json(ref("NuevoSeguimiento")) },
        responses: { 201: { description: "Creado", ...json({ type: "object", properties: { id: { type: "integer" } } }) }, ...ERR, 404: err("Prospecto no existe."), 422: err("Datos inválidos.") },
      },
    },
  },
  components: {
    securitySchemes: { llave: { type: "http", scheme: "bearer", description: "Llave psk_… creada en Ajustes → Agentes." } },
    schemas: {
      Error: { type: "object", properties: { error: { type: "string" } }, required: ["error"] },
      Autor,
      ProyectoResumen: { type: "object", properties: { slug: { type: "string" }, nombre: { type: "string" }, idea: { type: "string" }, contactados: { type: "integer" }, respuestas: { type: "integer" }, interesados: { type: "integer" }, borradores: { type: "integer" } } },
      Proyecto: {
        type: "object",
        properties: {
          slug: { type: "string" }, nombre: { type: "string" }, idea: { type: "string" }, propuesta_valor: { type: "string" }, voz: { type: "string" },
          segmentos: { type: "array", items: { type: "object", properties: { id: { type: "integer" }, nombre: { type: "string" }, definicion: { type: "string" }, consultas: { type: "array", items: { type: "string" } }, prospectos: { type: "integer" }, enviados: { type: "integer" } } } },
        },
      },
      NuevaBusqueda: {
        type: "object", required: ["segmento"],
        properties: {
          segmento: { type: "integer", description: "id del segmento (GET /proyectos/{slug})." },
          cuantos: { type: "integer", minimum: 1, maximum: 25, default: 10, description: "Prospectos sólidos buscados." },
          presupuesto: { type: "number", minimum: 0.2, maximum: 50, description: "Tope en US$. Por omisión, el de Ajustes." },
          canal: { enum: ["correo", "whatsapp", "cualquiera"], default: "correo" },
          indicaciones: { type: "string", maxLength: 2000 },
          pais: { type: "string", default: "México" },
        },
      },
      Busqueda: {
        type: "object",
        properties: {
          id: { type: "integer" }, proyecto: { type: "string" }, estado: { enum: ["pendiente", "en_curso", "en_pausa", "hecho", "fallo", "cancelado"] }, etiqueta: { type: ["string", "null"] },
          mensaje: { type: ["string", "null"] }, autor: Autor, segmento: { type: ["integer", "null"] }, cuantos: { type: ["integer", "null"] }, canal: { type: "string" }, pais: { type: "string" },
          presupuesto_usd: { type: ["number", "null"] }, costo_usd: { type: "number" },
          resultados: { type: "object", properties: { total: { type: "integer" }, A: { type: "integer" }, B: { type: "integer" }, sin_correo: { type: "integer" }, descartados: { type: "integer" } } },
        },
      },
      ProspectoResumen: {
        type: "object",
        properties: {
          id: { type: "integer" }, nombre: { type: "string" }, ciudad: { type: ["string", "null"] }, estado_mx: { type: ["string", "null"] }, lista: { enum: ["A", "B", "solo_wa_ig", "descartado"] },
          estado: { type: "string", description: "investigado, borrador, en_espera, enviado, interesado, retomar, cerrado, rebote, descartado." },
          score: { type: ["integer", "null"] }, correo: { type: ["string", "null"] }, whatsapp: { type: ["string", "null"] }, busqueda: { type: ["string", "null"] },
          tiene_borrador: { type: "boolean" }, creado_por: { type: ["integer", "null"] }, enviado_por: { type: ["integer", "null"] },
        },
      },
      Borrador: {
        type: "object",
        properties: {
          id: { type: "integer" }, prospecto: { type: "integer" }, proyecto: { type: "string" }, estado: { enum: ["borrador", "aprobado", "enviado", "fallo", "descartado"] },
          para: { type: ["string", "null"] }, asunto: { type: "string" }, cuerpo: { type: "string" }, aprobado_por: { type: ["string", "null"] }, creado_por: Autor,
          problemas: { type: "array", items: { type: "object", properties: { regla: { type: "string" }, nivel: { enum: ["error", "aviso"] }, detalle: { type: "string" } } } },
          bloquea_envio: { type: "boolean" },
        },
      },
      NuevoSeguimiento: {
        type: "object", required: ["prospecto", "tipo"],
        properties: {
          prospecto: { type: "integer" }, tipo: { enum: ["correo", "whatsapp", "llamada", "retomar"] },
          fecha: { type: "string", format: "date", description: "AAAA-MM-DD" }, motivo: { type: "string", maxLength: 500 },
        },
      },
    },
  },
} as const;
