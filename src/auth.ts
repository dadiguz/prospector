import NextAuth from "next-auth";
import PostgresAdapter from "@auth/pg-adapter";
import authConfig from "@/auth.config";
import { get, pgAuth } from "@/lib/db";

const adapter = PostgresAdapter(pgAuth);

// Instancia completa (servidor): usuarios y cuentas en Postgres; la sesión va en un JWT.
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: {
    ...adapter,
    // Solo se usa Google para entrar: no se guardan sus tokens.
    linkAccount: (cuenta) => adapter.linkAccount!({ ...cuenta, access_token: undefined, refresh_token: undefined, id_token: undefined }),
  },
  callbacks: {
    ...authConfig.callbacks,
    // Al entrar: el usuario queda en la base (también el de demo) con su nombre y foto al día.
    async jwt({ token, user }) {
      if (user?.email) {
        const fila = await get<{ id: number }>(
          `INSERT INTO users (name, email, image) VALUES (?, ?, ?)
           ON CONFLICT (email) DO UPDATE SET name = COALESCE(excluded.name, users.name), image = COALESCE(excluded.image, users.image)
           RETURNING id`,
          user.name ?? null, user.email.toLowerCase(), user.image ?? null,
        );
        if (fila) token.uid = String(fila.id);
      }
      return token;
    },
  },
});
