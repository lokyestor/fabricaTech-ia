//! Inventory and verified temporary staging for managed copy. Only linked definition
//! history: no catalog, code, policies, credentials, or unrelated filesystem files.
use crate::{catalog_mirror, collect_definition_history, folder_links, redirected, WorkspaceError, WorkspaceManifest, MANIFEST_KIND, MANIFEST_LIMIT, MANIFEST_NAME};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, fs::{self, File, OpenOptions}, io::{Read, Write}, path::{Path, PathBuf}};
use uuid::Uuid;

// Reserve margin for filesystem metadata; this is an estimate, not an allocation.
const MARGIN_BYTES: u64 = 1024 * 1024;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefinitionClonePlan {
    pub snapshot_count: usize,
    pub revision_count: usize,
    pub latest_revision: u64,
    pub snapshot_bytes: u64,
    pub required_bytes: u64,
    pub available_bytes: u64,
    pub inventory_sha256: String,
}

#[derive(Serialize)]
struct SnapshotEvidence {
    name: String,
    revision: u64,
    bytes: u64,
    sha256: String,
}

fn checked_destination(data: &Path, source: &Path, selected: &Path) -> Result<PathBuf, WorkspaceError> {
    let dest = folder_links::checked_workspace_parent(data, selected)?;
    if dest.starts_with(source) || source.starts_with(&dest)
        || fs::read_dir(&dest)?.next().transpose()?.is_some()
    {
        return Err(WorkspaceError::CloneDestination);
    }
    Ok(dest)
}

pub(super) fn preview(
    data: &Path,
    id: &str,
    selected: &Path,
    measure: impl FnOnce(&Path) -> Result<u64, WorkspaceError>,
) -> Result<DefinitionClonePlan, WorkspaceError> {
    Ok(inspect(data, id, selected, measure)?.plan)
}

/// Native-only confirmation context. Never serialized to the renderer.
#[derive(Debug)]
pub struct DefinitionCloneApproval {
    source: PathBuf,
    destination: PathBuf,
    project_id: String,
    plan: DefinitionClonePlan,
}

impl DefinitionCloneApproval {
    pub fn source(&self) -> &Path { &self.source }
    pub fn destination(&self) -> &Path { &self.destination }
    pub fn plan(&self) -> &DefinitionClonePlan { &self.plan }
}

fn inspect(
    data: &Path, id: &str, selected: &Path,
    measure: impl FnOnce(&Path) -> Result<u64, WorkspaceError>,
) -> Result<DefinitionCloneApproval, WorkspaceError> {
    let source = folder_links::linked_catalog_root(data, id)?.ok_or(WorkspaceError::LinkedFolderUnavailable)?;
    let destination = checked_destination(data, &source, selected)?;
    let plan = inventory(&source, id, measure(&destination)?, |_, _| {})?;
    if folder_links::linked_catalog_root(data, id)?.as_ref() != Some(&source) {
        return Err(WorkspaceError::CloneSourceChanged);
    }
    if checked_destination(data, &source, selected)? != destination {
        return Err(WorkspaceError::CloneDestination);
    }
    Ok(DefinitionCloneApproval { source, destination, project_id: id.into(), plan })
}

pub(super) fn inspect_for_approval(
    data: &Path, id: &str, selected: &Path, expected_sha256: &str,
) -> Result<DefinitionCloneApproval, WorkspaceError> {
    let approval = inspect(data, id, selected, crate::disk_space::available_bytes)?;
    if approval.plan.inventory_sha256 != expected_sha256 {
        return Err(WorkspaceError::CloneSourceChanged);
    }
    Ok(approval)
}

pub(super) fn save_after_approval(
    data: &Path, selected: &Path, approval: DefinitionCloneApproval,
) -> Result<DefinitionClonePlan, WorkspaceError> {
    let staged = stage_with(data, &approval.project_id, selected, &approval.plan.inventory_sha256,
        Some((&approval.source, &approval.destination)), |_| {})?;
    publish(data, staged)
}

/// A read-only comparison of two definition histories. This is not permission
/// to change the active link: only definitions and on-disk catalog backups are checked.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefinitionCopyComparison {
    pub matches: bool,
    pub linked_revision: u64,
    pub copy_revision: u64,
    pub linked_revisions: usize,
    pub copy_revisions: usize,
    pub catalog_status: CatalogCopyStatus,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CatalogCopyStatus {
    Absent,
    Identical,
    Different,
    Unverified,
}

const PENDING_PUBLICATION: &str = ".fabricatech-publicacion-pendiente";

