import assert from "node:assert/strict";
import test from "node:test";
import request from "supertest";
import { app } from "../server/index";

test("refuses browser requests from unknown origins", async () => {
  for (const origin of ["https://example.com", "http://localhost.example.com", "null"]) {
    const response = await request(app)
      .post("/api/scan")
      .set("Origin", origin)
      .attach("score", Buffer.from("notes"), { filename: "score.txt", contentType: "text/plain" });
    assert.equal(response.status, 403, origin);
    assert.equal(response.headers["access-control-allow-origin"], undefined);
  }
});

test("accepts local and configured origins and requests without an origin", async () => {
  process.env.NOTE2MIDI_ALLOWED_ORIGINS = "https://scores.example.com";
  for (const origin of ["http://localhost:3000", "http://127.0.0.1:5173", "https://scores.example.com"]) {
    const response = await request(app).options("/api/scan").set("Origin", origin);
    assert.equal(response.status, 204, origin);
    assert.equal(response.headers["access-control-allow-origin"], origin);
  }
  assert.equal((await request(app).options("/api/scan")).status, 204);
});
