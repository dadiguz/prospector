import { Suspense } from "react";
import type { Metadata } from "next";
import { AppLogo } from "@/components/logo";
import { DOMINIO, loginDemo } from "@/auth.config";
import { entrarConGoogle, entrarDemo } from "./acciones";

export const metadata: Metadata = { title: "Entrar · Prospector" };

async function ErrorLogin({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  if (!error) return null;
  const texto = error === "AccessDenied" ? `Solo cuentas @${DOMINIO}.` : "No se pudo entrar. Intenta de nuevo.";
  return <p className="mt-4 text-center text-sm text-bad">{texto}</p>;
}

function Google() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09Z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.23 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z" />
      <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z" />
    </svg>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-xs">
        <div className="mb-8 flex flex-col items-center gap-3">
          <AppLogo size={44} />
          <h1 className="font-serif text-4xl tracking-tight text-ink">Prospector</h1>
        </div>
        <form action={entrarConGoogle}>
          <button type="submit" className="btn w-full justify-center gap-2.5 py-2.5">
            <Google />
            Entrar con Google
          </button>
        </form>
        {loginDemo && (
          <form action={entrarDemo} className="mt-2">
            <button type="submit" className="btn btn-quiet w-full justify-center text-ink-2">
              Modo demo
            </button>
          </form>
        )}
        <Suspense fallback={null}>
          <ErrorLogin searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
