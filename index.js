/**
 * Detective role-play — Host half.
 *
 * Two surfaces, one game:
 *   • the right-sidebar panel talks to `POST /detective-rpg/api`;
 *   • the chat tools (`detective_*`) call the same service.
 *
 * Both read and write the same per-session game, so a question asked in the
 * panel can be followed up in chat and the notebook stays in sync.
 *
 * Everything model-facing lives in engine.js: each character turn is one
 * reviewer agent + one actor agent + one reviewer pass, started with
 * `ctx.subagents.startActivation` under the session's own Agent.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { decideConfrontation, findHuntSpot, rollDice, runConfrontation, runExchange, runSearch } from './engine.js';
import {
  activeGame,
  createSave,
  deleteSave,
  gameKey,
  listSaves,
  mergeClues,
  switchSave,
  text,
  updateGame,
} from './state.js';
import { createTools } from './tools.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROUTE = '/detective-rpg/api';
const ROUTE_ART = '/detective-rpg/art';
const API_HEADER = 'x-detective-rpg';
const BODY_LIMIT = 64 * 1024;
const ERROR_TTL_MS = 90_000;

const DEFAULTS = {
  maxRounds: 3,
  /** Messages of the character's own conversation history given to the actor. */
  maxHistory: 12,
  agentPreset: 'detective-npc',
  defaultCase: 'tingyun',
  childProvider: 'spawn',
  requireTrust: false,
};

/* --------------------------------------------------------------------- art */

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
// Art routes are derived from assets/art/manifest.json at activation, one exact
// path per file; regenerating art needs a reload so the new paths register.

/**
 * Read the generated art manifest once at activation. Images are optional: a
 * missing manifest or file simply means the panel keeps its typographic
 * fallback, so a fresh checkout plays without ever generating anything.
 */
function loadArt() {
  const directory = join(HERE, 'assets', 'art');
  const art = {
    cover: null,
    scene: null,
    scenes: {},
    player: null,
    casefile: null,
    notebook: null,
    characters: {},
    clues: {},
    epilogue: {},
    files: new Map(),
  };
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  } catch (error) {
    return art;
  }
  const claim = (file) => {
    if (typeof file !== 'string' || !file) return null;
    const name = file.replace(/[^A-Za-z0-9._-]/g, '');
    const full = join(directory, name);
    const extension = name.split('.').pop().toLowerCase();
    if (!MIME[extension] || !existsSync(full)) return null;
    art.files.set(name, { full, mime: MIME[extension] });
    return `${ROUTE_ART}/${name}`;
  };
  art.cover = claim(manifest.cover);
  art.scene = claim(manifest.scene);
  for (const [caseId, file] of Object.entries(manifest.scenes || {})) {
    const url = claim(file);
    if (url) art.scenes[caseId] = url;
  }
  art.casefile = claim(manifest.casefile);
  art.notebook = claim(manifest.notebook);
  art.player = claim(manifest.player) || (manifest.characters && manifest.characters.player
    ? claim(manifest.characters.player)
    : null);
  for (const [id, file] of Object.entries(manifest.characters || {})) {
    if (id === 'player') continue;
    const url = claim(file);
    if (url) art.characters[id] = url;
  }
  for (const [id, file] of Object.entries(manifest.clues || {})) {
    const url = claim(file);
    if (url) art.clues[id] = url;
  }
  for (const [id, file] of Object.entries(manifest.epilogue || {})) {
    const url = claim(file);
    if (url) art.epilogue[id] = url;
  }
  return art;
}

/* ------------------------------------------------------------------- cases */

function loadCases() {
  const directory = join(HERE, 'cases');
  const cases = new Map();
  let names = [];
  try {
    names = readdirSync(directory).filter((name) => name.endsWith('.json'));
  } catch (error) {
    try {
      console.warn('[detective-rpg] cases directory unreadable', error && error.message);
    } catch (ignored) {
      /* no console */
    }
    return cases;
  }
  for (const name of names) {
    try {
      const data = JSON.parse(readFileSync(join(directory, name), 'utf8'));
      if (!data || !data.id || !Array.isArray(data.characters)) continue;
      cases.set(data.id, data);
    } catch (error) {
      try {
        console.warn(`[detective-rpg] case ${name} skipped`, error && error.message);
      } catch (ignored) {
        /* no console */
      }
    }
  }
  return cases;
}

function publicCase(data) {
  return {
    id: data.id,
    title: data.title,
    episode: data.episode || '',
    subtitle: data.subtitle,
    place: data.place,
    time: data.time,
    playerRole: data.playerRole,
    objective: data.objective,
    briefing: Array.isArray(data.briefing) ? data.briefing : [],
    scene: data.scene || '',
    clueTotal: Array.isArray(data.clues) ? data.clues.length : 0,
    characterTotal: Array.isArray(data.characters) ? data.characters.length : 0,
    evidenceRoles: keyRolesOf(data),
  };
}

/**
 * Labels for the evidence slots, one per solution key clue, in the same order.
 * Only the labels leave the Host — which clue belongs in a slot is the puzzle.
 */
function keyRolesOf(data) {
  const solution = data.solution || {};
  const keyClues = Array.isArray(solution.keyClues) ? solution.keyClues : [];
  const labels = Array.isArray(solution.keyRoles) ? solution.keyRoles : [];
  return keyClues.map((_, index) => {
    const label = typeof labels[index] === 'string' ? labels[index].trim() : '';
    return label || `证据 ${index + 1}`;
  });
}

function solutionView(data) {
  const solution = data.solution || {};
  const culprit = (data.characters || []).find((entry) => entry.id === solution.culprit);
  return {
    culprit: culprit ? `${culprit.name}（${culprit.role}）` : solution.culprit,
    method: solution.method || '',
    escape: solution.escape || '',
    alibi: solution.alibi || '',
    motive: solution.motive || '',
    timeline: Array.isArray(solution.timeline) ? solution.timeline : [],
  };
}

/**
 * The timeline tab only shows what the player has actually learned: an entry
 * gated by a clue appears once the clue is in the notebook; one gated by a
 * talk appears once that character has said something matching `match`.
 */
export function visibleTimeline(data, game) {
  const rows = Array.isArray(data.timeline) ? data.timeline : [];
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    let visible = Boolean(row.base);
    if (!visible && row.clue) visible = (game.clues || []).includes(row.clue);
    if (!visible && row.talk) {
      const turns = (game.talks || {})[row.talk];
      const words = row.match ? (Array.isArray(row.match) ? row.match : [row.match]) : null;
      visible = Array.isArray(turns) && turns.some((turn) =>
        turn && turn.role === 'character'
        && (!words || words.some((word) => String(turn.text || '').includes(word))));
    }
    if (!visible) continue;
    const who = row.who ? (data.characters || []).find((character) => character.id === row.who) : null;
    out.push({
      id: row.id || `${row.at || ''}-${out.length}`,
      at: row.at || '',
      sort: Number(row.sort) || 0,
      kind: row.kind || 'fact',
      who: row.who || null,
      name: who ? who.name : '',
      text: row.text || '',
    });
  }
  out.sort((a, b) => a.sort - b.sort || String(a.at).localeCompare(String(b.at)));
  return out;
}

/* ------------------------------------------------------------ initiatives */

