import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { generateMidi, verifyMidi } from "../lib/midi";
import { scanWithAudiveris } from "../server/omr";

const enabled = process.env.NOTE2MIDI_LIVE_OMR === "1";

async function recognize(fixtureName: string, mimeType: string) {
  const root = await mkdtemp(path.join(tmpdir(), "note2midi-live-omr-"));
  try {
    const inputPath = fileURLToPath(new URL(`./fixtures/${fixtureName}`, import.meta.url));
    const result = await scanWithAudiveris({
      inputPath,
      outputDirectory: path.join(root, "output"),
      source: { fileName: fixtureName, mimeType, pageCount: 1 },
    });
    const midi = generateMidi(result.score);
    const verification = verifyMidi(midi);
    assert.ok(result.score.tracks.length >= 1, "Audiveris should produce at least one track");
    assert.ok(result.score.tracks.some((track) => track.notes.length > 0), "Audiveris should recognize notes");
    assert.ok(result.musicXml.length >= 1, "Audiveris should export MusicXML");
    assert.ok(verification.notes > 0, "the recognized score should round-trip through MIDI");
    return result;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("real Audiveris recognizes a PNG and exports valid MIDI", { skip: !enabled, timeout: 10 * 60_000 }, async () => {
  await recognize("live-score.png", "image/png");
});

test("real Audiveris recognizes a multi-page PDF", { skip: !enabled, timeout: 10 * 60_000 }, async () => {
  const result = await recognize("live-score.pdf", "application/pdf");
  assert.ok(result.score.source?.pageCount && result.score.source.pageCount >= 2, "page boundaries should survive MusicXML export");
});
