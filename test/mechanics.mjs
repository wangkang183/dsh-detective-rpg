/**
 * 三周目 two mini-game mechanics as pure functions.
 *
 * rollDice: two six-sided dice, a call of 大 (8–12) or 小 (2–7), win when the
 * call matches the sum. findHuntSpot: a click on the scene image (percentages)
 * resolves to the one spot whose rectangle contains it.
 */
import assert from 'node:assert/strict';
import { findHuntSpot, rollDice } from '../engine.js';

/* ------------------------------------------------------------------ dice */

const fixed = (...values) => {
  let index = 0;
  return () => values[index++ % values.length];
};

let rolled = rollDice('big', fixed(0.99, 0.99)); // 6 + 6 = 12
assert.deepEqual(rolled.dice, [6, 6]);
assert.equal(rolled.total, 12);
assert.equal(rolled.big, true);
assert.equal(rolled.win, true, 'a correct 大 call wins');

rolled = rollDice('small', fixed(0, 0)); // 1 + 1 = 2
assert.deepEqual(rolled.dice, [1, 1]);
assert.equal(rolled.total, 2);
assert.equal(rolled.win, true, 'a correct 小 call wins');

rolled = rollDice('big', fixed(0, 0));
assert.equal(rolled.win, false, '大 on 2 loses');
rolled = rollDice('small', fixed(0.99, 0.99));
assert.equal(rolled.win, false, '小 on 12 loses');

rolled = rollDice('small', fixed(0.5, 0.5)); // 4 + 4 = 8 → 大
assert.equal(rolled.total, 8);
assert.equal(rolled.win, false, '8 is 大, so 小 loses on it');
rolled = rollDice('big', fixed(0.5, 0.5));
assert.equal(rolled.win, true);

for (let index = 0; index < 300; index += 1) {
  const roll = rollDice(index % 2 ? 'big' : 'small');
  assert.ok(roll.dice.every((face) => Number.isInteger(face) && face >= 1 && face <= 6));
  assert.equal(roll.total, roll.dice[0] + roll.dice[1]);
  assert.equal(roll.call, index % 2 ? 'big' : 'small');
  assert.equal(roll.big, roll.total >= 8);
  assert.equal(roll.win, (roll.call === 'big') === roll.big);
}

/* ------------------------------------------------------------------ hunt */

const hunt = {
  spots: [
    { id: 'left', x: 26, y: 62, w: 18, h: 22 }, // x 17–35, y 51–73
    { id: 'middle', x: 52, y: 62, w: 22, h: 16 }, // x 41–63, y 54–70
    { id: 'right', x: 76, y: 66, w: 20, h: 18 }, // x 66–86, y 57–75
  ],
};
assert.equal(findHuntSpot(hunt, 26, 62).id, 'left', 'center hit');
assert.equal(findHuntSpot(hunt, 52, 62).id, 'middle', 'center hit');
assert.equal(findHuntSpot(hunt, 76, 66).id, 'right', 'center hit');
assert.equal(findHuntSpot(hunt, 35, 73).id, 'left', 'corner of the rectangle still hits');
assert.equal(findHuntSpot(hunt, 36, 73), null, 'just outside the rectangle misses');
assert.equal(findHuntSpot(hunt, 0, 0), null, 'corner of the image misses');
assert.equal(findHuntSpot(hunt, 'x', 62), null, 'a non-numeric click misses');
assert.equal(findHuntSpot({ spots: [] }, 50, 50), null, 'no spots → no hit');
assert.equal(findHuntSpot(null, 50, 50), null, 'no hunt config → no hit');

console.log('mechanics: all assertions passed');
