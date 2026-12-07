import { Suspense } from "react";
import { io } from "next/cache";
import { perfilesCompartidos, readProfileDe, readSettings, type Profile } from "@/lib/profile";
import { getSecretDe, llavesPorCuenta, mask, origenEstandar } from "@/lib/secrets";
import { leerPreferencias } from "@/lib/preferencias";
import { requireActor } from "@/lib/auth/actor";
import { Opcion } from "./opciones";
import { dataDir } from "@/lib/paths";
import { all } from "@/lib/db";
import { PageTitle, Section, Badge, Fold } from "@/components/ui";
import { ProfileForm } from "./profile-form";
import { ApiKeyForm, SettingsForm, GmailClientForm, DatosButtons } from "./forms";
import { gmailStatus } from "@/lib/gmail/oauth";
import { ActionButton } from "@/components/client";
import { borrarPerfil, disconnectGmail, removeApiKey, usarLlave, usarPerfil } from "@/app/actions";
import { listarLlaves } from "@/lib/api-keys";
import { Agentes } from "./agentes";

const cuando = (d: Date | null) => (d ? d.toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null);

async function AjustesContent({ searchParams }: PageProps<"/ajustes">) {
  const sp = await searchParams;
  await io();
  const gmail = await gmailStatus();
  const gmailMsg = typeof sp.gmail === "string" ? sp.gmail : null;
  const yo = await requireActor();
  const prefs = await leerPreferencias(yo.id);
  const compartidos = await perfilesCompartidos();
  const mio = await readProfileDe("mio", yo.id);
  const perfilEnUso = prefs.perfil === "mio" ? (mio ? "mio" : "estandar") : compartidos.some((p) => p.id === prefs.perfil) ? prefs.perfil : "estandar";
  const settings = await readSettings();
  const llaveEstandar = await getSecretDe("anthropic_api_key", "estandar", null);
  const origen = await origenEstandar("anthropic_api_key");
  const llaveMia = await getSecretDe("anthropic_api_key", "mio", yo.id);
  const llaveEnUso = prefs.llave === "mio" && llaveMia ? "mio" : "estandar";
  const key = llaveEnUso === "mio" ? llaveMia : llaveEstandar;
  const resumen = (p: Profile) => [p.nombre, p.empresa].filter(Boolean).join(" · ");
  const llaves = (await listarLlaves()).map((k) => ({
    id: k.id, prefijo: k.prefijo, scopes: k.scopes, creada: cuando(k.creado_en) ?? "", ultimoUso: cuando(k.ultimo_uso), revocada: Boolean(k.revocada_en),
    agente: { id: k.agente_id, nombre: k.agente, avatar: k.avatar },
  }));
  const uso = await all<{ modelo: string; llamadas: number; costo: number }>(
    "SELECT modelo, COUNT(*) llamadas, SUM(costo_usd) costo FROM usage_log WHERE fecha >= date('now','-30 day') GROUP BY modelo ORDER BY costo DESC",
  );

  return (
    <div className="max-w-2xl">
      <PageTitle>Ajustes</PageTitle>

      <Section title="Perfil">
        <div className="border-t border-line">
          {compartidos.length === 0 && (
            <Opcion titulo="Estándar" detalle="Sin configurar" enUso={perfilEnUso === "estandar"} abierta>
              <ProfileForm profile={null} ambito="estandar" />
            </Opcion>
          )}
          {compartidos.map((p) => (
            <Opcion
              key={p.id}
              titulo={p.id === "estandar" ? "Estándar" : p.nombre}
              detalle={p.id === "estandar" ? resumen(p) : [p.empresa, p.correo].filter(Boolean).join(" · ")}
              enUso={perfilEnUso === p.id}
              usar={usarPerfil.bind(null, p.id)}
            >
              <ProfileForm profile={p} ambito={p.id} />
              {p.id !== "estandar" && (
                <div className="mt-3">
                  <ActionButton action={borrarPerfil.bind(null, p.id)} className="btn btn-quiet" confirm={`¿Borrar el perfil de ${p.nombre}?`}>
                    Borrar perfil
                  </ActionButton>
                </div>
              )}
            </Opcion>
          ))}
          <Opcion titulo="Mío" detalle={mio ? resumen(mio) : "Sin configurar"} enUso={perfilEnUso === "mio"} usar={mio ? usarPerfil.bind(null, "mio") : undefined} privado>
            <ProfileForm profile={mio ?? { nombre: yo.nombre, correo: yo.correo, telefono: "", empresa: compartidos[0]?.empresa ?? "", puesto: "" }} ambito="mio" />
          </Opcion>
        </div>
      </Section>

      <Section title="API key de Claude" aside={key ? null : <Badge>Sin conectar</Badge>}>
        <div className="border-t border-line">
          <Opcion
            titulo="Estándar"
            detalle={llaveEstandar ? `${mask(llaveEstandar)}${origen === "entorno" ? " · del servidor" : ""}` : "Sin configurar"}
            enUso={llaveEnUso === "estandar"}
            usar={usarLlave.bind(null, "estandar")}
          >
            <ApiKeyForm hasKey={Boolean(llaveEstandar)} ambito="estandar" borrar={origen === "base" || origen === "local" ? removeApiKey.bind(null, "estandar") : undefined} />
          </Opcion>
          {llavesPorCuenta() && (
            <Opcion titulo="Mía" detalle={llaveMia ? mask(llaveMia) : "Sin configurar"} enUso={llaveEnUso === "mio"} usar={llaveMia ? usarLlave.bind(null, "mio") : undefined} privado>
              <ApiKeyForm hasKey={Boolean(llaveMia)} ambito="mio" borrar={llaveMia ? removeApiKey.bind(null, "mio") : undefined} />
            </Opcion>
          )}
        </div>
      </Section>

      <Section
        title="Gmail"
        aside={gmail.conectado ? <Badge tone="ok">Conectado</Badge> : gmail.configurado ? <Badge tone="warn">Falta conectar</Badge> : <Badge>Sin conectar</Badge>}
      >
        {gmailMsg && <p className={`mb-3 text-sm ${/^Conectado/.test(gmailMsg) ? "text-ok" : "text-bad"}`}>{gmailMsg}</p>}
        {gmail.conectado ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              Envía como <span className="font-mono">{gmail.email}</span>, con tu firma de Gmail. Permisos: leer hilos, crear borradores, enviar y etiquetar; no borra.
            </p>
            <ActionButton action={disconnectGmail} className="btn btn-quiet" confirm="¿Desconectar Gmail y revocar el acceso de Prospector en Google?">
              Desconectar
            </ActionButton>
          </div>
        ) : (
          <>
            {gmail.configurado && (
              <p className="mb-4 text-sm">
                Credenciales guardadas.{" "}
                <a href="/api/gmail/connect" className="btn ml-2">Conectar con Google</a>
              </p>
            )}
            <Fold title={gmail.configurado ? "Cambiar credenciales del cliente OAuth" : "Configurar (una sola vez, unos 10 minutos)"} open={!gmail.configurado}>
              <p className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                No necesitas tarjeta. Si Google te ofrece “Prueba gratuita” o “Activar facturación”, ciérralo: entra con tu cuenta de trabajo usando estos enlaces.
              </p>
              <ol className="mb-4 list-decimal space-y-2 pl-5 text-sm text-ink-2">
                {[
                  ["https://console.cloud.google.com/projectcreate", "Crea un proyecto", "por ejemplo “Prospector”, dentro de la organización de tu empresa."],
                  ["https://console.cloud.google.com/apis/library/gmail.googleapis.com", "Habilita la Gmail API", "revisa que arriba esté seleccionado tu proyecto."],
                  ["https://console.cloud.google.com/auth/overview", "Configura la pantalla de consentimiento", "pon un nombre y tu correo; en público elige Interno."],
                  ["https://console.cloud.google.com/auth/clients", "Crea un cliente OAuth", "tipo de aplicación “App de escritorio”. Copia el Client ID y el Client secret."],
                ].map(([href, label, rest]) => (
                  <li key={href}>
                    <a href={href} target="_blank" rel="noreferrer noopener" className="text-accent underline underline-offset-4">{label}</a>: {rest}
                  </li>
                ))}
                <li>Pégalos aquí, guarda y pulsa “Conectar con Google”.</li>
              </ol>
              <GmailClientForm />
            </Fold>
          </>
        )}
      </Section>

      <Section title="Presupuesto y envío">
        <SettingsForm settings={settings} />
      </Section>

      <Section title="Agentes">
        <Agentes llaves={llaves} />
      </Section>

      <Fold title="Consumo de los últimos 30 días">
        {uso.length === 0 ? (
          <p className="text-sm text-ink-2">Sin consumo registrado.</p>
        ) : (
          <table className="w-full text-sm">
            <tbody>
              {uso.map((u) => (
                <tr key={u.modelo} className="border-b border-line">
                  <td className="py-2">{u.modelo}</td>
                  <td className="py-2 text-ink-2">{u.llamadas} llamadas</td>
                  <td className="py-2 text-right">US${u.costo.toFixed(2)} (estimado)</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Fold>
      <Section title="Mis datos" aside={<DatosButtons />}>
        <p className="text-sm text-ink-2">
          <code className="font-mono text-xs">{dataDir()}</code>
        </p>
      </Section>
    </div>
  );
}

export default function Ajustes(props: PageProps<"/ajustes">) {
  return (
    <Suspense fallback={<p className="text-sm text-ink-3">Cargando…</p>}>
      <AjustesContent {...props} />
    </Suspense>
  );
}
