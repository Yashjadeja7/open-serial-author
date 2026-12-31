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

The front page asks for your story's name and drops you on its first page. Further down it lets you look around an example author's desk: *The Cartographer's Fox*, written for this app with early access, prices and news, and five public-domain classics.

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

Everything saves by itself as you type.

| | What it does |
|---|---|
| **Find and replace** | In a chapter (Ctrl+F) or in the whole novel (*More*), with every match shown first and an Undo |
| **Focus mode** | Only the words. *Typewriter* keeps the line you're writing in the middle |
| **History** | Earlier versions of every chapter, kept by themselves. Compare one with today's text, and bring it back |
| **Tidy punctuation** | Curly quotes, dashes and ellipses. It shows each change before making it |
| **Import a manuscript** | Word, e-book, plain text, Markdown or a web page, split into chapters you can check first. The file never leaves your device |
| **Schedule** | A calendar of what's out and what's planned, and how long your finished chapters will last |
| **Glossary** | Characters, places and words for readers. A term appears only once its chapter is out, so it can't spoil anything |
| **Make a cover** | Designs drawn from your title and pen name |
| **Goals** | Words per day, streaks, and a target for a chapter if you want one |
| **Download as e-book** | An EPUB of what's out, or of everything for your editor |

### Drawing a comic

For comics that scroll, like a webtoon, and for comics with pages, like a manga. Press **Comic** when you name your story (or change *How is it read?* under *About the story*). Then a chapter is pictures instead of a page to type on. The first empty chapter asks how people read it: scrolling down, or turning pages, from left to right or from right to left.

1. **Drop in all its pictures at once,** or one CBZ or ZIP file. They're sorted by file name, with 2 before 10. In a comic that scrolls, a long drawing is cut into slices by the desk, in a calm place where it can, and readers never see the cuts.
2. **Put them in order** by dragging. On a phone, hold a picture for a moment first. Pressing one shows buttons to move it, write its words or take it out.
3. **Write what's said**, one line for each thing: `Pim: Sorry!` The words are for readers who can't see the pictures, for search and for translation. You can publish without them, and the desk says how many are missing.

**With pages,** the ones that face each other on a wide screen are joined. The first one is a cover and stands alone, and a drawing over two pages is one wide picture. Press a page to say that it stands alone, or starts a pair.

Good to know:

- The format is still a [draft](https://github.com/Yashjadeja7/open-serial/blob/main/spec/drafts.md#d10-comics). Serial Reader shows both kinds. An older app shows the same chapter as a text with pictures.
- Pictures up to 4096 pixels and 2 MB are published as you made them, without their hidden details. Longer, wider or heavier ones are cut and saved again, at most 1600 pixels wide. Pages are never cut, only made smaller.
- Pictures you replaced or took out still take up room. *More options* in the novel's details says how many there are, and takes them out.
- A CBZ that says it's a manga sets the direction by itself. CBR files don't open here: save them as CBZ first.
- Comics are big. The web version keeps every picture in your browser, so keep a backup of a long one.
- A picture you take out stays with your work, so *History* can bring it back.

### The screens

| Screen | What it's for |
|---|---|
| **My novels** | *Keep writing* goes back to the last line you wrote. The steps from first chapter to first reader |
| A novel | Chapters, About the story, Schedule, Numbers, Glossary, Earnings. A tab shows up once there's something for it to do |
| A chapter | The page and the words. Everything else is a tap away |
| **Publish** | What goes out and what stays private, checked by itself |
| **Help** | How it works, your rights, the seal, who to turn to, and *Someone copied my story* |
| **You** | Your account, your name and page, your seal, and a copy of everything as one ZIP |

### After publishing

- **Every free chapter is an ordinary web page.** Readers need no app, and search engines can find it. Chapters for adults only, or still locked, get no such page.
- **Preview in Serial Reader** shows a novel exactly as readers will get it, before anything is uploaded. Drafts and locked chapters are never in it. How the two apps work together: [connected apps](https://github.com/Yashjadeja7/open-serial/blob/main/docs/connected-apps.md).
- **Show it in Discover** puts a novel in the list every copy of Serial Reader shows. Only its web address is sent.
- **Let people follow it from Mastodon** gives a novel an account there that posts its new chapters. It's off until you switch it on, and only shown if the desk has a bridge (`BRIDGE_URL`).
- **Numbers** answers four questions: how many chapters were opened, where readers stop, when they read, and which of your links brought them. These are openings, not people: no cookies, no names, and a number under 10 shows as "under 10".

### Your own host: sales and comments

The standard comes with a small reference host ([`host/`](https://github.com/Yashjadeja7/open-serial/tree/main/host)) that sells locked chapters and memberships and runs comments. Give its address under **Readers & money** on a novel. From then on each publish writes the host's addresses into the story file and puts your locked chapters in a separate folder for it (`workspace/private/<site>/`, or a second ZIP in the web version). **Never upload that folder with your public files.**

With the host's **admin key** the same tab shows your sales, supporters, comments and personal links. The key is kept next to your seal, or in the browser's storage in the web version, and is only ever sent to your host. The reference host takes test payments only, until a real payment service is finished there.

## The web version

The [web version](https://writing-desk-iota.vercel.app/) is the same app running entirely in your browser. Without an account your work is saved **in that browser only**: download a copy now and then (*You → A copy of everything*). The full Open Serial check needs the computer version. The web version runs the basic checks.

To try it on your computer: `npm run web`, then open http://localhost:5190/.

## Accounts

The desk signs in to any Open Serial account service. The reference one is [`provider/`](https://github.com/Yashjadeja7/open-serial/tree/main/provider) in the open-serial repository, which you can run yourself. Set `ACCOUNTS_URL` when you build, and make sure the build knows its own address (`APP_URL`; Vercel and Netlify tell it by themselves). There is nothing to register and no secret to keep. Without it, the desk never mentions accounts.

What an account gives an author:

- **The whole desk on every device**, drafts and History included. It's saved in the browser first and sent a few seconds later, so a lost connection never stops you. If two devices changed the same sentence, both versions are kept in History.
- **One-press publishing** at an address like `accounts.example/@your-name/your-novel/`.
- **Chapters that come out by themselves.** Each planned release is sealed on your device, and the service answers "not found" for it until its day.
- **Numbers.**

The seal goes into the account only if you lock it with six words, which are made and used in your browser and never sent. The service can read your drafts, as any online editor can. If you'd rather nobody could, use the version on your computer.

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
| `BRIDGE_URL` | The same places | A [bridge to Mastodon](https://github.com/Yashjadeja7/open-serial/blob/main/bridge/README.md), for *Let people follow it from Mastodon*. Without it, the switch isn't shown. In `config.json` it is `bridgeUrl` |
| `config.json` | `dist-web/config.json`, after building or uploading | Holds `readerAppUrl`, read each time the app starts. Edit it on your host to change the reader app without rebuilding |
| `PORT`, `HOST`, `WEB_BASE` | `bin/serve-web.js` and Docker | Where the small server listens (default `127.0.0.1:5190`; `0.0.0.0:8080` in Docker) and the sub-folder it serves under (default `/`). `READER_APP_URL` set here replaces the one in `config.json` |

**Where the work is kept.** The host of the web version only serves the app's files; no chapter ever reaches it. Work is in each writer's browser, and in their account if they have one. To keep your work in a folder of your own, use the computer version (`npm start`), which only listens on your own computer and is not meant to be hosted.

## Where things are kept

| What | Where | Upload it? |
|---|---|---|
| Your work | `workspace/` in this folder | No |
| The files to upload | `workspace/export/`, one folder per web address | **Yes**, only this |
| Locked chapters for your own host | `workspace/private/` | **Only to your host**, as its private folder |
| Your secret seal, and your host's admin key | `.open-serial-author/keys/` in your home folder | **Never**. Keep the backup file safe |

You can change these with `AUTHOR_WORKSPACE` and `AUTHOR_KEYS`, and the port with `PORT`.

An ordinary website can't bring out a chapter on its own: somebody has to publish again when the time comes. Let your computer's task scheduler run `npm run publish-due` and upload the result, or use an account.

## What it does for you

- **Ids, numbers, dates, fingerprints, word counts and totals**, and a new revision when you edit a published chapter.
- **Nothing leaks early.** Chapters due later aren't in the files at all, and locked chapters never have their text there.
- **Long novels stay quick.** Past 200 chapters the oldest move into archive files that don't change again. With 2,000 chapters, publishing one change takes about a second on a slow phone.
- **The seal**, in the same format as the standard's own tool, and a **download copy** of the free parts that can be checked offline.
- **Privacy.** Pictures lose their hidden details (camera, dates, the place). Your time zone can be hidden.
- **Prices** are typed as normal money. A price that card fees would eat gets a warning with what you'd really receive.
- **Every check** of the standard runs before anything is written, with problems in plain words and a *Fix this* link.

## How it is made

Plain HTML, CSS and JavaScript, and a small Node server that only listens on this computer. No packages.

**The author's work and the published files are two different things, and one function turns the first into the second**: `build(workspace, now)`. It never touches the disk, and the same work at the same time always gives the same bytes. So scheduling, revisions and seals can be tested without a browser, and a deleted chapter can't linger.

| Part | What it does |
|---|---|
| `public/` | The screens. They only talk to `lib/api.js` |
| `lib/api.js` | Every request the screens make, answered the same way on the computer (`server.js`) and in the browser (`lib/browser/`) |
| `lib/build.js`, `lib/pages.js` | The public files and web pages. `lib/texts.js` reads each text once and remembers its facts |
| `lib/check.js`, `lib/publish.js` | Check, write, and remember what readers already have |
| `lib/strip.js`, `lib/picture-size.js`, `public/comic.js` | Comics: a chapter's text read as pictures and their words, where to cut a long drawing, and the screen to arrange them |
| `lib/releases.js` | Every planned release, built and sealed ahead of time |
| `lib/browser/` | The web version: storage, seal, account, and small stand-ins for what Node has and a browser doesn't |
| `lib/desk-sync.js` | A desk as a list of files, and putting two changed copies together without losing a word |
| `lib/keys.js`, `lib/keyring.js` | The seal, always outside the workspace |
| `lib/vendor/` | Reference code copied unchanged from the standard |
| `lib/web-headers.js` | The security headers, written once for every host. A test checks that all copies match |

Every other file in `lib/` is one feature, and says at its top what it does. The full check uses the validator from the standard's repository next to this folder (`../Web novel`, or set `OPEN_SERIAL_SPEC`). Without it the app runs the basic rules and says so.

### If you build a writing tool yourself

The traps we fell into, so you don't have to:

- Keep a small **memory of what readers already have**: each chapter's last fingerprint, which chapters went into which archive, the last `updated`. Everything else can be worked out again.
- **`updated` must always rise**, also when somebody publishes twice in a second or their clock was set back.
- **Never re-seal unchanged bytes.** Keep the last seal, or every publish looks like a change.
- **A picture's hidden details** can go without decoding it: every format is a list of labelled blocks. Removing EXIF also removes "this photo is sideways".
- **A torrent or IPFS link to the download copy can't be inside the novel file**, because the novel file is inside the copy.
- **Two tabs are two devices.** Merge chapters by paragraph against the last version both had, and never pick a winner.
- **Don't use a service worker to answer the app's own requests.** Some browsers and private windows don't have them.
- **Say "seal", never "key" or "signature"**, and don't say it proves who wrote the story. It shows that new chapters come from the same person as the earlier ones.

## Tests

```
npm test
```

Among other things they check that the seal is identical to the standard's own tool, that no planned or locked text is in any public file at any moment, that the web version publishes byte for byte the same files as the computer version, and that every example passes the standard's validator.

To see a workspace as of any moment:

```
node bin/export.js --workspace examples/library/arthur-conan-doyle --out ../test-export --now 2026-11-29T12:00:00Z
```

Use a copy of an example, because publishing remembers what was released. To point the desk at a reader app on your computer, start it with `READER_APP_URL=http://localhost:<port>/ npm start`.

## License

[Apache License 2.0](LICENSE). Free to use, change and share for anything. The example stories in `examples/library` are public domain; *The Cartographer's Fox* example is CC BY 4.0, as stated in its rights text.
