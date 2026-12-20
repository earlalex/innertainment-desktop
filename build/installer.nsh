; build/installer.nsh — Refresh Windows Shell icon cache on install/upgrade
; so Desktop & Start Menu shortcuts immediately render the custom app logo.

!macro customInstall
  System::Call 'shell32.dll::SHChangeNotify(i 0x08000000, i 0x0000, i 0, i 0)'
!macroend
