import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Upload, Mic, Square, Play, ArrowRight, FileAudio, FileVideo, X } from 'lucide-react';
import type { DubAudioMode, DubbingMode, DubbingTone } from '../types';
import { TONE_OPTIONS } from '../utils/languages';
import { formatTimecode } from '../utils/dubbing';
import { LanguagePicker } from './LanguagePicker';

interface DropzoneViewProps {
  selectedFile: File | null;
  onSelectFile: (file: File | null) => void;
  targetLanguage: string;
  onTargetLanguageChange: (lang: string) => void;
  audioMode: DubAudioMode;
  onAudioModeChange: (mode: DubAudioMode) => void;
  tone: DubbingTone;
  onToneChange: (tone: DubbingTone) => void;
  mode: DubbingMode;
  onModeChange: (mode: DubbingMode) => void;
  geminiApiKey: string;
  onGeminiApiKeyChange: (apiKey: string) => void;
  onStartDubbing: () => void;
  onLoadDemo: () => void;
  busy: boolean;
  error: string | null;
  onClearError: () => void;
}

const ACCEPTED_TYPES = 'video/*,audio/*,.mp4,.mov,.webm,.mkv,.mp3,.wav,.m4a,.ogg,.flac,.aac';

export function DropzoneView({
  selectedFile,
  onSelectFile,
  targetLanguage,
  onTargetLanguageChange,
  audioMode,
  onAudioModeChange,
  tone,
  onToneChange,
  mode,
  onModeChange,
  geminiApiKey,
  onGeminiApiKeyChange,
  onStartDubbing,
  onLoadDemo,
  busy,
  error,
  onClearError,
}: DropzoneViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recError, setRecError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const [editingApiKey, setEditingApiKey] = useState(!geminiApiKey);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onClearError();
      setRecError(null);
      onSelectFile(file);
    }
  };

  const toggleRecording = async () => {
    setRecError(null);
    if (recording) {
      recorderRef.current?.stop();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setRecError('Microphone recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const mime = recorder.mimeType || 'audio/webm';
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        const recordedFile = new File([blob], `voice_recording_${Date.now()}.${ext}`, { type: mime });
        setRecording(false);
        setRecSeconds(0);
        onSelectFile(recordedFile);
      };

      recorder.start();
      setRecording(true);
      setRecSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setRecError('Microphone access was denied. You can still drag and drop any video or audio file.');
    }
  };

  const isVideo = selectedFile?.type.startsWith('video/') ||
    /\.(mp4|mov|webm|mkv|avi)$/i.test(selectedFile?.name ?? '');

  const fileSizeMb = selectedFile ? (selectedFile.size / (1024 * 1024)).toFixed(1) : null;

  return (
    <main className="max-w-5xl mx-auto px-5 sm:px-8 pt-8 pb-12 sm:pt-10 sm:pb-14">
      <div className="max-w-2xl mb-6 sm:mb-7">
        <h1
          className="font-display font-semibold tracking-tight text-[#111318] leading-[1.08]"
          style={{ fontSize: 'clamp(2.15rem, 4vw, 3.1rem)', textWrap: 'balance' }}
        >
          Dub any video or audio into any language.
        </h1>
        <p className="mt-2.5 text-base text-[#5A6270] leading-relaxed max-w-xl">
          Drop a clip and pick your target language. Male and female speaker voices are detected automatically, using free system speech or low-quota AI audio.
        </p>
      </div>

      {(error || recError) && (
        <div
          role="alert"
          className="mb-6 flex items-start justify-between gap-3 px-4 py-3 bg-[#FFF4F2] border border-[#F5C2B8] rounded-xl text-sm text-[#8F2110]"
        >
          <span>{error || recError}</span>
          <button
            type="button"
            onClick={() => {
              onClearError();
              setRecError(null);
            }}
            aria-label="Dismiss error"
            className="text-[#8F2110] hover:opacity-75 p-0.5 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main studio intake surface — single elevation, clean hairline border */}
      <section className="bg-white border border-[#E2E5EB] rounded-2xl p-5 sm:p-7 shadow-[0_2px_12px_rgba(17,19,24,0.03)]">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`relative rounded-xl border border-dashed transition-colors p-6 sm:p-8 text-center ${
            dragging
              ? 'border-[#D9381E] bg-[#FFF8F6]'
              : selectedFile
                ? 'border-[#C7CDD8] bg-[#F7F8FA]'
                : 'border-[#CFD5DF] bg-[#F7F8FA] hover:border-[#A8B1C0]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_TYPES}
            aria-label="Choose video or audio file"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                onClearError();
                onSelectFile(file);
              }
              e.target.value = '';
            }}
          />

          {selectedFile ? (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 max-w-2xl mx-auto text-left">
              <div className="flex items-center gap-3.5 min-w-0 w-full sm:w-auto">
                <div className="w-11 h-11 rounded-lg bg-[#111318] text-white flex items-center justify-center shrink-0">
                  {isVideo ? <FileVideo className="w-5 h-5" /> : <FileAudio className="w-5 h-5" />}
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-[#111318] truncate text-sm sm:text-base">{selectedFile.name}</p>
                  <p className="text-xs text-[#5A6270] font-mono tabular-nums mt-0.5">
                    {isVideo ? 'Video' : 'Audio'} · {fileSizeMb} MB
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 text-xs font-medium text-[#111318] bg-white border border-[#E2E5EB] rounded-lg hover:bg-[#EEF0F4] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Change File
                </button>
                <button
                  type="button"
                  onClick={() => onSelectFile(null)}
                  aria-label="Remove selected file"
                  className="p-2 text-[#5A6270] hover:text-[#111318] rounded-lg hover:bg-[#EEF0F4] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <div className="w-12 h-12 rounded-xl bg-white border border-[#E2E5EB] flex items-center justify-center mb-4">
                <Upload className="w-5 h-5 text-[#111318]" aria-hidden="true" />
              </div>
              <p className="font-display font-medium text-[#111318] text-base sm:text-lg">
                {dragging ? 'Drop your file to load it' : 'Drag and drop any video or audio file'}
              </p>
              <p className="mt-1.5 text-xs sm:text-sm text-[#5A6270]">
                MP4 · MOV · WebM · MP3 · WAV · M4A · OGG · FLAC
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#111318] rounded-lg hover:bg-[#252A34] transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
                >
                  Browse Files
                </button>
                <button
                  type="button"
                  onClick={toggleRecording}
                  className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px] ${
                    recording
                      ? 'bg-[#D9381E] border-[#D9381E] text-white'
                      : 'bg-white border-[#E2E5EB] text-[#111318] hover:bg-[#EEF0F4]'
                  }`}
                >
                  {recording ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                      <span className="font-mono tabular-nums">Stop ({formatTimecode(recSeconds)})</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4" aria-hidden="true" />
                      <span>Record Voice</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Settings row */}
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
          <LanguagePicker
            id="intake-target-language"
            label="Target language (any)"
            value={targetLanguage}
            onChange={onTargetLanguageChange}
          />

          <div>
            <span className="block text-xs font-medium text-[#5A6270] mb-1.5">Voice engine (auto M/F)</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#EEF0F4] rounded-lg min-h-[42px]">
              <button
                type="button"
                aria-pressed={audioMode === 'system'}
                onClick={() => onAudioModeChange('system')}
                className={`text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  audioMode === 'system'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#5A6270] hover:text-[#111318]'
                }`}
              >
                System (Free)
              </button>
              <button
                type="button"
                aria-pressed={audioMode === 'ai-lite'}
                onClick={() => onAudioModeChange('ai-lite')}
                className={`text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  audioMode === 'ai-lite'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#5A6270] hover:text-[#111318]'
                }`}
              >
                AI Lite
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="intake-tone" className="block text-xs font-medium text-[#5A6270] mb-1.5">
              Delivery style
            </label>
            <select
              id="intake-tone"
              value={tone}
              onChange={(e) => onToneChange(e.target.value as DubbingTone)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#E2E5EB] rounded-lg text-[#111318] hover:border-[#C7CDD8] focus-visible:outline-2 focus-visible:outline-offset-2 min-h-[42px] cursor-pointer"
            >
              {TONE_OPTIONS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-xs font-medium text-[#5A6270] mb-1.5">Speed / accuracy</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#EEF0F4] rounded-lg min-h-[42px]">
              <button
                type="button"
                aria-pressed={mode === 'fast'}
                onClick={() => onModeChange('fast')}
                className={`text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'fast'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#5A6270] hover:text-[#111318]'
                }`}
              >
                Fast
              </button>
              <button
                type="button"
                aria-pressed={mode === 'precision'}
                onClick={() => onModeChange('precision')}
                className={`text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'precision'
                    ? 'bg-white text-[#111318] shadow-xs'
                    : 'text-[#5A6270] hover:text-[#111318]'
                }`}
              >
                Precision
              </button>
            </div>
          </div>
        </div>

        <div className="mt-4 max-w-xl">
          {geminiApiKey && !editingApiKey ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#CDE8D5] bg-[#F4FBF6] px-3.5 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-[#17643A]">Gemini API key saved</p>
                <p className="mt-0.5 text-xs text-[#5A7664]">Hidden for this session ·••••••••</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingApiKey(true)}
                className="shrink-0 rounded-lg border border-[#CDE8D5] bg-white px-3 py-2 text-xs font-semibold text-[#17643A] hover:bg-[#EAF7EE] cursor-pointer"
              >
                Change key
              </button>
            </div>
          ) : (
            <>
              <label htmlFor="gemini-api-key" className="block text-xs font-medium text-[#5A6270] mb-1.5">
                Gemini API key
              </label>
              <input
                id="gemini-api-key"
                type="password"
                value={geminiApiKey}
                onChange={(e) => onGeminiApiKeyChange(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
                placeholder="Paste your Gemini API key"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#E2E5EB] rounded-lg text-[#111318] placeholder:text-[#9AA2AE] hover:border-[#C7CDD8] focus-visible:outline-2 focus-visible:outline-offset-2 min-h-[42px]"
              />
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[#7D8594]">The key stays in session memory and is never shown after you hide it. Refreshing clears it.</p>
                <div className="flex items-center gap-2">
                  {geminiApiKey && (
                    <button
                      type="button"
                      onClick={() => {
                        onGeminiApiKeyChange('');
                        setEditingApiKey(true);
                      }}
                      className="text-xs font-medium text-[#8F2110] hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!geminiApiKey.trim()}
                    onClick={() => setEditingApiKey(false)}
                    className="rounded-lg bg-[#111318] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#252A34] disabled:opacity-40 cursor-pointer"
                  >
                    Hide key
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Actions */}
        <div className="mt-6 pt-5 border-t border-[#E2E5EB] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center justify-center sm:justify-start gap-2 text-sm font-medium text-[#5A6270] hover:text-[#111318] transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
          >
            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
            <span>Load Sample Project</span>
          </button>

          <button
            type="button"
            disabled={!selectedFile || busy}
            onClick={onStartDubbing}
            className="inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-[#D9381E] rounded-lg hover:bg-[#BF2F17] disabled:bg-[#DCE0E8] disabled:text-[#7D8594] disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[42px]"
          >
            <span>{busy ? 'Processing…' : 'Start Dubbing'}</span>
            {!busy && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </div>
      </section>

      {/* Quiet 3-step editorial workflow strip — unboxed typography */}
      <section className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-7 pt-6 border-t border-[#E2E5EB]">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#111318]">
            01. Drop any media
          </h2>
          <p className="mt-1.5 text-sm text-[#5A6270] leading-relaxed">
            Audio is extracted right in your browser so even large videos process lightly and fast.
          </p>
        </div>
        <div>
          <h2 className="font-display text-sm font-semibold text-[#111318]">
            02. Pick any language
          </h2>
          <p className="mt-1.5 text-sm text-[#5A6270] leading-relaxed">
            Choose from fifty preset languages or type any dialect, regional voice, or custom language name.
          </p>
        </div>
        <div>
          <h2 className="font-display text-sm font-semibold text-[#111318]">
            03. Sync, mix, and export
          </h2>
          <p className="mt-1.5 text-sm text-[#5A6270] leading-relaxed">
            Edit any line on the waveform, balance original versus dubbed audio, and export WAV, WebM, SRT, or VTT.
          </p>
        </div>
      </section>
    </main>
  );
}
