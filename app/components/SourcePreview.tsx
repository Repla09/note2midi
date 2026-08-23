"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

type Selection = { x: number; y: number; width: number; height: number };
type PdfViewport = { width: number; height: number };
type PdfPageHandle = {
  getViewport(options: { scale: number }): PdfViewport;
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport; canvas: HTMLCanvasElement }): { promise: Promise<unknown> };
};
type PdfDocumentHandle = { numPages: number; getPage(page: number): Promise<PdfPageHandle> };

export type SourcePreviewHandle = {
  captureSelection(): Promise<string>;
};

type Props = {
  file: File | null;
  onPageChange?: (page: number) => void;
};

export const SourcePreview = forwardRef<SourcePreviewHandle, Props>(function SourcePreview({ file, onPageChange }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfRef = useRef<PdfDocumentHandle | null>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const dragStart = useRef<{ x: number; y: number } | null>(null);

  async function renderPdfPage(pageNumber: number) {
    const canvas = canvasRef.current;
    const pdf = pdfRef.current;
    if (!canvas || !pdf) return;
    setLoading(true);
    try {
      const pdfPage = await pdf.getPage(pageNumber);
      const baseViewport = pdfPage.getViewport({ scale: 1 });
      const scale = Math.min(2.2, 1800 / baseViewport.width);
      const viewport = pdfPage.getViewport({ scale });
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Canvas rendering is unavailable.");
      await pdfPage.render({ canvasContext: context, viewport, canvas }).promise;
      setSelection(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    setError(null);
    setSelection(null);
    setPage(1);
    setPages(1);
    pdfRef.current = null;
    if (!file) return;

    async function load() {
      setLoading(true);
      try {
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (file!.type === "application/pdf") {
          const pdfjs = await import("pdfjs-dist");
          pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
          const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file!.arrayBuffer()) }).promise;
          if (cancelled) return;
          pdfRef.current = pdf as unknown as PdfDocumentHandle;
          setPages(pdf.numPages);
          await renderPdfPage(1);
        } else {
          const imageUrl = URL.createObjectURL(file!);
          try {
            const image = new Image();
            image.src = imageUrl;
            await image.decode();
            if (cancelled) return;
            const scale = Math.min(1, 1800 / image.naturalWidth);
            canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
            const context = canvas.getContext("2d", { alpha: false });
            if (!context) throw new Error("Canvas rendering is unavailable.");
            context.fillStyle = "white";
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(image, 0, 0, canvas.width, canvas.height);
          } finally {
            URL.revokeObjectURL(imageUrl);
          }
        }
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "The preview could not be rendered.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [file]);

  useEffect(() => {
    onPageChange?.(page);
    if (pdfRef.current) void renderPdfPage(page);
  }, [onPageChange, page]);

  useImperativeHandle(ref, () => ({
    async captureSelection() {
      const source = canvasRef.current;
      if (!source || source.width === 0 || source.height === 0) throw new Error("The score preview is not ready yet.");
      const region = selection ?? { x: 0, y: 0, width: 1, height: 1 };
      const sx = Math.max(0, Math.round(region.x * source.width));
      const sy = Math.max(0, Math.round(region.y * source.height));
      const sw = Math.max(1, Math.min(source.width - sx, Math.round(region.width * source.width)));
      const sh = Math.max(1, Math.min(source.height - sy, Math.round(region.height * source.height)));
      const maxWidth = 1600;
      const scale = Math.min(1, maxWidth / sw);
      const output = document.createElement("canvas");
      output.width = Math.max(1, Math.round(sw * scale));
      output.height = Math.max(1, Math.round(sh * scale));
      const context = output.getContext("2d", { alpha: false });
      if (!context) throw new Error("The selected score region could not be captured.");
      context.fillStyle = "white";
      context.fillRect(0, 0, output.width, output.height);
      context.drawImage(source, sx, sy, sw, sh, 0, 0, output.width, output.height);
      return output.toDataURL("image/jpeg", .9);
    },
  }), [selection]);

  function pointFromEvent(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  }

  if (!file) {
    return (
      <div className="score-empty">
        <div className="paper-stack" aria-hidden="true"><div className="music-paper"><div className="staff-lines" /><span className="clef">𝄞</span><div className="ghost-notes">♪ &nbsp; ♩ &nbsp; ♫</div></div></div>
        <div><strong>Your score will appear here</strong><span>Upload a printed score to begin local recognition.</span></div>
      </div>
    );
  }

  return (
    <div className="source-preview">
      <div
        className={`source-canvas-wrap${selection ? " has-selection" : ""}`}
        onPointerDown={(event) => {
          if (loading) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const point = pointFromEvent(event);
          dragStart.current = point;
          setSelection({ ...point, width: 0, height: 0 });
        }}
        onPointerMove={(event) => {
          if (!dragStart.current) return;
          const point = pointFromEvent(event);
          setSelection({
            x: Math.min(point.x, dragStart.current.x),
            y: Math.min(point.y, dragStart.current.y),
            width: Math.abs(point.x - dragStart.current.x),
            height: Math.abs(point.y - dragStart.current.y),
          });
        }}
        onPointerUp={() => {
          dragStart.current = null;
          setSelection((current) => current && current.width > .015 && current.height > .015 ? current : null);
        }}
      >
        <canvas ref={canvasRef} aria-label={`Preview of ${file.name}`} />
        {selection && <span className="crop-selection" style={{ left: `${selection.x * 100}%`, top: `${selection.y * 100}%`, width: `${selection.width * 100}%`, height: `${selection.height * 100}%` }} />}
        {loading && <div className="preview-loading" role="status"><span /> Rendering page…</div>}
      </div>
      <div className="source-preview-bar">
        <span>{error ? error : selection ? "Selected region will be sent to AI Assist" : "Drag over a difficult measure to select it for AI Assist"}</span>
        <div>
          {selection && <button type="button" onClick={() => setSelection(null)}>Clear selection</button>}
          {pages > 1 && <>
            <button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>←</button>
            <strong>Page {page} / {pages}</strong>
            <button type="button" disabled={page >= pages} onClick={() => setPage((current) => current + 1)}>→</button>
          </>}
        </div>
      </div>
    </div>
  );
});
