import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const args = process.argv.slice(2);
const all = args.includes("--all");
const explicit = args.filter((arg) => arg !== "--all");
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(md|html)$/i.test(entry.name)) out.push(full);
  }
  return out;
}
const files = all
  ? [...walk(path.join(root, "content")), ...walk(path.join(root, "_pros"))]
  : explicit.map((file) => path.resolve(root, file));

let errors = 0;
for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(root, file).replace(/\\/g, "/");
  const checks = [
    ["lh-content-body", /lh-content-body|lh-section|lh-text|lh-align-|lh-clear/],
    ["escaped list HTML", /&lt;ul&gt;|&lt;li&gt;/],
    ["stray escaped figure/div", /&lt;\/figure&gt;|&lt;\/div&gt;/],
    ["reference token", /\[reference:/i],
    ["media inside list", /<li[^>]*>[\s\S]*?<img|<li[^>]*>[\s\S]*?<iframe/i],
    ["bare URL in list item", /<li[^>]*>https?:\/\//i],
  ];
  if (rel.startsWith("content/") && rel.includes("/broadcasts/")) {
    const fm = text.match(/^---\n([\s\S]*?)\n---/)?.[1] || "";
    if (!/^expires_at:/m.test(fm)) checks.push(["broadcast missing expires_at", /$a/]);
  }
  for (const [label, re] of checks) {
    if (re.test(text)) {
      console.error(`${rel}: ${label}`);
      errors++;
    }
  }
  for (const match of text.match(/^#{1,6}\s+.+$/gm) || []) {
    const level = match.match(/^#+/)?.[0].length || 0;
    if (level === 1) {
      const body = text.replace(/^---[\s\S]*?---/, "");
      if (body.includes(match)) {
        console.error(`${rel}: H1 in Markdown body`);
        errors++;
      }
    }
  }
  for (const line of text.split(/\n+/)) {
    if (line.length > 600 && !line.trim().startsWith("<")) {
      console.error(`${rel}: paragraph exceeds 600 characters`);
      errors++;
    }
  }
}

if (errors) {
  console.error(`Lint failed with ${errors} error(s).`);
  process.exit(1);
}
console.log("Wiki lint passed.");
