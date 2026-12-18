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
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class FabricatechPickerButtons {
    private const uint Bounded = 3; // SMTO_BLOCK | SMTO_ABORTIFHUNG
    [DllImport("user32.dll")] private static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    private delegate bool ChildCallback(IntPtr child, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr window, ChildCallback callback, IntPtr unused);
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent, IntPtr child);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, StringBuilder text, int capacity);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendTextMessage(IntPtr window, uint message, UIntPtr wparam, StringBuilder text, uint flags, uint ms, out UIntPtr result);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")]
    private static extern IntPtr SendMessage(IntPtr window, uint message, UIntPtr wparam, IntPtr lparam, uint flags, uint ms, out UIntPtr result);

    private static string ClassName(IntPtr window) {
        var text = new StringBuilder(128);
        GetClassName(window, text, text.Capacity);
        return text.ToString();
    }

    private static bool IsOwned(IntPtr window, int pid) {
        uint process;
        return window != IntPtr.Zero && GetWindowThreadProcessId(window, out process) != 0 && process == (uint)pid;
    }

    private static bool AcceptsFolder(IntPtr dialog, IntPtr child, int pid) {
        if (!IsOwned(child, pid) || !IsChild(dialog, child) || GetDlgCtrlID(child) != 1 ||
            !String.Equals(ClassName(child), "Button", StringComparison.OrdinalIgnoreCase) ||
            !IsWindowEnabled(child) || !IsWindowVisible(child)) return false;
        var text = new StringBuilder(128);
        UIntPtr result;
        if (SendTextMessage(child, 0x000D, (UIntPtr)(uint)text.Capacity, text, Bounded, 800, out result) == IntPtr.Zero) {
            return false;
        }
        string name = text.ToString().Replace("&", "").Trim();
        string[] accept = { "Select Folder", "Choose Folder", "Seleccionar carpeta", "Elegir carpeta", "Open", "Abrir", "OK", "Aceptar" };
        return Array.Exists(accept, label => String.Equals(label, name, StringComparison.OrdinalIgnoreCase));
    }

    public static IntPtr FindAccept(IntPtr dialog, int pid) {
        if (!IsOwned(dialog, pid) || ClassName(dialog) != "#32770") return IntPtr.Zero;
        // IDOK can sit inside a nested panel. Never search outside this dialog.
        var direct = GetDlgItem(dialog, 1);
        if (AcceptsFolder(dialog, direct, pid)) return direct;
        int seen = 0;
        int candidates = 0;
        var found = IntPtr.Zero;
        EnumChildWindows(dialog, (child, unused) => {
            if (++seen > 400) return false;
            if (AcceptsFolder(dialog, child, pid)) {
                found = child;
                if (++candidates > 1) return false;
            }
            return true;
        }, IntPtr.Zero);
        return candidates == 1 && seen <= 400 ? found : IntPtr.Zero;
    }

    public static string InspectAccept(IntPtr dialog, int pid) {
        if (!IsOwned(dialog, pid)) return "selector ajeno o no disponible";
        var child = GetDlgItem(dialog, 1);
        if (!IsOwned(child, pid)) return "IDOK no disponible en " + ClassName(dialog);
        return String.Format("IDOK: class={0}, parent={1}, enabled={2}, visible={3}",
            ClassName(child), IsChild(dialog, child), IsWindowEnabled(child), IsWindowVisible(child));
    }

    public static bool ClickAccept(IntPtr dialog, int pid, IntPtr expected) {
        var child = FindAccept(dialog, pid);
        if (child == IntPtr.Zero || child != expected) return false;
        UIntPtr result;
        return SendMessage(child, 0x00F5, UIntPtr.Zero, IntPtr.Zero, Bounded, 1500, out result) != IntPtr.Zero;
    }
}
'@

# No debugger, global keystrokes, arbitrary desktop clicks, or real projects.
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $env:RUNNER_TEMP ('fabricatech-picker-' + [guid]::NewGuid().ToString('N'))
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--disable-background-networking --force-renderer-accessibility'

# Build a read-only verification fixture here, never load a real local project.
$fixtureJson = Join-Path $PSScriptRoot '../fixtures/native-snapshot.json'
$fixtureManifest = Join-Path $PSScriptRoot '../fixtures/native-workspace-manifest.json'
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
Copy-Item -LiteralPath $fixtureManifest -Destination $manifestPath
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

