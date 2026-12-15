"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { applyAiSuggestion, type AiSuggestion } from "../../lib/ai";
import { downloadMidi } from "../../lib/midi";
import {
  PITCH_STEPS,
  createDemoScore,
  measureForBeat,
  melodicChannel,
  midiToPitch,
  pitchLabel,
  pitchToMidi,
  scoreLengthBeats,
  type ScoreNote,
  type StructuredScore,
} from "../../lib/score";
import { validateScore, validationSummary } from "../../lib/validation";
import { PianoRoll } from "./PianoRoll";
import { SourcePreview, type SourcePreviewHandle } from "./SourcePreview";

const BRIDGE_URL = process.env.NEXT_PUBLIC_NOTE2MIDI_BRIDGE_URL || "http://127.0.0.1:4318";
const ACCEPTED_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/tiff", "image/bmp", "image/x-ms-bmp"]);
const MAX_FILE_SIZE = 50 * 1024 * 1024;

type ScanState = "idle" | "uploading" | "recognizing" | "structuring" | "validating" | "done" | "error";
type InspectorTab = "note" | "issues" | "ai";
type Health = {
  ok: boolean;
  omr: { available: boolean; engine: string; version?: string; reason?: string };
  ai: { configured: boolean; model: string; provider: "gemini"; keySource: "environment" | "session" | "none" };
};

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function friendlyError(error: unknown) {
  if (error instanceof TypeError && /fetch/i.test(error.message)) return "The local bridge is not running. Start the app with npm run dev, then try again.";
  return error instanceof Error ? error.message : "Something went wrong.";
}

