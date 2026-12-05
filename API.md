# API para agentes (Prosp)

Instrucciones para un agente (por ejemplo Grok). Pégalas en sus instrucciones junto con la llave.

## Acceso

- Base: `https://TU-DOMINIO/api/v1` (descripción completa en `/api/v1/openapi.json`, sin llave).
- Cada petición lleva `Authorization: Bearer psk_...`. La llave se crea en **Ajustes → Agentes** y se ve una sola vez.
- Todo lo que hagas queda a nombre del agente (aparece con su avatar en la app).
- Permisos de la llave: `leer` (siempre), `escribir` (crear borradores, aprobarlos, búsquedas, seguimientos) y `enviar` (apagado salvo que se marque al crear la llave).
- Respuestas en JSON. Errores: `{ "error": "mensaje" }` con 401 (sin llave o revocada), 403 (falta permiso), 404 (no existe), 409 (falta configurar algo) o 422 (datos inválidos o regla de negocio).

```bash
export PROSP=https://TU-DOMINIO/api/v1
export LLAVE=psk_...
alias prosp='curl -s -H "Authorization: Bearer $LLAVE" -H "content-type: application/json"'
```

## Leer

```bash
prosp $PROSP/proyectos                                   # proyectos (usa el slug)
prosp $PROSP/proyectos/la-boleteria                      # proyecto y sus segmentos (id de cada uno)
prosp "$PROSP/prospectos?proyecto=la-boleteria&lista=A&canal=correo&q=festival"
prosp "$PROSP/prospectos?proyecto=la-boleteria&mios=true" # solo lo que trajo, envió o siguió este agente
prosp $PROSP/prospectos/240                              # ficha, contactos, evidencia, mensajes, respuestas, seguimientos
prosp "$PROSP/busquedas?proyecto=la-boleteria"
prosp $PROSP/busquedas/21                                # estado y resultados (A, B, sin correo, descartados)
prosp "$PROSP/respuestas?proyecto=la-boleteria&vista=con" # vista: con | seguir | sin | rebotes
```

Listas de prospectos: `todos` (sin descartados), `A`, `B`, `solo_wa_ig`, `descartado`. Estados: `investigado` (por revisar), `borrador`, `en_espera`, `enviado`, `interesado`, `retomar`, `cerrado`, `rebote`, `descartado`.

## Borradores (no envían nada)

```bash
prosp -X POST $PROSP/prospectos/240/borrador -d '{}'      # crea el correo con la plantilla del proyecto
prosp $PROSP/borradores/219                               # revisa "problemas" y "bloquea_envio"
prosp -X PATCH $PROSP/borradores/219 -d '{"asunto":"...","cuerpo":"..."}'
prosp -X POST $PROSP/borradores/219/aprobar               # queda listo; una persona lo envía desde la app
```

Reglas del correo: sin enlaces ni dominios en el cuerpo, sin prometer lo que no está en la ficha del proyecto, breve. Si `bloquea_envio` es true, corrige antes de aprobar.

## Enviar (solo con permiso `enviar`)

```bash
prosp -X POST $PROSP/borradores/219/enviar                # sale por el Gmail compartido; revisa hilos previos y lista de supresión
```

Sin el permiso responde 403. No envíes sin que una persona lo haya pedido.

## Búsquedas (cuestan dinero)

```bash
prosp -X POST $PROSP/busquedas -d '{"segmento":2,"cuantos":10,"presupuesto":3,"canal":"correo","pais":"México","indicaciones":"Solo eventos con boletos en línea"}'
```

`segmento` es obligatorio (id de `GET /proyectos/{slug}`). `cuantos` 1–25, `presupuesto` en US$ (0.2–50). Responde 201 con la búsqueda; consulta `GET /busquedas/{id}` hasta que `estado` sea `hecho`, `fallo` o `cancelado`.

## Seguimientos

```bash
prosp -X POST $PROSP/seguimientos -d '{"prospecto":240,"tipo":"llamada","fecha":"2026-12-10","motivo":"Presentar la prueba"}'
```

`tipo`: `correo`, `whatsapp`, `llamada` o `retomar`. `fecha` como AAAA-MM-DD.
