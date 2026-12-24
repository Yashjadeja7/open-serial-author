# Building notes: what making an author app taught us

Written from the app maker's side, for anyone building an Open Serial author tool (a writing app, a publishing plugin, a hosting platform's dashboard). It covers the decisions that mattered, the traps, and where the standard made authors' lives easy or hard. Problems with the standard itself are also reported to the standard's maintainers separately.

## The big idea that made everything simple

**Keep the author's work and the published files apart, and make one function that turns the first into the second.**

- The workspace holds what the author thinks about: titles, text, "publish on Friday", "early access", prices in normal money.
- `build(workspace, now)` produces the exact public files. It never touches the disk and always gives the same bytes for the same input and time.
- Publishing = build, run every validator check on the result, and only then write the folder.

Because build is pure, almost everything could be tested without a browser: scheduling at any moment, revisions, archives, signing. Because it is re-run from scratch each time, a deleted chapter can never linger in the output.

The one thing build can't work out from the workspace alone is **history**: what readers already have. So each novel keeps a small "publishing memory": the fingerprint of each chapter as last published (for revision numbers), which chapters went into which archive (archives must never change), and the last `updated` date (so it only moves when something really changed). This memory is saved only after a successful publish.

## Things the standard asks authors for that a tool must do for them

None of these should ever be on an author's screen:

| Chore | How we did it |
|---|---|
| Permanent ids | Made from the first title, never edited, never reused (deleted ids are kept in a "retired" list) |
| `published` with a time zone | The browser's date picker has no time zone; we add the computer's own offset |
| Scheduled chapters | Simply left out of the build until their time. No text, no entry, so nothing can leak |
| "Free for everyone on…" | When that date has passed, the next build publishes the chapter as free with its text |
| `revision` | Compare the text with the last published fingerprint; bump the number; keep `previous_hash`. The author only answers "did this change the story?" |
| `updated` | A fingerprint of everything public, excluding the dates themselves. If it didn't change, the date doesn't either, so reader apps aren't woken for nothing |
| Archives | Past 200 entries, the oldest 100 move out. Once written, an archive's entries are remembered, so later publishes never reshuffle old archives |
| Author profile `novels` | Rebuilt from the workspace every time, newest first |
| Web page link tag | Each novel and profile gets a tiny `index.html` with the tag and a Follow link |
| Prices | Typed as "99.50", stored as 9950. Done with text, not floating point (0.29 must not become 28.99999) and using each currency's own decimals (JPY has none, KWD has three) |

## Signing: easier than expected, if you keep the key out of the way

- Ed25519 is in Node's standard library. The seal tool's format is tiny, and Ed25519 signatures are deterministic, so we could prove our output is identical to the reference tool's.
- The hard part is people, not crypto. The key must live outside anything that might be uploaded, and the author must back it up. We made the key at the first opportunity (permanence on by default), store it in the user's home folder named after its public part, and keep a red "back it up" banner until the author confirms.
- On screen we never say key, signature or hash. It is "your seal". We first wrote that it "proves a story is really from you". It doesn't: it shows that new chapters come from the same person as the earlier ones, and that nobody changed them on the way. Say that, and no more.
- Re-signing unchanged bytes would change the `signed` date and the file. We remember the last signature and reuse it when nothing changed, so publishing twice gives identical files.

## Permanent copies (bundles) and peer-to-peer

- A ZIP writer is about 100 lines with the standard library's deflate. Fixing the file dates and order makes the bundle reproducible.
- A BitTorrent magnet link is just a fingerprint of the file, computable without any network code. We write a `.torrent` file next to the bundle.
- **Trap:** a magnet link (or IPFS address) for a bundle cannot be written inside the novel file, because the novel file is inside the bundle. Any change to the link changes the bundle and therefore the link. We show the link to the author to share elsewhere.
- **What real sharing needs:** a program that stays online and "seeds" the file (a torrent client, or an IPFS node). That means either a library added to the app or the author running such a program. For a link that always points at the newest copy, a "mutable" address (IPNS, or BitTorrent's mutable-torrent extension) is needed, which needs the same kind of program plus its own key.

## Privacy: hidden details in pictures

Phone photos usually carry the exact place they were taken. Removing that is a MUST, and it turned out to be simple without any packages, because you don't need to decode the picture: every common format is a list of labelled blocks, and you just leave out the ones holding hidden details.

- **JPEG**: drop the APP1 (EXIF, XMP), APP13 (captions, names, places) and comment segments; keep the colour profile; copy the picture data untouched.
- **PNG**: drop text, EXIF and time chunks; the rest keep their checksums.
- **WebP**: drop the EXIF and XMP chunks, clear their two flags in the header, fix the file size.
- **GIF**: drop comments and XMP blocks; animation stays.
- **SVG**: drop `<metadata>`, comments, and drawing-program attributes that store the file's path (which often contains the user's name).
- **AVIF** is much harder to clean safely, so the app refuses it with a plain message instead of publishing it uncleaned.

