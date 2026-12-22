# Copied reference code

These files are copied unchanged from the Open Serial spec repo, `tools/lib/`, at commit `28c2e18`, with `rules.js` updated from the round-2 working copy (adds the `total_chapters` check and the `based-on` link type) and `epub.js` added from commit `fae28fd` ("The Open Serial contributors"; the spec repo licenses its code under Apache-2.0). They have no package dependencies.

| File | What it does |
|---|---|
| `serial-markdown.js` | Reads chapter text, makes the preview, and `lint()` finds writing problems |
| `integrity.js` | Fingerprints (`sha256-…`) and Ed25519 signatures |
| `offers.js` | Works out every way a reader can unlock a chapter |
| `rules.js` | The validator's cross-field checks |
| `epub.js` | Builds an EPUB 3 e-book from chapters in Serial Markdown (uses `serial-markdown.js`) |

To update: copy the newer files over these and run `npm test`.
