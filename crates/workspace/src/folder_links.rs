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
    if create { fs::create_dir_all(data)?; }
    let root=match checked_root(data) {
        Ok(root)=>root,
        Err(_) if !create && matches!(fs::symlink_metadata(data), Err(e) if e.kind()==std::io::ErrorKind::NotFound)=>return Ok(None),
        Err(e)=>return Err(e),
    };
    let store=root.join(STORE_DIR);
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

// The caller must get selected_root from the user through the native chooser.
pub fn activate(data:&Path, selected_root:&Path, id:&str, raw:&str)->Result<(),WorkspaceError>{
    if !valid_project_id(id)||raw.len()>LIMIT_BYTES||validate(raw)?.payload.source_id!=id{return Err(WorkspaceError::Invalid);}
    let root=checked_root(selected_root)?;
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