export function Note2MidiApp() {
  const [file, setFile] = useState<File | null>(null);
  const [score, setScore] = useState<StructuredScore | null>(null);
  const [musicXml, setMusicXml] = useState<string[]>([]);
  const [scanMode, setScanMode] = useState<"local" | "ai">("local");
  const [scanState, setScanState] = useState<ScanState>("idle");
  const [scanMessage, setScanMessage] = useState("Ready for a score");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [modelDraft, setModelDraft] = useState("");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [activeTrackId, setActiveTrackId] = useState("");
  const [selectedMeasureId, setSelectedMeasureId] = useState("");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("note");
  const [zoom, setZoom] = useState(1);
  const [playhead, setPlayhead] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [suggestions, setSuggestions] = useState<AiSuggestion[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const sourcePreviewRef = useRef<SourcePreviewHandle>(null);
  const audioRef = useRef<{ context: AudioContext; nodes: OscillatorNode[]; animation?: number } | null>(null);

  const issues = useMemo(() => score ? validateScore(score) : [], [score]);
  const summary = useMemo(() => validationSummary(issues), [issues]);
  const selectedNote = useMemo(() => {
    if (!score || !selectedNoteId) return null;
    for (const track of score.tracks) {
      const note = track.notes.find((item) => item.id === selectedNoteId);
      if (note) return note;
    }
    return null;
  }, [score, selectedNoteId]);
  const selectedTrack = score?.tracks.find((track) => track.id === selectedNote?.trackId);
  const selectedMeasure = score?.measures.find((measure) => measure.id === selectedMeasureId) ?? score?.measures[0];

  const refreshHealth = useCallback(async () => {
    try {
      const response = await fetch(`${BRIDGE_URL}/api/health`);
      if (!response.ok) throw new Error("Local bridge unavailable");
      const next = await response.json() as Health;
      setHealth(next);
      setModelDraft(next.ai.model);
      return next;
    } catch {
      setHealth(null);
      return null;
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refreshHealth(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshHealth]);
  useEffect(() => () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.nodes.forEach((node) => {
      try { node.stop(); } catch { /* A scheduled oscillator may already have stopped. */ }
    });
    if (audio.animation) cancelAnimationFrame(audio.animation);
    void audio.context.close();
    audioRef.current = null;
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function chooseFile(nextFile: File) {
    setError(null);
    setNotice(null);
    if (!ACCEPTED_TYPES.has(nextFile.type)) {
      setError("Choose a PDF, PNG, JPG/JPEG, TIFF, or BMP file.");
      return;
    }
    if (nextFile.size > MAX_FILE_SIZE) {
      setError("The file is larger than 50 MB.");
      return;
    }
    stopPlayback();
    setFile(nextFile);
    setScore(null);
    setMusicXml([]);
    setSuggestions([]);
    setSelectedNoteId(null);
    setPlayhead(0);
    setScanState("idle");
    setScanMessage("Ready for local recognition");
  }

  async function scanLocally() {
    if (!file) return;
    setError(null);
    setNotice(null);
    setScanState("uploading");
    setScanMessage("Sending the score to the local OMR bridge…");
    const progressMessages: Array<[number, ScanState, string]> = [
      [1600, "recognizing", "Audiveris is finding staves, symbols, and voices…"],
      [7000, "structuring", "Building a structured MusicXML score…"],
      [15000, "validating", "Checking measure timing and note data…"],
    ];
    const timers = progressMessages.map(([delay, state, message]) => window.setTimeout(() => {
      setScanState((current) => current === "done" || current === "error" ? current : state);
      setScanMessage(message);
    }, delay));
    try {
      const body = new FormData();
      body.append("score", file);
      const response = await fetch(`${BRIDGE_URL}/api/scan`, { method: "POST", body });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Local recognition failed.");
      setScore(result.score);
      setMusicXml(result.musicXml ?? []);
      setActiveTrackId(result.score.tracks[0]?.id ?? "");
      setSelectedMeasureId(result.score.measures[0]?.id ?? "");
      setSelectedNoteId(result.score.tracks[0]?.notes[0]?.id ?? null);
      setScanState("done");
      setScanMessage(`${result.engine} recognized ${result.score.tracks.reduce((total: number, track: { notes: unknown[] }) => total + track.notes.length, 0)} notes.`);
      setInspectorTab(scanMode === "ai" ? "ai" : "issues");
      setNotice("Local scan complete. Review warnings before export.");
      await refreshHealth();
    } catch (caught) {
      setScanState("error");
      setScanMessage("Recognition stopped");
      setError(friendlyError(caught));
    } finally {
      timers.forEach(window.clearTimeout);
    }
  }

  function loadDemo() {
    const demo = createDemoScore();
    stopPlayback();
    setFile(null);
    setScore(demo);
    setMusicXml([]);
    setActiveTrackId(demo.tracks[0].id);
    setSelectedMeasureId(demo.measures[0].id);
    setSelectedNoteId(demo.tracks[0].notes[0].id);
    setScanState("done");
    setScanMessage("Editable sample loaded");
    setNotice("Sample loaded. Try dragging a note or exporting MIDI.");
  }

  function updateNote(noteId: string, update: (note: ScoreNote, next: StructuredScore) => void) {
    setScore((current) => {
      if (!current) return current;
      const next = structuredClone(current);
      for (const track of next.tracks) {
        const note = track.notes.find((item) => item.id === noteId);
        if (note) update(note, next);
      }
      return next;
    });
  }

  function deleteSelectedNote() {
    if (!selectedNoteId) return;
    setScore((current) => current ? { ...current, tracks: current.tracks.map((track) => ({ ...track, notes: track.notes.filter((note) => note.id !== selectedNoteId) })) } : current);
    setSelectedNoteId(null);
  }

  function addChordTone() {
    if (!score || !selectedNote || !selectedTrack) return;
    const pitch = midiToPitch(Math.min(127, selectedNote.midi + 4));
    const note: ScoreNote = { ...selectedNote, id: `note-${crypto.randomUUID()}`, ...pitch, velocity: selectedNote.velocity };
    setScore({ ...score, tracks: score.tracks.map((track) => track.id === selectedTrack.id ? { ...track, notes: [...track.notes, note] } : track) });
    setSelectedNoteId(note.id);
  }

  function addTrack() {
    if (!score) return;
    const id = `track-${crypto.randomUUID()}`;
    setScore({ ...score, tracks: [...score.tracks, { id, name: `Track ${score.tracks.length + 1}`, partId: `P${score.tracks.length + 1}`, staff: 1, channel: melodicChannel(score.tracks.length), program: 0, muted: false, notes: [], rests: [] }] });
    setActiveTrackId(id);
  }

  function removeActiveTrack() {
    if (!score || score.tracks.length <= 1) return;
    const remaining = score.tracks.filter((track) => track.id !== activeTrackId);
    setScore({ ...score, tracks: remaining });
    setActiveTrackId(remaining[0].id);
    if (selectedTrack?.id === activeTrackId) setSelectedNoteId(null);
  }

  function stopPlayback() {
    const audio = audioRef.current;
    if (audio) {
      audio.nodes.forEach((node) => { try { node.stop(); } catch { /* A scheduled oscillator may already have stopped. */ } });
      if (audio.animation) cancelAnimationFrame(audio.animation);
      void audio.context.close();
    }
    audioRef.current = null;
    setIsPlaying(false);
  }

  async function togglePlayback() {
    if (!score) return;
    if (isPlaying) {
      stopPlayback();
      return;
    }
    const AudioContextConstructor = window.AudioContext || (window as typeof window & { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const context = new AudioContextConstructor();
    await context.resume();
    const nodes: OscillatorNode[] = [];
    const secondsPerBeat = 60 / score.tempo;
    const startAt = context.currentTime + .04;
    const origin = performance.now();
    const length = scoreLengthBeats(score);
    for (const track of score.tracks) {
      if (track.muted) continue;
      for (const note of track.notes.slice(0, 1800)) {
        const noteEnd = note.startBeat + note.durationBeats;
        if (noteEnd <= playhead) continue;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = track.program >= 40 && track.program <= 47 ? "sawtooth" : "triangle";
        oscillator.frequency.value = 440 * 2 ** ((note.midi - 69) / 12);
        const startBeat = Math.max(playhead, note.startBeat);
        const start = startAt + (startBeat - playhead) * secondsPerBeat;
        const duration = Math.max(.04, (noteEnd - startBeat) * secondsPerBeat);
        const peak = Math.min(.12, note.velocity * .11 / Math.max(1, Math.sqrt(score.tracks.length)));
        gain.gain.setValueAtTime(.0001, start);
        gain.gain.exponentialRampToValueAtTime(peak, start + Math.min(.02, duration / 4));
        gain.gain.setValueAtTime(peak, Math.max(start + .02, start + duration - .05));
        gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(start);
        oscillator.stop(start + duration + .02);
        nodes.push(oscillator);
      }
    }
    setIsPlaying(true);
    const audio = { context, nodes, animation: undefined as number | undefined };
    audioRef.current = audio;
    const animate = () => {
      const nextBeat = playhead + (performance.now() - origin) / 1000 / secondsPerBeat;
      if (nextBeat >= length) {
        setPlayhead(0);
        stopPlayback();
        return;
      }
      setPlayhead(nextBeat);
      audio.animation = requestAnimationFrame(animate);
    };
    audio.animation = requestAnimationFrame(animate);
  }

  function exportMidi() {
    if (!score || summary.errors) return;
    try {
      downloadMidi(score);
      setNotice("MIDI validated and exported.");
    } catch (caught) {
      setError(friendlyError(caught));
    }
  }

  function downloadMusicXml() {
    if (!musicXml.length) return;
    const blob = new Blob([musicXml[0]], { type: "application/vnd.recordare.musicxml+xml" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${score?.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "recognized-score"}.musicxml`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function saveSettings(clearKey = false) {
    setSettingsBusy(true);
    setError(null);
    try {
      const response = await fetch(`${BRIDGE_URL}/api/settings/ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: apiKeyDraft || undefined, model: modelDraft, clearKey }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Settings could not be saved.");
      setHealth((current) => ({ ...(current ?? { ok: true, omr: { available: false, engine: "Audiveris" } }), ai: result.ai }));
      setApiKeyDraft("");
      setSettingsOpen(false);
      setNotice(clearKey ? "Session API key cleared." : "AI settings saved in the local bridge session.");
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setSettingsBusy(false);
    }
  }

  async function analyzeMeasure() {
    if (!score || !selectedMeasure) return;
    if (!health?.ai.configured) {
      setSettingsOpen(true);
      setError("Add your Gemini API key before using AI Assist.");
      return;
    }
    setAiBusy(true);
    setError(null);
    try {
      const imageDataUrl = await sourcePreviewRef.current?.captureSelection();
      if (!imageDataUrl) throw new Error("Upload and preview the original score before requesting AI assistance.");
      const response = await fetch(`${BRIDGE_URL}/api/ai/corrections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ score, measureId: selectedMeasure.id, imageDataUrl, model: health.ai.model }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Gemini could not analyze this measure.");
      setSuggestions((current) => [result.suggestion, ...current]);
      setNotice(result.suggestion.changes.length ? "AI suggestions are ready for review." : "Gemini found no clear correction to suggest.");
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setAiBusy(false);
    }
  }

  function acceptSuggestion(suggestion: AiSuggestion) {
    if (!score) return;
    setScore(applyAiSuggestion(score, suggestion));
    setSuggestions((current) => current.map((item) => item.id === suggestion.id ? { ...item, status: "accepted" } : item));
    setNotice("Suggestion applied. The score has been revalidated.");
  }

  const chordNotes = score && selectedNote
    ? score.tracks.flatMap((track) => track.notes).filter((note) => note.trackId === selectedNote.trackId && Math.abs(note.startBeat - selectedNote.startBeat) < .001)
    : [];

  return (
    <main className="app-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Note2MIDI home"><span className="brand-mark" aria-hidden="true">♪</span><span>Note2MIDI</span></Link>
        <div className="local-pill"><span /> Local-first</div>
        <span className="license-chip">AGPL-3.0 · Open source</span>
        <button className="icon-button" type="button" onClick={() => setSettingsOpen(true)}>Settings</button>
      </header>

      <div className="workspace">
        <aside className="rail">
          <div>
            <p className="eyebrow">Sheet music → MIDI</p>
            <h1>Turn a score into something you can play.</h1>
            <p className="lede">Scan on your computer, fix the notes, then export clean MIDI.</p>
          </div>

          <label className={`dropzone${file ? " with-file" : ""}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const dropped = event.dataTransfer.files[0]; if (dropped) chooseFile(dropped); }}>
            <input type="file" accept="application/pdf,image/png,image/jpeg,image/tiff,image/bmp" onChange={(event) => { const chosen = event.target.files?.[0]; if (chosen) chooseFile(chosen); event.currentTarget.value = ""; }} />
            {file ? <><span className="file-kind">{file.type === "application/pdf" ? "PDF" : "IMG"}</span><strong title={file.name}>{file.name}</strong><small>{formatBytes(file.size)} · click to replace</small></> : <><span className="upload-icon" aria-hidden="true">↥</span><strong>Drop a score here</strong><small>PDF, PNG, JPG, TIFF or BMP · 50 MB max</small><span className="browse-button">Choose a file</span></>}
          </label>

          <fieldset className="mode-picker">
            <legend>Scan mode</legend>
            <label htmlFor="scan-mode-local" className={`mode${scanMode === "local" ? " active" : ""}`}><input id="scan-mode-local" name="scan-mode" type="radio" checked={scanMode === "local"} onChange={() => setScanMode("local")} /><span><strong>Local OMR</strong><small>Free and stays on this computer</small></span><em>No key</em></label>
            <label htmlFor="scan-mode-ai" className={`mode${scanMode === "ai" ? " active" : ""}`}><input id="scan-mode-ai" name="scan-mode" type="radio" checked={scanMode === "ai"} onChange={() => setScanMode("ai")} /><span><strong>AI Assist</strong><small>Local scan, then review hard measures</small></span><em>Optional</em></label>
          </fieldset>

          <button className="scan-button" type="button" disabled={!file || ["uploading", "recognizing", "structuring", "validating"].includes(scanState)} onClick={scanLocally}><span>{["uploading", "recognizing", "structuring", "validating"].includes(scanState) ? "Scanning locally…" : score && file ? "Scan again" : "Scan locally"}</span><b>→</b></button>
          {["uploading", "recognizing", "structuring", "validating"].includes(scanState) && <div className="scan-progress" role="status"><span /><small>{scanMessage}</small></div>}
          {scanState === "done" && <div className="scan-result"><span>✓</span><div><strong>Recognition complete</strong><small>{scanMessage}</small></div></div>}

          <div className={`engine-status${health?.omr.available ? " available" : ""}`}><span /><div><strong>{health?.omr.available ? `Audiveris ${health.omr.version ?? "installed"}` : "Audiveris not detected"}</strong><small>{health?.omr.available ? "Local OMR ready" : "Install it or set AUDIVERIS_COMMAND"}</small></div><button type="button" onClick={() => void refreshHealth()} aria-label="Refresh local engine status">↻</button></div>
          {!file && !score && <button className="demo-link" type="button" onClick={loadDemo}>Explore an editable sample <span>↗</span></button>}
          {musicXml.length > 0 && <button className="demo-link" type="button" onClick={downloadMusicXml}>Download recognized MusicXML <span>↓</span></button>}
          <p className="privacy-note"><span aria-hidden="true">●</span> Nothing is uploaded unless you request AI Assist.</p>
        </aside>

        <section className="stage" aria-label="Score workspace">
          <div className="panel preview-panel">
            <div className="panel-heading"><div><span className="step-number">1</span><strong>Original score</strong>{file && <span className="subtle-label">{file.name}</span>}</div><span className="panel-status">{file ? "Drag to select an AI review region" : "Waiting for a file"}</span></div>
            <SourcePreview ref={sourcePreviewRef} file={file} />
          </div>

          <div className="panel editor-panel">
            <div className="panel-heading editor-heading">
              <div><span className="step-number">2</span><strong>Editable notes</strong></div>
              {score && <div className="track-controls"><select aria-label="Active track" value={activeTrackId} onChange={(event) => setActiveTrackId(event.target.value)}>{score.tracks.map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}</select><button type="button" onClick={addTrack}>+ Track</button><button type="button" disabled={score.tracks.length <= 1} onClick={removeActiveTrack}>− Track</button></div>}
              <div className="editor-tools"><button type="button" onClick={() => setZoom((value) => Math.max(.6, value - .2))}>−</button><span>{Math.round(zoom * 100)}%</span><button type="button" onClick={() => setZoom((value) => Math.min(2.2, value + .2))}>+</button></div>
            </div>
            <div className="editor-body">
              {score ? <PianoRoll score={score} setScore={setScore} selectedNoteId={selectedNoteId} setSelectedNoteId={(id) => { setSelectedNoteId(id); if (id) setInspectorTab("note"); }} activeTrackId={activeTrackId} zoom={zoom} playhead={playhead} onSeek={setPlayhead} /> : <div className="piano-roll-empty"><div className="piano-keys" aria-hidden="true">{["C5", "B4", "A4", "G4", "F4", "E4", "D4", "C4"].map((note) => <span key={note}>{note}</span>)}</div><div className="roll-grid" aria-hidden="true"><div className="demo-note n1" /><div className="demo-note n2" /><div className="demo-note n3" /><div className="demo-note n4" /><div className="demo-note n5" /><p>Recognized notes become editable blocks</p></div></div>}
              <aside className="inspector">
                <div className="inspector-tabs" role="tablist"><button className={inspectorTab === "note" ? "active" : ""} type="button" onClick={() => setInspectorTab("note")}>Note</button><button className={inspectorTab === "issues" ? "active" : ""} type="button" onClick={() => setInspectorTab("issues")}>Checks {issues.length ? <b>{issues.length}</b> : ""}</button><button className={inspectorTab === "ai" ? "active" : ""} type="button" onClick={() => setInspectorTab("ai")}>AI</button></div>
                {inspectorTab === "note" && (selectedNote ? <NoteInspector score={score!} selectedNote={selectedNote} chordNotes={chordNotes} updateNote={updateNote} deleteSelectedNote={deleteSelectedNote} addChordTone={addChordTone} setScore={setScore} setSelectedNoteId={setSelectedNoteId} /> : <div className="inspector-empty"><span>↖</span><strong>Select a note to edit it</strong><small>You can also double-click the piano roll to add one.</small></div>)}
                {inspectorTab === "issues" && <div className="inspector-content issues-list"><div className="inspector-title"><div><span>Score validation</span><strong>{score ? summary.label : "Not scanned"}</strong></div></div>{!score ? <p className="empty-copy">Validation runs after recognition and every edit.</p> : issues.length === 0 ? <div className="all-clear"><span>✓</span><strong>Everything adds up</strong><small>No structural problems were found.</small></div> : issues.map((item) => <button key={item.id} type="button" className={`issue ${item.severity}`} onClick={() => { if (item.noteId) { setSelectedNoteId(item.noteId); setInspectorTab("note"); } if (item.measureId) setSelectedMeasureId(item.measureId); }}><span>{item.severity === "error" ? "!" : "?"}</span><div><strong>{item.code.replaceAll("-", " ")}</strong><small>{item.message}</small></div></button>)}</div>}
                {inspectorTab === "ai" && <div className="inspector-content ai-panel"><div className="ai-intro"><span className="spark">✦</span><div><strong>AI-assisted review</strong><small>Gemini compares one selected score region with one OMR measure. Nothing changes without approval.</small></div></div><label className="full-field"><span>Measure to review</span><select value={selectedMeasure?.id ?? ""} onChange={(event) => setSelectedMeasureId(event.target.value)}>{score?.measures.map((measure) => <option key={measure.id} value={measure.id}>Measure {measure.number} · Page {measure.page}</option>)}</select></label><button className="ai-action" type="button" disabled={!score || !file || aiBusy} onClick={analyzeMeasure}>{aiBusy ? "Comparing notation…" : "Analyze selected region"}<span>✦</span></button><p className="ai-cost-note">Uses your Gemini key and may incur API charges. Select the matching region in the preview first.</p><SuggestionList suggestions={suggestions} score={score} acceptSuggestion={acceptSuggestion} reject={(suggestion) => setSuggestions((current) => current.map((item) => item.id === suggestion.id ? { ...item, status: "rejected" } : item))} editManually={(suggestion) => { const noteId = suggestion.changes.find((change) => change.note_id)?.note_id; if (noteId) setSelectedNoteId(noteId); setInspectorTab("note"); setNotice(noteId ? "Edit the suggested note in the inspector." : "Use the piano roll to make this correction manually."); }} /></div>}
              </aside>
            </div>
          </div>
        </section>
      </div>

      <footer className="transport"><button className="play-button" type="button" disabled={!score} onClick={() => void togglePlayback()} aria-label={isPlaying ? "Pause" : "Play"}>{isPlaying ? "Ⅱ" : "▶"}</button><div><span>Position</span><strong>{playhead.toFixed(2)} beats</strong></div><div className="transport-divider" /><label className="tempo-control"><span>Tempo</span><strong><input aria-label="Tempo in BPM" type="number" min={20} max={400} value={score?.tempo ?? 120} disabled={!score} onChange={(event) => setScore((current) => current ? { ...current, tempo: Math.max(20, Math.min(400, Number(event.target.value))) } : current)} /> BPM</strong></label><div className="transport-divider" /><button className={`validation-button${summary.errors ? " error" : summary.warnings ? " warning" : ""}`} type="button" onClick={() => setInspectorTab("issues")}><span>Validation</span><strong>{score ? summary.label : "Not scanned"}</strong></button><button className="export-button" type="button" disabled={!score || summary.errors > 0} onClick={exportMidi}>Export MIDI <span>↓</span></button></footer>

      {settingsOpen && <SettingsModal health={health} apiKeyDraft={apiKeyDraft} setApiKeyDraft={setApiKeyDraft} modelDraft={modelDraft} setModelDraft={setModelDraft} settingsBusy={settingsBusy} close={() => setSettingsOpen(false)} saveSettings={saveSettings} />}
      {error && <div className="toast error-toast" role="alert"><span>!</span><p>{error}</p><button type="button" onClick={() => setError(null)}>×</button></div>}
      {notice && <div className="toast success-toast" role="status"><span>✓</span><p>{notice}</p></div>}
    </main>
  );
}

function NoteInspector({ score, selectedNote, chordNotes, updateNote, deleteSelectedNote, addChordTone, setScore, setSelectedNoteId }: {
  score: StructuredScore;
  selectedNote: ScoreNote;
  chordNotes: ScoreNote[];
  updateNote(noteId: string, update: (note: ScoreNote, next: StructuredScore) => void): void;
  deleteSelectedNote(): void;
  addChordTone(): void;
  setScore: React.Dispatch<React.SetStateAction<StructuredScore | null>>;
  setSelectedNoteId(noteId: string | null): void;
}) {
  return <div className="inspector-content">
    <div className="inspector-title"><div><span>Selected note</span><strong>{pitchLabel(selectedNote)}</strong></div><button className="danger-icon" type="button" onClick={deleteSelectedNote}>Delete</button></div>
    <div className="field-grid three">
      <label><span>Pitch</span><select value={selectedNote.step} onChange={(event) => updateNote(selectedNote.id, (note) => { note.step = event.target.value as typeof note.step; note.midi = pitchToMidi(note.step, note.octave, note.alter); })}>{PITCH_STEPS.map((step) => <option key={step}>{step}</option>)}</select></label>
      <label><span>Accidental</span><select value={selectedNote.alter} onChange={(event) => updateNote(selectedNote.id, (note) => { note.alter = Number(event.target.value); note.midi = pitchToMidi(note.step, note.octave, note.alter); })}><option value={-2}>𝄫</option><option value={-1}>♭</option><option value={0}>♮</option><option value={1}>♯</option><option value={2}>𝄪</option></select></label>
      <label><span>Octave</span><input type="number" min={-1} max={9} value={selectedNote.octave} onChange={(event) => updateNote(selectedNote.id, (note) => { note.octave = Number(event.target.value); note.midi = pitchToMidi(note.step, note.octave, note.alter); })} /></label>
    </div>
    <div className="field-grid"><label><span>Start beat</span><input type="number" min={0} step={.25} value={selectedNote.startBeat} onChange={(event) => updateNote(selectedNote.id, (note, next) => { note.startBeat = Math.max(0, Number(event.target.value)); note.measureId = measureForBeat(next, note.startBeat)?.id ?? note.measureId; })} /></label><label><span>Duration</span><select value={selectedNote.durationBeats} onChange={(event) => updateNote(selectedNote.id, (note) => { note.durationBeats = Number(event.target.value); })}><option value={.25}>Sixteenth · ¼</option><option value={.5}>Eighth · ½</option><option value={.75}>Dotted eighth · ¾</option><option value={1}>Quarter · 1</option><option value={1.5}>Dotted quarter · 1½</option><option value={2}>Half · 2</option><option value={3}>Dotted half · 3</option><option value={4}>Whole · 4</option></select></label></div>
    <label className="full-field"><span>Track / staff</span><select value={selectedNote.trackId} onChange={(event) => { const destinationId = event.target.value; setScore((current) => { if (!current) return current; const next = structuredClone(current); let moving: ScoreNote | undefined; for (const track of next.tracks) { const index = track.notes.findIndex((note) => note.id === selectedNote.id); if (index >= 0) moving = track.notes.splice(index, 1)[0]; } const destination = next.tracks.find((track) => track.id === destinationId); if (moving && destination) { moving.trackId = destination.id; destination.notes.push(moving); } return next; }); }}>{score.tracks.map((track) => <option key={track.id} value={track.id}>{track.name}</option>)}</select></label>
    <div className="chord-editor"><div><span>Chord at this beat</span><div>{chordNotes.map((note) => <button key={note.id} className={note.id === selectedNote.id ? "active" : ""} type="button" onClick={() => setSelectedNoteId(note.id)}>{pitchLabel(note)}</button>)}</div></div><button type="button" onClick={addChordTone}>+ Add tone</button></div>
    <p className="inspector-hint">Drag notes to move them. Drag the right edge to resize. Double-click the grid to add a note.</p>
  </div>;
}

function SuggestionList({ suggestions, score, acceptSuggestion, reject, editManually }: { suggestions: AiSuggestion[]; score: StructuredScore | null; acceptSuggestion(item: AiSuggestion): void; reject(item: AiSuggestion): void; editManually(item: AiSuggestion): void }) {
  return <div className="suggestions">{suggestions.length === 0 && <div className="suggestion-empty"><span>✦</span><small>Suggestions will appear here for review.</small></div>}{suggestions.map((suggestion) => <article key={suggestion.id} className={`suggestion ${suggestion.status}`}><div><strong>{score?.measures.find((measure) => measure.id === suggestion.measure_id)?.number ? `Measure ${score.measures.find((measure) => measure.id === suggestion.measure_id)?.number}` : suggestion.measure_id}</strong><em>{suggestion.changes.length} change{suggestion.changes.length === 1 ? "" : "s"}</em></div><p>{suggestion.summary}</p>{suggestion.changes.map((change, index) => <div className="change-row" key={`${change.note_id}-${index}`}><span>{Math.round(change.confidence * 100)}%</span><small>{change.reason}</small></div>)}{suggestion.status === "pending" ? <footer><button type="button" onClick={() => editManually(suggestion)}>Edit manually</button><button type="button" onClick={() => reject(suggestion)}>Reject</button><button type="button" className="accept" onClick={() => acceptSuggestion(suggestion)}>Accept changes</button></footer> : <div className="suggestion-status">{suggestion.status === "accepted" ? "✓ Applied" : "Rejected"}</div>}</article>)}</div>;
}

function SettingsModal({ health, apiKeyDraft, setApiKeyDraft, modelDraft, setModelDraft, settingsBusy, close, saveSettings }: { health: Health | null; apiKeyDraft: string; setApiKeyDraft(value: string): void; modelDraft: string; setModelDraft(value: string): void; settingsBusy: boolean; close(): void; saveSettings(clear?: boolean): Promise<void> }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title"><header><div><span className="settings-mark">⚙</span><div><h2 id="settings-title">Settings</h2><p>Local recognition and optional AI assistance</p></div></div><button type="button" onClick={close} aria-label="Close settings">×</button></header><div className="settings-section"><div><strong>Local OMR</strong><small>Note2MIDI calls Audiveris as a separate local process.</small></div><div className={`settings-status${health?.omr.available ? " good" : ""}`}><span />{health?.omr.available ? `Ready · ${health.omr.version ?? "installed"}` : "Not detected"}</div></div><div className="settings-section stacked"><div><strong>Gemini AI Assist</strong><small>Optional. The key stays in the local bridge’s memory for this session and is never returned to the browser.</small></div><label><span>API key</span><input type="password" autoComplete="off" placeholder={health?.ai.configured ? "A key is already configured" : "Paste your Gemini API key"} value={apiKeyDraft} onChange={(event) => setApiKeyDraft(event.target.value)} /></label><label><span>Model</span><input type="text" value={modelDraft} onChange={(event) => setModelDraft(event.target.value)} /><small>Verified default: gemini-3.7-flash · multimodal understanding and structured output</small></label></div><aside className="settings-callout"><span>⌁</span><p><strong>Private by default.</strong> Local Scan never calls Gemini. AI Assist sends only the score region and measure data you choose.</p></aside><footer>{health?.ai.keySource === "session" && <button type="button" className="clear-key" onClick={() => void saveSettings(true)}>Clear session key</button>}<button type="button" onClick={close}>Cancel</button><button type="button" className="save-settings" disabled={settingsBusy} onClick={() => void saveSettings()}>{settingsBusy ? "Saving…" : "Save settings"}</button></footer></section></div>;
}
