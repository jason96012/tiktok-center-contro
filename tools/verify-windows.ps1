<#
  直播助手 — Windows 一鍵驗證工具（繁體中文）

  用途：一般使用者不必開終端機、不必記指令。
       雙擊「一鍵驗證.bat」後，這個工具會：
         1. 檢查這台電腦的環境（Windows 版本、記憶體、磁碟空間、系統語音）
         2. 用程式內建的「一鍵驗證模式」真正跑完 18 項自我測試
         3. 把完整報告（Markdown）存到桌面並打開給你看
         4. 視窗留在畫面上，讓你看得到結果

  原則：這支工具只負責「執行」與「呈現」，通過與否一律由程式產生的證據決定；
       缺少條件（沒有開播帳號、沒有金鑰）會顯示「未驗證 / 受阻」，不會假裝通過。
#>

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-Head([string]$text) {
  Write-Host ''
  Write-Host "  $text" -ForegroundColor Cyan
  Write-Host ('  ' + ('─' * 58)) -ForegroundColor DarkGray
}
function Write-Ok([string]$text)   { Write-Host "   [OK]   $text" -ForegroundColor Green }
function Write-Note([string]$text) { Write-Host "   [注意] $text" -ForegroundColor Yellow }
function Write-Bad([string]$text)  { Write-Host "   [問題] $text" -ForegroundColor Red }

Clear-Host
Write-Host ''
Write-Host '  ============================================================' -ForegroundColor DarkCyan
Write-Host '   TikTok LIVE 智慧直播助手 — 一鍵驗證工具' -ForegroundColor White
Write-Host '   這個工具會實際測試功能，不是只看按鈕有沒有反應。' -ForegroundColor Gray
Write-Host '  ============================================================' -ForegroundColor DarkCyan

# ---------------------------------------------------------------- 1. 找程式
Write-Head '第 1 步：找到直播助手程式'

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$candidates = @(
  (Join-Path $scriptDir 'TikTok LIVE 智慧直播助手.exe'),
  (Join-Path $scriptDir '..\TikTok LIVE 智慧直播助手.exe'),
  (Join-Path $scriptDir '..\win-unpacked\TikTok LIVE 智慧直播助手.exe'),
  (Join-Path $env:LOCALAPPDATA 'Programs\TikTok LIVE 智慧直播助手\TikTok LIVE 智慧直播助手.exe'),
  (Join-Path ${env:ProgramFiles} 'TikTok LIVE 智慧直播助手\TikTok LIVE 智慧直播助手.exe')
)

$exe = $null
foreach ($c in $candidates) {
  if ($c -and (Test-Path -LiteralPath $c)) { $exe = (Resolve-Path -LiteralPath $c).Path; break }
}

if (-not $exe) {
  Write-Bad '找不到「TikTok LIVE 智慧直播助手.exe」。'
  Write-Host ''
  Write-Host '   請把這個驗證工具放到程式資料夾裡（和 .exe 同一個資料夾）再執行一次。' -ForegroundColor Gray
  Write-Host '   例如：C:\Users\你的名字\AppData\Local\Programs\TikTok LIVE 智慧直播助手\' -ForegroundColor Gray
  Write-Host ''
  Read-Host '   按 Enter 關閉'
  exit 1
}
Write-Ok "找到程式：$exe"

# ---------------------------------------------------------------- 2. 環境檢查
Write-Head '第 2 步：檢查這台電腦的環境'

$os = Get-CimInstance Win32_OperatingSystem
$ramGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
$drive = (Get-Item -LiteralPath $exe).PSDrive.Name
$freeGb = [math]::Round((Get-PSDrive -Name $drive).Free / 1GB, 1)

Write-Host "   Windows：$($os.Caption) $($os.Version)" -ForegroundColor Gray
Write-Host "   記憶體：$ramGb GB" -ForegroundColor Gray
Write-Host "   磁碟空間：$freeGb GB（$drive 槽）" -ForegroundColor Gray

if ($ramGb -lt 4) { Write-Note '記憶體小於 4 GB，長時間開播可能比較吃力。' } else { Write-Ok '記憶體足夠。' }
if ($freeGb -lt 2) { Write-Note '磁碟可用空間小於 2 GB，建議清出空間。' } else { Write-Ok '磁碟空間足夠。' }

# 系統語音（Windows 內建語音引擎要用它；沒有安裝時語音會改用免金鑰雲端語音）
try {
  Add-Type -AssemblyName System.Speech
  $voices = (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() |
    Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name }
  if ($voices -and $voices.Count -gt 0) {
    Write-Ok "系統語音：$($voices.Count) 個（例：$($voices[0])）"
  } else {
    Write-Note '這台電腦沒有安裝系統語音，程式會自動改用免金鑰雲端語音（微軟曉臻）。'
  }
  $zh = $voices | Where-Object { $_ -match 'Chinese|Huihui|Hanhan|Yating|Zhiwei|Xiaoxiao' }
  if (-not $zh) { Write-Note '沒有找到中文系統語音；需要中文朗讀時請用免金鑰雲端語音或安裝中文語音套件。' }
} catch {
  Write-Note '無法讀取系統語音清單（不影響驗證，語音會改用免金鑰雲端語音）。'
}

