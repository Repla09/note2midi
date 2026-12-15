import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { getAiSettings, requestGeminiCorrection, updateAiSettings } from "./gemini";
import { getOmrStatus, scanWithAudiveris } from "./omr";
import { validateScore } from "../lib/validation";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp"]);
const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".bmp": "image/bmp",
};
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });
export const app = express();

function hasSupportedSignature(extension: string, bytes: Buffer): boolean {
  if (extension === ".pdf") return bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  if (extension === ".png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (extension === ".jpg" || extension === ".jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (extension === ".bmp") return bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d;
  if (extension === ".tif" || extension === ".tiff") {
    return bytes.length >= 4 && (
      (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0)
      || (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 0x2a)
    );
  }
  return false;
}

function allowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  const configured = (process.env.NOTE2MIDI_ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  return configured.includes(origin);
}

app.use((request, response, next) => {
  const origin = request.headers.origin;
  if (!allowedOrigin(origin)) {
    response.status(403).json({ error: "This origin is not allowed to use the local bridge." });
    return;
  }
  if (origin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    if (request.headers["access-control-request-private-network"] === "true") response.setHeader("Access-Control-Allow-Private-Network", "true");
  }
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cache-Control", "no-store");
  if (request.method === "OPTIONS") return response.sendStatus(204);
  next();
});
app.use(express.json({ limit: "12mb" }));

app.get("/api/health", async (_request, response) => {
  const omr = await getOmrStatus();
  response.json({ ok: true, service: "Note2MIDI local bridge", omr, ai: getAiSettings(), maxUploadBytes: MAX_UPLOAD_BYTES });
});

app.post("/api/settings/ai", (request, response, next) => {
  try {
    const { apiKey, model, clearKey } = request.body ?? {};
    response.json({ ai: updateAiSettings({ apiKey, model, clearKey }) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/scan", upload.single("score"), async (request, response, next) => {
  let workDirectory: string | undefined;
  try {
    const file = request.file;
    if (!file) throw new Error("Choose a PDF or sheet-music image to scan.");
    const extension = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(extension)) throw new Error("Supported files are PDF, PNG, JPG/JPEG, TIFF, and BMP.");
    if (!hasSupportedSignature(extension, file.buffer)) throw new Error("The selected file is corrupted or does not match its file extension.");

    workDirectory = await mkdtemp(path.join(tmpdir(), "note2midi-"));
    const inputPath = path.join(workDirectory, `input${extension}`);
    const outputDirectory = path.join(workDirectory, "output");
    await writeFile(inputPath, file.buffer, { mode: 0o600 });
    const result = await scanWithAudiveris({
      inputPath,
      outputDirectory,
      source: { fileName: file.originalname, mimeType: MIME_BY_EXTENSION[extension] },
    });
    const validation = validateScore(result.score);
    response.json({ score: result.score, validation, musicXml: result.musicXml, engine: result.engine });
  } catch (error) {
    next(error);
  } finally {
    if (workDirectory) await rm(workDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
});

app.post("/api/ai/corrections", async (request, response, next) => {
  try {
    response.json({ suggestion: await requestGeminiCorrection(request.body ?? {}) });
  } catch (error) {
    next(error);
  }
});

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  void _next;
  const multerError = error instanceof multer.MulterError;
  const status = multerError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
  const message = error instanceof Error ? error.message : "The request could not be completed.";
  response.status(status).json({ error: multerError && error.code === "LIMIT_FILE_SIZE" ? "The file is larger than 50 MB." : message });
});

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const port = Number(process.env.NOTE2MIDI_BRIDGE_PORT) || 4318;
  const host = process.env.NOTE2MIDI_BRIDGE_HOST || "127.0.0.1";
  app.listen(port, host, () => {
    console.log(`Note2MIDI local bridge listening on http://${host}:${port}`);
  });
}
