import assert from "node:assert/strict";
import test from "node:test";
import { aiSuggestionSchema, applyAiSuggestion } from "../lib/ai";
import { createDemoScore } from "../lib/score";
import { requestGeminiCorrection } from "../server/gemini";

const image = `data:image/png;base64,${Buffer.from("test image").toString("base64")}`;

test("validates and applies a machine-readable AI correction only after acceptance", async () => {
  const score = createDemoScore();
  const note = score.tracks[0].notes[0];
  const response = {
    measure_id: "m-1",
    summary: "The first note appears one semitone higher.",
    changes: [{
      type: "change_note",
      note_id: note.id,
      original: { midi: 60, start_beat: 0, duration_beats: 1 },
      corrected: { midi: 61, start_beat: 0, duration_beats: 1, track_id: note.trackId, voice: 1 },
      reason: "The printed note includes a sharp accidental.",
      confidence: .92,
    }],
  };
  process.env.GEMINI_API_KEY = "test-only-key";
  const suggestion = await requestGeminiCorrection(
    { score, measureId: "m-1", imageDataUrl: image },
    () => ({ interactions: { create: async () => ({ output_text: JSON.stringify(response) }) } }),
  );
  assert.equal(score.tracks[0].notes[0].midi, 60, "suggestions do not silently modify the score");
  assert.equal(applyAiSuggestion(score, suggestion).tracks[0].notes[0].midi, 61);
});

test("rejects malformed, out-of-measure, and free-form AI responses", async () => {
  const score = createDemoScore();
  process.env.GEMINI_API_KEY = "test-only-key";
  await assert.rejects(
    requestGeminiCorrection({ score, measureId: "m-1", imageDataUrl: image }, () => ({ interactions: { create: async () => ({ output_text: "Probably C sharp" }) } })),
    /malformed JSON/,
  );
  const invalid = { measure_id: "m-1", summary: "Bad reference", changes: [{ type: "delete_note", note_id: "outside-measure", original: { midi: 60, start_beat: 0, duration_beats: 1 }, corrected: { midi: null, start_beat: null, duration_beats: null, track_id: null, voice: null }, reason: "test", confidence: .9 }] };
  await assert.rejects(
    requestGeminiCorrection({ score, measureId: "m-1", imageDataUrl: image }, () => ({ interactions: { create: async () => ({ output_text: JSON.stringify(invalid) }) } })),
    /outside the selected measure/,
  );
  assert.throws(() => aiSuggestionSchema.parse({ measure_id: "m-1", summary: "x", changes: [{ confidence: 2 }] }));
});
