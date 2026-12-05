import type { NextAuthConfig } from "next-auth";
import type { Provider } from "next-auth/providers";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";

export const DOMINIO = (process.env.ALLOWED_EMAIL_DOMAIN || "dallio.io").toLowerCase();

const providers: Provider[] = [
  Google({
    // Darío (y quien migre datos) ya tiene fila en users antes de entrar: se enlaza por correo.
    // Seguro aquí: solo entran correos verificados del dominio (callback signIn).
    allowDangerousEmailAccountLinking: true,
    authorization: { params: { hd: DOMINIO, prompt: "select_account" } },
  }),
];

// Acceso de demo SOLO para desarrollo local. Se activa con ALLOW_DEV_LOGIN=true; nunca en producción.
export const loginDemo = process.env.ALLOW_DEV_LOGIN === "true" && process.env.NODE_ENV !== "production";
if (loginDemo) {
  providers.push(
    Credentials({
      id: "demo",
      name: "Modo demo",
      credentials: {},
      authorize: () => ({ id: "demo", name: "Usuario Demo", email: `demo@${DOMINIO}` }),
    }),
  );
}

/** Config sin base de datos: la usa proxy.ts. La instancia completa (con la base) está en src/auth.ts. */
export default {
  pages: { signIn: "/login", error: "/login" },
  session: { strategy: "jwt" },
  providers,
  callbacks: {
    // Solo correos verificados del dominio autorizado.
    signIn({ account, profile, user }) {
      if (account?.provider === "google" && profile?.email_verified !== true) return false;
      const correo = (profile?.email ?? user?.email ?? "").toLowerCase();
      return correo.endsWith(`@${DOMINIO}`);
    },
    session({ session, token }) {
      if (session.user && typeof token.uid === "string") session.user.id = token.uid;
      return session;
    },
  },
} satisfies NextAuthConfig;
