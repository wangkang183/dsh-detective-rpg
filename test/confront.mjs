/**
 * The confrontation rule, on its own.
 *
 * Three outcomes and nothing else: the wrong person, the right person with an
 * incomplete case, the right person with every key clue on the table. The
 * suspect's own reaction is generated; this is what decides the game.
 */
import assert from 'node:assert/strict';
import { decideConfrontation, normalizeAudit } from '../engine.js';

const solution = { culprit: 'zhou', keyClues: ['c_scratch', 'c_oil', 'c_fire'] };
const decide = (suspectId, evidenceIds) => decideConfrontation({ suspectId, evidenceIds, solution });

// the wrong person, even with every clue on the table
assert.deepEqual(decide('lin', ['c_scratch', 'c_oil', 'c_fire']), {
  correct: false,
  sufficient: false,
  keyOnTable: 3,
  verdict: 'wrong',
});

// the right person, but the key clues are still in the notebook
assert.deepEqual(decide('zhou', ['c_oil', 'c_key']), {
  correct: true,
  sufficient: false,
  keyOnTable: 1,
  verdict: 'slip',
});

// the right person and the whole chain laid out
assert.deepEqual(decide('zhou', ['c_scratch', 'c_oil', 'c_fire']), {
  correct: true,
  sufficient: true,
  keyOnTable: 3,
  verdict: 'collapse',
});

// an extra non-key clue does not make up for a missing key one
assert.equal(decide('zhou', ['c_scratch', 'c_oil', 'c_key']).verdict, 'slip');

// a case with no declared key clues cannot collapse
assert.equal(
  decideConfrontation({ suspectId: 'zhou', evidenceIds: ['c_oil'], solution: { culprit: 'zhou', keyClues: [] } }).verdict,
  'slip',
);

// A reviewer's `reveal` may only name clues this character is allowed to give.
assert.deepEqual(
  normalizeAudit({ verdict: 'approve', reveal: ['c_scratch', 'c_invented'] }, ['c_scratch']).reveal,
  ['c_scratch'],
);
assert.deepEqual(
  normalizeAudit({ verdict: 'approve', reveal: ['c_scratch'] }, []).reveal,
  [],
);

console.log('confront: all assertions passed');
