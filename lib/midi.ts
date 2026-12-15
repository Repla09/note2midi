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

export function generateMidi(score: StructuredScore): Uint8Array {
  const midi = new Midi();
  midi.name = score.title;
  midi.header.name = score.title;
  midi.header.setTempo(score.tempo);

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

/** Turns a score title into a file name, keeping letters and digits from any script. */
export function midiFileName(title: string): string {
  const name = title.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "").toLowerCase();
  return `${name || "note2midi"}.mid`;
}

export function downloadMidi(score: StructuredScore): void {
  const bytes = generateMidi(score);
  verifyMidi(bytes);
  const blob = new Blob([Uint8Array.from(bytes).buffer], { type: "audio/midi" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = midiFileName(score.title);
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
