// One listing: the 3D case shows where the item and the money are right now; the panel has the numbers and the
// actions the connected wallet can take.
import { parseUnits, formatUnits } from 'ethers';
import { initChrome } from './chrome.js';
import { createWorld, still, SELL, BUY, artCanvas, tickerCanvas } from './scene.js';
import { W as WAL, connectButton, contract, useRpc, run, say, tempusAbi, ERC20, short } from './wallet.js';
import { esc, amt, itemAmount, left, when, isEth, unit, decs, ZERO } from './fmt.js';

const $ = (id) => document.getElementById(id);
const n = Number(location.pathname.match(/\/i\/(\d+)/)?.[1] ?? new URLSearchParams(location.search).get('n'));
const cfg = await initChrome();
useRpc(cfg.rpc, cfg.chainId);
let L = null, acts = [], chainTime = Math.floor(Date.now() / 1000);

// ---------- 3D
const G = createWorld($('gl'));
let pose = { item: [0, 1.85, 2], blocks: [] }, snap = false;
if (G) {
  G.chart.visible = false;
  const { V, item, blocks } = G;
  const cur = { item: V(0, 1.85, 2), b: blocks.map(() => V(9, 0.5, 2)) };
  let subj = 0;
  G.loop((t) => {
    const amb = still ? 0 : 1, k = still || snap ? 1 : 0.06;
    const a = t * 0.08 * amb;
    subj += (pose.item[0] - subj) * k;
    G.aim(V(subj + 4 + Math.sin(a) * 3, 4.4, 13 + Math.cos(a) * 1.5), V(subj + 1.6, 1.7, 2), t, amb);
    cur.item.lerp(V(...pose.item), k);
    item.position.copy(cur.item);
    item.position.y += Math.sin(t * 1.1) * 0.06 * amb;
    item.rotation.y = Math.sin(t * 0.35) * 0.35 * amb;
    blocks.forEach((b, i) => {
      const p = pose.blocks[i];
      b.visible = !!p;
      if (!p) return;
      cur.b[i].lerp(V(...p), k);
      b.position.copy(cur.b[i]);
    });
    snap = false;
  });
}
let placed = false;
function place() {
  if (!G || !L) return;
  if (!placed) snap = placed = true;
  const s = L.state, pays = Math.min(8, Math.max(L.payments?.length || 0, s === 'open' ? 0 : 1));
  const xyz = (v) => [v.x, v.y, v.z];
  if (s === 'done') pose.item = [BUY, 1.55, 2];
  else if (s === 'closed') pose.item = [SELL, 1.55, 2];
  else pose.item = [0, 1.85, 2];
  const walked = s === 'closed' && acts.some((e) => e.kind === 'walked' || e.kind === 'expired');
  pose.blocks = G.blocks.map((_, i) => {
    if (i >= pays) return null;
    if (s === 'held') return xyz(G.slot(i));
    if (s === 'done') return xyz(G.atSeller(i));
    if (walked) return xyz(i === 0 ? G.atSeller(i) : G.atBuyer(i));
    return null;
  });
  G.setBar(s === 'done' ? 1 : s === 'held' ? (L.pct || 0) / 100 : 0);
  if (L.meta?.image && /^https:\/\//.test(L.meta.image)) G.setFace(L.meta.image);
  else G.setFace(L.kind === 0 ? tickerCanvas(L.meta?.symbol || 'TOKEN') : artCanvas(L.n + 1));
  G.redraw();
}

// ---------- data
async function load() {
  const r = await fetch(`/api/listing/${n}`);
  if (!r.ok) {
    $('panel').innerHTML = `<h1 class="s">Not found</h1><p>There is no listing #${esc(n)} yet. <a href="/#listings">See all listings</a>.</p>`;
    return;
  }
  const j = await r.json();
  L = j.listing;
  acts = j.activity || [];
  chainTime = j.chainTime || chainTime;
  draw();
  place();
}

const tok = () => (isEth(L.payToken) ? null : contract(L.payToken, ERC20));
const parse = (v) => parseUnits(String(v || '0').trim() || '0', decs(L.payToken, cfg));
const lb = () => contract(cfg.tempus, tempusAbi);

function draw() {
  const prev = $('msg') ? [$('msg').textContent, $('msg').className] : null;
  const u = unit(L.payToken, cfg), A = (v) => amt(v, L.payToken, cfg);
  const dep = BigInt(L.deposit), paid = BigInt(L.paid), price = BigInt(L.price), rest = price - paid;
  const me = WAL.account?.toLowerCase();
  const isSeller = me && me === L.seller.toLowerCase(), isBuyer = me && L.buyer && me === L.buyer.toLowerCase();
  const late = L.state === 'held' && L.secondsLeft === 0;
  const status = {
    open: `Open. Pay the ${L.depositBps / 100}% deposit to lock this price for ${Math.round(L.term / 86400)} days.`,
    held: late ? 'The deadline passed before it was paid off. Anyone can end the hold now, which refunds the buyer.' : `On hold for ${short(L.buyer)}${isBuyer ? ' (you)' : ''}. ${left(L.secondsLeft)}.`,
    done: `Paid off. It went to ${short(L.buyer)}.`,
    closed: acts.some((e) => e.kind === 'walked' || e.kind === 'expired') ? 'The hold ended without being paid off. The buyer got their payments back after the deposit, and the item went back to the seller.' : 'The seller took this back before anyone locked it.',
  }[L.state];
  $('panel').innerHTML = `
    <div class="kk m">Listing ${L.n} · ${['Token', 'NFT', 'Edition NFT'][L.kind]}${L.meta?.collection && L.kind ? ' · ' + esc(L.meta.collection) : ''}</div>
    <h1 class="s">${esc(itemAmount(L))}</h1>
    <p class="st ${L.state}">${esc(status)}</p>
    <div class="grid4">
      <div><span>Price</span><b class="gold">${A(price)}</b><small>locked for the buyer</small></div>
      <div><span>Deposit</span><b>${A(dep)}</b><small>${L.depositBps / 100}% of the price</small></div>
      <div><span>Paid</span><b>${A(paid)}</b><small>${Math.floor(L.pct || 0)}% of the price</small></div>
      <div><span>Left to pay</span><b>${L.state === 'held' ? A(rest) : '–'}</b><small>${L.state === 'held' ? 'by ' + new Date(L.deadline * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : Math.round(L.term / 86400) + ' days to pay once locked'}</small></div>
    </div>
    <div class="bar"><i style="width:${L.state === 'done' ? 100 : L.pct || 0}%"></i></div>
    <div id="acts"></div>
    <p class="status" id="msg" role="status"></p>
    <div class="lab" style="margin:26px 0 6px">Payments</div>
    <div class="pays">${(L.payments || []).slice().reverse().map(([t, a, from], i, arr) => `<div><span class="m">${String(arr.length - i).padStart(3, '0')}</span><span>${arr.length - i === 1 ? 'Deposit · ' : ''}${esc(short(from))}${from.toLowerCase() === L.buyer?.toLowerCase() ? '' : ' (gift)'}</span><b class="m">${A(a)}</b><small>${when(t)}</small></div>`).join('') || '<p class="mute">No payments yet.</p>'}</div>
    <p class="mute small">Seller ${esc(short(L.seller))} · <a href="https://robinhoodchain.blockscout.com/address/${esc(L.asset)}" rel="noopener">item contract</a> · <a href="https://robinhoodchain.blockscout.com/address/${esc(cfg.tempus)}" rel="noopener">Tempus contract</a></p>`;
  const box = $('acts'), msg = $('msg');
  if (prev) [msg.textContent, msg.className] = prev;
  if (!WAL.account) {
    if (L.state === 'open' || L.state === 'held') {
      box.innerHTML = `<button class="btn b1 wide" id="cn" type="button">Connect wallet to ${L.state === 'open' ? 'lock this price' : 'pay'}</button>`;
      connectButton($('cn'), cfg, async () => { draw(); owedCheck(); }, msg);
    }
    return;
  }
  if (L.state === 'open') {
    if (isSeller) {
      box.innerHTML = `<p class="mute">This is your listing. You can take it back for free until someone locks it.</p><button class="btn b2" id="dl" type="button">Take it back</button>`;
      $('dl').onclick = () => run(msg, [['Taking it back', () => lb().delist(L.n)]]).then((ok) => ok && load());
    } else {
      box.innerHTML = `<label class="lab" for="amt">Pay now (at least the deposit)</label><div class="inrow"><input id="amt" inputmode="decimal" value="${formatUnits(dep, decs(L.payToken, cfg))}"><span>${u}</span><button class="btn b1" id="go" type="button">Lock this price</button></div><p class="mute small">The price is then fixed for you for ${Math.round(L.term / 86400)} days. If you walk away, you get back everything except the ${A(dep)} deposit.</p>`;
      $('go').onclick = async () => {
        const v = parse($('amt').value);
        if (v < dep) return say(msg, `The deposit is ${A(dep)}. Pay at least that.`, 'err');
        const steps = [];
        if (!isEth(L.payToken)) {
          const al = await tok().allowance(WAL.account, cfg.tempus);
          if (al < v) steps.push([`Allowing Tempus to take ${u}`, () => tok().approve(cfg.tempus, v)]);
        }
        steps.push(['Locking the price', () => lb().reserve(L.n, v, { value: isEth(L.payToken) ? v : 0n })]);
        if (await run(msg, steps)) load();
      };
    }
  } else if (L.state === 'held') {
    const parts = [];
    if (!late) parts.push(`<label class="lab" for="amt">Pay toward it${isBuyer ? '' : ' (a gift to the buyer)'}</label><div class="inrow"><input id="amt" inputmode="decimal" placeholder="0.10"><span>${u}</span><button class="btn b1" id="go" type="button">Pay</button></div><button class="btn b2 wide gold-line" id="all" type="button">Pay the remaining ${A(rest)}</button>`);
    if (isBuyer && !late) parts.push(`<div class="walk"><div class="m">If you walk away now</div><p><b class="m">${A(paid - dep)}</b> comes back to you. The <b class="m">${A(dep)}</b> deposit and the item go to the seller.</p><button class="btn b2" id="wk" type="button">Walk away</button></div>`);
    if (late) parts.push(`<button class="btn b1 wide" id="ex" type="button">End this hold</button><p class="mute small">This refunds the buyer ${A(paid - dep)} and returns the item and the deposit to the seller.</p>`);
    box.innerHTML = parts.join('');
    const pay = async (v, all = false) => {
      if (v <= 0n && !all) return say(msg, 'Enter an amount.', 'err');
      const fresh = await lb().get(L.n); // the chain, not the last sync: someone may have paid a moment ago
      const restNow = fresh.price - fresh.paid;
      if (all || v > restNow) v = restNow;
      if (v <= 0n) return load();
      const steps = [];
      if (!isEth(L.payToken)) {
        const al = await tok().allowance(WAL.account, cfg.tempus);
        if (al < v) steps.push([`Allowing Tempus to take ${u}`, () => tok().approve(cfg.tempus, v)]);
      }
      steps.push([v === restNow ? 'Paying it off' : 'Paying', () => lb().pay(L.n, v, { value: isEth(L.payToken) ? v : 0n })]);
      if (await run(msg, steps)) load();
    };
    if ($('go')) $('go').onclick = () => { try { pay(parse($('amt').value)); } catch { say(msg, 'That amount doesn’t look right.', 'err'); } };
    if ($('all')) $('all').onclick = () => pay(rest, true);
    if ($('wk')) $('wk').onclick = () => run(msg, [['Walking away', () => lb().walk(L.n)]]).then((ok) => ok && load());
    if ($('ex')) $('ex').onclick = () => run(msg, [['Ending the hold', () => lb().expire(L.n)]]).then((ok) => ok && load());
  }
  owedCheck();
}

async function owedCheck() {
  if (!WAL.account || !L || !cfg.tempus) return;
  try {
    const o = await lb().owed(L.payToken, WAL.account);
    if (o > 0n) {
      const d = document.createElement('div');
      d.className = 'walk';
      d.innerHTML = `<div class="m">Waiting for you</div><p>${amt(o, L.payToken, cfg)} couldn’t be sent to your wallet automatically, so the contract is keeping it for you.</p><button class="btn b1" type="button">Collect it</button>`;
      d.querySelector('button').onclick = () => run($('msg'), [['Collecting', () => lb().withdraw(L.payToken, WAL.account)]]).then((ok) => ok && load());
      $('acts').append(d);
    }
  } catch {}
}

if (!Number.isInteger(n)) $('panel').innerHTML = '<h1 class="s">Not found</h1>';
else if (cfg.setup || cfg.demo) $('panel').innerHTML = '<h1 class="s">Not live yet</h1><p>Listings show here once Tempus is live.</p>';
else {
  await load();
  if ('EventSource' in window) {
    const es = new EventSource('/api/stream');
    es.onmessage = (e) => { try { const d = JSON.parse(e.data); if (d.events?.some((x) => x.listing === n)) load(); } catch {} };
  }
  setInterval(() => { if (L?.state === 'held' && L.secondsLeft > 0) { L.secondsLeft = Math.max(0, L.secondsLeft - 30); } }, 30000);
}