/**
 * A character starting the conversation on their own. The opening line is
 * authored, not generated: it has to land at a specific point in the case, and
 * these beats are the only place the player gets approached without asking.
 */
function allInitiatives(data) {
  const list = [];
  for (const character of data.characters || []) {
    for (const initiative of character.initiatives || []) {
      if (!initiative || !initiative.id) continue;
      list.push({ ...initiative, characterId: character.id, characterName: character.name });
    }
  }
  return list;
}

/** The first unfired beat whose conditions the current game satisfies. */
function pickInitiative(data, game) {
  if (game.finished) return null;
  // One callout at a time: don't overwrite a beat the player has not opened yet.
  if (game.initiatives && game.initiatives.pending) return null;
  const fired = (game.initiatives && game.initiatives.fired) || {};
  const totalTalks = Object.values(game.talks || {}).reduce(
    (sum, turns) => sum + (turns || []).filter((turn) => turn.role === 'player').length,
    0,
  );
  const inspected = (game.inspected || []).length;
  const clues = new Set(game.clues || []);
  for (const initiative of allInitiatives(data)) {
    if (fired[initiative.id]) continue;
    if (initiative.minTalks && totalTalks < initiative.minTalks) continue;
    if (initiative.minInspected && inspected < initiative.minInspected) continue;
    if (initiative.minClues && clues.size < initiative.minClues) continue;
    if (Array.isArray(initiative.hasClues) && !initiative.hasClues.every((id) => clues.has(id))) continue;
    return initiative;
  }
  return null;
}

function applyInitiative(draft, initiative) {
  const at = new Date().toISOString();
  const talks = draft.talks[initiative.characterId] || (draft.talks[initiative.characterId] = []);
  talks.push({
    role: 'character',
    text: `${initiative.open}\n\n${initiative.line}`,
    at,
  });
  if (talks.length > 24) draft.talks[initiative.characterId] = talks.slice(-24);
  draft.initiatives.fired[initiative.id] = at;
  draft.initiatives.pending = {
    characterId: initiative.characterId,
    fireId: initiative.id,
    hint: initiative.hint || `${initiative.characterName}在等你`,
    at,
  };
}

/* ------------------------------------------------------------------ service */

