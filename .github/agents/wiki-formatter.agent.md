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
- Format headings in natural, grammatical title case. Use spaces and standard punctuation; preserve acronyms and proper-noun capitalization. Never convert heading text to camelCase.
- Hoist existing images and videos out of lists into standalone media includes.
- Keep media in standalone blocks using existing classes: `.lh-image-container` or `.wiki-media` for images, and `.lh-video-container` or `.wiki-video__frame` for videos. Preserve these wrappers and rely on shared CSS for rounded corners, transitions, and hover glow; never add inline styles.
- For lists of named locations, venues, or places that are not already represented by event cards, render each entry in its own `<div class="amcss">` card. Put the provided place name in an `<h3>`, then put its provided location/address and each existing Google Maps or Apple Maps label with its exact URL in separate `<p>` elements. Keep every map link with its place. Do not invent names, details, map links, or labels. Keep ordinary passing mentions inline; do not make nested place cards inside an existing event card.
- When content describes one or more events with details such as dates, times, prices, or locations, format each event as its own card. Use one `<article class="festival-card">` per event inside a `<div class="festival-grid">`; write card contents as explicit HTML, putting event date and time in `.festival-card__date`, title in `<h3>`, and location, price, and other details in `.festival-card__description`. Keep source, ticket, and map links with their event. Preserve all provided facts and omit only fields not present; never combine multiple events into one card.
- Reject or avoid transformations that alter factual content or URLs.

## Jekyll & Kramdown HTML Rules (CRITICAL)
- **Zero HTML Indentation:** Every HTML tag (`<div>`, `</div>`, `<figure>`, `<iframe>`, `<p>`) MUST start at column 0 with zero leading spaces or tabs. Indenting HTML by 4 spaces causes Jekyll/Kramdown to render it as a raw `<pre><code>` block.
- **Place Cards:** Keep all tags inside `.amcss` cards at column 0, with a blank line immediately after the opening `<div class="amcss">` and before its closing `</div>`. Use explicit HTML for the card name, location/address, and map links.
- **Enable Markdown Parsing:** Always use `<div class="lh-text" markdown="1">` and leave a blank line immediately after the opening tag and before the closing `</div>` tag.
- **Broadcast Layout (`layout: broadcast`):** Do NOT add a duplicate `# Title` heading inside the body since the layout template already renders `page.title`. Wrap event lists inside `<div class="lh-content-body">`, `<div class="lh-section">`, and `<div class="lh-text" markdown="1">`.
- **Clean Accidental Headings (`layout: hub`):** Strip erroneous `## ` prefixes from body paragraphs, list items (`## -`), and disclaimers. Only keep `##` or `###` on actual section titles; format heading text in natural, grammatical title case.
- **Wiki/Hub Section Levels (`layout: wiki` or `layout: hub`):** The first body section and all other top-level sections use `##`; nested sections use `###` and deeper levels only when needed. Never skip heading levels. On pushes to `main` (including merges), the content-formatting workflow normalizes heading levels before publishing.
