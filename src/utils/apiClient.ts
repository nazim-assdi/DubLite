import type { DubSegment, DubbingMode, DubbingTone, SubtitleStyle, VoiceName } from '../types';

let activeGeminiApiKey = '';
const API = 'https://generativelanguage.googleapis.com';
const TEXT_MODELS = ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];

type Block = { type?: string; text?: string; data?: string; mime_type?: string };
type Interaction = {
  status?: string; model?: string; output_text?: string;
  output_audio?: { data?: string; mime_type?: string };
  steps?: Array<{ type?: string; content?: Block[] }>;
  error?: { message?: string }; errors?: Array<{ message?: string }>;
};

export interface TranscribeTranslateResponse { detectedLanguage: string; segments: unknown[] }
export interface TranslateSegmentsResponse { translations: Array<{ id: string; translatedText: string; emotion?: string }> }
export interface SynthesizeSegmentResponse { audioBase64: string; mimeType: string; model?: string; cached?: boolean }

export function setGeminiApiKey(key: string): void { activeGeminiApiKey = key.trim(); }

function key(): string {
  if (!activeGeminiApiKey) throw new Error('Paste your Gemini API key in the top-right corner to use AI dubbing.');
  return activeGeminiApiKey;
}
function blocks(data: Interaction): Block[] {
  return (data.steps || []).filter((s) => s.type === 'model_output').flatMap((s) => s.content || []);
}
function textOutput(data: Interaction): string {
  if (data.output_text) return data.output_text.trim();
  return blocks(data).filter((b) => b.type === 'text' && b.text).map((b) => b.text as string).join('\n').trim();
}
function parse<T>(raw: string, fallback: T): T {
  const fence = String.fromCharCode(96).repeat(3);
  const cleaned = raw.trim().replace(new RegExp('^' + fence + '(?:json)?\\s*', 'i'), '').replace(new RegExp('\\s*' + fence + '$'), '').trim();
  try { return JSON.parse(cleaned) as T; } catch { return fallback; }
}
function quota(error: unknown): boolean {
  const e = error as { status?: number };
  const message = error instanceof Error ? error.message : String(error);
  return e.status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(message);
}
async function call(model: string, body: Record<string, unknown>, version: 'v1' | 'v1beta'): Promise<Interaction> {
  let res: Response;
  try {
    res = await fetch(API + '/' + version + '/interactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key() },
      body: JSON.stringify({ model, ...body }),
    });
  } catch {
    throw new Error('Could not connect to Google Gemini. Check your internet connection or browser network restrictions.');
  }
  const data = await res.json().catch(() => ({})) as Interaction;
  if (!res.ok) {
    const error = new Error(data.error?.message || data.errors?.[0]?.message || ('Gemini request failed (' + res.status + ').')) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
  if (data.status === 'failed') throw new Error(data.error?.message || 'Gemini could not complete this request.');
  return data;
}
async function withFallback(models: string[], build: (model: string) => Record<string, unknown>, version: 'v1' | 'v1beta'): Promise<Interaction> {
  let last: unknown;
  for (let i = 0; i < models.length; i++) {
    try { return await call(models[i], build(models[i]), version); }
    catch (e) { last = e; if (!quota(e) || i === models.length - 1) throw e; }
  }
  throw last instanceof Error ? last : new Error('Gemini models are unavailable.');
}

const tone: Record<DubbingTone, string> = {
  natural: 'Use fluent, idiomatic native spoken dialogue while preserving intent, subtext, humour and relationships.',
  concise: 'Use concise natural phrasing that preserves meaning and fits the speaking window without rushing.',
  casual: 'Use relaxed native everyday speech and natural contractions; avoid textbook phrasing.',
  formal: 'Use polished clear spoken language without sounding literary or stiff.',
};

