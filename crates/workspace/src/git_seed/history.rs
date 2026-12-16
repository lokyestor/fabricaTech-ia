//! Append-only, local SHA-256 Git history for the deterministic Web recipe.
//! The app does not invoke Git or accept caller paths/file names/HTML.
use super::{dir, file, object, prove_publication, zipped, CONFIG};
use crate::{redirected, web_revision::{self, WebRevision}, WorkspaceError as E};
use flate2::read::ZlibDecoder;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{fs, io::{self, Read}, path::{Path, PathBuf}};

pub(super) const REPO: &str = "versiones-web.git";
const LIMIT: usize = 24;
const WRITE_GUARD: &str = ".ft-versiones-en-curso";
const MAX_ENCODED: usize = 256 * 1024;
const AUTHOR: &str = "FabricaTech <local@fabricatech.invalid> 0 +0000";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all="camelCase")]
pub struct Version {
    pub revision: u64,
    pub commit: String,
    pub html_sha256: String,
}

type Check<'a> = &'a dyn Fn() -> Result<PathBuf,E>;

fn oid(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|x| matches!(x, b'0'..=b'9' | b'a'..=b'f'))
}
fn name(revision: u64) -> String { format!("r{revision:016}") }

fn bytes(path: &Path, limit: usize) -> Result<Vec<u8>,E> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() || redirected(&meta) || meta.len() > limit as u64 {
        return Err(E::Integrity);
    }
    let mut raw = Vec::new();
    fs::File::open(path)?.take((limit+1) as u64).read_to_end(&mut raw)?;
    if raw.len() > limit { return Err(E::TooLarge); }
    Ok(raw)
}
fn hash(bytes: &[u8]) -> String { format!("{:x}", Sha256::digest(bytes)) }

fn read_object(objects: &Path, id: &str, kind: &str, limit: usize) -> Result<Vec<u8>,E> {
    if !oid(id) { return Err(E::Integrity); }
    let (prefix, tail) = id.split_at(2);
    let folder = dir(objects, prefix, false)?;
    let compressed = bytes(&folder.join(tail), MAX_ENCODED)?;
    let mut raw = Vec::new();
    ZlibDecoder::new(compressed.as_slice()).take((limit+64) as u64).read_to_end(&mut raw)?;
    let sep = raw.iter().position(|&x| x == 0).ok_or(E::Integrity)?;
    let body = &raw[sep+1..];
    if body.len() > limit || raw[..sep] != *format!("{kind} {}",body.len()).as_bytes() || hash(&raw) != id {
        return Err(E::Integrity);
    }
    Ok(body.to_vec())
}

fn install(from: &Path, to: &Path, data: &[u8]) -> Result<(),E> {
    let temp = format!(".ft-pending-{}", uuid::Uuid::new_v4());
    file(from, &temp, data, true)?;
    let pending = from.join(temp);
    let result = fs::hard_link(&pending,to);
    let _ = fs::remove_file(pending);
    result.map_err(|e| if e.kind()==io::ErrorKind::AlreadyExists { E::CheckpointConflict } else { E::Io })
}
fn save_object(repo: &Path, objects: &Path, kind: &str, body: &[u8]) -> Result<(String,[u8;32]),E> {
    let (id, raw_hash, raw) = object(kind,body);
    let (prefix,tail) = id.split_at(2);
    let bucket = match dir(objects,prefix,true) {
        Err(E::CheckpointConflict) => dir(objects,prefix,false)?,
        other => other?,
    };
    match install(repo,&bucket.join(tail),&zipped(&raw)?) {
        Ok(()) => {},
        Err(E::CheckpointConflict) if read_object(objects,&id,kind,body.len())? == body => {},
        Err(e) => return Err(e),
    }
    Ok((id,raw_hash))
}

fn tree(index: [u8;32], input: [u8;32]) -> Vec<u8> {
    [b"100644 index.html\0".as_slice(), &index, b"100644 receta.json\0", &input].concat()
}

fn commit(tree: &str, parent: Option<&str>, rev: u64) -> String {
    let parent = parent.map(|id| format!("parent {id}\n")).unwrap_or_default();
    format!("tree {tree}\n{parent}author {AUTHOR}\ncommitter {AUTHOR}\n\nSalida web revision {rev}\n")
}

