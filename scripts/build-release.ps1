# 一键发布打包：tauri build → 归档安装包 → 刷新 latest.json → 清理构建缓存。
#
# 为什么单独写这个包装：用户要求「每次构建完都要清理构建缓存」，而 cargo clean / 删除
# 在本机被系统层拦下（File.Delete 假成功），只能走截断法。这里把「构建 → 归档 → 清理」
# 固化成一条命令，避免每次手工漏清或清早了把产物删掉。
#
# 用法：
#   pwsh -NoProfile -File scripts/build-release.ps1
#
# 环境要求（缺一不可）：
#   - src-tauri/.cargo/toolchain/bin 里的 llvm-mingw 工具链
#   - NSIS 在 %NSIS_PATH%
#   - 签名私钥 %TAURI_SIGNING_PRIVATE_KEY% + tmp/updater-backup/updater-password.txt

[CmdletBinding()]
param(
    [string]$TargetDir = 'D:\moli-cargo-target',
    [string]$ArchiveDir = 'C:\Users\admin\Desktop\Moli安装包',
    # 安装包下载基址：latest.json 的 url 指向这里。设为 https://xuyu.lxi.be/download
    # 即走国内镜像（需先把 exe/sig 传到镜像对应目录）；缺省用 GitHub Release 资产。
    [string]$DownloadBase = ''
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repo

$version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
Write-Output "== xuyu $version 开始打包 =="

$env:CARGO_TARGET_DIR = $TargetDir
$env:PATH = "C:\Users\admin\.cargo\bin;$repo\src-tauri\.cargo\toolchain\bin;$env:PATH"
$env:NSIS_PATH = 'C:/Users/admin/AppData/Local/tauri/NSIS-3.13/Bin'
$env:TAURI_SIGNING_PRIVATE_KEY = 'C:/Users/admin/.tauri/moli-min.key'
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = (Get-Content -LiteralPath 'tmp/updater-backup/updater-password.txt' -Raw).Trim()

$buildLog = Join-Path $repo "tmp\tauri-build-$version.log"

# 修复：CARGO_TARGET_DIR 指向 D: 时，NSIS 仍在 src-tauri\target\<triple>\release 里找
# WebView2Loader.dll（磁盘清理删掉 src-tauri\target 后打包会报「no files found」）。
# 打包前把 x64 WebView2Loader.dll 预置到 NSIS 期望路径；优先用本次构建产物，退回 registry 源。
$nsisLoaderDir = Join-Path $repo 'src-tauri\target\x86_64-pc-windows-gnu\release'
$loaderName = 'WebView2Loader.dll'
$loaderSrc = Join-Path $TargetDir "x86_64-pc-windows-gnu\release\$loaderName"
if (-not (Test-Path -LiteralPath $loaderSrc)) {
    $loaderSrc = Get-ChildItem -Path (Join-Path $env:USERPROFILE '.cargo\registry\src') -Recurse -Filter $loaderName -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1 -ExpandProperty FullName
}
if ($loaderSrc -and (Test-Path -LiteralPath $loaderSrc)) {
    New-Item -ItemType Directory -Force -Path $nsisLoaderDir | Out-Null
    Copy-Item -LiteralPath $loaderSrc -Destination (Join-Path $nsisLoaderDir $loaderName) -Force
    Write-Output "== 已预置 WebView2Loader.dll -> NSIS 期望路径 =="
} else {
    Write-Output "== 警告：未找到 WebView2Loader.dll 源，打包可能失败 =="
}

& npm run tauri build -- --bundles nsis 2>&1 | Tee-Object -FilePath $buildLog
if ($LASTEXITCODE -ne 0) {
    Write-Output "构建失败，保留缓存便于排查。日志：$buildLog"
    exit $LASTEXITCODE
}

$bundleDir = Join-Path $TargetDir 'x86_64-pc-windows-gnu\release\bundle\nsis'
# Tauri 产物名是 "<productName>_<version>_x64-setup.exe"（productName = "絮语 Xuyu"），
# 归档统一改名成 Xuyu-Setup-<version>.exe，latest.json 里的 url 也按这个文件名生成。
$bundleExe = Get-ChildItem -LiteralPath $bundleDir -Filter "*_$version`_x64-setup.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
$bundleSig = if ($bundleExe) { Get-Item -LiteralPath "$($bundleExe.FullName).sig" -ErrorAction SilentlyContinue } else { $null }
if (-not $bundleExe -or -not $bundleSig) {
    Write-Output "找不到 $version 的 exe/sig，构建产物不完整。目录：$bundleDir"
    exit 1
}

$archiveExe = Join-Path $ArchiveDir "Xuyu-Setup-$version.exe"
$archiveSig = Join-Path $ArchiveDir "Xuyu-Setup-$version.exe.sig"

# 归档：先复制产物，确认落盘后再清缓存
if (-not (Test-Path -LiteralPath $ArchiveDir)) { New-Item -ItemType Directory -Path $ArchiveDir | Out-Null }
Copy-Item -LiteralPath $bundleExe.FullName -Destination $archiveExe -Force
Copy-Item -LiteralPath $bundleSig.FullName -Destination $archiveSig -Force
$archived = Get-Item -LiteralPath $archiveExe
Write-Output ("归档：{0}（{1:N1} MB，SHA256 {2}）" -f $archived.FullName, ($archived.Length / 1MB),
    (Get-FileHash -LiteralPath $archived.FullName -Algorithm SHA256).Hash)

# 2.0 便携绿色版：解压即用，数据与安装版共用 %APPDATA%\app.xuyu.desktop（不做便携重定向）。
# zip 内只放 xuyu.exe + 一页说明，避免把 WebView2 安装器等塞进便携包。
$releaseBin = Join-Path $TargetDir 'x86_64-pc-windows-gnu\release\xuyu.exe'
if (-not (Test-Path -LiteralPath $releaseBin)) {
    Write-Output "找不到 release 二进制：$releaseBin"
    exit 1
}
$stageDir = Join-Path $repo "tmp\portable-stage-$version"
if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }
New-Item -ItemType Directory -Path $stageDir | Out-Null
Copy-Item -LiteralPath $releaseBin -Destination (Join-Path $stageDir 'xuyu.exe') -Force
# 便携版必须带 WebView2Loader.dll（WebView2 运行时加载器，动态加载）——缺它双击会弹「系统错误」。
# 注意：要带的是这个加载器，不是臃肿的 WebView2 安装器；WebView2 运行时仍需系统自带。
$portableLoader = Join-Path $TargetDir 'x86_64-pc-windows-gnu\release\WebView2Loader.dll'
if (-not (Test-Path -LiteralPath $portableLoader)) {
    $portableLoader = Get-ChildItem -Path (Join-Path $env:USERPROFILE '.cargo\registry\src') -Recurse -Filter 'WebView2Loader.dll' -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1 -ExpandProperty FullName
}
if ($portableLoader -and (Test-Path -LiteralPath $portableLoader)) {
    Copy-Item -LiteralPath $portableLoader -Destination (Join-Path $stageDir 'WebView2Loader.dll') -Force
    Write-Output '便携版已附带 WebView2Loader.dll'
} else {
    Write-Output '警告：未找到 WebView2Loader.dll，便携版可能无法启动'
}
@'
絮语 Xuyu 便携版（绿色版）

