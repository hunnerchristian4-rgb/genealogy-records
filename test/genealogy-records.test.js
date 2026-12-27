import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import {
  ApiError,
  MissingApiKeyError,
  createClient,
  searchAll,
  searchChroniclingAmerica,
  searchDpla,
  searchEuropeana,
  searchLoc,
} from '../src/index.js';

/* ------------------------------------------------------------------ */
/* Mocked fetch                                                        */
/* ------------------------------------------------------------------ */

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * routes: { 'www.loc.gov': body | (url, init) => Response, ... }
 * Records every call as { url: URL, init }.
 */
function mockFetch(routes) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, init });
    const route = routes[parsed.hostname];
    if (route === undefined) throw new Error(`unexpected fetch to ${parsed.hostname}`);
    return typeof route === 'function' ? route(parsed, init) : jsonResponse(route);
  };
  return { fetch, calls };
}

const LOC_BODY = {
  pagination: { total: 2 },
  results: [
    {
      title: 'The Chester reporter. [volume], March 3, 1870, Page 2',
      date: '1870-03-03',
      url: 'https://www.loc.gov/resource/sn83000000/1870-03-03/ed-1/?sp=2',
      description: ['<em>John Smith</em> &amp; family   arrived\nin Chester County.'],
    },
    {
      title: 'The Chester reporter. [volume], March 10, 1870, Page 1',
      dates: ['1870-03-10'],
      id: 'https://www.loc.gov/resource/sn83000000/1870-03-10/ed-1/?sp=1',
      description: [],
    },
  ],
};

const DPLA_BODY = {
  count: 2,
  docs: [
    {
      id: 'abc123',
      isShownAt: 'https://example.org/items/abc123',
      sourceResource: {
        title: ['Smith family papers'],
        description: ['Letters of <b>John Smith</b> of Chester County.'],
        date: { displayDate: '1870-1880', begin: '1870' },
      },
    },
    {
      id: 'def456',
      sourceResource: {
        title: 'Smith, John — portrait',
        date: { begin: '1901' },
      },
    },
  ],
};

const EUROPEANA_BODY = {
  itemsCount: 2,
  totalResults: 2,
  items: [
    {
      id: '/12345/xyz',
      title: ['Passenger list: John Smith'],
      year: ['1870'],
      dcDescription: ['Emigration record &amp; passenger manifest.'],
      edmIsShownAt: ['https://example.eu/record/xyz'],
      guid: 'https://www.europeana.eu/item/12345/xyz?utm_source=api',
    },
    {
      id: '/12345/uvw',
      title: ['Parish register entry'],
      dcDate: ['1869'],
    },
  ],
};

const ALL_ROUTES = {
  'www.loc.gov': LOC_BODY,
  'api.dp.la': DPLA_BODY,
  'api.europeana.eu': EUROPEANA_BODY,
};

let savedEnv;
beforeEach(() => {
  savedEnv = { ...process.env };
  delete process.env.DPLA_API_KEY;
  delete process.env.EUROPEANA_API_KEY;
});
afterEach(() => {
  process.env = savedEnv;
});

/* ------------------------------------------------------------------ */
/* Individual clients                                                  */
/* ------------------------------------------------------------------ */

test('searchLoc normalizes Chronicling America results and builds the loc.gov URL', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  const results = await searchLoc('John Smith', {
    fetch,
    limit: 5,
    page: 2,
    dateFrom: '1870',
    dateTo: '1870-12',
  });

  assert.deepEqual(results[0], {
    source: 'loc',
    title: 'The Chester reporter. [volume], March 3, 1870, Page 2',
    date: '1870-03-03',
    url: 'https://www.loc.gov/resource/sn83000000/1870-03-03/ed-1/?sp=2',
    snippet: 'John Smith & family arrived in Chester County.',
  });
  // dates[] and id fallbacks; empty description becomes an empty snippet.
  assert.equal(results[1].date, '1870-03-10');
  assert.equal(results[1].snippet, '');

  const { url } = calls[0];
  assert.equal(url.hostname, 'www.loc.gov');
  assert.equal(url.pathname, '/collections/chronicling-america/');
  assert.equal(url.searchParams.get('q'), 'John Smith');
  assert.equal(url.searchParams.get('fo'), 'json');
  assert.equal(url.searchParams.get('c'), '5');
  assert.equal(url.searchParams.get('sp'), '2');
  // loc.gov filters dates via the year-precision `dates` facet.
  assert.equal(url.searchParams.get('dates'), '1870/1870');
});

