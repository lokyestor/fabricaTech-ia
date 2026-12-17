//! App-local folder choices. The frontend receives no path and cannot supply one.
use super::{canonical_child, check_manifest, checked_root, redirected, valid_project_id, validate, WorkspaceError, LIMIT_BYTES, MANIFEST_NAME};
use serde::{Deserialize, Serialize};
use std::{fs::{self, File, OpenOptions}, io::{Read, Write}, path::{Path, PathBuf}};
use uuid::Uuid;

const STORE_DIR: &str = "folder-links-v1";
const MAX_RECORD: usize = 32 * 1024;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct FolderLink {
    schema: u8,
    project_id: String,
    root: PathBuf,
}

fn store_dir(data: &Path, create: bool) -> Result<Option<PathBuf>, WorkspaceError> {
    store_dir_named(data, create, STORE_DIR)
}

fn store_dir_named(data: &Path, create: bool, name: &str) -> Result<Option<PathBuf>, WorkspaceError> {
    if create { fs::create_dir_all(data)?; }
    let root=match checked_root(data) {
        Ok(root)=>root,
        Err(_) if !create && matches!(fs::symlink_metadata(data), Err(e) if e.kind()==std::io::ErrorKind::NotFound)=>return Ok(None),
        Err(e)=>return Err(e),
    };
    let store=root.join(name);
    if create {
        match fs::create_dir(&store) {
            Ok(())=>{},
            Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{},
            Err(e)=>return Err(e.into()),
        }
    }
    let meta=match fs::symlink_metadata(&store) {
        Ok(meta)=>meta,
        Err(e) if e.kind()==std::io::ErrorKind::NotFound&&!create=>return Ok(None),
        Err(e)=>return Err(e.into()),
    };
    if redirected(&meta)||!meta.is_dir()||fs::canonicalize(&store)?.parent()!=Some(root.as_path()){
        return Err(WorkspaceError::Destination);
    }
    Ok(Some(store))
}

fn link_path(store:&Path, id:&str)->PathBuf {
    store.join(format!("{id}.json"))
}

fn read_link(path:&Path, id:&str)->Result<Option<FolderLink>,WorkspaceError>{
    let meta=match fs::symlink_metadata(path){
        Ok(meta)=>meta,
        Err(e) if e.kind()==std::io::ErrorKind::NotFound=>return Ok(None),
        Err(e)=>return Err(e.into()),
    };
    if redirected(&meta)||!meta.is_file()||meta.len()>MAX_RECORD as u64{return Err(WorkspaceError::Invalid);}
    let mut bytes=Vec::new();
    File::open(path)?.take((MAX_RECORD+1) as u64).read_to_end(&mut bytes)?;
    if bytes.len()>MAX_RECORD{return Err(WorkspaceError::Invalid);}
    let link:FolderLink=serde_json::from_slice(&bytes).map_err(|_|WorkspaceError::Invalid)?;
    if link.schema!=1||link.project_id!=id||!link.root.is_absolute(){return Err(WorkspaceError::Invalid);}
    Ok(Some(link))
}

fn load_link(data:&Path, id:&str)->Result<Option<FolderLink>,WorkspaceError>{
    if !valid_project_id(id){return Err(WorkspaceError::Invalid);}
    let Some(store)=store_dir(data,false)? else{return Ok(None);};
    read_link(&link_path(&store,id),id)
}

pub fn has_folder_link(data:&Path, id:&str)->Result<bool,WorkspaceError>{
    Ok(load_link(data,id)?.is_some())
}

/// Inspect a new definition link without creating files or recording a choice.
pub fn inspect_definition_destination(data: &Path, selected_root: &Path, id: &str) -> Result<PathBuf, WorkspaceError> {
    if !valid_project_id(id) { return Err(WorkspaceError::Invalid); }
    let root = checked_workspace_parent(data, selected_root)?;
    if let Some(folder) = definition_subfolder(&root)? {
        let marker = folder.join(MANIFEST_NAME);
        match fs::symlink_metadata(&marker) {
            Ok(_) => check_manifest(&marker, id)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Before claiming an unmarked directory, verify each existing
                // entry. Old manual snapshots are reusable only by their owner.
                for (i, entry) in fs::read_dir(&folder)?.enumerate() {
                    if i >= super::MAX_HISTORY_SNAPSHOTS { return Err(WorkspaceError::HistoryLimit); }
                    let entry = entry?;
                    if !entry.file_name().to_str().is_some_and(super::checkpoint_name) {
                        return Err(WorkspaceError::Destination);
                    }
                    let (_, existing) = super::read_verified_snapshot(&entry.path())?;
                    if existing.payload.source_id != id { return Err(WorkspaceError::DifferentProject); }
                }
            }
            Err(e) => return Err(e.into()),
        }
    }
    Ok(root)
}