fn selected_copy_root(data: &Path, source: &Path, selected: &Path) -> Result<PathBuf, WorkspaceError> {
    let copy = folder_links::checked_workspace_parent(data, selected)?;
    if copy.starts_with(source) || source.starts_with(&copy) {
        return Err(WorkspaceError::ComparisonDestination);
    }
    let folder = crate::canonical_child(&copy)?;
    match fs::symlink_metadata(folder.join(PENDING_PUBLICATION)) {
        Ok(_) => return Err(WorkspaceError::Integrity),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    Ok(copy)
}

pub(super) fn compare_saved(
    data: &Path, id: &str, selected: &Path,
) -> Result<DefinitionCopyComparison, WorkspaceError> {
    Ok(compare(data, id, selected)?.summary)
}

// Keep actual inventories local; a status of “identical” is not a content seal.
struct Comparison {
    source: PathBuf,
    destination: PathBuf,
    definition_sha256: String,
    original_catalogs: Option<Vec<(usize, String)>>,
    summary: DefinitionCopyComparison,
}

fn compare(data: &Path, id: &str, selected: &Path) -> Result<Comparison, WorkspaceError> {
    let source = folder_links::linked_catalog_root(data, id)?.ok_or(WorkspaceError::LinkedFolderUnavailable)?;
    let copy = selected_copy_root(data, &source, selected)?;
    let read = |root: &Path| inventory(root, id, u64::MAX, |_, _| {});
    let original = read(&source)?;
    let candidate = read(&copy)?;
    let read_catalogs = || {
        let original_catalog = crate::catalog_mirror::inventory_catalog_mirrors(&source, id, original.latest_revision).ok()?;
        let copied_catalog = crate::catalog_mirror::inventory_catalog_mirrors(&copy, id, candidate.latest_revision).ok()?;
        Some((original_catalog, copied_catalog))
    };
    let catalogs = read_catalogs();
    let stable_catalogs = catalogs.filter(|first| read_catalogs().as_ref() == Some(first));
    let catalog_status = match stable_catalogs.as_ref() {
        Some((a, b)) if a.is_empty() && b.is_empty() => CatalogCopyStatus::Absent,
        Some((a, b)) if a == b => CatalogCopyStatus::Identical,
        Some(_) => CatalogCopyStatus::Different,
        None => CatalogCopyStatus::Unverified,
    };
    if read(&source)? != original || read(&copy)? != candidate
        || folder_links::linked_catalog_root(data, id)?.as_ref() != Some(&source)
        || selected_copy_root(data, &source, selected)? != copy
    {
        return Err(WorkspaceError::Integrity);
    }
    let summary = DefinitionCopyComparison {
        matches: original.inventory_sha256 == candidate.inventory_sha256,
        linked_revision: original.latest_revision,
        copy_revision: candidate.latest_revision,
        linked_revisions: original.revision_count,
        copy_revisions: candidate.revision_count,
        catalog_status,
    };
    Ok(Comparison {
        source, destination: copy, definition_sha256: original.inventory_sha256,
        original_catalogs: stable_catalogs.map(|(original, _)| original), summary,
    })
}

/// A native-only, single-use confirmation context. Binds the actual contents
/// and both paths, not just matching revision counts or a successful verdict.
#[derive(Debug, PartialEq, Eq)]
pub struct DefinitionRelinkApproval {
    store: PathBuf,
    project_id: String,
    source: PathBuf,
    destination: PathBuf,
    definition_sha256: String,
    catalogs: Vec<(usize, String)>,
    latest_revision: u64,
}

impl DefinitionRelinkApproval {
    pub fn source(&self) -> &Path { &self.source }
    pub fn destination(&self) -> &Path { &self.destination }
    pub fn latest_revision(&self) -> u64 { self.latest_revision }
    pub fn catalog_backup_count(&self) -> usize { self.catalogs.len() }
}

pub(super) fn inspect_relink(
    data: &Path, store: &Path, id: &str, selected: &Path,
) -> Result<DefinitionRelinkApproval, WorkspaceError> {
    let verified = compare(data, id, selected)?;
    if !verified.summary.matches { return Err(WorkspaceError::RelinkDefinitionMismatch); }
    if !matches!(verified.summary.catalog_status, CatalogCopyStatus::Absent | CatalogCopyStatus::Identical) {
        return Err(WorkspaceError::RelinkCatalogMismatch);
    }
    Ok(DefinitionRelinkApproval {
        store: store.into(), project_id: id.into(), source: verified.source, destination: verified.destination,
        definition_sha256: verified.definition_sha256,
        catalogs: verified.original_catalogs.ok_or(WorkspaceError::RelinkCatalogMismatch)?,
        latest_revision: verified.summary.linked_revision,
    })
}

pub(super) fn approved_project_and_store(approval: &DefinitionRelinkApproval) -> (&str, &Path) {
    (&approval.project_id, &approval.store)
}

/// Native-only approval to copy the complete on-disk catalog history, not
/// to overwrite existing backups, alter definitions, or change the link.
#[derive(Debug, PartialEq, Eq)]
pub struct CatalogCopyApproval {
    project_id: String,
    source: PathBuf,
    destination: PathBuf,
    definition_sha256: String,
    revision: u64,
    catalogs: Vec<(usize, String)>,
}

impl CatalogCopyApproval {
    pub fn source(&self) -> &Path { &self.source }
    pub fn destination(&self) -> PathBuf { self.destination.join(".assembler").join(catalog_mirror::DIRECTORY) }
    pub fn backup_count(&self) -> usize { self.catalogs.len() }
}

fn vacant_catalog_directory(folder: &Path) -> Result<(), WorkspaceError> {
    match fs::symlink_metadata(folder.join(catalog_mirror::DIRECTORY)) {
        Ok(_) => Err(WorkspaceError::CatalogCopyDestination),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

pub(super) fn inspect_catalog_copy(
    data: &Path, id: &str, selected: &Path,
) -> Result<CatalogCopyApproval, WorkspaceError> {
    let verified = compare(data, id, selected)?;
    if !verified.summary.matches { return Err(WorkspaceError::RelinkDefinitionMismatch); }
    let folder = crate::canonical_child(&verified.destination)?;
    vacant_catalog_directory(&folder)?;
    let catalogs = verified.original_catalogs.ok_or(WorkspaceError::Integrity)?;
    if catalogs.is_empty() { return Err(WorkspaceError::NoCatalogBackups); }
    Ok(CatalogCopyApproval {
        project_id: id.into(), source: verified.source, destination: verified.destination,
        definition_sha256: verified.definition_sha256, revision: verified.summary.linked_revision, catalogs,
    })
}

impl CatalogCopyApproval {
    fn check_histories(&self, data: &Path, selected: &Path) -> Result<(), WorkspaceError> {
        let id = &self.project_id;
        if folder_links::linked_catalog_root(data, id)?.as_deref() != Some(&self.source)
            || selected_copy_root(data, &self.source, selected)? != self.destination
            || inventory(&self.source, id, u64::MAX, |_, _| {})?.inventory_sha256 != self.definition_sha256
            || inventory(&self.destination, id, u64::MAX, |_, _| {})?.inventory_sha256 != self.definition_sha256
            || catalog_mirror::inventory_catalog_mirrors(&self.source, id, self.revision)? != self.catalogs
        {
            return Err(WorkspaceError::RelinkApprovalExpired);
        }
        Ok(())
    }
}

pub(super) fn copy_approved_catalog(
    data: &Path, selected: &Path, approval: CatalogCopyApproval,
) -> Result<usize, WorkspaceError> {
    copy_catalog_with(data, selected, approval, |_| {})
}

fn copy_catalog_with(
    data: &Path, selected: &Path, approval: CatalogCopyApproval,
    before_commit: impl FnOnce(&Path),
) -> Result<usize, WorkspaceError> {
    if inspect_catalog_copy(data, &approval.project_id, selected)? != approval {
        return Err(WorkspaceError::RelinkApprovalExpired);
    }
    let target = crate::canonical_child(&approval.destination)?;
    let reserve = approval.backup_count() as u64 * catalog_mirror::LIMIT_BYTES as u64 + MARGIN_BYTES;
    if crate::disk_space::available_bytes(&target)? < reserve { return Err(WorkspaceError::CloneCapacity); }
    let source = catalog_mirror::directory(&crate::canonical_child(&approval.source)?)?;
    let mut stage = OwnedDirectory::create(&target, &format!(".fabricatech-catalogo-{}", Uuid::new_v4()))?;
    for (count, expected) in &approval.catalogs {
        let (raw, revision, hash) = catalog_mirror::read_verified_slot(&source, &approval.project_id, *count)?;
        if &hash != expected || revision > approval.revision { return Err(WorkspaceError::Integrity); }
        stage.write(catalog_mirror::name(*count), raw.as_bytes())?;
    }
    stage.verify()?;
    approval.check_histories(data, selected)?;
    vacant_catalog_directory(&target)?;

    let mut output = OwnedDirectory::create(&target, catalog_mirror::DIRECTORY)?;
    let guard = catalog_mirror::COPY_PENDING;
    output.write(guard.into(), Uuid::new_v4().to_string().as_bytes())?;
    for (name, evidence) in &stage.files {
        if !output.safe_directory() || !stage.safe_directory() { return Err(WorkspaceError::CatalogCopyDestination); }
        fs::hard_link(stage.directory.join(name), output.directory.join(name))
            .map_err(|_| WorkspaceError::CheckpointStorage)?;
        output.files.insert(name.clone(), evidence.clone());
    }
    before_commit(&output.directory);
    stage.verify()?;
    approval.check_histories(data, selected)?;
    output.verify()?;
    // A published catalog is readable only after all slots are complete.
    fs::remove_file(output.directory.join(guard))?;
    output.committed = true;
    Ok(approval.backup_count())
}

fn inventory(
    source: &Path, id: &str, available_bytes: u64,
    mut capture: impl FnMut(&str, &[u8]),
) -> Result<DefinitionClonePlan, WorkspaceError> {
    let mut files = Vec::new();
    let history = collect_definition_history(source, Some(id), |name, bytes, revision| {
        capture(name, bytes);
        files.push(SnapshotEvidence {
            name: name.into(),
            revision,
            bytes: bytes.len() as u64,
            sha256: format!("{:x}", Sha256::digest(bytes)),
        });
    })?;
    if history.skipped != 0 { return Err(WorkspaceError::IncompleteHistory); }
    files.sort_unstable_by(|a, b| a.name.cmp(&b.name));
    let snapshot_bytes: u64 = files.iter().map(|entry| entry.bytes).sum();
    let required_bytes = snapshot_bytes + MANIFEST_LIMIT + MARGIN_BYTES;
    if available_bytes < required_bytes { return Err(WorkspaceError::CloneCapacity); }

    // No absolute paths appear in the fingerprint or in the returned summary.
    let inventory = serde_json::to_vec(&("fabricatech.definition-inventory.v1", id, &files))
        .map_err(|_| WorkspaceError::Invalid)?;
    Ok(DefinitionClonePlan {
        snapshot_count: files.len(),
        revision_count: history.entries.len(),
        latest_revision: history.entries.last().ok_or(WorkspaceError::NoCheckpoints)?.revision,
        snapshot_bytes,
        required_bytes,
        available_bytes,
        inventory_sha256: format!("{:x}", Sha256::digest(inventory)),
    })
}

/// A verified private staging directory. Dropping the stage removes its
/// own unchanged files only. It contains no active manifest and is never linked.
#[derive(Debug)]
pub struct StagedDefinitionClone {
    owned: OwnedDirectory,
    source: PathBuf,
    project_id: String,
    plan: DefinitionClonePlan,
}

impl StagedDefinitionClone {
    pub fn plan(&self) -> &DefinitionClonePlan { &self.plan }

    fn verify_source(&self, data: &Path) -> Result<(), WorkspaceError> {
        if folder_links::linked_catalog_root(data, &self.project_id)?.as_ref() != Some(&self.source)
            || inventory(&self.source, &self.project_id, u64::MAX, |_, _| {})?.inventory_sha256 != self.plan.inventory_sha256
        {
            return Err(WorkspaceError::CloneSourceChanged);
        }
        Ok(())
    }
}

#[derive(Debug)]
struct OwnedDirectory {
    directory: PathBuf,
    destination: PathBuf,
    files: BTreeMap<String, (usize, String)>,
    committed: bool,
}

impl OwnedDirectory {
    fn create(destination: &Path, name: &str) -> Result<Self, WorkspaceError> {
        let directory = destination.join(name);
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&directory).map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists { WorkspaceError::CloneDestination }
            else { e.into() }
        })?;
        Ok(Self { directory, destination: destination.into(), files: BTreeMap::new(), committed: false })
    }

    fn write(&mut self, name: String, bytes: &[u8]) -> Result<(), WorkspaceError> {
        if !self.safe_directory() { return Err(WorkspaceError::CloneDestination); }
        let mut file = OpenOptions::new().write(true).create_new(true).open(self.directory.join(&name))?;
        self.files.insert(name, (bytes.len(), format!("{:x}", Sha256::digest(bytes))));
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    }

    fn safe_directory(&self) -> bool {
        let path = &self.directory;
        fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !redirected(&m))
            && fs::canonicalize(path).is_ok_and(|real| real == *path && real.parent() == Some(self.destination.as_path()))
    }

    fn verify(&self) -> Result<(), WorkspaceError> {
        if !self.safe_directory() { return Err(WorkspaceError::CloneDestination); }
        let mut count = 0;
        for entry in fs::read_dir(&self.directory)? {
            let entry = entry?;
            let name = entry.file_name();
            let known = name.to_str().and_then(|name| self.files.get(name));
            if !known.is_some_and(|(size, sha)| matches_file(&entry.path(), *size, sha)) {
                return Err(WorkspaceError::Integrity);
            }
            count += 1;
        }
        if count != self.files.len() { return Err(WorkspaceError::Integrity); }
        Ok(())
    }
}

