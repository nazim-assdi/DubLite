import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv']);
let ffmpegAvailable = false;
execFileAsync('ffmpeg', ['-version'], { timeout: 4000 })
  .then(() => {
    ffmpegAvailable = true;
  })
  .catch(() => {
    ffmpegAvailable = false;
  });

const PORT = Number(process.env.PORT) || 3000;

// Models are tried in order only when Gemini reports a quota/rate-limit error.
const TEXT_MODEL_FALLBACKS = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
];
const TTS_MODEL_FALLBACKS = [
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
];

function getGeminiApiKey(req: Request): string {
  const requestKey = req.get('x-gemini-api-key')?.trim();
  return requestKey || process.env.GEMINI_API_KEY?.trim() || '';
}

function createTextClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'DubLite' } },
  });
}

function createAudioClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'DubLite' } },
  });
}

const ALLOWED_MEDIA_MIMES = new Set([
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/mp3',
  'audio/mpeg',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/flac',
  'audio/aac',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);
const ALLOWED_TONES = new Set(['natural', 'formal', 'casual', 'concise']);
const MAX_BASE64_BYTES = 28 * 1024 * 1024;

const TONE_INSTRUCTIONS: Record<string, string> = {
  natural: 'Write fluent, idiomatic spoken dialogue that preserves the speaker’s intent, subtext, emotion, and natural rhythm.',
  concise: 'Use the shortest natural phrasing that preserves every important meaning and fits the original speaking window without sounding rushed.',
  casual: 'Use relaxed, native everyday speech and natural contractions where appropriate; avoid stiff or textbook phrasing.',
  formal: 'Use clear, polished spoken language suitable for a professional scene; avoid unnecessarily literary or robotic wording.',
};

const SUBTITLE_FORCE_STYLES: Record<string, string> = {
  modern: 'FontName=Arial,FontSize=23,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00141414,BorderStyle=1,Outline=2,Shadow=2,MarginV=42,Alignment=2',
  cinematic: 'FontName=Georgia,FontSize=23,Bold=0,PrimaryColour=&H0000DFFF,OutlineColour=&H00111111,BorderStyle=1,Outline=2,Shadow=3,MarginV=50,Alignment=2',
  bold: 'FontName=Arial,FontSize=27,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00101010,BackColour=&H99000000,BorderStyle=3,Outline=1,Shadow=1,MarginV=48,Alignment=2',
  minimal: 'FontName=Arial,FontSize=20,Bold=0,PrimaryColour=&H00FFFFFF,OutlineColour=&H00202020,BorderStyle=1,Outline=1,Shadow=1,MarginV=34,Alignment=2',
};

function normalizeMime(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'audio/m4a' || base === 'audio/x-m4a') return 'audio/mp4';
  if (base === 'audio/wave' || base === 'audio/x-wav') return 'audio/wav';
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base;
}

function safeJsonParse<T>(text: string | undefined, fallback: T): T {
  if (!text) return fallback;
  const trimmed = text.trim();
  const cleaned = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}

function handleApiError(res: Response, err: unknown, context: string, apiKey: string): void {
  const message = err instanceof Error ? err.message : String(err);
  const statusMatch =
    (err as { status?: number })?.status ||
    (message.includes('403') || message.includes('PERMISSION_DENIED') ? 403 : 0) ||
    (message.includes('429') || message.includes('RESOURCE_EXHAUSTED') ? 429 : 0) ||
    (message.includes('API_KEY_INVALID') || message.includes('400') ? 400 : 0);

  if (!apiKey) {
    res.status(503).json({
      error: 'Gemini API key is not configured. Please check your key in Settings > Secrets.',
    });
    return;
  }

  if (statusMatch === 403 || message.includes('API_KEY_INVALID')) {
    res.status(403).json({
      error: 'Unable to authenticate with Gemini. Please verify your API key in Settings > Secrets.',
    });
    return;
  }

  if (statusMatch === 429) {
    res.status(429).json({
      error: 'AI quota reached for now. Switch to System (Free) for instant dubbing with zero API calls, or wait a moment and retry.',
    });
    return;
  }

  console.error(`[DubLite API Error] ${context}:`, message);
  res.status(502).json({
    error: `${context} failed: ${message.slice(0, 220)}`,
  });
}

