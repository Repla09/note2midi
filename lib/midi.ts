import ToneMidi from "@tonejs/midi";
import type { ScoreNote, StructuredScore } from "./score";

const { Midi } = ToneMidi;

function mergeTiedNotes(notes: ScoreNote[]): Array<Pick<ScoreNote, "midi" | "startBeat" | "durationBeats" | "velocity">> {
  const sorted = [...notes].sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi || a.voice - b.voice);
  const consumed = new Set<string>();
  const merged: Array<Pick<ScoreNote, "midi" | "startBeat" | "durationBeats" | "velocity">> = [];

  for (const note of sorted) {
    if (consumed.has(note.id)) continue;
    let durationBeats = note.durationBeats;
    let cursor = note;
    while (cursor.tieStart) {
      const expectedStart = cursor.startBeat + cursor.durationBeats;
      const continuation = sorted.find((candidate) => (
        !consumed.has(candidate.id)
        && candidate.id !== note.id
        && candidate.tieStop
        && candidate.midi === note.midi
        && candidate.voice === note.voice
        && Math.abs(candidate.startBeat - expectedStart) < .001
      ));
      if (!continuation) break;
      consumed.add(continuation.id);
      durationBeats += continuation.durationBeats;
      cursor = continuation;
    }
    merged.push({ midi: note.midi, startBeat: note.startBeat, durationBeats, velocity: note.velocity });
  }
  return merged;
}

function timeSignatureChanges(score: StructuredScore, ppq: number): Array<{ ticks: number; timeSignature: [number, number] }> {
  const changes: Array<{ ticks: number; timeSignature: [number, number] }> = [];
  for (const { startBeat, timeSignature: { numerator, denominator } } of score.measures) {
    const last = changes.at(-1)?.timeSignature;
    if (last?.[0] === numerator && last[1] === denominator) continue;
    if (numerator > 255 || !Number.isInteger(Math.log2(denominator))) continue;
    changes.push({ ticks: Math.round(startBeat * ppq), timeSignature: [numerator, denominator] });
  }
  return changes;
}

export function generateMidi(score: StructuredScore): Uint8Array {
  const midi = new Midi();
  midi.name = score.title;
  midi.header.name = score.title;
  midi.header.setTempo(score.tempo);
  midi.header.timeSignatures.push(...timeSignatureChanges(score, midi.header.ppq));

  for (const scoreTrack of score.tracks) {
    if (scoreTrack.muted) continue;
    const track = midi.addTrack();
    track.name = scoreTrack.name;
    track.channel = scoreTrack.channel;
    track.instrument.number = scoreTrack.program;
    for (const note of mergeTiedNotes(scoreTrack.notes)) {
      track.addNote({
        midi: Math.round(note.midi),
        ticks: Math.max(0, Math.round(note.startBeat * midi.header.ppq)),
        durationTicks: Math.max(1, Math.round(note.durationBeats * midi.header.ppq)),
        velocity: Math.max(0, Math.min(1, note.velocity)),
      });
    }
  }
  return midi.toArray();
}

export function verifyMidi(bytes: Uint8Array): { tracks: number; notes: number; durationTicks: number } {
  const parsed = new Midi(bytes);
  const notes = parsed.tracks.flatMap((track) => track.notes);
  return {
    tracks: parsed.tracks.length,
    notes: notes.length,
    durationTicks: notes.reduce((max, note) => Math.max(max, note.ticks + note.durationTicks), 0),
  };
}

export function downloadMidi(score: StructuredScore): void {
  const bytes = generateMidi(score);
  verifyMidi(bytes);
  const blob = new Blob([Uint8Array.from(bytes).buffer], { type: "audio/midi" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${score.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "note2midi"}.mid`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