fn definition_subfolder(root: &Path) -> Result<Option<PathBuf>, WorkspaceError> {
    match fs::symlink_metadata(root.join(".assembler")) {
        Ok(_) => canonical_child(root).map(Some),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn definition_destination_free_mib(root: &Path) -> Result<u64, WorkspaceError> {
    let folder = definition_subfolder(root)?;
    check_bootstrap_capacity(folder.as_deref().unwrap_or(root), super::disk_space::available_bytes).map(|n| n / MIB)
}

/// Read-only validation for the manual save flow. The backup's own verified
/// identity is authoritative; the frontend does not supply a second identity.
pub fn inspect_snapshot_destination(data: &Path, selected: &Path, raw: &str) -> Result<PathBuf, WorkspaceError> {
    let copy = validate(raw)?;
    inspect_definition_destination(data, selected, &copy.payload.source_id)
}

fn verify_definition_storage(
    data: &Path, selected: &Path, id: &str, expected: &Path,
    measure: impl FnOnce(&Path) -> Result<u64, WorkspaceError>,
) -> Result<(), WorkspaceError> {
    if inspect_definition_destination(data, selected, id)? != expected {
        return Err(WorkspaceError::Destination);
    }
    let folder = definition_subfolder(expected)?;
    let probe = folder.as_deref().unwrap_or(expected);
    check_bootstrap_capacity(probe, measure)?;
    super::git_seed::check_publication_storage(probe)?;
    if inspect_definition_destination(data, selected, id)? != expected {
        return Err(WorkspaceError::Destination);
    }
    Ok(())
}

pub fn save_manual_snapshot(data: &Path, selected: &Path, expected: &Path, raw: &str) -> Result<String, WorkspaceError> {
    let copy = validate(raw)?;
    verify_definition_storage(data, selected, &copy.payload.source_id, expected, super::disk_space::available_bytes)?;
    // A portable manual backup neither sets the automatic link nor introduces a marker.
    super::save_snapshot(expected, raw)
}

pub fn identify_definition_folder(data: &Path, selected: &Path, expected: &Path, id: &str) -> Result<bool, WorkspaceError> {
    verify_definition_storage(data, selected, id, expected, super::disk_space::available_bytes)?;
    super::prepare_project_folder(expected, id)
}

// The caller must get selected_root from the user through the native chooser.
pub fn activate(data:&Path, selected_root:&Path, id:&str, raw:&str)->Result<(),WorkspaceError>{
    activate_with_capacity(data, selected_root, id, raw, super::disk_space::available_bytes)
}

fn activate_with_capacity(
    data: &Path, selected_root: &Path, id: &str, raw: &str,
    measure: impl FnOnce(&Path) -> Result<u64, WorkspaceError>,
) -> Result<(), WorkspaceError> {
    if !valid_project_id(id)||raw.len()>LIMIT_BYTES||validate(raw)?.payload.source_id!=id{return Err(WorkspaceError::Invalid);}
    let root = inspect_definition_destination(data, selected_root, id)?;
    verify_definition_storage(data, selected_root, id, &root, measure)?;
    let store=store_dir(data,true)?.ok_or(WorkspaceError::Destination)?;
    let path=link_path(&store,id);
    // Never replace an unexpected or redirected record.
    read_link(&path,id)?;
    let record=serde_json::to_vec(&FolderLink{schema:1,project_id:id.into(),root:root.clone()}).map_err(|_|WorkspaceError::Invalid)?;
    if record.len()>MAX_RECORD{return Err(WorkspaceError::Invalid);}
    super::prepare_project_folder(&root,id)?;
    super::save_linked_revision(&root,raw)?;
    let temp=store.join(format!(".pending-link-{}",Uuid::new_v4()));
    let result=(||->Result<(),WorkspaceError>{
        let mut file=OpenOptions::new().create_new(true).write(true).open(&temp)?;
        file.write_all(&record)?;
        file.sync_all()?;
        drop(file);
        if store_dir(data,false)?.as_deref()!=Some(store.as_path()){return Err(WorkspaceError::Destination);}
        read_link(&path,id)?;
        fs::rename(&temp,&path)?;
        Ok(())
    })();
    let _=fs::remove_file(temp);
    result
}

pub fn deactivate(data:&Path, id:&str)->Result<(),WorkspaceError>{
    if !valid_project_id(id){return Err(WorkspaceError::Invalid);}
    let Some(store)=store_dir(data,false)? else{return Ok(());};
    let path=link_path(&store,id);
    // Delete only the per-project config record, never a folder or backup.
    if read_link(&path,id)?.is_some(){fs::remove_file(path)?;}
    Ok(())
}

pub fn save(data:&Path, id:&str, raw:&str)->Result<Option<bool>,WorkspaceError>{
    let Some(link)=load_link(data,id)? else{return Ok(None);};
    if validate(raw)?.payload.source_id!=id{return Err(WorkspaceError::Invalid);}
    let root=checked_root(&link.root).map_err(|_| WorkspaceError::LinkedFolderUnavailable)?;
    if root!=link.root{return Err(WorkspaceError::LinkedFolderUnavailable);}
    let folder=canonical_child(&root).map_err(|_| WorkspaceError::LinkedFolderUnavailable)?;
    check_manifest(&folder.join(MANIFEST_NAME),id).map_err(|_| WorkspaceError::LinkedFolderUnavailable)?;
    super::save_linked_revision(&root,raw).map(Some)
}

/// Resolve a catalog destination only from the app-local project link.
pub fn linked_catalog_root(data: &Path, id: &str) -> Result<Option<PathBuf>, WorkspaceError> {
    let Some(link) = load_link(data, id)? else { return Ok(None); };
    let root = local_root(&link.root).map_err(|_| WorkspaceError::LinkedFolderUnavailable)?;
    if root != link.root { return Err(WorkspaceError::LinkedFolderUnavailable); }
    let folder = canonical_child(&root).map_err(|_| WorkspaceError::LinkedFolderUnavailable)?;
    check_manifest(&folder.join(MANIFEST_NAME), id).map_err(|_| WorkspaceError::LinkedFolderUnavailable)?;
    Ok(Some(root))
}

pub use crate::definition_clone::{CatalogCopyApproval, DefinitionCloneApproval, DefinitionClonePlan, DefinitionCopyComparison, DefinitionRelinkApproval, StagedDefinitionClone};

/// Preview only. Source is the current verified definition link, and the
/// destination must come from the native chooser. No file is copied or linked.
pub fn plan_linked_definition_clone(data: &Path, id: &str, selected: &Path) -> Result<DefinitionClonePlan, WorkspaceError> {
    super::definition_clone::preview(data, id, selected, super::disk_space::available_bytes)
}

/// Capture the canonical paths and verified native selection before confirmation.
pub fn inspect_definition_clone_approval(
    data: &Path, id: &str, selected: &Path, expected_sha256: &str,
) -> Result<DefinitionCloneApproval, WorkspaceError> {
    super::definition_clone::inspect_for_approval(data, id, selected, expected_sha256)
}

/// Revalidate the same paths and inventory after confirmation, stage and publish.
pub fn save_approved_definition_clone(
    data: &Path, selected: &Path, approval: DefinitionCloneApproval,
) -> Result<DefinitionClonePlan, WorkspaceError> {
    super::definition_clone::save_after_approval(data, selected, approval)
}

/// Prepare a temporary, verified copy from an already approved inventory.
pub fn stage_linked_definition_clone(
    data: &Path, id: &str, destination: &Path, expected_sha256: &str,
) -> Result<StagedDefinitionClone, WorkspaceError> {
    super::definition_clone::stage(data, id, destination, expected_sha256)
}

/// Commit only an already verified stage. Does not change the active link.
pub fn publish_staged_definition_clone(
    data: &Path, staged: StagedDefinitionClone,
) -> Result<DefinitionClonePlan, WorkspaceError> {
    super::definition_clone::publish(data, staged)
}

/// Check a saved copy against the linked project without changing either folder.
pub fn compare_saved_definition_copy(
    data: &Path, id: &str, selected: &Path,
) -> Result<DefinitionCopyComparison, WorkspaceError> {
    super::definition_clone::compare_saved(data, id, selected)
}

/// Prepare the native confirmation without modifying the link or folders.
pub fn inspect_definition_relink(
    data: &Path, id: &str, selected: &Path,
) -> Result<DefinitionRelinkApproval, WorkspaceError> {
    let store = store_dir(data, false)?.ok_or(WorkspaceError::LinkedFolderUnavailable)?;
    super::definition_clone::inspect_relink(data, &store, id, selected)
}

/// Read-only space report used in the confirmation dialog. It reports free
/// space for local definition saves, not a reservation or stack estimate.
pub fn definition_relink_space_mib(approved: &DefinitionRelinkApproval) -> Result<u64, WorkspaceError> {
    let folder = canonical_child(approved.destination())?;
    check_bootstrap_capacity(&folder, super::disk_space::available_bytes).map(|n| n / MIB)
}

/// Call only after native confirmation of both canonical paths. The caller
/// must serialize link changes and automatic saves across its app windows.
/// The destination is tested with a disposable write; only the profile link is replaced.
pub fn apply_definition_relink(
    data: &Path, selected: &Path, approved: DefinitionRelinkApproval,
) -> Result<(), WorkspaceError> {
    apply_relink_with(data, selected, approved, || {})
}

fn apply_relink_with(
    data: &Path, selected: &Path, approved: DefinitionRelinkApproval, before_publish: impl FnOnce(),
) -> Result<(), WorkspaceError> {
    apply_relink_with_storage(data, selected, approved, before_publish,
        super::disk_space::available_bytes, super::definition_clone::probe_relink_storage)
}

fn apply_relink_with_storage(
    data: &Path, selected: &Path, approved: DefinitionRelinkApproval,
    before_publish: impl FnOnce(),
    measure: impl Fn(&Path) -> Result<u64, WorkspaceError>,
    probe: impl FnOnce(&Path) -> Result<(), WorkspaceError>,
) -> Result<(), WorkspaceError> {
    let (id, approved_store) = super::definition_clone::approved_project_and_store(&approved);
    let store = store_dir(data, false)?.ok_or(WorkspaceError::LinkedFolderUnavailable)?;
    if store != approved_store || inspect_definition_relink(data, id, selected)? != approved {
        return Err(WorkspaceError::RelinkApprovalExpired);
    }
    let folder = canonical_child(approved.destination())?;
    check_bootstrap_capacity(&folder, &measure)?;
    probe(&folder).map_err(|_| WorkspaceError::RelinkStorage)?;
    let record = serde_json::to_vec(&FolderLink {
        schema: 1, project_id: id.into(), root: approved.destination().into(),
    }).map_err(|_| WorkspaceError::Invalid)?;
    if record.len() > MAX_RECORD { return Err(WorkspaceError::Invalid); }
    let temp = store.join(format!(".pending-relink-{}", Uuid::new_v4()));
    let mut file = OpenOptions::new().create_new(true).write(true).open(&temp)?;
    let result = (|| {
        file.write_all(&record)?;
        file.sync_all()?;
        drop(file);
        before_publish();
        if inspect_definition_relink(data, id, selected)? != approved
            || store_dir(data, false)?.as_deref() != Some(&store)
        {
            return Err(WorkspaceError::RelinkApprovalExpired);
        }
        if canonical_child(approved.destination())? != folder {
            return Err(WorkspaceError::RelinkApprovalExpired);
        }
        check_bootstrap_capacity(&folder, &measure)?;
        let path = link_path(&store, id);
        if read_link(&path, id)?.as_ref().map(|link| link.root.as_path()) != Some(approved.source()) {
            return Err(WorkspaceError::RelinkApprovalExpired);
        }
        fs::rename(&temp, &path)?;
        Ok(())
    })();
    let _ = fs::remove_file(temp);
    result
}

/// Preflight only; show the canonical source, destination and backup count for approval.
pub fn inspect_linked_catalog_copy(data: &Path, id: &str, selected: &Path) -> Result<CatalogCopyApproval, WorkspaceError> {
    super::definition_clone::inspect_catalog_copy(data, id, selected)
}

/// Copy an approved set to a new destination catalog directory, without relinking.
pub fn save_approved_catalog_copy(data: &Path, selected: &Path, approval: CatalogCopyApproval) -> Result<usize, WorkspaceError> {
    super::definition_clone::copy_approved_catalog(data, selected, approval)
}

const WORKTREE_STORE: &str = "code-folders-v1";
const CODE_MARKER: &str = "fabricatech-code-folder.json";

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all="camelCase")]
struct CodeMarker {
    kind: String,
    schema: u8,
    project_id: String,
}
fn load_code_link(data:&Path,id:&str)->Result<Option<FolderLink>,WorkspaceError>{
    if !valid_project_id(id){return Err(WorkspaceError::Invalid);}
    let Some(store)=store_dir_named(data,false,WORKTREE_STORE)? else{return Ok(None);};
    read_link(&link_path(&store,id),id)
}
fn local_root(path:&Path)->Result<PathBuf,WorkspaceError>{
    let meta=fs::symlink_metadata(path)?;
    if redirected(&meta)||!meta.is_dir(){return Err(WorkspaceError::Destination);}
    let root=checked_root(path)?;
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        match root.components().next() {
            Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_) | Prefix::VerbatimDisk(_))=>{},
            _=>return Err(WorkspaceError::Destination),
        }
    }
    Ok(root)
}
fn worktree_name(id:&str)->String{format!("fabricatech-{id}")}
fn check_code_root(root:&Path,id:&str)->Result<(),WorkspaceError>{
    if root.file_name().and_then(|n|n.to_str()).is_none_or(|n|n!=worktree_name(id))
        || local_root(root)?!=root {return Err(WorkspaceError::Destination);}
    let source=root.join("codigo");
    if local_root(&source)?.parent()!=Some(root){return Err(WorkspaceError::Destination);}
    let marker=root.join(CODE_MARKER);
    let meta=fs::symlink_metadata(&marker)?;
    if redirected(&meta)||!meta.is_file()||meta.len()>4096{return Err(WorkspaceError::Destination);}
    let mut bytes=Vec::new();
    File::open(marker)?.take(4097).read_to_end(&mut bytes)?;
    if bytes.len()>4096{return Err(WorkspaceError::Invalid);}
    let value:CodeMarker=serde_json::from_slice(&bytes).map_err(|_|WorkspaceError::Invalid)?;
    if value.kind!="fabricatech.code-folder"||value.schema!=1||value.project_id!=id{return Err(WorkspaceError::DifferentProject);}
    Ok(())
}
pub fn has_code_folder(data:&Path,id:&str)->Result<bool,WorkspaceError>{
    let Some(link)=load_code_link(data,id)? else{return Ok(false);};
    check_code_root(&link.root,id).map_err(|_|WorkspaceError::WorktreeUnavailable)?;
    Ok(true)
}

