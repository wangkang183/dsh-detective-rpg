/**
 * Shrink the generated art to WebP and point the manifest at the result.
 *
 * Seedream returns 1.8-5 MB PNGs; fifteen of them make a 60 MB plugin for a
 * 400 px panel. WebP at quality 84 lands around 100-250 KB per image with no
 * visible loss at panel size. Originals are kept in assets/art/source/ so a
 * re-compress never needs another API call.
 *
 *   node scripts/compress-art.mjs [--keep] [--quality 84]
 */
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = join(HERE, '..');
const ART = join(PACKAGE, 'assets', 'art');
const SOURCE = join(ART, 'source');
const MANIFEST = join(ART, 'manifest.json');

function args() {
  const argv = process.argv.slice(2);
  const out = { quality: 84, keep: true };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--quality') out.quality = Math.min(95, Math.max(40, Number(argv[++index]) || 84));
    else if (argv[index] === '--drop-source') out.keep = false;
  }
  return out;
}

function loadSharp() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  const candidates = [
    join(home, 'profiles', process.env.DSH_PROFILE || 'desktop', 'node_modules', 'sharp', 'lib', 'index.js'),
    join(home, 'profiles', process.env.DSH_PROFILE || 'desktop', 'node_modules', 'sharp'),
    'sharp',
  ];
  for (const candidate of candidates) {
    try {
      const require = createRequire(join(PACKAGE, 'package.json'));
      return require(candidate);
    } catch (error) {
      /* next */
    }
  }
  return null;
}

async function main() {
  const options = args();
  if (!existsSync(MANIFEST)) {
    console.error('没有 manifest.json，先跑 gen-art.mjs');
    process.exit(2);
  }
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const sharp = loadSharp();
  if (!sharp) {
    console.error('找不到 sharp。它在 DSH profile 的 node_modules 里；也可以跳过这步，直接用 PNG。');
    process.exit(3);
  }

  mkdirSync(SOURCE, { recursive: true });
  const entries = [];
  if (manifest.cover) entries.push(['cover', manifest.cover]);
  if (manifest.scene) entries.push(['scene', manifest.scene]);
  for (const [caseId, file] of Object.entries(manifest.scenes || {})) entries.push([`scene2:${caseId}`, file]);
  for (const [id, file] of Object.entries(manifest.characters || {})) entries.push([`char:${id}`, file]);
  for (const [id, file] of Object.entries(manifest.clues || {})) entries.push([`clue:${id}`, file]);
  for (const [id, file] of Object.entries(manifest.epilogue || {})) entries.push([`epilogue:${id}`, file]);

  let before = 0;
  let after = 0;

  for (const [label, file] of entries) {
    const from = join(ART, file);
    if (!existsSync(from)) {
      console.log(`! ${label} 缺文件 ${file}`);
      continue;
    }
    if (file.endsWith('.webp')) {
      console.log(`= ${label} 已是 webp`);
      continue;
    }
    const source = join(SOURCE, file);
    const target = file.replace(/\.(png|jpg|jpeg)$/i, '.webp');
    // Always refresh the backup: this file may be a freshly regenerated one.
    copyFileSync(from, source);
    const input = readFileSync(source);
    const output = await sharp(input)
      .resize({ width: label.startsWith('char:') ? 900 : 1200, withoutEnlargement: true })
      .webp({ quality: options.quality, effort: 5 })
      .toBuffer();
    writeFileSync(join(ART, target), output);
    before += statSync(source).size;
    after += output.length;
    console.log(`✓ ${label.padEnd(14)} ${(input.length / 1024).toFixed(0).padStart(5)}KB → ${(output.length / 1024).toFixed(0).padStart(4)}KB  ${target}`);
    if (manifest.cover === file) manifest.cover = target;
    if (manifest.scene === file) manifest.scene = target;
    if (manifest.scenes && label.startsWith('scene2:') && manifest.scenes[label.slice(7)] === file) {
      manifest.scenes[label.slice(7)] = target;
    }
    if (manifest.characters[label.slice(5)] === file) manifest.characters[label.slice(5)] = target;
    if (manifest.clues[label.slice(5)] === file) manifest.clues[label.slice(5)] = target;
    if (manifest.epilogue && label.startsWith('epilogue:') && manifest.epilogue[label.slice(9)] === file) {
      manifest.epilogue[label.slice(9)] = target;
    }
  }

  manifest.compressedAt = new Date().toISOString();
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`\n合计 ${(before / 1048576).toFixed(1)}MB → ${(after / 1048576).toFixed(2)}MB`);
  if (!options.keep) {
    for (const name of readdirSync(SOURCE)) {
      const full = join(SOURCE, name);
      if (statSync(full).isFile()) unlinkSync(full);
    }
  }
  console.log(`原图：${SOURCE}`);
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
