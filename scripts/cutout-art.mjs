/**
 * Key the green-screen cut-outs into transparent WebP.
 *
 * The image model has no alpha channel, so scripts/gen-art.mjs renders these
 * two subjects on a flat #00b140 backing and this script removes it:
 *
 *   1. alpha from green dominance  (g - max(r,b)), with a soft band;
 *   2. one-pixel erode             — kills the green rim light on hair and coat;
 *   3. one-pixel feather           — no jagged edge at 60-160 px;
 *   4. despill                     — clamps the green channel on the kept pixels.
 *
 *   node scripts/cutout-art.mjs                     # both
 *   node scripts/cutout-art.mjs --only cut-player
 *   node scripts/cutout-art.mjs --preview           # also write a dark composite to inspect
 */
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = join(HERE, '..');
const ART = join(PACKAGE, 'assets', 'art');
const SOURCE = join(ART, 'source');
const MANIFEST = join(ART, 'manifest.json');

/** raw green-screen file → transparent webp + the manifest key it fills */
const JOBS = [
  {
    raw: 'cut-player',
    out: 'char-player.webp',
    target: { kind: 'character', id: 'player' },
    outHeight: 560,
    // The figure is drawn on a dark scene at ~124 px, so a 1 px rim in the file
    // would vanish. Bake a 6 px warm rim here; it lands at ~1.5 px on screen.
    outline: { px: 5, color: [243, 238, 229], alpha: 0.5 },
  },
  { raw: 'cut-casefile', out: 'case-file.webp', target: { kind: 'casefile' }, outHeight: 380 },
  { raw: 'cut-notebook', out: 'book-notes.webp', target: { kind: 'notebook' }, outHeight: 380 },
];

function args() {
  const argv = process.argv.slice(2);
  const out = { only: null, preview: false, low: 14, high: 64 };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--preview') out.preview = true;
    else if (argv[index] === '--only') out.only = String(argv[++index] || '').split(',');
    else if (argv[index] === '--low') out.low = Number(argv[++index]) || 14;
    else if (argv[index] === '--high') out.high = Number(argv[++index]) || 64;
  }
  return out;
}

function loadSharp() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  const require = createRequire(join(PACKAGE, 'package.json'));
  for (const candidate of [
    join(home, 'profiles', process.env.DSH_PROFILE || 'desktop', 'node_modules', 'sharp'),
    'sharp',
  ]) {
    try {
      return require(candidate);
    } catch (error) {
      /* next */
    }
  }
  return null;
}

/** One alpha pass: soft threshold on green dominance. */
function buildAlpha(data, width, height, low, high) {
  const alpha = new Uint8Array(width * height);
  for (let index = 0, pixel = 0; pixel < width * height; pixel += 1, index += 4) {
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    const dominance = g - Math.max(r, b);
    if (dominance >= high) alpha[pixel] = 0;
    else if (dominance <= low) alpha[pixel] = 255;
    else alpha[pixel] = Math.round(255 * (1 - (dominance - low) / (high - low)));
  }
  return alpha;
}

/** 3x3 minimum, then 3x3 mean: shave the fringe, then soften what is left. */
function erodeThenFeather(alpha, width, height) {
  const eroded = new Uint8Array(alpha.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let min = 255;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const value = alpha[ny * width + nx];
          if (value < min) min = value;
        }
      }
      eroded[y * width + x] = min;
    }
  }
  const feathered = new Uint8Array(alpha.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          sum += eroded[ny * width + nx];
          count += 1;
        }
      }
      feathered[y * width + x] = Math.round(sum / count);
    }
  }
  return feathered;
}

function boundingBox(alpha, width, height, threshold = 8) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha[y * width + x] <= threshold) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Draw a rim light behind the figure by dilating its alpha.
 *
 * A round dilation (not a square one) keeps the outline even around hair; the
 * colour is a plain "source-over" composite so partially covered edge pixels
 * blend instead of stair-stepping.
 */
function addOutline(data, width, height, { px, color, alpha }) {
  if (!px) return data;
  const radius = Math.max(1, Math.round(px));
  const reach = radius + 1;
  const source = Uint8Array.from(data);
  const out = Buffer.from(source);
  const [r, g, b] = color;
  const outlineAlpha = Math.round(alpha * 255);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const covered = source[index + 3];
      // How solid is the rim at this pixel: the dilation of the figure's alpha.
      let near = 0;
      for (let dy = -reach; dy <= reach && near < 255; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -reach; dx <= reach; dx += 1) {
          if (dx * dx + dy * dy > radius * radius) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const value = source[(ny * width + nx) * 4 + 3];
          if (value > near) near = value;
        }
      }
      const rim = Math.round((near / 255) * outlineAlpha);
      if (!rim) continue;

      const figureA = covered / 255;
      const rimA = rim / 255;
      const outA = figureA + rimA * (1 - figureA);
      if (outA <= 0) continue;
      out[index] = Math.round((source[index] * figureA + r * rimA * (1 - figureA)) / outA);
      out[index + 1] = Math.round((source[index + 1] * figureA + g * rimA * (1 - figureA)) / outA);
      out[index + 2] = Math.round((source[index + 2] * figureA + b * rimA * (1 - figureA)) / outA);
      out[index + 3] = Math.round(outA * 255);
    }
  }
  return out;
}

