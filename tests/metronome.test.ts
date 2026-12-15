import assert from "node:assert/strict";
import test from "node:test";
import { parseMusicXml } from "../lib/musicxml";

function tempoFor(metronome: string): number {
  return parseMusicXml(`<score-partwise><part id="P1"><measure number="1">
    <direction><direction-type><metronome>${metronome}</metronome></direction-type></direction>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note>
  </measure></part></score-partwise>`).tempo;
}

test("converts metronome marks to quarter notes per minute", () => {
  assert.equal(tempoFor("<beat-unit>quarter</beat-unit><per-minute>96</per-minute>"), 96);
  assert.equal(tempoFor("<beat-unit>half</beat-unit><per-minute>60</per-minute>"), 120);
  assert.equal(tempoFor("<beat-unit>eighth</beat-unit><per-minute>120</per-minute>"), 60);
  assert.equal(tempoFor("<beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>60</per-minute>"), 90);
});
