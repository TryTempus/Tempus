import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { getAddress, isAddress, Contract, Wallet } from 'ethers';
import { provider as mkProvider, Indexer, TEMPUS, STAKE, describe } from './lib/indexer.js';

const LEAKED = '0xf73df072ac0c1cbab5f76ba0588d47b406d14fa8';
const ROBINHOOD = {
  usdg: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  ethUsd: '0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9',
  rpc: 'https://rpc.mainnet.chain.robinhood.com',
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.gif': 'image/gif', '.txt': 'text/plain', '.glb': 'model/gltf-binary' };

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
};

function makeServe(site, cfg) {
  return (req, res, url) => {
    if (!site) return json(res, 404, { error: 'not found' });
    let rel;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      return json(res, 400, { error: 'bad path' });
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(site, rel));
    if (!file.startsWith(normalize(site))) return json(res, 403, { error: 'no' });
    const hidden = (cfg.hidden || []).some((h) => rel.startsWith(h));
    if (hidden && cfg.ownerPage === false) return json(res, 404, { error: 'not found' });
    let f = file;
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f) && existsSync(f + '.html')) f += '.html';
    // an item page: /i/123 serves the item template
    if (!existsSync(f) && /^\/i\/\d{1,9}\/?$/.test(rel.replace(/index\.html$/, ''))) f = join(site, 'item.html');
    // before the reveal every public page shows the placeholder; the owner page stays reachable
    if (cfg.live === false && f.endsWith('.html') && !hidden) f = join(site, 'soon.html');
    if (!existsSync(f) || statSync(f).isDirectory()) {
      f = join(site, '404.html');
      if (!existsSync(f)) return json(res, 404, { error: 'not found' });
      res.writeHead(404, { 'content-type': TYPES['.html'] });
      return res.end(readFileSync(f));
    }
    const ext = extname(f);
    const headers = { 'content-type': TYPES[ext] || 'application/octet-stream', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
    headers['cache-control'] = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
    if (hidden) headers['x-robots-tag'] = 'noindex, nofollow';
    res.writeHead(200, headers);
    res.end(readFileSync(f));
  };
}

async function listen(server, cfg) {
  await new Promise((ok) => server.listen(Number(cfg.port ?? 8080), cfg.host || '127.0.0.1', ok));
}
const stopper = (server, extra = async () => {}) => async () => {
  const c = new Promise((ok) => server.close(ok));
  server.closeAllConnections();
  await c;
  await extra();
};

/// Before Tempus is deployed: the placeholder, the owner page, and the keeper's address for the owner page to show.
async function startSetup(cfg) {
  const { Wallet } = await import('ethers');
  const keeper = cfg.keeperKey ? new Wallet(cfg.keeperKey).address : null;
  if (keeper && keeper.toLowerCase() === LEAKED) throw new Error('refusing to run with the leaked wallet');
  const net = { ...ROBINHOOD, ...(cfg.net || {}) };
  const site = cfg.siteDir && existsSync(cfg.siteDir) ? cfg.siteDir : null;
  const serve = makeServe(site, { ...cfg, live: false });
  const conf = { setup: true, live: false, chainId: Number(cfg.chainId || 4663), tempus: null, stake: null, usdg: net.usdg, rpc: cfg.publicRpc || ROBINHOOD.rpc, keeper, ...(cfg.public || {}) };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/config') return json(res, 200, conf);
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, setup: true, keeper: keeper ? { address: keeper } : null });
    if (url.pathname.startsWith('/api/')) return json(res, 503, { error: 'Tempus is not deployed yet' });
    return serve(req, res, url);
  });
  await listen(server, cfg);
  (cfg.log || console.log)(`setup mode on ${server.address().port}`);
  return { server, setup: true, stop: stopper(server) };
}

/// One process: follows Ascend and every coin's pool, keeps ropes topped up, serves the API, the live stream and the site.

const FEED = ['function latestRoundData() view returns (uint80,int256,uint256,uint256,uint80)'];

