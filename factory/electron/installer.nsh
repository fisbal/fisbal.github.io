; MartinB apps — installer hook (electron-builder includes this file).
; The default "is the app running?" check asks the app to close, but an app that lives in the tray
; (TechFix's always-on shield) only hides itself, so the installer stopped with "cannot be closed".
; The new version is installing anyway, so the old one is stopped for good (another user's copy can't be touched without admin rights).
!macro customCheckAppRunning
  nsExec::Exec '"$SYSDIR\taskkill.exe" /f /t /im "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 1500
!macroend
