'use strict';
// Hand-holding: the steps from an idea to readers (on Home), the help page (#/help), and what to do when
// someone copies a story (#/help/copied). What is done is worked out from the desk itself, never ticked by hand.
/* global h, fill, api, fail, toast, icon, ws, isWeb, route, account, signedIn, field, coverOf, ReaderLink, Rights, pref, setPref, publishFromHere, wordsSheet, saveSealFile, downloadFile, copyText,
   openCover, fmtDate, $app */

// ---------- the steps ----------

const canGoOnline = () => account().available;
const isOnline = (slug) => Boolean(ws.online.online && (ws.online.novels || []).includes(slug));
const novelPageUrl = (slug) => (isOnline(slug) ? `${ws.online.address}${slug}/` : null);
// The novel file where readers' apps find it: in the account, or on the author's own website. null: nowhere yet.
const liveLink = (slug, address) => ReaderLink.liveNovelLink(novelPageUrl(slug) || address);

// Each: { done, title, why, go: [label, address or function] }
function stepsFor(n) {
  const out = n.counts.scheduled + n.counts.ready + n.counts.released > 0;
  const online = canGoOnline() ? isOnline(n.slug) : n.counts.released > 0;
  const page = novelPageUrl(n.slug);
  return [
    { id: 'write', done: n.written, title: n.comic ? 'Add your first chapter' : 'Write your first chapter', why: n.comic ? 'Drop in its pictures. Nobody sees them until you say so.' : 'Nobody sees it until you say so.', go: ['Open chapter 1', n.first ? `#/novel/${n.slug}/entry/${n.first}` : `#/novel/${n.slug}`] },
    { id: 'tell', done: n.told && Boolean(n.rating), title: 'Say what it’s about', why: 'Two or three sentences, and who it’s for. It’s the first thing readers see.', go: ['Write the blurb', `#/novel/${n.slug}/details`] },
    { id: 'cover', done: Boolean(n.cover) || online, title: 'Give it a cover', why: 'Use your own picture, or keep the one drawn from your title.', go: ['Choose a cover', async () => { const { project } = await api('GET', `api/novels/${n.slug}`); openCover(project, n.slug); }] },
    { id: 'publish', done: online, title: out ? 'Put it online' : 'Publish chapter 1', why: canGoOnline() ? 'You get a web address of your own, and a link to send to people.' : 'The desk makes the files; you upload them to your website.', go: out || !n.first ? ['Publish', '#/publish'] : ['Open chapter 1', `#/novel/${n.slug}/entry/${n.first}`] },
    canGoOnline() && !signedIn() ? null : { id: 'seal', done: ws.key.has && !ws.key.example && ws.key.backedUp, title: signedIn() ? 'Keep your six words' : 'Keep a copy of your seal', why: signedIn() ? 'They let you publish from any device, and nobody else can.' : 'It shows readers’ apps that later chapters come from you too.', go: [signedIn() ? 'Show them' : 'Set it up', () => (signedIn() && ws.key.present ? wordsSheet() : (location.hash = '#/profile'))], wait: !online },
    page ? { id: 'share', done: pref(`shared.${n.slug}`, false), title: 'Tell someone', why: 'They can read it in their browser. No app, no sign-up.', go: ['Copy the link', async () => { await copyText(page, 'Link copied. Send it to someone!'); setPref(`shared.${n.slug}`, true); route(); }] } : null,
  ].filter(Boolean);
}
function guidePanel() {
  const n = ws.novels[0];
  if (!n || ws.key.example || pref('guide.hidden', false)) return null;
  const steps = stepsFor(n);
  const next = steps.find((s) => !s.done && !s.wait) || steps.find((s) => !s.done);
  if (!next) return null;
  const act = ([, to]) => (typeof to === 'function' ? { onclick: () => Promise.resolve(to()).catch(fail) } : { onclick: () => { location.hash = to; } });
  return h('section', { class: 'guide', 'aria-labelledby': 'guide-title' },
    h('div', { class: 'guide-head' }, h('h2', { id: 'guide-title' }, `Getting “${n.title}” to readers`), h('span', { class: 'small muted' }, `${steps.filter((s) => s.done).length} of ${steps.length} done`)),
    h('ol', { class: 'steps' }, steps.map((s) => h('li', { class: s === next ? 'now' : s.done ? 'done' : '', 'aria-current': s === next ? 'step' : null },
      h('span', { class: 'mark', 'aria-hidden': 'true' }, s.done ? icon('check') : null),
      h('div', {}, h('strong', {}, s.title, s.done ? h('span', { class: 'sr-only' }, ' (done)') : null), s === next ? h('p', {}, s.why) : null),
      s === next ? h('button', { type: 'button', ...act(s.go) }, s.go[0]) : null))),
    h('p', { class: 'small guide-foot' }, h('a', { href: '#/help' }, 'How all of this works'), h('button', { type: 'button', class: 'link-button', onclick: (e) => { setPref('guide.hidden', true); e.target.closest('.guide').remove(); toast('Hidden. You can bring the steps back from Help.'); } }, 'Hide the steps')));
}