fn checked_code_source(data: &Path, id: &str) -> Result<PathBuf, WorkspaceError> {
    let link = load_code_link(data, id)?.ok_or(WorkspaceError::WorktreeUnavailable)?;
    check_code_root(&link.root, id).map_err(|_| WorkspaceError::WorktreeUnavailable)?;
    local_root(&link.root.join("codigo")).map_err(|_| WorkspaceError::WorktreeUnavailable)
}

/// Fixed offline reference operations; never accept a path or source from the frontend.
pub fn seed_code_checkpoint(data: &Path, id: &str) -> Result<String, WorkspaceError> {
    super::git_seed::seed(&|| checked_code_source(data, id), id)
}

pub fn inspect_code_checkpoint(data: &Path, id: &str) -> Result<Option<String>, WorkspaceError> {
    super::git_seed::inspect(&|| checked_code_source(data, id))
}

pub fn recover_code_checkpoint(data: &Path, id: &str) -> Result<(), WorkspaceError> {
    super::git_seed::recover(&|| checked_code_source(data, id))
}

pub use super::git_seed::history::Version as WebVersion;

pub fn list_web_versions(data: &Path, id: &str) -> Result<Vec<WebVersion>, WorkspaceError> {
    super::git_seed::history::list(&|| checked_code_source(data,id),id)
}

