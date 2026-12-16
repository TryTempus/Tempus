// List an item: pick it, set the price, the deposit and the time to pay, approve, list. Below: your listings and holds.
import { parseUnits, isAddress, getAddress } from 'ethers';
import { initChrome } from './chrome.js';
import { createWorld, still, artCanvas, tickerCanvas } from './scene.js';
import { W as WAL, connectButton, contract, useRpc, run, say, tempusAbi, ERC20, ERC721, ERC1155, LEAKED } from './wallet.js';
import { esc, amt, itemAmount, left, ZERO, thumbStyle } from './fmt.js';

const $ = (id) => document.getElementById(id);
const cfg = await initChrome();
useRpc(cfg.rpc, cfg.chainId);

const G = createWorld($('gl'));
if (G) {
  G.chart.visible = false;
  const { V } = G;
  G.loop((t) => {
    const amb = still ? 0 : 1, a = t * 0.06 * amb;
    G.aim(V(-6 + Math.sin(a) * 2.5, 4.6, 14 + Math.cos(a)), V(-3.4, 1.6, 2), t, amb);
    G.item.position.set(0, 1.85 + Math.sin(t * 1.1) * 0.06 * amb, 2);
    G.item.rotation.y = Math.sin(t * 0.35) * 0.35 * amb;
  });
}

const f = { kind: 1, pay: 'eth', meta: null };
const KINDS = [['1', 'NFT'], ['2', 'Edition NFT (1155)'], ['0', 'Token']];
$('kinds').innerHTML = KINDS.map(([k, t]) => `<button type="button" class="pill" data-k="${k}" aria-pressed="${+k === f.kind}">${t}</button>`).join('');
$('kinds').onclick = (e) => {
  const b = e.target.closest('[data-k]');
  if (!b) return;
  f.kind = +b.dataset.k;
  $('kinds').querySelectorAll('[data-k]').forEach((x) => x.setAttribute('aria-pressed', x === b));
  $('idrow').hidden = f.kind === 0;
  $('amtrow').hidden = f.kind === 1;
  describe();
};
$('pays').onclick = (e) => {
  const b = e.target.closest('[data-p]');
  if (!b) return;
  f.pay = b.dataset.p;
  $('pays').querySelectorAll('[data-p]').forEach((x) => x.setAttribute('aria-pressed', x === b));
  preview();
};
for (const id of ['asset', 'tid', 'amount', 'price', 'dep', 'term']) $(id).addEventListener('input', () => (id === 'asset' || id === 'tid' ? describeSoon() : preview()));

let dt = null;
const describeSoon = () => { clearTimeout(dt); dt = setTimeout(describe, 400); };
async function describe() {
  const a = $('asset').value.trim();
  f.meta = null;
  if (!isAddress(a)) return preview();
  try {
    const r = await fetch(`/api/describe?kind=${f.kind}&asset=${a}&id=${f.kind === 0 ? 0 : encodeURIComponent($('tid').value.trim() || '0')}`);
    if (r.ok) f.meta = await r.json();
  } catch {}
  preview();
  if (G) {
    if (f.meta?.image) G.setFace(f.meta.image);
    else G.setFace(f.kind === 0 ? tickerCanvas(f.meta?.symbol || 'TOKEN') : artCanvas(7));
    G.redraw();
  }
}

const payToken = () => (f.pay === 'eth' ? ZERO : cfg.usdg);
function preview() {
  const dep = +$('dep').value, term = +$('term').value;
  $('depv').textContent = `${dep}%`;
  $('termv').textContent = `${term} day${term === 1 ? '' : 's'}`;
  const u = f.pay === 'eth' ? 'ETH' : 'USDG', p = parseFloat($('price').value) || 0, fee = (cfg.feeBps ?? 200) / 10000;
  const fx = (x) => x.toLocaleString('en-US', { maximumFractionDigits: f.pay === 'eth' ? 4 : 2 });
  $('depamt').textContent = p ? `${fx((p * dep) / 100)} ${u}` : '';
  const name = f.meta?.name || (f.kind === 0 ? 'Your token' : 'Your item');
  $('pv').innerHTML = `<div class="pv-top"><span class="th" style="${thumbStyle({ n: 7, meta: f.meta })}"></span><div><b>${esc(name)}</b><small class="m">${p ? fx(p) + ' ' + u : 'Set a price'} · ${dep}% to lock · ${term}d to pay</small></div></div>
    <div class="grid2"><div><span>If it sells</span><b class="m">${p ? fx(p * (1 - fee)) + ' ' + u : '–'}</b><small>to you, after the ${(fee * 100).toFixed(1).replace('.0', '')}% fee</small></div>
    <div><span>If the buyer walks</span><b class="m">${p ? fx(((p * dep) / 100) * (1 - fee)) + ' ' + u : '–'}</b><small>you keep the deposit and get the item back</small></div></div>`;
}
preview();

