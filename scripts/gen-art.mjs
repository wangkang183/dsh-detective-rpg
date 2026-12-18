/**
 * Generate the case art once, into assets/art/.
 *
 * Images are assets, not a runtime feature: one 15-image run produces the
 * portraits, the evidence photographs and the cover, and the panel then loads
 * them from the plugin package. Re-running only fills what is missing.
 *
 *   node scripts/gen-art.mjs                 # everything missing
 *   node scripts/gen-art.mjs --dry-run       # print the requests, send nothing
 *   node scripts/gen-art.mjs --only cover,zhou,c_oil --force
 *   node scripts/gen-art.mjs --model doubao-seedream-4-0-260415 --size 1024x1365
 *
 * Key resolution, first hit wins:
 *   1. --key <value>
 *   2. ARK_API_KEY in the environment
 *   3. detective-rpg/.art-key  (one line, gitignored)
 *   4. ARK_API_KEY inside $DSH_HOME/.credentials.yaml
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

import { ASPECT_RATIO, CHARACTERS, CLUES, COVER, CUTOUTS, EPILOGUE, SCENE, SCENE2, SCENE3, STYLE } from './art-prompts.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE = join(HERE, '..');
const OUT_DIR = join(PACKAGE, 'assets', 'art');
const MANIFEST = join(OUT_DIR, 'manifest.json');
const KEY_FILE = join(PACKAGE, '.art-key');

const DEFAULT_MODEL = 'doubao-seedream-5-5-261028';
const BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';
const TIMEOUT_MS = 180_000;

/* --------------------------------------------------------------------- args */

function parseArgs(argv) {
  const args = { only: null, force: false, dryRun: false, model: DEFAULT_MODEL, size: null, baseUrl: BASE_URL, autoModel: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--force') args.force = true;
    else if (flag === '--dry-run') args.dryRun = true;
    else if (flag === '--auto-model') args.autoModel = true;
    else if (flag === '--only') args.only = String(argv[++index] || '').split(',').map((v) => v.trim()).filter(Boolean);
    else if (flag === '--model') args.model = String(argv[++index] || DEFAULT_MODEL);
    else if (flag === '--size') args.size = String(argv[++index] || '');
    else if (flag === '--base-url') args.baseUrl = String(argv[++index] || BASE_URL);
    else if (flag === '--help') {
      console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
      process.exit(0);
    }
  }
  return args;
}

/* ---------------------------------------------------------------------- key */

function resolveKey(explicit) {
  if (explicit) return { key: explicit.trim(), source: '--key' };
  const env = process.env.ARK_API_KEY;
  if (env && env.trim()) return { key: env.trim(), source: 'ARK_API_KEY' };
  try {
    if (existsSync(KEY_FILE)) {
      const value = readFileSync(KEY_FILE, 'utf8').trim();
      if (value) return { key: value, source: '.art-key' };
    }
  } catch (error) {
    /* fall through */
  }
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  const credentials = join(home, '.credentials.yaml');
  try {
    if (existsSync(credentials)) {
      const raw = readFileSync(credentials, 'utf8');
      const match = /ARK_API_KEY\s*:\s*["']?([^\s"'\r\n,}]+)/.exec(raw);
      if (match) return { key: match[1], source: 'credentials.yaml' };
    }
  } catch (error) {
    /* fall through */
  }
  return { key: '', source: 'none' };
}

/* -------------------------------------------------------------------- sizes */

function sizesFor(aspect) {
  const ratio = ASPECT_RATIO[aspect] || 1;
  // The API upscales anything under its pixel floor, so ask for a real width:
  // a 1024x680 request came back as 2496x1664 on one image and 3136x1344 on
  // the next, which is unusable for a fixed layout.
  const base = aspect === '16:9' ? 1440 : aspect === '3:2' ? 1536 : 1024;
  const round = (value) => Math.max(512, Math.round(value / 8) * 8);
  const width = round(base);
  const height = round(base / ratio);
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const portrait = height > width;
  return [
    portrait ? `${short}x${long}` : `${long}x${short}`,
    '2K',
    '1K',
  ];
}

/* ------------------------------------------------------------------ request */

function buildPrompt(entry) {
  return `${entry.prompt}。${STYLE}`;
}

/**
 * Ask the account what it can actually call, so a stale model id costs one
 * request instead of a whole run. The catalog is per account: a model missing
 * here is not activated, and the Images API answers 404 rather than 403.
 */
async function resolveModel({ baseUrl, apiKey, preferred }) {
  try {
    const response = await fetch(`${baseUrl}/models?PageSize=200`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) return { model: preferred, reason: `模型列表不可用（HTTP ${response.status}）` };
    const payload = await response.json();
    const rows = Array.isArray(payload && payload.data) ? payload.data : [];
    const ids = rows
      .filter((row) => row && row.api_supported && row.api_supported['images/generations'])
      .map((row) => String(row.id));
    if (!ids.length) return { model: preferred, reason: '账号里没有开通 images/generations 的模型' };
    if (preferred && ids.includes(preferred)) return { model: preferred, reason: 'ok', ids };
    const seedream = ids.filter((id) => /seedream/i.test(id)).sort().reverse();
    return { model: seedream[0] || ids[0], reason: 'auto', ids };
  } catch (error) {
    return { model: preferred, reason: `模型列表请求失败：${error.message}` };
  }
}

async function requestImage({ baseUrl, model, prompt, size, apiKey, signal }) {
  const response = await fetch(`${baseUrl}/images/generations`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      prompt,
      size,
      response_format: 'b64_json',
      watermark: false,
    }),
    signal,
  });
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    payload = null;
  }
  if (!response.ok) {
    const message = (payload && (payload.error && (payload.error.message || payload.error.code))) || text.slice(0, 400);
    const error = new Error(`HTTP ${response.status}: ${message}`);
    error.status = response.status;
    throw error;
  }
  const first = payload && Array.isArray(payload.data) ? payload.data[0] : null;
  if (!first) throw new Error('响应里没有图片数据');
  if (first.b64_json) return Buffer.from(first.b64_json, 'base64');
  if (first.url) {
    const download = await fetch(first.url, { signal });
    if (!download.ok) throw new Error(`图片下载失败 HTTP ${download.status}`);
    return Buffer.from(await download.arrayBuffer());
  }
  throw new Error('响应里既没有 b64_json 也没有 url');
}

