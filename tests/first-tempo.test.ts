import assert from "node:assert/strict";
import test from "node:test";
import { parseMusicXml } from "../lib/musicxml";

const note = "<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note>";
const tempo = (bpm: number) => `<direction><sound tempo="${bpm}"/></direction>`;
const part = (id: string, ...measures: string[]) => `<part id="${id}">${measures.map((body, index) => `<measure number="${index + 1}">${body}${note}</measure>`).join("")}</part>`;

test("keeps the opening tempo when the tempo changes later", () => {
  const score = parseMusicXml(`<score-partwise>${part("P1", tempo(120), "", tempo(60))}</score-partwise>`);
  assert.equal(score.tempo, 120);
});

test("uses the earliest tempo mark across parts", () => {
  const score = parseMusicXml(`<score-partwise>${part("P1", "", tempo(60))}${part("P2", tempo(132), "")}</score-partwise>`);
  assert.equal(score.tempo, 132);
});

test("falls back to 120 without a tempo mark", () => {
  assert.equal(parseMusicXml(`<score-partwise>${part("P1", "")}</score-partwise>`).tempo, 120);
});
