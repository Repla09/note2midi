import assert from "node:assert/strict";
import test from "node:test";
import ToneMidi from "@tonejs/midi";
import { generateMidi } from "../lib/midi";
import { createDemoScore } from "../lib/score";

const { Midi } = ToneMidi;

test("exports each time signature change once", () => {
  const score = createDemoScore();
  score.measures[2].timeSignature = { numerator: 6, denominator: 8 };
  score.measures[3].timeSignature = { numerator: 6, denominator: 8 };
  const { header } = new Midi(generateMidi(score));
  assert.deepEqual(
    header.timeSignatures.map(({ ticks, timeSignature }) => ({ ticks, timeSignature })),
    [{ ticks: 0, timeSignature: [4, 4] }, { ticks: 8 * header.ppq, timeSignature: [6, 8] }],
  );
});

test("leaves out denominators MIDI cannot store", () => {
  const score = createDemoScore();
  score.measures[1].timeSignature = { numerator: 4, denominator: 6 };
  const { header } = new Midi(generateMidi(score));
  assert.deepEqual(header.timeSignatures.map((item) => item.timeSignature), [[4, 4]]);
});
