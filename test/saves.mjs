/**
 * Save-slot storage check.
 *
 * state.js keeps one session's saves in a JSON file and exposes one active
 * pointer. This test runs it against a temp DSH_HOME: migration from the v1
 * flat file, creating saves, switching, isolation between saves, deletion.
 */
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const home = mkdtempSync(join(tmpdir(), 'drp-saves-'));
process.env.DSH_HOME = home;

const FILE = join(home, 'storages', 'detective-rpg', 'games.json');
mkdirSync(join(home, 'storages', 'detective-rpg'), { recursive: true });

// A v1 file: one flat game per session, no saves array.
writeFileSync(FILE, JSON.stringify({
  version: 1,
  games: {
    'session-a': {
      caseId: 'tingyun',
      startedAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T01:00:00.000Z',
      talks: { zhou: [{ role: 'player', text: '昨晚十点你在哪？', at: '2026-12-14T00:10:00.000Z' }] },
      clues: ['c_oil'],
      clueSources: { c_oil: '厨房' },
      inspected: ['kitchen'],
      audit: [],
      count: 1,
      finished: null,
    },
  },
}), 'utf8');

const state = await import('../state.js');

/* ---------------------------------------------------------------- migration */

const migrated = state.activeGame('session-a', 'tingyun');
assert.ok(migrated, 'v1 game should load as a save');
assert.equal(migrated.id, 's1', 'v1 game becomes 第 1 档');
assert.deepEqual(migrated.clues, ['c_oil']);
assert.equal(migrated.talks.zhou.length, 1);

const first = state.listSaves('session-a', 'tingyun');
assert.equal(first.length, 1);
assert.equal(first[0].current, true);
assert.equal(first[0].label, '第 1 档');
assert.equal(first[0].clues, 1);

/* ----------------------------------------------------------------- new save */

const second = state.createSave('session-a', 'tingyun');
assert.equal(second.id, 's2');
assert.equal(state.activeGame('session-a', 'tingyun').id, 's2');
assert.equal(state.activeGame('session-a', 'tingyun').clues.length, 0, 'a new save starts empty');

const saves = state.listSaves('session-a', 'tingyun');
assert.equal(saves.length, 2);
assert.deepEqual(saves.map((row) => row.id), ['s2', 's1'], 'newest first');
assert.equal(saves[0].current, true);
assert.equal(saves[1].current, false);

/* -------------------------------------------------------- isolation on write */

state.updateGame('session-a', 'tingyun', (game) => {
  game.clues.push('c_key');
  game.talks.zhou = [{ role: 'player', text: '钥匙呢？', at: '2026-12-14T02:00:00.000Z' }];
});
assert.equal(state.activeGame('session-a', 'tingyun').clues.length, 1, 'write lands in the active save');

state.switchSave('session-a', 'tingyun', 's1');
const back = state.activeGame('session-a', 'tingyun');
assert.equal(back.id, 's1');
assert.deepEqual(back.clues, ['c_oil'], 'the first save was untouched by the second');

/* ------------------------------------------------------------------- delete */

state.deleteSave('session-a', 'tingyun', 's1');
const remaining = state.listSaves('session-a', 'tingyun');
assert.equal(remaining.length, 1);
assert.equal(remaining[0].id, 's2');
assert.equal(state.activeGame('session-a', 'tingyun').id, 's2', 'the survivor becomes active after deleting the active save');

state.deleteSave('session-a', 'tingyun', 's2');
assert.equal(state.activeGame('session-a', 'tingyun'), null);
assert.equal(state.listSaves('session-a', 'tingyun').length, 0);
assert.equal(state.createSave('session-a', 'tingyun').id, 's3', 'numbers keep climbing after everything is deleted');

/* ------------------------------------------------------- per-session split */

state.createSave('session-b', 'tingyun');
assert.equal(state.listSaves('session-a', 'tingyun').length, 1);
assert.equal(state.listSaves('session-b', 'tingyun').length, 1);
assert.equal(state.activeGame('session-a', 'tingyun').id, 's3');

/* -------------------------------------------- each case keeps its own saves */

const secondCase = state.createSave('session-a', 'tingyun2');
assert.equal(secondCase.id, 's1', 'a new case starts its own numbering');
assert.equal(state.listSaves('session-a', 'tingyun2').length, 1);
assert.equal(state.listSaves('session-a', 'tingyun').length, 1);
assert.equal(state.activeGame('session-a', 'tingyun').id, 's3', 'the first case is untouched');
state.updateGame('session-a', 'tingyun2', (game) => { game.clues.push('c2b_wound'); });
assert.deepEqual(state.activeGame('session-a', 'tingyun').clues, [], 'clues stay in their own case');
assert.deepEqual(state.activeGame('session-a', 'tingyun2').clues, ['c2b_wound']);

const onDisk = JSON.parse(readFileSync(FILE, 'utf8'));
assert.equal(onDisk.version, 2, 'the file is written in the save-slot shape');

/* ------------------------------------------- a broken file is kept, not lost */

writeFileSync(FILE, '{ not json at all', 'utf8');
const fresh = await import(`../state.js?corrupt=${Date.now()}`);
assert.equal(fresh.listSaves('session-x', 'tingyun').length, 0, 'a broken file reads as empty');
const names = readdirSync(join(home, 'storages', 'detective-rpg'));
assert.ok(
  names.some((name) => name.startsWith('games.json.corrupt-')),
  'the broken file is moved aside instead of being overwritten',
);

rmSync(home, { recursive: true, force: true });
console.log('saves: all assertions passed');
