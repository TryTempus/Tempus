// Stake TEMPUS, earn the fees: 2% of every completed layaway and of every kept deposit, paid in ETH and USDG.
import { parseUnits, formatUnits } from 'ethers';
import { initChrome } from './chrome.js';
import { createWorld, still } from './scene.js';
import { W as WAL, connectButton, contract, useRpc, run, say, stakeAbi, tempusAbi, ERC20 } from './wallet.js';
import { ZERO } from './fmt.js';

const $ = (id) => document.getElementById(id);
const cfg = await initChrome();
useRpc(cfg.rpc, cfg.chainId);

const G = createWorld($('gl'));
if (G) {
  G.chart.visible = false;
  const { V, blocks } = G;
  blocks.forEach((b, i) => { if (i > 0 && i < 7) { b.visible = true; b.position.copy(G.slot(i - 1)); } });
  G.loop((t) => {
    const amb = still ? 0 : 1, a = t * 0.07 * amb;
    G.aim(V(4.5 + Math.sin(a) * 3, 5.2, 12.5 + Math.cos(a)), V(2.2, 1.4, 2), t, amb);
    G.item.position.set(0, 2.15 + Math.sin(t * 1.1) * 0.06 * amb, 2);
    G.item.rotation.y = t * 0.3 * amb;
    G.setBar(0.5 + 0.5 * Math.sin(t * 0.4) * amb);
  });
}

const fx = (v, d, p = 4) => Number(formatUnits(v, d)).toLocaleString('en-US', { maximumFractionDigits: p });
let token = null, dec = 18, sym = 'TEMPUS';

async function refresh() {
  if (!cfg.stake) return;
  const s = contract(cfg.stake, stakeAbi);
  const t = await s.token().catch(() => ZERO);
  const total = await s.totalStaked().catch(() => 0n);
  let waitE = 0n, waitU = 0n;
  if (cfg.tempus) {
    const lb = contract(cfg.tempus, tempusAbi);
    [waitE, waitU] = await Promise.all([lb.fees(ZERO).catch(() => 0n), lb.fees(cfg.usdg).catch(() => 0n)]);
  }
  $('total').textContent = t === ZERO ? '–' : `${fx(total, 18, 0)} ${sym}`;
  $('waiting').textContent = `${fx(waitE, 18)} ETH + ${fx(waitU, 6, 2)} USDG`;
  if (t === ZERO) {
    $('state').textContent = 'Staking opens once TEMPUS is launched and connected here. Fees collected before then are kept for the first stakers.';
    $('acts').hidden = true;
    return;
  }
  token = contract(t, ERC20);
  dec = Number(await token.decimals().catch(() => 18n));
  sym = await token.symbol().catch(() => 'TEMPUS');
  $('state').textContent = 'Stake any amount. Fees arrive in ETH and USDG; claim them any time. Unstake any time, with no lock-up.';
  if (!WAL.account) return;
  const [bal, mine, [pe, pu]] = await Promise.all([token.balanceOf(WAL.account), s.staked(WAL.account), s.pending(WAL.account)]);
  $('bal').textContent = `${fx(bal, dec, 2)} ${sym}`;
  $('mine').textContent = `${fx(mine, dec, 2)} ${sym}`;
  $('earn').textContent = `${fx(pe, 18, 6)} ETH + ${fx(pu, 6, 2)} USDG`;
  $('acts').hidden = false;
  $('cn').hidden = true;
}

const msg = $('msg');
connectButton($('cn'), cfg, refresh, msg);
$('stake').onclick = async () => {
  let v;
  try { v = parseUnits($('amt').value.trim(), dec); } catch { return say(msg, 'Enter an amount.', 'err'); }
  if (v <= 0n) return say(msg, 'Enter an amount.', 'err');
  const steps = [];
  if ((await token.allowance(WAL.account, cfg.stake)) < v) steps.push([`Allowing staking to take ${sym}`, () => token.approve(cfg.stake, v)]);
  steps.push(['Staking', () => contract(cfg.stake, stakeAbi).stake(v)]);
  if (await run(msg, steps)) refresh();
};
$('unstake').onclick = async () => {
  let v;
  try { v = parseUnits($('amt').value.trim(), dec); } catch { return say(msg, 'Enter an amount.', 'err'); }
  if (await run(msg, [['Unstaking', () => contract(cfg.stake, stakeAbi).unstake(v)]])) refresh();
};
$('claim').onclick = async () => { if (await run(msg, [['Claiming', () => contract(cfg.stake, stakeAbi).claim()]])) refresh(); };
if (!cfg.stake) $('state').textContent = 'Staking opens once Tempus is live.';
refresh();
setInterval(refresh, 20000);
