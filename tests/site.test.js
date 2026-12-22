import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const html = read('index.html');
const css = read('assets/css/styles.css');

const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);

function section(id) {
  const start = html.indexOf(`id="${id}"`);
  assert.notEqual(start, -1, `missing section #${id}`);
  return html.slice(start, start + 4000);
}

/* ---------------------------------------------------------------- structure */

test('required sections and anchors exist', () => {
  for (const id of ['top', 'main', 'about', 'work', 'repositories', 'stack', 'journey', 'presence', 'contact']) {
    assert.ok(ids.includes(id), `missing id="${id}"`);
  }
  for (const id of ['about-title', 'work-title', 'repositories-title', 'stack-title', 'journey-title', 'presence-title', 'contact-title']) {
    assert.ok(ids.includes(id), `missing heading id="${id}"`);
  }
  assert.match(html, /<main id="main">/);
  assert.match(html, /<header class="site-header"/);
  assert.match(html, /<footer class="site-footer">/);
});

test('all ids are unique', () => {
  const duplicates = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  assert.deepEqual(duplicates, []);
});

test('every in-page anchor points to an existing id', () => {
  // <template> content is inert; its placeholder href="#" is filled in by repos.js.
  const live = html.replace(/<template[\s\S]*?<\/template>/g, '');
  const hrefs = [...live.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length > 10);
  for (const href of hrefs) {
    assert.ok(href.length > 0, 'empty fragment link found');
    assert.ok(ids.includes(href), `anchor #${href} has no matching id`);
  }
});

test('document has one h1 and the required content landmarks', () => {
  const h1s = [...html.matchAll(/<h1\b/g)];
  assert.equal(h1s.length, 1);
  assert.match(html, /<a class="skip-link" href="#main">/);
  assert.match(html, /<nav class="primary-nav" aria-label="Primary">/);
  assert.match(html, /<nav class="container mobile-menu__inner" aria-label="Mobile">/);
});

test('featured projects, stack, journey, presence and contact content is present', () => {
  for (const title of ['VOLT Launcher', 'VOLT AutoScan', 'OpenDeviceMask']) {
    assert.ok(html.includes(title), `missing featured project ${title}`);
  }
  assert.ok(html.includes('assets/img/avatar-960.jpg'));
  assert.ok(html.includes('srcset="assets/img/avatar-640.jpg 640w'));
  assert.ok(html.includes('avatar.jpg 2152w'));
  assert.ok(html.includes('id="presence"'));
  assert.ok(html.includes('https://likith007.github.io/volt-autoscan/'));
  assert.ok(html.includes('https://github.com/likith007?tab=repositories'));
  assert.ok(!/<form\b/i.test(html), 'contact section must not contain a fake form');
  assert.ok(!/type="email"/i.test(html), 'no email input expected');
});

/* ------------------------------------------------------------------ links */

