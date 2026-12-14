/**
 * The confrontation rule, on its own.
 *
 * The player fills one evidence slot per key clue, in order. The case only
 * collapses when the suspect is the culprit and every slot holds its clue;
 * everything else is the same "failed" outcome — no innocence signal, so the
 * mystery cannot be solved by accusing everyone in turn.
 */
import assert from 'node:assert/strict';
import { decideConfrontation, normalizeAudit } from '../engine.js';

const solution = { culprit: 'zhou', keyClues: ['c_scratch', 'c_oil', 'c_fire'] };
const decide = (suspectId, slots) => decideConfrontation({ suspectId, slots, solution });

// the right person and the whole chain laid out in the right slots
assert.deepEqual(decide('zhou', ['c_scratch', 'c_oil', 'c_fire']), {
  correct: true,
  sufficient: true,
  matchedRoles: 3,
  verdict: 'collapse',
});

// the wrong person, even with the three key clues
assert.deepEqual(decide('lin', ['c_scratch', 'c_oil', 'c_fire']), {
  correct: false,
  sufficient: false,
  matchedRoles: 3,
  verdict: 'failed',
});

// the right person, but the clues sit in the wrong slots
assert.equal(decide('zhou', ['c_oil', 'c_scratch', 'c_fire']).verdict, 'failed');

// a non-key clue does not make up for a missing one
assert.equal(decide('zhou', ['c_scratch', 'c_oil', 'c_key']).verdict, 'failed');

// an empty slot fails
assert.equal(decide('zhou', ['c_scratch', 'c_oil', '']).verdict, 'failed');

// a case with no declared key clues cannot collapse
assert.equal(
  decideConfrontation({ suspectId: 'zhou', slots: ['c_oil'], solution: { culprit: 'zhou', keyClues: [] } }).verdict,
  'failed',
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
