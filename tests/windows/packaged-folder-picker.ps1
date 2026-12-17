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

# Build a read-only verification fixture here, never load a real local project.
$fixtureJson = Join-Path $PSScriptRoot '../fixtures/native-snapshot.json'
$fixture = Get-Content -LiteralPath $fixtureJson -Encoding utf8 -Raw | ConvertFrom-Json
$id = $fixture.payload.sourceId
$revision = [int]$fixture.payload.sourceRevision
if ($id -cnotmatch '^local-[a-f0-9-]{36}$' -or $revision -ne 4 -or $fixture.payload.brief.name -cne 'Tienda vecinal') {
    throw 'La prueba requiere el proyecto ficticio versionado de la revision cuatro.'
}
$documents = [Environment]::GetFolderPath([Environment+SpecialFolder]::MyDocuments)
if (-not $documents -or -not (Test-Path -LiteralPath $documents -PathType Container)) {
    throw 'El corredor no tiene una carpeta Documentos disponible para la prueba aislada.'
}
$fixtureName = 'FabricaTech-test-' + [guid]::NewGuid().ToString('N')
$fixtureRoot = Join-Path $documents $fixtureName
if (Test-Path -LiteralPath $fixtureRoot) { throw 'El destino temporal de la prueba ya existe.' }
$fixtureFolder = Join-Path $fixtureRoot '.assembler'
[void][System.IO.Directory]::CreateDirectory($fixtureFolder)
$manifestPath = Join-Path $fixtureFolder 'workspace-manifest.json'
$snapshotPath = Join-Path $fixtureFolder ('revision-{0:D16}.json' -f $revision)
$manifest = @{kind='fabricatech.workspace';schema=1;project_id=$id} | ConvertTo-Json -Compress
[System.IO.File]::WriteAllText($manifestPath, $manifest, [Text.UTF8Encoding]::new($false))
Copy-Item -LiteralPath $fixtureJson -Destination $snapshotPath
$fixtureHashes = @((Get-FileHash -LiteralPath $manifestPath).Hash, (Get-FileHash -LiteralPath $snapshotPath).Hash)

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

function Get-OwnPickerButtons($Picker) {
    if ($Picker.Current.ProcessId -ne $process.Id -or -not $Picker.Current.NativeWindowHandle) {
        throw 'No se pudo verificar el proceso del selector para leer sus botones.'
    }
    $kind = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button
    )
    $owner = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$process.Id
    )
    $criteria = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@($kind, $owner))
    foreach ($candidate in $Picker.FindAll([System.Windows.Automation.TreeScope]::Descendants, $criteria)) {
        $candidate
    }
}

function Get-PickerAcceptButton($Picker) {
    $direct = @()
    $standard = @()
    foreach ($candidate in (Get-OwnPickerButtons $Picker)) {
        $props = $candidate.Current
        if (-not $props.IsEnabled -or $props.IsOffscreen) { continue }
        $pattern = $null
        if (-not $candidate.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
            continue
        }
        $label = ([string]$props.Name).Replace('&', '').Trim()
        if ($label -in @('Select Folder', 'Seleccionar carpeta', 'Choose Folder', 'Elegir carpeta')) {
            $direct += $candidate
        } elseif ($props.AutomationId -eq '1' -and $label -in @('Open', 'Abrir', 'OK', 'Aceptar')) {
            $standard += $candidate
        }
    }
    if ($direct.Count -eq 1) { return $direct[0] }
    if ($direct.Count -eq 0 -and $standard.Count -eq 1) { return $standard[0] }
    return $null
}

function Write-PickerButtonInventory($Picker) {
    try {
        $count = 0
        foreach ($candidate in (Get-OwnPickerButtons $Picker)) {
            $props = $candidate.Current
            $label = ([string]$props.Name) -replace '[\r\n]', ' '
            if ($label.Length -gt 72) { $label = $label.Substring(0, 72) }
            Write-Host ("Picker button: id={0}; label={1}; enabled={2}; offscreen={3}" -f
                $props.AutomationId, $label, $props.IsEnabled, $props.IsOffscreen)
            if (++$count -ge 30) { break }
        }
    }
    catch { Write-Host 'No se pudo leer el inventario de botones del selector.' }
}

