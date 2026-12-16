// The one 3D world every page sits in: a seller's pedestal, the Tempus contract (a glass case), a buyer's pedestal,
// and a price chart on the back wall. The home page plays the whole deal by scroll; an item page shows that item's
// real state; other pages turn slowly around the empty case.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const sm = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const SELL = -7.5, BUY = 7.5;

function webglOk() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/// a generated picture for items without one, the same for the same seed
export function artCanvas(seed = 1, size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const pal = [['#1b2a44', '#c4602c', '#f2d08a'], ['#12243a', '#3dd6c4', '#e8e4da'], ['#1b1230', '#c2a3ff', '#ff7aa8'], ['#1a1406', '#e3b54a', '#ff3b30'], ['#0f1d33', '#7cc6ff', '#fff1c7'], ['#33120a', '#ff9e6d', '#9de3c8']][seed % 6];
  const gr = g.createLinearGradient(0, 0, size, size);
  gr.addColorStop(0, pal[0]); gr.addColorStop(0.55, pal[1]); gr.addColorStop(1, pal[2]);
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'overlay';
  const cx = size * (0.3 + ((seed * 37) % 40) / 100), cy = size * (0.35 + ((seed * 53) % 40) / 100);
  for (let i = 0; i < 9; i++) {
    g.fillStyle = i % 2 ? 'rgba(255,235,205,.32)' : 'rgba(0,0,30,.3)';
    g.beginPath(); g.arc(cx, cy, size * (0.55 - i * 0.055), 0, Math.PI * 2); g.fill();
  }
  return c;
}
/// a plate face for a token: its ticker set large
export function tickerCanvas(sym = 'TOKEN', size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size * 0.4, 10, size / 2, size / 2, size * 0.75);
  gr.addColorStop(0, '#24262c'); gr.addColorStop(1, '#0a0b0d');
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  g.strokeStyle = '#e3b54a'; g.lineWidth = 10; g.beginPath(); g.arc(size / 2, size / 2, size * 0.36, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#e8e4da';
  const s = String(sym).slice(0, 8).toUpperCase();
  g.font = `600 ${Math.round(size * (s.length > 5 ? 0.12 : 0.16))}px "Instrument Sans", system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(s, size / 2, size / 2);
  return c;
}

export function createWorld(canvas, { bloom = 0.24 } = {}) {
  if (!webglOk()) {
    document.documentElement.classList.add('nogl');
    return null;
  }
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  r.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  r.toneMapping = THREE.ACESFilmicToneMapping;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0b0d);
  scene.fog = new THREE.Fog(0x0a0b0d, 22, 58);
  scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
  const cam = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
  const comp = new EffectComposer(r);
  comp.addPass(new RenderPass(scene, cam));
  comp.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), bloom, 0.5, 0.88));
  comp.addPass(new OutputPass());
  const resize = () => {
    const w = innerWidth, h = innerHeight;
    r.setSize(w, h, false);
    comp.setSize(w, h);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  scene.add(new THREE.HemisphereLight(0xd8d4cc, 0x0a0b0d, 0.5));
  const sun = new THREE.DirectionalLight(0xfff3df, 2.1);
  sun.position.set(-8, 16, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 50 });
  sun.shadow.bias = -0.0005;
  scene.add(sun);

  const M = {
    ivory: new THREE.MeshPhysicalMaterial({ color: 0xd9d4c8, roughness: 0.38, metalness: 0.05, clearcoat: 0.4 }),
    gold: new THREE.MeshPhysicalMaterial({ color: 0xe3b54a, metalness: 1, roughness: 0.22, emissive: 0x4a3200, emissiveIntensity: 0.35 }),
    red: new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2a1e, emissiveIntensity: 1.3, roughness: 0.4 }),
    redBlock: new THREE.MeshPhysicalMaterial({ color: 0xc8352b, metalness: 0.3, roughness: 0.35, emissive: 0x5a0a05, emissiveIntensity: 0.4 }),
  };

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x0d0e11, roughness: 0.92 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const grid = new THREE.GridHelper(80, 80, 0x1d1f24, 0x15171a);
  grid.position.y = 0.002;
  scene.add(grid);

  const pedGeo = new THREE.CylinderGeometry(1.7, 1.8, 0.28, 64);
  for (const x of [SELL, BUY]) {
    const m = new THREE.Mesh(pedGeo, M.ivory);
    m.position.set(x, 0.14, 2);
    m.receiveShadow = m.castShadow = true;
    scene.add(m);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.018, 6, 96), new THREE.MeshBasicMaterial({ color: 0x6d6a63 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(x, 0.29, 2);
    scene.add(ring);
  }

  // the contract
  const VC = V(0, 1.75, 2), VS = V(3.8, 3.3, 3.8);
  const vault = new THREE.Group();
  vault.position.copy(VC);
  scene.add(vault);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(VS.x, VS.y, VS.z), new THREE.MeshPhysicalMaterial({ color: 0xbfc8d6, transparent: true, opacity: 0.07, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false }));
  vault.add(glass);
  const edgeM = new THREE.LineBasicMaterial({ color: 0xe8e4da, transparent: true, opacity: 0.75 });
  vault.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(VS.x, VS.y, VS.z)), edgeM));
  const brGeo = new THREE.BoxGeometry(0.55, 0.07, 0.07);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const c = new THREE.Group();
    c.position.set((sx * VS.x) / 2, (sy * VS.y) / 2, (sz * VS.z) / 2);
    const a = new THREE.Mesh(brGeo, M.gold); a.position.x = -sx * 0.25; c.add(a);
    const b = new THREE.Mesh(brGeo, M.gold); b.rotation.z = Math.PI / 2; b.position.y = -sy * 0.25; c.add(b);
    const d = new THREE.Mesh(brGeo, M.gold); d.rotation.y = Math.PI / 2; d.position.z = -sz * 0.25; c.add(d);
    vault.add(c);
  }
  const base = new THREE.Mesh(new RoundedBoxGeometry(VS.x + 0.5, 0.22, VS.z + 0.5, 3, 0.06), M.ivory);
  base.position.y = -VS.y / 2 - 0.11;
  base.receiveShadow = base.castShadow = true;
  vault.add(base);
  const barBg = new THREE.Mesh(new THREE.BoxGeometry(VS.x, 0.06, 0.06), new THREE.MeshBasicMaterial({ color: 0x2a2c31 }));
  barBg.position.set(0, -VS.y / 2 - 0.05, VS.z / 2 + 0.3);
  vault.add(barBg);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(1, 0.09, 0.09), M.gold);
  bar.position.copy(barBg.position);
  vault.add(bar);
  const setBar = (f) => {
    f = clamp(f);
    bar.visible = f > 0.002;
    bar.scale.x = Math.max(0.001, f * VS.x);
    bar.position.x = -VS.x / 2 + (f * VS.x) / 2;
  };

  // the item
  const faceTex = new THREE.CanvasTexture(artCanvas(1));
  faceTex.colorSpace = THREE.SRGBColorSpace;
  const item = new THREE.Group();
  scene.add(item);
  const frame = new THREE.Mesh(new RoundedBoxGeometry(1.9, 1.9, 0.16, 4, 0.05), M.gold);
  frame.castShadow = true;
  item.add(frame);
  const faceM = new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.5 });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 1.62), faceM);
  face.position.z = 0.085;
  item.add(face);
  const back = face.clone();
  back.rotation.y = Math.PI;
  back.position.z = -0.085;
  item.add(back);
  const setFace = (canvasOrUrl) => {
    if (typeof canvasOrUrl === 'string') {
      const l = new THREE.TextureLoader();
      l.setCrossOrigin('anonymous');
      l.load(canvasOrUrl, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        faceM.map = t;
        faceM.needsUpdate = true;
      });
      return;
    }
    const t = new THREE.CanvasTexture(canvasOrUrl);
    t.colorSpace = THREE.SRGBColorSpace;
    faceM.map = t;
    faceM.needsUpdate = true;
  };

  // payment blocks: 0 the deposit, then payments
  const blocks = [];
  const blockGeo = new RoundedBoxGeometry(1.0, 0.34, 0.7, 3, 0.06);
  for (let k = 0; k < 8; k++) {
    const m = new THREE.Mesh(blockGeo, k === 0 ? M.redBlock : M.gold);
    m.castShadow = true;
    m.visible = false;
    scene.add(m);
    blocks.push(m);
  }
  const slot = (k) => V(-1.15 + (k % 2) * 2.3, 0.5 + Math.floor(k / 2) * 0.42, 3.05);
  const atBuyer = (k) => V(BUY + (k % 2 ? 0.6 : -0.6), 0.52 + Math.floor(k / 2) * 0.4, 2.6);
  const atSeller = (k) => V(SELL + (k % 2 ? 0.6 : -0.6), 0.52 + Math.floor(k / 2) * 0.4, 2.6);

  // the chart wall
  const chart = new THREE.Group();
  chart.position.set(0, 0, -7);
  scene.add(chart);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const N = 90, X0 = -11, X1 = 11, LI = 36;
  const ys = [0];
  for (let i = 1; i < N; i++) ys.push(ys[i - 1] + (i > LI ? 0.06 : -0.01) + (rnd() - 0.5) * 0.3);
  { const yl = ys[LI], end = ys[N - 1], want = yl + 4.2; for (let i = LI + 1; i < N; i++) ys[i] += ((want - end) * (i - LI)) / (N - 1 - LI); }
  const ymin = Math.min(...ys);
  const pts = ys.map((y, i) => V(X0 + ((X1 - X0) * i) / (N - 1), 4.2 + (y - ymin) * 0.9, 0));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.3);
  const lineM = new THREE.MeshPhysicalMaterial({ color: 0xe8e4da, emissive: 0xe8e4da, emissiveIntensity: 0.3, roughness: 0.3, transparent: true });
  const RS = 8;
  const line = new THREE.Mesh(new THREE.TubeGeometry(curve, 500, 0.09, RS, false), lineM);
  chart.add(line);
  const IDX = line.geometry.index.count;
  const lockU = LI / (N - 1), lockP = curve.getPointAt(lockU);
  const dpts = [lockP.clone()];
  { let y = lockP.y; for (let i = 1; i <= N - 1 - LI; i++) { y += -0.07 + (rnd() - 0.5) * 0.28; dpts.push(V(lockP.x + ((X1 - lockP.x) * i) / (N - 1 - LI), Math.max(1.2, y), 0)); } }
  const dcurve = new THREE.CatmullRomCurve3(dpts, false, 'centripetal', 0.3);
  const downM = new THREE.MeshPhysicalMaterial({ color: 0xff7b70, emissive: 0xff3b30, emissiveIntensity: 0.35, roughness: 0.3, transparent: true });
  const down = new THREE.Mesh(new THREE.TubeGeometry(dcurve, 300, 0.09, RS, false), downM);
  chart.add(down);
  const DIDX = down.geometry.index.count;
  const axis = new THREE.Mesh(new THREE.BoxGeometry(X1 - X0 + 1, 0.03, 0.03), new THREE.MeshBasicMaterial({ color: 0x3a3d44 }));
  axis.position.set(0, 3.4, 0);
  chart.add(axis);
  {
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.025, 0.22, 0.025), new THREE.MeshBasicMaterial({ color: 0x3a3d44 }), 45);
    const o = new THREE.Object3D();
    for (let i = 0; i < 45; i++) { o.position.set(X0 - 0.5 + i * 0.5, 3.3 + (i % 5 ? 0 : -0.08), 0); o.scale.y = i % 5 ? 1 : 1.8; o.updateMatrix(); im.setMatrixAt(i, o.matrix); }
    chart.add(im);
  }
  const head = new THREE.Group();
  chart.add(head);
  head.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 9.5, 0.05), M.red));
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.45, 3), M.red);
  cap.rotation.z = Math.PI;
  cap.position.y = 4.95;
  head.add(cap);
  head.position.y = 7.6;
  const gl = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1, 20), M.gold);
  gl.rotation.z = Math.PI / 2;
  chart.add(gl);
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.3, 32, 20), M.gold);
  dot.position.copy(lockP);
  chart.add(dot);
  const shp = new THREE.Shape();
  shp.moveTo(lockP.x, lockP.y);
  for (let i = LI; i < N; i++) shp.lineTo(pts[i].x, Math.max(pts[i].y, lockP.y));
  shp.lineTo(pts[N - 1].x, lockP.y);
  shp.closePath();
  const gapM = new THREE.MeshBasicMaterial({ color: 0xe3b54a, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
  const gap = new THREE.Mesh(new THREE.ShapeGeometry(shp), gapM);
  gap.position.z = -0.02;
  chart.add(gap);

  const setDraw = (mesh, total, f) => mesh.geometry.setDrawRange(0, Math.max(RS * 6, Math.floor((total * clamp(f)) / (RS * 6)) * RS * 6));

  // the mark (held frame)
  const LOGO = V(34, 3.2, 2);
  const logo = new THREE.Group();
  logo.position.copy(LOGO);
  logo.scale.setScalar(0.3);
  scene.add(logo);
  {
    const a = 7.2, k = 2.6, w = 0.9;
    const nz = (q) => { const l = Math.hypot(q[0], q[1]); return [q[0] / l, q[1] / l]; };
    const crn = (p3) => {
      const L = [], R = [], h = w / 2;
      p3.forEach((p, i) => {
        const pr = p3[i - 1], nx = p3[i + 1];
        const n1 = pr && nz([-(p[1] - pr[1]), p[0] - pr[0]]), n2 = nx && nz([-(nx[1] - p[1]), nx[0] - p[0]]);
        const n = n1 && n2 ? nz([n1[0] + n2[0], n1[1] + n2[1]]) : n1 || n2;
        const s = n1 && n2 ? 1 / (n[0] * n1[0] + n[1] * n1[1]) : 1;
        L.push(new THREE.Vector2(p[0] + n[0] * h * s, p[1] + n[1] * h * s));
        R.push(new THREE.Vector2(p[0] - n[0] * h * s, p[1] - n[1] * h * s));
      });
      const m = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape(L.concat(R.reverse())), { depth: 0.9, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.08, bevelSegments: 4 }), M.ivory);
      m.position.z = -0.45;
      m.castShadow = true;
      return m;
    };
    [[[-a, a - k], [-a, a], [-a + k, a]], [[a - k, a], [a, a], [a, a - k]], [[a, -a + k], [a, -a], [a - k, -a]], [[-a + k, -a], [-a, -a], [-a, -a + k]]].forEach((c) => logo.add(crn(c)));
    for (const x of [-1.55, 1.55]) {
      const b = new THREE.Mesh(new RoundedBoxGeometry(2.1, 7.4, 1.6, 5, 0.35), M.gold);
      b.position.x = x;
      b.castShadow = true;
      logo.add(b);
    }
  }

  // projecting labels
  const pv = new THREE.Vector3();
  const put = (el, p, op, dx = 0, dy = 0) => {
    if (!el) return;
    el.style.opacity = op.toFixed(3);
    if (op < 0.01) return;
    pv.copy(p).project(cam);
    if (pv.z > 1) return void (el.style.opacity = 0);
    el.style.transform = `translate(${Math.round((pv.x * 0.5 + 0.5) * innerWidth + dx)}px,${Math.round((-pv.y * 0.5 + 0.5) * innerHeight + dy)}px) translate(-50%,-50%)`;
  };

  const mouse = { x: 0, y: 0 }, mcur = { x: 0, y: 0 };
  addEventListener('pointermove', (e) => { mouse.x = e.clientX / innerWidth - 0.5; mouse.y = e.clientY / innerHeight - 0.5; });
  let visible = true;
  document.addEventListener('visibilitychange', () => (visible = !document.hidden));

  const world = {
    THREE, scene, cam, comp, r, M, V, vault, VC, VS, glass, edgeM, setBar, item, setFace, blocks, slot, atBuyer, atSeller,
    chart, curve, pts, N, X0, X1, lockP, dpts, line, IDX, down, DIDX, lineM, downM, head, gl, dot, gapM, setDraw, logo, LOGO, put, mouse, mcur,
    /// moves the camera, with the mouse and a slow drift; pulls back on tall screens
    aim(pos, tgt, t, amb = 1) {
      mcur.x += (mouse.x - mcur.x) * 0.05;
      mcur.y += (mouse.y - mcur.y) * 0.05;
      const p = pos.clone();
      p.x += mcur.x * 1.6 * amb + Math.sin(t * 0.2) * 0.3 * amb;
      p.y += -mcur.y * 0.9 * amb;
      if (cam.aspect < 1) p.sub(tgt).multiplyScalar(Math.min(2.1, (1 / cam.aspect) * 0.95)).add(tgt);
      cam.position.copy(p);
      cam.lookAt(tgt);
    },
    /// runs fn(t) every frame (once per change when motion is reduced)
    loop(fn) {
      const T0 = performance.now();
      const frame = () => {
        if (visible) {
          fn((performance.now() - T0) / 1000);
          comp.render();
        }
        if (!still) requestAnimationFrame(frame);
      };
      frame();
      if (still) {
        const again = () => requestAnimationFrame(() => { fn(0); comp.render(); });
        addEventListener('scroll', again, { passive: true });
        addEventListener('resize', again);
        world.redraw = again;
      }
      document.documentElement.classList.add('gl-ready');
    },
    redraw() {},
  };
  return world;
}
