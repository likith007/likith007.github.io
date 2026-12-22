#!/usr/bin/env node
/**
 * check-site.mjs
 * Dependency-free static audit for the portfolio. Run with `npm run check`.
 * Exits non-zero when any check fails so it can be used in CI or a pre-push hook.
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const notes = [];
let passed = 0;

function check(name, fn) {
  try {
    const result = fn();
    if (result === false) throw new Error('returned false');
    passed += 1;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

function note(text) {
  notes.push(text);
}

const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const fileExists = (rel) => existsSync(path.join(ROOT, rel));

let html = '';
let css = '';

check('index.html and assets exist', () => {
  for (const file of ['index.html', 'assets/css/styles.css', 'assets/js/main.js', 'assets/js/repos.js', 'assets/js/repo-core.js']) {
    if (!fileExists(file)) throw new Error(`missing ${file}`);
  }
  html = read('index.html');
  css = read('assets/css/styles.css');
});

/* --------------------------------------------------------------- helpers */

function imageSize(file) {
  const buf = readFileSync(path.join(ROOT, file));
  // PNG
  if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: 'png' };
  }
  // JPEG
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) { offset += 1; continue; }
      const marker = buf[offset + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7), format: 'jpeg' };
      }
      const length = buf.readUInt16BE(offset + 2);
      if (length < 2) break;
      offset += 2 + length;
    }
    throw new Error('could not read JPEG dimensions');
  }
  // ICO
  if (buf.length > 6 && buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) {
    return { width: buf[6] || 256, height: buf[7] || 256, format: 'ico' };
  }
  throw new Error('unrecognised image format');
}

/* ------------------------------------------------------------ structure */

check('unique ids and resolvable in-page anchors', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const dupes = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  if (dupes.length) throw new Error(`duplicate ids: ${dupes.join(', ')}`);
  // <template> content is inert; its placeholder href="#" is filled in by repos.js.
  const live = html.replace(/<template[\s\S]*?<\/template>/g, '');
  const anchors = [...live.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]);
  const broken = anchors.filter((id) => !ids.includes(id));
  if (broken.length) throw new Error(`broken anchors: ${broken.join(', ')}`);
  return true;
});

check('required sections present', () => {
  for (const id of ['top', 'about', 'work', 'repositories', 'stack', 'journey', 'presence', 'contact']) {
    if (!html.includes(`id="${id}"`)) throw new Error(`missing #${id}`);
  }
});

check('single h1, skip link, labelled navigation', () => {
  if ([...html.matchAll(/<h1\b/g)].length !== 1) throw new Error('expected exactly one <h1>');
  if (!html.includes('class="skip-link"')) throw new Error('missing skip link');
  if (!html.includes('aria-label="Primary"') || !html.includes('aria-label="Mobile"')) throw new Error('missing nav labels');
});

check('all target=_blank links carry rel="noopener noreferrer"', () => {
  const anchors = [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]).filter((tag) => /target="_blank"/.test(tag));
  const bad = anchors.filter((tag) => {
    const rel = tag.match(/\srel="([^"]*)"/);
    if (!rel) return true;
    const tokens = rel[1].split(/\s+/);
    return !tokens.includes('noopener') || !tokens.includes('noreferrer');
  });
  if (bad.length) throw new Error(`${bad.length} link(s) missing rel tokens`);
  note(`${anchors.length} external links open safely in a new tab`);
  return true;
});

check('all external links use https', () => {
  const http = [...html.matchAll(/href="(http:\/\/[^"]+)"/g)].map((m) => m[1]);
  if (http.length) throw new Error(`insecure links: ${http.join(', ')}`);
});

check('no fake contact form', () => {
  if (/<form\b/i.test(html)) throw new Error('found a <form> element');
});

/* --------------------------------------------------------------- assets */