function Find-FixtureFolderItem($Picker) {
    $named = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $fixtureName
    )
    $items = $Picker.FindAll([System.Windows.Automation.TreeScope]::Descendants, $named)
    foreach ($item in $items) {
        $selection = $null
        if ($item.Current.ProcessId -eq $process.Id -and
            $item.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selection)) {
            return $selection
        }
    }
    return $null
}

function Remove-FixtureIfUnchanged {
    if (-not (Test-Path -LiteralPath $fixtureFolder -PathType Container)) { return }
    $files = @(Get-ChildItem -LiteralPath $fixtureFolder -Force)
    if ($files.Count -ne 2) { return }
    $after = @((Get-FileHash -LiteralPath $manifestPath).Hash, (Get-FileHash -LiteralPath $snapshotPath).Hash)
    if (Compare-Object $fixtureHashes $after -SyncWindow 0) { return }
    [System.IO.File]::Delete($manifestPath)
    [System.IO.File]::Delete($snapshotPath)
    [System.IO.Directory]::Delete($fixtureFolder, $false)
    [System.IO.Directory]::Delete($fixtureRoot, $false)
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

    $choose = Wait-Ui { Get-EnabledControl 'Elegir carpeta de proyecto' $button } 'boton para abrir la carpeta ficticia'
    Invoke-Control $choose
    $picker = Wait-Ui { Find-OwnPicker } 'selector nativo para la carpeta ficticia'
    if ($picker.Current.ProcessId -ne $process.Id -or -not $picker.Current.NativeWindowHandle) {
        throw 'No se pudo confirmar la propiedad del selector antes de escribir la ruta.'
    }
    $item = Wait-Ui { Find-FixtureFolderItem $picker } 'carpeta ficticia visible en Documentos'
    $item.Select()
    [void](Wait-Ui { $item.Current.IsSelected } 'seleccion de la fila de la carpeta ficticia')
    Write-Host 'Fila de la carpeta ficticia seleccionada por accesibilidad.'
    try {
        $select = Wait-Ui { Get-PickerAcceptButton $picker } 'boton visible para aceptar la carpeta seleccionada'
    }
    catch {
        Write-PickerButtonInventory $picker
        throw
    }
    if (-not $item.Current.IsSelected) { throw 'La fila ficticia dejo de estar seleccionada.' }
    Write-Host ("Boton de seleccion verificado: {0} (id {1})." -f $select.Current.Name, $select.Current.AutomationId)
    Invoke-Control $select
    [void](Wait-Ui { -not (Find-OwnPicker) } 'cierre del selector al elegir la carpeta ficticia')
    $acceptName = 'Abrir revisi' + [char]0x00f3 + 'n verificada'
    $accept = Wait-Ui { Get-EnabledControl $acceptName $button } 'vista previa de una copia valida'
    Invoke-Control $accept
    [void](Wait-Ui { Get-EnabledControl 'Editar proyecto' $button } 'editor disponible tras abrir el proyecto ficticio')
    $after = @((Get-FileHash -LiteralPath $manifestPath).Hash, (Get-FileHash -LiteralPath $snapshotPath).Hash)
    if (Compare-Object $fixtureHashes $after -SyncWindow 0) { throw 'La apertura cambio un archivo del fixture.' }
    if (@(Get-ChildItem -LiteralPath $fixtureFolder -Force).Count -ne 2) { throw 'La apertura agrego archivos al fixture.' }
    Write-Host 'Carpeta ficticia seleccionada y revision cuatro abierta sin modificar sus archivos.'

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
        Remove-FixtureIfUnchanged
    }
}
