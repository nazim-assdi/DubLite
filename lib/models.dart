enum SubtitleMode { dubbed, bilingual, original }

class DubSegment {
  DubSegment({
    required this.id,
    required this.start,
    required this.end,
    required this.speaker,
    required this.gender,
    required this.originalText,
    required this.translatedText,
    this.emotion = '',
    this.voice = 'Kore',
    this.audioPath,
    this.audioDuration = 0,
  });

  final String id;
  final double start;
  final double end;
  final String speaker;
  final String gender;
  final String originalText;
  String translatedText;
  final String emotion;
  String voice;
  String? audioPath;
  double audioDuration;

  double get slotDuration => (end - start).clamp(0.25, 3600).toDouble();

  factory DubSegment.fromJson(Map<String, dynamic> json, int index) {
    final startValue = (json['start'] as num?)?.toDouble() ?? 0;
    final endValue = (json['end'] as num?)?.toDouble() ?? startValue + 2;
    final safeStart = startValue.clamp(0.0, 86400.0).toDouble();
    final safeEnd = endValue.clamp(safeStart + 0.1, 86400.0).toDouble();
    final rawGender = (json['gender'] ?? '').toString().toLowerCase();
    final gender = rawGender.contains('female') || rawGender == 'f'
        ? 'female'
        : rawGender.contains('male') || rawGender == 'm' ? 'male' : 'female';
    return DubSegment(
      id: (json['id'] as String?)?.trim().isNotEmpty == true
          ? json['id'] as String
          : 'line-' + (index + 1).toString(),
      start: safeStart,
      end: safeEnd,
      speaker: (json['speaker'] as String?)?.trim().isNotEmpty == true
          ? (json['speaker'] as String).trim()
          : 'Speaker 1',
      gender: gender,
      originalText: (json['originalText'] as String?) ?? '',
      translatedText: (json['translatedText'] as String?) ?? '',
      emotion: (json['emotion'] as String?) ?? '',
    );
  }
}

class DubProject {
  DubProject({
    required this.sourcePath,
    required this.sourceName,
    required this.sourceIsVideo,
    required this.audioPath,
    required this.duration,
    required this.detectedLanguage,
    required this.targetLanguage,
    required this.segments,
  });

  final String sourcePath;
  final String sourceName;
  final bool sourceIsVideo;
  final String audioPath;
  final double duration;
  final String detectedLanguage;
  String targetLanguage;
  List<DubSegment> segments;
  String? mixedWavPath;
  double originalGain = 0;
}
