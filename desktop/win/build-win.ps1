# build-win.ps1 - one command from source to the portable ZIP and the installer.
#   pwsh -File desktop/win/build-win.ps1 [-Configuration Release] [-SkipInstaller] [-PackagesDir <folder>]
# Needs Visual Studio 2022 or newer with "Desktop development with C++" (it brings CMake and the Windows SDK), Node.js,
# and Inno Setup 6 for the installer. Everything lands in desktop/win/dist.
# This file must stay UTF-8 with a BOM: Windows PowerShell 5.1 reads Chinese correctly only then.
[CmdletBinding()]
param(
    [ValidateSet('Release', 'RelWithDebInfo', 'Debug')] [string] $Configuration = 'Release',
    [switch] $SkipInstaller,
    [string] $PackagesDir = $env:HOUSE_PACKAGES_DIR
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }

$here = $PSScriptRoot
$repo = Split-Path (Split-Path $here -Parent) -Parent
$dist = Join-Path $here 'dist'
$appName = '我的小屋'

function Write-Step([string] $text) { Write-Host "`n== $text" -ForegroundColor Cyan }

# Runs a program and stops the build when it fails.
function Invoke-Tool([string] $tool, [string[]] $arguments) {
    & $tool @arguments
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path $tool -Leaf) failed with exit code $LASTEXITCODE" }
}

function Find-Program([string] $name, [string[]] $places) {
    $found = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { return $found.Source }
    foreach ($place in $places) { if ($place -and (Test-Path -LiteralPath $place -PathType Leaf)) { return $place } }
    return $null
}

# The Visual Studio to build with and a CMake that knows it: 2022 first, which this project was written for, else the
# newest. "windows-latest" changes its Visual Studio from time to time, so nothing here names one.
function Find-Compiler {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    if (-not (Test-Path -LiteralPath $vswhere)) { throw 'Visual Studio is not installed (vswhere.exe not found).' }
    $json = & $vswhere -all -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -format json -utf8 | Out-String
    $installed = @(ConvertFrom-Json $json | ForEach-Object { $_ } | ForEach-Object {
        [pscustomobject]@{ Major = [int] $_.installationVersion.Split('.')[0]; Path = $_.installationPath }
    } | Where-Object { $_.Major -ge 17 } | Sort-Object @{ Expression = { $_.Major -ne 17 } }, @{ Expression = 'Major'; Descending = $true })
    foreach ($studio in $installed) {
        $own = Join-Path $studio.Path 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe'
        foreach ($cmake in @((Find-Program 'cmake' @()), $own)) {
            if (-not $cmake -or -not (Test-Path -LiteralPath $cmake)) { continue }
            $known = [regex]::Match((& $cmake --help | Out-String), "Visual Studio $($studio.Major) \d{4}")
            if ($known.Success) { return [pscustomobject]@{ CMake = $cmake; Generator = $known.Value; Major = $studio.Major } }
        }
    }
    throw 'No Visual Studio 2022 or newer with "Desktop development with C++" and a matching CMake was found.'
}

# ---- What there is to build with -------------------------------------------------------------------------------------

$version = (Get-Content -LiteralPath (Join-Path $repo 'VERSION') -TotalCount 1).Trim()
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "VERSION must look like 1.0.2, not '$version'" }
$node = Find-Program 'node' @()
if (-not $node) { throw 'Node.js is not installed: https://nodejs.org' }
$compiler = Find-Compiler
Write-Host "$appName $version, $Configuration, $($compiler.Generator)"

# ---- 1. Icon ---------------------------------------------------------------------------------------------------------

Write-Step 'Icon'
Invoke-Tool $node @((Join-Path $here 'make-icon.mjs'), (Join-Path $here 'house.ico'))

# ---- 2. Program and tests --------------------------------------------------------------------------------------------

