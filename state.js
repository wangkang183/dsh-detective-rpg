/**
 * Persistence for the detective role-play plugin.
 *
 * One JSON document under $DSH_HOME/storages/detective-rpg/games.json holds one
 * game per DSH session. The file is the shared source of truth between the
 * sidebar panel (HTTP routes) and the chat tools, so both surfaces continue the
 * same interrogation. A failed write keeps the in-memory copy usable: losing
 * history is better than breaking a running game.
 */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const HOME = process.env.DSH_HOME || join(homedir(), '.dsh');
const FILE = join(HOME, 'storages', 'detective-rpg', 'games.json');
/** v2 introduced save slots: { active, seq, saves: { [id]: game } }. v1 files are folded in on read. */
const VERSION = 2;
const MAX_TALK_TURNS = 24;
const MAX_AUDIT_ROWS = 40;

let cache = null;
let cacheStamp = null;

function empty() {
  return { version: VERSION, games: {} };
}

function warn(error) {
  try {
    console.warn('[detective-rpg] storage:', error && error.message ? error.message : error);
  } catch (ignored) {
    /* no console available */
  }
}

/** mtime:size of the file, so another process's write is noticed. */
function fileStamp() {
  try {
    const info = statSync(FILE);
    return `${info.mtimeMs}:${info.size}`;
  } catch (ignored) {
    return 'missing';
  }
}

/** Move a broken file aside instead of letting the next write overwrite it. */
function quarantine(reason) {
  try {
    const backup = `${FILE}.corrupt-${Date.now()}`;
    renameSync(FILE, backup);
    warn(`${reason}; the file was moved to ${backup}`);
  } catch (ignored) {
    /* the caller falls back to an empty store */
  }
}

function load() {
  const stamp = fileStamp();
  if (cache && stamp === cacheStamp) return cache;
  cache = null;
  cacheStamp = stamp;
  try {
    const raw = readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.games && typeof parsed.games === 'object') {
      cache = { version: VERSION, games: parsed.games };
      return cache;
    }
    quarantine('games.json has no games table');
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      /* nothing saved yet */
    } else if (error instanceof SyntaxError) {
      warn(error);
      quarantine('games.json is not valid JSON');
    } else if (error) {
      warn(error);
    }
  }
  cache = empty();
  cacheStamp = fileStamp();
  return cache;
}

function flush() {
  const current = cache || empty();
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    const temp = `${FILE}.tmp`;
    writeFileSync(temp, JSON.stringify(current), 'utf8');
    renameSync(temp, FILE);
    cacheStamp = fileStamp();
    return true;
  } catch (error) {
    warn(error);
    return false;
  }
}

function text(value, limit) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, limit || 2000);
}

function uniqueList(list) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const value = typeof entry === 'string' ? entry.trim() : '';
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

export function gameKey(sessionId) {
  const key = String(sessionId || '').trim();
  return key || 'default';
}

function normalizeTalk(turn) {
  if (!turn || typeof turn !== 'object') return null;
  const role = turn.role === 'character' ? 'character' : 'player';
  const body = text(turn.text, 1200);
  if (!body) return null;
  return {
    role,
    text: body,
    at: typeof turn.at === 'string' ? turn.at : new Date().toISOString(),
    ...(Array.isArray(turn.clueIds) && turn.clueIds.length ? { clueIds: uniqueList(turn.clueIds) } : {}),
  };
}

/** 三周目·现场找物：只记 "哪个 spot 已被翻过"。 */
function normalizeHunt(raw) {
  const found = {};
  if (raw && raw.found && typeof raw.found === 'object') {
    for (const [id, at] of Object.entries(raw.found)) {
      const key = text(id, 40);
      if (!key) continue;
      found[key] = typeof at === 'string' ? at : new Date().toISOString();
    }
  }
  return { found };
}

/** 三周目·骰局：每局的喊法、点数与结果。 */
function normalizeDice(raw) {
  const rolls = (Array.isArray(raw && raw.rolls) ? raw.rolls : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => {
      const face = (value, fallback) => (
        Number.isFinite(value) ? Math.max(1, Math.min(6, Math.trunc(value))) : fallback
      );
      return {
        at: typeof row.at === 'string' ? row.at : new Date().toISOString(),
        call: row.call === 'big' ? 'big' : 'small',
        dice: [face(row.dice && row.dice[0], 1), face(row.dice && row.dice[1], 1)],
        win: row.win === true,
        line: text(row.line, 500),
      };
    })
    .filter((row) => row.line)
    .slice(-30);
  return { rolls };
}

