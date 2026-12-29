import 'dart:typed_data';
import 'dart:io';
import 'dart:math' as math;

import 'package:ffmpeg_kit_flutter_new_video/ffmpeg_kit.dart';
import 'package:ffmpeg_kit_flutter_new_video/return_code.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../models.dart';

class NativeMediaEngine {
  Future<Directory> _workspace() async {
    final root = await getApplicationSupportDirectory();
    final dir = Directory(p.join(root.path, 'DubLite', 'sessions'));
    if (!await dir.exists()) await dir.create(recursive: true);
    return dir;
  }

  Future<String> copyIntoWorkspace(String sourcePath, String fileName) async {
    final dir = await _workspace();
    final safeName = fileName.replaceAll(RegExp(r'[^A-Za-z0-9._-]'), '_');
    final destination = p.join(dir.path, DateTime.now().microsecondsSinceEpoch.toString() + '_' + safeName);
    await File(sourcePath).copy(destination);
    return destination;
  }

  Future<({String audioPath, double duration})> extractAudio(String sourcePath) async {
    final dir = await _workspace();
    final out = p.join(dir.path, 'source_audio_' + DateTime.now().microsecondsSinceEpoch.toString() + '.wav');
    final args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', sourcePath,
      '-map', '0:a:0',
      '-vn', '-ac', '1', '-ar', '16000',
      '-c:a', 'pcm_s16le',
      out,
    ];
    await _run(args, 'Audio extraction');
    final bytes = await File(out).readAsBytes();
    if (bytes.length < 44) throw Exception('The selected file has no readable audio track.');
    final duration = _wavDurationFromBytes(bytes);
    if (duration <= 0) throw Exception('Could not determine the audio duration.');
    return (audioPath: out, duration: duration);
  }

  Future<String> writeTtsAudio(List<int> bytes, String segmentId) async {
    final dir = await _workspace();
    final name = segmentId.replaceAll(RegExp(r'[^A-Za-z0-9_-]'), '_');
    final path = p.join(dir.path, 'voice_' + name + '.wav');
    await File(path).writeAsBytes(bytes, flush: true);
    return path;
  }

  Future<double> wavDuration(String filePath) async {
    final bytes = await File(filePath).readAsBytes();
    return _wavDurationFromBytes(bytes);
  }

  // WAV files can contain optional chunks before the audio data. Find the
  // actual fmt/data chunks instead of assuming the data size is always at byte 40.
  double _wavDurationFromBytes(Uint8List bytes) {
    if (bytes.length < 44) return 0;
    final header = String.fromCharCodes(bytes.sublist(0, 4));
    if (header != 'RIFF' && header != 'RF64') return 0;

    final view = ByteData.view(bytes.buffer, bytes.offsetInBytes, bytes.length);
    var byteRate = 0;
    var offset = 12;

    while (offset + 8 <= bytes.length) {
      final chunkId = String.fromCharCodes(bytes.sublist(offset, offset + 4));
      final declaredSize = view.getUint32(offset + 4, Endian.little);
      final dataStart = offset + 8;
      final availableSize = bytes.length - dataStart;

      if (chunkId == 'fmt ' && declaredSize >= 12 && dataStart + 12 <= bytes.length) {
        byteRate = view.getUint32(dataStart + 8, Endian.little);
      }

      if (chunkId == 'data') {
        final dataSize = declaredSize == 0xFFFFFFFF
            ? availableSize
            : math.min(declaredSize, availableSize).toInt();
        return byteRate > 0 && dataSize > 0 ? dataSize / byteRate : 0;
      }

      if (declaredSize == 0xFFFFFFFF) break;
      final nextOffset = dataStart + declaredSize + (declaredSize.isOdd ? 1 : 0);
      if (nextOffset <= offset || nextOffset > bytes.length) break;
      offset = nextOffset;
    }
    return 0;
  }

  Future<String> renderMix({
    required List<DubSegment> segments,
    required double duration,
    required double originalGain,
    required String originalAudioPath,
  }) async {
    final ready = segments.where((s) => s.audioPath != null && s.translatedText.trim().isNotEmpty).toList();
    if (ready.isEmpty) throw Exception('Generate AI voice tracks before mixing the audio.');
    final dir = await _workspace();
    final output = p.join(dir.path, 'dublite_mix_' + DateTime.now().microsecondsSinceEpoch.toString() + '.wav');

    final args = <String>['-y', '-hide_banner', '-loglevel', 'error'];
    for (final segment in ready) {
      args.addAll(['-i', segment.audioPath!]);
    }
    final includeOriginal = originalGain > 0.001;
    if (includeOriginal) args.addAll(['-i', originalAudioPath]);

    final chains = <String>[];
    final labels = <String>[];
    for (var i = 0; i < ready.length; i++) {
      final segment = ready[i];
      final slot = segment.slotDuration;
      final audioLength = segment.audioDuration > 0
          ? segment.audioDuration
          : await wavDuration(segment.audioPath!);
      final desiredRate = audioLength > slot * 1.04
          ? math.min(1.08, audioLength / slot).toDouble()
          : 1.0;
      final delay = (segment.start * 1000).round();
      final label = 'v' + i.toString();
      final tempo = desiredRate > 1.001 ? 'atempo=' + desiredRate.toStringAsFixed(3) + ',' : '';
      chains.add('[' + i.toString() + ':a]aresample=24000,aformat=channel_layouts=mono,' + tempo +
          'adelay=' + delay.toString() + '|' + delay.toString() + '[' + label + ']');
      labels.add('[' + label + ']');
    }
    if (includeOriginal) {
      final index = ready.length;
      chains.add('[' + index.toString() + ':a]volume=' + originalGain.toStringAsFixed(3) +
          ',aresample=24000,aformat=channel_layouts=mono[original]');
      labels.add('[original]');
    }

    chains.add(labels.join() + 'amix=inputs=' + labels.length.toString() +
        ':duration=longest:normalize=0,alimiter=limit=0.96[out]');
    args.addAll([
      '-filter_complex', chains.join(';'),
      '-map', '[out]',
      '-t', duration.toStringAsFixed(3),
      '-ar', '24000', '-ac', '1',
      '-c:a', 'pcm_s16le',
      output,
    ]);
    await _run(args, 'Audio mix');
    return output;
  }

  Future<String> renderMp4({
    required DubProject project,
    required String mixedWavPath,
    required String assText,
    required bool coverOriginalText,
    required double coverHeightFraction,
  }) async {
    final dir = await _workspace();
    final assPath = p.join(dir.path, 'captions_' + DateTime.now().microsecondsSinceEpoch.toString() + '.ass');
    await File(assPath).writeAsString(assText, flush: true);
    final output = p.join(dir.path, 'dublite_export_' + DateTime.now().microsecondsSinceEpoch.toString() + '.mp4');
    final subtitlePath = _escapeFilterPath(assPath);
    final subtitleFilter = "ass=filename='$subtitlePath'";
    final clampedCover = coverHeightFraction.clamp(0.12, 0.32).toDouble();
    final coverFilter = coverOriginalText
        ? 'drawbox=x=0:y=ih*(1-' + clampedCover.toStringAsFixed(3) +
            '):w=iw:h=ih*' + clampedCover.toStringAsFixed(3) +
            ':color=0x0B111A:t=fill,'
        : '';
    final args = <String>['-y', '-hide_banner', '-loglevel', 'error'];

    if (project.sourceIsVideo) {
      args.addAll(['-i', project.sourcePath, '-i', mixedWavPath]);
      args.addAll([
        '-map', '0:v:0', '-map', '1:a:0',
        '-vf', coverFilter + subtitleFilter,
        '-c:v', 'mpeg4', '-q:v', '3', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k',
        '-movflags', '+faststart', '-shortest',
      ]);
    } else {
      args.addAll([
        '-f', 'lavfi', '-i', 'color=c=0x171A1F:s=1280x720:r=30',
        '-i', mixedWavPath,
        '-filter_complex',
        "[1:a]showwaves=s=1120x240:mode=cline:colors=0xD96843:rate=30[w];" +
            "[0:v][w]overlay=(W-w)/2:(H-h)/2," + coverFilter + subtitleFilter + "[v]",
        '-map', '[v]', '-map', '1:a:0',
        '-c:v', 'mpeg4', '-q:v', '4', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k',
        '-movflags', '+faststart', '-shortest',
      ]);
    }
    args.addAll(['-t', project.duration.toStringAsFixed(3), output]);
    await _run(args, 'MP4 export');
    if (!await File(output).exists() || await File(output).length() < 1024) {
      throw Exception('FFmpeg did not produce a valid MP4 file.');
    }
    return output;
  }

  String _escapeFilterPath(String value) {
    return value.replaceAll(r'\', '/').replaceAll(':', r'\:').replaceAll("'", r"\'");
  }

  Future<void> _run(List<String> args, String label) async {
    final session = await FFmpegKit.executeWithArguments(args);
    final code = await session.getReturnCode();
    if (!ReturnCode.isSuccess(code)) {
      final logs = (await session.getOutput()) ?? '';
      final useful = logs.trim().split('\n').where((line) => line.trim().isNotEmpty).toList();
      final start = math.max(0, useful.length - 5).toInt();
      final details = useful.isEmpty ? '' : '\n' + useful.skip(start).join('\n');
      throw Exception(label + ' failed.' + details);
    }
  }
}

