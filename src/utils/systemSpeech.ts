import type { SpeakerGender } from '../types';
import { resolveVoiceLanguageCode } from './dubbing';

const MALE_HINTS = [
  'male', 'david', 'mark', 'daniel', 'alex', 'fred', 'thomas', 'paul', 'george',
  'james', 'jorge', 'diego', 'pablo', 'hans', 'stefan', 'luca', 'matteo', 'otoya',
  'ichika', 'reed', 'eddy', 'rocko', 'rishi', 'aaron', 'guy', 'christopher',
];

const FEMALE_HINTS = [
  'female', 'samantha', 'victoria', 'karen', 'moira', 'tessa', 'fiona', 'susan',
  'zira', 'anna', 'claire', 'amelie', 'monica', 'paulina', 'marisol', 'alice',
  'kyoko', 'yuna', 'ting', 'mei', 'aria', 'jenny', 'sonia', 'libby', 'helena',
];

function scoreVoice(voice: SpeechSynthesisVoice, langPrefix: string, gender: SpeakerGender): number {
  let score = 0;
  const vLang = voice.lang.toLowerCase();
  const vName = voice.name.toLowerCase();

  if (langPrefix && vLang === langPrefix) score += 20;
  else if (langPrefix && vLang.startsWith(langPrefix.split('-')[0])) score += 12;

  const hits = gender === 'male' ? MALE_HINTS : FEMALE_HINTS;
  const wrong = gender === 'male' ? FEMALE_HINTS : MALE_HINTS;
  if (hits.some((h) => vName.includes(h))) score += 8;
  if (wrong.some((h) => vName.includes(h))) score -= 6;
  if (voice.localService) score += 2;
  return score;
}

/**
 * Selects the best built-in device voice matching target language & detected speaker gender.
 * Requires 0 API calls.
 */
export function pickSystemVoice(
  targetLanguage: string,
  gender: SpeakerGender = 'female',
): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const langCode = (resolveVoiceLanguageCode(targetLanguage) || '').toLowerCase();
  let best = voices[0];
  let bestScore = -999;
  for (const v of voices) {
    const sc = scoreVoice(v, langCode, gender);
    if (sc > bestScore) {
      bestScore = sc;
      best = v;
    }
  }
  return best;
}

export function stopSystemSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function speakWithSystemVoice(params: {
  text: string;
  targetLanguage: string;
  gender: SpeakerGender;
  rate?: number;
  onEnd?: () => void;
}): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  const text = params.text.trim();
  if (!text) return false;

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  const voice = pickSystemVoice(params.targetLanguage, params.gender);
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  } else {
    const code = resolveVoiceLanguageCode(params.targetLanguage);
    if (code) utterance.lang = code;
  }
  // Subtle pitch nudge matching detected gender when OS has only a neutral voice
  utterance.pitch = params.gender === 'male' ? 0.92 : 1.06;
  utterance.rate = Math.max(0.85, Math.min(1.4, params.rate ?? 1));
  if (params.onEnd) utterance.onend = params.onEnd;
  window.speechSynthesis.speak(utterance);
  return true;
}
