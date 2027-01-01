'use strict';
// Shared code the app's screens load with <script> tags, as window.<name>: served by server.js on this
// computer and copied by bin/build-web.js into the web version. Each is a plain CommonJS module with no
// requires, wrapped so a browser can load it. The engine (lib/api.js) uses the same files directly.
//   [address in the page, file in this repo, global name]
const PAGE_LIBS = [
  ['lib/serial-markdown.js', 'lib/vendor/serial-markdown.js', 'SerialMarkdown'],
  ['lib/offers.js', 'lib/vendor/offers.js', 'Offers'],
  ['lib/money.js', 'lib/money.js', 'Money'],
  ['lib/editing.js', 'lib/editing.js', 'Editing'],
  ['lib/reader-link.js', 'lib/reader-link.js', 'ReaderLink'],
  ['lib/clubs.js', 'lib/clubs.js', 'Clubs'],
  ['lib/bridge.js', 'lib/bridge.js', 'Bridge'],
  ['lib/import-split.js', 'lib/import-split.js', 'ImportSplit'],
  ['lib/fees.js', 'lib/fees.js', 'Fees'],
  ['lib/cover.js', 'lib/cover.js', 'Covers'],
  ['lib/plan.js', 'lib/plan.js', 'Plan'],
  ['lib/insights.js', 'lib/insights.js', 'Insights'],
  ['lib/rights.js', 'lib/rights.js', 'Rights'],
  ['lib/strip.js', 'lib/strip.js', 'Strip'],
  ['lib/inflate.js', 'lib/inflate.js', 'Unzip'],
  ['lib/words.js', 'lib/vendor/words.js', 'Words'],
];

const wrapForPage = (src, name) => `(function(){var module={exports:{}};var exports=module.exports;\n${src}\nwindow.${name}=module.exports;})();\n`;

module.exports = { PAGE_LIBS, wrapForPage };
