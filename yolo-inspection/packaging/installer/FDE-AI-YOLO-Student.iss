#ifndef SourceRoot
  #define SourceRoot "..\..\build\student-payload"
#endif
#ifndef OutputRoot
  #define OutputRoot "..\..\build\release"
#endif

[Setup]
AppId={{94BB1D25-53DB-4B47-A1FD-D6FA615A8801}
AppName=FDE-AI YOLO 視覺訓練平台－學員版
AppVersion=1.0.0
AppPublisher=FDE-AI
DefaultDirName={localappdata}\FDE-AI\YoloWebAgentStarter
DefaultGroupName=FDE-AI YOLO 視覺訓練平台
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputRoot}
OutputBaseFilename=FDE-AI-YOLO-Student-Setup-v1.0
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
Name: "desktopicon"; Description: "建立桌面捷徑"; GroupDescription: "其他工作："; Flags: checkedonce

[Files]
Source: "{#SourceRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\FDE-AI YOLO 視覺訓練平台"; Filename: "{app}\FDE-AI-YOLO-Launcher.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\FDE-AI YOLO 視覺訓練平台"; Filename: "{app}\FDE-AI-YOLO-Launcher.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\FDE-AI-YOLO-Launcher.exe"; Description: "立即啟動 FDE-AI YOLO 視覺訓練平台"; Flags: nowait postinstall skipifsilent
