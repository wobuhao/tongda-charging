[CmdletBinding()]
param(
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = $utf8NoBom
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

# Ensure Git & Node/npm are on PATH even in headless Scheduled Task sessions
$extraPaths = @('D:\Git\cmd', 'C:\nvm4w\nodejs', 'D:\nvm\v22.22.1')
foreach ($p in $extraPaths) {
    if ((Test-Path $p) -and -not ($env:PATH -split ';' | Where-Object { $_ -eq $p })) {
        $env:PATH = "$p;$env:PATH"
    }
}

$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$LogDir = Join-Path $RepoRoot 'logs'
$LogFile = Join-Path $LogDir 'auto-sync.log'
$LockFile = Join-Path $LogDir 'auto-sync.lock'
$StateFile = Join-Path $LogDir 'auto-sync-state.json'

if (-not (Test-Path $LogDir)) {
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null
}

function Write-Log([string]$Level, [string]$Message) {
    $ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    $line = "[$ts] [$Level] $Message"
    try {
        if ((Test-Path $LogFile) -and ((Get-Item $LogFile).Length -gt 2MB)) {
            $tail = Get-Content -Path $LogFile -Tail 500 -Encoding UTF8
            [System.IO.File]::WriteAllLines($LogFile, $tail, $utf8NoBom)
        }
        [System.IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, $utf8NoBom)
    } catch {
        # Best-effort logging
    }
}

function Load-State {
    if (Test-Path $StateFile) {
        try {
            return (Get-Content -Raw -Encoding UTF8 $StateFile | ConvertFrom-Json)
        } catch {}
    }
    return [pscustomobject]@{
        lastSyncedCommit = ''
        lastSyncedAt     = ''
        lastFailedCommit = ''
        lastFailedReason = ''
        lastCheckAt      = ''
        lastStatus       = 'init'
    }
}

function Save-State($state) {
    $json = $state | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($StateFile, $json, $utf8NoBom)
}

function Invoke-Step([string]$Label, [string]$Exe, [string[]]$ArgsList) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & $Exe @ArgsList 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($code -ne 0) {
        $snippet = ($output | Select-Object -Last 25 | ForEach-Object { "$_" }) -join "`n"
        throw "$Label failed (exit $code):`n$snippet"
    }
    return $output
}

function Invoke-GitCapture([string[]]$ArgsList) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & git @ArgsList 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    return [pscustomobject]@{ ExitCode = $code; Output = $output }
}

function Restart-DemoServer {
    schtasks /End /TN "TongdaDemoServer" 2>&1 | Out-Null
    Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
    schtasks /Run /TN "TongdaDemoServer" 2>&1 | Out-Null
    Start-Sleep -Seconds 3
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 8
    if ($health.status -ne 'ok') {
        throw "Backend health check unexpected response: $($health | ConvertTo-Json -Compress)"
    }
}

function Restart-DemoWeb([bool]$ClearViteCache) {
    schtasks /End /TN "TongdaDemoWeb" 2>&1 | Out-Null
    Get-NetTCPConnection -LocalPort 5174 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 1
    if ($ClearViteCache) {
        foreach ($cacheDir in @(
            (Join-Path $RepoRoot 'apps\admin-web\node_modules\.vite'),
            (Join-Path $RepoRoot 'node_modules\.vite')
        )) {
            if (Test-Path $cacheDir) {
                Remove-Item -Recurse -Force $cacheDir -ErrorAction SilentlyContinue
            }
        }
    }
    schtasks /Run /TN "TongdaDemoWeb" 2>&1 | Out-Null
    Start-Sleep -Seconds 3
}

# Single-instance guard via lockfile with PID check
if (Test-Path $LockFile) {
    $existingPidText = (Get-Content -Raw $LockFile -ErrorAction SilentlyContinue)
    $existingPid = 0
    if ($existingPidText -and [int]::TryParse($existingPidText.Trim(), [ref]$existingPid)) {
        if (Get-Process -Id $existingPid -ErrorAction SilentlyContinue) {
            exit 0
        }
    }
}
[System.IO.File]::WriteAllText($LockFile, "$PID", $utf8NoBom)

$state = Load-State
$nowStr = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')

