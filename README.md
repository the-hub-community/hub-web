# Lab Community (The Hub Collective)

Community knowledge and marketplace platform built with Jekyll, Cloudflare Worker workflows, and GitHub PR-based content publishing.

## Overview

This project supports:

- Community wiki pages
- Community broadcasts
- Marketplace listings
- Inline editor updates for existing pages

All submissions are routed through the public API gateway:

- `https://api.hubcollective.ca/api/submit`

The gateway forwards validated submissions to the dedicated submission worker, which creates a branch, writes files, opens a pull request, and returns sanitized API responses to the UI.

## Architecture

### Frontend

- Static site: Jekyll
- Layouts/includes: `_layouts/`, `_includes/`
- JS: `assets/js/`
- Styles: `assets/css/custom/`

### Submission Pipeline

1. User submits from UI (`submit`, `broadcast`, `list-service`, or drawer update).
2. Worker validates request and resolves target path/community.
3. Worker uploads media to R2 (when present).
4. Worker writes markdown into GitHub branch.
5. Worker opens PR against resolved base branch.

### Identity Model

- `community_key`: stable community identifier (example: `comm-elm-drive`)
- `page_key`: stable page identifier (example: `page-xxxx`)

These keys are used to avoid title-based update routing.

## Validation & Security Controls

- Safe repo-path checks to prevent path tampering.
- Supported type allowlist (`wiki`, `update`, `marketplace`, `broadcast`).
- Duplicate checks:
  - community name duplicate (case-insensitive)
  - wiki title duplicate inside existing community
- GitHub failure handling for branch create, file write, and PR creation.
- Sanitized worker error responses (no GitHub internals in UI payload).

## Localization

Language files:

- `assets/en.json`
- `assets/fr.json`

UI text should use:

- `data-i18n`
- `data-i18n-placeholder`
- `data-i18n-aria-label`

## Dashboard Festival Greetings

The dashboard uses local browser dates for global cultural festivals, international observances, and skywatching events. The Festivals page lists the full configured schedule, including greeting details, recurring dates, and year-specific dates. Edit `_data/festivals.yml` to add recurring month/day events under `fixed` or year-specific/movable dates under `annual`; optional `theme` values select matching hero and decoration colors. Lunar-calendar dates can vary by region or moon sighting; meteor-shower peaks and equinox/solstice windows are approximate. Astronomy greetings note that visibility depends on location and conditions. Decorations are hidden from assistive technology and respect reduced-motion settings.

The key-protected admin dashboard is available at `/admin.html`. It manages wiki pages, broadcasts, notices, and festival dates by committing changes directly to GitHub `main`; configure the `ADMIN_KEY` secret on the `hub-community-apis` Worker.

## Resource Mode (Dev vs Prod)

Config flags are defined in:

- `_config.yml`
- `_config.prod.yml`

Flags:

- `resources.mode`: `dev` or `prod`
- `resources.expose_client_js`: when `false`, client JS tags are omitted from layout (UI interactivity breaks)
- `resources.expose_debug_bindings`: controls debug/transitional globals on `window`

Production recommendation:

- Keep `expose_client_js: true` (required for interactive features)
- Set `expose_debug_bindings: false`

Important limitation:

- Browser JS cannot be fully hidden in production because the client must download executable code.
- Production builds minify HTML, JavaScript, CSS, and JSON to make source less readable; this does not prevent inspection or copying.
- Security should rely on server-side validation (worker), not secrecy of frontend JS.

## Special Pages

Root routes remain stable:

- `404.html`
- `success.html`

Page content is organized under:

- `_includes/pages/404-content.html`
- `_includes/pages/success-content.html`

Cloudflare Workers serves `404.html` for missing routes and preserves the 404
status through the `assets.not_found_handling` setting in `wrangler.toml`.

## Local Development

Install dependencies:

```bash
bundle install
```

Run locally:

```bash
bundle exec jekyll serve
```

Build:

```bash
bundle exec jekyll build
```

## Deployment

Production static-site deployment:

```bash
npm ci
bundle exec jekyll build --config _config.yml,_config.prod.yml
npm run minify:site -- ./_site
wrangler deploy
```

Deploy `hub-community-apis` as the public gateway and `hub-worker` as the submission target, with matching `API_CLIENT_ID` and `API_SECRET` bindings.

## Required Worker Environment

- `GH_TOKEN`
- `GITHUB_BASE_BRANCH` (optional override)
- `WIKI_BUCKET`

## Backlog

- `[P2]` Token-based delete flow (no-login ownership with token/hash verification)
