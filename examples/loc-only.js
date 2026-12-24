// Chronicling America only — historic US newspaper pages, no API key.
//
//   node examples/loc-only.js "Clara Bow"
import { searchChroniclingAmerica } from '../src/index.js';

const query = process.argv.slice(2).join(' ') || 'Clara Bow';

const results = await searchChroniclingAmerica(query, {
  limit: 5,
  dateFrom: '1922',
  dateTo: '1924',
  // Extra loc.gov parameters pass through, e.g. a state filter:
  // params: { location_state: 'california' },
});

for (const result of results) {
  console.log(`${result.date ?? 'n.d.'} — ${result.title}`);
  console.log(`  ${result.url}`);
  if (result.snippet) console.log(`  ${result.snippet}`);
}
