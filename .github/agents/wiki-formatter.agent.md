# Wiki Formatter Agent

The agent maintains canonical Jekyll content under `content/`, `_pros/`, and `_posts/`.

## Contract
- Preserve facts, numbers, URLs, dates, and media placeholder tokens.
- Before finishing, run `node scripts/format-wiki-pages.mjs` with every page created or changed for main as arguments in one batch. Do not rely on the main-branch workflow to format pages after merge.
- Never invent or add videos/iframes. Only normalize video embeds already present in the input, preserving their exact source/ID and count; add one only when explicitly requested.
- Canonicalize YAML front matter and Markdown body only.
- Preserve existing valid `layout: wiki` or `layout: hub`, including on `index.md`; infer a default only when layout is missing or invalid (`hub` for index pages, `wiki` for other content pages). Keep `content_type` aligned with that layout.
- Set wiki/hub `layout`, `title`, `community`, `content_type`, `last_verified`, and `summary`.
- For wiki/hub layouts, use front matter `title` as the only H1; remove a matching body H1 before the first section.
- Set broadcasts `expires_at` and `urgency`; set listings `status` and `expires_at`.
- Remove legacy wrappers, escaped HTML, duplicate H1 titles, and citation tokens.
- Format headings in natural, grammatical title case. Use spaces and standard punctuation; preserve acronyms and proper-noun capitalization. Never convert heading text to camelCase or derive visible heading text from a slug or HTML `id`. For example, render `stMarks Cathedral` as `St. Mark's Cathedral`.
- Hoist existing images and videos out of lists into standalone media includes.
- Keep media includes at column 0, outside lists, headings, and paragraphs. Use `{% include media-figure.html src="..." alt="..." %}` for images and `{% include video-embed.html provider="youtube" id="..." title="..." %}` for YouTube videos; use `src="..."` for other video embeds. Preserve exact sources, IDs, and counts. Put captions immediately below video includes in `<p class="wiki-media__caption">` or one italic line. Never invent media URLs or IDs.
- When content describes a timed event, use one `<article class="festival-card">` per event inside `<div class="festival-grid">`. Put date/time in `.festival-card__date`, Title Case event title in `<h3>`, and price, source, address, location, and map-direction links in `.festival-card__description`. Keep all card details for one event inside that event's card. Never leave Google Maps or Apple Maps links as bullets outside the card, and never replace them with label-only text. Put event highlights outside the card as real section headings in Title Case, without leading emoji or accidental heading markers; use `###` inside an existing `##` section, with normal heading hierarchy. Put remaining event details in Markdown bullets outside the card. Never create a separate `.amcss` card for an event's address or maps; never combine different events.
- For standalone places and local deals that are not timed events, use a separate `<div class="amcss">` card. Put the place name in `<h3>`, address and optional location in `<p>`, and Google Maps / Apple Maps anchors in `<p>`. Use exact URLs in `href`, escape `&` as `&amp;`, show only `Google Maps` or `Apple Maps` as link text, and add `class="wiki-map-link"` for shared pill styling. Never print map URLs as visible text. If a map URL is missing from the source, report it; do not invent a URL or leave a label-only map link.
- For structured place or entry details marked with `<strong class="lh-entry-name">` or labels `Venue:`, `When:`, `Where:`, and `Reference:`, create one consistent `.amcss` card per place or entry. Put the human-readable venue/place name in `<h3>` and keep every supplied labeled field together in that card as column-0 `<ul>`/`<li>` elements. Do not split one entry across cards or leave these fields as standalone bold paragraphs. For timed events, keep these fields in that event's `.festival-card` instead; do not create an extra `.amcss` card.
- Match numbered event titles with or without `##`. Detect event dates and times even without `When:`. Remove accidental heading markers from event detail lines.
- A restaurant, store, or venue deal with a street address or map link is an `.amcss` card unless it is a timed event. Keep pricing and source links in its card; put other details in Markdown bullets. Format online-only deals without street addresses or map links as Markdown bullets under their category heading.
- Convert `Source:` URLs to descriptive source links using the platform or domain name when clear; use `[Official Source](URL)` otherwise. Keep event-specific sources in the event card. Group page-level sources under `## Sources`.
- Convert every bare URL in Markdown or HTML list content into a clickable, descriptively labeled link. Preserve the exact URL; when URL-only continuation lines follow a list item, format them as contiguous 2-space-indented sub-bullets. Never leave raw URL text in a rendered list item.
- Resolve reference tokens and footnote links only from exact URLs present in the page. Link them as `Reference N` and group them under `## References`. Never drop unresolved reference tokens or invent URLs.
- Outside HTML cards, format grouped deals and tips as contiguous Markdown bullets. Use 2-space-indented sub-bullets for `Source`, `Valid dates`, Google Maps, Apple Maps, and entry rules. Do not leave blank lines between sibling bullets or between a parent and its sub-bullets. Inside `.festival-card` and `.amcss` containers, use column-0 `<ul>` and `<li>` tags for multiple attributes or links, with blank lines around sibling block elements for Kramdown.
- Reject or avoid transformations that alter factual content or URLs.

