"use client";

import { useActionState } from "react";
import { crearLlaveAgente, revocarLlaveAgente } from "@/app/actions";
import { ActionButton, CopyButton } from "@/components/client";
import { Avatar } from "@/components/avatar";

export type LlaveVista = {
  id: number; prefijo: string; scopes: string[]; creada: string; ultimoUso: string | null; revocada: boolean;
  agente: { id: number; nombre: string; avatar: string | null };
};

/** Agentes (Grok…): una llave por agente; la llave completa se ve una sola vez. */
export function Agentes({ llaves }: { llaves: LlaveVista[] }) {
  const [state, action, pending] = useActionState(crearLlaveAgente, null);
  return (
    <div className="space-y-4">
      {state?.llave ? (
        <div className="rounded-xl border border-accent bg-accent-soft/30 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all font-mono text-xs">{state.llave}</code>
            <CopyButton text={state.llave} className="btn btn-sm" />
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => window.location.reload()}>Listo</button>
          </div>
          <p className="mt-2 text-xs text-ink-2">Solo se muestra ahora.</p>
        </div>
      ) : (
        <form action={action} className="flex flex-wrap items-center gap-3">
          <input name="agente" placeholder="Grok" className="input w-40" required minLength={2} maxLength={40} aria-label="Agente" />
          <label className="flex items-center gap-1.5 text-sm text-ink-2">
            <input type="checkbox" checked disabled className="accent-[var(--accent)]" /> Leer
          </label>
          <label className="flex items-center gap-1.5 text-sm text-ink-2">
            <input type="checkbox" name="escribir" defaultChecked className="accent-[var(--accent)]" /> Escribir
          </label>
          <label className="flex items-center gap-1.5 text-sm text-ink-2">
            <input type="checkbox" name="enviar" className="accent-[var(--accent)]" /> Enviar
          </label>
          <button type="submit" className="btn" disabled={pending}>{pending ? "…" : "Crear llave"}</button>
          {state?.error && <p className="w-full text-sm text-bad">{state.error}</p>}
        </form>
      )}
      {llaves.length > 0 && (
        <ul className="card divide-y divide-line">
          {llaves.map((k) => (
            <li key={k.id} className={`flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm ${k.revocada ? "opacity-50" : ""}`}>
              <Avatar persona={{ ...k.agente, tipo: "agente" }} size={22} />
              <span className="min-w-0 flex-1 truncate">{k.agente.nombre}</span>
              <code className="font-mono text-xs text-ink-2">{k.prefijo}…</code>
              <span className="text-xs text-ink-3">{k.scopes.join(" · ")}</span>
              <span className="w-28 text-right text-xs text-ink-3" title={`Creada ${k.creada}`}>{k.revocada ? "Revocada" : k.ultimoUso ?? "Sin uso"}</span>
              {!k.revocada && (
                <ActionButton action={revocarLlaveAgente.bind(null, k.id)} className="btn btn-quiet btn-sm" confirm={`¿Revocar la llave ${k.prefijo}… de ${k.agente.nombre}?`}>
                  Revocar
                </ActionButton>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
