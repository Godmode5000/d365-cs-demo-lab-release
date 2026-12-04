// Documentation integrity: every relative Markdown link resolves to a file, and every #anchor to a heading.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const mdFiles = (dir: string): string[] => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === "node_modules" || n.startsWith(".") ? [] : mdFiles(p);
  return n.endsWith(".md") ? [p] : [];
});

// GitHub heading slug: lowercase, drop punctuation except spaces/hyphens/underscores, spaces -> hyphens.
export const slug = (h: string) => h.trim().toLowerCase().replace(/`/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
const anchors = (file: string) => new Set(readFileSync(file, "utf8").split("\n").filter(l => /^#{1,6} /.test(l)).map(l => slug(l.replace(/^#+ /, ""))));

const files = ["README.md", ...mdFiles("docs")];

test("slug matches GitHub's rules for the headings we use", () => {
  assert.equal(slug("## 1. Chat workstream".replace(/^#+ /, "")), "1-chat-workstream");
  assert.equal(slug("OIDC subject mismatch (AADSTS700213)"), "oidc-subject-mismatch-aadsts700213");
});

for (const file of files) {
  test(`links resolve in ${file}`, () => {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^(https?:|mailto:)/.test(target)) continue;
      const [path, anchor] = target.split("#");
      const resolved = path ? normalize(join(dirname(file), path)) : file;
      assert.ok(existsSync(resolved), `${file}: missing link target ${target}`);
      if (anchor && resolved.endsWith(".md")) assert.ok(anchors(resolved).has(anchor), `${file}: missing anchor #${anchor} in ${resolved}`);
    }
  });
}