try {
    Set-Location $RepoRoot

    $branchRes = Invoke-GitCapture @('rev-parse', '--abbrev-ref', 'HEAD')
    $branch = (($branchRes.Output | Select-Object -First 1) -as [string]).Trim()
    if ($branchRes.ExitCode -ne 0 -or $branch -ne 'master') {
        $state.lastCheckAt = $nowStr
        $state.lastStatus = "skipped:branch=$branch"
        Save-State $state
        exit 0
    }

    $porcelainRes = Invoke-GitCapture @('status', '--porcelain')
    if ($porcelainRes.ExitCode -ne 0) {
        throw "git status failed"
    }
    if ($porcelainRes.Output) {
        $state.lastCheckAt = $nowStr
        if ($state.lastStatus -ne 'skipped:dirty') {
            Write-Log 'WARN' 'Working tree has uncommitted local changes; skipping auto-sync to avoid conflict.'
            $state.lastStatus = 'skipped:dirty'
        }
        Save-State $state
        exit 0
    }

    Invoke-Step 'git fetch origin master' 'git' @('fetch', 'origin', 'master', '--quiet') | Out-Null

    $localHead = (((Invoke-GitCapture @('rev-parse', 'HEAD')).Output | Select-Object -First 1) -as [string]).Trim()
    $remoteHead = (((Invoke-GitCapture @('rev-parse', 'origin/master')).Output | Select-Object -First 1) -as [string]).Trim()

    if (-not $Force -and $localHead -eq $remoteHead) {
        $state.lastCheckAt = $nowStr
        if (-not $state.lastSyncedCommit) {
            $state.lastSyncedCommit = $localHead
        }
        $state.lastStatus = 'up-to-date'
        Save-State $state
        exit 0
    }

    if (-not $Force -and $state.lastFailedCommit -eq $remoteHead) {
        $state.lastCheckAt = $nowStr
        $state.lastStatus = "skipped:known-failed:$($remoteHead.Substring(0,7))"
        Save-State $state
        exit 0
    }

    # Verify fast-forward only (never discard local unpushed commits)
    $ancestorRes = Invoke-GitCapture @('merge-base', '--is-ancestor', $localHead, $remoteHead)
    if ($ancestorRes.ExitCode -ne 0) {
        $state.lastCheckAt = $nowStr
        if ($state.lastStatus -ne "skipped:diverged:$($remoteHead.Substring(0,7))") {
            Write-Log 'WARN' "Local HEAD ($($localHead.Substring(0,7))) is not an ancestor of origin/master ($($remoteHead.Substring(0,7))); skipping auto-sync."
            $state.lastStatus = "skipped:diverged:$($remoteHead.Substring(0,7))"
        }
        Save-State $state
        exit 0
    }

    $shortPrev = $localHead.Substring(0, 7)
    $shortNext = $remoteHead.Substring(0, 7)
    Write-Log 'INFO' "Detected new commit on origin/master: $shortPrev -> $shortNext. Starting pull + verification..."

    $diffRes = Invoke-GitCapture @('diff', '--name-only', $localHead, $remoteHead)
    $changedFiles = @($diffRes.Output | Where-Object { $_ -and "$($_)".Trim() } | ForEach-Object { "$($_)".Trim() })

    Invoke-Step 'git pull --ff-only' 'git' @('pull', '--ff-only', 'origin', 'master') | Out-Null

    try {
        $depsChanged = $changedFiles | Where-Object { $_ -match '(^|/)package(-lock)?\.json$' }
        $sharedChanged = $changedFiles | Where-Object { $_ -like 'packages/shared/*' }
        $serverChanged = $changedFiles | Where-Object { $_ -like 'apps/server/*' }
        $webConfigChanged = $changedFiles | Where-Object { $_ -match '^apps/admin-web/(vite\.config\.ts|package\.json)$' }
        $codeChanged = $changedFiles | Where-Object { $_ -match '^(apps|packages|tools)/' }

        if ($depsChanged) {
            Write-Log 'INFO' 'package*.json changed; running npm install...'
            Invoke-Step 'npm install' 'npm.cmd' @('install', '--no-audit', '--no-fund') | Out-Null
        }

        if ($codeChanged -or $Force) {
            Write-Log 'INFO' 'Running npm run typecheck...'
            Invoke-Step 'npm run typecheck' 'npm.cmd' @('run', 'typecheck') | Out-Null

            Write-Log 'INFO' 'Running npm test...'
            Invoke-Step 'npm test' 'npm.cmd' @('test') | Out-Null

            Write-Log 'INFO' 'Running npm run build...'
            Invoke-Step 'npm run build' 'npm.cmd' @('run', 'build') | Out-Null
        }

        if ($sharedChanged -or $serverChanged -or $Force) {
            Write-Log 'INFO' 'Restarting TongdaDemoServer and verifying /api/health...'
            Restart-DemoServer
        }

        if ($sharedChanged -or $webConfigChanged) {
            Write-Log 'INFO' 'Restarting TongdaDemoWeb (clearing Vite cache)...'
            Restart-DemoWeb -ClearViteCache ([bool]$sharedChanged)
        } else {
            $webUp = Get-NetTCPConnection -LocalPort 5174 -State Listen -ErrorAction SilentlyContinue
            if (-not $webUp) {
                Write-Log 'INFO' 'TongdaDemoWeb was not listening on 5174; starting it...'
                Restart-DemoWeb -ClearViteCache $false
            }
        }

        $state.lastSyncedCommit = $remoteHead
        $state.lastSyncedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        $state.lastFailedCommit = ''
        $state.lastFailedReason = ''
        $state.lastCheckAt = $state.lastSyncedAt
        $state.lastStatus = "synced:$shortNext"
        Save-State $state
        Write-Log 'INFO' "Successfully synced and deployed $shortNext (changed files: $($changedFiles.Count))."
    } catch {
        $errMsg = $_.Exception.Message
        Write-Log 'ERROR' "Verification/deploy failed for $shortNext. Rolling back to $shortPrev. Detail: $errMsg"
        Invoke-GitCapture @('reset', '--hard', $localHead) | Out-Null
        $state.lastFailedCommit = $remoteHead
        $state.lastFailedReason = $errMsg.Substring(0, [Math]::Min(400, $errMsg.Length))
        $state.lastCheckAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
        $state.lastStatus = "rolled-back:$shortPrev"
        Save-State $state
        exit 1
    }
} catch {
    $errMsg = $_.Exception.Message
    Write-Log 'ERROR' "Auto-sync error: $errMsg"
    $state.lastCheckAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    $state.lastStatus = 'error'
    Save-State $state
    exit 1
} finally {
    if (Test-Path $LockFile) {
        Remove-Item -Force $LockFile -ErrorAction SilentlyContinue
    }
}
