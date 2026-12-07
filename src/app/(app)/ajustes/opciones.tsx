"use client";

import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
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
