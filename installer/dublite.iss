#define MyAppName "DubLite"
#define MyAppVersion "1.0.1"
#define MyAppPublisher "NTech"
#define MyAppExeName "dublite.exe"

[Setup]
AppId={{E48DBD45-FD3B-4E43-93A9-2F9E2B965A2A}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\DubLite
DefaultGroupName=DubLite
DisableProgramGroupPage=yes
OutputDir=..\dist-installer
OutputBaseFilename=DubLite-Setup-{#MyAppVersion}
SetupIconFile=..\windows\runner\resources\app_icon.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64
UninstallDisplayIcon={app}\{#MyAppExeName}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"; Flags: checkedonce

[Files]
Source: "..\build\windows\x64\runner\Release\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\DubLite"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\DubLite"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch DubLite"; Flags: postinstall nowait skipifsilent
