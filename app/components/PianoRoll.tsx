"use client";

import { useEffect, useMemo, useState } from "react";
import { measureForBeat, midiToPitch, pitchLabel, scoreLengthBeats, type ScoreNote, type StructuredScore } from "../../lib/score";

type DragState = {
  type: "move" | "resize";
  noteId: string;
  originX: number;
  originY: number;
  startBeat: number;
  duration: number;
  midi: number;
};

type Props = {
  score: StructuredScore;
  setScore: React.Dispatch<React.SetStateAction<StructuredScore | null>>;
  selectedNoteId: string | null;
  setSelectedNoteId(noteId: string | null): void;
  activeTrackId: string;
  zoom: number;
  playhead: number;
  onSeek(beat: number): void;
};

const ROW_HEIGHT = 18;
const KEY_WIDTH = 58;

export function PianoRoll({ score, setScore, selectedNoteId, setSelectedNoteId, activeTrackId, zoom, playhead, onSeek }: Props) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const beatWidth = 44 * zoom;
  const notes = score.tracks.flatMap((track) => track.muted ? [] : track.notes);
  const minNote = notes.length ? Math.min(...notes.map((note) => note.midi)) : 48;
  const maxNote = notes.length ? Math.max(...notes.map((note) => note.midi)) : 72;
  const minPitch = Math.max(0, Math.min(48, Math.floor((minNote - 5) / 12) * 12));
  const maxPitch = Math.min(127, Math.max(84, Math.ceil((maxNote + 5) / 12) * 12));
  const rows = maxPitch - minPitch + 1;
  const totalBeats = Math.max(16, Math.ceil(scoreLengthBeats(score) + 4));
  const surfaceWidth = KEY_WIDTH + totalBeats * beatWidth;
  const surfaceHeight = rows * ROW_HEIGHT;
  const activeTrack = score.tracks.find((track) => track.id === activeTrackId) ?? score.tracks[0];

  const keyboardNotes = useMemo(() => Array.from({ length: rows }, (_, index) => maxPitch - index), [maxPitch, rows]);

  useEffect(() => {
    if (!drag) return;
    function move(event: PointerEvent) {
      const beatDelta = Math.round(((event.clientX - drag!.originX) / beatWidth) * 4) / 4;
      const pitchDelta = Math.round((drag!.originY - event.clientY) / ROW_HEIGHT);
      setScore((current) => {
        if (!current) return current;
        const next = structuredClone(current);
        for (const track of next.tracks) {
          const note = track.notes.find((item) => item.id === drag!.noteId);
          if (!note) continue;
          if (drag!.type === "resize") {
            note.durationBeats = Math.max(.25, Math.round((drag!.duration + beatDelta) * 4) / 4);
          } else {
            note.startBeat = Math.max(0, drag!.startBeat + beatDelta);
            Object.assign(note, midiToPitch(Math.max(0, Math.min(127, drag!.midi + pitchDelta))));
            note.measureId = measureForBeat(next, note.startBeat)?.id ?? note.measureId;
          }
        }
        return next;
      });
    }
    function up() { setDrag(null); }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [beatWidth, drag, setScore]);

  function addNote(event: React.MouseEvent<HTMLDivElement>) {
    if (!activeTrack || event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const beat = Math.max(0, Math.round(((event.clientX - rect.left) / beatWidth) * 4) / 4);
    const midi = Math.max(0, Math.min(127, maxPitch - Math.floor((event.clientY - rect.top) / ROW_HEIGHT)));
    const measure = measureForBeat(score, beat);
    if (!measure) return;
    const pitch = midiToPitch(midi);
    const id = `note-${crypto.randomUUID()}`;
    const note: ScoreNote = { id, trackId: activeTrack.id, measureId: measure.id, ...pitch, startBeat: beat, durationBeats: 1, voice: 1, velocity: .78 };
    setScore((current) => current ? { ...current, tracks: current.tracks.map((track) => track.id === activeTrack.id ? { ...track, notes: [...track.notes, note] } : track) } : current);
    setSelectedNoteId(id);
  }

  return (
    <div className="roll-scroller" aria-label="Editable piano roll">
      <div className="roll-surface" style={{ width: surfaceWidth, height: surfaceHeight }}>
        <div className="roll-keyboard" style={{ height: surfaceHeight }}>
          {keyboardNotes.map((midi) => {
            const pitch = midiToPitch(midi);
            const black = [1, 3, 6, 8, 10].includes(midi % 12);
            return <span key={midi} className={black ? "black" : ""}>{pitch.step === "C" || black ? pitchLabel(pitch) : ""}</span>;
          })}
        </div>
        <div
          className="note-grid"
          style={{ left: KEY_WIDTH, width: totalBeats * beatWidth, height: surfaceHeight, backgroundSize: `${beatWidth / 4}px ${ROW_HEIGHT}px` }}
          onDoubleClick={addNote}
          onPointerDown={(event) => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            onSeek(Math.max(0, (event.clientX - rect.left) / beatWidth));
            setSelectedNoteId(null);
          }}
        >
          {score.measures.map((measure) => <span key={measure.id} className="measure-line" style={{ left: measure.startBeat * beatWidth }}><em>{measure.number}</em></span>)}
          <span className="playhead" style={{ left: playhead * beatWidth }} />
          {score.tracks.flatMap((track, trackIndex) => track.muted ? [] : track.notes.map((note) => (
            <button
              key={note.id}
              type="button"
              className={`roll-note track-${trackIndex % 6}${selectedNoteId === note.id ? " selected" : ""}${track.id !== activeTrackId ? " inactive-track" : ""}`}
              style={{
                left: note.startBeat * beatWidth + 1,
                top: (maxPitch - note.midi) * ROW_HEIGHT + 2,
                width: Math.max(9, note.durationBeats * beatWidth - 2),
                height: ROW_HEIGHT - 4,
              }}
              title={`${pitchLabel(note)} · beat ${note.startBeat + 1} · ${note.durationBeats} beats`}
              onPointerDown={(event) => {
                event.stopPropagation();
                setSelectedNoteId(note.id);
                setDrag({ type: "move", noteId: note.id, originX: event.clientX, originY: event.clientY, startBeat: note.startBeat, duration: note.durationBeats, midi: note.midi });
              }}
            >
              <span>{pitchLabel(note)}</span>
              <i
                aria-label="Resize note"
                onPointerDown={(event) => {
                  event.stopPropagation();
                  setSelectedNoteId(note.id);
                  setDrag({ type: "resize", noteId: note.id, originX: event.clientX, originY: event.clientY, startBeat: note.startBeat, duration: note.durationBeats, midi: note.midi });
                }}
              />
            </button>
          )))}
        </div>
      </div>
    </div>
  );
}
