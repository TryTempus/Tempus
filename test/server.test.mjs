import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JsonRpcProvider, ContractFactory, Contract, Wallet, parseEther } from 'ethers';
import { start } from '../server/app.js';

const here = new URL('.', import.meta.url);
const art = (n) => JSON.parse(readFileSync(new URL(n + '.json', here)));
const LB = JSON.parse(readFileSync(new URL('../server/lib/tempus.json', here)));
const ST = JSON.parse(readFileSync(new URL('../server/lib/stake.json', here)));
const PORT = 19300 + Math.floor(Math.random() * 50);
const RPC = `http://127.0.0.1:${PORT}`;
let anvil, p, owner, seller, buyer, friend, usdg, nft, multi, coin, lb, stake, app, dataDir, keeperKey;
const wait = async (t) => (await t).wait();
const api = async (path) => (await fetch(`http://127.0.0.1:${app.server.address().port}${path}`)).json();
const fetchJson = async (uri) => (uri.startsWith('ipfs://meta/') ? { name: `Night Peak #${uri.split('/').pop()}`, image: 'ipfs://bafyimage', description: 'a peak at night' } : null);
const boot = (extra = {}) => start({ rpcUrl: RPC, chainId: 4663, tempus: lb.target, stake: stake.target, dataDir, port: 0, pollMs: 600000, keeperKey, fetchJson, net: { usdg: usdg.target, ethUsd: null }, log: () => {}, live: true, ...extra }).then((a) => (app = a));
const last = async (c, name) => {
  const logs = await p.getLogs({ address: c.target, fromBlock: 0 });
  return logs.map((x) => { try { return c.interface.parseLog(x); } catch { return null; } }).filter((e) => e?.name === name).at(-1);
};