// ---------- help ----------

function helpPage(part) {
  if (part === 'copied') return copiedPage();
  const web = isWeb();
  const online = canGoOnline();
  const service = online ? account().service : '';
  const section = (id, title, ...body) => h('section', { id: `help-${id}` }, h('h2', {}, title), ...body);
  const p = (...t) => h('p', {}, ...t);
  const list = (...items) => h('ul', {}, items.map((t) => h('li', {}, t)));
  const topics = [['how', 'How it works'], ['where', 'Where your work is'], ['copyright', 'Who owns your story'], ['seal', 'Your seal'], ['who', 'Who to turn to'], ['numbers', 'Who’s reading'], ['money', 'Getting paid'], ['words', 'Words used here']];
  fill($app, h('div', { class: 'narrow help' },
    h('h1', {}, 'Help'),
    h('nav', { class: 'help-nav', 'aria-label': 'On this page' }, topics.map(([id, t]) => h('button', { type: 'button', class: 'chip-button', onclick: () => document.getElementById(`help-${id}`).scrollIntoView({ behavior: 'smooth' }) }, t)), h('a', { class: 'chip-button', href: '#/help/copied' }, 'Someone copied my story')),
    section('how', 'How it works',
      h('ol', { class: 'plain-steps' },
        h('li', {}, h('strong', {}, 'You write.'), ' Chapter by chapter, here. Drafts are yours alone.'),
        h('li', {}, h('strong', {}, 'You publish.'), online ? ` One button puts your novel at your own address, like ${service}/@your-name. Give later chapters a day, and they come out by themselves.` : ' The desk makes the files, and you upload them to your website. Later chapters go out on the day you choose, when you upload again.'),
        h('li', {}, h('strong', {}, 'Anyone reads.'), ' In their browser, or in a reading app like ', h('a', { href: ReaderLink.readerAppUrl(ws.readerApp), target: '_blank', rel: 'noopener' }, 'Serial Reader'), '. They can follow your novel and get told about new chapters.')),
      p('Your novel is a handful of ordinary files, in a format anyone may use: Open Serial. That’s why you can move it to another website later and keep your readers.'),
      pref('guide.hidden', false) ? h('button', { type: 'button', class: 'plain', onclick: () => { setPref('guide.hidden', false); location.hash = '#/'; } }, 'Show me the steps again') : null),
    section('where', 'Where your work is',
      signedIn() ? p('In your account at ', service, ', drafts included, and in this browser. Sign in anywhere and your desk is there. If you lose the connection, keep writing: it’s saved here and sent later.')
        : online ? p('In this browser, until you sign in. After that it’s in your account too, and opens on any device. ', h('a', { href: '#/profile' }, 'Make an account'), '.')
          : web ? p('In this browser only. If it forgets its data, or you change devices, your desk doesn’t come along by itself. Keep a copy: ', h('a', { href: '#/profile' }, 'You'), ', A copy of everything.') : p(`In a folder on your computer: ${ws.dir}. Nothing goes online until you upload it.`),
      p('Older versions of every chapter are kept too. Open a chapter and press the clock (History).'),
      p('Deleted something? Chapters and novels can be put back for 30 days.')),
    section('copyright', 'Who owns your story',
      p(h('strong', {}, 'You do, from the moment you write it down.'), ' You don’t have to register it, publish it or add a ©. Most countries agreed to this long ago.'),
      p('You own the words, not the idea. Anyone may write their own story about a mapmaker and a fox. They may not copy, translate, adapt or sell yours without asking you.'),
      p('Publishing from this desk changes none of that. Under ', h('strong', {}, 'About the story, Your rights'), ' you say what others may do. It starts at “ask me first”.'),
      h('details', {}, h('summary', {}, 'Should I register it?'),
        p('You never have to. It helps if there’s a fight.'),
        list('India: ₹500 for each work. A court accepts the register as first evidence, though it can be challenged.', 'United States: from $45, or $55 from 5 January 2027. Authors from any country can do it. Doing it before anyone copies you, or within three months of publishing, gives you more in a US court.', 'United Kingdom: there is no register. Keep your drafts.'),
        p('Free, and useful everywhere: before you publish, email the chapter to an editor or a friend. Now someone else holds a dated copy.')),
      h('details', {}, h('summary', {}, 'Save proof that I wrote it'),
        p('One file with your published chapters, every older draft the desk kept with its date, and your words per day. Keep it, or give it to a lawyer.'),
        h('div', { class: 'row' }, ws.novels.map((n) => h('button', { type: 'button', class: 'plain shrink', onclick: () => saveProof(n.slug) }, icon('download'), n.title)))),
      p(h('a', { href: '#/help/copied' }, 'Someone copied my story: what to do'))),
    section('seal', 'Your seal',
      p('Think of the wax seal on an old letter. Anyone can write a letter, but only you have your stamp. Someone who has had letters from you before can see that this one has the same stamp, and that nobody opened it on the way.'),
      p('Your seal is a secret code the desk made for you. Each time you publish, it stamps your story. Reading apps remember your stamp and check it every time after.'),
      h('div', { class: 'two' },
        h('div', {}, h('h3', {}, 'What it does'), list('Shows that a new chapter comes from the same person as the last one.', 'Shows if anyone changed your words, on the way or in a copy.', 'Stops someone who takes over your address from quietly posing as you.')),
        h('div', {}, h('h3', {}, 'What it doesn’t do'), list('Prove that you wrote the story. A thief can put their own seal on a copy.', 'Stop anyone from copying.', 'Give you copyright. You have that already, and no office gave you the seal.'))),
      p(online ? 'Your account keeps a locked copy that only your six words open. Lost the words and every device? Make a new seal on the You page. Your story is safe, but readers’ apps will tell people that the seal changed, so tell them yourself too.' : 'Keep a copy of it on the You page. If it’s lost, make a new one there. Your story is safe, but readers’ apps will tell people that the seal changed.')),
    section('who', 'Who to turn to',
      h('div', { class: 'who-table' }, [
        ['You', 'Own the story. Decide what others may do. Look after your drafts and your seal.', ''],
        ['This desk', 'Keeps your drafts with their dates, seals your files, writes the letter for you.', 'It can’t watch for copies or act as your lawyer.'],
        online ? [`Your account (${service})`, 'Keeps your desk and puts your novels online. Takes complaints about what’s on it.', 'It can’t open your locked seal, or decide who wrote something.'] : null,
        ['Reading apps', 'Check seals, show your rights, pass on reports from readers.', 'They can’t remove a copy from someone’s website.'],
        ['Clubs and Discover', 'Lists of novels. Their owners choose what’s on them.', 'They can take a copy off the list, not off the web.'],
        ['The website showing a copy', 'Holds the actual files. The only one who can really take a copy down.', ''],
        ['A court', 'Decides who wrote it, and can order removal and money.', 'It acts only when you bring a case.'],
        ['Open Serial', 'A set of rules for files, like the ones for e-mail. No staff, no office, no list of authors.', 'It never owns, registers or judges anything.'],
      ].filter(Boolean).map(([who, does, not]) => h('div', {}, h('strong', {}, who), h('p', {}, does, not ? h('span', { class: 'muted' }, ` ${not}`) : null))))),
    section('numbers', 'Who’s reading',
      online ? p('Once your novel is online, its page here has ', h('strong', {}, 'Numbers'), ': how often each chapter was opened, where readers stop, when they read, and which link brought them.')
        : p('If your website runs an Open Serial host, your novel’s page here has ', h('strong', {}, 'Numbers'), ': how often each chapter was opened, and where readers stop. A plain website can’t tell the desk; look in its own statistics.'),
      p('They count openings, not people. Nobody is followed, and you never see who read what. Very small numbers are held back, so they can’t give a single reader away.')),
    section('money', 'Getting paid',
      online ? p('Novels at your address here are free to read for now. You can add links to places where readers support you, on the You page.') : null,
      p('With a website of your own you can sell early chapters, memberships and tips through a payment host. That takes some setting up: ', h('a', { href: 'https://github.com/Yashjadeja7/open-serial/blob/main/docs/earning.md', target: '_blank', rel: 'noopener' }, 'how earning works', icon('external')), '.')),
    section('words', 'Words used here',
      h('dl', { class: 'words' }, [
        ['Draft', 'Only you can see it.'], ['Published', 'Readers can open it.'], ['Planned', 'It comes out by itself on its day.'],
        ['Side story', 'An extra that sits between chapters.'], ['News', 'A short message to your readers. Not a chapter.'],
        ['Early access', 'A chapter paying readers get first.'], ['Seal', 'Your stamp on what you publish.'],
        ['Club', 'A shared list of novels, run by a reader or a group.'], ['Discover', 'The public list in Serial Reader where anyone finds novels.'],
        ['Serial Reader', 'A free reading app in the browser. Others can exist: the format is open.'],
      ].map(([w, t]) => [h('dt', {}, w), h('dd', {}, t)])))));
  if (part) { const el = document.getElementById(`help-${part}`); if (el) el.scrollIntoView(); }
}

