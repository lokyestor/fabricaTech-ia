//! An optional second copy of the portable catalog data, not an HTML publisher.
//! The desktop caller must validate recipe reconstruction before saving or importing.

use super::{
    canonical_child, check_manifest, checked_root, open_project_folder, redirected, validate,
    valid_project_id, WorkspaceError, MANIFEST_NAME,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub const LIMIT_BYTES: usize = 256 * 1024;
const MAX_VERSIONS: usize = 10;
const MAX_REVISION: u64 = 9_007_199_254_740_991;
const KIND: &str = "fabricatech.catalog-history.v1";
pub(super) const DIRECTORY: &str = "respaldos-catalogo";
// Sort after the published names so rollback removes owned backups first.
pub(super) const COPY_PENDING: &str = "z-copia-catalogo-pendiente";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Backup {
    kind: String,
    data: BackupData,
    sha256: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct BackupData {
    project_id: String,
    versions: Vec<Version>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Version {
    version: usize,
    name: String,
    products: Vec<String>,
    receipt: Receipt,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Receipt {
    schema: u8,
    recipe: String,
    revision: u64,
    requirement_id: String,
    sha256: String,
}

fn valid_hash(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}

fn valid_receipt(r: &Receipt) -> bool {
    if r.schema != 1
        || r.recipe != "web.local-catalog-search-v1"
        || !(1..=MAX_REVISION).contains(&r.revision)
        || !valid_hash(&r.sha256)
    {
        return false;
    }
    let prefix = format!("REQ-R{}-L", r.revision);
    r.requirement_id.strip_prefix(&prefix).is_some_and(|line| {
        !line.starts_with('0')
            && line.len() <= 4
            && line.bytes().all(|c| c.is_ascii_digit())
            && line.parse::<u16>().is_ok_and(|n| (1..=8000).contains(&n))
    })
}

fn inspect(raw: &str, project_id: &str) -> Result<(usize, u64, String), WorkspaceError> {
    if raw.len() > LIMIT_BYTES {
        return Err(WorkspaceError::TooLarge);
    }
    let backup: Backup = serde_json::from_str(raw).map_err(|_| WorkspaceError::Invalid)?;
    let data = &backup.data;
    if backup.kind != KIND
        || !valid_project_id(&data.project_id)
        || !valid_hash(&backup.sha256)
        || !(1..=MAX_VERSIONS).contains(&data.versions.len())
    {
        return Err(WorkspaceError::Invalid);
    }
    if data.project_id != project_id {
        return Err(WorkspaceError::DifferentProject);
    }
    let mut highest = 0;
    for (i, v) in data.versions.iter().enumerate() {
        if v.version != i + 1
            || v.name.trim().is_empty()
            || v.name.encode_utf16().count() > 100
            || !(1..=50).contains(&v.products.len())
            || v.products.iter().any(|p| {
                let trimmed = p.trim_matches(|c: char| {
                    // ECMAScript trim whitespace and line terminators.
                    matches!(c, '\t'..='\r' | ' ' | '\u{00a0}' | '\u{1680}' |
                        '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' |
                        '\u{205f}' | '\u{3000}' | '\u{feff}')
                });
                p.is_empty()
                    || p != trimmed
                    || p.encode_utf16().count() > 120
                    || p.chars().any(|c| matches!(c, '\0'..='\u{001f}' | '\u{007f}'))
            })
            || !valid_receipt(&v.receipt)
        {
            return Err(WorkspaceError::Invalid);
        }
        highest = highest.max(v.receipt.revision);
    }
    let canonical = serde_json::to_vec(data).map_err(|_| WorkspaceError::Invalid)?;
    if format!("{:x}", Sha256::digest(canonical)) != backup.sha256 {
        return Err(WorkspaceError::Integrity);
    }
    Ok((data.versions.len(), highest, backup.sha256))
}

fn linked(root: &Path, project_id: &str, revision: u64) -> Result<PathBuf, WorkspaceError> {
    let folder = canonical_child(root)?;
    check_manifest(&folder.join(MANIFEST_NAME), project_id)?;
    let history = open_project_folder(root)?;
    if history.skipped > 0 {
        return Err(WorkspaceError::IncompleteHistory);
    }
    let saved = validate(&history.latest_raw)?.payload;
    if saved.source_id != project_id {
        return Err(WorkspaceError::DifferentProject);
    }
    if saved.source_revision < revision {
        return Err(WorkspaceError::HistoryConflict);
    }
    Ok(folder)
}

pub(super) fn directory(folder: &Path) -> Result<PathBuf, WorkspaceError> {
    let path = folder.join(DIRECTORY);
    let meta = fs::symlink_metadata(&path)?;
    if redirected(&meta) || !meta.is_dir() || fs::canonicalize(&path)?.parent() != Some(folder) {
        return Err(WorkspaceError::Destination);
    }
    match fs::symlink_metadata(path.join(COPY_PENDING)) {
        Ok(_) => return Err(WorkspaceError::Integrity),
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    Ok(path)
}

pub(super) fn name(count: usize) -> String {
    format!("historial-{count:02}.json")
}

/// Call only with the linked definition folder resolved by the native app.
/// Does not add or replace project definitions or accept a user-supplied filename.
/// An identical backup is idempotent; a different backup of the same size in versions conflicts.
pub fn save_catalog_mirror(
    selected_root: &Path,
    project_id: &str,
    raw: &str,
) -> Result<bool, WorkspaceError> {
    if !valid_project_id(project_id) {
        return Err(WorkspaceError::Invalid);
    }
    let (count, revision, hash) = inspect(raw, project_id)?;
    let root = checked_root(selected_root)?;
    let folder = linked(&root, project_id, revision)?;
    match fs::create_dir(folder.join(DIRECTORY)) {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    let dir = directory(&folder)?;
    let temp = dir.join(format!(".pending-{}", Uuid::new_v4()));
    let target = dir.join(name(count));
    let mut file = OpenOptions::new().write(true).create_new(true).open(&temp)?;
    let result = (|| {
        file.write_all(raw.as_bytes())?;
        file.sync_all()?;
        drop(file);
        if linked(&root, project_id, revision)? != folder || directory(&folder)? != dir {
            return Err(WorkspaceError::Destination);
        }
        match fs::hard_link(&temp, &target) {
            Ok(()) => Ok(true),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(false),
            Err(_) => Err(WorkspaceError::CheckpointStorage),
        }
    })();
    let _ = fs::remove_file(&temp);
    let created = result?;
    let saved = read_catalog_mirror(&root, project_id, count)?;
    if inspect(&saved, project_id)?.2 != hash {
        return Err(WorkspaceError::HistoryConflict);
    }
    Ok(created)
}

/// Read one immutable copy by version count, never a client-provided path.
/// The caller still reconstructs each recipe and verifies the resulting HTML hash.
pub fn read_catalog_mirror(
    selected_root: &Path,
    project_id: &str,
    count: usize,
) -> Result<String, WorkspaceError> {
    if !(1..=MAX_VERSIONS).contains(&count) || !valid_project_id(project_id) {
        return Err(WorkspaceError::Invalid);
    }
    let root = checked_root(selected_root)?;
    let folder = linked(&root, project_id, 1)?;
    let (raw, revision, _) = read_verified_slot(&directory(&folder)?, project_id, count)?;
    linked(&root, project_id, revision)?;
    Ok(raw)
}

/// Inventory the files a folder change would stop exposing through the old link.
/// Never returns names, products, paths or receipts to the caller.
pub(super) fn inventory_catalog_mirrors(
    root: &Path, project_id: &str, latest_definition: u64,
) -> Result<Vec<(usize, String)>, WorkspaceError> {
    let folder = canonical_child(root)?;
    check_manifest(&folder.join(MANIFEST_NAME), project_id)?;
    match fs::symlink_metadata(folder.join(DIRECTORY)) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.into()),
        Ok(_) => {}
    }
    let dir = directory(&folder)?;
    let mut slots = Vec::new();
    for (index, entry) in fs::read_dir(&dir)?.enumerate() {
        if index >= MAX_VERSIONS { return Err(WorkspaceError::HistoryLimit); }
        let entry = entry?;
        let file_name = entry.file_name();
        let count = (1..=MAX_VERSIONS).find(|count| file_name == std::ffi::OsStr::new(&name(*count)))
            .ok_or(WorkspaceError::Invalid)?;
        let (_, revision, hash) = read_verified_slot(&dir, project_id, count)?;
        if revision > latest_definition { return Err(WorkspaceError::HistoryConflict); }
        slots.push((count, hash));
    }
    if directory(&folder)? != dir { return Err(WorkspaceError::Destination); }
    slots.sort_unstable();
    Ok(slots)
}

pub(super) fn read_verified_slot(dir: &Path, project_id: &str, count: usize) -> Result<(String, u64, String), WorkspaceError> {
    let path = dir.join(name(count));
    let meta = fs::symlink_metadata(&path)?;
    if redirected(&meta) || !meta.is_file() {
        return Err(WorkspaceError::Destination);
    }
    if meta.len() > LIMIT_BYTES as u64 {
        return Err(WorkspaceError::TooLarge);
    }
    let mut bytes = Vec::new();
    File::open(path)?.take(LIMIT_BYTES as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > LIMIT_BYTES {
        return Err(WorkspaceError::TooLarge);
    }
    let raw = String::from_utf8(bytes).map_err(|_| WorkspaceError::Invalid)?;
    let (actual_count, revision, hash) = inspect(&raw, project_id)?;
    if actual_count != count {
        return Err(WorkspaceError::Integrity);
    }
    Ok((raw, revision, hash))
}

/// Inspect the fixed slots, returning only the copy with the most versions.
pub fn read_largest_catalog_mirror(
    selected_root: &Path,
    project_id: &str,
) -> Result<Option<String>, WorkspaceError> {
    if !valid_project_id(project_id) {
        return Err(WorkspaceError::Invalid);
    }
    let root = checked_root(selected_root)?;
    let folder = linked(&root, project_id, 1)?;
    match fs::symlink_metadata(folder.join(DIRECTORY)) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
        Ok(_) => {}
    }
    let dir = directory(&folder)?;
    for count in (1..=MAX_VERSIONS).rev() {
        match fs::symlink_metadata(dir.join(name(count))) {
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
            // A present but invalid higher slot is not treated as a missing copy.
            Ok(_) => return read_catalog_mirror(&root, project_id, count).map(Some),
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{prepare_project_folder, save_linked_revision};

    const ID: &str = "local-12345678-1234-1234-1234-123456789012";
    const POCKET: &str = include_str!("../../../tests/fixtures/catalog-mirror-1.json");
    const FULL: &str = include_str!("../../../tests/fixtures/catalog-mirror-2.json");
    const SNAPSHOT: &str = include_str!("../../../tests/fixtures/native-snapshot.json");

    struct Folder(PathBuf);
    impl Folder {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("catalog-mirror-test-{}", Uuid::new_v4()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn linked() -> Self {
            let this = Self::new();
            prepare_project_folder(&this.0, ID).unwrap();
            save_linked_revision(&this.0, SNAPSHOT).unwrap();
            this
        }
        fn copies(&self) -> PathBuf {
            self.0.join(".assembler").join(DIRECTORY)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn preserves_two_typescript_backups_without_changing_the_definition() {
        let folder = Folder::linked();
        assert!(save_catalog_mirror(&folder.0, ID, POCKET).unwrap());
        assert!(save_catalog_mirror(&folder.0, ID, FULL).unwrap());
        assert!(!save_catalog_mirror(&folder.0, ID, FULL).unwrap());
        assert_eq!(read_catalog_mirror(&folder.0, ID, 1).unwrap(), POCKET);
        assert_eq!(read_catalog_mirror(&folder.0, ID, 2).unwrap(), FULL);
        assert_eq!(fs::read_dir(folder.copies()).unwrap().count(), 2);
        assert_eq!(open_project_folder(&folder.0).unwrap().latest_raw, SNAPSHOT);
    }

    #[test]
    fn rejects_missing_foreign_and_stale_project_definitions() {
        let folder = Folder::new();
        assert!(save_catalog_mirror(&folder.0, ID, FULL).is_err());
        assert!(!folder.0.join(".assembler").exists());

        let foreign = format!("local-{}", Uuid::new_v4());
        prepare_project_folder(&folder.0, &foreign).unwrap();
        assert!(matches!(save_catalog_mirror(&folder.0, ID, FULL), Err(WorkspaceError::DifferentProject)));
        assert!(!folder.copies().exists());

        let stale = Folder::new();
        prepare_project_folder(&stale.0, ID).unwrap();
        let mut snapshot = validate(SNAPSHOT).unwrap();
        snapshot.payload.source_revision = 2;
        snapshot.sha256 = format!("{:x}", Sha256::digest(serde_json::to_vec(&snapshot.payload).unwrap()));
        save_linked_revision(&stale.0, &serde_json::to_string(&snapshot).unwrap()).unwrap();
        assert!(matches!(save_catalog_mirror(&stale.0, ID, FULL), Err(WorkspaceError::HistoryConflict)));
        assert!(!stale.copies().exists());
        assert!(save_catalog_mirror(&stale.0, ID, POCKET).unwrap());
    }

    #[test]
    fn rejects_invalid_payload_and_a_corrupted_or_misnamed_file() {
        let folder = Folder::linked();
        assert!(matches!(save_catalog_mirror(&folder.0, ID, &" ".repeat(LIMIT_BYTES + 1)), Err(WorkspaceError::TooLarge)));
        assert!(matches!(save_catalog_mirror(&folder.0, ID, &POCKET.replace("Café", "Sopa")), Err(WorkspaceError::Integrity)));
        assert!(matches!(save_catalog_mirror(&folder.0, ID, &POCKET.replace("\"name\":", "\"html\":\"<p>no</p>\",\"name\":")), Err(WorkspaceError::Invalid)));
        assert!(!folder.copies().exists());
        assert!(save_catalog_mirror(&folder.0, ID, POCKET).unwrap());
        fs::write(folder.copies().join(name(1)), FULL).unwrap();
        assert!(matches!(read_catalog_mirror(&folder.0, ID, 1), Err(WorkspaceError::Integrity)));
        fs::write(folder.copies().join(name(1)), POCKET.replace("Café", "Sopa")).unwrap();
        assert!(matches!(read_catalog_mirror(&folder.0, ID, 1), Err(WorkspaceError::Integrity)));
    }

    #[test]
    fn concurrent_different_copies_cannot_replace_each_other() {
        let folder = Folder::linked();
        let barrier = std::sync::Barrier::new(2);
        // An alternate valid backup with distinct canonical data and a valid backup hash.
        let mut other: serde_json::Value = serde_json::from_str(POCKET).unwrap();
        other["data"]["versions"][0]["products"][0] = "Miel".into();
        let data: BackupData = serde_json::from_value(other["data"].clone()).unwrap();
        other["sha256"] = format!("{:x}", Sha256::digest(serde_json::to_vec(&data).unwrap())).into();
        let other = serde_json::to_string(&other).unwrap();
        let results = std::thread::scope(|scope| {
            let first = scope.spawn(|| { barrier.wait(); save_catalog_mirror(&folder.0, ID, POCKET) });
            let second = scope.spawn(|| { barrier.wait(); save_catalog_mirror(&folder.0, ID, &other) });
            [first.join().unwrap(), second.join().unwrap()]
        });
        let a_won = matches!(results[0], Ok(true));
        assert!(matches!(results[usize::from(a_won)], Err(WorkspaceError::HistoryConflict)));
        assert!(matches!(results[usize::from(!a_won)], Ok(true)));
        assert_eq!(read_catalog_mirror(&folder.0, ID, 1).unwrap(), if a_won { POCKET } else { &other });
        assert_eq!(fs::read_dir(folder.copies()).unwrap().count(), 1);
    }

    #[test]
    fn desktop_resolves_only_the_active_definition_link() {
        use crate::folder_links::{activate, deactivate, linked_catalog_root};
        let app = Folder::new();
        let first = Folder::new();
        let second = Folder::new();
        assert!(linked_catalog_root(&app.0, ID).unwrap().is_none());
        activate(&app.0, &first.0, ID, SNAPSHOT).unwrap();
        let before = linked_catalog_root(&app.0, ID).unwrap().unwrap();
        assert_eq!(before, fs::canonicalize(&first.0).unwrap());
        activate(&app.0, &second.0, ID, SNAPSHOT).unwrap();
        assert_ne!(linked_catalog_root(&app.0, ID).unwrap().as_ref(), Some(&before));
        deactivate(&app.0, ID).unwrap();
        assert!(linked_catalog_root(&app.0, ID).unwrap().is_none());
        assert!(!first.copies().exists());
        assert!(!second.copies().exists());
    }

    #[test]
    fn selects_largest_copy_without_hiding_corruption_or_using_unrecognized_names() {
        let folder = Folder::linked();
        assert!(read_largest_catalog_mirror(&folder.0, ID).unwrap().is_none());
        fs::create_dir(folder.copies()).unwrap();
        fs::write(folder.copies().join("historial-11.json"), FULL).unwrap();
        assert!(read_largest_catalog_mirror(&folder.0, ID).unwrap().is_none());
        assert!(save_catalog_mirror(&folder.0, ID, POCKET).unwrap());
        assert_eq!(read_largest_catalog_mirror(&folder.0, ID).unwrap().as_deref(), Some(POCKET));
        assert!(save_catalog_mirror(&folder.0, ID, FULL).unwrap());
        assert_eq!(read_largest_catalog_mirror(&folder.0, ID).unwrap().as_deref(), Some(FULL));
        fs::write(folder.copies().join(name(2)), FULL.replace("Pan", "Sal")).unwrap();
        assert!(matches!(read_largest_catalog_mirror(&folder.0, ID), Err(WorkspaceError::Integrity)));
        assert_eq!(read_catalog_mirror(&folder.0, ID, 1).unwrap(), POCKET);
    }

    #[cfg(unix)]
    #[test]
    fn refuses_redirected_copy_directory_and_file() {
        use std::os::unix::fs::symlink;
        let folder = Folder::linked();
        let foreign = Folder::new();
        let outside = foreign.0.join("original.json");
        fs::write(&outside, POCKET).unwrap();
        symlink(&foreign.0, folder.copies()).unwrap();
        assert!(matches!(save_catalog_mirror(&folder.0, ID, POCKET), Err(WorkspaceError::Destination)));
        fs::remove_file(folder.copies()).unwrap();
        fs::create_dir(folder.copies()).unwrap();
        symlink(&outside, folder.copies().join(name(1))).unwrap();
        assert!(matches!(read_catalog_mirror(&folder.0, ID, 1), Err(WorkspaceError::Destination)));
        assert!(matches!(save_catalog_mirror(&folder.0, ID, POCKET), Err(WorkspaceError::Destination)));
        assert_eq!(fs::read_to_string(&outside).unwrap(), POCKET);
    }
}
