/* eslint-disable @typescript-eslint/no-explicit-any -- Parsed MusicXML is an untyped third-party tree validated as it is converted. */
import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import {
  PITCH_STEPS,
  melodicChannel,
  pitchToMidi,
  structuredScoreSchema,
  type KeySignature,
  type PitchStep,
  type ScoreMeasure,
  type ScoreNote,
  type ScoreRest,
  type ScoreTrack,
  type StructuredScore,
  type TimeSignature,
} from "./score";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  parseAttributeValue: true,
  trimValues: true,
  removeNSPrefix: true,
});

function asArray<T>(value: T | T[] | undefined): T[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function numeric(value: unknown, fallback = 0): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function textValue(value: unknown, fallback = ""): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (value && typeof value === "object" && "#text" in value) return String((value as { "#text": unknown })["#text"]);
  return fallback;
}

function safeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "item";
}

function extractTitle(root: Record<string, any>): string {
  return textValue(root["work"]?.["work-title"])
    || textValue(root["movement-title"])
    || "Recognized score";
}

function extractComposer(root: Record<string, any>): string | undefined {
  const creators = asArray(root.identification?.creator);
  const composer = creators.find((creator: any) => creator?.["@type"] === "composer") ?? creators[0];
  return composer ? textValue(composer) : undefined;
}

type PartInfo = { id: string; name: string; channel: number; program: number };

function partInfoMap(root: Record<string, any>): Map<string, PartInfo> {
  const result = new Map<string, PartInfo>();
  for (const part of asArray(root["part-list"]?.["score-part"])) {
    const id = String(part["@id"] ?? `P${result.size + 1}`);
    const midiInstrument = asArray(part["midi-instrument"])[0];
    result.set(id, {
      id,
      name: textValue(part["part-name"], `Part ${result.size + 1}`),
      channel: Math.max(0, Math.min(15, numeric(midiInstrument?.["midi-channel"], melodicChannel(result.size) + 1) - 1)),
      program: Math.max(0, Math.min(127, numeric(midiInstrument?.["midi-program"], 1) - 1)),
    });
  }
  return result;
}

/** Additive meters group beats with plus signs, for example "3+2". */
function beatCount(value: unknown, fallback: number): number {
  const groups = textValue(value).split("+").map((group) => Number(group));
  return groups.every((group) => Number.isInteger(group) && group > 0) ? groups.reduce((sum, group) => sum + group, 0) : fallback;
}

function timeSignatureFrom(attributes: any, previous: TimeSignature): TimeSignature {
  const time = asArray(attributes?.time)[0];
  if (!time) return previous;
  const numerator = beatCount(time.beats, previous.numerator);
  const denominator = numeric(time["beat-type"], previous.denominator);
  return numerator > 0 && denominator > 0 ? { numerator, denominator } : previous;
}

function keySignatureFrom(attributes: any, previous?: KeySignature): KeySignature | undefined {
  const key = asArray(attributes?.key)[0];
  if (!key) return previous;
  const fifths = numeric(key.fifths, 0);
  return { fifths: Math.max(-7, Math.min(7, fifths)), mode: textValue(key.mode) || previous?.mode };
}

function expectedBeats(time: TimeSignature): number {
  return time.numerator * (4 / time.denominator);
}

const BEAT_UNIT_QUARTERS: Record<string, number> = {
  breve: 8, whole: 4, half: 2, quarter: 1, eighth: 1 / 2, "16th": 1 / 4, "32nd": 1 / 8, "64th": 1 / 16,
};

/** Quarter notes in one metronome beat, including augmentation dots. */
function beatUnitQuarters(metronome: any): number {
  const base = BEAT_UNIT_QUARTERS[textValue(asArray(metronome?.["beat-unit"])[0], "quarter")] ?? 1;
  const dots = asArray(metronome?.["beat-unit-dot"]).length;
  return base * (2 - 1 / 2 ** dots);
}

function directionTempo(measure: any): number | undefined {
  for (const direction of asArray(measure.direction)) {
    const soundTempo = numeric(direction?.sound?.["@tempo"], NaN);
    if (Number.isFinite(soundTempo) && soundTempo > 0) return soundTempo;
    for (const type of asArray(direction?.["direction-type"])) {
      const bpm = numeric(type?.metronome?.["per-minute"], NaN);
      if (Number.isFinite(bpm) && bpm > 0) return bpm * beatUnitQuarters(type.metronome);
    }
  }
  return undefined;
}