/// Exercise the same write, sync and non-replacing publication used by
/// future revisions, using temporary bytes that contain no project data.
pub(super) fn probe_relink_storage(folder: &Path) -> Result<(), WorkspaceError> {
    probe_relink_storage_with(folder, |from, to| fs::hard_link(from, to))
}

fn probe_relink_storage_with(
    folder: &Path, publish: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), WorkspaceError> {
    // OwnedDirectory compares canonical paths when checking its ownership.
    // On Windows canonical paths can have a different prefix than a valid
    // native path to the same directory (including the OS temporary folder).
    if fs::symlink_metadata(folder).map_or(true, |meta| redirected(&meta) || !meta.is_dir()) {
        return Err(WorkspaceError::CheckpointStorage);
    }
    let folder = crate::checked_root(folder).map_err(|_| WorkspaceError::CheckpointStorage)?;
    let mut probe = OwnedDirectory::create(&folder, &format!(".fabricatech-prueba-vinculo-{}", Uuid::new_v4()))
        .map_err(|_| WorkspaceError::CheckpointStorage)?;
    let directory = probe.directory.clone();
    let token = Uuid::new_v4().to_string();
    let result = (|| -> Result<(), WorkspaceError> {
        probe.write("origen".into(), token.as_bytes())?;
        probe.verify()?;
        let expected = probe.files.get("origen").ok_or(WorkspaceError::Integrity)?.clone();
        publish(&directory.join("origen"), &directory.join("destino"))?;
        probe.files.insert("destino".into(), expected);
        probe.verify()
    })();
    drop(probe);
    if !matches!(fs::symlink_metadata(&directory), Err(e) if e.kind() == std::io::ErrorKind::NotFound) {
        return Err(WorkspaceError::CheckpointStorage);
    }
    result.map_err(|_| WorkspaceError::CheckpointStorage)
}

