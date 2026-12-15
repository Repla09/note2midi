import assert from "node:assert/strict";
import test from "node:test";
import { createDemoScore } from "../lib/score";
import { validateScore } from "../lib/validation";

test("issue ids are unique and stable", () => {
  const score = createDemoScore();
  score.tempo = 1;
  score.tracks[0].notes[0].midi = 200;
  score.tracks[0].notes[1].midi = 201;
  const copy = { ...score.tracks[0].notes[2] };
  score.tracks[0].notes.push(copy, { ...copy });

  const ids = validateScore(score).map((item) => item.id);
  assert.equal(ids.filter((id) => id.startsWith("midi-range")).length, 2);
  assert.equal(ids.filter((id) => id.startsWith("duplicate-note-id")).length, 2);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(validateScore(score).map((item) => item.id), ids);
});
