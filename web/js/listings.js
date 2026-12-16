// The listings timeline: every open and held layaway as a clip on a shared calendar, with a red line at now.
import { esc, amt, itemAmount, left, date, thumbStyle } from './fmt.js';

const SAMPLE = (() => {
  const now = Math.floor(Date.now() / 1000), d = 86400, E = (x) => (BigInt(Math.round(x * 1e6)) * 10n ** 12n).toString();
  const mk = (n, name, kind, price, pct, state, ago, term, sym) => ({
    n, kind, state, price: E(price), paid: E(price * pct), depositBps: 2000, term: term * d, payToken: '0x0000000000000000000000000000000000000000',
    listedAt: now - (ago + 3) * d, reservedAt: state === 'open' ? 0 : now - ago * d, deadline: state === 'open' ? 0 : now - ago * d + term * d, doneAt: state === 'done' ? now - 2 * d : 0,
    pct: pct * 100, amount: kind === 0 ? E(120) : '1', meta: { name, symbol: sym, decimals: 18 }, secondsLeft: state === 'held' ? (term - ago) * d : null,
  });
  return [mk(0, 'Untitled no. 14', 1, 1.2, 0.6, 'held', 16, 57), mk(1, 'TSLA', 0, 2.4, 0.25, 'held', 9, 30, 'TSLA'), mk(2, 'Glasshouse #812', 1, 0.48, 0, 'open', 0, 80), mk(3, 'Signal / 33', 1, 2.4, 0.4, 'held', 21, 90),
    mk(4, 'Lumen #2', 1, 0.9, 1, 'done', 30, 40), mk(5, 'NVDA', 0, 3.1, 0.85, 'held', 40, 60, 'NVDA'), mk(6, 'Driftwork', 1, 0.36, 0, 'open', 0, 130)];
})();

const FILTERS = [['all', 'All'], ['open', 'Open'], ['held', 'On hold'], ['nft', 'NFTs'], ['token', 'Tokens'], ['done', 'Paid off']];

export function renderTimeline(box, filtersEl, statsEl, cfg) {
  let filter = 'all', data = [], sample = false;
  filtersEl.innerHTML = FILTERS.map(([k, t]) => `<button type="button" class="pill" data-f="${k}" aria-pressed="${k === filter}">${t}</button>`).join('');
  filtersEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    filter = b.dataset.f;
    filtersEl.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    draw();
  });

  const pick = () => data.filter((L) => (filter === 'all' ? L.state !== 'closed' : filter === 'nft' ? L.kind !== 0 && L.state !== 'closed' : filter === 'token' ? L.kind === 0 && L.state !== 'closed' : L.state === filter));

  function draw() {
    const rows = pick().slice(0, 40);
    const now = Date.now() / 1000;
    if (!rows.length) {
      box.innerHTML = `<div class="empty">${filter === 'all' ? 'Nothing listed yet. Be the first: <a href="/list">list an item</a>.' : 'Nothing here right now.'}</div>`;
      return;
    }
    const span = (L) => {
      if (L.state === 'open') return [L.listedAt, L.listedAt + L.term];
      if (L.state === 'done') return [L.reservedAt, Math.max(L.doneAt, L.reservedAt + 3600)];
      return [L.reservedAt, L.deadline];
    };
    let t0 = Math.min(...rows.map((L) => span(L)[0]), now - 7 * 86400), t1 = Math.max(...rows.map((L) => span(L)[1]), now + 14 * 86400);
    t0 = Math.max(t0, now - 120 * 86400);
    t1 = Math.min(t1, now + 200 * 86400);
    const X = (t) => Math.max(0, Math.min(100, ((t - t0) / (t1 - t0)) * 100));
    const ticks = Array.from({ length: 6 }, (_, i) => t0 + ((t1 - t0) * i) / 6);
    const nowX = X(now);
    box.innerHTML = `
      <div class="tl-head"><div class="tl-name lab">Item</div><div class="tl-track ruler">${ticks.map((t) => `<span style="left:${X(t)}%">${date(t)}</span>`).join('')}</div></div>
      <div class="tl-body">${rows
        .map((L) => {
          const [a, b] = span(L);
          const l = X(a), w = Math.max(3, X(b) - l), p = Math.min(100, L.pct || 0);
          const name = esc(itemAmount(L));
          const clip =
            L.state === 'open'
              ? `<div class="clip open" style="left:${l}%;width:${w}%"><span>Open · ${L.depositBps / 100}% to lock · ${Math.round(L.term / 86400)}d to pay</span></div>`
              : `<div class="clip ${L.state}" style="left:${l}%;width:${w}%"><i style="width:${L.state === 'done' ? 100 : p}%"></i><span class="p">${L.state === 'done' ? 'Paid off' : Math.floor(p) + '%'}</span>${L.state === 'held' ? `<span class="r">${left(L.secondsLeft)}</span>` : ''}</div>`;
          return `<a class="tl-row" href="${sample ? '#listings' : '/i/' + L.n}"><div class="tl-name"><span class="th" style="${thumbStyle(L)}">${L.kind === 0 ? esc((L.meta?.symbol || '').slice(0, 5)) : ''}</span><span class="nm"><b>${name}</b><small>${amt(L.price, L.payToken, cfg)}</small></span></div><div class="tl-track">${clip}</div></a>`;
        })
        .join('')}<div class="now" style="--x:${nowX}%"><span>Now</span></div></div>
      ${sample ? '<p class="sample">Example listings. Real ones show here once Tempus is live.</p>' : ''}`;
  }

  function stats(s) {
    if (!statsEl) return;
    if (!s) return void (statsEl.innerHTML = '');
    const vol = Object.entries(s.volume || {}).map(([k, v]) => amt(v, k, cfg)).join(' + ') || '0';
    statsEl.innerHTML = [['Listed', s.listed || 0], ['On hold now', s.holding || 0], ['Paid off', s.done || 0], ['Paid-off value', vol]].map(([k, v]) => `<div><b>${esc(v)}</b><span>${k}</span></div>`).join('');
  }

  async function load() {
    try {
      const r = await fetch('/api/listings?n=200');
      if (!r.ok) throw 0;
      const j = await r.json();
      data = j.listings;
      sample = false;
      stats(j.stats);
    } catch {
      data = SAMPLE;
      sample = true;
      stats(null);
    }
    draw();
  }
  load();
  if (!cfg.demo && !cfg.setup && 'EventSource' in window) {
    let t = null;
    const es = new EventSource('/api/stream');
    es.onmessage = () => { clearTimeout(t); t = setTimeout(load, 800); };
  }
}
