// Placeholder before launch: the mark, turning slowly.
import { initChrome } from './chrome.js';
import { createWorld, still } from './scene.js';
await initChrome();
const G = createWorld(document.getElementById('gl'));
if (G) {
  G.chart.visible = false;
  const { V, LOGO } = G;
  G.loop((t) => {
    const amb = still ? 0 : 1;
    G.aim(V(LOGO.x - 3, 4, 15), V(LOGO.x + (innerWidth < 760 ? 0 : 4), 3.2 + (innerWidth < 760 ? 1.5 : 0), 2), t, amb);
    G.logo.rotation.y = Math.sin(t * 0.3) * 0.3 * amb + G.mcur.x * 0.5;
    G.logo.rotation.x = G.mcur.y * 0.3;
  });
}
