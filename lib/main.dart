import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' show PlatformDispatcher;

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:just_audio/just_audio.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:url_launcher/url_launcher.dart';

import 'app_theme.dart';
import 'models.dart';
import 'services/gemini_service.dart';
import 'services/media_engine.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await _writeStartupLog('--- DubLite startup ${DateTime.now().toIso8601String()} ---');
  await _writeStartupLog('OS: ${Platform.operatingSystemVersion}; executable: ${Platform.resolvedExecutable}');

  FlutterError.onError = (details) {
    FlutterError.presentError(details);
    unawaited(_writeStartupLog(
      'Flutter framework error: ${details.exception}\n${details.stack}',
    ));
  };
  PlatformDispatcher.instance.onError = (error, stack) {
    unawaited(_writeStartupLog('Uncaught platform error: $error\n$stack'));
    return true;
  };

  runApp(const DubLiteApp());
}

Future<void> _writeStartupLog(String message) async {
  try {
    final localAppData = Platform.environment['LOCALAPPDATA'];
    final logDirectory = Directory(
      localAppData != null && localAppData.isNotEmpty
          ? p.join(localAppData, 'NTech', 'DubLite', 'logs')
          : p.join(Directory.systemTemp.path, 'NTech', 'DubLite', 'logs'),
    );
    await logDirectory.create(recursive: true);
    final logFile = File(p.join(logDirectory.path, 'startup.log'));
    await logFile.writeAsString(
      '${DateTime.now().toIso8601String()}  $message\n',
      mode: FileMode.append,
      flush: true,
    );
  } catch (_) {
    // Logging must never prevent DubLite from opening.
  }
}

class DubLiteApp extends StatelessWidget {
  const DubLiteApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'DubLite Native',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      themeMode: ThemeMode.system,
      home: const DubLiteHome(),
    );
  }
}

class DubLiteHome extends StatefulWidget {
  const DubLiteHome({super.key});

  @override
  State<DubLiteHome> createState() => _DubLiteHomeState();
}

class _DubLiteHomeState extends State<DubLiteHome> {
  final _gemini = GeminiService();
  final _media = NativeMediaEngine();
  final _player = AudioPlayer();
  final _systemTts = FlutterTts();
  final _keyController = TextEditingController();
  final _languageController = TextEditingController();

  DubProject? _project;
  String _apiKey = '';
  String? _loadedAudioPath;
  bool _keyOpen = false;
  bool _busy = false;
  bool _playing = false;
  bool _precision = false;
  String _tone = 'natural';
  String _languageChoice = 'Spanish';

  String get _targetLanguage => _languageChoice == 'Custom'
      ? _languageController.text.trim()
      : _languageChoice;
  String _step = '';
  String? _error;
  int _page = 0;
  int _completed = 0;
  int _total = 0;
  String _subtitleMode = 'dubbed';
  String _subtitleStyle = 'modern';
  bool _coverOriginalText = false;
  double _coverHeightFraction = 0.22;
  double _playPosition = 0;
  StreamSubscription<Duration>? _positionSub;
  StreamSubscription<PlayerState>? _playerStateSub;

  @override
  void initState() {
    super.initState();
    unawaited(_writeStartupLog('DubLiteHome.initState entered'));
    unawaited(_configurePlatformServices());
    _positionSub = _player.positionStream.listen((position) {
      if (mounted) setState(() => _playPosition = position.inMilliseconds / 1000);
    });
    _playerStateSub = _player.playerStateStream.listen((state) {
      if (mounted) setState(() => _playing = state.playing);
    });
  }

  Future<void> _configurePlatformServices() async {
    try {
      await _systemTts.setSpeechRate(0.48);
      await _systemTts.setVolume(1);
      await _writeStartupLog('System TTS service initialized');
    } catch (error, stack) {
      await _writeStartupLog('TTS initialization failed: $error\n$stack');
    }
  }

  @override
  void dispose() {
    _positionSub?.cancel();
    _playerStateSub?.cancel();
    _player.dispose();
    _systemTts.stop();
    _keyController.dispose();
    _languageController.dispose();
    _gemini.setApiKey('');
    super.dispose();
  }

