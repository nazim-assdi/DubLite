import type { DubSegment, DubbingMode, DubbingTone, SubtitleStyle, VoiceName } from '../types';

let activeGeminiApiKey = '';

export function setGeminiApiKey(apiKey: string): void {
  activeGeminiApiKey = apiKey.trim();
}

export interface TranscribeTranslateResponse {
  detectedLanguage: string;
  segments: unknown[];
}

export interface TranslateSegmentsResponse {
  translations: Array<{ id: string; translatedText: string; emotion?: string }>;
}

export interface SynthesizeSegmentResponse {
  audioBase64: string;
  mimeType: string;
  model?: string;
  cached?: boolean;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(activeGeminiApiKey ? { 'x-gemini-api-key': activeGeminiApiKey } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export async function transcribeAndTranslateMedia(params: {
  audioBase64: string;
  mimeType: string;
  targetLanguage: string;
  sourceLanguage?: string;
  durationSec?: number;
  mode: DubbingMode;
  tone: DubbingTone;
}): Promise<TranscribeTranslateResponse> {
  return postJson<TranscribeTranslateResponse>('/api/transcribe-and-translate', params);
}

export async function retranslateSegments(params: {
  segments: DubSegment[];
  targetLanguage: string;
  tone: DubbingTone;
}): Promise<TranslateSegmentsResponse> {
  return postJson<TranslateSegmentsResponse>('/api/translate-segments', {
    targetLanguage: params.targetLanguage,
    tone: params.tone,
    segments: params.segments.map((seg) => ({
      id: seg.id,
      originalText: seg.originalText,
      durationSec: Math.max(0.5, seg.end - seg.start),
    })),
  });
}

export async function synthesizeDubSegment(params: {
  text: string;
  voice: VoiceName;
  languageCode?: string;
  style?: string;
}): Promise<SynthesizeSegmentResponse> {
  return postJson<SynthesizeSegmentResponse>('/api/synthesize-segment', params);
}

export async function exportMp4ViaServer(params: {
  audioBase64: string;
  videoBase64?: string;
  videoExt?: string;
  srtContent?: string;
  burnSubtitles?: boolean;
  subtitleStyle?: SubtitleStyle;
  title?: string;
}): Promise<Blob> {
  const res = await fetch('/api/export-mp4', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const msg = typeof data.error === 'string' ? data.error : `MP4 export failed (${res.status})`;
    throw new Error(msg);
  }
  return res.blob();
}
