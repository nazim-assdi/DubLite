import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHyperFramesHtml, escapeHtml, getAspectDimensions } from './hyperframes';
import { buildDemoSegments } from './dubbing';

test('getAspectDimensions returns expected HyperFrames canvas dimensions', () => {
  assert.deepEqual(getAspectDimensions('16:9'), { width: 1920, height: 1080 });
  assert.deepEqual(getAspectDimensions('9:16'), { width: 1080, height: 1920 });
  assert.deepEqual(getAspectDimensions('1:1'), { width: 1080, height: 1080 });
});

test('escapeHtml neutralizes script tags and quotes', () => {
  assert.equal(escapeHtml('<script>"alert(\'x\')&"</script>'), '&lt;script&gt;&quot;alert(&#39;x&#39;)&amp;&quot;&lt;/script&gt;');
});

test('buildHyperFramesHtml produces valid deterministic composition markup', () => {
  const segs = buildDemoSegments('Spanish').slice(0, 2);
  segs[0].translatedText = 'Hola <mundo> & amigos';

  const html = buildHyperFramesHtml({
    projectTitle: 'Demo Clip.mp4',
    targetLanguage: 'Spanish',
    duration: 10,
    aspectRatio: '16:9',
    subtitleMode: 'bilingual',
    videoFileName: '../unsafe/Demo Clip.mp4',
    audioFileName: 'demo_spanish_dubbed.wav',
    segments: segs,
  });

  assert.ok(html.includes('data-composition-id="dublite-demo_clip"'));
  assert.ok(html.includes('data-width="1920"'));
  assert.ok(html.includes('data-height="1080"'));
  assert.ok(html.includes('src="Demo_Clip.mp4"'));
  assert.ok(html.includes('src="demo_spanish_dubbed.wav"'));
  assert.ok(html.includes('Hola &lt;mundo&gt; &amp; amigos'));
  assert.ok(!html.includes('<mundo>'));
  assert.ok(html.includes('gsap.timeline({ paused: true })'));
  assert.ok(html.includes('window.__timelines["dublite-demo_clip"] = tl;'));
  assert.ok(html.includes('class="subtitle-orig"'));
});

test('buildHyperFramesHtml handles audio-only stage and subtitles off', () => {
  const html = buildHyperFramesHtml({
    projectTitle: 'Podcast Episode',
    targetLanguage: 'French',
    duration: 16,
    aspectRatio: '9:16',
    subtitleMode: 'off',
    audioFileName: 'podcast_fr.wav',
    segments: buildDemoSegments('French'),
  });

  assert.ok(html.includes('data-width="1080"'));
  assert.ok(html.includes('data-height="1920"'));
  assert.ok(html.includes('id="audio-stage"'));
  assert.ok(!html.includes('id="sub-0"'));
});
