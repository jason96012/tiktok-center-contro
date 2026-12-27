param([string]$ReleaseDirectory = "release")
$ErrorActionPreference = "Stop"
$release = (Resolve-Path $ReleaseDirectory).Path
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$zip = Join-Path $release "TikTokLiveAssistant-${version}-win-unpacked.zip"
$installer = Join-Path $release "TikTokLiveAssistant-Setup-${version}-x64.exe"
$destination = Join-Path ([System.IO.Path]::GetTempPath()) ("tla-verify-" + [Guid]::NewGuid())
function Assert-LastExitCode {
    if ($LASTEXITCODE -ne 0) { throw "驗證指令失敗，離開代碼 $LASTEXITCODE" }
}
try {
    Expand-Archive -LiteralPath $zip -DestinationPath $destination
    $packageRoot = $destination
    if (Test-Path -LiteralPath (Join-Path $destination "win-unpacked")) {
        $packageRoot = Join-Path $destination "win-unpacked"
    }
    foreach ($relative in @("vulkan-1.dll", "resources/app.asar", "resources/default-assets", "resources/docs", "resources/pear-tools/7za.exe")) {
        if (!(Test-Path -LiteralPath (Join-Path $packageRoot $relative))) { throw "缺少 $relative" }
    }
    foreach ($file in Get-ChildItem (Join-Path $release "win-unpacked") -File -Recurse) {
        $relative = $file.FullName.Substring((Join-Path $release "win-unpacked").Length + 1)
        $restored = Join-Path $packageRoot $relative
        if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $restored).Hash) {
            throw "解壓檔案 SHA-256 不一致 $relative"
        }
    }
    node tools/pe-verify.mjs $packageRoot $installer
    Assert-LastExitCode
    $entries = & node node_modules/@electron/asar/bin/asar.js list (Join-Path $packageRoot "resources/app.asar")
    Assert-LastExitCode
    foreach ($entry in @("/dist/main/main.js", "/dist/web/index.html", "/dist/web/audio-host.html", "/dist/web/overlay/view.html")) {
        if ($entry -notin ($entries -replace '\\', '/')) { throw "app.asar 缺少 $entry" }
    }
    $lines = foreach ($artifact in (@($zip, $installer) + @(Get-ChildItem $release -File | Where-Object { $_.Name -eq "latest.yml" -or $_.Extension -eq ".blockmap" } | ForEach-Object FullName))) {
        $hash = (Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash.ToLowerInvariant()
        $file = Get-Item -LiteralPath $artifact
        Write-Host ("ARTIFACT {0} {1} {2}" -f $file.Name, $file.Length, $hash)
        "$hash  $($file.Name)"
    }
    $lines | Set-Content -LiteralPath (Join-Path $release "SHA256SUMS.txt") -Encoding ascii
}
finally {
    if (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Recurse -Force }
}
