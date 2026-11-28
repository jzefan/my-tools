use std::path::Path;

pub fn save_stamped_file(path: &Path, bytes: &[u8]) -> Result<u64, String> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if extension != "pdf" && extension != "docx" {
        return Err("只能保存为 PDF 或 DOCX".to_string());
    }
    if bytes.is_empty() {
        return Err("没有可保存的内容".to_string());
    }
    if extension == "pdf" && !bytes.starts_with(b"%PDF-") {
        return Err("无效的 PDF".to_string());
    }
    if extension == "docx" && !bytes.starts_with(b"PK") {
        return Err("无效的 DOCX".to_string());
    }
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.is_dir() {
            return Err("输出目录不存在".to_string());
        }
    }
    std::fs::write(path, bytes).map_err(|error| format!("无法保存：{}", error))?;
    Ok(bytes.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn saves_stamped_pdf_and_rejects_other_files() {
        let dir = std::env::temp_dir().join(format!("seal-export-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let pdf = dir.join("sample_盖章.pdf");
        let size = save_stamped_file(&pdf, b"%PDF-1.4\n").unwrap();
        assert_eq!(size, 9);
        assert!(pdf.is_file());
        assert!(save_stamped_file(&dir.join("sample.txt"), b"%PDF-1.4\n").is_err());
        assert!(save_stamped_file(&pdf, b"not a pdf").is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
