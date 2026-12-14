#Requires -Version 5.1
# ============================================================================
# 絮语 Xuyu 上下文自动测试器（独立图形小工具）
# 用途：读入一份测试问题文件（.txt / .md，一行一题），自动把问题逐条打进
#       絮语 Xuyu 的聊天输入框并发送，等 AI 回答完成后自动发下一题，
#       全部跑完输出一份 Markdown 测试报告（题目 / 耗时 / 回答抓取）。
# 运行：双击 Run.bat（用 Windows PowerShell 5.1 + STA，WinForms 与 UIA 需要）。
# 实现说明（2026-12-12）：
#   - 发送 = 剪贴板粘贴 + Enter（支持中文；不走 SendKeys 直打）；
#   - 等待回答完成 = UIA 检测「发送」按钮从禁用回到可用（AI 回复期间按钮禁用），
#     「智能等待」模式找不到按钮时自动退回固定等待；
#   - 回答抓取是 UIA 尽力抓取（WebView2 文本树），抓不到时报告里如实标注。
#   - 只操控絮语窗口的输入框，不读写絮语的任何数据文件。
# ============================================================================

Set-StrictMode -Version 2
$ErrorActionPreference = 'Continue'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type @'
using System;
using System.Runtime.InteropServices;
public class Win32Helper {
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
'@

$SW_RESTORE = 9

# ------------------------- 全局状态 -------------------------
$script:Questions = New-Object System.Collections.ArrayList
$script:Results   = New-Object System.Collections.ArrayList
$script:Running   = $false
$script:StopRequested = $false
$script:Sent = @()   # 每题只发一次的标记（true=已发过），防止重复发送同一题

# ------------------------- 问题解析 -------------------------
# 规则：一行一题；空行忽略；# 开头的行当作注释/标题忽略；
# 自动去掉行首的「1.」「1、」「- 」「* 」「一、」等编号/列表符号。
function Parse-Questions {
    param([string]$Text)
    $list = New-Object System.Collections.ArrayList
    foreach ($line in ($Text -split "`r?`n")) {
        $q = $line.Trim()
        if ($q -eq '') { continue }
        if ($q.StartsWith('#')) { continue }
        $q = [regex]::Replace($q, '^\s*(?:[-*•]|\d+[\.、\)）]|[一二三四五六七八九十]+[、\.])\s*', '')
        $q = $q.Trim()
        if ($q -ne '') { [void]$list.Add($q) }
    }
    return $list
}

# ------------------------- 窗口与 UIA -------------------------
function Get-XuyuWindow {
    # 2026-12-12 修复：标题宽松匹配会抢错窗口——豆包对话窗标题里恰好含「絮语Xuyu」，
    # 测试器自己的窗标题也是「絮语 Xuyu 上下文自动测试器」，都可能被当成目标，
    # 题目就会打进豆包/测试器自己，絮语这边看起来就是"没有自动跑"。
    # 现在：优先按进程名 xuyu 精确找，兜底匹配才用标题并排除豆包/Doubao/测试器/PowerShell。
    $proc = Get-Process -Name 'xuyu' -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowHandle -ne 0 } |
        Select-Object -First 1
    if ($proc) { return $proc.MainWindowHandle }
    $proc = Get-Process |
        Where-Object {
            $_.MainWindowHandle -ne 0 -and
            $_.ProcessName -notmatch '^(powershell|pwsh)$' -and
            $_.MainWindowTitle -match '^\s*絮语' -and
            $_.MainWindowTitle -notmatch '豆包|Doubao|自动测试器'
        } | Select-Object -First 1
    if ($proc) { return $proc.MainWindowHandle }
    return [IntPtr]::Zero
}

function Set-WindowActive {
    param([IntPtr]$Hwnd)
    if ($Hwnd -eq [IntPtr]::Zero) { return }
    if ([Win32Helper]::IsIconic($Hwnd)) { [void][Win32Helper]::ShowWindow($Hwnd, $SW_RESTORE) }
    [void][Win32Helper]::SetForegroundWindow($Hwnd)
}

function Get-UIRoot {
    param([IntPtr]$Hwnd)
    if ($Hwnd -eq [IntPtr]::Zero) { return $null }
    try { return [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd) } catch { return $null }
}

function Find-ByName {
    param($Root, [string]$Name)
    if (-not $Root) { return $null }
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Name)
    try { return $Root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond) } catch { return $null }
}

