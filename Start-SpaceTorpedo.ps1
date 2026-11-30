$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Test-GameServer([string]$Address) {
    try {
        $response = Invoke-WebRequest -Uri $Address -UseBasicParsing -TimeoutSec 1
        return $response.Content.Contains('<title>Space Torpedo</title>') -and $response.Content.Contains('id="scene-canvas"')
    } catch {
        return $false
    }
}

function Test-FreePort([int]$Port) {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    $listener.ExclusiveAddressUse = $true
    try {
        $listener.Start()
        return $true
    } catch [System.Net.Sockets.SocketException] {
        return $false
    } finally {
        $listener.Stop()
    }
}

# Serialize dependency installation and startup when the launcher is opened twice.
$launchLock = [System.Threading.Mutex]::new($false, 'Local\SpaceTorpedoLauncher')
$ownsLock = $false
try {
    try {
        $ownsLock = $launchLock.WaitOne([TimeSpan]::FromMinutes(3))
    } catch [System.Threading.AbandonedMutexException] {
        $ownsLock = $true
    }
    if (!$ownsLock) { throw 'Space Torpedo is already starting. Try again after the first launch finishes.' }

    $freePort = $null
    foreach ($port in 4174..4183) {
        if (Test-FreePort $port) {
            if ($null -eq $freePort) { $freePort = $port }
            continue
        }
        $address = "http://127.0.0.1:$port/"
        if (Test-GameServer $address) {
            Start-Process $address
            return
        }
    }
    if ($null -eq $freePort) { throw 'No local port is available for Space Torpedo in the range 4174 to 4183.' }

    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$node -or [version]((& $node.Source --version).TrimStart('v').Split('-')[0]) -lt [version]'22.12') {
        throw 'Install Node.js 22.12 or newer, then double-click Play Space Torpedo.cmd again.'
    }

    Set-Location -LiteralPath $PSScriptRoot
    $viteScript = 'node_modules/vite/bin/vite.js'
    if (!(Test-Path -LiteralPath $viteScript) -or !(Test-Path -LiteralPath 'node_modules/three/build/three.module.js')) {
        $npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$npm) { throw 'npm is required to install the game dependencies. Reinstall Node.js with npm included.' }
        Write-Host 'Installing Space Torpedo dependencies...'
        & $npm.Source ci --include=dev --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'The game dependencies could not be installed. See the npm error above.' }
    }

    $address = "http://127.0.0.1:$freePort/"
    $log = Join-Path ([System.IO.Path]::GetTempPath()) "space-torpedo-$freePort.log"
    $errorLog = Join-Path ([System.IO.Path]::GetTempPath()) "space-torpedo-$freePort-error.log"
    $server = Start-Process -FilePath $node.Source -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
        -ArgumentList @($viteScript, '--host', '127.0.0.1', '--port', $freePort, '--strictPort') `
        -RedirectStandardOutput $log -RedirectStandardError $errorLog

    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    do {
        if (Test-GameServer $address) {
            Start-Process $address
            return
        }
        if ($server.HasExited) { break }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $deadline)

    if (!$server.HasExited) { $server.Kill() }
    Get-Content -LiteralPath $errorLog -Tail 12
    throw "Space Torpedo could not start. Server log: $log"
} finally {
    if ($ownsLock) { $launchLock.ReleaseMutex() }
    $launchLock.Dispose()
}