function createService({ config, data, runs, errors, art, catalog, isUnlocked }) {
  /** runs/errors are keyed per session and case: two cases never block each other. */
  const serviceKey = (sessionId) => `${gameKey(sessionId)}::${data.id}`;

  /** The catalog as this session sees it: which cases are open, started, done. */
  function caseCatalog(sessionId) {
    return (catalog || []).map((entry) => {
      const own = listSaves(sessionId, entry.id);
      const needs = entry.requires ? listSaves(sessionId, entry.requires) : [];
      return {
        id: entry.id,
        title: entry.title,
        subtitle: entry.subtitle || '',
        episode: entry.episode || '',
        unlocked: !entry.requires || own.length > 0 || needs.some((row) => row.finished),
        started: own.length > 0,
        finished: own.some((row) => row.finished),
      };
    });
  }

  function requireCharacter(name) {
    const needle = text(name, 60).toLowerCase();
    if (!needle) throw coded('bad-request', '请指定要问的角色。');
    const found = data.characters.find(
      (entry) => entry.id.toLowerCase() === needle || entry.name.toLowerCase() === needle,
    );
    if (found) return found;
    const partial = data.characters.filter(
      (entry) => entry.name.includes(needle) || entry.role.includes(needle) || entry.id.includes(needle),
    );
    if (partial.length === 1) return partial[0];
    throw coded('bad-request', `没有找到角色「${name}」。可选：${data.characters.map((entry) => entry.name).join('、')}`);
  }

  function requirePlace(name) {
    const needle = text(name, 60).toLowerCase();
    const found = (data.places || []).find(
      (entry) => entry.id.toLowerCase() === needle || entry.name.toLowerCase() === needle,
    );
    if (found) return found;
    const partial = (data.places || []).filter((entry) => entry.name.includes(needle));
    if (partial.length === 1) return partial[0];
    throw coded('bad-request', `没有这个地点。可选：${(data.places || []).map((entry) => entry.name).join('、')}`);
  }

  function currentGame(sessionId) {
    return activeGame(sessionId, data.id);
  }

  function stateView(sessionId) {
    const key = serviceKey(sessionId);
    const game = currentGame(sessionId);
    const run = runs.get(key);
    const error = errors.get(key);
    const cases = caseCatalog(sessionId);
    const nextMeta = data.next ? cases.find((entry) => entry.id === data.next) : null;
    const base = {
      cases,
      nextCase: nextMeta && nextMeta.unlocked
        ? { id: nextMeta.id, title: nextMeta.title, episode: nextMeta.episode }
        : null,
      case: {
        ...publicCase(data),
        cover: art.cover,
        sceneImage: art.scenes[data.id] || art.scene,
        // Cases may cast a different protagonist (the third night is the
        // police captain's): `playerArt` names the character portrait.
        playerPortrait: (data.playerArt && art.characters[data.playerArt]) || art.player,
        caseFileImage: art.casefile,
        notebookImage: art.notebook,
      },
      characters: data.characters.map((entry) => ({
        id: entry.id,
        name: entry.name,
        role: entry.role,
        age: entry.age,
        glyph: entry.glyph || '·',
        portrait: art.characters[entry.id] || null,
        scene: entry.scene || '',
        public: entry.public,
        witness: entry.witness === true,
      })),
      places: (data.places || []).map((entry) => ({
        id: entry.id,
        name: entry.name,
        hint: entry.hint,
        inspected: Boolean(game && game.inspected.includes(entry.id)),
      })),
      run: run
        ? {
            active: true,
            kind: run.kind || 'ask',
            phase: run.phase,
            attempt: run.attempt,
            characterId: run.characterId,
            question: run.question,
            startedAt: run.startedAt,
          }
        : null,
      error: error && Date.now() - error.at < ERROR_TTL_MS ? { message: error.message, at: error.at } : null,
    };

    if (!game) {
      return {
        ...base,
        started: false,
        saveId: null,
        saves: listSaves(sessionId, data.id),
        progress: { cluesFound: 0, cluesTotal: base.case.clueTotal, asked: 0, finished: false },
        clues: [],
        clueSlots: (data.clues || []).map(() => ({ found: false })),
        talks: {},
        timeline: [],
        audit: [],
        finished: null,
      };
    }

    const clueIndex = new Map((data.clues || []).map((clue) => [clue.id, clue]));
    // Every clue gets a slot from the start so the casebook shows what is still
    // missing. A locked slot carries no title, text or photo — only "not yet".
    const foundIds = new Set(game.clues);
    const clueSlots = (data.clues || []).map((clue) => {
      if (!foundIds.has(clue.id)) return { found: false };
      return {
        found: true,
        id: clue.id,
        title: clue.title,
        text: clue.text,
        source: game.clueSources[clue.id] || clue.source || '',
        photo: art.clues[clue.id] || null,
      };
    });
    const clues = game.clues
      .map((id) => {
        const clue = clueIndex.get(id);
        if (!clue) return null;
        return {
          id,
          title: clue.title,
          text: clue.text,
          source: game.clueSources[id] || clue.source || '',
          photo: art.clues[id] || null,
        };
      })
      .filter(Boolean);

    const talks = {};
    let asked = 0;
    for (const [characterId, turns] of Object.entries(game.talks || {})) {
      talks[characterId] = turns.slice(-16);
      asked += turns.filter((turn) => turn.role === 'player').length;
    }

    return {
      ...base,
      started: true,
      saveId: game.id || null,
      saves: listSaves(sessionId, data.id),
      progress: {
        cluesFound: clues.length,
        cluesTotal: base.case.clueTotal,
        asked,
        finished: Boolean(game.finished),
      },
      clues,
      clueSlots,
      notes: game.notes,
      timeline: visibleTimeline(data, game),
      pending: game.initiatives.pending,
      clock: game.clock || 0,
      dawn: DAWN,
      clockLabel: clockLabel(game.clock),
      lastConfrontation: (() => {
        const rows = game.attempts || [];
        const last = rows[rows.length - 1];
        if (!last) return null;
        const index = new Map((data.clues || []).map((clue) => [clue.id, clue]));
        return {
          at: last.at,
          suspectName: last.suspectName,
          verdict: last.verdict === 'collapse' ? 'collapse' : 'failed',
          line: last.line,
          reasoning: last.reasoning || '',
          evidence: (last.evidence || [])
            .map((id) => {
              const clue = index.get(id);
              return clue ? { id, title: clue.title, text: clue.text, photo: art.clues[clue.id] || null } : null;
            })
            .filter(Boolean),
        };
      })(),
      talks,
      // The reviewer's verdicts, reasons and timings never leave the Host: the
      // browser only learns which exchange finished last, so the scene can mark
      // that card as new.
      lastExchange: (() => {
        const rows = game.audit || [];
        const last = rows[rows.length - 1];
        return last ? { characterId: last.characterId, at: last.at } : null;
      })(),
      lastSearch: (() => {
        const rows = game.searches || [];
        const last = rows[rows.length - 1];
        if (!last) return null;
        const clue = last.found ? (data.clues || []).find((entry) => entry.id === last.found) : null;
        return {
          at: last.at,
          line: last.line,
          found: clue
            ? { id: clue.id, title: clue.title, text: clue.text, photo: art.clues[clue.id] || null }
            : null,
        };
      })(),
      // The hunt only tells the browser which spots are already turned over
      // (so they can be marked); where the unfound spots are stays here.
      hunt: (() => {
        const spec = data.hunt;
        if (!spec) return null;
        const spots = Array.isArray(spec.spots) ? spec.spots : [];
        return {
          title: spec.title || '现场找物',
          prompt: spec.prompt || '点画面里你觉得可疑的地方，凑近看。',
          total: spots.length,
          found: spots
            .filter((spot) => game.hunt.found[spot.id])
            .map((spot) => ({ id: spot.id, x: spot.x, y: spot.y, w: spot.w, h: spot.h })),
        };
      })(),
      dice: (() => {
        const spec = data.dice;
        if (!spec) return null;
        const character = (data.characters || []).find((entry) => entry.id === spec.character);
        const rounds = Math.max(1, Number(spec.rounds) || 3);
        const played = game.dice.rolls.map((row) => ({
          at: row.at, call: row.call, dice: row.dice, win: row.win, line: row.line,
        }));
        return {
          title: spec.title || '骰局',
          intro: spec.intro || '',
          characterId: spec.character || '',
          characterName: character ? character.name : '',
          rounds,
          left: Math.max(0, rounds - played.length),
          exhausted: spec.exhausted || '骰局已经散了。',
          played,
        };
      })(),
      finished: game.finished
        ? {
            ...game.finished,
            title: endingOf(game.finished.ending).title,
            body: endingOf(game.finished.ending).body,
            solution: solutionView(data),
            // The last case closes the whole story: its epilogue slides are
            // only sent once the game is finished.
            epilogue: epilogueView(data),
          }
        : null,
    };
  }

  function endingOf(id) {
    const endings = data.endings || {};
    const ending = endings[id] || endings.wrong || {};
    return { title: ending.title || '结局', body: ending.body || '' };
  }

  /**
   * The epilogue slides' `image` is an art file name (`scene-attic.webp`).
   * Only files the host actually serves are turned into URLs; anything
   * unknown stays null so the client simply skips the picture.
   */
  function epilogueView(source) {
    const epilogue = source.epilogue;
    if (!epilogue || !Array.isArray(epilogue.slides) || !epilogue.slides.length) return null;
    return {
      title: epilogue.title || '前因后果',
      kicker: epilogue.kicker || '',
      slides: epilogue.slides.map((slide) => ({
        id: slide.id || '',
        kicker: slide.kicker || '',
        title: slide.title || '',
        text: slide.text || '',
        image: slide.image && art.files.has(slide.image) ? `${ROUTE_ART}/${slide.image}` : null,
      })),
    };
  }

  function start(sessionId, options) {
    const key = serviceKey(sessionId);
    if (runs.has(key)) throw coded('busy', '角色还在说话，稍等一下。');
    if (typeof isUnlocked === 'function' && !isUnlocked(sessionId)) {
      const previous = catalog.find((entry) => entry.id === data.unlockedBy);
      throw coded('locked', `这一周目还没开启：先解开《${previous ? previous.title : data.unlockedBy}》再看。`);
    }
    const existing = currentGame(sessionId);
    if (existing && !(options && options.restart)) {
      const view = stateView(sessionId);
      return { view, text: startText(view) };
    }
    createSave(sessionId, data.id);
    const view = stateView(sessionId);
    return { view, text: startText(view) };
  }

  function startText(view) {
    const lines = [
      `《${view.case.title}》`,
      view.case.subtitle,
      '',
      ...view.case.briefing,
      '',
      `目标：${view.case.objective}`,
      '',
      `在场的人：${view.characters.map((entry) => `${entry.name}（${entry.role}）`).join('、')}`,
      `可以勘察：${view.places.map((entry) => entry.name).join('、')}`,
      ...(view.hunt ? ['这一夜的现场可以亲自找：在左侧「探案」页面点「现场找物」，点画面里可疑的地方。'] : []),
      ...(view.dice ? [`这一夜还有「骰局」：猜大或猜小赢下${view.dice.characterName}，就能换到一个说法。`] : []),
      '',
      view.case.evidenceRoles && view.case.evidenceRoles.length
        ? `用 detective_talk 向某人问话，用 detective_inspect 勘察地点，用 detective_search 凭分析搜证，用 detective_accuse 当面对质——按「${view.case.evidenceRoles.join(' / ')}」每个槽位各摆一件证据。左侧栏「探案」打开的那一整页是同一局游戏。`
        : '用 detective_talk 向某人问话，用 detective_inspect 勘察地点，用 detective_search 凭分析搜证，用 detective_accuse 当面对质。左侧栏「探案」打开的那一整页是同一局游戏。',
    ];
    return lines.join('\n');
  }

  function status(sessionId) {
    const view = stateView(sessionId);
    if (!view.started) return `还没有开局。调用 detective_start 开始《${data.title}》。`;
    const lines = [
      `已掌握线索 ${view.progress.cluesFound}/${view.progress.cluesTotal}，问过 ${view.progress.asked} 轮。`,
    ];
    if (view.clues.length) {
      lines.push('', '线索：');
      for (const clue of view.clues) lines.push(`- ${clue.title}（${clue.source}）：${clue.text}`);
    }
    const talked = Object.entries(view.talks)
      .map(([id, turns]) => {
        const character = view.characters.find((entry) => entry.id === id);
        const count = turns.filter((turn) => turn.role === 'player').length;
        return character ? `${character.name} ${count} 轮` : null;
      })
      .filter(Boolean);
    if (talked.length) lines.push('', `问过的人：${talked.join('，')}`);
    const pending = view.places.filter((place) => !place.inspected);
    if (pending.length) lines.push('', `还没勘察：${pending.map((place) => place.name).join('、')}`);
    if (view.finished) lines.push('', `已结案：${view.finished.title}。要重玩请调用 detective_start 并传 restart:true。`);
    return lines.join('\n');
  }

  function inspect(sessionId, placeName) {
    const key = serviceKey(sessionId);
    if (runs.has(key)) throw coded('busy', '角色还在说话，稍等一下。');
    const game = currentGame(sessionId);
    if (!game) throw coded('not-started', '还没有开局，先调用 detective_start。');
    if (game.finished) throw coded('finished', '这一局已经结案了。');
    const place = requirePlace(placeName);
    const first = !game.inspected.includes(place.id);
    let added = [];
    let called = null;
    updateGame(sessionId, data.id, (draft) => {
      added = mergeClues(draft, place.clues || [], place.name);
      if (!draft.inspected.includes(place.id)) draft.inspected.push(place.id);
      const next = pickInitiative(data, draft);
      if (next) {
        applyInitiative(draft, next);
        called = next;
      }
    });
    const view = stateView(sessionId);
    const clueIndex = new Map((data.clues || []).map((clue) => [clue.id, clue]));
    const lines = [`【${place.name}】`, place.text];
    if (added.length) {
      lines.push('', '新线索：');
      for (const id of added) {
        const clue = clueIndex.get(id);
        if (clue) lines.push(`- ${clue.title}：${clue.text}`);
      }
    } else if (!first) {
      lines.push('', '（这里能看的你已经看过了。）');
    }
    if (called) lines.push('', `（${called.hint}）`);
    return { text: lines.join('\n'), view };
  }

  /**
   * 三周目的现场找物：玩家点的是场景图上的百分比坐标，命中了哪个 spot
   * 由 Host 判断；没找到的地方永远不下发坐标。同一个 spot 可以反复点，
   * 线索只会入账一次。
   */
  function hunt(sessionId, payload) {
    const key = serviceKey(sessionId);
    if (runs.has(key)) throw coded('busy', '角色还在说话，稍等一下。');
    const game = currentGame(sessionId);
    if (!game) throw coded('not-started', '还没有开局，先调用 detective_start。');
    if (game.finished) throw coded('finished', '这一局已经结案了。');
    if (!data.hunt || !Array.isArray(data.hunt.spots)) throw coded('bad-request', '这一案没有现场找物。');
    const spot = findHuntSpot(data.hunt, payload && payload.x, payload && payload.y);
    if (!spot) {
      return {
        text: '你凑近看了半天，这里没什么特别的。',
        found: null,
        added: [],
        view: stateView(sessionId),
      };
    }
    const already = Boolean(game.hunt.found[spot.id]);
    let added = [];
    updateGame(sessionId, data.id, (draft) => {
      if (!draft.hunt.found[spot.id]) draft.hunt.found[spot.id] = new Date().toISOString();
      if (spot.clue) added = mergeClues(draft, [spot.clue], data.hunt.title || '现场找物');
    });
    const clueIndex = new Map((data.clues || []).map((clue) => [clue.id, clue]));
    const lines = [spot.text];
    if (added.length) {
      lines.push('', '新线索：');
      for (const id of added) {
        const clue = clueIndex.get(id);
        if (clue) lines.push(`- ${clue.title}：${clue.text}`);
      }
    } else if (already) {
      lines.push('', '（这里你已经看过了。）');
    }
    return { text: lines.join('\n'), found: spot.id, added, view: stateView(sessionId) };
  }

  /**
   * 三周目的骰局：三局，猜大小。赢第 n 局换到 wins[n] 的说法；骰局里
   * 能拿到的线索在别处也拿得到，所以手气差不挡路。
   */
  function dice(sessionId, payload) {
    const key = serviceKey(sessionId);
    if (runs.has(key)) throw coded('busy', '角色还在说话，稍等一下。');
    const game = currentGame(sessionId);
    if (!game) throw coded('not-started', '还没有开局，先调用 detective_start。');
    if (game.finished) throw coded('finished', '这一局已经结案了。');
    const spec = data.dice;
    if (!spec) throw coded('bad-request', '这一案没有骰局。');
    const call = payload && payload.call;
    if (call !== 'big' && call !== 'small') throw coded('bad-request', '请先猜大（8–12）或猜小（2–7）。');
    const rounds = Math.max(1, Number(spec.rounds) || 3);
    if (game.dice.rolls.length >= rounds) throw coded('bad-request', spec.exhausted || '骰局已经散了。');
    const result = rollDice(call);
    const wonBefore = game.dice.rolls.filter((row) => row.win).length;
    const winner = result.win && Array.isArray(spec.wins) ? spec.wins[wonBefore] : null;
    const character = (data.characters || []).find((entry) => entry.id === spec.character);
    const name = character ? character.name : '';
    const line = result.win
      ? (winner && winner.line ? winner.line : (spec.winLine || '你赢了这一局。'))
      : ((Array.isArray(spec.loseLines) && spec.loseLines[game.dice.rolls.length]) || '你输了这一局。');
    let added = [];
    updateGame(sessionId, data.id, (draft) => {
      draft.dice.rolls.push({ at: new Date().toISOString(), call: result.call, dice: result.dice, win: result.win, line });
      if (draft.dice.rolls.length > 30) draft.dice.rolls = draft.dice.rolls.slice(-30);
      if (winner && winner.clue) added = mergeClues(draft, [winner.clue], name || '骰局');
    });
    const clueIndex = new Map((data.clues || []).map((clue) => [clue.id, clue]));
    const lines = [`（骰子落定：${result.dice[0]} + ${result.dice[1]} = ${result.total}）`, line];
    if (added.length) {
      lines.push('', '新线索：');
      for (const id of added) {
        const clue = clueIndex.get(id);
        if (clue) lines.push(`- ${clue.title}：${clue.text}`);
      }
    }
    return { text: lines.join('\n'), dice: result, win: result.win, added, view: stateView(sessionId) };
  }

  /**
   * 22:30 → 05:30 is 420 minutes; a confrontation costs 140, so the night
   * holds at most three attempts. Losing one must hurt enough that trying
   * every suspect in turn is not a strategy.
   */
  const DAWN = 420;
  const CONFRONT_COST = 140;

  function clockLabel(minutes) {
    const total = 22 * 60 + 30 + Math.trunc(minutes || 0);
    const day = Math.floor(total / (24 * 60));
    const rest = total % (24 * 60);
    const hour = Math.floor(rest / 60);
    const minute = rest % 60;
    const pad = (value) => String(value).padStart(2, '0');
    return `${day > 0 ? '次日 ' : ''}${pad(hour)}:${pad(minute)}`;
  }

  /**
   * 对质: the player names a suspect and fills one evidence slot per key role
   * (手法 / 不在场 / 动机 in the bundled case). The Host decides whether the
   * case holds; anything short of that gets the same answer. There is no
   * "this person is innocent" verdict on purpose — that would let the player
   * solve the mystery by accusing everyone in turn.
   */
  async function confront(sessionId, options) {
    const key = serviceKey(sessionId);
    const parent = options && options.parent;
    if (!parent || !parent.id) throw coded('no-agent', '没有可用的 agent 会话。');
    guardIdle(sessionId);
    const game = currentGame(sessionId);
    if (!game) throw coded('not-started', '还没有开局，先调用 detective_start。');
    if (game.finished) throw coded('finished', '这一局已经结案了。');
    if ((game.clock || 0) >= DAWN) throw coded('finished', '天已经亮了，这一局结束了。');

    const suspect = requireCharacter(options && options.suspect);
    if (suspect.witness) throw coded('bad-request', `${suspect.name}不是嫌疑人。`);

    const roles = keyRolesOf(data);
    const wanted = Array.isArray(options && options.evidence) ? options.evidence.slice(0, roles.length || 1) : [];
    if (roles.length && wanted.length !== roles.length) {
      throw coded('bad-request', `对质要按「${roles.join(' / ')}」每个槽位各摆一件证据。`);
    }
    const presented = [];
    for (const entry of wanted) {
      const needle = text(entry, 60);
      if (!needle) throw coded('bad-request', '有一格证据还是空的。');
      const clue = (data.clues || []).find(
        (item) => item.id === needle || item.title === needle,
      ) || (data.clues || []).find(
        (item) => item.title.includes(needle) || needle.includes(item.title),
      );
      if (!clue) throw coded('bad-request', `没有这条证据：${needle}`);
      if (!game.clues.includes(clue.id)) throw coded('bad-request', `「${clue.title}」你还没有拿到。`);
      if (presented.some((item) => item.id === clue.id)) {
        throw coded('bad-request', `「${clue.title}」只能放在一格。`);
      }
      presented.push(clue);
    }
    if (!presented.length) throw coded('bad-request', '对质至少要拿出一件证据。');

    const solution = data.solution || {};
    const { verdict, correct, sufficient } = decideConfrontation({
      suspectId: suspect.id,
      slots: presented.map((clue) => clue.id),
      solution,
    });

    const run = {
      kind: 'confront',
      phase: 'confront',
      attempt: 0,
      characterId: suspect.id,
      question: text(options.reasoning, 400),
      startedAt: Date.now(),
    };
    runs.set(key, run);
    errors.delete(key);

    try {
      const reaction = await runConfrontation({
        ctx: options.ctx,
        config,
        data,
        game,
        character: suspect,
        verdict,
        evidence: presented,
        reasoning: text(options.reasoning, 600),
        parent,
        signal: options.signal,
      });

      const at = new Date().toISOString();
      let ending = null;
      let left = 0;
      updateGame(sessionId, data.id, (draft) => {
        draft.clock = Math.min(DAWN, (draft.clock || 0) + CONFRONT_COST);
        left = Math.max(0, DAWN - draft.clock);
        draft.attempts.push({
          at,
          suspect: suspect.id,
          suspectName: suspect.name,
          evidence: presented.map((clue) => clue.id),
          reasoning: text(options.reasoning, 400),
          verdict,
          line: reaction.line,
        });
        if (draft.attempts.length > 30) draft.attempts = draft.attempts.slice(-30);

        if (verdict === 'collapse') {
          ending = 'perfect';
          draft.finished = { suspect: suspect.id, correct: true, ending: 'perfect', at };
        } else if (draft.clock >= DAWN) {
          ending = 'unsolved';
          draft.finished = { suspect: suspect.id, correct, ending: 'unsolved', at };
        }
      });

      const lines = [
        `【${suspect.name}】`,
        reaction.line,
        '',
        verdict === 'collapse'
          ? `结局：${endingOf('perfect').title}`
          : '他顶了回去——你拿出来的东西还不足以把他钉死。',
      ];
      if (ending === 'unsolved') lines.push('', '天亮了，警察上山。');
      else if (!ending) lines.push('', `离天亮还有 ${left} 分钟。`);
      return {
        verdict, correct, sufficient, line: reaction.line, ending, left,
        evidence: presented.map((clue) => ({ id: clue.id, title: clue.title, text: clue.text, photo: art.clues[clue.id] || null })),
        text: lines.join('\n'),
        view: stateView(sessionId),
      };
    } catch (error) {
      errors.set(key, { message: (error && error.message) || String(error), at: Date.now() });
      throw error;
    } finally {
      runs.delete(key);
    }
  }

  async function ask(sessionId, options) {
    const key = serviceKey(sessionId);
    const parent = options && options.parent;
    if (!parent || !parent.id) throw coded('no-agent', '没有可用的 agent 会话。');
    if (runs.has(key)) throw coded('busy', '上一句话还没审核完，稍等一下。');
    const game = currentGame(sessionId);
    if (!game) throw coded('not-started', '还没有开局，先调用 detective_start。');
    if (game.finished) throw coded('finished', '这一局已经结案了，要重玩请重新开局。');
    const question = text(options && options.question, 800);
    if (!question) throw coded('bad-request', '请先写下你要问的话。');
    const character = requireCharacter(options && options.character);

    const run = {
      phase: 'gate',
      attempt: 0,
      characterId: character.id,
      question,
      startedAt: Date.now(),
    };
    runs.set(key, run);
    errors.delete(key);

    try {
      const result = await runExchange({
        ctx: options.ctx,
        config,
        data,
        game,
        character,
        question,
        parent,
        signal: options.signal,
        onPhase: (phase, detail) => {
          run.phase = phase;
          run.attempt = (detail && detail.attempt) || 0;
        },
      });

      let added = [];
      let called = null;
      updateGame(sessionId, data.id, (draft) => {
        const talks = draft.talks[character.id] || (draft.talks[character.id] = []);
        talks.push({ role: 'player', text: question, at: new Date().toISOString() });
        talks.push({
          role: 'character',
          text: result.line,
          at: new Date().toISOString(),
          ...(result.reveal.length ? { clueIds: result.reveal } : {}),
        });
        if (talks.length > 24) draft.talks[character.id] = talks.slice(-24);
        added = mergeClues(draft, result.reveal, character.name);
        draft.count += 1;
        draft.audit.push({
          at: new Date().toISOString(),
          characterId: character.id,
          characterName: character.name,
          question,
          gate: { verdict: result.gate.verdict, reason: result.gate.reason },
          rounds: result.attempts.length,
          verdict: result.approved ? 'approve' : 'fallback',
          issues: result.attempts.flatMap((attempt) => attempt.issues || []).slice(0, 4),
          ms: result.ms,
          fallback: result.fallbackUsed,
          degraded: result.degraded,
        });
        if (draft.audit.length > 40) draft.audit = draft.audit.slice(-40);
        if (draft.initiatives.pending && draft.initiatives.pending.characterId === character.id) {
          draft.initiatives.pending = null;
        }
        const next = pickInitiative(data, draft);
        if (next) {
          applyInitiative(draft, next);
          called = next;
        }
      });

      const clueIndex = new Map((data.clues || []).map((clue) => [clue.id, clue]));
      // The reviewer's verdicts, reasons and timings stay inside the plugin: the
      // player sees the line, not the machine that produced it.
      const lines = [`【${character.name}】${result.line}`];
      if (added.length) {
        lines.push('', '新线索：');
        for (const id of added) {
          const clue = clueIndex.get(id);
          if (clue) lines.push(`- ${clue.title}：${clue.text}`);
        }
      }
      if (called) lines.push('', `（${called.hint}）`);
      return { ...result, added, text: lines.join('\n'), view: stateView(sessionId) };
    } catch (error) {
      errors.set(key, { message: (error && error.message) || String(error), at: Date.now() });
      throw error;
    } finally {
      runs.delete(key);
    }
  }

  /* ------------------------------------------------------------- saves */

  function guardIdle(sessionId) {
    if (runs.has(serviceKey(sessionId))) throw coded('busy', '角色还在说话，稍等一下。');
  }

  /** Start another save from zero. The current one is kept. */
  function newSave(sessionId) {
    guardIdle(sessionId);
    createSave(sessionId, data.id);
    errors.delete(serviceKey(sessionId));
    return stateView(sessionId);
  }

  function openSave(sessionId, saveId) {
    guardIdle(sessionId);
    if (!switchSave(sessionId, data.id, text(saveId, 20))) throw coded('bad-request', '没有这个存档。');
    errors.delete(serviceKey(sessionId));
    return stateView(sessionId);
  }

  function removeSave(sessionId, saveId) {
    guardIdle(sessionId);
    const remaining = deleteSave(sessionId, data.id, text(saveId, 20));
    errors.delete(serviceKey(sessionId));
    return { view: stateView(sessionId), left: Boolean(remaining) };
  }

  function savesText(sessionId) {
    const rows = listSaves(sessionId, data.id);
    if (!rows.length) return `《${data.title}》还没有存档。用 detective_start 开第一档。`;
    const total = (data.clues || []).length;
    return [
      `《${data.title}》的存档（共 ${rows.length} 档）：`,
      ...rows.map((row) => `- ${row.label}${row.current ? '（当前）' : ''} · ${row.clues}/${total} 条线索 · 问过 ${row.asked} 轮${row.finished ? ' · 已结案' : ''}`),
    ].join('\n');
  }

  /** Everything the player chose to keep, in the order they kept it. */
  function addNote(sessionId, payload) {
    const game = currentGame(sessionId);
    if (!game) throw coded('not-started', '还没有开局。');
    const body = text(payload && payload.text, 800);
    if (!body) throw coded('bad-request', '这条笔记是空的。');
    const note = {
      id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      text: body,
      source: text(payload && payload.source, 60),
      at: new Date().toISOString(),
    };
    updateGame(sessionId, data.id, (draft) => {
      draft.notes.push(note);
      if (draft.notes.length > 200) draft.notes = draft.notes.slice(-200);
    });
    return { note, view: stateView(sessionId) };
  }

  function removeNote(sessionId, noteId) {
    const game = currentGame(sessionId);
    if (!game) throw coded('not-started', '还没有开局。');
    const id = text(noteId, 30);
    if (!id) throw coded('bad-request', '缺少笔记 id。');
    updateGame(sessionId, data.id, (draft) => {
      draft.notes = draft.notes.filter((note) => note.id !== id);
    });
    return stateView(sessionId);
  }

  /**
   * 搜集证据: the player writes an analysis, a judge scores it and names the
   * evidence it points at, then the Host rolls. Runs like a question so the
   * panel can poll the same way.
   */
  async function search(sessionId, options) {
    const key = serviceKey(sessionId);
    const parent = options && options.parent;
    if (!parent || !parent.id) throw coded('no-agent', '没有可用的 agent 会话。');
    guardIdle(sessionId);
    const game = currentGame(sessionId);
    if (!game) throw coded('not-started', '还没有开局，先调用 detective_start。');
    if (game.finished) throw coded('finished', '这一局已经结案了。');
    const analysis = text(options && options.analysis, 1200);
    if (analysis.length < 12) throw coded('bad-request', '把推理写清楚一点：谁、在哪、为什么。');

    const run = {
      kind: 'search',
      phase: 'search',
      attempt: 0,
      characterId: null,
      question: analysis,
      startedAt: Date.now(),
    };
    runs.set(key, run);
    errors.delete(key);

    try {
      const result = await runSearch({
        ctx: options.ctx,
        config,
        data,
        game,
        analysis,
        parent,
        signal: options.signal,
      });
      let added = [];
      updateGame(sessionId, data.id, (draft) => {
        if (result.found) added = mergeClues(draft, [result.found], '搜查');
        draft.searches.push({
          at: new Date().toISOString(),
          analysis,
          score: result.score,
          found: result.found || null,
          line: result.line,
          ms: result.ms,
        });
        if (draft.searches.length > 30) draft.searches = draft.searches.slice(-30);
      });
      const clueIndex = new Map((data.clues || []).map((clue) => [clue.id, clue]));
      const lines = [result.line];
      if (added.length) {
        lines.push('', '新线索：');
        for (const id of added) {
          const clue = clueIndex.get(id);
          if (clue) lines.push(`- ${clue.title}：${clue.text}`);
        }
      }
      return { ...result, added, text: lines.join('\n'), view: stateView(sessionId) };
    } catch (error) {
      errors.set(key, { message: (error && error.message) || String(error), at: Date.now() });
      throw error;
    } finally {
      runs.delete(key);
    }
  }

  /** The player walked over to whoever was waiting: the callout is spent. */
  function markSeen(sessionId, characterId) {
    const game = currentGame(sessionId);
    const pending = game && game.initiatives && game.initiatives.pending;
    if (!pending) return;
    if (characterId && pending.characterId !== characterId) return;
    updateGame(sessionId, data.id, (draft) => {
      if (draft.initiatives && draft.initiatives.pending) draft.initiatives.pending = null;
    });
  }

  return {
    evidenceRoles: keyRolesOf(data),
    slotsFrom: (evidence) => evidenceSlotsFor(data, evidence),
    stateView,
    start,
    status,
    inspect,
    confront,
    ask,
    newSave,
    openSave,
    removeSave,
    savesText,
    addNote,
    removeNote,
    search,
    hunt,
    dice,
    markSeen,
    requireCharacter,
  };
}

