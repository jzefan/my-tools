//! Startup item cleanup and optional Windows service optimization.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartupItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub location: String,
    pub enabled: bool,
    pub protected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemServiceItem {
    pub name: String,
    pub display_name: String,
    pub description: String,
    pub status: String,
    pub start_type: String,
    pub recommended_disable: bool,
    pub can_restore: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OptimizerScanResult {
    pub supported: bool,
    pub platform: String,
    pub startup_items: Vec<StartupItem>,
    pub services: Vec<SystemServiceItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OptimizerActionResult {
    pub success: bool,
    pub message: String,
    pub errors: Vec<String>,
}

#[allow(dead_code)]
struct ServiceSpec {
    name: &'static str,
    display_name: &'static str,
    description: &'static str,
    recommended_disable: bool,
}

#[allow(dead_code)]
const OPTIONAL_WINDOWS_SERVICES: &[ServiceSpec] = &[
    ServiceSpec {
        name: "DiagTrack",
        display_name: "诊断与遥测 (DiagTrack)",
        description: "收集并上传系统诊断和使用体验数据",
        recommended_disable: true,
    },
    ServiceSpec {
        name: "SysMain",
        display_name: "SysMain (Superfetch)",
        description: "后台预加载常用程序",
        recommended_disable: false,
    },
    ServiceSpec {
        name: "WSearch",
        display_name: "Windows Search 索引",
        description: "后台持续建立文件索引，常占 CPU 与系统盘 I/O",
        recommended_disable: false,
    },
    ServiceSpec {
        name: "WerSvc",
        display_name: "Windows 错误报告",
        description: "程序崩溃时收集并上传错误报告",
        recommended_disable: true,
    },
    ServiceSpec {
        name: "MapsBroker",
        display_name: "离线地图管理",
        description: "后台下载与更新离线地图数据",
        recommended_disable: true,
    },
    ServiceSpec {
        name: "Fax",
        display_name: "传真服务 (Fax)",
        description: "系统内置传真收发支持",
        recommended_disable: true,
    },
    ServiceSpec {
        name: "Spooler",
        display_name: "后台打印服务 (Print Spooler)",
        description: "管理打印机队列，无打印需求可关闭",
        recommended_disable: false,
    },
    ServiceSpec {
        name: "RemoteRegistry",
        display_name: "远程注册表",
        description: "允许远程修改本机注册表，关闭可提升安全性",
        recommended_disable: true,
    },
    ServiceSpec {
        name: "RetailDemo",
        display_name: "零售演示服务",
        description: "卖场样机演示模式服务",
        recommended_disable: true,
    },
    ServiceSpec {
        name: "XblAuthManager",
        display_name: "Xbox Live 身份验证",
        description: "Xbox 账户登录与认证后台服务",
        recommended_disable: false,
    },
    ServiceSpec {
        name: "XblGameSave",
        display_name: "Xbox Live 游戏保存",
        description: "Xbox 云存档同步服务",
        recommended_disable: false,
    },
    ServiceSpec {
        name: "XboxNetApiSvc",
        display_name: "Xbox Live 网络服务",
        description: "Xbox 游戏联机网络支持",
        recommended_disable: false,
    },
];

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn is_protected_startup_item(name: &str, command: &str) -> bool {
    let n = name.to_ascii_lowercase();
    let c = command.to_ascii_lowercase();
    n.contains("securityhealth")
        || n.contains("windowsdefender")
        || n.contains("ctfmon")
        || c.contains("securityhealthsystray")
        || c.contains("ctfmon.exe")
}

pub(crate) fn is_allowed_service_name(name: &str) -> bool {
    OPTIONAL_WINDOWS_SERVICES
        .iter()
        .any(|s| s.name.eq_ignore_ascii_case(name))
}

pub fn scan_optimizer() -> OptimizerScanResult {
    #[cfg(target_os = "windows")]
    {
        win_impl::scan()
    }
    #[cfg(target_os = "macos")]
    {
        macos_impl::scan()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        OptimizerScanResult {
            supported: false,
            platform: "other".into(),
            startup_items: Vec::new(),
            services: Vec::new(),
        }
    }
}

pub fn set_startup_item_enabled(id: &str, enabled: bool) -> OptimizerActionResult {
    #[cfg(target_os = "windows")]
    {
        win_impl::set_startup_enabled(id, enabled)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (id, enabled);
        OptimizerActionResult {
            success: false,
            message: "仅 Windows 支持开关启动项".into(),
            errors: vec!["仅 Windows 支持开关启动项".into()],
        }
    }
}

pub fn delete_startup_item(id: &str) -> OptimizerActionResult {
    #[cfg(target_os = "windows")]
    {
        win_impl::delete_startup(id)
    }
    #[cfg(target_os = "macos")]
    {
        macos_impl::delete_startup(id)
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = id;
        OptimizerActionResult {
            success: false,
            message: "当前平台不支持清理启动项".into(),
            errors: vec!["当前平台不支持清理启动项".into()],
        }
    }
}

pub fn set_windows_service_state(service_name: &str, disable: bool) -> OptimizerActionResult {
    if !is_allowed_service_name(service_name) {
        return OptimizerActionResult {
            success: false,
            message: format!("受保护或不在可优化白名单内的服务: {service_name}"),
            errors: vec![format!("不允许修改服务: {service_name}")],
        };
    }
    #[cfg(target_os = "windows")]
    {
        win_impl::set_service_state(service_name, disable)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = disable;
        OptimizerActionResult {
            success: false,
            message: "仅 Windows 支持系统服务优化".into(),
            errors: vec!["仅 Windows 支持系统服务优化".into()],
        }
    }
}

pub fn batch_disable_windows_services(service_names: &[String]) -> OptimizerActionResult {
    let mut errors = Vec::new();
    let mut changed = 0usize;
    for name in service_names {
        let res = set_windows_service_state(name, true);
        if res.success {
            changed += 1;
        } else {
            errors.extend(res.errors);
        }
    }
    OptimizerActionResult {
        success: errors.is_empty() && changed > 0,
        message: if errors.is_empty() {
            format!("已关闭 {changed} 项服务")
        } else {
            format!("已关闭 {changed} 项，{} 项失败", errors.len())
        },
        errors,
    }
}

#[cfg(target_os = "macos")]
mod macos_impl {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn launch_agents_dir() -> Option<PathBuf> {
        dirs::home_dir().map(|h| h.join("Library/LaunchAgents"))
    }

    pub(super) fn scan() -> OptimizerScanResult {
        let mut startup_items = Vec::new();
        if let Some(dir) = launch_agents_dir() {
            if let Ok(entries) = fs::read_dir(&dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().and_then(|e| e.to_str()) != Some("plist") {
                        continue;
                    }
                    let file_name = entry.file_name().to_string_lossy().into_owned();
                    let label = file_name.trim_end_matches(".plist").to_string();
                    let protected = label.starts_with("com.apple.");
                    startup_items.push(StartupItem {
                        id: format!("macos_agent:{file_name}"),
                        name: label,
                        command: path.to_string_lossy().into_owned(),
                        location: "用户 LaunchAgents".into(),
                        enabled: true,
                        protected,
                    });
                }
            }
        }
        startup_items.sort_by(|a, b| a.name.cmp(&b.name));
        OptimizerScanResult {
            supported: true,
            platform: "macos".into(),
            startup_items,
            services: Vec::new(),
        }
    }

    pub(super) fn delete_startup(id: &str) -> OptimizerActionResult {
        let Some(file_name) = id.strip_prefix("macos_agent:") else {
            return OptimizerActionResult {
                success: false,
                message: "无效的启动项 ID".into(),
                errors: vec!["无效的启动项 ID".into()],
            };
        };
        if file_name.contains('/') || file_name.contains("..") {
            return OptimizerActionResult {
                success: false,
                message: "非法文件名".into(),
                errors: vec!["非法文件名".into()],
            };
        }
        let Some(dir) = launch_agents_dir() else {
            return OptimizerActionResult {
                success: false,
                message: "无法获取用户目录".into(),
                errors: vec!["无法获取用户目录".into()],
            };
        };
        if !file_name.ends_with(".plist") || file_name.starts_with("com.apple.") {
            return OptimizerActionResult {
                success: false,
                message: "无法移除此启动项".into(),
                errors: vec!["启动项受保护或不存在".into()],
            };
        }
        let target = dir.join(file_name);
        match fs::remove_file(&target) {
            Ok(()) => OptimizerActionResult {
                success: true,
                message: format!("已移除 {file_name}"),
                errors: Vec::new(),
            },
            Err(e) => OptimizerActionResult {
                success: false,
                message: format!("移除失败: {e}"),
                errors: vec![e.to_string()],
            },
        }
    }
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::*;
    use std::ffi::OsStr;
    use std::fs;
    use std::os::windows::ffi::OsStrExt;
    use std::path::PathBuf;
    use windows_sys::Win32::Foundation::{ERROR_ACCESS_DENIED, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegEnumValueW, RegOpenKeyExW,
        RegGetValueW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ,
        KEY_SET_VALUE, REG_BINARY, REG_DWORD, REG_EXPAND_SZ, REG_OPTION_NON_VOLATILE, REG_SZ, RRF_RT_REG_DWORD,
    };
    use windows_sys::Win32::System::Services::{
        ChangeServiceConfigW, CloseServiceHandle, ControlService, OpenSCManagerW, OpenServiceW,
        QueryServiceConfigW, QueryServiceStatus, QUERY_SERVICE_CONFIGW, SC_MANAGER_CONNECT,
        SERVICE_AUTO_START, SERVICE_CHANGE_CONFIG, SERVICE_CONTROL_STOP, SERVICE_DEMAND_START,
        SERVICE_DISABLED, SERVICE_NO_CHANGE, SERVICE_QUERY_CONFIG, SERVICE_QUERY_STATUS,
        SC_HANDLE, SERVICE_RUNNING, SERVICE_STATUS, SERVICE_STOP, SERVICE_STOPPED, SERVICE_STOP_PENDING,
    };

    const RUN_KEYS: &[(HKEY, &str, &str, &str, &str)] = &[
        (
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
            "hkcu_run",
            "当前用户注册表 (HKCU)",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run",
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
            "hklm64_run",
            "系统注册表 (HKLM)",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32",
            "hklm32_run",
            "系统注册表 32 位 (HKLM)",
        ),
    ];

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    fn is_startup_approved_enabled(hive: HKEY, approved_path: &str, name: &str) -> bool {
        let path_w = to_wide(approved_path);
        let mut hkey: HKEY = std::ptr::null_mut();
        if unsafe { RegOpenKeyExW(hive, path_w.as_ptr(), 0, KEY_READ, &mut hkey) } != ERROR_SUCCESS
        {
            return true;
        }
        let name_w = to_wide(name);
        let mut reg_type = 0u32;
        let mut data = [0u8; 16];
        let mut size = data.len() as u32;
        let rc = unsafe {
            RegQueryValueExW(
                hkey,
                name_w.as_ptr(),
                std::ptr::null_mut(),
                &mut reg_type,
                data.as_mut_ptr(),
                &mut size,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if rc == ERROR_SUCCESS && reg_type == REG_BINARY && size >= 1 {
            // Task Manager convention: even first byte (0x02 / 0x06) = enabled, odd (0x03 / 0x07) = disabled
            (data[0] & 1) == 0
        } else {
            true
        }
    }

    fn write_startup_approved(
        hive: HKEY,
        approved_path: &str,
        name: &str,
        enabled: bool,
    ) -> Result<(), String> {
        let path_w = to_wide(approved_path);
        let mut hkey: HKEY = std::ptr::null_mut();
        let rc = unsafe {
            RegCreateKeyExW(
                hive,
                path_w.as_ptr(),
                0,
                std::ptr::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                std::ptr::null(),
                &mut hkey,
                std::ptr::null_mut(),
            )
        };
        if rc != ERROR_SUCCESS {
            if rc == ERROR_ACCESS_DENIED {
                return Err("需要管理员权限，请以管理员身份运行本程序".into());
            }
            return Err(format!("打开注册表失败 (错误码 {rc})"));
        }
        let name_w = to_wide(name);
        let mut data = [0u8; 12];
        data[0] = if enabled { 0x02 } else { 0x03 };
        let rc = unsafe {
            RegSetValueExW(
                hkey,
                name_w.as_ptr(),
                0,
                REG_BINARY,
                data.as_ptr(),
                data.len() as u32,
            )
        };
        unsafe { RegCloseKey(hkey) };
        if rc == ERROR_SUCCESS {
            Ok(())
        } else if rc == ERROR_ACCESS_DENIED {
            Err("需要管理员权限，请以管理员身份运行本程序".into())
        } else {
            Err(format!("写入注册表失败 (错误码 {rc})"))
        }
    }

    fn scan_registry_startup() -> Vec<StartupItem> {
        let mut items = Vec::new();
        for &(hive, run_path, approved_path, prefix, location) in RUN_KEYS {
            let path_w = to_wide(run_path);
            let mut hkey: HKEY = std::ptr::null_mut();
            if unsafe { RegOpenKeyExW(hive, path_w.as_ptr(), 0, KEY_READ, &mut hkey) }
                != ERROR_SUCCESS
            {
                continue;
            }
            let mut idx = 0u32;
            loop {
                let mut name_buf = [0u16; 256];
                let mut name_len = name_buf.len() as u32;
                let mut reg_type = 0u32;
                let mut data_buf = [0u8; 2048];
                let mut data_len = data_buf.len() as u32;
                let rc = unsafe {
                    RegEnumValueW(
                        hkey,
                        idx,
                        name_buf.as_mut_ptr(),
                        &mut name_len,
                        std::ptr::null_mut(),
                        &mut reg_type,
                        data_buf.as_mut_ptr(),
                        &mut data_len,
                    )
                };
                if rc != ERROR_SUCCESS {
                    break;
                }
                idx += 1;
                if reg_type != REG_SZ && reg_type != REG_EXPAND_SZ {
                    continue;
                }
                let name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
                let u16_slice: Vec<u16> = data_buf[..data_len as usize]
                    .chunks_exact(2)
                    .map(|c| u16::from_le_bytes([c[0], c[1]]))
                    .collect();
                let end = u16_slice
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(u16_slice.len());
                let command = String::from_utf16_lossy(&u16_slice[..end])
                    .trim()
                    .to_string();
                if name.is_empty() {
                    continue;
                }
                let enabled = is_startup_approved_enabled(hive, approved_path, &name);
                let protected = is_protected_startup_item(&name, &command);
                items.push(StartupItem {
                    id: format!("{prefix}:{name}"),
                    name,
                    command,
                    location: location.to_string(),
                    enabled,
                    protected,
                });
            }
            unsafe { RegCloseKey(hkey) };
        }
        items
    }

    fn startup_folders() -> Vec<(&'static str, &'static str, &'static str, HKEY, PathBuf)> {
        let mut folders = Vec::new();
        if let Some(appdata) = dirs::data_dir() {
            folders.push((
                "user_startup",
                "用户启动文件夹",
                r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder",
                HKEY_CURRENT_USER,
                appdata.join(r"Microsoft\Windows\Start Menu\Programs\Startup"),
            ));
        }
        if let Ok(progdata) = std::env::var("ProgramData") {
            folders.push((
                "common_startup",
                "公共启动文件夹",
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder",
                HKEY_LOCAL_MACHINE,
                PathBuf::from(progdata).join(r"Microsoft\Windows\Start Menu\Programs\Startup"),
            ));
        }
        folders
    }

    fn scan_folder_startup() -> Vec<StartupItem> {
        let mut items = Vec::new();
        for (prefix, location, approved_path, hive, dir) in startup_folders() {
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let fname = entry.file_name().to_string_lossy().into_owned();
                if fname.eq_ignore_ascii_case("desktop.ini") {
                    continue;
                }
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let cmd = p.to_string_lossy().into_owned();
                let enabled = is_startup_approved_enabled(hive, approved_path, &fname);
                let protected = is_protected_startup_item(&fname, &cmd);
                items.push(StartupItem {
                    id: format!("{prefix}:{fname}"),
                    name: fname,
                    command: cmd,
                    location: location.to_string(),
                    enabled,
                    protected,
                });
            }
        }
        items
    }

    fn query_windows_services() -> Vec<SystemServiceItem> {
        let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT) };
        if scm.is_null() {
            return Vec::new();
        }
        let mut out = Vec::new();
        for spec in OPTIONAL_WINDOWS_SERVICES {
            let name_w = to_wide(spec.name);
            let svc = unsafe {
                OpenServiceW(
                    scm,
                    name_w.as_ptr(),
                    SERVICE_QUERY_STATUS | SERVICE_QUERY_CONFIG,
                )
            };
            if svc.is_null() {
                continue;
            }
            let mut status_struct: SERVICE_STATUS = unsafe { std::mem::zeroed() };
            let status = if unsafe { QueryServiceStatus(svc, &mut status_struct) } != 0 {
                match status_struct.dwCurrentState {
                    SERVICE_RUNNING => "running",
                    SERVICE_STOPPED => "stopped",
                    SERVICE_STOP_PENDING => "stopping",
                    _ => "unknown",
                }
            } else {
                "unknown"
            };

            let start_type = match query_start_type(svc) {
                Ok(SERVICE_AUTO_START) => "auto",
                Ok(SERVICE_DEMAND_START) => "manual",
                Ok(SERVICE_DISABLED) => "disabled",
                _ => "unknown",
            };

            unsafe { CloseServiceHandle(svc) };
            out.push(SystemServiceItem {
                name: spec.name.to_string(),
                display_name: spec.display_name.to_string(),
                description: spec.description.to_string(),
                status: status.to_string(),
                start_type: start_type.to_string(),
                recommended_disable: spec.recommended_disable,
                can_restore: saved_start_type(spec.name).is_some(),
            });
        }
        unsafe { CloseServiceHandle(scm) };
        out
    }

    pub(super) fn scan() -> OptimizerScanResult {
        let mut startup_items = scan_registry_startup();
        startup_items.extend(scan_folder_startup());
        startup_items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        let services = query_windows_services();
        OptimizerScanResult {
            supported: true,
            platform: "windows".into(),
            startup_items,
            services,
        }
    }

    fn startup_mutation_error(id: &str) -> Option<OptimizerActionResult> {
        let mut items = scan_registry_startup();
        items.extend(scan_folder_startup());
        match items.iter().find(|item| item.id == id) {
            Some(item) if !item.protected => None,
            Some(_) => Some(action_error("系统保护项不能修改".into())),
            None => Some(action_error("启动项不存在，请重新扫描".into())),
        }
    }

    fn action_error(message: String) -> OptimizerActionResult {
        OptimizerActionResult { success: false, errors: vec![message.clone()], message }
    }

    pub(super) fn set_startup_enabled(id: &str, enabled: bool) -> OptimizerActionResult {
        if let Some(error) = startup_mutation_error(id) {
            return error;
        }
        for &(hive, _run_path, approved_path, prefix, _location) in RUN_KEYS {
            if let Some(name) = id.strip_prefix(&format!("{prefix}:")) {
                return match write_startup_approved(hive, approved_path, name, enabled) {
                    Ok(()) => OptimizerActionResult {
                        success: true,
                        message: if enabled {
                            format!("已启用启动项「{name}」")
                        } else {
                            format!("已禁用启动项「{name}」")
                        },
                        errors: Vec::new(),
                    },
                    Err(e) => OptimizerActionResult {
                        success: false,
                        message: e.clone(),
                        errors: vec![e],
                    },
                };
            }
        }
        for (prefix, _loc, approved_path, hive, _dir) in startup_folders() {
            if let Some(fname) = id.strip_prefix(&format!("{prefix}:")) {
                return match write_startup_approved(hive, approved_path, fname, enabled) {
                    Ok(()) => OptimizerActionResult {
                        success: true,
                        message: if enabled {
                            format!("已启用启动项「{fname}」")
                        } else {
                            format!("已禁用启动项「{fname}」")
                        },
                        errors: Vec::new(),
                    },
                    Err(e) => OptimizerActionResult {
                        success: false,
                        message: e.clone(),
                        errors: vec![e],
                    },
                };
            }
        }
        OptimizerActionResult {
            success: false,
            message: "未找到对应启动项".into(),
            errors: vec!["未找到对应启动项".into()],
        }
    }

    pub(super) fn delete_startup(id: &str) -> OptimizerActionResult {
        if let Some(error) = startup_mutation_error(id) {
            return error;
        }
        for &(hive, run_path, _approved_path, prefix, _location) in RUN_KEYS {
            if let Some(name) = id.strip_prefix(&format!("{prefix}:")) {
                let path_w = to_wide(run_path);
                let mut hkey: HKEY = std::ptr::null_mut();
                let rc = unsafe { RegOpenKeyExW(hive, path_w.as_ptr(), 0, KEY_SET_VALUE, &mut hkey) };
                if rc != ERROR_SUCCESS {
                    let msg = if rc == ERROR_ACCESS_DENIED {
                        "需要管理员权限，请以管理员身份运行本程序".to_string()
                    } else {
                        format!("打开注册表失败 (错误码 {rc})")
                    };
                    return OptimizerActionResult {
                        success: false,
                        message: msg.clone(),
                        errors: vec![msg],
                    };
                }
                let name_w = to_wide(name);
                let rc = unsafe { RegDeleteValueW(hkey, name_w.as_ptr()) };
                unsafe { RegCloseKey(hkey) };
                return if rc == ERROR_SUCCESS {
                    OptimizerActionResult {
                        success: true,
                        message: format!("已清理启动项「{name}」"),
                        errors: Vec::new(),
                    }
                } else {
                    let msg = if rc == ERROR_ACCESS_DENIED {
                        "需要管理员权限，请以管理员身份运行本程序".to_string()
                    } else {
                        format!("删除启动项失败 (错误码 {rc})")
                    };
                    OptimizerActionResult {
                        success: false,
                        message: msg.clone(),
                        errors: vec![msg],
                    }
                };
            }
        }
        for (prefix, _loc, _approved, _hive, dir) in startup_folders() {
            if let Some(fname) = id.strip_prefix(&format!("{prefix}:")) {
                if fname.contains('\\') || fname.contains('/') || fname.contains("..") {
                    return OptimizerActionResult {
                        success: false,
                        message: "非法文件名".into(),
                        errors: vec!["非法文件名".into()],
                    };
                }
                let target = dir.join(fname);
                return match fs::remove_file(&target) {
                    Ok(()) => OptimizerActionResult {
                        success: true,
                        message: format!("已清理启动项「{fname}」"),
                        errors: Vec::new(),
                    },
                    Err(e) => OptimizerActionResult {
                        success: false,
                        message: format!("删除失败: {e}"),
                        errors: vec![e.to_string()],
                    },
                };
            }
        }
        OptimizerActionResult {
            success: false,
            message: "未找到对应启动项".into(),
            errors: vec!["未找到对应启动项".into()],
        }
    }

    // Machine-wide service settings belong in a machine-wide backup.
    const SERVICE_BACKUP: &str = r"SOFTWARE\DocTools\ServiceStartBackup";

    fn saved_start_type(service_name: &str) -> Option<u32> {
        let key = to_wide(SERVICE_BACKUP);
        let name = to_wide(service_name);
        let mut start_type = 0u32;
        let mut size = size_of::<u32>() as u32;
        let rc = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE, key.as_ptr(), name.as_ptr(), RRF_RT_REG_DWORD,
                std::ptr::null_mut(), (&mut start_type as *mut u32).cast(), &mut size,
            )
        };
        (rc == ERROR_SUCCESS && size == size_of::<u32>() as u32
            && matches!(start_type, SERVICE_AUTO_START | SERVICE_DEMAND_START))
            .then_some(start_type)
    }

    fn store_start_type(service_name: &str, start_type: Option<u32>) -> Result<(), String> {
        let key = to_wide(SERVICE_BACKUP);
        let name = to_wide(service_name);
        let mut hkey = std::ptr::null_mut();
        let rc = unsafe {
            RegCreateKeyExW(
                HKEY_LOCAL_MACHINE, key.as_ptr(), 0, std::ptr::null(),
                REG_OPTION_NON_VOLATILE, KEY_SET_VALUE, std::ptr::null(), &mut hkey,
                std::ptr::null_mut(),
            )
        };
        if rc != ERROR_SUCCESS {
            return Err(format!("无法写入原服务启动类型（错误 {rc}）"));
        }
        let rc = match start_type {
            Some(value) => unsafe {
                RegSetValueExW(hkey, name.as_ptr(), 0, REG_DWORD, value.to_le_bytes().as_ptr(),
                    size_of::<u32>() as u32)
            },
            None => unsafe { RegDeleteValueW(hkey, name.as_ptr()) },
        };
        unsafe { RegCloseKey(hkey) };
        if rc != ERROR_SUCCESS {
            return Err(format!("无法更新服务启动类型备份（错误 {rc}）"));
        }
        Ok(())
    }

    fn query_start_type(service: SC_HANDLE) -> Result<u32, String> {
        let mut needed = 0;
        unsafe { QueryServiceConfigW(service, std::ptr::null_mut(), 0, &mut needed) };
        if needed == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        // The buffer must be aligned for QUERY_SERVICE_CONFIGW.
        let mut buffer = vec![std::mem::MaybeUninit::<QUERY_SERVICE_CONFIGW>::uninit();
            (needed as usize).div_ceil(size_of::<QUERY_SERVICE_CONFIGW>())];
        let config = buffer.as_mut_ptr().cast::<QUERY_SERVICE_CONFIGW>();
        if unsafe { QueryServiceConfigW(service, config, needed, &mut needed) } == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(unsafe { (*config).dwStartType })
    }

    fn change_start_type(service: SC_HANDLE, start_type: u32) -> Result<(), String> {
        let ok = unsafe {
            ChangeServiceConfigW(
                service, SERVICE_NO_CHANGE, start_type, SERVICE_NO_CHANGE,
                std::ptr::null(), std::ptr::null(), std::ptr::null_mut(),
                std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(),
            )
        };
        if ok == 0 { Err(std::io::Error::last_os_error().to_string()) } else { Ok(()) }
    }

    fn service_status(service: SC_HANDLE) -> Result<SERVICE_STATUS, String> {
        let mut status = SERVICE_STATUS::default();
        if unsafe { QueryServiceStatus(service, &mut status) } == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(status)
    }

    fn stop_service(service: SC_HANDLE) -> Result<(), String> {
        let mut status = service_status(service)?;
        if status.dwCurrentState == SERVICE_STOPPED {
            return Ok(());
        }
        if status.dwCurrentState != SERVICE_STOP_PENDING
            && unsafe { ControlService(service, SERVICE_CONTROL_STOP, &mut status) } == 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
        for _ in 0..40 {
            if service_status(service)?.dwCurrentState == SERVICE_STOPPED {
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        Err("等待服务停止超时".into())
    }

    fn apply_service_state(service: SC_HANDLE, name: &str, disable: bool) -> Result<String, String> {
        let before = query_start_type(service)?;
        if disable {
            if before != SERVICE_DISABLED {
                if !matches!(before, SERVICE_AUTO_START | SERVICE_DEMAND_START) {
                    return Err("无法备份当前的服务启动类型".into());
                }
                store_start_type(name, Some(before))?;
                change_start_type(service, SERVICE_DISABLED)?;
            }
            stop_service(service).map_err(|err| format!("已禁用 {name} 的启动，服务尚未停止（{err}）"))?;
            return Ok(format!("已停止并禁用 {name}"));
        }
        if before != SERVICE_DISABLED {
            return Err("服务已启用，请重新扫描".into());
        }
        let previous = saved_start_type(name);
        let restored = previous.unwrap_or(SERVICE_DEMAND_START);
        change_start_type(service, restored)?;
        if previous.is_some() {
            store_start_type(name, None)
                .map_err(|err| format!("启动类型已恢复，无法清除备份（{err}）"))?;
        }
        let label = if restored == SERVICE_AUTO_START { "自动" } else { "手动" };
        Ok(format!("已将 {name} 设为{label}启动"))
    }

    pub(super) fn set_service_state(service_name: &str, disable: bool) -> OptimizerActionResult {
        static SERVICE_OPERATION: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = SERVICE_OPERATION.lock().unwrap_or_else(|err| err.into_inner());
        let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_CONNECT) };
        if scm.is_null() {
            return action_error(format!("无法打开服务管理器（{}）", std::io::Error::last_os_error()));
        }
        let name_w = to_wide(service_name);
        let stop = if disable { SERVICE_STOP } else { 0 };
        let service = unsafe {
            OpenServiceW(scm, name_w.as_ptr(), stop | SERVICE_CHANGE_CONFIG | SERVICE_QUERY_STATUS | SERVICE_QUERY_CONFIG)
        };
        let result = if service.is_null() {
            Err(format!("无法操作 {service_name}（{}）", std::io::Error::last_os_error()))
        } else {
            let outcome = apply_service_state(service, service_name, disable);
            unsafe { CloseServiceHandle(service) };
            outcome
        };
        unsafe { CloseServiceHandle(scm) };
        match result {
            Ok(message) => OptimizerActionResult { success: true, message, errors: Vec::new() },
            Err(err) => action_error(err),
        }
    }

}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protects_critical_startup_items() {
        assert!(is_protected_startup_item("SecurityHealth", r"C:\Windows\System32\SecurityHealthSystray.exe"));
        assert!(is_protected_startup_item("CTFMon", r"C:\Windows\System32\ctfmon.exe"));
        assert!(!is_protected_startup_item("OneDrive", r"C:\Users\demo\OneDrive.exe /background"));
    }

    #[test]
    fn service_allowlist_blocks_critical_os_services() {
        assert!(is_allowed_service_name("DiagTrack"));
        assert!(is_allowed_service_name("sysmain"));
        assert!(!is_allowed_service_name("WinDefend"));
        assert!(!is_allowed_service_name("Dhcp"));
        assert!(!is_allowed_service_name("RpcSs"));
    }
}
