// Home: the deal plays out in 3D as you scroll, then the live listings.
import { initChrome } from './chrome.js';
import { createWorld, still } from './scene.js';
import { makeStory } from './story.js';
import { renderTimeline } from './listings.js';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const $ = (id) => document.getElementById(id);

const W = createWorld($('gl'));
if (W) {
  const L = Object.fromEntries(['seller', 'buyer', 'vault', 'paid', 'market', 'locked', 'gap', 'down'].map((k) => [k, $('l-' + k)]));
  const draw = makeStory(W, L, still);
  const chs = [...document.querySelectorAll('.ch')];
  let target = 0, st = 0;
  const readScroll = () => {
    const c = innerHeight / 2;
    let s = 0;
    for (const el of chs) { const b = el.getBoundingClientRect(); s += clamp((c - b.top) / b.height); }
    target = clamp(s - 0.5, 0, chs.length - 1);
  };
  addEventListener('scroll', readScroll, { passive: true });
  addEventListener('resize', readScroll);
  readScroll();
  st = target;
  W.loop((t) => {
    if (still) readScroll();
    st += (target - st) * (still ? 1 : 0.075);
    draw(st, t);
  });
}

const cfg = await initChrome();
renderTimeline($('timeline'), $('filters'), $('stats'), cfg);