async function withRetry<T>(fn: () => Promise<T>, retries = 1): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable = msg.includes('503') || msg.includes('500') || msg.includes('ECONNRESET') || msg.includes('timeout');
      if (!retryable || attempt === retries) break;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function isQuotaOrRateLimitError(err: unknown): boolean {
  const record = (err && typeof err === 'object') ? err as Record<string, unknown> : {};
  const status = Number(record.status ?? record.statusCode ?? record.code);
  const message = err instanceof Error ? err.message : String(err);
  return status === 429 || /RESOURCE_EXHAUSTED|quota.{0,30}(exceed|exhaust)|rate.?limit|too many requests/i.test(message);
}

async function withModelFallback<T>(
  models: string[],
  run: (model: string) => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  for (let index = 0; index < models.length; index++) {
    const model = models[index];
    try {
      return await run(model);
    } catch (err) {
      lastError = err;
      if (!isQuotaOrRateLimitError(err) || index === models.length - 1) {
        throw err;
      }
      console.warn(`[DubLite] ${model} quota/rate limit reached; switching to ${models[index + 1]}.`);
    }
  }
  throw lastError;
}

const app = express();
app.disable('x-powered-by');
app.use('/api/export-mp4', express.json({ limit: '80mb' }));
app.use(express.json({ limit: '30mb' }));

// Health check (never exposes secrets)
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    ffmpegAvailable,
  });
});

