use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File, Metadata, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub mod folder_links;
mod disk_space;
mod definition_clone;
pub mod catalog_mirror;
pub mod web_revision;
mod git_seed;

pub const LIMIT_BYTES: usize = 96 * 1024;
const KIND: &str = "fabricatech.project.snapshot";

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Brief {
    name: String,
    idea: String,
    audience: String,
    requirements: String,
    platform: String,
    #[serde(default, deserialize_with = "present_origin", skip_serializing_if = "Option::is_none")]
    requirements_origin: Option<RequirementsOrigin>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct RequirementsOrigin {
    name: String,
    sha256: String,
}

fn present_origin<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<RequirementsOrigin>, D::Error> {
    RequirementsOrigin::deserialize(d).map(Some)
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Payload {
    schema: u8,
    source_id: String,
    source_revision: u64,
    saved_at: String,
    brief: Brief,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    kind: String,
    payload: Payload,
    sha256: String,
}

#[derive(Debug)]
pub enum WorkspaceError {
    TooLarge,
    Invalid,
    Integrity,
    Destination,
    DifferentProject,
    NoCheckpoints,
    HistoryConflict,
    HistoryLimit,
    IncompleteHistory,
    LinkedFolderUnavailable,
    WorktreeUnavailable,
    CheckpointConflict,
    CheckpointStorage,
    CapacityUnavailable,
    InsufficientCapacity,
    CloneDestination,
    ComparisonDestination,
    RelinkDefinitionMismatch,
    RelinkCatalogMismatch,
    RelinkApprovalExpired,
    RelinkStorage,
    NoCatalogBackups,
    CatalogCopyDestination,
    CloneCapacity,
    CloneSourceChanged,
    Io,
}
impl std::fmt::Display for WorkspaceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::TooLarge => "La copia supera el tamaño permitido.",
            Self::Invalid => "La copia no tiene el formato esperado.",
            Self::Integrity => "La copia no pasó la comprobación de integridad.",
            Self::Destination => "La carpeta de respaldo no es un destino permitido.",
            Self::DifferentProject => "La carpeta ya identifica otro proyecto. Elige otra carpeta.",
            Self::NoCheckpoints => "No hay copias verificadas de este proyecto en la carpeta. Guarda primero una copia en ella.",
            Self::HistoryConflict => "Hay copias distintas con el mismo número de revisión. No se eligió ninguna automáticamente.",
            Self::HistoryLimit => "La carpeta contiene demasiadas entradas para comprobar su historial.",
            Self::IncompleteHistory => "Hay copias no verificadas en la carpeta. Conservé la edición local y no agregué una revisión allí.",
            Self::WorktreeUnavailable => "La carpeta de código no está disponible o su identidad cambió. No se escribió nada.",
            Self::CheckpointStorage => "La carpeta no permite guardar el punto de control sin sobrescribir. En Windows, elige una carpeta local en NTFS con permiso de escritura.",
            Self::CapacityUnavailable => "No se pudo comprobar el espacio del destino. Elige otra carpeta local.",
            Self::InsufficientCapacity => "El destino no tiene el espacio mínimo para preparar la carpeta del proyecto (1 MiB).",
            Self::CloneDestination => "Elige una carpeta vacía y separada del proyecto para preparar la copia.",
            Self::CloneSourceChanged => "Las revisiones de origen cambiaron. Repite la vista previa antes de preparar una copia.",
            Self::ComparisonDestination => "Elige una copia guardada en una carpeta separada de la vinculada.",
            Self::RelinkDefinitionMismatch => "No se cambió el vínculo. Las definiciones de la copia no coinciden con la carpeta vinculada.",
            Self::RelinkCatalogMismatch => "No se cambió el vínculo. Los respaldos de catálogo no coinciden o no se pudieron comprobar.",
            Self::RelinkApprovalExpired => "Cambió la carpeta o su contenido después de la revisión. Comprueba la copia antes de volver a confirmar.",
            Self::RelinkStorage => "No se cambió el vínculo. La carpeta no pasó la prueba de escritura temporal. Comprueba los permisos y el sistema de archivos.",
            Self::NoCatalogBackups => "La carpeta vinculada no tiene respaldos de catálogo en disco para copiar.",
            Self::CatalogCopyDestination => "La copia ya tiene una carpeta de respaldos de catálogo. No se reemplazará ni mezclará.",
            Self::CloneCapacity => "El destino no tiene espacio suficiente para la copia de definiciones.",
            Self::CheckpointConflict => "La carpeta de código ya tiene contenido o el punto de control no coincide. No se reemplazó nada.",
            Self::LinkedFolderUnavailable => "La carpeta vinculada no está disponible o cambió. Selecciónala otra vez.",
            Self::Io => "No se pudo leer o guardar la copia en el disco.",
        })
    }
}
impl std::error::Error for WorkspaceError {}
impl From<std::io::Error> for WorkspaceError {
    fn from(_: std::io::Error) -> Self { Self::Io }
}

