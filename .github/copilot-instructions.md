# HubCollective Repository Rules

- All wiki and hub pages use `layout: wiki` or `layout: hub` and canonical front matter.
- Wiki bodies contain no H1; top sections use `##`, subsections `###`, and never skip heading levels.
- Keep paragraphs at 400 characters or fewer and use blank lines between paragraphs.
- Use 2-space-indented Markdown lists. Never use `•`, `<p>` inside `<li>`, or bare URLs as list items.
- Keep media outside lists and use `media-figure.html` or `video-embed.html`.
- Never retain `lh-*` wrappers, escaped HTML, or `[reference:N]` tokens.
- Broadcast front matter requires `expires_at` and `urgency`.
- Listing front matter requires `status` (`active`, `reserved`, or `sold`) and `expires_at`.