fn matches_file(path: &Path, size: usize, hash: &str) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else { return false; };
    if redirected(&meta) || !meta.is_file() || meta.len() != size as u64 { return false; }
    let mut bytes = Vec::new();
    let result = File::open(path).and_then(|file| file.take(size as u64 + 1).read_to_end(&mut bytes));
    result.is_ok_and(|n| n == size) && format!("{:x}", Sha256::digest(bytes)) == hash
}

impl Drop for OwnedDirectory {
    fn drop(&mut self) {
        if self.committed || !self.safe_directory() { return; }
        // Never delete recursively, touch a redirected file, or remove unknown content.
        for (name, (size, hash)) in &self.files {
            let path = self.directory.join(name);
            if matches_file(&path, *size, hash) { let _ = fs::remove_file(path); }
        }
        let _ = fs::remove_dir(&self.directory);
    }
}

pub(super) fn stage(
    data: &Path, id: &str, selected: &Path, expected_sha256: &str,
) -> Result<StagedDefinitionClone, WorkspaceError> {
    stage_with(data, id, selected, expected_sha256, None, |_| {})
}

fn stage_with(
    data: &Path, id: &str, selected: &Path, expected_sha256: &str,
    approved_roots: Option<(&Path, &Path)>,
    before_verify: impl FnOnce(&Path),
) -> Result<StagedDefinitionClone, WorkspaceError> {
    let source = folder_links::linked_catalog_root(data, id)?.ok_or(WorkspaceError::LinkedFolderUnavailable)?;
    let destination = checked_destination(data, &source, selected)?;
    if let Some((approved_source, approved_destination)) = approved_roots {
        if source != approved_source { return Err(WorkspaceError::CloneSourceChanged); }
        if destination != approved_destination { return Err(WorkspaceError::CloneDestination); }
    }
    let mut files = BTreeMap::new();
    let plan = inventory(&source, id, crate::disk_space::available_bytes(&destination)?, |name, bytes| {
        // The collector validates file names, per-file size and maximum count.
        files.insert(name.to_owned(), bytes.to_vec());
    })?;
    if plan.inventory_sha256 != expected_sha256 {
        return Err(WorkspaceError::CloneSourceChanged);
    }
    if folder_links::linked_catalog_root(data, id)?.as_ref() != Some(&source)
        || checked_destination(data, &source, selected)? != destination
    {
        return Err(WorkspaceError::CloneDestination);
    }
    let owned = OwnedDirectory::create(&destination, &format!(".fabricatech-copia-{}", Uuid::new_v4()))?;
    let mut staged = StagedDefinitionClone { owned, source, project_id: id.into(), plan };
    for (name, bytes) in files { staged.owned.write(name, &bytes)?; }
    before_verify(&staged.owned.directory);
    staged.owned.verify()?;
    staged.verify_source(data)?;
    if folder_links::checked_workspace_parent(data, selected)? != destination {
        return Err(WorkspaceError::CloneDestination);
    }
    verify_root_contents(&destination, &[&staged.owned.directory])?;
    staged.owned.verify()?;
    Ok(staged)
}

fn verify_root_contents(root: &Path, expected: &[&Path]) -> Result<(), WorkspaceError> {
    let mut count = 0;
    for entry in fs::read_dir(root)? {
        if !expected.contains(&entry?.path().as_path()) { return Err(WorkspaceError::CloneDestination); }
        count += 1;
    }
    if count != expected.len() { return Err(WorkspaceError::CloneDestination); }
    Ok(())
}

pub(super) fn publish(data: &Path, staged: StagedDefinitionClone) -> Result<DefinitionClonePlan, WorkspaceError> {
    publish_with(data, staged, |_| {})
}

