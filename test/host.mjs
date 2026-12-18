/**
 * Host integration: multiple cases over the HTTP surface.
 *
 * apply() with a fake ctx captures the registered route handler. The test then
 * drives it with real request/response objects: a fresh session sees the first
 * case, the second episode stays locked, selecting it is refused, finishing
 * episode one unlocks it, and starting it creates a save under its own case
 * without touching episode one's saves.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const home = mkdtempSync(join(tmpdir(), 'drp-host-'));
process.env.DSH_HOME = home;

const state = await import('../state.js');
const { apply } = await import('../index.js');

const ROUTE = '/detective-rpg/api';
let handler = null;
const server = {
  register(route) {
    if (route.path === ROUTE) handler = route.handler;
    return () => {};
  },
};
const ctx = {
  effect(fn) { fn(); },
  get(name) {
    return name === 'webServer' ? server : undefined;
  },
  /** Cordis-style service injection: call back once the service is available. */
  inject(dependencies, callback) {
    if (dependencies.includes('webServer')) {
      callback({
        webServer: server,
        effect(fn) { fn(); },
      });
    }
  },
};
apply(ctx, {});
assert.ok(handler, 'the api route is registered');

function request(method, url, payload) {
  return new Promise((resolve, reject) => {
    const req = payload === undefined
      ? Readable.from([])
      : Readable.from([Buffer.from(JSON.stringify(payload), 'utf8')]);
    req.method = method;
    req.url = url;
    req.headers = payload === undefined
      ? {}
      : { 'x-detective-rpg': '1', 'content-type': 'application/json' };
    const res = {
      status: 0,
      body: '',
      writeHead(code) { this.status = code; },
      end(text) {
        this.body = text || '';
        try { resolve({ status: this.status, json: JSON.parse(this.body) }); } catch (error) { reject(error); }
      },
      destroy() {},
    };
    try {
      handler(req, res);
    } catch (error) {
      reject(error);
    }
  });
}

function getState(sessionId, extra) {
  return request('GET', `${ROUTE}?op=state&sessionId=${encodeURIComponent(sessionId)}${extra || ''}`);
}

function post(sessionId, payload) {
  return request('POST', ROUTE, { sessionId, ...payload });
}

const SESSION = 'session-host';

/* ---------------------------------------------------------- fresh session */

let reply = await getState(SESSION);
assert.equal(reply.status, 200);
assert.equal(reply.json.state.case.id, 'tingyun');
assert.equal(reply.json.state.started, false);
assert.deepEqual(reply.json.state.cases.map((entry) => entry.id), ['tingyun', 'tingyun2', 'tingyun3']);
assert.equal(reply.json.state.cases[0].unlocked, true);
assert.equal(reply.json.state.cases[1].unlocked, false, 'the second episode starts locked');
assert.equal(reply.json.state.cases[2].unlocked, false, 'the third episode starts locked');

reply = await post(SESSION, { op: 'start' });
assert.equal(reply.status, 200);
assert.equal(reply.json.state.started, true);
assert.equal(reply.json.state.case.id, 'tingyun');

/* ------------------------------------------------------ locked, then open */

reply = await post(SESSION, { op: 'case.select', caseId: 'tingyun2' });
assert.equal(reply.status, 409);
assert.equal(reply.json.code, 'locked');

// Finish episode one (the ending normally sets this) and look again.
state.updateGame(SESSION, 'tingyun', (game) => {
  game.finished = { suspect: 'zhou', correct: true, ending: 'perfect', at: new Date().toISOString() };
});

reply = await getState(SESSION);
assert.equal(reply.json.state.cases[1].unlocked, true, 'finishing episode one unlocks episode two');

reply = await post(SESSION, { op: 'case.select', caseId: 'tingyun2' });
assert.equal(reply.status, 200);
assert.equal(reply.json.state.case.id, 'tingyun2');
assert.equal(reply.json.state.started, false, 'episode two has no save yet');
assert.equal(reply.json.state.case.title, '雨夜·停云山庄 Ⅱ');
assert.equal(reply.json.state.case.evidenceRoles.length, 3);

/* -------------------------------------------------- episode two has its own saves */

reply = await post(SESSION, { op: 'start' });
assert.equal(reply.json.state.case.id, 'tingyun2');
assert.equal(reply.json.state.started, true);
assert.equal(reply.json.state.saves.length, 1);
assert.equal(reply.json.state.clues.length, 0);

reply = await post(SESSION, { op: 'save.new' });
assert.equal(reply.json.state.saves.length, 2, 'a new save in episode two');
assert.equal(state.listSaves(SESSION, 'tingyun').length, 1, "episode one's saves are untouched");

const firstEpisode = state.activeGame(SESSION, 'tingyun');
assert.equal(firstEpisode.finished.ending, 'perfect', 'episode one still holds its finished game');

/* ---------------------------------------------------- switch back and forth */

