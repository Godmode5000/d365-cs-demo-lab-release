// Environment binding renderer. Source holds __PLACEHOLDER__ tokens; values come only from GitHub Environment variables at
// run time. Fails closed: a missing value or a token left after rendering is an error.
// Usage (CI): node spikes/render.ts <sourceDir> <outputDir>   (each __NAME__ is read from environment variable NAME)
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync, copyFileSync } from "node:fs";
import { join, relative, extname } from "node:path";

export const TOKEN = /__([A-Z][A-Z0-9_]*)__/g;
const TEXT_EXT = new Set([".json", ".xml", ".yml", ".yaml", ".md", ".txt", ""]);

/** Every placeholder name used in a text. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(TOKEN)].map(m => m[1]))].sort();
}

/** Replaces tokens; throws listing every missing value. */
export function render(text: string, values: Record<string, string | undefined>): string {
  const missing = placeholders(text).filter(n => !values[n]);
  if (missing.length) throw new Error(`Missing binding value(s): ${missing.join(", ")}`);
  const out = text.replace(TOKEN, (_, n: string) => values[n]!);
  const left = placeholders(out);
  if (left.length) throw new Error(`Unrendered placeholder(s) remain: ${left.join(", ")}`);
  return out;
}

const isText = (path: string) => TEXT_EXT.has(extname(path).toLowerCase());

/** Renders a directory tree. Binary files are copied unchanged. Returns the set of placeholder names used. */
export function renderTree(src: string, dst: string, values: Record<string, string | undefined>): string[] {
  const used = new Set<string>();
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const from = join(dir, name), to = join(dst, relative(src, from));
      if (statSync(from).isDirectory()) { mkdirSync(to, { recursive: true }); walk(from); continue; }
      mkdirSync(join(to, ".."), { recursive: true });
      if (!isText(from)) { copyFileSync(from, to); continue; }
      const text = readFileSync(from, "utf8");
      placeholders(text).forEach(p => used.add(p));
      writeFileSync(to, render(text, values));
    }
  };
  mkdirSync(dst, { recursive: true });
  walk(src);
  return [...used].sort();
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("render.ts")) {
  const [src, dst] = process.argv.slice(2);
  if (src && dst) {
    const used = renderTree(src, dst, process.env as Record<string, string | undefined>);
    console.log(`Rendered ${src} -> ${dst}; bindings used: ${used.join(", ") || "none"}`);
  }
}
