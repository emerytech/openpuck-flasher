# Build using a Windows x64 Visual Studio toolchain. No install or signing.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutDir)
$ErrorActionPreference = 'Stop'
# Negative tests expect nonzero native exits. Check each exit code explicitly.
$PSNativeCommandUseErrorActionPreference = $false
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$tools = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $tools -or $LASTEXITCODE -ne 0) { throw 'An x64 MSVC build toolchain is required.' }
$vcvars = Join-Path $tools 'VC\Auxiliary\Build\vcvars64.bat'
if (-not (Test-Path -LiteralPath $vcvars -PathType Leaf)) { throw 'Missing vcvars64.bat' }
$out = [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir))
$work = Join-Path ([IO.Path]::GetTempPath()) ('OpenPuck SDK ' + [Guid]::NewGuid().ToString('N'))
function Invoke-BackupFixture([string]$Command, [byte[]]$InputBytes, [int]$Expected = 0) {
    # Use binary pipes even on Windows PowerShell 5. Each call is a new process.
    $process = New-Object Diagnostics.Process
    $result = New-Object IO.MemoryStream
    try {
        $process.StartInfo.FileName = $exe
        $process.StartInfo.Arguments = $Command
        $process.StartInfo.UseShellExecute = $false
        $process.StartInfo.RedirectStandardInput = $true
        $process.StartInfo.RedirectStandardOutput = $true
        $process.StartInfo.RedirectStandardError = $true
        [void]$process.Start()
        $stdout = $process.StandardOutput.BaseStream.CopyToAsync($result)
        $stderr = $process.StandardError.ReadToEndAsync()
        $stream = $process.StandardInput.BaseStream
        $stream.Write($InputBytes, 0, $InputBytes.Length)
        $stream.Close()
        if (-not $process.WaitForExit(15000)) {
            $process.Kill()
            throw 'Backup helper timed out.'
        }
        $stdout.Wait()
        if ($process.ExitCode -ne $Expected -or $stderr.Result.Length -or
            ($Expected -ne 0 -and $result.Length) -or ($Expected -eq 0 -and -not $result.Length)) {
            throw "Unexpected $Command response for $($InputBytes.Length) fixture bytes. Exit $($process.ExitCode), expected $Expected, output $($result.Length), diagnostics $($stderr.Result.Length)."
        }
        return ,$result.ToArray()
    } finally {
        $result.Dispose()
        $process.Dispose()
    }
}
New-Item -ItemType Directory -Path $work | Out-Null
try {
    foreach ($name in @('StoreUsb.cpp', 'StoreUsb.test.cpp')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $work
    }
    # Developer environment changes remain confined to this build subprocess.
    $steps = @"
@echo off
call "$vcvars" >nul || exit /b 1
set FLAGS=/nologo /W4 /WX /EHsc /utf-8 /std:c++17 /O2 /MT /guard:cf /DUNICODE /D_UNICODE /D_WIN32_WINNT=0x0A00
set LIBS=setupapi.lib cfgmgr32.lib kernel32.lib crypt32.lib /link /DYNAMICBASE /HIGHENTROPYVA /NXCOMPAT /GUARD:CF /INCREMENTAL:NO
cl %FLAGS% StoreUsb.test.cpp /Fe:fixtures.exe %LIBS% || exit /b 1
fixtures.exe || exit /b 1
cl %FLAGS% StoreUsb.cpp /Fe:StoreUsb.exe %LIBS% || exit /b 1
"@
    [IO.File]::WriteAllText((Join-Path $work 'build.cmd'), $steps.Replace("`r`n","`n").Replace("`n","`r`n"), [Text.Encoding]::ASCII)
    Push-Location -LiteralPath $work
    try {
        & "$env:SystemRoot\System32\cmd.exe" /d /c build.cmd
        if ($LASTEXITCODE -ne 0) { throw 'USB helper compilation or tests failed.' }
        $exe = Join-Path $work 'StoreUsb.exe'
        $lines = @(& $exe list)
        if ($LASTEXITCODE -ne 0 -or @($lines -cnotmatch '^[A-Z]:\\$').Count -ne 0) { throw 'Unexpected drive enumeration.' }
        $badPath = @(& $exe id 'bad')
        if ($LASTEXITCODE -ne 1 -or $badPath.Count) { throw 'Invalid root was accepted.' }
        $family = @(& $exe family)
        if ($LASTEXITCODE -ne 1 -or $family.Count) { throw 'Unexpected package identity for unpackaged executable.' }
        Write-Output 'PASS read-only drive discovery, invalid root rejection, unpackaged identity rejection'
        $sample = [byte[]](0..255) * 256
        $sealed = Invoke-BackupFixture protect $sample
        $opened = Invoke-BackupFixture unprotect $sealed
        if ([Linq.Enumerable]::SequenceEqual([byte[]]$sample, $sealed) -or
            -not [Linq.Enumerable]::SequenceEqual([byte[]]$sample, $opened)) {
            throw 'Backup did not survive the cross-process round trip.'
        }
        [void](Invoke-BackupFixture protect @() 1)
        [void](Invoke-BackupFixture unprotect ([byte[]](1, 2, 3)) 1)
        [void](Invoke-BackupFixture protect ([byte[]]::new(131073)) 1)
        [void](Invoke-BackupFixture protect ([byte[]]::new(131072)) 1)
        [void](Invoke-BackupFixture 'protect extra' @() 2)
        Write-Output 'PASS binary DPAPI cross-process backup and invalid input rejection'
        [IO.Directory]::CreateDirectory($out) | Out-Null
        Copy-Item -LiteralPath $exe -Destination (Join-Path $out 'StoreUsb.exe') -Force
        $global:LASTEXITCODE = 0
    } finally { Pop-Location }
} finally {
    # A newly started compiler worker may briefly hold the working directory.
    for ($retry = 0; [IO.Directory]::Exists($work); $retry++) {
        try { Remove-Item -LiteralPath $work -Recurse -Force }
        catch [IO.IOException] {
            if ($retry -ge 20) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
}
