# sitemap-indexability-check

A small, dependency-free Node.js script that reads a site's sitemap and flags the URLs that are listed for Google but are unlikely to be indexed: redirects, error pages, noindex directives, canonicals pointing somewhere else, robots.txt blocks and host mismatches.

## Why I wrote it

On almost every technical SEO audit I run for sites in Dubai and the rest of the UAE, I start by comparing what the sitemap promises with what each URL actually returns. The two drift apart quietly. A store moves from WooCommerce to Shopify, an Arabic section gets moved under `/ar/`, someone adds a www redirect at the CDN, and the XML file keeps listing the old addresses for months.

Search Console eventually shows this as "Page with redirect" or "Excluded by 'noindex' tag", but only after Googlebot has spent its visits on URLs that were never going to rank. I wanted that answer in one command, before I even open Search Console.

## What it checks

| Check | Why it matters |
|---|---|
| Sitemap index and child sitemaps (from robots.txt, falling back to `/sitemap.xml`) | Finds every listed URL, not just the first file |
| Duplicate entries | Usually a sign two plugins or apps are both generating sitemaps |
| HTTP status without following redirects | A sitemap should only list final, 200 URLs |
| `X-Robots-Tag` header and `<meta name="robots">` / `googlebot` | A noindexed URL in a sitemap sends mixed signals |
| `rel="canonical"` | If the canonical points elsewhere, Google will usually index the other URL |
| robots.txt Disallow (User-agent: *) | A blocked URL can't be crawled, so its tags can't be read |
| Host mismatch | Catches www vs non-www and http vs https leftovers |

## Usage

Requires Node.js 18 or newer (it uses the built-in `fetch`).

```bash
node index.mjs https://www.example.ae
node index.mjs https://www.example.ae --limit 200 --concurrency 3
```

It prints the flagged URLs with their issues, writes every result to `report.csv`, and exits with code 1 when anything is flagged, so it can run as a CI step after a deploy.

Keep `--concurrency` low on shared hosting. Some hosts and WAFs in front of UAE sites rate-limit aggressively and will start returning 403 or 429, which then shows up as false errors in the report.

## How I read the output

- **redirects (301/302)**: replace the sitemap entry with the final URL. On UAE sites this is most often a www/non-www or http/https switch that the sitemap generator never picked up.
- **canonical points to another URL**: decide which version should rank, then make the sitemap and the canonical agree. On bilingual sites, check that the English and Arabic pages each canonicalise to themselves and are tied together with hreflang, not canonicalised to one another.
- **meta robots noindex / X-Robots-Tag noindex**: very often a leftover from a staging site or a "coming soon" period. Either remove the directive or drop the URL from the sitemap.
- **no canonical tag**: not an error on its own, but I prefer an explicit self-referencing canonical on every indexable page, especially where filters and UTM parameters create extra versions of the same URL.
- **disallowed in robots.txt**: check manually (see limitations).

## Limitations

- robots.txt handling is deliberately simple: it reads Disallow lines from the `User-agent: *` group and ignores Allow, so treat that flag as "verify by hand", not as a final verdict.
- It reads the raw HTML response. If a JavaScript framework injects the canonical or robots meta tag after load, the script won't see it.
- Compressed `.xml.gz` sitemap files aren't decompressed.
- `--limit` caps how many URLs are checked (default 500) so a large catalogue doesn't hammer the server.

## About

I'm Munavar Sahad, and I work on eCommerce, SEO, digital marketing and AI automation for businesses across the UAE. This is one of the small checks I run before a deeper audit; more on how I approach technical SEO as an [SEO specialist in Dubai](https://www.munavarsahad.pro).

## License

MIT
