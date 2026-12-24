import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimecode,
  formatSubtitleTime,
  parseTimecode,
  computeSegmentFit,
  resolveVoiceLanguageCode,
  validateSegments,
  formatSRT,
  formatVTT,
  findActiveSegment,
  sanitizeFilename,
  encodeWavMono16,
  computeWaveformPeaks,
  buildDemoSegments,
  assignAutoVoices,
  normalizeGender,
  buildSegmentCacheKey,
} from './dubbing';

test('formatTimecode formats seconds to MM:SS.t', () => {
  assert.equal(formatTimecode(0), '00:00.0');
  assert.equal(formatTimecode(3.4), '00:03.4');
  assert.equal(formatTimecode(3.8), '00:03.8');
  assert.equal(formatTimecode(64.24), '01:04.2');
  assert.equal(formatTimecode(-5), '00:00.0');
});

test('formatSubtitleTime formats SRT and VTT timestamps', () => {
  assert.equal(formatSubtitleTime(3661.234, ','), '01:01:01,234');
  assert.equal(formatSubtitleTime(12.5, '.'), '00:00:12.500');
});

test('parseTimecode handles numeric, MM:SS, and HH:MM:SS inputs', () => {
  assert.equal(parseTimecode('12.5'), 12.5);
  assert.equal(parseTimecode('01:15.5'), 75.5);
  assert.equal(parseTimecode('01:00:02'), 3602);
  assert.equal(parseTimecode('bad'), 0);
});

test('computeSegmentFit computes natural speed adjustments and overflow', () => {
  const exact = computeSegmentFit(4, 3.9, true);
  assert.equal(exact.status, 'exact');
  assert.equal(exact.playbackRate, 1);

  const spedUp = computeSegmentFit(4, 4.8, true);
  assert.equal(spedUp.status, 'sped_up');
  assert.equal(spedUp.playbackRate, 1.2);
  assert.equal(spedUp.overflowSec, 0);

  const overflow = computeSegmentFit(2, 4, true, 1.35);
  assert.equal(overflow.status, 'overflow');
  assert.equal(overflow.playbackRate, 1.35);
  assert.ok(overflow.overflowSec > 0);
});

test('resolveVoiceLanguageCode matches known languages and allows custom auto-detect', () => {
  assert.equal(resolveVoiceLanguageCode('Spanish'), 'es-ES');
  assert.equal(resolveVoiceLanguageCode('日本語'), 'ja-JP');
  assert.equal(resolveVoiceLanguageCode('Klingon Dialect'), undefined);
});

test('validateSegments sorts, clamps bounds, drops empty entries, and auto-assigns M/F voices', () => {
  const result = validateSegments(
    [
      { id: 'b', start: 5, end: 8, speaker: 'Speaker 1', gender: 'female', originalText: 'Second', translatedText: 'Segundo' },
      { start: -2, end: 0, speaker: 'Speaker 1', gender: 'female', originalText: 'First', translatedText: 'Primero' },
      { start: 1, end: 2, originalText: '   ', translatedText: '' },
      { start: 18, end: 25, speaker: 'Speaker 2', gender: 'male', originalText: 'Tail', translatedText: 'Final' },
    ],
    20,
    'Puck',
  );
  assert.equal(result.length, 3);
  assert.equal(result[0].start, 0);
  assert.equal(result[0].end, 0.3);
  assert.equal(result[0].voice, 'Kore');
  assert.equal(result[1].id, 'b');
  assert.equal(result[1].voice, 'Kore');
  assert.equal(result[2].end, 20);
  assert.equal(result[2].gender, 'male');
  assert.equal(result[2].voice, 'Puck');
});

test('formatSRT and formatVTT generate valid subtitle text', () => {
  const segs = buildDemoSegments('Spanish').slice(0, 2);
  const srt = formatSRT(segs, 'bilingual');
  assert.ok(srt.includes('1\n00:00:00,200 --> 00:00:03,400'));
  assert.ok(srt.includes(segs[0].translatedText));
  assert.ok(srt.includes(segs[0].originalText));

  const vtt = formatVTT(segs, 'dubbed');
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:00.200 --> 00:00:03.400'));
});

test('findActiveSegment returns matching segment at playhead', () => {
  const segs = buildDemoSegments('Spanish');
  assert.equal(findActiveSegment(segs, 1.0)?.id, 'demo-1');
  assert.equal(findActiveSegment(segs, 3.6), null);
});

test('sanitizeFilename strips extension and unsafe characters', () => {
  assert.equal(sanitizeFilename('My Clip (Final)!.mp4'), 'My_Clip_Final');
  assert.equal(sanitizeFilename('...'), 'dublite_export');
});

test('encodeWavMono16 outputs a valid RIFF WAVE header and payload size', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const wav = encodeWavMono16(samples, 16000);
  assert.equal(wav.byteLength, 44 + samples.length * 2);
  const view = new DataView(wav);
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
  assert.equal(riff, 'RIFF');
  assert.equal(wave, 'WAVE');
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
});

test('computeWaveformPeaks normalizes values between 0.05 and 1', () => {
  const samples = new Float32Array([0, 0.2, 0.8, 0.4, -0.4, 0]);
  const peaks = computeWaveformPeaks(samples, 3);
  assert.equal(peaks.length, 3);
  assert.equal(peaks[1], 1);
  assert.ok(peaks.every((p) => p >= 0.05 && p <= 1));
});

test('normalizeGender and assignAutoVoices map male/female speakers consistently', () => {
  assert.equal(normalizeGender('Male'), 'male');
  assert.equal(normalizeGender('man'), 'male');
  assert.equal(normalizeGender('Female'), 'female');
  assert.equal(normalizeGender(undefined), 'female');

  const assigned = assignAutoVoices([
    { id: '1', start: 0, end: 2, speaker: 'Host', gender: 'male', originalText: 'Hi', translatedText: 'Hola', status: 'idle' },
    { id: '2', start: 2, end: 4, speaker: 'Guest', gender: 'female', originalText: 'Hello', translatedText: 'Hola', status: 'idle' },
    { id: '3', start: 4, end: 6, speaker: 'Host', gender: 'male', originalText: 'Again', translatedText: 'Otra vez', status: 'idle' },
    { id: '4', start: 6, end: 8, speaker: 'Co-Host', gender: 'male', originalText: 'Hey', translatedText: 'Oye', status: 'idle' },
  ]);
  assert.equal(assigned[0].voice, 'Puck');
  assert.equal(assigned[1].voice, 'Kore');
  assert.equal(assigned[2].voice, assigned[0].voice);
  assert.equal(assigned[3].voice, 'Charon');
});

test('buildSegmentCacheKey normalizes whitespace and casing for deduplication', () => {
  const k1 = buildSegmentCacheKey('  Hola   mundo ', 'Spanish', 'Kore');
  const k2 = buildSegmentCacheKey('Hola mundo', 'spanish', 'Kore');
  assert.equal(k1, k2);
});
