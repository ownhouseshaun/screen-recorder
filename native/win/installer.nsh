; Added to the installer by electron-builder (nsis.include in electron-builder.yml).
;
; Before it changes anything the installer looks for a running "Screen Snap.exe", closes it, and gives up when there still is one. During an
; update the helper (SnapHelper.cs) has already made sure that the app is closed and can't be started, and what may be running for an instant
; under that name is only the stand-in, when someone clicks the shortcut. So the helper says that this look isn't needed.
!include "getProcessInfo.nsh"
Var pid

!macro customCheckAppRunning
  ReadEnvStr $R0 "SCREEN_SNAP_UPDATING"
  ${if} $R0 != "1"
    !insertmacro _CHECK_APP_RUNNING
  ${endIf}
!macroend
