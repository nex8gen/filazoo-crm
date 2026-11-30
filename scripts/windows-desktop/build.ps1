param([string] $MakeNsisPath)

$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$toolDir = Join-Path $repoRoot 'tmp\desktop-tools'
$buildDir = Join-Path $repoRoot 'tmp\windows-desktop'
$outputDir = Join-Path $repoRoot 'output\windows'
$null = New-Item -ItemType Directory -Force -Path $toolDir, $buildDir, $outputDir

if (!$MakeNsisPath) {
    $MakeNsisPath = Join-Path $toolDir 'nsis-3.13\makensis.exe'
    if (!(Test-Path -LiteralPath $MakeNsisPath -PathType Leaf)) {
        $archive = Join-Path $toolDir 'nsis-3.13.zip'
        $downloadUrl = 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip'
        $expectedHash = 'ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8'

        & curl.exe --fail --silent --show-error --location --max-time 90 --output $archive $downloadUrl
        if ($LASTEXITCODE -ne 0) { throw 'Could not download the NSIS compiler.' }
        if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
            throw 'The NSIS archive did not match the published SHA-256 checksum.'
        }
        Expand-Archive -LiteralPath $archive -DestinationPath $toolDir -Force
    }
}
$MakeNsisPath = (Resolve-Path -LiteralPath $MakeNsisPath).Path

$webViewVersion = '1.0.4370.26'
$webViewDir = Join-Path $toolDir "webview2-$webViewVersion"
$webViewLib = Join-Path $webViewDir 'lib\net462'
$webViewLoader = Join-Path $webViewDir 'runtimes\win-x64\native\WebView2Loader.dll'
if (!(Test-Path -LiteralPath $webViewLoader -PathType Leaf)) {
    $archive = Join-Path $toolDir "webview2-$webViewVersion.zip"
    $downloadUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$webViewVersion/microsoft.web.webview2.$webViewVersion.nupkg"
    $expectedHash = '1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4'

    & curl.exe --fail --silent --show-error --location --max-time 90 --output $archive $downloadUrl
    if ($LASTEXITCODE -ne 0) { throw 'Could not download the Microsoft WebView2 SDK.' }
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
        throw 'The Microsoft WebView2 SDK did not match the expected SHA-256 checksum.'
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $webViewDir -Force
}

$webViewSetup = Join-Path $toolDir 'MicrosoftEdgeWebview2Setup.exe'
if (!(Test-Path -LiteralPath $webViewSetup -PathType Leaf)) {
    & curl.exe --fail --silent --show-error --location --max-time 90 --output $webViewSetup 'https://go.microsoft.com/fwlink/p/?LinkId=2124703'
    if ($LASTEXITCODE -ne 0) { throw 'Could not download the Microsoft WebView2 Runtime bootstrapper.' }
}
$signature = Get-AuthenticodeSignature -LiteralPath $webViewSetup
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
    throw 'The WebView2 Runtime bootstrapper must have a valid Microsoft signature.'
}

$frameworkDir = [System.Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
$compiler = Join-Path $frameworkDir 'csc.exe'
if (!(Test-Path -LiteralPath $compiler -PathType Leaf)) {
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
$version = (Get-Content -LiteralPath (Join-Path $repoRoot 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d{1,5}\.\d{1,5}\.\d{1,5}$') {
    throw 'The Windows installer needs a three-part numeric version in package.json.'
}

$iconPath = Join-Path $buildDir 'NewAI.ico'
& node (Join-Path $PSScriptRoot 'make-icon.mjs') (Join-Path $repoRoot 'public\newai-icon.svg') $iconPath
if ($LASTEXITCODE -ne 0) { throw 'Could not build the Windows icon. Run npm ci first.' }

$appPath = Join-Path $buildDir 'NewAI.exe'
$versionSource = Join-Path $buildDir 'Version.cs'
Set-Content -LiteralPath $versionSource -Encoding ASCII -Value @"
[assembly: System.Reflection.AssemblyVersion("$version.1")]
[assembly: System.Reflection.AssemblyFileVersion("$version.1")]
"@
& $compiler /nologo /target:winexe /platform:anycpu /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
    "/reference:$webViewLib\Microsoft.Web.WebView2.Core.dll" "/reference:$webViewLib\Microsoft.Web.WebView2.WinForms.dll" `
    "/win32icon:$iconPath" "/out:$appPath" (Join-Path $PSScriptRoot 'NewAIApp.cs') $versionSource
if ($LASTEXITCODE -ne 0) { throw 'Could not build the NewAI Windows app.' }

$setupPath = Join-Path $buildDir 'NewAI-Setup.exe'
& $MakeNsisPath /V3 /WX "/DAPP_FILE=$appPath" "/DAPP_ICON=$iconPath" "/DOUTPUT_FILE=$setupPath" `
    "/DWEBVIEW_SDK=$webViewDir" "/DWEBVIEW_SETUP=$webViewSetup" "/DAPP_VERSION=$version.1" (Join-Path $PSScriptRoot 'installer.nsi')
if ($LASTEXITCODE -ne 0) { throw 'Could not build the Windows installer.' }

$installerPath = Join-Path $outputDir 'NewAI-Setup.exe'
Copy-Item -LiteralPath $setupPath -Destination $installerPath -Force

# Refresh the file behind the original download link when it exists.
$legacyLinkPath = Join-Path $outputDir 'FilazooCRM-Setup.exe'
if (Test-Path -LiteralPath $legacyLinkPath -PathType Leaf) {
    Copy-Item -LiteralPath $setupPath -Destination $legacyLinkPath -Force
}
Write-Output "Windows installer built at $installerPath"
