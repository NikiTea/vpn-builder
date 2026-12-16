; Use the executable name, not a directory prefix. Let the app exit normally
; so it can restore the user's proxy settings before an update or uninstall.
!macro customCheckAppRunning
  Push $R0
  checkBuilder:
    nsProcess::_FindProcess "${APP_EXECUTABLE_FILENAME}"
    Pop $R0
    StrCmp $R0 603 builderClosed
    StrCmp $R0 0 builderRunning
    MessageBox MB_ICONSTOP "Process check failed ($R0)" /SD IDOK
    Goto cancelBuilder
  builderRunning:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY checkBuilder
  cancelBuilder:
    SetErrorLevel 1
    Quit
  builderClosed:
  Pop $R0
!macroend
