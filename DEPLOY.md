# Despliegue en Dokploy

La app corre como un contenedor (Dockerfile de este repo) con Postgres aparte. Una sola réplica: las búsquedas en curso se retoman al arrancar.

## 1. Postgres

En el proyecto de Dokploy: **Create Service → Database → PostgreSQL 16**. Anota la *Internal Connection URL* (`postgresql://usuario:clave@host-interno:5432/base`).

## 2. App

**Create Service → Application**, origen el repo (rama `v2`), **Build Type: Dockerfile**. Puerto del contenedor: `3000`.

Variables de entorno (ver `.env.example`):

| Variable | Valor |
| --- | --- |
| `DATABASE_URL` | Internal Connection URL del paso 1 |
| `APP_SECRET` | `openssl rand -base64 32` (no cambiarlo después: cifra los secretos en la base) |
| `ANTHROPIC_API_KEY` | API key de Claude |
| `TZ_APP` | `America/Mexico_City` |
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `AUTH_URL` | `https://tu-dominio` |
| `AUTH_TRUST_HOST` | `true` |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | cliente OAuth de Google (paso 4) |
| `ALLOWED_EMAIL_DOMAIN` | `dallio.io` |

Opcional: volumen en `/data` (archivos temporales; los datos viven en Postgres).

Las migraciones de la base corren solas al arrancar. Healthcheck: `GET /api/salud` (200 si la base contesta).

## 3. Dominio

En la app: **Domains → Add Domain**, puerto `3000`, HTTPS con Let's Encrypt. Ese dominio es el `AUTH_URL`.

## 4. Google OAuth (login)

Google Cloud Console → APIs y servicios → Credenciales → **ID de cliente OAuth (Aplicación web)**.

- Orígenes autorizados: `{AUTH_URL}`
- URI de redireccionamiento autorizado: `{AUTH_URL}/api/auth/callback/google`

Copia el ID y el secreto a `AUTH_GOOGLE_ID` y `AUTH_GOOGLE_SECRET` y vuelve a desplegar. Solo entran correos verificados de `ALLOWED_EMAIL_DOMAIN`; cada usuario queda en la tabla `users`.

## 5. Pasar los datos de la Mac

Una sola vez, desde la Mac de Darío, con la base de Dokploy accesible (puerto expuesto de Postgres en Dokploy o un túnel `ssh -L 5433:host-interno:5432 servidor`):

```bash
DATABASE_URL="postgresql://usuario:clave@localhost:5433/base" \
APP_SECRET="el-mismo-del-servidor" \
npm run migrar-a-postgres
```

Copia `~/.prospector/prospector.db`, los archivos (brochures, lotes) y los secretos (cifrados con `APP_SECRET`, por eso debe ser el mismo del servidor). Se niega si la base ya tiene proyectos; `-- --forzar` la vacía primero. Al terminar, cierra el puerto expuesto o el túnel.

## Gmail

El cliente OAuth actual de Gmail es de tipo "Escritorio" y redirige a la Mac. En el servidor hace falta un cliente **Web** con redirección al dominio; queda pendiente.

## Probar en local

```bash
cp .env.example .env   # llenar valores
docker compose up --build
```
