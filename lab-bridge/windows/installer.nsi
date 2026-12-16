Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"

!define APP "Gini Lab Bridge"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\GiniLabBridge"
!define SHELL_EXE "$WINDIR\sysnative\WindowsPowerShell\v1.0\powershell.exe"

Name "${APP}"
OutFile "${OUTPUT}"
InstallDir "$PROGRAMFILES64\GiniLabBridge"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Gini Advanced Care Hospital"

!define MUI_ICON "${STAGE}\app.ico"
!define MUI_UNICON "${STAGE}\app.ico"
!define MUI_WELCOMEPAGE_TEXT "This installs the Gini Lab Bridge, which reads results from the lab analyzers and sends them to Scribe.$\r$\n$\r$\nIt does not change HealthRay's program, its COM ports or its settings. It starts in Read only mode, and opens no port until you finish the setup window.$\r$\n$\r$\nClick Next to continue."
!define MUI_FINISHPAGE_RUN "$INSTDIR\GiniLabBridge.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open the setup window now"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro Service ACTION
  nsExec::ExecToStack '"${SHELL_EXE}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\service.ps1" -Action ${ACTION}'
  Pop $0
  Pop $1
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "${APP} needs 64-bit Windows 10 or 11." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section "Install"
  SetShellVarContext all
  FindWindow $2 "" "${APP}"
  ${If} $2 <> 0
    MessageBox MB_ICONSTOP "Close the ${APP} window, then run the setup again." /SD IDOK
    Abort
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\service.ps1"
    nsExec::Exec '"${SHELL_EXE}" -NoProfile -NonInteractive -Command "Stop-ScheduledTask -TaskName GiniLabBridge -ErrorAction SilentlyContinue; Start-Sleep 3"'
    Pop $0
  ${EndIf}
  RMDir /r "$INSTDIR\src"
  RMDir /r "$INSTDIR\node"
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\*.*"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  !insertmacro Service install
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "The background service could not be set up:$\r$\n$1" /SD IDOK
    Abort "The background service could not be set up"
  ${EndIf}
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\GiniLabBridge.exe" "" "$INSTDIR\app.ico"
  CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\GiniLabBridge.exe" "" "$INSTDIR\app.ico"
  SetRegView 64
  WriteRegStr HKLM "${KEY}" "DisplayName" "${APP}"
  WriteRegStr HKLM "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${KEY}" "Publisher" "Gini Advanced Care Hospital"
  WriteRegStr HKLM "${KEY}" "DisplayIcon" "$INSTDIR\app.ico"
  WriteRegStr HKLM "${KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKLM "${KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext all
  !insertmacro Service remove
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "The bridge could not be stopped, so nothing was removed:$\r$\n$1" /SD IDOK
    Abort "The bridge could not be stopped"
  ${EndIf}
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  RMDir /r "$INSTDIR\src"
  RMDir /r "$INSTDIR\node"
  Delete "$INSTDIR\GiniLabBridge.exe"
  Delete "$INSTDIR\service.ps1"
  Delete "$INSTDIR\package.json"
  Delete "$INSTDIR\app.ico"
  Delete "$INSTDIR\uninstall.exe"
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete the settings, the log and any results not sent to Scribe yet?" /SD IDNO IDNO keep
    Delete "$INSTDIR\config.json"
    RMDir /r "$INSTDIR\data"
  keep:
  SetOutPath "$TEMP"
  RMDir "$INSTDIR"
  SetRegView 64
  DeleteRegKey HKLM "${KEY}"
SectionEnd
