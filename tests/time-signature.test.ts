import assert from "node:assert/strict";
import test from "node:test";
import { parseMusicXml } from "../lib/musicxml";

function timeFor(beats: string, beatType: string) {
  return parseMusicXml(`<score-partwise><part id="P1"><measure number="1">
    <attributes><divisions>2</divisions><time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time></attributes>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>5</duration><voice>1</voice></note>
  </measure></part></score-partwise>`).measures[0];
}

test("adds the groups of an additive time signature", () => {
  const measure = timeFor("3+2", "8");
  assert.deepEqual(measure.timeSignature, { numerator: 5, denominator: 8 });
  assert.equal(measure.durationBeats, 2.5);
});

test("still reads plain time signatures and ignores unreadable ones", () => {
  assert.deepEqual(timeFor("6", "8").timeSignature, { numerator: 6, denominator: 8 });
  assert.deepEqual(timeFor("?", "4").timeSignature, { numerator: 4, denominator: 4 });
});
