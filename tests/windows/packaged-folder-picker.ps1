param(
    [Parameter(Mandatory)]
    [string] $PreviewDir
)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or -not $env:RUNNER_TEMP) {
    throw 'Esta prueba requiere un runner desechable de GitHub Actions en Windows.'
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
if (-not $title) { throw 'La ventana principal no tiene nombre en la configuracion.' }

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

# No debugger, global keystrokes, arbitrary desktop clicks, or real projects.
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $env:RUNNER_TEMP ('fabricatech-picker-' + [guid]::NewGuid().ToString('N'))
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--disable-background-networking --force-renderer-accessibility'

$process = Start-Process -FilePath $exe.FullName -WorkingDirectory $exe.DirectoryName -PassThru
$mainWindowHandle = [IntPtr]::Zero

function Wait-Ui([scriptblock]$Query, [string]$Label, [int]$Seconds = 16) {
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    do {
        $process.Refresh()
        if ($process.HasExited) { throw "El ejecutable se cerro antes de observar: $Label." }
        try { $found = & $Query } catch [System.Windows.Automation.ElementNotAvailableException] { $found = $null }
        if ($found) { return $found }
        Start-Sleep -Milliseconds 200
    } while ($timer.Elapsed.TotalSeconds -lt $Seconds)
    throw "No se observo a tiempo: $Label."
}

function Get-EnabledControl([string]$Name, $ControlType) {
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($mainWindowHandle)
    $nameMatch = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Name
    )
    $enabled = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::IsEnabledProperty, $true
    )
    $kind = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty, $ControlType
    )
    $criteria = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@($nameMatch, $enabled, $kind))
    return $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $criteria)
}

function Invoke-Control($Control) {
    $invoke = $Control.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $invoke.Invoke()
}

function Find-OwnPicker {
    $processId = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$process.Id
    )
    $named = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, "Abre una carpeta de proyecto $title"
    )
    $kind = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window
    )
    $criteria = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@($processId, $named, $kind))
    $desktop = [System.Windows.Automation.AutomationElement]::RootElement
    $topLevelPicker = $desktop.FindFirst([System.Windows.Automation.TreeScope]::Children, $criteria)
    if ($topLevelPicker) { return $topLevelPicker }
    $main = [System.Windows.Automation.AutomationElement]::FromHandle($mainWindowHandle)
    return $main.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $criteria)
}

try {
    $mainWindowHandle = Wait-Ui {
        if ($process.MainWindowTitle -ceq $title -and $process.MainWindowHandle -ne [IntPtr]::Zero) {
            $process.MainWindowHandle
        }
    } 'ventana principal del ejecutable' 35
    $button = [System.Windows.Automation.ControlType]::Button
    $hyperlink = [System.Windows.Automation.ControlType]::Hyperlink
    $local = Wait-Ui { Get-EnabledControl 'Espacio local' $hyperlink } 'acceso a Espacio local' 35
    Invoke-Control $local
    $open = Wait-Ui { Get-EnabledControl 'Abrir proyecto desde carpeta' $button } 'entrada a Abrir proyecto desde carpeta'
    Invoke-Control $open
    foreach ($attempt in 1..2) {
        $choose = Wait-Ui { Get-EnabledControl 'Elegir carpeta de proyecto' $button } 'boton para elegir carpeta'
        Invoke-Control $choose
        $picker = Wait-Ui { Find-OwnPicker } "selector nativo de carpetas (intento $attempt)"
        $handle = $picker.Current.NativeWindowHandle
        if (-not $handle -or $handle -eq $mainWindowHandle.ToInt64() -or $picker.Current.ProcessId -ne $process.Id) {
            throw 'La ventana no se pudo confirmar como un selector propio del ejecutable.'
        }
        Write-Host "Selector $attempt observado en el proceso del ejecutable."
        $pickerWindow = $picker.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern)
        $pickerWindow.Close()
        [void](Wait-Ui { -not (Find-OwnPicker) } "cierre del selector (intento $attempt)")
        [void](Wait-Ui { Get-EnabledControl 'Elegir carpeta de proyecto' $button } 'retorno al flujo sin elegir carpeta')
    }
    Write-Host 'Selector nativo observado y cancelado dos veces sin seleccionar carpetas.'
}
catch {
    Write-Host "::warning title=Selector nativo no verificado::$($_.Exception.Message)"
    throw
}
finally {
    try {
        $process.Refresh()
        if (-not $process.HasExited) {
            [void]$process.CloseMainWindow()
            if (-not $process.WaitForExit(10000)) {
                $process.Kill()
                [void]$process.WaitForExit(5000)
            }
        }
    }
    finally {
        $process.Dispose()
    }
}