function sniff(buffer) {
  if (buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50) return 'png';
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpg';
  if (buffer.length > 12 && buffer.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return 'png';
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------------------------------------------- entries */

function entriesFor(args) {
  const list = [];
  list.push({ key: 'cover', group: 'cover', entry: COVER });
  list.push({ key: 'scene', group: 'scene', entry: SCENE });
  list.push({ key: 'scene2', group: 'scenes', caseId: 'tingyun2', entry: SCENE2 });
  list.push({ key: 'scene3', group: 'scenes', caseId: 'tingyun3', entry: SCENE3 });
  for (const [id, entry] of Object.entries(CHARACTERS)) list.push({ key: id, group: 'characters', entry });
  for (const [id, entry] of Object.entries(CLUES)) list.push({ key: id, group: 'clues', entry });
  for (const [id, entry] of Object.entries(EPILOGUE)) list.push({ key: id, group: 'epilogue', entry });
  // Cut-outs keep their raw green-screen PNG; scripts/cutout-art.mjs keys it.
  for (const [id, entry] of Object.entries(CUTOUTS)) list.push({ key: id, group: 'cutouts', entry });
  if (!args.only) return list;
  const wanted = new Set(args.only);
  return list.filter((item) => wanted.has(item.key));
}

function readManifest() {
  try {
    return JSON.parse(readFileSync(MANIFEST, 'utf8'));
  } catch (error) {
    return { version: 1, cover: '', characters: {}, clues: {} };
  }
}

function writeManifest(manifest) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

/* ---------------------------------------------------------------------- main */

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const items = entriesFor(args);
  mkdirSync(OUT_DIR, { recursive: true });

  const manifest = readManifest();
  manifest.characters = manifest.characters || {};
  manifest.clues = manifest.clues || {};
  manifest.scenes = manifest.scenes || {};
  manifest.epilogue = manifest.epilogue || {};

  if (args.dryRun) {
    const resolved = resolveKey();
    console.log(`base   ${args.baseUrl}`);
    console.log(`model  ${args.model}`);
    console.log(`key    ${resolved.key ? `found (${resolved.source})` : 'MISSING'}`);
    console.log(`out    ${OUT_DIR}\n`);
    for (const item of items) {
      console.log(`--- ${item.key}  ${item.entry.aspect}  ${sizesFor(item.entry.aspect)[0]}`);
      console.log(buildPrompt(item.entry));
      console.log('');
    }
    return;
  }

  const { key, source } = resolveKey();
  if (!key) {
    console.error('没有找到 ARK_API_KEY。把 key 写进 detective-rpg/.art-key（一行），或设环境变量 ARK_API_KEY。');
    process.exit(2);
  }
  let model = args.model;
  if (args.autoModel) {
    const resolved = await resolveModel({ baseUrl: args.baseUrl, apiKey: key, preferred: args.model });
    model = resolved.model;
    if (resolved.reason === 'auto') console.log(`model: ${model}（按账号可用列表自动选择）`);
    else if (resolved.reason !== 'ok') console.log(`model: ${model}（${resolved.reason}）`);
    if (resolved.ids) console.log(`可用出图模型：${resolved.ids.join(', ')}`);
  }
  console.log(`key: ${source} · model: ${model} · 目标 ${items.length} 张\n`);

  let made = 0;
  let skipped = 0;
  let failed = 0;

  for (const item of items) {
    const file = item.entry.file;
    const existing = ['.png', '.jpg', '.webp']
      .map((ext) => `${file}${ext}`)
      .find((name) => existsSync(join(OUT_DIR, name)));

    if (existing && !args.force) {
      skipped += 1;
      console.log(`= ${item.key.padEnd(12)} 已有 ${existing}`);
      record(manifest, item, existing);
      continue;
    }

    const prompt = buildPrompt(item.entry);
    const sizes = args.size ? [args.size] : sizesFor(item.entry.aspect);
    let saved = null;
    let lastError = null;

    for (const size of sizes) {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const started = Date.now();
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
          let buffer;
          try {
            buffer = await requestImage({
              baseUrl: args.baseUrl,
              model,
              prompt,
              size,
              apiKey: key,
              signal: controller.signal,
            });
          } finally {
            clearTimeout(timer);
          }
          const ext = sniff(buffer);
          const name = `${file}.${ext}`;
          writeFileSync(join(OUT_DIR, name), buffer);
          saved = name;
          const seconds = Math.round((Date.now() - started) / 1000);
          console.log(`✓ ${item.key.padEnd(12)} ${name}  ${Math.round(buffer.length / 1024)}KB  ${size}  ${seconds}s`);
          break;
        } catch (error) {
          lastError = error;
          const status = error && error.status;
          if (status === 401 || status === 403) {
            console.error(`✗ ${item.key}: 鉴权失败（${error.message}）。检查 key、实名认证和模型是否已开通。`);
            process.exit(3);
          }
          if (status === 404) {
            console.error(`✗ 模型不可用：${error.message.slice(0, 300)}`);
            console.error('  用 --auto-model 让脚本从账号的可用列表里挑一个，或用 --model 指定控制台里的模型 ID。');
            process.exit(4);
          }
          // Only a complaint about the size is worth retrying at another size.
          const sizeComplaint = status === 400 && /(size|width|height|dimension|resolution|aspect)/i.test(error.message || '');
          if (sizeComplaint && size !== sizes[sizes.length - 1]) break;
          const retryable = status === 429 || (status >= 500 && status < 600) || !status;
          if (retryable && attempt < 3) {
            const wait = attempt * 3000;
            console.log(`… ${item.key} ${status || ''} ${error.message.slice(0, 120)} · ${wait / 1000}s 后重试`);
            await sleep(wait);
            continue;
          }
          console.error(`✗ ${item.key} (${size}): ${error.message.slice(0, 300)}`);
          break;
        }
      }
      if (saved) break;
    }

    if (saved) {
      record(manifest, item, saved);
      made += 1;
      await sleep(1200);
    } else {
      failed += 1;
      if (lastError && /model/i.test(String(lastError.message))) {
        console.error(`  提示：模型 ID 可能不对。用 --model 指定控制台里看到的 Seedream 模型 ID。`);
      }
    }
  }

  manifest.generatedAt = new Date().toISOString();
  manifest.model = args.model;
  writeManifest(manifest);
  console.log(`\n完成：生成 ${made}，跳过 ${skipped}，失败 ${failed}`);
  console.log(`manifest: ${MANIFEST}`);
  if (failed) process.exitCode = 1;
}

function record(manifest, item, file) {
  if (item.group === 'cover') manifest.cover = file;
  else if (item.group === 'scene') manifest.scene = file;
  else if (item.group === 'scenes') manifest.scenes[item.caseId] = file;
  else if (item.group === 'cutouts') return;
  else if (item.group === 'characters') manifest.characters[item.key] = file;
  else if (item.group === 'epilogue') manifest.epilogue[item.key] = file;
  else manifest.clues[item.key] = file;
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
