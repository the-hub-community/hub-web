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
  ? [...walk(path.join(root, "content")), ...walk(path.join(root, "_pros")), ...walk(path.join(root, "_posts"))]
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
    ["bare URL line", /^\s*https?:\/\/\S+/m],
    ["accidental label heading", /^##\s+(?:🎉\s+)?(?:Address:|Source:|Information only)/m],
    ["bare URL link label", /\[https?:\/\/[^\]]+\]\(https?:\/\//],
    ["raw URL in anchor text", />\s*https?:\/\//i],
    ["unlinked source or map URL", /(?:Google Maps|Apple Maps|Source):\s*https?:\/\//i],
    ["unresolved reference token", /\[(?:ref(?:erence)?(?::|\s)\s*\d+|\^(?:reference:\s*)?\d+)\]/i],
    ["broken bold marker", /[A-Za-z0-9]\*\*[A-Za-z0-9]|^\*\*- /m],
    ["media include inside list item", /^\s*[-*+]\s+.*{%\s*include\s+(?:media-figure|video-embed)/m],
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
  const outsideMapCards = text
    .replace(/<article\b[^>]*class=["'][^"']*\bfestival-card\b[^"']*["'][^>]*>[\s\S]*?<\/article>/gi, "")
    .replace(/<div\b[^>]*class=["'][^"']*\bamcss\b[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, "");
  if (/^\s*(?:[-*+]\s*)?(?:Google Maps|Apple Maps)(?:\s+directions)?(?:\s*:|\s*$)|^\s*[-*+]\s+\[(?:Google|Apple) Maps(?: directions)?\]\(/im.test(outsideMapCards)) {
    console.error(`${rel}: map link outside card`);
    errors++;
  }
  const listHasBareUrl = [...text.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/gi)].some(([item]) => {
    const visibleText = item
      .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, "")
      .replace(/\[[^\]]+\]\(https?:\/\/[^)\s]+\)/gi, "");
    return /https?:\/\//i.test(visibleText);
  });
  if (listHasBareUrl) {
    console.error(`${rel}: bare URL in list item`);
    errors++;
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
