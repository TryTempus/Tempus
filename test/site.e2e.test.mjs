// The real site in a real browser against a local chain, with a test wallet clicking every flow: deploy from the
// owner page, list an NFT, lock it, pay it off, walk away from another, let a third expire (the keeper ends it),
// turn on staking, stake TEMPUS and claim the fees.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { JsonRpcProvider, ContractFactory, Contract, Wallet, parseEther, formatEther } from 'ethers';
import { start } from '../server/app.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = new URL('.', import.meta.url);
const art = (n) => JSON.parse(readFileSync(new URL(n + '.json', here)));
const TP = JSON.parse(readFileSync(new URL('../server/lib/tempus.json', here)));
const ST = JSON.parse(readFileSync(new URL('../server/lib/stake.json', here)));
const SITE = new URL('../site', here).pathname;
const PORT = 19400 + Math.floor(Math.random() * 50);
const RPC = `http://127.0.0.1:${PORT}`;
let anvil, p, accts, nft, usdg, tok, app, base, browser, dataDir, keeperKey, tempus, stake;
const errors = [];

function walletScript({ rpc, account }) {
  const provider = {
    _l: {},
    on(ev, f) { (this._l[ev] ||= []).push(f); },
    removeListener() {},
    async request({ method, params }) {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account];
      if (method === 'eth_chainId') return '0x1237';
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
      if (method === 'eth_sendTransaction') params = [{ ...params[0], from: account }];
      const r = await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params: params || [] }) });
      const j = await r.json();
      if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
      return j.result;
    },
  };
  const detail = Object.freeze({ info: { uuid: 'test', name: 'Test Wallet', icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>', rdns: 'test.wallet' }, provider });
  window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail })));
  window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }));
}

async function page(account, path, vp = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport: vp });
  await ctx.addInitScript(walletScript, { rpc: RPC, account });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(`${path}: ${e.message}`));
  pg.on('console', (m) => m.type() === 'error' && !/Failed to load resource|WebGL|GPU stall|EventSource|fonts\.g/.test(m.text()) && errors.push(`${path}: ${m.text()}`));
  await pg.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await pg.goto(base + path);
  return pg;
}
const textIs = async (pg, sel, re, timeout = 30000) => { try { await pg.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s)?.textContent || ''), [sel, re.source], { timeout }); } catch (e) { throw new Error(`${sel} never matched ${re}: "${(await pg.textContent(sel).catch(() => '?'))?.slice(0, 300)}"`); } };
const boot = (extra) => start({ rpcUrl: RPC, chainId: 4663, dataDir, siteDir: SITE, port: 0, pollMs: 600000, keeperKey, net: { usdg: usdg.target, ethUsd: null }, hidden: ['/owner'], publicRpc: RPC, public: { x: 'https://x.com/TempusHQ' }, log: () => {}, fetchJson: async (u) => ({ name: 'Untitled no. ' + u.split('/').pop(), image: '' }), ...extra }).then((a) => ((app = a), (base = `http://127.0.0.1:${a.server.address().port}`)));
const sync = async () => { await app.tick(); };
const press = async (pg, sel, msgSel = '#msg') => { await pg.evaluate((m) => { const e = document.querySelector(m); if (e) e.textContent = ''; }, msgSel); await pg.click(sel); };
const lb = () => new Contract(tempus, TP.abi, p);

