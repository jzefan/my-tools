use std::env;
use std::fs;
use std::path::PathBuf;

fn enabled(feature: &str) -> bool {
    env::var(format!("CARGO_FEATURE_{}", feature.to_uppercase().replace('-', "_"))).is_ok()
}

fn main() {
    tauri_build::build();

    let mut commands = vec![
        "get_launch_context",
        "poll_pending_action",
        "get_directory_contents",
        "get_quick_directories",
        "get_file_info",
        "pick_file_dialog",
        "open_file_path",
        "reveal_in_finder",
        "set_window_mode",
    ];
    if enabled("plugin-docs") {
        commands.extend([
            "merge_files",
            "insert_pages_into_pdf",
            "compress_pdf_file",
            "image_export::save_compressed_image",
            "analyze_watermarks",
            "remove_watermarks_from_pdf",
            "convert_documents",
            "check_convert_conflicts",
            "read_pdf_for_word",
            "read_document_bytes",
            "save_stamped_file",
            "save_local_pdf_word",
            "save_local_word_pdf",
            "convert_pdf_to_images",
            "get_convert_engine_status",
            "get_integration_status",
            "install_finder_service",
            "uninstall_finder_service",
            "get_windows_reg_content",
            "get_document_preview",
            "quick_look_file",
        ]);
    }
    if enabled("plugin-paper") {
        commands.extend([
            "read_binary_file",
            "import_paper_file",
            "read_paper_file",
            "save_paper_ai_key",
            "load_paper_ai_key",
            "paper_data_directory",
            "choose_paper_files",
            "export_paper_markdown",
            "save_paper_library",
            "load_paper_library",
            "export_edited_pdf_pages",
            "save_markdown_file",
        ]);
    }
    if enabled("plugin-cleaner") {
        commands.extend([
            "scan_disk_clean_items",
            "scan_disk_usage",
            "delete_disk_usage_path",
            "retry_disk_usage_delete_as_admin",
            "execute_disk_clean",
            "open_windows_cleanup",
            "scan_installed_apps",
            "uninstall_apps",
            "scan_docker_reclaim",
            "execute_docker_cleanup",
            "scan_system_optimizer",
            "set_startup_item_enabled",
            "delete_startup_item",
            "set_windows_service_state",
            "batch_disable_windows_services",
            "open_disk_clean_settings",
            "full_disk_access_enabled",
        ]);
    }
    if enabled("plugin-netdisk") {
        commands.extend([
            "netdisk_service::search_netdisk_source",
            "netdisk_service::cancel_netdisk_search",
        ]);
    }
    if enabled("plugin-typing") {
        commands.extend([
            "typing_store::typing_load_database",
            "typing_store::typing_save_database",
        ]);
    }
    if enabled("plugin-media") {
        commands.extend([
            "media_publisher::media_get_accounts",
            "media_publisher::media_save_account",
            "media_publisher::media_delete_account",
            "media_publisher::media_check_account_status",
            "media_publisher::media_batch_check_accounts",
            "media_publisher::media_get_tasks",
            "media_publisher::media_create_publish_task",
            "media_publisher::media_cancel_task",
            "media_publisher::media_retry_task",
            "media_publisher::media_clear_completed_tasks",
            "media_publisher::media_get_canned_replies",
            "media_publisher::media_save_canned_reply",
            "media_publisher::media_delete_canned_reply",
            "media_publisher::media_get_keyword_rules",
            "media_publisher::media_save_keyword_rule",
            "media_publisher::media_delete_keyword_rule",
            "media_publisher::media_inspect_video",
            "media_publisher::media_ai_polish_copy",
        ]);
    }

    let body = commands
        .into_iter()
        .map(|command| format!("        {command}"))
        .collect::<Vec<_>>()
        .join(",\n");
    let source = format!("tauri::generate_handler![\n{body}\n]\n");
    let out = PathBuf::from(env::var("OUT_DIR").unwrap()).join("plugin_handler.rs");
    fs::write(out, source).unwrap();
}
