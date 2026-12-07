; Windows のインストーラーへの追加。インストール先のフォルダ名を、記号の無い mujica にする（表示名は変えない）。
; 変えるのは、新しく入れるときの既定の場所（LocalAppData の直下）だけ。
; すでに入っている場所（uninstall.exe がある）と、ほかの場所を指定したときは、そのままにする。
; このファイルは雛形の定義（PRODUCTNAME など）より先に読み込まれるので、それらは関数の中で使えない。

!macro MUJICA_DEFAULT_DIR
  ${IfNot} ${FileExists} "$INSTDIR\uninstall.exe"
    ${GetParent} "$INSTDIR" $R9
    ${If} $R9 == "$LOCALAPPDATA"
      StrCpy $INSTDIR "$LOCALAPPDATA\mujica"
    ${EndIf}
  ${EndIf}
!macroend

; 画面を出すとき（通常と、進み具合だけの表示）：最初の画面より前に変えるので、選ぶ画面にも mujica が出る
!define MUI_CUSTOMFUNCTION_GUIINIT MujicaGuiInit
Function MujicaGuiInit
  !insertmacro MUJICA_DEFAULT_DIR
FunctionEnd

; 画面を出さないとき（/S）：上の関数が呼ばれないので、ファイルを置く直前に変える
!macro NSIS_HOOK_PREINSTALL
  ${If} ${Silent}
    StrCpy $R8 "$INSTDIR"
    !insertmacro MUJICA_DEFAULT_DIR
    ${If} $R8 != "$INSTDIR"
      SetOutPath "$INSTDIR"
      RMDir "$R8" ; 雛形が先に作った空のフォルダを消す（空でなければ消えない）
    ${EndIf}
  ${EndIf}
!macroend
