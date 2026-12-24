import { useState } from 'react';
import {
  Download,
  FileAudio,
  FileVideo,
  FileText,
  FileCode2,
  Loader2,
  Check,
  Film,
  Copy,
} from 'lucide-react';
import type { DubSegment, ProjectInfo, SubtitleMode } from '../types';
import { formatSRT, formatVTT, sanitizeFilename, formatTimecode } from '../utils/dubbing';
import { triggerDownload } from '../utils/audioMedia';
import { buildHyperFramesHtml, type HyperFramesAspect } from '../utils/hyperframes';

interface ExportViewProps {
  project: ProjectInfo;
  segments: DubSegment[];
  originalGain: number;
  dubGain: number;
  autoFit: boolean;
  exportableCount: number;
  onGenerateAiAudio: () => Promise<void>;
  onExportAudio: () => Promise<void>;
  onExportMp4: (options: { burnSubtitles: boolean; subtitleMode: Exclude<SubtitleMode, 'off'> }) => Promise<void>;
  onExportVideo: () => Promise<void>;
  canExportVideo: boolean;
  ffmpegAvailable: boolean;
  exportingVideo: boolean;
  exportVideoProgress: number;
  busy?: boolean;
}

export function ExportView({
  project,
  segments,
  originalGain,
  dubGain,
  autoFit,
  exportableCount,
  onGenerateAiAudio,
  onExportAudio,
  onExportMp4,
  onExportVideo,
  canExportVideo,
  ffmpegAvailable,
  exportingVideo,
  exportVideoProgress,
  busy,
}: ExportViewProps) {
  const [subMode, setSubMode] = useState<Exclude<SubtitleMode, 'off'>>('dubbed');
  const [burnSubs, setBurnSubs] = useState(true);
  const [hfAspect, setHfAspect] = useState<HyperFramesAspect>('16:9');
  const [hfSubMode, setHfSubMode] = useState<SubtitleMode>('dubbed');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [audioBusy, setAudioBusy] = useState(false);
  const [mp4Busy, setMp4Busy] = useState(false);
  const [lastExported, setLastExported] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stem = `${sanitizeFilename(project.fileName)}_${sanitizeFilename(project.targetLanguage)}`;
  const hfRenderCmd = `npx hyperframes render ${stem}_hyperframes.html --format mp4 --output ${stem}.mp4`;

  const handleAudioExport = async () => {
    setError(null);
    setAudioBusy(true);
    try {
      await onExportAudio();
      setLastExported('audio');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audio export failed.');
    } finally {
      setAudioBusy(false);
    }
  };

  const handleMp4Export = async () => {
    setError(null);
    setMp4Busy(true);
    try {
      await onExportMp4({ burnSubtitles: burnSubs, subtitleMode: subMode });
      setLastExported('mp4');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MP4 export failed.');
    } finally {
      setMp4Busy(false);
    }
  };

  const handleVideoExport = async () => {
    setError(null);
    try {
      await onExportVideo();
      setLastExported('video');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Video export failed.');
    }
  };

  const handleHyperFramesExport = () => {
    setError(null);
    const html = buildHyperFramesHtml({
      projectTitle: project.fileName,
      targetLanguage: project.targetLanguage,
      duration: project.duration,
      aspectRatio: hfAspect,
      subtitleMode: hfSubMode,
      videoFileName: project.mediaKind === 'video' ? project.fileName : undefined,
      audioFileName: `${stem}_dubbed.wav`,
      segments,
    });
    triggerDownload(
      new Blob([html], { type: 'text/html;charset=utf-8' }),
      `${stem}_hyperframes.html`,
    );
    setLastExported('hyperframes');
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(hfRenderCmd);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handleSubtitleExport = (format: 'srt' | 'vtt') => {
    const content = format === 'srt' ? formatSRT(segments, subMode) : formatVTT(segments, subMode);
    const mime = format === 'srt' ? 'application/x-subrip;charset=utf-8' : 'text/vtt;charset=utf-8';
    triggerDownload(new Blob([content], { type: mime }), `${stem}_${subMode}.${format}`);
    setLastExported(format);
  };

  const handleJsonExport = () => {
    const payload = {
      project: {
        fileName: project.fileName,
        detectedLanguage: project.detectedLanguage,
        targetLanguage: project.targetLanguage,
        duration: project.duration,
        audioMode: project.audioMode ?? 'system',
        autoVoices: true,
        tone: project.tone,
      },
      segments: segments.map((s) => ({
        id: s.id,
        start: s.start,
        end: s.end,
        speaker: s.speaker,
        gender: s.gender ?? 'female',
        originalText: s.originalText,
        translatedText: s.translatedText,
        voice: s.voice,
      })),
    };
    triggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `${stem}_script.json`,
    );
    setLastExported('json');
  };

  return (
    <main className="max-w-4xl mx-auto px-5 sm:px-8 py-8 sm:py-10">
      <div className="mb-8">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#111318]">
          Export Dubbed Project
        </h1>
        <p className="mt-1 text-sm text-[#5A6270] font-mono tabular-nums">
          {project.fileName} · {project.detectedLanguage} → {project.targetLanguage} · {formatTimecode(project.duration)} · {exportableCount}/{segments.length} exportable audio
        </p>
      </div>

      {exportableCount === 0 && segments.length > 0 && (
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 bg-[#FFF9F2] border border-[#F0D5B2] rounded-xl text-sm text-[#6E440C]">
          <span>
            Previewing with free System speech (0 API calls). To download WAV, MP4, or WebM audio, generate cached AI Lite tracks first.
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onGenerateAiAudio()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#D9381E] rounded-lg hover:bg-[#BF2F17] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            <span>Generate AI Audio</span>
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="mb-6 px-4 py-3 bg-[#FFF4F2] border border-[#F5C2B8] rounded-xl text-sm text-[#8F2110]">
          {error}
        </div>
      )}

      <div className="bg-white border border-[#E2E5EB] rounded-2xl divide-y divide-[#E2E5EB]">
        {/* Fast Server-Side MP4 Video Export (FFmpeg) */}
        <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-[#FFF4F2] border border-[#F5C2B8] flex items-center justify-center shrink-0">
              <FileVideo className="w-5 h-5 text-[#D9381E]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#111318]">
                Dubbed Video (.mp4)
              </h2>
              <p className="mt-0.5 text-sm text-[#5A6270]">
                {canExportVideo
                  ? 'Fast server-side FFmpeg render combining your video with the mixed dubbed audio track.'
                  : 'Renders a 1280×720 waveform video stage paired with your dubbed audio track.'}
              </p>
              <label className="mt-2.5 inline-flex items-center gap-2 text-xs text-[#5A6270] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={burnSubs}
                  onChange={(e) => setBurnSubs(e.target.checked)}
                  className="accent-[#D9381E] w-3.5 h-3.5 cursor-pointer"
                />
                <span>Burn {subMode} subtitles into video</span>
              </label>
            </div>
          </div>
          <button
            type="button"
            disabled={!ffmpegAvailable || mp4Busy || exportableCount === 0}
            onClick={handleMp4Export}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#D9381E] rounded-lg hover:bg-[#BF2F17] disabled:bg-[#DCE0E8] disabled:text-[#7D8594] disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[42px]"
          >
            {mp4Busy ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : lastExported === 'mp4' ? (
              <Check className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Download className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{mp4Busy ? 'Rendering…' : 'Export MP4'}</span>
          </button>
        </div>

        {/* HyperFrames Composition Export */}
        <div className="p-6 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-lg bg-[#F7F8FA] border border-[#E2E5EB] flex items-center justify-center shrink-0">
                <Film className="w-5 h-5 text-[#111318]" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[#111318]">
                  HyperFrames Composition (.html)
                </h2>
                <p className="mt-0.5 text-sm text-[#5A6270]">
                  Deterministic HTML/GSAP timeline synced to your dubbed audio for custom rendering to MP4, MOV, WebM, or GIF.
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#EEF0F4] rounded-lg">
                    {(['16:9', '9:16', '1:1'] as HyperFramesAspect[]).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        aria-pressed={hfAspect === ratio}
                        onClick={() => setHfAspect(ratio)}
                        className={`px-2.5 py-1 text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
                          hfAspect === ratio ? 'bg-white text-[#111318] shadow-xs' : 'text-[#5A6270] hover:text-[#111318]'
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                  <select
                    aria-label="HyperFrames subtitle style"
                    value={hfSubMode}
                    onChange={(e) => setHfSubMode(e.target.value as SubtitleMode)}
                    className="text-xs bg-white border border-[#E2E5EB] rounded-lg px-2.5 py-1.5 text-[#111318] focus:outline-none cursor-pointer"
                  >
                    <option value="dubbed">Dubbed captions</option>
                    <option value="bilingual">Bilingual captions</option>
                    <option value="original">Original captions</option>
                    <option value="off">No captions</option>
                  </select>
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={segments.length === 0}
              onClick={handleHyperFramesExport}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-[#111318] bg-white border border-[#E2E5EB] rounded-lg hover:bg-[#EEF0F4] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[42px]"
            >
              {lastExported === 'hyperframes' ? (
                <Check className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4" aria-hidden="true" />
              )}
              <span>Download HTML</span>
            </button>
          </div>

          <div className="sm:ml-[54px] flex items-center justify-between gap-2 px-3 py-2 bg-[#F7F8FA] border border-[#E2E5EB] rounded-lg">
            <code className="font-mono text-[11px] text-[#5A6270] truncate">{hfRenderCmd}</code>
            <button
              type="button"
              onClick={handleCopyCommand}
              aria-label="Copy HyperFrames render command"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#111318] hover:bg-[#E2E5EB] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCmd ? <Check className="w-3 h-3 text-[#15803D]" /> : <Copy className="w-3 h-3" />}
              <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>

        {/* Dubbed WAV Audio */}
        <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-[#F7F8FA] border border-[#E2E5EB] flex items-center justify-center shrink-0">
              <FileAudio className="w-5 h-5 text-[#111318]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#111318]">Dubbed Audio (.wav)</h2>
              <p className="mt-0.5 text-sm text-[#5A6270]">
                24 kHz mono WAV · Original {Math.round(originalGain * 100)}% / Dubbed {Math.round(dubGain * 100)}% · Auto-fit {autoFit ? 'on' : 'off'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={audioBusy || exportableCount === 0}
            onClick={handleAudioExport}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-[#111318] bg-white border border-[#E2E5EB] rounded-lg hover:bg-[#EEF0F4] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[42px]"
          >
            {audioBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : lastExported === 'audio' ? (
              <Check className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
            ) : (
              <Download className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{audioBusy ? 'Rendering…' : 'Download WAV'}</span>
          </button>
        </div>

        {/* Browser WebM Fallback */}
        {canExportVideo && (
          <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-lg bg-[#F7F8FA] border border-[#E2E5EB] flex items-center justify-center shrink-0">
                <FileVideo className="w-5 h-5 text-[#111318]" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[#111318]">Browser Video (.webm)</h2>
                <p className="mt-0.5 text-sm text-[#5A6270]">
                  Client-side fallback for very large videos without uploading frames to the server.
                </p>
                {exportingVideo && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <div className="h-1.5 w-48 bg-[#EEF0F4] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#D9381E] transition-all duration-150"
                        style={{ width: `${Math.round(exportVideoProgress * 100)}%` }}
                      />
                    </div>
                    <span className="text-xs font-mono tabular-nums text-[#5A6270]">
                      {Math.round(exportVideoProgress * 100)}%
                    </span>
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              disabled={exportingVideo || exportableCount === 0}
              onClick={handleVideoExport}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-[#111318] bg-white border border-[#E2E5EB] rounded-lg hover:bg-[#EEF0F4] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[42px]"
            >
              {exportingVideo ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{exportingVideo ? 'Muxing…' : 'Export WebM'}</span>
            </button>
          </div>
        )}

        {/* Subtitles */}
        <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-[#F7F8FA] border border-[#E2E5EB] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5 text-[#111318]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#111318]">Subtitles (.srt / .vtt)</h2>
              <div className="mt-2 inline-flex items-center gap-0.5 p-0.5 bg-[#EEF0F4] rounded-lg">
                {(['dubbed', 'bilingual', 'original'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={subMode === m}
                    onClick={() => setSubMode(m)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                      subMode === m ? 'bg-white text-[#111318] shadow-xs' : 'text-[#5A6270] hover:text-[#111318]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={segments.length === 0}
              onClick={() => handleSubtitleExport('srt')}
              className="px-4 py-2 text-sm font-medium text-[#111318] bg-white border border-[#E2E5EB] rounded-lg hover:bg-[#EEF0F4] disabled:opacity-45 transition-colors whitespace-nowrap cursor-pointer min-h-[40px]"
            >
              Download SRT
            </button>
            <button
              type="button"
              disabled={segments.length === 0}
              onClick={() => handleSubtitleExport('vtt')}
              className="px-4 py-2 text-sm font-medium text-[#111318] bg-white border border-[#E2E5EB] rounded-lg hover:bg-[#EEF0F4] disabled:opacity-45 transition-colors whitespace-nowrap cursor-pointer min-h-[40px]"
            >
              Download VTT
            </button>
          </div>
        </div>

        {/* Script JSON */}
        <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-lg bg-[#F7F8FA] border border-[#E2E5EB] flex items-center justify-center shrink-0">
              <FileCode2 className="w-5 h-5 text-[#111318]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[#111318]">Project Script (.json)</h2>
              <p className="mt-0.5 text-sm text-[#5A6270]">
                Timestamps, speaker labels, source lines, and translated dialogue.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={segments.length === 0}
            onClick={handleJsonExport}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-[#111318] bg-white border border-[#E2E5EB] rounded-lg hover:bg-[#EEF0F4] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Download JSON</span>
          </button>
        </div>
      </div>
    </main>
  );
}
