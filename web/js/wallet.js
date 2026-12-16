// Wallets: every installed wallet shows up (EIP-6963), the chain gets switched or added, and transactions run with
// plain-language status. The page never sees a key; the wallet signs.
import { BrowserProvider, JsonRpcProvider, Contract, Interface, getAddress } from 'ethers';
import TEMPUS from '../../server/lib/tempus.json';
import STAKE from '../../server/lib/stake.json';

export const LEAKED = '0xf73df072ac0c1cbab5f76ba0588d47b406d14fa8';
export const tempusAbi = TEMPUS.abi, stakeAbi = STAKE.abi, tempusBytecode = TEMPUS.bytecode, stakeBytecode = STAKE.bytecode;
export const ERC20 = ['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function decimals() view returns (uint8)', 'function symbol() view returns (string)'];
export const ERC721 = ['function approve(address,uint256)', 'function getApproved(uint256) view returns (address)', 'function isApprovedForAll(address,address) view returns (bool)', 'function setApprovalForAll(address,bool)', 'function ownerOf(uint256) view returns (address)'];
export const ERC1155 = ['function isApprovedForAll(address,address) view returns (bool)', 'function setApprovalForAll(address,bool)', 'function balanceOf(address,uint256) view returns (uint256)'];
const ifaces = [new Interface(TEMPUS.abi), new Interface(STAKE.abi)];
export const W = { provider: null, signer: null, account: null, eth: null };
export const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const wallets = new Map();
window.addEventListener('eip6963:announceProvider', (e) => wallets.set(e.detail.info.uuid, e.detail));
window.dispatchEvent(new Event('eip6963:requestProvider'));

const ERRORS = {
  NotOwner: 'Only the owner can do that.', Leaked: 'That address is blocked: its key is known to be leaked.', IsPaused: 'New listings are paused right now.',
  BadParams: 'One of the values is out of range.', BadState: 'This listing has already moved on. Refresh to see where it is.', NotSeller: 'Only the seller can do that.',
  NotBuyer: 'Only the buyer can do that.', WrongValue: 'The amount sent did not match. Try again.', TooLate: 'The deadline has passed, so payments are closed.',
  NotYet: 'The deadline hasn’t passed yet.', SendFailed: 'A payment could not be sent.', AlreadySet: 'That is already set.', NoToken: 'Staking opens once TEMPUS is launched.', Nothing: 'Nothing to do yet.',
};
export function why(e) {
  const data = e?.data || e?.info?.error?.data || e?.error?.data || e?.revert?.data;
  if (typeof data === 'string' && data.length >= 10) {
    for (const i of ifaces) {
      try {
        const d = i.parseError(data);
        if (d) return ERRORS[d.name] || d.name;
      } catch {}
    }
  }
  if (e?.code === 'ACTION_REJECTED' || e?.code === 4001) return 'You cancelled it in your wallet.';
  if (/insufficient funds/i.test(e?.message || '')) return 'Not enough ETH in this wallet for that plus gas.';
  return e?.shortMessage || e?.reason || e?.message || String(e);
}

function pick() {
  const list = [...wallets.values()];
  if (!list.length && window.ethereum) return Promise.resolve({ provider: window.ethereum });
  if (list.length === 1) return Promise.resolve(list[0]);
  if (!list.length) return Promise.reject(new Error('No wallet found. Install a browser wallet such as MetaMask or Rabby.'));
  return new Promise((ok, bad) => {
    const d = document.createElement('dialog');
    d.innerHTML = `<h2 style="font:400 30px var(--serif);margin:0">Choose a wallet</h2><div class="wallets">${list.map((w, i) => `<button type="button" data-i="${i}"><img src="${esc(w.info.icon)}" alt="">${esc(w.info.name)}</button>`).join('')}</div><p style="margin:14px 0 0"><button class="btn sm" type="button" data-x>Cancel</button></p>`;
    document.body.append(d);
    d.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      d.close();
      d.remove();
      b.dataset.x != null ? bad(new Error('cancelled')) : ok(list[+b.dataset.i]);
    });
    d.showModal();
  });
}

export async function connect(chainId = 4663) {
  const w = await pick();
  const eth = w.provider;
  await eth.request({ method: 'eth_requestAccounts' });
  const hex = '0x' + Number(chainId).toString(16);
  if (Number(await eth.request({ method: 'eth_chainId' })) !== Number(chainId)) {
    try {
      await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] });
    } catch (e) {
      if (e.code === 4902 || /unrecognized|not added/i.test(e.message || ''))
        await eth.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hex, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'], blockExplorerUrls: ['https://robinhoodchain.blockscout.com'] }] });
      else throw e;
    }
  }
  W.eth = eth;
  W.provider = new BrowserProvider(eth, 'any');
  W.signer = await W.provider.getSigner();
  W.account = getAddress(await W.signer.getAddress());
  if (W.account.toLowerCase() === LEAKED) {
    W.signer = null;
    throw new Error('This wallet’s key is known to be leaked, so Tempus will not use it. Switch to another wallet.');
  }
  eth.on?.('accountsChanged', () => location.reload());
  eth.on?.('chainChanged', () => location.reload());
  return W.account;
}

export function say(el, msg, kind = '') {
  if (!el) return;
  el.textContent = msg;
  el.className = `status ${kind}`;
}

/// runs transactions in order, saying what each one is for
export async function run(el, steps) {
  if (!W.signer) return say(el, 'Connect your wallet first.', 'err'), null;
  let last = null;
  try {
    for (const [label, send] of steps) {
      say(el, `${label}: confirm in your wallet…`);
      const tx = await send();
      if (!tx) continue;
      say(el, `${label}: waiting for the chain…`);
      last = await tx.wait();
      if (last.status !== 1) throw new Error(`${label} failed`);
    }
    say(el, 'Done.', 'ok');
    return last || true;
  } catch (e) {
    say(el, why(e), 'err');
    return null;
  }
}

let RO = null;
/// a read-only connection for pages that show chain data before a wallet connects
export const useRpc = (url, chainId = 4663) => { if (url && !RO) RO = new JsonRpcProvider(url, chainId, { staticNetwork: true }); };
export const contract = (addr, abi, runner = W.signer || W.provider || RO) => new Contract(addr, abi, runner);

export function connectButton(btn, cfg, onReady, statusEl) {
  btn.addEventListener('click', async () => {
    try {
      btn.disabled = true;
      const a = await connect(cfg.chainId || 4663);
      btn.textContent = short(a);
      await onReady?.(a);
    } catch (e) {
      btn.disabled = false;
      if (e.message !== 'cancelled') say(statusEl, why(e), 'err');
    }
  });
}
