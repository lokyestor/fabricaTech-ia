//! Inventory and verified temporary staging for managed copy. Only linked definition
//! history: no catalog, code, policies, credentials, or unrelated filesystem files.
use crate::{collect_definition_history, folder_links, redirected, WorkspaceError, MANIFEST_LIMIT};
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
    let source = folder_links::linked_catalog_root(data, id)?.ok_or(WorkspaceError::LinkedFolderUnavailable)?;
    let dest = checked_destination(data, &source, selected)?;
    let plan = inventory(&source, id, measure(&dest)?, |_, _| {})?;
    if folder_links::linked_catalog_root(data, id)?.as_ref() != Some(&source)
        || checked_destination(data, &source, selected)? != dest
    {
        return Err(WorkspaceError::CloneDestination);
    }
    Ok(plan)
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
    directory: PathBuf,
    destination: PathBuf,
    files: BTreeMap<String, (usize, String)>,
    plan: DefinitionClonePlan,
}

impl StagedDefinitionClone {
    pub fn plan(&self) -> &DefinitionClonePlan { &self.plan }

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

fn matches_file(path: &Path, size: usize, hash: &str) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else { return false; };
    if redirected(&meta) || !meta.is_file() || meta.len() != size as u64 { return false; }
    let mut bytes = Vec::new();
    let result = File::open(path).and_then(|file| file.take(size as u64 + 1).read_to_end(&mut bytes));
    result.is_ok_and(|n| n == size) && format!("{:x}", Sha256::digest(bytes)) == hash
}

impl Drop for StagedDefinitionClone {
    fn drop(&mut self) {
        if !self.safe_directory() { return; }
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
    stage_with(data, id, selected, expected_sha256, |_| {})
}

fn stage_with(
    data: &Path, id: &str, selected: &Path, expected_sha256: &str,
    before_verify: impl FnOnce(&Path),
) -> Result<StagedDefinitionClone, WorkspaceError> {
    let source = folder_links::linked_catalog_root(data, id)?.ok_or(WorkspaceError::LinkedFolderUnavailable)?;
    let destination = checked_destination(data, &source, selected)?;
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
    let directory = destination.join(format!(".fabricatech-copia-{}", Uuid::new_v4()));
    fs::create_dir(&directory)?;
    let mut staged = StagedDefinitionClone { directory, destination, files: BTreeMap::new(), plan };
    if !staged.safe_directory() { return Err(WorkspaceError::CloneDestination); }
    for (name, bytes) in files {
        let path = staged.directory.join(&name);
        let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
        staged.files.insert(name, (bytes.len(), format!("{:x}", Sha256::digest(&bytes))));
        file.write_all(&bytes)?;
        file.sync_all()?;
    }
    before_verify(&staged.directory);
    staged.verify()?;
    if folder_links::linked_catalog_root(data, id)?.as_ref() != Some(&source)
        || inventory(&source, id, u64::MAX, |_, _| {})?.inventory_sha256 != expected_sha256
    {
        return Err(WorkspaceError::CloneSourceChanged);
    }
    if folder_links::checked_workspace_parent(data, selected)? != staged.destination
        || fs::read_dir(&staged.destination)?.any(|entry| entry.is_err() || entry.is_ok_and(|row| row.path() != staged.directory))
    {
        return Err(WorkspaceError::CloneDestination);
    }
    staged.verify()?;
    Ok(staged)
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
        assert_eq!(fs::read_to_string(staged.directory.join("revision-0000000000000004.json")).unwrap(), RAW);
        assert_eq!(fs::read_to_string(staged.directory.join("revision-0000000000000005.json")).unwrap(), new_raw);
        assert!(!staged.directory.join(crate::MANIFEST_NAME).exists());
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
        assert!(matches!(stage_with(&c.data, ID, &c.dest, &plan.inventory_sha256, |dir| {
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
        assert!(matches!(stage_with(&c.data, ID, &c.dest, &plan.inventory_sha256, |_| {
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
