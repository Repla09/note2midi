import type { StructuredScore, ValidationIssue } from "./score";

const EPSILON = 0.03;

function issue(code: string, severity: ValidationIssue["severity"], message: string, context: Partial<ValidationIssue> = {}): ValidationIssue {
  return { id: `${code}-${context.noteId ?? context.measureId ?? context.trackId ?? "score"}`, code, severity, message, ...context };
}

function withUniqueIds(issues: ValidationIssue[]): ValidationIssue[] {
  const seen = new Map<string, number>();
  return issues.map((item) => {
    const count = (seen.get(item.id) ?? 0) + 1;
    seen.set(item.id, count);
    return count === 1 ? item : { ...item, id: `${item.id}#${count}` };
  });
}

export function validateScore(score: StructuredScore): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!Number.isFinite(score.tempo) || score.tempo < 20 || score.tempo > 400) {
    issues.push(issue("tempo-range", "error", "Tempo must be between 20 and 400 BPM."));
  }
  if (!score.measures.length) issues.push(issue("missing-measures", "error", "The score has no measures."));
  if (!score.tracks.length) issues.push(issue("missing-tracks", "error", "The score has no tracks or staves."));

  const measureIds = new Set(score.measures.map((measure) => measure.id));
  const trackIds = new Set(score.tracks.map((track) => track.id));
  const noteIds = new Set<string>();

  for (const measure of score.measures) {
    const { numerator, denominator } = measure.timeSignature;
    if (!Number.isInteger(numerator) || numerator <= 0 || !Number.isInteger(denominator) || denominator <= 0) {
      issues.push(issue("invalid-time-signature", "error", `Measure ${measure.number} has an invalid time signature.`, { measureId: measure.id }));
      continue;
    }
    const expected = numerator * (4 / denominator);
    const eventEnds = score.tracks.flatMap((track) => [
      ...track.notes.filter((note) => note.measureId === measure.id).map((note) => note.startBeat + note.durationBeats - measure.startBeat),
      ...track.rests.filter((rest) => rest.measureId === measure.id).map((rest) => rest.startBeat + rest.durationBeats - measure.startBeat),
    ]);
    const actual = eventEnds.length ? Math.max(...eventEnds) : measure.actualDurationBeats;
    if (!measure.implicit && Math.abs(actual - expected) > EPSILON) {
      const difference = actual - expected;
      issues.push(issue(
        "measure-duration",
        "warning",
        `Measure ${measure.number} is ${Math.abs(difference).toFixed(2)} beat${Math.abs(difference) === 1 ? "" : "s"} ${difference < 0 ? "short" : "long"} for ${numerator}/${denominator}.`,
        { measureId: measure.id },
      ));
    }
  }

  for (const track of score.tracks) {
    if (!trackIds.has(track.id) || !track.id) issues.push(issue("invalid-track", "error", "A track has an invalid identifier."));
    const byVoice = new Map<number, typeof track.notes>();
    for (const note of track.notes) {
      if (noteIds.has(note.id)) issues.push(issue("duplicate-note-id", "error", "Two notes share the same identifier.", { noteId: note.id, trackId: track.id }));
      noteIds.add(note.id);
      if (!measureIds.has(note.measureId)) issues.push(issue("missing-measure", "error", "A note points to a missing measure.", { noteId: note.id, trackId: track.id }));
      if (note.trackId !== track.id) issues.push(issue("track-mismatch", "error", "A note points to the wrong track.", { noteId: note.id, trackId: track.id }));
      if (!Number.isInteger(note.midi) || note.midi < 0 || note.midi > 127) issues.push(issue("midi-range", "error", `Note pitch ${note.midi} is outside the MIDI range 0–127.`, { noteId: note.id, trackId: track.id, measureId: note.measureId }));
      if (!Number.isFinite(note.startBeat) || note.startBeat < 0) issues.push(issue("invalid-start", "error", "A note has an invalid start time.", { noteId: note.id, trackId: track.id, measureId: note.measureId }));
      if (!Number.isFinite(note.durationBeats) || note.durationBeats <= 0 || note.durationBeats > 64) issues.push(issue("invalid-duration", "error", "A note has an invalid duration.", { noteId: note.id, trackId: track.id, measureId: note.measureId }));
      if (!Number.isFinite(note.velocity) || note.velocity < 0 || note.velocity > 1) issues.push(issue("invalid-velocity", "error", "A note velocity must be between 0 and 1.", { noteId: note.id, trackId: track.id }));
      const notes = byVoice.get(note.voice) ?? [];
      notes.push(note);
      byVoice.set(note.voice, notes);
    }

    for (const notes of byVoice.values()) {
      const sorted = [...notes].sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
      for (let index = 0; index < sorted.length; index += 1) {
        const current = sorted[index];
        for (let nextIndex = index + 1; nextIndex < sorted.length; nextIndex += 1) {
          const next = sorted[nextIndex];
          if (next.startBeat >= current.startBeat + current.durationBeats - EPSILON) break;
          if (next.midi === current.midi && next.startBeat > current.startBeat + EPSILON && !current.tieStart) {
            issues.push(issue("same-pitch-overlap", "warning", "Two notes of the same pitch overlap in one voice.", { noteId: next.id, trackId: track.id, measureId: next.measureId }));
          }
        }
      }
    }
  }

  return withUniqueIds(issues);
}

export function validationSummary(issues: ValidationIssue[]): { errors: number; warnings: number; label: string } {
  const errors = issues.filter((item) => item.severity === "error").length;
  const warnings = issues.filter((item) => item.severity === "warning").length;
  return { errors, warnings, label: errors ? `${errors} error${errors === 1 ? "" : "s"}` : warnings ? `${warnings} warning${warnings === 1 ? "" : "s"}` : "Ready to export" };
}
