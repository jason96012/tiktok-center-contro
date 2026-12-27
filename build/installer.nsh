; 安裝程式自訂腳本（繁體中文）
; 目的：讓完全不懂電腦的使用者也能安心安裝
!macro customInstall
  ; 建立「開始直播助手」的桌面捷徑名稱（由 productName 決定）
  WriteRegStr HKCU "Software\TikTokLiveAssistant" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\TikTokLiveAssistant" "Version" "${VERSION}"
!macroend

!macro customUnInstall
  ; 解除安裝時保留使用者設定（避免使用者重新安裝後要重新設定）
  ; 若使用者要完全移除，可手動刪除 %APPDATA%\TikTok LIVE 智慧直播助手
  DeleteRegKey HKCU "Software\TikTokLiveAssistant"
!macroend
