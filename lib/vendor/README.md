# Copied reference code

The first five files are copied unchanged from the Open Serial spec repo, `tools/lib/`, as of Release Candidate 4 ("The Open Serial contributors"; the spec repo licenses its code under Apache-2.0). They have no package dependencies.

| File | What it does |
|---|---|
| `serial-markdown.js` | Reads chapter text, makes the preview, and `lint()` finds writing problems |
| `integrity.js` | Fingerprints (`sha256-…`) and Ed25519 signatures |
| `offers.js` | Works out every way a reader can unlock a chapter |
| `rules.js` | The validator's cross-field checks |
| `epub.js` | Builds an EPUB 3 e-book from chapters in Serial Markdown (uses `serial-markdown.js`) |
| `words.js` | Not from the spec: the 2,048 words an author's six words are picked from (its source and licence are at the top of the file) |

To update: copy the newer files over these and run `npm test`.
