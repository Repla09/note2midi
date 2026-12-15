import { z } from "zod";

export const PITCH_STEPS = ["C", "D", "E", "F", "G", "A", "B"] as const;
export type PitchStep = (typeof PITCH_STEPS)[number];

export type ScoreNote = {
  id: string;
  trackId: string;
  measureId: string;
  midi: number;
  step: PitchStep;
  octave: number;
  alter: number;
  accidental?: string;
  startBeat: number;
  durationBeats: number;
  voice: number;
  velocity: number;
  tieStart?: boolean;
  tieStop?: boolean;
  confidence?: number;
  sourcePage?: number;
  sourceX?: number;
  sourceY?: number;
};

export type ScoreRest = {
  id: string;
  trackId: string;
  measureId: string;
  startBeat: number;
  durationBeats: number;
  voice: number;
};

export type ScoreTrack = {
  id: string;
  name: string;
  partId: string;
  staff: number;
  channel: number;
  program: number;
  muted: boolean;
  notes: ScoreNote[];
  rests: ScoreRest[];
};

export type TimeSignature = { numerator: number; denominator: number };
export type KeySignature = { fifths: number; mode?: string };

export type ScoreMeasure = {
  id: string;
  number: string;
  index: number;
  startBeat: number;
  durationBeats: number;
  actualDurationBeats: number;
  timeSignature: TimeSignature;
  keySignature?: KeySignature;
  implicit?: boolean;
  page: number;
};

export type StructuredScore = {
  version: 1;
  id: string;
  title: string;
  composer?: string;
  tempo: number;
  ppq: number;
  source?: {
    fileName: string;
    mimeType: string;
    pageCount?: number;
    omrEngine?: string;
  };
  measures: ScoreMeasure[];
  tracks: ScoreTrack[];
};

export type ValidationSeverity = "error" | "warning" | "info";
export type ValidationIssue = {
  id: string;
  code: string;
  severity: ValidationSeverity;
  message: string;
  measureId?: string;
  noteId?: string;
  trackId?: string;
};

const finiteNumber = z.number().finite();
const noteSchema = z.object({
  id: z.string().min(1),
  trackId: z.string().min(1),
  measureId: z.string().min(1),
  midi: z.number().int(),
  step: z.enum(PITCH_STEPS),
  octave: z.number().int(),
  alter: z.number().int().min(-2).max(2),
  accidental: z.string().optional(),
  startBeat: finiteNumber,
  durationBeats: finiteNumber,
  voice: z.number().int().positive(),
  velocity: finiteNumber,
  tieStart: z.boolean().optional(),
  tieStop: z.boolean().optional(),
  confidence: finiteNumber.optional(),
  sourcePage: z.number().int().positive().optional(),
  sourceX: finiteNumber.optional(),
  sourceY: finiteNumber.optional(),
});

export const structuredScoreSchema: z.ZodType<StructuredScore> = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  title: z.string().min(1),
  composer: z.string().optional(),
  tempo: finiteNumber,
  ppq: z.number().int().positive(),
  source: z.object({
    fileName: z.string(),
    mimeType: z.string(),
    pageCount: z.number().int().positive().optional(),
    omrEngine: z.string().optional(),
  }).optional(),
  measures: z.array(z.object({
    id: z.string().min(1),
    number: z.string(),
    index: z.number().int().nonnegative(),
    startBeat: finiteNumber,
    durationBeats: finiteNumber,
    actualDurationBeats: finiteNumber,
    timeSignature: z.object({ numerator: z.number().int().positive(), denominator: z.number().int().positive() }),
    keySignature: z.object({ fifths: z.number().int().min(-7).max(7), mode: z.string().optional() }).optional(),
    implicit: z.boolean().optional(),
    page: z.number().int().positive(),
  })),
  tracks: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    partId: z.string().min(1),
    staff: z.number().int().positive(),
    channel: z.number().int().min(0).max(15),
    program: z.number().int().min(0).max(127),
    muted: z.boolean(),
    notes: z.array(noteSchema),
    rests: z.array(z.object({
      id: z.string().min(1),
      trackId: z.string().min(1),
      measureId: z.string().min(1),
      startBeat: finiteNumber,
      durationBeats: finiteNumber,
      voice: z.number().int().positive(),
    })),
  })),
});

