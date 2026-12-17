//! Available bytes for the calling process on an already selected filesystem.
use crate::WorkspaceError;
use std::path::Path;

#[cfg(windows)]
pub(crate) fn available_bytes(path: &Path) -> Result<u64, WorkspaceError> {
    use std::{os::windows::ffi::OsStrExt, ptr::null_mut};
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let mut directory: Vec<u16> = path.as_os_str().encode_wide().collect();
    if directory.contains(&0) { return Err(WorkspaceError::CapacityUnavailable); }
    directory.push(0);
    let mut available = 0u64;
    // The input is a live, terminated UTF-16 buffer and the output is writable.
    let ok = unsafe { GetDiskFreeSpaceExW(directory.as_ptr(), &mut available, null_mut(), null_mut()) };
    if ok == 0 { Err(WorkspaceError::CapacityUnavailable) } else { Ok(available) }
}

#[cfg(unix)]
pub(crate) fn available_bytes(path: &Path) -> Result<u64, WorkspaceError> {
    use std::{ffi::CString, mem::MaybeUninit, os::unix::ffi::OsStrExt};

    let directory = CString::new(path.as_os_str().as_bytes()).map_err(|_| WorkspaceError::CapacityUnavailable)?;
    let mut stats = MaybeUninit::<libc::statvfs>::uninit();
    // The output is only read when statvfs reports success.
    if unsafe { libc::statvfs(directory.as_ptr(), stats.as_mut_ptr()) } != 0 {
        return Err(WorkspaceError::CapacityUnavailable);
    }
    let stats = unsafe { stats.assume_init() };
    if stats.f_frsize == 0 { return Err(WorkspaceError::CapacityUnavailable); }
    u64::try_from(u128::from(stats.f_bavail) * u128::from(stats.f_frsize))
        .map_err(|_| WorkspaceError::CapacityUnavailable)
}

#[cfg(not(any(unix, windows)))]
pub(crate) fn available_bytes(_: &Path) -> Result<u64, WorkspaceError> {
    Err(WorkspaceError::CapacityUnavailable)
}