// POST /api/transcribe-and-translate
// Accepts downsampled audio (or small raw video/audio) and returns timestamped original + translated segments.
app.post('/api/transcribe-and-translate', async (req: Request, res: Response) => {
  const apiKey = getGeminiApiKey(req);
  try {
    if (!apiKey) {
      res.status(503).json({ error: 'Enter your Gemini API key to use AI dubbing.' });
      return;
    }
    const ai = createTextClient(apiKey);
    const audioAi = createAudioClient(apiKey);
    const body = req.body as Record<string, unknown>;
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : 'audio/wav';
    const targetLanguage = typeof body.targetLanguage === 'string' ? body.targetLanguage.trim().slice(0, 80) : '';
    const sourceLanguage = typeof body.sourceLanguage === 'string' ? body.sourceLanguage.trim().slice(0, 80) : '';
    const mode = body.mode === 'precision' ? 'precision' : 'fast';
    const toneRaw = typeof body.tone === 'string' ? body.tone.trim().toLowerCase() : 'natural';
    const tone = ALLOWED_TONES.has(toneRaw) ? toneRaw : 'natural';
    const durationSec = typeof body.durationSec === 'number' && Number.isFinite(body.durationSec) && body.durationSec > 0
      ? Math.min(3600, body.durationSec)
      : undefined;

    if (!audioBase64) {
      res.status(400).json({ error: 'Missing media audio data.' });
      return;
    }
    if (audioBase64.length > MAX_BASE64_BYTES) {
      res.status(413).json({ error: 'File payload is too large. Please try a shorter clip (under ~12 minutes).' });
      return;
    }
    if (!targetLanguage) {
      res.status(400).json({ error: 'Please select or enter a target language.' });
      return;
    }

    const baseMime = rawMime.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_MEDIA_MIMES.has(baseMime)) {
      res.status(400).json({ error: `Unsupported media format: ${baseMime || 'unknown'}.` });
      return;
    }

    const normalizedMime = normalizeMime(baseMime);
    const inputMediaType: 'audio' | 'video' = normalizedMime.startsWith('video/') ? 'video' : 'audio';

    // Precision mode: pass 1 gets verbatim transcript from dedicated gemini-3.5-transcribe model
    let verbatimTranscript = '';
    if (mode === 'precision' && inputMediaType === 'audio') {
      try {
        const transcriptInteraction = await withRetry(() =>
          audioAi.interactions.create({
            model: 'gemini-3.5-transcribe',
            input: [
              {
                type: 'audio',
                mime_type: normalizedMime,
                data: audioBase64,
              },
              {
                type: 'text',
                text: sourceLanguage
                  ? `Transcribe this ${sourceLanguage} audio verbatim, including natural punctuation.`
                  : 'Transcribe this audio verbatim in its original language, including natural punctuation.',
              },
            ],
            store: false,
          }),
        );
        verbatimTranscript = (transcriptInteraction.output_text ?? '').trim();
      } catch (transcribeErr) {
        console.warn('[DubLite] Precision transcribe pass skipped, falling back to direct multimodal pass:',
          transcribeErr instanceof Error ? transcribeErr.message : String(transcribeErr));
      }
    }

    const toneNote = TONE_INSTRUCTIONS[tone];
    const durationHint = durationSec
      ? `Total media duration is ${durationSec.toFixed(2)} seconds. Keep every segment end <= ${durationSec.toFixed(2)}.`
      : 'Align start and end timestamps precisely to the spoken audio.';

    const promptParts = [
      `Analyze the spoken dialogue in this ${inputMediaType} and create accurate, dub-ready timed segments.`,
      sourceLanguage ? `Source language hint: ${sourceLanguage}.` : 'Detect the spoken source language accurately.',
      `Target dubbing language: ${targetLanguage}.`,
      toneNote,
      durationHint,
      'Translate for the ear, not the page: use idiomatic target-language word order, natural spoken phrasing, and punctuation that guides real speech. Do not translate word-for-word or sound like subtitles being read aloud.',
      'Preserve the speaker’s meaning, intent, humour, relationships, names, facts, and subtext. Use contractions or everyday expressions only where native speakers would naturally use them; do not invent information or unnecessary filler.',
      'Break speech at genuine pauses, breaths, and speaker turns into complete, playable thought units (typically 1.5 to 6 seconds). Do not split a phrase mechanically just to hit a duration.',
      'Detect distinct speakers from the audio and use stable labels such as Speaker 1, Speaker 2, and Speaker 3. Reuse the same label for the same person in every segment.',
      'Assign each speaker one consistent vocal gender, male or female, based on the audible voice. Never switch a speaker identity or gender between segments.',
      `Every translatedText must be written only in the single requested target language: ${targetLanguage}. Never return two or three language alternatives, bilingual mixtures, transliterations, language labels, or explanations.`,
      'For each segment, give a brief, specific voice-acting cue grounded in the audible performance (for example: quietly worried, dryly amused, breathless urgency, restrained anger). Describe vocal delivery rather than merely the topic; use neutral conversational delivery when emotion is unclear.',
      'Keep the translated line close to the original spoken duration at a natural pace. Prefer a concise idiomatic rewrite over fast or unnaturally compressed speech; preserve important details.',
    ];
    if (verbatimTranscript) {
      promptParts.push(`Reference verbatim transcript (use for accuracy, then time-align to the audio):\n"""\n${verbatimTranscript.slice(0, 12000)}\n"""`);
    }

    const interaction = await withModelFallback(TEXT_MODEL_FALLBACKS, (model) =>
      withRetry(() =>
        ai.interactions.create({
        model,
        system_instruction:
          'You are an expert film and broadcast dubbing director. Produce accurate transcripts, natural translations, and precise timecodes in valid JSON only.',
        input: [
          {
            type: inputMediaType,
            mime_type: normalizedMime,
            data: audioBase64,
          },
          {
            type: 'text',
            text: promptParts.join('\n'),
          },
        ],
        generation_config: {
          thinking_level: mode === 'precision' ? 'medium' : 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              detectedLanguage: {
                type: 'string',
                description: 'Detected source language display name (e.g. English, Spanish, Arabic).',
              },
              segments: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    start: { type: 'number', description: 'Segment start time in seconds.' },
                    end: { type: 'number', description: 'Segment end time in seconds.' },
                    speaker: { type: 'string' },
                    gender: {
                      type: 'string',
                      enum: ['male', 'female'],
                      description: 'Detected speaker vocal gender for automatic voice matching.',
                    },
                    originalText: { type: 'string' },
                    translatedText: { type: 'string' },
                    emotion: {
                      type: 'string',
                      description: 'Short, specific voice-acting direction for this line, grounded in the audible delivery; neutral conversational if unclear. This is metadata, never spoken text.',
                    },
                  },
                  required: ['start', 'end', 'speaker', 'gender', 'originalText', 'translatedText'],
                },
              },
            },
            required: ['detectedLanguage', 'segments'],
          },
        },
        store: false,
        }),
      ),
    );

    const parsed = safeJsonParse<{
      detectedLanguage?: string;
      segments?: unknown[];
    }>(interaction.output_text, {});

    if (!Array.isArray(parsed.segments) || parsed.segments.length === 0) {
      res.status(422).json({
        error: 'No clear spoken dialogue was detected in this clip. Try a file with speech or adjust the audio level.',
      });
      return;
    }

    res.json({
      detectedLanguage: typeof parsed.detectedLanguage === 'string' && parsed.detectedLanguage.trim()
        ? parsed.detectedLanguage.trim()
        : (sourceLanguage || 'Auto-detected'),
      segments: parsed.segments,
    });
  } catch (err) {
    handleApiError(res, err, 'Transcription & translation', apiKey);
  }
});

