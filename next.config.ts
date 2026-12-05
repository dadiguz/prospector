import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagen de Docker: .next/standalone con server.js y solo las dependencias que se usan.
  output: "standalone",
  // Las rutas de carpetas temporales del brochure (fotos/, marca/) hacen que el trazado recoja private/.
  outputFileTracingExcludes: { "/*": ["private/**", "scripts/**"] },
  cacheComponents: true,
  partialPrefetching: true,
  // Llavero del sistema: módulo nativo, se carga con require de Node.
  serverExternalPackages: ["@napi-rs/keyring"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
