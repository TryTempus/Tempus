// Header on every page: the contract address and X first, with a copy button. Reads /api/config once.
let cfgP = null;
export function config() {
  return (cfgP ||= fetch('/api/config').then((r) => (r.ok ? r.json() : Promise.reject())).catch(() => ({ demo: true, chainId: 4663 })));
}
export async function initChrome() {
  const cfg = await config();
  const ca = document.querySelector('[data-ca]');
  if (ca) {
    const t = ca.querySelector('[data-ca-text]'), b = ca.querySelector('[data-copy]');
    if (cfg.ca) {
      t.textContent = `${cfg.ca.slice(0, 6)}…${cfg.ca.slice(-4)}`;
      t.title = cfg.ca;
      b.hidden = false;
      b.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(cfg.ca); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy'), 1400); } catch {}
      });
    } else {
      t.textContent = 'coming soon';
      b.hidden = true;
    }
  }
  for (const x of document.querySelectorAll('[data-x]')) {
    if (cfg.x) { x.href = cfg.x; x.hidden = false; x.querySelector('[data-x-handle]') && (x.querySelector('[data-x-handle]').textContent = '@' + cfg.x.split('/').pop()); }
    else x.hidden = true;
  }
  for (const g of document.querySelectorAll('[data-gh]')) if (cfg.github) { g.href = cfg.github; g.hidden = false; }
  for (const a of document.querySelectorAll('[data-contract]')) {
    if (cfg.tempus) { a.textContent = `${cfg.tempus.slice(0, 6)}…${cfg.tempus.slice(-4)}`; a.href = `https://robinhoodchain.blockscout.com/address/${cfg.tempus}`; a.title = cfg.tempus; }
  }
  const here = location.pathname.replace(/\/$/, '') || '/';
  for (const a of document.querySelectorAll('header nav a[href]')) if (a.getAttribute('href') === here) a.setAttribute('aria-current', 'page');
  return cfg;
}