Clean pictures twice: when they arrive (so the stored copy is safe) and again when publishing (so older or hand-added files are covered too). Trap: removing EXIF also removes the "this photo is sideways" note, so a phone photo can show turned. We warn the author when that happens.

## Scheduling on static hosts

The standard rightly says releasing at a set time is the host's job. Static hosts can't do that. Our answer: show "next change due at…" after every publish, and ship a command (`npm run publish-due`) that publishes whatever is due now, to run on a schedule.

## Validation

Running the standard's own validator before writing anything was worth it: authors get one list of problems in plain words, each with a "Fix this" link. Tips:

- Do your own friendly checks first (missing cover description, locked chapter nobody can buy, missing payment addresses) and hide the validator's versions of the same codes, so problems aren't listed twice.
- The validator's schema messages are technical ("must NOT have more than 300 characters"); translate the common ones.
- Error codes are stable, so mapping them to plain words is safe.

## UX lessons for non-technical authors

- **Autosave.** A Save button is one more thing to forget. Everything saves a second after typing stops.
- **Ask questions, not fields.** "When can readers read it? Not yet / Now / Later" instead of a `published` date box; "Who can read it? Everyone / Only paying readers for now" instead of `access`.
- **Writing first.** The chapter screen opens on the text and a live preview; settings come after.
- **Hide the plumbing.** Ids, web addresses, payment addresses, mirrors and peer-to-peer links live under "More options". Pretend `.example` addresses let people try everything before they own a domain.
- **A getting-started checklist** on the home screen walks through profile → seal → backup → novel → chapter → publish.
- **Examples to explore.** Public-domain classics give a new author something real to click around in without fear. Give them full chapters: short excerpts make the app feel like a toy.
- **Design for each screen, not just "it fits".** A sidebar on computers, a fold-away menu on tablets, a bottom bar and Write/Preview tabs on phones. Touch targets of 44px, a book serif for the writing, and the system's light or dark setting.
- **Empty states and success states matter.** "No chapters yet: write chapter 1" with a button beats an empty table; "Your files are ready" with numbers and a file list beats a path on disk.

## A writing tool, not only a publishing tool

Authors spend far more time writing than publishing, so the editor got the same care:

- **A textarea can still feel like a modern editor.** We kept a plain `<textarea>` (spell check, undo, mobile keyboards and screen readers all just work) and put a transparent copy of the text behind it, laid out with exactly the same font and wrapping. The copy makes the box grow with the text (so the page scrolls, and the toolbar can stay at the top), shows search matches, and tells us where the caret is for typewriter scrolling.
- **Change text the way typing does.** Buttons, Tidy punctuation and Replace use the browser's "insert text" command, so Ctrl+Z undoes them like anything the author typed.
- **Tidy punctuation must respect the format.** Curly quotes and dashes are easy; not breaking Serial Markdown is the work: scene breaks (`---` is one), picture file names, `\` escapes, web addresses, and quotes next to `*` markers (in `*"Hi"*` the quote opens). We check it on every example chapter: the parsed structure is identical before and after.
- **Keep the preview honest and the shortcuts familiar**: Ctrl+B/I/U toggle on and off, an empty selection styles the word under the caret, and styles are applied paragraph by paragraph because they can't cross a blank line.
- **Find and replace for writers, not programmers.** No patterns: what you type is what is found. Straight and curly quotes find each other (authors mix them), and replacing follows each match's capitals, so "wren" → "robin" turns "Wren" into "Robin" at the start of a sentence.
- **History that costs nothing while typing.** The app saves a second after each change, so keeping every save would be thousands of versions. Instead each save checks a small index (the newest version's time and fingerprint for every chapter) and keeps the text it is about to replace only if the last version is five minutes old, or if the save cuts a lot at once. Publishing, replace all, Tidy and Restore keep one first. The newest 40 per chapter stay, and automatic ones go before published ones. Comparing two versions is a longest-common-subsequence diff on paragraphs, then on words inside changed paragraphs, after setting aside what both share at the start and end; past a size limit it shows "all removed, all added" instead of freezing the page.
- **Undo across a whole novel needs a safety check.** "Replace all" across chapters can't use the browser's Undo, so the desk keeps each changed chapter's old text and a fingerprint of its new text. Undo puts back only chapters whose text still matches the fingerprint; a chapter edited since is left alone, so Undo never throws away new writing.
- **Counting words written, not words present.** A daily goal needs "words written today", and the desk only sees saves. Counting the change in total length gets cuts wrong (an editing day shows as negative) and counts pasted-in replacements. The journal remembers each chapter's length at its first save of the day and counts only growth since, never less than zero per chapter. Changes the author didn't type (replace all, its undo, Tidy, restoring a version) move that start by the same number of words, so they count as nothing. The day is the author's own calendar day, sent by the page, because a server's UTC day splits an evening's writing in two.
- **Importing has to work where there is no zlib.** Word and EPUB files are ZIP files, and the web version's stand-in for Node's zlib can't decompress. Rather than two code paths, the desk carries one small DEFLATE decoder for both versions, so a file reads the same everywhere (the well-known "puff" design: canonical Huffman codes rebuilt from their lengths). Files from strangers are the normal case here, so every entry has a size limit while it unpacks, all entries share a total, only the three or four entries needed are opened, and anything that isn't text (scripts, styles, pictures) is dropped rather than cleaned. Characters Serial Markdown would read as styling (`*`, `++`, a `#` at the start of a line) are escaped, so a manuscript reads exactly as it did.
- **Splitting a manuscript is a judgement call, so show it.** Manuscripts mark chapters with Word headings, with "CHAPTER TWELVE" in bold, with roman numerals, or only with a page break. The desk offers every rule that finds something, suggests the likeliest (a heading level that holds "Chapter N" lines, then the "Chapter N" lines themselves), and shows the result as an editable list. A bare "I" or "One day she left." is not a chapter; "XII", "12." and "Twenty-One" alone on a line are.
- **A cover from fonts you can't see.** A made cover uses the fonts already on each reader's device, so the desk can't measure its own text. It estimates each character's width for a wide book font (Georgia-like serif, Helvetica-like sans), keeps 10–15% to spare, picks the largest size that fits without breaking a word, then balances the lines. If that fails it gets a little smaller in more lines, or breaks one over-long word with a hyphen, and never drops text. Scripts matter: letter spacing and capitals only for Latin, Greek and Cyrillic (spacing pulls Arabic and Devanagari apart), Chinese and Japanese break between characters (not before 。 or after 「) at about 1em each, and a right-to-left title is anchored on the right with its accent bar mirrored. The same estimate runs in Node and in the page, so the file is identical in both versions and testable without a browser. The file is SVG (small, crisp, cleaned like any picture); a JPEG drawn by the author's own browser is there for sites that want one.
- **A glossary that can't spoil.** A term is published only when the chapter it first appears in is out, and only finished terms (name, description, words for any picture) are listed; a `related` link to a term still waiting is dropped, so even its id doesn't leak. To help the author choose that chapter, the desk looks for each term's name and other names in the chapters (capitals matched as written, so "Guild" isn't "a guild"; curly and straight apostrophes alike; Chinese and Japanese without word gaps) and warns when a term would appear before the chapter that names it. Its suggestions are runs of capitalised words seen mostly mid-sentence, so "The" and "She" never qualify.

## Running the same app in a browser only

A web version (for a live demo with no install) turned out to need surprisingly little new code, because of one decision: **every request the screens make goes through one handler** (`lib/api.js`), and the platform (where files live, how the seal is stored, how publishing writes) is passed in. The computer version passes in folders and Node's crypto; the web version passes in the browser's database and its built-in Ed25519.

Lessons:

- **Keep the engine free of platform code.** The build, checks, ZIP writer and picture cleaner only needed a few stand-ins to run in a browser: a small `Buffer`, synchronous SHA-256/SHA-1 (the browser's own are async-only), and a `path` helper. About 250 lines, tested against Node byte for byte.
- **Signing in the browser is asynchronous**, so the build became async. Worth doing early.
- **A bundler isn't needed.** A 120-line script wraps each module in a function with a tiny `require`. The proof that it works: the engine, run in a sandbox with nothing but browser globals, publishes byte-identical files to the computer version (only the ZIP compression differs, since browsers have no synchronous compression).
- **Don't depend on service workers.** We first answered the app's requests from a background "service worker", so the screens wouldn't change at all. Some embedded browsers and private windows don't allow them. Running the engine in the page and swapping the request function was simpler and works everywhere; pictures come from the browser's storage as blob addresses.
- **Same seal format everywhere.** The browser imports the same 32-byte seed the computer version and the spec's `seal.js` use, so a seal backed up in one can be restored in the other.
- **Be honest on screen.** A permanent banner says the work is saved in this browser only, and points to the computer version for real publishing.

## Hosting the web version anywhere

The web version is a folder of plain files, and we wanted one build that works on every static host, at a domain's root or under a sub-folder, without rebuilding. What that took:

- **Only relative addresses.** No `/app.js`, no `<base>`: the same folder works at `writing-desk.vercel.app/` and at `name.github.io/open-serial-author/`. A test checks every `src` and `href` in the built page.
- **Settings read at start-up, not baked into the scripts.** The Serial Reader address is in `config.json`, which the build fills from `READER_APP_URL` and the app fetches when it starts. A host owner can edit that one file after uploading. The computer version reads the same variable.
- **One header policy, written once.** `lib/web-headers.js` holds the headers; `vercel.json` carries a copy, the build writes `_headers` (Netlify, Cloudflare Pages) and a `<meta>` copy of the Content Security Policy (GitHub Pages can't send headers), and the small Node server used by Docker sends the same list. A test fails if any copy drifts.
- **The policy has one surprise:** `style-src` allows inline styles, because the web version previews a novel's web page as a blob page with its own `<style>`, and a blob page inherits the app's policy. Scripts stay strictly `'self'`.
- **Never mix old and new files.** File names don't change between versions, so every file is sent with `Cache-Control: no-cache` (cheap: unchanged files answer "not modified"), and the page loads `app.js?v=<fingerprint of the build>`, so a cached old script can never run with a new page.
- **Don't add `Cross-Origin-Opener-Policy: same-origin`.** It is often recommended, but it cuts the link between this window and the reader window that the preview opens.

## Handing a novel to a reader app without uploading it

*Preview in Serial Reader* opens the reader app's `#/preview` page in a new window and hands it the novel's download copy (the same ZIP publishing makes, built fresh with the latest changes) with `postMessage`. The reader app says it is ready, the writing desk answers once with the ZIP (transferred, not copied), and the reader app says whether it opened it. Lessons:

- **Check both the window and the origin** of every message, and send the ZIP only to the reader app's origin. A page that merely knows the protocol can't get a novel, and can't fake a reply.
- **Open the window straight from the click**, before building anything; browsers block windows opened after a wait. Build the copy while the reader app loads, and close its window if building fails.
- **Always end with words for the author:** opened, failed (with the reader's reason), blocked by the browser, or no answer within 20 seconds.
- **Once the copy is sent, wait longer.** The reader app may first ask its reader something (a site it doesn't know yet, a copy without a seal), so after sending the desk waits up to 3 minutes, and if it still hears nothing it says the copy was sent and to check the reader's window, not that it failed.
- **The preview copy is built even if download copies are switched off**, and, like the real one, it holds only released, free chapters: never drafts or early-access text.
- The protocol is small enough to test without a browser: `lib/reader-link.js` takes the browser's parts (open a window, listen, start a timer) as arguments, and the tests pass in pretend ones.

## Connecting to the author's own host

- **The host runs the novel's own site, so the desk derives every address from the novel's address**, not from the address the author typed for the host. That keeps a local test copy (`http://127.0.0.1:7400/sites/<site>/`) usable without publishing test addresses, and the desk warns if the typed address is some other site.
- **`connect` goes in even for a free novel** once there is a host: readers sign in through it to comment, and the validator warns about a comments API without it.
- **Locked text needs its own folder, outside the one to upload.** The host reads `texts/<id>.md` and `images/…` per novel folder from a private folder; the desk writes exactly that to `workspace/private/` (refusing a folder inside the export, or holding it), cleans the pictures with the same code as public ones, and empties the folder when the host is removed so a chapter that became free isn't kept there. Before this, the host read the workspace's own `files/`, whose pictures still had their hidden details.
- **A locked chapter with no text is an error once there's a host**, since readers would pay for nothing.
- **The dashboard reads the host's own author API**, through the desk's engine in both versions: Node's `fetch` on a computer (so the key stays in the server process, next to the seal), the page's `fetch` in the web version (so its Content Security Policy now allows https addresses and local test hosts, and the host's API answers CORS). Money is summed per currency and never added across currencies; the main one is the currency with the most sales. Days are the author's own: the page sends its day and time-zone offset.
- **Moves are checked before anything is sent**: a comment id must look like `c_…`, a reader `rd_…`, a link `ln_…`, so nothing typed or tampered with can reach another admin address (refunds are left to the host on purpose).

## Hand-holding: what a first-time author needed that we hadn't built

People who had never seen the desk opened it and asked "what do I do?". The checklist was there; it wasn't enough.

- **One next step, with the button that does it.** The home screen shows the whole path, but only one step is open, and its button goes straight to the place. What's done is worked out from the desk, never ticked by hand.
- **Ask for the author's own picture first.** We had a cover maker whose result you downloaded and then brought back in. Now: choose, drop or paste a picture, move it into place, done. The drawn cover is what you get if you do nothing.
- **"Publish" has to publish.** Making files to upload is not what anyone means by the word. With an account the button puts the novel online at an address, and later chapters come out by themselves. The files are still there for people with a website of their own.
- **Say where the work is, always:** "in this browser", "in your account", "in this folder". Not on a help page: next to the thing that was just saved.
- **Rights in one question.** "May others use your story?" with *Yes, ask me first* already chosen. The licence names come after, for those who want them.
- **"What if someone copies it?" is a page, not a paragraph:** who to write to, in which order, with the letter filled in except for what only the author may say. The desk never signs, and never fills in a legal name.
- **Words for screen readers can be silly too.** "Chapter 1: Chapter 1" was only ever heard, so nobody saw it.

## An account: the desk on every device

- **The browser's store stays the truth while writing.** Everything saves locally first and is sent a few seconds later. Offline is not a special case: it is the same thing, taking longer.
- **Merge chapters, don't pick a winner.** Two devices that changed the same chapter get a three-way merge against the last version both had. Edits to different paragraphs both land in place. Where they touch, this device's text stays on the page and the other goes to the chapter's History, so nothing is lost.
- **Two tabs are two devices.** They share a store, and each used to write its own copy of a chapter over the other's. A revision number with a short log of what changed, a catch-up before every request and one lock (Web Locks) fixed it. We test it with 48 edits at once in two tabs: none lost, none doubled.
- **The seal goes along locked.** Six words, made by the desk and never sent, lock the key before it leaves the device. The service can't open it, and says so honestly: lose the words and every device, and only a new seal is left.
- **Signing out must leave nothing.** Not the drafts, and not the names of the novels in a log either.
- **Chapters planned for later are sealed now.** The service holds finished, signed versions of the novel file with the moment each one starts, so it can bring out a chapter at 6 pm without ever holding the seal.

## Numbers

- Count **openings, not people**, and say so next to the number. The service drops the reader's address at once, holds back anything under ten and rounds the rest.
- **Answer the author's question, not the database's:** "Where do they stop?" is a chart of chapters with the biggest drop named; "Which link worked?" is a list of the author's own links.
- Leave out the youngest days: a chapter that came out this morning looks like a failure otherwise.

## What isn't built yet

- A real payment service: the reference host takes test payments only.
- Audio narration, voice notes, moods and music, and writing translations (links to translations are there).
- Several pen names in one desk: each needs its own account or workspace.
- The spare seal that lets readers' apps accept a new one without asking (permanence §4.3).
- Moving a novel to a new web address with its readers (core §13.2).
- Drafts for beta readers.
