'use strict';
// "Your writing" on the home page: today's words against the daily goal, streaks, and a chart of the
// words written each day for the last 30 days. How words are counted is in lib/journal.js.
/* global h, fill, api, fail, toast, plural, localDay, pageListeners */

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k !== null && k !== undefined) el.append(k);
  return el;
}
const dayDate = (day) => new Date(`${day}T12:00:00`);
const shortDay = (day) => dayDate(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const longDay = (day) => dayDate(day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const compact = (n) => (n >= 10000 ? `${Math.round(n / 1000)}K` : n.toLocaleString());

// A round step for about `parts` gridlines up to `max`: 1, 2, 2.5 or 5 times a power of ten.
function niceStep(max, parts = 3) {
  const raw = Math.max(1, max / parts);
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw);
}

// Columns of a number per day (oldest first: [{ day, value }]), an optional goal as a dashed reference
// line, a tooltip on hover and on keyboard focus (arrow keys move between days), and the same numbers as
// a table. opts: caption, column (the table's heading), full(n) and axis(n) to write a value, goal.
function dayChart(days, opts = {}) {
  const { goal = null, caption = 'Words written each day, last 30 days', column = 'Words' } = opts;
  const full = opts.full || ((n) => plural(n, 'word'));
  const axis = opts.axis || compact;
  const tip = h('div', { class: 'chart-tip', hidden: true, 'aria-hidden': 'true' });
  const live = h('div', { class: 'sr-only', 'aria-live': 'polite' });
  const holder = h('div', { class: 'chart-plot' });
  const figure = h('figure', { class: 'chart' },
    h('figcaption', { class: 'small muted' }, caption),
    holder, tip, live,
    h('details', { class: 'table-view' }, h('summary', { class: 'small' }, 'Show as a table'),
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Day'), h('th', { scope: 'col' }, column))),
        h('tbody', {}, [...days].reverse().map((d) => h('tr', {}, h('td', {}, longDay(d.day)), h('td', {}, opts.full ? full(d.value) : d.value.toLocaleString())))))));
  let active = -1;
  let bars = [];
  let geo = null;

  const describe = (d) => {
    const w = full(d.value);
    if (!goal) return w;
    return d.value >= goal ? `${w}, goal met` : `${w}, ${(goal - d.value).toLocaleString()} short of the goal`;
  };
  function show(i) {
    active = i;
    bars.forEach((b, k) => b.classList.toggle('active', k === i));
    if (i < 0 || !geo) { tip.hidden = true; return; }
    const d = days[i];
    fill(tip, h('strong', {}, full(d.value)), h('span', {}, longDay(d.day)),
      goal ? h('span', {}, d.value >= goal ? '✓ Goal met' : `${(goal - d.value).toLocaleString()} short of ${goal.toLocaleString()}`) : null);
    tip.hidden = false;
    const x = geo.x(i) + geo.barW / 2;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(Math.max(x, half + 2), geo.W - half - 2)}px`;
    tip.style.top = `${geo.y(d.value) + holder.offsetTop - 8}px`;
  }

  function draw() {
    const W = holder.clientWidth;
    if (!W) return;
    const left = 46;
    const right = 10;
    const top = 18;
    const plotH = 150;
    const H = top + plotH + 26;
    const n = days.length;
    const most = Math.max(...days.map((d) => d.value), goal ? goal * 1.15 : 0, opts.least || 100);
    const step = niceStep(most);
    const yMax = Math.ceil(most / step) * step;
    const slot = (W - left - right) / n;
    const barW = Math.min(24, Math.max(3, slot * 0.62));
    const x = (i) => left + i * slot + (slot - barW) / 2;
    const y = (v) => top + plotH - (v / yMax) * plotH;
    const base = top + plotH;
    geo = { W, x, y, barW };

    const grid = [];
    for (let v = 0; v <= yMax; v += step) {
      grid.push(svg('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: v === 0 ? 'baseline' : 'gridline' }));
      grid.push(svg('text', { x: left - 8, y: y(v), class: 'tick', 'text-anchor': 'end', 'dominant-baseline': 'middle' }, axis(v)));
    }
    bars = days.map((d, i) => {
      const h0 = base - y(d.value);
      if (d.value <= 0) return svg('g', {});
      const r = Math.min(4, barW / 2, h0);
      const x0 = x(i);
      const x1 = x0 + barW;
      const t = y(d.value);
      return svg('path', { class: 'bar', d: `M${x0},${base}V${t + r}Q${x0},${t} ${x0 + r},${t}H${x1 - r}Q${x1},${t} ${x1},${t + r}V${base}Z` });
    });
    const labels = days.map((d, i) => {
      if ((n - 1 - i) % 7 !== 0) return null;
      const last = i === n - 1;
      const cx = x(i) + barW / 2;
      return svg('text', { x: last ? Math.min(x(i) + barW, W - right) : cx, y: base + 18, class: `tick${last ? ' today' : ''}`, 'text-anchor': last ? 'end' : 'middle' }, last ? 'Today' : shortDay(d.day));
    });
    const goalLine = goal ? [
      svg('line', { x1: left, x2: W - right, y1: y(goal), y2: y(goal), class: 'goal-line' }),
      svg('text', { x: W - right, y: y(goal) - 6, class: 'goal-label', 'text-anchor': 'end' }, `Goal ${goal.toLocaleString()}`),
    ] : [];
    const hits = days.map((d, i) => {
      const r = svg('rect', { x: left + i * slot, y: top, width: slot, height: plotH, class: 'hit' });
      r.addEventListener('pointerenter', () => show(i));
      return r;
    });
    const chart = svg('svg', {
      width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'day-chart', tabindex: '0', role: 'group',
      'aria-label': `${caption}. ${goal ? `Daily goal ${goal.toLocaleString()} words. ` : ''}Use the left and right arrow keys to read each day.`,
    }, grid, bars, goalLine, labels, hits);
    chart.addEventListener('pointerleave', () => show(-1));
    chart.addEventListener('focus', () => { show(active >= 0 ? active : n - 1); live.textContent = `${longDay(days[active].day)}: ${describe(days[active])}`; });
    chart.addEventListener('blur', () => show(-1));
    chart.addEventListener('keydown', (ev) => {
      const to = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: n - 1 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      show(Math.max(0, Math.min(n - 1, to)));
      live.textContent = `${longDay(days[active].day)}: ${describe(days[active])}`;
    });
    fill(holder, chart);
  }

  // Drawn for the width it gets, and again when that changes.
  const ro = new ResizeObserver(() => { const keep = active; draw(); if (keep >= 0) show(keep); });
  ro.observe(holder);
  pageListeners.push(() => ro.disconnect());
  return figure;
}

function writingPanel() {
  const panel = h('section', { class: 'panel writing-panel', 'aria-labelledby': 'writing-title' });
  let editing = false;

  const load = async () => {
    try { draw(await api('GET', `api/journal/${localDay()}`)); } catch (err) { fill(panel, h('h2', { id: 'writing-title' }, 'Your writing'), h('p', { class: 'muted' }, err.message)); }
  };
  const setGoal = async (goal) => {
    try {
      const s = await api('PUT', `api/journal/${localDay()}`, { goal });
      editing = false;
      draw(s);
      toast(s.goal ? `Daily goal: ${plural(s.goal, 'word')}.` : 'No daily goal. Every day you write still counts.');
    } catch (err) { fail(err); }
  };

  function goalControl(s) {
    if (!editing) {
      return h('div', { class: 'goal-control' },
        s.goal ? h('span', { class: 'small muted' }, `Daily goal: ${plural(s.goal, 'word')}`) : null,
        h('button', { type: 'button', class: 'link-button', onclick: () => { editing = true; draw(s); } }, s.goal ? 'Change' : 'Set a daily goal'));
    }
    const box = h('input', { type: 'number', min: '1', step: '50', inputmode: 'numeric', value: s.goal || '', placeholder: '500', 'aria-label': 'Words to write each day' });
    box.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); setGoal(box.value); } if (ev.key === 'Escape') { editing = false; draw(s); } });
    setTimeout(() => box.focus());
    return h('div', { class: 'goal-control editing' },
      h('label', { class: 'inline' }, 'Write', box, 'words a day'),
      h('button', { type: 'button', class: 'link-button', onclick: () => setGoal(box.value) }, 'Save'),
      s.goal ? h('button', { type: 'button', class: 'link-button muted', onclick: () => setGoal(null) }, 'No goal') : null);
  }

  function draw(s) {
    const met = s.goal && s.today >= s.goal;
    const pct = s.goal ? Math.min(100, Math.round((s.today / s.goal) * 100)) : 0;
    fill(panel,
      h('div', { class: 'writing-head' }, h('h2', { id: 'writing-title' }, 'Your writing'), goalControl(s)),
      h('div', { class: 'writing-stats' },
        h('div', { class: 'tile' },
          h('span', { class: 'tile-label' }, 'Today'),
          h('strong', { class: 'tile-value' }, s.today.toLocaleString()),
          h('span', { class: 'tile-note' }, s.goal ? (met ? `✓ Goal of ${s.goal.toLocaleString()} met` : `of ${plural(s.goal, 'word')}`) : plural(s.today, 'word').replace(/^[\d,]+ /, '')),
          s.goal ? h('div', { class: `meter ${met ? 'done' : ''}`, role: 'progressbar', 'aria-label': 'Today’s goal', 'aria-valuemin': '0', 'aria-valuemax': String(s.goal), 'aria-valuenow': String(Math.min(s.today, s.goal)) }, h('span', { style: `width:${pct}%` })) : null),
        h('div', { class: 'tile' },
          h('span', { class: 'tile-label', title: s.goal ? 'Days in a row you met your daily goal' : 'Days in a row you wrote' }, s.goal ? 'Goal streak' : 'Writing streak'),
          h('strong', { class: 'tile-value' }, plural(s.streak, 'day')),
          h('span', { class: 'tile-note' }, `Best: ${plural(s.best, 'day')}`)),
        h('div', { class: 'tile' },
          h('span', { class: 'tile-label' }, 'Last 30 days'),
          h('strong', { class: 'tile-value' }, s.total.toLocaleString()),
          h('span', { class: 'tile-note' }, `words, on ${plural(s.activeDays, 'day')}`))),
      s.total
        ? dayChart(s.days.map((d) => ({ day: d.day, value: d.words })), { goal: s.goal })
        : h('p', { class: 'muted small' }, s.everWritten ? 'No words in the last 30 days yet.' : 'Write in any chapter and your words each day show up here.'),
      h('details', { class: 'how-counted' }, h('summary', { class: 'small' }, 'How words are counted'),
        h('p', { class: 'small muted' }, 'Each day counts how much every chapter you worked on grew since you first saved it that day. Cutting words never takes away from what you wrote, and replacing, tidying or restoring a version doesn’t count as writing. Days follow this device’s clock. Your record stays with your work and is never published.')));
  }

  fill(panel, h('h2', { id: 'writing-title' }, 'Your writing'));
  load();
  return panel;
}
