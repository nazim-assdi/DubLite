import type { DubSegment, SpeakerGender, SubtitleMode, VoiceName } from '../types';
import { POPULAR_LANGUAGES } from './languages';

const AUTO_MALE_VOICES: VoiceName[] = ['Puck', 'Charon', 'Fenrir'];
const AUTO_FEMALE_VOICES: VoiceName[] = ['Kore', 'Zephyr'];

/** Normalize common gender labels returned by speech-analysis models. */
export function normalizeGender(raw: unknown): SpeakerGender {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (/^(male|m|man|boy|masculine|masc)$/.test(value) || /\b(male|masculine|man|boy)\b/.test(value)) {
    return 'male';
  }
  if (/^(female|f|woman|girl|feminine|fem)$/.test(value) || /\b(female|feminine|woman|girl)\b/.test(value)) {
    return 'female';
  }
  return 'female';
}

function normalizeSpeakerKey(raw: unknown): string {
  const value = typeof raw === 'string' ? raw : '';
  const normalized = value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const numbered = normalized.match(/^(?:speaker|spk|person|voice)\s*#?\s*(\d+)$/);
  if (numbered) return `speaker ${numbered[1]}`;
  return normalized || 'speaker 1';
}

/**
 * Assign one consistent voice to each distinct speaker. Male speakers only
 * receive male voices and female speakers only receive female voices. Speaker
 * identity and gender are fixed from that speaker's first chronological line.
 */
export function assignAutoVoices(segments: DubSegment[]): DubSegment[] {
  const speakerGender = new Map<string, SpeakerGender>();
  const speakerVoice = new Map<string, VoiceName>();
  let maleIdx = 0;
  let femaleIdx = 0;

  const chronological = segments
    .map((segment, index) => ({ segment, index }))
    .sort((a, b) => a.segment.start - b.segment.start || a.index - b.index);

  for (const { segment } of chronological) {
    const speakerKey = normalizeSpeakerKey(segment.speaker);
    if (speakerVoice.has(speakerKey)) continue;

    const gender = normalizeGender(segment.gender);
    speakerGender.set(speakerKey, gender);
    if (gender === 'male') {
      speakerVoice.set(speakerKey, AUTO_MALE_VOICES[maleIdx % AUTO_MALE_VOICES.length]);
      maleIdx += 1;
    } else {
      speakerVoice.set(speakerKey, AUTO_FEMALE_VOICES[femaleIdx % AUTO_FEMALE_VOICES.length]);
      femaleIdx += 1;
    }
  }

  return segments.map((segment) => {
    const speakerKey = normalizeSpeakerKey(segment.speaker);
    const gender = speakerGender.get(speakerKey) ?? normalizeGender(segment.gender);
    return {
      ...segment,
      gender,
      voice: speakerVoice.get(speakerKey) ?? (gender === 'male' ? 'Puck' : 'Kore'),
    };
  });
}

/** Builds a stable cache key so unchanged lines never spend another TTS API call. */
export function buildSegmentCacheKey(
  text: string,
  targetLanguage: string,
  voice: VoiceName,
  style = '',
): string {
  const normalizedStyle = style.trim().replace(/\s+/g, ' ').toLowerCase();
  return `${targetLanguage.trim().toLowerCase()}|${voice}|${normalizedStyle}|${text.trim().replace(/\s+/g, ' ')}`;
}

export interface FitResult {
  playbackRate: number;
  overflowSec: number;
  status: 'exact' | 'sped_up' | 'slowed' | 'overflow';
  label: string;
}

/** Formats seconds as MM:SS.t (e.g. 01:04.2) */
export function formatTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalTenths = Math.round(safe * 10);
  const mins = Math.floor(totalTenths / 600);
  const secs = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

/** Formats seconds as HH:MM:SS,mmm for SRT or HH:MM:SS.mmm for WebVTT */
export function formatSubtitleTime(seconds: number, separator: ',' | '.' = ','): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return (
    `${String(hours).padStart(2, '0')}:` +
    `${String(minutes).padStart(2, '0')}:` +
    `${String(secs).padStart(2, '0')}${separator}` +
    `${String(ms).padStart(3, '0')}`
  );
}

/** Parses MM:SS.t or plain seconds string into non-negative seconds */
export function parseTimecode(input: string): number {
  const trimmed = input.trim();
  if (!trimmed) return 0;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Number(trimmed));
  }
  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 0;
}

