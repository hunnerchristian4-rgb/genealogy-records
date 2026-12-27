/**
 * genealogy-records — a zero-dependency client that unifies three free
 * archive search APIs behind one normalized result shape:
 *
 *   - Library of Congress, Chronicling America historic newspapers
 *     (loc.gov JSON API, no key required)
 *   - Digital Public Library of America (DPLA_API_KEY)
 *   - Europeana (EUROPEANA_API_KEY)
 *
 * Every search returns records shaped as:
 *   { source, title, date, url, snippet }
 * where `source` is 'loc' | 'dpla' | 'europeana', `date` is a string
 * (usually 'YYYY-MM-DD' or 'YYYY') or null, and the rest are strings.
 */

export const SOURCES = Object.freeze(['loc', 'dpla', 'europeana']);

export const SOURCE_LABELS = Object.freeze({
  loc: 'Library of Congress (Chronicling America)',
  dpla: 'Digital Public Library of America',
  europeana: 'Europeana',
});

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_LIMIT = 10;
const SNIPPET_MAX_LENGTH = 300;

const BASE_URLS = {
  // The legacy chroniclingamerica.loc.gov API was retired in 2025; the
  // collection is now served exclusively through the loc.gov JSON API.
  loc: 'https://www.loc.gov/collections/chronicling-america/',
  dpla: 'https://api.dp.la/v2/items',
  europeana: 'https://api.europeana.eu/record/v2/search.json',
};

const ENV_KEYS = {
  dpla: 'DPLA_API_KEY',
  europeana: 'EUROPEANA_API_KEY',
};

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export class GenealogyRecordsError extends Error {
  constructor(message, { code = 'ERR_GENEALOGY_RECORDS', source = null, cause } = {}) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'GenealogyRecordsError';
    this.code = code;
    this.source = source;
  }
}

export class MissingApiKeyError extends GenealogyRecordsError {
  constructor(source) {
    const envVar = ENV_KEYS[source];
    super(
      `${SOURCE_LABELS[source]} requires an API key. ` +
        `Pass one explicitly or set the ${envVar} environment variable.`,
      { code: 'ERR_MISSING_API_KEY', source },
    );
    this.name = 'MissingApiKeyError';
    this.envVar = envVar;
  }
}

export class ApiError extends GenealogyRecordsError {
  constructor(message, { source, status = null, url = null, code = 'ERR_API', cause } = {}) {
    super(message, { code, source, cause });
    this.name = 'ApiError';
    this.status = status;
    /** Request URL with any API key redacted. */
    this.url = url;
  }
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function envValue(name) {
  // Guarded so the package also loads in browsers / edge runtimes.
  if (typeof process !== 'undefined' && process.env) return process.env[name];
  return undefined;
}

/**
 * Resolve an API key: an explicit option wins over the environment.
 * Passing `null` (or an empty string) explicitly disables the env
 * fallback, which is how callers opt a source out of `searchAll`.
 */
function resolveKey(explicit, source) {
  const value = explicit !== undefined ? explicit : envValue(ENV_KEYS[source]);
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function validateQuery(query) {
  if (typeof query !== 'string' || query.trim() === '') {
    throw new TypeError('query must be a non-empty string');
  }
  return query.trim();
}

function normalizeLimit(limit, max) {
  if (limit === undefined || limit === null) return DEFAULT_LIMIT;
  const n = Math.floor(Number(limit));
  if (!Number.isFinite(n) || n < 1) {
    throw new TypeError('limit must be a positive number');
  }
  return Math.min(n, max);
}

function normalizePage(page) {
  if (page === undefined || page === null) return 1;
  const n = Math.floor(Number(page));
  if (!Number.isFinite(n) || n < 1) {
    throw new TypeError('page must be a positive number');
  }
  return n;
}

/** First usable string out of a string | string[] | nested-array field. */
function firstString(value) {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = firstString(entry);
      if (found !== null) return found;
    }
  }
  return null;
}

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
};

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/** Strip markup, decode entities, and collapse whitespace. */
function cleanText(value, maxLength = Infinity) {
  const raw = firstString(value);
  if (raw === null) return '';
  let text = decodeEntities(raw.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxLength) {
    text = `${text.slice(0, maxLength - 1).trimEnd()}…`;
  }
  return text;
}

