//! A narrow SHA-256 Git writer: one fixed reference tree, no shell, hooks,
//! remotes, index, repository discovery or customer-defined source files.
use super::{redirected, WorkspaceError};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const CONFIG: &[u8] =
    b"[core]\n\trepositoryformatversion = 1\n\tbare = true\n[extensions]\n\tobjectformat = sha256\n";
const HEAD: &[u8] = b"ref: refs/heads/referencia\n";
const INDEX: &[u8] = b"<!doctype html>\n<html lang=\"es\">\n<meta charset=\"utf-8\">\n<title>Referencia F\xc3\xa1bricaTech</title>\n<main><h1>Referencia local</h1><p>Este archivo es una base de prueba, no el producto generado.</p></main>\n</html>\n";
pub(crate) mod history;

const REPO: &str = "referencia.git";
pub(super) const COPY: &str = "referencia-recuperada.html";

fn object(kind: &str, contents: &[u8]) -> (String, [u8; 32], Vec<u8>) {
    let mut bytes = format!("{kind} {}\0", contents.len()).into_bytes();
    bytes.extend_from_slice(contents);
    let sha = Sha256::digest(&bytes);
    (format!("{sha:x}"), sha.into(), bytes)
}

fn dir(parent: &Path, name: &str, create: bool) -> Result<PathBuf, WorkspaceError> {
    let path = parent.join(name);
    if create {
        fs::create_dir(&path).map_err(conflict_if_exists)?;
    }
    let meta = fs::symlink_metadata(&path)?;
    if !meta.is_dir() || redirected(&meta) || fs::canonicalize(&path)?.parent() != Some(parent) {
        return Err(WorkspaceError::CheckpointConflict);
    }
    fs::canonicalize(path).map_err(Into::into)
}

fn conflict_if_exists(error: std::io::Error) -> WorkspaceError {
    if error.kind() == std::io::ErrorKind::AlreadyExists {
        WorkspaceError::CheckpointConflict
    } else {
        WorkspaceError::Io
    }
}

fn file(parent: &Path, name: &str, payload: &[u8], create: bool) -> Result<(), WorkspaceError> {
    let path = parent.join(name);
    if create {
        let mut out = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(path)
            .map_err(conflict_if_exists)?;
        out.write_all(payload)?;
        out.sync_all()?;
    } else {
        let meta = fs::symlink_metadata(&path)?;
        if !meta.is_file() || redirected(&meta) || meta.len() != payload.len() as u64 {
            return Err(WorkspaceError::CheckpointConflict);
        }
        let mut actual = Vec::new();
        File::open(path)?.take((payload.len() + 1) as u64).read_to_end(&mut actual)?;
        if actual != payload {
            return Err(WorkspaceError::CheckpointConflict);
        }
    }
    Ok(())
}
fn zipped(bytes: &[u8]) -> Result<Vec<u8>, WorkspaceError> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(bytes)?;
    encoder.finish().map_err(Into::into)
}

fn prove_publication(
    source: &Path,
    link: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
) -> Result<(), WorkspaceError> {
    let name = format!(".fabricatech-preflight-{}", uuid::Uuid::new_v4());
    let scratch = dir(source, &name, true).map_err(|_| WorkspaceError::CheckpointStorage)?;
    let from = scratch.join("origen");
    let to = scratch.join("destino");
    let result = (|| -> Result<(), WorkspaceError> {
        file(&scratch, "origen", b"FT", true)?;
        link(&from, &to)?;
        file(&scratch, "destino", b"FT", false)?;
        Ok(())
    })();
    // The exclusively created probe contains no project content. Do not
    // recursively remove anything, even if a different process modified it.
    if dir(source, &name, false).is_err() {
        return Err(WorkspaceError::CheckpointStorage);
    }
    for path in [to, from] {
        match fs::remove_file(path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err(WorkspaceError::CheckpointStorage),
        }
    }
    fs::remove_dir(scratch).map_err(|_| WorkspaceError::CheckpointStorage)?;
    result.map_err(|_| WorkspaceError::CheckpointStorage)
}

pub(crate) fn check_publication_storage(source: &Path) -> Result<(), WorkspaceError> {
    prove_publication(source, |from, to| fs::hard_link(from, to))
}

fn check_seed_destination(source: &Path, project_id: &str) -> Result<(), WorkspaceError> {
    for entry in fs::read_dir(source)? {
        // Coexist only with a verified list history for this project. A directory
        // named like our history is not sufficient proof that we own it.
        if entry?.file_name() != history::REPO
            || !history::list(&|| Ok(source.to_path_buf()), project_id)
                .is_ok_and(|versions| !versions.is_empty())
        {
            return Err(WorkspaceError::CheckpointConflict);
        }
    }
    Ok(())
}