function normalizeGame(raw, caseId) {
  const game = raw && typeof raw === 'object' ? raw : {};
  const talks = {};
  if (game.talks && typeof game.talks === 'object') {
    for (const [key, list] of Object.entries(game.talks)) {
      const turns = (Array.isArray(list) ? list : []).map(normalizeTalk).filter(Boolean).slice(-MAX_TALK_TURNS);
      if (turns.length) talks[key] = turns;
    }
  }
  return {
    caseId: text(game.caseId || caseId, 60),
    startedAt: typeof game.startedAt === 'string' ? game.startedAt : new Date().toISOString(),
    updatedAt: typeof game.updatedAt === 'string' ? game.updatedAt : new Date().toISOString(),
    talks,
    clues: uniqueList(game.clues),
    clueSources: game.clueSources && typeof game.clueSources === 'object' ? { ...game.clueSources } : {},
    inspected: uniqueList(game.inspected),
    audit: (Array.isArray(game.audit) ? game.audit : []).filter((row) => row && typeof row === 'object').slice(-MAX_AUDIT_ROWS),
    count: Number.isFinite(game.count) ? Math.max(0, Math.trunc(game.count)) : 0,
    searches: (Array.isArray(game.searches) ? game.searches : [])
      .filter((row) => row && typeof row === 'object')
      .slice(-30),
    hunt: normalizeHunt(game.hunt),
    dice: normalizeDice(game.dice),
    notes: (Array.isArray(game.notes) ? game.notes : [])
      .filter((row) => row && typeof row === 'object' && typeof row.text === 'string')
      .map((row, index) => ({
        id: text(row.id, 30) || `n${index}`,
        text: text(row.text, 800),
        source: text(row.source, 60),
        at: typeof row.at === 'string' ? row.at : new Date().toISOString(),
      }))
      .filter((row) => row.text)
      .slice(-200),
    /** Minutes after 22:30. A confrontation costs 140; dawn at 05:30 is 420. */
    clock: Number.isFinite(game.clock) ? Math.max(0, Math.trunc(game.clock)) : 0,
    attempts: (Array.isArray(game.attempts) ? game.attempts : [])
      .filter((row) => row && typeof row === 'object')
      .slice(-30),
    initiatives: {
      fired: game.initiatives && game.initiatives.fired && typeof game.initiatives.fired === 'object'
        ? { ...game.initiatives.fired }
        : {},
      pending: game.initiatives && game.initiatives.pending && typeof game.initiatives.pending === 'object'
        && game.initiatives.pending.characterId
        ? {
            characterId: text(game.initiatives.pending.characterId, 40),
            fireId: text(game.initiatives.pending.fireId, 60),
            hint: text(game.initiatives.pending.hint, 140),
            at: typeof game.initiatives.pending.at === 'string'
              ? game.initiatives.pending.at
              : new Date().toISOString(),
          }
        : null,
    },
    finished: game.finished && typeof game.finished === 'object' && caseId ? normalizeFinished(game.finished) : null,
  };
}

function normalizeFinished(value) {
  return {
    suspect: text(value.suspect, 60),
    correct: value.correct === true,
    ending: text(value.ending, 40) || 'wrong',
    at: typeof value.at === 'string' ? value.at : new Date().toISOString(),
  };
}

/* ---------------------------------------------------------------- saves */

/**
 * A session holds several saves and one active pointer. Saves are independent:
 * starting a new one keeps the old one intact, so a player can run the case
 * again from zero without losing the run they are in the middle of.
 */
function normalizeSlot(raw, caseId) {
  const slot = { active: null, seq: 0, saves: {} };
  if (!raw || typeof raw !== 'object') return slot;

  if (raw.saves && typeof raw.saves === 'object') {
    // The counter must survive deletions, otherwise a fresh save after clearing
    // everything would reuse an id that already meant something.
    const stored = Number(raw.seq);
    if (Number.isFinite(stored) && stored > 0) slot.seq = Math.floor(stored);
    for (const [id, save] of Object.entries(raw.saves)) {
      if (!save || typeof save !== 'object') continue;
      slot.saves[id] = { ...normalizeGame(save, caseId), id, label: text(save.label, 40) };
      const number = Number(String(id).replace(/\D/g, '')) || 0;
      if (number > slot.seq) slot.seq = number;
    }
    slot.active = typeof raw.active === 'string' && slot.saves[raw.active]
      ? raw.active
      : Object.keys(slot.saves)[0] || null;
    return slot;
  }

  // v1 file: one flat game per session. Fold it in as the first save.
  if (raw.talks || raw.clues || raw.caseId) {
    slot.saves.s1 = { ...normalizeGame(raw, caseId), id: 's1', label: '' };
    slot.active = 's1';
    slot.seq = 1;
  }
  return slot;
}

