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
      ...walk(path.join(root, "_posts")),
      ...walk(path.join(root, "general")),
    ]
  : explicit.map((file) => path.resolve(root, file));

function splitFrontmatter(text) {
  if (!text.startsWith("---")) return { fm: "", body: text };
  const end = text.indexOf("\n---", 3);
  if (end < 0) return { fm: "", body: text };
  return {
    fm: text.slice(4, end).replace(/\n{2,}/g, "\n").trim(),
    body: text.slice(end + 4).replace(/^\s*\n/, ""),
  };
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

function eventHeading(line) {
  return line.match(/^(?:##\s+)?(?:🎉\s*)?(\d+)\.\s+(.+?)\r?$/);
}

function isLegacyEventSection(lines) {
  const section = lines.join("\n");
  const hasAddress = /^\s*(?:##\s+)?(?:\*\*)?Address:/im.test(section);
  const hasWhen = /^\s*(?:##\s+)?(?:\*\*)?When:/im.test(section);
  const hasDateOrTime =
    /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+20\d{2}/i.test(section) ||
    /\d{1,2}(?::\d{2})?\s*(?:a\.m\.|p\.m\.|am|pm)\b/i.test(section);
  return hasAddress && (hasWhen || hasDateOrTime);
}

const sourcePlatforms = new Map([
  ["bookmyshow.com", "BookMyShow"],
  ["allevents.in", "AllEvents"],
  ["luru.life", "Luru Life"],
  ["swiggy.com", "Swiggy Dineout"],
  ["bigbasket.com", "BigBasket"],
  ["vijaysales.com", "Vijay Sales"],
  ["croma.com", "Croma"],
  ["classicalevents.in", "Classical Events"],
]);

function titleCaseEventTitle(title) {
  if (!/[A-Z]/.test(title) || /[a-z]/.test(title)) return title;
  const acronyms = new Set(["MLR", "FC", "DJ", "VIP", "GA", "INR", "MRP"]);
  return title.replace(/[\p{L}][\p{L}\p{M}'’.-]*/gu, (word) => {
    const upper = word.toUpperCase();
    return acronyms.has(upper) ? upper : `${word[0]}${word.slice(1).toLowerCase()}`;
  });
}

function htmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function decodeHtmlEntities(value) {
  return value.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function sourceLabel(url) {
  try {
    const hostname = new URL(decodeHtmlEntities(url)).hostname.toLowerCase().replace(/^www\./, "");
    for (const [domain, label] of sourcePlatforms) {
      if (hostname === domain || hostname.endsWith(`.${domain}`)) return label;
    }
    const platform = hostname.split(".")[0].replace(/[-_]+/g, " ");
    return platform ? platform.replace(/\b\w/g, (letter) => letter.toUpperCase()) : "Official Source";
  } catch {
    return "Official Source";
  }
}

function linkifyInlineUrls(line) {
  if (/{%\s*include\b/i.test(line)) return line;
  return line.replace(/https?:\/\/[^\s<>"')\]]+/gi, (rawUrl, offset) => {
    const prefix = line.slice(0, offset);
    if (/\]\([^)]*$/.test(prefix) || /<[^>]*$/.test(prefix)) return rawUrl;

    const punctuation = rawUrl.match(/[.,!?;:]+$/)?.[0] || "";
    const url = rawUrl.slice(0, rawUrl.length - punctuation.length);
    return url ? `[${sourceLabel(url)}](${url})${punctuation}` : rawUrl;
  });
}

function linkifyBareUrls(markdown) {
  let listIndent = null;
  return markdown.split("\n").map((line) => {
    if (!line.trim()) {
      listIndent = null;
      return line;
    }

    const bullet = line.match(/^(\s*)[-*+]\s+/);
    if (bullet) listIndent = bullet[1].length;

    if (/^\s*https?:\/\//i.test(line)) {
      const linked = linkifyInlineUrls(line.trim());
      return listIndent === null ? linked : `${" ".repeat(listIndent + 2)}- ${linked}`;
    }
    return linkifyInlineUrls(line);
  }).join("\n");
}

function normalizeSourceLinks(markdown) {
  return markdown
    .replace(/Source:\s*\[(?:https?:\/\/[^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, (_match, url) =>
      `Source: [${sourceLabel(url)}](${url})`,
    )
    .replace(/Source:\s*(https?:\/\/\S+)/gi, (_match, url) =>
      `Source: [${sourceLabel(url)}](${url})`,
    )
    .replace(/\[(https?:\/\/[^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "[Official Details]($2)");
}

function markdownLinkToHtml(text) {
  return normalizeSourceLinks(text).replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    (_match, label, url) => `<a href="${htmlEscape(url)}">${htmlEscape(label)}</a>`,
  );
}

function extractUrl(text) {
  const markdownLink = text.match(/\]\((https?:\/\/[^)\s]+)\)/);
  if (markdownLink) return markdownLink[1];
  const htmlLink = text.match(/href=["']([^"']+)["']/i);
  if (htmlLink) return decodeHtmlEntities(htmlLink[1]);
  return text.match(/https?:\/\/[^\s<>)"']+/i)?.[0] || "";
}

function addressFromLine(line) {
  const cleaned = line.replace(/^##\s+/, "").trim().replace(/^[-*+]\s+/, "");
  const address = cleaned.match(/^(?:📍\s*)?\*{0,2}Address:\*{0,2}\s*(.+)$/i);
  return address ? address[1].replace(/<[^>]+>/g, "").trim() : "";
}

function mapFromLine(line) {
  const cleaned = line.replace(/^##\s+/, "").trim().replace(/^[-*+]\s+/, "");
  const textLabel = cleaned.match(/^(?:📍\s*)?(Google Maps|Apple Maps)(?:\s+directions)?\s*:/i)?.[1];
  const linkLabel = cleaned.match(/^\[(?:🧭\s*)?(Google|Apple) Maps(?:\s+directions)?\]\(/i)?.[1];
  const label = textLabel || (linkLabel ? `${linkLabel} Maps` : "");
  const url = extractUrl(cleaned);
  return label && url ? { label: `${label.split(" ")[0]} Maps`, url } : null;
}

function isEventDate(text) {
  return /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+20\d{2}|\d{1,2}(?::\d{2})?\s*(?:a\.m\.|p\.m\.|am|pm)\b/i.test(text);
}

function isPricingDetail(text) {
  return /(?:₹|\bINR\b|\bCAD\b|\bUSD\b|\$\s*\d|\b\d+(?:\.\d+)?%\s*(?:off|discount)|\bprice\b|\bfree entry\b)/i.test(text);
}

function formatEventOutsideDetails(details) {
  return details.map((detail) => {
    if (/^🎉\s*/u.test(detail)) {
      return `### ${titleCaseEventTitle(detail.replace(/^🎉\s*/u, "").trim())}`;
    }
    return `- ${detail}`;
  });
}

function placeCard(title, address, maps = [], details = [], location = "") {
  const cardTitle = htmlEscape(titleCaseEventTitle(title));
  const content = [
    `<h3>${cardTitle}</h3>`,
    address ? `<p>Address: ${htmlEscape(address)}</p>` : "",
    location ? `<p>Location: ${htmlEscape(location)}</p>` : "",
    ...maps.map(({ label, url }) =>
      `<p><a class="wiki-map-link" href="${htmlEscape(url)}">${label}</a></p>`,
    ),
    ...details.map((detail) => `<p>${markdownLinkToHtml(detail)}</p>`),
  ].filter(Boolean);
  return [
    '<div class="amcss">',
    "",
    ...content.flatMap((line, index) => index ? ["", line] : [line]),
    "",
    "</div>",
  ].join("\n");
}

function parseEventContent(title, lines, includeDate) {
  const details = lines
    .map((line) => line.replace(/^##\s+/, "").trim())
    .filter(Boolean);
  const address = details.map(addressFromLine).find(Boolean) || "";
  const maps = [];
  const priceDetails = [];
  const sourceDetails = [];
  const outsideDetails = [];
  const locationDetails = [];
  let date = "";

  for (const detail of details) {
    if (addressFromLine(detail)) continue;
    const map = mapFromLine(detail);
    if (map) {
      if (!maps.some((existing) => existing.label === map.label)) maps.push(map);
      continue;
    }
    const normalizedDetail = normalizeSourceLinks(detail);
    if (/^Source:/i.test(normalizedDetail)) {
      sourceDetails.push(normalizedDetail);
      continue;
    }

    const fields = detail.split(/\s*[|]\s*/).map((part) => part.trim()).filter(Boolean);
    let foundDate = false;
    for (const field of fields) {
      const cleanField = field.replace(/^\s*(?:🎉\s*)?When:\s*/i, "").trim();
      if (includeDate && isEventDate(cleanField)) {
        if (!date) date = cleanField;
        foundDate = true;
      } else if (isPricingDetail(field)) {
        priceDetails.push(field.replace(/^\s*(?:🎟️?\s*)?(?:\*\*)?Price:\s*(?:\*\*)?/i, "Price: "));
      } else if (foundDate) {
        locationDetails.push(field);
      } else {
        outsideDetails.push(field);
      }
    }
    if (!fields.length) {
      if (includeDate && isEventDate(detail)) date = detail.replace(/^\s*(?:🎉\s*)?When:\s*/i, "");
      else if (isPricingDetail(detail)) priceDetails.push(detail);
      else outsideDetails.push(detail);
    }
  }

  const eventTitle = titleCaseEventTitle(title.replace(/^(?:🎉\s*)?\d+\.\s*/, "").trim());
  const addressDetails = address ? [`Address: ${address}`] : [];
  const locationItems = locationDetails.map((location) => `Location: ${location}`);
  const mapDetails = maps.map(({ label, url }) =>
    `<a class="wiki-map-link" href="${htmlEscape(url)}">${label}</a>`,
  );
  const listItems = [
    ...priceDetails.map((detail) => `<li>${markdownLinkToHtml(detail.replace(/^\s*[-*+]\s+/, ""))}</li>`),
    ...sourceDetails.map((detail) => `<li>${markdownLinkToHtml(detail)}</li>`),
    ...addressDetails.map((detail) => `<li>${htmlEscape(detail)}</li>`),
    ...locationItems.map((detail) => `<li>${htmlEscape(detail)}</li>`),
    ...mapDetails.map((detail) => `<li>${detail}</li>`),
  ]
    .join("\n\n");

  const article = [
    '<article class="festival-card">',
    "",
    `<p class="festival-card__date">${htmlEscape(date)}</p>`,
    "",
    `<h3>${htmlEscape(eventTitle)}</h3>`,
    "",
    '<div class="festival-card__description">',
    ...(listItems ? ["", "<ul>", "", listItems, "", "</ul>", ""] : []),
    "</div>",
    "",
    "</article>",
  ].join("\n");
  return {
    cards: article,
    details: formatEventOutsideDetails(outsideDetails),
  };
}

function isPlaceSection(lines) {
  return lines.some((line) => addressFromLine(line) || mapFromLine(line));
}

function formatLegacyEventSections(markdown) {
  const lines = markdown.split("\n");
  const output = [];

  for (let index = 0; index < lines.length;) {
    const heading = eventHeading(lines[index]);
    if (!heading) {
      output.push(lines[index++]);
      continue;
    }

    let end = index + 1;
    while (end < lines.length) {
      if (eventHeading(lines[end])) break;
      const nextHeading = lines[end].match(/^##\s+(.+)/);
      if (nextHeading) {
        const headingText = nextHeading[1].replace(/^\*\*|\*\*$/g, "").trim();
        const isEventDetail = /^🎉\s+/u.test(headingText) &&
          /[a-z]/.test(headingText.replace(/^🎉\s*/, ""));
        if (!isEventDetail && !/^(?:Address|When):/i.test(headingText.replace(/^\*\*/, ""))) break;
      }
      end++;
    }
    const section = lines.slice(index, end);
    if (!isLegacyEventSection(section) && !isPlaceSection(section)) {
      output.push(lines[index++]);
      continue;
    }

    const cardTitle = heading[2].replace(/^(?:🎉\s*)?\d+\.\s*/, "").trim();
    const isEvent = isLegacyEventSection(section);
    const card = isEvent
      ? parseEventContent(cardTitle, section.slice(1), true)
      : (() => {
          const details = section.slice(1).map((line) => line.replace(/^##\s+/, "").trim()).filter(Boolean);
          const address = details.map(addressFromLine).find(Boolean) || "";
          const maps = details.map(mapFromLine).filter(Boolean);
          const pricing = details.filter(isPricingDetail);
          const otherDetails = details.filter((line) =>
            !addressFromLine(line) && !mapFromLine(line) && !isPricingDetail(line) && !/^Source:/i.test(line),
          );
          const sources = details
            .filter((line) => /^Source:/i.test(line))
            .map((line) => normalizeSourceLinks(line).replace(/^Source:\s*/i, ""));
          return {
            cards: placeCard(cardTitle, address, maps, [...pricing, ...sources]),
            details: otherDetails.map((line) => `- ${line}`),
          };
        })();
    if (output.length && output[output.length - 1].trim()) output.push("");
    if (isEvent) {
      output.push('<div class="festival-grid">', "", card.cards, "", "</div>");
      if (card.details.length) output.push("", ...card.details);
    } else {
      output.push(card.cards);
      if (card.details.length) output.push("", ...card.details);
    }
    index = end;
  }

  return output.join("\n");
}

function normalizeVisibleUrlAnchors(markup) {
  return markup.replace(
    /<a\b([^>]*?)href=(["'])(https?:\/\/[^"']+)\2([^>]*)>([\s\S]*?)<\/a>/gi,
    (_match, beforeHref, quote, href, afterHref, label) => {
      const url = decodeHtmlEntities(href);
      const visible = decodeHtmlEntities(label.replace(/<[^>]+>/g, "").trim());
      const anchorLabel = visible === url ? sourceLabel(url) : label;
      return `<a${beforeHref}href="${htmlEscape(url)}"${afterHref}>${anchorLabel}</a>`;
    },
  );
}

function addMapLinkClass(markup) {
  return markup.replace(
    /<a\b([^>]*)>(Google Maps|Apple Maps)<\/a>/gi,
    (_match, attributes, label) => {
      const classAttribute = attributes.match(/\bclass=(["'])(.*?)\1/i);
      if (!classAttribute) return `<a${attributes} class="wiki-map-link">${label}</a>`;
      if (classAttribute[2].split(/\s+/).includes("wiki-map-link")) {
        return `<a${attributes}>${label}</a>`;
      }
      const updatedAttributes = attributes.replace(
        classAttribute[0],
        `class=${classAttribute[1]}${classAttribute[2]} wiki-map-link${classAttribute[1]}`,
      );
      return `<a${updatedAttributes}>${label}</a>`;
    },
  );
}

function existingPlaceCardItems(placeCard) {
  const cardItems = [];
  const outsideDetails = [];
  for (const match of placeCard.matchAll(/<(p|li)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const content = match[2].trim();
    const plain = decodeHtmlEntities(content.replace(/<[^>]+>/g, "").replace(/\*\*/g, "").trim());
    const address = addressFromLine(plain);
    if (address) {
      cardItems.push(`<li>Address: ${normalizeVisibleUrlAnchors(content.replace(/^\s*(?:<span[^>]*>)?(?:<strong>)?Address:\s*(?:<\/strong>)?/i, ""))}</li>`);
      continue;
    }
    if (/^Location:/i.test(plain)) {
      cardItems.push(`<li>${normalizeVisibleUrlAnchors(content)}</li>`);
      continue;
    }
    const mapAnchor = content.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const mapLabel = mapAnchor?.[2].replace(/<[^>]+>/g, "").trim().match(/^(Google Maps|Apple Maps)$/i)?.[1];
    const map = mapLabel && mapAnchor
      ? { label: mapLabel, url: decodeHtmlEntities(mapAnchor[1]) }
      : mapFromLine(plain);
    if (map) {
      const url = map.url || extractUrl(content);
      if (url) cardItems.push(`<li><a class="wiki-map-link" href="${htmlEscape(url)}">${map.label}</a></li>`);
      continue;
    }
    if (/^Source:/i.test(plain) || isPricingDetail(plain)) {
      cardItems.push(`<li>${normalizeVisibleUrlAnchors(markdownLinkToHtml(normalizeSourceLinks(content)))}</li>`);
      continue;
    }
    outsideDetails.push(plain);
  }
  return { cardItems, outsideDetails };
}

function normalizeExistingFestivalCard(article, placeCard = "") {
  const titleMatch = article.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
  const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, "").trim() : "Event";
  const listMatch = article.match(/<ul[^>]*>([\s\S]*?)<\/ul>/i);
  if (!listMatch) {
    const mergedPlace = existingPlaceCardItems(placeCard);
    const list = mergedPlace.cardItems.length
      ? `<ul>\n\n${[...new Set(mergedPlace.cardItems)].join("\n\n")}\n\n</ul>`
      : "";
    let normalizedArticle = article.replace(
      titleMatch?.[0] || "",
      `<h3>${htmlEscape(titleCaseEventTitle(title))}</h3>`,
    );
    const description = normalizedArticle.match(/<div class="festival-card__description"[^>]*>[\s\S]*?<\/div>/i);
    if (description && list) {
      const inner = description[0]
        .replace(/^<div class="festival-card__description"[^>]*>/i, "")
        .replace(/<\/div>$/i, "")
        .trim();
      normalizedArticle = normalizedArticle.replace(
        description[0],
        `<div class="festival-card__description">\n\n${inner ? `${inner}\n\n` : ""}${list}\n\n</div>`,
      );
    } else if (list) {
      normalizedArticle = normalizedArticle.replace(
        "</article>",
        `<div class="festival-card__description">\n\n${list}\n\n</div>\n</article>`,
      );
    }
    return {
      article: normalizeVisibleUrlAnchors(normalizedArticle),
      details: formatEventOutsideDetails(mergedPlace.outsideDetails),
    };
  }

  let date = article.match(/<p class="festival-card__date">([\s\S]*?)<\/p>/i)?.[1] || "";
  const cardItems = [];
  const outsideDetails = [];

  for (const match of listMatch[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
    const content = match[1].trim();
    const plain = decodeHtmlEntities(content.replace(/<[^>]+>/g, "").replace(/\*\*/g, "").trim());
    const placeAddress = addressFromLine(plain);
    if (placeAddress) {
      cardItems.push(`<li>Address: ${htmlEscape(placeAddress)}</li>`);
      continue;
    }
    const mapAnchor = content.match(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const mapLabel = mapAnchor?.[2].replace(/<[^>]+>/g, "").trim().match(/^(Google Maps|Apple Maps)$/i)?.[1];
    const map = mapLabel && mapAnchor
      ? { label: mapLabel, url: decodeHtmlEntities(mapAnchor[1]) }
      : mapFromLine(content) || mapFromLine(plain);
    if (map) {
      cardItems.push(`<li><a class="wiki-map-link" href="${htmlEscape(map.url)}">${map.label}</a></li>`);
      continue;
    }
    if (/^Location:/i.test(plain)) {
      cardItems.push(`<li>${normalizeVisibleUrlAnchors(content)}</li>`);
      continue;
    }
    if (/^Source:/i.test(plain)) {
      cardItems.push(`<li>${normalizeVisibleUrlAnchors(markdownLinkToHtml(normalizeSourceLinks(content)))}</li>`);
      continue;
    }

    let foundDate = false;
    for (const field of plain.split(/\s*[|]\s*/).map((part) => part.trim()).filter(Boolean)) {
      if (isEventDate(field)) {
        if (!date) date = field;
        foundDate = true;
      } else if (isPricingDetail(field)) {
        cardItems.push(`<li>${markdownLinkToHtml(field)}</li>`);
      } else if (foundDate) {
        cardItems.push(`<li>Location: ${htmlEscape(field)}</li>`);
      } else {
        outsideDetails.push(field);
      }
    }
  }

  const mergedPlace = existingPlaceCardItems(placeCard);
  for (const item of mergedPlace.cardItems) {
    const label = item.match(/<li>(Address|Location|Google Maps|Apple Maps)\b/i)?.[1]?.toLowerCase();
    if (label && cardItems.some((existing) => existing.toLowerCase().includes(`<li>${label}`))) continue;
    cardItems.push(item);
  }
  const normalizedList = cardItems.length ? `<ul>\n\n${[...new Set(cardItems)].join("\n\n")}\n\n</ul>` : "";
  const normalizedArticle = article
    .replace(titleMatch?.[0] || "", `<h3>${htmlEscape(titleCaseEventTitle(title))}</h3>`)
    .replace(/<p class="festival-card__date">[\s\S]*?<\/p>/i, `<p class="festival-card__date">${htmlEscape(decodeHtmlEntities(date))}</p>`)
    .replace(listMatch[0], normalizedList);
  return {
    article: normalizeVisibleUrlAnchors(normalizedArticle),
    details: formatEventOutsideDetails([...outsideDetails, ...mergedPlace.outsideDetails]),
  };
}

function findDivBlockEnd(markdown, start) {
  const tags = /<\/?div\b[^>]*>/gi;
  tags.lastIndex = start;
  let depth = 0;
  let match;
  while ((match = tags.exec(markdown))) {
    if (/^<\/div/i.test(match[0])) depth--;
    else depth++;
    if (depth === 0) return tags.lastIndex;
  }
  return -1;
}

function normalizeExistingFestivalGrids(markdown) {
  const opening = /<div class=["']festival-grid["'][^>]*>/gi;
  let result = "";
  let cursor = 0;
  let match;

  while ((match = opening.exec(markdown))) {
    const end = findDivBlockEnd(markdown, match.index);
    if (end < 0) break;
    result += markdown.slice(cursor, match.index);
    const grid = markdown.slice(match.index, end);
    const cards = [...grid.matchAll(/<article class=["']festival-card["'][^>]*>[\s\S]*?<\/article>/gi)];
    const places = [...grid.matchAll(/<div class=["']amcss["'][^>]*>[\s\S]*?<\/div>/gi)].map((place) => place[0]);
    if (!cards.length) {
      result += grid;
      cursor = end;
      opening.lastIndex = end;
      continue;
    }

    for (const [index, cardMatch] of cards.entries()) {
      const card = normalizeExistingFestivalCard(cardMatch[0], places[index] || "");
      result += `<div class="festival-grid">\n\n${card.article}`;
      result += "\n\n</div>";
      if (card.details.length) result += `\n\n${card.details.join("\n")}`;
      result += "\n\n";
    }
    cursor = end;
    opening.lastIndex = end;
  }

  return result + markdown.slice(cursor);
}

function normalizeExistingPlaceCards(markdown) {
  return markdown.replace(
    /<div class=["']amcss["'][^>]*>[\s\S]*?<\/div>/gi,
    (card) => addMapLinkClass(normalizeVisibleUrlAnchors(card))
      .replace(
        /<p>\s*(Google Maps|Apple Maps)(?:\s+directions)?\s*:\s*(?:<a\b[^>]*href=["']([^"']+)["'][^>]*>[\s\S]*?<\/a>|(https?:\/\/\S+))\s*<\/p>/gi,
        (_match, label, linkedUrl, rawUrl) => {
          const url = decodeHtmlEntities(linkedUrl || rawUrl);
          return `<p><a class="wiki-map-link" href="${htmlEscape(url)}">${label}</a></p>`;
        },
      )
      .replace(
        /<p>\s*Source:\s*(https?:\/\/\S+)\s*<\/p>/gi,
        (_match, url) => `<p>Source: <a href="${htmlEscape(url)}">${sourceLabel(url)}</a></p>`,
      )
      .replace(
        /<p>\s*Source:\s*\[(?:https?:\/\/[^\]]+)\]\((https?:\/\/[^)\s]+)\)\s*<\/p>/gi,
        (_match, url) => `<p>Source: <a href="${htmlEscape(url)}">${sourceLabel(url)}</a></p>`,
      ),
  );
}

function appendSection(markdown, heading, entries) {
  if (!entries.length) return markdown;
  const lines = markdown.trimEnd().split("\n");
  const headingIndex = lines.findLastIndex((line) => new RegExp(`^## ${heading}$`, "i").test(line));
  if (headingIndex >= 0) {
    let end = headingIndex + 1;
    while (end < lines.length && !/^##\s+/.test(lines[end])) end++;
    const existing = lines.slice(headingIndex + 1, end).filter((line) => line.trim());
    const remaining = lines.slice(0, headingIndex).concat(lines.slice(end));
    return [...remaining, "", `## ${heading}`, "", ...new Set([...existing, ...entries])].join("\n");
  }
  return `${lines.join("\n")}\n\n## ${heading}\n\n${[...new Set(entries)].join("\n")}`;
}

function collectPageSources(markdown) {
  const lines = markdown.split("\n");
  const output = [];
  const sources = [];
  let inCard = false;
  let inSourcesSection = false;

  for (const line of lines) {
    if (/^##\s+Sources\s*$/i.test(line)) inSourcesSection = true;
    else if (/^##\s+/.test(line)) inSourcesSection = false;
    if (/<(?:article|div)\b[^>]*class=["'](?:festival-card|amcss)["']/i.test(line)) inCard = true;
    if (!inCard && !inSourcesSection && /^Source:\s*/i.test(line.trim())) {
      const previous = output.slice().reverse().find((entry) => entry.trim());
      if (!previous || !/^\s*[-*+]\s+/.test(previous)) {
        sources.push(`- ${normalizeSourceLinks(line.trim()).replace(/^Source:\s*/i, "")}`);
        continue;
      }
    }
    output.push(line);
    if (/<\/(?:article|div)>/i.test(line) && inCard) inCard = false;
  }

  return appendSection(output.join("\n"), "Sources", sources);
}

function collectReferences(markdown) {
  const references = new Map();
  const body = [];

  for (const line of markdown.split("\n")) {
    const definition = line.match(/^\s*\[\^?(?:reference:\s*|reference\s+)?(\d+)\]:\s*(.+)$/i);
    if (!definition) {
      body.push(line);
      continue;
    }
    const url = extractUrl(definition[2]);
    if (url) references.set(definition[1], url);
    else body.push(line);
  }

  if (!references.size) return body.join("\n");
  const linkedBody = body.join("\n").replace(
    /\[(?:ref(?:erence)?:\s*|ref(?:erence)?\s+)(\d+)\]|\[\^(?:reference:\s*)?(\d+)\]/gi,
    (token, refId, footnoteId) => {
      const id = refId || footnoteId;
      const url = references.get(id);
      return url ? `[Reference ${id}](${url})` : token;
    },
  );
  const entries = [...references].map(([id, url]) => `- [Reference ${id}](${url})`);
  return appendSection(linkedBody, "References", entries);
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

function groupListMetadata(markdown) {
  const lines = normalizeSourceLinks(markdown).split("\n");
  const output = [];

  for (let index = 0; index < lines.length; index++) {
    const parent = lines[index];
    if (!/^\s*[-*+]\s+/.test(parent)) {
      output.push(parent);
      continue;
    }
    output.push(parent.replace(/^(\s*)[*+]\s+/, "$1- "));

    let next = index + 1;
    while (next < lines.length) {
      let candidate = next;
      while (candidate < lines.length && !lines[candidate].trim()) candidate++;
      if (candidate >= lines.length) break;
      const metadata = lines[candidate].trim().replace(/^[-*+]\s+/, "");
      const metadataLabel = metadata.replace(/^[^\p{L}\p{N}]*/u, "");
      const isMapLink = /\[[^\]]*(?:Google|Apple) Maps[^\]]*\]\(https?:\/\//i.test(metadata);
      const isSourceLink = /^\[Source\]\(/i.test(metadata);
      if (!/^(?:Source:|Google Maps\b|Apple Maps\b)/i.test(metadataLabel) && !isSourceLink && !isMapLink) break;
      output.push(`  - ${metadata.replace(/^Source:\s*/i, "")}`);
      index = candidate;
      next = candidate + 1;
    }
  }

  return output.join("\n").replace(/(^\s*[-*+]\s+.*)\n{2,}(?=\s*[-*+]\s+)/gm, "$1\n");
}

function hoistMediaIncludes(markdown) {
  return markdown.split("\n").flatMap((line) => {
    const includes = line.match(/{%\s*include\s+(?:media-figure|video-embed)[^%]*%}/gi);
    if (!includes) return [line];

    let remainder = line.replace(/{%\s*include\s+(?:media-figure|video-embed)[^%]*%}/gi, "").trim();
    remainder = remainder.replace(/<\/?(?:p|div)[^>]*>/gi, "").replace(/^>\s*/, "").trim();
    const blocks = [];
    const bullet = line.match(/^\s*[-*+]\s+/)?.[0].trim();
    const text = remainder ? `${bullet ? `${bullet} ` : ""}${remainder.replace(/^[-*+]\s+/, "")}` : "";
    const includeComesFirst = /^\s*[-*+]\s*{%\s*include\s+(?:media-figure|video-embed)/i.test(line);
    const mediaBlocks = includes.flatMap((include) => [include, ""]).slice(0, -1);
    if (includeComesFirst) blocks.push(...mediaBlocks, ...(text ? [text] : []));
    else blocks.push(...(text ? [text, ""] : []), ...mediaBlocks);
    return blocks;
  }).join("\n").replace(/(?<!^)\n(?={%\s*include\s+(?:media-figure|video-embed))/gm, "\n\n")
    .replace(/({%\s*include\s+(?:media-figure|video-embed)[^%]*%})\n(?!\n)/gi, "$1\n\n")
    .replace(/(?<!\n)\n({%\s*include\s+(?:media-figure|video-embed))/gi, "\n\n$1");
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
  let out = collectPageSources(
    normalizeExistingPlaceCards(
      normalizeExistingFestivalGrids(
        formatLegacyEventSections(collectReferences(body)),
      ),
    ),
  )
    .replace(/<div class="amcss">[\s\S]*?<\/div>/gi, preserveHtml)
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
    .replace(/&lt;\/figure&gt;|&lt;\/div&gt;/gi, "")
    .replace(/<figure[^>]*>[\s\S]*?<img[^>]*>[\s\S]*?<\/figure>/gi, (m) => mediaInclude(m))
    .replace(/<img[^>]*>/gi, (m) => mediaInclude(m))
    .replace(/<iframe[^>]*><\/iframe>|<iframe[^>]*\/?>/gi, (m) => mediaInclude(m));

  out = out.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, content) => {
    const media = content.match(/(?:{%\s*include\s+(?:media-figure|video-embed)[^%]*%}|<img[^>]*>|<iframe[^>]*>)/gi) || [];
    content = content
      .replace(/{%\s*include\s+(?:media-figure|video-embed)[^%]*%}/gi, "")
      .replace(
        /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
        (_match, href, label) => {
          const url = decodeHtmlEntities(href);
          const visible = decodeHtmlEntities(label.replace(/<[^>]+>/g, "").trim());
          return `[${visible === url ? sourceLabel(url) : visible}](${url})`;
        },
      )
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/\*\*/g, "")
      .replace(/\s+/g, " ")
      .trim();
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
    .replace(/^\*\*[-*+]\s+/gm, "- **")
    .replace(/^\*\*(.+)\*\*$/gm, "## $1")
    .replace(/^\-\s*https?:\/\/\S+$/gm, (line) => {
      const url = line.replace(/^-\s*/, "");
      return `- [Official Details](${url})`;
    })
    .replace(/<strong>|<\/strong>|<b>|<\/b>/gi, "**")
    .replace(/<em>|<\/em>|<i>|<\/i>/gi, "*")
    .replace(/^\*\*[-*+]\s+/gm, "- **")
    .replace(/([A-Za-z0-9])\*\*([A-Za-z0-9])/g, "$1** $2")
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
  out = groupListMetadata(out);
  out = linkifyBareUrls(out);
  out = hoistMediaIncludes(out);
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
