/**
 * Exporta un proyecto a Markdown para compartirlo.
 *   npm run exportar -- <clave-del-proyecto> [archivo.md]
 */
import fs from "node:fs";
import { get } from "../src/lib/db";
import { readProject, toMarkdown } from "../src/lib/project-md";

async function main() {
  const [slug, out] = process.argv.slice(2);
  if (!slug) throw new Error("Uso: npm run exportar -- <clave-del-proyecto> [archivo.md]");
  const p = await get<{ id: number }>("SELECT id FROM projects WHERE slug = ?", slug);
  if (!p) throw new Error(`No existe el proyecto "${slug}".`);
  const md = toMarkdown(await readProject(p.id));
  if (out) {
    fs.writeFileSync(out, md);
    console.log(`Exportado a ${out}`);
  } else process.stdout.write(md);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