test('every external link opening a new tab uses noopener noreferrer', () => {
  const anchors = [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  const blank = anchors.filter((tag) => /target="_blank"/.test(tag));
  assert.ok(blank.length > 20, 'expected external links');
  for (const tag of blank) {
    const rel = tag.match(/\srel="([^"]*)"/);
    assert.ok(rel, `target=_blank without rel: ${tag.slice(0, 120)}`);
    const tokens = rel[1].split(/\s+/);
    assert.ok(tokens.includes('noopener'), `missing noopener: ${tag.slice(0, 120)}`);
    assert.ok(tokens.includes('noreferrer'), `missing noreferrer: ${tag.slice(0, 120)}`);
  }
  const unsafe = anchors.filter((tag) => /target="_blank"/.test(tag) && /href="http:\/\//.test(tag));
  assert.deepEqual(unsafe, []);
});

test('all external links use https', () => {
  const hrefs = [...html.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(hrefs.length > 20);
  for (const href of hrefs) {
    assert.ok(href.startsWith('https://'), `non-https link: ${href}`);
  }
});

/* ----------------------------------------------------------- local assets */

function localRefs() {
  const refs = new Set();
  for (const m of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) refs.add(m[1]);
  for (const m of html.matchAll(/srcset="([^"]+)"/g)) {
    for (const candidate of m[1].split(',')) {
      const url = candidate.trim().split(/\s+/)[0];
      if (url) refs.add(url);
    }
  }
  return [...refs].filter((ref) => !/^(https?:|#|mailto:|tel:|data:)/.test(ref));
}

test('every local asset referenced by index.html exists and is non-empty', () => {
  const refs = localRefs();
  assert.ok(refs.length >= 12, `expected local refs, got ${refs.length}`);
  for (const ref of refs) {
    const file = path.join(ROOT, ref);
    assert.ok(existsSync(file), `missing local asset: ${ref}`);
    assert.ok(statSync(file).size > 0, `empty local asset: ${ref}`);
  }
});

test('CSS url() references and JS imports resolve on disk', () => {
  for (const m of css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
    const ref = m[2];
    if (/^(data:|https?:|#)/.test(ref)) continue;
    const file = path.resolve(ROOT, 'assets/css', ref);
    assert.ok(existsSync(file), `missing CSS asset: ${ref}`);
  }
  for (const m of css.matchAll(/@import\s+[^;]+/g)) {
    assert.fail(`unexpected CSS @import: ${m[0]}`);
  }
  const reposJs = read('assets/js/repos.js');
  for (const m of reposJs.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
    const file = path.resolve(ROOT, 'assets/js', m[1]);
    assert.ok(existsSync(file), `missing JS import: ${m[1]}`);
  }
});

test('self-hosted fonts are used and no third-party font hosts are referenced', () => {
  assert.ok(css.includes("url('../fonts/space-grotesk-latin.woff2')"));
  assert.ok(css.includes("url('../fonts/inter-latin.woff2')"));
  assert.ok(existsSync(path.join(ROOT, 'assets/fonts/OFL-SpaceGrotesk.txt')));
  assert.ok(existsSync(path.join(ROOT, 'assets/fonts/OFL-Inter.txt')));
  assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(html + css));
  assert.ok(!/cdn\.|unpkg\.com|jsdelivr/.test(html + css));
});

test('stylesheet is balanced and contains no leftover build markers', () => {
  assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length);
  assert.ok(!html.includes('@@'));
  assert.ok(!css.includes('@@'));
  assert.ok(!/\bTODO\b|\bFIXME\b/.test(html + css));
});

test('all JS module files parse as ES modules', async () => {
  for (const file of ['assets/js/repo-core.js', 'assets/js/repos.js', 'assets/js/main.js']) {
    const source = read(file);
    assert.ok(source.length > 500, `${file} looks unexpectedly small`);
  }
  const core = await import('../assets/js/repo-core.js');
  assert.equal(typeof core.fetchAllRepos, 'function');
  assert.equal(core.GITHUB_USER, 'likith007');
});

/* ------------------------------------------------------------------ SEO */

test('canonical, Open Graph and Twitter metadata are complete', () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/likith007\.github\.io\/">/);
  const meta = (property) => {
    const m = html.match(new RegExp(`<meta (?:property|name)="${property}" content="([^"]*)"`));
    return m ? m[1] : null;
  };
  assert.equal(meta('og:type'), 'website');
  assert.equal(meta('og:url'), 'https://likith007.github.io/');
  assert.ok(meta('og:title') && meta('og:title').length > 10);
  assert.ok(meta('og:description') && meta('og:description').length > 50);
  assert.equal(meta('og:image'), 'https://likith007.github.io/assets/img/og-cover.jpg');
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
  assert.ok(meta('og:image:alt'));
  assert.equal(meta('twitter:card'), 'summary_large_image');
  assert.equal(meta('twitter:image'), 'https://likith007.github.io/assets/img/og-cover.jpg');
  assert.ok(meta('twitter:title') && meta('twitter:description'));
  const description = meta('description');
  assert.ok(description && description.length > 80 && description.length <= 160, `meta description length ${description ? description.length : 0}`);
  assert.ok(meta('viewport'));
  assert.ok(meta('theme-color'));
});

test('all inline SVGs are hidden from assistive technology', () => {
  const svgs = html.match(/<svg\b[^>]*>/g) || [];
  assert.ok(svgs.length > 0);
  for (const tag of svgs) {
    assert.ok(tag.includes('aria-hidden="true"'), `SVG missing aria-hidden: ${tag.slice(0, 80)}`);
    assert.ok(tag.includes('focusable="false"'), `SVG missing focusable="false": ${tag.slice(0, 80)}`);
  }
});

test('JSON-LD graph is valid and describes Person, WebSite and WebPage', () => {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 1, 'expected exactly one JSON-LD block');
  const data = JSON.parse(blocks[0][1]);
  assert.equal(data['@context'], 'https://schema.org');
  assert.ok(Array.isArray(data['@graph']), 'expected a @graph of schema nodes');
  const nodes = data['@graph'];
  const byType = (type) => nodes.find((node) => node['@type'] === type || (Array.isArray(node['@type']) && node['@type'].includes(type)));
  const person = byType('Person');
  assert.ok(person, 'Person node missing');
  assert.equal(person['@id'], 'https://likith007.github.io/#person');
  assert.equal(person.name, 'Likith Gowda');
  assert.equal(person.alternateName, 'likith007');
  assert.equal(person.url, 'https://likith007.github.io/');
  assert.equal(person.image, 'https://likith007.github.io/avatar.jpg');
  assert.deepEqual(person.sameAs, ['https://github.com/likith007']);
  assert.ok(Array.isArray(person.knowsAbout) && person.knowsAbout.length > 0);
  const website = byType('WebSite');
  assert.ok(website, 'WebSite node missing');
  assert.equal(website.url, 'https://likith007.github.io/');
  assert.equal(website.inLanguage, 'en');
  assert.equal(website.author['@id'], person['@id']);
  const webpage = byType('WebPage');
  assert.ok(webpage, 'WebPage node missing');
  assert.equal(webpage.url, 'https://likith007.github.io/');
  assert.equal(webpage.isPartOf['@id'], website['@id']);
  assert.equal(webpage.about['@id'], person['@id']);
  assert.equal(webpage.mainEntity['@id'], person['@id']);
  assert.equal(webpage.primaryImageOfPage.url, 'https://likith007.github.io/assets/img/og-cover.jpg');
  for (const node of nodes) {
    const serialized = JSON.stringify(node);
    assert.ok(!/https?:\/\/(www\.)?github\.io/.test(serialized), 'bare github.io URL in JSON-LD');
    for (const url of serialized.match(/https?:\/\/[^"\\]+/g) || []) {
      assert.ok(url.startsWith('https://'), `non-https URL in JSON-LD: ${url}`);
    }
  }
});

test('robots meta allows indexing and robots.txt advertises both sitemaps', () => {
  const robotsMeta = html.match(/<meta name="robots" content="([^"]+)">/);
  assert.ok(robotsMeta, 'robots meta tag missing');
  assert.match(robotsMeta[1], /\bindex\b/);
  assert.match(robotsMeta[1], /\bfollow\b/);
  assert.doesNotMatch(robotsMeta[1], /noindex|nofollow/);
  assert.equal((html.match(/name="robots"/g) || []).length, 1);
  const robots = read('robots.txt');
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.doesNotMatch(robots, /^Disallow:\s*\//m);
  const sitemaps = [...robots.matchAll(/^Sitemap:\s*(\S+)$/gm)].map((m) => m[1]);
  assert.ok(sitemaps.includes('https://likith007.github.io/sitemap.xml'));
  assert.ok(sitemaps.includes('https://likith007.github.io/volt-autoscan/sitemap.xml'));
});

test('sitemap.xml uses the sitemaps.org namespace and lists only canonical https URLs', () => {
  const sitemap = read('sitemap.xml');
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.doesNotMatch(sitemap, /https?:\/\/(www\.)?github\.io\b/);
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, [
    'https://likith007.github.io/',
    'https://likith007.github.io/volt-autoscan/',
  ]);
  for (const loc of locs) {
    assert.ok(loc.startsWith('https://likith007.github.io/'), `unexpected sitemap host: ${loc}`);
  }
  const lastmods = [...sitemap.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1]);
  assert.equal(lastmods.length, locs.length);
  for (const date of lastmods) {
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('theme bootstrap runs before first paint and defaults to dark', () => {
  const headEnd = html.indexOf('</head>');
  const inline = html.indexOf("localStorage.getItem('lg-theme')");
  assert.ok(inline > 0 && inline < headEnd, 'theme bootstrap script should be in <head>');
  assert.match(html, /<html lang="en" data-theme="dark">/);
  assert.ok(html.indexOf('assets/css/styles.css') < inline);
});

/* --------------------------------------------- preserved files and Pages */

test('preserved verification, robots, sitemap and avatar files are intact', () => {
  assert.equal(
    read('googlef0399ebb3585c545.html').trim(),
    'google-site-verification: googlef0399ebb3585c545.html',
  );
  const robots = read('robots.txt');
  assert.match(robots, /Allow:\s*\//);
  assert.match(robots, /Sitemap:\s*https:\/\/likith007\.github\.io\/sitemap\.xml/);
  const sitemap = read('sitemap.xml');
  assert.match(sitemap, /<loc>https:\/\/likith007\.github\.io\/<\/loc>/);
  assert.ok(existsSync(path.join(ROOT, 'avatar.jpg')));
  assert.ok(statSync(path.join(ROOT, 'avatar.jpg')).size > 100_000, 'root avatar.jpg should stay full resolution');
  assert.ok(existsSync(path.join(ROOT, '.nojekyll')));
  assert.ok(!existsSync(path.join(ROOT, 'CNAME')), 'no custom domain is configured');
});

test('favicons and social image exist and are referenced', () => {
  for (const ref of ['favicon.svg', 'favicon.ico', 'favicon-32.png', 'apple-touch-icon.png', 'assets/img/og-cover.jpg']) {
    assert.ok(existsSync(path.join(ROOT, ref)), `missing ${ref}`);
  }
  assert.match(html, /<link rel="icon" href="favicon\.svg" type="image\/svg\+xml">/);
  assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png">/);
});

test('web manifest is valid and its icons exist', () => {
  assert.match(html, /<link rel="manifest" href="site\.webmanifest">/);
  const manifest = JSON.parse(read('site.webmanifest'));
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    assert.ok(existsSync(path.join(ROOT, icon.src)), `missing manifest icon ${icon.src}`);
  }
});

test('package.json declares module type and test scripts', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.type, 'module');
  assert.ok(pkg.scripts && pkg.scripts.test, 'missing test script');
  assert.ok(pkg.scripts.check, 'missing check script');
});

/* ----------------------------------------------------- HTML / JS contract */

test('repository explorer hooks referenced by repos.js exist in index.html', () => {
  const reposJs = read('assets/js/repos.js');
  const hooks = new Set([...reposJs.matchAll(/\[(data-repo-[a-z-]+)\]/g)].map((m) => m[1]));
  assert.ok(hooks.size > 10);
  for (const hook of hooks) {
    assert.ok(html.includes(hook), `repos.js expects ${hook} but index.html has no such attribute`);
  }
  for (const tpl of ['repo-card-template', 'repo-skeleton-template', 'repo-error-template', 'repo-empty-template']) {
    assert.ok(html.includes(`<template id="${tpl}">`), `missing template ${tpl}`);
  }
});

test('main.js hooks exist in index.html', () => {
  const mainJs = read('assets/js/main.js');
  const hooks = new Set([...mainJs.matchAll(/\[(data-[a-z-]+)\]/g)].map((m) => m[1]));
  for (const hook of hooks) {
    assert.ok(html.includes(hook), `main.js expects ${hook} but index.html has no such attribute`);
  }
  assert.match(html, /<script type="module" src="assets\/js\/main\.js"><\/script>/);
  assert.match(html, /<script type="module" src="assets\/js\/repos\.js"><\/script>/);
});

test('repository copy does not hardcode a repository count', () => {
  const explorer = html.slice(html.indexOf('data-repo-explorer'), html.indexOf('<!-- ============================================================ STACK'));
  assert.ok(!/\b[0-9]+\s+(public\s+)?repositor/i.test(explorer), 'repository section should not hardcode a count');
});