async function list() {
  const msg = $('msg');
  if (!cfg.tempus) return say(msg, 'Tempus isn’t live yet.', 'err');
  const a = $('asset').value.trim();
  if (!isAddress(a)) return say(msg, 'Enter the item’s contract address.', 'err');
  if (a.toLowerCase() === LEAKED) return say(msg, 'That address is blocked.', 'err');
  const asset = getAddress(a);
  const pt = payToken(), dBps = Math.round(+$('dep').value * 100), term = +$('term').value * 86400;
  let price, id = 0n, amount = 1n;
  try {
    price = parseUnits($('price').value.trim(), f.pay === 'eth' ? 18 : 6);
    if (price <= 0n) throw 0;
  } catch {
    return say(msg, 'Enter a price.', 'err');
  }
  const steps = [];
  try {
    if (f.kind === 1) {
      id = BigInt($('tid').value.trim());
      const c = contract(asset, ERC721);
      if ((await c.ownerOf(id)).toLowerCase() !== WAL.account.toLowerCase()) return say(msg, 'That NFT isn’t in the connected wallet.', 'err');
      const ok = (await c.isApprovedForAll(WAL.account, cfg.tempus)) || (await c.getApproved(id)).toLowerCase() === cfg.tempus.toLowerCase();
      if (!ok) steps.push(['Allowing Tempus to hold this NFT', () => c.approve(cfg.tempus, id)]);
    } else if (f.kind === 2) {
      id = BigInt($('tid').value.trim());
      amount = BigInt($('amount').value.trim() || '1');
      const c = contract(asset, ERC1155);
      if ((await c.balanceOf(WAL.account, id)) < amount) return say(msg, 'The connected wallet doesn’t have that many.', 'err');
      if (!(await c.isApprovedForAll(WAL.account, cfg.tempus))) steps.push(['Allowing Tempus to hold these', () => c.setApprovalForAll(cfg.tempus, true)]);
    } else {
      const c = contract(asset, ERC20);
      const d = Number(await c.decimals());
      amount = parseUnits($('amount').value.trim() || '0', d);
      if (amount <= 0n) return say(msg, 'Enter how many tokens to list.', 'err');
      if ((await c.balanceOf(WAL.account)) < amount) return say(msg, 'The connected wallet doesn’t have that many.', 'err');
      if ((await c.allowance(WAL.account, cfg.tempus)) < amount) steps.push(['Allowing Tempus to hold these tokens', () => c.approve(cfg.tempus, amount)]);
    }
  } catch {
    return say(msg, 'Couldn’t read that item. Check the address and id.', 'err');
  }
  steps.push(['Listing it', () => contract(cfg.tempus, tempusAbi).list(f.kind, asset, id, amount, pt, price, dBps, term)]);
  const r = await run(msg, steps);
  if (r) {
    say(msg, 'Listed. It’s in the contract now, waiting for a buyer.', 'ok');
    mine();
  }
}

async function mine() {
  if (!WAL.account) return;
  try {
    const j = await (await fetch(`/api/listings?who=${WAL.account}&n=100`)).json();
    const me = WAL.account.toLowerCase();
    const rows = j.listings.filter((L) => L.state === 'open' || L.state === 'held');
    $('mine').innerHTML = rows.length
      ? rows.map((L) => `<a class="mrow" href="/i/${L.n}"><span class="th" style="${thumbStyle(L)}"></span><span><b>${esc(itemAmount(L))}</b><small>${L.seller.toLowerCase() === me ? 'You’re selling' : 'You’re buying'} · ${amt(L.price, L.payToken, cfg)} · ${L.state === 'open' ? 'open' : Math.floor(L.pct) + '% paid, ' + left(L.secondsLeft)}</small></span></a>`).join('')
      : '<p class="mute">Nothing open or on hold for this wallet.</p>';
  } catch {}
}

const btn = $('connect');
connectButton(btn, cfg, async () => {
  btn.hidden = true;
  $('listbtn').hidden = false;
  mine();
}, $('msg'));
$('listbtn').onclick = list;
if (cfg.paused) say($('msg'), 'New listings are paused right now. Holds and payments still work.', 'err');