String buildAss(List<DubSegment> segments, SubtitleMode mode, String styleId) {
  final style = _assStyle(styleId);
  final buffer = StringBuffer()
    ..writeln('[Script Info]')
    ..writeln('Title: DubLite Smart Pop Captions')
    ..writeln('ScriptType: v4.00+')
    ..writeln('WrapStyle: 2')
    ..writeln('ScaledBorderAndShadow: yes')
    ..writeln('PlayResX: 1920')
    ..writeln('PlayResY: 1080')
    ..writeln()
    ..writeln('[V4+ Styles]')
    ..writeln('Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding')
    ..writeln('Style: Default,' + style)
    ..writeln()
    ..writeln('[Events]')
    ..writeln('Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');

  for (final segment in segments) {
    final raw = switch (mode) {
      SubtitleMode.dubbed => segment.translatedText,
      SubtitleMode.original => segment.originalText,
      SubtitleMode.bilingual => segment.originalText + '\n' + segment.translatedText,
    };
    final text = _assKaraokeText(raw, segment.end - segment.start);
    if (text.trim().isEmpty) continue;
    final start = _assTime(segment.start);
    final end = _assTime(segment.end);
    const popup = r'{\an2\fad(90,110)\t(0,100,\fscx112\fscy112)\t(100,180,\fscx100\fscy100)}';
    buffer.writeln('Dialogue: 0,' + start + ',' + end + ',Default,,0,0,0,,' + popup + text);
  }
  return buffer.toString();
}