const segmentSchema = {
  type: 'object',
  properties: {
    detectedLanguage: { type: 'string' },
    segments: { type: 'array', items: { type: 'object', properties: {
      id: { type: 'string' }, start: { type: 'number' }, end: { type: 'number' },
      speaker: { type: 'string' }, gender: { type: 'string', enum: ['male', 'female'] },
      originalText: { type: 'string' }, translatedText: { type: 'string' }, emotion: { type: 'string' },
    }, required: ['start', 'end', 'speaker', 'gender', 'originalText', 'translatedText'] } },
  }, required: ['detectedLanguage', 'segments'],
};

export async function transcribeAndTranslateMedia(p: {
  audioBase64: string; mimeType: string; targetLanguage: string; sourceLanguage?: string;
  durationSec?: number; mode: DubbingMode; tone: DubbingTone;
}): Promise<TranscribeTranslateResponse> {
  const audio = p.audioBase64.trim();
  const mime = p.mimeType.split(';')[0].trim().toLowerCase();
  if (!audio) throw new Error('No audio data was extracted from this file.');
  if (audio.length > 28 * 1024 * 1024) throw new Error('Media is too large for direct Gemini upload. Try a shorter clip.');
  if (!p.targetLanguage.trim()) throw new Error('Please select a target language.');

  let transcript = '';
  if (p.mode === 'precision' && mime.startsWith('audio/')) {
    try {
      const pass = await call('gemini-3.5-transcribe', { input: [
        { type: 'audio', mime_type: mime, data: audio },
        { type: 'text', text: p.sourceLanguage ? 'Transcribe this ' + p.sourceLanguage + ' audio verbatim.' : 'Transcribe this audio verbatim in its original language.' },
      ], store: false }, 'v1beta');
      transcript = textOutput(pass);
    } catch { /* The main audio-analysis pass remains available. */ }
  }

  const prompt = [
    'Act as a professional film dubbing adapter, dialogue editor and voice director.',
    p.sourceLanguage ? 'Source language: ' + p.sourceLanguage : 'Detect the spoken source language from the audio.',
    'Target language: ' + p.targetLanguage,
    tone[p.tone],
    'Translate for actors, not subtitles. Preserve intent, humour, names, facts, relationships and subtext. Use idiomatic native phrasing and natural spoken word order.',
    'Make each segment a complete natural utterance or thought, usually 2–8 seconds. Split only at real pauses, breaths, speaker changes or clear changes of thought. Never cut a phrase or sentence in half.',
    'Timecode the actual start and end of spoken words, leaving genuine silence between turns. Preserve interruptions and overlapping speech.',
    'Keep each translation close to the original speaking duration. Prefer a concise natural adaptation over unnaturally fast delivery.',
    'Use stable speaker labels across the clip. Determine each speaker gender from the audible voice and keep it consistent.',
    'Write translatedText only in the selected target language. No alternatives, bilingual text, transliteration, speaker labels or stage directions.',
    'Give a short restrained acting cue based on the audible emotion; use neutral conversational delivery when unclear.',
    'Return every meaningful spoken word, including short replies and reactions.',
    p.durationSec ? 'Media duration is ' + p.durationSec.toFixed(2) + ' seconds. No segment may end after this time.' : 'Use accurate audio-relative timestamps.',
    transcript ? 'Reference transcript for accuracy (use the audio for voice identity and timing): ' + transcript.slice(0, 12000) : '',
  ].filter(Boolean).join('\n');

  const result = await withFallback(TEXT_MODELS, (model) => ({
    system_instruction: 'You are an expert screen-dubbing director. Return accurate dialogue adaptations and precise timestamps as JSON only.',
    input: [
      { type: mime.startsWith('video/') ? 'video' : 'audio', mime_type: mime, data: audio },
      { type: 'text', text: prompt },
    ],
    generation_config: { thinking_level: p.mode === 'precision' ? 'medium' : 'low' },
    response_format: { type: 'text', mime_type: 'application/json', schema: segmentSchema },
    store: false,
  }), 'v1');
  const parsed = parse<{ detectedLanguage?: string; segments?: unknown[] }>(textOutput(result), {});
  if (!parsed.segments || !parsed.segments.length) throw new Error('No clear spoken dialogue was detected. Try a clearer clip.');
  return { detectedLanguage: parsed.detectedLanguage || p.sourceLanguage || 'Auto-detected', segments: parsed.segments };
}