function normalizeResult(source, { title, date, url, snippet }) {
  return {
    source,
    title: cleanText(title) || 'Untitled',
    date: firstString(date),
    url: firstString(url) ?? '',
    snippet: cleanText(snippet, SNIPPET_MAX_LENGTH),
  };
}

/** Expand a year or year-month bound to a full ISO date. */
function expandDate(value, edge) {
  if (value === undefined || value === null || value === '') return undefined;
  const text = String(value).trim();
  if (/^\d{4}$/.test(text)) return edge === 'end' ? `${text}-12-31` : `${text}-01-01`;
  const month = /^(\d{4})-(\d{2})$/.exec(text);
  if (month) {
    if (edge === 'start') return `${text}-01`;
    const lastDay = new Date(Date.UTC(Number(month[1]), Number(month[2]), 0)).getUTCDate();
    return `${text}-${String(lastDay).padStart(2, '0')}`;
  }
  return text;
}

function validateDateRange({ dateFrom, dateTo }) {
  const from = expandDate(dateFrom, 'start');
  const to = expandDate(dateTo, 'end');
  for (const bound of [from, to]) {
    if (bound === undefined) continue;
    const date = new Date(bound);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(bound) ||
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== bound
    ) {
      throw new RangeError('dateFrom and dateTo must be valid YYYY, YYYY-MM or YYYY-MM-DD dates');
    }
  }
  if (from && to && from > to) throw new RangeError('dateFrom must not be after dateTo');
}

function yearOf(value) {
  if (value === undefined || value === null || value === '') return null;
  const match = /(\d{4})/.exec(String(value));
  return match ? match[1] : null;
}

