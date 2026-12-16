import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { JsonRpcProvider, Contract, Interface } from 'ethers';

const here = new URL('.', import.meta.url);
export const TEMPUS = JSON.parse(readFileSync(new URL('tempus.json', here)));
export const STAKE = JSON.parse(readFileSync(new URL('stake.json', here)));
export const iface = new Interface(TEMPUS.abi);
export const provider = (url, chainId) => new JsonRpcProvider(url, chainId, { staticNetwork: true, batchMaxCount: 20 });
const KIND = ['token', 'nft', 'edition'];
const STATE = ['none', 'open', 'held', 'done', 'closed'];

const META_ABI = [
  'function name() view returns (string)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)',
  'function tokenURI(uint256) view returns (string)', 'function uri(uint256) view returns (string)',
];

/// What an item is, for showing it: a token's name and decimals, an NFT's name and picture from its metadata.
/// Metadata comes from outside (IPFS or the collection's server), so it is fetched with a timeout and a size cap,
/// and only plain fields are kept.
export async function describe(p, kind, asset, id, { fetchJson = defaultFetch } = {}) {
  const c = new Contract(asset, META_ABI, p);
  const safe = async (f, d) => { try { return await f(); } catch { return d; } };
  const out = { kind: KIND[kind] ?? kind, asset, id: String(id) };
  out.collection = await safe(() => c.name(), '');
  out.symbol = await safe(() => c.symbol(), '');
  if (kind === 0) {
    out.decimals = Number(await safe(() => c.decimals(), 18n));
    out.name = out.collection || out.symbol;
    return out;
  }
  let uri = kind === 1 ? await safe(() => c.tokenURI(id), '') : await safe(() => c.uri(id), '');
  if (kind === 2 && uri.includes('{id}')) uri = uri.replace('{id}', BigInt(id).toString(16).padStart(64, '0'));
  const m = await safe(() => fetchJson(uri), null);
  const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
  out.name = str(m?.name, 120) || `${out.collection || 'Item'} #${id}`;
  out.description = str(m?.description, 400);
  out.image = gateway(str(m?.image || m?.image_url, 600));
  return out;
}

export function gateway(u) {
  if (!u) return '';
  if (u.startsWith('ipfs://')) return 'https://ipfs.io/ipfs/' + u.slice(7).replace(/^ipfs\//, '');
  if (u.startsWith('ar://')) return 'https://arweave.net/' + u.slice(5);
  if (/^https:\/\//.test(u) || /^data:image\//.test(u)) return u;
  return '';
}

async function defaultFetch(uri) {
  if (!uri) return null;
  if (uri.startsWith('data:application/json')) {
    const [, body] = uri.split(',', 2);
    return JSON.parse(uri.includes(';base64') ? Buffer.from(body, 'base64').toString() : decodeURIComponent(body));
  }
  const url = gateway(uri);
  if (!url.startsWith('https://')) return null;
  // never let a listing point the server at itself or a private network
  const host = new URL(url).hostname;
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host) || /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.includes(':') || /^\d+$/.test(host)) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'follow' });
    const text = (await r.text()).slice(0, 200_000);
    return JSON.parse(text);
  } finally {
    clearTimeout(t);
  }
}

/// Follows every listing, hold and payment on the Tempus contract. State is kept on disk.
export class Indexer {
  constructor({ provider: p, tempus, startBlock = 0, dataDir, fetchJson }) {
    this.p = p;
    this.tempus = tempus.toLowerCase();
    this.fetchJson = fetchJson;
    this.chunk = 5000;
    this.listeners = new Set();
    mkdirSync(dataDir, { recursive: true });
    this.file = join(dataDir, 'state.json');
    try {
      const s = JSON.parse(readFileSync(this.file, 'utf8'));
      this.state = s.tempus === this.tempus ? s : null;
    } catch {
      this.state = null;
    }
    this.state ||= { tempus: this.tempus, lastBlock: Math.max(0, startBlock - 1), listings: [], activity: [], stats: { listed: 0, held: 0, done: 0, walked: 0, volume: {} } };
    this.times = new Map();
  }

  onChange(f) {
    this.listeners.add(f);
  }

  save() {
    writeFileSync(this.file + '.tmp', JSON.stringify(this.state));
    renameSync(this.file + '.tmp', this.file);
  }

