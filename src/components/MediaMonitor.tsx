import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Volume2,
  Captions,
  AudioLines,
} from 'lucide-react';
import type { DubSegment, MediaKind, SubtitleMode } from '../types';
import { findActiveSegment, formatTimecode } from '../utils/dubbing';

interface MediaMonitorProps {
  mediaKind: MediaKind;
  mediaUrl: string | null;
  fileName: string;
  targetLanguage: string;
  detectedLanguage: string;
  isDemo?: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  playing: boolean;
  currentTime: number;
  duration: number;
  segments: DubSegment[];
  subtitleMode: SubtitleMode;
  onSubtitleModeChange: (mode: SubtitleMode) => void;
  originalGain: number;
  dubGain: number;
  onOriginalGainChange: (val: number) => void;
  onDubGainChange: (val: number) => void;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  peaks: number[];
}

export function MediaMonitor({
  mediaKind,
  mediaUrl,
  fileName,
  targetLanguage,
  detectedLanguage,
  isDemo,
  videoRef,
  playing,
  currentTime,
  duration,
  segments,
  subtitleMode,
  onSubtitleModeChange,
  originalGain,
  dubGain,
  onOriginalGainChange,
  onDubGainChange,
  onTogglePlay,
  onSeek,
  peaks,
}: MediaMonitorProps) {
  const activeSeg = findActiveSegment(segments, currentTime);
  const [mixPreset, setMixPreset] = useState<'dubbed' | 'voiceover' | 'original' | 'custom'>('dubbed');
  const barsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (originalGain <= 0.01 && dubGain >= 0.95) setMixPreset('dubbed');
    else if (originalGain >= 0.15 && originalGain <= 0.3 && dubGain >= 0.9) setMixPreset('voiceover');
    else if (originalGain >= 0.95 && dubGain <= 0.01) setMixPreset('original');
    else setMixPreset('custom');
  }, [originalGain, dubGain]);

  const applyPreset = (preset: 'dubbed' | 'voiceover' | 'original') => {
    if (preset === 'dubbed') {
      onOriginalGainChange(0);
      onDubGainChange(1);
    } else if (preset === 'voiceover') {
      onOriginalGainChange(0.2);
      onDubGainChange(1);
    } else {
      onOriginalGainChange(1);
      onDubGainChange(0);
    }
  };

  // Sample 28 peaks around current playhead for calm live audio stage visual
  const barCount = 28;
  const progressIdx = duration > 0 ? Math.floor((currentTime / duration) * peaks.length) : 0;
  const windowStart = Math.max(0, Math.min(peaks.length - barCount, progressIdx - Math.floor(barCount / 2)));
  const visibleBars =
    peaks.length >= barCount
      ? peaks.slice(windowStart, windowStart + barCount)
      : Array.from({ length: barCount }, (_, i) => peaks[i % Math.max(1, peaks.length)] ?? 0.25);

  const showVideo = mediaKind === 'video' && Boolean(mediaUrl);

  return (
    <section
      aria-label="Media preview monitor"
      className="bg-white border border-[#E2E5EB] rounded-2xl overflow-hidden flex flex-col"
    >
      {/* Monitor viewport */}
      <div className="relative bg-[#14171F] aspect-video w-full flex items-center justify-center overflow-hidden">
        {showVideo ? (
          <video
            ref={videoRef}
            src={mediaUrl ?? undefined}
            muted
            playsInline
            preload="auto"
            className="w-full h-full object-contain bg-[#0E1016]"
            onClick={onTogglePlay}
          />
        ) : (
          <div className="w-full h-full px-6 py-8 flex flex-col items-center justify-center text-center select-none">
            <div className="flex items-center gap-2 text-xs text-white/60 mb-5">
              <AudioLines className="w-4 h-4 text-[#D9381E]" aria-hidden="true" />
              <span className="truncate max-w-xs">{fileName}</span>
              <span aria-hidden="true">·</span>
              <span>
                {detectedLanguage} → {targetLanguage}
              </span>
            </div>

            <div ref={barsRef} className="flex items-center justify-center gap-1.5 h-24 w-full max-w-md" aria-hidden="true">
              {visibleBars.map((amp, i) => {
                const isCenter = Math.abs(i - barCount / 2) < 3;
                const heightPct = Math.max(12, Math.min(96, Math.round(amp * (playing ? 100 : 62))));
                return (
                  <span
                    key={i}
                    className={`w-1.5 rounded-full transition-transform duration-150 ${
                      isCenter && playing ? 'bg-[#D9381E]' : 'bg-white/35'
                    }`}
                    style={{
                      height: `${heightPct}%`,
                      opacity: playing ? (isCenter ? 1 : 0.65) : 0.45,
                    }}
                  />
                );
              })}
            </div>

            {isDemo && (
              <p className="mt-4 text-xs text-white/45">
                Sample audio preview · Drop any video or audio file to dub real speech
              </p>
            )}
          </div>
        )}

        {/* Live Subtitle Overlay with measured scrim */}
        {subtitleMode !== 'off' && activeSeg && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 px-5 pb-4 pt-12 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex flex-col items-center text-center">
            {(subtitleMode === 'dubbed' || subtitleMode === 'bilingual') && (
              <p className="text-white text-sm sm:text-base font-medium leading-snug max-w-[90%] drop-shadow">
                {activeSeg.translatedText || activeSeg.originalText}
              </p>
            )}
            {subtitleMode === 'original' && (
              <p className="text-white text-sm sm:text-base font-medium leading-snug max-w-[90%] drop-shadow">
                {activeSeg.originalText}
              </p>
            )}
            {subtitleMode === 'bilingual' &&
              activeSeg.originalText &&
              activeSeg.originalText !== activeSeg.translatedText && (
                <p className="mt-1 text-white/75 text-xs sm:text-sm leading-snug max-w-[85%]">
                  {activeSeg.originalText}
                </p>
              )}
          </div>
        )}
      </div>

      {/* Transport + Mix Controls */}
      <div className="p-4 flex flex-col gap-3.5 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Playback buttons */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSeek(Math.max(0, currentTime - 5))}
              aria-label="Skip back 5 seconds"
              className="p-2 text-[#5A6270] hover:text-[#111318] hover:bg-[#EEF0F4] rounded-lg transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={playing ? 'Pause playback' : 'Play preview'}
              className="w-10 h-10 flex items-center justify-center bg-[#111318] text-white rounded-full hover:bg-[#252A34] transition-colors cursor-pointer shrink-0"
            >
              {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
            </button>

            <button
              type="button"
              onClick={() => onSeek(Math.min(duration, currentTime + 5))}
              aria-label="Skip forward 5 seconds"
              className="p-2 text-[#5A6270] hover:text-[#111318] hover:bg-[#EEF0F4] rounded-lg transition-colors cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
            </button>

            <span className="ml-2 font-mono text-xs sm:text-sm tabular-nums text-[#111318] whitespace-nowrap">
              {formatTimecode(currentTime)}{' '}
              <span className="text-[#7D8594]">/ {formatTimecode(duration)}</span>
            </span>
          </div>

          {/* Caption selector */}
          <div className="flex items-center gap-2">
            <Captions className="w-4 h-4 text-[#5A6270] shrink-0" aria-hidden="true" />
            <div className="flex items-center gap-0.5 p-0.5 bg-[#EEF0F4] rounded-lg">
              {(['dubbed', 'bilingual', 'original', 'off'] as SubtitleMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={subtitleMode === m}
                  onClick={() => onSubtitleModeChange(m)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    subtitleMode === m
                      ? 'bg-white text-[#111318] shadow-xs'
                      : 'text-[#5A6270] hover:text-[#111318]'
                  }`}
                >
                  {m === 'off' ? 'Off' : m}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Audio Mix Bar */}
        <div className="pt-3 border-t border-[#E2E5EB] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-[#5A6270] shrink-0" aria-hidden="true" />
            <div className="flex items-center gap-1 p-0.5 bg-[#EEF0F4] rounded-lg">
              {(
                [
                  { id: 'dubbed', label: 'Dub Only' },
                  { id: 'voiceover', label: 'Voice-Over' },
                  { id: 'original', label: 'Original' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={mixPreset === preset.id}
                  onClick={() => applyPreset(preset.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mixPreset === preset.id
                      ? 'bg-white text-[#111318] shadow-xs'
                      : 'text-[#5A6270] hover:text-[#111318]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-[#5A6270]">
            <label className="flex items-center gap-2 whitespace-nowrap">
              <span>Original</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={originalGain}
                onChange={(e) => onOriginalGainChange(Number(e.target.value))}
                aria-label="Original audio volume"
                className="studio-range w-20"
              />
              <span className="font-mono tabular-nums w-8 text-right text-[#111318]">
                {Math.round(originalGain * 100)}%
              </span>
            </label>
            <label className="flex items-center gap-2 whitespace-nowrap">
              <span>Dubbed</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={dubGain}
                onChange={(e) => onDubGainChange(Number(e.target.value))}
                aria-label="Dubbed audio volume"
                className="studio-range w-20"
              />
              <span className="font-mono tabular-nums w-8 text-right text-[#111318]">
                {Math.round(dubGain * 100)}%
              </span>
            </label>
          </div>
        </div>
      </div>
    </section>
  );
}
