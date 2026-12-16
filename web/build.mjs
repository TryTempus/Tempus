// Builds the site into ../site: shared header and footer go into every page; scripts are bundled (three.js and ethers
// only where needed), with new URLs on every build so browsers never mix old code with new pages.
import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || join(here, '../site');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const header = readFileSync(join(here, 'partials/header.html'), 'utf8');
const footer = readFileSync(join(here, 'partials/footer.html'), 'utf8');
const ver = Date.now().toString(36);
const walk = (rel = '') => {
  for (const f of readdirSync(join(here, 'pages', rel), { withFileTypes: true })) {
    const r = join(rel, f.name);
    if (f.isDirectory()) walk(r);
    else if (f.name.endsWith('.html')) {
      mkdirSync(dirname(join(out, r)), { recursive: true });
      writeFileSync(join(out, r), readFileSync(join(here, 'pages', r), 'utf8').replace('<!--HEADER-->', header).replace('<!--FOOTER-->', footer).replace(/(src="\/js\/[a-z]+\.js)"/g, `$1?v=${ver}"`).replace('href="/css/site.css"', `href="/css/site.css?v=${ver}"`));
    }
  }
};
walk();
for (const d of ['css', 'img', 'fonts']) cpSync(join(here, d), join(out, d), { recursive: true });
await build({
  entryPoints: ['home', 'item', 'list', 'stake', 'owner', 'soon', 'plain'].map((f) => join(here, 'js', f + '.js')),
  bundle: true, format: 'esm', minify: true, splitting: true, outdir: join(out, 'js'), chunkNames: 'c-[hash]', target: 'es2022',
  logLevel: 'warning', legalComments: 'none',
});
writeFileSync(join(out, 'robots.txt'), 'User-agent: *\nDisallow: /owner\n');
console.log('built', out);