fn publish_with(
    data: &Path, mut staged: StagedDefinitionClone, before_mark: impl FnOnce(&Path),
) -> Result<DefinitionClonePlan, WorkspaceError> {
    staged.verify_source(data)?;
    staged.owned.verify()?;
    let destination = &staged.owned.destination;
    if folder_links::checked_workspace_parent(data, destination)? != *destination {
        return Err(WorkspaceError::CloneDestination);
    }
    verify_root_contents(destination, &[&staged.owned.directory])?;
    let manifest = serde_json::to_vec_pretty(&WorkspaceManifest {
        kind: MANIFEST_KIND.into(), schema: 1, project_id: staged.project_id.clone(),
    }).map_err(|_| WorkspaceError::Invalid)?;

    // The final directory is created exclusively. It is not openable until its
    // marker is published; an error discards only the files owned by this attempt.
    let mut output = OwnedDirectory::create(destination, ".assembler")?;
    let guard_name = PENDING_PUBLICATION;
    let guard_bytes = Uuid::new_v4().to_string();
    output.write(guard_name.into(), guard_bytes.as_bytes())?;
    for (name, evidence) in &staged.owned.files {
        if !output.safe_directory() || !staged.owned.safe_directory() {
            return Err(WorkspaceError::CloneDestination);
        }
        fs::hard_link(staged.owned.directory.join(name), output.directory.join(name))
            .map_err(|_| WorkspaceError::CheckpointStorage)?;
        output.files.insert(name.clone(), evidence.clone());
    }
    before_mark(&output.directory);
    output.verify()?;
    staged.owned.verify()?;
    staged.verify_source(data)?;
    verify_root_contents(destination, &[&staged.owned.directory, &output.directory])?;

    staged.owned.write(MANIFEST_NAME.into(), &manifest)?;
    staged.owned.verify()?;
    output.verify()?;
    // This link is the commit point. It cannot replace an existing marker.
    fs::hard_link(staged.owned.directory.join(MANIFEST_NAME), output.directory.join(MANIFEST_NAME))
        .map_err(|_| WorkspaceError::CheckpointStorage)?;
    output.committed = true;
    let guard = output.directory.join(guard_name);
    if output.safe_directory() && output.files.get(guard_name).is_some_and(|(size, sha)| matches_file(&guard, *size, sha)) {
        let _ = fs::remove_file(guard);
    }
    Ok(staged.plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{folder_links::{activate, plan_linked_definition_clone, save}, validate};
    use uuid::Uuid;

    const ID: &str = "local-12345678-1234-1234-1234-123456789012";
    const RAW: &str = include_str!("../../../tests/fixtures/native-snapshot.json");

    struct Case {
        root: PathBuf,
        data: PathBuf,
        source: PathBuf,
        dest: PathBuf,
    }

    impl Case {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("fabricatech-clone-test-{}", Uuid::new_v4()));
            fs::create_dir(&root).unwrap();
            let data = root.join("profile");
            let source = root.join("original");
            let dest = root.join("destination");
            fs::create_dir(&source).unwrap();
            fs::create_dir(&dest).unwrap();
            activate(&data, &source, ID, RAW).unwrap();
            Self { root, data, source, dest }
        }
    }

    impl Drop for Case {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.root); }
    }

    #[test]
    fn relink_probe_removes_its_temporary_files_on_success_or_publication_failure() {
        let c = Case::new();
        probe_relink_storage(&c.dest).unwrap();
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
        let fail = |_: &Path, _: &Path| Err(std::io::ErrorKind::PermissionDenied.into());
        assert!(matches!(probe_relink_storage_with(&c.dest, fail), Err(WorkspaceError::CheckpointStorage)));
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
    }

    #[test]
    fn relink_probe_resolves_valid_noncanonical_paths_before_writing() {
        let c = Case::new();
        let nested = c.dest.join("subcarpeta");
        fs::create_dir(&nested).unwrap();
        let alternate = nested.join("..");
        assert_eq!(fs::canonicalize(&alternate).unwrap(), fs::canonicalize(&c.dest).unwrap());
        probe_relink_storage(&alternate).unwrap();
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 1);
        assert_eq!(fs::read_dir(&nested).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn relink_probe_refuses_a_redirected_parent() {
        let c = Case::new();
        let alias = c.root.join("desvio");
        std::os::unix::fs::symlink(&c.dest, &alias).unwrap();
        assert!(matches!(probe_relink_storage(&alias), Err(WorkspaceError::CheckpointStorage)));
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
    }

    #[test]
    fn relink_probe_does_not_remove_foreign_content() {
        let c = Case::new();
        assert!(matches!(probe_relink_storage_with(&c.dest, |_, to| {
            fs::write(to, "ajeno")?;
            Err(std::io::ErrorKind::AlreadyExists.into())
        }), Err(WorkspaceError::CheckpointStorage)));
        let directory = fs::read_dir(&c.dest).unwrap().next().unwrap().unwrap().path();
        assert_eq!(fs::read_to_string(directory.join("destino")).unwrap(), "ajeno");
        assert!(!directory.join("origen").exists());
    }

    #[test]
    fn publishes_a_reopenable_history_only_after_verification() {
        let c = Case::new();
        let mut next = validate(RAW).unwrap();
        next.payload.source_revision = 5;
        next.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&next.payload).unwrap()));
        let new_raw = serde_json::to_string(&next).unwrap();
        assert_eq!(save(&c.data, ID, &new_raw).unwrap(), Some(true));
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        let staged = stage(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap();
        let result = publish_with(&c.data, staged, |folder| {
            assert!(!folder.join(MANIFEST_NAME).exists());
            assert!(crate::open_project_folder(&c.dest).is_err());
            assert!(folder.join(".fabricatech-publicacion-pendiente").is_file());
        }).unwrap();
        assert_eq!(result.inventory_sha256, plan.inventory_sha256);
        let reopened = crate::open_project_folder(&c.dest).unwrap();
        assert_eq!(reopened.latest_raw, new_raw);
        assert_eq!(reopened.entries.iter().map(|v| v.revision).collect::<Vec<_>>(), vec![4, 5]);
        assert_eq!(fs::read_to_string(c.dest.join(".assembler/revision-0000000000000004.json")).unwrap(), RAW);
        assert_eq!(fs::read_dir(c.dest.join(".assembler")).unwrap().count(), 3);
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 1);
        assert_eq!(folder_links::linked_catalog_root(&c.data, ID).unwrap().unwrap(), fs::canonicalize(&c.source).unwrap());
        assert!(matches!(stage(&c.data, ID, &c.dest, &plan.inventory_sha256), Err(WorkspaceError::CloneDestination)));
    }

    #[test]
    fn confirmation_binds_both_paths_and_the_preview_even_for_identical_history() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        assert!(matches!(inspect_for_approval(&c.data, ID, &c.dest, &"0".repeat(64)),
            Err(WorkspaceError::CloneSourceChanged)));
        let other_dest = c.root.join("another-destination");
        fs::create_dir(&other_dest).unwrap();
        let approval = inspect_for_approval(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap();
        assert!(matches!(save_after_approval(&c.data, &other_dest, approval), Err(WorkspaceError::CloneDestination)));
        let approval = inspect_for_approval(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap();
        let other_source = c.root.join("another-source");
        fs::create_dir(&other_source).unwrap();
        activate(&c.data, &other_source, ID, RAW).unwrap();
        assert_eq!(plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap().inventory_sha256, plan.inventory_sha256);
        assert!(matches!(save_after_approval(&c.data, &c.dest, approval), Err(WorkspaceError::CloneSourceChanged)));
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
        assert_eq!(fs::read_dir(&other_dest).unwrap().count(), 0);
        let approval = inspect_for_approval(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap();
        let result = save_after_approval(&c.data, &c.dest, approval).unwrap();
        assert_eq!(result.inventory_sha256, plan.inventory_sha256);
        assert_eq!(crate::open_project_folder(&c.dest).unwrap().latest_raw, RAW);
        assert_eq!(folder_links::linked_catalog_root(&c.data, ID).unwrap(), Some(fs::canonicalize(&other_source).unwrap()));
    }

    #[test]
    fn comparison_distinguishes_stale_and_divergent_valid_histories_without_writes() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        publish(&c.data, stage(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap()).unwrap();
        assert_eq!(compare_saved(&c.data, ID, &c.dest).unwrap(), DefinitionCopyComparison {
            matches: true, linked_revision: 4, copy_revision: 4, linked_revisions: 1, copy_revisions: 1,
            catalog_status: CatalogCopyStatus::Absent,
        });
        let mut next = validate(RAW).unwrap();
        next.payload.source_revision = 5;
        next.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&next.payload).unwrap()));
        let new_raw = serde_json::to_string(&next).unwrap();
        save(&c.data, ID, &new_raw).unwrap();
        assert_eq!(compare_saved(&c.data, ID, &c.dest).unwrap(), DefinitionCopyComparison {
            matches: false, linked_revision: 5, copy_revision: 4, linked_revisions: 2, copy_revisions: 1,
            catalog_status: CatalogCopyStatus::Absent,
        });
        next.payload.brief.name.push_str(" alternativo");
        next.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&next.payload).unwrap()));
        let divergent = serde_json::to_string(&next).unwrap();
        crate::save_linked_revision(&c.dest, &divergent).unwrap();
        assert_eq!(compare_saved(&c.data, ID, &c.dest).unwrap(), DefinitionCopyComparison {
            matches: false, linked_revision: 5, copy_revision: 5, linked_revisions: 2, copy_revisions: 2,
            catalog_status: CatalogCopyStatus::Absent,
        });
        assert_eq!(crate::open_project_folder(&c.source).unwrap().latest_raw, new_raw);
        assert_eq!(crate::open_project_folder(&c.dest).unwrap().latest_raw, divergent);
        assert_eq!(folder_links::linked_catalog_root(&c.data, ID).unwrap(), Some(fs::canonicalize(&c.source).unwrap()));
    }

    #[test]
    fn catalog_copy_publishes_every_verified_backup_once_and_never_changes_link() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        publish(&c.data, stage(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap()).unwrap();
        let small = include_str!("../../../tests/fixtures/catalog-mirror-1.json");
        let large = include_str!("../../../tests/fixtures/catalog-mirror-2.json");
        catalog_mirror::save_catalog_mirror(&c.source, ID, small).unwrap();
        catalog_mirror::save_catalog_mirror(&c.source, ID, large).unwrap();
        let approval = inspect_catalog_copy(&c.data, ID, &c.dest).unwrap();
        assert_eq!(approval.backup_count(), 2);
        assert!(!approval.destination().exists());
        assert_eq!(copy_catalog_with(&c.data, &c.dest, approval, |folder| {
            assert!(folder.join(catalog_mirror::COPY_PENDING).exists());
            assert!(catalog_mirror::read_largest_catalog_mirror(&c.dest, ID).is_err());
        }).unwrap(), 2);
        let copied = compare_saved(&c.data, ID, &c.dest).unwrap();
        assert!(copied.matches);
        assert_eq!(copied.catalog_status, CatalogCopyStatus::Identical);
        assert_eq!(catalog_mirror::read_catalog_mirror(&c.dest, ID, 1).unwrap(), small);
        assert_eq!(catalog_mirror::read_catalog_mirror(&c.dest, ID, 2).unwrap(), large);
        assert_eq!(catalog_mirror::read_catalog_mirror(&c.source, ID, 2).unwrap(), large);
        assert_eq!(folder_links::linked_catalog_root(&c.data, ID).unwrap(), Some(fs::canonicalize(&c.source).unwrap()));
        assert!(matches!(inspect_catalog_copy(&c.data, ID, &c.dest), Err(WorkspaceError::CatalogCopyDestination)));
        let store = c.dest.join(".assembler");
        assert_eq!(fs::read_dir(store).unwrap().count(), 3);

        // A separate, explicit relink can now use the verified copy; copying
        // the catalog itself never switches the active folder.
        let relink = folder_links::inspect_definition_relink(&c.data, ID, &c.dest).unwrap();
        folder_links::apply_definition_relink(&c.data, &c.dest, relink).unwrap();
        let current = folder_links::linked_catalog_root(&c.data, ID).unwrap().unwrap();
        assert_eq!(current, fs::canonicalize(&c.dest).unwrap());
        assert_eq!(catalog_mirror::read_largest_catalog_mirror(&current, ID).unwrap().as_deref(), Some(large));
        assert_eq!(crate::open_project_folder(&c.source).unwrap().latest_raw, RAW);
    }

    #[test]
    fn catalog_copy_rolls_back_when_source_changes_and_leaves_foreign_files_untouched() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        publish(&c.data, stage(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap()).unwrap();
        let small = include_str!("../../../tests/fixtures/catalog-mirror-1.json");
        let large = include_str!("../../../tests/fixtures/catalog-mirror-2.json");
        catalog_mirror::save_catalog_mirror(&c.source, ID, small).unwrap();
        let approval = inspect_catalog_copy(&c.data, ID, &c.dest).unwrap();
        let final_path = approval.destination();
        assert!(matches!(copy_catalog_with(&c.data, &c.dest, approval, |_| {
            catalog_mirror::save_catalog_mirror(&c.source, ID, large).unwrap();
        }), Err(WorkspaceError::RelinkApprovalExpired)));
        assert!(!final_path.exists());
        assert_eq!(fs::read_dir(c.dest.join(".assembler")).unwrap().count(), 2);
        let approval = inspect_catalog_copy(&c.data, ID, &c.dest).unwrap();
        assert!(matches!(copy_catalog_with(&c.data, &c.dest, approval, |folder| {
            fs::write(folder.join("no-tocar.txt"), "ajeno").unwrap();
        }), Err(WorkspaceError::Integrity)));
        assert_eq!(fs::read_dir(&final_path).unwrap().count(), 1);
        assert_eq!(fs::read_to_string(final_path.join("no-tocar.txt")).unwrap(), "ajeno");
        assert!(matches!(inspect_catalog_copy(&c.data, ID, &c.dest), Err(WorkspaceError::CatalogCopyDestination)));
    }

    #[test]
    fn comparison_checks_all_catalog_backups_separately_without_opening_unrelated_files() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        publish(&c.data, stage(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap()).unwrap();
        let small = include_str!("../../../tests/fixtures/catalog-mirror-1.json");
        let large = include_str!("../../../tests/fixtures/catalog-mirror-2.json");
        crate::catalog_mirror::save_catalog_mirror(&c.source, ID, small).unwrap();
        crate::catalog_mirror::save_catalog_mirror(&c.source, ID, large).unwrap();
        let a = compare_saved(&c.data, ID, &c.dest).unwrap();
        assert!(a.matches);
        assert_eq!(a.catalog_status, CatalogCopyStatus::Different);
        assert!(!c.dest.join(".assembler/respaldos-catalogo").exists());
        crate::catalog_mirror::save_catalog_mirror(&c.dest, ID, large).unwrap();
        assert_eq!(compare_saved(&c.data, ID, &c.dest).unwrap().catalog_status, CatalogCopyStatus::Different);
        crate::catalog_mirror::save_catalog_mirror(&c.dest, ID, small).unwrap();
        assert_eq!(compare_saved(&c.data, ID, &c.dest).unwrap().catalog_status, CatalogCopyStatus::Identical);
        let older = c.dest.join(".assembler/respaldos-catalogo/historial-01.json");
        fs::write(&older, "inválido").unwrap();
        let bad = compare_saved(&c.data, ID, &c.dest).unwrap();
        assert!(bad.matches);
        assert_eq!(bad.catalog_status, CatalogCopyStatus::Unverified);
        assert_eq!(fs::read_to_string(&older).unwrap(), "inválido");
        fs::remove_file(&older).unwrap();
        crate::catalog_mirror::save_catalog_mirror(&c.dest, ID, small).unwrap();
        let extra = c.dest.join(".assembler/respaldos-catalogo/no-es-un-respaldo.txt");
        fs::create_dir(&extra).unwrap();
        assert_eq!(compare_saved(&c.data, ID, &c.dest).unwrap().catalog_status, CatalogCopyStatus::Unverified);
        assert!(extra.is_dir());
        assert_eq!(folder_links::linked_catalog_root(&c.data, ID).unwrap(), Some(fs::canonicalize(&c.source).unwrap()));
    }

    #[test]
    fn comparison_rejects_the_original_foreign_projects_and_bad_copies() {
        let c = Case::new();
        assert!(matches!(compare_saved(&c.data, ID, &c.source), Err(WorkspaceError::ComparisonDestination)));
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        publish(&c.data, stage(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap()).unwrap();
        let folder = c.dest.join(".assembler");
        fs::write(folder.join(PENDING_PUBLICATION), "interrumpido").unwrap();
        assert!(matches!(compare_saved(&c.data, ID, &c.dest), Err(WorkspaceError::Integrity)));
        fs::remove_file(folder.join(PENDING_PUBLICATION)).unwrap();
        fs::write(folder.join("revision-0000000000000004.json"), "inválido").unwrap();
        assert!(matches!(compare_saved(&c.data, ID, &c.dest), Err(WorkspaceError::IncompleteHistory)));
        let foreign = c.root.join("foreign");
        fs::create_dir(&foreign).unwrap();
        crate::prepare_project_folder(&foreign, "local-12345678-1234-1234-1234-123456789013").unwrap();
        assert!(matches!(compare_saved(&c.data, ID, &foreign), Err(WorkspaceError::DifferentProject)));
    }

    #[test]
    fn failed_publication_cleans_its_files_and_preserves_new_foreign_content() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        let staged = stage(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap();
        assert!(matches!(publish_with(&c.data, staged, |folder| {
            fs::write(folder.join("conservar.txt"), "ajeno").unwrap();
        }), Err(WorkspaceError::Integrity)));
        let folder = c.dest.join(".assembler");
        assert!(!folder.join(MANIFEST_NAME).exists());
        assert_eq!(fs::read_to_string(folder.join("conservar.txt")).unwrap(), "ajeno");
        assert_eq!(fs::read_dir(folder).unwrap().count(), 1);
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 1);
    }

    #[test]
    fn publication_checks_the_source_again_before_creating_the_manifest() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        let staged = stage(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap();
        assert!(matches!(publish_with(&c.data, staged, |_| {
            let mut changed = validate(RAW).unwrap();
            changed.payload.source_revision = 5;
            changed.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&changed.payload).unwrap()));
            assert_eq!(save(&c.data, ID, &serde_json::to_string(&changed).unwrap()).unwrap(), Some(true));
        }), Err(WorkspaceError::CloneSourceChanged)));
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
        assert!(c.source.join(".assembler/revision-0000000000000005.json").is_file());
    }

    #[test]
    fn stage_rebuilds_exact_bytes_without_publishing_or_touching_the_original() {
        let c = Case::new();
        let mut updated = validate(RAW).unwrap();
        updated.payload.source_revision = 5;
        updated.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&updated.payload).unwrap()));
        let new_raw = serde_json::to_string(&updated).unwrap();
        assert_eq!(save(&c.data, ID, &new_raw).unwrap(), Some(true));
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        let staged = folder_links::stage_linked_definition_clone(&c.data, ID, &c.dest, &plan.inventory_sha256).unwrap();
        assert_eq!(staged.plan().snapshot_count, 2);
        assert_eq!(staged.plan().inventory_sha256, plan.inventory_sha256);
        assert_eq!(fs::read_to_string(staged.owned.directory.join("revision-0000000000000004.json")).unwrap(), RAW);
        assert_eq!(fs::read_to_string(staged.owned.directory.join("revision-0000000000000005.json")).unwrap(), new_raw);
        assert!(!staged.owned.directory.join(crate::MANIFEST_NAME).exists());
        assert!(!c.dest.join(".assembler").exists());
        assert_eq!(folder_links::linked_catalog_root(&c.data, ID).unwrap().unwrap(), fs::canonicalize(&c.source).unwrap());
        drop(staged);
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
        assert_eq!(fs::read_to_string(c.source.join(".assembler/revision-0000000000000004.json")).unwrap(), RAW);
    }

    #[test]
    fn stage_refuses_a_stale_inventory_before_writing_anything() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        let mut changed = validate(RAW).unwrap();
        changed.payload.source_revision = 5;
        changed.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&changed.payload).unwrap()));
        assert_eq!(save(&c.data, ID, &serde_json::to_string(&changed).unwrap()).unwrap(), Some(true));
        assert!(matches!(stage(&c.data, ID, &c.dest, &plan.inventory_sha256), Err(WorkspaceError::CloneSourceChanged)));
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
    }

    #[test]
    fn stage_aborts_and_cleans_only_its_unchanged_files_on_unexpected_content() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        let mut unknown = None;
        assert!(matches!(stage_with(&c.data, ID, &c.dest, &plan.inventory_sha256, None, |dir| {
            let file = dir.join("conservar.txt");
            fs::write(&file, "ajeno").unwrap();
            unknown = Some(file);
        }), Err(WorkspaceError::Integrity)));
        let unknown = unknown.unwrap();
        assert_eq!(fs::read_to_string(&unknown).unwrap(), "ajeno");
        assert_eq!(fs::read_dir(unknown.parent().unwrap()).unwrap().count(), 1);
        assert!(!c.dest.join(".assembler").exists());
    }

    #[test]
    fn source_changing_during_staging_is_rejected_and_cleaned() {
        let c = Case::new();
        let plan = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        assert!(matches!(stage_with(&c.data, ID, &c.dest, &plan.inventory_sha256, None, |_| {
            let mut changed = validate(RAW).unwrap();
            changed.payload.source_revision = 5;
            changed.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&changed.payload).unwrap()));
            assert_eq!(save(&c.data, ID, &serde_json::to_string(&changed).unwrap()).unwrap(), Some(true));
        }), Err(WorkspaceError::CloneSourceChanged)));
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
        assert!(c.source.join(".assembler/revision-0000000000000005.json").is_file());
    }

    #[test]
    fn previews_verified_revisions_without_reading_extras_or_writing() {
        let c = Case::new();
        let mut next = validate(RAW).unwrap();
        next.payload.source_revision = 5;
        next.payload.brief.name = "Definición ficticia actualizada".into();
        next.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&next.payload).unwrap()));
        assert_eq!(save(&c.data, ID, &serde_json::to_string(&next).unwrap()).unwrap(), Some(true));
        let first_path = c.source.join(".assembler/revision-0000000000000004.json");
        fs::write(c.source.join(".assembler/nota.txt"), "no se inventaría").unwrap();
        let first = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        let again = plan_linked_definition_clone(&c.data, ID, &c.dest).unwrap();
        assert_eq!(first.inventory_sha256, again.inventory_sha256);
        assert_eq!((first.snapshot_count, first.revision_count, first.latest_revision), (2, 2, 5));
        assert_eq!(first.snapshot_bytes, RAW.len() as u64 + serde_json::to_string(&next).unwrap().len() as u64);
        assert_eq!(fs::read_to_string(first_path).unwrap(), RAW);
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
        assert_eq!(folder_links::linked_catalog_root(&c.data, ID).unwrap().unwrap(), fs::canonicalize(&c.source).unwrap());
    }

    #[test]
    fn rejects_corrupted_history_and_validly_rehashed_changes_update_inventory() {
        let c = Case::new();
        let initial = preview(&c.data, ID, &c.dest, |_| Ok(u64::MAX)).unwrap();
        let file = c.source.join(".assembler/revision-0000000000000004.json");
        fs::write(&file, RAW.replace("Tienda vecinal", "Sin huella")).unwrap();
        assert!(matches!(preview(&c.data, ID, &c.dest, |_| Ok(u64::MAX)), Err(WorkspaceError::IncompleteHistory)));
        let mut changed = validate(RAW).unwrap();
        changed.payload.brief.name = "Otra definición ficticia".into();
        changed.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&changed.payload).unwrap()));
        fs::write(file, serde_json::to_string(&changed).unwrap()).unwrap();
        let altered = preview(&c.data, ID, &c.dest, |_| Ok(u64::MAX)).unwrap();
        assert_ne!(initial.inventory_sha256, altered.inventory_sha256);
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
    }

    #[test]
    fn rejects_overlap_nonempty_and_low_capacity_destinations() {
        let c = Case::new();
        let nested = c.source.join("subfolder");
        fs::create_dir(&nested).unwrap();
        for target in [&c.root, &c.source, &nested] {
            assert!(matches!(preview(&c.data, ID, target, |_| Ok(u64::MAX)), Err(WorkspaceError::CloneDestination)));
        }
        assert!(matches!(preview(&c.data, ID, &c.dest, |_| Ok(0)), Err(WorkspaceError::CloneCapacity)));
        assert_eq!(fs::read_dir(&c.dest).unwrap().count(), 0);
        let existing = c.dest.join("existing.txt");
        fs::write(&existing, "conservar").unwrap();
        assert!(matches!(preview(&c.data, ID, &c.dest, |_| Ok(u64::MAX)), Err(WorkspaceError::CloneDestination)));
        assert_eq!(fs::read_to_string(existing).unwrap(), "conservar");
    }
}