/**
 * Computes a gentle playback adjustment so dubbed speech fits its slot without an artificial chipmunk effect.
 * Keeps speed changes subtle (default maximum 1.16x); very long lines remain visibly over budget instead of being forced unnaturally fast.
 */
export function computeSegmentFit(
  slotDuration: number,
  audioDuration: number | undefined,
  autoFit = true,
  maxSpeed = 1.16,
): FitResult {
  if (!audioDuration || audioDuration <= 0 || slotDuration <= 0) {
    return { playbackRate: 1, overflowSec: 0, status: 'exact', label: 'Ready' };
  }

  const ratio = audioDuration / slotDuration;
  if (!autoFit) {
    const overflow = Math.max(0, audioDuration - slotDuration);
    if (overflow > 0.15) {
      return {
        playbackRate: 1,
        overflowSec: Number(overflow.toFixed(2)),
        status: 'overflow',
        label: `+${overflow.toFixed(1)}s long`,
      };
    }
    return { playbackRate: 1, overflowSec: 0, status: 'exact', label: 'Exact fit' };
  }

  if (ratio <= 1.04 && ratio >= 0.85) {
    return { playbackRate: 1, overflowSec: 0, status: 'exact', label: 'Exact fit' };
  }

  if (ratio > 1.04) {
    const clampedRate = Math.min(maxSpeed, Math.max(1, ratio));
    const adjustedDuration = audioDuration / clampedRate;
    const overflow = Math.max(0, adjustedDuration - slotDuration);
    if (overflow > 0.15) {
      return {
        playbackRate: Number(clampedRate.toFixed(2)),
        overflowSec: Number(overflow.toFixed(2)),
        status: 'overflow',
        label: `${clampedRate.toFixed(2)}x · +${overflow.toFixed(1)}s`,
      };
    }
    return {
      playbackRate: Number(clampedRate.toFixed(2)),
      overflowSec: 0,
      status: 'sped_up',
      label: `${clampedRate.toFixed(2)}x fit`,
    };
  }

  // Slightly shorter than slot: keep natural 1.0x so speech doesn't drag
  return {
    playbackRate: 1,
    overflowSec: 0,
    status: 'slowed',
    label: `${audioDuration.toFixed(1)}s of ${slotDuration.toFixed(1)}s`,
  };
}

/** Resolves a language display name to a BCP-47 tag when known, otherwise undefined for auto-detection. */
export function resolveVoiceLanguageCode(languageName: string): string | undefined {
  const normalized = languageName.trim().toLowerCase();
  if (!normalized) return undefined;
  const match = POPULAR_LANGUAGES.find(
    (l) =>
      l.name.toLowerCase() === normalized ||
      l.nativeName.toLowerCase() === normalized ||
      l.bcp47.toLowerCase() === normalized,
  );
  return match?.bcp47;
}

/** Sanitizes raw segment arrays from API responses into sorted, bounded DubSegments. */
export function validateSegments(
  raw: unknown,
  maxDuration: number,
  defaultVoice: VoiceName = 'Kore',
): DubSegment[] {
  if (!Array.isArray(raw)) return [];
  const cap = Number.isFinite(maxDuration) && maxDuration > 0 ? maxDuration : 3600;

  const cleaned = raw
    .map((item, idx): DubSegment | null => {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      const rawStart = Number(rec.start);
      const rawEnd = Number(rec.end);
      const start = Math.max(0, Math.min(cap, Number.isFinite(rawStart) ? rawStart : idx * 3));
      const fallbackEnd = Math.min(cap, start + 3);
      const endCandidate = Number.isFinite(rawEnd) ? rawEnd : fallbackEnd;
      const end = Math.max(start + 0.3, Math.min(cap, endCandidate));
      const originalText = typeof rec.originalText === 'string' ? rec.originalText.trim() : '';
      const translatedText = typeof rec.translatedText === 'string' ? rec.translatedText.trim() : '';
      if (!originalText && !translatedText) return null;

      const gender = normalizeGender(rec.gender);
      return {
        id:
          typeof rec.id === 'string' && rec.id.trim().length > 0
            ? rec.id.trim()
            : `seg-${idx + 1}`,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        speaker:
          typeof rec.speaker === 'string' && rec.speaker.trim().length > 0
            ? rec.speaker.trim()
            : 'Speaker 1',
        gender,
        originalText,
        translatedText,
        emotion: typeof rec.emotion === 'string' ? rec.emotion.trim() : undefined,
        voice: gender === 'male' ? 'Puck' : defaultVoice,
        status: 'idle',
      };
    })
    .filter((s): s is DubSegment => s !== null);

  return assignAutoVoices(cleaned.sort((a, b) => a.start - b.start || a.end - b.end));
}

