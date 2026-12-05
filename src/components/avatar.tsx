/** Avatar redondo de una persona o agente: foto de Google o inicial con un color fijo por usuario. */
const COLORES = [
  { bg: "#F6E4DB", fg: "#A34E2F" },
  { bg: "#E3EEE4", fg: "#3F6B4B" },
  { bg: "#E1EAF5", fg: "#33568A" },
  { bg: "#F5ECD3", fg: "#85631D" },
  { bg: "#EEE2EE", fg: "#6E3D6E" },
  { bg: "#DDEDEC", fg: "#2C6662" },
  { bg: "#F7E1E6", fg: "#9A3D55" },
  { bg: "#ECEEDC", fg: "#5C6224" },
];

export type AvatarPersona = { id: number; nombre: string; avatar?: string | null; tipo?: string };

export function Avatar({ persona, size = 18, titulo, className = "" }: { persona: AvatarPersona | null | undefined; size?: number; titulo?: string; className?: string }) {
  if (!persona) return null;
  const c = COLORES[Math.abs(persona.id) % COLORES.length];
  const forma = persona.tipo === "agente" ? "rounded-[30%]" : "rounded-full";
  const title = titulo ? `${titulo} ${persona.nombre}` : persona.nombre;
  if (persona.avatar)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={persona.avatar} alt={persona.nombre} title={title} width={size} height={size} referrerPolicy="no-referrer"
        className={`inline-block shrink-0 align-middle ${forma} ${className}`} style={{ width: size, height: size }} />
    );
  return (
    <span
      role="img"
      aria-label={persona.nombre}
      title={title}
      className={`inline-flex shrink-0 select-none items-center justify-center align-middle font-medium leading-none ${forma} ${className}`}
      style={{ width: size, height: size, background: c.bg, color: c.fg, fontSize: Math.max(9, Math.round(size * 0.48)) }}
    >
      {persona.nombre.trim().slice(0, 1).toUpperCase() || "?"}
    </span>
  );
}