function Find-EditBox {
    # 2026-12-12 修复：FindFirst 会拿到 UIA 树里第一个编辑框——顶部搜索框，
    # 题目就被"自动输入到搜索框里"。现在遍历全部编辑框：跳过名字/帮助文本含
    # 「搜索」的，取最靠窗口下方的那个（聊天输入框固定在底部）。
    param($Root)
    if (-not $Root) { return $null }
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Edit)
    try { $all = $Root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond) } catch { return $null }
    if (-not $all -or $all.Count -eq 0) { return $null }

    $best = $null
    $bestBottom = -1.0
    $fallback = $null
    foreach ($el in $all) {
        if (-not $fallback) { $fallback = $el }
        $name = ''
        $help = ''
        try { $name = $el.Current.Name } catch { }
        try { $help = $el.Current.HelpText } catch { }
        if ("$name $help" -match '搜索|Search') { continue }
        $bottom = -1.0
        try {
            $rect = $el.Current.BoundingRectangle
            if ($rect -and $rect.Height -gt 0) { $bottom = $rect.Bottom }
        } catch { }
        if ($bottom -gt $bestBottom) { $bestBottom = $bottom; $best = $el }
    }
    if ($best) {
        if ($all.Count -gt 1) { Add-Log ("找到 {0} 个编辑框，选用最下方的聊天输入框（跳过搜索框）" -f $all.Count) }
        return $best
    }
    # 全被当成搜索框兜不住时，退回第一个编辑框
    return $fallback
}

# 「发送」按钮状态：enabled / disabled / missing（AI 回复期间按钮是禁用的）
function Get-SendButtonState {
    param($Root)
    $btn = Find-ByName -Root $Root -Name '发送'
    if (-not $btn) { return 'missing' }
    try {
        if ($btn.Current.IsEnabled) { return 'enabled' } else { return 'disabled' }
    } catch { return 'missing' }
}

# 尽力抓取窗口文本（UIA 文本树），供报告引用回答内容
function Get-WindowTexts {
    param($Root)
    $texts = New-Object System.Collections.ArrayList
    if (-not $Root) { return $texts }
    $cond = New-Object System.Windows.Automation.PropertyCondition(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
        [System.Windows.Automation.ControlType]::Text)
    try {
        $all = $Root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
        foreach ($item in $all) {
            $name = ''
            try { $name = $item.Current.Name } catch { }
            if ($name -and $name.Trim() -ne '') { [void]$texts.Add($name.Trim()) }
        }
    } catch { }
    return $texts
}

# ------------------------- 发送与等待 -------------------------
function Send-Question {
    param([IntPtr]$Hwnd, $Root, [string]$Question)
    Set-WindowActive -Hwnd $Hwnd
    Start-Sleep -Milliseconds 400

    $edit = Find-EditBox -Root $Root
    if ($edit) {
        try { $edit.SetFocus() } catch { }
    } else {
        # 找不到输入框元素时，点窗口底部中央（输入框大致位置）兜底
        Add-Log '未找到输入框元素，尝试点击窗口底部区域聚焦'
    }
    Start-Sleep -Milliseconds 250

    [System.Windows.Forms.Clipboard]::SetText($Question)
    # 先全选清掉残留草稿，再粘贴、回车发送
    [System.Windows.Forms.SendKeys]::SendWait('^a')
    Start-Sleep -Milliseconds 80
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    Start-Sleep -Milliseconds 250
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
}

