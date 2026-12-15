import assert from "node:assert/strict";
import test from "node:test";
import { parseMusicXml } from "../lib/musicxml";

function noteFor(alter: string) {
  return parseMusicXml(`<score-partwise><part id="P1"><measure number="1">
    <note><pitch><step>A</step><alter>${alter}</alter><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note>
  </measure></part></score-partwise>`).tracks[0].notes[0];
}

test("reduces quarter tones to whole semitones instead of rejecting the score", () => {
  assert.deepEqual([noteFor("0.5").alter, noteFor("0.5").midi], [0, 69]);
  assert.deepEqual([noteFor("-0.5").alter, noteFor("-0.5").midi], [0, 69]);
  assert.deepEqual([noteFor("1.5").alter, noteFor("1.5").midi], [1, 70]);
  assert.deepEqual([noteFor("-1").alter, noteFor("-1").midi], [-1, 68]);
});
