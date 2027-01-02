import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const formatter = path.join(root, "scripts", "format-wiki-pages.mjs");
const linter = path.join(root, "scripts", "lint-wiki-pages.mjs");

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

function formatBodyPage(body, frontmatter = "layout: wiki\ntitle: Test\ncommunity: Example") {
  const fixtureDir = fs.mkdtempSync(path.join(root, "content", ".format-wiki-pages-test-"));
  const fixturePath = path.join(fixtureDir, "page.md");

  try {
    fs.writeFileSync(fixturePath, `---\n${frontmatter}\n---\n\n${body}\n`);
    const args = [formatter, path.relative(root, fixturePath)];
    const firstRun = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
    assert.equal(firstRun.status, 0, firstRun.stderr);
    const first = fs.readFileSync(fixturePath, "utf8");

    const secondRun = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
    assert.equal(secondRun.status, 0, secondRun.stderr);
    const second = fs.readFileSync(fixturePath, "utf8");
    assert.equal(first, second, "formatting must be idempotent");
    return { first, second };
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
}

function lintBodyPage(body) {
  const fixtureDir = fs.mkdtempSync(path.join(root, "content", ".lint-wiki-pages-test-"));
  const fixturePath = path.join(fixtureDir, "page.md");

  try {
    fs.writeFileSync(fixturePath, body);
    return spawnSync(process.execPath, [
      linter,
      path.relative(root, fixturePath),
    ], { cwd: root, encoding: "utf8" });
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

test("keeps event metadata in one card and renders highlights as outside headings", () => {
  const { first } = formatBodyPage([
    "1. HIGH ULTRA LOUNGE",
    "",
    "## 🎉 Rooftop with DJ | ₹4,499 | Dec 31, 2026, 8 p.m.–1 a.m. | Brigade Gateway, Rajajinagar",
    "",
    "## Address: High Ultra Lounge, Brigade Gateway, Bengaluru",
    "",
    "Google Maps: [Directions](https://maps.example.com/venue?a=1&b=2)",
    "",
    "Apple Maps: [Directions](https://maps.example.com/apple?a=1&b=2)",
    "",
    "Source: [https://events.example.com](https://events.example.com)",
    "",
    "More details about the event.",
    "",
    "## 2. ANOTHER EVENT",
    "",
    "When: Jan 1, 2027, 8 p.m.",
    "",
    "Address: Example Venue, City",
  ].join("\n"));

  assert.match(first, /<div class="festival-grid">/);
  assert.equal((first.match(/<div class="festival-grid">/g) || []).length, 2);
  assert.equal((first.match(/<article class="festival-card">/g) || []).length, 2);
  assert.match(first, /<h3>High Ultra Lounge<\/h3>/);
  assert.match(first, /<h3>Another Event<\/h3>/);
  assert.match(first, /<p class="festival-card__date">Dec 31, 2026, 8 p\.m\.–1 a\.m\.<\/p>/);
  assert.match(first, /<li>₹4,499<\/li>/);
  assert.match(first, /<li>Source: <a href="https:\/\/events\.example\.com">Events<\/a><\/li>/);
  assert.match(first, /<li>Address: High Ultra Lounge, Brigade Gateway, Bengaluru<\/li>/);
  assert.match(first, /<a class="wiki-map-link" href="https:\/\/maps\.example\.com\/venue\?a=1&amp;b=2">Google Maps<\/a>/);
  assert.match(first, /<a class="wiki-map-link" href="https:\/\/maps\.example\.com\/apple\?a=1&amp;b=2">Apple Maps<\/a>/);
  assert.match(first, /^## Rooftop with DJ$/m);
  assert.match(first, /- More details about the event\./);
  assert.doesNotMatch(first, /<div class="amcss">/);
  assert.doesNotMatch(first, /^[-*+]\s+(?:Google Maps|Apple Maps)\b/m);
  assert.doesNotMatch(first, /^##\s+🎉|^##\s+Address:/m);
  assert.doesNotMatch(first, />(?:https?:\/\/)/);
});

test("nests source and map metadata and labels bare source URLs", () => {
  const { first } = formatBodyPage([
    "## Deals",
    "",
    "- Store deal",
    "",
    "Source: [https://shop.example.com](https://shop.example.com)",
    "",
    "Google Maps: [https://maps.example.com/google](https://maps.example.com/google)",
    "",
    "- [https://shop.example.com/online](https://shop.example.com/online)",
    "",
    "- [🧭 Apple Maps directions](https://maps.example.com/apple)",
  ].join("\n"));
  const body = first.replace(/^---[\s\S]*?---\n\n/, "");

  assert.match(body, /- Store deal\n  - \[Shop\]\(https:\/\/shop\.example\.com\)\n  - Google Maps: \[Official Details\]\(https:\/\/maps\.example\.com\/google\)\n- \[Official Details\]\(https:\/\/shop\.example\.com\/online\)\n  - \[🧭 Apple Maps directions\]\(https:\/\/maps\.example\.com\/apple\)/);
  assert.doesNotMatch(body, /\n\n  - (?:\[Source\]|Google Maps|Apple Maps)/);
});

test("preserves explicit HTML lists inside place cards", () => {
  const { first } = formatBodyPage([
    '<div class="amcss">',
    "",
    "<h3>Example Place</h3>",
    "",
    "<ul>",
    "",
    "<li>Address: 1 Main Street</li>",
    "",
    '<li><a href="https://maps.example.com">Google Maps</a></li>',
    "",
    "</ul>",
    "",
    "</div>",
  ].join("\n"));

  assert.match(first, /<div class="amcss">[\s\S]*?<ul>\n\n<li>Address: 1 Main Street<\/li>\n\n<li><a href="https:\/\/maps\.example\.com" class="wiki-map-link">Google Maps<\/a><\/li>\n\n<\/ul>[\s\S]*?<\/div>/);
});

test("keeps existing event place details in the event card and headings outside it", () => {
  const { first } = formatBodyPage([
    '<div class="festival-grid">',
    "",
    '<article class="festival-card">',
    "",
    '<p class="festival-card__date">Dec 31, 2026, 8 p.m.</p>',
    "",
    "<h3>HIGH ULTRA LOUNGE</h3>",
    "",
    '<div class="festival-card__description">',
    "",
    "<ul>",
    "",
    "<li>🎉 Rooftop with DJ</li>",
    "",
    "<li>₹4,499</li>",
    "",
    "<li>Address: High Ultra Lounge, Bengaluru</li>",
    "",
    '<li>Google Maps: <a href="https://maps.example.com/place?a=1&b=2">https://maps.example.com/place?a=1&b=2</a></li>',
    "",
    "</ul>",
    "",
    "</div>",
    "",
    "</article>",
    "",
    "</div>",
  ].join("\n"));

  assert.match(first, /<h3>High Ultra Lounge<\/h3>/);
  assert.match(first, /<li>₹4,499<\/li>/);
  assert.match(first, /<li>Address: High Ultra Lounge, Bengaluru<\/li>/);
  assert.match(first, /<a class="wiki-map-link" href="https:\/\/maps\.example\.com\/place\?a=1&amp;b=2">Google Maps<\/a>/);
  assert.match(first, /\n## Rooftop with DJ/);
  assert.doesNotMatch(first, /<div class="amcss">/);
  assert.doesNotMatch(first, />https:\/\/maps/);
});

test("merges a matching place card into an event card without an existing list", () => {
  const { first } = formatBodyPage([
    '<div class="festival-grid">',
    "",
    '<article class="festival-card">',
    "",
    '<p class="festival-card__date">Dec 31, 2026, 8 p.m.</p>',
    "",
    "<h3>Example Event</h3>",
    "",
    '<div class="festival-card__description">Event details.</div>',
    "",
    "</article>",
    "",
    '<div class="amcss">',
    "",
    "<h3>Example Event</h3>",
    "",
    "<p>Address: 1 Main Street</p>",
    "",
    '<p><a href="https://maps.example.com">Google Maps</a></p>',
    "",
    "</div>",
    "",
    "</div>",
  ].join("\n"));

  assert.match(first, /<div class="festival-card__description">\n\nEvent details\.\n\n<ul>/);
  assert.match(first, /<li>Address: 1 Main Street<\/li>/);
  assert.match(first, /<li><a class="wiki-map-link" href="https:\/\/maps\.example\.com">Google Maps<\/a><\/li>/);
  assert.doesNotMatch(first, /<div class="amcss">/);
});

test("formats non-event address and map sections as place cards", () => {
  const { first } = formatBodyPage([
    "## 1. NEW SKY FAMILY RESTAURANT",
    "",
    "Special family meal for the weekend.",
    "",
    "Price: ₹899",
    "",
    "Address: Kadabagere Cross, Bengaluru 560091",
    "",
    "Google Maps: https://maps.example.com/place?a=1&b=2",
    "",
    "Apple Maps: https://maps.example.com/apple",
    "",
    "Source: https://swiggy.com/restaurants/example",
  ].join("\n"));

  assert.match(first, /<div class="amcss">[\s\S]*?<h3>New Sky Family Restaurant<\/h3>/);
  assert.match(first, /<p>Price: ₹899<\/p>/);
  assert.match(first, /<a class="wiki-map-link" href="https:\/\/maps\.example\.com\/place\?a=1&amp;b=2">Google Maps<\/a>/);
  assert.match(first, /<a class="wiki-map-link" href="https:\/\/maps\.example\.com\/apple">Apple Maps<\/a>/);
  assert.match(first, /<a href="https:\/\/swiggy\.com\/restaurants\/example">Swiggy Dineout<\/a>/);
  assert.match(first, /- Special family meal for the weekend\./);
  assert.doesNotMatch(first, /Google Maps: https:|Apple Maps: https:|Source: https:/);
});

test("hoists media includes out of Markdown list items", () => {
  const { first } = formatBodyPage([
    "## Media",
    "",
    '- {% include media-figure.html src="https://images.example.com/photo.jpg" alt="Photo" %}Photo caption',
    "- {% include video-embed.html provider=\"youtube\" id=\"abc123\" title=\"Video\" %}Video caption",
  ].join("\n"));
  const body = first.replace(/^---[\s\S]*?---\n\n/, "");

  assert.match(body, /\n\n\{% include media-figure\.html src="https:\/\/images\.example\.com\/photo\.jpg" alt="Photo" %\}\n\n- Photo caption/);
  assert.match(body, /\n\n\{% include video-embed\.html provider="youtube" id="abc123" title="Video" %\}\n\n- Video caption/);
  assert.doesNotMatch(body, /^\s*[-*+]\s+.*{%\s*include\s+(?:media-figure|video-embed)/m);
});

test("links bare URLs continued from broadcast list items", () => {
  const { first } = formatBodyPage([
    "- Last checked: Jan 1, 2027. Information only, check store link before you shop.",
    "https://www.vijaysales.com/p/261227/apple-iphone-17-256gb-storage-lavender",
    "https://www.croma.com/lp-neu-electronics-sale",
    "https://classicalevents.in/Details/swarazankar-music-festival-pune",
  ].join("\n"), "layout: broadcast\ntitle: Test\ncommunity: Pune");

  assert.match(first, /- Last checked: Jan 1, 2027\.[\s\S]*\n  - \[Vijay Sales\]\(https:\/\/www\.vijaysales\.com\/p\/261227\/apple-iphone-17-256gb-storage-lavender\)\n  - \[Croma\]\(https:\/\/www\.croma\.com\/lp-neu-electronics-sale\)\n  - \[Classical Events\]\(https:\/\/classicalevents\.in\/Details\/swarazankar-music-festival-pune\)/);
  assert.doesNotMatch(first, />\s*https?:\/\//);
});

test("repairs malformed bold markers and keeps emphasis italic", () => {
  const { first } = formatBodyPage([
    "**- Sale: up to 50% off**",
    "New Sky Family**Restaurant",
    "<em>Note</em> and <i>hint</i>",
  ].join("\n"));
  const body = first.replace(/^---[\s\S]*?---\n\n/, "");

  assert.match(body, /^- \*\*Sale: up to 50% off\*\*$/m);
  assert.match(body, /New Sky Family\*\* Restaurant/);
  assert.match(body, /\*Note\* and \*hint\*/);
});

test("linter rejects accidental headings, bare URL labels, broken bold, and inline media", () => {
  const invalid = lintBodyPage([
    "## 🎉 Address: Example Venue",
    "[https://example.com](https://example.com)",
    '<a href="https://example.com">https://example.com</a>',
    "https://example.com/loose",
    "<li>More details: https://example.com/list-item</li>",
    "Google Maps: https://maps.example.com",
    "- Google Maps",
    "Source: https://source.example.com",
    "Broken**Word",
    "**- Sale",
    '- {% include media-figure.html src="https://example.com/image.jpg" alt="Image" %}',
  ].join("\n"));
  assert.equal(invalid.status, 1);
  for (const issue of [
    "accidental label heading",
    "bare URL link label",
    "raw URL in anchor text",
    "bare URL line",
    "bare URL in list item",
    "unlinked source or map URL",
    "map link outside card",
    "broken bold marker",
    "media include inside list item",
  ]) {
    assert.match(invalid.stderr, new RegExp(issue));
  }

  const valid = lintBodyPage([
    "## Deals",
    "",
    "- [Official Details](https://example.com)",
    "",
    '<div class="festival-grid">',
    "",
    '<article class="festival-card">',
    "",
    '<a class="wiki-map-link" href="https://maps.example.com">Google Maps</a>',
    "",
    "</article>",
    "",
    "</div>",
  ].join("\n"));
  assert.equal(valid.status, 0, valid.stderr);
});

test("labels page sources and collects reference links", () => {
  const { first } = formatBodyPage([
    "Facts use a citation [reference:1].",
    "",
    "Source: [https://in.bookmyshow.com/events/example](https://in.bookmyshow.com/events/example)",
    "",
    "[^1]: https://parks.example.com/trails",
  ].join("\n"));

  assert.match(first, /## Sources\n\n- \[BookMyShow\]\(https:\/\/in\.bookmyshow\.com\/events\/example\)/);
  assert.match(first, /\[Reference 1\]\(https:\/\/parks\.example\.com\/trails\)/);
  assert.match(first, /## References\n\n- \[Reference 1\]\(https:\/\/parks\.example\.com\/trails\)/);
  assert.doesNotMatch(first, />(?:https?:\/\/)|\[reference:1\]|\[\^1\]/i);
});

test("collapses front matter blank lines and remains idempotent", () => {
  const { first, second } = formatBodyPage("## Section\n\nBody.", "layout: wiki\n\ntitle: Test\n\ncommunity: Example");

  assert.match(first, /^---\nlayout: wiki\ntitle: Test\ncommunity: Example\ncontent_type: wiki/);
  assert.doesNotMatch(first.split("---\n")[1], /\n\n/);
  assert.equal(first, second);
});
