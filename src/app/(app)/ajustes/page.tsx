import { Suspense } from "react";
import { io } from "next/cache";
import { clavePerfil, perfilesCompartidos, readProfileDe, readSettings, type Profile } from "@/lib/profile";
import { getSecretDe, llavesPorCuenta, mask, origenEstandar } from "@/lib/secrets";
import { leerPreferencias } from "@/lib/preferencias";
import { requireActor } from "@/lib/auth/actor";
import { Nuevo, Opcion, PerfilCard } from "./opciones";
import { dataDir } from "@/lib/paths";
import { all } from "@/lib/db";
import { PageTitle, Section, Badge, Fold } from "@/components/ui";
import { ProfileForm } from "./profile-form";
import { ApiKeyForm, SettingsForm, GmailClientForm, DatosButtons } from "./forms";
import { gmailStatus } from "@/lib/gmail/oauth";
import { borrarPerfil, crearPerfilCompartido, disconnectGmail, removeApiKey, usarLlave, usarPerfil } from "@/app/actions";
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
  const datos = (p: Profile) => [p.puesto, p.empresa, p.correo, p.telefono].filter(Boolean).join(" · ");
  const gmails = new Map<string, string>();
  for (const p of [...compartidos.map((c) => c.id), ...(mio ? ["mio"] : [])]) {
    const st = await gmailStatus(clavePerfil(p, yo.id));
    if (st.conectado && st.email) gmails.set(p, st.email);
  }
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

      <Section title="Perfiles">
        {gmailMsg && <p className={`mb-3 text-sm ${/^Conectado como [^,]+\.$/.test(gmailMsg) ? "text-ok" : "text-bad"}`}>{gmailMsg}</p>}
        <div className="space-y-3">
          {compartidos.map((p) => (
            <PerfilCard
              key={p.id}
              nombre={p.nombre}
              etiqueta={p.id === "estandar" ? "Estándar" : "Compartido"}
              datos={datos(p)}
              enUso={perfilEnUso === p.id}
              usar={usarPerfil.bind(null, p.id)}
              gmail={gmails.get(p.id) ?? null}
              conectarHref={gmail.configurado ? `/api/gmail/connect?perfil=${encodeURIComponent(p.id)}` : null}
              desconectar={disconnectGmail.bind(null, p.id)}
              borrar={p.id !== "estandar" ? borrarPerfil.bind(null, p.id) : undefined}
            >
              <ProfileForm profile={p} ambito={p.id} />
            </PerfilCard>
          ))}
          {compartidos.length === 0 && (
            <Nuevo label="Perfil estándar" abierto>
              <ProfileForm profile={null} ambito="estandar" />
            </Nuevo>
          )}
          {mio ? (
            <PerfilCard
              nombre={mio.nombre}
              etiqueta="Privado"
              datos={datos(mio)}
              enUso={perfilEnUso === "mio"}
              usar={usarPerfil.bind(null, "mio")}
              gmail={gmails.get("mio") ?? null}
              conectarHref={gmail.configurado ? "/api/gmail/connect?perfil=mio" : null}
              desconectar={disconnectGmail.bind(null, "mio")}
            >
              <ProfileForm profile={mio} ambito="mio" />
            </PerfilCard>
          ) : (
            <Nuevo label="Mi perfil privado">
              <ProfileForm profile={{ nombre: yo.nombre, correo: yo.correo, telefono: "", empresa: compartidos[0]?.empresa ?? "", puesto: "" }} ambito="mio" boton="Crear" />
            </Nuevo>
          )}
          {compartidos.length > 0 && (
            <Nuevo label="Perfil compartido">
              <ProfileForm profile={null} action={crearPerfilCompartido} boton="Crear" />
            </Nuevo>
          )}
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

      {!gmail.clienteDeApp && (
        <Section title="Cliente de Google para Gmail" aside={gmail.configurado ? <Badge tone="ok">Listo</Badge> : <Badge>Sin configurar</Badge>}>
          <Fold title={gmail.configurado ? "Cambiar credenciales del cliente OAuth" : "Configurar (una sola vez, unos 10 minutos)"} open={!gmail.configurado}>
            <p className="mb-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
              No necesitas tarjeta. Si Google te ofrece “Prueba gratuita” o “Activar facturación”, ciérralo: entra con tu cuenta de trabajo usando estos enlaces.
            </p>
            <ol className="mb-4 list-decimal space-y-2 pl-5 text-sm text-ink-2">
              {[
                ["https://console.cloud.google.com/projectcreate", "Crea un proyecto", "por ejemplo “Prospector”, dentro de la organización de tu empresa."],
                ["https://console.cloud.google.com/apis/library/gmail.googleapis.com", "Habilita la Gmail API", "revisa que arriba esté seleccionado tu proyecto."],
                ["https://console.cloud.google.com/auth/overview", "Configura la pantalla de consentimiento", "pon un nombre y tu correo; en público elige Interno."],
                ["https://console.cloud.google.com/auth/clients", "Crea un cliente OAuth", "tipo “Aplicación web”, con redirección a esta app en /api/gmail/callback. Copia el Client ID y el Client secret."],
              ].map(([href, label, rest]) => (
                <li key={href}>
                  <a href={href} target="_blank" rel="noreferrer noopener" className="text-accent underline underline-offset-4">{label}</a>: {rest}
                </li>
              ))}
              <li>Pégalos aquí y guarda; luego conecta el Gmail de cada perfil.</li>
            </ol>
            <GmailClientForm />
          </Fold>
        </Section>
      )}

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
