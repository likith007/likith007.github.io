# Likith Gowda — Portfolio

Personal portfolio of **Likith Gowda** ([@likith007](https://github.com/likith007)), live at
**[https://likith007.github.io/](https://likith007.github.io/)**.

A hand-written static site for GitHub Pages: no framework, no build step, no third-party
scripts, fonts or trackers. The only runtime network request is to the public GitHub REST API
that powers the repository explorer.

## Highlights

- **Design** — midnight navy surfaces, electric blue / cyan accents, glass panels, restrained
  ambient gradients. Space Grotesk for display type, Inter for body copy (both self-hosted as
  latin-subset variable WOFF2 with their OFL licences).
- **Sections** — Hero, About, three featured projects (VOLT Launcher, VOLT AutoScan,
  OpenDeviceMask), a live GitHub repository explorer, Stack & expertise, a verifiable Journey
  timeline, Presence, and GitHub-only Contact.
- **Repository explorer** — fetches **every** public repository from
  `https://api.github.com/users/likith007/repos?per_page=100&page=N`, follows `Link: rel="next"`
  pagination, and refuses to present partial results as complete. Supports live text search,
  language filter (with counts), type chips (all / originals / forks / archived), sorting
  (recently updated, stars, name), loading skeletons, empty and error states, retry, and
  rate-limit-aware messages with the reset time.
- **Caching** — results are cached in `localStorage` under `lg-public-repos-v1` for 10 minutes
  (stale-while-revalidate). If a refresh fails, the cached list stays visible with a notice and a
  Retry button. A hard Refresh bypasses the cache.
- **Theme** — dark by default; a light theme can be toggled and is remembered in `localStorage`
  (`lg-theme`). A tiny inline script applies the saved theme before first paint.
- **Accessibility & motion** — skip link, labelled landmarks, keyboard-accessible menu with focus
  trap and Escape support, visible focus rings, `aria-expanded` / `aria-pressed` / `aria-current`
  / live status text, and full `prefers-reduced-motion` handling.
- **SEO** — canonical URL, Open Graph and Twitter (`summary_large_image`) metadata with a
  generated 1200×630 cover image, `Person` + `WebSite` + `WebPage` JSON-LD graph, `robots.txt`
  pointing at both sitemaps, `sitemap.xml` (homepage and `/volt-autoscan/`), web manifest,
  favicons and the original Google site-verification file.

## Structure

```text
.
├── index.html                  # Single page: markup + inline SVG artwork + <template> elements
├── assets/
│   ├── css/styles.css          # Design tokens, components, responsive + reduced-motion rules
│   ├── js/
│   │   ├── main.js             # Theme, header, mobile menu, scrollspy, progress, reveal
│   │   ├── repo-core.js        # DOM-free GitHub fetch / cache / filter / sort logic
│   │   └── repos.js            # DOM controller for the repository explorer
│   ├── fonts/                  # Self-hosted WOFF2 files + OFL licence texts
│   └── img/                    # Responsive avatar derivatives, OG cover, app icons
├── tests/                      # node:test suites (core logic + static site checks)
├── scripts/check-site.mjs      # Dependency-free static audit (npm run check)
├── site.webmanifest            # Installable web app metadata
├── avatar.jpg                  # Original full-resolution portrait (kept at the site root)
├── favicon.svg / favicon.ico / favicon-32.png / apple-touch-icon.png
├── googlef0399ebb3585c545.html # Google Search Console verification (untouched)
├── robots.txt, sitemap.xml     # Crawl rules + sitemap (homepage and /volt-autoscan/)
└── .nojekyll                   # Serve files as-is on GitHub Pages
```

## Local development

There is no build step. Serve the folder over HTTP so ES modules work:

```bash
python3 -m http.server 8080
# then open http://localhost:8080/
```

## Checks

Requires Node.js 18+ (tested on Node 24). No dependencies to install.

```bash
npm test        # 61 unit + static site tests (node --test)
npm run check   # 17-check static audit: assets, metadata, schema, links, icons, preserved files
```

The static audit verifies, among other things, that every local asset reference resolves, every
`target="_blank"` link carries `rel="noopener noreferrer"`, ids are unique, in-page anchors
resolve, the OG cover is exactly 1200×630, fonts are real WOFF2 files, JSON-LD parses with no
bare `github.io` host, robots.txt allows crawling and lists both sitemaps, and the Google
verification file, `robots.txt`, `sitemap.xml` and root `avatar.jpg` are intact.

## Repository explorer behaviour

1. The section lazy-loads when it approaches the viewport (IntersectionObserver; loads
   immediately if the API is unavailable).
2. A fresh cache (under 10 minutes) renders instantly with no network request.
3. Otherwise every page is fetched sequentially. If any page fails, nothing partial is shown —
   the error state (or cached data plus a notice) is displayed instead.
4. Rate limits (HTTP 403 with `x-ratelimit-remaining: 0`, or HTTP 429) are reported with the
   local reset time when GitHub provides one.
5. All repository fields are rendered with `textContent` from `<template>` clones, so API data
   can never be interpreted as HTML.

## Updating content

- **Featured projects, stack, journey** — edit the corresponding sections in `index.html`. Keep
  claims tied to what the public repositories and releases actually show.
- **Avatar** — replace `avatar.jpg` at the root and regenerate the `assets/img/avatar-*.jpg`
  derivatives (the hero uses `srcset`; the root file stays as the full-resolution fallback and
  JSON-LD/OG identity image).
- **Social preview** — replace `assets/img/og-cover.jpg` (1200×630) and keep the absolute
  `og:image` / `twitter:image` URLs pointing at it.

## Deployment

GitHub Pages serves the `main` branch from the repository root (`/`) using the legacy build.
Pushing to `main` publishes the site; there is no workflow or generated output to maintain.

Fonts are licensed under the SIL Open Font License 1.1 — see `assets/fonts/OFL-*.txt`.