const STEP_SEMITONES: Record<PitchStep, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

export function pitchToMidi(step: PitchStep, octave: number, alter = 0): number {
  return (octave + 1) * 12 + STEP_SEMITONES[step] + alter;
}

export function midiToPitch(midi: number): Pick<ScoreNote, "step" | "octave" | "alter" | "midi"> {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const name = SHARP_NAMES[clamped % 12];
  return {
    midi: clamped,
    step: name[0] as PitchStep,
    alter: name.includes("#") ? 1 : 0,
    octave: Math.floor(clamped / 12) - 1,
  };
}

export function pitchLabel(note: Pick<ScoreNote, "step" | "octave" | "alter">): string {
  const accidental = note.alter === 2 ? "𝄪" : note.alter === 1 ? "♯" : note.alter === -1 ? "♭" : note.alter === -2 ? "𝄫" : "";
  return `${note.step}${accidental}${note.octave}`;
}

/** Default zero-based MIDI channel for the nth melodic track; channel 10 (index 9) is reserved for percussion. */
export function melodicChannel(index: number): number {
  const channel = index % 15;
  return channel < 9 ? channel : channel + 1;
}

export function measureForBeat(score: StructuredScore, beat: number): ScoreMeasure | undefined {
  return score.measures.find((measure, index) => {
    const next = score.measures[index + 1];
    return beat >= measure.startBeat && beat < (next?.startBeat ?? measure.startBeat + measure.durationBeats);
  }) ?? score.measures.at(-1);
}

export function scoreLengthBeats(score: StructuredScore): number {
  return Math.max(
    ...score.measures.map((measure) => measure.startBeat + measure.durationBeats),
    ...score.tracks.flatMap((track) => track.notes.map((note) => note.startBeat + note.durationBeats)),
    ...score.tracks.flatMap((track) => track.rests.map((rest) => rest.startBeat + rest.durationBeats)),
    0,
  );
}

export function createDemoScore(): StructuredScore {
  const measures: ScoreMeasure[] = Array.from({ length: 4 }, (_, index) => ({
    id: `m-${index + 1}`,
    number: String(index + 1),
    index,
    startBeat: index * 4,
    durationBeats: 4,
    actualDurationBeats: 4,
    timeSignature: { numerator: 4, denominator: 4 },
    keySignature: { fifths: 0, mode: "major" },
    page: 1,
  }));
  const noteMidis = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64, 60];
  const starts = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12];
  const trackId = "demo-staff-1";
  const notes = noteMidis.map((midi, index) => {
    const pitch = midiToPitch(midi);
    const measure = measureForBeat({ measures } as StructuredScore, starts[index]) ?? measures[0];
    return {
      id: `demo-note-${index}`,
      trackId,
      measureId: measure.id,
      ...pitch,
      startBeat: starts[index],
      durationBeats: index === 8 ? 2 : index === 10 ? 4 : 1,
      voice: 1,
      velocity: 0.82,
    } satisfies ScoreNote;
  });
  notes.push({ id: "demo-chord-e", trackId, measureId: "m-4", ...midiToPitch(64), startBeat: 12, durationBeats: 4, voice: 1, velocity: .78 });
  notes.push({ id: "demo-chord-g", trackId, measureId: "m-4", ...midiToPitch(67), startBeat: 12, durationBeats: 4, voice: 1, velocity: .78 });
  return {
    version: 1,
    id: "demo-score",
    title: "C major sketch",
    tempo: 108,
    ppq: 480,
    measures,
    tracks: [{ id: trackId, name: "Piano · Staff 1", partId: "P1", staff: 1, channel: 0, program: 0, muted: false, notes, rests: [] }],
  };
}
