use std::fs::{File, OpenOptions};
use std::io;
use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
use std::path::{Component, Path, PathBuf};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, DELETE, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_BASIC_INFO, FILE_DISPOSITION_INFO, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_ID_INFO, FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE,
    FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_STANDARD_INFO, FileBasicInfo, FileDispositionInfo,
    FileIdInfo, FileStandardInfo, GetFileInformationByHandle, GetFileInformationByHandleEx,
    SetFileInformationByHandle,
};

fn open(path: &Path, access: u32, share: u32) -> io::Result<File> {
    OpenOptions::new()
        .access_mode(access)
        .share_mode(share)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(path)
}

fn info<T: Default>(file: &File, class: i32) -> io::Result<T> {
    let mut info = T::default();
    let ok = unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            class,
            (&mut info as *mut T).cast(),
            size_of::<T>() as u32,
        )
    };
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(info)
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub(crate) enum FileId {
    Extended(u64, [u8; 16]),
    Legacy(u32, u64),
}

fn file_id(file: &File) -> io::Result<FileId> {
    match info::<FILE_ID_INFO>(file, FileIdInfo) {
        Ok(info) => Ok(FileId::Extended(
            info.VolumeSerialNumber,
            info.FileId.Identifier,
        )),
        Err(_) => {
            let mut info = BY_HANDLE_FILE_INFORMATION::default();
            if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
                return Err(io::Error::last_os_error());
            }
            let index = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
            Ok(FileId::Legacy(info.dwVolumeSerialNumber, index))
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct FileState {
    pub(crate) id: FileId,
    pub(crate) size: u64,
    pub(crate) allocation: u64,
    pub(crate) links: u32,
    modified: i64,
    changed: i64,
}

fn read_file_state(file: &File) -> io::Result<FileState> {
    let basic: FILE_BASIC_INFO = info(file, FileBasicInfo)?;
    if basic.FileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY) != 0 {
        return Err(io::Error::other("已跳过链接或非普通文件"));
    }
    let id = file_id(file)?;
    let size: FILE_STANDARD_INFO = info(file, FileStandardInfo)?;
    Ok(FileState {
        id,
        size: size.EndOfFile.max(0) as u64,
        allocation: size.AllocationSize.max(0) as u64,
        links: size.NumberOfLinks,
        modified: basic.LastWriteTime,
        changed: basic.ChangeTime,
    })
}

pub(crate) fn file_state(path: &Path) -> io::Result<FileState> {
    let file = open(
        path,
        FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
    )?;
    read_file_state(&file)
}

pub(crate) fn remove_file(path: &Path, expected: &FileState) -> io::Result<u64> {
    if !path.is_absolute() {
        return Err(io::Error::other("需要绝对路径"));
    }
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("缺少上级目录"))?;
    let mut current = PathBuf::new();
    let mut guards = Vec::new();
    for component in parent.components() {
        match component {
            Component::Prefix(_) | Component::RootDir => current.push(component),
            Component::Normal(_) => {
                current.push(component);
                // Holding each directory without FILE_SHARE_DELETE prevents it from being replaced.
                let dir = open(&current, FILE_READ_ATTRIBUTES, FILE_SHARE_READ)?;
                let basic: FILE_BASIC_INFO = info(&dir, FileBasicInfo)?;
                if basic.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
                    || basic.FileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
                {
                    return Err(io::Error::other("上级目录已变化或为链接"));
                }
                guards.push(dir);
            }
            _ => return Err(io::Error::other("路径包含非法分量")),
        }
    }
    let file = open(path, FILE_READ_ATTRIBUTES | DELETE, FILE_SHARE_READ)?;
    let current = read_file_state(&file)?;
    if current.id != expected.id
        || current.size != expected.size
        || current.modified != expected.modified
        || current.allocation != expected.allocation
        || (expected.links == 1 && (current.links != 1 || current.changed != expected.changed))
    {
        return Err(io::Error::other("文件自扫描后已变化"));
    }
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    let ok = unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            (&disposition as *const FILE_DISPOSITION_INFO).cast(),
            size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(if current.links == 1 {
        current.allocation
    } else {
        0
    })
}
