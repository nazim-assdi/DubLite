import {
  Play,
  RefreshCw,
  Trash2,
  Plus,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Languages,
} from 'lucide-react';
import type { DubAudioMode, DubSegment } from '../types';
import { computeSegmentFit, formatTimecode, parseTimecode } from '../utils/dubbing';

interface SegmentListProps {
  segments: DubSegment[];
  activeSegmentId: string | null;
  autoFit: boolean;
  audioMode?: DubAudioMode;
  onSelectSegment: (id: string) => void;
  onUpdateSegment: (id: string, patch: Partial<DubSegment>) => void;
  onDeleteSegment: (id: string) => void;
  onAddSegment: () => void;
  onPlayDubSegment: (seg: DubSegment) => void;
  onPlayOriginalSegment: (seg: DubSegment) => void;
  onSynthesizeSegment: (seg: DubSegment) => void;
  onRetranslateSegment: (seg: DubSegment) => void;
  isDemo?: boolean;
}

export function SegmentList({
  segments,
  activeSegmentId,
  autoFit,
  audioMode = 'system',
  onSelectSegment,
  onUpdateSegment,
  onDeleteSegment,
  onAddSegment,
  onPlayDubSegment,
  onPlayOriginalSegment,
  onSynthesizeSegment,
  onRetranslateSegment,
  isDemo,
}: SegmentListProps) {
  return (
    <section
      aria-label="Segments and translations"
      className="bg-white border border-[#E2E5EB] rounded-2xl flex flex-col overflow-hidden h-full max-h-[600px] lg:max-h-none"
    >
      <div className="px-4 py-3 border-b border-[#E2E5EB] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 text-sm">
          <h2 className="font-display font-semibold text-[#111318]">Dub Script</h2>
          <span className="text-[#7D8594]" aria-hidden="true">·</span>
          <span className="text-xs font-mono tabular-nums text-[#5A6270]">{segments.length}</span>
        </div>

        <button
          type="button"
          onClick={onAddSegment}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#111318] bg-[#EEF0F4] rounded-lg hover:bg-[#E2E5EB] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Add Line</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[#E2E5EB]">
        {segments.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-[#111318]">No dialogue segments yet</p>
            <p className="mt-1 text-xs text-[#5A6270]">
              Add a line manually to begin timing and dubbing.
            </p>
          </div>
        ) : (
          segments.map((seg, index) => {
            const isActive = seg.id === activeSegmentId;
            const slotDuration = Math.max(0.3, seg.end - seg.start);
            const fit = computeSegmentFit(slotDuration, seg.dubDuration, autoFit);
            const isBusy = seg.status === 'synthesizing' || seg.status === 'translating';

            return (
              <div
                key={seg.id}
                data-testid="segment-row"
                onClick={() => onSelectSegment(seg.id)}
                className={`p-4 transition-colors ${
                  isActive ? 'bg-[#F7F8FA]' : 'bg-white hover:bg-[#FAFBFD]'
                }`}
              >
                {/* Header metadata row — unboxed typography */}
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2 text-xs text-[#5A6270] min-w-0">
                    <span className="font-mono tabular-nums font-medium text-[#111318]">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <input
                      type="text"
                      defaultValue={formatTimecode(seg.start)}
                      key={`${seg.id}-start-${seg.start}`}
                      aria-label={`Segment ${index + 1} start time`}
                      onBlur={(e) => {
                        const parsed = parseTimecode(e.target.value);
                        if (Number.isFinite(parsed) && parsed >= 0 && parsed < seg.end - 0.2) {
                          onUpdateSegment(seg.id, { start: Number(parsed.toFixed(2)) });
                        }
                      }}
                      className="w-16 font-mono tabular-nums text-xs bg-transparent hover:bg-[#EEF0F4] focus:bg-white focus:border focus:border-[#111318] rounded px-1 py-0.5 text-[#111318] focus:outline-none"
                    />
                    <span aria-hidden="true">→</span>
                    <input
                      type="text"
                      defaultValue={formatTimecode(seg.end)}
                      key={`${seg.id}-end-${seg.end}`}
                      aria-label={`Segment ${index + 1} end time`}
                      onBlur={(e) => {
                        const parsed = parseTimecode(e.target.value);
                        if (Number.isFinite(parsed) && parsed > seg.start + 0.2) {
                          onUpdateSegment(seg.id, { end: Number(parsed.toFixed(2)) });
                        }
                      }}
                      className="w-16 font-mono tabular-nums text-xs bg-transparent hover:bg-[#EEF0F4] focus:bg-white focus:border focus:border-[#111318] rounded px-1 py-0.5 text-[#111318] focus:outline-none"
                    />
                    <span aria-hidden="true">·</span>
                    <input
                      type="text"
                      value={seg.speaker}
                      aria-label={`Segment ${index + 1} speaker`}
                      onChange={(e) => onUpdateSegment(seg.id, { speaker: e.target.value })}
                      className="w-20 text-xs bg-transparent hover:bg-[#EEF0F4] focus:bg-white focus:border focus:border-[#111318] rounded px-1 py-0.5 text-[#5A6270] focus:text-[#111318] focus:outline-none truncate"
                    />
                  </div>

                  {/* Fit/status label with icon + text (never color alone) */}
                  <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums whitespace-nowrap">
                    {isBusy ? (
                      <span className="inline-flex items-center gap-1 text-[#5A6270]">
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        <span>{seg.status === 'translating' ? 'Translating' : 'Voicing'}</span>
                      </span>
                    ) : seg.status === 'error' ? (
                      <span className="inline-flex items-center gap-1 text-[#8F2110]">
                        <AlertCircle className="w-3 h-3" aria-hidden="true" />
                        <span>Error</span>
                      </span>
                    ) : seg.status === 'ready' ? (
                      <span
                        className={`inline-flex items-center gap-1 ${
                          fit.status === 'overflow' ? 'text-[#B45309]' : 'text-[#15803D]'
                        }`}
                      >
                        {fit.status === 'overflow' ? (
                          <AlertCircle className="w-3 h-3" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>{fit.label}</span>
                      </span>
                    ) : (
                      <span className="text-[#7D8594]">Pending</span>
                    )}
                  </div>
                </div>

                {/* Editable translated dub text (primary) */}
                <label className="sr-only" htmlFor={`dub-text-${seg.id}`}>
                  Dubbed translation for segment {index + 1}
                </label>
                <textarea
                  id={`dub-text-${seg.id}`}
                  rows={2}
                  value={seg.translatedText}
                  onChange={(e) =>
                    onUpdateSegment(seg.id, {
                      translatedText: e.target.value,
                      status: seg.status === 'ready' ? 'idle' : seg.status,
                    })
                  }
                  placeholder="Translated dub line..."
                  className="w-full text-sm text-[#111318] leading-relaxed bg-transparent border border-transparent hover:border-[#E2E5EB] focus:border-[#111318] focus:bg-white rounded-lg px-2 py-1.5 -mx-2 resize-none focus:outline-none transition-colors"
                />

                {/* Original line */}
                {seg.originalText && (
                  <p className="mt-1 text-xs text-[#5A6270] leading-relaxed">
                    {seg.originalText}
                  </p>
                )}

                {seg.error && (
                  <p className="mt-1.5 text-xs text-[#8F2110]">{seg.error}</p>
                )}

                {/* Action strip */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayDubSegment(seg);
                      }}
                      disabled={isBusy}
                      aria-label={`Play dubbed audio for segment ${index + 1}`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#111318] hover:bg-[#EEF0F4] rounded-md transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span>Dub</span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayOriginalSegment(seg);
                      }}
                      aria-label={`Play original audio for segment ${index + 1}`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs text-[#5A6270] hover:text-[#111318] hover:bg-[#EEF0F4] rounded-md transition-colors cursor-pointer"
                    >
                      <Play className="w-3 h-3" aria-hidden="true" />
                      <span>Orig</span>
                    </button>

                    <span
                      className="ml-1.5 text-[11px] text-[#5A6270] whitespace-nowrap"
                      title="Voice automatically matched to detected speaker gender"
                    >
                      {seg.gender === 'male' ? 'Male · Auto' : 'Female · Auto'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    {!isDemo && seg.originalText && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRetranslateSegment(seg);
                        }}
                        title="Re-translate line"
                        aria-label={`Re-translate segment ${index + 1}`}
                        className="p-1.5 text-[#5A6270] hover:text-[#111318] hover:bg-[#EEF0F4] rounded-md transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <Languages className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy || !seg.translatedText.trim()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSynthesizeSegment(seg);
                      }}
                      title={
                        seg.audioSource === 'system'
                          ? 'Generate downloadable AI Lite audio for this line'
                          : seg.status === 'ready'
                            ? 'Regenerate AI Lite voice'
                            : 'Generate AI Lite voice'
                      }
                      aria-label={`Generate AI voice for segment ${index + 1}`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[#D9381E] hover:bg-[#FFF4F2] rounded-md transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <RefreshCw className={`w-3 h-3 ${seg.status === 'synthesizing' ? 'animate-spin' : ''}`} aria-hidden="true" />
                      <span>
                        {seg.audioSource === 'system' || audioMode === 'system'
                          ? seg.audioSource === 'tts'
                            ? 'Re-voice'
                            : 'AI Voice'
                          : seg.status === 'ready'
                            ? 'Re-voice'
                            : 'Voice'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSegment(seg.id);
                      }}
                      title="Delete segment"
                      aria-label={`Delete segment ${index + 1}`}
                      className="p-1.5 text-[#7D8594] hover:text-[#8F2110] hover:bg-[#FFF4F2] rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
