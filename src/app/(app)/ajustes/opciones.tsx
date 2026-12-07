"use client";

import { useState, type ReactNode } from "react";
import { ChevronRight, Mail, Plus } from "lucide-react";
import { ActionButton } from "@/components/client";
import type { FormState } from "@/app/actions";

/** Una opción elegible (perfil o llave): en uso o "Usar", y al abrirla, su formulario. */
export function Opcion({
  titulo,
  detalle,
  enUso,
  usar,
  privado,
  abierta = false,
  children,
}: {
  titulo: string;
  detalle?: string;
  enUso: boolean;
  usar?: () => Promise<FormState>;
  privado?: boolean;
  abierta?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(abierta);
  return (
    <div className="border-b border-line">
      <div className="flex items-center gap-3 py-3">
        <button type="button" onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open}>
          <ChevronRight size={15} strokeWidth={1.7} className={`shrink-0 text-ink-3 transition ${open ? "rotate-90" : ""}`} aria-hidden />
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-sm font-medium">
              {titulo}
              {privado && <span className="rounded-full bg-[#f1efe8] px-1.5 py-px text-[10px] font-normal uppercase tracking-wide text-ink-3">Privado</span>}
            </span>
            {detalle && <span className="block truncate text-xs text-ink-2">{detalle}</span>}
          </span>
        </button>
        {enUso ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ok">
            <span className="size-1.5 rounded-full bg-ok" aria-hidden />
            En uso
          </span>
        ) : (
          usar && <ActionButton action={usar} className="btn btn-quiet text-xs">Usar</ActionButton>
        )}
      </div>
      {open && <div className="pb-5 pl-6">{children}</div>}
    </div>
  );
}

/** Tarjeta de un perfil: quién es, su Gmail, si está en uso; al editar, su formulario. */
export function PerfilCard({
  nombre,
  etiqueta,
  datos,
  enUso,
  usar,
  gmail,
  conectarHref,
  desconectar,
  borrar,
  children,
}: {
  nombre: string;
  etiqueta: "Estándar" | "Compartido" | "Privado";
  datos: string;
  enUso: boolean;
  usar?: () => Promise<FormState>;
  gmail: string | null;
  conectarHref: string | null;
  desconectar?: () => Promise<FormState>;
  borrar?: () => Promise<FormState>;
  children: ReactNode;
}) {
  const [editando, setEditando] = useState(false);
  const iniciales = nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
  return (
    <div className={`rounded-xl border p-4 transition ${enUso ? "border-ok/40 bg-ok-soft/30" : "border-line"}`}>
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#ece8dc] text-xs font-medium text-ink-2" aria-hidden>{iniciales || "·"}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{nombre}</span>
            <span className={`rounded-full px-1.5 py-px text-[10px] uppercase tracking-wide ${etiqueta === "Privado" ? "bg-[#ece8dc] text-ink-2" : "bg-[#f1efe8] text-ink-3"}`}>{etiqueta}</span>
          </div>
          <p className="truncate text-xs text-ink-2">{datos}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {gmail ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-ink-2">
                  <Mail size={13} strokeWidth={1.7} aria-hidden />
                  {gmail}
                  <span className="size-1.5 rounded-full bg-ok" aria-label="conectado" />
                </span>
                {desconectar && (
                  <ActionButton action={desconectar} className="text-ink-3 underline-offset-4 hover:text-ink hover:underline" confirm={`¿Desconectar ${gmail} de este perfil?`}>
                    Desconectar
                  </ActionButton>
                )}
              </>
            ) : conectarHref ? (
              <a href={conectarHref} className="inline-flex items-center gap-1.5 text-accent underline-offset-4 hover:underline">
                <Mail size={13} strokeWidth={1.7} aria-hidden />
                Conectar Gmail
              </a>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-ink-3">
                <Mail size={13} strokeWidth={1.7} aria-hidden />
                Sin Gmail
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          {enUso ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ok">
              <span className="size-1.5 rounded-full bg-ok" aria-hidden />
              En uso
            </span>
          ) : (
            usar && <ActionButton action={usar} className="btn btn-quiet text-xs">Usar</ActionButton>
          )}
          <button type="button" onClick={() => setEditando(!editando)} className="text-xs text-ink-3 hover:text-ink" aria-expanded={editando}>
            {editando ? "Cerrar" : "Editar"}
          </button>
        </div>
      </div>
      {editando && (
        <div className="mt-4 border-t border-line pt-4">
          {children}
          {borrar && (
            <div className="mt-3">
              <ActionButton action={borrar} className="btn btn-quiet" confirm={`¿Borrar el perfil de ${nombre}?`}>
                Borrar perfil
              </ActionButton>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Botón punteado que abre un formulario (crear perfil). */
export function Nuevo({ label, children, abierto = false }: { label: string; children: ReactNode; abierto?: boolean }) {
  const [open, setOpen] = useState(abierto);
  if (open)
    return (
      <div className="rounded-xl border border-line p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-sm font-medium">{label}</span>
          <button type="button" onClick={() => setOpen(false)} className="text-xs text-ink-3 hover:text-ink">Cerrar</button>
        </div>
        {children}
      </div>
    );
  return (
    <button type="button" onClick={() => setOpen(true)} className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-line py-3 text-sm text-ink-2 hover:border-ink-3 hover:text-ink">
      <Plus size={14} strokeWidth={1.8} aria-hidden />
      {label}
    </button>
  );
}
