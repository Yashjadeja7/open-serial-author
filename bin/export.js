#!/usr/bin/env node
'use strict';
// Export from the command line. Run it with a task scheduler to release scheduled
// chapters on time: each run publishes whatever is due "now" and nothing that isn't.
//
//   node bin/export.js [--workspace folder] [--out folder] [--now 2026-12-06T18:00:00+05:30]
//
// Then upload the export folder (or point your static host at it).
const path = require('path');
const { Store } = require('../lib/store');
const { publish } = require('../lib/publish');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const store = new Store(opt('--workspace') || process.env.AUTHOR_WORKSPACE || path.join(__dirname, '..', 'workspace'));
const now = opt('--now') || new Date().toISOString();
main().catch((err) => { console.error(err.message); process.exit(1); });

async function main() {
const res = await publish(store, { now, outDir: opt('--out'), readerApp: process.env.READER_APP_URL });

for (const p of res.problems) console.log(`${p.level === 'error' ? 'x' : p.level === 'warning' ? '!' : '-'} ${p.where}: ${p.message}`);
if (!res.fullCheck) console.log('! Full format check skipped: the Open Serial spec repo was not found (set OPEN_SERIAL_SPEC).');
if (!res.written) { console.log('\nNot exported: fix the problems marked x first.'); process.exit(1); }
for (const r of res.built.reports) {
  console.log(`\n${r.title}: ${r.released} released, ${r.scheduled.length} scheduled, ${r.drafts} draft(s)${r.signed ? ', signed' : ''}`);
  if (r.nextChange) console.log(`  Next change due: ${r.nextChange} (run this again after that time)`);
}
console.log(`\nExported to ${res.outDir}`);
}
