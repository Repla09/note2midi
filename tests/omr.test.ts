import assert from "node:assert/strict";
import { chmod } from "node:fs/promises";
import test, { before } from "node:test";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { app } from "../server/index";

before(async () => {
  const fake = new URL("./fixtures/fake-audiveris", import.meta.url);
  await chmod(fake, 0o755);
  process.env.AUDIVERIS_COMMAND = fileURLToPath(fake);
  process.env.NOTE2MIDI_FAKE_MUSICXML = fileURLToPath(new URL("./fixtures/two-page.musicxml", import.meta.url));
});

async function scan(name: string, type: string, bytes: Uint8Array) {
  return request(app)
    .post("/api/scan")
    .attach("score", Buffer.from(bytes), { filename: name, contentType: type });
}

test("accepts image input and returns structured score data", async () => {
  const response = await scan("score.png", "image/png", new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(response.status, 200);
  const result = response.body;
  assert.equal(result.score.tracks.length, 3);
  assert.equal(result.score.source.mimeType, "image/png");
  assert.equal(result.validation.length, 0);
});

test("accepts a multi-page PDF and preserves page information", async () => {
  const response = await scan("score.pdf", "application/pdf", new TextEncoder().encode("%PDF-1.4 test"));
  assert.equal(response.status, 200);
  const result = response.body;
  assert.equal(result.score.source.pageCount, 2);
  assert.equal(result.score.measures[1].page, 2);
  assert.equal(result.musicXml.length, 1);
});

test("rejects invalid file types and corrupted inputs", async () => {
  const invalid = await scan("score.txt", "text/plain", new TextEncoder().encode("notes"));
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /Supported files/);

  const corrupted = await scan("broken.jpg", "image/jpeg", new TextEncoder().encode("CORRUPTED"));
  assert.equal(corrupted.status, 400);
  assert.match(corrupted.body.error, /corrupted/i);
});