before(async () => {
  anvil = spawn('anvil', ['--port', String(PORT), '--chain-id', '4663', '--silent'], { stdio: 'ignore' });
  p = new JsonRpcProvider(RPC, 4663, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 50 });
  for (let i = 0; i < 100; i++) { try { await p.send('eth_blockNumber', []); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  accts = await p.send('eth_accounts', []);
  const owner = await p.getSigner(0);
  const dep = async (n, ...a) => { const j = art(n); const c = await new ContractFactory(j.abi, j.bytecode, owner).deploy(...a); await c.waitForDeployment(); return c; };
  usdg = await dep('Tok', 'USDG');
  tok = await dep('Tok', 'TEMPUS');
  nft = await dep('Nft');
  for (const id of [1, 2, 3]) await (await nft.mint(accts[1], id)).wait();
  await (await tok.mint(accts[2], parseEther('5000'))).wait();
  const k = Wallet.createRandom();
  keeperKey = k.privateKey;
  await p.send('anvil_setBalance', [k.address, '0x' + parseEther('5').toString(16)]);
  dataDir = mkdtempSync(join(tmpdir(), 'tempus-site-'));
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  await boot({});
});

after(async () => {
  await browser?.close();
  await app?.stop();
  anvil?.kill();
  p?.destroy();
});

test('before deploy: the placeholder, and the owner page deploys Tempus and staking from the wallet', async () => {
  const pg = await page(accts[0], '/');
  assert.match(await pg.textContent('h1'), /Layaway for tokens and NFTs/);
  assert.match(await pg.textContent('[data-ca-text]'), /coming soon/);
  await pg.goto(base + '/owner/');
  await pg.click('[data-connect]');
  await pg.waitForSelector('[data-deploy]:not([hidden])');
  await pg.click('[data-go-deploy]');
  await textIs(pg, '[data-s1]', /Done\. Tempus/, 60000);
  const code = await pg.textContent('[data-codev]');
  const j = JSON.parse(Buffer.from(code.slice(4).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  ({ tempus, stake } = j);
  assert.equal(j.chainId, 4663);
  assert.equal((await lb().owner()).toLowerCase(), accts[0].toLowerCase());
  assert.equal((await lb().feeSink()).toLowerCase(), stake.toLowerCase());
  assert.equal(await lb().payable_(usdg.target), true);
  await pg.context().close();
});

test('a seller lists an NFT from /list, a buyer locks it and pays it off from its page', async () => {
  await app.stop();
  await boot({ tempus, stake, live: true });
  const s = await page(accts[1], '/list');
  await s.click('#connect');
  await s.waitForSelector('#listbtn:not([hidden])');
  await s.fill('#asset', nft.target);
  await s.fill('#tid', '1');
  await s.fill('#price', '1');
  await s.fill('#dep', '20');
  await s.fill('#term', '30');
  await s.click('#listbtn');
  await textIs(s, '#msg', /Listed/, 60000);
  assert.equal((await nft.ownerOf(1)).toLowerCase(), tempus.toLowerCase());
  await sync();
  await s.goto(base + '/list');
  await s.click('#connect');
  await textIs(s, '#mine', /You’re selling/);
  await s.context().close();

  const b = await page(accts[2], '/i/0');
  await textIs(b, '#panel', /Open\. Pay the 20% deposit/);
  await b.click('#cn');
  await b.waitForSelector('#go');
  assert.equal(await b.inputValue('#amt'), '0.2');
  await press(b, '#go');
  await textIs(b, '#msg', /Done/, 60000);
  await sync();
  await b.reload();
  await textIs(b, '#panel', /On hold for/);
  await b.click('#cn');
  await b.waitForSelector('#wk');
  assert.match(await b.textContent('.walk'), /0\.00 ETH comes back|0 ETH comes back|0\.0 ETH/);
  await b.fill('#amt', '0.3');
  await press(b, '#go');
  await textIs(b, '#msg', /Done/, 60000);
  assert.equal((await lb().get(0)).paid, parseEther('0.5'));
  const before = await p.getBalance(accts[1]);
  await press(b, '#all');
  await textIs(b, '#msg', /Done/, 60000);
  assert.equal((await nft.ownerOf(1)).toLowerCase(), accts[2].toLowerCase());
  assert.equal((await p.getBalance(accts[1])) - before, parseEther('0.98')); // the price minus the 2% fee
  await sync();
  await b.reload();
  await textIs(b, '#panel', /Paid off/);
  await b.context().close();
});

test('walking away refunds everything after the deposit; an overdue hold is ended by the keeper', async () => {
  const seller = await p.getSigner(1), buyer = await p.getSigner(2), T = lb();
  await (await nft.connect(seller).setApprovalForAll(tempus, true)).wait();
  for (const id of [2, 3]) await (await T.connect(seller).list(1, nft.target, id, 1, '0x0000000000000000000000000000000000000000', parseEther('1'), 2500, 86400 * 10)).wait();
  for (const n of [1, 2]) await (await T.connect(buyer).reserve(n, parseEther('0.4'), { value: parseEther('0.4') })).wait();
  await sync();
  const b = await page(accts[2], '/i/1');
  await b.click('#cn');
  await b.waitForSelector('#wk');
  assert.match(await b.textContent('.walk'), /0\.15 ETH comes back/);
  const bal0 = await p.getBalance(accts[2]);
  await press(b, '#wk');
  await textIs(b, '#msg', /Done/, 60000);
  const got = (await p.getBalance(accts[2])) - bal0;
  assert.ok(got > parseEther('0.149') && got <= parseEther('0.15'), `refund ${formatEther(got)}`);
  assert.equal((await nft.ownerOf(2)).toLowerCase(), accts[1].toLowerCase());
  await b.context().close();

  await p.send('evm_increaseTime', [86400 * 11]);
  await p.send('evm_mine', []);
  await sync();
  await app.keeper.tick(true);
  assert.equal((await T.get(2)).state, 4n); // closed
  assert.equal((await nft.ownerOf(3)).toLowerCase(), accts[1].toLowerCase());
});

test('staking: the owner turns it on, a holder stakes TEMPUS and claims the fees', async () => {
  const o = await page(accts[0], '/owner/');
  await o.click('[data-connect]');
  await o.waitForSelector('[data-token]:not([hidden])');
  await o.fill('[name=tok]', tok.target);
  await o.click('[data-go-token]');
  await textIs(o, '[data-s2]', /Staking is on/, 60000);
  await o.context().close();

  const s = await page(accts[2], '/stake');
  await textIs(s, '#state', /Stake any amount/);
  await s.click('#cn');
  await s.waitForSelector('#acts:not([hidden])');
  await s.fill('#amt', '1000');
  await press(s, '#stake');
  await textIs(s, '#msg', /Done/, 60000);
  assert.equal(await new Contract(stake, ST.abi, p).staked(accts[2]), parseEther('1000'));

  // a fresh sale, so there are fees waiting to be sent to stakers
  const T = lb(), seller = await p.getSigner(1), buyer = await p.getSigner(3);
  await (await nft.mint(accts[1], 4)).wait();
  await (await T.connect(seller).list(1, nft.target, 4, 1, '0x0000000000000000000000000000000000000000', parseEther('1'), 2000, 86400)).wait();
  await (await T.connect(buyer).reserve(3, parseEther('1'), { value: parseEther('1') })).wait();
  const o2 = await page(accts[0], '/owner/');
  await o2.click('[data-connect]');
  await o2.waitForSelector('[data-admin]:not([hidden])');
  await press(o2, '[data-sweep]', '[data-s3]');
  await textIs(o2, '[data-s3]', /Done/, 60000);
  await o2.context().close();

  const [pe] = await new Contract(stake, ST.abi, p).pending(accts[2]);
  assert.ok(pe > 0n, 'fees reached the staker');
  const bal0 = await p.getBalance(accts[2]);
  await press(s, '#claim');
  await textIs(s, '#msg', /Done/, 60000);
  assert.ok((await p.getBalance(accts[2])) > bal0 - parseEther('0.001'));
  await s.context().close();
});

test('home: the story renders, the live listings show, no errors; phones have no sideways scroll', async () => {
  await sync();
  const h = await page(accts[3], '/');
  await textIs(h, '#timeline', /Untitled|#1|Item|Hold/i);
  assert.ok((await h.$$('.tl-row')).length >= 1);
  assert.match(await h.textContent('#stats'), /Paid off/);
  assert.match(await h.textContent('[data-ca-text]'), /coming soon/);
  await h.evaluate(() => scrollTo(0, document.body.scrollHeight / 2));
  await h.waitForTimeout(500);
  if (process.env.SHOTS) {
    await h.evaluate(() => document.getElementById('listings').scrollIntoView());
    await h.waitForTimeout(1200);
    await h.screenshot({ path: process.env.SHOTS + '/listings.png' });
    for (const [path, name] of [['/i/0', 'item-done'], ['/i/1', 'item-walked'], ['/list', 'list'], ['/stake', 'stake']]) {
      await h.goto(base + path);
      await h.waitForTimeout(2500);
      await h.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
    }
  }
  await h.context().close();
  const m = await page(accts[3], '/', { width: 390, height: 844 });
  await m.waitForTimeout(800);
  assert.equal(await m.evaluate(() => document.documentElement.scrollWidth), 390);
  for (const path of ['/list', '/stake', '/i/0']) {
    await m.goto(base + path);
    await m.waitForTimeout(400);
    assert.equal(await m.evaluate(() => document.documentElement.scrollWidth), 390, path);
  }
  await m.context().close();
  assert.deepEqual(errors, []);
});
