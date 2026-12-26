; Auto-close VPN Builder during update/uninstall while preserving all user
; configs/profiles/OAuth tokens in %APPDATA%.
!macro customCheckAppRunning
  Push $R0
  Push $R1
  checkBuilder:
    nsProcess::_FindProcess "${APP_EXECUTABLE_FILENAME}"
    Pop $R0
    StrCmp $R0 603 builderClosed
    StrCmp $R0 0 builderTryClose
    MessageBox MB_ICONSTOP "Process check failed ($R0)" /SD IDOK
    Goto cancelBuilder

  builderTryClose:
    ; Wait up to 2.5s first in case the app already initiated a clean quit
    ; (allowing cleanupAll() to restore system proxy and stop sing-box/TUN).
    StrCpy $R1 0
  waitCleanExit:
    Sleep 500
    nsProcess::_FindProcess "${APP_EXECUTABLE_FILENAME}"
    Pop $R0
    StrCmp $R0 603 builderJustClosed
    IntOp $R1 $R1 + 1
    IntCmp $R1 5 tryGracefulClose waitCleanExit tryGracefulClose

  tryGracefulClose:
    ; Ask the process tree to close gracefully first.
    nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /IM "${APP_EXECUTABLE_FILENAME}" /T'
    Pop $R0
    StrCpy $R1 0
  waitGraceful:
    Sleep 500
    nsProcess::_FindProcess "${APP_EXECUTABLE_FILENAME}"
    Pop $R0
    StrCmp $R0 603 builderJustClosed
    IntOp $R1 $R1 + 1
    IntCmp $R1 3 forceClose waitGraceful forceClose

  forceClose:
    ; Force-close (handles minimizeToTray or older versions that ignore WM_CLOSE).
    ; User configs live in %APPDATA% and are never touched; sysproxy recovers on next launch.
    nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}" /T'
    Pop $R0
    Sleep 500
    nsProcess::_FindProcess "${APP_EXECUTABLE_FILENAME}"
    Pop $R0
    StrCmp $R0 603 builderJustClosed
    nsProcess::_KillProcess "${APP_EXECUTABLE_FILENAME}"
    Pop $R0
    StrCpy $R1 0
  waitForce:
    Sleep 500
    nsProcess::_FindProcess "${APP_EXECUTABLE_FILENAME}"
    Pop $R0
    StrCmp $R0 603 builderJustClosed
    IntOp $R1 $R1 + 1
    IntCmp $R1 6 builderRunning waitForce builderRunning

  builderRunning:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY checkBuilder
  cancelBuilder:
    Pop $R1
    Pop $R0
    SetErrorLevel 1
    Quit
  builderJustClosed:
    ; Give Windows and elevated TUN helper enough time to finish Kill Switch cleanup
    ; and release file handles.
    Sleep 2500

  builderClosed:
  checkSingbox:
    nsProcess::_FindProcess "sing-box.exe"
    Pop $R0
    StrCmp $R0 603 singboxClosed
    StrCmp $R0 0 singboxTryClose
    MessageBox MB_ICONSTOP "sing-box process check failed ($R0)" /SD IDOK
    Goto cancelBuilder

  singboxTryClose:
    ; Wait briefly in case sing-box.exe is still shutting down cleanly.
    StrCpy $R1 0
  waitSingboxClean:
    Sleep 500
    nsProcess::_FindProcess "sing-box.exe"
    Pop $R0
    StrCmp $R0 603 singboxJustClosed
    IntOp $R1 $R1 + 1
    IntCmp $R1 4 forceSingboxClose waitSingboxClean forceSingboxClose

  forceSingboxClose:
    nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /IM "sing-box.exe" /T'
    Pop $R0
    Sleep 500
    nsProcess::_FindProcess "sing-box.exe"
    Pop $R0
    StrCmp $R0 603 singboxJustClosed
    nsExec::ExecToLog '"$SYSDIR\taskkill.exe" /F /IM "sing-box.exe" /T'
    Pop $R0
    Sleep 500
    nsProcess::_FindProcess "sing-box.exe"
    Pop $R0
    StrCmp $R0 603 singboxJustClosed
    nsProcess::_KillProcess "sing-box.exe"
    Pop $R0
    StrCpy $R1 0
  waitSingboxForce:
    Sleep 500
    nsProcess::_FindProcess "sing-box.exe"
    Pop $R0
    StrCmp $R0 603 singboxJustClosed
    IntOp $R1 $R1 + 1
    IntCmp $R1 4 singboxRunning waitSingboxForce singboxRunning

  singboxRunning:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "sing-box.exe is still running (possibly elevated for TUN mode). Please disconnect VPN / stop sing-box.exe and click Retry." /SD IDCANCEL IDRETRY checkSingbox
    Goto cancelBuilder

  singboxJustClosed:
    Sleep 500
  singboxClosed:
  Pop $R1
  Pop $R0
!macroend
