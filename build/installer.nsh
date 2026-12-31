; Older releases shipped Gradle intermediates. Their paths exceed MAX_PATH
; when the old NSIS uninstaller stages files under $PLUGINSDIR\old-install.
; Shorten only unused Android build directories before that uninstaller runs.
!macro shortenGradle path name
  ${If} ${FileExists} "$INSTDIR\resources\app.asar.unpacked\node_modules\@capacitor\${path}\build\intermediates\*.*"
    Rename "$INSTDIR\resources\app.asar.unpacked\node_modules\@capacitor\${path}\build" "$INSTDIR\lumo-gradle-${name}"
    ClearErrors
  ${EndIf}
!macroend

!macro customInit
  ${If} ${FileExists} "$INSTDIR\Uninstall Lumo.exe"
    !insertmacro shortenGradle "android\capacitor" "core"
    !insertmacro shortenGradle "app\android" "app"
  ${EndIf}
!macroend
