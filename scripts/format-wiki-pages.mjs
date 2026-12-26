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
  ? [
      ...walk(path.join(root, "content")),
      ...walk(path.join(root, "_pros")),
      ...walk(path.join(root, "general")),
    ]
  : explicit.map((file) => path.resolve(root, file));

function splitFrontmatter(text) {
  if (!text.startsWith("---")) return { fm: "", body: text };
  const end = text.indexOf("\n---", 3);
  if (end < 0) return { fm: "", body: text };
  return { fm: text.slice(4, end).trim(), body: text.slice(end + 4).replace(/^\s*\n/, "") };
}

function yamlSet(fm, key, value) {
  const safe = String(value).replace(/"/g, '\\"');
  const re = new RegExp(`^${key}:.*$`, "m");
  if (re.test(fm)) return fm.replace(re, `${key}: "${safe}"`);
  return `${fm.trim()}${fm.trim() ? "\n" : ""}${key}: "${safe}"`;
}

function unquotedYamlSet(fm, key, value) {
  const re = new RegExp(`^${key}:.*$`, "m");
  if (re.test(fm)) return fm.replace(re, `${key}: ${value}`);
  return `${fm.trim()}${fm.trim() ? "\n" : ""}${key}: ${value}`;
}

function mediaInclude(media) {
  const src = media.match(/(?:src=|src:)\s*["']([^"']+)/i)?.[1];
  if (!src) return "";
  const isIframe = /^<iframe/i.test(media);
  if (isIframe) {
    const id = src.match(/(?:embed\/|v=)([A-Za-z0-9_-]+)/)?.[1];
    return id
      ? `{% include video-embed.html provider="youtube" id="${id}" title="Video" %}`
      : `{% include video-embed.html src="${src}" title="Video" %}`;
  }
  const alt = media.match(/alt=["']([^"']*)/i)?.[1] || "Illustration";
  return `{% include media-figure.html src="${src}" alt="${alt}" %}`;
}

function indentInlineMapLinks(markdown) {
  return markdown.split("\n").map((line) => {
    const bullet = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (!bullet) return line;

    const mapLinks = [];
    const mapLinkPattern =
      /(?:\s*[—–-]\s*)?(Google Maps|Apple Maps)\s*:\s*(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/\S+)/gi;
    const parentText = bullet[3]
      .replace(mapLinkPattern, (_match, label, url) => {
        mapLinks.push(`${label}: ${url}`);
        return "";
      })
      .replace(/\s+/g, " ")
      .replace(/\s+[—–-]\s*$/, "")
      .trim();

    if (!mapLinks.length || !parentText) return line;

    const parent = `${bullet[1]}${bullet[2]} ${parentText}`;
    const children = mapLinks.map((mapLink) => `${bullet[1]}  - ${mapLink}`);
    return [parent, ...children].join("\n");
  }).join("\n");
}

function normalizeHeadingLevels(markdown) {
  let fenceCharacter = "";
  let fenceLength = 0;
  let headingOffset = null;
  let previousLevel = 1;

  return markdown.split("\n").map((line) => {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      const character = fence[1][0];
      if (!fenceCharacter) {
        fenceCharacter = character;
        fenceLength = fence[1].length;
      } else if (character === fenceCharacter && fence[1].length >= fenceLength) {
        fenceCharacter = "";
        fenceLength = 0;
      }
      return line;
    }
    if (fenceCharacter) return line;

    const heading = line.match(/^( {0,3})(#{1,6})(\s+.+?)(\r?)$/);
    if (!heading) return line;

    const originalLevel = heading[2].length;
    if (headingOffset === null) headingOffset = Math.max(0, originalLevel - 2);
    const shiftedLevel = Math.max(2, originalLevel - headingOffset);
    const level = Math.min(shiftedLevel, previousLevel + 1);
    previousLevel = level;
    return `${heading[1]}${"#".repeat(level)}${heading[3]}${heading[4]}`;
  }).join("\n");
}

function cleanBody(body) {
  const preservedHtml = [];
  const preserveHtml = (html) => {
    const token = `__PRESERVED_FESTIVAL_HTML_${preservedHtml.length}__`;
    preservedHtml.push({ token, html });
    return token;
  };
  let out = body
    .replace(/<article class="festival-card">[\s\S]*?<\/article>/gi, preserveHtml)
    .replace(/<div class="festival-grid">[\s\S]*?<\/div>/gi, preserveHtml)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/<\/?(div|section)[^>]*>/gi, "")
    .replace(/<p><strong>([^<]+)<\/strong><\/p>/gi, (_, text) => {
      const clean = text.trim().replace(/^\d+\.\s*/, "");
      return `\n## ${clean}\n`;
    })
    .replace(/<p>\s*#([^<]+)<\/p>/gi, "\n## $1\n")
    .replace(/<h1[^>]*>.*?<\/h1>/gis, "")
    .replace(/^#\s+.+$/gm, "")
    .replace(/\[reference:\d+\]/gi, "")
    .replace(/&lt;\/figure&gt;|&lt;\/div&gt;/gi, "")
    .replace(/<figure[^>]*>[\s\S]*?<img[^>]*>[\s\S]*?<\/figure>/gi, (m) => mediaInclude(m))
    .replace(/<img[^>]*>/gi, (m) => mediaInclude(m))
    .replace(/<iframe[^>]*><\/iframe>|<iframe[^>]*\/?>/gi, (m) => mediaInclude(m));

  out = out.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, content) => {
    const media = content.match(/(?:{%\s*include\s+(?:media-figure|video-embed)[^%]*%}|<img[^>]*>|<iframe[^>]*>)/gi) || [];
    content = content
      .replace(/{%\s*include\s+(?:media-figure|video-embed)[^%]*%}/gi, "")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/\*\*/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const url = content.match(/https?:\/\/[^\s)]+/)?.[0];
    if (url && /^https?:\/\//.test(content)) {
      const label = content.replace(url, "").replace(/[)\]}-]+/g, "").trim() || "Official Details";
      content = `[${label}](${url})`;
    }
    if (content.length > 450) {
      const chunks = content.match(/[^.!?]+(?:[.!?]+(?:\s+|$)|$)/g) || [content];
      content = chunks.map((chunk) => chunk.trim()).join("\n  - ");
      content = content.replace(/^/, "");
    }
    const prefix = media.length ? `${media.join("\n\n")}\n\n` : "";
    return `${prefix}- ${content}`;
  });

  out = out
    .replace(/<ul[^>]*>|<\/ul>/gi, "")
    .replace(/<ol[^>]*>|<\/ol>/gi, "")
    .replace(/<p[^>]*>/gi, "")
    .replace(/<\/p>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/•\s*/g, "- ")
    .replace(/^\*\*(.+)\*\*$/gm, "## $1")
    .replace(/^\-\s*https?:\/\/\S+$/gm, (line) => {
      const url = line.replace(/^-\s*/, "");
      return `- [Official Details](${url})`;
    })
    .replace(/<strong>|<\/strong>|<em>|<\/em>|<b>|<\/b>/gi, "**")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();

  out = out.replace(/(?<!^)\n(?!\n)(?=#{2,3} )/gm, "\n\n");
  out = out.split("\n").map((line) => {
    if (line.length <= 450 || /^#{1,6}\s|^>|{%\s*include/.test(line)) return line;
    const sentences = line.match(/[^.!?]+(?:[.!?]+(?:\s+|$)|$)/g) || [line];
    const chunks = [];
    let chunk = "";
    for (const sentence of sentences) {
      if ((chunk + sentence).length <= 450) chunk += sentence;
      else {
        if (chunk.trim()) chunks.push(chunk.trim());
        chunk = sentence;
      }
    }
    if (chunk.trim()) chunks.push(chunk.trim());
    const prefix = line.startsWith("- ") ? "- " : "";
    if (prefix) return chunks.map((chunk, index) => `${index ? "- " : "- "}${chunk.replace(/^-\s*/, "")}`).join("\n");
    return chunks.join("\n\n");
  }).join("\n");
  out = out.replace(/^-\s*({%\s*include\s+(?:media-figure|video-embed)[^%]*%})\s*(.+)$/gm, "$1\n\n- $2");
  out = indentInlineMapLinks(out);
  for (const { token, html } of preservedHtml.reverse()) {
    out = out.replace(token, html);
  }
  return out + "\n";
}

const expiredBroadcastNames = [
  "street-sweeping-notice",
  "diwali-fireworks-notice",
  "seasons-christmas-show",
  "mississauga---superstore-thank-you-day",
  "bangalore---hay-offer-ends-nov-15",
  "bangalore---little-beats",
  "mississauga---santa-claus-parade",
  "bangalore---flipkart-ajio-and-myntra-sales-end-nov-21",
  "noida---ajio-winterwear-fest-ends-nov-21",
  "mississauga---christmas-in-the-village-clarkson",
  "mississauga---black-friday-deals",
  "bangalore---festival-of-sound-and-speed",
  "pune---dastkari-haat",
  "nasa-free-online-course",
  "bangalore---flipkart-black-friday-ends-nov-27",
  "noida---flipkart-black-friday-ends-nov-27",
  "mississauga---light-up-the-port",
  "black-friday-deals-end-sun-nov-29",
  "pune---shri-mataji-festival-of-music",
];

let changed = 0;
for (const file of files) {
  if (!fs.existsSync(file)) continue;
  const original = fs.readFileSync(file, "utf8");
  let { fm, body } = splitFrontmatter(original);
  const rel = path.relative(root, file).replace(/\\/g, "/");

  if (fm) {
    if (rel.startsWith("content/")) {
      const lowerName = path.basename(file, path.extname(file)).toLowerCase();
      const isIndex = lowerName === "index";
      const layoutMatch = fm.match(/^layout:\s*(.+)$/m);
      const currentLayout = layoutMatch?.[1]?.replace(/["']/g, "").trim();
      if (currentLayout === "broadcast") {
        fm = yamlSet(fm, "community", fm.match(/^condo:\s*(.+)$/m)?.[1]?.replace(/["']/g, "") || "General");
      } else if (rel.includes("/broadcasts/")) {
        fm = unquotedYamlSet(fm, "layout", "broadcast");
        fm = yamlSet(fm, "community", fm.match(/^condo:\s*(.+)$/m)?.[1]?.replace(/["']/g, "") || "General");
      } else if (rel.endsWith(".md") && !fm.includes("layout: listing")) {
        const contentLayout = ["hub", "wiki"].includes(currentLayout)
          ? currentLayout
          : isIndex ? "hub" : "wiki";
        fm = unquotedYamlSet(fm, "layout", contentLayout);
        fm = unquotedYamlSet(fm, "content_type", contentLayout);
        if (!/^community:/m.test(fm)) {
          fm = yamlSet(fm, "community", fm.match(/^condo:\s*(.+)$/m)?.[1]?.replace(/["']/g, "") || "General");
        }
        if (!/^last_verified:/m.test(fm)) {
          fm = unquotedYamlSet(fm, "last_verified", "2026-12-05");
        }
        if (!/^summary:/m.test(fm)) {
          const summary = String(fm.match(/^title:\s*(.+)$/m)?.[1] || "Community resource").replace(/^["']|["']$/g, "");
          fm = yamlSet(fm, "summary", summary);
        }
      }
    } else if (rel.startsWith("_pros/")) {
      fm = unquotedYamlSet(fm, "layout", "listing");
      fm = unquotedYamlSet(fm, "category", fm.match(/^category:\s*(.+)$/m)?.[1]?.replace(/["']/g, "") || "General");
      fm = yamlSet(fm, "community", fm.match(/^condo:\s*(.+)$/m)?.[1]?.replace(/["']/g, "") || "General");
      fm = unquotedYamlSet(fm, "status", fm.match(/^listing_status:\s*(.+)$/m)?.[1]?.replace(/["']/g, "") || "active");
      fm = fm.replace(/^listing_status:\s*.*$/m, "");
      if (!/^expires_at:/m.test(fm)) fm = unquotedYamlSet(fm, "expires_at", "2027-12-05T23:59:59Z");
    }

    if (rel.startsWith("content/") && rel.includes("/broadcasts/")) {
      const fileName = path.basename(file).toLowerCase();
      if (expiredBroadcastNames.some((prefix) => fileName.includes(prefix))) {
        fm = unquotedYamlSet(fm, "archived", "true");
        fm = unquotedYamlSet(fm, "sitemap", "false");
        fm = unquotedYamlSet(fm, "expires_at", "2026-11-30T23:59:59Z");
      }
      if (fileName.includes("black-friday-ends-nov-27") ||
          fileName.includes("light-up-the-port") ||
          fileName.includes("black-friday-deals-end-sun-nov-29") ||
          fileName.includes("shri-mataji-festival")) {
        fm = unquotedYamlSet(fm, "expires_at", "2026-12-02T23:59:59Z");
        fm = unquotedYamlSet(fm, "archived", "true");
        fm = unquotedYamlSet(fm, "sitemap", "false");
      }
      if (fileName.includes("christmas-market-at-the-ranch")) {
        fm = unquotedYamlSet(fm, "expires_at", "2026-12-06T23:59:59Z");
      }
      if (fileName.includes("top-online-courses")) {
        fm = unquotedYamlSet(fm, "expires_at", "2026-12-11T23:59:59Z");
      }
    }

    body = cleanBody(body);
    const pageLayout = fm.match(/^layout:\s*["']?([^"'\s]+)/m)?.[1];
    if (pageLayout === "wiki" || pageLayout === "hub") {
      body = normalizeHeadingLevels(body);
    }
    const next = `---\n${fm.trim()}\n---\n\n${body}`;
    if (next !== original) {
      fs.writeFileSync(file, next);
      changed++;
    }
  }

  if (!fm && /\.(html)$/i.test(file)) {
    const appPages = ["index.html", "communities.html", "marketplace.html", "notices.html", "festivals.html", "favorites.html", "my-submissions.html", "status.html", "account.html"];
    if (appPages.includes(path.basename(file))) {
      const next = original.replace(/^---\n([\s\S]*?)\n---/, (m) => m.includes("layout:") ? m.replace(/layout:\s*\S+/, "layout: app-shell") : m.replace(/\n/, "\nlayout: app-shell\n"));
      if (next !== original) fs.writeFileSync(file, next);
    }
  }
}
console.log(`Formatted ${changed} page(s).`);