Write-Step 'Compile'
$build = Join-Path $here "build/vs$($compiler.Major)"
$configure = @('-S', $here, '-B', $build, '-G', $compiler.Generator, '-A', 'x64')
if ($PackagesDir) { $configure += "-DHOUSE_PACKAGES_DIR=$PackagesDir" }
Invoke-Tool $compiler.CMake $configure
Invoke-Tool $compiler.CMake @('--build', $build, '--config', $Configuration, '--parallel')

# ---- 3. Tests --------------------------------------------------------------------------------------------------------

Write-Step 'Test'
$out = Join-Path $build $Configuration
Invoke-Tool (Join-Path $out 'win_core_test.exe') @()

# ---- 4. The folder classmates get ------------------------------------------------------------------------------------

Write-Step 'Stage'
$stage = Join-Path $dist "portable/$appName"
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $out 'HouseDesktop.exe') -Destination (Join-Path $stage "$appName.exe")
Invoke-Tool $node @((Join-Path $here 'bundle-arcade.mjs'), (Join-Path $repo 'arcade'), (Join-Path $stage 'arcade'))
$readme = @"
我的小屋 · 七扇门  v$version

打开：双击 $appName.exe。arcade 文件夹要和它放在一起；用压缩包时请先完整解压。
Windows 提示“已保护你的电脑”时，点“更多信息”，再点“仍要运行”（程序没有购买代码签名）。

需要：64 位 Windows 10 21H2 或 Windows 11，以及 Microsoft Edge WebView2 运行时（Windows 11 自带）。
没有 WebView2 时，小屋会带你去微软官网下载：
https://go.microsoft.com/fwlink/p/?LinkId=2124703

按键：Esc 放开鼠标或返回，F11 或 Alt+Enter 全屏。
存档和登录信息在 %LOCALAPPDATA%\MyLittleHouse，删除程序不会删除它们。
"@
# With a BOM and Windows line ends, for every Notepad.
[IO.File]::WriteAllText((Join-Path $stage 'README.txt'), (($readme -replace "`r?`n", "`r`n") + "`r`n"), (New-Object System.Text.UTF8Encoding $true))

# ---- 5. Portable ZIP -------------------------------------------------------------------------------------------------

Write-Step 'Portable ZIP'
$zip = Join-Path $dist "MyLittleHouse-v$version-win64-portable.zip"
$setup = Join-Path $dist "MyLittleHouse-v$version-win64-setup.exe"
$sums = Join-Path $dist 'SHA256SUMS.txt'
# Nothing from an earlier build may pass for this one's.
foreach ($old in @($zip, $setup, $sums)) { if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Force } }
Compress-Archive -LiteralPath $stage -DestinationPath $zip -CompressionLevel Optimal
$artifacts = @($zip)

# ---- 6. Installer ----------------------------------------------------------------------------------------------------

if ($SkipInstaller) {
    Write-Host 'Installer skipped.'
} else {
    $iscc = Find-Program 'iscc' @(
        (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6/ISCC.exe'),
        (Join-Path $env:ProgramFiles 'Inno Setup 6/ISCC.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs/Inno Setup 6/ISCC.exe'))
    if ($iscc) {
        Write-Step 'Installer'
        Invoke-Tool $iscc @('/Qp', "/DAppVersion=$version", "/DStageDir=$stage", "/DOutputDir=$dist", (Join-Path $here 'installer.iss'))
        if (-not (Test-Path -LiteralPath $setup)) { throw "Inno Setup did not write $setup" }
        $artifacts += $setup
    } else {
        Write-Warning 'Inno Setup 6 is not installed, so there is no setup.exe: https://jrsoftware.org/isdl.php'
    }
}

# ---- 7. Checksums ----------------------------------------------------------------------------------------------------

Write-Step 'SHA-256'
$lines = @($artifacts | ForEach-Object { '{0}  {1}' -f (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash.ToLowerInvariant(), (Split-Path $_ -Leaf) })
[IO.File]::WriteAllText($sums, ($lines -join "`n") + "`n")
$lines | ForEach-Object { Write-Host $_ }
Write-Host "`nDone: $dist" -ForegroundColor Green
