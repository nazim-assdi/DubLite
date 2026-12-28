# DubLite Native

DubLite is a compiled Flutter application for Windows and Android. It is not a website packaged inside a WebView.

## Native targets
- Windows x64: Flutter desktop runner with native Windows file and audio APIs.
- Android ARM64: Flutter Android runner with Android document picker and storage APIs.
- Windows audio playback uses the `just_audio_windows` platform backend.
- Audio extraction, mixing, subtitle muxing and MP4 rendering run locally through the LGPL FFmpeg Video build.
- Gemini transcription, translation and TTS connect directly from the app to Google's Gemini API using the key entered by the user.
- The Gemini key remains in app memory only. It is not written to preferences or sent to Render.

## App icon
The transparent 3D app mark is kept as `assets/branding/dublite_icon.svg`. The build script `scripts/generate_dublite_icon.cjs` converts it to a clean RGBA PNG, and the platform launcher-icon generator creates Android adaptive icons and the Windows EXE icon.

## Release builds with GitHub Actions
The workflow `.github/workflows/build-installers.yml` builds both release targets:
- Android ARM64 APK: `DubLite-Native-Android-APK`
- Windows x64 installer: `DubLite-Native-Windows-Installer`

Builds start automatically when code is pushed to `main`. To start a build manually, open the repository's **Actions** tab, select **Build DubLite Native APK and Windows installer**, then choose **Run workflow**. When both jobs finish, open the run and download the two artifacts from its **Artifacts** section.

## Local developer build
Install Flutter stable 3.50 or newer, Node.js, Android SDK and Java 21. Windows builds require Visual Studio 2022 with the C++ desktop workload.

    npm install --no-save sharp
    node scripts/generate_dublite_icon.cjs
    flutter create --platforms=android,windows --org com.ntech .
    flutter pub get
    dart run flutter_launcher_icons -f flutter_launcher_icons_android.yaml
    dart run flutter_launcher_icons -f flutter_launcher_icons_windows.yaml
    flutter run -d windows
    flutter build windows --release
    flutter build apk --release --target-platform android-arm64

## API key safety
The app masks the key and keeps it in memory only. It sends the key directly to Google's API. Do not embed your personal API key into a distributed app.

## Licensing
The native media layer uses ffmpeg_kit_flutter_new_video, the LGPL 3.0 video-codec variant. FFmpeg and bundled libraries retain their own license notices; ship the package-provided license/notice files with distributed builds.
