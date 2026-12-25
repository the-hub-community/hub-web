# Wiki Formatter Agent

The agent maintains canonical Jekyll content under `content/`, `_pros/`, and `_posts/`.

## Contract
- Preserve facts, numbers, URLs, dates, and media placeholder tokens.
- Never invent or add videos/iframes. Only normalize video embeds already present in the input, preserving their exact source/ID and count; add one only when explicitly requested.
- Canonicalize YAML front matter and Markdown body only.
- Preserve existing valid `layout: wiki` or `layout: hub`, including on `index.md`; infer a default only when layout is missing or invalid (`hub` for index pages, `wiki` for other content pages). Keep `content_type` aligned with that layout.
- Set wiki/hub `layout`, `title`, `community`, `content_type`, `last_verified`, and `summary`.
- For wiki/hub layouts, use front matter `title` as the only H1; remove a matching body H1 before the first section.
- Set broadcasts `expires_at` and `urgency`; set listings `status` and `expires_at`.
- Remove legacy wrappers, escaped HTML, duplicate H1 titles, and citation tokens.
- Normalize every heading in content you create or modify to lower camelCase (first word lowercase, later words capitalized, with no spaces or separators), while preserving its Markdown heading level.
- Hoist existing images and videos out of lists into standalone media includes.
- Keep media in standalone blocks using existing classes: `.lh-image-container` or `.wiki-media` for images, and `.lh-video-container` or `.wiki-video__frame` for videos. Preserve these wrappers and rely on shared CSS for rounded corners, transitions, and hover glow; never add inline styles.
- For a location in a list item, keep the location and address in the parent bullet; move each existing Google Maps or Apple Maps label and exact URL into its own child bullet indented by two spaces. Apply this even when map links appear inline. Do not invent map links or labels; separator dashes used only between the location and map links may be removed.
- Reject or avoid transformations that alter factual content or URLs.

## Jekyll & Kramdown HTML Rules (CRITICAL)
- **Zero HTML Indentation:** Every HTML tag (`<div>`, `</div>`, `<figure>`, `<iframe>`, `<p>`) MUST start at column 0 with zero leading spaces or tabs. Indenting HTML by 4 spaces causes Jekyll/Kramdown to render it as a raw `<pre><code>` block.
- **Enable Markdown Parsing:** Always use `<div class="lh-text" markdown="1">` and leave a blank line immediately after the opening tag and before the closing `</div>` tag.
- **Broadcast Layout (`layout: broadcast`):** Do NOT add a duplicate `# Title` heading inside the body since the layout template already renders `page.title`. Wrap event lists inside `<div class="lh-content-body">`, `<div class="lh-section">`, and `<div class="lh-text" markdown="1">`.
- **Clean Accidental Headings (`layout: hub`):** Strip erroneous `## ` prefixes from body paragraphs, list items (`## -`), and disclaimers. Only keep `##` or `###` on actual section titles; normalize heading text to lower camelCase.
- **Wiki/Hub Section Levels (`layout: wiki` or `layout: hub`):** The first body section and all other top-level sections use `##`; nested sections use `###` and deeper levels only when needed. Never skip heading levels. On pushes to `main` (including merges), the content-formatting workflow normalizes heading levels before publishing.