// POST /api/translate-segments
// Fast re-translation when switching target language, tone, or editing original lines.
app.post('/api/translate-segments', async (req: Request, res: Response) => {
  const apiKey = getGeminiApiKey(req);
  try {
    if (!apiKey) {
      res.status(503).json({ error: 'Enter your Gemini API key to use AI translation.' });
      return;
    }
    const ai = createTextClient(apiKey);
    const body = req.body as Record<string, unknown>;
    const targetLanguage = typeof body.targetLanguage === 'string' ? body.targetLanguage.trim().slice(0, 80) : '';
    const toneRaw = typeof body.tone === 'string' ? body.tone.trim().toLowerCase() : 'natural';
    const tone = ALLOWED_TONES.has(toneRaw) ? toneRaw : 'natural';
    const segments = Array.isArray(body.segments) ? body.segments : [];

    if (!targetLanguage) {
      res.status(400).json({ error: 'Please select or enter a target language.' });
      return;
    }
    if (segments.length === 0 || segments.length > 250) {
      res.status(400).json({ error: 'Provide between 1 and 250 segments to translate.' });
      return;
    }

    const sanitized = segments
      .map((item, idx) => {
        if (!item || typeof item !== 'object') return null;
        const rec = item as Record<string, unknown>;
        const id = typeof rec.id === 'string' ? rec.id.slice(0, 64) : `seg-${idx + 1}`;
        const originalText = typeof rec.originalText === 'string' ? rec.originalText.trim().slice(0, 1500) : '';
        const durationSec = typeof rec.durationSec === 'number' && Number.isFinite(rec.durationSec)
          ? Math.max(0.5, Number(rec.durationSec.toFixed(2)))
          : 3;
        if (!originalText) return null;
        return { id, originalText, durationSec };
      })
      .filter((s): s is { id: string; originalText: string; durationSec: number } => s !== null);

    if (sanitized.length === 0) {
      res.status(400).json({ error: 'No non-empty text lines to translate.' });
      return;
    }

    const interaction = await withModelFallback(TEXT_MODEL_FALLBACKS, (model) =>
      withRetry(() =>
        ai.interactions.create({
        model,
        system_instruction:
          'You are a professional screen-dubbing translator and dialogue adapter. Write lines as a native actor would naturally say them, not as literal subtitles. Preserve meaning, intent, subtext, character relationships, and factual details while keeping each line speakable within its time budget.',
        input: [
          `Target language: ${targetLanguage}`,
          TONE_INSTRUCTIONS[tone],
          'Use natural spoken word order, idioms, conversational punctuation, and appropriate contractions. Avoid stiff, bookish, or word-for-word phrasing. Do not add explanations, speaker labels, or details that are not in the source.',
          'Keep one output per input id. Add a short, specific voice-acting cue only when the emotion is clear; otherwise use neutral conversational delivery.',
          'Return one entry per input id with its translatedText and a brief delivery emotion cue.',
          JSON.stringify(sanitized),
        ].join('\n\n'),
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                translatedText: { type: 'string' },
                emotion: { type: 'string' },
              },
              required: ['id', 'translatedText'],
            },
          },
        },
        store: false,
        }),
      ),
    );

    const translations = safeJsonParse<Array<{ id: string; translatedText: string; emotion?: string }>>(
      interaction.output_text,
      [],
    );

    res.json({ translations });
  } catch (err) {
    handleApiError(res, err, 'Translation', apiKey);
  }
});