1. 把 xuyu.exe 解压到任意目录，双击即用，无需安装。
2. 聊天记录 / 角色 / 设置等数据保存在数据目录 %APPDATA%\app.xuyu.desktop，
   与安装版共用同一份数据；便携版本身不携带数据，换机器请自行拷贝该目录。
3. 首次运行需要系统已装 WebView2 运行时（Windows 10/11 通常自带）。
4. 项目主页：https://xuyu.lxi.be/    源码：https://github.com/ya-chang/xuyu
'@ | Set-Content -LiteralPath (Join-Path $stageDir '便携版说明.txt') -Encoding UTF8
$archiveZip = Join-Path $ArchiveDir "Xuyu-Portable-$version.zip"
Compress-Archive -Path (Join-Path $stageDir '*') -DestinationPath $archiveZip -Force
$archivedZip = Get-Item -LiteralPath $archiveZip
Write-Output ("便携版：{0}（{1:N1} MB，SHA256 {2}）" -f $archivedZip.FullName, ($archivedZip.Length / 1MB),
    (Get-FileHash -LiteralPath $archivedZip.FullName -Algorithm SHA256).Hash)

# latest.json 的 url 指向安装包下载基址（默认 GitHub Release 资产，可切镜像），
# BaseURL 必须带版本号（GitHub）或是镜像目录（xuyu.lxi.be/download）。
$releaseBaseUrl = if ($DownloadBase) {
    $DownloadBase.TrimEnd('/')
} else {
    "https://github.com/ya-chang/xuyu/releases/download/v$version"
}
& node scripts/make-latest-json.js src-tauri/tauri.conf.json $ArchiveDir $version $releaseBaseUrl
if ($LASTEXITCODE -ne 0) { Write-Output 'latest.json 刷新失败'; exit $LASTEXITCODE }
Copy-Item -LiteralPath (Join-Path $ArchiveDir 'latest.json') -Destination (Join-Path $repo 'latest.json') -Force

# 构建缓存清理（用户明确要求：每次构建完都清）
& pwsh -NoProfile -File (Join-Path $PSScriptRoot 'clean-target.ps1') -Target $TargetDir

Write-Output "== $version 打包完成：产物已归档，缓存已清 =="