export async function extractMusicXml(input: Uint8Array | string, fileName = "score.musicxml"): Promise<string> {
  if (typeof input === "string") return input;
  const isZip = fileName.toLowerCase().endsWith(".mxl") || (input[0] === 0x50 && input[1] === 0x4b);
  if (!isZip) return new TextDecoder().decode(input);

  const zip = await JSZip.loadAsync(input);
  let rootPath: string | undefined;
  const container = zip.file("META-INF/container.xml");
  if (container) {
    const containerXml = parser.parse(await container.async("string"));
    const rootfiles = asArray(containerXml?.container?.rootfiles?.rootfile);
    rootPath = rootfiles[0]?.["@full-path"];
  }
  const xmlFile = (rootPath && zip.file(rootPath))
    || Object.values(zip.files).find((entry) => !entry.dir && /\.(musicxml|xml)$/i.test(entry.name) && !entry.name.includes("META-INF"));
  if (!xmlFile) throw new Error("The compressed MusicXML archive does not contain a score document.");
  return xmlFile.async("string");
}

export function parseMusicXml(xml: string, source?: StructuredScore["source"]): StructuredScore {
  let document: Record<string, any>;
  try {
    document = parser.parse(xml);
  } catch (error) {
    throw new Error(`MusicXML could not be parsed: ${error instanceof Error ? error.message : "invalid XML"}`);
  }
  if (document["score-timewise"]) throw new Error("Timewise MusicXML is not supported yet; export a partwise score.");
  const root = document["score-partwise"];
  if (!root) throw new Error("The OMR output is not a MusicXML score-partwise document.");

  const parts = asArray(root.part);
  if (!parts.length) throw new Error("The MusicXML score does not contain any parts.");
  const partInfo = partInfoMap(root);
  const tracksById = new Map<string, ScoreTrack>();
  const measures: ScoreMeasure[] = [];
  let firstTempo: { measureIndex: number; bpm: number } | undefined;

  parts.forEach((part: any, partIndex) => {
    const partId = String(part["@id"] ?? `P${partIndex + 1}`);
    const info = partInfo.get(partId) ?? { id: partId, name: `Part ${partIndex + 1}`, channel: melodicChannel(partIndex), program: 0 };
    let divisions = 1;
    let time: TimeSignature = { numerator: 4, denominator: 4 };
    let key: KeySignature | undefined;
    let page = 1;
    let localStartBeat = 0;

    asArray(part.measure).forEach((measure: any, measureIndex) => {
      const attributes = measure.attributes;
      divisions = Math.max(1, numeric(attributes?.divisions, divisions));
      time = timeSignatureFrom(attributes, time);
      key = keySignatureFrom(attributes, key);
      if (measureIndex > 0 && measure.print?.["@new-page"] === "yes") page += 1;
      if (!firstTempo || measureIndex < firstTempo.measureIndex) {
        const bpm = directionTempo(measure);
        if (bpm !== undefined) firstTempo = { measureIndex, bpm };
      }

      const measureId = `measure-${measureIndex + 1}`;
      const cursors = new Map<number, number>();
      const previousStart = new Map<number, number>();
      let actualDuration = 0;

      for (const [noteIndex, item] of asArray(measure.note).entries()) {
        const voice = Math.max(1, numeric(item.voice, 1));
        const staff = Math.max(1, numeric(item.staff, 1));
        const durationBeats = item.grace !== undefined ? 0 : numeric(item.duration, 0) / divisions;
        const isChord = item.chord !== undefined;
        const localStart = isChord ? (previousStart.get(voice) ?? cursors.get(voice) ?? 0) : (cursors.get(voice) ?? 0);
        if (!isChord) previousStart.set(voice, localStart);
        if (!isChord && durationBeats > 0) cursors.set(voice, localStart + durationBeats);
        actualDuration = Math.max(actualDuration, localStart + durationBeats);

        const trackId = `${safeId(partId)}-staff-${staff}`;
        if (!tracksById.has(trackId)) {
          tracksById.set(trackId, {
            id: trackId,
            name: `${info.name}${staff > 1 ? ` · Staff ${staff}` : ""}`,
            partId,
            staff,
            channel: info.channel,
            program: info.program,
            muted: false,
            notes: [],
            rests: [],
          });
        }
        const track = tracksById.get(trackId)!;
        const startBeat = (measures[measureIndex]?.startBeat ?? localStartBeat) + localStart;
        if (item.rest !== undefined) {
          if (durationBeats > 0) {
            const rest: ScoreRest = { id: `${trackId}-${measureId}-rest-${noteIndex}`, trackId, measureId, startBeat, durationBeats, voice };
            track.rests.push(rest);
          }
          continue;
        }

        const pitch = item.pitch;
        const step = textValue(pitch?.step).toUpperCase() as PitchStep;
        const octave = numeric(pitch?.octave, NaN);
        // MIDI note numbers are whole semitones; adding zero turns -0 into 0.
        const alter = Math.max(-2, Math.min(2, Math.trunc(numeric(pitch?.alter, 0)))) + 0;
        if (!PITCH_STEPS.includes(step) || !Number.isInteger(octave) || durationBeats <= 0) continue;
        const ties = asArray(item.tie).map((tie: any) => tie?.["@type"]);
        const note: ScoreNote = {
          id: `${trackId}-${measureId}-note-${noteIndex}`,
          trackId,
          measureId,
          midi: pitchToMidi(step, octave, alter),
          step,
          octave,
          alter,
          accidental: item.accidental ? textValue(item.accidental) : undefined,
          startBeat,
          durationBeats,
          voice,
          velocity: 0.78,
          tieStart: ties.includes("start") || undefined,
          tieStop: ties.includes("stop") || undefined,
          sourcePage: page,
          sourceX: Number.isFinite(numeric(item["@default-x"], NaN)) ? numeric(item["@default-x"]) : undefined,
          sourceY: Number.isFinite(numeric(item["@default-y"], NaN)) ? numeric(item["@default-y"]) : undefined,
        };
        track.notes.push(note);
      }

      if (partIndex === 0) {
        const durationBeats = expectedBeats(time);
        const implicit = measure["@implicit"] === "yes";
        measures.push({
          id: measureId,
          number: String(measure["@number"] ?? measureIndex + 1),
          index: measureIndex,
          startBeat: localStartBeat,
          durationBeats,
          actualDurationBeats: actualDuration,
          timeSignature: { ...time },
          keySignature: key ? { ...key } : undefined,
          implicit: implicit || undefined,
          page,
        });
        localStartBeat += implicit && actualDuration > 0 ? actualDuration : durationBeats;
      } else {
        localStartBeat = (measures[measureIndex]?.startBeat ?? localStartBeat) + (measures[measureIndex]?.durationBeats ?? expectedBeats(time));
        if (actualDuration > (measures[measureIndex]?.actualDurationBeats ?? 0)) measures[measureIndex].actualDurationBeats = actualDuration;
      }
    });
  });

  const score: StructuredScore = {
    version: 1,
    id: `score-${Date.now().toString(36)}`,
    title: extractTitle(root),
    composer: extractComposer(root),
    tempo: Math.max(20, Math.min(400, firstTempo?.bpm ?? 120)),
    ppq: 480,
    source,
    measures,
    tracks: [...tracksById.values()],
  };
  return structuredScoreSchema.parse(score);
}

