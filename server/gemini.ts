import { GoogleGenAI } from "@google/genai";
import { aiResponseJsonSchema, aiSuggestionSchema } from "../lib/ai";
import { structuredScoreSchema, type StructuredScore } from "../lib/score";

const DEFAULT_MODEL = "gemini-3.7-flash";
let sessionApiKey: string | undefined;
let sessionModel: string | undefined;

export function getAiSettings(): { configured: boolean; model: string; provider: "gemini"; keySource: "environment" | "session" | "none" } {
  const environmentKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  return {
    configured: Boolean(sessionApiKey || environmentKey),
    model: sessionModel || process.env.GEMINI_MODEL || DEFAULT_MODEL,
    provider: "gemini",
    keySource: sessionApiKey ? "session" : environmentKey ? "environment" : "none",
  };
}

export function updateAiSettings(input: { apiKey?: string; model?: string; clearKey?: boolean }): ReturnType<typeof getAiSettings> {
  if (input.clearKey) sessionApiKey = undefined;
  if (typeof input.apiKey === "string" && input.apiKey.trim()) sessionApiKey = input.apiKey.trim();
  if (typeof input.model === "string" && input.model.trim()) {
    if (!/^gemini-[a-z0-9.-]+$/i.test(input.model.trim())) throw new Error("The Gemini model ID is invalid.");
    sessionModel = input.model.trim();
  }
  return getAiSettings();
}

function apiKey(): string {
  const key = sessionApiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) throw new Error("AI Assist needs a Gemini API key. Add one in Settings or GEMINI_API_KEY.");
  return key;
}

function relevantMeasure(score: StructuredScore, measureId: string) {
  const measure = score.measures.find((item) => item.id === measureId);
  if (!measure) throw new Error("The selected measure does not exist in the score.");
  return {
    id: measure.id,
    number: measure.number,
    duration_beats: measure.durationBeats,
    actual_duration_beats: measure.actualDurationBeats,
    time_signature: measure.timeSignature,
    tracks: score.tracks.map((track) => ({
      id: track.id,
      name: track.name,
      staff: track.staff,
      notes: track.notes.filter((note) => note.measureId === measureId).map((note) => ({
        id: note.id,
        midi: note.midi,
        start_beat: Number((note.startBeat - measure.startBeat).toFixed(5)),
        duration_beats: note.durationBeats,
        voice: note.voice,
      })),
      rests: track.rests.filter((rest) => rest.measureId === measureId).map((rest) => ({
        start_beat: Number((rest.startBeat - measure.startBeat).toFixed(5)),
        duration_beats: rest.durationBeats,
        voice: rest.voice,
      })),
    })),
  };
}

type InteractionClient = {
  interactions: {
    create(options: Record<string, unknown>): Promise<{ output_text?: string }>;
  };
};

export async function requestGeminiCorrection(input: {
  score: unknown;
  measureId: string;
  imageDataUrl: string;
  model?: string;
}, createClient: (key: string) => InteractionClient = (key) => new GoogleGenAI({ apiKey: key }) as InteractionClient) {
  const score = structuredScoreSchema.parse(input.score);
  const measure = relevantMeasure(score, input.measureId);
  const imageMatch = input.imageDataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!imageMatch) throw new Error("AI Assist requires a PNG, JPEG, or WebP image of the selected score region.");
  if (imageMatch[2].length > 12_000_000) throw new Error("The selected image region is too large for AI Assist.");
  const model = input.model?.trim() || getAiSettings().model;
  if (!/^gemini-[a-z0-9.-]+$/i.test(model)) throw new Error("The Gemini model ID is invalid.");

  const prompt = [
    "You are reviewing one measure from an optical music recognition result.",
    "Compare the attached crop of the original printed notation with the structured OMR interpretation below.",
    "Suggest only corrections visibly supported by the notation. Never invent notes hidden outside the crop.",
    "Beat positions are zero-based within the selected measure. MIDI note numbers use standard concert pitch.",
    "For an existing note, copy its exact note id. For a new note, note_id must be null and include track_id and voice.",
    "If recognition appears correct, return an empty changes array.",
    `OMR interpretation:\n${JSON.stringify(measure)}`,
  ].join("\n\n");

  const client = createClient(apiKey());
  const interaction = await client.interactions.create({
    model,
    store: false,
    input: [
      { type: "image", data: imageMatch[2], mime_type: imageMatch[1] },
      { type: "text", text: prompt },
    ],
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: aiResponseJsonSchema,
    },
  });
  const raw = interaction.output_text;
  if (!raw) throw new Error("Gemini returned no structured correction data.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Gemini returned malformed JSON.");
  }
  const suggestion = aiSuggestionSchema.parse(parsed);
  if (suggestion.measure_id !== input.measureId) throw new Error("Gemini returned corrections for the wrong measure.");

  const noteIds = new Set(measure.tracks.flatMap((track) => track.notes.map((note) => note.id)));
  const trackIds = new Set(score.tracks.map((track) => track.id));
  for (const change of suggestion.changes) {
    if (change.type !== "add_note" && (!change.note_id || !noteIds.has(change.note_id))) throw new Error("Gemini referenced a note outside the selected measure.");
    if (change.corrected.track_id && !trackIds.has(change.corrected.track_id)) throw new Error("Gemini referenced an unknown track.");
    if (change.corrected.start_beat !== null && change.corrected.start_beat > measure.duration_beats * 2) throw new Error("Gemini suggested a timing value outside the selected measure.");
  }
  return { ...suggestion, id: `ai-${crypto.randomUUID()}`, status: "pending" as const, model };
}