fn checkpoint_with(
    check_source: &impl Fn() -> Result<PathBuf, WorkspaceError>,
    seed_project: Option<&str>,
    preflight: impl FnOnce(&Path) -> Result<(), WorkspaceError>,
) -> Result<Option<String>, WorkspaceError> {
    let source = check_source()?;
    let create = match fs::symlink_metadata(source.join(REPO)) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let Some(project_id) = seed_project else { return Ok(None); };
            check_seed_destination(&source, project_id)?;
            true
        }
        Ok(_) => false, // Existing directories are only ever read and checked.
        Err(e) => return Err(e.into()),
    };
    if let (true, Some(project_id)) = (create, seed_project) {
        preflight(&source)?;
        if check_source()? != source {
            return Err(WorkspaceError::WorktreeUnavailable);
        }
        check_seed_destination(&source, project_id)?;
    }
    let (blob_id, blob_raw, blob) = object("blob", INDEX);
    let mut entry = b"100644 index.html\0".to_vec();
    entry.extend_from_slice(&blob_raw);
    let (tree_id, _, tree) = object("tree", &entry);
    let note = format!(
        "tree {tree_id}\nauthor FabricaTech <local@fabricatech.invalid> 0 +0000\ncommitter FabricaTech <local@fabricatech.invalid> 0 +0000\n\nReferencia web local v1\n"
    );
    let (commit_id, _, commit) = object("commit", note.as_bytes());
    let repo = dir(&source, REPO, create)?;
    let objects = dir(&repo, "objects", create)?;
    let refs = dir(&repo, "refs", create)?;
    let heads = dir(&refs, "heads", create)?;
    for (hash, payload) in [(blob_id, blob), (tree_id, tree), (commit_id.clone(), commit)] {
        let (prefix, tail) = hash.split_at(2);
        // The rare shared two-character prefix is expected for objects we just created.
        let bucket = dir(&objects, prefix, create && !objects.join(prefix).exists())?;
        file(&bucket, tail, &zipped(&payload)?, create)?;
    }
    file(&repo, "config", CONFIG, create)?;
    file(&repo, "HEAD", HEAD, create)?;
    let branch = format!("{commit_id}\n");
    if check_source()? != source || dir(&dir(&dir(&source, REPO, false)?, "refs", false)?, "heads", false)? != heads {
        return Err(WorkspaceError::WorktreeUnavailable);
    }
    // Publish the reference last. An interrupted creation is never reported as
    // successful or repaired in place by overwriting potentially foreign data.
    if create {
        file(&heads, ".referencia-pendiente", branch.as_bytes(), true)?;
        fs::hard_link(heads.join(".referencia-pendiente"), heads.join("referencia"))
            .map_err(conflict_if_exists)?;
        let _ = fs::remove_file(heads.join(".referencia-pendiente"));
    } else {
        file(&heads, "referencia", branch.as_bytes(), false)?;
    }
    Ok(Some(commit_id))
}

pub(super) fn seed(check: &impl Fn() -> Result<PathBuf, WorkspaceError>, project_id: &str) -> Result<String, WorkspaceError> {
    checkpoint_with(check, Some(project_id), check_publication_storage)?.ok_or(WorkspaceError::CheckpointConflict)
}

pub(super) fn inspect(check: &impl Fn() -> Result<PathBuf, WorkspaceError>) -> Result<Option<String>, WorkspaceError> {
    checkpoint_with(check, None, |_| Ok(()))
}