# 等 AI 回答完成：智能模式 = 等「发送」按钮回到可用；
# 找不到按钮时退回固定等待。返回 $true=确认完成 / $false=超时。
function Wait-AnswerComplete {
    param($Root, [int]$MaxWaitSec, [string]$Mode, [int]$GraceSec)
    $deadline = (Get-Date).AddSeconds($MaxWaitSec)
    $stableCount = 0

    if ($Mode -eq '固定等待') {
        $end = (Get-Date).AddSeconds($MaxWaitSec)
        while ((Get-Date) -lt $end -and -not $script:StopRequested) {
            Start-Sleep -Milliseconds 200
            [System.Windows.Forms.Application]::DoEvents()
        }
        return -not $script:StopRequested
    }

    # 智能等待：先给模型一点启动时间（宽限），再盯「发送」按钮
    $graceEnd = (Get-Date).AddSeconds([Math]::Max(2, $GraceSec))
    while ((Get-Date) -lt $graceEnd -and -not $script:StopRequested) {
        Start-Sleep -Milliseconds 200
        [System.Windows.Forms.Application]::DoEvents()
    }

    $sawDisabled = $false
    while ((Get-Date) -lt $deadline -and -not $script:StopRequested) {
        $state = Get-SendButtonState -Root $Root
        if ($state -eq 'missing') {
            # 找不到「发送」按钮：退回固定等待（按剩余时间）
            Add-Log '智能等待：找不到「发送」按钮，本题改用固定等待'
            $remain = [int]([Math]::Max(1, ($deadline - (Get-Date)).TotalSeconds))
            $end2 = (Get-Date).AddSeconds($remain)
            while ((Get-Date) -lt $end2 -and -not $script:StopRequested) {
                Start-Sleep -Milliseconds 200
                [System.Windows.Forms.Application]::DoEvents()
            }
            return -not $script:StopRequested
        }
        if ($state -eq 'disabled') { $sawDisabled = $true; $stableCount = 0 }
        if ($state -eq 'enabled' -and $sawDisabled) {
            # 连续 2 次采样都可用才算完成，避免流式间隙误判
            $stableCount += 1
            if ($stableCount -ge 2) { return $true }
        }
        Start-Sleep -Milliseconds 500
        [System.Windows.Forms.Application]::DoEvents()
    }
    return $false
}

function Get-AnswerText {
    param($Root, [string]$Question)
    # 尽力抓取：取问题文本之后出现的 UIA 文本元素拼接为回答
    try {
        $texts = Get-WindowTexts -Root $Root
        $joined = ($texts -join "`n")
        $idx = $joined.LastIndexOf($Question.Substring(0, [Math]::Min(20, $Question.Length)))
        if ($idx -ge 0) {
            $after = $joined.Substring($idx)
            if ($after.Length -gt 2000) { $after = $after.Substring(0, 2000) }
            return $after.Trim()
        }
        return '（回答抓取失败，全文请在絮语聊天记录里查看）'
    } catch {
        return '（回答抓取失败，全文请在絮语聊天记录里查看）'
    }
}

# ------------------------- 报告 -------------------------
function Save-Report {
    param([string]$Path)
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine('# 絮语 Xuyu 上下文自动测试报告')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine("- 测试时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')")
    [void]$sb.AppendLine("- 题目文件：$($script:QuestionFile)")
    [void]$sb.AppendLine("- 题目数：$($script:Questions.Count)　完成：$(@($script:Results | Where-Object { $_.Status -eq '完成' }).Count)　超时：$(@($script:Results | Where-Object { $_.Status -eq '超时' }).Count)")
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## 汇总')
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('| # | 题目 | 状态 | 耗时(秒) |')
    [void]$sb.AppendLine('|---|------|------|----------|')
    $i = 0
    foreach ($r in $script:Results) {
        $i += 1
        $q = $r.Question -replace '\|', '\|'
        [void]$sb.AppendLine("| $i | $q | $($r.Status) | $($r.Seconds) |")
    }
    [void]$sb.AppendLine('')
    [void]$sb.AppendLine('## 逐题记录（问题 / 回答抓取）')
    [void]$sb.AppendLine('')
    $i = 0
    foreach ($r in $script:Results) {
        $i += 1
        [void]$sb.AppendLine("### $i. $($r.Question)")
        [void]$sb.AppendLine('')
        [void]$sb.AppendLine("- 状态：$($r.Status)　耗时：$($r.Seconds) 秒")
        [void]$sb.AppendLine('')
        [void]$sb.AppendLine('> 回答抓取（UIA 尽力抓取，可能不完整）：')
        [void]$sb.AppendLine('')
        foreach ($line in ($r.Answer -split "`r?`n")) {
            [void]$sb.AppendLine("> $line")
        }
        [void]$sb.AppendLine('')
    }
    [System.IO.File]::WriteAllText($Path, $sb.ToString(), (New-Object System.Text.UTF8Encoding($true)))
}

# ------------------------- GUI -------------------------
$form = New-Object System.Windows.Forms.Form
$form.Text = '絮语 Xuyu 上下文自动测试器'
$form.Size = New-Object System.Drawing.Size(720, 640)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedSingle'
$form.MaximizeBox = $false