pub fn save_web_version(data: &Path, id: &str, revision: u64, snapshot: &str, lines: &[usize]) -> Result<WebVersion, WorkspaceError> {
    let artifact = super::web_revision::from_confirmed_snapshot(id,revision,snapshot,lines)?;
    super::git_seed::history::append(&|| checked_code_source(data,id),&artifact)
}

pub fn recover_web_version(data: &Path, id: &str, revision: u64, commit: &str) -> Result<String, WorkspaceError> {
    super::git_seed::history::recover(&|| checked_code_source(data,id),id,revision,commit)
}

/// Resolve a native folder selection without creating anything. The canonical
/// destination is used inside the native confirmation, not sent back to the webview.
pub fn inspect_code_destination(data: &Path, selected_parent: &Path, id: &str) -> Result<PathBuf, WorkspaceError> {
    if !valid_project_id(id) { return Err(WorkspaceError::Invalid); }
    let parent = checked_workspace_parent(data, selected_parent)?;
    let root = parent.join(worktree_name(id));
    if let Some(link) = load_code_link(data, id)? {
        if link.root != root { return Err(WorkspaceError::DifferentProject); }
        check_code_root(&root, id).map_err(|_| WorkspaceError::WorktreeUnavailable)?;
    } else {
        match fs::symlink_metadata(&root) {
            Ok(_) => check_code_root(&root, id).map_err(|_| WorkspaceError::CheckpointConflict)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(root)
}

pub(super) fn checked_workspace_parent(data: &Path, selected: &Path) -> Result<PathBuf, WorkspaceError> {
    let parent = local_root(selected)?;
    if parent.parent().is_none()
        || parent.ancestors().any(|p| p.file_name().and_then(|n|n.to_str()).is_some_and(|n| n.starts_with("fabricatech-local-")))
        || checked_root(data).is_ok_and(|profile| parent.starts_with(profile))
        || protected_code_parent(&parent)
    {
        return Err(WorkspaceError::Destination);
    }
    Ok(parent)
}

#[cfg(windows)]
fn protected_code_parent(parent: &Path) -> bool {
    use std::path::Component;
    let first = parent.components().find_map(|part| match part {
        Component::Normal(name) => name.to_str(),
        _ => None,
    });
    first.is_some_and(|name| ["Windows", "Program Files", "Program Files (x86)", "ProgramData",
        "System Volume Information", "$Recycle.Bin"].iter().any(|reserved| name.eq_ignore_ascii_case(reserved)))
        || ["SystemRoot", "ProgramFiles", "ProgramFiles(x86)", "ProgramData"].iter()
            .filter_map(std::env::var_os)
            .filter_map(|path| fs::canonicalize(path).ok())
            .any(|reserved| parent.starts_with(reserved))
}

#[cfg(not(windows))]
fn protected_code_parent(parent: &Path) -> bool {
    ["/bin", "/sbin", "/etc", "/dev", "/proc", "/sys", "/usr", "/boot", "/System", "/Library"]
        .iter().any(|path| parent.starts_with(path))
}

pub const WORKSPACE_BOOTSTRAP_MIN_MIB: u64 = 1;
const MIB: u64 = 1024 * 1024;

fn check_bootstrap_capacity(parent: &Path, measure: impl FnOnce(&Path) -> Result<u64, WorkspaceError>) -> Result<u64, WorkspaceError> {
    let available = measure(parent)?;
    if available < WORKSPACE_BOOTSTRAP_MIN_MIB * MIB {
        return Err(WorkspaceError::InsufficientCapacity);
    }
    Ok(available)
}

/// Called only with a destination from inspect_code_destination. Reports the
/// observed free space, not a reservation or an estimate for a specific stack.
pub fn code_destination_free_mib(destination: &Path) -> Result<u64, WorkspaceError> {
    let parent = destination.parent().ok_or(WorkspaceError::Destination)?;
    check_bootstrap_capacity(parent, super::disk_space::available_bytes).map(|n| n / MIB)
}

// selected_parent must come from the native chooser after explicit approval.
pub fn create_code_folder(data:&Path,selected_parent:&Path,id:&str)->Result<(),WorkspaceError>{
    create_code_folder_with_capacity(data, selected_parent, id, super::disk_space::available_bytes)
}

fn create_code_folder_with_capacity(
    data: &Path,
    selected_parent: &Path,
    id: &str,
    measure: impl FnOnce(&Path) -> Result<u64, WorkspaceError>,
) -> Result<(), WorkspaceError> {
    let root = inspect_code_destination(data, selected_parent, id)?;
    let parent = root.parent().ok_or(WorkspaceError::Destination)?.to_path_buf();
    if load_code_link(data,id)?.is_some(){ return Ok(()); }
    check_bootstrap_capacity(&parent, measure)?;
    // Probe the selected volume before creating the project directory or recording a link.
    super::git_seed::check_publication_storage(&parent)?;
    let store=store_dir_named(data,true,WORKTREE_STORE)?.ok_or(WorkspaceError::Destination)?;
    let record=serde_json::to_vec(&FolderLink{schema:1,project_id:id.into(),root:root.clone()}).map_err(|_|WorkspaceError::Invalid)?;
    if record.len()>MAX_RECORD{return Err(WorkspaceError::Invalid);}
    // Validate writability without ever opening an existing record for writing.
    let temp=store.join(format!(".pending-code-link-{}",Uuid::new_v4()));
    let mut file=OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let result=(||->Result<(),WorkspaceError>{
        file.write_all(&record)?;
        file.sync_all()?;
        drop(file);
        if local_root(selected_parent)?!=parent{return Err(WorkspaceError::Destination);}
        match fs::create_dir(&root){
            Ok(())=>{
                if local_root(&root)?.parent()!=Some(parent.as_path()){return Err(WorkspaceError::Destination);}
                fs::create_dir(root.join("codigo"))?;
                let marker=CodeMarker{kind:"fabricatech.code-folder".into(),schema:1,project_id:id.into()};
                let bytes=serde_json::to_vec(&marker).map_err(|_|WorkspaceError::Invalid)?;
                let mut out=OpenOptions::new().write(true).create_new(true).open(root.join(CODE_MARKER))?;
                out.write_all(&bytes)?;
                out.sync_all()?;
            }
            Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists=>{
                // Reattach only previously initialized content; never create files in an existing directory.
                check_code_root(&root,id)?;
            }
            Err(e)=>return Err(e.into()),
        }
        check_code_root(&root,id)?;
        if store_dir_named(data,false,WORKTREE_STORE)?.as_deref()!=Some(store.as_path()){return Err(WorkspaceError::Destination);}
        let link=link_path(&store,id);
        match fs::hard_link(&temp,&link){
            Ok(())=>Ok(()),
            Err(e) if e.kind()==std::io::ErrorKind::AlreadyExists&&read_link(&link,id)?.is_some_and(|row|row.root==root)=>Ok(()),
            Err(e)=>Err(e.into()),
        }
    })();
    let _=fs::remove_file(temp);
    result
}

#[cfg(test)]
mod code_tests {
    use super::*;
    const A:&str="local-12345678-1234-1234-1234-123456789012";
    const B:&str="local-12345678-1234-1234-1234-123456789013";

    struct Scratch(PathBuf);
    impl Scratch {
        fn new()->Self{
            let root=std::env::temp_dir().join(format!("ft-worktree-{}",Uuid::new_v4()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
    }
    impl Drop for Scratch {fn drop(&mut self){let _=fs::remove_dir_all(&self.0);}}

    const RELOCATE_RAW: &str = include_str!("../../../tests/fixtures/native-snapshot.json");

    fn copy_definitions(data: &Path, target: &Path) {
        fs::create_dir(target).unwrap();
        let plan = plan_linked_definition_clone(data, A, target).unwrap();
        let staged = stage_linked_definition_clone(data, A, target, &plan.inventory_sha256).unwrap();
        publish_staged_definition_clone(data, staged).unwrap();
    }

    #[test]
    fn relink_preserves_both_folders_and_routes_new_revisions_to_verified_copy() {
        let dir = Scratch::new();
        let data = dir.0.join("profile");
        let original = dir.0.join("original");
        let copy = dir.0.join("copy");
        fs::create_dir(&original).unwrap();
        activate(&data, &original, A, RELOCATE_RAW).unwrap();
        create_code_folder(&data, &dir.0, A).unwrap();
        let code_root = checked_code_source(&data, A).unwrap();
        copy_definitions(&data, &copy);
        let catalog = include_str!("../../../tests/fixtures/catalog-mirror-1.json");
        crate::catalog_mirror::save_catalog_mirror(&original, A, catalog).unwrap();
        assert!(matches!(inspect_definition_relink(&data, A, &copy), Err(WorkspaceError::RelinkCatalogMismatch)));
        crate::catalog_mirror::save_catalog_mirror(&copy, A, catalog).unwrap();
        let approved = inspect_definition_relink(&data, A, &copy).unwrap();
        assert_eq!(approved.source(), fs::canonicalize(&original).unwrap());
        assert_eq!(approved.destination(), fs::canonicalize(&copy).unwrap());
        assert_eq!(approved.latest_revision(), 4);
        assert_eq!(approved.catalog_backup_count(), 1);
        assert_eq!(linked_catalog_root(&data, A).unwrap().as_deref(), Some(approved.source()));
        let before = |p: &Path| {
            let folder = p.join(".assembler");
            ["revision-0000000000000004.json", MANIFEST_NAME, "respaldos-catalogo/historial-01.json"]
                .map(|name| fs::read(folder.join(name)).unwrap())
        };
        let original_bytes = before(&original);
        let copy_bytes = before(&copy);
        apply_definition_relink(&data, &copy, approved).unwrap();
        assert_eq!(linked_catalog_root(&data, A).unwrap(), Some(fs::canonicalize(&copy).unwrap()));
        assert_eq!(before(&original), original_bytes);
        assert_eq!(before(&copy), copy_bytes);
        assert_eq!(checked_code_source(&data, A).unwrap(), code_root);
        let next = web_snapshot(A, 5, "Edición guardada después del cambio");
        assert_eq!(save(&data, A, &next).unwrap(), Some(true));
        assert!(!original.join(".assembler/revision-0000000000000005.json").exists());
        assert_eq!(crate::open_project_folder(&copy).unwrap().latest_raw, next);
        assert_eq!(crate::open_project_folder(&original).unwrap().latest_raw, RELOCATE_RAW);
        assert_eq!(fs::read_dir(store_dir(&data, false).unwrap().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn relink_blocks_when_space_or_write_permission_fails_and_preserves_the_link() {
        let dir = Scratch::new();
        let data = dir.0.join("profile");
        let original = dir.0.join("original");
        let copy = dir.0.join("copy");
        fs::create_dir(&original).unwrap();
        activate(&data, &original, A, RELOCATE_RAW).unwrap();
        copy_definitions(&data, &copy);
        let store = store_dir(&data, false).unwrap().unwrap();
        let old_record = fs::read(link_path(&store, A)).unwrap();
        let confirm = || inspect_definition_relink(&data, A, &copy).unwrap();
        let enough = |_: &Path| Ok(2 * MIB);
        let too_little = |_: &Path| Ok(MIB - 1);
        let deny = |_: &Path| Err(WorkspaceError::CheckpointStorage);
        let expected_folder = fs::canonicalize(copy.join(".assembler")).unwrap();
        assert!(matches!(apply_relink_with_storage(&data, &copy, confirm(), || {},
            too_little, |_| panic!("no debe probar escritura sin espacio")), Err(WorkspaceError::InsufficientCapacity)));
        assert!(matches!(apply_relink_with_storage(&data, &copy, confirm(), || {},
            enough, deny), Err(WorkspaceError::RelinkStorage)));
        let calls = std::cell::Cell::new(0);
        assert!(matches!(apply_relink_with_storage(&data, &copy, confirm(), || {},
            |path| {
                assert_eq!(path, expected_folder);
                let count = calls.replace(calls.get()+1);
                if count == 0 { enough(path) } else { too_little(path) }
            }, super::super::definition_clone::probe_relink_storage), Err(WorkspaceError::InsufficientCapacity)));
        assert_eq!(calls.get(), 2);
        assert_eq!(fs::read(link_path(&store, A)).unwrap(), old_record);
        assert_eq!(fs::read_dir(&store).unwrap().count(), 1);
        assert_eq!(fs::read_dir(expected_folder).unwrap().count(), 2);
        assert_eq!(crate::open_project_folder(&copy).unwrap().latest_raw, RELOCATE_RAW);
    }

    // Runs only in the Windows CI job on an isolated fictional NTFS fixture.
    // No production ACL tooling: the actual application only probes its destination.
    #[cfg(windows)]
    #[test]
    #[ignore = "requiere cambiar los permisos de una carpeta temporal NTFS"]
    fn windows_relink_rejects_readonly_destination() {
        use std::process::{Command, Output};

        let dir = Scratch::new();
        let data = dir.0.join("profile");
        let original = dir.0.join("original");
        let copy = dir.0.join("copy");
        fs::create_dir(&original).unwrap();
        activate(&data, &original, A, RELOCATE_RAW).unwrap();
        copy_definitions(&data, &copy);

        let store = store_dir(&data, false).unwrap().unwrap();
        let link = link_path(&store, A);
        let original_record = fs::read(&link).unwrap();
        let approved = inspect_definition_relink(&data, A, &copy).unwrap();
        let folder = copy.join(".assembler");
        let control = folder.join(".permission-test-control");
        // Check that the test starts with write access, not an invalid path.
        fs::create_dir(&control).unwrap();
        fs::remove_dir(&control).unwrap();

        let icacls = PathBuf::from(std::env::var_os("SystemRoot").expect("falta SystemRoot"))
            .join("System32").join("icacls.exe");
        let run = |option: &str, rule: &str| -> Output {
            Command::new(&icacls).arg(&folder).arg(option).arg(rule).output().unwrap()
        };
        // WD denies adding files, AD denies adding directories. No inheritance
        // flags: the temporary folder's children and all other folders are untouched.
        let deny = run("/deny", "*S-1-1-0:(WD,AD)");
        assert!(deny.status.success(), "icacls /deny: {} {}", String::from_utf8_lossy(&deny.stdout), String::from_utf8_lossy(&deny.stderr));
        let blocked = fs::create_dir(&control);
        if blocked.is_ok() { let _ = fs::remove_dir(&control); }
        let relink_result = apply_definition_relink(&data, &copy, approved);
        let after_attempt = fs::read(&link);

        // Remove the test rule before making assertions or dropping the fixture.
        let restore = run("/remove:d", "*S-1-1-0");
        assert!(restore.status.success(), "icacls /remove:d: {} {}", String::from_utf8_lossy(&restore.stdout), String::from_utf8_lossy(&restore.stderr));
        assert_eq!(blocked.unwrap_err().kind(), std::io::ErrorKind::PermissionDenied);
        assert!(matches!(relink_result, Err(WorkspaceError::RelinkStorage)));
        assert_eq!(after_attempt.unwrap(), original_record);
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);

        let approved = inspect_definition_relink(&data, A, &copy).unwrap();
        apply_definition_relink(&data, &copy, approved).unwrap();
        assert_eq!(linked_catalog_root(&data, A).unwrap(), Some(fs::canonicalize(&copy).unwrap()));
        assert_eq!(crate::open_project_folder(&original).unwrap().latest_raw, RELOCATE_RAW);
        assert_eq!(crate::open_project_folder(&copy).unwrap().latest_raw, RELOCATE_RAW);
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);
    }

    #[test]
    fn relink_rejects_another_copy_and_even_identical_later_changes_after_confirmation() {
        let dir = Scratch::new();
        let data = dir.0.join("profile");
        let original = dir.0.join("original");
        let copy = dir.0.join("copy");
        let wrong = dir.0.join("equivalent-copy");
        fs::create_dir(&original).unwrap();
        activate(&data, &original, A, RELOCATE_RAW).unwrap();
        copy_definitions(&data, &copy);
        copy_definitions(&data, &wrong);
        let store = store_dir(&data, false).unwrap().unwrap();
        let before = fs::read(link_path(&store, A)).unwrap();
        let prepared = inspect_definition_relink(&data, A, &copy).unwrap();
        assert!(matches!(apply_definition_relink(&data, &wrong, prepared), Err(WorkspaceError::RelinkApprovalExpired)));
        assert_eq!(fs::read(link_path(&store, A)).unwrap(), before);

        let prepared = inspect_definition_relink(&data, A, &copy).unwrap();
        let next = web_snapshot(A, 5, "Actualización en las dos carpetas");
        let result = apply_relink_with(&data, &copy, prepared, || {
            assert_eq!(save(&data, A, &next).unwrap(), Some(true));
            assert!(crate::save_linked_revision(&copy, &next).unwrap());
        });
        assert!(matches!(result, Err(WorkspaceError::RelinkApprovalExpired)));
        assert_eq!(fs::read(link_path(&store, A)).unwrap(), before);
        assert_eq!(fs::read_dir(&store).unwrap().count(), 1);
        let prepared = inspect_definition_relink(&data, A, &copy).unwrap();
        let result = apply_relink_with(&data, &copy, prepared, || {
            let catalog = include_str!("../../../tests/fixtures/catalog-mirror-1.json");
            crate::catalog_mirror::save_catalog_mirror(&original, A, catalog).unwrap();
            crate::catalog_mirror::save_catalog_mirror(&copy, A, catalog).unwrap();
        });
        assert!(matches!(result, Err(WorkspaceError::RelinkApprovalExpired)));
        assert_eq!(fs::read(link_path(&store, A)).unwrap(), before);
        assert_eq!(fs::read_dir(&store).unwrap().count(), 1);
        assert!(matches!(inspect_definition_relink(&data, A, &wrong), Err(WorkspaceError::RelinkDefinitionMismatch)));
    }

    #[test]
    fn manual_backup_and_identification_keep_files_and_do_not_activate_a_link() {
        let temp = Scratch::new();
        let selected = temp.0.join("respaldo");
        let data = temp.0.join("perfil");
        fs::create_dir(&selected).unwrap();
        let raw = include_str!("../../../tests/fixtures/native-snapshot.json");
        let root = inspect_snapshot_destination(&data, &selected, raw).unwrap();
        assert_eq!(fs::read_dir(&selected).unwrap().count(), 0);
        assert!(!data.exists());

        let first = save_manual_snapshot(&data, &selected, &root, raw).unwrap();
        let second = save_manual_snapshot(&data, &selected, &root, raw).unwrap();
        assert_ne!(first, second);
        let marker = root.join(".assembler").join(MANIFEST_NAME);
        assert!(!marker.exists());
        assert!(matches!(identify_definition_folder(&data, &selected, &root, B), Err(WorkspaceError::DifferentProject)));
        assert!(!marker.exists());
        assert!(identify_definition_folder(&data, &selected, &root, A).unwrap());
        assert!(!identify_definition_folder(&data, &selected, &root, A).unwrap());
        assert_eq!(fs::read_to_string(root.join(first)).unwrap(), raw);
        assert_eq!(fs::read_to_string(root.join(second)).unwrap(), raw);
        assert!(!has_folder_link(&data, A).unwrap());
        assert!(!data.exists());
    }

    #[test]
    fn mismatched_confirmation_cannot_create_a_manual_backup_or_a_marker() {
        let temp = Scratch::new();
        let data = temp.0.join("perfil");
        let original = temp.0.join("original");
        let different = temp.0.join("distinto");
        fs::create_dir(&original).unwrap();
        fs::create_dir(&different).unwrap();
        let raw = include_str!("../../../tests/fixtures/native-snapshot.json");
        let root = inspect_snapshot_destination(&data, &original, raw).unwrap();
        assert!(matches!(save_manual_snapshot(&data, &different, &root, raw), Err(WorkspaceError::Destination)));
        assert!(matches!(identify_definition_folder(&data, &different, &root, A), Err(WorkspaceError::Destination)));
        assert!(inspect_snapshot_destination(&data, &original, &raw.replace("Tienda vecinal", "alterado")).is_err());
        assert_eq!(fs::read_dir(original).unwrap().count(), 0);
        assert_eq!(fs::read_dir(different).unwrap().count(), 0);
    }

    #[test]
    fn definition_preview_keeps_legacy_copies_and_rejects_foreign_claims() {
        let temp = Scratch::new();
        let data = temp.0.join("profile");
        let selected = temp.0.join("revisiones");
        fs::create_dir(&selected).unwrap();
        let raw = include_str!("../../../tests/fixtures/native-snapshot.json");
        let name = super::super::save_snapshot(&selected, raw).unwrap();
        let file = selected.join(name);
        let marker = selected.join(".assembler").join(MANIFEST_NAME);
        assert_eq!(inspect_definition_destination(&data, &selected, A).unwrap(), fs::canonicalize(&selected).unwrap());
        assert!(!marker.exists());
        assert!(!data.exists());
        assert!(matches!(inspect_definition_destination(&data, &selected, B), Err(WorkspaceError::DifferentProject)));
        assert!(matches!(activate_with_capacity(&data, &selected, A, raw, |_| Ok(0)), Err(WorkspaceError::InsufficientCapacity)));
        assert!(!data.exists());
        assert!(!marker.exists());
        assert_eq!(fs::read_to_string(&file).unwrap(), raw);

        activate(&data, &selected, A, raw).unwrap();
        assert!(has_folder_link(&data, A).unwrap());
        assert!(matches!(inspect_definition_destination(&data, &selected, B), Err(WorkspaceError::DifferentProject)));
        assert_eq!(fs::read_to_string(file).unwrap(), raw);
        assert_eq!(save(&data, A, raw).unwrap(), Some(false));
    }

    #[test]
    fn rejected_definition_target_keeps_the_previous_link() {
        let temp = Scratch::new();
        let data = temp.0.join("profile");
        let prior = temp.0.join("actual");
        let other = temp.0.join("ocupada");
        fs::create_dir(&prior).unwrap();
        fs::create_dir_all(other.join(".assembler")).unwrap();
        let sentinel = other.join(".assembler").join("ajeno.txt");
        fs::write(&sentinel, "no reemplazar").unwrap();
        let raw = include_str!("../../../tests/fixtures/native-snapshot.json");
        activate(&data, &prior, A, raw).unwrap();
        assert!(matches!(activate(&data, &other, A, raw), Err(WorkspaceError::Destination)));
        assert_eq!(fs::read_to_string(sentinel).unwrap(), "no reemplazar");
        let selected = linked_catalog_root(&data, A).unwrap().unwrap();
        assert_eq!(selected, fs::canonicalize(prior).unwrap());
        assert!(!other.join(".assembler").join(MANIFEST_NAME).exists());
    }

    #[test]
    fn insufficient_or_unavailable_space_creates_neither_a_folder_nor_a_link() {
        let dir = Scratch::new();
        let data = dir.0.join("data");
        let parent = dir.0.join("proyectos");
        fs::create_dir(&parent).unwrap();
        let root = inspect_code_destination(&data, &parent, A).unwrap();
        assert!(code_destination_free_mib(&root).unwrap() >= WORKSPACE_BOOTSTRAP_MIN_MIB);
        let minimum = WORKSPACE_BOOTSTRAP_MIN_MIB * MIB;
        assert!(matches!(create_code_folder_with_capacity(&data, &parent, A, |_| Ok(minimum - 1)),
            Err(WorkspaceError::InsufficientCapacity)));
        assert!(matches!(create_code_folder_with_capacity(&data, &parent, A, |_| Err(WorkspaceError::CapacityUnavailable)),
            Err(WorkspaceError::CapacityUnavailable)));
        assert!(!root.exists());
        assert!(!data.exists());
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 0);
        create_code_folder_with_capacity(&data, &parent, A, |_| Ok(minimum)).unwrap();
        assert!(root.join("codigo").is_dir());
    }

    #[test]
    fn code_destination_preview_is_read_only_and_rejects_an_unrelated_folder() {
        let dir = Scratch::new();
        let data = dir.0.join("data");
        let selected = dir.0.join("proyectos");
        fs::create_dir(&selected).unwrap();
        let parent = fs::canonicalize(&selected).unwrap();
        let target = parent.join(worktree_name(A));
        assert_eq!(inspect_code_destination(&data, &selected, A).unwrap(), target);
        assert!(!data.exists());
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 0);
        let volume_root = parent.ancestors().last().unwrap();
        assert!(matches!(inspect_code_destination(&data, volume_root, A), Err(WorkspaceError::Destination)));

        fs::create_dir(&target).unwrap();
        fs::write(target.join("conservar.txt"), "original").unwrap();
        assert!(matches!(inspect_code_destination(&data, &selected, A), Err(WorkspaceError::CheckpointConflict)));
        assert!(matches!(create_code_folder(&data, &selected, A), Err(WorkspaceError::CheckpointConflict)));
        assert_eq!(fs::read_to_string(target.join("conservar.txt")).unwrap(), "original");
        assert!(!data.exists());
        fs::remove_file(target.join("conservar.txt")).unwrap();
        fs::remove_dir(&target).unwrap();

        create_code_folder(&data, &selected, A).unwrap();
        assert_eq!(inspect_code_destination(&data, &selected, A).unwrap(), target);
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 1);
        assert!(target.join("codigo").is_dir());
    }

    #[test]
    fn persists_two_isolated_code_folders_and_keeps_existing_files() {
        let dir=Scratch::new();
        let data=dir.0.join("data");
        let parent=dir.0.join("parent");
        fs::create_dir(&parent).unwrap();
        fs::write(parent.join("propio.txt"),"mío").unwrap();
        assert!(!has_code_folder(&data,A).unwrap());
        assert!(!data.exists());
        create_code_folder(&data,&parent,A).unwrap();
        create_code_folder(&data,&parent,B).unwrap();
        let first=parent.join(worktree_name(A));
        let second=parent.join(worktree_name(B));
        assert!(first.join("codigo").is_dir()&&second.join("codigo").is_dir());
        assert!(has_code_folder(&data,A).unwrap()&&has_code_folder(&data,B).unwrap());
        let third="local-12345678-1234-1234-1234-123456789014";
        assert!(matches!(create_code_folder(&data,&first.join("codigo"),third),Err(WorkspaceError::Destination)));
        assert!(matches!(create_code_folder(&data,&data,third),Err(WorkspaceError::Destination)));
        fs::write(first.join("codigo").join("ejemplo.txt"),"existente").unwrap();
        create_code_folder(&data,&parent,A).unwrap();
        assert_eq!(fs::read_to_string(first.join("codigo").join("ejemplo.txt")).unwrap(),"existente");
        assert_eq!(fs::read_to_string(parent.join("propio.txt")).unwrap(),"mío");
    }

    #[test]
    fn seeds_only_the_verified_project_and_preserves_other_folders() {
        let dir=Scratch::new();
        let data=dir.0.join("data");
        assert!(seed_code_checkpoint(&data, A).is_err());
        create_code_folder(&data, &dir.0, A).unwrap();
        create_code_folder(&data, &dir.0, B).unwrap();
        let first=dir.0.join(worktree_name(A));
        let second=dir.0.join(worktree_name(B));
        let id=seed_code_checkpoint(&data, A).unwrap();
        assert_eq!(seed_code_checkpoint(&data, A).unwrap(), id);
        assert!(first.join("codigo/referencia.git/HEAD").is_file());
        fs::write(second.join(CODE_MARKER), "{}").unwrap();
        assert!(matches!(seed_code_checkpoint(&data,B),Err(WorkspaceError::WorktreeUnavailable)));
        assert_eq!(fs::read_dir(second.join("codigo")).unwrap().count(),0);
    }

    fn web_snapshot(id: &str, revision: u64, requirements: &str) -> String {
        use crate::{Brief, Envelope, Payload, KIND};
        use sha2::{Digest, Sha256};
        let payload = Payload {
            schema: 1,
            source_id: id.into(),
            source_revision: revision,
            saved_at: "2026-12-16T17:00:00.000Z".into(),
            brief: Brief {
                name: "Catálogo ficticio".into(),
                idea: "Uso solo local".into(),
                audience: "Prueba".into(),
                platform: "Web".into(),
                requirements: requirements.into(),
                requirements_origin: None,
            },
        };
        let sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&payload).unwrap()));
        serde_json::to_string(&Envelope { kind: KIND.into(), payload, sha256 }).unwrap()
    }

    #[test]
    fn reopens_linked_history_and_recovers_an_older_revision_without_overwriting() {
        use sha2::{Digest, Sha256};
        let dir = Scratch::new();
        let data = dir.0.join("data");
        let source = dir.0.join(worktree_name(A)).join("codigo");
        create_code_folder(&data, &dir.0, A).unwrap();
        let first = save_web_version(&data, A, 1, &web_snapshot(A, 1, "Mostrar catálogo"), &[1]).unwrap();
        let second = save_web_version(&data, A, 2, &web_snapshot(A, 2, "Mostrar ofertas"), &[1]).unwrap();
        // All following calls resolve the saved link and reopen history from disk.
        assert_eq!(list_web_versions(&data, A).unwrap(), vec![first.clone(), second.clone()]);
        let manual = source.join("notas-personales.txt");
        fs::write(&manual, "no tocar").unwrap();
        assert!(matches!(seed_code_checkpoint(&data, A), Err(WorkspaceError::CheckpointConflict)));
        assert_eq!(fs::read_to_string(&manual).unwrap(), "no tocar");
        fs::remove_file(manual).unwrap();
        let fixed = seed_code_checkpoint(&data, A).unwrap();
        assert_eq!(inspect_code_checkpoint(&data, A).unwrap(), Some(fixed));
        assert!(recover_web_version(&data, A, 1, &second.commit).is_err());
        assert!(!source.join("web-recuperada-r1.html").exists());
        let name = recover_web_version(&data, A, 1, &first.commit).unwrap();
        assert_eq!(name, "web-recuperada-r1.html");
        let path = source.join(name);
        let old = fs::read(&path).unwrap();
        assert_eq!(format!("{:x}", Sha256::digest(&old)), first.html_sha256);
        assert!(String::from_utf8(old.clone()).unwrap().contains("Mostrar catálogo"));
        assert!(recover_web_version(&data, A, 1, &first.commit).is_err());
        assert_eq!(fs::read(path).unwrap(), old);
        assert_eq!(list_web_versions(&data, A).unwrap(), vec![first, second.clone()]);
        let latest = recover_web_version(&data, A, 2, &second.commit).unwrap();
        let bytes = fs::read(source.join(latest)).unwrap();
        assert_eq!(format!("{:x}", Sha256::digest(&bytes)), second.html_sha256);
        assert!(String::from_utf8(bytes).unwrap().contains("Mostrar ofertas"));
    }

    #[test]
    fn does_not_seed_beside_a_history_for_a_different_project() {
        let dir = Scratch::new();
        let data = dir.0.join("data");
        let source_a = dir.0.join(worktree_name(A)).join("codigo");
        let source_b = dir.0.join(worktree_name(B)).join("codigo");
        create_code_folder(&data, &dir.0, A).unwrap();
        create_code_folder(&data, &dir.0, B).unwrap();
        let first = save_web_version(&data, A, 1, &web_snapshot(A, 1, "Mostrar catálogo"), &[1]).unwrap();
        fs::rename(source_a.join("versiones-web.git"), source_b.join("versiones-web.git")).unwrap();
        assert!(matches!(seed_code_checkpoint(&data, B), Err(WorkspaceError::CheckpointConflict)));
        assert!(!source_b.join("referencia.git").exists());
        fs::rename(source_b.join("versiones-web.git"), source_a.join("versiones-web.git")).unwrap();
        assert_eq!(list_web_versions(&data, A).unwrap(), vec![first]);
    }

    #[test]
    fn refuses_collisions_and_missing_or_changed_markers() {
        let dir=Scratch::new();
        let data=dir.0.join("data");
        let code=dir.0.join(worktree_name(A));
        fs::create_dir(&code).unwrap();
        fs::write(code.join("propio.txt"),"no tocar").unwrap();
        assert!(create_code_folder(&data,&dir.0,A).is_err());
        assert!(!code.join("codigo").exists());
        assert!(!has_code_folder(&data,A).unwrap());
        assert!(create_code_folder(&data,&dir.0,"../otro").is_err());
        create_code_folder(&data,&dir.0,B).unwrap();
        let second=dir.0.join(worktree_name(B));
        fs::write(second.join(CODE_MARKER),"{}").unwrap();
        assert!(matches!(has_code_folder(&data,B),Err(WorkspaceError::WorktreeUnavailable)));
        assert!(create_code_folder(&data,&dir.0,B).is_err());
        assert_eq!(fs::read_to_string(second.join(CODE_MARKER)).unwrap(),"{}");
        fs::rename(&second,dir.0.join("movido")).unwrap();
        assert!(has_code_folder(&data,B).is_err());
        assert!(!second.exists());
    }
}