check('local assets referenced in HTML exist', () => {
  const refs = new Set();
  for (const m of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) refs.add(m[1]);
  for (const m of html.matchAll(/srcset="([^"]+)"/g)) {
    for (const part of m[1].split(',')) refs.add(part.trim().split(/\s+/)[0]);
  }
  const local = [...refs].filter((ref) => ref && !/^(https?:|#|mailto:|tel:|data:)/.test(ref));
  for (const ref of local) {
    if (!fileExists(ref)) throw new Error(`missing ${ref}`);
    if (statSync(path.join(ROOT, ref)).size === 0) throw new Error(`empty ${ref}`);
  }
  note(`${local.length} local references resolve`);
  return true;
});

check('CSS asset references resolve', () => {
  for (const m of css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
    const ref = m[2];
    if (/^(data:|https?:|#)/.test(ref)) continue;
    if (!existsSync(path.resolve(ROOT, 'assets/css', ref))) throw new Error(`missing ${ref}`);
  }
});

check('favicons, touch icon and social image are valid', () => {
  const og = imageSize('assets/img/og-cover.jpg');
  if (og.width !== 1200 || og.height !== 630) throw new Error(`og-cover is ${og.width}x${og.height}`);
  const touch = imageSize('apple-touch-icon.png');
  if (touch.width !== 180 || touch.height !== 180) throw new Error(`apple-touch-icon is ${touch.width}x${touch.height}`);
  const fav32 = imageSize('favicon-32.png');
  if (fav32.width !== 32 || fav32.height !== 32) throw new Error('favicon-32 is not 32x32');
  imageSize('favicon.ico');
  for (const size of [640, 960, 1280]) {
    const img = imageSize(`assets/img/avatar-${size}.jpg`);
    if (img.width !== size) throw new Error(`avatar-${size}.jpg is ${img.width}px wide`);
  }
  const rootAvatar = imageSize('avatar.jpg');
  note(`og-cover ${og.width}x${og.height}, touch icon ${touch.width}x${touch.height}, avatar derivatives 640/960/1280, root avatar ${rootAvatar.width}x${rootAvatar.height}`);
  return true;
});

check('web manifest is valid and its icons exist at the declared sizes', () => {
  if (!html.includes('<link rel="manifest" href="site.webmanifest">')) throw new Error('manifest link missing from head');
  const manifest = JSON.parse(read('site.webmanifest'));
  if (manifest.start_url !== '/' || manifest.scope !== '/') throw new Error('unexpected start_url/scope');
  if (!Array.isArray(manifest.icons) || manifest.icons.length < 2) throw new Error('expected at least two icons');
  for (const icon of manifest.icons) {
    const size = parseInt(icon.sizes, 10);
    const img = imageSize(icon.src);
    if (img.width !== size || img.height !== size) throw new Error(`${icon.src} is ${img.width}x${img.height}, manifest says ${icon.sizes}`);
  }
  return true;
});

check('self-hosted woff2 fonts have valid signatures', () => {
  for (const font of ['assets/fonts/space-grotesk-latin.woff2', 'assets/fonts/inter-latin.woff2']) {
    const buf = readFileSync(path.join(ROOT, font));
    if (buf.subarray(0, 4).toString('latin1') !== 'wOF2') throw new Error(`${font} is not a WOFF2 file`);
  }
  for (const licence of ['assets/fonts/OFL-SpaceGrotesk.txt', 'assets/fonts/OFL-Inter.txt']) {
    if (!fileExists(licence)) throw new Error(`missing ${licence}`);
  }
});

check('no third-party scripts, styles, fonts or trackers', () => {
  const combined = html + css;
  const bad = /fonts\.(googleapis|gstatic)\.com|cdn\.|unpkg\.com|jsdelivr|googletagmanager|google-analytics|plausible\.io|vercel\.com\/insights/.exec(combined);
  if (bad) throw new Error(`third-party reference: ${bad[0]}`);
  if (/<script[^>]+src="https?:/.test(html)) throw new Error('external script tag found');
});

check('CSS braces balance and no build markers remain', () => {
  const open = (css.match(/\{/g) || []).length;
  const close = (css.match(/\}/g) || []).length;
  if (open !== close) throw new Error(`unbalanced braces: ${open} open, ${close} close`);
  if (html.includes('@@') || css.includes('@@')) throw new Error('leftover placeholder marker');
  if (/\b(TODO|FIXME)\b/.test(html + css)) throw new Error('leftover TODO/FIXME');
});

/* ------------------------------------------------------------------ SEO */

check('canonical, Open Graph and Twitter metadata', () => {
  const required = [
    /<link rel="canonical" href="https:\/\/likith007\.github\.io\/">/,
    /<meta property="og:title" content="[^"]+">/,
    /<meta property="og:description" content="[^"]+">/,
    /<meta property="og:url" content="https:\/\/likith007\.github\.io\/">/,
    /<meta property="og:image" content="https:\/\/likith007\.github\.io\/assets\/img\/og-cover\.jpg">/,
    /<meta property="og:image:width" content="1200">/,
    /<meta property="og:image:height" content="630">/,
    /<meta name="twitter:card" content="summary_large_image">/,
    /<meta name="twitter:image" content="https:\/\/likith007\.github\.io\/assets\/img\/og-cover\.jpg">/,
    /<meta name="description" content="[^"]{80,}">/,
  ];
  for (const pattern of required) {
    if (!pattern.test(html)) throw new Error(`missing or invalid metadata: ${pattern}`);
  }
});

check('JSON-LD parses and describes Person, WebSite and WebPage', () => {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  if (blocks.length !== 1) throw new Error(`expected 1 JSON-LD block, found ${blocks.length}`);
  const data = JSON.parse(blocks[0][1]);
  if (data['@context'] !== 'https://schema.org') throw new Error('unexpected @context');
  const nodes = Array.isArray(data['@graph']) ? data['@graph'] : [];
  const find = (type) => nodes.find((node) => node['@type'] === type || (Array.isArray(node['@type']) && node['@type'].includes(type)));
  const person = find('Person');
  if (!person) throw new Error('Person node missing');
  if (person.name !== 'Likith Gowda') throw new Error('unexpected name');
  if (person.url !== 'https://likith007.github.io/') throw new Error('unexpected url');
  if (person.image !== 'https://likith007.github.io/avatar.jpg') throw new Error('unexpected image');
  if (!Array.isArray(person.sameAs) || !person.sameAs.includes('https://github.com/likith007')) throw new Error('missing sameAs');
  const website = find('WebSite');
  if (!website || website.url !== 'https://likith007.github.io/') throw new Error('WebSite node missing or wrong url');
  const webpage = find('WebPage');
  if (!webpage || webpage.url !== 'https://likith007.github.io/') throw new Error('WebPage node missing or wrong url');
  if (webpage.mainEntity?.['@id'] !== person['@id']) throw new Error('WebPage mainEntity does not reference Person');
  for (const node of nodes) {
    const serialized = JSON.stringify(node);
    if (/https?:\/\/(www\.)?github\.io/.test(serialized)) throw new Error('bare github.io URL in JSON-LD');
    for (const url of serialized.match(/https?:\/\/[^"\\]+/g) || []) {
      if (!url.startsWith('https://')) throw new Error(`non-https URL in JSON-LD: ${url}`);
    }
  }
});

/* -------------------------------------------------- preserved GitHub files */

check('Google verification, robots, sitemap, avatar and .nojekyll preserved', () => {
  const verification = read('googlef0399ebb3585c545.html').trim();
  if (verification !== 'google-site-verification: googlef0399ebb3585c545.html') throw new Error('verification file changed');
  const robots = read('robots.txt');
  if (!/^User-agent: \*$/m.test(robots) || !/^Allow: \/$/m.test(robots)) throw new Error('robots.txt must allow all crawlers');
  if (/^Disallow:\s*\//m.test(robots)) throw new Error('robots.txt blocks crawling');
  const sitemaps = [...robots.matchAll(/^Sitemap:\s*(\S+)$/gm)].map((m) => m[1]);
  if (!sitemaps.includes('https://likith007.github.io/sitemap.xml')) throw new Error('robots.txt root sitemap missing');
  if (!sitemaps.includes('https://likith007.github.io/volt-autoscan/sitemap.xml')) throw new Error('robots.txt project sitemap missing');
  const sitemap = read('sitemap.xml');
  if (!sitemap.includes('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')) throw new Error('sitemap namespace invalid');
  if (/https?:\/\/(www\.)?github\.io\b/.test(sitemap)) throw new Error('sitemap contains bare github.io host');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  if (locs.join(',') !== 'https://likith007.github.io/,https://likith007.github.io/volt-autoscan/') throw new Error(`unexpected sitemap URLs: ${locs.join(', ')}`);
  if (!fileExists('avatar.jpg') || statSync(path.join(ROOT, 'avatar.jpg')).size < 100_000) throw new Error('root avatar.jpg missing or shrunk');
  if (!fileExists('.nojekyll')) throw new Error('.nojekyll missing');
  if (fileExists('CNAME')) throw new Error('unexpected CNAME');
});

/* ------------------------------------------------------------ report */

if (notes.length) {
  console.log('Notes:');
  for (const line of notes) console.log(`  - ${line}`);
}
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const line of failures) console.error(`  ✗ ${line}`);
  process.exit(1);
}
console.log(`\n✓ ${passed} site checks passed.`);