function Get-VisibleNamedElement([string]$Name) {
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($mainWindowHandle)
    $match = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty, $Name
    )
    $shown = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::IsOffscreenProperty, $false
    )
    $criteria = [System.Windows.Automation.AndCondition]::new([System.Windows.Automation.Condition[]]@($match, $shown))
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
    $pickerHandle = [IntPtr]$picker.Current.NativeWindowHandle
    if ($pickerHandle -eq $mainWindowHandle) { throw 'Se esperaba una ventana de selector independiente.' }
    try {
        $select = Wait-Ui {
            $uia = Get-PickerAcceptButton $picker
            if ($uia) { return @{ Automation = $uia; Native = [IntPtr]::Zero } }
            $native = [FabricatechPickerButtons]::FindAccept($pickerHandle, $process.Id)
            if ($native -ne [IntPtr]::Zero) { return @{ Automation = $null; Native = $native } }
        } 'boton visible para aceptar la carpeta seleccionada'
    }
    catch {
        Write-PickerButtonInventory $picker
        Write-Host ([FabricatechPickerButtons]::InspectAccept($pickerHandle, $process.Id))
        throw
    }
    if (-not $item.Current.IsSelected) { throw 'La fila ficticia dejo de estar seleccionada.' }
    if ($select.Automation) {
        Write-Host ("Boton de seleccion verificado: {0} (id {1})." -f $select.Automation.Current.Name, $select.Automation.Current.AutomationId)
        Invoke-Control $select.Automation
    } else {
        Write-Host 'Boton de seleccion verificado por Windows: IDOK visible y habilitado, pertenece al mismo dialogo.'
        if (-not [FabricatechPickerButtons]::ClickAccept($pickerHandle, $process.Id, $select.Native)) {
            throw 'Windows no acepto la pulsacion verificada del boton del selector.'
        }
    }
    [void](Wait-Ui { -not (Find-OwnPicker) } 'cierre del selector al elegir la carpeta ficticia')
    $acceptName = 'Abrir revisi' + [char]0x00f3 + 'n verificada'
    $revisionName = ([string][char]0x00da) + 'ltima revisi' + [char]0x00f3 + "n verificada: $revision"
    try {
        $accept = Wait-Ui { Get-EnabledControl $acceptName $button } 'vista previa de una copia valida'
        [void](Wait-Ui { Get-VisibleNamedElement $fixture.payload.brief.name } 'nombre de la tienda ficticia en la vista previa')
        [void](Wait-Ui { Get-VisibleNamedElement $revisionName } 'revision cuatro en la vista previa')
        Write-Host 'Vista previa confirmada: Tienda vecinal, revision cuatro.'
    }
    catch {
        # Log the first failure even if a secondary accessibility check fails.
        $previewFailure = $_
        Write-Host "Primera comprobacion fallida: $($previewFailure.Exception.Message)"
        try {
            $chooseReady = $null -ne (Get-EnabledControl 'Elegir carpeta de proyecto' $button)
            $acceptReady = $null -ne (Get-EnabledControl $acceptName $button)
            $nameVisible = $null -ne (Get-VisibleNamedElement $fixture.payload.brief.name)
            $revisionVisible = $null -ne (Get-VisibleNamedElement $revisionName)
            $expected = [ordered]@{
                destino = 'La carpeta de respaldo no es un destino permitido.'
                lectura = 'No se pudo leer o guardar la copia en el disco.'
                manifiesto = 'La copia no tiene el formato esperado.'
                sinCopias = 'No hay copias verificadas de este proyecto en la carpeta. Guarda primero una copia en ella.'
                puente = 'No se pudo verificar el historial de la carpeta.'
                fecha = 'La ' + [char]0x00fa + 'ltima copia no coincide con el historial.'
                huella = 'La copia no coincide con su comprobaci' + [char]0x00f3 + 'n de integridad.'
            }
            $observed = @(foreach ($entry in $expected.GetEnumerator()) {
                if (Get-VisibleNamedElement $entry.Value) { $entry.Key }
            })
            $observedLabels = if ($observed.Count -gt 0) { $observed -join ',' } else { 'ninguna-observada' }
            Write-Host "Estado tras cerrar el selector: elegirDisponible=$chooseReady; abrirDisponible=$acceptReady; nombreVisible=$nameVisible; revisionVisible=$revisionVisible; alertas=$observedLabels."
        }
        catch {
            Write-Host 'La inspeccion secundaria de accesibilidad no estuvo disponible.'
        }
        throw $previewFailure
    }
    Invoke-Control $accept
    [void](Wait-Ui { -not (Get-VisibleNamedElement $revisionName) } 'cierre de la vista previa al abrir')
    [void](Wait-Ui { Get-EnabledControl 'Editar proyecto' $button } 'editor disponible tras abrir el proyecto ficticio')
    [void](Wait-Ui { Get-VisibleNamedElement $fixture.payload.brief.name } 'nombre de la tienda ficticia en el proyecto abierto')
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