$lblFile = New-Object System.Windows.Forms.Label
$lblFile.Text = '问题文件（.txt / .md，一行一题）：'
$lblFile.Location = New-Object System.Drawing.Point(12, 14)
$lblFile.AutoSize = $true
$form.Controls.Add($lblFile)

$txtFile = New-Object System.Windows.Forms.TextBox
$txtFile.Location = New-Object System.Drawing.Point(12, 36)
$txtFile.Size = New-Object System.Drawing.Size(540, 24)
$form.Controls.Add($txtFile)

$btnBrowse = New-Object System.Windows.Forms.Button
$btnBrowse.Text = '选择文件…'
$btnBrowse.Location = New-Object System.Drawing.Point(560, 34)
$btnBrowse.Size = New-Object System.Drawing.Size(130, 26)
$form.Controls.Add($btnBrowse)

$lblWindow = New-Object System.Windows.Forms.Label
$lblWindow.Location = New-Object System.Drawing.Point(12, 68)
$lblWindow.Size = New-Object System.Drawing.Size(400, 20)
$lblWindow.Text = '目标窗口：未检测'
$form.Controls.Add($lblWindow)

$btnFindWin = New-Object System.Windows.Forms.Button
$btnFindWin.Text = '重新检测窗口'
$btnFindWin.Location = New-Object System.Drawing.Point(560, 64)
$btnFindWin.Size = New-Object System.Drawing.Size(130, 24)
$form.Controls.Add($btnFindWin)

$lblMode = New-Object System.Windows.Forms.Label
$lblMode.Text = '等待模式：'
$lblMode.Location = New-Object System.Drawing.Point(12, 96)
$lblMode.AutoSize = $true
$form.Controls.Add($lblMode)

$cmbMode = New-Object System.Windows.Forms.ComboBox
$cmbMode.Location = New-Object System.Drawing.Point(80, 92)
$cmbMode.Size = New-Object System.Drawing.Size(120, 24)
$cmbMode.DropDownStyle = 'DropDownList'
[void]$cmbMode.Items.AddRange(@('智能等待', '固定等待'))
$cmbMode.SelectedIndex = 0
$form.Controls.Add($cmbMode)

$lblMaxWait = New-Object System.Windows.Forms.Label
$lblMaxWait.Text = '单题最长等待(秒)：'
$lblMaxWait.Location = New-Object System.Drawing.Point(220, 96)
$lblMaxWait.AutoSize = $true
$form.Controls.Add($lblMaxWait)

$numMaxWait = New-Object System.Windows.Forms.NumericUpDown
$numMaxWait.Location = New-Object System.Drawing.Point(340, 93)
$numMaxWait.Size = New-Object System.Drawing.Size(70, 24)
$numMaxWait.Minimum = 10
$numMaxWait.Maximum = 3600
$numMaxWait.Value = 180
$form.Controls.Add($numMaxWait)

$lblSettle = New-Object System.Windows.Forms.Label
$lblSettle.Text = '答完停顿(秒)：'
$lblSettle.Location = New-Object System.Drawing.Point(430, 96)
$lblSettle.AutoSize = $true
$form.Controls.Add($lblSettle)

$numSettle = New-Object System.Windows.Forms.NumericUpDown
$numSettle.Location = New-Object System.Drawing.Point(530, 93)
$numSettle.Size = New-Object System.Drawing.Size(60, 24)
$numSettle.Minimum = 0
$numSettle.Maximum = 120
$numSettle.Value = 3
$form.Controls.Add($numSettle)

$btnStart = New-Object System.Windows.Forms.Button
$btnStart.Text = '开始测试'
$btnStart.Location = New-Object System.Drawing.Point(12, 126)
$btnStart.Size = New-Object System.Drawing.Size(120, 30)
$form.Controls.Add($btnStart)

$btnStop = New-Object System.Windows.Forms.Button
$btnStop.Text = '停止'
$btnStop.Location = New-Object System.Drawing.Point(140, 126)
$btnStop.Size = New-Object System.Drawing.Size(90, 30)
$btnStop.Enabled = $false
$form.Controls.Add($btnStop)

$btnNext = New-Object System.Windows.Forms.Button
$btnNext.Text = '发送下一题'
$btnNext.Location = New-Object System.Drawing.Point(360, 126)
$btnNext.Size = New-Object System.Drawing.Size(110, 30)
$form.Controls.Add($btnNext)

