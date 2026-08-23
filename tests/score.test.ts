import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseMusicXml } from "../lib/musicxml";
import { createDemoScore } from "../lib/score";
import { validateScore } from "../lib/validation";

const fixtureUrl = new URL("./fixtures/two-page.musicxml", import.meta.url);

test("parses notes, durations, chords, pages, staves, voices, tempo, and multiple parts", async () => {
  const score = parseMusicXml(await readFile(fixtureUrl, "utf8"), { fileName: "two-page.pdf", mimeType: "application/pdf" });
  assert.equal(score.title, "Note2MIDI Test Scale");
  assert.equal(score.composer, "Note2MIDI contributors");
  assert.equal(score.tempo, 96);
  assert.equal(score.measures.length, 2);
  assert.equal(score.measures[1].page, 2);
  assert.equal(score.tracks.length, 3);

  const piano = score.tracks.find((track) => track.id === "P1-staff-1");
  assert.ok(piano);
  assert.equal(piano.notes.length, 5);
  assert.equal(piano.notes[0].midi, 60);
  assert.equal(piano.notes[1].midi, 64);
  assert.equal(piano.notes[0].startBeat, piano.notes[1].startBeat, "chord tones start simultaneously");
  assert.equal(piano.notes[2].startBeat, 1);
  assert.equal(piano.notes[3].durationBeats, 2);
  assert.equal(piano.notes[3].midi, 66, "F sharp is preserved");

  const bass = score.tracks.find((track) => track.id === "P1-staff-2");
  assert.equal(bass?.notes[0].voice, 2);
  assert.equal(bass?.notes[0].durationBeats, 4);
  assert.equal(bass?.rests[0].startBeat, 4);
  assert.deepEqual(validateScore(score), []);
});

test("reports malformed MusicXML and invalid score timing", () => {
  assert.throws(() => parseMusicXml("<not-a-score/>"), /score-partwise/);
  const score = createDemoScore();
  score.tracks[0].notes = score.tracks[0].notes.filter((note) => note.measureId !== "m-2");
  score.measures[1].actualDurationBeats = 3.5;
  const issues = validateScore(score);
  assert.ok(issues.some((item) => item.code === "measure-duration" && item.measureId === "m-2"));
});

test("detects invalid pitches, durations, references, and inappropriate overlaps", () => {
  const score = createDemoScore();
  const original = score.tracks[0].notes[0];
  score.tracks[0].notes.push({ ...original, id: "bad-overlap", startBeat: .5, durationBeats: 1 });
  score.tracks[0].notes.push({ ...original, id: "bad-midi", midi: 200, durationBeats: -1, measureId: "missing" });
  const codes = new Set(validateScore(score).map((item) => item.code));
  assert.ok(codes.has("same-pitch-overlap"));
  assert.ok(codes.has("midi-range"));
  assert.ok(codes.has("invalid-duration"));
  assert.ok(codes.has("missing-measure"));
});
