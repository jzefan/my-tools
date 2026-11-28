//! macOS administrator retry for a directory already validated by disk usage.
use super::{UsageDeleteResult, delete_error, lock};
use std::ffi::{CString, OsStr};
use std::fs::File;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path};
use std::process::Command;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);
pub(super) static PENDING: Mutex<Option<ApprovedDirectory>> = Mutex::new(None);

// Anchor both working directories before walking. The recursive walk stays on this volume
// and treats symlinks as entries. Only an empty directory can be removed from the parent.
const REMOVE_DIRECTORY: &str = r#"
changed() { echo '目录已变化，请重新扫描' >&2; exit 1; }
cd -P "$1" || exit 1
[ "$PWD" = "$1" ] || changed
[ "$(/usr/bin/stat -f '%d:%i' .)" = "$2" ] || changed
entry="./$3"
expected="$4"
verify_entry() {
    [ ! -L "$entry" ] && [ -d "$entry" ] &&
    [ "$(/usr/bin/stat -f '%d:%i' "$entry")" = "$expected" ]
}
verify_entry || changed
(
    cd -P "$entry" || exit 1
    [ "$(/usr/bin/stat -f '%d:%i' .)" = "$expected" ] || changed
    /usr/bin/find -P -x . -mindepth 1 -delete
) || exit 1
verify_entry || changed
/bin/rmdir "$entry"
"#;

const AUTHORIZE: &str = r#"
use scripting additions

on run argv
    set commandText to "/bin/sh -c"
    repeat with value in argv
        set commandText to commandText & " " & quoted form of (contents of value)
    end repeat
    try
        do shell script commandText with administrator privileges
        return "deleted"
    on error errorText number errorCode
        if errorCode is -128 then return "cancelled"
        error errorText number errorCode
    end try
end run
"#;

pub(super) struct ApprovedDirectory {
    pub(super) id: u64,
    issued_at: Instant,
    args: [String; 6],
    // Keep the original inodes alive while the system is asking for authorization.
    _parent: File,
    _directory: File,
}

fn open_child(parent: &File, name: &OsStr) -> io::Result<File> {
    let name = CString::new(name.as_bytes())?;
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_DIRECTORY | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

impl ApprovedDirectory {
    pub(super) fn new(canonical: &Path) -> io::Result<Self> {
        if !canonical.is_absolute() {
            return Err(io::Error::other("需要绝对路径"));
        }
        let parent = canonical
            .parent()
            .ok_or_else(|| io::Error::other("缺少上级目录"))?;
        let mut parent_handle = File::open("/")?;
        for component in parent.components().skip(1) {
            let Component::Normal(name) = component else {
                return Err(io::Error::other("路径包含非法分量"));
            };
            parent_handle = open_child(&parent_handle, name)?;
        }
        let name = canonical
            .file_name()
            .ok_or_else(|| io::Error::other("缺少目录名称"))?;
        let directory = open_child(&parent_handle, name)?;
        let parent_meta = parent_handle.metadata()?;
        let meta = directory.metadata()?;
        if meta.dev() != parent_meta.dev() {
            return Err(io::Error::other("不能删除挂载点"));
        }
        let parent_path = parent
            .to_str()
            .ok_or_else(|| io::Error::other("路径无法读取"))?;
        let name = name
            .to_str()
            .ok_or_else(|| io::Error::other("目录名称无法读取"))?;
        Ok(Self {
            id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
            issued_at: Instant::now(),
            args: [
                REMOVE_DIRECTORY.into(),
                "my-tools".into(),
                parent_path.into(),
                format!("{}:{}", parent_meta.dev(), parent_meta.ino()),
                name.into(),
                format!("{}:{}", meta.dev(), meta.ino()),
            ],
            _parent: parent_handle,
            _directory: directory,
        })
    }
}

pub(super) fn retry(id: u64) -> UsageDeleteResult {
    let approval = {
        let mut pending = lock(&PENDING);
        if pending.as_ref().is_none_or(|approval| approval.id != id) {
            return delete_error("删除授权已失效，请重新操作");
        }
        pending.take().expect("checked pending approval")
    };
    if approval.issued_at.elapsed() > Duration::from_secs(120) {
        return delete_error("删除授权已过期，请重新操作");
    }
    let output = match Command::new("/usr/bin/osascript")
        .args(["-e", AUTHORIZE, "--"])
        .args(&approval.args)
        .output()
    {
        Ok(output) => output,
        Err(err) => return delete_error(format!("无法打开管理员授权：{err}")),
    };
    if !output.status.success() {
        return delete_error(format!(
            "管理员删除失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }

    let cancelled = match String::from_utf8_lossy(&output.stdout).trim() {
        "cancelled" => true,
        "deleted" => false,
        _ => return delete_error("无法确认管理员删除结果"),
    };
    UsageDeleteResult {
        success: !cancelled,
        errors: Vec::new(),
        permission_denied: false,
        authorization_id: None,
        cancelled,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::disk_usage::tests::Tmp;
    use std::fs;
    use std::os::unix::fs::symlink;

    #[test]
    fn guarded_delete_handles_special_names_and_preserves_link_targets() {
        let tmp = Tmp::new();
        let selected = tmp.0.join("缓存 'a' $(unused)");
        let outside = tmp.0.join("outside");
        fs::create_dir(&selected).unwrap();
        fs::create_dir(&outside).unwrap();
        fs::write(selected.join("data"), b"remove").unwrap();
        let keep = outside.join("keep");
        fs::write(&keep, b"preserve").unwrap();
        symlink(&outside, selected.join("link")).unwrap();

        let approval = ApprovedDirectory::new(&selected.canonicalize().unwrap()).unwrap();
        let output = Command::new("/bin/sh")
            .arg("-c")
            .args(&approval.args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(!selected.exists());
        assert_eq!(fs::read(keep).unwrap(), b"preserve");
    }

    #[test]
    fn guarded_delete_rejects_a_replacement_directory() {
        let tmp = Tmp::new();
        let selected = tmp.0.join("selected");
        fs::create_dir(&selected).unwrap();
        let approval = ApprovedDirectory::new(&selected.canonicalize().unwrap()).unwrap();

        fs::rename(&selected, tmp.0.join("original")).unwrap();
        fs::create_dir(&selected).unwrap();
        let keep = selected.join("keep");
        fs::write(&keep, b"preserve").unwrap();
        let output = Command::new("/bin/sh")
            .arg("-c")
            .args(&approval.args)
            .output()
            .unwrap();
        assert!(!output.status.success());
        assert_eq!(fs::read(keep).unwrap(), b"preserve");
    }
}
