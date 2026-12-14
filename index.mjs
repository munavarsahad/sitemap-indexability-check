#!/usr/bin/env node
// sitemap-indexability-check
// Reads a site's robots.txt and sitemap(s), then flags listed URLs that Google is unlikely to index.
// Node 18+ (built-in fetch). No dependencies.
import { writeFile } from 'node:fs/promises';

const [, , start, ...rest] = process.argv;
if (!start) {
  console.error('Usage: node index.mjs https://www.example.ae [--limit 500] [--concurrency 5]');
  process.exit(1);
}
const opt = (name, def) => { const i = rest.indexOf(name); return i >= 0 ? Number(rest[i + 1]) : def; };
const LIMIT = opt('--limit', 500);
const CONCURRENCY = opt('--concurrency', 5);
const UA = 'Mozilla/5.0 (compatible; sitemap-indexability-check/1.0)';
const origin = new URL(start).origin;

const get = (url, redirect = 'follow') => fetch(url, { redirect, headers: { 'user-agent': UA } });

// --- robots.txt -------------------------------------------------------------
async function readRobots() {
  try {
    const res = await get(origin + '/robots.txt');
    return res.ok ? await res.text() : '';
  } catch { return ''; }
}

// Disallow rules from the "User-agent: *" group only (Allow lines are ignored on purpose; see README).
function disallowRules(txt) {
  const rules = [];
  let applies = false, lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').trim().match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) applies = false;
      applies = applies || val === '*';
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (key === 'disallow' && applies && val) {
      const pattern = val.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$');
      rules.push(new RegExp('^' + pattern));
    }
  }
  return rules;
}

// --- sitemaps ---------------------------------------------------------------
const locs = xml => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m => m[1].replace(/&amp;/g, '&'));

async function collectUrls(sitemapUrl, seen = new Set()) {
  if (seen.has(sitemapUrl)) return [];
  seen.add(sitemapUrl);
  let res;
  try { res = await get(sitemapUrl); } catch (e) { console.warn(`! ${sitemapUrl} failed: ${e.message}`); return []; }
  if (!res.ok) { console.warn(`! ${sitemapUrl} returned ${res.status}`); return []; }
  const xml = await res.text();
  if (/<sitemapindex/i.test(xml)) {
    const out = [];
    for (const child of locs(xml)) out.push(...await collectUrls(child, seen));
    return out;
  }
  return locs(xml);
}

// --- page checks ------------------------------------------------------------
function hasNoindexMeta(html) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/name\s*=\s*["']?(robots|googlebot)["'\s>]/i.test(tag)) continue;
    const c = tag.match(/content\s*=\s*["']([^"']*)["']/i);
    if (c && /noindex/i.test(c[1])) return true;
  }
  return false;
}

function canonicalOf(html, base) {
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    if (!/rel\s*=\s*["']?canonical["'\s>]/i.test(tag)) continue;
    const h = tag.match(/href\s*=\s*["']([^"']+)["']/i);
    if (h) return new URL(h[1], base).href;
  }
  return null;
}

const normalise = u => { const x = new URL(u); x.hash = ''; return x.href.replace(/\/$/, ''); };

async function check(url, rules) {
  const issues = [];
  const u = new URL(url);
  if (u.origin !== origin) issues.push(`host differs from ${origin}`);
  if (rules.some(r => r.test(u.pathname + u.search))) issues.push('disallowed in robots.txt');

  let res;
  try { res = await get(url, 'manual'); } catch (e) { return { url, status: 'ERR', issues: [...issues, 'fetch failed: ' + e.message] }; }

  if (res.status >= 300 && res.status < 400) {
    issues.push(`redirects (${res.status}) to ${res.headers.get('location')}`);
    await res.body?.cancel();
  } else if (res.status !== 200) {
    issues.push(`status ${res.status}`);
    await res.body?.cancel();
  } else {
    if (/noindex/i.test(res.headers.get('x-robots-tag') || '')) issues.push('X-Robots-Tag noindex');
    if ((res.headers.get('content-type') || '').includes('html')) {
      const html = await res.text();
      if (hasNoindexMeta(html)) issues.push('meta robots noindex');
      const canon = canonicalOf(html, url);
      if (!canon) issues.push('no canonical tag');
      else if (normalise(canon) !== normalise(url)) issues.push(`canonical points to ${canon}`);
    } else {
      await res.body?.cancel();
    }
  }
  return { url, status: res.status, issues };
}

async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]); }
  }));
  return out;
}

// --- main -------------------------------------------------------------------
const robots = await readRobots();
const rules = disallowRules(robots);
let sitemaps = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(m => m[1]);
if (!sitemaps.length) sitemaps = [origin + '/sitemap.xml'];

const seen = new Set();
let urls = [];
for (const sm of sitemaps) urls.push(...await collectUrls(sm, seen));
const total = urls.length;
const duplicates = total - new Set(urls).size;
urls = [...new Set(urls)].slice(0, LIMIT);

console.log(`Sitemaps read: ${seen.size} | URLs listed: ${total} | duplicates: ${duplicates} | checking: ${urls.length}`);
const results = await pool(urls, CONCURRENCY, url => check(url, rules));
const flagged = results.filter(r => r.issues.length);

for (const r of flagged) console.log(`\n[${r.status}] ${r.url}\n  - ${r.issues.join('\n  - ')}`);
console.log(`\n${flagged.length} of ${results.length} URLs need a look.`);

const csv = ['url,status,issues', ...results.map(r => [r.url, r.status, r.issues.join(' | ')].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(','))];
await writeFile('report.csv', csv.join('\n'));
console.log('Full results written to report.csv');
process.exitCode = flagged.length ? 1 : 0;
