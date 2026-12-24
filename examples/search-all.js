// Search all three archives at once.
//
//   DPLA_API_KEY=... EUROPEANA_API_KEY=... node examples/search-all.js "John Smith Chester County"
//
// Without the keys this still works — DPLA and Europeana are skipped
// gracefully and only Chronicling America (no key needed) is searched.
import { searchAll, SOURCE_LABELS } from '../src/index.js';

const query = process.argv.slice(2).join(' ') || 'John Smith Chester County';

const results = await searchAll(query, { limit: 5, dateFrom: '1860', dateTo: '1920' });

for (const result of results) {
  console.log(`[${SOURCE_LABELS[result.source]}] ${result.date ?? 'n.d.'} — ${result.title}`);
  console.log(`  ${result.url}`);
  if (result.snippet) console.log(`  ${result.snippet}`);
}

for (const skipped of results.skipped) {
  console.warn(`Skipped ${skipped.source}: set ${skipped.envVar} to include it.`);
}
for (const error of results.errors) {
  console.warn(`Error from ${error.source}: ${error.message}`);
}