async function cut(sharp, job, options) {
  // The raw green-screen frame lives beside the output until it is keyed, then
  // only the copy in source/ remains — re-keying must not need another API call.
  const raw = [join(ART, `${job.raw}.png`), join(SOURCE, `${job.raw}.png`)]
    .find((candidate) => existsSync(candidate));
  if (!existsSync(raw)) {
    console.error(`! 缺 ${job.raw}.png，先跑 gen-art.mjs --only ${job.raw}`);
    return false;
  }

  const { data, info } = await sharp(raw).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alpha = erodeThenFeather(
    buildAlpha(data, info.width, info.height, options.low, options.high),
    info.width,
    info.height,
  );

  // Despill over the kept pixels: never let green outrun the other channels.
  for (let pixel = 0, index = 0; pixel < info.width * info.height; pixel += 1, index += 4) {
    const a = alpha[pixel];
    data[index + 3] = a;
    if (!a) continue;
    const ceiling = Math.max(data[index], data[index + 2]) + 5;
    if (data[index + 1] > ceiling) data[index + 1] = ceiling;
  }

  const box = boundingBox(alpha, info.width, info.height);
  if (!box) {
    console.error(`! ${job.raw}: 抠完是空的，阈值可能不对（试 --low 10 --high 50）`);
    return false;
  }

  const padding = 2;
  const region = {
    left: Math.max(0, box.left - padding),
    top: Math.max(0, box.top - padding),
    width: Math.min(info.width - Math.max(0, box.left - padding), box.width + padding * 2),
    height: Math.min(info.height - Math.max(0, box.top - padding), box.height + padding * 2),
  };

  const resized = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .extract(region)
    .resize({ height: job.outHeight, withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const outlined = job.outline
    ? addOutline(resized.data, resized.info.width, resized.info.height, job.outline)
    : resized.data;

  const rgba = await sharp(outlined, {
    raw: { width: resized.info.width, height: resized.info.height, channels: 4 },
  })
    .webp({ quality: 90, alphaQuality: 100, effort: 6 })
    .toBuffer();

  mkdirSync(SOURCE, { recursive: true });
  if (raw !== join(SOURCE, `${job.raw}.png`)) copyFileSync(raw, join(SOURCE, `${job.raw}.png`));
  writeFileSync(join(ART, job.out), rgba);
  console.log(
    `✓ ${job.raw} → ${job.out}  ${(rgba.length / 1024).toFixed(0)}KB  `
    + `${region.width}x${region.height} → ${resized.info.width}x${resized.info.height}`
    + `${job.outline ? `  +描边 ${job.outline.px}px` : ''}`,
  );

  if (options.preview) {
    const previewPath = join(ART, `preview-${job.out.replace('.webp', '.png')}`);
    await sharp(rgba).flatten({ background: { r: 20, g: 24, b: 28 } }).png().toFile(previewPath);
    console.log(`  预览（深色底）：${previewPath}`);
  }
  return true;
}

async function main() {
  const options = args();
  const sharp = loadSharp();
  if (!sharp) {
    console.error('找不到 sharp（DSH profile 的 node_modules 里）。');
    process.exit(3);
  }
  const jobs = options.only ? JOBS.filter((job) => options.only.includes(job.raw)) : JOBS;
  let ok = 0;
  for (const job of jobs) {
    if (await cut(sharp, job, options)) ok += 1;
  }

  if (existsSync(join(ART, 'manifest.json'))) {
    const manifest = JSON.parse(readFileSync(join(ART, 'manifest.json'), 'utf8'));
    for (const job of jobs) {
      if (!existsSync(join(ART, job.out))) continue;
      if (job.target.kind === 'character') {
        manifest.characters = manifest.characters || {};
        manifest.characters[job.target.id] = job.out;
      } else if (job.target.kind === 'casefile') {
        manifest.casefile = job.out;
      } else if (job.target.kind === 'notebook') {
        manifest.notebook = job.out;
      }
    }
    manifest.cutoutsAt = new Date().toISOString();
    writeFileSync(join(ART, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`\nmanifest 已更新：${jobs.map((job) => job.out).join(', ')}`);
  }
  process.exitCode = ok === jobs.length ? 0 : 1;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
