import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:http/http.dart' as http;

import '../models.dart';

class GeminiService {
  static const _base = 'https://generativelanguage.googleapis.com';
  static const _textModels = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'];
  static const _ttsModels = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];

  String _apiKey = '';

  void setApiKey(String value) => _apiKey = value.trim();

  void _requireKey() {
    if (_apiKey.isEmpty) {
      throw Exception('Enter your Gemini API key in the top-right corner first.');
    }
  }

  Future<Map<String, dynamic>> _post(String version, String model, Map<String, dynamic> body) async {
    _requireKey();
    final response = await http.post(
      Uri.parse('$_base/$version/interactions'),
      headers: {'Content-Type': 'application/json', 'x-goog-api-key': _apiKey},
      body: jsonEncode({'model': model, ...body}),
    ).timeout(const Duration(minutes: 4));

    Map<String, dynamic> data = {};
    try { data = jsonDecode(response.body) as Map<String, dynamic>; } catch (_) {}
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final error = data['error'] is Map ? data['error']['message'] : null;
      throw GeminiRequestException(error?.toString() ??
          'Gemini request failed with HTTP ' + response.statusCode.toString(), response.statusCode);
    }
    if (data['status'] == 'failed') {
      final message = _errorText(data);
      throw GeminiRequestException(message, _failureStatus(data, message));
    }
    return data;
  }

  String _errorText(Map<String, dynamic> data) {
    if (data['error'] is Map) return (data['error']['message'] ?? 'Gemini request failed').toString();
    if (data['errors'] is List && (data['errors'] as List).isNotEmpty) {
      final first = (data['errors'] as List).first;
      if (first is Map && first['message'] != null) return first['message'].toString();
    }
    return 'Gemini request failed.';
  }

  int _failureStatus(Map<String, dynamic> data, String message) {
    final error = data['error'];
    if (error is Map) {
      for (final key in ['code', 'status_code', 'statusCode']) {
        final value = error[key];
        if (value is int) return value;
        final parsed = int.tryParse(value?.toString() ?? '');
        if (parsed != null && parsed >= 100) return parsed;
      }
    }
    return _looksLikeTemporaryFailure(message) ? 503 : 400;
  }

  bool _looksLikeTemporaryFailure(String message) {
    final value = message.toLowerCase();
    return value.contains('high demand') ||
        value.contains('overloaded') || value.contains('overload') ||
        value.contains('temporarily unavailable') || value.contains('service unavailable') ||
        value.contains('resource_exhausted') || value.contains('quota') ||
        value.contains('rate limit') || value.contains('try again later') ||
        value.contains('internal server error');
  }

  bool _isRetryable(Object error) {
    if (error is GeminiRequestException) {
      final status = error.status;
      if (status == 408 || status == 425 || status == 429 || (status >= 500 && status <= 599)) {
        return true;
      }
    }
    if (error is TimeoutException || error is SocketException || error is http.ClientException) {
      return true;
    }
    return _looksLikeTemporaryFailure(error.toString());
  }

  Future<Map<String, dynamic>> _fallback(
    List<String> models,
    String version,
    Map<String, dynamic> Function(String model) build,
  ) async {
    Object? last;
    const retriesPerModel = 2;

    for (var modelIndex = 0; modelIndex < models.length; modelIndex++) {
      final model = models[modelIndex];
      for (var attempt = 0; attempt <= retriesPerModel; attempt++) {
        try {
          return await _post(version, model, build(model));
        } catch (error) {
          last = error;
          if (!_isRetryable(error)) rethrow;
          if (attempt < retriesPerModel) {
            final backoffMs = 1000 * (1 << attempt);
            final jitterMs = Random().nextInt(400);
            await Future.delayed(Duration(milliseconds: backoffMs + jitterMs));
          }
        }
      }
      // The current model stayed unavailable after retries; try the next supported model.
    }
    throw last ?? Exception('Gemini models are temporarily unavailable. Please try again later.');
  }

  String _outputText(Map<String, dynamic> result) {
    if (result['output_text'] is String) return (result['output_text'] as String).trim();
    final steps = result['steps'];
    if (steps is List) {
      final chunks = <String>[];
      for (final step in steps) {
        if (step is! Map || step['type'] != 'model_output') continue;
        final content = step['content'];
        if (content is! List) continue;
        for (final block in content) {
          if (block is Map && block['type'] == 'text' && block['text'] is String) {
            chunks.add(block['text'] as String);
          }
        }
      }
      return chunks.join('\n').trim();
    }
    return '';
  }

  Map<String, dynamic> _parseJson(String raw) {
    var text = raw.trim();
    final fence = String.fromCharCode(96) * 3;
    if (text.startsWith(fence)) {
      text = text.substring(fence.length);
      text = text.replaceFirst(RegExp(r'^(?:json)?\s*', caseSensitive: false), '');
      if (text.endsWith(fence)) text = text.substring(0, text.length - fence.length);
    }
    try {
      final value = jsonDecode(text.trim());
      return value is Map<String, dynamic> ? value : {};
    } catch (_) {
      return {};
    }
  }

  static const _segmentSchema = {
    'type': 'object',
    'properties': {
      'detectedLanguage': {'type': 'string'},
      'segments': {
        'type': 'array',
        'items': {
          'type': 'object',
          'properties': {
            'id': {'type': 'string'}, 'start': {'type': 'number'}, 'end': {'type': 'number'},
            'speaker': {'type': 'string'}, 'gender': {'type': 'string', 'enum': ['male', 'female']},
            'originalText': {'type': 'string'}, 'translatedText': {'type': 'string'}, 'emotion': {'type': 'string'},
          },
          'required': ['start', 'end', 'speaker', 'gender', 'originalText', 'translatedText'],
        },
      },
    },
    'required': ['detectedLanguage', 'segments'],
  };

  Future<({String detectedLanguage, List<DubSegment> segments})> transcribeAndTranslate({
    required String audioBase64,
    required String targetLanguage,
    required double duration,
    required String tone,
    required bool precision,
  }) async {
    _requireKey();
    if (audioBase64.length > 28 * 1024 * 1024) {
      throw Exception('Audio is too large for direct Gemini upload. Try a shorter clip.');
    }
    final prompt = [
      'Act as a professional film dubbing adapter, dialogue editor and voice director.',
      'Listen to the whole audio carefully. Identify every audible speaker and preserve the true order, pauses, breaths, interruptions and overlaps.',
      'Target dubbing language: ' + targetLanguage + '.',
      'Delivery style: ' + tone + '. Use fluent native spoken dialogue, idiomatic word order and believable everyday phrasing. Preserve meaning, humour, names, facts, relationships and subtext.',
      'Create one segment for a complete natural utterance or thought, normally 2 to 8 seconds. Split only at a real pause, breath, speaker change or new thought. Never cut a sentence or phrase in half.',
      'Use precise timestamps at the actual beginning and end of spoken words. Leave genuine silence between turns.',
      'Keep each translation close to the original speaking duration. Prefer concise natural adaptation over unnaturally fast speech.',
      'Use stable speaker labels for the same person throughout the clip. Determine each voice gender from audible speech and keep it consistent.',
      'Every translatedText must contain only the selected target language. Do not include bilingual alternatives, transliteration, speaker labels or stage directions.',
      'Give a short restrained voice-acting cue grounded in the audible emotion. Use neutral conversational delivery when unclear.',
      'Return all meaningful spoken dialogue, including short replies and reactions.',
      'Media duration: ' + duration.toStringAsFixed(2) + ' seconds. No segment may end after this time.',
    ].join('\n');

    final result = await _fallback(_textModels, 'v1', (model) => {
      'system_instruction': 'You are an expert screen-dubbing director. Return accurate dialogue adaptations and timestamps as JSON only.',
      'input': [
        {'type': 'audio', 'mime_type': 'audio/wav', 'data': audioBase64},
        {'type': 'text', 'text': prompt},
      ],
      'generation_config': {'thinking_level': precision ? 'medium' : 'low'},
      'response_format': {'type': 'text', 'mime_type': 'application/json', 'schema': _segmentSchema},
      'store': false,
    });

    final decoded = _parseJson(_outputText(result));
    final rawSegments = decoded['segments'];
    if (rawSegments is! List || rawSegments.isEmpty) {
      throw Exception('No clear spoken dialogue was detected. Try a clearer audio/video file.');
    }
    final segments = <DubSegment>[];
    for (var i = 0; i < rawSegments.length; i++) {
      final entry = rawSegments[i];
      if (entry is! Map) continue;
      final segment = DubSegment.fromJson(Map<String, dynamic>.from(entry), i);
      if (segment.originalText.trim().isEmpty || segment.translatedText.trim().isEmpty) continue;
      if (segment.start >= duration || segment.end <= segment.start) continue;
      segments.add(segment);
    }
    segments.sort((a, b) => a.start.compareTo(b.start));
    _assignVoices(segments);
    if (segments.isEmpty) throw Exception('Gemini returned no usable dialogue segments.');
    return (
      detectedLanguage: (decoded['detectedLanguage'] ?? 'Auto-detected').toString(),
      segments: segments,
    );
  }

  void _assignVoices(List<DubSegment> segments) {
    final voices = <String, String>{};
    const maleVoices = ['Puck', 'Charon', 'Fenrir'];
    const femaleVoices = ['Kore', 'Zephyr'];
    var maleIndex = 0;
    var femaleIndex = 0;
    for (final segment in segments) {
      final key = segment.speaker.toLowerCase().replaceAll(RegExp(r'\s+'), ' ').trim();
      if (voices.containsKey(key)) continue;
      if (segment.gender == 'male') {
        voices[key] = maleVoices[maleIndex % maleVoices.length];
        maleIndex++;
      } else {
        voices[key] = femaleVoices[femaleIndex % femaleVoices.length];
        femaleIndex++;
      }
    }
    for (final segment in segments) {
      final key = segment.speaker.toLowerCase().replaceAll(RegExp(r'\s+'), ' ').trim();
      segment.voice = voices[key] ?? 'Kore';
    }
  }

  Future<List<int>> synthesize({
    required String text,
    required String voice,
    required String emotion,
  }) async {
    _requireKey();
    final cue = emotion.trim().isEmpty ? 'neutral human conversational delivery' : emotion.trim();
    final style = [
      'Natural cinematic dubbing',
      'native conversational pronunciation and rhythm',
      'subtle believable emotion, not announcer-like',
      cue,
    ].join('; ');

    final result = await _fallback(_ttsModels, 'v1beta', (model) => {
      'input': [
        {'type': 'user_input', 'content': [
          {'type': 'text', 'text': text, 'annotations': [
            {'type': 'speech_metadata', 'style': style},
          ]},
        ]},
      ],
      'response_format': {'type': 'audio', 'mime_type': 'audio/wav', 'sample_rate': 24000},
      'generation_config': {'speech_config': [{'voice': voice}]},
      'store': false,
    });

    Map<String, dynamic>? audio;
    if (result['output_audio'] is Map) {
      audio = Map<String, dynamic>.from(result['output_audio'] as Map);
    } else {
      final steps = result['steps'];
      if (steps is List) {
        for (final step in steps) {
          if (step is! Map || step['type'] != 'model_output') continue;
          final content = step['content'];
          if (content is! List) continue;
          for (final block in content) {
            if (block is Map && block['type'] == 'audio' && block['data'] is String) {
              audio = Map<String, dynamic>.from(block);
              break;
            }
          }
        }
      }
    }
    final encoded = audio?['data'];
    if (encoded is! String || encoded.isEmpty) throw Exception('Gemini TTS returned no audio.');
    return base64Decode(encoded);
  }

  Future<List<Map<String, dynamic>>> retranslate({
    required List<DubSegment> segments,
    required String language,
    required String tone,
  }) async {
    _requireKey();
    final input = segments.map((segment) => {
      'id': segment.id,
      'originalText': segment.originalText,
      'durationSec': segment.slotDuration,
    }).toList();

    final result = await _fallback(_textModels, 'v1', (model) => {
      'system_instruction': 'You are a professional multilingual dubbing adapter. Obey the requested target-language lock exactly and return natural spoken translations as JSON only.',
      'input': [
        'MANDATORY TARGET LANGUAGE LOCK: ' + language + '. Every translatedText value MUST be written in ' + language + '.',
        'Never auto-detect, guess or change the target language. The detected source language is not the target language.',
        'Translate every originalText line into ' + language + ', including when the source language is different. Keep proper names and unavoidable brand names only.',
        'Delivery: ' + tone,
        'Write like a native actor, not a subtitle translator. Preserve meaning and keep each line speakable within its duration.',
        'Return every input id exactly once with translatedText in the required target language and an optional emotion cue.',
        jsonEncode(input),
      ].join('\n\n'),
      'generation_config': {'thinking_level': 'low'},
      'response_format': {
        'type': 'text',
        'mime_type': 'application/json',
        'schema': {
          'type': 'array',
          'items': {
            'type': 'object',
            'properties': {
              'id': {'type': 'string'}, 'translatedText': {'type': 'string'}, 'emotion': {'type': 'string'},
            },
            'required': ['id', 'translatedText'],
          },
        },
      },
      'store': false,
    });
    final decoded = jsonDecode(_outputText(result));
    if (decoded is! List) throw Exception('Gemini did not return a translation list.');
    return decoded.map((item) => Map<String, dynamic>.from(item as Map)).toList();
  }
}

class GeminiRequestException implements Exception {
  GeminiRequestException(this.message, this.status);
  final String message;
  final int status;
  @override
  String toString() => message;
}