/** Accept either an ordered array or a { role: clue } map from a tool call. */
function evidenceSlotsFor(data, evidence) {
  const roles = keyRolesOf(data);
  if (Array.isArray(evidence)) return evidence.slice(0, roles.length);
  if (evidence && typeof evidence === 'object') {
    return roles.map((role) => (typeof evidence[role] === 'string' ? evidence[role] : ''));
  }
  return [];
}

/* -------------------------------------------------------------------- utils */

function coded(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(coded('bad-request', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, value) {
  try {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(value));
  } catch (ignored) {
    try {
      res.destroy();
    } catch (alsoIgnored) {
      /* already closed */
    }
  }
}

function refusalOf(config, ctx, req) {
  if (config.requireTrust) {
    const connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined;
    if (connection && typeof connection.admit === 'function') {
      try {
        const verdict = connection.admit({ headers: req.headers, method: req.method, url: req.url });
        if (verdict && typeof verdict.rejection === 'number') return verdict.rejection;
      } catch (ignored) {
        return 403;
      }
    }
  }
  return 0;
}

/* --------------------------------------------------------------------- apply */

/**
 * Core services apply() reads directly. Cordis waits for them before calling
 * apply, so the tools and the prompt snippet cannot be skipped by a startup
 * ordering race. `webServer` is optional and injected separately inside apply.
 */
export const inject = ['tools', 'systemPrompt'];

export function apply(ctx, rowConfig) {
  const config = { ...DEFAULTS, ...(rowConfig && typeof rowConfig === 'object' ? rowConfig : {}) };
  const cases = loadCases();
  const ordered = [...cases.values()].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  const defaultData = cases.get(config.defaultCase) || ordered[0];
  if (!defaultData) {
    try {
      console.warn('[detective-rpg] no case data found; the plugin is inactive');
    } catch (ignored) {
      /* no console */
    }
    return;
  }

  const runs = new Map();
  const errors = new Map();
  const art = loadArt();
  const catalog = ordered.map((entry) => ({
    id: entry.id,
    title: entry.title,
    subtitle: entry.subtitle || '',
    episode: entry.episode || '',
    requires: entry.unlockedBy || '',
  }));

  /** A later episode stays closed until an earlier one has been finished. */
  function caseUnlocked(entry, sessionId) {
    if (!entry.unlockedBy) return true;
    if (listSaves(sessionId, entry.id).length > 0) return true;
    return listSaves(sessionId, entry.unlockedBy).some((row) => row.finished);
  }

  const services = new Map();
  for (const entry of ordered) {
    services.set(entry.id, createService({
      config,
      data: entry,
      runs,
      errors,
      art,
      catalog,
      isUnlocked: (sessionId) => caseUnlocked(entry, sessionId),
    }));
  }
  const defaultCaseId = defaultData.id;
  /** Which case this session last looked at; falls back to its newest save. */
  const sessionCase = new Map();

  function matchCaseId(value) {
    const wanted = text(value, 60).toLowerCase();
    if (!wanted) return '';
    if (cases.has(wanted)) return wanted;
    const hit = ordered.find((entry) =>
      (entry.episode && entry.episode.toLowerCase() === wanted)
      || (entry.title && entry.title.toLowerCase() === wanted));
    return hit ? hit.id : '';
  }

  function newestActiveCase(sessionId) {
    let best = null;
    for (const entry of ordered) {
      const game = activeGame(sessionId, entry.id);
      if (game && game.updatedAt && (!best || game.updatedAt > best.at)) {
        best = { id: entry.id, at: game.updatedAt };
      }
    }
    return best ? best.id : '';
  }

  function resolveCaseId(sessionId, requested) {
    const hit = matchCaseId(requested);
    if (hit) {
      sessionCase.set(gameKey(sessionId), hit);
      return hit;
    }
    const remembered = sessionCase.get(gameKey(sessionId));
    if (remembered && services.has(remembered)) return remembered;
    return newestActiveCase(sessionId) || defaultCaseId;
  }

  function serviceFor(sessionId, requested) {
    return services.get(resolveCaseId(sessionId, requested));
  }

  /* ---------------------------------------------------------------- routes */

  // The web server is optional and can start after this plugin (the game also
  // works from chat alone). Wait for the service instead of sampling it once
  // during apply: sampled too early, every route stays unregistered and the
  // page answers 404.
  ctx.inject(['webServer'], (webCtx) => {
    const server = webCtx.webServer;
    if (!server || typeof server.register !== 'function') return;
    webCtx.effect(() =>
      server.register({
        kind: 'exact',
        path: ROUTE,
        handler: (req, res) => {
          handleRequest(req, res).catch((error) => {
            send(res, 500, { ok: false, code: 'internal', message: (error && error.message) || String(error) });
          });
        },
      }),
    );

    // One exact route per generated image: no prefix router, no path traversal.
    for (const [name, file] of art.files) {
      webCtx.effect(() =>
        server.register({
          kind: 'exact',
          path: `${ROUTE_ART}/${name}`,
          handler: (_req, res) => {
            try {
              const bytes = readFileSync(file.full);
              res.writeHead(200, {
                'Content-Type': file.mime,
                'Content-Length': bytes.length,
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
              });
              res.end(bytes);
            } catch (error) {
              res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('not found');
            }
          },
        }),
      );
    }
  });

  async function handleRequest(req, res) {
    const refusal = refusalOf(config, ctx, req);
    if (refusal) {
      send(res, refusal, { ok: false, code: 'untrusted', message: '请求被拒绝。' });
      return;
    }

    const url = new URL(req.url || ROUTE, 'http://localhost');
    if (req.method === 'GET' || req.method === 'HEAD') {
      const sessionId = url.searchParams.get('sessionId') || '';
      const op = url.searchParams.get('op') || 'state';
      if (op !== 'state') {
        send(res, 400, { ok: false, code: 'bad-request', message: 'unknown op' });
        return;
      }
      send(res, 200, {
        ok: true,
        state: serviceFor(sessionId, url.searchParams.get('case')).stateView(sessionId),
      });
      return;
    }

    if (req.method !== 'POST') {
      send(res, 405, { ok: false, code: 'method', message: '只支持 GET / POST' });
      return;
    }
    if (String(req.headers[API_HEADER] || '') !== '1') {
      send(res, 415, { ok: false, code: 'bad-request', message: 'missing client header' });
      return;
    }

    let payload;
    try {
      payload = JSON.parse(await readBody(req));
    } catch (error) {
      send(res, 400, { ok: false, code: 'bad-request', message: '请求格式不对' });
      return;
    }
    const sessionId = text(payload && payload.sessionId, 120);
    const op = text(payload && payload.op, 40);
    if (!sessionId) {
      send(res, 400, { ok: false, code: 'no-session', message: '缺少会话 id' });
      return;
    }

    if (op === 'case.select') {
      const target = matchCaseId(payload.caseId || payload.case);
      const chosen = target ? cases.get(target) : null;
      if (!chosen) {
        send(res, 400, { ok: false, code: 'bad-request', message: '没有这个案件。' });
        return;
      }
      if (!caseUnlocked(chosen, sessionId)) {
        const previous = catalog.find((entry) => entry.id === chosen.unlockedBy);
        send(res, 409, {
          ok: false,
          code: 'locked',
          message: `这一周目还没开启：先解开《${previous ? previous.title : chosen.unlockedBy}》。`,
        });
        return;
      }
      sessionCase.set(gameKey(sessionId), chosen.id);
      send(res, 200, { ok: true, state: services.get(chosen.id).stateView(sessionId) });
      return;
    }

    const service = serviceFor(sessionId, text(payload.case, 60));
    try {
      if (op === 'state') {
        send(res, 200, { ok: true, state: service.stateView(sessionId) });
        return;
      }
      if (op === 'start') {
        const result = service.start(sessionId, { restart: payload.restart === true });
        send(res, 200, { ok: true, state: service.stateView(sessionId), text: result.text });
        return;
      }
      if (op === 'inspect') {
        const result = service.inspect(sessionId, payload.place);
        send(res, 200, { ok: true, state: result.view, text: result.text });
        return;
      }
      if (op === 'hunt') {
        const result = service.hunt(sessionId, { x: payload.x, y: payload.y });
        send(res, 200, {
          ok: true,
          state: result.view,
          text: result.text,
          found: result.found,
          added: result.added,
        });
        return;
      }
      if (op === 'dice') {
        const result = service.dice(sessionId, { call: payload.call });
        send(res, 200, {
          ok: true,
          state: result.view,
          text: result.text,
          dice: result.dice,
          win: result.win,
          added: result.added,
        });
        return;
      }
      if (op === 'seen') {
        service.markSeen(sessionId, text(payload.characterId, 40));
        send(res, 200, { ok: true, state: service.stateView(sessionId) });
        return;
      }
      if (op === 'confront') {
        const parent = resolveParent(ctx, sessionId);
        if (!parent) {
          send(res, 409, {
            ok: false,
            code: 'no-agent',
            message: '这个会话还没有活跃的 agent。先在对话里发一句话，再回来对质。',
          });
          return;
        }
        service
          .confront(sessionId, {
            suspect: payload.suspect,
            evidence: payload.evidence,
            reasoning: payload.reasoning,
            parent,
            ctx,
          })
          .catch((error) => {
            try {
              console.warn('[detective-rpg] confront failed:', (error && error.message) || error);
            } catch (ignored) {
              /* no console */
            }
          });
        send(res, 200, { ok: true, state: service.stateView(sessionId) });
        return;
      }
      if (op === 'save.new') {
        send(res, 200, { ok: true, state: service.newSave(sessionId) });
        return;
      }
      if (op === 'save.open') {
        send(res, 200, { ok: true, state: service.openSave(sessionId, payload.saveId) });
        return;
      }
      if (op === 'save.delete') {
        const result = service.removeSave(sessionId, payload.saveId);
        send(res, 200, { ok: true, state: result.view, left: result.left });
        return;
      }
      if (op === 'search') {
        const parent = resolveParent(ctx, sessionId);
        if (!parent) {
          send(res, 409, {
            ok: false,
            code: 'no-agent',
            message: '这个会话还没有活跃的 agent。先在对话里发一句话，再回来搜查。',
          });
          return;
        }
        service
          .search(sessionId, { analysis: payload.analysis, parent, ctx })
          .catch((error) => {
            try {
              console.warn('[detective-rpg] search failed:', (error && error.message) || error);
            } catch (ignored) {
              /* no console */
            }
          });
        send(res, 200, { ok: true, state: service.stateView(sessionId) });
        return;
      }
      if (op === 'note.add') {
        const result = service.addNote(sessionId, { text: payload.text, source: payload.source });
        send(res, 200, { ok: true, state: result.view, note: result.note });
        return;
      }
      if (op === 'note.delete') {
        send(res, 200, { ok: true, state: service.removeNote(sessionId, payload.noteId) });
        return;
      }
      if (op === 'ask') {
        const parent = resolveParent(ctx, sessionId);
        if (!parent) {
          send(res, 409, {
            ok: false,
            code: 'no-agent',
            message: '这个会话还没有活跃的 agent。先在对话里发一句话，再回来问话。',
          });
          return;
        }
        // Fire and let the panel poll: a full review cycle can take half a minute.
        service
          .ask(sessionId, {
            character: payload.character,
            question: payload.question,
            parent,
            ctx,
            signal: undefined,
          })
          .catch((error) => {
            try {
              console.warn('[detective-rpg] ask failed:', (error && error.message) || error);
            } catch (ignored) {
              /* no console */
            }
          });
        send(res, 200, { ok: true, state: service.stateView(sessionId) });
        return;
      }
      send(res, 400, { ok: false, code: 'bad-request', message: `未知操作：${op}` });
    } catch (error) {
      const code = (error && error.code) || 'error';
      const status = code === 'busy' || code === 'locked' || code === 'not-started'
        ? 409
        : code === 'bad-request' ? 400 : 500;
      send(res, status, { ok: false, code, message: (error && error.message) || String(error) });
    }
  }

  /* ----------------------------------------------------------------- tools */

  const tools = typeof ctx.get === 'function' ? ctx.get('tools') : undefined;
  if (tools && typeof tools.register === 'function') {
    let definitions = [];
    try {
      definitions = createTools({
        caseTitle: defaultData.title,
        cases: catalog,
        evidenceRoles: keyRolesOf(defaultData),
        slotsFrom: (evidence) => evidenceSlotsFor(defaultData, evidence),
        start: (sessionId, options) => {
          const wanted = options && options.case;
          if (wanted && !matchCaseId(wanted)) {
            throw new Error(`没有这个案件：${wanted}。可选：${catalog.map((entry) => entry.id).join('、')}`);
          }
          return serviceFor(sessionId, wanted).start(sessionId, options);
        },
        saves: (sessionId) => serviceFor(sessionId).savesText(sessionId),
        status: (sessionId) => serviceFor(sessionId).status(sessionId),
        inspect: (sessionId, place) => serviceFor(sessionId).inspect(sessionId, place).text,
        confront: (sessionId, options) => {
          const svc = serviceFor(sessionId, options && options.case);
          return svc.confront(sessionId, {
            ...options,
            evidence: svc.slotsFrom(options && options.evidence),
            ctx,
          });
        },
        ask: (sessionId, options) => serviceFor(sessionId).ask(sessionId, { ...options, ctx }),
        search: (sessionId, options) => serviceFor(sessionId).search(sessionId, { ...options, ctx }),
      });
    } catch (error) {
      try {
        console.warn('[detective-rpg] tool definitions failed', error);
      } catch (ignored) {
        /* no console */
      }
    }
    for (const definition of definitions) {
      try {
        ctx.effect(() => tools.register(definition));
      } catch (error) {
        try {
          console.warn('[detective-rpg] tool registration failed', definition && definition.name, error);
        } catch (ignored) {
          /* no console */
        }
      }
    }
  }

  /* ---------------------------------------------------------------- prompt */

  const prompt = typeof ctx.get === 'function' ? ctx.get('systemPrompt') : undefined;
  if (prompt && typeof prompt.section === 'function') {
    try {
      ctx.effect(() =>
        prompt.section({
          name: 'detective-rpg',
          order: 181,
          text: [
            '探案游戏：用户说想玩探案、查案、推理或角色扮演时，告诉他左侧栏有「探案」入口，点开是一整页案件界面；他也可以在对话里玩——用 detective_start 开局，',
            `目前有${catalog.map((entry) => `${entry.episode ? `${entry.episode} ` : ''}《${entry.title}》`).join('、')}；后面的周目要先解开前一段才能开，detective_start 传 case 可以换周目。`,
            'detective_talk 问话，detective_inspect 勘察，detective_search 搜证，detective_accuse 对质。问话要等十几秒，这时只说一句「他顿了顿」之类的过场；拿到台词就原样给玩家，',
            '不要提审核、子代理或任何幕后机制，也不要在面板已有进度时重复开局。',
          ].join(''),
        }),
      );
    } catch (error) {
      try {
        console.warn('[detective-rpg] prompt section failed', error);
      } catch (ignored) {
        /* no console */
      }
    }
  }
}

/** The subagents must be started under a live Agent; prefer the session's own. */
function resolveParent(ctx, sessionId) {
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : undefined;
  if (!agents || typeof agents.list !== 'function') return undefined;
  try {
    if (sessionId && typeof agents.get === 'function') {
      const own = agents.get(sessionId);
      if (own) return own;
    }
    const list = agents.list() || [];
    return list.find((agent) => agent && agent.id === sessionId) || list[0];
  } catch (ignored) {
    return undefined;
  }
}
