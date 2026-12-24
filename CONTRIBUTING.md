# Contributing to genealogy-records

Thanks for helping improve this client. It is intentionally small:
zero runtime dependencies, one normalized result shape, and graceful
degradation when API keys are missing. Please keep changes in that spirit.

## Getting started

```sh
git clone <this-repo>
cd genealogy-records
npm test
```

There is nothing to install — the package has no dependencies, and the
test suite mocks `fetch`, so no API keys or network access are needed.
Node.js >= 18 is required.

To try the examples against the live APIs:

```sh
node examples/loc-only.js "Clara Bow"
DPLA_API_KEY=... EUROPEANA_API_KEY=... node examples/search-all.js "John Smith"
```

Never commit real API keys. Keys belong in environment variables
(`DPLA_API_KEY`, `EUROPEANA_API_KEY`) or your local, untracked `.env`.

## Making changes

- **Keep the normalized shape stable.** Every source must return
  `{ source, title, date, url, snippet }` with `date` a string or `null`
  and the other fields strings. If an upstream API changes its payload,
  adapt the mapping in `src/index.js` and add a fixture to the tests.
- **Mock, don't call.** Tests must not hit the network. Add or extend the
  mocked-fetch fixtures in `test/genealogy-records.test.js`, and cover the
  request URL/headers as well as the normalized output.
- **Graceful by default.** `searchAll` must keep working when keys are
  missing or a source errors; report through `.skipped` / `.errors`
  instead of throwing.
- **Never leak keys.** API keys must not appear in error messages, error
  URLs, logs, or test fixtures beyond obvious fakes. Prefer headers over
  query parameters where the upstream API allows it.
- **No new dependencies** without a discussion first — zero-dependency is
  a feature of this package.
- Update `src/index.d.ts`, the README, and `CHANGELOG.md` (under
  *Unreleased*) when you change the public API.

## Pull requests

1. Fork and create a topic branch.
2. Make your change with tests; run `npm test` and `npm run check`.
3. Describe what changed and why, and note any upstream API behavior you
   relied on (link the provider's docs).

## Reporting bugs

Include the query and options you used (with keys removed), the source
involved, and the error or unexpected record you got back. If an upstream
API changed shape, a trimmed sample of its JSON response is gold.

## Code of conduct

Be kind and constructive. Harassment or discrimination of any kind is not
tolerated in issues, pull requests, or other project spaces.
