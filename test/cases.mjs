/**
 * Case-data consistency.
 *
 * Every case JSON in cases/ must be playable on its own: ids that resolve,
 * a culprit who exists, key clues aligned with their roles, timeline rows that
 * point at real clues/characters, and at least one way for the player to
 * receive each clue (a place to inspect or someone who will say it).
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, '..', 'cases');
const files = readdirSync(DIR).filter((name) => name.endsWith('.json')).sort();
assert.ok(files.length >= 1, 'at least one case');

const cases = files.map((name) => JSON.parse(readFileSync(join(DIR, name), 'utf8')));
const ids = new Set(cases.map((entry) => entry.id));
assert.equal(ids.size, cases.length, 'case ids are unique');

const allClueIds = new Set();
for (const data of cases) {
  assert.ok(data.id && data.title, `${data.id}: id/title`);
  assert.ok(Array.isArray(data.briefing) && data.briefing.length, `${data.id}: briefing`);
  assert.ok(Array.isArray(data.places) && data.places.length, `${data.id}: places`);
  assert.ok(Array.isArray(data.characters) && data.characters.length >= 3, `${data.id}: characters`);
  assert.ok(Array.isArray(data.timeline) && data.timeline.length, `${data.id}: timeline`);
  assert.ok(Number.isFinite(Number(data.order)), `${data.id}: order`);

  const clueIds = new Set(data.clues.map((clue) => clue.id));
  assert.equal(clueIds.size, data.clues.length, `${data.id}: clue ids unique`);
  for (const clue of data.clues) {
    assert.ok(!allClueIds.has(clue.id), `clue id reused across cases: ${clue.id}`);
    assert.ok(clue.id && clue.title && clue.text, `${data.id}: clue fields`);
  }
  for (const clueId of clueIds) allClueIds.add(clueId);

  const fromPlaces = new Set();
  const placeIds = new Set();
  for (const place of data.places) {
    assert.ok(place.id && place.name && place.text && Array.isArray(place.clues), `${data.id}: place ${place.id}`);
    assert.ok(!placeIds.has(place.id), `${data.id}: duplicate place ${place.id}`);
    placeIds.add(place.id);
    for (const clueId of place.clues) {
      assert.ok(clueIds.has(clueId), `${data.id}/${place.id}: unknown clue ${clueId}`);
      fromPlaces.add(clueId);
    }
  }

  const characterIds = new Set(data.characters.map((character) => character.id));
  assert.equal(characterIds.size, data.characters.length, `${data.id}: character ids unique`);
  const fromTalk = new Set();
  for (const character of data.characters) {
    for (const field of ['name', 'role', 'public', 'voice', 'persona', 'fallback']) {
      assert.ok(character[field], `${data.id}/${character.id}: missing ${field}`);
    }
    if (character.witness !== undefined) {
      assert.equal(typeof character.witness, 'boolean', `${data.id}/${character.id}: witness must be a boolean`);
    }
    for (const hint of character.clueHints || []) {
      assert.ok(clueIds.has(hint.id), `${data.id}/${character.id}: unknown hint ${hint.id}`);
      assert.ok(hint.when, `${data.id}/${character.id}: hint for ${hint.id} has no when`);
      fromTalk.add(hint.id);
    }
    for (const initiative of character.initiatives || []) {
      assert.ok(initiative.id && initiative.hint && initiative.open && initiative.line,
        `${data.id}/${character.id}: initiative text`);
      for (const clueId of initiative.hasClues || []) {
        assert.ok(clueIds.has(clueId), `${data.id}/${initiative.id}: unknown hasClues ${clueId}`);
      }
    }
  }

  /* ---- optional mini-games: hunt spots (click the scene) and the dice table ---- */
  const fromHunt = new Set();
  if (data.hunt !== undefined) {
    const hunt = data.hunt || {};
    assert.ok(hunt.title && hunt.prompt, `${data.id}: hunt title/prompt`);
    assert.ok(Array.isArray(hunt.spots) && hunt.spots.length >= 3, `${data.id}: hunt spots`);
    const spotIds = new Set();
    for (const spot of hunt.spots) {
      assert.ok(spot.id && !spotIds.has(spot.id), `${data.id}: hunt spot id ${spot.id}`);
      spotIds.add(spot.id);
      for (const field of ['x', 'y', 'w', 'h']) {
        assert.ok(Number.isFinite(spot[field]), `${data.id}/${spot.id}: hunt ${field}`);
      }
      assert.ok(spot.w > 0 && spot.h > 0, `${data.id}/${spot.id}: hunt size`);
      assert.ok(spot.x - spot.w / 2 >= 0 && spot.x + spot.w / 2 <= 100
        && spot.y - spot.h / 2 >= 0 && spot.y + spot.h / 2 <= 100, `${data.id}/${spot.id}: hunt out of frame`);
      assert.ok(spot.text, `${data.id}/${spot.id}: hunt text`);
      if (spot.clue) {
        assert.ok(clueIds.has(spot.clue), `${data.id}/${spot.id}: unknown hunt clue ${spot.clue}`);
        fromHunt.add(spot.clue);
      }
    }
  }
  const fromDice = new Set();
  if (data.dice !== undefined) {
    const dice = data.dice || {};
    assert.ok(characterIds.has(dice.character), `${data.id}: dice character ${dice.character}`);
    assert.ok(Number.isInteger(dice.rounds) && dice.rounds > 0, `${data.id}: dice rounds`);
    assert.ok(dice.intro && dice.exhausted, `${data.id}: dice intro/exhausted`);
    assert.ok(Array.isArray(dice.wins) && dice.wins.length > 0, `${data.id}: dice wins`);
    for (const win of dice.wins) {
      assert.ok(clueIds.has(win.clue), `${data.id}: unknown dice clue ${win.clue}`);
      assert.ok(win.line, `${data.id}: dice win line for ${win.clue}`);
      fromDice.add(win.clue);
    }
    assert.ok(Array.isArray(dice.loseLines) && dice.loseLines.length > 0, `${data.id}: dice loseLines`);
  }

  const unreachable = [...clueIds].filter((clueId) => (
    !fromPlaces.has(clueId) && !fromTalk.has(clueId) && !fromHunt.has(clueId) && !fromDice.has(clueId)
  ));
  assert.deepEqual(unreachable, [], `${data.id}: clues nobody can give: ${unreachable.join(', ')}`);

  const solution = data.solution || {};
  assert.ok(characterIds.has(solution.culprit), `${data.id}: culprit ${solution.culprit}`);
  assert.ok(!(data.characters.find((entry) => entry.id === solution.culprit) || {}).witness,
    `${data.id}: a witness cannot be the culprit`);
  assert.ok(Array.isArray(solution.keyClues) && solution.keyClues.length > 0, `${data.id}: keyClues`);
  assert.ok(Array.isArray(solution.keyRoles) && solution.keyRoles.length === solution.keyClues.length,
    `${data.id}: keyRoles must line up with keyClues`);
  for (const clueId of solution.keyClues) assert.ok(clueIds.has(clueId), `${data.id}: key clue ${clueId}`);
  for (const field of ['method', 'escape', 'alibi', 'motive']) {
    assert.ok(solution[field], `${data.id}: solution.${field}`);
  }

  for (const row of data.timeline) {
    assert.ok(row.at && row.kind && row.text, `${data.id}: timeline row`);
    if (row.clue) assert.ok(clueIds.has(row.clue), `${data.id}: timeline clue ${row.clue}`);
    if (row.talk) assert.ok(characterIds.has(row.talk), `${data.id}: timeline talk ${row.talk}`);
    if (row.who) assert.ok(characterIds.has(row.who), `${data.id}: timeline who ${row.who}`);
  }

  for (const endingId of ['perfect', 'unsolved']) {
    const ending = data.endings && data.endings[endingId];
    assert.ok(ending && ending.title && ending.body, `${data.id}: ending ${endingId}`);
  }
  if (data.epilogue) {
    assert.ok(data.epilogue.title, `${data.id}: epilogue needs a title`);
    assert.ok(Array.isArray(data.epilogue.slides) && data.epilogue.slides.length >= 3,
      `${data.id}: epilogue needs a few slides`);
    for (const slide of data.epilogue.slides) {
      assert.ok(slide.title && slide.text, `${data.id}: epilogue slide ${slide.id || '?'}`);
      if (slide.image !== undefined) {
        assert.ok(typeof slide.image === 'string' && /\.(webp|png|jpg|jpeg)$/i.test(slide.image),
          `${data.id}: epilogue slide image for ${slide.id || '?'}`);
      }
    }
  }
  if (data.playerArt) assert.ok(/^[a-z]+$/.test(data.playerArt), `${data.id}: playerArt must be an art key`);
  if (data.next) assert.ok(ids.has(data.next), `${data.id}: next -> ${data.next}`);
  if (data.unlockedBy) assert.ok(ids.has(data.unlockedBy), `${data.id}: unlockedBy -> ${data.unlockedBy}`);
}

const episodes = cases.map((entry) => entry.episode).filter(Boolean);
assert.equal(new Set(episodes).size, episodes.length, 'episode labels are unique');

console.log(`cases: all assertions passed (${files.join(', ')})`);
