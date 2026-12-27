# genealogy-records

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](https://nodejs.org)
[![Tests](https://github.com/hunnerchristian4-rgb/genealogy-records/actions/workflows/ci.yml/badge.svg)](https://github.com/hunnerchristian4-rgb/genealogy-records/actions/workflows/ci.yml)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](./package.json)
[![TypeScript types included](https://img.shields.io/badge/types-included-blue.svg)](src/index.d.ts)

**One `searchAll()` call across Chronicling America, DPLA, and Europeana, normalized to a single result shape for genealogy and family history.**

```js
import { searchAll } from 'genealogy-records';

const results = await searchAll('John Smith Chester County', { limit: 5, dateFrom: '1860', dateTo: '1920' });
// → [{ source: 'loc', title: 'The Chester reporter… March 3, 1870, Page 2',
//     date: '1870-03-03', url: 'https://www.loc.gov/resource/…', snippet: '…' }, …]
// Missing DPLA/Europeana keys never crash it — see results.skipped / results.errors.
```

## Install

```sh
npm install genealogy-records   # once published to npm — not live yet
git clone https://github.com/hunnerchristian4-rgb/genealogy-records && cd genealogy-records && npm test   # works today
```

Runnable samples: [`examples/search-all.js`](examples/search-all.js) · [`examples/loc-only.js`](examples/loc-only.js) (no key needed)

The three sources:

| Source | What it covers | API key |
| --- | --- | --- |
| **Library of Congress — Chronicling America** (`loc`) | Millions of digitized historic US newspaper pages, full-text (OCR) searchable | None |
| **Digital Public Library of America** (`dpla`) | Metadata from US libraries, archives, and museums | `DPLA_API_KEY` |
| **Europeana** (`europeana`) | Metadata and media from European museums, libraries, and archives | `EUROPEANA_API_KEY` |

Zero runtime dependencies. Node.js >= 18 (uses the global `fetch`), ESM,
TypeScript declarations included.

## Quick start

```js
import { searchAll } from 'genealogy-records';

const results = await searchAll('John Smith Chester County', {
  limit: 5,            // per source
  dateFrom: '1860',
  dateTo: '1920',
});

for (const result of results) {
  console.log(result.source, result.date, result.title);
  console.log(' ', result.url);
  if (result.snippet) console.log(' ', result.snippet);
}
```

Every record, from every source, is normalized to:

```js
{
  source: 'loc',              // 'loc' | 'dpla' | 'europeana'
  title: 'The Chester reporter. [volume], March 3, 1870, Page 2',
  date: '1870-03-03',         // 'YYYY-MM-DD', 'YYYY', a display range, or null
  url: 'https://www.loc.gov/resource/sn83000000/1870-03-03/ed-1/?sp=2',
  snippet: 'John Smith & family arrived in Chester County.', // may be ''
}
```

## API keys (optional, graceful)

Chronicling America needs no key. DPLA and Europeana do — both are free:

- **DPLA:** request a key by POSTing your email:
  `curl -X POST https://api.dp.la/v2/api_key/you@example.com`
  The key is emailed to you.
- **Europeana:** create a key at
  <https://europeana.eu/en/account/api-keys>.

Set them in the environment, or pass them explicitly:

```sh
export DPLA_API_KEY=...
export EUROPEANA_API_KEY=...
```

```js
await searchAll('Smith', { dplaApiKey: '...', europeanaApiKey: '...' });
```

**Missing keys never crash `searchAll`.** Sources without a key are skipped
and reported on the returned array, alongside any per-source errors — a
failing source does not sink the others:

```js
const results = await searchAll('Smith');
results.skipped;
// [{ source: 'dpla', reason: 'missing-api-key', envVar: 'DPLA_API_KEY' }, ...]
results.errors;
// [{ source: 'europeana', message: '... HTTP 500 ...', code: 'ERR_API', status: 500 }]
```

Pass `dplaApiKey: null` / `europeanaApiKey: null` to opt a source out even
when its environment variable is set, or restrict the search outright with
`sources: ['loc']`.

> Keep keys server-side. The Europeana key is sent in an `X-Api-Key` header;
> DPLA's API takes its key as a query parameter, and this client redacts it
> from every error message and URL it surfaces.

## Individual clients

```js
import { searchLoc, searchDpla, searchEuropeana } from 'genealogy-records';

// Historic newspaper pages only — no key required.
const papers = await searchLoc('"Clara Bow"', { dateFrom: '1922', dateTo: '1924' });

// These throw MissingApiKeyError if no key is available (option or env).
const dpla = await searchDpla('Smith family papers');
const europeana = await searchEuropeana('passenger list Smith');
```

`searchChroniclingAmerica` is an alias for `searchLoc`. Or bind keys and a
custom `fetch` once:

```js
import { createClient } from 'genealogy-records';

const client = createClient({ dplaApiKey: '...', europeanaApiKey: '...' });
await client.searchAll('Smith');
await client.loc.search('Smith');
await client.dpla.search('Smith', { limit: 25 });
```

## Options

All search functions accept:

| Option | Default | Notes |
| --- | --- | --- |
| `limit` | `10` | Max results **per source** in `searchAll`. Clamped to each API's maximum (100 LOC/Europeana, 500 DPLA). |
| `page` | `1` | 1-based page, applied to every source. |
| `dateFrom` / `dateTo` | — | `'YYYY'`, `'YYYY-MM'`, or `'YYYY-MM-DD'`. DPLA receives full dates (start/end of the period). LOC and Europeana receive years. Invalid or reversed bounds throw `RangeError` before any requests. |
| `params` | — | Extra upstream query parameters, passed through verbatim. In `searchAll`, keyed per source: `{ loc: {...}, dpla: {...}, europeana: {...} }`. |
| `fetch` | global `fetch` | Inject a fetch implementation (tests, proxies, instrumentation). |
| `signal` | — | `AbortSignal` for caller-side cancellation. |
| `timeoutMs` | `30000` | Per-source timeout; `0` disables. |
| `headers` | — | Extra request headers. |

`searchAll` additionally accepts `sources`, `dplaApiKey`, and
`europeanaApiKey`; the keyed clients accept `apiKey`.

Pass-through params unlock each API's native power, for example a LOC state
filter or a Europeana type refinement:

```js
await searchLoc('Smith', { params: { location_state: 'south carolina' } });
await searchEuropeana('Smith', { params: { qf: 'TYPE:TEXT' } });
await searchDpla('Smith', { params: { 'sourceResource.spatial': 'Chester County' } });
```

## Errors

- `MissingApiKeyError` (`code: 'ERR_MISSING_API_KEY'`, with `.envVar`) —
  keyed client called without a key. `searchAll` skips instead of throwing.
- `ApiError` — HTTP failures (`.status`), timeouts (`ERR_TIMEOUT`), network
  failures (`ERR_NETWORK`), and non-JSON responses (`ERR_INVALID_JSON`).
  `.url` is the request URL with any API key redacted.
- `TypeError` — empty query, unknown source, invalid `limit`/`page`.

## Notes and limits

- Results are grouped in source order (`loc`, `dpla`, `europeana`, or your
  `sources` order) and de-duplicated by URL. Each API ranks by its own
  relevance; there is no cross-source re-ranking.
- Date filtering is only as good as each archive's metadata: newspaper dates
  are exact issue dates, while DPLA/Europeana dates are whatever the
  contributing institution recorded. Treat `date` as a lead, not proof.
  (loc.gov's own date facet is year-precise, so this client additionally
  drops out-of-range newspaper pages from the returned page — a
  date-bounded LOC search may therefore return fewer than `limit` records.)
- Chronicling America searches can be slow (tens of seconds is not unusual).
  The default per-source timeout is 30s; raise `timeoutMs` for broad
  newspaper queries.
- `snippet` is a cleaned excerpt/description when the source provides one;
  it can be an empty string. Always open `url` before citing a record.
- Check each record's rights statement before reusing media or text.
- Be a good citizen: the loc.gov API rate-limits bursts. Keep `limit`
  modest and cache results for bulk work.

## Examples

Runnable examples live in [`examples/`](./examples):

```sh
node examples/loc-only.js "Clara Bow"
DPLA_API_KEY=... EUROPEANA_API_KEY=... node examples/search-all.js "John Smith Chester County"
```

## Development

```sh
npm test        # node --test; fetch is mocked, no keys or network needed
npm run check   # syntax-check the source and examples
```

## Contributing

Issues and pull requests are welcome — see
[CONTRIBUTING.md](./CONTRIBUTING.md).

## Topics

`genealogy` `family-history` `chronicling-america` `library-of-congress` `dpla` `europeana` `newspapers` `archives` `digital-humanities` `zero-dependency`

## License

[MIT](./LICENSE) © Hunter Christian Smith
