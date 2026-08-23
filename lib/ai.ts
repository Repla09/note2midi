import { z } from "zod";
import { midiToPitch, pitchToMidi, type StructuredScore } from "./score";

export const aiChangeSchema = z.object({
  type: z.enum(["change_note", "change_duration", "change_timing", "delete_note", "add_note"]),
  note_id: z.string().nullable(),
  original: z.object({
    midi: z.number().int().min(0).max(127).nullable(),
    start_beat: z.number().finite().nullable(),
    duration_beats: z.number().finite().positive().nullable(),
  }).strict(),
  corrected: z.object({
    midi: z.number().int().min(0).max(127).nullable(),
    start_beat: z.number().finite().nonnegative().nullable(),
    duration_beats: z.number().finite().positive().nullable(),
    track_id: z.string().nullable(),
    voice: z.number().int().positive().nullable(),
  }).strict(),
  reason: z.string().min(1),
  confidence: z.number().min(0).max(1),
}).strict();

export const aiSuggestionSchema = z.object({
  measure_id: z.string().min(1),
  summary: z.string().min(1),
  changes: z.array(aiChangeSchema).max(32),
}).strict();

export type AiSuggestion = z.infer<typeof aiSuggestionSchema> & {
  id: string;
  status: "pending" | "accepted" | "rejected";
};

export const aiResponseJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    measure_id: { type: "string", description: "The exact internal measure identifier supplied in the prompt." },
    summary: { type: "string", description: "A concise explanation of possible OMR problems, or that no correction is needed." },
    changes: {
      type: "array",
      maxItems: 32,
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["change_note", "change_duration", "change_timing", "delete_note", "add_note"] },
          note_id: { type: ["string", "null"] },
          original: {
            type: "object",
            additionalProperties: false,
            properties: {
              midi: { type: ["integer", "null"] },
              start_beat: { type: ["number", "null"] },
              duration_beats: { type: ["number", "null"] },
            },
            required: ["midi", "start_beat", "duration_beats"],
          },
          corrected: {
            type: "object",
            additionalProperties: false,
            properties: {
              midi: { type: ["integer", "null"] },
              start_beat: { type: ["number", "null"] },
              duration_beats: { type: ["number", "null"] },
              track_id: { type: ["string", "null"] },
              voice: { type: ["integer", "null"] },
            },
            required: ["midi", "start_beat", "duration_beats", "track_id", "voice"],
          },
          reason: { type: "string" },
          confidence: { type: "number", minimum: 0, maximum: 1 },
        },
        required: ["type", "note_id", "original", "corrected", "reason", "confidence"],
        additionalProperties: false,
      },
    },
  },
  required: ["measure_id", "summary", "changes"],
} as const;

export function applyAiSuggestion(score: StructuredScore, suggestion: AiSuggestion): StructuredScore {
  const next = structuredClone(score);
  for (const change of suggestion.changes) {
    if (change.type === "add_note") {
      const measure = next.measures.find((item) => item.id === suggestion.measure_id);
      const track = next.tracks.find((item) => item.id === change.corrected.track_id) ?? next.tracks[0];
      if (!measure || !track || change.corrected.midi === null || change.corrected.start_beat === null || change.corrected.duration_beats === null) continue;
      const pitch = midiToPitch(change.corrected.midi);
      track.notes.push({
        id: `ai-${crypto.randomUUID()}`,
        trackId: track.id,
        measureId: measure.id,
        ...pitch,
        startBeat: measure.startBeat + change.corrected.start_beat,
        durationBeats: change.corrected.duration_beats,
        voice: change.corrected.voice ?? 1,
        velocity: .78,
      });
      continue;
    }
    for (const track of next.tracks) {
      const index = track.notes.findIndex((note) => note.id === change.note_id);
      if (index < 0) continue;
      if (change.type === "delete_note") {
        track.notes.splice(index, 1);
        continue;
      }
      const note = track.notes[index];
      if (change.corrected.midi !== null) Object.assign(note, midiToPitch(change.corrected.midi));
      if (change.corrected.start_beat !== null) {
        const measure = next.measures.find((item) => item.id === suggestion.measure_id);
        note.startBeat = (measure?.startBeat ?? 0) + change.corrected.start_beat;
      }
      if (change.corrected.duration_beats !== null) note.durationBeats = change.corrected.duration_beats;
      if (change.corrected.track_id && change.corrected.track_id !== track.id) {
        const destination = next.tracks.find((item) => item.id === change.corrected.track_id);
        if (destination) {
          note.trackId = destination.id;
          track.notes.splice(index, 1);
          destination.notes.push(note);
        }
      }
      note.midi = pitchToMidi(note.step, note.octave, note.alter);
    }
  }
  return next;
}