$btnReport = New-Object System.Windows.Forms.Button
$btnReport.Text = '导出报告…'
$btnReport.Location = New-Object System.Drawing.Point(238, 126)
$btnReport.Size = New-Object System.Drawing.Size(110, 30)
$form.Controls.Add($btnReport)

$lblProgress = New-Object System.Windows.Forms.Label
$lblProgress.Text = '未开始'
$lblProgress.Location = New-Object System.Drawing.Point(478, 133)
$lblProgress.AutoSize = $true
$form.Controls.Add($lblProgress)

$list = New-Object System.Windows.Forms.ListView
$list.Location = New-Object System.Drawing.Point(12, 166)
$list.Size = New-Object System.Drawing.Size(678, 220)
$list.View = 'Details'
$list.FullRowSelect = $true
[void]$list.Columns.Add('#', 40)
[void]$list.Columns.Add('题目', 430)
[void]$list.Columns.Add('状态', 80)
[void]$list.Columns.Add('耗时(秒)', 90)
$form.Controls.Add($list)

$txtLog = New-Object System.Windows.Forms.TextBox
$txtLog.Location = New-Object System.Drawing.Point(12, 394)
$txtLog.Size = New-Object System.Drawing.Size(678, 195)
$txtLog.Multiline = $true
$txtLog.ScrollBars = 'Vertical'
$txtLog.ReadOnly = $true
$form.Controls.Add($txtLog)

function Add-Log {
    param([string]$Message)
    $txtLog.AppendText(('[{0}] {1}' -f (Get-Date -Format 'HH:mm:ss'), $Message) + [Environment]::NewLine)
}

function Refresh-WindowLabel {
    $script:Hwnd = Get-XuyuWindow
    if ($script:Hwnd -eq [IntPtr]::Zero) {
        $lblWindow.Text = '目标窗口：未找到（请先打开絮语 Xuyu）'
    } else {
        $lblWindow.Text = "目标窗口：已找到（句柄 $($script:Hwnd)）"
    }
}

# ------------------------- 事件 -------------------------
$script:QuestionFile = ''
$script:Hwnd = [IntPtr]::Zero

$btnBrowse.Add_Click({
    $dlg = New-Object System.Windows.Forms.OpenFileDialog
    $dlg.Filter = '问题文件 (*.txt;*.md)|*.txt;*.md|所有文件 (*.*)|*.*'
    if ($dlg.ShowDialog() -eq 'OK') {
        $txtFile.Text = $dlg.FileName
        Load-QuestionFile -Path $dlg.FileName
    }
})

function Load-QuestionFile {
    param([string]$Path)
    $script:QuestionFile = $Path
    $text = [System.IO.File]::ReadAllText($Path)
    $script:Questions = Parse-Questions -Text $text
    $script:Results = New-Object System.Collections.ArrayList
    $script:Sent = @($false) * $script:Questions.Count
    $list.Items.Clear()
    $i = 0
    foreach ($q in $script:Questions) {
        $i += 1
        $item = New-Object System.Windows.Forms.ListViewItem("$i")
        [void]$item.SubItems.Add($q)
        [void]$item.SubItems.Add('待测')
        [void]$item.SubItems.Add('')
        [void]$list.Items.Add($item)
    }
    Add-Log ("已解析 {0} 道题（一行一题，空行与 # 开头行忽略）" -f $script:Questions.Count)
    Add-Log '点「发送下一题」逐条发送：点一次发一条，已发过的不会重复发。'
    $lblProgress.Text = "共 $($script:Questions.Count) 题，未开始"
}

$btnFindWin.Add_Click({ Refresh-WindowLabel })

$btnStop.Add_Click({
    $script:StopRequested = $true
    Add-Log '收到停止请求，跑完当前等待就停…'
})

$btnReport.Add_Click({
    if ($script:Results.Count -eq 0) {
        [void][System.Windows.Forms.MessageBox]::Show('还没有测试结果可导出。', '提示')
        return
    }
    $dlg = New-Object System.Windows.Forms.SaveFileDialog
    $dlg.Filter = 'Markdown (*.md)|*.md|文本 (*.txt)|*.txt'
    if ($script:QuestionFile) {
        $dlg.FileName = [System.IO.Path]::GetFileNameWithoutExtension($script:QuestionFile) + '.测试报告.md'
    }
    if ($dlg.ShowDialog() -eq 'OK') {
        Save-Report -Path $dlg.FileName
        Add-Log "报告已保存：$($dlg.FileName)"
        [void][System.Windows.Forms.MessageBox]::Show("报告已保存到：$($dlg.FileName)", '完成')
    }
})

