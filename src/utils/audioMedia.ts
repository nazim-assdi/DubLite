import type { DubSegment } from '../types';
import { computeSegmentFit, computeWaveformPeaks, encodeWavMono16 } from './dubbing';

export interface DecodedMediaResult {
  audioBuffer: AudioBuffer;
  peaks: number[];
  duration: number;
  uploadBase64: string;
  uploadMimeType: string;
}

/** Converts an ArrayBuffer to a base64 string without call-stack overflow on large buffers. */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode.apply(null, Array.from(slice)));
  }
  return btoa(parts.join(''));
}

/** Converts a base64 string into a Uint8Array. */
export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Mixes multi-channel AudioBuffer down to mono Float32Array. */
export function mixToMono(audioBuffer: AudioBuffer): Float32Array {
  const length = audioBuffer.length;
  const mono = new Float32Array(length);
  const channels = audioBuffer.numberOfChannels;
  for (let ch = 0; ch < channels; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i] / channels;
    }
  }
  return mono;
}

/**
 * Decodes any browser-supported video or audio File, computes waveform peaks,
 * and downsamples to lightweight 16kHz mono WAV for fast Gemini upload.
 */
export async function extractAudioForDubbing(
  file: File,
  peakBuckets = 240,
): Promise<DecodedMediaResult> {
  const rawBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(rawBuffer.slice(0));
    const mono = mixToMono(decoded);
    const peaks = computeWaveformPeaks(mono, peakBuckets);

    // Downsample to 16kHz mono WAV using OfflineAudioContext for crisp speech & tiny payloads
    const targetRate = 16000;
    const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, targetLength, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    const downsampled = rendered.getChannelData(0);
    const wavBuffer = encodeWavMono16(downsampled, targetRate);

    return {
      audioBuffer: decoded,
      peaks,
      duration: decoded.duration,
      uploadBase64: arrayBufferToBase64(wavBuffer),
      uploadMimeType: 'audio/wav',
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

/** Decodes a base64 WAV audio clip into an AudioBuffer for sample-accurate playback & mixing. */
export async function decodeBase64Audio(base64: string, ctx: AudioContext): Promise<AudioBuffer> {
  const bytes = base64ToUint8Array(base64);
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return ctx.decodeAudioData(copy);
}

/** Generates a gentle, realistic-cadence sample waveform & AudioBuffer for the interactive demo project. */
export async function buildDemoAudioAssets(
  segments: DubSegment[],
  duration = 16,
): Promise<{ originalPeaks: number[]; originalBuffer: AudioBuffer; demoBuffers: Map<string, AudioBuffer> }> {
  const sampleRate = 24000;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const totalSamples = Math.ceil(duration * sampleRate);
    const origBuffer = ctx.createBuffer(1, totalSamples, sampleRate);
    const origData = origBuffer.getChannelData(0);

    // Subtle soft ambient chord envelope aligned to each speaking slot
    segments.forEach((seg, idx) => {
      const startIdx = Math.max(0, Math.floor(seg.start * sampleRate));
      const endIdx = Math.min(totalSamples, Math.floor(seg.end * sampleRate));
      const baseFreq = idx % 2 === 0 ? 196 : 246.94;
      for (let i = startIdx; i < endIdx; i++) {
        const t = (i - startIdx) / sampleRate;
        const localLen = (endIdx - startIdx) / sampleRate;
        const env = Math.sin(Math.PI * (t / Math.max(0.01, localLen)));
        const cadence = 0.55 + 0.45 * Math.sin(t * 14 + idx * 1.7) * Math.sin(t * 3.1);
        origData[i] =
          env *
          cadence *
          (0.14 * Math.sin(2 * Math.PI * baseFreq * t) +
            0.07 * Math.sin(2 * Math.PI * baseFreq * 2 * t));
      }
    });

    const demoBuffers = new Map<string, AudioBuffer>();
    segments.forEach((seg, idx) => {
      const dur = seg.dubDuration ?? Math.max(1, seg.end - seg.start);
      const len = Math.max(1, Math.floor(dur * sampleRate));
      const buf = ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      const baseFreq = idx % 2 === 0 ? 293.66 : 329.63;
      for (let i = 0; i < len; i++) {
        const t = i / sampleRate;
        const env = Math.sin(Math.PI * (t / Math.max(0.01, dur)));
        const cadence = 0.5 + 0.5 * Math.sin(t * 12 + idx);
        data[i] =
          env *
          cadence *
          (0.16 * Math.sin(2 * Math.PI * baseFreq * t) +
            0.08 * Math.sin(2 * Math.PI * baseFreq * 1.5 * t));
      }
      demoBuffers.set(seg.id, buf);
    });

    return {
      originalPeaks: computeWaveformPeaks(origData, 220),
      originalBuffer: origBuffer,
      demoBuffers,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * Renders the full dubbed timeline (plus optional ducked original audio) into a downloadable WAV Blob.
 */
export async function renderMixedWavBlob(options: {
  duration: number;
  segments: DubSegment[];
  dubBuffers: Map<string, AudioBuffer>;
  originalBuffer: AudioBuffer | null;
  originalGain: number;
  dubGain: number;
  autoFit: boolean;
}): Promise<Blob> {
  const sampleRate = 24000;
  const length = Math.max(sampleRate, Math.ceil(options.duration * sampleRate));
  const offline = new OfflineAudioContext(1, length, sampleRate);

  if (options.originalBuffer && options.originalGain > 0.005) {
    const origSrc = offline.createBufferSource();
    origSrc.buffer = options.originalBuffer;
    const origGainNode = offline.createGain();
    origGainNode.gain.value = options.originalGain;
    origSrc.connect(origGainNode);
    origGainNode.connect(offline.destination);
    origSrc.start(0);
  }

  for (const seg of options.segments) {
    const buf = options.dubBuffers.get(seg.id);
    if (!buf || options.dubGain <= 0.005) continue;
    const slotDuration = Math.max(0.25, seg.end - seg.start);
    const fit = computeSegmentFit(slotDuration, buf.duration, options.autoFit);

    const src = offline.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = fit.playbackRate;

    const gain = offline.createGain();
    gain.gain.value = options.dubGain;
    src.connect(gain);
    gain.connect(offline.destination);
    src.start(Math.max(0, seg.start));
  }

  const rendered = await offline.startRendering();
  const wav = encodeWavMono16(rendered.getChannelData(0), sampleRate);
  return new Blob([wav], { type: 'audio/wav' });
}

/** Triggers a safe client-side file download. */
export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
