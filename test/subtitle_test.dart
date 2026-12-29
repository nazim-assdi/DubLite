import 'package:flutter_test/flutter_test.dart';
import 'package:dublite/models.dart';
import 'package:dublite/services/media_engine.dart';

void main() {
  test('ASS captions include popup animation and word-level highlight', () {
    final segments = [
      DubSegment(
        id: 'line-1',
        start: 1.25,
        end: 3.75,
        speaker: 'Speaker 1',
        gender: 'female',
        originalText: 'Hello there',
        translatedText: 'Hola amigo',
      ),
    ];

    final ass = buildAss(segments, SubtitleMode.dubbed, 'modern');

    expect(ass, contains('[V4+ Styles]'));
    expect(ass, contains('Dialogue: 0,0:00:01.25,0:00:03.75'));
    expect(ass, contains(r'\fad(90,110)'));
    expect(ass, contains(r'\kf'));
    expect(ass, contains('Hola'));
  });

  test('bilingual ASS captions keep original and translated lines', () {
    final segments = [
      DubSegment(
        id: 'line-2',
        start: 0,
        end: 2,
        speaker: 'Speaker 2',
        gender: 'male',
        originalText: 'Good morning',
        translatedText: 'Buenos días',
      ),
    ];

    final ass = buildAss(segments, SubtitleMode.bilingual, 'cinematic');

    expect(ass, contains('Good'));
    expect(ass, contains('Buenos'));
    expect(ass, contains(r'\N'));
  });
}
