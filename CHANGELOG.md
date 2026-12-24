# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-24

### Added

- `searchAll(query, opts)` — parallel search across all configured sources,
  returning normalized `{ source, title, date, url, snippet }` records with
  `.errors` and `.skipped` diagnostics attached.
- Individual clients: `searchLoc` / `searchChroniclingAmerica` (Library of
  Congress Chronicling America newspapers via the loc.gov JSON API, no key),
  `searchDpla` (`DPLA_API_KEY`), and `searchEuropeana` (`EUROPEANA_API_KEY`,
  sent as an `X-Api-Key` header).
- `createClient` / `createLocClient` / `createDplaClient` /
  `createEuropeanaClient` factories with bound keys and fetch.
- Graceful degradation: sources with missing API keys are skipped in
  `searchAll`; a failing source does not sink the others.
- Zero runtime dependencies; Node.js >= 18 (global `fetch`), TypeScript
  declarations included.
