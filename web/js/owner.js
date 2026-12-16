// Owner page: deploy Tempus and the staking contract from your wallet, connect TEMPUS, change settings.
// Every action is a wallet signature; this page never sees a key.
import { initChrome } from './chrome.js';
import { W, LEAKED, connectButton, contract, useRpc, run, say, tempusAbi, stakeAbi, tempusBytecode, stakeBytecode, short } from './wallet.js';
import { ContractFactory, parseEther, formatEther, formatUnits, isAddress, getAddress } from 'ethers';

const $ = (s) => document.querySelector(s);
const q = (n) => document.querySelector(`[name=${n}]`);
const cfg = await initChrome();
useRpc(cfg.rpc, cfg.chainId);
const USDG = cfg.usdg || '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
const ZERO = '0x0000000000000000000000000000000000000000';
const addr = (v) => {
  if (!isAddress(v)) throw new Error('That is not an address.');
  if (v.toLowerCase() === LEAKED) throw new Error('That address is blocked: its key is leaked.');
  return getAddress(v);
};

connectButton($('[data-connect]'), cfg, async (a) => {
  $('[data-who]').textContent = `Connected as ${a}.`;
  if (!cfg.tempus || location.hash === '#deploy') return ($('[data-deploy]').hidden = false);
  const t = contract(cfg.tempus, tempusAbi);
  const owner = await t.owner();
  if (owner.toLowerCase() !== a.toLowerCase()) return say($('[data-s0]'), `This wallet is not the owner (${short(owner)}).`, 'err');
  token();
  admin(t);
}, $('[data-s0]'));

// ---------------------------------------------------------------- deploy
$('[data-go-deploy]').onclick = async () => {
  const st = $('[data-s1]');
  try {
    say(st, '1 of 3 · Confirm the Tempus contract in your wallet…');
    const t = await new ContractFactory(tempusAbi, tempusBytecode, W.signer).deploy(W.account, USDG);
    say(st, '1 of 3 · Waiting for the chain…');
    const r = await t.deploymentTransaction().wait();
    const ta = await t.getAddress();
    say(st, '2 of 3 · Confirm the staking contract in your wallet…');
    const s = await new ContractFactory(stakeAbi, stakeBytecode, W.signer).deploy(W.account, USDG);
    say(st, '2 of 3 · Waiting for the chain…');
    await s.deploymentTransaction().wait();
    const sa = await s.getAddress();
    say(st, '3 of 3 · Confirm sending fees to the stakers…');
    await (await contract(ta, tempusAbi).setFeeSink(sa)).wait();
    const code = 'TP1.' + btoa(JSON.stringify({ tempus: ta, stake: sa, block: r.blockNumber, chainId: Number(cfg.chainId || 4663) })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    $('[data-codev]').textContent = code;
    $('[data-code]').hidden = false;
    $('[data-copycode]').onclick = () => navigator.clipboard.writeText(code).then(() => ($('[data-copycode]').textContent = 'Copied'));
    say(st, `Done. Tempus ${ta}, staking ${sa}. Fees go to stakers.`, 'ok');
  } catch (e) {
    say(st, e.shortMessage || e.message, 'err');
  }
};

// ---------------------------------------------------------------- TEMPUS
async function token() {
  if (!cfg.stake) return;
  const s = contract(cfg.stake, stakeAbi);
  const t = await s.token();
  $('[data-token]').hidden = false;
  if (t !== ZERO) {
    $('[data-tokenstate]').textContent = `Staking is on for ${t}.`;
    $('[data-go-token]').hidden = true;
    q('tok').closest('label').hidden = true;
    return;
  }
  $('[data-go-token]').onclick = async () => {
    const st = $('[data-s2]');
    try {
      const a = addr(q('tok').value.trim());
      if (await run(st, [['Turn on staking for TEMPUS', () => s.setToken(a)]])) say(st, `Staking is on. Put the CA on the site: bash tempus-launch.sh ca ${a}`, 'ok');
    } catch (e) {
      say(st, e.shortMessage || e.message, 'err');
    }
  };
}

// ---------------------------------------------------------------- settings
async function admin(t) {
  $('[data-admin]').hidden = false;
  const st = $('[data-s3]');
  const load = async () => {
    const [paused, fee, sink, fe, fu, usdgOk] = await Promise.all([t.paused(), t.feeBps(), t.feeSink(), t.fees(ZERO), t.fees(USDG), t.payable_(USDG)]);
    $('[data-state]').innerHTML = [['Tempus', cfg.tempus], ['Staking', cfg.stake || '–'], ['Fees go to', sink], ['Fee', `${Number(fee) / 100}%`], ['New listings', paused ? 'paused' : 'open'], ['USDG prices', usdgOk ? 'allowed' : 'off'], ['Fees waiting', `${formatEther(fe)} ETH + ${formatUnits(fu, 6)} USDG`]].map(([k, v]) => `<dt>${k}</dt><dd><code>${v}</code></dd>`).join('');
    $('[data-pause]').textContent = paused ? 'Open new listings' : 'Pause new listings';
    $('[data-pause]').onclick = () => run(st, [[paused ? 'Open new listings' : 'Pause new listings', () => t.setPaused(!paused)]]).then(load);
    q('fee').value = String(fee);
    try {
      const h = await (await fetch('/api/health')).json();
      if (h.keeper) {
        const bal = await W.provider.getBalance(h.keeper.address);
        $('[data-keeper]').textContent = `Keeper ${h.keeper.address} holds ${Number(formatEther(bal)).toFixed(5)} ETH. Holds ended after their deadline: ${h.keeper.expired ?? 0}. Fee sweeps: ${h.keeper.swept ?? 0}.${h.keeper.lastError ? ' Last issue: ' + h.keeper.lastError : ''}`;
        $('[data-fund]').onclick = () => run(st, [['Send ETH to the keeper', () => W.signer.sendTransaction({ to: h.keeper.address, value: parseEther(q('fund').value || '0') })]]).then(load);
      }
    } catch {}
  };
  await load();
  const go = (label, fn) => async () => {
    try {
      await run(st, [[label, fn]]);
      await load();
    } catch (e) {
      say(st, e.message, 'err');
    }
  };
  $('[data-fee]').onclick = go('Set the fee', () => { const b = +q('fee').value; if (!(b >= 0 && b <= 300)) throw new Error('The fee can be 0 to 300 (3%).'); return t.setFee(b); });
  $('[data-sweep]').onclick = go('Send fees to stakers', async () => { const [fe, fu] = await Promise.all([t.fees(ZERO), t.fees(USDG)]); if (fe > 0n) return t.sweep(ZERO); if (fu > 0n) return t.sweep(USDG); throw new Error('No fees waiting.'); });
  $('[data-allow]').onclick = go('Allow a payment token', () => t.allowPayToken(addr(q('ptok').value.trim()), true));
  $('[data-sink]').onclick = go('Change where fees go', () => t.setFeeSink(addr(q('sink').value.trim())));
  $('[data-own]').onclick = go('Propose new owner', () => t.proposeOwner(addr(q('nown').value.trim())));
}
