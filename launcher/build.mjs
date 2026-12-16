// Packs the server, the built site and package.json into the one-file launcher.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2] || new Date().toISOString().slice(0, 10).replace(/-/g, '.');
const stage = mkdtempSync(join(tmpdir(), 'tmp-'));
mkdirSync(join(stage, 'server'), { recursive: true });
cpSync(join(root, 'server/app.js'), join(stage, 'server/app.js'));
cpSync(join(root, 'server/lib'), join(stage, 'server/lib'), { recursive: true });
cpSync(join(root, 'site'), join(stage, 'site'), { recursive: true });
writeFileSync(join(stage, 'package.json'), JSON.stringify({ name: 'tempus', private: true, type: 'module', engines: { node: '>=22' }, dependencies: { ethers: '6.17.0' } }, null, 2) + '\n');
const tgz = execFileSync('tar', ['czf', '-', '--owner=0', '--group=0', '-C', stage, 'server', 'site', 'package.json'], { maxBuffer: 1 << 28 });
rmSync(stage, { recursive: true, force: true });
const tpl = readFileSync(join(root, 'launcher/template.sh'), 'utf8').replace('__VERSION__', version);
const b64 = tgz.toString('base64').replace(/(.{76})/g, '$1\n');
mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist/tempus-launch.sh');
writeFileSync(out, tpl + b64 + '\n', { mode: 0o755 });
console.log(out, (tgz.length / 1e6).toFixed(2) + ' MB packed');
