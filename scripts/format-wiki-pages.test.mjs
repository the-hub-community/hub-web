import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const formatter = path.join(root, "scripts", "format-wiki-pages.mjs");

function formatIndexPage(frontmatter) {
  const fixtureDir = fs.mkdtempSync(path.join(root, "content", ".format-wiki-pages-test-"));
  const fixturePath = path.join(fixtureDir, "index.md");

  try {
    fs.writeFileSync(fixturePath, `---\n${frontmatter}\n---\n\n## Section\n\nBody.\n`);
    const result = spawnSync(process.execPath, [
      formatter,
      path.relative(root, fixturePath),
    ], { cwd: root, encoding: "utf8" });

    assert.equal(result.status, 0, result.stderr);
    return fs.readFileSync(fixturePath, "utf8");
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
}

test("preserves explicit wiki and hub layouts on index pages", () => {
  for (const layout of ["wiki", "hub"]) {
    const formatted = formatIndexPage(`layout: ${layout}\ntitle: Test\ncondo: Example`);
    assert.match(formatted, new RegExp(`^layout: ${layout}$`, "m"));
    assert.match(formatted, new RegExp(`^content_type: ${layout}$`, "m"));
  }
});

test("defaults index pages without a valid layout to hub", () => {
  const formatted = formatIndexPage("title: Test\ncondo: Example");
  assert.match(formatted, /^layout: hub$/m);
  assert.match(formatted, /^content_type: hub$/m);
});