// Lightweight bounded in-memory TTS cache to avoid duplicate Gemini API calls
const ttsCache = new Map<string, { audioBase64: string; mimeType: string; model: string }>();
const MAX_TTS_CACHE = 120;

// POST /api/synthesize-segment
// Synthesizes a single dubbed segment into a clean 24kHz mono WAV using low-quota gemini-3.8-flash-lite-tts (with deduplicating cache).
app.post('/api/synthesize-segment', async (req: Request, res: Response) => {
  const apiKey = getGeminiApiKey(req);
  try {
    if (!apiKey) {
      res.status(503).json({ error: 'Enter your Gemini API key to generate AI voice.' });
      return;
    }
    const audioAi = createAudioClient(apiKey);
    const body = req.body as Record<string, unknown>;
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 2500) : '';
    const voiceRaw = typeof body.voice === 'string' ? body.voice.trim() : 'Kore';
    const voice = ALLOWED_VOICES.has(voiceRaw) ? voiceRaw : 'Kore';
    const languageCode = typeof body.languageCode === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/.test(body.languageCode.trim())
      ? body.languageCode.trim()
      : undefined;
    const style = typeof body.style === 'string'
      ? body.style.trim().replace(/\\s+/g, ' ').slice(0, 100)
      : '';

    if (!text) {
      res.status(400).json({ error: 'Segment text cannot be empty.' });
      return;
    }

    const cacheKey = `${voice}|${languageCode || 'auto'}|${style.toLowerCase()}|${text.replace(/\s+/g, ' ').toLowerCase()}`;
    const cached = ttsCache.get(cacheKey);
    if (cached) {
      res.json({
        audioBase64: cached.audioBase64,
        mimeType: cached.mimeType,
        model: cached.model,
        cached: true,
      });
      return;
    }

    const speechEntry: { voice: string; language?: string } = { voice };
    if (languageCode) speechEntry.language = languageCode;

    let selectedTtsModel = TTS_MODEL_FALLBACKS[0];
    const interaction = await withModelFallback(TTS_MODEL_FALLBACKS, (model) => {
      selectedTtsModel = model;
      return withRetry(() =>
        audioAi.interactions.create({
        model,
        input: [
          {
            type: 'text',
            text,
            ...(style
              ? {
                  annotations: [
                    {
                      type: 'speech_metadata',
                      style,
                    },
                  ],
                }
              : {}),
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [speechEntry],
        },
        store: false,
        }),
      );
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'Voice synthesis returned no audio data. Please try again.' });
      return;
    }

    const mimeType = audio.mime_type || 'audio/wav';
    if (ttsCache.size >= MAX_TTS_CACHE) {
      const oldestKey = ttsCache.keys().next().value;
      if (oldestKey) ttsCache.delete(oldestKey);
    }
    ttsCache.set(cacheKey, { audioBase64: audio.data, mimeType, model: selectedTtsModel });

    res.json({
      audioBase64: audio.data,
      mimeType,
      model: selectedTtsModel,
      cached: false,
    });
  } catch (err) {
    handleApiError(res, err, 'Voice synthesis', apiKey);
  }
});