fn timestamp_shape(value: &str) -> bool {
    value.len() == 24 && value.bytes().enumerate().all(|(i, c)| match i {
        4 | 7 => c == b'-', 10 => c == b'T', 13 | 16 => c == b':', 19 => c == b'.', 23 => c == b'Z',
        _ => c.is_ascii_digit(),
    })
}

fn valid_origin(origin: &RequirementsOrigin) -> bool {
    let ext = origin.name.rsplit_once('.').map(|(_, ext)| ext);
    origin.name.encode_utf16().count() <= 255
        && ext.is_some_and(|ext| ext.eq_ignore_ascii_case("txt") || ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("docx") || ext.eq_ignore_ascii_case("pdf"))
        && !origin.name.chars().any(|c| matches!(c,
            '/' | '\\' | '\u{0000}'..='\u{001f}' | '\u{007f}'..='\u{009f}'
            | '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        && origin.sha256.len() == 64 && origin.sha256.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}

fn valid_project_id(value: &str) -> bool {
    value.strip_prefix("local-").and_then(|id| Uuid::parse_str(id).ok())
        .is_some_and(|id| format!("local-{id}") == value)
}

fn validate(raw: &str) -> Result<Envelope, WorkspaceError> {
    if raw.len() > LIMIT_BYTES { return Err(WorkspaceError::TooLarge); }
    let env: Envelope = serde_json::from_str(raw).map_err(|_| WorkspaceError::Invalid)?;
    let p = &env.payload;
    let fields = [
        (&p.brief.name, 100), (&p.brief.idea, 4000), (&p.brief.audience, 500), (&p.brief.requirements, 8000),
    ];
    if env.kind != KIND || p.schema != 1 || !valid_project_id(&p.source_id) || !timestamp_shape(&p.saved_at)
        || !(1..=9_007_199_254_740_991).contains(&p.source_revision)
        || !matches!(p.brief.platform.as_str(), "Web" | "Móvil" | "Escritorio")
        || p.brief.requirements_origin.as_ref().is_some_and(|origin| !valid_origin(origin))
        || fields.iter().any(|(s, max)| s.is_empty() || s.trim() != s.as_str() || s.encode_utf16().count() > *max) {
        return Err(WorkspaceError::Invalid);
    }
    let canonical = serde_json::to_vec(p).map_err(|_| WorkspaceError::Invalid)?;
    if format!("{:x}", Sha256::digest(canonical)) != env.sha256 { return Err(WorkspaceError::Integrity); }
    Ok(env)
}

fn redirected(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 || meta.file_type().is_symlink()
    }
    #[cfg(not(windows))]
    { meta.file_type().is_symlink() }
}

fn canonical_child(root: &Path) -> Result<PathBuf, WorkspaceError> {
    let child = root.join(".assembler");
    let meta = fs::symlink_metadata(&child)?;
    if redirected(&meta) || !meta.is_dir() || fs::canonicalize(&child)?.parent() != Some(root) {
        return Err(WorkspaceError::Destination);
    }
    Ok(child)
}

const MANIFEST_LIMIT: u64 = 4096;
const MANIFEST_NAME: &str = "workspace-manifest.json";
const MANIFEST_KIND: &str = "fabricatech.workspace";

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct WorkspaceManifest {
    kind: String,
    schema: u8,
    project_id: String,
}

fn checked_root(selected_root: &Path) -> Result<PathBuf, WorkspaceError> {
    let root = fs::canonicalize(selected_root)?;
    if !root.is_dir() { return Err(WorkspaceError::Destination); }
    Ok(root)
}

fn init_subfolder(root: &Path) -> Result<PathBuf, WorkspaceError> {
    match fs::create_dir(root.join(".assembler")) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    canonical_child(root)
}

fn read_manifest(path: &Path) -> Result<WorkspaceManifest, WorkspaceError> {
    let meta = fs::symlink_metadata(path)?;
    if redirected(&meta) || !meta.is_file() || meta.len() > MANIFEST_LIMIT {
        return Err(WorkspaceError::Destination);
    }
    let mut bytes = Vec::new();
    File::open(path)?.take(MANIFEST_LIMIT + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MANIFEST_LIMIT { return Err(WorkspaceError::TooLarge); }
    let manifest: WorkspaceManifest = serde_json::from_slice(&bytes).map_err(|_| WorkspaceError::Invalid)?;
    if manifest.kind != MANIFEST_KIND || manifest.schema != 1 || !valid_project_id(&manifest.project_id) { return Err(WorkspaceError::Invalid); }
    Ok(manifest)
}

fn check_manifest(path: &Path, project_id: &str) -> Result<(), WorkspaceError> {
    if read_manifest(path)?.project_id != project_id { return Err(WorkspaceError::DifferentProject); }
    Ok(())
}

/// Only call with a path chosen by the user in a native folder dialog.
/// Creates a marker once. Existing foreign or unreadable markers are not replaced.
pub fn prepare_project_folder(selected_root: &Path, project_id: &str) -> Result<bool, WorkspaceError> {
    if !valid_project_id(project_id) { return Err(WorkspaceError::Invalid); }
    let root = checked_root(selected_root)?;
    let folder = init_subfolder(&root)?;
    let path = folder.join(MANIFEST_NAME);
    match fs::symlink_metadata(&path) {
        Ok(_) => { check_manifest(&path,project_id)?; return Ok(false); }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    let marker=WorkspaceManifest { kind:MANIFEST_KIND.into(),schema:1,project_id:project_id.into() };
    let data=serde_json::to_vec_pretty(&marker).map_err(|_| WorkspaceError::Invalid)?;
    let temp=folder.join(format!(".pending-manifest-{}",Uuid::new_v4()));
    let mut file = OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let published = (|| -> Result<bool, WorkspaceError> {
        file.write_all(&data)?;
        file.sync_all()?;
        drop(file);
        canonical_child(&root)?;
        match fs::hard_link(&temp,&path) {
            Ok(()) => Ok(true),
            Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists => Ok(false),
            Err(e) => Err(e.into()),
        }
    })();
    let _ = fs::remove_file(&temp);
    let created=published?;
    canonical_child(&root)?;
    check_manifest(&path,&marker.project_id)?;
    Ok(created)
}

const MAX_FOLDER_ENTRIES: usize = 1024;
const MAX_HISTORY_SNAPSHOTS: usize = 256;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub revision: u64,
    pub saved_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderHistory {
    pub latest_raw: String,
    pub entries: Vec<HistoryEntry>,
    pub skipped: u32,
    #[serde(skip)]
    scanned: usize,
    #[serde(skip)]
    folder_entries: usize,
}

fn checkpoint_name(name: &str) -> bool {
    if let Some(number)=name.strip_prefix("revision-").and_then(|x|x.strip_suffix(".json")) {
        return number.len()==16 && number.bytes().all(|c|c.is_ascii_digit());
    }
    let Some(value) = name.strip_prefix("checkpoint-").and_then(|x| x.strip_suffix(".json")) else { return false; };
    let Some((stamp, id)) = value.split_once('-') else { return false; };
    stamp.len() == 19 && stamp.bytes().enumerate().all(|(i,c)| match i {
        8 => c == b'T', 18 => c == b'Z', _ => c.is_ascii_digit(),
    }) && Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id)
}

/// Read only the recognizable checkpoints directly under the selected workspace.
pub fn open_project_folder(selected_root: &Path) -> Result<FolderHistory, WorkspaceError> {
    collect_definition_history(selected_root, None, |_, _, _| {})
}

fn collect_definition_history(
    selected_root: &Path,
    expected_project_id: Option<&str>,
    mut visit: impl FnMut(&str, &[u8], u64),
) -> Result<FolderHistory, WorkspaceError> {
    let root = checked_root(selected_root)?;
    let folder = canonical_child(&root).map_err(|_| WorkspaceError::Destination)?;
    let project_id = read_manifest(&folder.join(MANIFEST_NAME))?.project_id;
    if expected_project_id.is_some_and(|expected| expected != project_id) {
        return Err(WorkspaceError::DifferentProject);
    }
    let mut revisions = BTreeMap::new();
    let mut latest: Option<(u64, String, String)> = None;
    let mut skipped = 0;
    let mut scanned = 0;
    let mut folder_entries = 0;
    for (i, entry) in fs::read_dir(&folder)?.enumerate() {
        if i >= MAX_FOLDER_ENTRIES { return Err(WorkspaceError::HistoryLimit); }
        let entry = entry?;
        folder_entries += 1;
        let entry_name = entry.file_name();
        let Some(name) = entry_name.to_str().filter(|name| checkpoint_name(name)) else { continue; };
        scanned += 1;
        if scanned > MAX_HISTORY_SNAPSHOTS { return Err(WorkspaceError::HistoryLimit); }
        let result = read_verified_snapshot(&entry.path());
        let (raw, snapshot) = match result {
            Ok((raw, snapshot)) if snapshot.payload.source_id == project_id => (raw,snapshot),
            _ => { skipped += 1; continue; }
        };
        let payload = snapshot.payload;
        let revision = payload.source_revision;
        visit(name, raw.as_bytes(), revision);
        let saved_at = payload.saved_at;
        let brief_hash = Sha256::digest(serde_json::to_vec(&payload.brief).map_err(|_| WorkspaceError::Invalid)?);
        let row = revisions.entry(revision).or_insert_with(|| (brief_hash, saved_at.clone()));
        if row.0 != brief_hash { return Err(WorkspaceError::HistoryConflict); }
        if saved_at > row.1 { row.1 = saved_at.clone(); }
        if latest.as_ref().is_none_or(|(best, time, _)| (revision, &saved_at) > (*best, time)) {
            latest = Some((revision,saved_at,raw));
        }
    }
    let (_, _, latest_raw) = latest.ok_or_else(|| {
        if skipped>0 { WorkspaceError::IncompleteHistory }
        else if folder_entries>=MAX_FOLDER_ENTRIES { WorkspaceError::HistoryLimit }
        else { WorkspaceError::NoCheckpoints }
    })?;
    Ok(FolderHistory { latest_raw, skipped, scanned, folder_entries,
        entries: revisions.into_iter().map(|(revision, (_,saved_at))| HistoryEntry{revision,saved_at}).collect() })
}

/// Call only on an already selected and verified project folder. No directories are created here.
pub fn save_linked_revision(selected_root: &Path, raw: &str) -> Result<bool, WorkspaceError> {
    let copy=validate(raw)?.payload;
    let root=checked_root(selected_root)?;
    let folder=canonical_child(&root)?;
    check_manifest(&folder.join(MANIFEST_NAME),&copy.source_id)?;
    match open_project_folder(&root) {
        Ok(existing) => {
            if existing.skipped>0 { return Err(WorkspaceError::IncompleteHistory); }
            let old=validate(&existing.latest_raw)?.payload;
            if old.source_revision>copy.source_revision { return Err(WorkspaceError::HistoryConflict); }
            if old.source_revision==copy.source_revision {
                same_revision(&old,&copy)?;
                return Ok(false);
            }
            if existing.scanned>=MAX_HISTORY_SNAPSHOTS || existing.folder_entries>=MAX_FOLDER_ENTRIES { return Err(WorkspaceError::HistoryLimit); }
        }
        Err(WorkspaceError::NoCheckpoints) => {}
        Err(e) => return Err(e),
    }
    let path=folder.join(format!("revision-{:016}.json",copy.source_revision));
    let temp=folder.join(format!(".pending-revision-{}",Uuid::new_v4()));
    let mut file=OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let published=(|| -> Result<bool,WorkspaceError> {
        file.write_all(raw.as_bytes())?;
        file.sync_all()?;
        drop(file);
        canonical_child(&root)?;
        check_manifest(&folder.join(MANIFEST_NAME),&copy.source_id)?;
        match fs::hard_link(&temp,&path) {
            Ok(()) => Ok(true),
            Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists => Ok(false),
            Err(e) => Err(e.into()),
        }
    })();
    let _=fs::remove_file(&temp);
    let created=published?;
    let (_,written)=read_verified_snapshot(&path)?;
    same_revision(&written.payload,&copy)?;
    Ok(created)
}

fn same_revision(a: &Payload, b: &Payload) -> Result<(),WorkspaceError> {
    if a.source_id!=b.source_id || a.source_revision!=b.source_revision
        || serde_json::to_vec(&a.brief).map_err(|_|WorkspaceError::Invalid)?!=serde_json::to_vec(&b.brief).map_err(|_|WorkspaceError::Invalid)? {
        return Err(WorkspaceError::HistoryConflict);
    }
    Ok(())
}

/// Only call with a path chosen by the user in a native folder dialog.
pub fn save_snapshot(selected_root: &Path, raw: &str) -> Result<String, WorkspaceError> {
    let copy = validate(raw)?;
    let root = checked_root(selected_root)?;
    let folder = init_subfolder(&root)?;
    let stamp: String = copy.payload.saved_at.chars().filter(|c| !matches!(c, '-' | ':' | '.')).collect();
    let id = Uuid::new_v4();
    let name = format!("checkpoint-{stamp}-{id}.json");
    let temp = folder.join(format!(".pending-{id}"));
    let final_path = folder.join(&name);
    let mut file = OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let written = (|| -> Result<(), WorkspaceError> {
        file.write_all(raw.as_bytes())?;
        file.sync_all()?;
        drop(file);
        canonical_child(&root)?;
        // No File::rename replacement semantics: a collision or unsupported filesystem fails closed.
        fs::hard_link(&temp, &final_path)?;
        Ok(())
    })();
    let _ = fs::remove_file(&temp);
    written?;
    let verified = read_snapshot(&final_path)?;
    if verified != raw { return Err(WorkspaceError::Integrity); }
    Ok(format!(".assembler/{name}"))
}

/// Only call with a path chosen by the user in a native file dialog.
pub fn read_snapshot(path: &Path) -> Result<String, WorkspaceError> {
    read_verified_snapshot(path).map(|(raw,_)| raw)
}

fn read_verified_snapshot(path: &Path) -> Result<(String, Envelope), WorkspaceError> {
    let meta = fs::symlink_metadata(path)?;
    if redirected(&meta) || !meta.is_file() || path.extension().and_then(|s|s.to_str()) != Some("json") {
        return Err(WorkspaceError::Destination);
    }
    if meta.len() > LIMIT_BYTES as u64 { return Err(WorkspaceError::TooLarge); }
    let mut bytes = Vec::new();
    File::open(path)?.take((LIMIT_BYTES + 1) as u64).read_to_end(&mut bytes)?;
    if bytes.len() > LIMIT_BYTES { return Err(WorkspaceError::TooLarge); }
    let raw = String::from_utf8(bytes).map_err(|_| WorkspaceError::Invalid)?;
    let envelope=validate(&raw)?;
    Ok((raw,envelope))
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Scratch(PathBuf);
    impl Scratch {
        fn new() -> Self {
            let p = std::env::temp_dir().join(format!("fabricatech-test-{}", Uuid::new_v4()));
            fs::create_dir(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Scratch { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
    fn fixture() -> String {
        let payload = Payload { schema:1, source_id:"local-12345678-1234-1234-1234-123456789012".into(),
            source_revision:2, saved_at:"2026-12-13T21:00:00.000Z".into(),
            brief:Brief {name:"Tienda vecinal".into(), idea:"Catálogo".into(), audience:"Vecinos".into(), requirements:"Mostrar productos".into(), platform:"Móvil".into(),requirements_origin:None}
        };
        let sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&payload).unwrap()));
        serde_json::to_string_pretty(&Envelope {kind:KIND.into(), payload, sha256}).unwrap()
    }
    #[test]
    fn reads_snapshot_generated_by_typescript() {
        let browser_copy = include_str!("../../../tests/fixtures/native-snapshot.json");
        let snapshot = validate(browser_copy).unwrap();
        assert_eq!(snapshot.payload.source_revision, 4);
        assert_eq!(snapshot.payload.brief.platform, "Móvil");
    }
    #[test]
    fn opens_the_packaged_windows_picker_fixture_without_changing_it() {
        let raw = include_str!("../../../tests/fixtures/native-snapshot.json");
        let manifest = include_str!("../../../tests/fixtures/native-workspace-manifest.json");
        let dir = Scratch::new();
        let folder = dir.0.join(".assembler");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join(MANIFEST_NAME), manifest).unwrap();
        let snapshot_path = folder.join("revision-0000000000000004.json");
        fs::write(&snapshot_path, raw).unwrap();

        let history = open_project_folder(&dir.0).unwrap();
        assert_eq!(history.skipped, 0);
        assert_eq!(history.entries.len(), 1);
        assert_eq!(history.entries[0].revision, 4);
        assert_eq!(history.latest_raw, raw);
        assert_eq!(validate(&history.latest_raw).unwrap().payload.brief.name, "Tienda vecinal");
        assert_eq!(serde_json::to_value(&history).unwrap(), serde_json::json!({
            "latestRaw": raw,
            "entries": [{"revision": 4, "savedAt": "2026-12-13T21:00:00.000Z"}],
            "skipped": 0
        }));
        assert_eq!(fs::read_to_string(folder.join(MANIFEST_NAME)).unwrap(), manifest);
        assert_eq!(fs::read_to_string(snapshot_path).unwrap(), raw);
        assert_eq!(fs::read_dir(folder).unwrap().count(), 2);
    }
    #[test]
    fn preserves_origin_in_snapshot_generated_by_typescript() {
        let raw = include_str!("../../../tests/fixtures/native-snapshot-origin.json");
        let dir = Scratch::new();
        let name = save_snapshot(&dir.0, raw).unwrap();
        let saved = read_snapshot(&dir.0.join(name)).unwrap();
        assert_eq!(saved, raw);
        let origin = validate(&saved).unwrap().payload.brief.requirements_origin.unwrap();
        assert_eq!(origin.name, "catálogo.md");
        assert!(matches!(validate(&raw.replace("catálogo.md", "../catálogo.md")), Err(WorkspaceError::Invalid)));
        assert!(matches!(validate(&raw.replace("catálogo.md", "otro.md")), Err(WorkspaceError::Integrity)));
    }
    #[test]
    fn marks_a_folder_once_and_does_not_copy_project_text() {
        let dir=Scratch::new();
        fs::write(dir.0.join("mis-archivos.txt"),"conservar").unwrap();
        let id=validate(&fixture()).unwrap().payload.source_id;
        assert!(prepare_project_folder(&dir.0,&id).unwrap());
        assert!(!prepare_project_folder(&dir.0,&id).unwrap());
        let path=dir.0.join(".assembler").join(MANIFEST_NAME);
        let original=fs::read_to_string(&path).unwrap();
        assert!(!original.contains("Tienda vecinal"));
        let other=format!("local-{}",Uuid::new_v4());
        assert!(matches!(prepare_project_folder(&dir.0,&other),Err(WorkspaceError::DifferentProject)));
        assert_eq!(fs::read_to_string(path).unwrap(),original);
        assert_eq!(fs::read_to_string(dir.0.join("mis-archivos.txt")).unwrap(),"conservar");
    }
    #[test]
    fn does_not_replace_an_invalid_workspace_manifest() {
        let dir=Scratch::new();
        // Seed a pre-existing malformed marker; the public API handles path normalization.
        let folder=dir.0.join(".assembler");
        fs::create_dir(&folder).unwrap();
        let path=folder.join(MANIFEST_NAME);
        fs::write(&path,"desconocido").unwrap();
        assert!(matches!(prepare_project_folder(&dir.0,"local-12345678-1234-1234-1234-123456789012"),Err(WorkspaceError::Invalid)));
        assert_eq!(fs::read_to_string(path).unwrap(),"desconocido");
        assert_eq!(fs::read_dir(folder).unwrap().count(),1);
    }
    fn variant(revision:u64, saved_at:&str, requirements:&str, other:bool) -> String {
        let mut env=validate(&fixture()).unwrap();
        env.payload.source_revision=revision;
        env.payload.saved_at=saved_at.into();
        env.payload.brief.requirements=requirements.into();
        if other { env.payload.source_id=format!("local-{}",Uuid::new_v4()); }
        env.sha256=format!("{:x}",Sha256::digest(serde_json::to_vec(&env.payload).unwrap()));
        serde_json::to_string(&env).unwrap()
    }
    #[test]
    fn opens_an_independent_copy_of_a_project_folder_using_verified_revision_order() {
        let source=Scratch::new();let target=Scratch::new();
        let id=validate(&fixture()).unwrap().payload.source_id;
        prepare_project_folder(&source.0,&id).unwrap();
        let older=variant(1,"2026-12-14T22:10:00.000Z","Antes",false);
        let latest=variant(3,"2026-12-14T21:10:00.000Z","Después",false);
        save_snapshot(&source.0,&older).unwrap();
        let checkpoint=save_snapshot(&source.0,&latest).unwrap();
        save_snapshot(&source.0,&latest).unwrap();
        save_snapshot(&source.0,&variant(8,"2026-12-14T23:00:00.000Z","Otro",true)).unwrap();
        let damaged=save_snapshot(&source.0,&variant(6,"2026-12-14T23:00:01.000Z","No cargar",false)).unwrap();
        fs::write(source.0.join(damaged),"corrupta").unwrap();
        fs::create_dir(target.0.join(".assembler")).unwrap();
        for entry in fs::read_dir(source.0.join(".assembler")).unwrap() {
            let entry=entry.unwrap();
            fs::copy(entry.path(),target.0.join(".assembler").join(entry.file_name())).unwrap();
        }
        let history=open_project_folder(&target.0).unwrap();
        assert_eq!(history.latest_raw,latest);
        assert_eq!(history.skipped,2);
        assert_eq!(history.entries.iter().map(|x|x.revision).collect::<Vec<_>>(),[1,3]);
        assert_eq!(fs::read_to_string(target.0.join(checkpoint)).unwrap(),latest);
    }
    #[test]
    fn refuses_missing_and_divergent_folder_history() {
        let dir=Scratch::new();
        let id=validate(&fixture()).unwrap().payload.source_id;
        assert!(matches!(open_project_folder(&dir.0),Err(WorkspaceError::Destination)));
        prepare_project_folder(&dir.0,&id).unwrap();
        assert!(matches!(open_project_folder(&dir.0),Err(WorkspaceError::NoCheckpoints)));
        save_snapshot(&dir.0,&variant(2,"2026-12-14T20:00:00.000Z","Una edición",false)).unwrap();
        save_snapshot(&dir.0,&variant(2,"2026-12-14T21:00:00.000Z","Otra edición",false)).unwrap();
        assert!(matches!(open_project_folder(&dir.0),Err(WorkspaceError::HistoryConflict)));
    }
    #[test]
    fn linked_checkpoint_is_idempotent_and_never_overwrites_a_revision() {
        let dir=Scratch::new();
        let id=validate(&fixture()).unwrap().payload.source_id;
        let a=variant(1,"2026-12-14T20:00:00.000Z","Primera",false);
        let b=variant(2,"2026-12-14T21:00:00.000Z","Segunda",false);
        assert!(save_linked_revision(&dir.0,&a).is_err());
        assert!(!dir.0.join(".assembler").exists());
        prepare_project_folder(&dir.0,&id).unwrap();
        assert!(save_linked_revision(&dir.0,&a).unwrap());
        assert!(!save_linked_revision(&dir.0,&variant(1,"2026-12-14T21:00:00.000Z","Primera",false)).unwrap());
        assert!(save_linked_revision(&dir.0,&b).unwrap());
        assert!(matches!(save_linked_revision(&dir.0,&a),Err(WorkspaceError::HistoryConflict)));
        assert!(matches!(save_linked_revision(&dir.0,&variant(2,"2026-12-14T22:00:00.000Z","Distinta",false)),Err(WorkspaceError::HistoryConflict)));
        let history=open_project_folder(&dir.0).unwrap();
        assert_eq!(history.latest_raw,b);
        assert_eq!(history.entries.len(),2);
        assert_eq!(fs::read_to_string(dir.0.join(".assembler/revision-0000000000000001.json")).unwrap(),a);
    }
    #[test]
    fn missing_marker_or_unverifiable_history_cannot_accept_an_automatic_write() {
        let dir=Scratch::new();
        let id=validate(&fixture()).unwrap().payload.source_id;
        prepare_project_folder(&dir.0,&id).unwrap();
        fs::write(dir.0.join(".assembler/revision-0000000000000001.json"),"corrupta").unwrap();
        assert!(matches!(save_linked_revision(&dir.0,&fixture()),Err(WorkspaceError::IncompleteHistory)));
        assert!(!dir.0.join(".assembler/revision-0000000000000002.json").exists());
        fs::remove_file(dir.0.join(".assembler").join(MANIFEST_NAME)).unwrap();
        assert!(save_linked_revision(&dir.0,&fixture()).is_err());
        assert!(!dir.0.join(".assembler").join(MANIFEST_NAME).exists());
    }
    #[test]
    fn folder_link_survives_reopening_and_unlink_preserves_checkpoints() {
        let data=Scratch::new();let folder=Scratch::new();
        let id=validate(&fixture()).unwrap().payload.source_id;
        let a=variant(1,"2026-12-14T20:00:00.000Z","Primera",false);
        let b=variant(2,"2026-12-14T21:00:00.000Z","Segunda",false);
        assert!(!folder_links::has_folder_link(&data.0,&id).unwrap());
        folder_links::activate(&data.0,&folder.0,&id,&a).unwrap();
        let reopened_store=data.0.to_path_buf();
        assert!(folder_links::has_folder_link(&reopened_store,&id).unwrap());
        assert_eq!(folder_links::save(&reopened_store,&id,&b).unwrap(),Some(true));
        folder_links::deactivate(&reopened_store,&id).unwrap();
        assert_eq!(folder_links::save(&reopened_store,&id,&b).unwrap(),None);
        assert_eq!(open_project_folder(&folder.0).unwrap().latest_raw,b);
    }
    #[test]
    fn missing_linked_folder_is_not_recreated_or_silently_changed() {
        let data=Scratch::new();let folder=Scratch::new();let moved=Scratch::new();
        let chosen=folder.0.join("Proyecto original");
        fs::create_dir(&chosen).unwrap();
        let id=validate(&fixture()).unwrap().payload.source_id;
        let raw=fixture();
        folder_links::activate(&data.0,&chosen,&id,&raw).unwrap();
        fs::rename(&chosen,moved.0.join("Proyecto movido")).unwrap();
        assert!(matches!(folder_links::save(&data.0,&id,&raw),Err(WorkspaceError::LinkedFolderUnavailable)));
        assert!(!chosen.exists());
        folder_links::activate(&data.0,&moved.0.join("Proyecto movido"),&id,&raw).unwrap();
        assert_eq!(folder_links::save(&data.0,&id,&raw).unwrap(),Some(false));
    }
    #[test]
    fn binding_rejects_checkpoint_for_different_identity_before_writing() {
        let data=Scratch::new();let folder=Scratch::new();
        let id=validate(&fixture()).unwrap().payload.source_id;
        let other=variant(1,"2026-12-14T20:00:00.000Z","Otro proyecto",true);
        assert!(matches!(folder_links::activate(&data.0,&folder.0,&id,&other),Err(WorkspaceError::Invalid)));
        assert!(!folder.0.join(".assembler").exists());
        assert_eq!(fs::read_dir(data.0.clone()).unwrap().count(),0);
    }
    #[test]
    fn saves_two_distinct_verified_copies() {
        let dir=Scratch::new(); let raw=fixture();
        let a=save_snapshot(&dir.0,&raw).unwrap();let b=save_snapshot(&dir.0,&raw).unwrap();
        assert_ne!(a,b);assert_eq!(read_snapshot(&dir.0.join(a)).unwrap(), raw);
        assert_eq!(fs::read_dir(dir.0.join(".assembler")).unwrap().count(),2);
    }
    #[test]
    fn rejects_invalid_data_before_touching_the_folder() {
        let dir=Scratch::new();
        assert!(matches!(save_snapshot(&dir.0,&fixture().replace("Catálogo","Distinto")),Err(WorkspaceError::Integrity)));
        assert!(!dir.0.join(".assembler").exists());
        assert!(matches!(save_snapshot(&dir.0,&"x".repeat(LIMIT_BYTES+1)),Err(WorkspaceError::TooLarge)));
    }
    #[test]
    fn refuses_existing_file_instead_of_workspace_subfolder() {
        let dir=Scratch::new(); let marker=dir.0.join(".assembler");fs::write(&marker,"no tocar").unwrap();
        assert!(save_snapshot(&dir.0,&fixture()).is_err());
        assert_eq!(fs::read_to_string(marker).unwrap(),"no tocar");
    }
    #[cfg(unix)]
    #[test]
    fn rejects_redirected_subfolder() {
        let dir=Scratch::new();let external=Scratch::new();
        std::os::unix::fs::symlink(&external.0,dir.0.join(".assembler")).unwrap();
        assert!(matches!(save_snapshot(&dir.0,&fixture()),Err(WorkspaceError::Destination)));
        assert_eq!(fs::read_dir(&external.0).unwrap().count(),0);
    }
}
