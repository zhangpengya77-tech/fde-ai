#ifndef SourceRoot
  #define SourceRoot "..\..\build\student_lite"
#endif
#ifndef OutputRoot
  #define OutputRoot "..\..\release\student_lite"
#endif

[Setup]
AppId={{C05E763A-D18F-49C4-B797-ECE91796F8B1}
AppName=FDE-AI YOLO训练平台 Lite
AppVersion=1.1.0
AppPublisher=FDE-AI
DefaultDirName={localappdata}\FDE-AI-YOLO
DefaultGroupName=FDE-AI YOLO训练平台
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputRoot}
OutputBaseFilename=FDE-AI-YOLO-Student-Lite-Setup-v1.1
Compression=lzma2/ultra64
SolidCompression=yes
LZMAUseSeparateProcess=yes
CompressionThreads=auto
WizardStyle=modern
DisableProgramGroupPage=yes
Uninstallable=yes
UninstallDisplayIcon={app}\FDE-AI-YOLO-Launcher.exe
SetupLogging=yes
CloseApplications=no
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "建立桌面捷径"; GroupDescription: "其他工作："; Flags: checkedonce

[Files]
Source: "{#SourceRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\FDE-AI YOLO"; Filename: "{app}\FDE-AI-YOLO-Launcher.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\FDE-AI YOLO"; Filename: "{app}\FDE-AI-YOLO-Launcher.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\FDE-AI-YOLO-Launcher.exe"; Description: "立即启动 FDE-AI YOLO训练平台"; Flags: nowait postinstall runasoriginaluser skipifsilent
