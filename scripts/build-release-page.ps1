# 生成「絮语 Xuyu」官方发布页（LXI 站点首页 docs/site/index.html）。
#
# 页面内容：Hero + 四支柱 + 插件市场预览图集 + 最新版本下载（直链 GitHub Release 资产）
# + 安装包大小与 SHA256（一键复制）+ CHANGELOG 时间线 + GitHub 仓库链接。
# 数据来源：package.json 版本、CHANGELOG.md、C:\Users\admin\Desktop\Moli安装包 归档。
#
# 用法：
#   pwsh -NoProfile -File scripts/build-release-page.ps1            # 生成 docs/site/index.html
#   pwsh -NoProfile -File scripts/build-release-page.ps1 -Publish   # 生成后上传到 LXI 站点
#
# -Publish 依赖 xuyu-plugins/scripts/publish-lxi.ps1（SFTP 上传，凭据在
# C:\Users\admin\.lxi\hosting.json，绝不进仓库）。

[CmdletBinding()]
param(
    [switch]$Publish,
    [string]$ArchiveDir = 'C:\Users\admin\Desktop\Moli安装包',
    [int]$ChangelogVersions = 2
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json).version
$exeName = "Xuyu-Setup-$version.exe"
$exePath = Join-Path $ArchiveDir $exeName
if (-not (Test-Path -LiteralPath $exePath)) {
    throw "找不到安装包：$exePath（先跑 scripts/build-release.ps1 出包）"
}
$exe = Get-Item -LiteralPath $exePath
$sha256 = (Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash
$sizeMb = [Math]::Round($exe.Length / 1MB, 1)
# 2.0 便携绿色版：与安装版同一发布资产，数据共用 %APPDATA%\app.xuyu.desktop
$zipName = "Xuyu-Portable-$version.zip"
$zipPath = Join-Path $ArchiveDir $zipName
$portableMb = if (Test-Path -LiteralPath $zipPath) { [Math]::Round((Get-Item -LiteralPath $zipPath).Length / 1MB, 1) } else { 0 }
$releaseBase = "https://github.com/ya-chang/xuyu/releases/download/v$version"

# ---- CHANGELOG 摘要：取最近 N 个版本段落，转义后做最小 markdown 转换 ----
$changelog = Get-Content -LiteralPath (Join-Path $repo 'CHANGELOG.md') -Raw
function Convert-MiniMarkdown([string]$text) {
    $t = $text.Trim()
    $t = [System.Net.WebUtility]::HtmlEncode($t)
    $t = [regex]::Replace($t, '\*\*(.+?)\*\*', '<strong>$1</strong>')
    $t = [regex]::Replace($t, '`([^`]+)`', '<code>$1</code>')
    $t = [regex]::Replace($t, '\[([^\]]+)\]\(([^)]+)\)', '<a href="$2" target="_blank" rel="noopener">$1</a>')
    return $t
}
# [regex]::Split 会把标题前的前言（# Changelog…）留作第 0 段，先滤掉再取最近 N 个版本
$sections = [regex]::Split($changelog, '(?m)^## \[') |
    Where-Object { $_.Trim() -and ($_ -match '^\d[\w.\-]*\]\s*-\s*\d{4}') } |
    Select-Object -First $ChangelogVersions
function Convert-Section([string]$sectionText) {
    # 更新日志只展示「大概内容」：版本芯片 + 日期 + 首段摘要一句话，
    # 不展开 Added/Changed/Fixed 明细（明细看 GitHub CHANGELOG）。
    $lines = $sectionText.Split("`n")
    $head = ($lines[0].Trim() -replace '^(.+?)\]\s*-\s*(.+)$', '<h3><span class="ver-chip">v$1</span><span class="date">$2</span></h3>')
    $summary = New-Object System.Collections.Generic.List[string]
    foreach ($line in ($lines | Select-Object -Skip 1)) {
        $l = $line.Trim()
        if ($l -eq '') { if ($summary.Count -gt 0) { break } else { continue } }
        # 遇到小节标题或条目列表即停止——这些是明细，不上发布页
        if ($l.StartsWith('### ') -or $l.StartsWith('- ')) { break }
        $summary.Add($l)
    }
    $para = if ($summary.Count -gt 0) {
        # 只保留摘要首句（大概内容），过长再截断
        $s = ($summary -join ' ')
        $first = if ($s -match '^(.*?。)') { $Matches[1] } else { $s }
        if ($first.Length -gt 80) { $first = $first.Substring(0, 80) + '…' }
        '<p>' + (Convert-MiniMarkdown $first) + '</p>'
    } else { '' }
    return '<article class="log">' + $head + $para + '</article>'
}
$changelogHtml = ($sections | ForEach-Object { Convert-Section $_ }) -join ''

$generatedAt = Get-Date -Format 'yyyy-MM-dd HH:mm'

# ---- 模板 ----
$template = @'
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>絮语 Xuyu - 本地优先的开源 AI 陪伴桌面应用 | 官方发布页</title>
<meta name="description" content="絮语 Xuyu——本地优先的开源 AI 陪伴桌面应用（Windows 免费开源）。聊天记录与角色数据都留在本地、不上传云端，约 9 MB 轻量安装包，内置插件市场（主题美化包 / 表情包）。提供下载、SHA256 校验与更新日志。" />
<meta name="keywords" content="絮语 Xuyu,Xuyu 桌面,AI 陪伴应用,本地优先 AI 聊天,开源 AI 桌面软件,Tauri AI 应用,AI 角色扮演桌面端,插件市场 AI,轻量 AI 聊天 Windows,数据本地化" />
<meta name="robots" content="index, follow" />
<meta name="theme-color" content="#5B6CE8" />
<link rel="canonical" href="https://xuyu.lxi.be/" />
<!-- Open Graph -->
<meta property="og:type" content="website" />
<meta property="og:site_name" content="絮语 Xuyu" />
<meta property="og:locale" content="zh_CN" />
<meta property="og:title" content="絮语 Xuyu - 本地优先的开源 AI 陪伴桌面应用" />
<meta property="og:description" content="聊天记录与角色数据都留在本地、不上传云端；约 9 MB 轻量安装包；内置插件市场，主题 / 表情包一键安装。Windows 免费开源。" />
<meta property="og:url" content="https://xuyu.lxi.be/" />
<meta property="og:image" content="https://xuyu.lxi.be/og.jpg" />
<meta property="og:image:width" content="1280" />
<meta property="og:image:height" content="640" />
<meta property="og:image:alt" content="絮语 Xuyu 品牌图：未若柳絮因风起，四支柱高度自定义 / 轻量化 / 本地数据 / 插件市场" />
<!-- Twitter Card -->
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="絮语 Xuyu - 本地优先的开源 AI 陪伴桌面应用" />
<meta name="twitter:description" content="本地数据 · 约 9 MB 安装包 · 插件市场主题 / 表情包一键装。Windows 免费开源 AI 聊天客户端。" />
<meta name="twitter:image" content="https://xuyu.lxi.be/og.jpg" />
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "name": "絮语 Xuyu",
  "alternateName": "Xuyu",
  "operatingSystem": "Windows",
  "applicationCategory": "CommunicationApplication",
  "applicationSubCategory": "AI 陪伴 / AI 聊天",
  "description": "絮语 Xuyu 是本地优先的开源 AI 陪伴桌面应用：聊天记录与角色数据都留在本地，约 9 MB 轻量安装包（Tauri 2 构建），内置插件市场提供主题美化包与表情包，支持 AI 角色扮演对话。",
  "softwareVersion": "__VERSION__",
  "fileSize": "__SIZE_MB__ MB",
  "downloadUrl": "__RELEASE_BASE__/__EXE_NAME__",
  "softwareHelp": "https://github.com/ya-chang/xuyu#readme",
  "license": "https://github.com/ya-chang/xuyu/blob/main/LICENSE",
  "screenshot": "https://xuyu.lxi.be/og.jpg",
  "sha256": "__SHA256__",
  "isAccessibleForFree": true,
  "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
  "author": { "@type": "Organization", "name": "Xuyu", "url": "https://github.com/ya-chang/xuyu" }
}
</script>
<style>
  :root {
    --brand: #5B6CE8; --brand-2: #8B5CF6; --cyan: #22D3EE;
    --bg: #F4F6FC; --card: #FFFFFF; --ink: #171A2E; --muted: #666C87; --faint: #9AA0B8;
    --line: #E7E9F4; --radius: 18px;
    --shadow-sm: 0 2px 10px rgba(23, 26, 46, .05);
    --shadow-md: 0 12px 32px rgba(23, 26, 46, .10);
    --shadow-lg: 0 28px 70px rgba(40, 48, 110, .22);
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html { scroll-behavior: smooth; }
  body {
    font-family: "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    background: var(--bg); color: var(--ink); line-height: 1.7;
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--brand); text-decoration: none; }
  a:hover { text-decoration: underline; }
  button { font-family: inherit; }

  /* ===== 导航 ===== */
  .nav {
    position: sticky; top: 0; z-index: 50;
    background: rgba(255,255,255,.82); backdrop-filter: saturate(180%) blur(14px);
    -webkit-backdrop-filter: saturate(180%) blur(14px);
    border-bottom: 1px solid var(--line);
  }
  .nav-inner {
    max-width: 1160px; margin: 0 auto; padding: 0 24px; height: 62px;
    display: flex; align-items: center; gap: 22px;
  }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 18px; color: var(--ink); }
  .brand:hover { text-decoration: none; }
  .brand-mark {
    width: 32px; height: 32px; border-radius: 10px; flex-shrink: 0;
    background: linear-gradient(135deg, var(--brand) 0%, var(--brand-2) 55%, var(--cyan) 130%);
    display: grid; place-items: center; color: #fff; font-size: 16px;
    box-shadow: 0 6px 16px rgba(91,108,232,.35);
  }
  .brand small { font-weight: 600; color: var(--faint); font-size: 12px; letter-spacing: .12em; }
  .nav-links { display: flex; gap: 4px; margin-left: 8px; }
  .nav-links a {
    color: var(--muted); font-size: 14px; font-weight: 500;
    padding: 7px 13px; border-radius: 999px; transition: all .15s;
  }
  .nav-links a:hover { color: var(--brand); background: #EEF0FE; text-decoration: none; }
  .nav-spacer { flex: 1; }
  .nav-cta {
    background: linear-gradient(135deg, var(--brand), var(--brand-2)); color: #fff;
    font-weight: 700; font-size: 14px; padding: 9px 20px; border-radius: 999px;
    box-shadow: 0 8px 20px rgba(91,108,232,.32); transition: transform .15s;
  }
  .nav-cta:hover { transform: translateY(-1px); text-decoration: none; color: #fff; }

  /* ===== Hero ===== */
  .hero { position: relative; overflow: hidden; }
  .hero-bg {
    position: absolute; inset: 0; z-index: 0;
    background:
      radial-gradient(720px 420px at 12% -8%, rgba(91,108,232,.16), transparent 60%),
      radial-gradient(640px 420px at 88% 0%, rgba(34,211,238,.14), transparent 60%),
      radial-gradient(560px 380px at 60% 110%, rgba(139,92,246,.12), transparent 60%);
  }
  .hero-inner {
    position: relative; z-index: 1;
    max-width: 1160px; margin: 0 auto; padding: 70px 24px 56px;
    display: grid; grid-template-columns: 1.05fr .95fr; gap: 48px; align-items: center;
  }
  .hero-badge {
    display: inline-flex; align-items: center; gap: 8px;
    background: #fff; border: 1px solid var(--line); color: var(--brand);
    font-size: 13px; font-weight: 600; padding: 6px 14px; border-radius: 999px;
    box-shadow: var(--shadow-sm); margin-bottom: 20px;
  }
  .hero-badge .dot { width: 7px; height: 7px; border-radius: 50%; background: #22C55E; box-shadow: 0 0 0 4px rgba(34,197,94,.15); }
  .hero h1 { font-size: 44px; line-height: 1.22; font-weight: 800; letter-spacing: -.5px; }
  .hero h1 .grad {
    background: linear-gradient(100deg, var(--brand), var(--brand-2) 55%, #0EA5E9);
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .hero p.lead { margin-top: 16px; color: var(--muted); font-size: 16.5px; max-width: 500px; }
  .hero-actions { margin-top: 30px; display: flex; gap: 14px; flex-wrap: wrap; align-items: center; }
  .btn-primary {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    background: linear-gradient(135deg, var(--brand), var(--brand-2));
    color: #fff; font-weight: 700; font-size: 15.5px; padding: 14px 30px; border-radius: 14px;
    border: 0; cursor: pointer; transition: transform .15s, box-shadow .15s;
    box-shadow: 0 10px 24px rgba(91,108,232,.32);
  }
  .btn-primary:hover { transform: translateY(-2px); box-shadow: 0 14px 30px rgba(91,108,232,.42); text-decoration: none; color: #fff; }
  .btn-ghost {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    background: #fff; color: var(--ink); font-weight: 600; font-size: 15px; padding: 13px 26px;
    border-radius: 14px; border: 1.5px solid var(--line); cursor: pointer; transition: all .15s;
  }
  .btn-ghost:hover { border-color: var(--brand); color: var(--brand); text-decoration: none; }
  .hero-meta { margin-top: 22px; display: flex; gap: 10px; flex-wrap: wrap; }
  .meta-chip {
    font-size: 12.5px; color: var(--muted); background: #fff; border: 1px solid var(--line);
    padding: 5px 13px; border-radius: 999px;
  }

  /* Hero 右侧预览拼贴 */
  .hero-visual { position: relative; min-height: 400px; }
  .shot {
    position: absolute; border-radius: 18px; overflow: hidden;
    border: 5px solid #fff; box-shadow: var(--shadow-lg); background: #ECEBFB;
  }
  .shot img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .shot.s1 { width: 66%; height: 78%; top: 0; right: 6%; transform: rotate(2.5deg); }
  .shot.s2 { width: 52%; height: 58%; bottom: 0; left: 2%; transform: rotate(-3deg); }
  .float-chip {
    position: absolute; background: #fff; border: 1px solid var(--line); border-radius: 14px;
    padding: 10px 16px; box-shadow: var(--shadow-md); font-size: 13px; font-weight: 600;
    display: flex; align-items: center; gap: 8px; animation: floaty 5s ease-in-out infinite; z-index: 2;
  }
  .float-chip.c1 { top: 6%; left: -2%; }
  .float-chip.c2 { bottom: 8%; right: -2%; animation-delay: 1.6s; }
  .float-chip .ic { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; font-size: 14px; }
  @keyframes floaty { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }

  /* ===== 四支柱 ===== */
  .pillars {
    max-width: 1160px; margin: 0 auto; padding: 30px 24px 10px;
    display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 18px;
  }
  .pillar {
    background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
    padding: 24px 22px; transition: transform .18s, box-shadow .18s;
  }
  .pillar:hover { transform: translateY(-3px); box-shadow: var(--shadow-md); }
  .pillar .ic {
    width: 42px; height: 42px; border-radius: 12px; display: grid; place-items: center;
    font-size: 20px; margin-bottom: 14px;
  }
  .pillar h3 { font-size: 16.5px; display: block; margin-bottom: 6px; }
  .pillar span { color: var(--muted); font-size: 13.5px; line-height: 1.7; }

  /* ===== 分区通用 ===== */
  .section { max-width: 1160px; margin: 0 auto; padding: 56px 24px 10px; }
  .section-head { text-align: center; margin-bottom: 34px; }
  .section-head .eyebrow {
    display: inline-block; font-size: 12.5px; font-weight: 700; letter-spacing: .18em;
    color: var(--brand); background: #EEF0FE; padding: 5px 16px; border-radius: 999px;
  }
  .section-head h2 { font-size: 30px; font-weight: 800; letter-spacing: -.3px; margin-top: 12px; }
  .section-head p { color: var(--muted); margin-top: 8px; font-size: 15px; }

  /* ===== 插件预览图集 ===== */
  .gallery { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; }
  .gallery a {
    display: block; border-radius: 16px; overflow: hidden; border: 1px solid var(--line);
    background: var(--card); box-shadow: var(--shadow-sm); transition: transform .18s, box-shadow .18s;
  }
  .gallery a:hover { transform: translateY(-4px); box-shadow: var(--shadow-md); text-decoration: none; }
  .gallery img { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; }
  .gallery .cap {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 11px 14px; font-size: 13px; color: var(--ink); font-weight: 600;
  }
  .gallery .cap span { color: var(--faint); font-weight: 500; font-size: 12px; }
  .gallery-more { text-align: center; margin-top: 26px; }

  /* ===== 下载卡 ===== */
  .download-card {
    background: linear-gradient(150deg, #20264A 0%, #2B2F63 55%, #3A2E77 100%);
    border-radius: 24px; padding: 42px 44px; color: #fff;
    display: grid; grid-template-columns: 1.1fr .9fr; gap: 36px; align-items: center;
    box-shadow: var(--shadow-lg); position: relative; overflow: hidden;
  }
  .download-card::after {
    content: ""; position: absolute; width: 320px; height: 320px; border-radius: 50%;
    background: rgba(255,255,255,.06); right: -110px; top: -140px;
  }
  .download-card h2 { font-size: 28px; font-weight: 800; letter-spacing: -.3px; }
  .download-card .ver-line { margin-top: 10px; color: rgba(255,255,255,.72); font-size: 14.5px; }
  .download-card .ver-line b { color: #fff; font-size: 18px; }
  .dl-actions { margin-top: 24px; display: flex; gap: 13px; flex-wrap: wrap; }
  .dl-btn {
    display: inline-flex; align-items: center; gap: 8px;
    background: #fff; color: #20264A; font-weight: 700; font-size: 15px;
    padding: 13px 26px; border-radius: 13px; border: 0; cursor: pointer;
    transition: transform .15s, box-shadow .15s;
  }
  .dl-btn:hover { transform: translateY(-2px); box-shadow: 0 12px 26px rgba(0,0,0,.3); text-decoration: none; color: #20264A; }
  .dl-btn.alt {
    background: rgba(255,255,255,.12); color: #fff; border: 1px solid rgba(255,255,255,.32);
  }
  .dl-btn.alt:hover { background: rgba(255,255,255,.2); color: #fff; }
  .hash-box {
    background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.18);
    border-radius: 16px; padding: 18px 20px;
  }
  .hash-box .label {
    display: flex; align-items: center; justify-content: space-between;
    font-size: 12.5px; color: rgba(255,255,255,.66); letter-spacing: .08em; margin-bottom: 8px;
  }
  .copy-btn {
    border: 1px solid rgba(255,255,255,.3); background: rgba(255,255,255,.12); color: #fff;
    font-size: 12px; padding: 3px 12px; border-radius: 999px; cursor: pointer; transition: background .15s;
  }
  .copy-btn:hover { background: rgba(255,255,255,.24); }
  .hash-box .hash {
    font-family: Consolas, monospace; font-size: 12.5px; line-height: 1.8;
    word-break: break-all; color: rgba(255,255,255,.92); user-select: all;
  }
  .hash-box .hint { margin-top: 10px; font-size: 12px; color: rgba(255,255,255,.55); }

  /* ===== 更新日志 ===== */
  .logs { max-width: 820px; margin: 0 auto; }
  .log {
    background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
    padding: 26px 30px; margin-bottom: 18px; box-shadow: var(--shadow-sm);
  }
  .log h3 { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 20px; }
  .ver-chip {
    background: linear-gradient(135deg, var(--brand), var(--brand-2)); color: #fff;
    font-size: 14px; padding: 3px 14px; border-radius: 999px;
  }
  .log h3 .date { color: var(--faint); font-size: 13px; font-weight: 500; }
  .log h4 {
    font-size: 12.5px; font-weight: 700; color: var(--brand); letter-spacing: .12em;
    margin: 18px 0 8px;
  }
  .log p { color: var(--muted); font-size: 14px; margin-bottom: 8px; }
  .log ul { padding-left: 20px; }
  .log li { color: var(--muted); font-size: 14px; margin-bottom: 7px; }
  .log code, p code {
    background: #F1F3FA; border: 1px solid var(--line); border-radius: 6px;
    padding: 1px 7px; font-size: 12.5px; font-family: Consolas, monospace; color: var(--ink);
  }
  .log a { font-weight: 600; }

  /* ===== 页脚 ===== */
  footer { border-top: 1px solid var(--line); background: #fff; margin-top: 56px; }
  .footer-inner {
    max-width: 1160px; margin: 0 auto; padding: 34px 24px;
    display: flex; flex-wrap: wrap; gap: 18px; justify-content: space-between; align-items: center;
    color: var(--muted); font-size: 13px;
  }
  .footer-inner .links { display: flex; gap: 18px; flex-wrap: wrap; }
  .footer-inner .links a { color: var(--muted); }
  .footer-inner .links a:hover { color: var(--brand); }

  @media (max-width: 900px) {
    .hero-inner { grid-template-columns: 1fr; gap: 36px; padding: 44px 24px 40px; }
    .hero-visual { min-height: 340px; }
    .hero h1 { font-size: 32px; }
    .gallery { grid-template-columns: repeat(2, 1fr); }
    .download-card { grid-template-columns: 1fr; padding: 32px 26px; }
    .nav-links { display: none; }
  }
  @media (max-width: 560px) {
    .gallery { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>

<!-- ===== 导航 ===== -->
<nav class="nav">
  <div class="nav-inner">
    <a class="brand" href="./">
      <span class="brand-mark">絮</span>
      <span>絮语 Xuyu <small>OFFICIAL</small></span>
    </a>
    <div class="nav-links">
      <a href="#pillars">产品特性</a>
      <a href="#gallery">插件市场</a>
      <a href="#download">下载</a>
      <a href="#changelog">更新日志</a>
    </div>
    <div class="nav-spacer"></div>
    <a class="nav-cta" href="#download">立即下载</a>
  </div>
</nav>

<!-- ===== Hero ===== -->
<header class="hero">
  <div class="hero-bg"></div>
  <div class="hero-inner">
    <div>
      <span class="hero-badge"><span class="dot"></span>v__VERSION__ 现已发布 · 免费开源</span>
      <h1>本地优先的<br/><span class="grad">AI 陪伴</span>桌面应用</h1>
      <p class="lead">角色、聊天记录、配置都留在本地，不上传云端。主题美化包、表情包、角色分享包——样子与人格，都由你定义。</p>
      <div class="hero-actions">
        <a class="btn-primary" href="__RELEASE_BASE__/__EXE_NAME__">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/></svg>
          下载 Windows 版
        </a>
        <a class="btn-ghost" href="https://xuyu.lxi.be/market.html">逛逛插件市场</a>
      </div>
      <div class="hero-meta">
        <span class="meta-chip">Windows x64 · 免费开源</span>
        <span class="meta-chip">安装包 __SIZE_MB__ MB 级</span>
        <span class="meta-chip">本地数据</span>
        <span class="meta-chip">SHA256 校验公示</span>
      </div>
    </div>
    <div class="hero-visual">
      <div class="shot s1"><img src="./previews/real-chat.png" alt="絮语 Xuyu 聊天界面真机截图" fetchpriority="high" decoding="async" /></div>
      <div class="shot s2"><img src="./previews/jelly-theme.jpg" alt="絮语 Xuyu 果冻主题风格示意图" fetchpriority="high" decoding="async" /></div>
      <div class="float-chip c1"><span class="ic" style="background:#EFEBFF;color:#6A4FD8">🎨</span>主题一键换，装前可预览</div>
      <div class="float-chip c2"><span class="ic" style="background:#E2F6EA;color:#2E8B57">🔒</span>数据全程本地</div>
    </div>
  </div>
</header>

<!-- ===== 四支柱 ===== -->
<section class="pillars" id="pillars">
  <div class="pillar">
    <div class="ic" style="background:#EFEBFF;color:#6A4FD8">🎨</div>
    <h3>高度自定义</h3>
    <span>主题美化包、表情包、角色分享包，界面与人格随心换，装前可预览。</span>
  </div>
  <div class="pillar">
    <div class="ic" style="background:#E2F6EA;color:#2E8B57">⚡</div>
    <h3>轻量化</h3>
    <span>安装包 __SIZE_MB__ MB 级，Tauri 原生实现，启动快、体积小。</span>
  </div>
  <div class="pillar">
    <div class="ic" style="background:#FDECEF;color:#C2453F">🔒</div>
    <h3>本地数据</h3>
    <span>角色、聊天记录、配置全部留在本地数据目录，不上传云端，隐私优先。</span>
  </div>
  <div class="pillar">
    <div class="ic" style="background:#E6F3FE;color:#1E76C2">🧩</div>
    <h3>插件市场</h3>
    <span>开放的 registry 清单与插件社区仓库，主题 / 表情包持续增长。</span>
  </div>
</section>

<!-- ===== 插件预览图集 ===== -->
<section class="section" id="gallery">
  <div class="section-head">
    <span class="eyebrow">PLUGINS</span>
    <h2>插件市场 · 预览图集</h2>
    <p>每个插件都有预览图与详情页，装之前先看效果。以下为主题风格示意图（插画渲染，非软件截图）。</p>
  </div>
  <div class="gallery">
    <a href="https://xuyu.lxi.be/market.html#/plugin/starry-night-theme">
      <img src="./previews/starry-night-theme.jpg" alt="絮语 Xuyu 星空主题风格示意图" loading="lazy" decoding="async" />
      <div class="cap">星空主题 <span>美化</span></div>
    </a>
    <a href="https://xuyu.lxi.be/market.html#/plugin/sunrise-theme">
      <img src="./previews/sunrise-theme.jpg" alt="絮语 Xuyu 晨光主题风格示意图" loading="lazy" decoding="async" />
      <div class="cap">晨光主题 <span>美化</span></div>
    </a>
    <a href="https://xuyu.lxi.be/market.html#/plugin/liquid-glass-theme">
      <img src="./previews/liquid-glass-theme.jpg" alt="絮语 Xuyu 液态玻璃主题风格示意图" loading="lazy" decoding="async" />
      <div class="cap">液态玻璃主题 <span>美化</span></div>
    </a>
    <a href="https://xuyu.lxi.be/market.html#/plugin/cyber-neon-theme">
      <img src="./previews/cyber-neon-theme.jpg" alt="絮语 Xuyu 赛博霓虹主题风格示意图" loading="lazy" decoding="async" />
      <div class="cap">赛博霓虹主题 <span>美化</span></div>
    </a>
    <a href="https://xuyu.lxi.be/market.html#/plugin/jelly-theme">
      <img src="./previews/jelly-theme.jpg" alt="絮语 Xuyu 果冻主题风格示意图" loading="lazy" decoding="async" />
      <div class="cap">果冻主题 <span>美化</span></div>
    </a>
    <a href="https://xuyu.lxi.be/market.html#/plugin/paper-minimal-theme">
      <img src="./previews/paper-minimal-theme.jpg" alt="絮语 Xuyu 极简纸感主题风格示意图" loading="lazy" decoding="async" />
      <div class="cap">极简纸感主题 <span>美化</span></div>
    </a>
  </div>
  <div class="gallery-more">
    <a class="btn-ghost" href="https://xuyu.lxi.be/market.html">进入插件市场 →</a>
  </div>
</section>

<!-- ===== 下载 ===== -->
<section class="section" id="download">
  <div class="download-card">
    <div>
      <h2>下载絮语 Xuyu</h2>
      <div class="ver-line">当前版本 <b>v__VERSION__</b> · __GENERATED_AT__ 更新 · Windows x64 · __SIZE_MB__ MB</div>
      <div class="dl-actions">
        <a class="dl-btn" href="https://xuyu.lxi.be/download/__EXE_NAME__">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/></svg>
          下载 __EXE_NAME__（国内镜像）
        </a>
        <a class="dl-btn alt" href="__RELEASE_BASE__/__EXE_NAME__">GitHub 下载</a>
        <a class="dl-btn alt" href="__RELEASE_BASE__/__EXE_NAME__.sig">下载签名 .sig</a>
        <a class="dl-btn alt" href="https://xuyu.lxi.be/download/__ZIP_NAME__">便携版 __ZIP_NAME__（__PORTABLE_MB__ MB）</a>
        <a class="dl-btn alt" href="https://github.com/ya-chang/xuyu/blob/main/INSTALL_AND_DATA.md" target="_blank" rel="noopener">安装与数据说明</a>
      </div>
      <div class="ver-line" style="margin-top:14px;font-size:13px">双击 exe 覆盖安装即可，聊天记录与角色数据本地保留；首次安装需已装 WebView2 运行时（Win10/11 通常自带）。便携版解压 xuyu.exe 即可运行，与安装版共用数据目录 <code>%APPDATA%\app.xuyu.desktop</code>。</div>
    </div>
    <div class="hash-box">
      <div class="label">
        <span>SHA256（__EXE_NAME__）</span>
        <button class="copy-btn" id="copyHash" type="button">复制</button>
      </div>
      <div class="hash" id="hashText">__SHA256__</div>
      <div class="hint">下载后可用 <code style="color:rgba(255,255,255,.8);background:rgba(255,255,255,.12)">Get-FileHash</code> 校验一致性。</div>
    </div>
  </div>
</section>

<!-- ===== 更新日志 ===== -->
<section class="section" id="changelog">
  <div class="section-head">
    <span class="eyebrow">CHANGELOG</span>
    <h2>更新日志</h2>
    <p>每个版本的要点一览；完整明细见 <a href="https://github.com/ya-chang/xuyu/blob/main/CHANGELOG.md" target="_blank" rel="noopener">GitHub CHANGELOG</a>。</p>
  </div>
  <div class="logs">
    __CHANGELOG_HTML__
  </div>
</section>

<!-- ===== 页脚 ===== -->
<footer>
  <div class="footer-inner">
    <span>絮语 Xuyu · 本站由 LXI 免费托管，Release 与仓库在 GitHub · 页面由 scripts/build-release-page.ps1 生成</span>
    <div class="links">
      <a href="https://xuyu.lxi.be/market.html">插件市场</a>
      <a href="https://github.com/ya-chang/xuyu" target="_blank" rel="noopener">GitHub 仓库</a>
      <a href="https://github.com/ya-chang/xuyu-plugins" target="_blank" rel="noopener">插件社区仓库</a>
    </div>
  </div>
</footer>

<script>
(function () {
  var btn = document.getElementById('copyHash');
  if (!btn) return;
  btn.addEventListener('click', function () {
    var text = document.getElementById('hashText').textContent.trim();
    function done(ok) {
      btn.textContent = ok ? '已复制 ✓' : '复制失败';
      setTimeout(function () { btn.textContent = '复制'; }, 1800);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } else {
      var ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      document.body.removeChild(ta);
      done(ok);
    }
  });
})();
</script>
</body>
</html>
'@

$html = $template.
    Replace('__VERSION__', $version).
    Replace('__GENERATED_AT__', $generatedAt).
    Replace('__SIZE_MB__', "$sizeMb").
    Replace('__RELEASE_BASE__', $releaseBase).
    Replace('__EXE_NAME__', $exeName).
    Replace('__ZIP_NAME__', $zipName).
    Replace('__PORTABLE_MB__', "$portableMb").
    Replace('__SHA256__', $sha256).
    Replace('__CHANGELOG_HTML__', $changelogHtml)

$outDir = Join-Path $repo 'docs\site'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$outPath = Join-Path $outDir 'index.html'
Set-Content -LiteralPath $outPath -Value $html -Encoding utf8
Write-Output "已生成 $outPath（v$version，$sizeMb MB，SHA256 $sha256）"

# ---- sitemap.xml / robots.txt（覆盖首页与 market.html，发布到 LXI 根目录） ----
$today = Get-Date -Format 'yyyy-MM-dd'
$sitemap = @"
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://xuyu.lxi.be/</loc>
    <lastmod>$today</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://xuyu.lxi.be/market.html</loc>
    <lastmod>$today</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
</urlset>
"@
$robots = @"
User-agent: *
Allow: /

Sitemap: https://xuyu.lxi.be/sitemap.xml
"@
$sitemapPath = Join-Path $outDir 'sitemap.xml'
$robotsPath = Join-Path $outDir 'robots.txt'
Set-Content -LiteralPath $sitemapPath -Value $sitemap.Trim() -Encoding utf8
Set-Content -LiteralPath $robotsPath -Value $robots.Trim() -Encoding utf8
Write-Output "已生成 $sitemapPath / $robotsPath"

# ---- 真机/预览图：docs/preview-src → docs/site/previews（版本化源图，构建时拷出） ----
$previewSrc = Join-Path $repo 'docs\preview-src'
$previewOut = Join-Path $outDir 'previews'
$previewMap = @{}
if (Test-Path -LiteralPath $previewSrc) {
    New-Item -ItemType Directory -Force -Path $previewOut | Out-Null
    Get-ChildItem -LiteralPath $previewSrc -File | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $previewOut $_.Name) -Force
        $previewMap[(Join-Path $previewOut $_.Name)] = "previews/$($_.Name)"
    }
    Write-Output "已拷出 $($previewMap.Count) 张预览图到 $previewOut"
}

# OG / 社交预览图（docs/site/og.jpg，1280×640，由图片生成后放入）
$ogPath = Join-Path $outDir 'og.jpg'
if (-not (Test-Path -LiteralPath $ogPath)) {
    throw "缺少 OG 图 $ogPath（1280×640，见 docs/GITHUB-SETUP.md）"
}

if ($Publish) {
    $publishScript = Join-Path (Split-Path -Parent $repo) 'xuyu-plugins\scripts\publish-lxi.ps1'
    if (-not (Test-Path -LiteralPath $publishScript)) { throw "找不到发布脚本：$publishScript" }
    & $publishScript -Files (@{
        $outPath      = 'index.html'
        $sitemapPath  = 'sitemap.xml'
        $robotsPath   = 'robots.txt'
        $ogPath       = 'og.jpg'
    } + $previewMap)
    Write-Output '已发布到 LXI：https://xuyu.lxi.be/ （index.html / sitemap.xml / robots.txt / og.jpg / previews）'
}
