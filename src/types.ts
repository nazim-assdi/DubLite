export type MediaKind = 'video' | 'audio';

export type DubbingMode = 'fast' | 'precision';

export type DubbingTone = 'natural' | 'formal' | 'casual' | 'concise';

export type SubtitleMode = 'dubbed' | 'bilingual' | 'original' | 'off';

export type SubtitleStyle = 'modern' | 'cinematic' | 'bold' | 'minimal';

export type VoiceName = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export type VoiceEngine = 'lite' | 'studio';

export type SpeakerGender = 'male' | 'female';

export type DubAudioMode = 'ai-lite' | 'system';

export type StudioView = 'studio' | 'script' | 'export';

export type SegmentStatus = 'idle' | 'translating' | 'synthesizing' | 'ready' | 'error';

export interface DubSegment {
  id: string;
  start: number;
  end: number;
  speaker: string;
  gender?: SpeakerGender;
  originalText: string;
  translatedText: string;
  emotion?: string;
  voice?: VoiceName;
  status: SegmentStatus;
  error?: string;
  /** Synthesized audio duration in seconds (measured from decoded AudioBuffer) */
  dubDuration?: number;
  /** Data URL or base64 WAV returned by TTS */
  audioBase64?: string;
  /** Cache key of last synthesized text/voice/language to skip duplicate API calls */
  synthesizedKey?: string;
  /** Whether this audio came from AI synthesis, system speech, or sample demo */
  audioSource?: 'tts' | 'system' | 'demo';
}

export interface ProjectInfo {
  fileName: string;
  mediaKind: MediaKind;
  duration: number;
  detectedLanguage: string;
  targetLanguage: string;
  voice: VoiceName;
  voiceEngine?: VoiceEngine;
  audioMode?: DubAudioMode;
  tone: DubbingTone;
  mode: DubbingMode;
  isDemo?: boolean;
  fileSize?: number;
}

export interface PipelineProgress {
  active: boolean;
  step: string;
  current: number;
  total: number;
}
