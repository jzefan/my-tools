#[cfg(feature = "plugin-cleaner")]
pub mod app_uninstaller;
#[cfg(feature = "plugin-docs")]
pub mod cli_merge;
pub mod command_util;
#[cfg(feature = "plugin-cleaner")]
pub mod disk_cleaner;
#[cfg(feature = "plugin-cleaner")]
pub mod disk_usage;
#[cfg(feature = "plugin-cleaner")]
pub mod docker_cleaner;
#[cfg(feature = "plugin-cleaner")]
pub mod macos_privacy;
#[cfg(feature = "plugin-media")]
pub mod media_publisher;
pub mod fs_service;
#[cfg(feature = "plugin-docs")]
mod image_export;
pub mod models;
#[cfg(feature = "plugin-netdisk")]
pub mod netdisk_service;
#[cfg(feature = "plugin-paper")]
pub mod paper_service;
#[cfg(feature = "plugin-docs")]
pub mod pdf_compress;
#[cfg(feature = "plugin-docs")]
pub mod pdf_convert;
#[cfg(feature = "plugin-docs")]
pub mod pdf_merge;
#[cfg(feature = "plugin-docs")]
pub mod pdf_watermark;
#[cfg(feature = "plugin-docs")]
pub mod preview_service;
#[cfg(feature = "plugin-docs")]
pub mod seal_export;
pub mod system_integration;
#[cfg(feature = "plugin-typing")]
pub mod typing_store;
#[cfg(feature = "plugin-cleaner")]
pub mod windows_optimizer;
#[cfg(all(windows, feature = "plugin-cleaner"))]
mod windows_fs;

use models::{DirContent, FileItem, LaunchContext, QuickPath};
#[cfg(any(feature = "plugin-docs", feature = "plugin-paper"))]
use models::OperationResult;
#[cfg(feature = "plugin-docs")]
use models::{
    CompressRequest, CompressResult, ConvertEngineStatus, ConvertRequest, ConvertResult,
    DocumentPreviewData, InsertPagesRequest, IntegrationStatus, MergeRequest, PdfToImageRequest,
    WatermarkAnalysis, WatermarkRemoveRequest,
};
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
#[cfg(feature = "plugin-cleaner")]
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{Emitter, Manager, State};

pub struct AppState {
    pub initial_context: Mutex<Option<LaunchContext>>,
}

// Tauri synchronous commands run in the invoke handler. Keep filesystem,
// subprocess and PDF work on the blocking pool instead of the UI thread.
async fn blocking_task<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| format!("后台任务失败: {}", e))?
}

#[cfg(feature = "plugin-cleaner")]
static CLEANER_OPERATION: Mutex<()> = Mutex::new(());
#[cfg(feature = "plugin-cleaner")]
static USAGE_GENERATION: AtomicU64 = AtomicU64::new(0);
#[cfg(any(feature = "plugin-docs", feature = "plugin-paper", feature = "plugin-cleaner"))]
static OFFICE_OPERATION: Mutex<()> = Mutex::new(());
#[cfg(feature = "plugin-paper")]
static PAPER_LIBRARY_OPERATION: Mutex<()> = Mutex::new(());

#[tauri::command]
fn get_launch_context(state: State<AppState>) -> LaunchContext {
    // 1. Check if we had launch args
    if let Ok(mut lock) = state.initial_context.lock() {
        if let Some(ctx) = lock.take() {
            return ctx;
        }
    }

    // 2. Check pending action file (from Finder Quick Action)
    if let Some(ctx) = system_integration::check_pending_action() {
        return ctx;
    }

    // 3. Default context
    let default_dir = fs_service::get_default_start_dir();
    LaunchContext {
        initial_paths: Vec::new(),
        initial_directory: default_dir,
        initial_action: "browse".to_string(),
    }
}

#[tauri::command]
fn poll_pending_action() -> Option<LaunchContext> {
    system_integration::check_pending_action()
}

#[tauri::command]
async fn get_directory_contents(
    path: String,
    show_hidden: Option<bool>,
) -> Result<DirContent, String> {
    blocking_task(move || fs_service::read_dir_content(&path, show_hidden.unwrap_or(false))).await
}

