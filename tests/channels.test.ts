import assert from "node:assert/strict";
import test from "node:test";
import { parseMusicXml } from "../lib/musicxml";
import { melodicChannel } from "../lib/score";

test("default channels skip the General MIDI percussion channel", () => {
  const channels = Array.from({ length: 16 }, (_, index) => melodicChannel(index));
  assert.ok(!channels.includes(9));
  assert.deepEqual(channels.slice(8, 11), [8, 10, 11]);
  assert.equal(channels[15], 0);
});

test("a score with ten parts keeps explicit channels and moves default ones off percussion", () => {
  const ids = Array.from({ length: 10 }, (_, index) => `P${index + 1}`);
  const list = ids.map((id) => `<score-part id="${id}"><part-name>${id}</part-name>${id === "P3" ? '<midi-instrument id="I"><midi-channel>10</midi-channel></midi-instrument>' : ""}</score-part>`).join("");
  const parts = ids.map((id) => `<part id="${id}"><measure number="1"><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note></measure></part>`).join("");
  const score = parseMusicXml(`<score-partwise><part-list>${list}</part-list>${parts}</score-partwise>`);
  assert.equal(score.tracks[2].channel, 9, "an explicit percussion channel is preserved");
  assert.equal(score.tracks[9].channel, 10);
});