export async function retranslateSegments(p: {
  segments: DubSegment[]; targetLanguage: string; tone: DubbingTone;
}): Promise<TranslateSegmentsResponse> {
  const list = p.segments.map((s) => ({
    id: s.id, originalText: s.originalText.trim().slice(0, 1500),
    durationSec: Math.max(0.5, Number((s.end - s.start).toFixed(2))),
  })).filter((s) => s.originalText);
  if (!p.targetLanguage.trim()) throw new Error('Please select a target language.');
  if (!list.length || list.length > 250) throw new Error('Provide between 1 and 250 non-empty dialogue lines.');

  const result = await withFallback(TEXT_MODELS, () => ({
    system_instruction: 'You are an expert dubbing dialogue adapter. Return valid JSON only.',
    input: [
      'Target language: ' + p.targetLanguage, tone[p.tone],
      'Rewrite each line as natural native dialogue that preserves meaning and fits its duration. Do not add explanations, speaker labels, stage directions or alternate languages.',
      'Return one object per id with translatedText and a short emotion cue when appropriate.',
      JSON.stringify(list),
    ].join('\n\n'),
    generation_config: { thinking_level: 'low' },
    response_format: { type: 'text', mime_type: 'application/json', schema: {
      type: 'array', items: { type: 'object', properties: {
        id: { type: 'string' }, translatedText: { type: 'string' }, emotion: { type: 'string' },
      }, required: ['id', 'translatedText'] },
    } },
    store: false,
  }), 'v1');
  const translations = parse<TranslateSegmentsResponse['translations']>(textOutput(result), []);
  if (!translations.length) throw new Error('Gemini returned no translated dialogue.');
  return { translations };
}

export async function synthesizeDubSegment(p: {
  text: string; voice: VoiceName; languageCode?: string; style?: string;
}): Promise<SynthesizeSegmentResponse> {
  const spoken = p.text.trim().slice(0, 2500);
  if (!spoken) throw new Error('Dialogue text cannot be empty.');
  const voice: { voice: string; language?: string } = { voice: p.voice };
  if (p.languageCode && /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(p.languageCode)) voice.language = p.languageCode;
  const cue = (p.style || 'neutral conversational delivery').trim().replace(/\s+/g, ' ').slice(0, 90);
  const style = 'Natural cinematic dubbing; native conversational rhythm; subtle believable emotion; ' + cue;

  const result = await withFallback(TTS_MODELS, () => ({
    input: [{ type: 'user_input', content: [{
      type: 'text', text: spoken,
      annotations: [{ type: 'speech_metadata', style }],
    }] }],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [voice] },
    store: false,
  }), 'v1beta');
  const audio = result.output_audio || blocks(result).find((b) => b.type === 'audio' && b.data);
  if (!audio || !audio.data) throw new Error('Gemini TTS returned no audio. Try a shorter line.');
  return { audioBase64: audio.data, mimeType: audio.mime_type || 'audio/wav', model: result.model, cached: false };
}

export async function exportMp4ViaServer(p: {
  audioBase64: string; videoBase64?: string; videoExt?: string; srtContent?: string;
  burnSubtitles?: boolean; subtitleStyle?: SubtitleStyle; title?: string;
}): Promise<Blob> {
  const res = await fetch('/api/export-mp4', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as Record<string, unknown>;
    throw new Error(typeof data.error === 'string' ? data.error : 'MP4 export failed (' + res.status + ').');
  }
  return res.blob();
}