function slotKey(sessionId, caseId) {
  return `${gameKey(sessionId)}::${caseId}`;
}

function slotOf(store, sessionId, caseId) {
  const key = slotKey(sessionId, caseId);
  const legacyKey = gameKey(sessionId);
  // Older files keyed a slot by session alone. Move it under its case the
  // first time a case-scoped read happens.
  if (!store.games[key] && legacyKey !== key && store.games[legacyKey]) {
    const legacy = store.games[legacyKey];
    const saves = legacy && legacy.saves ? Object.values(legacy.saves) : [];
    const legacyCase = saves.find((save) => save && save.caseId)?.caseId || caseId;
    if (legacyCase === caseId) {
      store.games[key] = legacy;
      delete store.games[legacyKey];
    }
  }
  const slot = normalizeSlot(store.games[key], caseId);
  store.games[key] = slot;
  return slot;
}

export function activeGame(sessionId, caseId) {
  const store = load();
  const slot = slotOf(store, sessionId, caseId);
  return slot.active ? slot.saves[slot.active] || null : null;
}

export function createSave(sessionId, caseId) {
  const store = load();
  const slot = slotOf(store, sessionId, caseId);
  const now = new Date().toISOString();
  slot.seq += 1;
  const id = `s${slot.seq}`;
  slot.saves[id] = { ...normalizeGame({ caseId, startedAt: now, updatedAt: now }, caseId), id, label: '' };
  slot.active = id;
  flush();
  return slot.saves[id];
}

/** Mutate the active save and persist it. */
export function updateGame(sessionId, caseId, mutator) {
  const store = load();
  const slot = slotOf(store, sessionId, caseId);
  if (!slot.active || !slot.saves[slot.active]) {
    const now = new Date().toISOString();
    slot.seq += 1;
    slot.active = `s${slot.seq}`;
    slot.saves[slot.active] = {
      ...normalizeGame({ caseId, startedAt: now, updatedAt: now }, caseId),
      id: slot.active,
      label: '',
    };
  }
  const game = slot.saves[slot.active];
  mutator(game);
  game.updatedAt = new Date().toISOString();
  slot.saves[slot.active] = normalizeGame(game, caseId);
  slot.saves[slot.active].id = slot.active;
  slot.saves[slot.active].label = game.label || '';
  flush();
  return slot.saves[slot.active];
}

function countAsked(game) {
  return Object.values(game.talks || {}).reduce(
    (sum, turns) => sum + (turns || []).filter((turn) => turn.role === 'player').length,
    0,
  );
}

/** One row per save, newest first, with the numbers the panel shows. */
export function listSaves(sessionId, caseId) {
  const store = load();
  const slot = slotOf(store, sessionId, caseId);
  return Object.values(slot.saves)
    .map((game, index) => {
      const order = Number(String(game.id).replace(/\D/g, '')) || index + 1;
      return {
        id: game.id,
        label: game.label || `第 ${order} 档`,
        current: game.id === slot.active,
        startedAt: game.startedAt,
        updatedAt: game.updatedAt,
        clues: (game.clues || []).length,
        asked: countAsked(game),
        finished: Boolean(game.finished),
        ending: game.finished ? game.finished.ending : null,
        order,
      };
    })
    .sort((left, right) => right.order - left.order)
    .map(({ order, ...row }) => row);
}

export function switchSave(sessionId, caseId, saveId) {
  const store = load();
  const slot = slotOf(store, sessionId, caseId);
  if (!slot.saves[saveId]) return null;
  slot.active = saveId;
  flush();
  return slot.saves[saveId];
}

/** Remove one save; the most recent survivor becomes active. */
export function deleteSave(sessionId, caseId, saveId) {
  const store = load();
  const slot = slotOf(store, sessionId, caseId);
  if (!slot.saves[saveId]) return null;
  delete slot.saves[saveId];
  if (slot.active === saveId) {
    const remaining = Object.keys(slot.saves);
    slot.active = remaining.length
      ? remaining.sort((left, right) => (Number(right.slice(1)) || 0) - (Number(left.slice(1)) || 0))[0]
      : null;
  }
  flush();
  return slot.active ? slot.saves[slot.active] : null;
}

/** Add clues once each, remembering which character or place produced them. */
export function mergeClues(game, clues, source) {
  const added = [];
  for (const id of uniqueList(clues)) {
    if (game.clues.includes(id)) continue;
    game.clues.push(id);
    game.clueSources[id] = text(source, 60) || 'unknown';
    added.push(id);
  }
  return added;
}

export { text, uniqueList, MAX_TALK_TURNS, MAX_AUDIT_ROWS };
