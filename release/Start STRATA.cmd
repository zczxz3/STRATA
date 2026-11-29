@echo off
setlocal EnableExtensions DisableDelayedExpansion
if not exist "%~dp0tools\node\node.exe" goto recover
if not exist "%~dp0app\start.mjs" goto recover
if not exist "%~dp0app\setup-player.mjs" goto recover
if not exist "%~dp0app\opening\foobar-bridge.mjs" goto recover
if not exist "%~dp0app\dist\interactive.html" goto recover
if exist "%~dp0foobar2000\foobar2000.exe" goto launch
if not exist "%~dp0tools\foobar2000-x64_v2.26.3.exe" goto recover
if not exist "%~dp0tools\beefweb.zip" goto recover
if not exist "%~dp0tools\7zip\7z.exe" goto recover
if not exist "%~dp0tools\7zip\7z.dll" goto recover
:launch
"%~dp0tools\node\node.exe" "%~dp0app\start.mjs" %*
set "strataExit=%errorlevel%"
if not "%strataExit%"=="0" pause
exit /b %strataExit%

:recover
set "STRATA_LAUNCHER_FILE=%~f0"
set "STRATA_RECOVERY_NO_BROWSER="
if /i "%~1"=="--no-browser" set "STRATA_RECOVERY_NO_BROWSER=1"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -STA -Command "$ErrorActionPreference='Stop'; $text=[IO.File]::ReadAllText($env:STRATA_LAUNCHER_FILE); $tag='@STRATA-'+'RECOVERY@'; & ([ScriptBlock]::Create($text.Substring($text.LastIndexOf($tag)+$tag.Length)))"
set "strataExit=%errorlevel%"
if not "%strataExit%"=="0" if not "%strataExit%"=="2" pause
exit /b %strataExit%

@STRATA-RECOVERY@
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.Windows.Forms.Application]::EnableVisualStyles()
$title = 'STRATA 启动'
$required = @('Start STRATA.cmd', 'tools/node/node.exe', 'tools/foobar2000-x64_v2.26.3.exe',
    'tools/beefweb.zip', 'tools/7zip/7z.exe', 'tools/7zip/7z.dll', 'app/start.mjs',
    'app/setup-player.mjs', 'app/opening/foobar-bridge.mjs', 'app/dist/interactive.html')
$zipDialog = New-Object System.Windows.Forms.OpenFileDialog
$zipDialog.Title = '启动文件未完整解压。请选择原始 STRATA Windows ZIP'
$zipDialog.Filter = 'Windows 发行包 (*.zip)|*.zip'
$zipDialog.CheckFileExists = $true
$zipDialog.RestoreDirectory = $true
$folder = New-Object System.Windows.Forms.FolderBrowserDialog
$folder.Description = '选择存放 STRATA 的位置。程序会在这里创建一个新文件夹，然后启动。'
$folder.ShowNewFolderButton = $true
$archive = $null
$staging = $null
try {
    while ($null -eq $archive) {
        if ($zipDialog.ShowDialog() -ne 'OK') { exit 2 }
        try {
            $archive = [IO.Compression.ZipFile]::OpenRead($zipDialog.FileName)
            foreach ($name in $required) {
                if (-not $archive.GetEntry('STRATA/' + $name)) { throw '请选择 STRATA 的 Windows 发行包。' }
            }
            foreach ($entry in $archive.Entries) {
                $name = $entry.FullName.Replace('\', '/')
                if (-not $name.StartsWith('STRATA/', [StringComparison]::Ordinal) -or
                    $name -match '(^|/)\.\.(/|$)|:') { throw 'ZIP 的目录结构异常。' }
            }
        } catch {
            if ($null -ne $archive) { $archive.Dispose(); $archive = $null }
            [void][System.Windows.Forms.MessageBox]::Show(
                "无法使用这个 ZIP。请选择 STRATA-Windows-x64.zip。`n`n" + $_.Exception.Message, $title)
        }
    }
    $folder.SelectedPath = [IO.Path]::GetDirectoryName($zipDialog.FileName)
    if ($folder.ShowDialog() -ne 'OK') { exit 2 }
    $parent = [IO.Path]::GetFullPath($folder.SelectedPath)
    $staging = Join-Path $parent ('.strata-' + [Guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($staging)
    Write-Host '正在完整解压 STRATA，请稍候。'
    [IO.Compression.ZipFileExtensions]::ExtractToDirectory($archive, $staging)
    $unpacked = Join-Path $staging 'STRATA'
    $number = 1
    while ($true) {
        $name = if ($number -eq 1) { 'STRATA' } else { 'STRATA (' + $number + ')' }
        $target = Join-Path $parent $name
        try { [IO.Directory]::Move($unpacked, $target); break }
        catch [IO.IOException] {
            if (-not [IO.Directory]::Exists($target) -and -not [IO.File]::Exists($target)) { throw }
            $number++
        }
    }
    Write-Host ('STRATA 已解压至 ' + $target)
    Write-Host '下次可双击此文件夹里的 Start STRATA.cmd。'
    $node = Join-Path $target 'tools\node\node.exe'
    $start = Join-Path $target 'app\start.mjs'
    if ($env:STRATA_RECOVERY_NO_BROWSER -eq '1') { & $node $start --no-browser }
    else { & $node $start }
    exit $LASTEXITCODE
} catch {
    [void][System.Windows.Forms.MessageBox]::Show(
        "未能启动 STRATA。请将 ZIP 完整解压到一个可写的较短路径，再打开其中的 Start STRATA.cmd。`n`n" +
        $_.Exception.Message, $title)
    exit 1
} finally {
    if ($null -ne $archive) { $archive.Dispose() }
    $zipDialog.Dispose()
    $folder.Dispose()
    if ($staging -and [IO.Directory]::Exists($staging) -and
        [IO.Directory]::GetParent($staging).FullName -eq ([IO.DirectoryInfo]$parent).FullName) {
        [IO.Directory]::Delete($staging, $true)
    }
}
