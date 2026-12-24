import { useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import type { DubSegment } from '../types';
import { computeSegmentFit, formatTimecode } from '../utils/dubbing';

interface WaveformTimelineProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  segments: DubSegment[];
  activeSegmentId: string | null;
  autoFit: boolean;
  onAutoFitChange: (val: boolean) => void;
  onSeek: (timeSec: number) => void;
  onSelectSegment: (id: string) => void;
}

export function WaveformTimeline({
  peaks,
  duration,
  currentTime,
  segments,
  activeSegmentId,
  autoFit,
  onAutoFitChange,
  onSeek,
  onSelectSegment,
}: WaveformTimelineProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<1 | 2 | 4>(1);
  const [dragging, setDragging] = useState(false);

  const safeDuration = Math.max(1, duration);

  // Render real PCM waveform on high-DPI canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, rect.width, rect.height);

    // Subtle horizontal center line
    ctx.fillStyle = '#E2E5EB';
    ctx.fillRect(0, rect.height / 2 - 0.5, rect.width, 1);

    const barCount = Math.max(20, Math.floor(rect.width / 4));
    const step = rect.width / barCount;
    const progressRatio = Math.max(0, Math.min(1, currentTime / safeDuration));

    for (let i = 0; i < barCount; i++) {
      const peakIdx = Math.min(peaks.length - 1, Math.floor((i / barCount) * peaks.length));
      const amp = peaks[peakIdx] ?? 0.08;
      const barH = Math.max(3, amp * (rect.height - 12));
      const x = i * step;
      const y = (rect.height - barH) / 2;
      const ratio = i / barCount;
      ctx.fillStyle = ratio <= progressRatio ? '#111318' : '#C7CDD8';
      ctx.fillRect(x, y, Math.max(2, step - 1.8), barH);
    }
  }, [peaks, currentTime, safeDuration, zoom]);

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeDuration);
  };

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => seekFromClientX(e.clientX);
    const onUp = () => setDragging(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  });

  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeDuration) * 100));

  // Generate ~6 evenly spaced ruler marks
  const tickCount = zoom === 1 ? 6 : zoom === 2 ? 10 : 16;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => (i / tickCount) * safeDuration);

  return (
    <section
      aria-label="Audio waveform timeline"
      className="bg-white border border-[#E2E5EB] rounded-2xl p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-3 text-xs text-[#5A6270]">
          <span className="font-medium text-[#111318]">Timeline</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {segments.length} {segments.length === 1 ? 'segment' : 'segments'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-[#5A6270] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoFit}
              onChange={(e) => onAutoFitChange(e.target.checked)}
              className="accent-[#D9381E] w-3.5 h-3.5 cursor-pointer"
            />
            <span>Auto-fit pacing</span>
          </label>

          <div className="flex items-center gap-0.5 p-0.5 bg-[#EEF0F4] rounded-lg">
            {([1, 2, 4] as const).map((z) => (
              <button
                key={z}
                type="button"
                aria-pressed={zoom === z}
                onClick={() => setZoom(z)}
                className={`px-2 py-1 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  zoom === z ? 'bg-white text-[#111318] shadow-xs' : 'text-[#5A6270] hover:text-[#111318]'
                }`}
              >
                {z === 1 ? 'Fit' : `${z}x`}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div ref={scrollRef} className="overflow-x-auto pb-1">
        <div
          ref={trackRef}
          style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
          className="relative select-none"
        >
          {/* Time ruler */}
          <div className="flex justify-between text-[11px] font-mono tabular-nums text-[#7D8594] mb-1.5 px-0.5">
            {ticks.map((t, i) => (
              <span key={i}>{formatTimecode(t)}</span>
            ))}
          </div>

          {/* Original Waveform canvas */}
          <div
            data-testid="waveform-surface"
            onPointerDown={(e) => {
              setDragging(true);
              seekFromClientX(e.clientX);
            }}
            className="relative h-16 bg-[#F7F8FA] border border-[#E2E5EB] rounded-lg overflow-hidden cursor-ew-resize"
          >
            <canvas ref={canvasRef} className="w-full h-full block" />
          </div>

          {/* Dubbed Segment Track */}
          <div className="relative h-10 mt-2 bg-[#F7F8FA] border border-[#E2E5EB] rounded-lg overflow-hidden">
            {segments.map((seg) => {
              const leftPct = (seg.start / safeDuration) * 100;
              const widthPct = Math.max(2, ((seg.end - seg.start) / safeDuration) * 100);
              const isSelected = seg.id === activeSegmentId;
              const fit = computeSegmentFit(seg.end - seg.start, seg.dubDuration, autoFit);
              const isOverflow = fit.status === 'overflow';
              return (
                <button
                  key={seg.id}
                  type="button"
                  title={`${seg.speaker}: ${seg.translatedText || seg.originalText}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectSegment(seg.id);
                    onSeek(seg.start);
                  }}
                  style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                  className={`absolute top-1.5 bottom-1.5 rounded-md px-2 text-left text-[11px] flex items-center gap-1 overflow-hidden border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#111318] border-[#111318] text-white z-10'
                      : isOverflow
                        ? 'bg-[#FFF4F2] border-[#D9381E]/50 text-[#8F2110]'
                        : seg.status === 'ready'
                          ? 'bg-white border-[#CFD5DF] text-[#111318] hover:border-[#111318]'
                          : 'bg-[#EEF0F4] border-[#DCE0E8] text-[#5A6270] hover:border-[#A8B1C0]'
                  }`}
                >
                  {isOverflow && <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />}
                  <span className="truncate font-medium">
                    {seg.translatedText || seg.originalText}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Playhead line */}
          <div
            aria-hidden="true"
            style={{ left: `${playheadPct}%` }}
            className="pointer-events-none absolute top-5 bottom-0 w-px bg-[#D9381E] z-20"
          >
            <span className="block -ml-1.5 -mt-1 w-3 h-3 rounded-full bg-[#D9381E] border-2 border-white shadow-xs" />
          </div>
        </div>
      </div>
    </section>
  );
}
