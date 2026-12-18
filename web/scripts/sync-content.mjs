// Copies the manuscript and its artwork from the repository root into the web app.
// Runs automatically before `dev` and `build`, so editing "The Accidental CTO.md"
// at the repo root is all it takes to update the reader.
import { cpSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(web, "..");
const need = (p) => existsSync(p) || console.warn(`[sync] missing ${p}`);

const md = join(root, "The Accidental CTO.md");
if (need(md)) {
  mkdirSync(join(web, "content"), { recursive: true });
  cpSync(md, join(web, "content", "book.md"));
} else if (!existsSync(join(web, "content", "book.md"))) {
  console.error(
    `[sync] The manuscript is required to build the reader. Put "The Accidental CTO.md" next to web/.` +
      ` On Vercel, keep "Include files outside the Root Directory" enabled.`,
  );
  process.exit(1);
}
for (const dir of ["figures", "images"]) {
  const src = join(root, dir);
  if (need(src)) cpSync(src, join(web, "public", dir), { recursive: true, filter: (s) => !s.endsWith(".DS_Store") });
}

// Prefer the printed edition's cover (cover-front.jpg); fall back to the original artwork.
const cover = existsSync(join(root, "cover-front.jpg")) ? join(root, "cover-front.jpg") : join(root, "cover.png");
const out = join(web, "public", "cover.webp");
if (need(cover) && (!existsSync(out) || statSync(out).mtimeMs < statSync(cover).mtimeMs)) {
  try {
    const sharp = (await import("sharp")).default;
    await sharp(cover).resize({ width: 1000, withoutEnlargement: true }).webp({ quality: 88 }).toFile(out);
  } catch {
    cpSync(cover, out.replace(/\.webp$/, cover.endsWith(".jpg") ? ".jpg" : ".png"));
    console.warn("[sync] sharp unavailable, copied the cover as-is");
  }
}
console.log("[sync] content ready");
