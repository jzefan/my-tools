use base64::{Engine, engine::general_purpose::STANDARD};
use image::ImageFormat;
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::Path,
};
use tauri::{AppHandle, Manager, ipc};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn save_compressed_image(
    app: AppHandle,
    request: ipc::Request<'_>,
) -> Result<Option<String>, String> {
    let filename = request
        .headers()
        .get("x-doc-tools-image-name")
        .and_then(|header| STANDARD.decode(header.as_bytes()).ok())
        .and_then(|data| String::from_utf8(data).ok())
        .ok_or_else(|| "无效的图片文件名".to_string())?;
    let ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("无法读取压缩结果".to_string());
    };
    let data = data.clone();

    super::blocking_task(move || {
        let (label, extensions): (_, &[_]) = match image::guess_format(&data) {
            Ok(ImageFormat::Jpeg) => ("JPG", &["jpg", "jpeg"]),
            Ok(ImageFormat::Png) => ("PNG", &["png"]),
            _ => return Err("只能保存 JPG 或 PNG 图片".to_string()),
        };
        let mut dialog = app
            .dialog()
            .file()
            .set_title("保存压缩图片")
            .set_file_name(filename)
            .add_filter(label, extensions);
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        let Some(selected) = dialog.blocking_save_file() else {
            return Ok(None);
        };
        let mut path = selected
            .into_path()
            .map_err(|error| format!("无法读取保存路径：{error}"))?;
        if path.extension().is_none() {
            path.set_extension(extensions[0]);
        }
        if !path.extension().is_some_and(|ext| {
            extensions
                .iter()
                .any(|valid| ext.eq_ignore_ascii_case(valid))
        }) {
            return Err(format!("请使用 {label} 图片扩展名"));
        }
        save_new_file(&path, &data)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
}

fn save_new_file(path: &Path, data: &[u8]) -> Result<(), String> {
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|error| match error.kind() {
            ErrorKind::AlreadyExists => "目标文件已存在，请换一个文件名".to_string(),
            _ => format!("无法保存图片：{error}"),
        })?;
    let written = file.write_all(data).and_then(|()| file.sync_all());
    drop(file);
    if let Err(error) = written {
        let _ = fs::remove_file(path);
        return Err(format!("无法写入图片：{error}"));
    }
    Ok(())
}