export async function parseMusicXmlFiles(
  files: Array<{ name: string; data: Uint8Array | string }>,
  source?: StructuredScore["source"],
): Promise<{ score: StructuredScore; musicXml: string[] }> {
  if (!files.length) throw new Error("Audiveris did not produce a MusicXML file.");
  const xmlDocuments: string[] = [];
  const scores: StructuredScore[] = [];
  for (const file of files) {
    const xml = await extractMusicXml(file.data, file.name);
    xmlDocuments.push(xml);
    scores.push(parseMusicXml(xml, source));
  }
  if (scores.length === 1) return { score: scores[0], musicXml: xmlDocuments };

  const combined = structuredScoreSchema.parse(structuredClone(scores[0]));
  combined.title = scores[0].title || source?.fileName || "Recognized score";
  let offset = Math.max(...combined.measures.map((measure) => measure.startBeat + measure.durationBeats));
  for (let scoreIndex = 1; scoreIndex < scores.length; scoreIndex += 1) {
    const incoming = scores[scoreIndex];
    const measureIdMap = new Map<string, string>();
    for (const measure of incoming.measures) {
      const id = `movement-${scoreIndex + 1}-${measure.id}`;
      measureIdMap.set(measure.id, id);
      combined.measures.push({ ...measure, id, index: combined.measures.length, startBeat: measure.startBeat + offset });
    }
    for (const incomingTrack of incoming.tracks) {
      const track = combined.tracks.find((candidate) => candidate.partId === incomingTrack.partId && candidate.staff === incomingTrack.staff)
        ?? (() => {
          const created = { ...incomingTrack, id: `movement-${scoreIndex + 1}-${incomingTrack.id}`, notes: [], rests: [] };
          combined.tracks.push(created);
          return created;
        })();
      track.notes.push(...incomingTrack.notes.map((note) => ({
        ...note,
        id: `movement-${scoreIndex + 1}-${note.id}`,
        trackId: track.id,
        measureId: measureIdMap.get(note.measureId)!,
        startBeat: note.startBeat + offset,
      })));
      track.rests.push(...incomingTrack.rests.map((rest) => ({
        ...rest,
        id: `movement-${scoreIndex + 1}-${rest.id}`,
        trackId: track.id,
        measureId: measureIdMap.get(rest.measureId)!,
        startBeat: rest.startBeat + offset,
      })));
    }
    offset = Math.max(...combined.measures.map((measure) => measure.startBeat + measure.durationBeats));
  }
  return { score: combined, musicXml: xmlDocuments };
}
