import assert from "node:assert/strict";
import test from "node:test";
import ToneMidi from "@tonejs/midi";
import { generateMidi, verifyMidi } from "../lib/midi";
import { createDemoScore, midiToPitch } from "../lib/score";

const { Midi } = ToneMidi;

test("generates a valid MIDI with expected pitches, durations, tempo, and chords", () => {
  const score = createDemoScore();
  const bytes = generateMidi(score);
  assert.deepEqual([...bytes.slice(0, 4)], [0x4d, 0x54, 0x68, 0x64]);
  const verification = verifyMidi(bytes);
  assert.equal(verification.notes, score.tracks[0].notes.length);
  const parsed = new Midi(bytes);
  assert.equal(Math.round(parsed.header.tempos[0].bpm), 108);
  const finalChord = parsed.tracks[0].notes.filter((note) => note.ticks === 12 * parsed.header.ppq);
  assert.deepEqual(finalChord.map((note) => note.midi).sort((a, b) => a - b), [60, 64, 67]);
  assert.ok(finalChord.every((note) => note.durationTicks === 4 * parsed.header.ppq));
});

test("keeps multiple tracks separate and exports edited notes", () => {
  const score = createDemoScore();
  const secondTrack = structuredClone(score.tracks[0]);
  secondTrack.id = "second-track";
  secondTrack.name = "Second track";
  secondTrack.channel = 1;
  secondTrack.notes = [{ ...secondTrack.notes[0], id: "second-note", trackId: secondTrack.id, ...midiToPitch(72), startBeat: 2, durationBeats: 2 }];
  score.tracks.push(secondTrack);
  score.tracks[0].notes[0] = { ...score.tracks[0].notes[0], ...midiToPitch(61), durationBeats: .5 };

  const parsed = new Midi(generateMidi(score));
  assert.equal(parsed.tracks.length, 2);
  assert.equal(parsed.tracks[0].notes[0].midi, 61);
  assert.equal(parsed.tracks[0].notes[0].durationTicks, parsed.header.ppq / 2);
  assert.equal(parsed.tracks[1].notes[0].midi, 72);
  assert.equal(parsed.tracks[1].notes[0].ticks, parsed.header.ppq * 2);
});

test("joins a MusicXML tie chain into one sustained MIDI note", () => {
  const score = createDemoScore();
  score.tracks[0].notes = [
    { ...score.tracks[0].notes[0], id: "tie-start", startBeat: 0, durationBeats: 4, tieStart: true },
    { ...score.tracks[0].notes[0], id: "tie-stop", measureId: "m-2", startBeat: 4, durationBeats: 2, tieStop: true },
  ];
  const parsed = new Midi(generateMidi(score));
  assert.equal(parsed.tracks[0].notes.length, 1);
  assert.equal(parsed.tracks[0].notes[0].durationTicks, parsed.header.ppq * 6);
});