/** Exports segments as an SRT subtitle file string. */
export function formatSRT(
  segments: DubSegment[],
  mode: Exclude<SubtitleMode, 'off'> = 'dubbed',
): string {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  return sorted
    .map((seg, idx) => {
      const text = buildSubtitleLines(seg, mode);
      return `${idx + 1}\n${formatSubtitleTime(seg.start, ',')} --> ${formatSubtitleTime(seg.end, ',')}\n${text}`;
    })
    .join('\n\n')
    .concat(sorted.length > 0 ? '\n' : '');
}

/** Exports segments as a WebVTT subtitle file string. */
export function formatVTT(
  segments: DubSegment[],
  mode: Exclude<SubtitleMode, 'off'> = 'dubbed',
): string {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const body = sorted
    .map((seg) => {
      const text = buildSubtitleLines(seg, mode);
      return `${formatSubtitleTime(seg.start, '.')} --> ${formatSubtitleTime(seg.end, '.')}\n${text}`;
    })
    .join('\n\n');
  return body ? `WEBVTT\n\n${body}\n` : 'WEBVTT\n';
}

function buildSubtitleLines(seg: DubSegment, mode: Exclude<SubtitleMode, 'off'>): string {
  const orig = seg.originalText.trim();
  const dub = seg.translatedText.trim();
  if (mode === 'original') return orig || dub;
  if (mode === 'bilingual') {
    if (orig && dub && orig !== dub) return `${dub}\n${orig}`;
    return dub || orig;
  }
  return dub || orig;
}

/** Finds the active segment at a given playhead time. */
export function findActiveSegment(segments: DubSegment[], timeSec: number): DubSegment | null {
  for (const seg of segments) {
    if (timeSec >= seg.start && timeSec <= seg.end) {
      return seg;
    }
  }
  return null;
}

/** Sanitizes a filename stem for safe downloads. */
export function sanitizeFilename(name: string): string {
  const stripped = name.replace(/\.[^.]+$/, '');
  const clean = stripped
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return clean || 'dublite_export';
}

/** Encodes mono Float32 PCM samples (-1..1) into a valid 16-bit RIFF WAV ArrayBuffer. */
export function encodeWavMono16(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const bytesPerSample = 2;
  const dataLength = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // Byte rate
  view.setUint16(32, bytesPerSample, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataLength, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }
  return buffer;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

/** Generates normalized waveform peaks (0..1) from mono PCM samples. */
export function computeWaveformPeaks(samples: Float32Array, bucketCount: number): number[] {
  const count = Math.max(1, Math.floor(bucketCount));
  if (samples.length === 0) return Array(count).fill(0.08);
  const blockSize = samples.length / count;
  const peaks: number[] = [];
  let maxPeak = 0.001;

  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * blockSize);
    const end = Math.min(samples.length, Math.floor((i + 1) * blockSize));
    let peak = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(samples[j]);
      if (abs > peak) peak = abs;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  return peaks.map((p) => Math.max(0.05, Number((p / maxPeak).toFixed(3))));
}

