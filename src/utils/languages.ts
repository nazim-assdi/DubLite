import type { DubbingTone, VoiceName } from '../types';

export interface LanguageOption {
  name: string;
  nativeName: string;
  bcp47: string;
}

export interface VoiceOption {
  id: VoiceName;
  label: string;
  character: string;
}

export interface ToneOption {
  id: DubbingTone;
  label: string;
  hint: string;
}

export const POPULAR_LANGUAGES: LanguageOption[] = [
  { name: 'Spanish', nativeName: 'Español', bcp47: 'es-ES' },
  { name: 'French', nativeName: 'Français', bcp47: 'fr-FR' },
  { name: 'German', nativeName: 'Deutsch', bcp47: 'de-DE' },
  { name: 'Arabic', nativeName: 'العربية', bcp47: 'ar-SA' },
  { name: 'Hindi', nativeName: 'हिन्दी', bcp47: 'hi-IN' },
  { name: 'Urdu', nativeName: 'اردو', bcp47: 'ur-PK' },
  { name: 'Portuguese', nativeName: 'Português', bcp47: 'pt-BR' },
  { name: 'Japanese', nativeName: '日本語', bcp47: 'ja-JP' },
  { name: 'Korean', nativeName: '한국어', bcp47: 'ko-KR' },
  { name: 'Mandarin Chinese', nativeName: '中文', bcp47: 'zh-CN' },
  { name: 'Italian', nativeName: 'Italiano', bcp47: 'it-IT' },
  { name: 'Russian', nativeName: 'Русский', bcp47: 'ru-RU' },
  { name: 'Turkish', nativeName: 'Türkçe', bcp47: 'tr-TR' },
  { name: 'Indonesian', nativeName: 'Bahasa Indonesia', bcp47: 'id-ID' },
  { name: 'Malay', nativeName: 'Bahasa Melayu', bcp47: 'ms-MY' },
  { name: 'Bengali', nativeName: 'বাংলা', bcp47: 'bn-BD' },
  { name: 'English', nativeName: 'English', bcp47: 'en-US' },
  { name: 'Dutch', nativeName: 'Nederlands', bcp47: 'nl-NL' },
  { name: 'Polish', nativeName: 'Polski', bcp47: 'pl-PL' },
  { name: 'Vietnamese', nativeName: 'Tiếng Việt', bcp47: 'vi-VN' },
  { name: 'Thai', nativeName: 'ไทย', bcp47: 'th-TH' },
  { name: 'Filipino', nativeName: 'Tagalog', bcp47: 'fil-PH' },
  { name: 'Persian', nativeName: 'فارسی', bcp47: 'fa-IR' },
  { name: 'Swahili', nativeName: 'Kiswahili', bcp47: 'sw-KE' },
  { name: 'Tamil', nativeName: 'தமிழ்', bcp47: 'ta-IN' },
  { name: 'Telugu', nativeName: 'తెలుగు', bcp47: 'te-IN' },
  { name: 'Marathi', nativeName: 'मराठी', bcp47: 'mr-IN' },
  { name: 'Gujarati', nativeName: 'ગુજરાતી', bcp47: 'gu-IN' },
  { name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', bcp47: 'pa-IN' },
  { name: 'Ukrainian', nativeName: 'Українська', bcp47: 'uk-UA' },
  { name: 'Greek', nativeName: 'Ελληνικά', bcp47: 'el-GR' },
  { name: 'Hebrew', nativeName: 'עברית', bcp47: 'he-IL' },
  { name: 'Swedish', nativeName: 'Svenska', bcp47: 'sv-SE' },
  { name: 'Norwegian', nativeName: 'Norsk', bcp47: 'nb-NO' },
  { name: 'Danish', nativeName: 'Dansk', bcp47: 'da-DK' },
  { name: 'Finnish', nativeName: 'Suomi', bcp47: 'fi-FI' },
  { name: 'Czech', nativeName: 'Čeština', bcp47: 'cs-CZ' },
  { name: 'Romanian', nativeName: 'Română', bcp47: 'ro-RO' },
  { name: 'Hungarian', nativeName: 'Magyar', bcp47: 'hu-HU' },
  { name: 'Catalan', nativeName: 'Català', bcp47: 'ca-ES' },
  { name: 'Cantonese', nativeName: '廣東話', bcp47: 'yue-HK' },
  { name: 'Hausa', nativeName: 'Hausa', bcp47: 'ha-NG' },
  { name: 'Yoruba', nativeName: 'Yorùbá', bcp47: 'yo-NG' },
  { name: 'Amharic', nativeName: 'አማርኛ', bcp47: 'am-ET' },
  { name: 'Nepali', nativeName: 'नेपाली', bcp47: 'ne-NP' },
  { name: 'Sinhala', nativeName: 'සිංහල', bcp47: 'si-LK' },
  { name: 'Kazakh', nativeName: 'Қазақша', bcp47: 'kk-KZ' },
  { name: 'Azerbaijani', nativeName: 'Azərbaycan', bcp47: 'az-AZ' },
  { name: 'Georgian', nativeName: 'ქართული', bcp47: 'ka-GE' },
  { name: 'Burmese', nativeName: 'မြန်မာ', bcp47: 'my-MM' },
  { name: 'Khmer', nativeName: 'ខ្មែរ', bcp47: 'km-KH' },
];

export const VOICE_OPTIONS: VoiceOption[] = [
  { id: 'Kore', label: 'Kore', character: 'Warm female' },
  { id: 'Puck', label: 'Puck', character: 'Lively male' },
  { id: 'Charon', label: 'Charon', character: 'Calm narrator' },
  { id: 'Fenrir', label: 'Fenrir', character: 'Crisp male' },
  { id: 'Zephyr', label: 'Zephyr', character: 'Soft female' },
];

export const TONE_OPTIONS: ToneOption[] = [
  { id: 'natural', label: 'Natural', hint: 'Matches original speaking rhythm' },
  { id: 'concise', label: 'Lip-Sync Tight', hint: 'Shorter phrasing to fit tight timing' },
  { id: 'casual', label: 'Casual', hint: 'Conversational everyday tone' },
  { id: 'formal', label: 'Formal', hint: 'Polished broadcast / presentation style' },
];