/// One process: follows Tempus, ends overdue holds and sweeps fees to the stakers (the keeper), serves the API, the
/// live stream and the site.
export async function start(cfg) {
  if (!cfg.tempus) return startSetup(cfg);
  const log = cfg.log || ((...a) => console.log(new Date().toISOString(), ...a));
  const chainId = Number(cfg.chainId || 4663);
  const net = { ...ROBINHOOD, ...(cfg.net || {}) };
  const p = mkProvider(cfg.rpcUrl || net.rpc, chainId);
  const tempusAddr = getAddress(cfg.tempus);
  const stakeAddr = cfg.stake ? getAddress(cfg.stake) : null;
  const ix = new Indexer({ provider: p, tempus: tempusAddr, startBlock: Number(cfg.startBlock || 0), dataDir: cfg.dataDir || './data', fetchJson: cfg.fetchJson });
  const keeper = cfg.keeperKey ? new Wallet(cfg.keeperKey, p) : null;
  if (keeper && keeper.address.toLowerCase() === LEAKED) throw new Error('refusing to run with the leaked wallet');
  const lb = new Contract(tempusAddr, TEMPUS.abi, keeper || p);
  const site = cfg.siteDir && existsSync(cfg.siteDir) ? cfg.siteDir : null;
  const pub = cfg.public || {};
  let ethUsd = null, now = Math.floor(Date.now() / 1000), lastSyncOk = Date.now(), lastError = null, loops = 0, terms = {};
  const kdone = { expired: 0, swept: 0, failed: 0, lastError: null };

  const readTerms = async () => {
    const [owner, feeBps, paused, feeSink] = await Promise.all([lb.owner(), lb.feeBps(), lb.paused(), lb.feeSink()]);
    terms = { owner, feeBps: Number(feeBps), paused, feeSink };
  };
  const readPrice = async () => {
    if (!net.ethUsd) return;
    try {
      ethUsd = Number((await new Contract(net.ethUsd, FEED, p).latestRoundData())[1]) / 1e8;
    } catch {}
  };
  await ix.sync();
  await Promise.all([readTerms(), readPrice()]);
  now = Number((await p.send('eth_getBlockByNumber', ['latest', false])).timestamp);

  // the keeper: end holds past their deadline (the buyer gets their refund, the seller the deposit and the item back)
  // and send collected fees to the stakers. Both are open to anyone; the keeper just does them on time.
  const tickKeeper = async (force = false) => {
    if (!keeper) return;
    try {
      const fresh = async (fn, ...args) => {
        const nonce = Number(await p.send('eth_getTransactionCount', [keeper.address, 'pending']));
        const price = BigInt(await p.send('eth_gasPrice', []));
        const tx = await lb[fn](...args, { nonce, maxFeePerGas: price * 2n, maxPriorityFeePerGas: 0n });
        return tx.wait(1, 120000);
      };
      for (const L of ix.state.listings) {
        if (!L || L.state !== 'held' || L.deadline >= now) continue;
        try {
          await fresh('expire', L.n);
          kdone.expired++;
          log(`keeper ended overdue hold #${L.n}`);
        } catch (e) {
          kdone.failed++;
          kdone.lastError = `#${L.n}: ${e.shortMessage || e.message}`;
        }
      }
      if (terms.feeSink && !/^0x0+$/.test(terms.feeSink) && (force || loops % 150 === 0)) {
        for (const t of ['0x0000000000000000000000000000000000000000', net.usdg]) {
          const f = await lb.fees(t);
          const min = t === net.usdg ? 10n ** 6n : 2n * 10n ** 15n; // $1 of USDG (6 decimals), 0.002 ETH
          if (f < min) continue;
          try {
            await fresh('sweep', t);
            kdone.swept++;
          } catch (e) {
            kdone.failed++;
            kdone.lastError = `sweep: ${e.shortMessage || e.message}`;
          }
        }
      }
    } catch (e) {
      kdone.lastError = e.shortMessage || e.message;
    }
  };

  const streams = new Set();
  let pending = [];
  ix.onChange((fresh) => pending.push(...fresh));
  const view = (L, full = false) => {
    if (!L) return null;
    const v = { ...L, left: (BigInt(L.price) - BigInt(L.paid)).toString(), deposit: ((BigInt(L.price) * BigInt(L.depositBps) + 9999n) / 10000n).toString(), pct: Number((BigInt(L.paid) * 10000n) / BigInt(L.price)) / 100, secondsLeft: L.state === 'held' ? Math.max(0, L.deadline - now) : null };
    if (!full) delete v.payments;
    return v;
  };
  const statsView = () => ({ ...ix.state.stats, open: ix.state.listings.filter((l) => l?.state === 'open').length, holding: ix.state.listings.filter((l) => l?.state === 'held').length, ethUsd });

  const loop = async () => {
    try {
      await ix.sync();
      loops++;
      if (loops % 15 === 0) await Promise.all([readTerms(), readPrice()]);
      now = Number((await p.send('eth_getBlockByNumber', ['latest', false])).timestamp);
      lastSyncOk = Date.now();
      lastError = null;
      if (pending.length) {
        const f = pending;
        pending = [];
        const touched = [...new Set(f.map((e) => e.listing))].map((n) => view(ix.state.listings[n]));
        const msg = `data: ${JSON.stringify({ events: f, listings: touched, stats: statsView(), chainTime: now })}\n\n`;
        for (const r of streams) r.write(msg);
      }
      if (loops % 5 === 0) await tickKeeper();
    } catch (e) {
      lastError = e.shortMessage || e.message;
    }
  };
  const timer = setInterval(loop, Number(cfg.pollMs || 4000));

  const api = async (req, res, url) => {
    const path = url.pathname, q = url.searchParams;
    if (path === '/api/health') return json(res, 200, { ok: Date.now() - lastSyncOk < 60000, block: ix.state.lastBlock, chainTime: now, error: lastError, keeper: keeper ? { address: keeper.address, ...kdone } : null });
    if (path === '/api/config') return json(res, 200, { live: cfg.live !== false, chainId, tempus: tempusAddr, stake: stakeAddr, usdg: net.usdg, startBlock: Number(cfg.startBlock || 0), rpc: cfg.publicRpc || ROBINHOOD.rpc, keeper: keeper?.address || null, ...terms, ethUsd, ...pub });
    if (path === '/api/stats') return json(res, 200, statsView());
    if (path === '/api/listings') {
      const st = q.get('state'), kind = q.get('kind'), who = q.get('who')?.toLowerCase();
      let list = ix.state.listings.filter(Boolean);
      if (st) list = list.filter((l) => st.split(',').includes(l.state));
      if (kind) list = list.filter((l) => ['token', 'nft', 'edition'][l.kind] === kind);
      if (who) list = list.filter((l) => l.seller.toLowerCase() === who || l.buyer?.toLowerCase() === who);
      const sort = q.get('sort') || 'new';
      list.sort(sort === 'progress' ? (a, b) => view(b).pct - view(a).pct : sort === 'ending' ? (a, b) => (a.deadline || 9e15) - (b.deadline || 9e15) : (a, b) => b.n - a.n);
      return json(res, 200, { listings: list.slice(0, Math.min(500, Number(q.get('n') || 120))).map((l) => view(l)), stats: statsView(), chainTime: now });
    }
    if (path.startsWith('/api/listing/')) {
      const L = ix.state.listings[Number(path.slice(13))];
      if (!L) return json(res, 404, { error: 'no such listing' });
      return json(res, 200, { listing: view(L, true), activity: ix.state.activity.filter((e) => e.listing === L.n).slice(0, 60), chainTime: now });
    }
    if (path === '/api/activity') return json(res, 200, { activity: ix.state.activity.slice(0, Math.min(200, Number(q.get('n') || 50))), chainTime: now });
    if (path === '/api/describe') {
      // what an item is, before listing it (the list form shows it)
      const asset = q.get('asset'), kind = Number(q.get('kind')), id = q.get('id') || '0';
      if (!isAddress(asset) || ![0, 1, 2].includes(kind) || !/^\d{1,78}$/.test(id)) return json(res, 400, { error: 'bad item' });
      return json(res, 200, await describe(p, kind, asset, BigInt(id), { fetchJson: cfg.fetchJson }));
    }
    if (path === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ events: ix.state.activity.slice(0, 30).reverse(), listings: [], stats: statsView(), chainTime: now, snapshot: true })}\n\n`);
      streams.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => (clearInterval(ping), streams.delete(res)));
      return;
    }
    return json(res, 404, { error: 'not found' });
  };

  const serve = makeServe(site, cfg);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      return serve(req, res, url);
    } catch (e) {
      json(res, 500, { error: e.shortMessage || e.message });
    }
  });
  await listen(server, cfg);
  log(`listening on ${server.address().port}`);
  return {
    server, indexer: ix, keeper: keeper && { address: keeper.address, tick: tickKeeper, done: kdone }, tick: loop,
    stop: stopper(server, async () => {
      clearInterval(timer);
      for (const r of streams) r.end();
      p.destroy();
    }),
  };
}

// Launcher helpers: keygen FILE, address FILE, withdraw FILE 0xTO. The keeper key lives only in that file on the server.
async function cli(cmd, args) {
  const { Wallet, JsonRpcProvider } = await import('ethers');
  const { writeFileSync } = await import('node:fs');
  if (cmd === 'keygen') {
    if (existsSync(args[0])) return;
    writeFileSync(args[0], Wallet.createRandom().privateKey + '\n', { mode: 0o600 });
    return;
  }
  const w = new Wallet(readFileSync(args[0], 'utf8').trim());
  if (cmd === 'address') return console.log(w.address);
  if (cmd === 'withdraw') {
    const to = getAddress(args[1]);
    if (to.toLowerCase() === LEAKED) throw new Error('that address is blocked');
    const p = new JsonRpcProvider(process.env.RPC_URL || ROBINHOOD.rpc, Number(process.env.CHAIN_ID || 4663), { staticNetwork: true });
    const k = w.connect(p);
    const bal = await p.getBalance(k.address);
    const fee = await p.getFeeData();
    const gas = 21000n * ((fee.maxFeePerGas || fee.gasPrice || 1000000000n) * 2n);
    if (bal <= gas) return console.log('Nothing to send back: the keeper has only enough for gas.');
    const tx = await k.sendTransaction({ to, value: bal - gas, gasLimit: 21000n });
    await tx.wait();
    console.log(`Sent ${Number(bal - gas) / 1e18} ETH to ${to}. Transaction ${tx.hash}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}` && ['keygen', 'address', 'withdraw'].includes(process.argv[2])) {
  cli(process.argv[2], process.argv.slice(3)).catch((e) => {
    console.error(e.shortMessage || e.message);
    process.exit(1);
  });
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const env = process.env;
  const keyFile = env.KEEPER_KEY_FILE;
  start({
    rpcUrl: env.RPC_URL || ROBINHOOD.rpc,
    chainId: env.CHAIN_ID || 4663,
    tempus: env.TEMPUS,
    stake: env.STAKE,
    startBlock: env.START_BLOCK || 0,
    dataDir: env.DATA_DIR || './data',
    siteDir: env.SITE_DIR || './site',
    port: env.PORT || 8080,
    host: env.HOST || '127.0.0.1',
    keeperKey: keyFile && existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : undefined,
    hidden: ['/owner'],
    live: env.LIVE === '1',
    ownerPage: env.OWNER_PAGE !== '0',
    publicRpc: env.PUBLIC_RPC || undefined,
    public: { x: env.PUBLIC_X || '', ca: env.PUBLIC_CA || '', github: env.PUBLIC_GITHUB || '' },
  }).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