test('searchLoc also normalizes the legacy chroniclingamerica items shape', async () => {
  const { fetch } = mockFetch({
    'www.loc.gov': {
      items: [
        {
          title: 'Old paper',
          date: '18700303',
          url: 'https://example.org/page',
          ocr_eng: 'OCR text here',
        },
      ],
    },
  });
  const [result] = await searchChroniclingAmerica('Smith', { fetch });
  assert.deepEqual(result, {
    source: 'loc',
    title: 'Old paper',
    date: '1870-03-03',
    url: 'https://example.org/page',
    snippet: 'OCR text here',
  });
});

test('searchDpla normalizes docs and sends api_key + paging + date filters', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  const results = await searchDpla('Smith family', {
    fetch,
    apiKey: 'dpla-test-key',
    limit: 25,
    page: 3,
    dateFrom: '1870-01-01',
    dateTo: '1880',
  });

  assert.deepEqual(results[0], {
    source: 'dpla',
    title: 'Smith family papers',
    date: '1870-1880',
    url: 'https://example.org/items/abc123',
    snippet: 'Letters of John Smith of Chester County.',
  });
  // No isShownAt -> dp.la item URL; begin used when no displayDate.
  assert.equal(results[1].url, 'https://dp.la/item/def456');
  assert.equal(results[1].date, '1901');

  const { url } = calls[0];
  assert.equal(url.hostname, 'api.dp.la');
  assert.equal(url.pathname, '/v2/items');
  assert.equal(url.searchParams.get('q'), 'Smith family');
  assert.equal(url.searchParams.get('api_key'), 'dpla-test-key');
  assert.equal(url.searchParams.get('page_size'), '25');
  assert.equal(url.searchParams.get('page'), '3');
  assert.equal(url.searchParams.get('sourceResource.date.after'), '1870-01-01');
  assert.equal(url.searchParams.get('sourceResource.date.before'), '1880-12-31');
});

test('searchEuropeana normalizes items and sends the key as a header, not in the URL', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  const results = await searchEuropeana('John Smith', {
    fetch,
    apiKey: 'europeana-test-key',
    limit: 10,
    page: 2,
    dateFrom: '1860',
    dateTo: '1880-06-01',
    params: { qf: 'TYPE:TEXT' },
  });

  assert.deepEqual(results[0], {
    source: 'europeana',
    title: 'Passenger list: John Smith',
    date: '1870',
    url: 'https://example.eu/record/xyz',
    snippet: 'Emigration record & passenger manifest.',
  });
  // No edmIsShownAt -> europeana.eu item URL built from the id.
  assert.equal(results[1].url, 'https://www.europeana.eu/item/12345/uvw');
  assert.equal(results[1].date, '1869');

  const { url, init } = calls[0];
  assert.equal(url.hostname, 'api.europeana.eu');
  assert.equal(url.pathname, '/record/v2/search.json');
  assert.equal(url.searchParams.get('query'), 'John Smith');
  assert.equal(url.searchParams.get('rows'), '10');
  assert.equal(url.searchParams.get('start'), '11');
  assert.deepEqual(url.searchParams.getAll('qf'), ['TYPE:TEXT', 'YEAR:[1860 TO 1880]']);
  assert.equal(url.searchParams.has('wskey'), false);
  assert.equal(init.headers['x-api-key'], 'europeana-test-key');
});

/* ------------------------------------------------------------------ */
/* API keys: env, explicit, missing                                    */
/* ------------------------------------------------------------------ */

test('keyed clients read DPLA_API_KEY / EUROPEANA_API_KEY from the environment', async () => {
  process.env.DPLA_API_KEY = 'env-dpla-key';
  process.env.EUROPEANA_API_KEY = 'env-europeana-key';
  const { fetch, calls } = mockFetch(ALL_ROUTES);

  await searchDpla('Smith', { fetch });
  await searchEuropeana('Smith', { fetch });

  assert.equal(calls[0].url.searchParams.get('api_key'), 'env-dpla-key');
  assert.equal(calls[1].init.headers['x-api-key'], 'env-europeana-key');
});

test('an explicit key overrides the environment; null disables the env fallback', async () => {
  process.env.DPLA_API_KEY = 'env-key';
  const { fetch, calls } = mockFetch(ALL_ROUTES);

  await searchDpla('Smith', { fetch, apiKey: 'explicit-key' });
  assert.equal(calls[0].url.searchParams.get('api_key'), 'explicit-key');

  await assert.rejects(searchDpla('Smith', { fetch, apiKey: null }), MissingApiKeyError);
});

test('keyed clients throw MissingApiKeyError naming the env var when no key is set', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  await assert.rejects(searchDpla('Smith', { fetch }), (err) => {
    assert.ok(err instanceof MissingApiKeyError);
    assert.equal(err.code, 'ERR_MISSING_API_KEY');
    assert.equal(err.envVar, 'DPLA_API_KEY');
    assert.match(err.message, /DPLA_API_KEY/);
    return true;
  });
  await assert.rejects(searchEuropeana('Smith', { fetch }), /EUROPEANA_API_KEY/);
  assert.equal(calls.length, 0, 'no request is made without a key');
});

