import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Loader2, X, FolderOpen, KeyRound, CheckCircle2 } from 'lucide-react';
import type {
  DubAudioMode,
  DubSegment,
  DubbingMode,
  DubbingTone,
  PipelineProgress,
  ProjectInfo,
  StudioView,
  SubtitleMode,
  SubtitleStyle,
} from './types';
import {
  assignAutoVoices,
  buildDemoSegments,
  buildSegmentCacheKey,
  computeSegmentFit,
  findActiveSegment,
  formatSRT,
  resolveVoiceLanguageCode,
  sanitizeFilename,
  validateSegments,
} from './utils/dubbing';
import {
  arrayBufferToBase64,
  buildDemoAudioAssets,
  decodeBase64Audio,
  extractAudioForDubbing,
  renderMixedWavBlob,
  triggerDownload,
} from './utils/audioMedia';
import {
  exportMp4ViaServer,
  retranslateSegments,
  synthesizeDubSegment,
  transcribeAndTranslateMedia,
  setGeminiApiKey as setApiClientGeminiApiKey,
} from './utils/apiClient';
import { speakWithSystemVoice, stopSystemSpeech } from './utils/systemSpeech';
import { DropzoneView } from './components/DropzoneView';
import { MediaMonitor } from './components/MediaMonitor';
import { WaveformTimeline } from './components/WaveformTimeline';
import { SegmentList } from './components/SegmentList';
import { ScriptView } from './components/ScriptView';
import { ExportView } from './components/ExportView';
import { LanguagePicker } from './components/LanguagePicker';

const PREFS_KEY = 'dublite_prefs_v1';

interface SavedPrefs {
  targetLanguage?: string;
  audioMode?: DubAudioMode;
  tone?: DubbingTone;
  mode?: DubbingMode;
}

function loadPrefs(): SavedPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? (JSON.parse(raw) as SavedPrefs) : {};
  } catch {
    return {};
  }
}