reply = await post(SESSION, { op: 'case.select', caseId: '一周目' });
assert.equal(reply.json.state.case.id, 'tingyun');
assert.equal(reply.json.state.started, true);
assert.equal(reply.json.state.clues.length, 0);

reply = await post(SESSION, { op: 'case.select', caseId: 'tingyun2' });
assert.equal(reply.json.state.case.id, 'tingyun2');
assert.equal(reply.json.state.saves.length, 2, 'episode two remembers its saves');

reply = await post(SESSION, { op: 'case.select', caseId: 'no-such-case' });
assert.equal(reply.status, 400);

/* ------------------------------------------ episode three: hunt + dice games */

reply = await getState(SESSION);
assert.equal(reply.json.state.cases[2].unlocked, false, 'episode three waits for episode two');

state.updateGame(SESSION, 'tingyun2', (game) => {
  game.finished = { suspect: 'bo', correct: true, ending: 'perfect', at: new Date().toISOString() };
});
reply = await getState(SESSION);
assert.equal(reply.json.state.cases[2].unlocked, true, 'finishing episode two unlocks episode three');

reply = await post(SESSION, { op: 'case.select', caseId: 'tingyun3' });
assert.equal(reply.status, 200);
assert.equal(reply.json.state.case.id, 'tingyun3');
reply = await post(SESSION, { op: 'start' });
assert.equal(reply.json.state.case.id, 'tingyun3');
assert.equal(reply.json.state.hunt.total, 8);
assert.equal(reply.json.state.hunt.found.length, 0, 'unfound spots are not listed');
assert.equal(reply.json.state.dice.left, 3);
assert.equal(reply.json.state.dice.characterName, '江远');
assert.equal(reply.json.state.case.playerRole, '县局刑侦队队长');
assert.equal(reply.json.state.characters.find((entry) => entry.id === 'nian').witness, true);
assert.equal(reply.json.state.characters.find((entry) => entry.id === 'jiang').witness, false);
assert.ok(String(reply.json.state.case.playerPortrait).endsWith('char-lu.webp'), 'the third case casts the police portrait');

// A click in the corner hits nothing.
reply = await post(SESSION, { op: 'hunt', x: 99.5, y: 0.5 });
assert.equal(reply.status, 200);
assert.equal(reply.json.found, null);
assert.equal(reply.json.state.clues.length, 0);

// The dice cup by the fireplace: a clue, and the found spot is marked from then on.
reply = await post(SESSION, { op: 'hunt', x: 21, y: 76 });
assert.equal(reply.json.found, 's_cup');
assert.ok(reply.json.state.clues.some((clue) => clue.id === 'c3b_dice'), 'hunting finds the clue');
assert.equal(reply.json.state.hunt.found.length, 1);
assert.equal(reply.json.state.hunt.found[0].id, 's_cup');

// Clicking the same place again is harmless and adds nothing twice.
const cluesAfterCup = reply.json.state.clues.length;
reply = await post(SESSION, { op: 'hunt', x: 21, y: 76 });
assert.equal(reply.json.state.clues.length, cluesAfterCup);

// Dice: a 1.0 random makes 6 + 6 = 12, so calling 大 wins the first stake.
const realRandom = Math.random;
Math.random = () => 0.99;
try {
  reply = await post(SESSION, { op: 'dice', call: 'big' });
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.json.dice.dice, [6, 6]);
  assert.equal(reply.json.dice.total, 12);
  assert.equal(reply.json.win, true);
  assert.equal(reply.json.state.dice.left, 2);
  assert.ok(reply.json.state.clues.some((clue) => clue.id === 'c3b_slip'), 'winning the first stake yields a clue');
} finally {
  Math.random = realRandom;
}
reply = await post(SESSION, { op: 'dice', call: 'tiny' });
assert.equal(reply.status, 400, 'only 大 or 小 is a legal call');

// The third case ends the story: its "前因后果" slides come with the finished state.
reply = await getState(SESSION);
assert.equal(reply.json.state.finished, null);
state.updateGame(SESSION, 'tingyun3', (game) => {
  game.finished = { suspect: 'jiang', correct: true, ending: 'perfect', at: new Date().toISOString() };
});
reply = await getState(SESSION);
assert.equal(reply.json.state.finished.epilogue.slides.length, 9, 'the last case carries its epilogue cutscene');
assert.equal(reply.json.state.finished.epilogue.title, '前因后果');
assert.ok(reply.json.state.finished.epilogue.slides.every((slide) => slide.image && slide.image.startsWith('/detective-rpg/art/')),
  'every epilogue slide gets an illustration');
assert.ok(reply.json.state.finished.epilogue.slides[0].image.endsWith('cover.webp'));
assert.ok(reply.json.state.finished.epilogue.slides[1].image.endsWith('epilogue-1998.webp'));
assert.ok(reply.json.state.finished.epilogue.slides[8].image.endsWith('epilogue-nian.webp'));

rmSync(home, { recursive: true, force: true });
console.log('host: all assertions passed');