before(async () => {
  anvil = spawn('anvil', ['--port', String(PORT), '--chain-id', '4663', '--silent'], { stdio: 'ignore' });
  p = new JsonRpcProvider(RPC, 4663, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 50 });
  for (let i = 0; i < 100; i++) { try { await p.send('eth_blockNumber', []); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  [owner, seller, buyer, friend] = await Promise.all([0, 1, 2, 3].map((i) => p.getSigner(i)));
  const dep = async (j, ...a) => { const c = await new ContractFactory(j.abi, j.bytecode, owner).deploy(...a); await c.waitForDeployment(); return c; };
  usdg = await dep(art('Tok'), 'USDG');
  coin = await dep(art('Tok'), 'PEAK');
  nft = await dep(art('Nft'));
  multi = await dep(art('Multi'));
  lb = await dep(LB, await owner.getAddress(), usdg.target);
  stake = await dep(ST, await owner.getAddress(), usdg.target);
  await wait(lb.setFeeSink(stake.target));
  const k = Wallet.createRandom();
  keeperKey = k.privateKey;
  await p.send('anvil_setBalance', [k.address, '0x' + parseEther('1').toString(16)]);
  for (const id of [1, 2, 3]) await wait(nft.mint(await seller.getAddress(), id));
  await wait(multi.mint(await seller.getAddress(), 5, 10));
  await wait(coin.mint(await seller.getAddress(), parseEther('1000')));
  await wait(usdg.mint(await buyer.getAddress(), parseEther('10000')));
  for (const c of [nft, multi]) await wait(c.connect(seller).setApprovalForAll(lb.target, true));
  await wait(coin.connect(seller).approve(lb.target, parseEther('1000')));
  await wait(usdg.connect(buyer).approve(lb.target, parseEther('10000')));
  dataDir = mkdtempSync(join(tmpdir(), 'tempus-'));
});
after(async () => { await app?.stop(); anvil?.kill(); p?.destroy(); });

test('listings are indexed with what they are: NFT name and picture, token symbol', async () => {
  const L = lb.connect(seller);
  await wait(L.list(1, nft.target, 1, 0, '0x0000000000000000000000000000000000000000', parseEther('1'), 2000, 30 * 86400));
  await wait(L.list(1, nft.target, 2, 0, '0x0000000000000000000000000000000000000000', parseEther('2'), 2500, 14 * 86400));
  await wait(L.list(0, coin.target, 0, parseEther('500'), usdg.target, parseEther('300'), 1000, 7 * 86400));
  await wait(L.list(2, multi.target, 5, 3, usdg.target, parseEther('90'), 3000, 7 * 86400));
  await boot();
  const r = await api('/api/listings?state=open');
  assert.equal(r.listings.length, 4);
  const n1 = r.listings.find((x) => x.n === 0);
  assert.equal(n1.meta.name, 'Night Peak #1');
  assert.equal(n1.meta.image, 'https://ipfs.io/ipfs/bafyimage');
  assert.equal(n1.deposit, parseEther('0.2').toString());
  const tok = r.listings.find((x) => x.n === 2);
  assert.equal(tok.meta.symbol, 'PEAK');
  assert.equal(tok.meta.kind, 'token');
  assert.equal((await api('/api/listings?kind=edition')).listings.length, 1);
  const d = await api(`/api/describe?kind=1&asset=${nft.target}&id=3`);
  assert.equal(d.name, 'Night Peak #3');
  assert.equal((await api('/api/describe?kind=1&asset=nope&id=1')).error, 'bad item');
});

test('a hold paid off in installments, a gift, and the fee reaches the stakers', async () => {
  await wait(lb.connect(buyer).reserve(0, parseEther('0.3'), { value: parseEther('0.3') }));
  await wait(lb.connect(buyer).pay(0, parseEther('0.3'), { value: parseEther('0.3') }));
  await app.tick();
  let L = (await api('/api/listing/0')).listing;
  assert.equal(L.state, 'held');
  assert.equal(L.pct, 60);
  assert.equal(L.payments.length, 2);
  assert.ok(L.secondsLeft > 29 * 86400);
  await wait(lb.connect(friend).pay(0, parseEther('0.4'), { value: parseEther('0.4') }));
  await app.tick();
  L = (await api('/api/listing/0')).listing;
  assert.equal(L.state, 'done');
  assert.equal(await nft.ownerOf(1), await buyer.getAddress());
  const kinds = (await api('/api/activity')).activity.map((a) => a.kind);
  for (const k of ['listed', 'reserved', 'paid', 'home']) assert.ok(kinds.includes(k), k);
  await app.keeper.tick(true);
  assert.equal(await p.getBalance(stake.target), parseEther('0.02'));
  const mine = await api(`/api/listings?who=${await buyer.getAddress()}`);
  assert.equal(mine.listings.length, 1);
});

test('walking away and an overdue hold ended by the keeper', async () => {
  // walk: the USDG-priced token lot
  await wait(lb.connect(buyer).reserve(2, parseEther('100'))); // deposit is 30
  const b0 = await usdg.balanceOf(await buyer.getAddress());
  await wait(lb.connect(buyer).walk(2));
  assert.equal((await usdg.balanceOf(await buyer.getAddress())) - b0, parseEther('70'));
  // overdue: the second NFT
  await wait(lb.connect(buyer).reserve(1, parseEther('0.5'), { value: parseEther('0.5') }));
  await app.tick();
  await p.send('evm_increaseTime', [15 * 86400]);
  await p.send('evm_mine', []);
  await app.tick();
  const b1 = await p.getBalance(await buyer.getAddress());
  await app.keeper.tick();
  await app.tick();
  assert.equal(app.keeper.done.expired, 1, app.keeper.done.lastError);
  assert.equal((await p.getBalance(await buyer.getAddress())) - b1, 0n, 'deposit 0.5 of a 2 ETH price at 25%: nothing back');
  assert.equal(await nft.ownerOf(2), await seller.getAddress());
  const kinds = (await api('/api/activity')).activity.map((a) => a.kind);
  assert.ok(kinds.includes('walked') && kinds.includes('expired'));
  const s = await api('/api/stats');
  assert.equal(s.walked, 2);
  assert.equal(s.done, 1);
});

test('live stream, restart and setup mode', async () => {
  const ctl = new AbortController();
  const res = await fetch(`http://127.0.0.1:${app.server.address().port}/api/stream`, { signal: ctl.signal });
  const rd = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  const next = async () => {
    while (!buf.includes('\n\n')) buf += dec.decode((await rd.read()).value);
    const i = buf.indexOf('\n\n'), m = buf.slice(0, i);
    buf = buf.slice(i + 2);
    return m.startsWith('data: ') ? JSON.parse(m.slice(6)) : next();
  };
  assert.equal((await next()).snapshot, true);
  await wait(lb.connect(buyer).reserve(3, parseEther('27'))); // the editions
  await app.tick();
  const m = await next();
  assert.equal(m.events.at(-1).kind, 'reserved');
  assert.equal(m.listings[0].meta.kind, 'edition');
  ctl.abort();
  await app.stop();
  await boot();
  assert.equal((await api('/api/listing/3')).listing.state, 'held');
  await app.stop();
  await (app = await start({ dataDir, port: 0, keeperKey, log: () => {} }));
  assert.equal((await api('/api/config')).setup, true);
});