async function saveProof(slug) {
  try { const name = await downloadFile(`api/novels/${slug}/proof/full`, `${slug}-proof.zip`); toast(`Saved ${name}. It holds your drafts, so share it only with people you trust.`); } catch (e) { fail(e); }
}

// ---------- someone copied my story ----------

function copiedPage() {
  const novels = ws.novels;
  if (!novels.length) return fill($app, h('div', { class: 'narrow' }, h('h1', {}, 'Someone copied my story'), h('p', {}, 'There’s no story on this desk yet.')));
  const a = ws.author || {};
  const d = { links: [''] };
  let n = novels[0];
  const letter = h('textarea', { class: 'letter', rows: 18, readonly: true, 'aria-label': 'The letter' });
  const permission = h('div', {});
  const draw = () => { letter.value = Rights.letter({ ...d, title: n.title, author: a.name, address: novelPageUrl(n.slug) || (ReaderLink.liveNovelLink(n.address) ? n.address : ''), first: d.first, publicKey: ws.key.has && !ws.key.example ? ws.key.publicKey : '', profile: a.address }); };
  const box = (key, label, hint, attrs = {}) => field(label, h('input', { type: 'text', autocomplete: 'off', value: d[key] || '', oninput: (e) => { d[key] = e.target.value; draw(); }, ...attrs }), hint);
  const links = h('textarea', { rows: 3, placeholder: 'https://…', oninput: (e) => { d.links = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean); draw(); } });
  const load = async () => {
    const { project } = await api('GET', `api/novels/${n.slug}`);
    const first = project.entries.filter((e) => e.published && Date.parse(e.published) < Date.now()).map((e) => e.published).sort()[0];
    d.first = first ? new Date(first).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const lic = (project.novel.license || {}).id;
    const loose = /^CC/.test(lic || '') || (project.copies || {}).allowed;
    fill(permission, loose ? h('div', { class: 'notice warn' }, h('p', {}, h('strong', {}, 'Look at this first. '), lic && /^CC/.test(lic) ? `You let others use this story: “${Rights.LICENSES[lic].readers}” ` : 'You let readers pass on exact copies of the free chapters. ', 'A copy that follows those rules is allowed. Selling it, changing it, or putting another name on it may not be. Say in the letter which rule it breaks.')) : null);
    draw();
  };
  const pick = novels.length > 1 ? field('Which story?', h('select', { onchange: (e) => { n = novels.find((x) => x.slug === e.target.value); load().catch(fail); } }, novels.map((x) => h('option', { value: x.slug }, x.title)))) : null;
  const out = (url, text) => h('a', { href: url, target: '_blank', rel: 'noopener' }, text);
  const step = (title, ...body) => h('li', {}, h('h2', {}, title), ...body);
  const service = canGoOnline() ? account().service : null;
  // Who to write to, for the place the author picks.
  const places = [
    ['Any website', () => h('ol', {}, h('li', {}, 'Look at the bottom of its page for “Copyright” or “DMCA”, and write there.'), h('li', {}, 'No answer? Type the site’s name into ', out('https://lookup.icann.org', 'lookup.icann.org'), '. It shows the company that sold them the name, with an “abuse” address.'), h('li', {}, 'If anything you find says Cloudflare, use ', out('https://www.cloudflare.com/trust-hub/reporting-abuse/', 'Cloudflare’s form'), '. They pass it on and tell you who hosts the site.'), h('li', {}, 'Look the host up at ', out('https://dmca.copyright.gov/osp/', 'dmca.copyright.gov/osp'), ', which lists who takes these letters.'))],
    ['Discover, or a club, in Serial Reader', () => h('p', {}, 'Open the story there and choose “Is this a stolen copy?”. That takes it to the person who runs the list. They can take it off the list; to take it off the web, also write to the website itself.')],
    service ? [`An address starting with ${service}/@`, () => h('p', {}, 'Use ', out(`${account().page ? new URL('/report', account().page).href : `https://${service}/report`}`, 'the report page'), ' there.')] : null,
    ...Rights.CONTACTS.map((c) => [c.where, () => h('p', {}, 'Send the letter below with ', c.url ? out(c.url, 'their form') : null, c.url && c.email ? ', or to ' : null, c.email ? [c.url ? null : 'an e-mail to ', h('a', { href: `mailto:${c.email}` }, c.email)] : null, '.', c.check ? h('span', { class: 'muted' }, ' This address comes from a guide, so check their own site first.') : null)]),
  ].filter(Boolean);
  const contact = h('div', { role: 'status' });
  const showContact = (i) => fill(contact, i === '' ? null : places[Number(i)][1]());
  fill($app, h('div', { class: 'narrow help' },
    h('a', { class: 'back-link', href: '#/help' }, icon('back'), 'Help'),
    h('h1', {}, 'Someone copied my story'),
    h('p', { class: 'lead' }, 'You own it, so you can have copies taken down. The one to write to is whoever is showing the copy. There’s no fee, and you don’t need to have registered anything.'),
    pick, permission,
    h('ol', { class: 'copied-steps' },
      step('Save proof, before you say anything',
        h('ul', {}, h('li', {}, 'Take a screenshot of every page, with the web address and the date showing.'), h('li', {}, 'Save each page at ', out('https://web.archive.org/save', 'web.archive.org/save'), '. It keeps a dated copy.'), h('li', {}, 'Copy the link to each copied chapter, not only the front page.')),
        h('button', { type: 'button', class: 'plain', onclick: () => saveProof(n.slug) }, icon('download'), 'Save my drafts with their dates')),
      step('Ask, if it feels safe', h('p', {}, 'A fan may not know. “This is my story. Please take it down by Friday.” Skip this for pirate sites.')),
      step('Find who to write to',
        field('Where is the copy?', h('select', { onchange: (e) => showContact(e.target.value) }, h('option', { value: '' }, 'Choose…'), places.map(([name], i) => h('option', { value: i }, name)))), contact),
      step('Send the letter',
        h('p', { class: 'notice' }, h('strong', {}, 'Pen name? '), 'The letter needs a real name, address and phone number, and is often passed on to the copier. A lawyer, an agent or someone you trust can send it for you.'),
        field('Links to the copy, one per line', links),
        h('div', { class: 'row' }, box('what', 'What was copied?', null, { placeholder: 'chapters 1 to 14' }), box('email', 'Email to reach you', null, { type: 'email' })),
        box('why', 'What matches? One or two sentences', null, { placeholder: 'Chapter 1 is word for word the same, with the names changed.' }),
        letter,
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'shrink', onclick: () => copyText(letter.value, 'Letter copied. Fill in what’s in [brackets] before you send it.') }, 'Copy the letter')),
        h('p', { class: 'hint' }, 'Fill in your legal name, address, phone and signature yourself, after copying. This desk never asks for them or keeps them.')),
      step('Take it out of search', h('p', {}, 'Even if the site ignores you, readers won’t find it: ', out('https://support.google.com/legal/troubleshooter/1114905?hl=en', 'Google’s form'), ', ', out('https://www.bing.com/webmaster/contentremovalform/showcontentremovalform', 'Bing’s form'), '.')),
      step('Wait, and write down what happens',
        h('ul', {}, h('li', {}, h('strong', {}, 'It comes down. '), 'Done. Keep your proof.'), h('li', {}, h('strong', {}, 'They say it’s theirs. '), 'In the US the site can put it back after 10 to 14 working days, unless you’ve gone to court. Talk to a lawyer now, not on day 13.'), h('li', {}, h('strong', {}, 'Silence. '), 'Write once more, then to the company above them: the host, then whoever sold the name.')),
        h('p', {}, 'Only a court can decide who wrote it, or make someone pay. In India you can usually sue where you live.'))),
    h('p', { class: 'small muted' }, 'This is general help, not legal advice.')));
  load().catch(fail);
}
