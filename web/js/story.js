// The whole deal as one function of a story position st (0 = the opening view … 8 = the mark): camera, item,
// payments, chart and labels. The home page drives st by scroll; the promo film drives it by time.
import { sm, SELL, BUY } from './scene.js';

export function makeStory(W, L, still = false) {
  const { V, item, blocks, slot, atBuyer, atSeller, lockP, pts, N, X1, dpts, curve, line, IDX, down, DIDX, lineM, downM, head, gl, dot, gapM, setDraw, chart, logo, LOGO, VC, VS, edgeM, glass, vault, setBar, put, mcur } = W;
  blocks.forEach((b, k) => (b.visible = k < 4));
  const LW = V(lockP.x, lockP.y, -7);
  const CAM = [
    [V(0, 6.2, 21), V(0, 4.2, -2)],
    [V(-2.5, 4.8, 15.5), V(0.5, 1.6, 2)],
    [V(LW.x - 1, 6.4, 5), V(LW.x - 3.2, LW.y + 0.3, -7)],
    [V(2.6, 3.6, 9.5), V(1.8, 1.6, 2)],
    [V(2.5, 6.6, 11), V(1.5, 6.8, -7)],
    [V(5.5, 3.9, 12.5), V(6.2, 1.6, 2)],
    [V(-1, 5.6, 13.5), V(-4.2, 3.4, -2)],
    [V(0, 11.5, 11), V(0, 1.2, 1.5)],
    [V(LOGO.x - 3, 4, 15), V(LOGO.x + 4, 3.2, 2)],
  ];
  const IT = [V(SELL, 1.55, 2), V(0, 1.85, 2), V(0, 1.85, 2), V(0, 1.85, 2), V(0, 1.85, 2), V(BUY, 1.55, 2), V(SELL, 1.55, 2), V(0, 1.85, 2), V(0, 1.85, 2)];
  const BKS = [0, 1, 2, 3].map((k) => {
    const s = slot(k), b = atBuyer(k), se = atSeller(k);
    return k === 0 ? [b, b, s, s, s, se, se, s, s] : [b, b, b, s, s, se, b, s, s];
  });
  const shown = (k, st) => (k === 0 ? sm((st - 1.3) / 0.4) : sm((st - 2.25 - (k - 1) * 0.2) / 0.3));
  const paidAt = (st) => (st < 1.5 ? 0 : st < 2 ? 0.2 * sm((st - 1.5) / 0.5) : st < 3 ? 0.2 + 0.55 * sm(st - 2) : st < 4.4 ? 0.75 : st < 5 ? 0.75 + 0.25 * sm((st - 4.4) / 0.6) : st < 5.5 ? 1 : st < 6 ? 1 - sm((st - 5.5) / 0.5) : 0);
  const near = (st, c, w = 0.55) => sm(1 - Math.abs(st - c) / w);
  const lerpKey = (arr, s) => { const i = Math.min(arr.length - 2, Math.floor(s)); return arr[i].clone().lerp(arr[i + 1], sm(s - i)); };
  
  return (st, t) => {
    const amb = still ? 0 : 1;
    const i = Math.min(CAM.length - 2, Math.floor(st)), f = sm(st - i);
    W.aim(CAM[i][0].clone().lerp(CAM[i + 1][0], f), CAM[i][1].clone().lerp(CAM[i + 1][1], f), t, amb);
    item.position.copy(lerpKey(IT, st));
    item.position.y += Math.sin(t * 1.1) * 0.06 * amb;
    item.rotation.y = Math.sin(t * 0.35) * 0.35 * amb + (st > 4.5 && st < 5.5 ? (st - 4.5) * Math.PI * 2 : 0);
    blocks.slice(0, 4).forEach((b, k) => {
      const sh = shown(k, st);
      b.position.copy(lerpKey(BKS[k], st));
      b.position.y -= (1 - sh) * 0.4;
      b.scale.setScalar(Math.max(0.001, sh));
      b.rotation.y = (1 - sh) * 0.6;
    });
    const paid = paidAt(st);
    setBar(paid);
    const rules = near(st, 7, 0.7);
    edgeM.opacity = 0.55 + 0.45 * rules;
    glass.material.opacity = 0.06 + 0.06 * rules;
    vault.rotation.y = rules * Math.sin(t * 0.25) * 0.12 * amb;
    let draw = st < 1 ? 0.12 + 0.3 * sm(st) : st < 2 ? 0.42 : st < 3 ? 0.42 + 0.2 * sm(st - 2) : st < 4 ? 0.62 + 0.38 * sm(st - 3) : 1;
    if (st < 0.05 && !still) draw = 0.12 + 0.3 * Math.min(1, (t % 9) / 4.5);
    const tip = curve.getPointAt(Math.min(0.9999, draw));
    setDraw(line, IDX, draw);
    lineM.opacity = st > 5.6 && st < 6.8 ? 0.35 + 0.65 * (1 - near(st, 6, 0.45)) : 1;
    const lockOn = sm((st - 1.55) / 0.35);
    head.position.x = st < 1.55 ? tip.x : st < 1.9 ? tip.x + (lockP.x - tip.x) * sm((st - 1.55) / 0.35) : lockP.x;
    const gEnd = Math.max(lockP.x + 0.001, st < 6.6 && st > 5.6 ? X1 : tip.x);
    const glen = (gEnd - lockP.x) * lockOn;
    gl.visible = glen > 0.01;
    gl.scale.y = Math.max(0.001, glen);
    gl.position.set(lockP.x + glen / 2, lockP.y, 0);
    dot.scale.setScalar(Math.max(0.001, lockOn * (1 + Math.sin(t * 2.5) * 0.05 * amb)));
    gapM.opacity = 0.17 * sm((st - 3.5) / 0.4) * (1 - near(st, 6, 0.5)) * (st > 7.4 ? 1 - sm((st - 7.4) / 0.5) : 1);
    const dn = near(st, 6, 0.6);
    down.visible = dn > 0.01;
    downM.opacity = dn;
    setDraw(down, DIDX, sm((st - 5.4) / 0.6));
    chart.visible = st < 7.9;
    logo.rotation.y = Math.sin(t * 0.3) * 0.25 * amb + mcur.x * 0.5;
    logo.rotation.x = mcur.y * 0.3;
    const vis = st < 7.6 ? 1 : 0;
    put(L.seller, V(SELL, 0.3, 4), vis * (1 - near(st, 2, 0.6)) * (1 - near(st, 4, 0.6)), 0, 26);
    put(L.buyer, V(BUY, 0.3, 4), vis * (1 - near(st, 2, 0.6)) * (1 - near(st, 4, 0.6)), 0, 26);
    put(L.vault, V(0, VC.y + VS.y / 2 + 0.45, VC.z), Math.max(near(st, 1, 0.7), near(st, 3, 0.7), near(st, 7, 0.7)), 0, -6);
    if (L.paid) L.paid.textContent = `Paid ${paid.toFixed(2)} of 1.00 ETH`;
    put(L.paid, V(0, 0.15, VC.z + VS.z / 2 + 0.5), Math.max(near(st, 3, 0.7), near(st, 5, 0.5)) * (paid > 0 ? 1 : 0), 0, 18);
    const cp = (p) => p.clone().add(chart.position);
    const mk = st > 3.4 ? pts[N - 1] : tip;
    put(L.market, cp(V(mk.x, mk.y + 0.7, 0)), Math.max(near(st, 2, 0.6), near(st, 4, 0.6)) * (1 - dn));
    put(L.locked, cp(V(lockP.x + 3.2, lockP.y - 0.65, 0)), Math.max(near(st, 2, 0.6), near(st, 4, 0.6), dn) * lockOn);
    put(L.gap, cp(V((lockP.x + X1) / 2 + 1.5, (lockP.y + pts[N - 1].y) / 2 + 0.4, 0)), near(st, 4, 0.55));
    put(L.down, cp(V(X1 - 1.5, dpts[dpts.length - 1].y - 0.8, 0)), dn);
    if (L.market) L.market.querySelector('b').textContent = '$' + (st > 3.4 ? 586.2 : 412.8 + ((tip.y - lockP.y) * (586.2 - 412.8)) / (pts[N - 1].y - lockP.y)).toFixed(2);
  };
}