export default function App() {
  const saved = useRef(loadPrefs()).current;

  // Intake / preference state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [showGeminiKeyPanel, setShowGeminiKeyPanel] = useState(false);
  const [targetLanguage, setTargetLanguage] = useState<string>(saved.targetLanguage || 'Spanish');
  const [audioMode, setAudioMode] = useState<DubAudioMode>(saved.audioMode || 'ai-lite');
  const [tone, setTone] = useState<DubbingTone>(saved.tone || 'natural');
  const [mode, setMode] = useState<DubbingMode>(saved.mode || 'fast');
  const [ffmpegAvailable, setFfmpegAvailable] = useState<boolean>(true);
  const sourceFileRef = useRef<File | null>(null);

  // Active project state
  const [project, setProject] = useState<ProjectInfo | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [segments, setSegments] = useState<DubSegment[]>([]);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [view, setView] = useState<StudioView>('studio');
  const [activeSegmentId, setActiveSegmentId] = useState<string | null>(null);

  // Playback & mix state
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>('dubbed');
  const [originalGain, setOriginalGain] = useState(0);
  const [dubGain, setDubGain] = useState(1);
  const [autoFit, setAutoFit] = useState(true);

  // Async pipeline state
  const [progress, setProgress] = useState<PipelineProgress>({
    active: false,
    step: '',
    current: 0,
    total: 0,
  });
  const [error, setError] = useState<string | null>(null);

  // Audio refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const originalBufferRef = useRef<AudioBuffer | null>(null);
  const dubBuffersRef = useRef<Map<string, AudioBuffer>>(new Map());
  const ttsCacheRef = useRef<Map<string, { buffer: AudioBuffer; base64: string }>>(new Map());
  const activeNodesRef = useRef<AudioBufferSourceNode[]>([]);
  const origGainNodeRef = useRef<GainNode | null>(null);
  const dubGainNodeRef = useRef<GainNode | null>(null);
  const playStartCtxTimeRef = useRef(0);
  const playStartMediaTimeRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const lastSpokenSegIdRef = useRef<string | null>(null);

  // Keep latest values in refs for playback scheduling
  const segmentsRef = useRef(segments);
  const autoFitRef = useRef(autoFit);
  const originalGainRef = useRef(originalGain);
  const dubGainRef = useRef(dubGain);
  const projectRef = useRef(project);
  const audioModeRef = useRef(audioMode);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);
  useEffect(() => {
    autoFitRef.current = autoFit;
  }, [autoFit]);
  useEffect(() => {
    originalGainRef.current = originalGain;
    if (origGainNodeRef.current) origGainNodeRef.current.gain.value = originalGain;
  }, [originalGain]);
  useEffect(() => {
    dubGainRef.current = dubGain;
    if (dubGainNodeRef.current) dubGainNodeRef.current.gain.value = dubGain;
  }, [dubGain]);
  useEffect(() => {
    projectRef.current = project;
  }, [project]);
  useEffect(() => {
    audioModeRef.current = audioMode;
  }, [audioMode]);

  // Persist user preferences locally
  useEffect(() => {
    try {
      localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ targetLanguage, audioMode, tone, mode }),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [targetLanguage, audioMode, tone, mode]);

  // Check the optional FFmpeg server only when the user opens MP4 export.
  // AI dubbing, WAV and SRT use the browser directly and do not need this service.
  useEffect(() => {
    if (view !== 'export') return;
    let active = true;
    fetch('/api/health')
      .then((r) => {
        if (!r.ok) throw new Error('MP4 export service unavailable');
        return r.json();
      })
      .then((data: { ffmpegAvailable?: boolean }) => {
        if (active && typeof data.ffmpegAvailable === 'boolean') {
          setFfmpegAvailable(data.ffmpegAvailable);
        }
      })
      .catch(() => {
        if (active) setFfmpegAvailable(false);
      });
    return () => { active = false; };
  }, [view]);

  // Clean up object URLs on unmount or change
  useEffect(() => {
    return () => {
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    };
  }, [mediaUrl]);

  const ensureAudioCtx = useCallback(async (): Promise<AudioContext> => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
    return audioCtxRef.current;
  }, []);

  const stopPlayback = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    activeNodesRef.current.forEach((node) => {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // already stopped
      }
    });
    activeNodesRef.current = [];
    lastSpokenSegIdRef.current = null;
    stopSystemSpeech();
    if (videoRef.current) {
      videoRef.current.pause();
    }
    setPlaying(false);
  }, []);

  const startPlaybackFrom = useCallback(
    async (startSec: number) => {
      const proj = projectRef.current;
      if (!proj) return;
      stopPlayback();

      const safeStart = Math.max(0, Math.min(proj.duration, startSec));
      const ctx = await ensureAudioCtx();
      const now = ctx.currentTime + 0.03;

      playStartCtxTimeRef.current = now;
      playStartMediaTimeRef.current = safeStart;

      // Original audio node
      const origGainNode = ctx.createGain();
      origGainNode.gain.value = originalGainRef.current;
      origGainNode.connect(ctx.destination);
      origGainNodeRef.current = origGainNode;

      if (originalBufferRef.current && safeStart < originalBufferRef.current.duration) {
        const origSrc = ctx.createBufferSource();
        origSrc.buffer = originalBufferRef.current;
        origSrc.connect(origGainNode);
        origSrc.start(now, safeStart);
        activeNodesRef.current.push(origSrc);
      }

      // Dubbed audio gain bus
      const dubGainNode = ctx.createGain();
      dubGainNode.gain.value = dubGainRef.current;
      dubGainNode.connect(ctx.destination);
      dubGainNodeRef.current = dubGainNode;

      for (const seg of segmentsRef.current) {
        const buf = dubBuffersRef.current.get(seg.id);
        if (!buf) continue;
        const slotDur = Math.max(0.25, seg.end - seg.start);
        const fit = computeSegmentFit(slotDur, buf.duration, autoFitRef.current);
        const renderedDur = buf.duration / fit.playbackRate;
        const segEnd = seg.start + renderedDur;

        if (segEnd <= safeStart) continue;

        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = fit.playbackRate;
        src.connect(dubGainNode);

        if (seg.start >= safeStart) {
          src.start(now + (seg.start - safeStart));
        } else {
          const offsetSec = (safeStart - seg.start) * fit.playbackRate;
          if (offsetSec < buf.duration) {
            src.start(now, offsetSec);
          }
        }
        activeNodesRef.current.push(src);
      }

      if (videoRef.current) {
        videoRef.current.currentTime = safeStart;
        videoRef.current.muted = true;
        videoRef.current.play().catch(() => {});
      }

      setPlaying(true);

      const tick = () => {
        const elapsed = Math.max(0, ctx.currentTime - playStartCtxTimeRef.current);
        const nextTime = playStartMediaTimeRef.current + elapsed;
        if (nextTime >= proj.duration) {
          stopPlayback();
          setCurrentTime(0);
          if (videoRef.current) videoRef.current.currentTime = 0;
          return;
        }
        // Trigger free system speech when entering a line without a downloaded audio buffer
        const active = findActiveSegment(segmentsRef.current, nextTime);
        if (active && active.id !== lastSpokenSegIdRef.current) {
          lastSpokenSegIdRef.current = active.id;
          const hasBuf = dubBuffersRef.current.has(active.id);
          if (!hasBuf && dubGainRef.current > 0.05 && active.translatedText.trim()) {
            speakWithSystemVoice({
              text: active.translatedText,
              targetLanguage: projectRef.current?.targetLanguage ?? proj.targetLanguage,
              gender: active.gender === 'male' ? 'male' : 'female',
            });
          }
        } else if (!active && lastSpokenSegIdRef.current) {
          lastSpokenSegIdRef.current = null;
        }
        setCurrentTime(nextTime);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [ensureAudioCtx, stopPlayback],
  );

  const handleTogglePlay = useCallback(() => {
    if (playing) {
      stopPlayback();
    } else {
      const startAt = project && currentTime >= project.duration - 0.1 ? 0 : currentTime;
      void startPlaybackFrom(startAt);
    }
  }, [playing, stopPlayback, startPlaybackFrom, currentTime, project]);

  const handleSeek = useCallback(
    (sec: number) => {
      const dur = projectRef.current?.duration ?? 0;
      const clamped = Math.max(0, Math.min(dur, sec));
      setCurrentTime(clamped);
      if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
      if (playing) {
        void startPlaybackFrom(clamped);
      }
    },
    [playing, startPlaybackFrom],
  );

  // Spacebar play/pause shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!project || view !== 'studio') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [project, view, handleTogglePlay]);

  // Helper: synthesize one segment with cached Gemini TTS audio
  const synthesizeOne = useCallback(
    async (seg: DubSegment, langName: string): Promise<DubSegment> => {
      const text = seg.translatedText.trim();
      if (!text) return seg;
      const targetVoice = seg.voice || (seg.gender === 'male' ? 'Puck' : 'Kore');
      const deliveryStyle = seg.emotion?.trim().replace(/\s+/g, ' ').slice(0, 100) || '';
      const cacheKey = buildSegmentCacheKey(text, langName, targetVoice, deliveryStyle);

      // Client-side cache hit: 0 API calls
      const cached = ttsCacheRef.current.get(cacheKey);
      if (cached) {
        dubBuffersRef.current.set(seg.id, cached.buffer);
        return {
          ...seg,
          voice: targetVoice,
          status: 'ready',
          error: undefined,
          dubDuration: Number(cached.buffer.duration.toFixed(2)),
          audioBase64: cached.base64,
          synthesizedKey: cacheKey,
          audioSource: 'tts',
        };
      }

      const languageCode = resolveVoiceLanguageCode(langName);
      const res = await synthesizeDubSegment({
        text,
        voice: targetVoice,
        languageCode,
        style: deliveryStyle || undefined,
      });

      const ctx = await ensureAudioCtx();
      const decoded = await decodeBase64Audio(res.audioBase64, ctx);
      ttsCacheRef.current.set(cacheKey, { buffer: decoded, base64: res.audioBase64 });
      dubBuffersRef.current.set(seg.id, decoded);

      return {
        ...seg,
        voice: targetVoice,
        status: 'ready',
        error: undefined,
        dubDuration: Number(decoded.duration.toFixed(2)),
        audioBase64: res.audioBase64,
        synthesizedKey: cacheKey,
        audioSource: 'tts',
      };
    },
    [ensureAudioCtx],
  );

  // Apply system speech (0 API calls) or synthesize only missing/changed lines with AI Lite
  const synthesizeBatch = useCallback(
    async (list: DubSegment[], langName: string, modeOverride?: DubAudioMode) => {
      const activeMode = modeOverride ?? audioModeRef.current;
      const voicedList = assignAutoVoices(list);
      const nonEmpty = voicedList.filter((s) => s.translatedText.trim().length > 0);
      if (nonEmpty.length === 0) return;

      if (activeMode === 'system') {
        setSegments((prev) =>
          assignAutoVoices(
            prev.map((s) => {
              if (!s.translatedText.trim()) return s;
              const keepExisting =
                (s.audioSource === 'tts' || s.audioSource === 'demo') && dubBuffersRef.current.has(s.id);
              return keepExisting
                ? s
                : { ...s, status: 'ready', error: undefined, audioSource: 'system' };
            }),
          ),
        );
        return;
      }

      // Skip already-synthesized, unchanged AI Lite lines to minimize API calls
      const targets = nonEmpty.filter((s) => {
        const targetVoice = s.voice || (s.gender === 'male' ? 'Puck' : 'Kore');
        const deliveryStyle = s.emotion?.trim().replace(/\s+/g, ' ').slice(0, 100) || '';
        const key = buildSegmentCacheKey(s.translatedText, langName, targetVoice, deliveryStyle);
        return !(
          s.status === 'ready' &&
          s.audioSource === 'tts' &&
          s.synthesizedKey === key &&
          dubBuffersRef.current.has(s.id)
        );
      });
      if (targets.length === 0) return;

      setProgress({
        active: true,
        step: `Voicing ${langName} AI Lite (0/${targets.length})`,
        current: 0,
        total: targets.length,
      });

      let done = 0;
      const concurrency = 3;
      const queue = [...targets];
      const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
        while (queue.length > 0) {
          const item = queue.shift();
          if (!item) break;
          setSegments((prev) =>
            prev.map((s) => (s.id === item.id ? { ...s, status: 'synthesizing', error: undefined } : s)),
          );
          try {
            const updated = await synthesizeOne(item, langName);
            setSegments((prev) => prev.map((s) => (s.id === item.id ? updated : s)));
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Synthesis failed.';
            setSegments((prev) =>
              prev.map((s) =>
                s.id === item.id ? { ...s, status: 'error', error: msg } : s,
              ),
            );
            setError(msg);
          } finally {
            done += 1;
            setProgress({
              active: true,
              step: `Voicing ${langName} AI Lite (${done}/${targets.length})`,
              current: done,
              total: targets.length,
            });
          }
        }
      });

      await Promise.all(workers);
      setProgress({ active: false, step: '', current: 0, total: 0 });
    },
    [synthesizeOne],
  );

  // Start real dubbing flow for dropped/selected file
  const handleStartDubbing = async () => {
    if (!selectedFile) return;
    stopPlayback();
    setError(null);
    dubBuffersRef.current.clear();

    const isVideo =
      selectedFile.type.startsWith('video/') ||
      /\.(mp4|mov|webm|mkv|avi)$/i.test(selectedFile.name);
    const objectUrl = URL.createObjectURL(selectedFile);

    setProgress({
      active: true,
      step: 'Extracting audio from media…',
      current: 0,
      total: 3,
    });

    try {
      let uploadBase64 = '';
      let uploadMime = selectedFile.type || (isVideo ? 'video/mp4' : 'audio/wav');
      let duration = 0;
      let extractedPeaks: number[] = Array(200).fill(0.12);

      try {
        const extracted = await extractAudioForDubbing(selectedFile);
        originalBufferRef.current = extracted.audioBuffer;
        extractedPeaks = extracted.peaks;
        duration = extracted.duration;
        uploadBase64 = extracted.uploadBase64;
        uploadMime = extracted.uploadMimeType;
      } catch {
        // Fallback for rare codecs browser Web Audio cannot decode
        if (selectedFile.size > 18 * 1024 * 1024) {
          throw new Error(
            'Could not extract audio in this browser and the file exceeds 18 MB. Try MP4, WebM, MP3, or WAV.',
          );
        }
        const raw = await selectedFile.arrayBuffer();
        uploadBase64 = arrayBufferToBase64(raw);
        originalBufferRef.current = null;
        duration = 30;
      }

      setProgress({
        active: true,
        step: mode === 'precision'
          ? `Transcribing verbatim & translating to ${targetLanguage}…`
          : `Transcribing & translating to ${targetLanguage}…`,
        current: 1,
        total: 3,
      });

      const result = await transcribeAndTranslateMedia({
        audioBase64: uploadBase64,
        mimeType: uploadMime,
        targetLanguage,
        durationSec: duration,
        mode,
        tone,
      });

      const validated = assignAutoVoices(validateSegments(result.segments, duration, 'Kore'));
      if (validated.length === 0) {
        throw new Error('No spoken dialogue segments were returned. Please try another clip.');
      }

      const initialReady =
        audioMode === 'system'
          ? validated.map((s) => ({ ...s, status: 'ready' as const, audioSource: 'system' as const }))
          : validated;

      sourceFileRef.current = selectedFile;
      setMediaUrl(objectUrl);
      setPeaks(extractedPeaks);
      setSegments(initialReady);
      setActiveSegmentId(initialReady[0].id);
      setCurrentTime(0);
      setProject({
        fileName: selectedFile.name,
        mediaKind: isVideo ? 'video' : 'audio',
        duration,
        detectedLanguage: result.detectedLanguage,
        targetLanguage,
        voice: initialReady[0].voice || 'Kore',
        audioMode,
        tone,
        mode,
        isDemo: false,
        fileSize: selectedFile.size,
      });
      setView('studio');

      if (audioMode === 'ai-lite') {
        await synthesizeBatch(initialReady, targetLanguage, 'ai-lite');
      }
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      setProgress({ active: false, step: '', current: 0, total: 0 });
      setError(err instanceof Error ? err.message : 'Dubbing failed. Please try again.');
    }
  };

  // Load interactive sample project immediately (no API required)
  const handleLoadDemo = async () => {
    stopPlayback();
    setError(null);
    const demoSegs = assignAutoVoices(buildDemoSegments(targetLanguage));
    const demoDuration = 16;
    const assets = await buildDemoAudioAssets(demoSegs, demoDuration);
    originalBufferRef.current = assets.originalBuffer;
    dubBuffersRef.current = assets.demoBuffers;

    setMediaUrl(null);
    setPeaks(assets.originalPeaks);
    setSegments(demoSegs);
    setActiveSegmentId(demoSegs[0].id);
    setCurrentTime(0);
    setProject({
      fileName: 'studio_intro_clip.wav',
      mediaKind: 'audio',
      duration: demoDuration,
      detectedLanguage: 'English',
      targetLanguage,
      voice: demoSegs[0].voice || 'Kore',
      audioMode,
      tone,
      mode,
      isDemo: true,
    });
    setView('studio');
  };

  const handleResetProject = () => {
    stopPlayback();
    setError(null);
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    sourceFileRef.current = null;
    setMediaUrl(null);
    originalBufferRef.current = null;
    dubBuffersRef.current.clear();
    setProject(null);
    setSegments([]);
    setPeaks([]);
    setSelectedFile(null);
    setCurrentTime(0);
    setView('studio');
  };

  const handleUpdateSegment = (id: string, patch: Partial<DubSegment>) => {
    setSegments((prev) => {
      const updated = prev
        .map((s) => (s.id === id ? { ...s, ...patch } : s))
        .sort((a, b) => a.start - b.start);
      if (patch.speaker !== undefined || patch.gender !== undefined) {
        return assignAutoVoices(updated);
      }
      return updated;
    });
  };

  const handleDeleteSegment = (id: string) => {
    dubBuffersRef.current.delete(id);
    setSegments((prev) => prev.filter((s) => s.id !== id));
    if (activeSegmentId === id) setActiveSegmentId(null);
  };

  const handleAddSegment = () => {
    const lastEnd = segments.reduce((max, s) => Math.max(max, s.end), 0);
    const dur = project?.duration ?? 30;
    const start = Number(Math.min(Math.max(0, dur - 1), lastEnd + 0.3).toFixed(2));
    const end = Number(Math.min(dur, start + 3).toFixed(2));
    const newSeg: DubSegment = {
      id: `seg-${Date.now()}`,
      start,
      end: Math.max(start + 0.5, end),
      speaker: 'Speaker 1',
      gender: 'female',
      originalText: '',
      translatedText: '',
      status: 'idle',
    };
    setSegments((prev) => assignAutoVoices([...prev, newSeg].sort((a, b) => a.start - b.start)));
    setActiveSegmentId(newSeg.id);
  };

  const playSingleBuffer = async (buffer: AudioBuffer | undefined, startOffset = 0, duration?: number, rate = 1) => {
    if (!buffer) return;
    stopPlayback();
    const ctx = await ensureAudioCtx();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    src.connect(ctx.destination);
    activeNodesRef.current.push(src);
    if (duration !== undefined) {
      src.start(0, Math.max(0, startOffset), Math.max(0.1, duration));
    } else {
      src.start(0, Math.max(0, startOffset));
    }
  };

  const handlePlayDubSegment = (seg: DubSegment) => {
    setActiveSegmentId(seg.id);
    setCurrentTime(seg.start);
    const buf = dubBuffersRef.current.get(seg.id);
    if (buf && (audioMode !== 'system' || seg.audioSource === 'tts' || seg.audioSource === 'demo')) {
      const fit = computeSegmentFit(Math.max(0.25, seg.end - seg.start), buf.duration, autoFit);
      void playSingleBuffer(buf, 0, undefined, fit.playbackRate);
    } else if (seg.translatedText.trim()) {
      if (audioMode === 'system' || seg.audioSource === 'system') {
        stopPlayback();
        speakWithSystemVoice({
          text: seg.translatedText,
          targetLanguage: project?.targetLanguage ?? targetLanguage,
          gender: seg.gender === 'male' ? 'male' : 'female',
        });
      } else {
        void handleSynthesizeSingle(seg);
      }
    }
  };

  const handlePlayOriginalSegment = (seg: DubSegment) => {
    setActiveSegmentId(seg.id);
    setCurrentTime(seg.start);
    if (originalBufferRef.current) {
      void playSingleBuffer(
        originalBufferRef.current,
        seg.start,
        Math.max(0.2, seg.end - seg.start),
      );
    }
  };

  const handleSynthesizeSingle = async (seg: DubSegment) => {
    if (!project || !seg.translatedText.trim()) return;
    setError(null);
    setSegments((prev) =>
      prev.map((s) => (s.id === seg.id ? { ...s, status: 'synthesizing', error: undefined } : s)),
    );
    try {
      const updated = await synthesizeOne(seg, project.targetLanguage);
      setSegments((prev) => prev.map((s) => (s.id === seg.id ? updated : s)));
      const buf = dubBuffersRef.current.get(seg.id);
      if (buf) {
        const fit = computeSegmentFit(Math.max(0.25, seg.end - seg.start), buf.duration, autoFit);
        void playSingleBuffer(buf, 0, undefined, fit.playbackRate);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voice generation failed.';
      setSegments((prev) =>
        prev.map((s) => (s.id === seg.id ? { ...s, status: 'error', error: msg } : s)),
      );
      setError(msg);
    }
  };

  const handleRetranslateSingle = async (seg: DubSegment) => {
    if (!project || !seg.originalText.trim()) return;
    setError(null);
    setSegments((prev) =>
      prev.map((s) => (s.id === seg.id ? { ...s, status: 'translating', error: undefined } : s)),
    );
    try {
      const res = await retranslateSegments({
        segments: [seg],
        targetLanguage: project.targetLanguage,
        tone: project.tone,
      });
      const match = res.translations.find((t) => t.id === seg.id) ?? res.translations[0];
      if (!match) throw new Error('No translation returned.');
      setSegments((prev) =>
        prev.map((s) =>
          s.id === seg.id
            ? {
                ...s,
                translatedText: match.translatedText,
                emotion: match.emotion ?? s.emotion,
                status: 'idle',
              }
            : s,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Re-translation failed.';
      setSegments((prev) =>
        prev.map((s) => (s.id === seg.id ? { ...s, status: 'error', error: msg } : s)),
      );
      setError(msg);
    }
  };

  const handleRetranslateAll = async (nextLang?: string) => {
    if (!project || segments.length === 0) return;
    const lang = nextLang ?? project.targetLanguage;
    setError(null);
    setTargetLanguage(lang);
    setProject((prev) => (prev ? { ...prev, targetLanguage: lang } : prev));

    // If demo project, instantly load matching demo translations for smooth exploration
    if (project.isDemo && (lang === 'Spanish' || lang === 'French' || lang === 'Japanese')) {
      const updated = buildDemoSegments(lang);
      const assets = await buildDemoAudioAssets(updated, project.duration);
      dubBuffersRef.current = assets.demoBuffers;
      setSegments(updated);
      return;
    }

    setProgress({
      active: true,
      step: `Translating ${segments.length} lines to ${lang}…`,
      current: 0,
      total: 1,
    });
    try {
      const res = await retranslateSegments({
        segments,
        targetLanguage: lang,
        tone: project.tone,
      });
      const map = new Map(res.translations.map((t) => [t.id, t]));
      const nextSegs: DubSegment[] = assignAutoVoices(
        segments.map((s) => {
          const match = map.get(s.id);
          return match
            ? {
                ...s,
                translatedText: match.translatedText,
                emotion: match.emotion ?? s.emotion,
                status: audioMode === 'system' ? ('ready' as const) : ('idle' as const),
                audioSource: audioMode === 'system' ? ('system' as const) : s.audioSource,
              }
            : s;
        }),
      );
      setSegments(nextSegs);
      setProgress({ active: false, step: '', current: 0, total: 0 });
      if (audioMode === 'ai-lite') {
        await synthesizeBatch(nextSegs, lang, 'ai-lite');
      }
    } catch (err) {
      setProgress({ active: false, step: '', current: 0, total: 0 });
      setError(err instanceof Error ? err.message : 'Batch translation failed.');
    }
  };

  const handleExportAudio = async () => {
    if (!project) return;
    const blob = await renderMixedWavBlob({
      duration: project.duration,
      segments,
      dubBuffers: dubBuffersRef.current,
      originalBuffer: originalBufferRef.current,
      originalGain,
      dubGain,
      autoFit,
    });
    const stem = `${sanitizeFilename(project.fileName)}_${sanitizeFilename(project.targetLanguage)}`;
    triggerDownload(blob, `${stem}_dubbed.wav`);
  };

  const handleExportMp4 = async (options: {
    subtitleMode: Exclude<SubtitleMode, 'off'>;
    subtitleStyle: SubtitleStyle;
  }) => {
    if (!project) return;
    const wavBlob = await renderMixedWavBlob({
      duration: project.duration,
      segments,
      dubBuffers: dubBuffersRef.current,
      originalBuffer: originalBufferRef.current,
      originalGain,
      dubGain,
      autoFit,
    });
    const audioBase64 = arrayBufferToBase64(await wavBlob.arrayBuffer());

    let videoBase64: string | undefined;
    let videoExt: string | undefined;
    const sourceFile = sourceFileRef.current;
    if (project.mediaKind === 'video' && sourceFile) {
      if (sourceFile.size > 48 * 1024 * 1024) {
        throw new Error(
          'Video exceeds 48 MB for FFmpeg server export. Please use a shorter or smaller video file.',
        );
      }
      videoBase64 = arrayBufferToBase64(await sourceFile.arrayBuffer());
      const extMatch = /\.([a-z0-9]+)$/i.exec(sourceFile.name);
      videoExt = extMatch ? extMatch[1].toLowerCase() : 'mp4';
    }

    const mp4Blob = await exportMp4ViaServer({
      audioBase64,
      videoBase64,
      videoExt,
      burnSubtitles: true,
      srtContent: formatSRT(segments, options.subtitleMode),
      subtitleStyle: options.subtitleStyle,
      title: project.fileName,
    });

    const stem = `${sanitizeFilename(project.fileName)}_${sanitizeFilename(project.targetLanguage)}`;
    triggerDownload(mp4Blob, `${stem}_dubbed.mp4`);
  };



  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#111318]">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 h-14 bg-white/95 backdrop-blur border-b border-[#E2E5EB] px-4 sm:px-8 flex items-center justify-between gap-3 sm:gap-8">
        {/* Zone 1: Single-line brand wordmark */}
        <button
          type="button"
          onClick={() => (project ? setView('studio') : undefined)}
          className="font-display text-lg font-bold tracking-tight text-[#111318] whitespace-nowrap shrink-0 cursor-pointer"
        >
          DubLite
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        {project ? (
          <nav aria-label="Studio navigation" className="flex items-center gap-4 sm:gap-7 text-sm">
            {(
              [
                { id: 'studio', label: 'Studio' },
                { id: 'script', label: 'Script' },
                { id: 'export', label: 'Export' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={view === item.id ? 'page' : undefined}
                onClick={() => setView(item.id)}
                className={`py-4 border-b-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  view === item.id
                    ? 'border-[#D9381E] text-[#111318]'
                    : 'border-transparent text-[#5A6270] hover:text-[#111318]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        ) : (
          <div className="hidden md:flex items-center gap-6 text-sm text-[#5A6270]">
            <span className="whitespace-nowrap shrink-0">Any video & audio</span>
            <span className="text-[#CFD5DF]" aria-hidden="true">·</span>
            <span className="whitespace-nowrap shrink-0">50+ & custom languages</span>
            <span className="text-[#CFD5DF]" aria-hidden="true">·</span>
            <span className="whitespace-nowrap shrink-0">Instant export</span>
          </div>
        )}

        {/* Zone 3: API key control + primary action */}
        <div className="relative flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={showGeminiKeyPanel}
            onClick={() => setShowGeminiKeyPanel((open) => !open)}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
              geminiApiKey
                ? 'border-[#CDE8D5] bg-[#F4FBF6] text-[#17643A] hover:bg-[#EAF7EE]'
                : 'border-[#E2E5EB] bg-white text-[#3F4652] hover:bg-[#F7F8FA]'
            }`}
          >
            {geminiApiKey ? (
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{geminiApiKey ? 'Gemini key saved' : 'Gemini key'}</span>
            <span className="sm:hidden">{geminiApiKey ? 'Key saved' : 'Key'}</span>
          </button>

          {showGeminiKeyPanel && (
            <div
              role="dialog"
              aria-label="Gemini API key"
              className="absolute right-0 top-full z-50 mt-2 w-[min(90vw,360px)] rounded-xl border border-[#E2E5EB] bg-white p-4 shadow-[0_12px_32px_rgba(17,19,24,0.16)]"
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-[#111318]">Gemini API key</p>
                  <p className="mt-0.5 text-xs text-[#7D8594]">
                    {geminiApiKey ? 'Key is active for this session.' : 'Paste your key to enable AI dubbing.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGeminiKeyPanel(false)}
                  aria-label="Close Gemini key panel"
                  className="rounded-md p-1.5 text-[#7D8594] hover:bg-[#F1F3F6] hover:text-[#111318] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <input
                id="header-gemini-api-key"
                type="password"
                value={geminiApiKey}
                onChange={(event) => {
                  const value = event.target.value;
                  setGeminiApiKey(value);
                  setApiClientGeminiApiKey(value);
                  if (value.trim()) setAudioMode('ai-lite');
                }}
                autoComplete="new-password"
                spellCheck={false}
                placeholder="Paste your Gemini API key"
                className="min-h-[42px] w-full rounded-lg border border-[#E2E5EB] bg-white px-3.5 py-2.5 text-sm text-[#111318] placeholder:text-[#9AA2AE] focus:border-[#111318] focus:outline-none"
              />
              <div className="mt-3 flex items-center justify-between gap-2">
                {geminiApiKey ? (
                  <button
                    type="button"
                    onClick={() => {
                      setGeminiApiKey('');
                      setApiClientGeminiApiKey('');
                    }}
                    className="text-xs font-medium text-[#8F2110] hover:underline cursor-pointer"
                  >
                    Clear key
                  </button>
                ) : (
                  <span className="text-[11px] text-[#7D8594]">Hidden after closing · refresh clears it</span>
                )}
                <button
                  type="button"
                  disabled={!geminiApiKey.trim()}
                  onClick={() => setShowGeminiKeyPanel(false)}
                  className="rounded-lg bg-[#111318] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#252A34] disabled:opacity-40 cursor-pointer"
                >
                  Hide key
                </button>
              </div>
            </div>
          )}

          {project ? (
            <button
              type="button"
              onClick={handleResetProject}
              aria-label="Open new file"
              className="inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#EEF0F4] px-2.5 py-1.5 text-xs font-medium text-[#111318] transition-colors hover:bg-[#E2E5EB] cursor-pointer sm:px-3.5"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New File</span>
              <span className="sm:hidden">New</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleLoadDemo}
              className="min-h-[34px] whitespace-nowrap rounded-lg bg-[#111318] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#252A34] cursor-pointer sm:px-4"
            >
              Try Sample
            </button>
          )}
        </div>
      </header>

      {/* Non-blocking live progress bar */}
      {progress.active && (
        <div role="status" className="bg-[#111318] text-white px-5 sm:px-8 py-2.5">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-4 text-xs">
            <span className="flex items-center gap-2 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D9381E]" aria-hidden="true" />
              <span>{progress.step}</span>
            </span>
            {progress.total > 0 && (
              <span className="font-mono tabular-nums text-white/75">
                {progress.current}/{progress.total}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Dropzone vs Active Studio */}
      {!project ? (
        <DropzoneView
          selectedFile={selectedFile}
          onSelectFile={setSelectedFile}
          targetLanguage={targetLanguage}
          onTargetLanguageChange={setTargetLanguage}
          audioMode={audioMode}
          onAudioModeChange={setAudioMode}
          tone={tone}
          onToneChange={setTone}
          mode={mode}
          onModeChange={setMode}
          onStartDubbing={handleStartDubbing}
          onLoadDemo={handleLoadDemo}
          busy={progress.active}
          error={error}
          onClearError={() => setError(null)}
        />
      ) : (
        <>
          {/* Compact Workspace Toolbar */}
          <div className="border-b border-[#E2E5EB] bg-white px-5 sm:px-8 py-2.5">
            <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
                <span className="font-medium text-[#111318] truncate max-w-[180px] sm:max-w-[260px]">
                  {project.fileName}
                </span>
                <span className="text-[#7D8594]" aria-hidden="true">·</span>
                <span className="text-[#5A6270] whitespace-nowrap">{project.detectedLanguage}</span>
                <span className="text-[#7D8594]" aria-hidden="true">→</span>
                <span className="font-medium text-[#D9381E] whitespace-nowrap">{project.targetLanguage}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="w-44">
                  <LanguagePicker
                    compact
                    align="right"
                    id="studio-target-language"
                    value={project.targetLanguage}
                    onChange={(lang) => {
                      void handleRetranslateAll(lang);
                    }}
                  />
                </div>

                <div
                  role="group"
                  aria-label="Audio dubbing engine"
                  className="inline-flex items-center gap-0.5 p-0.5 bg-[#EEF0F4] rounded-lg h-9"
                >
                  <button
                    type="button"
                    aria-pressed={audioMode === 'system'}
                    onClick={() => {
                      setAudioMode('system');
                      setProject((p) => (p ? { ...p, audioMode: 'system' } : p));
                      void synthesizeBatch(segments, project.targetLanguage, 'system');
                    }}
                    className={`h-8 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
                    onClick={() => {
                      setAudioMode('ai-lite');
                      setProject((p) => (p ? { ...p, audioMode: 'ai-lite' } : p));
                    }}
                    className={`h-8 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      audioMode === 'ai-lite'
                        ? 'bg-white text-[#111318] shadow-xs'
                        : 'text-[#5A6270] hover:text-[#111318]'
                    }`}
                  >
                    AI Lite
                  </button>
                </div>

                <span className="hidden sm:inline text-xs text-[#5A6270] whitespace-nowrap px-1">
                  Auto M/F
                </span>

                <button
                  type="button"
                  disabled={progress.active || segments.length === 0}
                  onClick={() => {
                    if (audioMode === 'system') {
                      setAudioMode('ai-lite');
                      setProject((p) => (p ? { ...p, audioMode: 'ai-lite' } : p));
                    }
                    void synthesizeBatch(segments, project.targetLanguage, 'ai-lite');
                  }}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 text-xs font-semibold text-white bg-[#D9381E] rounded-lg hover:bg-[#BF2F17] disabled:bg-[#DCE0E8] disabled:text-[#7D8594] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${progress.active ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{audioMode === 'system' ? 'Generate AI Audio' : 'Dub All'}</span>
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div className="max-w-7xl mx-auto w-full px-5 sm:px-8 pt-4">
              <div
                role="alert"
                className="flex items-start justify-between gap-3 px-4 py-3 bg-[#FFF4F2] border border-[#F5C2B8] rounded-xl text-sm text-[#8F2110]"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label="Dismiss error"
                  className="text-[#8F2110] hover:opacity-75 p-0.5 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {view === 'studio' && (
            <main className="flex-1 max-w-7xl mx-auto w-full px-5 sm:px-8 py-5 flex flex-col gap-5">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                <div className="lg:col-span-7 flex flex-col">
                  <MediaMonitor
                    mediaKind={project.mediaKind}
                    mediaUrl={mediaUrl}
                    fileName={project.fileName}
                    targetLanguage={project.targetLanguage}
                    detectedLanguage={project.detectedLanguage}
                    isDemo={project.isDemo}
                    videoRef={videoRef}
                    playing={playing}
                    currentTime={currentTime}
                    duration={project.duration}
                    segments={segments}
                    subtitleMode={subtitleMode}
                    onSubtitleModeChange={setSubtitleMode}
                    originalGain={originalGain}
                    dubGain={dubGain}
                    onOriginalGainChange={setOriginalGain}
                    onDubGainChange={setDubGain}
                    onTogglePlay={handleTogglePlay}
                    onSeek={handleSeek}
                    peaks={peaks}
                  />
                </div>

                <div className="lg:col-span-5 flex flex-col min-h-[380px] lg:max-h-[540px]">
                  <SegmentList
                    segments={segments}
                    activeSegmentId={activeSegmentId}
                    autoFit={autoFit}
                    audioMode={audioMode}
                    onSelectSegment={(id) => {
                      setActiveSegmentId(id);
                      const seg = segments.find((s) => s.id === id);
                      if (seg) handleSeek(seg.start);
                    }}
                    onUpdateSegment={handleUpdateSegment}
                    onDeleteSegment={handleDeleteSegment}
                    onAddSegment={handleAddSegment}
                    onPlayDubSegment={handlePlayDubSegment}
                    onPlayOriginalSegment={handlePlayOriginalSegment}
                    onSynthesizeSegment={(seg) => void handleSynthesizeSingle(seg)}
                    onRetranslateSegment={(seg) => void handleRetranslateSingle(seg)}
                    isDemo={project.isDemo}
                  />
                </div>
              </div>

              <WaveformTimeline
                peaks={peaks}
                duration={project.duration}
                currentTime={currentTime}
                segments={segments}
                activeSegmentId={activeSegmentId}
                autoFit={autoFit}
                onAutoFitChange={setAutoFit}
                onSeek={handleSeek}
                onSelectSegment={setActiveSegmentId}
              />
            </main>
          )}

          {view === 'script' && (
            <ScriptView
              segments={segments}
              detectedLanguage={project.detectedLanguage}
              targetLanguage={project.targetLanguage}
              autoFit={autoFit}
              onUpdateSegment={handleUpdateSegment}
              onDeleteSegment={handleDeleteSegment}
              onAddSegment={handleAddSegment}
              onPlayDubSegment={handlePlayDubSegment}
              onSynthesizeSegment={(seg) => void handleSynthesizeSingle(seg)}
              onRetranslateAll={() => void handleRetranslateAll()}
              busy={progress.active}
            />
          )}

          {view === 'export' && (
            <ExportView
              project={project}
              segments={segments}
              exportableCount={
                segments.filter(
                  (s) =>
                    (s.audioSource === 'tts' || s.audioSource === 'demo') &&
                    dubBuffersRef.current.has(s.id),
                ).length
              }
              onExportWav={handleExportAudio}
              onGenerateAiAudio={async () => {
                setAudioMode('ai-lite');
                setProject((p) => (p ? { ...p, audioMode: 'ai-lite' } : p));
                await synthesizeBatch(segments, project.targetLanguage, 'ai-lite');
              }}
              onExportMp4={handleExportMp4}
              ffmpegAvailable={ffmpegAvailable}
              busy={progress.active}
            />
          )}
        </>
      )}
    </div>
  );
}
