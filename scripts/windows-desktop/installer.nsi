Unicode true
ManifestDPIAware true
RequestExecutionLevel user

!define PRODUCT "NewAI"
!define APP_EXE "NewAI.exe"
!define WEBVIEW_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
; Keep the original install ID so existing copies upgrade in place.
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\FilazooCRMDesktop"

Name "${PRODUCT}"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\${PRODUCT}"
InstallDirRegKey HKCU "${UNINSTALL_KEY}" "InstallLocation"
VIProductVersion "${APP_VERSION}"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "CompanyName" "${PRODUCT}"
VIAddVersionKey "FileDescription" "${PRODUCT} Windows Installer"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "${PRODUCT}"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!define MUI_ICON "${APP_ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Open ${PRODUCT}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function FindWebViewRuntime
  ReadRegStr $0 HKLM "${WEBVIEW_KEY}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${WEBVIEW_KEY}" "pv"
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext current
  Call FindWebViewRuntime
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    InitPluginsDir
    File "/oname=$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" "${WEBVIEW_SETUP}"
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install'
    Call FindWebViewRuntime
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      MessageBox MB_OK|MB_ICONSTOP "Microsoft WebView2 could not be installed. Check your internet connection and try Setup again." /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
  ${EndIf}

  SetOutPath "$INSTDIR"
  File "${WEBVIEW_SDK}\lib\net462\Microsoft.Web.WebView2.Core.dll"
  File "${WEBVIEW_SDK}\lib\net462\Microsoft.Web.WebView2.WinForms.dll"
  File "/oname=WebView2-LICENSE.txt" "${WEBVIEW_SDK}\LICENSE.txt"
  !macro InstallLoader ARCH
    SetOutPath "$INSTDIR\runtimes\win-${ARCH}\native"
    File "${WEBVIEW_SDK}\runtimes\win-${ARCH}\native\WebView2Loader.dll"
  !macroend
  !insertmacro InstallLoader x64
  !insertmacro InstallLoader x86
  !insertmacro InstallLoader arm64
  SetOutPath "$INSTDIR"
  File "/oname=${APP_EXE}" "${APP_FILE}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateShortcut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\${APP_EXE}"
  CreateShortcut "$DESKTOP\${PRODUCT}.lnk" "$INSTDIR\${APP_EXE}"

  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "DisplayName"
  ReadRegStr $1 HKCU "${UNINSTALL_KEY}" "InstallLocation"
  ${If} $0 == "Filazoo CRM"
  ${AndIf} $1 == $INSTDIR
    Delete "$SMPROGRAMS\Filazoo CRM.lnk"
    Delete "$DESKTOP\Filazoo CRM.lnk"
    Delete "$INSTDIR\FilazooCRM.exe"
  ${EndIf}

  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "${PRODUCT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  Delete "$DESKTOP\${PRODUCT}.lnk"
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\WebView2-LICENSE.txt"
  !macro RemoveLoader ARCH
    Delete "$INSTDIR\runtimes\win-${ARCH}\native\WebView2Loader.dll"
    RMDir "$INSTDIR\runtimes\win-${ARCH}\native"
    RMDir "$INSTDIR\runtimes\win-${ARCH}"
  !macroend
  !insertmacro RemoveLoader x64
  !insertmacro RemoveLoader x86
  !insertmacro RemoveLoader arm64
  RMDir "$INSTDIR\runtimes"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  RMDir "$INSTDIR"
SectionEnd