# ---- LIVE Studio 是否安裝（只做偵測與提示，不代替程式內的一鍵檢查）
$studioPaths = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\TikTok LIVE Studio'),
  (Join-Path ${env:ProgramFiles} 'TikTok LIVE Studio'),
  (Join-Path ${env:ProgramFiles(x86)} 'TikTok LIVE Studio')
)
$studio = $studioPaths | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if ($studio) {
  Write-Ok "已安裝 TikTok LIVE Studio：$studio"
  Write-Host '         記得在程式內按「直播圖層管理 → LIVE Studio 一鍵檢查」再開播。' -ForegroundColor Gray
} else {
  Write-Note '這台電腦找不到 TikTok LIVE Studio（若你要用 OBS，同一組圖層網址也可以貼上）。'
}

# 播放裝置（觀眾聽不聽得到聲音的關鍵）
try {
  $audioDevices = Get-CimInstance Win32_SoundDevice | Where-Object { $_.Status -eq 'OK' } | Select-Object -ExpandProperty Name
  if ($audioDevices) { Write-Ok "音訊裝置：$($audioDevices -join '、')" }
  else { Write-Note '找不到可用的音訊輸出裝置；音樂與語音不會有聲音。' }
} catch {
  Write-Note '無法查詢音訊裝置（不影響其他檢查）。'
}

# ---------------------------------------------------------------- 3. 跑驗證
Write-Head '第 3 步：實際執行 18 項自我測試（約 20～40 秒）'
Write-Host '   測試會做這些事：' -ForegroundColor Gray
Write-Host '     ‧ 真的合成一段中文語音並播放' -ForegroundColor Gray
Write-Host '     ‧ 真的向 YouTube 取得影片資訊、真的開始播放' -ForegroundColor Gray
Write-Host '     ‧ 檢查圖層網址、權杖權限、設定檔寫入、備份、日誌輪替、斷線處理' -ForegroundColor Gray
Write-Host ''

$desktop = [Environment]::GetFolderPath('Desktop')
if (-not (Test-Path -LiteralPath $desktop)) { $desktop = $env:USERPROFILE }
$reportPath = Join-Path $desktop ("直播助手-測試報告-{0}.md" -f (Get-Date -Format 'yyyy-MM-dd-HHmm'))
$logPath = Join-Path $desktop ("直播助手-測試紀錄-{0}.txt" -f (Get-Date -Format 'yyyy-MM-dd-HHmm'))

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $exe
$psi.Arguments = "--selftest --out `"$reportPath`""
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.CreateNoWindow = $true
$psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
$psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8

$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
$null = $proc.Start()

# 即時把程式輸出印出來（使用者看得到進度）
$lines = New-Object System.Collections.Generic.List[string]
while (-not $proc.HasExited) {
  $line = $proc.StandardOutput.ReadLine()
  if ($null -ne $line) {
    $lines.Add($line)
    if ($line.Trim().Length -gt 0) { Write-Host "   $line" -ForegroundColor Gray }
  } else {
    Start-Sleep -Milliseconds 120
  }
  if ((Get-Date) - $proc.StartTime -gt [TimeSpan]::FromMinutes(4)) {
    try { $proc.Kill() } catch { }
    Write-Bad '驗證超過 4 分鐘仍未結束，已中止。請看桌面上的紀錄檔。'
    break
  }
}
$stderr = $proc.StandardError.ReadToEnd()
if ($stderr -and $stderr.Trim().Length -gt 0) { $lines.Add($stderr) }
$code = $proc.ExitCode

try { Set-Content -LiteralPath $logPath -Value ($lines -join "`r`n") -Encoding UTF8 } catch { }

# ---------------------------------------------------------------- 4. 結果
Write-Head '第 4 步：結果'

$summary = $lines | Where-Object { $_ -match 'REAL_PASS|SIM_PASS|FAIL|NOT_TESTED|BLOCKED' }
if ($summary) { $summary | ForEach-Object { Write-Host "   $_" -ForegroundColor White } }

switch ($code) {
  0 {
    Write-Host ''
    Write-Ok '驗證完成，沒有失敗項目。'
    Write-Host '   「模擬通過」只用模擬或故障注入驗證；「未驗證／受阻」代表這台電腦缺少條件（例如沒有開播中的帳號或沒有金鑰），不是程式壞掉。' -ForegroundColor Gray
  }
  2 {
    Write-Host ''
    Write-Bad '有項目「失敗」，請看桌面上的報告，裡面每一項都有原因與處理方式。'
  }
  default {
    Write-Host ''
    Write-Bad "驗證沒有完成（結束代碼 $code）。紀錄檔：$logPath"
  }
}

Write-Host ''
if (Test-Path -LiteralPath $reportPath) {
  Write-Ok "完整報告：$reportPath"
  $open = Read-Host '   要現在打開報告嗎？（直接按 Enter 開啟 / 輸入 n 略過）'
  if ($open -ne 'n') { Start-Process -FilePath 'notepad.exe' -ArgumentList "`"$reportPath`"" }
} else {
  Write-Note "沒有產生報告檔。紀錄檔在：$logPath"
}

Write-Host ''
Write-Host '   把報告檔（或整個 logs 資料夾）交給技術人員，就能知道哪裡需要處理。' -ForegroundColor Gray
Read-Host '   按 Enter 關閉視窗'
