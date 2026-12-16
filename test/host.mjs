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
assert.deepEqual(reply.json.state.cases.map((entry) => entry.id), ['tingyun', 'tingyun2']);
assert.equal(reply.json.state.cases[0].unlocked, true);
assert.equal(reply.json.state.cases[1].unlocked, false, 'the second episode starts locked');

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

rmSync(home, { recursive: true, force: true });
console.log('host: all assertions passed');
