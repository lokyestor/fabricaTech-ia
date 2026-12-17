param(
    [Parameter(Mandatory)]
    [string] $PreviewDir
)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or -not $env:RUNNER_TEMP) {
    throw 'La prueba requiere un runner desechable de GitHub Actions en Windows.'
}

$exe = Get-Item -LiteralPath (Join-Path $PreviewDir 'FabricaTech.exe')
$checksum = (Get-Content -LiteralPath (Join-Path $PreviewDir 'SHA256SUMS.txt') -Raw).Trim()
$actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $exe.FullName).Hash.ToLowerInvariant()
if ($checksum -cne "$actual  FabricaTech.exe") {
    throw 'El ejecutable preparado no coincide con SHA256SUMS.txt.'
}
$configPath = Join-Path $PSScriptRoot '../../src-tauri/tauri.conf.json'
$config = Get-Content -LiteralPath $configPath -Encoding utf8 -Raw | ConvertFrom-Json
$title = ($config.app.windows | Where-Object label -eq 'main').title
if (-not $title) { throw 'La ventana principal no tiene título configurado.' }

# Variables solo en este proceso de prueba y sus hijos. No se abre ningún proyecto.
$profile = Join-Path $env:RUNNER_TEMP ("fabricatech-smoke-" + [guid]::NewGuid().ToString('N'))
$env:WEBVIEW2_USER_DATA_FOLDER = $profile
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--disable-background-networking'

foreach ($attempt in 1..2) {
    $process = Start-Process -FilePath $exe.FullName -WorkingDirectory $exe.DirectoryName -PassThru
    try {
        $timer = [System.Diagnostics.Stopwatch]::StartNew()
        $observed = $false
        do {
            $process.Refresh()
            if ($process.HasExited) {
                throw "Arranque ${attempt}: fin prematuro con código $($process.ExitCode)."
            }
            if ($process.MainWindowHandle -ne [IntPtr]::Zero -and $process.MainWindowTitle -ceq $title -and
                (Test-Path -LiteralPath $profile -PathType Container)) {
                $observed = $true
                break
            }
            Start-Sleep -Milliseconds 250
        } while ($timer.Elapsed.TotalSeconds -lt 40)

        if (-not $observed) {
            throw "Arranque ${attempt}: no se observó la ventana principal y el perfil aislado en 40 segundos."
        }
        # A window and profile can appear before the UI message queue is ready.
        if (-not $process.WaitForInputIdle(12000)) {
            throw "Arranque ${attempt}: la ventana existe, pero no se pudo confirmar disponibilidad en 12 segundos."
        }
        $process.Refresh()
        if ($process.HasExited -or $process.MainWindowHandle -eq [IntPtr]::Zero -or
            $process.MainWindowTitle -cne $title) {
            throw "Arranque ${attempt}: la ventana principal no se mantuvo abierta."
        }
        Write-Host "Arranque ${attempt}: ventana y perfil observados tras $($timer.ElapsedMilliseconds) ms."
        $closing = [System.Diagnostics.Stopwatch]::StartNew()
        $closeAccepted = $false
        do {
            $process.Refresh()
            if ($process.HasExited) {
                throw "Arranque ${attempt}: terminó antes de aceptar la solicitud de cierre."
            }
            $closeAccepted = $process.CloseMainWindow()
            if ($closeAccepted) { break }
            Start-Sleep -Milliseconds 250
        } while ($closing.Elapsed.TotalSeconds -lt 5)
        if (-not $closeAccepted) {
            throw "Arranque ${attempt}: Windows no aceptó la solicitud de cierre en 5 segundos."
        }
        Write-Host "Arranque ${attempt}: solicitud de cierre aceptada."
        if (-not $process.WaitForExit(30000)) {
            $process.Refresh()
            throw "Arranque ${attempt}: el proceso no terminó en 30 segundos tras aceptar el cierre; ventana=$($process.MainWindowHandle)."
        }
        if ($process.ExitCode -ne 0) {
            throw "Arranque ${attempt}: cierre con código $($process.ExitCode)."
        }
        Write-Host "Arranque ${attempt}: ventana principal y perfil aislado observados; cierre correcto en $($closing.ElapsedMilliseconds) ms."
    }
    finally {
        try {
            if (-not $process.HasExited) {
                $process.Kill($true)
                [void] $process.WaitForExit(5000)
            }
        }
        finally {
            $process.Dispose()
        }
    }
}
