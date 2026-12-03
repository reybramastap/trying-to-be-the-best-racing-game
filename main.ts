// main.ts — Turbo Oval Racing (make.fun bounty best-racing-game-20261202-2000)
// Run with Node 22.18+ (Node 24 works too):  node main.ts
// No external dependencies. Validates the static game in game/ and
// copies it to out/ so it can be served / opened as plain files.
// This file does NOT talk to make.fun, does NOT create keys, and does
// NOT submit anything — it only prepares the game locally.

import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir: string = path.dirname(fileURLToPath(import.meta.url));
const gameDir: string = path.join(rootDir, 'game');
const outDir: string = path.join(rootDir, 'out');
const requiredFiles: string[] = ['index.html', 'style.css', 'game.js'];

function fail(message: string): never {
  console.error('ERROR: ' + message);
  process.exit(1);
}

async function copyDir(src: string, dest: string): Promise<void> {
  await mkdir(dest, { recursive: true });
  const entries = await readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(from, to);
    else await copyFile(from, to);
  }
}

async function main(): Promise<void> {
  console.log('Turbo Oval Racing — validating game/');
  console.log('Node: ' + process.version + '  (needs >= 22.18)');

  for (const name of requiredFiles) {
    const file = path.join(gameDir, name);
    let info;
    try {
      info = await stat(file);
    } catch {
      fail('missing required file: game/' + name);
    }
    if (info.size === 0) fail('empty file: game/' + name);
    console.log('  ok game/' + name + ' (' + info.size + ' bytes)');
  }

  const html: string = await readFile(path.join(gameDir, 'index.html'), 'utf8');
  if (!html.includes('game.js') || !html.includes('style.css')) {
    fail('index.html must reference game.js and style.css');
  }
  if (!html.includes('<canvas')) fail('index.html must contain a <canvas>');
  const js: string = await readFile(path.join(gameDir, 'game.js'), 'utf8');
  for (const marker of ['LAP', 'START / FINISH', 'requestAnimationFrame']) {
    if (!js.includes(marker)) console.warn('  warn: game.js does not mention ' + marker);
  }
  // Offline check: no external http(s) asset loads in the game files.
  const allText: string = html + js + (await readFile(path.join(gameDir, 'style.css'), 'utf8'));
  const external = allText.match(/https?:\/\/[a-z0-9.-]+/gi) || [];
  const allowed = external.filter((u) => !u.includes('w3.org'));
  if (allowed.length > 0) fail('game must be offline — external URL found: ' + allowed[0]);

  await copyDir(gameDir, outDir);
  await writeFile(
    path.join(outDir, 'READY.txt'),
    'Turbo Oval Racing is ready.\nOpen out/index.html (or game/index.html) in desktop Chrome.\nControls: Arrow keys / WASD to drive, Space to start, M to mute.\n3 laps, chequered start/finish at the top of the oval.\n',
    'utf8',
  );
  console.log('Copied game/ -> out/');
  console.log('READY: open out/index.html in desktop Chrome and press START RACE.');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
