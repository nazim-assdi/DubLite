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
    required String srtText,
    required String subtitleStyle,
  }) async {
    final dir = await _workspace();
    final srtPath = p.join(dir.path, 'captions_' + DateTime.now().microsecondsSinceEpoch.toString() + '.srt');
    await File(srtPath).writeAsString(srtText, flush: true);
    final output = p.join(dir.path, 'dublite_export_' + DateTime.now().microsecondsSinceEpoch.toString() + '.mp4');
    final style = _style(subtitleStyle);
    final subtitlePath = _escapeFilterPath(srtPath);
    final args = <String>['-y', '-hide_banner', '-loglevel', 'error'];

    if (project.sourceIsVideo) {
      args.addAll(['-i', project.sourcePath, '-i', mixedWavPath]);
      args.addAll([
        '-map', '0:v:0', '-map', '1:a:0',
        '-vf', "subtitles=filename='$subtitlePath':force_style='$style'",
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
            "[0:v][w]overlay=(W-w)/2:(H-h)/2,subtitles=filename='$subtitlePath':force_style='$style'[v]",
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

  String _style(String id) {
    switch (id) {
      case 'cinematic':
        return 'FontName=Arial,FontSize=23,Bold=0,PrimaryColour=&H00D9E9F4,OutlineColour=&H00111111,BorderStyle=1,Outline=2,Shadow=3,MarginV=50,Alignment=2';
      case 'bold':
        return 'FontName=Arial,FontSize=27,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00101010,BackColour=&H99000000,BorderStyle=3,Outline=1,Shadow=1,MarginV=48,Alignment=2';
      case 'minimal':
        return 'FontName=Arial,FontSize=20,Bold=0,PrimaryColour=&H00FFFFFF,OutlineColour=&H00202020,BorderStyle=1,Outline=1,Shadow=1,MarginV=34,Alignment=2';
      default:
        return 'FontName=Arial,FontSize=23,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H00141414,BorderStyle=1,Outline=2,Shadow=2,MarginV=42,Alignment=2';
    }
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
