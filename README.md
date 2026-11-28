# Open Serial writing desk

An app for authors who want to publish a web novel as **files they own**. Write your chapters, choose when each one comes out, and press **Publish**: the app makes a folder you upload to any website. Readers then follow your story in any Open Serial reader app.

It is also the first real author app for the [Open Serial](https://github.com/Yashjadeja7/open-serial) standard, built to test the standard in practice. It uses every author feature the standard has (see "What it does" below).

No accounts, no packages to install, nothing goes online by itself. Your work stays on your computer until you upload it.

> Runs on your own computer (`npm start`). Example novels it published are live on the [Open Serial website](https://yashjadeja7.github.io/open-serial/#try).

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
| [**open-serial-reader**](https://github.com/Yashjadeja7/open-serial-reader) | A reader web app: [try it live](https://yashjadeja7.github.io/open-serial-reader/) |
| [**open-serial-author**](https://github.com/Yashjadeja7/open-serial-author) *(this repo)* | An author app ("writing desk") that publishes novels as files you own |

## Start it

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm start
```

Then open **http://localhost:5180** in your web browser.

The first screen lets you start writing, or open one of the examples:

| Example | What it shows |
|---|---|
| Rhea Castell, *The Cartographer's Fox* | A new story written for this app: free and early-access chapters, prices, memberships, a side story, news, a picture, a chapter scheduled for later and a draft |
| Jane Austen | One author, two novels: one finished, one still coming out |
| Arthur Conan Doyle | Stories released weekly; older ones moved to an archive file automatically |
| Lewis Carroll | Two books in a series, linked as book and sequel |
| Mary Shelley | Letters, content warnings and news |
| Rabindranath Tagore | Poems with line breaks inside verses |

The classics are public domain. They hold only the opening of each chapter, and their profiles say they are example data.

## Using it

1. **My profile**: your name and a few lines about you. Then **make your seal** (it proves to readers that the story really comes from you) and **save the backup file** somewhere safe and private.
2. **My novels → Start a novel**: give it a title. Under *About the story* add a blurb, cover, age rating and content warnings.
3. **New chapter**: write on the left, see how readers will see it on the right. Under *When can readers read it?* choose *Not yet*, *Now* or *Later*. Under *Who can read it?* choose free, or early access with a price.
4. **Publish**: the app checks everything and makes the folder. If something needs fixing, it says so in plain words with a *Fix this* link.
5. **Upload** the folder for each web address to your web host.

Everything saves by itself as you type.

## Where things are kept

| What | Where | Upload it? |
|---|---|---|
| Your work (chapters, settings) | `workspace/` in this folder | No |
| The files to upload | `workspace/export/`, one folder per web address | **Yes**, only this |
| Your secret seal | `.open-serial-author/keys/` in your home folder | **Never**. Keep the backup file safe |

You can change these with `AUTHOR_WORKSPACE` and `AUTHOR_KEYS`, and the port with `PORT`.

## Chapters that come out later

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
- **Every check** of the standard's validator runs before anything is written, with problems explained in plain words.

Selling is set up as forms (memberships, passes, wait-for-free, bundles, the whole book, tips, sale prices, coins). Prices are typed as normal money and stored in the smallest unit, as the standard asks. **Taking real payments is not built yet**: that needs a payment host, which comes later.

## How it is made

Plain HTML, CSS and JavaScript, and a small Node server (`server.js`) that only listens on this computer. No packages.

| Part | What it does |
|---|---|
| `lib/build.js` | Turns the workspace into the public files (all the chores above). Pure: same input and time, same files |
| `lib/check.js` | Runs the standard's validator on those files and puts problems into plain words |
| `lib/publish.js` | Check, then write the export folder and remember what was released |
| `lib/store.js` | Reads and writes the workspace |
| `lib/keys.js` | Makes, stores and restores the secret seal, always outside the workspace |
| `lib/zip.js`, `lib/bundle.js` | The download copy (ZIP), checking it like a reader app, and its magnet link |
| `lib/vendor/` | Reference code copied unchanged from the standard's repo |
| `public/` | The app you see |
| `bin/export.js` | Publish from the command line (`npm run publish-due`) |

The full format check uses the validator from the standard's repo, found next to this folder (`../Web novel`, or set `OPEN_SERIAL_SPEC`). That validator needs two packages the standard's repo already has installed, so this app borrows them instead of adding its own. Without it, the app runs the basic rules only and says so.

## Tests

```
npm test
```

23 tests: ids, money, ZIP, seals, scheduling at many times, revisions, archives, the profile list, plain-word problems, the download copy (including tampering), identical signatures to the standard's tool, and every example passing the standard's validator.

## Testing with a reader app

Publish any workspace from the command line, at any moment you choose (handy for testing scheduled chapters):

```
node bin/export.js --workspace examples/library/arthur-conan-doyle --out ../test-export --now 2026-11-29T12:00:00Z
```

Use a copy of an example if you don't want its publishing memory (revisions, archives) saved into it. The output has one folder per web address, named after the host (for example `adventures-of-sherlock-holmes.example/`), holding plain Open Serial files. Check it with `node tools/validate.js <folder>` from the standard's repo. For the reader app's development server, map each host name in its `dev-sites.json` to the matching folder.

## Notes for app makers

What building this taught us about the standard, and tips for building your own: [docs/building-notes.md](docs/building-notes.md).

## Licence

The code is licensed under the Apache License 2.0. The example stories in `examples/library` are public domain; *The Cartographer's Fox* example is CC BY 4.0, as stated in its rights text.

## License

[Apache License 2.0](LICENSE). Free to use, change and share for anything.