## Jekyll & Kramdown HTML Rules (CRITICAL)
- **Zero HTML Indentation:** Every HTML tag (`<div>`, `</div>`, `<figure>`, `<iframe>`, `<p>`) MUST start at column 0 with zero leading spaces or tabs. Indenting HTML by 4 spaces causes Jekyll/Kramdown to render it as a raw `<pre><code>` block.
- **Place Cards:** Keep all tags inside `.amcss` cards at column 0, with a blank line immediately after the opening `<div class="amcss">` and before its closing `</div>`. Use explicit HTML for the card name, location/address, and map links.
- **Cards:** Keep all card HTML at column 0. Preserve explicit `<ul>` and `<li>` tags inside `.festival-card` and `.amcss` cards.
- **Shared Card Styles:** `.festival-grid`, `.festival-card`, and `.amcss` styles must come from shared CSS loaded by wiki, hub, and broadcast layouts. Do not add inline styles.
- **Broadcast Layout (`layout: broadcast`):** Do not add a duplicate `# Title` heading inside the body since the layout template already renders `page.title`. Do not add legacy `lh-content-body`, `lh-section`, or `lh-text` wrappers.
- **Clean Accidental Headings (`layout: hub`):** Strip erroneous `## ` prefixes from body paragraphs, list items (`## -`), and disclaimers. Only keep `##` or `###` on actual section titles; format heading text in natural, grammatical title case.
- **Wiki/Hub Section Levels (`layout: wiki` or `layout: hub`):** The first body section and all other top-level sections use `##`; nested sections use `###` and deeper levels only when needed. Never skip heading levels. On pushes to `main` (including merges), the content-formatting workflow normalizes heading levels before publishing.
- **Front Matter:** Remove empty lines inside the YAML block. Preserve every existing metadata field.

## Mandatory Content Verification Before Finishing
- Run `node scripts/format-wiki-pages.mjs` with every changed or created page as arguments in one batch. Run `node scripts/lint-wiki-pages.mjs` on those pages.
- Verify the full rendered Markdown body after formatting. Fix remaining structural or visual defects; do not treat a successful formatter or linter run as proof that the page is correct.
- Remove accidental `##` or `###` from disclaimers, field labels, numbered items, and links. Move `Venue:`, `When:`, `Where:`, and `Reference:` fields into the appropriate card without dropping their labels or values. Convert event highlights (including emoji-prefixed highlight lines) into actual `###` headings outside their cards; remove the emoji and use Title Case. Keep other emoji-prefixed detail lines as bullets.
- Convert all-caps headings, event names, and video banners to natural Title Case. Preserve legitimate acronyms such as MLR, FC, DJ, VIP, GA, INR, and MRP.
- Bold only complete venue or brand names, prices or discounts, dates or times, and neighborhoods. Never bold list markers, full sentences, or partial words. Add spaces between bold markup and adjacent words.
