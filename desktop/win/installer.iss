; installer.iss - Inno Setup 6.3 or newer. build-win.ps1 runs it; by hand:
;   iscc /DAppVersion=1.0.2 /DStageDir=C:\...\dist\portable\我的小屋 /DOutputDir=C:\...\dist installer.iss
; This file must stay UTF-8 with a BOM.

#ifndef AppVersion
  #define AppVersion "1.0.2"
#endif
#ifndef StageDir
  #define StageDir AddBackslash(SourcePath) + "dist\portable\我的小屋"
#endif
#ifndef OutputDir
  #define OutputDir AddBackslash(SourcePath) + "dist"
#endif
#define AppName "我的小屋"
#define AppExe "我的小屋.exe"
; Only newer Inno Setups bring Chinese along. Without it the wizard's main texts come from [Messages] below.
#define ChineseIsl "Languages\ChineseSimplified.isl"
#define HasChinese FileExists(AddBackslash(CompilerPath) + ChineseIsl)

[Setup]
AppId={{6E0C1B0B-7C2E-4B1D-9C55-7D00A5E7F0A7}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppName}
VersionInfoVersion={#AppVersion}
VersionInfoDescription={#AppName} 安装程序
; For this user only: no administrator, no UAC question.
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\MyLittleHouse
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Windows 10 21H2
MinVersion=10.0.19044
; The name main.cpp gives its mutex: setup asks to close a house that is open.
AppMutex=Local\MyLittleHouse.HouseDesktop
OutputDir={#OutputDir}
OutputBaseFilename=MyLittleHouse-v{#AppVersion}-win64-setup
SetupIconFile=house.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no

[Languages]
#if HasChinese
Name: "zh"; MessagesFile: "compiler:{#ChineseIsl}"
#else
Name: "zh"; MessagesFile: "compiler:Default.isl"

[LangOptions]
LanguageName=简体中文
LanguageID=$0804

[Messages]
SetupAppTitle=安装
SetupWindowTitle=安装 - %1
UninstallAppTitle=卸载
UninstallAppFullTitle=卸载 %1
InformationTitle=信息
ConfirmTitle=确认
ErrorTitle=错误
WinVersionTooLowError=需要 %1 %2 或更高版本（Windows 10 21H2 起）。
SetupAppRunningError=%1 正在运行。%n%n请先关闭它，再点“确定”继续，或点“取消”退出。
UninstallAppRunningError=%1 正在运行。%n%n请先关闭它，再点“确定”继续，或点“取消”退出。
ExitSetupTitle=退出安装
ExitSetupMessage=安装还没有完成。现在退出，小屋就不会装好。%n%n要退出吗？
ButtonBack=< 上一步(&B)
ButtonNext=下一步(&N) >
ButtonInstall=安装(&I)
ButtonOK=确定
ButtonCancel=取消
ButtonYes=是(&Y)
ButtonNo=否(&N)
ButtonFinish=完成(&F)
ButtonBrowse=浏览(&B)...
ButtonWizardBrowse=浏览(&R)...
ButtonNewFolder=新建文件夹(&M)
ClickNext=点“下一步”继续，或点“取消”退出。
BrowseDialogTitle=选择文件夹
BrowseDialogLabel=在下面选择一个文件夹，然后点“确定”。
NewFolderName=新建文件夹
WizardSelectDir=选择安装位置
SelectDirDesc=把 [name] 装在哪里？
SelectDirLabel3=[name] 会安装到下面的文件夹。
SelectDirBrowseLabel=点“下一步”继续。想换一个文件夹，请点“浏览”。
DiskSpaceMBLabel=至少需要 [mb] MB 可用空间。
DirExistsTitle=文件夹已存在
DirExists=文件夹：%n%n%1%n%n已经存在。仍然装在这里吗？
WizardSelectTasks=附加选项
SelectTasksDesc=还需要做些什么？
SelectTasksLabel2=选择安装 [name] 时要做的事，然后点“下一步”。
WizardReady=准备安装
ReadyLabel1=[name] 已准备好安装到这台电脑。
ReadyLabel2a=点“安装”开始，或点“上一步”修改设置。
ReadyLabel2b=点“安装”开始。
ReadyMemoDir=安装位置：
ReadyMemoTasks=附加选项：
WizardPreparing=正在准备安装
PreparingDesc=正在准备安装 [name]。
WizardInstalling=正在安装
InstallingLabel=正在安装 [name]，请稍候。
StatusExtractFiles=正在解压文件...
StatusCreateIcons=正在创建快捷方式...
StatusSavingUninstall=正在保存卸载信息...
StatusRunProgram=正在完成安装...
FinishedHeadingLabel=[name] 安装完成
FinishedLabelNoIcons=[name] 已经装好了。
FinishedLabel=[name] 已经装好了，可以从开始菜单或桌面打开。
ClickFinish=点“完成”退出。
ConfirmUninstall=确定要卸载 %1 吗？
WizardUninstalling=卸载
StatusUninstalling=正在卸载 %1...
UninstallStatusLabel=正在卸载 %1，请稍候。
UninstalledAll=%1 已经卸载。
#endif

[CustomMessages]
DesktopTask=在桌面创建快捷方式
OtherTasks=快捷方式：
OpenNow=现在打开我的小屋
NeedWebView2=小屋需要 Microsoft Edge WebView2 运行时，这台电脑上还没有安装。%n%n现在打开微软官方下载吗？安装完成后，再打开小屋就好。

[Tasks]
Name: "desktopicon"; Description: "{cm:DesktopTask}"; GroupDescription: "{cm:OtherTasks}"

[InstallDelete]
; An update must not leave old pages behind. Saves and settings live elsewhere, in %LOCALAPPDATA%\MyLittleHouse.
Type: filesandordirs; Name: "{app}\arcade"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{userdesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:OpenNow}"; Flags: nowait postinstall skipifsilent; Check: HasWebView2

[Code]
const
  { Where Microsoft says the Evergreen runtime registers itself. }
  WebView2Key = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function HasWebView2: Boolean;
var
  Version: String;
begin
  Result := (RegQueryStringValue(HKLM32, WebView2Key, 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'))
    or (RegQueryStringValue(HKCU, WebView2Key, 'pv', Version) and (Version <> '') and (Version <> '0.0.0.0'));
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  ErrorCode: Integer;
begin
  if (CurStep = ssPostInstall) and not WizardSilent and not HasWebView2 then
    if MsgBox(CustomMessage('NeedWebView2'), mbConfirmation, MB_YESNO) = IDYES then
      ShellExec('open', 'https://go.microsoft.com/fwlink/p/?LinkId=2124703', '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode);
end;