  async time(n) {
    if (!this.times.has(n)) {
      const b = await this.p.send('eth_getBlockByNumber', ['0x' + n.toString(16), false]);
      this.times.set(n, Number(b?.timestamp ?? Math.floor(Date.now() / 1000)));
      if (this.times.size > 4000) this.times.delete(this.times.keys().next().value);
    }
    return this.times.get(n);
  }

  async sync() {
    const top = Number(await this.p.send('eth_blockNumber', []));
    let from = this.state.lastBlock + 1;
    const fresh = [];
    while (from <= top) {
      const to = Math.min(top, from + this.chunk - 1);
      let logs;
      try {
        logs = await this.p.getLogs({ address: this.tempus, fromBlock: from, toBlock: to });
      } catch (e) {
        if (this.chunk > 20) {
          this.chunk = Math.floor(this.chunk / 2);
          continue;
        }
        throw e;
      }
      for (const l of logs) {
        const e = await this.apply(l);
        if (e) fresh.push(e);
      }
      this.state.lastBlock = to;
      from = to + 1;
      if (this.chunk < 50000) this.chunk = Math.floor(this.chunk * 1.5);
    }
    if (fresh.length) {
      this.state.activity.unshift(...fresh.reverse());
      this.state.activity.length = Math.min(this.state.activity.length, 500);
      this.save();
      for (const f of this.listeners) f(fresh, this.state);
    }
    return fresh.length;
  }

  async apply(l) {
    let ev;
    try {
      ev = iface.parseLog(l);
    } catch {
      return null;
    }
    if (!ev) return null;
    const a = ev.args;
    const t = await this.time(l.blockNumber);
    const n = a.listing != null ? Number(a.listing) : null;
    const L = n != null ? this.state.listings[n] : null;
    const base = { t, tx: l.transactionHash, listing: n };
    switch (ev.name) {
      case 'Listed': {
        const meta = await describe(this.p, Number(a.kind), a.asset, a.id, { fetchJson: this.fetchJson });
        this.state.listings[n] = {
          n, seller: a.seller, kind: Number(a.kind), asset: a.asset, id: a.id.toString(), amount: a.amount.toString(), payToken: a.payToken,
          price: a.price.toString(), depositBps: Number(a.depositBps), term: Number(a.term), state: 'open', buyer: null, paid: '0', deadline: 0,
          listedAt: t, reservedAt: 0, doneAt: 0, payments: [], meta,
        };
        this.state.stats.listed++;
        return { ...base, kind: 'listed', seller: a.seller, name: meta.name, price: a.price.toString(), payToken: a.payToken };
      }
      case 'Delisted':
        if (L) L.state = 'closed';
        return { ...base, kind: 'delisted', name: L?.meta?.name };
      case 'Reserved':
        if (L) Object.assign(L, { state: 'held', buyer: a.buyer, deadline: Number(a.deadline), reservedAt: t });
        this.state.stats.held++;
        return { ...base, kind: 'reserved', buyer: a.buyer, name: L?.meta?.name, deposit: a.deposit.toString() };
      case 'Paid':
        if (L) {
          L.paid = a.paid.toString();
          L.payments.push([t, a.amount.toString(), a.from]);
          if (L.payments.length > 200) L.payments.shift();
        }
        return { ...base, kind: 'paid', from: a.from, amount: a.amount.toString(), paid: a.paid.toString(), name: L?.meta?.name, pct: L ? Number((BigInt(a.paid) * 10000n) / BigInt(L.price)) / 100 : null };
      case 'Completed':
        if (L) Object.assign(L, { state: 'done', doneAt: t });
        this.state.stats.done++;
        if (L) {
          const v = this.state.stats.volume;
          v[L.payToken] = (BigInt(v[L.payToken] || 0) + BigInt(L.price)).toString();
        }
        return { ...base, kind: 'home', buyer: a.buyer, name: L?.meta?.name };
      case 'Walked':
        if (L) L.state = 'closed';
        this.state.stats.walked++;
        return { ...base, kind: a.expired ? 'expired' : 'walked', buyer: a.buyer, refund: a.refund.toString(), name: L?.meta?.name };
      case 'HoldMoved':
        if (L) L.buyer = a.to;
        return { ...base, kind: 'moved', from: a.from, to: a.to, name: L?.meta?.name };
    }
    return null;
  }
}
