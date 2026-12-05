import { Suspense } from "react";
import { Assistant } from "@/components/assistant";
import { RunningPanel } from "@/components/running-panel";
import { Sidebar } from "@/components/sidebar";
import { sidebarProjects } from "@/lib/queries";
import { getActor } from "@/lib/auth/actor";

async function SidebarData() {
  const [projects, actor] = await Promise.all([sidebarProjects(), getActor()]);
  const usuario = actor ? { id: actor.id, nombre: actor.nombre, correo: actor.correo, avatar: actor.avatar } : null;
  return <Sidebar projects={projects} usuario={usuario} />;
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <Suspense fallback={<aside className="fixed inset-y-0 left-0 hidden w-60 border-r border-line bg-[#f5f3ec] lg:block" />}>
        <SidebarData />
      </Suspense>
      <div className="lg:pl-60">
        <main className="app-main mx-auto max-w-5xl px-4 pb-32 pt-8 sm:px-6 lg:pt-10">{children}</main>
      </div>
      <Suspense fallback={null}>
        <Assistant />
      </Suspense>
      <RunningPanel />
    </>
  );
}
