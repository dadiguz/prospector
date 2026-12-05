import Link from "next/link";
import { Avatar } from "./avatar";
import type { Persona } from "@/lib/autoria";

/** "Míos" y avatares del equipo: filtra la lista por quién trajo, envió o siguió cada prospecto. */
export function PersonaFilter({ equipo, yo, activo, hrefFor }: { equipo: Persona[]; yo: number; activo: number | null; hrefFor: (id: number | null) => string }) {
  const otros = equipo.filter((p) => p.id !== yo);
  return (
    <div className="flex items-center gap-1.5">
      <Link
        href={hrefFor(activo === yo ? null : yo)}
        aria-pressed={activo === yo}
        className={`rounded-full border px-2 py-0.5 text-xs ${activo === yo ? "border-ink bg-surface text-ink" : "border-line-strong text-ink-2 hover:bg-[#efede5]"}`}
      >
        Míos
      </Link>
      {otros.length > 0 && (
        <span className="flex items-center -space-x-1">
          {otros.map((p) => (
            <Link
              key={p.id}
              href={hrefFor(activo === p.id ? null : p.id)}
              aria-pressed={activo === p.id}
              aria-label={p.nombre}
              className={`inline-flex rounded-full ring-2 transition hover:z-10 hover:-translate-y-px ${activo === p.id ? "z-10 ring-ink" : "ring-surface"} ${activo && activo !== p.id ? "opacity-45 hover:opacity-100" : ""}`}
            >
              <Avatar persona={p} size={20} />
            </Link>
          ))}
        </span>
      )}
    </div>
  );
}
