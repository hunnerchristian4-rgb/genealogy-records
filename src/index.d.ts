export type SourceId = 'loc' | 'dpla' | 'europeana';

export interface GenealogyRecord {
  source: SourceId;
  title: string;
  /** Usually 'YYYY-MM-DD' or 'YYYY'; null when the source has no date. */
  date: string | null;
  url: string;
  snippet: string;
}

export interface SearchOptions {
  /** Max results (per source in searchAll). Default 10. */
  limit?: number;
  /** 1-based page. Default 1. */
  page?: number;
  /** 'YYYY', 'YYYY-MM', or 'YYYY-MM-DD'. */
  dateFrom?: string;
  /** 'YYYY', 'YYYY-MM', or 'YYYY-MM-DD'. */
  dateTo?: string;
  /** Extra upstream query parameters, passed through verbatim. */
  params?: Record<string, string | number | Array<string | number>>;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** Per-source timeout in ms. Default 30000; 0 disables. */
  timeoutMs?: number;
  headers?: Record<string, string>;
  /** Override the upstream endpoint (mirrors, proxies, tests). */
  baseUrl?: string;
}

export interface KeyedSearchOptions extends SearchOptions {
  /** API key; falls back to the source's environment variable. null disables that fallback. */
  apiKey?: string | null;
}

export interface SkippedSource {
  source: SourceId;
  reason: 'missing-api-key';
  envVar: string;
}

export interface SourceError {
  source: SourceId;
  message: string;
  code: string | null;
  status: number | null;
}

/** A plain array of records, with per-source diagnostics attached. */
export interface SearchAllResults extends Array<GenealogyRecord> {
  errors: SourceError[];
  skipped: SkippedSource[];
}

export interface SearchAllOptions extends Omit<SearchOptions, 'params' | 'baseUrl'> {
  sources?: SourceId[];
  /** Overrides DPLA_API_KEY; null disables DPLA. */
  dplaApiKey?: string | null;
  /** Overrides EUROPEANA_API_KEY; null disables Europeana. */
  europeanaApiKey?: string | null;
  /** Per-source extra upstream query parameters. */
  params?: Partial<Record<SourceId, SearchOptions['params']>>;
  baseUrls?: Partial<Record<SourceId, string>>;
}

export interface SourceClient<O extends SearchOptions = SearchOptions> {
  source: SourceId;
  search(query: string, opts?: O): Promise<GenealogyRecord[]>;
}

export interface ClientConfig {
  dplaApiKey?: string | null;
  europeanaApiKey?: string | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
  headers?: Record<string, string>;
  baseUrls?: Partial<Record<SourceId, string>>;
}

export interface GenealogyRecordsClient {
  loc: SourceClient;
  dpla: SourceClient<KeyedSearchOptions>;
  europeana: SourceClient<KeyedSearchOptions>;
  searchAll(query: string, opts?: SearchAllOptions): Promise<SearchAllResults>;
}

export declare const SOURCES: readonly SourceId[];
export declare const SOURCE_LABELS: Readonly<Record<SourceId, string>>;

export declare class GenealogyRecordsError extends Error {
  code: string;
  source: SourceId | null;
}
export declare class MissingApiKeyError extends GenealogyRecordsError {
  envVar: string;
}
export declare class ApiError extends GenealogyRecordsError {
  status: number | null;
  /** Request URL with any API key redacted. */
  url: string | null;
}

export declare function searchLoc(query: string, opts?: SearchOptions): Promise<GenealogyRecord[]>;
export declare const searchChroniclingAmerica: typeof searchLoc;
export declare function searchDpla(query: string, opts?: KeyedSearchOptions): Promise<GenealogyRecord[]>;
export declare function searchEuropeana(query: string, opts?: KeyedSearchOptions): Promise<GenealogyRecord[]>;

export declare function createLocClient(config?: SearchOptions): SourceClient;
export declare function createDplaClient(config?: KeyedSearchOptions): SourceClient<KeyedSearchOptions>;
export declare function createEuropeanaClient(config?: KeyedSearchOptions): SourceClient<KeyedSearchOptions>;

export declare function searchAll(query: string, opts?: SearchAllOptions): Promise<SearchAllResults>;
export declare function createClient(config?: ClientConfig): GenealogyRecordsClient;

export default searchAll;