/* ------------------------------------------------------------------ */
/* searchAll                                                           */
/* ------------------------------------------------------------------ */

test('searchAll merges all three sources into normalized results', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  const results = await searchAll('John Smith Chester', {
    fetch,
    dplaApiKey: 'dpla-key',
    europeanaApiKey: 'europeana-key',
    limit: 2,
  });

  assert.ok(Array.isArray(results));
  assert.equal(results.length, 6);
  assert.deepEqual(
    results.map((r) => r.source),
    ['loc', 'loc', 'dpla', 'dpla', 'europeana', 'europeana'],
  );
  for (const result of results) {
    assert.deepEqual(Object.keys(result).sort(), ['date', 'snippet', 'source', 'title', 'url']);
  }
  assert.deepEqual(results.errors, []);
  assert.deepEqual(results.skipped, []);
  assert.equal(calls.length, 3);
  // limit is per-source.
  for (const call of calls) {
    const size =
      call.url.searchParams.get('c') ??
      call.url.searchParams.get('page_size') ??
      call.url.searchParams.get('rows');
    assert.equal(size, '2');
  }
});

test('searchAll skips keyed sources gracefully when keys are missing', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  const results = await searchAll('John Smith', { fetch });

  assert.equal(results.length, 2);
  assert.ok(results.every((r) => r.source === 'loc'));
  assert.deepEqual(results.errors, []);
  assert.deepEqual(results.skipped, [
    { source: 'dpla', reason: 'missing-api-key', envVar: 'DPLA_API_KEY' },
    { source: 'europeana', reason: 'missing-api-key', envVar: 'EUROPEANA_API_KEY' },
  ]);
  assert.equal(calls.length, 1, 'only LOC (no key needed) is queried');
});

test('searchAll honors sources, env keys, and null-key opt-out', async () => {
  process.env.DPLA_API_KEY = 'env-dpla-key';
  process.env.EUROPEANA_API_KEY = 'env-europeana-key';
  const { fetch, calls } = mockFetch(ALL_ROUTES);

  const results = await searchAll('Smith', {
    fetch,
    sources: ['europeana', 'dpla'],
    europeanaApiKey: null,
  });

  assert.deepEqual([...new Set(results.map((r) => r.source))], ['dpla']);
  assert.deepEqual(results.skipped.map((s) => s.source), ['europeana']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get('api_key'), 'env-dpla-key');
});

test('searchAll keeps other sources when one fails, and redacts keys from errors', async () => {
  const { fetch } = mockFetch({
    ...ALL_ROUTES,
    'api.dp.la': () => new Response('bad key dpla-secret-key', { status: 403 }),
  });
  const results = await searchAll('Smith', {
    fetch,
    dplaApiKey: 'dpla-secret-key',
    europeanaApiKey: 'europeana-key',
  });

  assert.deepEqual([...new Set(results.map((r) => r.source))], ['loc', 'europeana']);
  assert.equal(results.errors.length, 1);
  assert.equal(results.errors[0].source, 'dpla');
  assert.equal(results.errors[0].status, 403);
  assert.doesNotMatch(results.errors[0].message, /dpla-secret-key/);
  assert.match(results.errors[0].message, /REDACTED/);
});

test('searchAll de-duplicates identical URLs across sources', async () => {
  const shared = 'https://example.org/shared-record';
  const { fetch } = mockFetch({
    'www.loc.gov': { results: [{ title: 'A', date: '1870', url: shared }] },
    'api.dp.la': {
      docs: [{ id: 'x', isShownAt: shared, sourceResource: { title: 'A (DPLA copy)' } }],
    },
    'api.europeana.eu': { items: [] },
  });
  const results = await searchAll('Smith', {
    fetch,
    dplaApiKey: 'k',
    europeanaApiKey: 'k',
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].source, 'loc');
});

test('createClient binds keys and fetch once', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  const client = createClient({
    fetch,
    dplaApiKey: 'bound-dpla',
    europeanaApiKey: 'bound-europeana',
  });

  const all = await client.searchAll('Smith', { limit: 1 });
  assert.equal(all.length, 6);
  const locOnly = await client.loc.search('Smith');
  assert.equal(locOnly[0].source, 'loc');
  const dplaOnly = await client.dpla.search('Smith');
  assert.equal(dplaOnly[0].source, 'dpla');

  const dplaCall = calls.find((c) => c.url.hostname === 'api.dp.la');
  assert.equal(dplaCall.url.searchParams.get('api_key'), 'bound-dpla');
});

/* ------------------------------------------------------------------ */
/* Errors and validation                                               */
/* ------------------------------------------------------------------ */

