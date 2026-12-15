import assert from "node:assert/strict";
import test from "node:test";
import { midiFileName } from "../lib/midi";

test("builds a file name from titles in any script", () => {
  assert.equal(midiFileName("C major sketch"), "c-major-sketch.mid");
  assert.equal(midiFileName("Für Elise"), "für-elise.mid");
  assert.equal(midiFileName("Лунная соната"), "лунная-соната.mid");
  assert.equal(midiFileName("さくら さくら"), "さくら-さくら.mid");
});

test("removes separators and falls back when nothing is left", () => {
  assert.equal(midiFileName("../a/b: c?"), "a-b-c.mid");
  assert.equal(midiFileName("???"), "note2midi.mid");
});