#[tauri::command]
async fn get_quick_directories() -> Result<Vec<QuickPath>, String> {
    blocking_task(move || Ok(fs_service::get_quick_paths())).await
}

#[tauri::command]
async fn get_file_info(path: String) -> Result<FileItem, String> {
    blocking_task(move || fs_service::get_file_metadata(&path)).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn merge_files(request: MergeRequest) -> Result<OperationResult, String> {
    blocking_task(move || {
        let _guard = OFFICE_OPERATION
            .lock()
            .map_err(|_| "转换任务锁不可用".to_string())?;

        pdf_merge::merge_documents(request)
    })
    .await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn insert_pages_into_pdf(request: InsertPagesRequest) -> Result<OperationResult, String> {
    blocking_task(move || {
        let _guard = OFFICE_OPERATION
            .lock()
            .map_err(|_| "转换任务锁不可用".to_string())?;

        pdf_merge::insert_pages_into_pdf(request)
    })
    .await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn convert_pdf_to_images(request: PdfToImageRequest) -> Result<OperationResult, String> {
    blocking_task(move || pdf_convert::convert_pdf_to_images(request)).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn compress_pdf_file(request: CompressRequest) -> Result<CompressResult, String> {
    blocking_task(move || pdf_compress::compress_pdf(request)).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn analyze_watermarks(path: String) -> Result<WatermarkAnalysis, String> {
    blocking_task(move || pdf_watermark::analyze_pdf_watermarks(&path)).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn remove_watermarks_from_pdf(
    request: WatermarkRemoveRequest,
) -> Result<OperationResult, String> {
    blocking_task(move || pdf_watermark::remove_pdf_watermarks(request)).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn convert_documents(request: ConvertRequest) -> Result<ConvertResult, String> {
    blocking_task(move || {
        let _guard = OFFICE_OPERATION
            .lock()
            .map_err(|_| "转换任务锁不可用".to_string())?;

        pdf_convert::convert_documents(request)
    })
    .await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn check_convert_conflicts(request: ConvertRequest) -> Result<Vec<String>, String> {
    blocking_task(move || Ok(pdf_convert::check_convert_conflicts(request))).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn read_document_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    blocking_task(move || {
        let path = std::path::Path::new(&path);
        let extension = path.extension().and_then(|value| value.to_str()).unwrap_or("").to_ascii_lowercase();
        if !matches!(extension.as_str(), "pdf" | "docx" | "png" | "jpg" | "jpeg" | "webp" | "gif") {
            return Err("无法读取该文件".to_string());
        }
        std::fs::read(path).map(tauri::ipc::Response::new)
            .map_err(|error| format!("无法读取文件：{}", error))
    }).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn save_stamped_file(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let output_path = request.headers().get("x-doc-tools-output")
        .and_then(|header| STANDARD.decode(header.as_bytes()).ok())
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .ok_or_else(|| "无效的输出路径".to_string())?;
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("无法读取盖章结果".to_string());
    };
    let data = data.clone();
    blocking_task(move || seal_export::save_stamped_file(std::path::Path::new(&output_path), &data)).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn read_pdf_for_word(path: String) -> Result<tauri::ipc::Response, String> {
    blocking_task(move || {
        let path = std::path::Path::new(&path);
        if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("pdf")) {
            return Err("请选择 PDF 文件".to_string());
        }
        std::fs::read(path).map(tauri::ipc::Response::new)
            .map_err(|error| format!("无法读取 PDF：{}", error))
    }).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn save_local_pdf_word(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let output_path = request.headers().get("x-doc-tools-output")
        .and_then(|header| STANDARD.decode(header.as_bytes()).ok())
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .ok_or_else(|| "无效的 Word 输出路径".to_string())?;
    let overwrite = request.headers().get("x-doc-tools-overwrite")
        .is_some_and(|value| value == "true");
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("无法读取 Word 转换结果".to_string());
    };
    let data = data.clone();
    blocking_task(move || {
        pdf_convert::save_local_pdf_word(std::path::Path::new(&output_path), &data, overwrite)
    }).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn save_local_word_pdf(request: tauri::ipc::Request<'_>) -> Result<u64, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let output_path = request.headers().get("x-doc-tools-output")
        .and_then(|header| STANDARD.decode(header.as_bytes()).ok())
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .ok_or_else(|| "无效的 PDF 输出路径".to_string())?;
    let overwrite = request.headers().get("x-doc-tools-overwrite")
        .is_some_and(|value| value == "true");
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("无法读取 PDF 转换结果".to_string());
    };
    let data = data.clone();
    blocking_task(move || {
        pdf_convert::save_local_word_pdf(std::path::Path::new(&output_path), &data, overwrite)
    }).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn get_convert_engine_status() -> Result<ConvertEngineStatus, String> {
    blocking_task(move || Ok(pdf_convert::check_convert_engines())).await
}

#[tauri::command]
async fn pick_file_dialog(
    app: tauri::AppHandle,
    prompt: Option<String>,
    for_folder: Option<bool>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    blocking_task(move || {
        let is_folder = for_folder.unwrap_or(false);
        let mut dialog = app.dialog().file().set_title(prompt.unwrap_or_else(|| {
            if is_folder { "请选择文件夹".into() } else { "请选择文件".into() }
        }));
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        let selected = if is_folder {
            dialog.blocking_pick_folder()
        } else {
            let defaults = ["pdf", "docx", "doc", "png", "jpg", "jpeg", "webp", "bmp", "tiff"];
            let custom: Vec<String> = extensions.unwrap_or_default().into_iter()
                .map(|item| item.trim().trim_start_matches('.').to_ascii_lowercase())
                .filter(|item| !item.is_empty() && item.chars().all(|ch| ch.is_ascii_alphanumeric()))
                .collect();
            let filters: Vec<&str> = if custom.is_empty() { defaults.to_vec() } else { custom.iter().map(String::as_str).collect() };
            dialog.add_filter("文件", &filters).blocking_pick_file()
        };
        selected.map(|file| file.into_path().map(|path| path.to_string_lossy().into_owned())
            .map_err(|e| format!("无法读取所选路径: {}", e))).transpose()
    }).await
}

#[tauri::command]
fn open_file_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn get_integration_status() -> Result<IntegrationStatus, String> {
    blocking_task(move || Ok(system_integration::check_status())).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn install_finder_service() -> Result<String, String> {
    blocking_task(move || system_integration::install_macos_service()).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn uninstall_finder_service() -> Result<String, String> {
    blocking_task(move || system_integration::uninstall_macos_service()).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
fn get_windows_reg_content() -> Result<String, String> {
    system_integration::generate_windows_reg(None)
}

#[tauri::command]
fn set_window_mode(window: tauri::Window, mode: String) -> Result<(), String> {
    if mode == "compact" {
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize {
            width: 860.0,
            height: 560.0,
        }));
        let _ = window.center();
        let _ = window.set_always_on_top(true);
    } else {
        let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize {
            width: 1180.0,
            height: 780.0,
        }));
        let _ = window.center();
        let _ = window.set_always_on_top(false);
    }
    Ok(())
}

#[tauri::command]
async fn reveal_in_finder(path: String) -> Result<(), String> {
    blocking_task(move || tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| e.to_string())).await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn get_document_preview(path: String) -> Result<DocumentPreviewData, String> {
    blocking_task(move || {
        let _guard = OFFICE_OPERATION
            .lock()
            .map_err(|_| "转换任务锁不可用".to_string())?;

        preview_service::get_document_preview(&path)
    })
    .await
}

#[cfg(feature = "plugin-docs")]
#[tauri::command]
async fn quick_look_file(path: String) -> Result<(), String> {
    blocking_task(move || preview_service::quick_look_file(&path)).await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn read_binary_file(path: String) -> Result<Vec<u8>, String> {
    blocking_task(move || {
        let _office_guard = OFFICE_OPERATION.lock().map_err(|_| "转换任务锁不可用".to_string())?;
        paper_service::read_binary_file(&path)
    }).await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn read_paper_file(path: String, sha256: String) -> Result<Vec<u8>, String> {
    blocking_task(move || {
        let _guard = OFFICE_OPERATION.lock().map_err(|_| "转换任务锁不可用".to_string())?;
        paper_service::read_paper_file(&path, &sha256)
    }).await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn save_paper_ai_key(provider: String, key: String) -> Result<(), String> {
    blocking_task(move || paper_service::save_ai_key(&provider, &key)).await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn load_paper_ai_key(provider: String) -> Result<String, String> {
    blocking_task(move || paper_service::load_ai_key(&provider)).await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn paper_data_directory() -> Result<String, String> {
    paper_service::paper_data_directory()
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn import_paper_file(path: String) -> Result<paper_service::ImportedPaper, String> {
    blocking_task(move || {
        let _guard = PAPER_LIBRARY_OPERATION.lock().map_err(|_| "资料库任务锁不可用".to_string())?;
        paper_service::import_paper_file(&path)
    }).await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn choose_paper_files(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    blocking_task(move || {
        let selected = app.dialog().file().set_title("导入论文")
            .add_filter("论文", &["pdf", "docx", "doc"]).blocking_pick_files().unwrap_or_default();
        selected.into_iter().map(|file| file.into_path().map(|path| path.to_string_lossy().into_owned())
            .map_err(|e| e.to_string())).collect()
    }).await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn export_paper_markdown(app: tauri::AppHandle, name: String, content: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    blocking_task(move || {
        let chosen = app.dialog().file().set_title("导出 Markdown").set_file_name(name)
            .add_filter("Markdown", &["md"]).blocking_save_file();
        let Some(chosen) = chosen else { return Ok(None); };
        let path = chosen.into_path().map_err(|e| e.to_string())?;
        paper_service::save_markdown_file(&path.to_string_lossy(), &content)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn save_paper_library(data: String) -> Result<(), String> {
    blocking_task(move || {
        let _guard = PAPER_LIBRARY_OPERATION
            .lock()
            .map_err(|_| "资料库任务锁不可用".to_string())?;
        paper_service::save_paper_library_data(&data)
    })
    .await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn load_paper_library() -> Result<String, String> {
    blocking_task(move || {
        let _guard = PAPER_LIBRARY_OPERATION
            .lock()
            .map_err(|_| "资料库任务锁不可用".to_string())?;
        paper_service::load_paper_library_data()
    })
    .await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn export_edited_pdf_pages(
    request: paper_service::ReorderPagesRequest,
) -> Result<OperationResult, String> {
    blocking_task(move || {
        let _guard = OFFICE_OPERATION
            .lock()
            .map_err(|_| "转换任务锁不可用".to_string())?;

        paper_service::export_edited_pdf_pages(request)
    })
    .await
}

#[cfg(feature = "plugin-paper")]
#[tauri::command]
async fn save_markdown_file(path: String, content: String) -> Result<OperationResult, String> {
    blocking_task(move || paper_service::save_markdown_file(&path, &content)).await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn scan_disk_clean_items() -> Result<disk_cleaner::DiskCleanScanResult, String> {
    blocking_task(move || {
        let _guard = CLEANER_OPERATION
            .lock()
            .map_err(|_| "清理任务锁不可用".to_string())?;
        // Do not delete conversion caches while an Office subprocess is using them.
        let _office_guard = OFFICE_OPERATION.lock().map_err(|_| "转换任务锁不可用".to_string())?;

        Ok(disk_cleaner::scan_disk_clean_items())
    })
    .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn execute_disk_clean(
    request: disk_cleaner::CleanExecutionRequest,
) -> Result<disk_cleaner::CleanExecutionResult, String> {
    blocking_task(move || {
        let _guard = CLEANER_OPERATION
            .lock()
            .map_err(|_| "清理任务锁不可用".to_string())?;
        // Do not delete conversion caches while an Office subprocess is using them.
        let _office_guard = OFFICE_OPERATION.lock().map_err(|_| "转换任务锁不可用".to_string())?;

        Ok(disk_cleaner::execute_clean(request))
    })
    .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn open_windows_cleanup(app: tauri::AppHandle, target: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use tauri_plugin_opener::OpenerExt;
        let url = match target.as_str() {
            "recycle_bin" => return blocking_task(disk_cleaner::open_windows_recycle_bin).await,
            "storage" => "ms-settings:storagesense",
            "apps" => "ms-settings:appsfeatures",
            _ => return Err("未知的 Windows 设置入口".into()),
        };
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|err| err.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = (app, target);
        Err("仅 Windows 支持此功能".into())
    }
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn scan_installed_apps() -> Result<Vec<app_uninstaller::InstalledAppItem>, String> {
    blocking_task(move || {
        let _guard = CLEANER_OPERATION
            .lock()
            .map_err(|_| "清理任务锁不可用".to_string())?;
        Ok(app_uninstaller::scan_installed_apps())
    })
    .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn uninstall_apps(
    request: app_uninstaller::UninstallAppsRequest,
) -> Result<app_uninstaller::UninstallAppsResult, String> {
    blocking_task(move || {
        let _guard = CLEANER_OPERATION
            .lock()
            .map_err(|_| "清理任务锁不可用".to_string())?;
        let _office_guard = OFFICE_OPERATION.lock().map_err(|_| "转换任务锁不可用".to_string())?;
        Ok(app_uninstaller::uninstall_apps(request))
    })
    .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn scan_docker_reclaim() -> Result<docker_cleaner::DockerScanResult, String> {
    blocking_task(move || {
        Ok(docker_cleaner::scan_docker_reclaim())
    })
    .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn execute_docker_cleanup(
    request: docker_cleaner::DockerCleanupRequest,
) -> Result<docker_cleaner::DockerCleanupResult, String> {
    blocking_task(move || {
        Ok(docker_cleaner::execute_docker_cleanup(request))
    })
    .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn scan_system_optimizer() -> Result<windows_optimizer::OptimizerScanResult, String> {
    blocking_task(move || Ok(windows_optimizer::scan_optimizer())).await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn set_startup_item_enabled(
    id: String,
    enabled: bool,
) -> Result<windows_optimizer::OptimizerActionResult, String> {
    blocking_task(move || Ok(windows_optimizer::set_startup_item_enabled(&id, enabled))).await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn delete_startup_item(
    id: String,
) -> Result<windows_optimizer::OptimizerActionResult, String> {
    blocking_task(move || Ok(windows_optimizer::delete_startup_item(&id))).await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn set_windows_service_state(
    service_name: String,
    disable: bool,
) -> Result<windows_optimizer::OptimizerActionResult, String> {
    blocking_task(move || Ok(windows_optimizer::set_windows_service_state(&service_name, disable)))
        .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn batch_disable_windows_services(
    service_names: Vec<String>,
) -> Result<windows_optimizer::OptimizerActionResult, String> {
    blocking_task(move || Ok(windows_optimizer::batch_disable_windows_services(&service_names)))
        .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn delete_disk_usage_path(path: String) -> Result<disk_usage::UsageDeleteResult, String> {
    blocking_task(move || {
        let _guard = CLEANER_OPERATION.lock().map_err(|_| "清理任务锁不可用".to_string())?;
        let _office_guard = OFFICE_OPERATION.lock().map_err(|_| "转换任务锁不可用".to_string())?;
        Ok(disk_usage::delete_home_directory(&path))
    }).await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn retry_disk_usage_delete_as_admin(
    authorization_id: u64,
) -> Result<disk_usage::UsageDeleteResult, String> {
    blocking_task(move || {
        let _guard = CLEANER_OPERATION.lock().map_err(|_| "清理任务锁不可用".to_string())?;
        let _office_guard = OFFICE_OPERATION.lock().map_err(|_| "转换任务锁不可用".to_string())?;
        Ok(disk_usage::retry_delete_as_admin(authorization_id))
    }).await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn scan_disk_usage(
    app: tauri::AppHandle,
    path: Option<String>,
) -> Result<disk_usage::DiskUsageScan, String> {
    let generation = USAGE_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    blocking_task(move || {
        let root = match path {
            Some(path) => path,
            None => dirs::home_dir()
                .ok_or("无法获取用户目录")?
                .into_os_string()
                .into_string()
                .map_err(|_| "无法读取用户目录路径")?,
        };
        disk_usage::scan_disk_usage(
            &root,
            &|progress| {
                let _ = app.emit("disk-usage-progress", &progress);
            },
            &|| USAGE_GENERATION.load(Ordering::SeqCst) != generation,
        )
    })
    .await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
async fn open_disk_clean_settings() -> Result<(), String> {
    blocking_task(move || disk_cleaner::open_full_disk_access_settings()).await
}

#[cfg(feature = "plugin-cleaner")]
#[tauri::command]
fn full_disk_access_enabled() -> bool {
    macos_privacy::full_disk_access_granted()
}

pub fn prepare_privacy_identity() {
    #[cfg(feature = "plugin-cleaner")]
    macos_privacy::prepare_privacy_identity();
}

pub fn run() {
    // Check if headless CLI merge requested
    let args: Vec<String> = std::env::args().collect();
    #[cfg(feature = "plugin-docs")]
    if args.len() > 1 && args[1] == "cli-merge" {
        let mut paths = Vec::new();
        let mut output = None;
        let mut i = 2;
        while i < args.len() {
            if args[i] == "-o" && i + 1 < args.len() {
                output = Some(args[i + 1].clone());
                i += 2;
            } else {
                paths.push(args[i].clone());
                i += 1;
            }
        }
        match cli_merge::run_cli_merge(&paths, output) {
            Ok(out) => {
                println!("SUCCESS: {}", out);
                std::process::exit(0);
            }
            Err(e) => {
                eprintln!("ERROR: {}", e);
                std::process::exit(1);
            }
        }
    }

    // Parse launch arguments
    let mut initial_paths = Vec::new();
    let mut initial_action = String::new();

    if args.len() > 1 {
        for arg in &args[1..] {
            if arg == "merge" || arg == "compress" || arg == "watermark" || arg == "convert" || arg == "cleaner" || arg == "paper" || arg == "netdisk" || arg == "typing" || arg == "media" {
                initial_action = arg.clone();
            } else if !arg.starts_with('-') && Path::new(arg).exists() {
                initial_paths.push(arg.clone());
            }
        }
    }

    let initial_context = if !initial_paths.is_empty() || !initial_action.is_empty() {
        let action = if initial_action.is_empty() {
            "merge".to_string()
        } else {
            initial_action
        };

        #[cfg(target_os = "macos")]
        if action == "merge" && !initial_paths.is_empty() {
            let menu_binary = Path::new("/Applications/DocTools.app/Contents/MacOS/doc-tools-menu");
            if menu_binary.exists() {
                let status = Command::new(menu_binary).args(&initial_paths).status();
                if let Ok(s) = status {
                    if s.success() {
                        std::process::exit(0);
                    }
                }
            }
        }

        let dir = if let Some(first) = initial_paths.first() {
            let first_path = Path::new(first);
            if first_path.is_dir() {
                first_path.to_string_lossy().to_string()
            } else {
                first_path
                    .parent()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(fs_service::get_default_start_dir)
            }
        } else {
            fs_service::get_default_start_dir()
        };

        Some(LaunchContext {
            initial_paths,
            initial_directory: dir,
            initial_action: action,
        })
    } else {
        None
    };

    let builder = tauri::Builder::default()
        .setup(|app| {
            #[cfg(debug_assertions)]
            {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.open_devtools();
                }
            }
            Ok(())
        })
        .manage(AppState {
            initial_context: Mutex::new(initial_context),
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(feature = "plugin-netdisk")]
    let builder = builder.manage(netdisk_service::NetdiskRequests::default());
    builder
        .invoke_handler(include!(concat!(env!("OUT_DIR"), "/plugin_handler.rs")))
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
