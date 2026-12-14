/**
 * Timeline visibility.
 *
 * The tab must never show what the player has not learned: a clue-gated row
 * waits for its clue, a talk-gated row waits for the character to actually say
 * something matching `match`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { visibleTimeline } from '../index.js';

const here = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(here, '..', 'cases', 'tingyun.json'), 'utf8'));
const ids = (game) => visibleTimeline(data, game).map((row) => row.id);

// Only the public fact (the door being broken down) shows at the start.
assert.deepEqual(ids({ clues: [], talks: {} }), ['t_door']);

// A clue unlocks its entries, claims included.
const withSoup = ids({ clues: ['c_oil'], talks: {} });
assert.ok(withSoup.includes('t_soup'), 'the soup fact follows its clue');
assert.ok(withSoup.includes('t_zhou'), 'the housekeeper claim follows the same clue');
assert.ok(!withSoup.includes('t_debt'), 'unrelated entries stay hidden');

// Talking to someone alone is not enough: the statement itself must be said.
assert.ok(!ids({ clues: [], talks: { shen: [] } }).includes('t_shen_room'));
assert.ok(!ids({
  clues: [],
  talks: { shen: [{ role: 'player', text: '你昨晚在哪里？' }] },
}).includes('t_shen_room'), 'the player asking is not the character answering');
assert.ok(!ids({
  clues: [],
  talks: { shen: [{ role: 'character', text: '山上画来画去就那几样。' }] },
}).includes('t_shen_room'), 'an unrelated answer does not unlock the claim');
assert.ok(ids({
  clues: [],
  talks: { shen: [{ role: 'character', text: '（他把手插回口袋）\n我一直在自己房间。' }] },
}).includes('t_shen_room'), 'the claim unlocks once he says it');

// Order follows the axis, and every row carries what the tab draws.
const all = visibleTimeline(data, {
  clues: data.clues.map((clue) => clue.id),
  talks: { shen: [{ role: 'character', text: '我在房间里。' }] },
});
assert.equal(all[0].id, 't_debt');
assert.equal(all[all.length - 1].id, 't_door');
const door = all.find((row) => row.id === 't_door');
assert.equal(door.kind, 'event');
assert.equal(door.name, '');
const zhou = all.find((row) => row.id === 't_zhou');
assert.equal(zhou.name, '周德海');
assert.equal(zhou.who, 'zhou');

console.log('timeline: all assertions passed');