// POST /api/export-mp4
// Fast server-side FFmpeg MP4 mux/render combining dubbed WAV audio with original video (or a sleek waveform stage for audio-only).
app.post('/api/export-mp4', async (req: Request, res: Response) => {
  if (!ffmpegAvailable) {
    res.status(503).json({
      error: 'FFmpeg is unavailable on this server. Install an FFmpeg build with libass subtitle support to export video.',
    });
    return;
  }

  let tmpDir: string | null = null;
  try {
    const body = req.body as Record<string, unknown>;
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const videoBase64 = typeof body.videoBase64 === 'string' ? body.videoBase64.trim() : '';
    const rawExt = typeof body.videoExt === 'string' ? body.videoExt.toLowerCase().replace(/[^a-z0-9]/g, '') : 'mp4';
    const videoExt = ALLOWED_VIDEO_EXTS.has(rawExt) ? rawExt : 'mp4';
    const burnSubtitles = body.burnSubtitles !== false;
    const srtContent = typeof body.srtContent === 'string' ? body.srtContent.slice(0, 200_000) : '';
    const requestedSubtitleStyle = typeof body.subtitleStyle === 'string' ? body.subtitleStyle : 'modern';
    const subtitleForceStyle = SUBTITLE_FORCE_STYLES[requestedSubtitleStyle] ?? SUBTITLE_FORCE_STYLES.modern;

    if (!audioBase64) {
      res.status(400).json({ error: 'Missing dubbed audio data for MP4 export.' });
      return;
    }
    if (audioBase64.length > 40 * 1024 * 1024 || videoBase64.length > 70 * 1024 * 1024) {
      res.status(413).json({
        error: 'Media file is too large for FFmpeg server export. Please use a shorter or smaller file.',
      });
      return;
    }

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dublite-mp4-'));
    const resolveInside = (name: string): string => {
      const target = path.resolve(tmpDir as string, name);
      if (!target.startsWith((tmpDir as string) + path.sep)) {
        throw new Error('Invalid temporary file path.');
      }
      return target;
    };

    const audioPath = resolveInside('dubbed.wav');
    const outputPath = resolveInside('output.mp4');
    fs.writeFileSync(audioPath, Buffer.from(audioBase64, 'base64'));

    const hasSrt = burnSubtitles && srtContent.trim().length > 0;
    if (burnSubtitles && !hasSrt) {
      res.status(400).json({ error: 'No subtitle text is available to burn into the exported video.' });
      return;
    }
    let srtPath = '';
    if (hasSrt) {
      srtPath = resolveInside('subs.srt');
      fs.writeFileSync(srtPath, srtContent, 'utf-8');
    }

    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
    if (videoBase64) {
      const videoPath = resolveInside(`input.${videoExt}`);
      fs.writeFileSync(videoPath, Buffer.from(videoBase64, 'base64'));
      args.push('-i', videoPath, '-i', audioPath);
      args.push('-map', '0:v:0', '-map', '1:a:0');

      if (hasSrt) {
        // Re-encode with clean burned-in subtitles (safe path inside tmpDir)
        const escapedSrt = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:');
        args.push(
          '-vf',
          `subtitles='${escapedSrt}':force_style='${subtitleForceStyle}'`,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '21',
          '-pix_fmt',
          'yuv420p',
        );
      } else if (videoExt === 'mp4') {
        args.push('-c:v', 'copy');
      } else {
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p');
      }
    } else {
      // Audio-only: render sleek 1280x720 MP4 waveform visualizer stage
      args.push(
        '-f',
        'lavfi',
        '-i',
        'color=c=#14171f:s=1280x720:r=24',
        '-i',
        audioPath,
      );
      const waveFilter = '[1:a]showwaves=s=960x180:mode=cline:colors=#d9381e:rate=24[w];[0:v][w]overlay=(W-w)/2:(H-h)/2';
      if (hasSrt) {
        const escapedSrt = srtPath.replace(/\\/g, '/').replace(/:/g, '\\:');
        args.push(
          '-filter_complex',
          `${waveFilter},subtitles='${escapedSrt}':force_style='${subtitleForceStyle}'[v]`,
          '-map',
          '[v]',
        );
      } else {
        args.push('-filter_complex', `${waveFilter}[v]`, '-map', '[v]');
      }
      args.push('-map', '1:a:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p');
    }

    args.push('-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', outputPath);

    await execFileAsync('ffmpeg', args, { timeout: 120_000, maxBuffer: 8 * 1024 * 1024 });

    const mp4Buffer = fs.readFileSync(outputPath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'attachment; filename="dublite_export.mp4"');
    res.setHeader('Content-Length', String(mp4Buffer.length));
    res.send(mp4Buffer);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[DubLite FFmpeg Export Error]:', msg);
    res.status(500).json({ error: `MP4 export failed: ${msg.slice(0, 220)}` });
  } finally {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname);
    const publicDist = fs.existsSync(path.join(distDir, 'index.html'))
      ? distDir
      : path.resolve(__dirname, 'dist');
    app.use(express.static(publicDist));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(publicDist, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DubLite server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DubLite server:', err);
  process.exit(1);
});