pub(super) fn recover(check: &impl Fn() -> Result<PathBuf, WorkspaceError>) -> Result<(), WorkspaceError> {
    let source = check()?;
    inspect(check)?.ok_or(WorkspaceError::CheckpointConflict)?;
    let (hash, _, expected) = object("blob", INDEX);
    let (prefix, tail) = hash.split_at(2);
    let bucket = dir(&dir(&dir(&source, REPO, false)?, "objects", false)?, prefix, false)?;
    let path = bucket.join(tail);
    let metadata = fs::symlink_metadata(&path)?;
    if redirected(&metadata) || !metadata.is_file() || metadata.len() > 1024 {
        return Err(WorkspaceError::CheckpointConflict);
    }
    let mut decoded = Vec::new();
    ZlibDecoder::new(File::open(path)?.take(1025))
        .take((expected.len() + 1) as u64)
        .read_to_end(&mut decoded)?;
    if decoded != expected || check()? != source {
        return Err(WorkspaceError::CheckpointConflict);
    }
    let header = decoded.iter().position(|&byte| byte == 0).ok_or(WorkspaceError::CheckpointConflict)?;
    let pending = format!(".referencia-copia-{}", uuid::Uuid::new_v4());
    file(&source, &pending, &decoded[header + 1..], true)?;
    let result = if check().is_ok_and(|current| current == source) {
        fs::hard_link(source.join(&pending), source.join(COPY)).map_err(conflict_if_exists)
    } else {
        Err(WorkspaceError::WorktreeUnavailable)
    };
    if check().is_ok_and(|current| current == source) { let _ = fs::remove_file(source.join(pending)); }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsupported_publication_leaves_no_repo_and_allows_a_retry() {
        let temp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&temp).unwrap();
        let root = temp.canonicalize().unwrap();
        let check = || Ok(root.clone());
        let failed = checkpoint_with(&check, Some("test-project"), |path| {
            prove_publication(path, |_, _| Err(std::io::ErrorKind::Unsupported.into()))
        });
        assert!(matches!(failed, Err(WorkspaceError::CheckpointStorage)));
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        assert!(seed(&check, "test-project").is_ok());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creates_a_real_commit_and_preserves_the_reference_on_repeat() {
        let temp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&temp).unwrap();
        let root = temp.canonicalize().unwrap();
        assert_eq!(inspect(&|| Ok(root.clone())).unwrap(), None);
        assert!(!root.join(REPO).exists());
        assert!(recover(&|| Ok(root.clone())).is_err());
        let id = seed(&|| Ok(root.clone()), "test-project").unwrap();
        assert_eq!(id.len(), 64);
        assert_eq!(seed(&|| Ok(root.clone()), "test-project").unwrap(), id);
        // Dev test only. Production never launches Git.
        if std::process::Command::new("git").arg("--version").output().is_ok() {
            let run = |args: &[&str]| {
                let result = std::process::Command::new("git")
                    .arg("--git-dir").arg(temp.join(REPO))
                    .env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", if cfg!(windows) { "NUL" } else { "/dev/null" })
                    .args(args).output().unwrap();
                assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
                result.stdout
            };
            run(&["fsck", "--strict"]);
            assert_eq!(run(&["rev-parse", "HEAD"]), format!("{id}\n").as_bytes());
            assert_eq!(run(&["show", "HEAD:index.html"]), INDEX);
        }
        assert_eq!(inspect(&|| Ok(root.clone())).unwrap().as_deref(), Some(id.as_str()));
        recover(&|| Ok(root.clone())).unwrap();
        assert_eq!(fs::read(root.join(COPY)).unwrap(), INDEX);
        fs::write(root.join(COPY), b"user changes").unwrap();
        assert!(recover(&|| Ok(root.clone())).is_err());
        assert_eq!(fs::read(root.join(COPY)).unwrap(), b"user changes");
        fs::write(root.join(REPO).join("refs/heads/referencia"), b"foreign\n").unwrap();
        assert!(seed(&|| Ok(root.clone()), "test-project").is_err());
        assert_eq!(fs::read(root.join(REPO).join("refs/heads/referencia")).unwrap(), b"foreign\n");
        fs::remove_dir_all(temp).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_redirected_repository() {
        let temp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&temp).unwrap();
        let root = temp.canonicalize().unwrap();
        fs::create_dir(root.join("elsewhere")).unwrap();
        std::os::unix::fs::symlink(root.join("elsewhere"), root.join(REPO)).unwrap();
        assert!(matches!(seed(&|| Ok(root.clone()), "test-project"), Err(WorkspaceError::CheckpointConflict)));
        assert_eq!(fs::read_dir(root.join("elsewhere")).unwrap().count(), 0);
        fs::remove_dir_all(temp).unwrap();
    }

    #[test]
    fn leaves_an_occupied_or_incomplete_folder_unchanged() {
        let temp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&temp).unwrap();
        let root = temp.canonicalize().unwrap();
        fs::write(root.join("own.txt"), b"user").unwrap();
        assert!(seed(&|| Ok(root.clone()), "test-project").is_err());
        assert!(!root.join(REPO).exists());
        fs::create_dir(root.join(REPO)).unwrap();
        assert!(seed(&|| Ok(root.clone()), "test-project").is_err());
        assert_eq!(fs::read_dir(root.join(REPO)).unwrap().count(), 0);
        assert_eq!(fs::read(root.join("own.txt")).unwrap(), b"user");
        fs::remove_dir_all(temp).unwrap();
    }
}