test('HTTP failures raise ApiError with status and a redacted URL', async () => {
  const { fetch } = mockFetch({
    'api.dp.la': () => new Response('Forbidden', { status: 403 }),
  });
  await assert.rejects(searchDpla('Smith', { fetch, apiKey: 'secret-key' }), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 403);
    assert.equal(err.source, 'dpla');
    assert.doesNotMatch(err.url, /secret-key/);
    assert.match(err.url, /api_key=REDACTED/);
    return true;
  });
});

test('non-JSON responses and network failures raise ApiError', async () => {
  const htmlFetch = async () => new Response('<html>oops</html>', { status: 200 });
  await assert.rejects(searchLoc('Smith', { fetch: htmlFetch }), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.code, 'ERR_INVALID_JSON');
    return true;
  });

  const downFetch = async () => {
    throw new Error('socket hang up');
  };
  await assert.rejects(searchLoc('Smith', { fetch: downFetch }), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.code, 'ERR_NETWORK');
    assert.match(err.message, /socket hang up/);
    return true;
  });
});

test('requests time out via AbortController', async () => {
  const hangingFetch = (url, init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
  await assert.rejects(searchLoc('Smith', { fetch: hangingFetch, timeoutMs: 10 }), (err) => {
    assert.ok(err instanceof ApiError);
    assert.equal(err.code, 'ERR_TIMEOUT');
    return true;
  });
});

test('empty queries and unknown sources are rejected before any fetch', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  await assert.rejects(searchAll('   ', { fetch }), TypeError);
  await assert.rejects(searchLoc('', { fetch }), TypeError);
  await assert.rejects(searchAll('Smith', { fetch, sources: ['loc', 'nope'] }), TypeError);
  await assert.rejects(searchAll('Smith', { fetch, sources: [] }), TypeError);
  assert.equal(calls.length, 0);
});

test('limit is clamped to each source maximum', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  await searchEuropeana('Smith', { fetch, apiKey: 'k', limit: 10_000 });
  assert.equal(calls[0].url.searchParams.get('rows'), '100');
  await assert.rejects(searchLoc('Smith', { fetch, limit: 0 }), TypeError);
});

test('empty upstream payloads normalize to empty arrays', async () => {
  const { fetch } = mockFetch({
    'www.loc.gov': {},
    'api.dp.la': {},
    'api.europeana.eu': {},
  });
  const results = await searchAll('nobody', {
    fetch,
    dplaApiKey: 'k',
    europeanaApiKey: 'k',
  });
  assert.deepEqual([...results], []);
  assert.deepEqual(results.errors, []);
});

test('searchLoc enforces exact date bounds on the returned page', async () => {
  const { fetch } = mockFetch({
    'www.loc.gov': {
      results: [
        { title: 'Too early', date: '1869-12-31', url: 'https://example.org/1' },
        { title: 'In range', date: '1870-03-03', url: 'https://example.org/2' },
        { title: 'Too late', date: '1871-01-01', url: 'https://example.org/3' },
        { title: 'Undated', url: 'https://example.org/4' },
      ],
    },
  });
  const results = await searchLoc('Smith', {
    fetch,
    dateFrom: '1870-01-01',
    dateTo: '1870-12-31',
  });
  assert.deepEqual(results.map((r) => r.title), ['In range', 'Undated']);
});

test('searchAll maps a leap month to each archive’s date parameters', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  await searchAll('Smith', {
    fetch,
    dplaApiKey: 'test-key',
    europeanaApiKey: 'test-key',
    dateFrom: '1872',
    dateTo: '1872-02',
  });
  const params = (host) => calls.find(({ url }) => url.hostname === host).url.searchParams;
  assert.equal(params('www.loc.gov').get('dates'), '1872/1872');
  assert.equal(params('api.dp.la').get('sourceResource.date.after'), '1872-01-01');
  assert.equal(params('api.dp.la').get('sourceResource.date.before'), '1872-02-29');
  assert.deepEqual(params('api.europeana.eu').getAll('qf'), ['YEAR:[1872 TO 1872]']);
});

test('invalid or reversed date ranges fail before any archive is contacted', async () => {
  const { fetch, calls } = mockFetch(ALL_ROUTES);
  for (const search of [searchLoc, searchDpla, searchEuropeana, searchAll]) {
    for (const range of [
      { dateFrom: '1872-03-01', dateTo: '1872-02' },
      { dateFrom: '1871-02-29' },
      { dateTo: '1870-13' },
      { dateFrom: 'circa 1870' },
    ]) {
      await assert.rejects(search('Smith', { fetch, apiKey: 'test-key', ...range }), RangeError);
    }
  }
  assert.equal(calls.length, 0);
});
