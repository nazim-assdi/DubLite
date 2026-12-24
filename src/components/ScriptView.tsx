import { useMemo, useState } from 'react';
import { Search, Plus, RefreshCw, Play, Trash2 } from 'lucide-react';
import type { DubSegment } from '../types';
import { computeSegmentFit, formatTimecode } from '../utils/dubbing';

interface ScriptViewProps {
  segments: DubSegment[];
  detectedLanguage: string;
  targetLanguage: string;
  autoFit: boolean;
  onUpdateSegment: (id: string, patch: Partial<DubSegment>) => void;
  onDeleteSegment: (id: string) => void;
  onAddSegment: () => void;
  onPlayDubSegment: (seg: DubSegment) => void;
  onSynthesizeSegment: (seg: DubSegment) => void;
  onRetranslateAll: () => void;
  busy: boolean;
}

export function ScriptView({
  segments,
  detectedLanguage,
  targetLanguage,
  autoFit,
  onUpdateSegment,
  onDeleteSegment,
  onAddSegment,
  onPlayDubSegment,
  onSynthesizeSegment,
  onRetranslateAll,
  busy,
}: ScriptViewProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'pending'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return segments.filter((seg) => {
      if (statusFilter === 'ready' && seg.status !== 'ready') return false;
      if (statusFilter === 'pending' && seg.status === 'ready') return false;
      if (!q) return true;
      return (
        seg.originalText.toLowerCase().includes(q) ||
        seg.translatedText.toLowerCase().includes(q) ||
        seg.speaker.toLowerCase().includes(q)
      );
    });
  }, [segments, query, statusFilter]);

  return (
    <main className="max-w-6xl mx-auto px-5 sm:px-8 py-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318]">
            Side-by-Side Script
          </h1>
          <p className="mt-1 text-sm text-[#5A6270]">
            Edit {detectedLanguage} source lines alongside {targetLanguage} dubbing text.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || segments.length === 0}
            onClick={onRetranslateAll}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#111318] bg-white border border-[#E2E5EB] rounded-lg hover:bg-[#EEF0F4] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[38px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Re-translate All</span>
          </button>
          <button
            type="button"
            onClick={onAddSegment}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#111318] rounded-lg hover:bg-[#252A34] transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[38px]"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Line</span>
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="relative w-full sm:w-80">
          <Search
            className="w-4 h-4 text-[#7D8594] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search lines or speakers..."
            aria-label="Search script lines"
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-[#E2E5EB] rounded-lg text-[#111318] placeholder:text-[#7D8594] focus:border-[#111318] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#EEF0F4] rounded-lg self-start sm:self-auto">
          {(['all', 'ready', 'pending'] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={statusFilter === f}
              onClick={() => setStatusFilter(f)}
              className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === f ? 'bg-white text-[#111318] shadow-xs' : 'text-[#5A6270] hover:text-[#111318]'
              }`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* Clean single-elevation script table */}
      <div className="bg-white border border-[#E2E5EB] rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-[#E2E5EB] bg-[#F7F8FA] text-xs font-medium text-[#5A6270]">
                <th className="py-3 px-4 w-24">Time</th>
                <th className="py-3 px-4 w-32">Speaker</th>
                <th className="py-3 px-4">Original ({detectedLanguage})</th>
                <th className="py-3 px-4">Dubbed ({targetLanguage})</th>
                <th className="py-3 px-4 w-24 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E5EB]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 px-4 text-center text-sm text-[#5A6270]">
                    No script lines match your current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((seg, idx) => {
                  const fit = computeSegmentFit(seg.end - seg.start, seg.dubDuration, autoFit);
                  return (
                    <tr key={seg.id} className="align-top hover:bg-[#FAFBFD]">
                      <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-[#5A6270] whitespace-nowrap">
                        <div className="text-[#111318] font-medium">{formatTimecode(seg.start)}</div>
                        <div className="mt-0.5">{formatTimecode(seg.end)}</div>
                        <div className="mt-1 text-[11px] text-[#7D8594]">
                          {seg.status === 'ready' ? fit.label : seg.status}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <input
                          type="text"
                          value={seg.speaker}
                          aria-label={`Speaker for line ${idx + 1}`}
                          onChange={(e) => onUpdateSegment(seg.id, { speaker: e.target.value })}
                          className="w-24 text-xs text-[#111318] bg-transparent border border-transparent hover:border-[#E2E5EB] focus:border-[#111318] focus:bg-white rounded px-1.5 py-1 focus:outline-none"
                        />
                        <span className="mt-1 block px-1.5 text-[11px] text-[#5A6270]">
                          {seg.gender === 'male' ? 'Male · Auto' : 'Female · Auto'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <textarea
                          rows={4}
                          value={seg.originalText}
                          aria-label={`Original text for line ${idx + 1}`}
                          onChange={(e) => onUpdateSegment(seg.id, { originalText: e.target.value })}
                          className="w-full text-sm text-[#5A6270] leading-relaxed bg-transparent border border-transparent hover:border-[#E2E5EB] focus:border-[#111318] focus:bg-white rounded-lg p-1.5 -m-1.5 resize-none focus:outline-none"
                        />
                      </td>
                      <td className="py-3.5 px-4">
                        <textarea
                          rows={4}
                          value={seg.translatedText}
                          aria-label={`Dubbed text for line ${idx + 1}`}
                          onChange={(e) =>
                            onUpdateSegment(seg.id, {
                              translatedText: e.target.value,
                              status: seg.status === 'ready' ? 'idle' : seg.status,
                            })
                          }
                          className="w-full text-sm text-[#111318] leading-relaxed bg-transparent border border-transparent hover:border-[#E2E5EB] focus:border-[#111318] focus:bg-white rounded-lg p-1.5 -m-1.5 resize-none focus:outline-none"
                        />
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onPlayDubSegment(seg)}
                            aria-label={`Play dubbed line ${idx + 1}`}
                            className="p-1.5 text-[#111318] hover:bg-[#EEF0F4] rounded-md cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onSynthesizeSegment(seg)}
                            disabled={!seg.translatedText.trim()}
                            aria-label={`Regenerate voice for line ${idx + 1}`}
                            className="p-1.5 text-[#D9381E] hover:bg-[#FFF4F2] rounded-md cursor-pointer disabled:opacity-40"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSegment(seg.id)}
                            aria-label={`Delete line ${idx + 1}`}
                            className="p-1.5 text-[#7D8594] hover:text-[#8F2110] hover:bg-[#FFF4F2] rounded-md cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
