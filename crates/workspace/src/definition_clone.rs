//! Read-only first stage of managed copy. Includes only the linked definition
//! history: no catalog, code, policies, credentials, or unrelated filesystem files.
use crate::{collect_definition_history, folder_links, WorkspaceError, MANIFEST_LIMIT};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs, path::{Path, PathBuf}};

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
    let mut files = Vec::new();
    let history = collect_definition_history(&source, Some(id), |name, bytes, revision| {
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
    let available_bytes = measure(&dest)?;
    if available_bytes < required_bytes { return Err(WorkspaceError::CloneCapacity); }

    if folder_links::linked_catalog_root(data, id)?.as_ref() != Some(&source)
        || checked_destination(data, &source, selected)? != dest
    {
        return Err(WorkspaceError::CloneDestination);
    }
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
