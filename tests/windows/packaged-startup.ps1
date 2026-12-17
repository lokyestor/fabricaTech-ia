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
        Start-Sleep -Milliseconds 750
        $process.Refresh()
        if ($process.HasExited -or $process.MainWindowHandle -eq [IntPtr]::Zero -or
            $process.MainWindowTitle -cne $title) {
            throw "Arranque ${attempt}: la ventana principal no se mantuvo abierta."
        }
        if (-not $process.CloseMainWindow() -or -not $process.WaitForExit(10000)) {
            throw "Arranque ${attempt}: el ejecutable no cerró tras solicitarlo."
        }
        if ($process.ExitCode -ne 0) {
            throw "Arranque ${attempt}: cierre con código $($process.ExitCode)."
        }
        Write-Host "Arranque ${attempt}: ventana principal y perfil aislado observados; cierre correcto."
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
