import { useState } from 'react';
import { Check, Download, FileVideo, Loader2 } from 'lucide-react';
import type { DubSegment, ProjectInfo, SubtitleMode, SubtitleStyle } from '../types';
import { formatTimecode } from '../utils/dubbing';

interface ExportViewProps {
  project: ProjectInfo;
  segments: DubSegment[];
  exportableCount: number;
  onGenerateAiAudio: () => Promise<void>;
  onExportMp4: (options: {
    subtitleMode: Exclude<SubtitleMode, 'off'>;
    subtitleStyle: SubtitleStyle;
  }) => Promise<void>;
  ffmpegAvailable: boolean;
  busy?: boolean;
}

const SUBTITLE_STYLES: Array<{
  id: SubtitleStyle;
  label: string;
  description: string;
}> = [
  { id: 'modern', label: 'Modern Glow', description: 'Clean white text with a crisp outline and soft shadow.' },
  { id: 'cinematic', label: 'Cinematic', description: 'Warm ivory captions with a deeper film-style shadow.' },
  { id: 'bold', label: 'Bold Pop', description: 'Large bold captions with a soft dark caption panel.' },
  { id: 'minimal', label: 'Minimal', description: 'Smaller, unobtrusive captions with a fine outline.' },
];

export function ExportView({
  project,
  segments,
  exportableCount,
  onGenerateAiAudio,
  onExportMp4,
  ffmpegAvailable,
  busy,
}: ExportViewProps) {
  const [subtitleMode, setSubtitleMode] = useState<Exclude<SubtitleMode, 'off'>>('dubbed');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>('modern');
  const [exporting, setExporting] = useState(false);
  const [lastExported, setLastExported] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleExport = async () => {
    setError(null);
    setExporting(true);
    setLastExported(false);
    try {
      await onExportMp4({ subtitleMode, subtitleStyle });
      setLastExported(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'FFmpeg export failed.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <main className="max-w-4xl mx-auto px-5 sm:px-8 py-8 sm:py-10">
      <div className="mb-7">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318]">
          FFmpeg Video Export
        </h1>
        <p className="mt-1 text-sm text-[#5A6270]">
          {project.fileName} · {project.detectedLanguage} → {project.targetLanguage} · {formatTimecode(project.duration)}
        </p>
      </div>

      {exportableCount === 0 && segments.length > 0 && (
        <div className="mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#F0D5B2] bg-[#FFF9F2] px-4 py-3.5 text-sm text-[#6E440C]">
          <span>Generate the AI voice tracks before exporting the final video.</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onGenerateAiAudio()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#D9381E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#BF2F17] disabled:opacity-50 cursor-pointer"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            Generate AI Audio
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="mb-5 rounded-xl border border-[#F5C2B8] bg-[#FFF4F2] px-4 py-3 text-sm text-[#8F2110]">
          {error}
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-[#E2E5EB] bg-white">
        <div className="flex items-start gap-3.5 border-b border-[#E2E5EB] p-5 sm:p-6">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#F5C2B8] bg-[#FFF4F2]">
            <FileVideo className="h-5 w-5 text-[#D9381E]" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-[#111318]">
              {project.mediaKind === 'video' ? 'Export dubbed video (.mp4)' : 'Export audio visualizer video (.mp4)'}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-[#5A6270]">
              FFmpeg mixes the original and dubbed audio, keeps the video, and burns your selected subtitles directly into the final MP4.
            </p>
          </div>
        </div>

        <div className="space-y-6 p-5 sm:p-6">
          <div>
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-[#5A6270]">Subtitle language</h3>
            <div className="flex flex-wrap gap-2">
              {([
                { id: 'dubbed', label: 'Dubbed language' },
                { id: 'bilingual', label: 'Bilingual' },
                { id: 'original', label: 'Original language' },
              ] as const).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={subtitleMode === option.id}
                  onClick={() => setSubtitleMode(option.id)}
                  className={`rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer ${
                    subtitleMode === option.id
                      ? 'border-[#D9381E] bg-[#FFF4F2] text-[#A52B18]'
                      : 'border-[#E2E5EB] bg-white text-[#5A6270] hover:bg-[#F7F8FA]'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5A6270]">Subtitle appearance</h3>
              <span className="text-[11px] text-[#7D8594]">Burned into video</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {SUBTITLE_STYLES.map((style) => (
                <button
                  key={style.id}
                  type="button"
                  aria-pressed={subtitleStyle === style.id}
                  onClick={() => setSubtitleStyle(style.id)}
                  className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                    subtitleStyle === style.id
                      ? 'border-[#D9381E] bg-[#FFF8F6] ring-1 ring-[#D9381E]/20'
                      : 'border-[#E2E5EB] bg-white hover:bg-[#F7F8FA]'
                  }`}
                >
                  <span className="block text-sm font-semibold text-[#111318]">{style.label}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-[#697180]">{style.description}</span>
                  <span className={`mt-2 inline-block rounded-md px-2.5 py-1 text-sm ${
                    style.id === 'cinematic'
                      ? 'bg-[#29231B] font-serif text-[#F8E5BA] shadow-md'
                      : style.id === 'bold'
                        ? 'bg-[#181818] font-black text-white shadow'
                        : style.id === 'minimal'
                          ? 'bg-[#3B414B] text-white'
                          : 'bg-[#222831] font-semibold text-white shadow-md'
                  }`}>Sample subtitle</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t border-[#E2E5EB] pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-[#111318]">FFmpeg · H.264 video + AAC audio</p>
              <p className="mt-1 text-xs text-[#7D8594]">Subtitles are always included in the exported video.</p>
            </div>
            <button
              type="button"
              disabled={!ffmpegAvailable || exporting || busy || exportableCount === 0}
              onClick={() => void handleExport()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#D9381E] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#BF2F17] disabled:cursor-not-allowed disabled:bg-[#DCE0E8] disabled:text-[#7D8594]"
            >
              {exporting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : lastExported ? (
                <Check className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Download className="h-4 w-4" aria-hidden="true" />
              )}
              {exporting ? 'Rendering with FFmpeg…' : lastExported ? 'Exported MP4' : 'Export MP4'}
            </button>
          </div>

          {!ffmpegAvailable && (
            <p className="text-sm text-[#8F2110]">FFmpeg is unavailable on the server. Video export is disabled until FFmpeg is available.</p>
          )}
        </div>
      </section>
    </main>
  );
}