# ------------------------- 单题发送（点一次发一题，已发过的跳过） -------------------------
function Send-NextQuestion {
    if ($script:Running) { return }
    if ($script:Questions.Count -eq 0) {
        [void][System.Windows.Forms.MessageBox]::Show('请先选择问题文件。', '提示')
        return
    }
    # 找第一道没发过的题
    $idx = -1
    for ($k = 0; $k -lt $script:Sent.Count; $k++) {
        if (-not $script:Sent[$k]) { $idx = $k; break }
    }
    if ($idx -lt 0) {
        $lblProgress.Text = "全部 $($script:Questions.Count) 题已发完"
        Add-Log '所有题目都已发送过，没有可重复发的题。'
        [void][System.Windows.Forms.MessageBox]::Show('所有题目都已发送过了，不会重复发送。', '提示')
        return
    }

    Refresh-WindowLabel
    if ($script:Hwnd -eq [IntPtr]::Zero) {
        [void][System.Windows.Forms.MessageBox]::Show('没找到絮语 Xuyu 窗口，请先打开应用再发送。', '提示')
        return
    }

    $script:Sent[$idx] = $true   # 先占位，防止连点重复发同一题
    $q = [string]$script:Questions[$idx]
    $item = $list.Items[$idx]
    $root = Get-UIRoot -Hwnd $script:Hwnd
    $mode = $cmbMode.SelectedItem.ToString()
    $maxWait = [int]$numMaxWait.Value
    $settle = [int]$numSettle.Value

    $item.SubItems[2].Text = '发送中'
    $lblProgress.Text = "第 $($idx + 1) / $($script:Questions.Count) 题（单发）…"
    Add-Log ("[单发 {0}/{1}] 发送：{2}" -f ($idx + 1), $script:Questions.Count, $q)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()

    try {
        Send-Question -Hwnd $script:Hwnd -Root $root -Question $q
        $item.SubItems[2].Text = '等待回答'
        $done = Wait-AnswerComplete -Root $root -MaxWaitSec $maxWait -Mode $mode -GraceSec $settle
        $sw.Stop()
        $secs = [Math]::Round($sw.Elapsed.TotalSeconds, 1)
        if ($done) {
            $answer = Get-AnswerText -Root $root -Question $q
            $item.SubItems[2].Text = '完成'
            Add-Log ("[单发 {0}/{1}] 完成，耗时 {2}s" -f ($idx + 1), $script:Questions.Count, $secs)
            [void]$script:Results.Add(@{ Question = $q; Status = '完成'; Seconds = $secs; Answer = $answer })
        } else {
            $item.SubItems[2].Text = '超时'
            Add-Log ("[单发 {0}/{1}] 等待超时（或被停止）" -f ($idx + 1), $script:Questions.Count)
            [void]$script:Results.Add(@{ Question = $q; Status = '超时'; Seconds = $secs; Answer = '（超时未确认回答完成）' })
        }
        $item.SubItems[3].Text = "$secs"
    } catch {
        $sw.Stop()
        $item.SubItems[2].Text = '出错'
        Add-Log ("[单发 {0}/{1}] 出错：{2}" -f ($idx + 1), $script:Questions.Count, $_.Exception.Message)
        [void]$script:Results.Add(@{ Question = $q; Status = '出错'; Seconds = [Math]::Round($sw.Elapsed.TotalSeconds, 1); Answer = "（出错：$($_.Exception.Message)）" })
    }

    $sentCount = @($script:Sent | Where-Object { $_ }).Count
    $lblProgress.Text = "已发 $sentCount / $($script:Questions.Count) 题"
}

$btnNext.Add_Click({ Send-NextQuestion })