struct Repo { root: PathBuf, objects: PathBuf, heads: PathBuf }
fn open(source: &Path, init: Option<u64>) -> Result<Repo,E> {
    let root = dir(source, REPO, init.is_some())?;
    let objects = dir(&root,"objects",init.is_some())?;
    let refs = dir(&root,"refs",init.is_some())?;
    let heads = dir(&refs,"heads",init.is_some())?;
    file(&root,"config",CONFIG,init.is_some())?;
    if let Some(rev) = init {
        file(&root,"HEAD",format!("ref: refs/heads/{}\n",name(rev)).as_bytes(),true)?;
    }
    Ok(Repo { root,objects,heads })
}
fn present(source: &Path) -> Result<bool,E> {
    match fs::symlink_metadata(source.join(REPO)) {
        Ok(_) => Ok(true),
        Err(e) if e.kind()==io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

struct Verified { row: Version, artifact: WebRevision }
fn verify(repo: &Repo, id: &str) -> Result<Vec<Verified>,E> {
    let mut numbers = Vec::new();
    for item in fs::read_dir(&repo.heads)? {
        if numbers.len() == LIMIT { return Err(E::HistoryLimit); }
        let file = item?.file_name();
        let label = file.to_str().ok_or(E::Integrity)?;
        let rev: u64 = label.strip_prefix('r').ok_or(E::Integrity)?.parse().map_err(|_| E::Integrity)?;
        if rev == 0 || name(rev) != label { return Err(E::Integrity); }
        numbers.push(rev);
    }
    numbers.sort_unstable();
    let first = *numbers.first().ok_or(E::IncompleteHistory)?;
    file(&repo.root,"HEAD",format!("ref: refs/heads/{}\n",name(first)).as_bytes(),false)?;
    let mut versions: Vec<Verified> = Vec::with_capacity(numbers.len());
    for revision in numbers {
        let raw_ref = bytes(&repo.heads.join(name(revision)),65)?;
        let ref_str = std::str::from_utf8(&raw_ref).map_err(|_| E::Integrity)?;
        let commit_id = ref_str.strip_suffix('\n').filter(|s| oid(s)).ok_or(E::Integrity)?;
        let raw_commit = read_object(&repo.objects,commit_id,"commit",512)?;
        let commit_text = std::str::from_utf8(&raw_commit).map_err(|_| E::Integrity)?;
        let tree_id = commit_text.lines().next().and_then(|s| s.strip_prefix("tree ")).filter(|s| oid(s)).ok_or(E::Integrity)?;
        let expected_parent = versions.last().map(|v| v.row.commit.as_str());
        if commit_text != commit(tree_id,expected_parent,revision) { return Err(E::Integrity); }
        let raw_tree = read_object(&repo.objects,tree_id,"tree",128)?;
        let index_key = b"100644 index.html\0";
        let recipe_key = b"100644 receta.json\0";
        let end_index = index_key.len()+32;
        if raw_tree.len() != end_index+recipe_key.len()+32 || !raw_tree.starts_with(index_key)
            || !raw_tree[end_index..].starts_with(recipe_key) { return Err(E::Integrity); }
        let hex = |s: &[u8]| s.iter().map(|b| format!("{b:02x}")).collect::<String>();
        let input_id = hex(&raw_tree[raw_tree.len()-32..]);
        let html_id = hex(&raw_tree[index_key.len()..end_index]);
        let recipe = read_object(&repo.objects,&input_id,"blob",web_revision::MAX_RECIPE_BYTES)?;
        let artifact = web_revision::rebuild(&recipe)?;
        if artifact.project_id()!=id || artifact.revision()!=revision { return Err(E::DifferentProject); }
        let html = read_object(&repo.objects,&html_id,"blob",web_revision::MAX_HTML_BYTES)?;
        if html != artifact.html() { return Err(E::Integrity); }
        versions.push(Verified { row: Version { revision, commit: commit_id.into(), html_sha256: artifact.html_sha256() },artifact });
    }
    Ok(versions)
}
pub(crate) fn list(check: Check, id: &str) -> Result<Vec<Version>,E> {
    let source = check()?;
    if !present(&source)? { return Ok(Vec::new()); }
    Ok(verify(&open(&source,None)?,id)?.into_iter().map(|v| v.row).collect())
}
// Serialize fixed writes across app instances, not only windows. A stale
// guard after termination blocks new writes rather than guessing ownership.
struct WriteGuard(PathBuf);
impl Drop for WriteGuard {
    fn drop(&mut self) { let _ = fs::remove_dir(&self.0); }
}

pub(crate) fn append(check: Check, artifact: &WebRevision) -> Result<Version,E> {
    let source = check()?;
    let _guard = WriteGuard(dir(&source,WRITE_GUARD,true)?);
    let revision = artifact.revision();
    let known = if present(&source)? { Some(open(&source,None)?) } else { None };
    let versions = match &known { Some(r) => verify(r,artifact.project_id())?, None => Vec::new() };
    if let Some(last) = versions.last() {
        if last.row.revision == revision && last.artifact.source_json() == artifact.source_json() {
            return Ok(last.row.clone());
        }
        if last.row.revision >= revision { return Err(E::HistoryConflict); }
    }
    if versions.len() >= LIMIT { return Err(E::HistoryLimit); }
    prove_publication(&source, |a,b| fs::hard_link(a,b))?;
    if check()? != source { return Err(E::WorktreeUnavailable); }
    let repo = match known { Some(r) => r, None => open(&source,Some(revision))? };
    let (_,index) = save_object(&repo.root,&repo.objects,"blob",artifact.html())?;
    let (_,input) = save_object(&repo.root,&repo.objects,"blob",artifact.source_json())?;
    let (tree_id,_) = save_object(&repo.root,&repo.objects,"tree",&tree(index,input))?;
    let parent = versions.last().map(|v| v.row.commit.as_str());
    let (id,_) = save_object(&repo.root,&repo.objects,"commit",commit(&tree_id,parent,revision).as_bytes())?;
    if check()? != source { return Err(E::WorktreeUnavailable); }
    if !versions.is_empty() && list(check,artifact.project_id())? != versions.into_iter().map(|v| v.row).collect::<Vec<_>>() {
        return Err(E::HistoryConflict);
    }
    install(&repo.root,&repo.heads.join(name(revision)),format!("{id}\n").as_bytes())?;
    let row = list(check,artifact.project_id())?.pop().ok_or(E::Integrity)?;
    if row.commit != id { return Err(E::HistoryConflict); }
    Ok(row)
}
pub(crate) fn recover(check: Check, id: &str, revision: u64, expected_commit: &str) -> Result<String,E> {
    let source = check()?;
    let version = verify(&open(&source,None)?,id)?.into_iter()
        .find(|v| v.row.revision == revision && v.row.commit == expected_commit)
        .ok_or(E::HistoryConflict)?;
    if check()? != source { return Err(E::WorktreeUnavailable); }
    let name = format!("web-recuperada-r{revision}.html");
    install(&source,&source.join(&name),version.artifact.html())?;
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "local-12345678-1234-1234-1234-123456789012";
    fn test_artifact(revision:u64,text:&str) -> WebRevision {
        let json = format!(r#"{{"schema":1,"projectId":"{ID}","revision":{revision},"name":"Prueba","requirements":[{{"line":1,"text":"{text}"}}]}}"#);
        web_revision::rebuild(json.as_bytes()).unwrap()
    }

    #[test]
    fn reserves_a_single_writer_and_never_uses_a_foreign_directory() {
        let tmp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&tmp).unwrap();
        let root = tmp.canonicalize().unwrap();
        let check = || Ok(root.clone());
        fs::create_dir(root.join(WRITE_GUARD)).unwrap();
        assert!(matches!(append(&check,&test_artifact(1,"Catálogo")),Err(E::CheckpointConflict)));
        assert!(!root.join(REPO).exists());
        assert!(root.join(WRITE_GUARD).exists());
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn two_real_git_commits_and_non_destructive_recovery() {
        let tmp = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&tmp).unwrap();
        let root = tmp.canonicalize().unwrap();
        let check = || Ok(root.clone());
        let a = test_artifact(1,"Consultar catálogo");
        let b = test_artifact(3,"Consultar ofertas");
        assert!(list(&check,ID).unwrap().is_empty());
        let first = append(&check,&a).unwrap();
        let second = append(&check,&b).unwrap();
        assert_ne!(first.commit,second.commit);
        assert_eq!(second,append(&check,&b).unwrap());
        assert!(matches!(append(&check,&a),Err(E::HistoryConflict)));
        let actual = list(&check,ID).unwrap();
        assert_eq!(actual,[first.clone(),second.clone()]);
        let restored = recover(&check,ID,1,&first.commit).unwrap();
        assert_eq!(fs::read(root.join(&restored)).unwrap(),a.html());
        assert!(recover(&check,ID,1,&first.commit).is_err());
        assert!(recover(&check,ID,3,&first.commit).is_err());
        assert_eq!(list(&check,ID).unwrap(),actual);
        if std::process::Command::new("git").arg("--version").output().is_ok() {
            let run = |args: &[&str]| {
                let result = std::process::Command::new("git").arg("--git-dir").arg(tmp.join(REPO))
                    .env("GIT_CONFIG_NOSYSTEM","1").env("GIT_CONFIG_GLOBAL",if cfg!(windows) { "NUL" } else { "/dev/null" })
                    .args(args).output().unwrap();
                assert!(result.status.success(),"{}",String::from_utf8_lossy(&result.stderr));
                result.stdout
            };
            run(&["fsck","--strict"]);
            assert_eq!(run(&["rev-parse",&format!("{}^",second.commit)]),format!("{}\n",first.commit).as_bytes());
            assert_eq!(run(&["show",&format!("{}:index.html",second.commit)]),b.html());
        }
        let latest = root.join(REPO).join("refs/heads").join(name(3));
        fs::write(latest,format!("{}\n",first.commit)).unwrap();
        assert!(list(&check,ID).is_err());
        assert!(recover(&check,ID,3,&second.commit).is_err());
        fs::remove_dir_all(tmp).unwrap();
    }
}