function buildUrl(base, params) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (entry !== undefined && entry !== null && entry !== '') {
          url.searchParams.append(key, String(entry));
        }
      }
    } else {
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

function redactUrl(url, secrets = []) {
  const copy = new URL(url);
  for (const param of ['api_key', 'wskey']) {
    if (copy.searchParams.has(param)) copy.searchParams.set(param, 'REDACTED');
  }
  let text = copy.toString();
  for (const secret of secrets) {
    if (secret) text = text.split(secret).join('REDACTED');
  }
  return text;
}

function scrubSecrets(text, secrets = []) {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join('REDACTED');
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

async function fetchJson({ source, url, headers = {}, fetch: fetchImpl, signal, timeoutMs, secrets }) {
  const impl = fetchImpl ?? globalThis.fetch;
  if (typeof impl !== 'function') {
    throw new GenealogyRecordsError(
      'No fetch implementation available. Use Node.js >= 18 or pass opts.fetch.',
      { code: 'ERR_NO_FETCH', source },
    );
  }
  if (signal?.aborted) throw signal.reason ?? new Error('Aborted');

  const timeout = timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = timeout > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeout)
    : null;

  const onExternalAbort = () => controller.abort(signal.reason);
  signal?.addEventListener?.('abort', onExternalAbort, { once: true });

  const safeUrl = redactUrl(url, secrets);
  let response;
  try {
    response = await impl(url.toString(), {
      method: 'GET',
      headers: { accept: 'application/json', ...headers },
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError(
        `${SOURCE_LABELS[source]} request timed out after ${timeout} ms`,
        { source, url: safeUrl, code: 'ERR_TIMEOUT', cause: err },
      );
    }
    if (signal?.aborted) throw signal.reason ?? err;
    throw new ApiError(
      `${SOURCE_LABELS[source]} request failed: ${scrubSecrets(String(err?.message ?? err), secrets)}`,
      { source, url: safeUrl, code: 'ERR_NETWORK', cause: err },
    );
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener?.('abort', onExternalAbort);
  }

  if (!response.ok) {
    let body = '';
    try {
      body = scrubSecrets((await response.text()).replace(/\s+/g, ' ').trim(), secrets)
        .slice(0, 200);
    } catch {
      // A body we cannot read should not mask the HTTP status.
    }
    throw new ApiError(
      `${SOURCE_LABELS[source]} request failed with HTTP ${response.status}` +
        (body ? `: ${body}` : ''),
      { source, status: response.status, url: safeUrl },
    );
  }

  try {
    return await response.json();
  } catch (err) {
    throw new ApiError(
      `${SOURCE_LABELS[source]} returned a response that was not valid JSON`,
      { source, status: response.status, url: safeUrl, code: 'ERR_INVALID_JSON', cause: err },
    );
  }
}

function mergeOpts(config, opts) {
  return {
    ...config,
    ...opts,
    params: { ...(config.params ?? {}), ...(opts.params ?? {}) },
  };
}

/* ------------------------------------------------------------------ */
/* Library of Congress — Chronicling America newspapers                */
/* ------------------------------------------------------------------ */

/**
 * Search Chronicling America historic newspaper pages via the loc.gov
 * JSON API. No API key required.
 *
 * @param {string} query
 * @param {object} [opts] limit, page, dateFrom, dateTo, params, fetch,
 *   signal, timeoutMs, baseUrl
 * @returns {Promise<Array<{source,title,date,url,snippet}>>}
 */
export async function searchLoc(query, opts = {}) {
  const q = validateQuery(query);
  validateDateRange(opts);
  const limit = normalizeLimit(opts.limit, 100);
  const page = normalizePage(opts.page);
  // loc.gov date filtering works through the `dates` facet at year
  // precision (start_date/end_date are ignored outside the advanced
  // search form). Exact bounds are enforced on the returned page below.
  const fromYear = yearOf(opts.dateFrom);
  const toYear = yearOf(opts.dateTo);
  const dates =
    opts.params?.dates ??
    (fromYear || toYear
      ? `${fromYear ?? '1600'}/${toYear ?? new Date().getUTCFullYear()}`
      : undefined);
  const url = buildUrl(opts.baseUrl ?? BASE_URLS.loc, {
    ...opts.params,
    q,
    fo: 'json',
    // at= keeps the payload to results + pagination instead of the full
    // page-furniture document loc.gov returns by default.
    at: 'results,pagination',
    c: limit,
    sp: page,
    dates,
  });
  const data = await fetchJson({ ...opts, source: 'loc', url });

  // Current loc.gov shape: { results: [...] }.
  if (Array.isArray(data?.results)) {
    const normalized = data.results.map((result) =>
      normalizeResult('loc', {
        title: result.title,
        date: result.date ?? result.dates,
        url: result.url ?? result.id,
        snippet: result.description ?? result.item?.description,
      }),
    );
    return filterByDateRange(normalized, opts.dateFrom, opts.dateTo);
  }
  // Legacy chroniclingamerica.loc.gov shape, kept so a custom baseUrl
  // pointing at a mirror of the old API still normalizes.
  if (Array.isArray(data?.items)) {
    const normalized = data.items.map((item) =>
      normalizeResult('loc', {
        title: item.title,
        date: formatCompactDate(item.date),
        url: item.url ?? item.id,
        snippet: item.ocr_eng ?? item.description,
      }),
    );
    return filterByDateRange(normalized, opts.dateFrom, opts.dateTo);
  }
  return [];
}

/**
 * Drop records whose known date falls outside the requested bounds.
 * Records with no parseable date are kept rather than silently lost.
 * (May return fewer than `limit` records; the upstream facet is only
 * year-precise, so exact bounds are applied to the returned page.)
 */
function filterByDateRange(records, dateFrom, dateTo) {
  const from = expandDate(dateFrom, 'start');
  const to = expandDate(dateTo, 'end');
  if (!from && !to) return records;
  return records.filter((record) => {
    if (!record.date || !/^\d{4}(-\d{2}-\d{2})?$/.test(record.date)) return true;
    const day = record.date.length === 4 ? `${record.date}-01-01` : record.date;
    const lastDay = record.date.length === 4 ? `${record.date}-12-31` : record.date;
    if (from && lastDay < from) return false;
    if (to && day > to) return false;
    return true;
  });
}

function formatCompactDate(value) {
  const text = firstString(value);
  const match = text && /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : text;
}

/** Alias that names the collection being searched. */
export const searchChroniclingAmerica = searchLoc;

export function createLocClient(config = {}) {
  return {
    source: 'loc',
    search: (query, opts = {}) =>
      searchLoc(query, mergeOpts({ baseUrl: config.baseUrls?.loc, ...config }, opts)),
  };
}

/* ------------------------------------------------------------------ */
/* Digital Public Library of America                                   */
/* ------------------------------------------------------------------ */

/**
 * Search DPLA items. Requires an API key: pass `opts.apiKey` or set
 * DPLA_API_KEY. Throws MissingApiKeyError when no key is available.
 */
export async function searchDpla(query, opts = {}) {
  const q = validateQuery(query);
  validateDateRange(opts);
  const apiKey = resolveKey(opts.apiKey, 'dpla');
  if (!apiKey) throw new MissingApiKeyError('dpla');
  const limit = normalizeLimit(opts.limit, 500);
  const page = normalizePage(opts.page);
  const url = buildUrl(opts.baseUrl ?? BASE_URLS.dpla, {
    ...opts.params,
    q,
    api_key: apiKey,
    page_size: limit,
    page,
    'sourceResource.date.after':
      expandDate(opts.dateFrom, 'start') ?? opts.params?.['sourceResource.date.after'],
    'sourceResource.date.before':
      expandDate(opts.dateTo, 'end') ?? opts.params?.['sourceResource.date.before'],
  });
  const data = await fetchJson({ ...opts, source: 'dpla', url, secrets: [apiKey] });
  const docs = Array.isArray(data?.docs) ? data.docs : [];
  return docs.map((doc) => {
    const resource = doc.sourceResource ?? {};
    const date = resource.date;
    return normalizeResult('dpla', {
      title: resource.title,
      date:
        (date && typeof date === 'object' ? date.displayDate ?? date.begin : date) ?? null,
      url: doc.isShownAt ?? (doc.id ? `https://dp.la/item/${doc.id}` : null),
      snippet: resource.description,
    });
  });
}

export function createDplaClient(config = {}) {
  return {
    source: 'dpla',
    search: (query, opts = {}) =>
      searchDpla(query, mergeOpts({ baseUrl: config.baseUrls?.dpla, ...config }, opts)),
  };
}

/* ------------------------------------------------------------------ */
/* Europeana                                                           */
/* ------------------------------------------------------------------ */

/**
 * Search Europeana records. Requires an API key: pass `opts.apiKey`
 * or set EUROPEANA_API_KEY. The key is sent in the X-Api-Key header
 * (the documented preference; the older wskey query parameter is
 * deprecated), so it never appears in request URLs or error messages.
 * Throws MissingApiKeyError when no key is available.
 */
export async function searchEuropeana(query, opts = {}) {
  const q = validateQuery(query);
  validateDateRange(opts);
  const apiKey = resolveKey(opts.apiKey, 'europeana');
  if (!apiKey) throw new MissingApiKeyError('europeana');
  const limit = normalizeLimit(opts.limit, 100);
  const page = normalizePage(opts.page);

  const qf = [];
  if (opts.params?.qf !== undefined) {
    qf.push(...(Array.isArray(opts.params.qf) ? opts.params.qf : [opts.params.qf]));
  }
  const fromYear = yearOf(opts.dateFrom);
  const toYear = yearOf(opts.dateTo);
  if (fromYear || toYear) {
    qf.push(`YEAR:[${fromYear ?? '*'} TO ${toYear ?? '*'}]`);
  }

  const { qf: _ignored, ...extraParams } = opts.params ?? {};
  const url = buildUrl(opts.baseUrl ?? BASE_URLS.europeana, {
    ...extraParams,
    query: q,
    rows: limit,
    start: (page - 1) * limit + 1,
    profile: opts.params?.profile ?? 'rich',
    qf,
  });
  const data = await fetchJson({
    ...opts,
    source: 'europeana',
    url,
    headers: { ...(opts.headers ?? {}), 'x-api-key': apiKey },
    secrets: [apiKey],
  });
  const items = Array.isArray(data?.items) ? data.items : [];
  return items.map((item) =>
    normalizeResult('europeana', {
      title: item.title,
      date: item.year ?? item.dcDate,
      url:
        firstString(item.edmIsShownAt) ??
        (item.id ? `https://www.europeana.eu/item${item.id}` : item.guid),
      snippet: item.dcDescription,
    }),
  );
}

export function createEuropeanaClient(config = {}) {
  return {
    source: 'europeana',
    search: (query, opts = {}) =>
      searchEuropeana(query, mergeOpts({ baseUrl: config.baseUrls?.europeana, ...config }, opts)),
  };
}

/* ------------------------------------------------------------------ */
/* Unified search                                                      */
/* ------------------------------------------------------------------ */

/**
 * Search every configured source in parallel and merge the normalized
 * results (grouped in source order, de-duplicated by URL).
 *
 * Graceful by design:
 *   - Sources whose API key is missing are skipped, not fatal.
 *   - A source that errors does not sink the others.
 * Both are reported on the returned array as `.skipped` and `.errors`,
 * so the return value is a plain array you can iterate, map, or
 * JSON.stringify directly:
 *
 *   const results = await searchAll('John Smith Chester County');
 *   for (const r of results) console.log(r.source, r.title, r.url);
 *   console.warn(results.skipped, results.errors);
 *
 * @param {string} query
 * @param {object} [opts]
 * @param {string[]} [opts.sources] subset of ['loc','dpla','europeana']
 * @param {number} [opts.limit] max results per source (default 10)
 * @param {number} [opts.page] 1-based page, applied to every source
 * @param {string} [opts.dateFrom] 'YYYY', 'YYYY-MM', or 'YYYY-MM-DD'
 * @param {string} [opts.dateTo]   'YYYY', 'YYYY-MM', or 'YYYY-MM-DD'
 * @param {string|null} [opts.dplaApiKey] overrides DPLA_API_KEY; null disables DPLA
 * @param {string|null} [opts.europeanaApiKey] overrides EUROPEANA_API_KEY; null disables Europeana
 * @param {object} [opts.params] per-source extra query params: { loc, dpla, europeana }
 * @param {Function} [opts.fetch] fetch implementation (for tests/proxies)
 * @param {AbortSignal} [opts.signal]
 * @param {number} [opts.timeoutMs] per-source timeout (default 30000, 0 disables)
 */
export async function searchAll(query, opts = {}) {
  const q = validateQuery(query);
  validateDateRange(opts);
  const requested = opts.sources ?? SOURCES;
  if (!Array.isArray(requested) || requested.length === 0) {
    throw new TypeError("sources must be a non-empty array drawn from ['loc', 'dpla', 'europeana']");
  }
  const sources = [...new Set(requested)];
  for (const source of sources) {
    if (!SOURCES.includes(source)) {
      throw new TypeError(`unknown source "${source}"; expected one of ${SOURCES.join(', ')}`);
    }
  }

  const skipped = [];
  const jobs = [];
  for (const source of sources) {
    const perSource = {
      limit: opts.limit,
      page: opts.page,
      dateFrom: opts.dateFrom,
      dateTo: opts.dateTo,
      fetch: opts.fetch,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
      params: opts.params?.[source],
      baseUrl: opts.baseUrls?.[source],
    };
    if (source === 'loc') {
      jobs.push({ source, run: () => searchLoc(q, perSource) });
      continue;
    }
    const apiKey = resolveKey(
      source === 'dpla' ? opts.dplaApiKey : opts.europeanaApiKey,
      source,
    );
    if (!apiKey) {
      skipped.push({ source, reason: 'missing-api-key', envVar: ENV_KEYS[source] });
      continue;
    }
    const search = source === 'dpla' ? searchDpla : searchEuropeana;
    jobs.push({ source, run: () => search(q, { ...perSource, apiKey }) });
  }

  const settled = await Promise.allSettled(jobs.map((job) => job.run()));
  const results = [];
  const errors = [];
  const seenUrls = new Set();
  settled.forEach((outcome, index) => {
    const { source } = jobs[index];
    if (outcome.status === 'rejected') {
      const err = outcome.reason;
      errors.push({
        source,
        message: String(err?.message ?? err),
        code: err?.code ?? null,
        status: err?.status ?? null,
      });
      return;
    }
    for (const result of outcome.value) {
      if (result.url) {
        if (seenUrls.has(result.url)) continue;
        seenUrls.add(result.url);
      }
      results.push(result);
    }
  });

  results.errors = errors;
  results.skipped = skipped;
  return results;
}

/**
 * Create a client with keys/fetch bound once:
 *
 *   const client = createClient({ dplaApiKey, europeanaApiKey });
 *   await client.searchAll('...');
 *   await client.loc.search('...');
 */
export function createClient(config = {}) {
  const { dplaApiKey, europeanaApiKey, ...shared } = config;
  return {
    loc: createLocClient(shared),
    dpla: createDplaClient({ ...shared, apiKey: dplaApiKey }),
    europeana: createEuropeanaClient({ ...shared, apiKey: europeanaApiKey }),
    searchAll: (query, opts = {}) =>
      searchAll(query, { dplaApiKey, europeanaApiKey, ...shared, ...opts }),
  };
}

export default searchAll;