/** Deterministic sample project so users can immediately explore the studio before uploading. */
export function buildDemoSegments(targetLanguage = 'Spanish'): DubSegment[] {
  const isFrench = targetLanguage.toLowerCase().includes('french');
  const isJapanese = targetLanguage.toLowerCase().includes('japanese');

  if (isFrench) {
    return [
      {
        id: 'demo-1',
        start: 0.2,
        end: 3.4,
        speaker: 'Speaker 1',
        gender: 'female',
        originalText: 'Welcome back to the studio. Today we are testing fast localization.',
        translatedText: 'Bienvenue au studio. Aujourd’hui, nous testons un doublage rapide.',
        emotion: 'Warm, welcoming',
        voice: 'Kore',
        status: 'ready',
        dubDuration: 3.1,
        audioSource: 'demo',
      },
      {
        id: 'demo-2',
        start: 3.8,
        end: 7.5,
        speaker: 'Speaker 1',
        gender: 'female',
        originalText: 'Drop any video or audio file and translate into over fifty languages.',
        translatedText: 'Déposez n’importe quel fichier vidéo ou audio et traduisez dans plus de cinquante langues.',
        emotion: 'Clear, informative',
        voice: 'Kore',
        status: 'ready',
        dubDuration: 4.1,
        audioSource: 'demo',
      },
      {
        id: 'demo-3',
        start: 8.0,
        end: 11.4,
        speaker: 'Speaker 2',
        gender: 'male',
        originalText: 'Every line stays timed to your waveform and exports cleanly in seconds.',
        translatedText: 'Chaque réplique reste calée sur l’onde sonore et s’exporte en quelques secondes.',
        emotion: 'Confident, upbeat',
        voice: 'Puck',
        status: 'ready',
        dubDuration: 3.2,
        audioSource: 'demo',
      },
    ];
  }

  if (isJapanese) {
    return [
      {
        id: 'demo-1',
        start: 0.2,
        end: 3.4,
        speaker: 'Speaker 1',
        gender: 'female',
        originalText: 'Welcome back to the studio. Today we are testing fast localization.',
        translatedText: 'スタジオへようこそ。今日は高速な吹き替えをテストします。',
        emotion: 'Warm, welcoming',
        voice: 'Kore',
        status: 'ready',
        dubDuration: 3.0,
        audioSource: 'demo',
      },
      {
        id: 'demo-2',
        start: 3.8,
        end: 7.5,
        speaker: 'Speaker 1',
        gender: 'female',
        originalText: 'Drop any video or audio file and translate into over fifty languages.',
        translatedText: '動画や音声ファイルをドロップするだけで、50以上の言語に翻訳できます。',
        emotion: 'Clear, informative',
        voice: 'Kore',
        status: 'ready',
        dubDuration: 3.8,
        audioSource: 'demo',
      },
      {
        id: 'demo-3',
        start: 8.0,
        end: 11.4,
        speaker: 'Speaker 2',
        gender: 'male',
        originalText: 'Every line stays timed to your waveform and exports cleanly in seconds.',
        translatedText: '各セリフは波形に合わせて同期され、数秒できれいに書き出せます。',
        emotion: 'Confident, upbeat',
        voice: 'Puck',
        status: 'ready',
        dubDuration: 3.3,
        audioSource: 'demo',
      },
    ];
  }

  return [
    {
      id: 'demo-1',
      start: 0.2,
      end: 3.4,
      speaker: 'Speaker 1',
      gender: 'female',
      originalText: 'Welcome back to the studio. Today we are testing fast localization.',
      translatedText: 'Bienvenidos de nuevo al estudio. Hoy probamos el doblaje rápido.',
      emotion: 'Warm, welcoming',
      voice: 'Kore',
      status: 'ready',
      dubDuration: 3.0,
      audioSource: 'demo',
    },
    {
      id: 'demo-2',
      start: 3.8,
      end: 7.5,
      speaker: 'Speaker 1',
      gender: 'female',
      originalText: 'Drop any video or audio file and translate into over fifty languages.',
      translatedText: 'Suelta cualquier archivo de video o audio y traduce a más de cincuenta idiomas.',
      emotion: 'Clear, informative',
      voice: 'Kore',
      status: 'ready',
      dubDuration: 4.15,
      audioSource: 'demo',
    },
    {
      id: 'demo-3',
      start: 8.0,
      end: 11.4,
      speaker: 'Speaker 2',
      gender: 'male',
      originalText: 'Every line stays timed to your waveform and exports cleanly in seconds.',
      translatedText: 'Cada línea permanece sincronizada con tu onda y se exporta en segundos.',
      emotion: 'Confident, upbeat',
      voice: 'Puck',
      status: 'ready',
      dubDuration: 3.25,
      audioSource: 'demo',
    },
    {
      id: 'demo-4',
      start: 11.8,
      end: 15.2,
      speaker: 'Speaker 1',
      gender: 'female',
      originalText: 'Click any line to adjust timing, mix the original voice, or regenerate audio.',
      translatedText: 'Haz clic en cualquier línea para ajustar el tiempo, mezclar o regenerar la voz.',
      emotion: 'Helpful, clear',
      voice: 'Kore',
      status: 'ready',
      dubDuration: 3.3,
      audioSource: 'demo',
    },
  ];
}