$btnStart.Add_Click({
    if ($script:Running) { return }
    if ($script:Questions.Count -eq 0) {
        [void][System.Windows.Forms.MessageBox]::Show('请先选择问题文件。', '提示')
        return
    }
    Refresh-WindowLabel
    if ($script:Hwnd -eq [IntPtr]::Zero) {
        [void][System.Windows.Forms.MessageBox]::Show('没找到絮语 Xuyu 窗口，请先打开应用再开始。', '提示')
        return
    }
    # 把目标窗口标题打进日志，方便一眼确认没找错窗口
    $targetProc = Get-Process | Where-Object { $_.MainWindowHandle -eq $script:Hwnd } | Select-Object -First 1
    Add-Log ("目标窗口：{0}（进程 {1}）" -f $targetProc.MainWindowTitle, $targetProc.ProcessName)

    $script:Running = $true
    $script:StopRequested = $false
    $btnStart.Enabled = $false
    $btnStop.Enabled = $true
    $btnNext.Enabled = $false
    # 不清空 Results / 不重置 Sent：已单发过的题不重复发，结果并入同一份报告
    for ($k = 0; $k -lt $list.Items.Count; $k++) {
        if (-not $script:Sent[$k]) {
            $list.Items[$k].SubItems[2].Text = '待测'
            $list.Items[$k].SubItems[3].Text = ''
        }
    }

    $root = Get-UIRoot -Hwnd $script:Hwnd
    $total = $script:Questions.Count
    $mode = $cmbMode.SelectedItem.ToString()
    $maxWait = [int]$numMaxWait.Value
    $settle = [int]$numSettle.Value

    for ($i = 0; $i -lt $total; $i++) {
        if ($script:StopRequested) { break }
        if ($script:Sent[$i]) {
            Add-Log ("[{0}/{1}] 已发送过，跳过（不重复发）" -f ($i + 1), $total)
            continue
        }
        $script:Sent[$i] = $true
        $q = [string]$script:Questions[$i]
        $item = $list.Items[$i]
        $item.SubItems[2].Text = '发送中'
        $lblProgress.Text = "第 $($i + 1) / $total 题…"
        Add-Log ("[{0}/{1}] 发送：{2}" -f ($i + 1), $total, $q)
        $sw = [System.Diagnostics.Stopwatch]::StartNew()

        try {
            Send-Question -Hwnd $script:Hwnd -Root $root -Question $q
            $item.SubItems[2].Text = '等待回答'
            $done = Wait-AnswerComplete -Root $root -MaxWaitSec $maxWait -Mode $mode -GraceSec $settle
            $sw.Stop()
            $secs = [Math]::Round($sw.Elapsed.TotalSeconds, 1)
            if ($done) {
                $answer = Get-AnswerText -Root $root -Question $q
                $item.SubItems[2].Text = '完成'
                Add-Log ("[{0}/{1}] 完成，耗时 {2}s" -f ($i + 1), $total, $secs)
                [void]$script:Results.Add(@{ Question = $q; Status = '完成'; Seconds = $secs; Answer = $answer })
            } else {
                $item.SubItems[2].Text = '超时'
                Add-Log ("[{0}/{1}] 等待超时（或被停止）" -f ($i + 1), $total)
                [void]$script:Results.Add(@{ Question = $q; Status = '超时'; Seconds = $secs; Answer = '（超时未确认回答完成）' })
            }
            $item.SubItems[3].Text = "$secs"
        } catch {
            $sw.Stop()
            $item.SubItems[2].Text = '出错'
            Add-Log ("[{0}/{1}] 出错：{2}" -f ($i + 1), $total, $_.Exception.Message)
            [void]$script:Results.Add(@{ Question = $q; Status = '出错'; Seconds = [Math]::Round($sw.Elapsed.TotalSeconds, 1); Answer = "（出错：$($_.Exception.Message)）" })
        }

        # 题间停顿，给模型/应用喘口气
        $settleEnd = (Get-Date).AddSeconds($settle)
        while ((Get-Date) -lt $settleEnd -and -not $script:StopRequested) {
            Start-Sleep -Milliseconds 200
            [System.Windows.Forms.Application]::DoEvents()
        }
    }

    $script:Running = $false
    $btnStart.Enabled = $true
    $btnStop.Enabled = $false
    $btnNext.Enabled = $true
    $ok = @($script:Results | Where-Object { $_.Status -eq '完成' }).Count
    $lblProgress.Text = "结束：完成 $ok / $($script:Results.Count)"
    Add-Log "测试结束：完成 $ok / $($script:Results.Count)。点「导出报告」保存结果。"
})

Refresh-WindowLabel
Add-Log '就绪。选择问题文件（一行一题）→ 打开絮语并停在要测试的角色聊天页 → 开始测试。'
[void]$form.ShowDialog()
