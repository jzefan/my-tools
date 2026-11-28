use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(target_os = "macos")]
use std::process::Command;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum RiskLevel {
    Safe,        // 安全可删 (临时可再生缓存、编译衍生文件、系统日志)
    Recommended, // 建议清理 (废纸篓、过期归档、历史安装包)
    Caution,     // 谨慎确认 (近期接收的大文件、聊天媒体原件)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CleanCategory {
    Wechat,     // 微信清理
    Qq,         // QQ 清理
    Browser,    // 浏览器缓存
    Developer,  // 开发者工具缓存
    SystemLogs, // 系统日志与崩溃报告
    AppCache,   // 应用通用缓存
    Trash,      // 废纸篓与安装包
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanSubDetail {
    pub id: String,
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub modified_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanItem {
    pub id: String,
    pub name: String,
    pub category: CleanCategory,
    pub risk_level: RiskLevel,
    pub description: String,
    pub size_bytes: u64,
    pub file_count: u64,
    pub paths: Vec<String>,
    pub default_selected: bool,
    pub details: Vec<CleanSubDetail>,
    pub is_permission_denied: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskCleanScanResult {
    pub scan_id: u64,
    pub system_drive: Option<String>,
    pub supported: bool,
    pub total_scanned_bytes: u64,
    pub total_safe_bytes: u64,
    pub total_recommended_bytes: u64,
    pub total_caution_bytes: u64,
    pub total_files: u64,
    pub items: Vec<CleanItem>,
    pub has_permission_issues: bool,
    pub disk_total_bytes: u64,
    pub disk_free_bytes: u64,
    /// Name of this process in System Settings → Full Disk Access.
    pub full_disk_client_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanExecutionTarget {
    pub item_id: String,
    pub detail_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanExecutionRequest {
    pub scan_id: u64,
    pub targets: Vec<CleanExecutionTarget>,
    pub delete_permanently: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CleanExecutionResult {
    pub freed_bytes: u64,
    pub deleted_files_count: u64,
    pub errors: Vec<String>,
    pub success: bool,
}

/// How a rule discovers delete targets under the home directory.
enum RuleScope {
    /// Expand `sub_paths`; delete children of each existing root.
    Paths,
    /// Aggregate historical chat media by year-month (e.g. `2024-05`).
    MonthlyAggregate,
    /// Expand `sub_paths`; delete immediate children, skipping `excludes`.
    DirChildren(&'static [&'static str]),
    /// `<root>/<App>/{Cache, Code Cache, ...}` for each root in `sub_paths`.
    AppSupportLeaves,
    /// Files directly under `$HOME` whose name starts with the prefix.
    #[allow(dead_code)]
    HomeFiles(&'static str),
}

struct RuleDefinition {
    id: &'static str,
    name: &'static str,
    category: CleanCategory,
    risk_level: RiskLevel,
    description: &'static str,
    default_selected: bool,
    /// Relative paths from user home directory (`*` = one directory level).
    sub_paths: &'static [&'static str],
    scope: RuleScope,
}

const APP_SUPPORT_LEAF_NAMES: &[&str] = &[
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnCache",
    "DawnWebGPUCache",
    "GraphiteDawnCache",
    "ShaderCache",
    "GrShaderCache",
    "Crashpad",
    "CachedData",
];

/// Top-level `Library/Caches` names owned by more specific browser/dev rules.
#[cfg(not(target_os = "windows"))]
const LIBRARY_CACHES_EXCLUDES: &[&str] = &[
    "Google",
    "Microsoft Edge",
    "BraveSoftware",
    "Homebrew",
    "pnpm",
    "Yarn",
    "pip",
    "com.apple.Safari",
];

/// Large model / env stores under `~/.cache` that should not be swept blindly.
/// `node` is owned by `bun_corepack_cache`.
const DOT_CACHE_EXCLUDES: &[&str] = &[
    "huggingface",
    "huggingface-cli",
    "torch",
    "whisper",
    "llama.cpp",
    "gpt4all",
    "ollama",
    "mlx",
    "models",
    "node",
];

#[cfg(not(target_os = "windows"))]
const CLEAN_RULES: &[RuleDefinition] = &[
    // --- 微信清理 ---
    RuleDefinition {
        id: "wechat_webkit_cache",
        name: "微信网页内核与小程序缓存",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Safe,
        description: "WebKit 页面渲染、小程序包与浏览器内核引擎缓存",
        default_selected: true,
        sub_paths: &[
            "Library/Containers/com.tencent.xinWeChat/Data/Library/Caches",
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/Cache",
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/Code Cache",
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/GPUCache",
            "Library/Containers/com.tencent.xinWeChat.WeChatMacShare/Data/Library/Caches",
            "Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat/*/radium/Cache",
            "Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat/*/radium/Code Cache",
            "Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat/*/radium/GPUCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "wechat_timeline_stream",
        name: "微信朋友圈与流媒体缓存",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Safe,
        description: "朋友圈图片/视频、公众号图文、视频号流媒体与头像缓存",
        default_selected: true,
        sub_paths: &[
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/cache",
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/avatar",
            "Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat/*/*/Cache",
            "Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat/*/*/Avatar",
            "Documents/xwechat_files/*/cache",
            "Documents/xwechat_files/*/avatar",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "wechat_temp_preview",
        name: "微信临时运行文件与预览副本",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Safe,
        description: "查看文档/视频时生成的临时解压包与中转交换数据",
        default_selected: true,
        sub_paths: &[
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/temp",
            "Library/Containers/com.tencent.xinWeChat/Data/Library/Application Support/com.tencent.xinWeChat/*/*/Message/MessageTemp",
            "Library/Containers/com.tencent.xinWeChat/Data/tmp",
            "Documents/xwechat_files/*/temp",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "wechat_group_container_cache",
        name: "微信系统共享扩展缓存",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Safe,
        description: "主程序与 macOS 分享扩展交互产生的共享临时缓存",
        default_selected: true,
        sub_paths: &[
            "Library/Group Containers/5A4RE8SF68.com.tencent.xinWeChat/Library/Caches",
            "Library/Group Containers/5A4RE8SF68.com.tencent.xinWeChat/Library/WebKit",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "wechat_chat_images",
        name: "微信聊天历史图片",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Recommended,
        description: "聊天中收发的历史图片（清理后聊天记录中原图将提示已过期）",
        default_selected: false,
        sub_paths: &[
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/FileStorage/Image",
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/Image",
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/msg/attach",
            "Documents/xwechat_files/*/FileStorage/Image",
            "Documents/xwechat_files/*/Image",
        ],
        scope: RuleScope::MonthlyAggregate,
    },
    RuleDefinition {
        id: "wechat_chat_videos",
        name: "微信聊天接收视频",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Caution,
        description: "聊天接收的视频文件（空间大户，清理后聊天窗口内无法直接播放）",
        default_selected: false,
        sub_paths: &[
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/FileStorage/Video",
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/Video",
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/*/msg/video",
            "Documents/xwechat_files/*/FileStorage/Video",
            "Documents/xwechat_files/*/Video",
        ],
        scope: RuleScope::MonthlyAggregate,
    },
    // --- QQ 清理 ---
    RuleDefinition {
        id: "qq_engine_cache",
        name: "QQ 核心渲染与代码缓存",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Safe,
        description: "QQNT 架构 Electron 渲染缓存、GPU 缓存、崩溃日志与转储",
        default_selected: true,
        sub_paths: &[
            "Library/Containers/com.tencent.qq/Data/Library/Caches",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/Cache",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/Code Cache",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/GPUCache",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/Crashpad",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/blob_storage",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/Shared Dictionary",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/DawnCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "qq_emoji_stickers",
        name: "QQ 表情包与缩略图缓存",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Safe,
        description: "表情包、群自定义表情及缩略图缓存（再次浏览自动下载）",
        default_selected: true,
        sub_paths: &[
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/global/nt_data/Emoji",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/nt_qq*/nt_data/Emoji",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/nt_qq*/nt_data/Pic/Thumb",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/nt_qq*/nt_data/Pic/Cache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "qq_temp_files",
        name: "QQ 运行临时文件与截图暂存",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Safe,
        description: "截图剪贴板交换区、上传中转临时文件及预览流",
        default_selected: true,
        sub_paths: &[
            "Library/Containers/com.tencent.qq/Data/tmp",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/global/nt_temp",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/nt_qq*/nt_temp",
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/nt_qq*/nt_data/temp",
            "Library/Containers/com.tencent.qqexdoc/Data/Library/Caches",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "qq_chat_images",
        name: "QQ 聊天高清原图",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Recommended,
        description: "聊天中收发的高清原图文件（位于 Pic/Ori，清理后无法查看原图）",
        default_selected: false,
        sub_paths: &[
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/nt_qq*/nt_data/Pic/Ori",
        ],
        scope: RuleScope::MonthlyAggregate,
    },
    RuleDefinition {
        id: "qq_chat_videos",
        name: "QQ 聊天接收视频",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Caution,
        description: "群聊与私聊接收的短视频与高清视频（位于 Video 目录，占用较大）",
        default_selected: false,
        sub_paths: &[
            "Library/Containers/com.tencent.qq/Data/Library/Application Support/QQ/nt_qq*/nt_data/Video",
        ],
        scope: RuleScope::MonthlyAggregate,
    },
    // --- 浏览器缓存 ---
    RuleDefinition {
        id: "chrome_cache",
        name: "Google Chrome 浏览缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "各配置文件网页与 GPU 缓存",
        default_selected: true,
        sub_paths: &[
            "Library/Caches/Google/Chrome/*/Cache",
            "Library/Caches/Google/Chrome/*/Code Cache",
            "Library/Caches/Google/Chrome/*/GPUCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "edge_cache",
        name: "Microsoft Edge 浏览缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "各配置文件网页与 GPU 缓存",
        default_selected: true,
        sub_paths: &[
            "Library/Caches/Microsoft Edge/*/Cache",
            "Library/Caches/Microsoft Edge/*/Code Cache",
            "Library/Caches/Microsoft Edge/*/GPUCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "brave_cache",
        name: "Brave 浏览缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "各配置文件网页与 GPU 缓存",
        default_selected: true,
        sub_paths: &[
            "Library/Caches/BraveSoftware/Brave-Browser/*/Cache",
            "Library/Caches/BraveSoftware/Brave-Browser/*/Code Cache",
            "Library/Caches/BraveSoftware/Brave-Browser/*/GPUCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "safari_cache",
        name: "Safari 浏览缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "Safari 网页资源缓存",
        default_selected: true,
        sub_paths: &[
            "Library/Caches/com.apple.Safari",
            "Library/Containers/com.apple.Safari/Data/Library/Caches",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "google_updater_cache",
        name: "GoogleUpdater 组件缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "Chrome 组件更新 CRX 缓存",
        default_selected: true,
        sub_paths: &["Library/Application Support/Google/GoogleUpdater/crx_cache"],
        scope: RuleScope::Paths,
    },
    // --- 开发者工具 ---
    RuleDefinition {
        id: "xcode_derived_data",
        name: "Xcode DerivedData",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "编译索引与中间产物",
        default_selected: true,
        sub_paths: &["Library/Developer/Xcode/DerivedData"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "xcode_archives",
        name: "Xcode Archives",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Recommended,
        description: "历史打包归档",
        default_selected: false,
        sub_paths: &["Library/Developer/Xcode/Archives"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "homebrew_cache",
        name: "Homebrew 安装包缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "brew 下载的安装包与源码",
        default_selected: true,
        sub_paths: &["Library/Caches/Homebrew"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "node_pnpm_npm_cache",
        name: "npm / pnpm / yarn 缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "Node 包管理器下载缓存",
        default_selected: true,
        sub_paths: &[
            ".npm/_cacache",
            ".npm/_logs",
            ".npm/_prebuilds",
            "Library/Caches/pnpm",
            "Library/Caches/Yarn",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "bun_corepack_cache",
        name: "Bun / Corepack 缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "Bun 安装缓存与 Corepack",
        default_selected: true,
        sub_paths: &[".bun/install/cache", ".cache/node/corepack"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "pip_python_cache",
        name: "pip 下载包缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "pip wheel 与安装归档",
        default_selected: true,
        sub_paths: &["Library/Caches/pip"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "cargo_rustup_cache",
        name: "Rust cargo / rustup 缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "crates 下载缓存与 rustup 安装包",
        default_selected: true,
        sub_paths: &[".cargo/registry/cache", ".rustup/downloads"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "expo_cache",
        name: "Expo 工具缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "Expo 原生模块与版本缓存",
        default_selected: true,
        sub_paths: &[
            ".expo/native-modules-cache",
            ".expo/versions-cache",
            ".expo/schema-cache",
            ".expo/template-cache",
            ".expo/android-apk-cache",
            ".expo/ios-simulator-app-cache",
        ],
        scope: RuleScope::Paths,
    },
    // --- 系统与应用日志 ---
    RuleDefinition {
        id: "system_user_logs",
        name: "用户级应用运行日志",
        category: CleanCategory::SystemLogs,
        risk_level: RiskLevel::Safe,
        description: "应用调试与滚动日志",
        default_selected: true,
        sub_paths: &["Library/Logs"],
        scope: RuleScope::Paths,
    },
    // --- 应用通用缓存（贴近 Mole 的 Caches / App Support 扫） ---
    RuleDefinition {
        id: "library_caches",
        name: "用户应用缓存 (Library/Caches)",
        category: CleanCategory::AppCache,
        risk_level: RiskLevel::Safe,
        description: "其余应用缓存目录（已排除浏览器与开发工具专属项）",
        default_selected: true,
        sub_paths: &["Library/Caches"],
        scope: RuleScope::DirChildren(LIBRARY_CACHES_EXCLUDES),
    },
    RuleDefinition {
        id: "dot_cache",
        name: "用户 .cache 目录",
        category: CleanCategory::AppCache,
        risk_level: RiskLevel::Safe,
        description: "含 uv、工具链等；已排除模型权重目录",
        default_selected: true,
        sub_paths: &[".cache"],
        scope: RuleScope::DirChildren(DOT_CACHE_EXCLUDES),
    },
    RuleDefinition {
        id: "app_support_caches",
        name: "Application Support 可再生缓存",
        category: CleanCategory::AppCache,
        risk_level: RiskLevel::Safe,
        description: "各应用下的 Cache / Code Cache / GPUCache 等",
        default_selected: true,
        sub_paths: &["Library/Application Support"],
        scope: RuleScope::AppSupportLeaves,
    },
    RuleDefinition {
        id: "zsh_completion_cache",
        name: "Zsh 补全缓存",
        category: CleanCategory::AppCache,
        risk_level: RiskLevel::Safe,
        description: "`.zcompdump` 补全转储",
        default_selected: true,
        sub_paths: &[],
        scope: RuleScope::HomeFiles(".zcompdump"),
    },
    // --- 废纸篓与安装残留 ---
    RuleDefinition {
        id: "user_trash",
        name: "废纸篓",
        category: CleanCategory::Trash,
        risk_level: RiskLevel::Recommended,
        description: "废纸篓中仍占空间的文件",
        default_selected: false,
        sub_paths: &[".Trash"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "downloads_installers",
        name: "下载目录安装包 (DMG / PKG)",
        category: CleanCategory::Trash,
        risk_level: RiskLevel::Recommended,
        description: "Downloads 顶层安装包",
        default_selected: false,
        sub_paths: &["Downloads"],
        scope: RuleScope::Paths,
    },
];

#[cfg(target_os = "windows")]
const CLEAN_RULES: &[RuleDefinition] = &[
    // --- 微信清理 ---
    RuleDefinition {
        id: "wechat_webkit_cache",
        name: "微信网页内核与小程序缓存",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Safe,
        description: "内置浏览器页面渲染、小程序与内核引擎缓存",
        default_selected: true,
        sub_paths: &[
            "AppData/Roaming/Tencent/xwechat/radium/Cache",
            "AppData/Roaming/Tencent/xwechat/radium/Code Cache",
            "AppData/Roaming/Tencent/xwechat/radium/GPUCache",
            "AppData/Roaming/Tencent/WeChat/radium/Cache",
            "AppData/Roaming/Tencent/WeChat/radium/Code Cache",
            "AppData/Roaming/Tencent/WeChat/radium/GPUCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "wechat_timeline_stream",
        name: "微信朋友圈与流媒体缓存",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Safe,
        description: "朋友圈图片/视频、公众号图文、视频号流媒体与头像缓存",
        default_selected: true,
        sub_paths: &[
            "Documents/WeChat Files/*/FileStorage/Cache",
            "Documents/WeChat Files/*/FileStorage/Sns/Cache",
            "Documents/WeChat Files/*/FileStorage/General/Cache",
            "Documents/xwechat_files/*/cache",
            "Documents/xwechat_files/*/avatar",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "wechat_temp_preview",
        name: "微信临时运行文件与预览副本",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Safe,
        description: "查看文档/视频时生成的临时文件与运行日志",
        default_selected: true,
        sub_paths: &[
            "Documents/WeChat Files/*/FileStorage/Temp",
            "Documents/WeChat Files/*/FileStorage/Message/MessageTemp",
            "Documents/xwechat_files/*/temp",
            "AppData/Roaming/Tencent/WeChat/log",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "wechat_chat_images",
        name: "微信聊天历史图片",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Recommended,
        description: "聊天中收发的历史图片（清理后聊天记录中原图将提示已过期）",
        default_selected: false,
        sub_paths: &[
            "Documents/WeChat Files/*/FileStorage/MsgAttach",
            "Documents/WeChat Files/*/FileStorage/Image",
            "Documents/xwechat_files/*/msg/attach",
            "Documents/xwechat_files/*/FileStorage/Image",
        ],
        scope: RuleScope::MonthlyAggregate,
    },
    RuleDefinition {
        id: "wechat_chat_videos",
        name: "微信聊天接收视频",
        category: CleanCategory::Wechat,
        risk_level: RiskLevel::Caution,
        description: "聊天接收的视频文件（空间大户，清理后聊天窗口内无法直接播放）",
        default_selected: false,
        sub_paths: &[
            "Documents/WeChat Files/*/FileStorage/Video",
            "Documents/xwechat_files/*/msg/video",
            "Documents/xwechat_files/*/FileStorage/Video",
        ],
        scope: RuleScope::MonthlyAggregate,
    },
    // --- QQ 清理 ---
    RuleDefinition {
        id: "qq_engine_cache",
        name: "QQ 核心渲染与代码缓存",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Safe,
        description: "QQNT 渲染缓存、GPU 缓存与崩溃转储",
        default_selected: true,
        sub_paths: &[
            "AppData/Roaming/Tencent/QQ/Cache",
            "AppData/Roaming/Tencent/QQ/Code Cache",
            "AppData/Roaming/Tencent/QQ/GPUCache",
            "AppData/Roaming/Tencent/QQ/Crashpad",
            "AppData/Roaming/Tencent/QQ/blob_storage",
            "AppData/Roaming/Tencent/QQ/Shared Dictionary",
            "AppData/Roaming/Tencent/QQ/DawnCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "qq_emoji_stickers",
        name: "QQ 表情包与缩略图缓存",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Safe,
        description: "表情包、群自定义表情及缩略图缓存（再次浏览自动下载）",
        default_selected: true,
        sub_paths: &[
            "Documents/Tencent Files/*/nt_qq/nt_data/Emoji",
            "Documents/Tencent Files/*/nt_qq/nt_data/Pic/Thumb",
            "Documents/Tencent Files/*/nt_qq/nt_data/Pic/Cache",
            "Documents/Tencent Files/*/Image/Group2",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "qq_temp_files",
        name: "QQ 运行临时文件与截图暂存",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Safe,
        description: "截图剪贴板交换区、上传中转临时文件及预览流",
        default_selected: true,
        sub_paths: &[
            "Documents/Tencent Files/*/nt_qq/nt_temp",
            "Documents/Tencent Files/*/nt_qq/nt_data/temp",
            "AppData/Roaming/Tencent/QQ/Temp",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "qq_chat_images",
        name: "QQ 聊天高清原图",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Recommended,
        description: "聊天中收发的高清原图文件（位于 Pic/Ori，清理后无法查看原图）",
        default_selected: false,
        sub_paths: &["Documents/Tencent Files/*/nt_qq/nt_data/Pic/Ori"],
        scope: RuleScope::MonthlyAggregate,
    },
    RuleDefinition {
        id: "qq_chat_videos",
        name: "QQ 聊天接收视频",
        category: CleanCategory::Qq,
        risk_level: RiskLevel::Caution,
        description: "群聊与私聊接收的短视频与高清视频（位于 Video 目录，占用较大）",
        default_selected: false,
        sub_paths: &["Documents/Tencent Files/*/nt_qq/nt_data/Video"],
        scope: RuleScope::MonthlyAggregate,
    },
    // --- 浏览器缓存 ---
    RuleDefinition {
        id: "chrome_cache",
        name: "Google Chrome 浏览缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "各配置文件网页与 GPU 缓存",
        default_selected: true,
        sub_paths: &[
            "AppData/Local/Google/Chrome/User Data/*/Cache",
            "AppData/Local/Google/Chrome/User Data/*/Code Cache",
            "AppData/Local/Google/Chrome/User Data/*/GPUCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "edge_cache",
        name: "Microsoft Edge 浏览缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "各配置文件网页与 GPU 缓存",
        default_selected: true,
        sub_paths: &[
            "AppData/Local/Microsoft/Edge/User Data/*/Cache",
            "AppData/Local/Microsoft/Edge/User Data/*/Code Cache",
            "AppData/Local/Microsoft/Edge/User Data/*/GPUCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "brave_cache",
        name: "Brave 浏览缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "各配置文件网页与 GPU 缓存",
        default_selected: true,
        sub_paths: &[
            "AppData/Local/BraveSoftware/Brave-Browser/User Data/*/Cache",
            "AppData/Local/BraveSoftware/Brave-Browser/User Data/*/Code Cache",
            "AppData/Local/BraveSoftware/Brave-Browser/User Data/*/GPUCache",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "firefox_cache",
        name: "Firefox 浏览缓存",
        category: CleanCategory::Browser,
        risk_level: RiskLevel::Safe,
        description: "Firefox 网页资源缓存",
        default_selected: true,
        sub_paths: &["AppData/Local/Mozilla/Firefox/Profiles/*/cache2"],
        scope: RuleScope::Paths,
    },
    // --- 开发者工具 ---
    RuleDefinition {
        id: "node_pnpm_npm_cache",
        name: "npm / pnpm / yarn 缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "Node 包管理器下载缓存",
        default_selected: true,
        sub_paths: &[
            "AppData/Local/npm-cache",
            "AppData/Local/pnpm-cache",
            "AppData/Local/Yarn/Cache",
            ".npm/_cacache",
            ".npm/_logs",
        ],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "bun_corepack_cache",
        name: "Bun / Corepack 缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "Bun 安装缓存与 Corepack",
        default_selected: true,
        sub_paths: &[".bun/install/cache", "AppData/Local/node/corepack"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "pip_python_cache",
        name: "pip 下载包缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "pip wheel 与安装归档",
        default_selected: true,
        sub_paths: &["AppData/Local/pip/Cache"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "cargo_rustup_cache",
        name: "Rust cargo / rustup 缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "crates 下载缓存与 rustup 安装包",
        default_selected: true,
        sub_paths: &[".cargo/registry/cache", ".rustup/downloads"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "nuget_gradle_cache",
        name: "NuGet / Gradle 缓存",
        category: CleanCategory::Developer,
        risk_level: RiskLevel::Safe,
        description: "NuGet v3 缓存与 Gradle 构建缓存",
        default_selected: true,
        sub_paths: &["AppData/Local/NuGet/v3-cache", ".gradle/caches"],
        scope: RuleScope::Paths,
    },
    // --- 系统盘 (C:) 系统缓存与日志 ---
    RuleDefinition {
        id: "windows_sys_temp",
        name: "系统盘临时目录 (Windows\\Temp)",
        category: CleanCategory::SystemLogs,
        risk_level: RiskLevel::Recommended,
        description: "系统盘 Windows\\Temp 临时安装与运行缓存",
        default_selected: false,
        sub_paths: &["Windows/Temp"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "windows_prefetch",
        name: "Windows 预读取缓存 (Prefetch)",
        category: CleanCategory::SystemLogs,
        risk_level: RiskLevel::Recommended,
        description: "系统盘应用启动预读取缓存（清理后自动重建）",
        default_selected: false,
        sub_paths: &["Windows/Prefetch"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "windows_cbs_logs",
        name: "Windows CBS 日志",
        category: CleanCategory::SystemLogs,
        risk_level: RiskLevel::Recommended,
        description: "Windows 组件维护日志",
        default_selected: false,
        sub_paths: &["Windows/Logs/CBS"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "windows_user_temp",
        name: "用户临时文件 (AppData\\Local\\Temp)",
        category: CleanCategory::SystemLogs,
        risk_level: RiskLevel::Recommended,
        description: "系统盘用户临时与解压文件",
        default_selected: false,
        sub_paths: &["AppData/Local/Temp"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "windows_crash_dumps",
        name: "应用崩溃转储文件",
        category: CleanCategory::SystemLogs,
        risk_level: RiskLevel::Safe,
        description: "AppData\\Local\\CrashDumps 崩溃转储",
        default_selected: true,
        sub_paths: &["AppData/Local/CrashDumps"],
        scope: RuleScope::Paths,
    },
    // --- 应用通用缓存 ---
    RuleDefinition {
        id: "windows_d3d_cache",
        name: "DirectX 着色器缓存",
        category: CleanCategory::AppCache,
        risk_level: RiskLevel::Safe,
        description: "DirectX 图形着色器编译缓存",
        default_selected: true,
        sub_paths: &["AppData/Local/D3DSCache"],
        scope: RuleScope::Paths,
    },
    RuleDefinition {
        id: "dot_cache",
        name: "用户 .cache 目录",
        category: CleanCategory::AppCache,
        risk_level: RiskLevel::Safe,
        description: "含 uv、工具链等；已排除模型权重目录",
        default_selected: true,
        sub_paths: &[".cache"],
        scope: RuleScope::DirChildren(DOT_CACHE_EXCLUDES),
    },
    RuleDefinition {
        id: "app_support_caches",
        name: "AppData 应用可再生缓存",
        category: CleanCategory::AppCache,
        risk_level: RiskLevel::Safe,
        description: "各应用下的 Cache / Code Cache / GPUCache 等",
        default_selected: true,
        sub_paths: &["AppData/Roaming", "AppData/Local"],
        scope: RuleScope::AppSupportLeaves,
    },
    // --- 回收站与安装包 ---
    RuleDefinition {
        id: "downloads_installers",
        name: "下载目录安装包 (EXE / MSI / MSIX / ISO)",
        category: CleanCategory::Trash,
        risk_level: RiskLevel::Recommended,
        description: "Downloads 顶层安装包",
        default_selected: false,
        sub_paths: &["Downloads"],
        scope: RuleScope::Paths,
    },
];

fn is_symlink_or_reparse(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x0400 != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

pub fn is_protected_chat_database(path: &Path) -> bool {
    if path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "db" | "db-wal"
                    | "db-shm"
                    | "sqlite"
                    | "sqlite3"
                    | "db3"
                    | "db-journal"
                    | "sqlite-wal"
                    | "sqlite-shm"
                    | "sqlite3-wal"
                    | "sqlite3-shm"
            )
        })
    {
        return true;
    }
    let mut names = path.components().map(|part| part.as_os_str());
    let in_chat_tree = names.any(|part| {
        [
            "xwechat_files",
            "WeChat Files",
            "Tencent Files",
            "nt_data",
            "com.tencent.xinWeChat",
            "com.tencent.qq",
        ]
        .iter()
        .any(|name| part.eq_ignore_ascii_case(*name))
    });
    if !in_chat_tree {
        return false;
    }
    let mut names = names.peekable();
    while let Some(name) = names.next() {
        if name.eq_ignore_ascii_case("db") || name.eq_ignore_ascii_case("db_storage") {
            return true;
        }
        if name.eq_ignore_ascii_case("msg")
            && !names.peek().is_some_and(|child| {
                ["attach", "video", "file", "temp"]
                    .iter()
                    .any(|name| child.eq_ignore_ascii_case(*name))
            })
        {
            return true;
        }
    }
    false
}

#[derive(Clone)]
struct Locations {
    home: PathBuf,
    documents: Option<PathBuf>,
    downloads: Option<PathBuf>,
    local: Option<PathBuf>,
    roaming: Option<PathBuf>,
    windows: Option<PathBuf>,
}

impl Locations {
    fn current() -> Option<Self> {
        let home = dirs::home_dir()?;
        #[cfg(not(windows))]
        let home = home.canonicalize().ok()?;
        Some(Self {
            home,
            documents: dirs::document_dir(),
            downloads: dirs::download_dir(),
            local: dirs::data_local_dir(),
            roaming: dirs::data_dir(),
            windows: windows_directory(),
        })
    }

    fn resolve<'a>(&'a self, pattern: &'a str) -> Option<(&'a Path, &'a str)> {
        if cfg!(windows) {
            for (prefix, path) in [
                ("Documents", &self.documents),
                ("Downloads", &self.downloads),
                ("AppData/Local", &self.local),
                ("AppData/Roaming", &self.roaming),
                ("Windows", &self.windows),
            ] {
                if let Some(rest) = pattern.strip_prefix(prefix) {
                    if rest.is_empty() || rest.starts_with('/') {
                        return Some((path.as_deref()?, rest.trim_start_matches('/')));
                    }
                }
            }
        }
        Some((&self.home, pattern))
    }
}

#[cfg(windows)]
pub(crate) fn windows_directory() -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::SystemInformation::GetSystemWindowsDirectoryW;
    let mut buffer = vec![0u16; 32768];
    let len =
        unsafe { GetSystemWindowsDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    (len > 0 && len < buffer.len()).then(|| PathBuf::from(OsString::from_wide(&buffer[..len])))
}

#[cfg(not(windows))]
fn windows_directory() -> Option<PathBuf> {
    None
}

fn safe_metadata(path: &Path) -> std::io::Result<fs::Metadata> {
    let meta = fs::symlink_metadata(path)?;
    if is_symlink_or_reparse(&meta) {
        return Err(std::io::Error::other("已跳过链接或重解析点"));
    }
    Ok(meta)
}

pub(crate) fn check_ancestors(path: &Path) -> std::io::Result<()> {
    if !path.is_absolute() {
        return Err(std::io::Error::other("需要绝对路径"));
    }
    let mut current = PathBuf::new();
    for part in path.components() {
        use std::path::Component::{Normal, Prefix, RootDir};
        match part {
            Prefix(_) | RootDir => current.push(part),
            Normal(_) => {
                current.push(part);
                if !safe_metadata(&current)?.is_dir() {
                    return Err(std::io::Error::other("上级路径不是目录"));
                }
            }
            _ => return Err(std::io::Error::other("路径包含非法分量")),
        }
    }
    Ok(())
}

fn expand_sub_path(base: &Path, pattern: &str) -> (Vec<PathBuf>, bool) {
    if let Err(err) = check_ancestors(base) {
        return (Vec::new(), err.kind() != std::io::ErrorKind::NotFound);
    }
    let mut paths = vec![base.to_path_buf()];
    let mut incomplete = false;
    for part in pattern.split('/').filter(|part| !part.is_empty()) {
        let mut next = Vec::new();
        for dir in paths {
            if let Some(prefix) = part.strip_suffix('*') {
                for entry in children(&dir, &mut incomplete) {
                    let name = entry.file_name();
                    let name = name.to_string_lossy();
                    if !name.starts_with('.') && name.starts_with(prefix) {
                        push_directory(entry.path(), &mut next, &mut incomplete);
                    }
                }
            } else {
                push_directory(dir.join(part), &mut next, &mut incomplete);
            }
        }
        paths = next;
    }
    (paths, incomplete)
}

fn children(path: &Path, incomplete: &mut bool) -> Vec<fs::DirEntry> {
    match fs::read_dir(path) {
        Ok(entries) => entries
            .filter_map(|entry| entry.map_err(|_| *incomplete = true).ok())
            .collect(),
        Err(err) => {
            if err.kind() != std::io::ErrorKind::NotFound {
                *incomplete = true;
            }
            Vec::new()
        }
    }
}

fn push_directory(path: PathBuf, paths: &mut Vec<PathBuf>, incomplete: &mut bool) {
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_dir() && !is_symlink_or_reparse(&meta) => paths.push(path),
        Ok(_) => {}
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => *incomplete = true,
    }
}

fn installer(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            let ext = ext.to_ascii_lowercase();
            if cfg!(windows) {
                matches!(ext.as_str(), "exe" | "msi" | "msix" | "iso")
            } else {
                matches!(ext.as_str(), "dmg" | "pkg" | "iso")
            }
        })
}

fn modified_secs(meta: &fs::Metadata) -> Option<u64> {
    meta.modified()
        .ok()?
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs())
}

fn parse_month_str(name: &str) -> Option<(i32, u32)> {
    let (year, month) = name.split_once('-')?;
    if year.len() != 4
        || !(1..=2).contains(&month.len())
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'-')
    {
        return None;
    }
    let year = year.parse().ok()?;
    let month = month.parse().ok()?;
    ((2000..=2099).contains(&year) && (1..=12).contains(&month)).then_some((year, month))
}

fn timestamp_to_year_month(secs: u64) -> (i32, u32) {
    let days = (secs / 86400) as i64;
    let z = days + 719468;
    let era = z / 146097;
    let doe = (z - era * 146097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    ((y + i64::from(m <= 2)) as i32, m)
}

#[cfg(windows)]
use crate::windows_fs::FileState;

#[cfg(not(windows))]
#[derive(Debug, PartialEq, Eq)]
struct FileState {
    size: u64,
    modified: SystemTime,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
}

fn file_state(path: &Path, meta: &fs::Metadata) -> std::io::Result<FileState> {
    #[cfg(windows)]
    {
        let _ = meta;
        crate::windows_fs::file_state(path)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        Ok(FileState {
            size: meta.len(),
            modified: meta.modified()?,
            #[cfg(unix)]
            identity: (meta.dev(), meta.ino(), meta.ctime(), meta.ctime_nsec()),
        })
    }
}

struct Candidate {
    path: PathBuf,
    state: FileState,
}

impl Candidate {
    fn estimated_bytes(&self) -> u64 {
        #[cfg(windows)]
        {
            if self.state.links == 1 {
                self.state.allocation
            } else {
                0
            }
        }
        #[cfg(not(windows))]
        self.state.size
    }

    fn delete(&self) -> std::io::Result<u64> {
        #[cfg(windows)]
        return crate::windows_fs::remove_file(&self.path, &self.state);
        #[cfg(not(windows))]
        {
            check_ancestors(
                self.path
                    .parent()
                    .ok_or_else(|| std::io::Error::other("缺少上级目录"))?,
            )?;
            let meta = safe_metadata(&self.path)?;
            if !meta.is_file() || file_state(&self.path, &meta)? != self.state {
                return Err(std::io::Error::other("文件自扫描后已变化"));
            }
            fs::remove_file(&self.path)?;
            Ok(self.estimated_bytes())
        }
    }
}

#[derive(Default)]
struct RuleScan {
    paths: Vec<String>,
    candidates: Vec<Candidate>,
    groups: BTreeMap<GroupKey, Group>,
    incomplete: bool,
}

#[derive(Eq, PartialEq, Ord, PartialOrd)]
enum GroupKey {
    Path(PathBuf),
    Month(i32, u32),
}

#[derive(Default)]
struct Group {
    bytes: u64,
    count: usize,
    modified: Option<u64>,
    example_path: PathBuf,
    indexes: Vec<usize>,
}

fn path_key(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        PathBuf::from(path.to_string_lossy().replace('/', "\\").to_lowercase())
    }
    #[cfg(not(windows))]
    path.to_path_buf()
}

fn is_chat_image(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| match ext.to_ascii_lowercase().as_str() {
            "jpg" | "jpeg" | "png" | "gif" | "bmp" | "webp" | "heic" | "tiff" => true,
            "dat" => path.components().any(|part| {
                ["image", "thumb", "pic", "msgattach"]
                    .iter()
                    .any(|name| part.as_os_str().eq_ignore_ascii_case(*name))
            }),
            _ => false,
        })
}

fn record_tree(
    root: &Path,
    target: &Path,
    rule: &RuleDefinition,
    scan: &mut RuleScan,
    claimed: &mut HashSet<PathBuf>,
) {
    let walker = WalkDir::new(target)
        .follow_links(false)
        .follow_root_links(false);
    for entry in walker.into_iter().filter_entry(|entry| {
        !is_protected_chat_database(entry.path())
            && !entry.file_name().to_string_lossy().starts_with('.')
            && entry
                .metadata()
                .is_ok_and(|meta| !is_symlink_or_reparse(&meta))
    }) {
        let entry = match entry {
            Ok(entry) if entry.file_type().is_file() => entry,
            Ok(_) => continue,
            Err(_) => {
                scan.incomplete = true;
                continue;
            }
        };
        let path = entry.path();
        if cfg!(windows) && rule.id == "wechat_chat_images" && !is_chat_image(path) {
            continue;
        }
        let key = path_key(path);
        if claimed.contains(&key) {
            continue;
        }
        let state = entry.metadata().ok().and_then(|meta| {
            let state = file_state(path, &meta).ok()?;
            Some((state, modified_secs(&meta)))
        });
        let Some((state, modified)) = state else {
            scan.incomplete = true;
            continue;
        };
        let (group_key, example) = if matches!(rule.scope, RuleScope::MonthlyAggregate) {
            let month_dir = path
                .ancestors()
                .skip(1)
                .take_while(|ancestor| *ancestor != root)
                .find_map(|dir| Some((parse_month_str(dir.file_name()?.to_str()?)?, dir)));
            let (year, month) = month_dir
                .map(|(date, _)| date)
                .or_else(|| modified.map(timestamp_to_year_month))
                .filter(|(year, _)| (2000..=2099).contains(year))
                .unwrap_or((0, 0));
            (
                GroupKey::Month(year, month),
                month_dir.map_or(path, |(_, dir)| dir),
            )
        } else {
            (GroupKey::Path(target.to_path_buf()), target)
        };
        let candidate = Candidate {
            path: path.to_path_buf(),
            state,
        };
        let group = scan.groups.entry(group_key).or_default();
        if group.count == 0 {
            group.example_path = example.to_path_buf();
        }
        group.bytes += candidate.estimated_bytes();
        group.count += 1;
        group.modified = group.modified.max(modified);
        group.indexes.push(scan.candidates.len());
        scan.candidates.push(candidate);
        claimed.insert(key);
    }
}

fn scan_rule(
    rule: &RuleDefinition,
    locations: &Locations,
    claimed: &mut HashSet<PathBuf>,
) -> RuleScan {
    let mut scan = RuleScan::default();
    let mut roots = Vec::new();
    let mut seen = HashSet::new();
    for pattern in rule.sub_paths {
        let Some((base, relative)) = locations.resolve(pattern) else {
            scan.incomplete = true;
            continue;
        };
        let (paths, incomplete) = expand_sub_path(base, relative);
        scan.incomplete |= incomplete;
        roots.extend(paths.into_iter().filter(|path| seen.insert(path_key(path))));
    }
    if matches!(rule.scope, RuleScope::HomeFiles(_)) && check_ancestors(&locations.home).is_ok() {
        roots.push(locations.home.clone());
    }

    for root in roots {
        scan.paths.push(root.to_string_lossy().into_owned());
        let entries = children(&root, &mut scan.incomplete);
        for entry in entries {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let path = entry.path();
            if let RuleScope::HomeFiles(prefix) = rule.scope {
                if name.starts_with(prefix) && entry.file_type().is_ok_and(|kind| kind.is_file()) {
                    // HomeFiles is the only scope that deliberately includes dotfiles.
                    match safe_metadata(&path).and_then(|meta| file_state(&path, &meta)) {
                        Ok(state) if claimed.insert(path_key(&path)) => {
                            let candidate = Candidate {
                                path: path.clone(),
                                state,
                            };
                            scan.groups.insert(
                                GroupKey::Path(path.clone()),
                                Group {
                                    bytes: candidate.estimated_bytes(),
                                    count: 1,
                                    example_path: path,
                                    indexes: vec![scan.candidates.len()],
                                    modified: None,
                                },
                            );
                            scan.candidates.push(candidate);
                        }
                        Ok(_) => {}
                        Err(_) => scan.incomplete = true,
                    }
                }
                continue;
            }
            if name.starts_with('.')
                || matches!(rule.scope, RuleScope::DirChildren(excluded)
                if excluded.iter().any(|item| name.eq_ignore_ascii_case(item)))
            {
                continue;
            }
            if rule.id == "downloads_installers"
                && (!installer(&path) || !entry.file_type().is_ok_and(|kind| kind.is_file()))
            {
                continue;
            }
            if matches!(rule.scope, RuleScope::AppSupportLeaves) {
                if !safe_metadata(&path).is_ok_and(|meta| meta.is_dir()) {
                    continue;
                }
                for leaf in APP_SUPPORT_LEAF_NAMES {
                    let target = path.join(leaf);
                    match fs::symlink_metadata(&target) {
                        Ok(meta) if meta.is_dir() && !is_symlink_or_reparse(&meta) => {
                            record_tree(&root, &target, rule, &mut scan, claimed);
                        }
                        Ok(_) => {}
                        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                        Err(_) => scan.incomplete = true,
                    }
                }
            } else {
                record_tree(&root, &path, rule, &mut scan, claimed);
            }
        }
    }
    scan
}

#[cfg(windows)]
pub(crate) fn open_windows_recycle_bin() -> Result<(), String> {
    let windows = windows_directory().ok_or("无法获取 Windows 目录")?;
    std::process::Command::new(windows.join("explorer.exe"))
        .arg("shell:RecycleBinFolder")
        .spawn()
        .map(|_| ())
        .map_err(|err| err.to_string())
}

pub(crate) fn system_drive_root() -> Option<String> {
    let windows = windows_directory()?;
    windows
        .ancestors()
        .last()
        .map(|root| root.to_string_lossy().into_owned())
}

#[cfg(target_os = "windows")]
pub fn get_drive_capacity(drive_root: &str) -> (u64, u64) {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = std::ffi::OsStr::new(drive_root)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut free_available = 0u64;
    let mut total_bytes = 0u64;
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_available,
            &mut total_bytes,
            std::ptr::null_mut(),
        )
    };
    if ok != 0 {
        (total_bytes, free_available)
    } else {
        (0, 0)
    }
}

/// Get primary disk total and free capacity (bytes)
pub fn get_disk_capacity() -> (u64, u64) {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("df").args(["-k", "/"]).output();
        if let Ok(out) = output {
            let text = String::from_utf8_lossy(&out.stdout);
            let lines: Vec<&str> = text.lines().collect();
            if lines.len() >= 2 {
                let parts: Vec<&str> = lines[1].split_whitespace().collect();
                // Typical macOS df -k format:
                // Filesystem 1024-blocks Used Available Capacity ...
                if parts.len() >= 4 {
                    if let (Ok(total_kb), Ok(free_kb)) =
                        (parts[1].parse::<u64>(), parts[3].parse::<u64>())
                    {
                        return (total_kb * 1024, free_kb * 1024);
                    }
                }
            }
        }
        (0, 0)
    }
    #[cfg(target_os = "windows")]
    {
        system_drive_root()
            .as_deref()
            .map(get_drive_capacity)
            .unwrap_or_default()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        (0, 0)
    }
}

#[derive(Default)]
struct ScanSnapshot {
    id: u64,
    items: HashMap<String, ItemSnapshot>,
}

struct ItemSnapshot {
    candidates: Vec<Candidate>,
    details: HashMap<String, Vec<usize>>,
}

static SNAPSHOT: Mutex<Option<ScanSnapshot>> = Mutex::new(None);
static NEXT_SCAN_ID: AtomicU64 = AtomicU64::new(1);

fn build_scan(locations: Option<&Locations>) -> (DiskCleanScanResult, ScanSnapshot) {
    let supported = cfg!(any(target_os = "macos", windows));
    let (disk_total_bytes, disk_free_bytes) = get_disk_capacity();
    let mut snapshot = ScanSnapshot {
        id: NEXT_SCAN_ID.fetch_add(1, Ordering::Relaxed),
        ..ScanSnapshot::default()
    };
    let mut scan = DiskCleanScanResult {
        scan_id: snapshot.id,
        supported,
        total_scanned_bytes: 0,
        total_safe_bytes: 0,
        total_recommended_bytes: 0,
        total_caution_bytes: 0,
        total_files: 0,
        items: Vec::new(),
        has_permission_issues: locations.is_none() && supported,
        disk_total_bytes,
        disk_free_bytes,
        system_drive: if cfg!(windows) {
            system_drive_root()
        } else {
            None
        },
        full_disk_client_name: if cfg!(target_os = "macos")
            && !crate::macos_privacy::full_disk_access_granted()
        {
            crate::macos_privacy::privacy_client_name()
        } else {
            String::new()
        },
    };
    let Some(locations) = locations else {
        return (scan, snapshot);
    };
    let mut claimed = HashSet::new();
    for rule in CLEAN_RULES {
        let rule_scan = scan_rule(rule, locations, &mut claimed);
        scan.has_permission_issues |= rule_scan.incomplete;
        if rule_scan.paths.is_empty() && !rule_scan.incomplete {
            continue;
        }
        let mut groups: Vec<_> = rule_scan.groups.into_iter().rev().collect();
        if !matches!(rule.scope, RuleScope::MonthlyAggregate) {
            groups.sort_by_key(|(_, group)| std::cmp::Reverse(group.bytes));
            groups.truncate(20);
        }
        let mut item_snapshot = ItemSnapshot {
            candidates: rule_scan.candidates,
            details: HashMap::new(),
        };
        let details = groups
            .into_iter()
            .enumerate()
            .map(|(index, (key, group))| {
                let id = index.to_string();
                let name = match key {
                    GroupKey::Month(0, _) => "日期未知".into(),
                    GroupKey::Month(year, month) => format!("{year}年{month:02}月"),
                    GroupKey::Path(path) => {
                        if matches!(rule.scope, RuleScope::AppSupportLeaves) {
                            path.parent()
                                .and_then(Path::file_name)
                                .map(|app| {
                                    format!(
                                        "{}/{}",
                                        app.to_string_lossy(),
                                        path.file_name().unwrap_or_default().to_string_lossy()
                                    )
                                })
                                .unwrap_or_else(|| path.to_string_lossy().into_owned())
                        } else {
                            path.file_name()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .into_owned()
                        }
                    }
                };
                item_snapshot.details.insert(id.clone(), group.indexes);
                CleanSubDetail {
                    id,
                    path: group.example_path.to_string_lossy().into_owned(),
                    name,
                    size_bytes: group.bytes,
                    file_count: group.count as u64,
                    modified_at: group.modified,
                }
            })
            .collect();
        let size_bytes = item_snapshot
            .candidates
            .iter()
            .map(Candidate::estimated_bytes)
            .sum();
        let file_count = item_snapshot.candidates.len() as u64;
        scan.total_scanned_bytes += size_bytes;
        scan.total_files += file_count;
        match rule.risk_level {
            RiskLevel::Safe => scan.total_safe_bytes += size_bytes,
            RiskLevel::Recommended => scan.total_recommended_bytes += size_bytes,
            RiskLevel::Caution => scan.total_caution_bytes += size_bytes,
        }
        scan.items.push(CleanItem {
            id: rule.id.into(),
            name: rule.name.into(),
            category: rule.category.clone(),
            risk_level: rule.risk_level.clone(),
            description: rule.description.into(),
            size_bytes,
            file_count,
            paths: rule_scan.paths,
            default_selected: rule.default_selected && file_count > 0 && !rule_scan.incomplete,
            details,
            is_permission_denied: rule_scan.incomplete,
        });
        snapshot.items.insert(rule.id.into(), item_snapshot);
    }
    (scan, snapshot)
}

pub fn scan_disk_clean_items() -> DiskCleanScanResult {
    let mut slot = SNAPSHOT
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let locations = if cfg!(any(target_os = "macos", windows)) {
        Locations::current()
    } else {
        None
    };
    let (scan, snapshot) = build_scan(locations.as_ref());
    *slot = Some(snapshot);
    scan
}

fn failure(message: impl Into<String>) -> CleanExecutionResult {
    CleanExecutionResult {
        freed_bytes: 0,
        deleted_files_count: 0,
        errors: vec![message.into()],
        success: false,
    }
}

fn execute_at(snapshot: &ScanSnapshot, request: &CleanExecutionRequest) -> CleanExecutionResult {
    if !request.delete_permanently {
        return failure("此操作需要确认永久删除");
    }
    if request.scan_id != snapshot.id {
        return failure("扫描结果已失效，请重新扫描");
    }
    let mut candidates = Vec::new();
    let mut seen = HashSet::new();
    for target in &request.targets {
        let Some(item) = snapshot.items.get(&target.item_id) else {
            return failure("清理项目不在本次扫描结果中");
        };
        if let Some(detail_id) = &target.detail_id {
            let Some(indexes) = item.details.get(detail_id) else {
                return failure("清理明细不在本次扫描结果中");
            };
            candidates.extend(indexes.iter().map(|&index| &item.candidates[index]));
        } else {
            candidates.extend(&item.candidates);
        }
    }
    if candidates.is_empty() {
        return failure("未选择可清理的文件");
    }
    let mut result = CleanExecutionResult {
        freed_bytes: 0,
        deleted_files_count: 0,
        errors: Vec::new(),
        success: true,
    };
    for candidate in candidates {
        if !seen.insert(&candidate.path) {
            continue;
        }
        match candidate.delete() {
            Ok(bytes) => {
                result.freed_bytes += bytes;
                result.deleted_files_count += 1;
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => {
                result.success = false;
                if result.errors.len() < 100 {
                    result
                        .errors
                        .push(format!("{}：{err}", candidate.path.display()));
                }
            }
        }
    }
    result
}

pub fn execute_clean(request: CleanExecutionRequest) -> CleanExecutionResult {
    let mut slot = SNAPSHOT
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let Some(snapshot) = slot
        .as_ref()
        .filter(|snapshot| snapshot.id == request.scan_id)
    else {
        return failure("扫描结果已失效，请重新扫描");
    };
    let result = execute_at(snapshot, &request);
    if request.delete_permanently {
        // Every execution consumes its preview. A refresh shows the remaining candidates.
        *slot = None;
    }
    result
}

/// Open macOS Privacy & Security panel (Full Disk Access)
pub fn open_full_disk_access_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        crate::macos_privacy::register_for_full_disk_access();
        Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles")
            .spawn()
            .map_err(|e| format!("打开系统设置失败: {}", e))?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("仅 macOS 支持此功能".to_string())
    }
}

#[cfg(test)]
mod safety_tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT_FIXTURE: std::sync::atomic::AtomicU64 =
                std::sync::atomic::AtomicU64::new(0);
            loop {
                let sequence = NEXT_FIXTURE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let p = std::env::temp_dir().join(format!(
                    "cleaner-safety-{}-{}",
                    std::process::id(),
                    sequence
                ));
                // Exclusive creation is essential: wall-clock timestamps can repeat
                // across test threads, causing one fixture's Drop to delete another.
                match fs::create_dir(&p) {
                    Ok(()) => {
                        #[cfg(not(windows))]
                        let p = p.canonicalize().unwrap();
                        return Self(p);
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(e) => panic!("cannot create isolated fixture {}: {}", p.display(), e),
                }
            }
        }
        fn file(&self, relative: &str) -> PathBuf {
            let p = self.0.join(relative);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, b"fixture").unwrap();
            p
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn scan(fixture: &Fixture) -> (DiskCleanScanResult, ScanSnapshot) {
        let home = fixture.0.clone();
        build_scan(Some(&Locations {
            documents: Some(home.join("Documents")),
            downloads: Some(home.join("Downloads")),
            local: Some(home.join("AppData/Local")),
            roaming: Some(home.join("AppData/Roaming")),
            windows: Some(home.join("Windows")),
            home,
        }))
    }

    fn target(item_id: &str) -> CleanExecutionTarget {
        CleanExecutionTarget {
            item_id: item_id.into(),
            detail_id: None,
        }
    }

    fn execute(
        snapshot: &ScanSnapshot,
        targets: Vec<CleanExecutionTarget>,
    ) -> CleanExecutionResult {
        execute_at(
            snapshot,
            &CleanExecutionRequest {
                scan_id: snapshot.id,
                targets,
                delete_permanently: true,
            },
        )
    }

    #[test]
    fn scan_is_required_and_only_reviewed_files_are_deleted() {
        let fixture = Fixture::new();
        let selected = fixture.file(".cache/uv/selected");
        let changed = fixture.file(".cache/uv/changed");
        let moved = fixture.file(".cache/uv/replaced");
        let hidden = fixture.file(".cache/uv/.keep");
        let model = fixture.file(".cache/HuggingFace/weights");
        let (preview, snapshot) = scan(&fixture);
        assert_eq!(preview.total_files, 3);
        let added = fixture.file(".cache/uv/added-after-scan");
        fs::write(&changed, b"new content").unwrap();
        fs::rename(&moved, moved.with_extension("original")).unwrap();
        fixture.file(".cache/uv/replaced");
        let request = CleanExecutionRequest {
            scan_id: snapshot.id + 1,
            targets: vec![target("dot_cache")],
            delete_permanently: true,
        };
        assert!(!execute_at(&snapshot, &request).success);
        assert!(
            !execute_at(
                &snapshot,
                &CleanExecutionRequest {
                    scan_id: snapshot.id,
                    delete_permanently: false,
                    ..request
                }
            )
            .success
        );
        assert!(!execute(&snapshot, vec![target("dot_cache"), target("unknown")]).success);
        assert!(selected.exists());
        let result = execute(&snapshot, vec![target("dot_cache"), target("dot_cache")]);
        assert_eq!(result.deleted_files_count, 1);
        assert!(!result.success);
        assert!(!selected.exists());
        for path in [changed, moved, hidden, model, added] {
            assert!(path.exists());
        }
    }

    #[test]
    fn installers_are_top_level_and_use_platform_extensions() {
        let fixture = Fixture::new();
        let extension = if cfg!(windows) { "MSI" } else { "DMG" };
        let setup = fixture.file(&format!("Downloads/setup.{extension}"));
        let nested = fixture.file(&format!("Downloads/nested/setup.{extension}"));
        let personal = fixture.file("Downloads/personal.txt");
        let (preview, snapshot) = scan(&fixture);
        assert_eq!(preview.total_files, 1);
        assert_eq!(
            execute(&snapshot, vec![target("downloads_installers")]).deleted_files_count,
            1
        );
        assert!(!setup.exists());
        assert!(nested.exists() && personal.exists());
    }

    #[test]
    fn month_selection_uses_the_same_files_as_the_item() {
        let fixture = Fixture::new();
        let base = if cfg!(windows) {
            "Documents/xwechat_files/account1/msg/attach"
        } else {
            "Library/Containers/com.tencent.xinWeChat/Data/Documents/xwechat_files/account1/msg/attach"
        };
        let may = fixture.file(&format!("{base}/session/Image/2024-05/picture.jpg"));
        let june = fixture.file(&format!("{base}/session/Image/2024-06/picture.jpg"));
        let db = fixture.file(&format!("{base}/session/Image/2024-05/chat.db"));
        let (preview, snapshot) = scan(&fixture);
        let item = preview
            .items
            .iter()
            .find(|item| item.id == "wechat_chat_images")
            .unwrap();
        assert_eq!(item.file_count, 2);
        assert_eq!(item.details[0].name, "2024年06月");
        assert_eq!(item.details[1].name, "2024年05月");
        let result = execute(
            &snapshot,
            vec![CleanExecutionTarget {
                item_id: item.id.clone(),
                detail_id: Some(item.details[1].id.clone()),
            }],
        );
        assert_eq!(result.deleted_files_count, 1);
        assert!(!may.exists() && june.exists() && db.exists());
    }

    #[cfg(windows)]
    #[test]
    fn redirected_appdata_gives_each_file_one_rule() {
        let fixture = Fixture::new();
        let cache = fixture.file("redirected/pip/Cache/wheel");
        let (preview, snapshot) = build_scan(Some(&Locations {
            home: fixture.0.clone(),
            local: Some(fixture.0.join("redirected")),
            documents: None,
            downloads: None,
            roaming: None,
            windows: None,
        }));
        assert_eq!(preview.total_files, 1);
        assert!(!execute(&snapshot, vec![target("app_support_caches")]).success);
        assert!(cache.exists());
        assert_eq!(
            execute(&snapshot, vec![target("pip_python_cache")]).deleted_files_count,
            1
        );
    }

    #[cfg(windows)]
    #[test]
    fn rejects_windows_junction_replacing_a_scanned_directory() {
        let fixture = Fixture::new();
        let outside = Fixture::new();
        let own = fixture.file("Windows/Temp/group/file");
        let secret = outside.file("file");
        let (preview, snapshot) = scan(&fixture);
        assert_eq!(preview.total_files, 1);
        let group = own.parent().unwrap();
        fs::rename(group, group.with_extension("old")).unwrap();
        let windows = windows_directory().unwrap();
        let status = std::process::Command::new(windows.join("System32/cmd.exe"))
            .args(["/D", "/C", "mklink", "/J"])
            .arg(group)
            .arg(&outside.0)
            .status()
            .unwrap();
        assert!(status.success());
        let result = execute(&snapshot, vec![target("windows_sys_temp")]);
        assert!(!result.success);
        assert_eq!(result.deleted_files_count, 0);
        assert!(secret.is_file());
        fs::remove_dir(group).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn skips_links_and_rejects_replaced_ancestors() {
        use std::os::unix::fs::symlink;
        let fixture = Fixture::new();
        let outside = Fixture::new();
        let own = fixture.file(".cache/group/file");
        let secret = outside.file("file");
        symlink(&outside.0, fixture.0.join(".cache/link")).unwrap();
        let (preview, snapshot) = scan(&fixture);
        assert_eq!(preview.total_files, 1);
        let group = own.parent().unwrap();
        fs::rename(group, group.with_extension("old")).unwrap();
        symlink(&outside.0, group).unwrap();
        assert!(!execute(&snapshot, vec![target("dot_cache")]).success);
        assert!(secret.exists());
    }

    #[test]
    fn dates_and_chat_database_subtrees() {
        assert_eq!(parse_month_str("2024-05"), Some((2024, 5)));
        assert_eq!(parse_month_str("2024-+5"), None);
        assert_eq!(timestamp_to_year_month(1709164800), (2024, 2));
        assert!(is_protected_chat_database(Path::new(
            "Documents/XWECHAT_FILES/account/db_storage/inner.data"
        )));
        assert!(is_protected_chat_database(Path::new(
            "Documents/xwechat_files/account/msg/search/blob"
        )));
        assert!(!is_protected_chat_database(Path::new(
            "Documents/xwechat_files/account/msg/attach/image.jpg"
        )));
    }
}
