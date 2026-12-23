# Open Serial writing desk

A place to write a web novel and put it online. Write your chapters, choose the day each one comes out, press **Publish**. Your novel gets a web address of its own that anyone can open, and readers can follow it in any Open Serial reading app.

What you publish is a set of ordinary files in an open format, so you can move to another website later and keep your readers.

> **Try it in your browser: [writing-desk-iota.vercel.app](https://writing-desk-iota.vercel.app/)**. No sign-up to start writing.

There are three ways to use it. The screens are the same in all three.

| | Where your work is | What Publish does |
|---|---|---|
| **In the browser, with an account** | In your account, and on every device you sign in on | Puts the novel online at your own address. Later chapters come out by themselves |
| **In the browser, without one** | In that browser only | Gives you one ZIP file to upload to your website |
| **On your computer** (`npm start`) | In a folder on your computer | Makes a folder to upload to your website |

Signing in works when the copy of the desk you use is connected to an account service (see [Accounts](#accounts)). It is also the first author app for the [Open Serial](https://github.com/Yashjadeja7/open-serial) standard, built to test the standard in practice.

## Why this exists

This project is my way of giving back to the web novel community.

Web novels are where I had my greatest adventures, where I found my calling, and the medium that has brought me the most joy. I want their future to be open and solid: a thriving ecosystem, not something locked inside a few apps until it fades away.

The goal is simple:
- **Anyone can create** and find readers easily.
- **Creators earn fairly**, in the best way possible, without predatory contracts.
- **The stories outlast us.** The adventures we all love should never disappear because a platform shut down.

It all comes from a place of love, and nothing else.

## The Open Serial family

| Project | What it is |
|---|---|
| [**Website**](https://yashjadeja7.github.io/open-serial/) | Start here: the idea, live demo novels, and where everything is |
| [**open-serial**](https://github.com/Yashjadeja7/open-serial) | The standard itself: spec, schemas, validator, reference code, examples, end-to-end tests |
| [**open-serial-reader**](https://github.com/Yashjadeja7/open-serial-reader) | A reader web app: [try it live](https://serial-reader-woad.vercel.app/) |
| [**open-serial-author**](https://github.com/Yashjadeja7/open-serial-author) *(this repo)* | An author app ("writing desk") that publishes novels as files you own |

## Start it

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm start
```

Then open **http://localhost:5180** in your web browser.

The front page asks for your story's name and drops you on its first page. Further down it lets you look around an example author's desk:

| Example | What it shows |
|---|---|
| Rhea Castell, *The Cartographer's Fox* | A new story written for this app: free and early-access chapters (about 2,000 words each), prices, memberships, a side story, news, a picture, a chapter scheduled for later and a draft |
| Jane Austen, *Pride and Prejudice* | A chapter a week, with the next one already scheduled |
| Arthur Conan Doyle, *The Adventures of Sherlock Holmes* | Long stories released weekly; older ones moved to an archive file automatically |
| H. G. Wells, *The Time Machine* and *The War of the Worlds* | One author, two novels, both on the author's profile; volumes |
| Lewis Carroll, *Alice's Adventures in Wonderland* | Illustrations inside the text |
| Mary Shelley, *Frankenstein* | Letters before the chapters, content warnings and news |

The classics are public domain. They hold the full text of their first chapters (from the reader app's test texts), and their profiles say they are example data.

## Using it

The home page shows these steps for your own novel, ticks them off, and always has a button for the next one.

1. **Write your first chapter.** Type a name for your story and press Create. You land on the first page of chapter 1. Nobody sees it until you say so.
2. **Say what it's about.** Two or three sentences, and who it's for.
3. **Give it a cover.** Press the cover to use a picture of yours: choose a file, drop it on the cover, or paste it, then move and zoom it into place. Or keep the one drawn from your title, or design one.
4. **Put it online.** *Publish* checks everything first. If something needs fixing, it says so in plain words with a *Fix this* link.
5. **Keep your six words** (with an account) or **a backup file** (without one). They protect your seal, which shows readers' apps that later chapters come from you too.
6. **Tell someone.** *Copy the link* and send it. They can read in their browser, with no app and no sign-up.

**Help** (top of every page) answers the rest: where your work is kept, who owns your story, what the seal does and doesn't prove, whom to turn to, and what to do if someone copies your story. That last one is a guide: it finds out who hosts the copy, tells you where to complain, and writes the letter for you to check and sign.

### Writing

The chapter editor is made for long writing sessions:

- **Keyboard shortcuts**: Ctrl+B, Ctrl+I and Ctrl+U (⌘ on a Mac) for bold, italic and underline (press again to remove), Ctrl+S to save at once.
- **Find and replace** (Ctrl+F; Ctrl+H or ⌘⌥F to replace): every match is marked in the text, with *Match case* and *Whole word*. Straight and curly quotes find each other, and replacing keeps capitals ("wren" → "robin" makes "Wren" into "Robin"). Ctrl+Z undoes it.
- **Find and replace in the whole novel** (**More** on the novel's page): every chapter, side story and news item, drafts included, with the words around each match. Replace one, one chapter's, or all of them, and undo the last *replace all*, even after leaving the page. A chapter you changed since is never overwritten by Undo.
- **Focus mode**: hides everything but the words, in one calm column. Turn on **Typewriter** there to keep the line you are writing in the middle of the screen. Esc leaves.
- **Words this session** ("+412 this session") and an optional **word target** for each chapter, with a progress bar. A new chapter keeps the target of the one before.
- **History**: the desk keeps earlier versions of each chapter by itself: about every five minutes while you write, right away if you cut a lot, and whenever you publish, replace all, tidy punctuation or restore. Compare any version with your text now (added and removed words are marked), read it, and restore it. Restoring is undoable: your text from before goes into History too, and Ctrl+Z also works. Versions stay with your work and are never published.
- **Tidy punctuation**: curly quotes, em dashes from `--` and ellipses from `...`. It shows every change first, never touches scene breaks, pictures, web addresses or anything after a `\`, and Ctrl+Z puts it back.
- **Download as e-book** (**More** on a novel's page): an EPUB file with your cover, chapters, side stories, pictures (cleaned of hidden details) and author notes, grouped by volume, that opens in Apple Books, Kobo, Google Play Books, Calibre, and on Kindle through *Send to Kindle*. Choose **Published chapters** (what readers see: out and free) or **Everything, drafts included** (for beta readers and editors: drafts, chapters not out yet and early-access ones, each marked, as its own edition so an e-reader never mixes it up with the real book).
- **Import a manuscript** (the link under *New novel*, or **More** on a novel's page): bring in a book from Word (`.docx`, which Google Docs, Pages, Scrivener and LibreOffice can all save), an e-book (`.epub`), plain text, Markdown or a web page, up to 30 MB. Bold, italics, underline, headings, line breaks, scene breaks and set-apart blocks come through; pictures, scripts, page styles, tables of contents and deleted tracked changes are left out. Choose where chapters start (at headings, at lines like *Chapter 12* or *Prologue*, at each e-book section, at scene breaks, or not at all; the desk suggests one), then check the list: rename, join a part to the one above, or untick a title page. A part that is only a heading (*Part One*) starts a volume, and titles drop the *Chapter 12:* that reader apps show anyway. Chapters arrive as drafts in a new novel or after an existing one's chapters, each with its imported text in History. Importing doesn't count toward your daily goal. The file is read on your computer (or in your browser) and never sent anywhere.
- **Schedule** (a tab on each novel): when the next chapter comes out, with a countdown; how many chapters are ready ahead and how long they cover you; your usual pace ("Weekly · usually Sundays", worked out from your releases); total words and average chapter length; and a month calendar of chapters out, planned, and leaving early access. When a draft is ready it offers the next slot at your usual pace in one tap, and you can plan any draft on a day by choosing it on the calendar. On a phone each day shows dots and the list under the calendar says what they are. Days follow this device's calendar.
- **Glossary** (a tab on each novel): the characters, places, things, groups and words readers can look up (core §10), each with other names, a picture, related terms and an optional longer page. You choose the chapter each one first appears in, and it's published only once that chapter is out, so the glossary never spoils what comes later; related links to terms still waiting are left out too. The desk finds where each term is first named in your chapters (and warns when one would show up before it's named), and offers names that come up often but aren't in the glossary yet, each one tap to add. It's published as `glossary.json`, linked from `novel.json`, and goes into the permanent copy.
- **Make a cover** (*About the story* → *Make a cover*): a grid of designs drawn from your title and pen name, in four styles (typographic, geometric, gradient, minimal) and eight palettes, with your own colours if you like (it warns when the title would be hard to read). The title is fitted to the cover for the fonts on each reader's device, with room to spare: Chinese and Japanese break between characters, right-to-left titles start on the right, letter spacing and capitals are kept to scripts that suit them, and a word longer than a line is hyphenated. *Use this cover* saves it as the novel's cover (a small, crisp SVG, cleaned like any picture) with a description for people who can't see it, unless you wrote your own; *Download JPEG* gives a picture for sites that want one. The desk remembers your choices for next time.
- **Daily goal and streaks**: *Your writing* on the home page shows today's words against a daily goal you choose, your current and best streak, and a chart of the words you wrote each day for the last 30 days (with a table of the same numbers). The editor's bar shows today's words too. How it counts: the first time you save a chapter on a day, its length is that day's start; the day's words are how much each chapter grew since. Cutting never takes words away, and replace all, Tidy and restoring a version don't count as writing. Days follow your device's clock.

Everything saves by itself as you type.

### The screens

| Screen | What it's for |
|---|---|
| Front page | Name your story, see four covers drawn from the name, try the page. Seen once; `#/about` opens it again |
| **My novels** | *Keep writing* goes straight back to the last line you wrote; the steps from first chapter to first reader; your novels; your words per day |
| A novel | Chapters, About the story, Schedule, Numbers, Glossary, Earnings. A tab shows up once there is something for it to do |
| A chapter | The page and the words. Preview, release settings, History, find and focus mode are a tap away |
| **Publish** | What goes out and what stays private, checked by itself |
| **Help** | How it works, your rights, the seal, who to turn to, and *Someone copied my story* |
| **You** | Your account, your name and page, your seal, and a copy of everything |

Nothing on them is placed by hand: covers, examples, next steps and numbers all come from your work or the examples' own files. Add a folder to `examples/library/` and its author appears on the front page.

**A copy of everything** (*You*) downloads your whole desk as one ZIP and brings it back in another browser or on another computer. A novel already on the desk is left exactly as it is. Your seal is never in that file; it has its own backup.

The desk is white, ink and one mint green, with the rest of the colour taken from your covers, and follows your device's light or dark setting. Fonts are files in `public/fonts/` (Open Font License).

### Seeing it in Serial Reader

The writing desk is connected to [Serial Reader](https://serial-reader-woad.vercel.app/), the reader app:

- **Preview in Serial Reader** (on each novel's page, and after you publish) opens your novel in Serial Reader exactly as readers will get it, before you upload anything. The app makes the novel's download copy fresh, with your latest changes, and hands it to the Serial Reader window directly: nothing is uploaded, and drafts and early-access chapters are never included.
- **Open in Serial Reader** appears once a novel has a real web address. It opens the live novel there (it works once your files are uploaded).
- Everything the two apps share, and what they never do: [How the reading app and the writing app work together](https://github.com/Yashjadeja7/open-serial/blob/main/docs/connected-apps.md).
- To connect a different reader app (your own copy of Serial Reader, say), set `READER_APP_URL` (see [Host it anywhere](#host-it-anywhere)).

### Getting it found

On **Publish**, *Show it in Discover* puts a novel in the public list every copy of Serial Reader shows. The box under it takes a club's code or link. Say it once: the desk asks again by itself until your files are online and the novel is in, and tells you in plain words if something is missing (Discover needs your seal and an age rating). Only the novel's web address is sent. To stay out of every list, tick *Keep it out of clubs and Discover* under *About the story → Your rights*.

### Numbers

Once a novel is online, its **Numbers** tab answers the questions authors ask:

- **How many chapters were opened**, and visits to your page, for a week, a month or since the start, next to the time before.
- **Where do they stop?** Every chapter as a bar. When a chapter loses many more readers than the ones around it, the page says which. Chapters younger than two weeks are left out of that, since they are still finding readers.
- **When do they read?** By day and hour, on your clock.
- **Where do they come from?** Make a link for your newsletter or a post, and see how many visits it brought.
- **What do they talk about?** The paragraphs with the most comments, when your host runs comments.

These are openings, not people. Nobody is followed around: no cookies, no names, no addresses. A number under 10 shows as "under 10", so nobody can be picked out. The numbers come from where your novel is (your account, or your own host) in the format the standard describes (community §7).

### Your own host: sales and comments

The standard comes with a small reference host (`host/` in the [open-serial](https://github.com/Yashjadeja7/open-serial) repository) that runs your novel's website for you: it sells locked chapters, memberships and the rest, gives each paying reader a private copy, and runs comments. In **Readers & money** on a novel, give the host's address (usually your novel's own site; for a test copy on this computer, its test address such as `http://127.0.0.1:7400/sites/my-novel.example/`). From then on, each publish:

- writes the host's addresses into the story file: `connect` (`<your site>/unlock` and `/unlock/token`, so readers can buy and sign in) and `comments` (`<novel folder>/api/comments`), even for a free novel, since comments need sign-in;
- puts your locked chapters in a separate folder for the host, laid out the way it reads them (`texts/<chapter id>.md` and `images/…`, per novel folder), with hidden details removed from their pictures. It is `workspace/private/<site>/` on your computer, or a second ZIP file in the web version. **Never upload it with your public files**: point the host's `private` setting at it;
- writes the numbers you chose to report (`reported`), if any.

Without a host address, publishing works exactly as before (the payment addresses you typed on the Selling tab, no comments, no private folder).

Give the desk your host's **admin key** and the same tab becomes your dashboard, read from the host's author API (`/admin/api/*`):

- **Money**: what you earned today, in the last 7 days and in the last 30 (after fees, with the fees shown), by your own calendar, and a chart of each day (with a table view); supporters by level; recent sales. Test-mode hosts are clearly marked.
- **Comments**: every comment on the novel, with *Reported* and *Hidden* filters. Answer as the author, pin, hide, delete, or block a reader from commenting.
- **Personal links**: each paying reader's private link, those used from many places at once first; stop one, and choose whether the reader may get a new one with Restore.
- **Numbers for your story file**: views, downloads, supporters, unlocks, comments and likes as your host counts them. *Use these numbers* puts them in the story file (`reported`) the next time you publish.

On a computer the key is kept next to your seal (`~/.open-serial-author/keys/host-keys.json`, readable only by you), never in the workspace. The web version keeps it in the browser's storage and says so plainly where it asks. Either way it is only ever sent to your host.

## The web version

The [web version](https://writing-desk-iota.vercel.app/) is the same app running entirely in your browser: the same screens, the same publishing engine, the same checks.

- Without an account, your work is saved **in that browser only**. Download a copy now and then (*You → A copy of everything*), which is also how you move to another browser.
- Two windows open on the same chapter are fine: what you type in both is kept.
- Your seal is made with the browser's built-in signing. If a browser can't, the app says so and publishes without a seal.
- The full Open Serial check needs the computer version; the web version runs the basic checks.

To try the web version on your computer: `npm run web`, then open http://localhost:5190/. It is built by `node bin/build-web.js` (no packages) into `dist-web/`, a folder of plain files that works at a domain's root or under a sub-folder without rebuilding (try `node bin/serve-web.js --base /open-serial-author/`).

## Accounts

The desk has no account service of its own. It signs in to any Open Serial account service: the reference one is `provider/` in the [open-serial](https://github.com/Yashjadeja7/open-serial/tree/main/provider) repository, which you can run yourself.

To connect one, set `ACCOUNTS_URL` when you build (or `config.json` afterwards) and make sure the build knows its own address (`APP_URL`; Vercel and Netlify tell it by themselves). The build then writes `openserial-client.json`, a small public file that tells the account service who this app is and where to send people back. There is nothing to register and no secret to keep. Without `ACCOUNTS_URL` the desk works as before, and never mentions accounts.

What an account gives an author:

- **The whole desk on every device**, drafts and history included. It is saved in the browser first and sent a few seconds later, so a lost connection never stops you. Changes made on two devices are put together: different paragraphs both stay, and if the same sentence was changed twice, both versions are kept in History.
- **One-press publishing** at an address like `accounts.example/@your-name/your-novel/`.
- **Chapters that come out by themselves.** The desk prepares and seals each planned release on your device; the service only shows the right one at the right time. It never has your open seal, and it answers "not found" for a chapter until its day.
- **Numbers.**

The seal goes into the account only if you lock it with six words, which are made and used in your browser and never sent. Whoever runs the service can't use your seal, and can't recover the words either. The service can read your drafts, as any online editor can; if you'd rather nobody could, use the version on your computer.

*You → Sign out* leaves nothing of the desk in that browser.

## Host it anywhere

The web version is a folder of plain files, so any host can serve it. Each one builds it the same way (`node bin/build-web.js --out dist-web`, no packages to install) and sends the same security headers.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FYashjadeja7%2Fopen-serial-author&env=READER_APP_URL&envDescription=The%20Serial%20Reader%20app%20to%20connect%20to.%20For%20the%20public%20one%2C%20enter%20https%3A%2F%2Fserial-reader-woad.vercel.app%2F&envLink=https%3A%2F%2Fgithub.com%2FYashjadeja7%2Fopen-serial-author%23host-it-anywhere&project-name=writing-desk&repository-name=writing-desk)
[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/Yashjadeja7/open-serial-author)

| Host | How |
|---|---|
| **Vercel** | Press *Deploy with Vercel*, or import the repository: `vercel.json` already holds the build command, the output folder and the headers. |
| **Netlify** | Press *Deploy to Netlify*, or import the repository: `netlify.toml` builds it, and the headers come from the `_headers` file the build makes. |
| **Cloudflare Pages** | Import the repository with build command `node bin/build-web.js --out dist-web` and output folder `dist-web` (`.node-version` picks Node 22). Headers come from `_headers`, as on Netlify. |
| **GitHub Pages** | Fork the repository and set *Settings → Pages → Source* to *GitHub Actions*; `.github/workflows/pages.yml` publishes every push to `main`. Pages can't send headers, so the page carries its security policy in a `<meta>` tag. |
| **Docker** | `docker build -t writing-desk .` then `docker run -p 8080:8080 writing-desk`, and open http://localhost:8080/. A tiny Node server (`bin/serve-web.js`) sends the headers. |
| **Any web server** | Run `node bin/build-web.js` and upload `dist-web/` anywhere, at the root or in a sub-folder. Copy the headers from `dist-web/_headers` into your server's settings. |

**Settings.** None are needed; these change where the app points:

| Setting | Where to set it | What it does |
|---|---|---|
| `READER_APP_URL` | Your host's environment variables when it builds (on GitHub Pages, a repository variable); `docker run -e`; or before `npm start` | The Serial Reader app that *Preview in Serial Reader* and *Open in Serial Reader* use. Default: `https://serial-reader-woad.vercel.app/`. Must be `https` (or `http://localhost` for testing) |
| `ACCOUNTS_URL` | The same places | The account service people sign in to (see [Accounts](#accounts)). Without it, a desk without sign-in. In `config.json` it is `accountUrl` |
| `APP_URL` | The same places; Vercel and Netlify don't need it | This copy's own address, for example `https://desk.example/`. Signing in works only there |
| `CLUBS_URL` | The same places | The club service behind *Get it found*. Without it, the public one. In `config.json` it is `clubsUrl` |
| `config.json` | `dist-web/config.json`, after building or uploading | Holds `readerAppUrl`, read each time the app starts. Edit it on your host to change the reader app without rebuilding |
| `PORT`, `HOST`, `WEB_BASE` | `bin/serve-web.js` and Docker | Where the small server listens (default `127.0.0.1:5190`; `0.0.0.0:8080` in Docker) and the sub-folder it serves under (default `/`). `READER_APP_URL` set here replaces the one in `config.json` |

**Where the work is kept.** The host of the web version only serves the app's files; no chapter ever reaches it. Work is in each writer's browser, and in their account if they have one. To keep your work in a folder of your own, use the computer version (`npm start`), which only listens on your own computer and is not meant to be hosted.

**One header policy.** The security headers are written once, in `lib/web-headers.js`: a strict Content Security Policy (scripts only from the app itself; requests only to the app and, for *Readers & money*, to https addresses and test hosts on your computer), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-cache`, so browsers always check for a newer copy. The page loads its scripts as `app.js?v=<version>`, so after an update no browser or host cache can mix old and new files. `vercel.json`, `_headers`, the `<meta>` tag and `bin/serve-web.js` all use the same list, and a test checks that they match.

## Where things are kept

| What | Where | Upload it? |
|---|---|---|
| Your work (chapters, settings) | `workspace/` in this folder | No |
| Earlier versions of chapters (History), and undo for *replace all* | `desk/` folders inside `workspace/novels/` | No (never published) |
| Your daily goal and words per day | `workspace/desk/journal.json` | No (never published) |
| Your host's admin key (only if you add one) | `.open-serial-author/keys/host-keys.json` in your home folder (the web version: this browser) | **Never** |
| Locked chapters for your own host (only with a host address) | `workspace/private/`, one folder per web address | **Only to your host**, as its private folder. Never with the public files |
| The files to upload | `workspace/export/`, one folder per web address | **Yes**, only this |
| Your secret seal | `.open-serial-author/keys/` in your home folder | **Never**. Keep the backup file safe |

You can change these with `AUTHOR_WORKSPACE` and `AUTHOR_KEYS`, and the port with `PORT`.

## Chapters that come out later

With an account, chapters come out on their day by themselves. The rest of this section is for a website of your own.

Websites can't release a chapter on their own: someone has to publish again when the time comes. The Publish page tells you when the next chapter is due. You can also let the computer do it, by running this with your computer's task scheduler and uploading the result:

```
npm run publish-due
```

It publishes whatever is due at that moment, and nothing that isn't.

## What it does for you

All the fiddly parts of the standard are automatic:

- **Ids that never change**, made from the first title, never reused even after a chapter is deleted.
- **Numbers**, release times with your time zone, `updated` dates that only change when something really changed.
- **Revisions**: edit a published chapter and it becomes revision 2, 3… with the old fingerprint kept. Tick *This changes the story* for a "Revised" label.
- **Fingerprints** of every chapter, **word counts**, and the novel **total**.
- **Scheduling**: chapters due later are left out completely until their time, so their text can't leak.
- **Early access**: locked chapters never have their text in the public files; when their "free for everyone" date passes, the next publish makes them free.
- **Archives**: past 200 chapters, the oldest move into archive files that then never change.
- **Author profile**: the list of your novels is kept in sync, so reader apps show them as really yours.
- **Seal (signature)** in the same format as the standard's own `seal.js` tool (tests prove the two give the identical signature).
- **Permanent copies**: on by default; each publish makes a ZIP of the free parts (with your profile inside, so it can be checked offline) that readers can download, plus a `.torrent` file and magnet link for it.
- **Privacy**: every picture you publish (cover, profile picture, chapter pictures) has its hidden details removed first: camera, dates, and the place a photo was taken. Pictures are cleaned again when you add them. Tick *Hide my time zone* on your profile and all release times are written in world time (UTC). The profile has plain-words guidance for writing under a pen name.
- **Rights**: choose what others may do with each story (all rights reserved, the common Creative Commons licences, or your own terms), and add an optional contact for rights questions.
- **Every check** of the standard's validator runs before anything is written, with problems explained in plain words.

Selling is set up as forms (memberships, passes, wait-for-free, bundles, the whole book, tips, sale prices, coins). Prices are typed as normal money and stored in the smallest unit, as the standard asks. A price too small for a card payment gets a plain warning under it, with what you'd actually receive ("Card fees typically take about $0.30 + 2.9% per payment, so you'd receive $0.00 for this chapter"): it uses your own host's fees and smallest payment when the desk can ask it (with its admin key), and typical card fees in each currency otherwise, labelled as typical. On a chapter, one tap sells all the early-access chapters as a bundle for 20% less than one by one. The warning never stops you saving the price. Taking the payments is your host's job (see [Your own host](#your-own-host-sales-and-comments)); the reference host takes only test payments until a real payment service is finished there.

## How it is made

Plain HTML, CSS and JavaScript, and a small Node server (`server.js`) that only listens on this computer. No packages.

| Part | What it does |
|---|---|
| `lib/api.js` | Every request the app makes, answered the same way on the computer (`server.js`) and in the browser (`lib/browser/`) |
| `lib/build.js` | Turns the workspace into the public files (all the chores above). Same input and time, same files |
| `lib/editing.js` | The editor's helpers: bold/italic/underline on a selection, tidy punctuation, find and replace. Shared by the page and the engine |
| `lib/page-libs.js` | The list of shared `lib/` files the page loads with `<script>` tags (in both versions) |
| `lib/reader-link.js` | The connection to Serial Reader: its address, the *Open in Serial Reader* link, and the preview handoff (window messages carrying the novel's download copy) |
| `lib/web-headers.js` | The web version's security headers, written once for every host |
| `lib/check.js` | Runs the standard's validator on those files and puts problems into plain words |
| `lib/desk-copy.js` | *A copy of everything*: the whole desk in one ZIP, and bringing one back without overwriting |
| `lib/examples.js` | What the start screens show of each example, read from its files |
| `lib/publish.js` | Check, then write the export folder and remember what was released |
| `lib/store.js` | Reads and writes the workspace, including the desk's own records (`desk/` folders: History, undo for *replace all*), which are never published |
| `lib/history.js` | History: when to keep a version of a chapter, and how many |
| `lib/ebook.js` | Download as e-book: which chapters go in, their pictures cleaned, and the EPUB file (made by the standard's `lib/vendor/epub.js`) |
| `lib/host-admin.js` | Readers & money: the author's API of your own host (sales, supporters, comments, links, reported numbers), and the author's moves there |
| `lib/import.js`, `lib/import-split.js`, `lib/inflate.js` | Import a manuscript: each format read into Serial Markdown, the ways to split it into chapters (also used by the page), and a small DEFLATE and ZIP reader for `.docx` and `.epub` with limits against zip bombs |
| `lib/glossary.js` | The glossary: cleaning what the page sends, what's published when (spoiler-safe), finding names in the chapters |
| `lib/plan.js` | The Schedule tab's sums: pace, the buffer, the next free slot, and the month calendar |
| `lib/cover.js` | The cover maker: styles, palettes, fitting the title with an estimate of each letter's width, and the description |
| `lib/fees.js` | What card fees leave of a small price (typical fees per currency, or the host's own), for the price editors' warning |
| `lib/journal.js` | The writing journal: words written each day, the daily goal and streaks (the counting rule is at the top) |
| `lib/keys.js` | Makes, stores and restores the secret seal, always outside the workspace |
| `lib/images.js` | Removes hidden details (camera, dates, GPS location, file paths) from pictures, without re-compressing them |
| `lib/zip.js`, `lib/bundle.js` | The download copy (ZIP), checking it like a reader app, and its magnet link |
| `lib/browser/account.js`, `lib/sign-in.js` | The author's account: signing in, saving the desk, putting novels online, reading the numbers; and the file that says who this app is |
| `lib/desk-sync.js` | A desk as a list of files, and putting two changed copies together without losing a word |
| `lib/releases.js` | Every planned release, built and sealed ahead of time, for the account to show on its day |
| `lib/keyring.js` | Making a seal, by itself the first time something is published |
| `lib/insights.js` | The sums behind *Numbers*: periods, where readers stop, their hours on your clock |
| `lib/rights.js`, `lib/proof.js` | The guide for a copied story and its letters; the dated proof file |
| `lib/pages.js` | The public web pages of a novel and an author |
| `lib/vendor/` | Reference code copied unchanged from the standard's repo |
| `lib/browser/` | The web version: small stand-ins for Node's built-ins (`shims.js`), storage and seal in the browser (`env.js`), start-up (`boot.js`) |
| `public/` | The app you see: `start.js` (front page or app), `welcome.js` (the front page), `home.js` (My novels, starting a novel), `look.js` (covers and their colours), `icons.js` (the icon set), `app.js` (helpers, novels, You), `account.js` (signing in, the seal, the six words), `publish.js` (the Publish page), `guide.js` (the steps, Help and *Someone copied my story*), `insights.js` (Numbers), `editor.js` (the chapter editor), `find.js` (find and replace in the whole novel), `history.js` (a chapter's History), `goals.js` (*Your writing*: goal, streaks and the words-per-day chart), `readers.js` (*Readers & money*: your own host), `ebook.js` (*Download as e-book*), `import.js` (*Import a manuscript*), `cover.js` (*Make a cover*), `plan.js` (the *Schedule* tab), `glossary.js` (the *Glossary* tab) |
| `bin/export.js` | Publish from the command line (`npm run publish-due`) |
| `bin/build-web.js`, `bin/serve-web.js` | Make the web version (`dist-web/`), and serve it with the right headers (locally or in Docker) |
| `vercel.json`, `netlify.toml`, `Dockerfile`, `.github/workflows/pages.yml` | Hosting the web version (see [Host it anywhere](#host-it-anywhere)) |

The full format check uses the validator from the standard's repo, found next to this folder (`../Web novel`, or set `OPEN_SERIAL_SPEC`). That validator needs two packages the standard's repo already has installed, so this app borrows them instead of adding its own. Without it, the app runs the basic rules only and says so.

## Tests

```
npm test
```

160 tests: ids, money, ZIP, seals, scheduling at many times, revisions, archives, the profile list, plain-word problems, the download copy (including tampering), identical signatures to the standard's tool, removing hidden details from JPEG, PNG, WebP, GIF and SVG pictures (with GPS locations), hiding the time zone, licences and rights contacts, every example passing the standard's validator, and the web version: its stand-ins match Node exactly, and its engine, run with nothing but what a browser has, publishes byte-for-byte the same files as the computer version (sealed with the browser's own signing). Also the editor's helpers: tidy punctuation on tricky cases (quotes next to style markers, escapes, pictures, web addresses, feet and inches) and on every example chapter without changing how any of them reads, bold/italic/underline on and off, and find and replace (in one chapter and across a whole novel, with Undo that never overwrites later writing), and History (a version every five minutes of writing and before big changes, the newest kept, published versions marked, comparing word by word), and the writing journal (growth per chapter per day, cuts never negative, replacing and restoring not counted, streaks that survive an unfinished today, goals). And your own host: its addresses in the story file (also for a free novel in a sub-folder), locked chapters and their cleaned pictures only in the private folder (which may never sit inside the export, and is emptied when the host is removed), reported numbers, the same public and private files from the web version, and a story file the standard's validator accepts. And Readers & money against a pretend host: the admin key kept by the platform and never sent back to the page, money counted by the author's own days and time zone, supporters by level, leak warnings first, answers and moderation sent to the right addresses (and ids that can't reach any other), *Use these numbers* ending up in the story file, and plain words for a wrong key, a host that can't be reached and a novel it doesn't have. And the e-book: only what readers see (or everything, marked), in story order, with the cover, notes and pictures without hidden details, the same bytes every time and from the web version. And the glossary: the worked example lists six terms and keeps the Guild back until chapter 5 is out (nothing about it in any public file), related links only to listed terms, the article and picture published (and cleaned) and in the bundle, the spec's validator accepts it, the page can't invent ids, bad kinds, chapters or pictures, unfinished terms wait with a reason, and names are found case-aware, with either apostrophe, and in scripts without spaces. And the schedule: a weekly novel's pace, buffer, next slot and suggestion, that a usual weekday is kept, that a 300-word draft isn't counted as ready, the month calendar in three time zones with weeks starting on Monday or Sunday, and that the page's copy gives the same answers. And covers: every style and palette draws a well-formed SVG with nothing that runs or loads, the same every time and from the page's copy, long titles and titles in Arabic, Devanagari, Thai, Japanese and Cyrillic stay inside the cover with nothing dropped (spacing only where the script allows it, right-to-left titles on the right, a hyphen where a word is broken), words and colours can't break out of the file, and a made cover is published and becomes the e-book's cover. And small prices: what typical card fees and a host's own fees (its platform and payment parts, its smallest payment) leave of a price in dollars, euros, pounds, rupees, yen, rupiah and pesos, and the desk falling back to typical fees whenever the host can't be asked. And importing: the DEFLATE reader matches Node's on random data and stops a 40 MB zip bomb, ZIP paths out of the archive are ignored, Word files (styles, headings, runs, tables of contents, deleted text, pictures), e-books (spine order, scripts and styles dropped) and text files (Windows and UTF-16 encodings, chapter lines but not sentences that start with a number) come through as written, saved chapters are drafts with an *import* version in History and nothing in the journal, and the web version reads the same files the same way. And hosting: every host's file carries the same headers, the built folder works under any path, the small server sends the headers at the root and under a sub-folder, and the Serial Reader handoff (blocked windows, messages from the wrong window or site, a reader that fails or never answers, and a preview copy that never holds drafts or early-access chapters).

## Testing with a reader app

Publish any workspace from the command line, at any moment you choose (handy for testing scheduled chapters):

```
node bin/export.js --workspace examples/library/arthur-conan-doyle --out ../test-export --now 2026-11-29T12:00:00Z
```

Use a copy of an example if you don't want its publishing memory (revisions, archives) saved into it. The output has one folder per web address, named after the host (for example `adventures-of-sherlock-holmes.example/`), holding plain Open Serial files. Check it with `node tools/validate.js <folder>` from the standard's repo. For the reader app's development server, map each host name in its `dev-sites.json` to the matching folder.

For a quick look without uploading anything, use **Preview in Serial Reader** instead (see above). To point the app at a reader app on your computer, start it with `READER_APP_URL=http://localhost:<port>/ npm start`.

## Notes for app makers

What building this taught us about the standard, and tips for building your own: [docs/building-notes.md](docs/building-notes.md).

## License

[Apache License 2.0](LICENSE). Free to use, change and share for anything. The example stories in `examples/library` are public domain; *The Cartographer's Fox* example is CC BY 4.0, as stated in its rights text.
