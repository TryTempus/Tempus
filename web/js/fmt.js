// Amounts and times, the same way everywhere.
import { formatUnits } from 'ethers';
export const ZERO = '0x0000000000000000000000000000000000000000';
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
export const isEth = (t) => !t || t.toLowerCase() === ZERO;
export const unit = (payToken, cfg) => (isEth(payToken) ? 'ETH' : payToken?.toLowerCase() === cfg?.usdg?.toLowerCase() ? 'USDG' : 'tokens');
export const decs = (payToken, cfg) => (isEth(payToken) ? 18 : payToken?.toLowerCase() === cfg?.usdg?.toLowerCase() ? 6 : 18);
export function amt(v, payToken, cfg, { unitless = false } = {}) {
  const n = Number(formatUnits(BigInt(v || 0), decs(payToken, cfg)));
  const d = isEth(payToken) ? (n >= 100 ? 2 : n >= 1 ? 3 : 4) : 2;
  const s = n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: isEth(payToken) ? Math.min(2, d) : 2 });
  return unitless ? s : `${s} ${unit(payToken, cfg)}`;
}
export function itemAmount(L) {
  if (L.kind === 0) {
    const d = L.meta?.decimals ?? 18;
    const n = Number(formatUnits(BigInt(L.amount), d));
    return `${n.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${L.meta?.symbol || L.meta?.name || 'tokens'}`;
  }
  if (L.kind === 2) return `${L.amount} × ${L.meta?.name || 'edition'}`;
  return L.meta?.name || `Item #${L.id}`;
}
export function left(sec) {
  if (sec == null) return '';
  if (sec <= 0) return 'deadline passed';
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h left` : h ? `${h}h ${m}m left` : `${m}m left`;
}
export const when = (t) => {
  const s = Math.max(0, Date.now() / 1000 - t);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};
export const date = (t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/// a CSS background for an item: its picture, or a generated one
export function thumbStyle(L) {
  if (L.meta?.image && /^https:\/\//.test(L.meta.image)) return `background:#16181c url("${esc(L.meta.image)}") center/cover`;
  const p = [['#1b2a44', '#c4602c', '#f2d08a'], ['#12243a', '#3dd6c4', '#e8e4da'], ['#1b1230', '#c2a3ff', '#ff7aa8'], ['#1a1406', '#e3b54a', '#ff3b30'], ['#0f1d33', '#7cc6ff', '#fff1c7'], ['#33120a', '#ff9e6d', '#9de3c8']][L.n % 6];
  return `background:radial-gradient(circle at 38% 42%,${p[2]} 0 14%,transparent 15%),linear-gradient(135deg,${p[0]},${p[1]})`;
}