  Future<void> _chooseMedia() async {
    try {
      setState(() {
        _error = null;
        _busy = true;
        _step = 'Opening native file picker…';
      });
      final picked = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: [
          'mp4', 'mov', 'mkv', 'webm', 'avi',
          'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg',
        ],
      );
      if (picked.isEmpty) {
        if (mounted) setState(() { _busy = false; _step = ''; });
        return;
      }

      final file = picked.first;
      final sourceName = file.name;
      final ext = p.extension(sourceName).toLowerCase();
      String sourcePath;
      if (file.path != null && file.path!.isNotEmpty && await File(file.path!).exists()) {
        sourcePath = await _media.copyIntoWorkspace(file.path!, sourceName);
      } else {
        final bytes = await file.readAsBytes();
        final temp = await getTemporaryDirectory();
        sourcePath = p.join(
          temp.path,
          'dublite_input_' + DateTime.now().microsecondsSinceEpoch.toString() + ext,
        );
        await File(sourcePath).writeAsBytes(bytes, flush: true);
      }

      setState(() {
        _step = 'Extracting audio locally with FFmpeg…';
      });
      final extracted = await _media.extractAudio(sourcePath);
      final isVideo = ['.mp4', '.mov', '.mkv', '.webm', '.avi'].contains(ext);
      setState(() {
        _project = DubProject(
          sourcePath: sourcePath,
          sourceName: sourceName,
          sourceIsVideo: isVideo,
          audioPath: extracted.audioPath,
          duration: extracted.duration,
          detectedLanguage: 'Not detected',
          targetLanguage: _targetLanguage,
          segments: [],
        );
        _page = 0;
        _busy = false;
        _step = '';
        _error = null;
        _loadedAudioPath = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _step = '';
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _startDubbing() async {
    final project = _project;
    if (project == null) return;
    if (_apiKey.isEmpty) {
      _showMessage('Add your Gemini API key in the top-right corner.');
      setState(() => _keyOpen = true);
      return;
    }
    final language = _targetLanguage;
    if (language.isEmpty) {
      _showMessage('Choose a target language first.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _step = 'Preparing audio for Gemini…';
      _completed = 0;
      _total = 1;
    });
    try {
      final audioBytes = await File(project.audioPath).readAsBytes();
      final response = await _gemini.transcribeAndTranslate(
        audioBase64: base64Encode(audioBytes),
        targetLanguage: language,
        duration: project.duration,
        tone: _tone,
        precision: _precision,
      );

      // Lock the final dialogue text to the user's explicit target language.
      // Source-language detection is kept separate and never changes this choice.
      setState(() => _step = 'Applying selected target language: ' + language + '…');
      final translations = await _gemini.retranslate(
        segments: response.segments,
        language: language,
        tone: _tone,
      );
      final translationsById = {
        for (final item in translations) item['id'].toString(): item,
      };
      for (final segment in response.segments) {
        final translated = translationsById[segment.id]?['translatedText']?.toString().trim();
        if (translated == null || translated.isEmpty) {
          throw Exception('Gemini did not return a ' + language + ' translation for every dialogue line. Try again.');
        }
        segment.translatedText = translated;
      }

      project.detectedLanguage = response.detectedLanguage;
      project.targetLanguage = language;
      project.segments = response.segments;
      setState(() {
        _total = project.segments.length;
        _completed = 0;
        _step = 'Generating natural AI voices…';
        _page = 1;
      });

      // Two native HTTP/TTS requests at a time to keep memory use under control.
      for (var i = 0; i < project.segments.length; i += 2) {
        final batch = project.segments.skip(i).take(2).toList();
        await Future.wait(batch.map((segment) async {
          final bytes = await _gemini.synthesize(
            text: segment.translatedText,
            voice: segment.voice,
            emotion: segment.emotion,
          );
          segment.audioPath = await _media.writeTtsAudio(bytes, segment.id);
          segment.audioDuration = await _media.wavDuration(segment.audioPath!);
        }));
        setState(() {
          _completed = (i + batch.length).clamp(0, _total).toInt();
          _step = 'Generating AI voices (' + _completed.toString() + '/' + _total.toString() + ')…';
        });
      }

      project.mixedWavPath = await _media.renderMix(
        segments: project.segments,
        duration: project.duration,
        originalGain: project.originalGain,
        originalAudioPath: project.audioPath,
      );
      setState(() {
        _busy = false;
        _step = '';
        _error = null;
        _page = 1;
      });
      await _loadPreview(project.mixedWavPath!);
      _showMessage('Dubbing finished. Review the dialogue and export your files.');
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _step = '';
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _loadPreview(String path) async {
    await _player.stop();
    await _player.setFilePath(path);
    _loadedAudioPath = path;
    if (mounted) setState(() => _playPosition = 0);
  }

  Future<void> _playOriginal() async {
    final project = _project;
    if (project == null) return;
    await _player.stop();
    await _player.setFilePath(project.audioPath);
    _loadedAudioPath = project.audioPath;
    await _player.play();
  }

  Future<void> _playDubbed() async {
    final project = _project;
    if (project?.mixedWavPath == null) return;
    await _loadPreview(project!.mixedWavPath!);
    await _player.play();
  }

  Future<void> _togglePlayback() async {
    if (_playing) {
      await _player.pause();
      return;
    }
    final project = _project;
    if (project?.mixedWavPath == null) return;
    if (_loadedAudioPath != project!.mixedWavPath) {
      await _loadPreview(project.mixedWavPath!);
    }
    await _player.play();
  }

  Future<void> _updateOriginalGain(double value) async {
    final project = _project;
    if (project == null || project.segments.any((segment) => segment.audioPath == null)) return;
    setState(() => project.originalGain = value);
    final newMix = await _media.renderMix(
      segments: project.segments,
      duration: project.duration,
      originalGain: value,
      originalAudioPath: project.audioPath,
    );
    project.mixedWavPath = newMix;
    await _loadPreview(newMix);
  }

  Future<void> _saveFile(String sourcePath, String name, String mime) async {
    final file = File(sourcePath);
    if (!await file.exists()) throw Exception('Export file was not found.');
    final stream = file.openRead().map((chunk) => Uint8List.fromList(chunk));
    final saved = await FilePicker.saveFileFromStream(
      fileName: name,
      data: stream,
      mimeType: mime,
      dialogTitle: 'Save ' + name,
    );
    if (saved == null) return;
    _showMessage('Saved: ' + saved.path);
  }

  Future<void> _exportWav() async {
    final project = _project;
    if (project == null) return;
    try {
      setState(() { _busy = true; _step = 'Preparing WAV export…'; _error = null; });
      var mixed = project.mixedWavPath;
      mixed ??= await _media.renderMix(
        segments: project.segments,
        duration: project.duration,
        originalGain: project.originalGain,
        originalAudioPath: project.audioPath,
      );
      project.mixedWavPath = mixed;
      await _saveFile(
        mixed,
        p.basenameWithoutExtension(project.sourceName) + '_dubbed.wav',
        'audio/wav',
      );
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() { _busy = false; _step = ''; });
    }
  }

  SubtitleMode _selectedSubtitleMode() => switch (_subtitleMode) {
    'original' => SubtitleMode.original,
    'bilingual' => SubtitleMode.bilingual,
    _ => SubtitleMode.dubbed,
  };

  Future<void> _exportSrt() async {
    final project = _project;
    if (project == null || project.segments.isEmpty) return;
    try {
      final srt = buildSrt(project.segments, _selectedSubtitleMode());
      final dir = await getTemporaryDirectory();
      final path = p.join(
        dir.path,
        'dublite_subtitles_' + DateTime.now().microsecondsSinceEpoch.toString() + '.srt',
      );
      await File(path).writeAsString(srt, flush: true);
      await _saveFile(
        path,
        p.basenameWithoutExtension(project.sourceName) + '_' + _subtitleMode + '.srt',
        'application/x-subrip',
      );
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _exportAss() async {
    final project = _project;
    if (project == null || project.segments.isEmpty) return;
    try {
      final ass = buildAss(project.segments, _selectedSubtitleMode(), _subtitleStyle);
      final dir = await getTemporaryDirectory();
      final path = p.join(
        dir.path,
        'dublite_pop_captions_' + DateTime.now().microsecondsSinceEpoch.toString() + '.ass',
      );
      await File(path).writeAsString(ass, flush: true);
      await _saveFile(
        path,
        p.basenameWithoutExtension(project.sourceName) + '_smart-captions.ass',
        'application/octet-stream',
      );
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    }
  }

  Future<void> _exportMp4() async {
    final project = _project;
    if (project == null || project.segments.isEmpty) return;
    try {
      setState(() { _busy = true; _step = 'Rendering MP4 locally…'; _error = null; });
      var mixed = project.mixedWavPath;
      mixed ??= await _media.renderMix(
        segments: project.segments,
        duration: project.duration,
        originalGain: project.originalGain,
        originalAudioPath: project.audioPath,
      );
      project.mixedWavPath = mixed;
      final subtitleMode = _selectedSubtitleMode();
      final ass = buildAss(project.segments, subtitleMode, _subtitleStyle);
      final output = await _media.renderMp4(
        project: project,
        mixedWavPath: mixed,
        assText: ass,
        coverOriginalText: _coverOriginalText,
        coverHeightFraction: _coverHeightFraction,
      );
      await _saveFile(
        output,
        p.basenameWithoutExtension(project.sourceName) + '_dubbed.mp4',
        'video/mp4',
      );
      _showMessage('MP4 render completed on this device.');
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() { _busy = false; _step = ''; });
    }
  }

  Future<void> _retranslateAll() async {
    final project = _project;
    if (project == null || project.segments.isEmpty) return;
    if (_targetLanguage.isEmpty) {
      _showMessage('Choose a target language first.');
      return;
    }
    try {
      setState(() { _busy = true; _step = 'Adapting dialogue for the new language…'; _error = null; });
      final translations = await _gemini.retranslate(
        segments: project.segments,
        language: _targetLanguage,
        tone: _tone,
      );
      final byId = {for (final item in translations) item['id'].toString(): item};
      for (final segment in project.segments) {
        final found = byId[segment.id];
        if (found == null) continue;
        segment.translatedText = (found['translatedText'] ?? segment.translatedText).toString();
      }
      for (final segment in project.segments) {
        final bytes = await _gemini.synthesize(
          text: segment.translatedText,
          voice: segment.voice,
          emotion: segment.emotion,
        );
        segment.audioPath = await _media.writeTtsAudio(bytes, segment.id + '_new');
        segment.audioDuration = await _media.wavDuration(segment.audioPath!);
      }
      project.targetLanguage = _languageController.text.trim();
      project.mixedWavPath = await _media.renderMix(
        segments: project.segments,
        duration: project.duration,
        originalGain: project.originalGain,
        originalAudioPath: project.audioPath,
      );
      await _loadPreview(project.mixedWavPath!);
    } catch (error) {
      if (mounted) setState(() => _error = error.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() { _busy = false; _step = ''; });
    }
  }

  Future<void> _speakSystemVoice(DubSegment segment) async {
    await _systemTts.stop();
    await _systemTts.setLanguage(_localeFor(_project?.targetLanguage ?? 'English'));
    await _systemTts.speak(segment.translatedText);
  }

  String _localeFor(String language) {
    const codes = {
      'english': 'en-US', 'spanish': 'es-ES', 'french': 'fr-FR',
      'german': 'de-DE', 'italian': 'it-IT', 'portuguese': 'pt-BR',
      'bengali': 'bn-BD', 'bangla': 'bn-BD', 'hindi': 'hi-IN',
      'arabic': 'ar-SA', 'japanese': 'ja-JP', 'korean': 'ko-KR',
      'chinese': 'zh-CN', 'russian': 'ru-RU', 'turkish': 'tr-TR',
    };
    return codes[language.toLowerCase()] ?? 'en-US';
  }

  void _showMessage(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message), behavior: SnackBarBehavior.floating),
    );
  }

  Future<void> _openGeminiKeyPage() async {
    final uri = Uri.parse('https://aistudio.google.com/api-keys');
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened) _showMessage('Could not open Google AI Studio. Visit aistudio.google.com/api-keys');
  }

  void _setKey(String value) {
    _apiKey = value.trim();
    _gemini.setApiKey(_apiKey);
    if (mounted) setState(() {});
  }

  void _resetProject() {
    _player.stop();
    setState(() {
      _project = null;
      _page = 0;
      _error = null;
      _step = '';
      _completed = 0;
      _total = 0;
      _playPosition = 0;
      _loadedAudioPath = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 960;
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 68,
        titleSpacing: 22,
        title: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(color: AppTheme.accent, borderRadius: BorderRadius.circular(10)),
              child: const Icon(Icons.graphic_eq_rounded, color: Colors.white, size: 21),
            ),
            const SizedBox(width: 11),
            const Text('DubLite', style: TextStyle(fontWeight: FontWeight.w800, letterSpacing: -0.5)),
            const SizedBox(width: 8),
            const Text('NATIVE', style: TextStyle(fontSize: 9, letterSpacing: 1.5, color: AppTheme.muted, fontWeight: FontWeight.w700)),
          ],
        ),
        actions: [
          if (_project != null && wide)
            Padding(padding: const EdgeInsets.symmetric(vertical: 14), child: _topNav()),
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: OutlinedButton.icon(
              onPressed: () => setState(() => _keyOpen = !_keyOpen),
              icon: Icon(_apiKey.isEmpty ? Icons.key_rounded : Icons.verified_rounded, size: 17),
              label: Text(_apiKey.isEmpty ? 'Gemini key' : 'Key active'),
            ),
          ),
          if (_project != null)
            IconButton(
              tooltip: 'New file',
              onPressed: _busy ? null : _resetProject,
              icon: const Icon(Icons.add_to_photos_outlined),
            ),
          const SizedBox(width: 12),
        ],
      ),
      body: Column(
        children: [
          if (_keyOpen) _keyPanel(),
          if (_busy)
            LinearProgressIndicator(
              minHeight: 3,
              value: _total > 0 ? (_completed / _total).clamp(0.0, 1.0) : null,
              color: AppTheme.accent,
              backgroundColor: AppTheme.line,
            ),
          if (_busy && _step.isNotEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 10, 24, 0),
              child: Row(
                children: [
                  const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)),
                  const SizedBox(width: 10),
                  Expanded(child: Text(_step, style: const TextStyle(fontSize: 12, color: AppTheme.muted))),
                  if (_total > 0)
                    Text('$_completed/$_total', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                ],
              ),
            ),
          if (_error != null)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.fromLTRB(22, 12, 22, 0),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: const Color(0xFFFFF1ED),
                border: Border.all(color: const Color(0xFFE8B8A9)),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                children: [
                  const Icon(Icons.error_outline, color: Color(0xFFA63A22), size: 18),
                  const SizedBox(width: 8),
                  Expanded(child: Text(_error!, style: const TextStyle(color: Color(0xFFA63A22), fontSize: 12))),
                  IconButton(
                    visualDensity: VisualDensity.compact,
                    onPressed: () => setState(() => _error = null),
                    icon: const Icon(Icons.close, size: 16),
                  ),
                ],
              ),
            ),
          Expanded(child: _project == null ? _importPage() : _workspacePage(wide)),
          if (_project != null && !wide)
            NavigationBar(
              selectedIndex: _page,
              onDestinationSelected: (value) => setState(() => _page = value),
              destinations: const [
                NavigationDestination(icon: Icon(Icons.tune_rounded), label: 'Setup'),
                NavigationDestination(icon: Icon(Icons.graphic_eq_rounded), label: 'Studio'),
                NavigationDestination(icon: Icon(Icons.file_download_outlined), label: 'Export'),
              ],
            ),
        ],
      ),
    );
  }

  Widget _keyPanel() {
    return Container(
      width: double.infinity,
      color: AppTheme.surface,
      padding: const EdgeInsets.fromLTRB(22, 12, 22, 16),
      child: Align(
        alignment: Alignment.centerRight,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 480),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Gemini API key', style: TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: 7),
              TextField(
                controller: _keyController,
                obscureText: true,
                autocorrect: false,
                enableSuggestions: false,
                decoration: InputDecoration(
                  hintText: 'Paste your Google AI Studio key',
                  suffixIcon: IconButton(
                    tooltip: 'Paste from clipboard',
                    onPressed: () async {
                      final data = await Clipboard.getData(Clipboard.kTextPlain);
                      if (data?.text != null) _keyController.text = data!.text!;
                    },
                    icon: const Icon(Icons.content_paste_rounded),
                  ),
                ),
                onSubmitted: _setKey,
              ),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: _openGeminiKeyPage,
                  icon: const Icon(Icons.open_in_new_rounded, size: 15),
                  label: const Text('Create API key'),
                  style: TextButton.styleFrom(
                    foregroundColor: AppTheme.accent,
                    padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 6),
                    visualDensity: VisualDensity.compact,
                  ),
                ),
              ),
              const SizedBox(height: 4),
              Row(
                children: [
                  const Expanded(
                    child: Text('Kept in memory only. Sent directly to Google, never to Render.',
                      style: TextStyle(color: AppTheme.muted, fontSize: 11)),
                  ),
                  if (_apiKey.isNotEmpty)
                    TextButton(
                      onPressed: () {
                        _keyController.clear();
                        _setKey('');
                      },
                      child: const Text('Clear'),
                    ),
                  FilledButton(
                    onPressed: () {
                      _setKey(_keyController.text);
                      setState(() => _keyOpen = false);
                    },
                    child: const Text('Save key'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _topNav() {
    const items = [
      (label: 'Setup', icon: Icons.tune_rounded),
      (label: 'Studio', icon: Icons.graphic_eq_rounded),
      (label: 'Export', icon: Icons.file_download_outlined),
    ];
    return SegmentedButton<int>(
      segments: [
        for (var i = 0; i < items.length; i++)
          ButtonSegment(value: i, label: Text(items[i].label), icon: Icon(items[i].icon, size: 16)),
      ],
      selected: {_page},
      onSelectionChanged: (value) => setState(() => _page = value.first),
      showSelectedIcon: false,
      style: ButtonStyle(
        visualDensity: VisualDensity.compact,
        textStyle: WidgetStateProperty.all(const TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
      ),
    );
  }

  Widget _workspacePage(bool wide) {
    final page = switch (_page) {
      1 => _studioPage(),
      2 => _exportPage(),
      _ => _setupPage(),
    };
    if (!wide) return page;
    return Row(
      children: [
        NavigationRail(
          selectedIndex: _page,
          onDestinationSelected: (value) => setState(() => _page = value),
          labelType: NavigationRailLabelType.all,
          backgroundColor: AppTheme.surface,
          destinations: const [
            NavigationRailDestination(icon: Icon(Icons.tune_rounded), label: Text('Setup')),
            NavigationRailDestination(icon: Icon(Icons.graphic_eq_rounded), label: Text('Studio')),
            NavigationRailDestination(icon: Icon(Icons.file_download_outlined), label: Text('Export')),
          ],
        ),
        const VerticalDivider(width: 1),
        Expanded(child: page),
      ],
    );
  }

  Widget _importPage() {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 760),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const SizedBox(height: 28),
              const Text('Native AI dubbing studio',
                style: TextStyle(fontSize: 31, fontWeight: FontWeight.w800, letterSpacing: -1.2)),
              const SizedBox(height: 8),
              const Text('Local media processing. Direct Gemini AI. No Render server for dubbing or export.',
                style: TextStyle(fontSize: 14, color: AppTheme.muted)),
              const SizedBox(height: 30),
              Card(
                child: InkWell(
                  borderRadius: BorderRadius.circular(18),
                  onTap: _busy ? null : _chooseMedia,
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 44, horizontal: 22),
                    child: Column(
                      children: [
                        Container(
                          width: 64, height: 64,
                          decoration: BoxDecoration(color: const Color(0xFFFFE9DF), borderRadius: BorderRadius.circular(18)),
                          child: const Icon(Icons.add_to_drive_rounded, color: AppTheme.accent, size: 31),
                        ),
                        const SizedBox(height: 18),
                        const Text('Choose audio or video', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 7),
                        const Text('MP4 · MOV · MKV · WebM · MP3 · WAV · M4A · AAC',
                          textAlign: TextAlign.center, style: TextStyle(fontSize: 12, color: AppTheme.muted)),
                        const SizedBox(height: 20),
                        FilledButton.icon(
                          onPressed: _busy ? null : _chooseMedia,
                          icon: const Icon(Icons.folder_open_rounded),
                          label: const Text('Open media file'),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 18),
              Wrap(
                spacing: 12,
                runSpacing: 12,
                children: const [
                  _FeaturePill(icon: Icons.hub_outlined, text: 'Speaker-aware voices'),
                  _FeaturePill(icon: Icons.record_voice_over_outlined, text: 'Gemini natural TTS'),
                  _FeaturePill(icon: Icons.offline_bolt_outlined, text: 'Local FFmpeg'),
                  _FeaturePill(icon: Icons.subtitles_outlined, text: 'WAV · SRT · MP4'),
                ],
              ),
              const SizedBox(height: 25),
              const Text('The Gemini key is entered in the top-right corner. Your media is processed on this device before the extracted audio is sent to Google.',
                style: TextStyle(color: AppTheme.muted, fontSize: 12, height: 1.5)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _setupPage() {
    final project = _project!;
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 850),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const _Eyebrow('PROJECT SETUP'),
              const SizedBox(height: 8),
              const Text('Prepare your dub',
                style: TextStyle(fontSize: 27, fontWeight: FontWeight.w800, letterSpacing: -0.8)),
              const SizedBox(height: 5),
              Text(project.sourceName, style: const TextStyle(color: AppTheme.muted)),
              const SizedBox(height: 20),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Row(
                    children: [
                      Icon(project.sourceIsVideo ? Icons.movie_outlined : Icons.audio_file_outlined,
                        color: AppTheme.accent, size: 30),
                      const SizedBox(width: 13),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(project.sourceIsVideo ? 'Video source' : 'Audio source',
                              style: const TextStyle(fontWeight: FontWeight.w700)),
                            Text(_formatDuration(project.duration) + ' · Extracted locally · ' +
                                p.extension(project.sourceName).toUpperCase().replaceFirst('.', ''),
                              style: const TextStyle(fontSize: 12, color: AppTheme.muted)),
                          ],
                        ),
                      ),
                      IconButton(onPressed: _chooseMedia, icon: const Icon(Icons.swap_horiz_rounded), tooltip: 'Change media'),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Target language', style: TextStyle(fontWeight: FontWeight.w700)),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        value: _languageChoice,
                        isExpanded: true,
                        decoration: const InputDecoration(
                          prefixIcon: Icon(Icons.translate_rounded),
                          helperText: 'Source language is auto-detected; output always uses this target.',
                        ),
                        items: const [
                          DropdownMenuItem(value: 'Bengali', child: Text('Bengali / বাংলা')),
                          DropdownMenuItem(value: 'English', child: Text('English')),
                          DropdownMenuItem(value: 'Hindi', child: Text('Hindi / हिन्दी')),
                          DropdownMenuItem(value: 'Urdu', child: Text('Urdu / اردو')),
                          DropdownMenuItem(value: 'Arabic', child: Text('Arabic / العربية')),
                          DropdownMenuItem(value: 'Spanish', child: Text('Spanish')),
                          DropdownMenuItem(value: 'French', child: Text('French')),
                          DropdownMenuItem(value: 'German', child: Text('German')),
                          DropdownMenuItem(value: 'Portuguese', child: Text('Portuguese')),
                          DropdownMenuItem(value: 'Japanese', child: Text('Japanese')),
                          DropdownMenuItem(value: 'Korean', child: Text('Korean')),
                          DropdownMenuItem(value: 'Chinese', child: Text('Chinese')),
                          DropdownMenuItem(value: 'Indonesian', child: Text('Indonesian')),
                          DropdownMenuItem(value: 'Turkish', child: Text('Turkish')),
                          DropdownMenuItem(value: 'Custom', child: Text('Other language…')),
                        ],
                        onChanged: (value) => setState(() {
                          _languageChoice = value ?? 'Spanish';
                          if (_languageChoice == 'Custom') {
                            _languageController.clear();
                          }
                        }),
                      ),
                      if (_languageChoice == 'Custom') ...[
                        const SizedBox(height: 10),
                        TextField(
                          controller: _languageController,
                          textCapitalization: TextCapitalization.words,
                          decoration: const InputDecoration(
                            labelText: 'Enter target language',
                            hintText: 'e.g. Italian, Thai, Swahili',
                            prefixIcon: Icon(Icons.edit_rounded),
                          ),
                        ),
                      ],
                      const SizedBox(height: 18),
                      const Text('Dialogue style', style: TextStyle(fontWeight: FontWeight.w700)),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        children: [
                          for (final item in ['natural', 'casual', 'formal', 'concise'])
                            ChoiceChip(
                              label: Text(item[0].toUpperCase() + item.substring(1)),
                              selected: _tone == item,
                              onSelected: (_) => setState(() => _tone = item),
                            ),
                        ],
                      ),
                      const SizedBox(height: 14),
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Precision transcription'),
                        subtitle: const Text('Extra reasoning for dialogue timing; may use more API quota.',
                          style: TextStyle(fontSize: 11)),
                        value: _precision,
                        onChanged: (value) => setState(() => _precision = value),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 20),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: _busy ? null : _startDubbing,
                  icon: const Icon(Icons.auto_awesome_rounded),
                  label: const Text('Transcribe and dub'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _studioPage() {
    final project = _project!;
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(22, 18, 22, 12),
          child: Row(
            children: [
              const Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  _Eyebrow('DUBBING STUDIO'),
                  SizedBox(height: 5),
                  Text('Dialogue timeline', style: TextStyle(fontSize: 23, fontWeight: FontWeight.w800)),
                ]),
              ),
              OutlinedButton.icon(
                onPressed: _busy ? null : _retranslateAll,
                icon: const Icon(Icons.translate_rounded, size: 17),
                label: const Text('Re-translate'),
              ),
            ],
          ),
        ),
        if (project.mixedWavPath != null)
          Card(
            margin: const EdgeInsets.fromLTRB(20, 0, 20, 12),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                children: [
                  Row(
                    children: [
                      IconButton.filledTonal(
                        onPressed: _togglePlayback,
                        icon: Icon(_playing ? Icons.pause_rounded : Icons.play_arrow_rounded),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          const Text('Dubbed mix preview', style: TextStyle(fontWeight: FontWeight.w700)),
                          Text(_formatDuration(_playPosition) + ' / ' + _formatDuration(project.duration),
                            style: const TextStyle(color: AppTheme.muted, fontSize: 11)),
                        ]),
                      ),
                      TextButton(onPressed: _playOriginal, child: const Text('Original')),
                      TextButton(onPressed: _playDubbed, child: const Text('Dubbed')),
                    ],
                  ),
                  Slider(
                    value: _playPosition.clamp(0, project.duration).toDouble(),
                    max: project.duration > 0 ? project.duration : 1,
                    onChanged: (value) => _player.seek(Duration(milliseconds: (value * 1000).round())),
                  ),
                  Row(
                    children: [
                      const Text('Original audio mix', style: TextStyle(fontSize: 11, color: AppTheme.muted)),
                      Expanded(
                        child: Slider(
                          value: project.originalGain.clamp(0, 0.35).toDouble(),
                          min: 0,
                          max: 0.35,
                          onChanged: (value) => setState(() => project.originalGain = value),
                          onChangeEnd: (value) => _updateOriginalGain(value),
                        ),
                      ),
                      Text((project.originalGain * 100).round().toString() + '%',
                        style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
                    ],
                  ),
                ],
              ),
            ),
          ),
        Expanded(
          child: project.segments.isEmpty
              ? const Center(child: Text('No dialogue has been generated yet.'))
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
                  itemCount: project.segments.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 9),
                  itemBuilder: (context, index) => _segmentCard(project.segments[index], index),
                ),
        ),
      ],
    );
  }

  Widget _segmentCard(DubSegment segment, int index) {
    final ready = segment.audioPath != null;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 46, height: 42,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: ready ? const Color(0xFFE4F1E8) : const Color(0xFFF0EEE8),
                borderRadius: BorderRadius.circular(11),
              ),
              child: Text((index + 1).toString().padLeft(2, '0'),
                style: TextStyle(fontWeight: FontWeight.w800,
                  color: ready ? const Color(0xFF2D754A) : AppTheme.muted)),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(segment.speaker, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12)),
                      const SizedBox(width: 7),
                      _MiniTag(segment.gender.toUpperCase()),
                      const SizedBox(width: 7),
                      _MiniTag(segment.voice),
                      const Spacer(),
                      Text(_formatDuration(segment.start), style: const TextStyle(color: AppTheme.muted, fontSize: 11)),
                      const SizedBox(width: 7),
                      Icon(ready ? Icons.check_circle : Icons.pending_outlined,
                        size: 15, color: ready ? const Color(0xFF2D754A) : AppTheme.muted),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(segment.originalText, style: const TextStyle(fontSize: 12, color: AppTheme.muted, height: 1.4)),
                  const SizedBox(height: 6),
                  Text(segment.translatedText, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, height: 1.4)),
                  if (segment.emotion.isNotEmpty) ...[
                    const SizedBox(height: 5),
                    Text(segment.emotion,
                      style: const TextStyle(fontSize: 11, color: AppTheme.accent, fontStyle: FontStyle.italic)),
                  ],
                  if (!ready)
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton.icon(
                        onPressed: () => _speakSystemVoice(segment),
                        icon: const Icon(Icons.record_voice_over_outlined, size: 16),
                        label: const Text('System voice'),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _exportPage() {
    final project = _project!;
    final ready = project.segments.isNotEmpty &&
        project.segments.every((segment) => segment.audioPath != null);
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 850),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const _Eyebrow('LOCAL EXPORT'),
              const SizedBox(height: 7),
              const Text('Export your dub', style: TextStyle(fontSize: 27, fontWeight: FontWeight.w800)),
              const SizedBox(height: 6),
              const Text('Burned-in subtitles stay visible in the exported video on YouTube, Facebook and other players. SRT/ASS can also be uploaded separately.',
                style: TextStyle(color: AppTheme.muted, fontSize: 13)),
              const SizedBox(height: 20),
              if (!ready)
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(18),
                    child: Row(
                      children: [
                        const Icon(Icons.info_outline, color: AppTheme.accent),
                        const SizedBox(width: 12),
                        const Expanded(child: Text('Complete AI voice generation before exporting the mixed audio or video.')),
                        FilledButton(onPressed: () => setState(() => _page = 1), child: const Text('Studio')),
                      ],
                    ),
                  ),
                ),
              _exportTile(
                icon: Icons.graphic_eq_rounded,
                title: 'Dubbed audio · WAV',
                detail: 'Separate full-length mixed audio file.',
                action: 'Download WAV',
                enabled: ready && !_busy,
                onPressed: _exportWav,
              ),
              const SizedBox(height: 10),
              _exportTile(
                icon: Icons.subtitles_outlined,
                title: 'Platform captions · SRT',
                detail: 'Upload as a separate caption track on YouTube or Facebook.',
                action: 'Download SRT',
                enabled: project.segments.isNotEmpty && !_busy,
                onPressed: _exportSrt,
              ),
              const SizedBox(height: 10),
              _exportTile(
                icon: Icons.closed_caption_rounded,
                title: 'Smart pop captions · ASS',
                detail: 'Animated word-highlight caption file for compatible editors.',
                action: 'Download ASS',
                enabled: project.segments.isNotEmpty && !_busy,
                onPressed: _exportAss,
              ),
              const SizedBox(height: 10),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(children: [
                        const Icon(Icons.movie_creation_outlined, color: AppTheme.accent),
                        const SizedBox(width: 11),
                        const Expanded(child: Text('Final video · MP4', style: TextStyle(fontWeight: FontWeight.w800))),
                        _MiniTag('LOCAL FFMPEG'),
                      ]),
                      const SizedBox(height: 15),
                      const Text('Subtitle language', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      const SizedBox(height: 7),
                      Wrap(
                        spacing: 8,
                        children: [
                          for (final item in ['dubbed', 'bilingual', 'original'])
                            ChoiceChip(
                              label: Text(item[0].toUpperCase() + item.substring(1)),
                              selected: _subtitleMode == item,
                              onSelected: (_) => setState(() => _subtitleMode = item),
                            ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      const Text('Subtitle appearance', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700)),
                      const SizedBox(height: 7),
                      DropdownButtonFormField<String>(
                        value: _subtitleStyle,
                        decoration: const InputDecoration(isDense: true),
                        items: const [
                          DropdownMenuItem(value: 'modern', child: Text('Smart Pop · Word Highlight')),
                          DropdownMenuItem(value: 'cinematic', child: Text('Cinematic Soft')),
                          DropdownMenuItem(value: 'bold', child: Text('Bold Creator')),
                          DropdownMenuItem(value: 'minimal', child: Text('Minimal Clean')),
                        ],
                        onChanged: (value) => setState(() => _subtitleStyle = value ?? 'modern'),
                      ),
                      const SizedBox(height: 12),
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 18),
                        decoration: BoxDecoration(
                          color: const Color(0xFF111923),
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(color: const Color(0xFF344455)),
                        ),
                        child: Column(
                          children: [
                            const Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Icon(Icons.auto_awesome, size: 13, color: Color(0xFFFFC56E)),
                                SizedBox(width: 6),
                                Text('LIVE CAPTION PREVIEW', style: TextStyle(
                                  color: Color(0xFFFFC56E), fontSize: 9,
                                  fontWeight: FontWeight.w800, letterSpacing: 1.2)),
                              ],
                            ),
                            const SizedBox(height: 12),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                              decoration: BoxDecoration(
                                color: _subtitleStyle == 'minimal'
                                    ? Colors.transparent
                                    : const Color(0xD90B111A),
                                borderRadius: BorderRadius.circular(12),
                                border: _subtitleStyle == 'minimal'
                                    ? null
                                    : Border.all(color: const Color(0x665F7185)),
                                boxShadow: _subtitleStyle == 'minimal' ? [] : const [
                                  BoxShadow(color: Color(0x55000000), blurRadius: 15, offset: Offset(0, 5)),
                                ],
                              ),
                              child: Text(
                                'Your translated dialogue appears here',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  color: Colors.white,
                                  fontSize: _subtitleStyle == 'bold' ? 19 : 17,
                                  fontWeight: _subtitleStyle == 'cinematic'
                                      ? FontWeight.w500 : FontWeight.w800,
                                  letterSpacing: _subtitleStyle == 'minimal' ? 0 : 0.15,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 12),
                      if (project.sourceIsVideo) SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Cover original burned-in text'),
                        subtitle: const Text(
                          'Hide existing text in a bottom band, then place new subtitles above it. The video area behind the band will be covered.',
                          style: TextStyle(fontSize: 11)),
                        value: _coverOriginalText,
                        onChanged: (value) => setState(() => _coverOriginalText = value),
                      ),
                      if (project.sourceIsVideo && _coverOriginalText) ...[
                        Row(
                          children: [
                            const Expanded(child: Text('Cover band height', style: TextStyle(fontSize: 12))),
                            Text((_coverHeightFraction * 100).round().toString() + '%',
                              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w800)),
                          ],
                        ),
                        Slider(
                          value: _coverHeightFraction,
                          min: 0.12,
                          max: 0.32,
                          divisions: 10,
                          onChanged: (value) => setState(() => _coverHeightFraction = value),
                        ),
                      ],
                      const SizedBox(height: 15),
                      SizedBox(
                        width: double.infinity,
                        child: FilledButton.icon(
                          onPressed: ready && !_busy ? _exportMp4 : null,
                          icon: const Icon(Icons.movie_filter_outlined),
                          label: Text(project.sourceIsVideo ? 'Render dubbed MP4' : 'Create waveform MP4'),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _exportTile({
    required IconData icon,
    required String title,
    required String detail,
    required String action,
    required bool enabled,
    required Future<void> Function() onPressed,
  }) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(17),
        child: Row(
          children: [
            Icon(icon, color: AppTheme.accent, size: 28),
            const SizedBox(width: 13),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w800)),
              const SizedBox(height: 4),
              Text(detail, style: const TextStyle(color: AppTheme.muted, fontSize: 11)),
            ])),
            OutlinedButton(onPressed: enabled ? onPressed : null, child: Text(action)),
          ],
        ),
      ),
    );
  }

  String _formatDuration(double seconds) {
    final whole = seconds.isFinite && seconds > 0 ? seconds.floor() : 0;
    final hours = whole ~/ 3600;
    final minutes = (whole % 3600) ~/ 60;
    final remainder = whole % 60;
    if (hours > 0) {
      return hours.toString().padLeft(2, '0') + ':' +
          minutes.toString().padLeft(2, '0') + ':' + remainder.toString().padLeft(2, '0');
    }
    return minutes.toString().padLeft(2, '0') + ':' + remainder.toString().padLeft(2, '0');
  }
}

class _Eyebrow extends StatelessWidget {
  const _Eyebrow(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Text(
    text,
    style: const TextStyle(fontSize: 10, color: AppTheme.accent, letterSpacing: 1.6, fontWeight: FontWeight.w800),
  );
}

class _MiniTag extends StatelessWidget {
  const _MiniTag(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
    decoration: BoxDecoration(color: const Color(0xFFF0EEE8), borderRadius: BorderRadius.circular(6)),
    child: Text(text, style: const TextStyle(fontSize: 9, color: AppTheme.muted, fontWeight: FontWeight.w700)),
  );
}

class _FeaturePill extends StatelessWidget {
  const _FeaturePill({required this.icon, required this.text});
  final IconData icon;
  final String text;
  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 9),
    decoration: BoxDecoration(
      color: AppTheme.surface,
      border: Border.all(color: AppTheme.line),
      borderRadius: BorderRadius.circular(10),
    ),
    child: Row(mainAxisSize: MainAxisSize.min, children: [
      Icon(icon, size: 16, color: AppTheme.accent),
      const SizedBox(width: 7),
      Text(text, style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600)),
    ]),
  );
}
