import type { DubSegment, SubtitleMode } from '../types';
import { sanitizeFilename } from './dubbing';

export type HyperFramesAspect = '16:9' | '9:16' | '1:1';

export interface HyperFramesOptions {
  projectTitle: string;
  targetLanguage: string;
  duration: number;
  aspectRatio: HyperFramesAspect;
  subtitleMode: SubtitleMode;
  videoFileName?: string;
  audioFileName: string;
  segments: DubSegment[];
}

export function getAspectDimensions(aspect: HyperFramesAspect): { width: number; height: number } {
  if (aspect === '9:16') return { width: 1080, height: 1920 };
  if (aspect === '1:1') return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escapeAttr(input: string): string {
  return escapeHtml(input).replace(/`/g, '&#96;');
}

function safeMediaRef(name: string | undefined): string {
  if (!name) return '';
  const trimmed = name.trim();
  // Strip any directory traversal or protocol prefix, keep simple filename
  const base = trimmed.split(/[\\/]/).pop() || '';
  return base.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Generates a deterministic, self-contained HyperFrames HTML composition (`index.html`)
 * ready for `npx hyperframes preview` and `npx hyperframes render --format mp4`.
 */
export function buildHyperFramesHtml(options: HyperFramesOptions): string {
  const { width, height } = getAspectDimensions(options.aspectRatio);
  const compId = `dublite-${sanitizeFilename(options.projectTitle).toLowerCase()}`;
  const totalDuration = Math.max(1, Number(options.duration.toFixed(2)));
  const videoRef = safeMediaRef(options.videoFileName);
  const audioRef = safeMediaRef(options.audioFileName) || 'dubbed_audio.wav';
  const sorted = [...options.segments].sort((a, b) => a.start - b.start);

  const fontSize = options.aspectRatio === '9:16' ? 46 : options.aspectRatio === '1:1' ? 38 : 42;
  const origFontSize = Math.round(fontSize * 0.68);
  const bottomOffset = options.aspectRatio === '9:16' ? 180 : 88;

  const subtitleClips =
    options.subtitleMode === 'off'
      ? ''
      : sorted
          .map((seg, i) => {
            const start = Math.max(0, Number(seg.start.toFixed(2)));
            const dur = Math.max(0.3, Number((seg.end - seg.start).toFixed(2)));
            const dubText = escapeHtml(seg.translatedText || seg.originalText);
            const origText = escapeHtml(seg.originalText);
            const showOrigLine =
              options.subtitleMode === 'bilingual' &&
              seg.originalText.trim() &&
              seg.originalText.trim() !== seg.translatedText.trim();
            const primaryText = options.subtitleMode === 'original' ? origText : dubText;

            return `    <div id="sub-${i}" class="clip subtitle-clip" data-start="${start}" data-duration="${dur}" data-track-index="2">
      <div class="subtitle-box">
        <p class="subtitle-main">${primaryText}</p>${showOrigLine ? `\n        <p class="subtitle-orig">${origText}</p>` : ''}
      </div>
    </div>`;
          })
          .join('\n');

  const gsapTweens =
    options.subtitleMode === 'off'
      ? ''
      : sorted
          .map((seg, i) => {
            const start = Math.max(0, Number(seg.start.toFixed(2)));
            const end = Math.max(start + 0.3, Number(seg.end.toFixed(2)));
            const fadeDur = Math.min(0.18, Number(((end - start) / 4).toFixed(2)));
            return `      tl.fromTo("#sub-${i}", { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: ${fadeDur}, ease: "power2.out" }, ${start});
      tl.to("#sub-${i}", { opacity: 0, y: -8, duration: ${fadeDur}, ease: "power2.in" }, ${Math.max(start + fadeDur, Number((end - fadeDur).toFixed(2)))});`;
          })
          .join('\n');

  const visualLayer = videoRef
    ? `    <video id="source-video" class="clip media-layer" data-start="0" data-duration="${totalDuration}" data-track-index="0" src="${escapeAttr(videoRef)}" muted playsinline></video>`
    : `    <div id="audio-stage" class="clip audio-stage" data-start="0" data-duration="${totalDuration}" data-track-index="0">
      <div class="stage-meta">${escapeHtml(options.targetLanguage)} Dub</div>
      <h1 class="stage-title">${escapeHtml(options.projectTitle)}</h1>
    </div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(options.projectTitle)} — ${escapeHtml(options.targetLanguage)} (HyperFrames)</title>
  <!-- Render with: npx hyperframes render --format mp4 --output ${escapeAttr(sanitizeFilename(options.projectTitle))}_${escapeAttr(sanitizeFilename(options.targetLanguage))}.mp4 -->
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #0e1016;
      font-family: "DM Sans", system-ui, -apple-system, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
    }
    #root {
      position: relative;
      width: ${width}px;
      height: ${height}px;
      overflow: hidden;
      background: #14171f;
    }
    .clip {
      position: absolute;
    }
    .media-layer {
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .audio-stage {
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 80px;
      background: radial-gradient(circle at 50% 42%, #242936 0%, #14171f 68%);
      color: #ffffff;
    }
    .stage-meta {
      font-size: 24px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #d9381e;
      margin-bottom: 18px;
    }
    .stage-title {
      font-size: 56px;
      font-weight: 700;
      max-width: 82%;
      line-height: 1.15;
    }
    .subtitle-clip {
      left: 0;
      right: 0;
      bottom: ${bottomOffset}px;
      display: flex;
      justify-content: center;
      padding: 0 72px;
      opacity: 0;
      pointer-events: none;
    }
    .subtitle-box {
      max-width: 88%;
      background: rgba(14, 16, 22, 0.82);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 16px;
      padding: 20px 32px;
      text-align: center;
    }
    .subtitle-main {
      color: #ffffff;
      font-size: ${fontSize}px;
      font-weight: 600;
      line-height: 1.28;
    }
    .subtitle-orig {
      color: rgba(255, 255, 255, 0.72);
      font-size: ${origFontSize}px;
      font-weight: 400;
      line-height: 1.3;
      margin-top: 8px;
    }
  </style>
  <script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js"></script>
</head>
<body>
  <div
    id="root"
    data-composition-id="${escapeAttr(compId)}"
    data-start="0"
    data-duration="${totalDuration}"
    data-width="${width}"
    data-height="${height}"
  >
${visualLayer}
    <audio id="dubbed-audio" class="clip" data-start="0" data-duration="${totalDuration}" data-track-index="1" src="${escapeAttr(audioRef)}"></audio>
${subtitleClips}
  </div>
  <script>
    (function () {
      const tl = gsap.timeline({ paused: true });
${gsapTweens || '      // No subtitle animations configured'}
      window.__timelines = window.__timelines || {};
      window.__timelines[${JSON.stringify(compId)}] = tl;
    })();
  </script>
</body>
</html>
`;
}