String _assStyle(String id) {
  switch (id) {
    case 'cinematic':
      return 'Arial,25,&H00F4F0E8,&H0000D7FF,&H0010141E,&H500B111A,0,0,0,0,100,100,0,0,1,2.2,1.5,2,50,50,52,1';
    case 'bold':
      return 'Arial,31,&H00FFFFFF,&H0000C8FF,&H000A0E14,&H300B111A,-1,0,0,0,100,100,0,0,3,10,1.4,2,48,48,54,1';
    case 'minimal':
      return 'Arial,23,&H00FFFFFF,&H0000D7FF,&H00101010,&HFF0B111A,0,0,0,0,100,100,0,0,1,2,0.8,2,48,48,38,1';
    default:
      return 'Arial,28,&H00FFFFFF,&H0000C8FF,&H000A0E14,&H380B111A,-1,0,0,0,100,100,0,0,3,9,1.8,2,48,48,50,1';
  }
}

String _assKaraokeText(String value, double durationSeconds) {
  final normalized = value
      .replaceAll('\\r', '')
      .replaceAll('{', r'\{')
      .replaceAll('}', r'\}')
      .trim();
  if (normalized.isEmpty) return '';
  final lines = normalized.split('\\n');
  final plainWords = <String>[];
  for (final line in lines) {
    plainWords.addAll(line.trim().split(RegExp(r'\\s+')).where((word) => word.isNotEmpty));
  }
  if (plainWords.isEmpty) return '';

  final weights = plainWords.map((word) => word.length.clamp(1, 18).toInt()).toList();
  final totalWeight = weights.fold<int>(0, (sum, item) => sum + item);
  final totalCs = (durationSeconds.clamp(0.25, 90) * 100).round();
  var used = 0;
  var wordIndex = 0;
  final outputLines = <String>[];
  for (final line in lines) {
    final words = line.trim().split(RegExp(r'\\s+')).where((word) => word.isNotEmpty).toList();
    final rendered = <String>[];
    for (final word in words) {
      final weight = weights[wordIndex];
      final part = wordIndex == plainWords.length - 1
          ? math.max(1, totalCs - used)
          : math.max(1, (totalCs * weight / totalWeight).round());
      used += part;
      rendered.add(r'\kf' + part.toString() + word);
      wordIndex++;
    }
    outputLines.add(rendered.join(' '));
  }
  return outputLines.join(r'\N');
}

String _assTime(double seconds) {
  final centiseconds = (seconds.clamp(0, 86400) * 100).round();
  final hours = centiseconds ~/ 360000;
  final minutes = (centiseconds % 360000) ~/ 6000;
  final wholeSeconds = (centiseconds % 6000) ~/ 100;
  final fraction = centiseconds % 100;
  return hours.toString() + ':' +
      minutes.toString().padLeft(2, '0') + ':' +
      wholeSeconds.toString().padLeft(2, '0') + '.' +
      fraction.toString().padLeft(2, '0');
}

String buildSrt(List<DubSegment> segments, SubtitleMode mode) {
  final lines = <String>[];
  var number = 1;
  for (final segment in segments) {
    final text = switch (mode) {
      SubtitleMode.dubbed => segment.translatedText,
      SubtitleMode.original => segment.originalText,
      SubtitleMode.bilingual => segment.originalText + '\n' + segment.translatedText,
    };
    lines.add(number.toString());
    lines.add(_srtTime(segment.start) + ' --> ' + _srtTime(segment.end));
    lines.add(text.trim());
    lines.add('');
    number++;
  }
  return lines.join('\r\n');
}

String _srtTime(double value) {
  final milliseconds = (value * 1000).round();
  final hours = milliseconds ~/ 3600000;
  final minutes = (milliseconds % 3600000) ~/ 60000;
  final seconds = (milliseconds % 60000) ~/ 1000;
  final millis = milliseconds % 1000;
  return hours.toString().padLeft(2, '0') + ':' +
      minutes.toString().padLeft(2, '0') + ':' +
      seconds.toString().padLeft(2, '0') + ',' +
      millis.toString().padLeft(3, '0');
}
