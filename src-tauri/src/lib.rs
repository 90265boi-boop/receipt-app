use std::fs::File;
use std::io::{Read, Write};
use std::time::Duration;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Clone, serde::Serialize)]
struct UpdateProgress {
    downloaded: u64,
    total: u64,
}

fn build_agent(global_timeout: Option<Duration>) -> ureq::Agent {
    let mut builder = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .user_agent("ReceiptSim-Updater");
    if let Some(t) = global_timeout {
        builder = builder.timeout_global(Some(t));
    }
    builder.build().into()
}

/// 下载专用：连接 15 秒；连续 30 秒收不到任何数据视为卡死（超时）；整次下载最多 15 分钟。
fn build_download_agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_per_read(Some(Duration::from_secs(30)))
        .timeout_per_call(Some(Duration::from_secs(15 * 60)))
        .user_agent("ReceiptSim-Updater")
        .build()
        .into()
}

fn describe_net_error(prefix: &str, e: ureq::Error) -> String {
    let raw = e.to_string();
    if raw.to_lowercase().contains("timeout") {
        format!("{prefix}：网络超时（长时间没有收到数据），请检查网络，或改用浏览器下载")
    } else {
        format!("{prefix}：{raw}")
    }
}

/// 拉取 GitHub Release 信息等文本内容。放在 Rust 侧请求，避开 WebView 的跨域限制，并带 20 秒超时。
#[tauri::command]
fn fetch_text(url: String) -> Result<String, String> {
    let agent = build_agent(Some(Duration::from_secs(20)));
    let mut resp = agent
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| describe_net_error("请求失败", e))?;
    if resp.status() != 200 {
        return Err(format!("服务器返回 HTTP {}", resp.status()));
    }
    resp.body_mut()
        .read_to_string()
        .map_err(|e| format!("读取响应失败：{e}"))
}

/// 下载 Android 更新包到应用缓存目录，边下边校验 SHA-256，并通过 `update-progress` 事件回报进度。
/// 返回下载完成的 APK 绝对路径。
#[tauri::command]
async fn download_apk(
    app: AppHandle,
    url: String,
    file_name: String,
    expected_sha256: String,
) -> Result<String, String> {
    let safe_name: String = file_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect();
    if !safe_name.ends_with(".apk") || safe_name.len() < 5 {
        return Err("更新文件名不合法".into());
    }

    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("无法定位缓存目录：{e}"))?
        .join("updates");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建缓存目录失败：{e}"))?;
    let dest = dir.join(&safe_name);
    let expected = expected_sha256.trim().to_ascii_lowercase();

    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let agent = build_download_agent();
        // GitHub API 的资源地址需要 Accept: application/octet-stream 才会返回二进制并 302 到 CDN
        let mut resp = agent
            .get(&url)
            .header("Accept", "application/octet-stream")
            .call()
            .map_err(|e| describe_net_error("下载失败", e))?;
        if resp.status() != 200 {
            return Err(format!("下载失败：HTTP {}", resp.status()));
        }
        let total = resp.body().content_length().unwrap_or(0);
        let mut reader = resp.body_mut().as_reader();
        let mut file = File::create(&dest).map_err(|e| format!("写入文件失败：{e}"))?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 64 * 1024];
        let mut downloaded: u64 = 0;
        let mut last_emit: u64 = 0;

        loop {
            let n = reader.read(&mut buf).map_err(|e| {
                if e.to_string().to_lowercase().contains("timeout") {
                    "下载中断：连续 30 秒没有收到数据，请检查网络后重试，或改用浏览器下载".to_string()
                } else {
                    format!("下载中断：{e}")
                }
            })?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n])
                .map_err(|e| format!("写入文件失败：{e}"))?;
            hasher.update(&buf[..n]);
            downloaded += n as u64;
            if last_emit == 0 || downloaded - last_emit >= 128 * 1024 || (total > 0 && downloaded >= total) {
                last_emit = downloaded;
                let _ = app.emit(
                    "update-progress",
                    UpdateProgress {
                        downloaded,
                        total,
                    },
                );
            }
        }
        file.flush().ok();
        drop(file);

        let hex: String = hasher
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        if !expected.is_empty() && hex != expected {
            let _ = std::fs::remove_file(&dest);
            return Err("安装包校验失败（SHA-256 不一致），已删除下载文件".into());
        }
        Ok(dest.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("下载任务异常：{e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // ureq 使用 rustls 的 ring 加密实现，需要在发起 HTTPS 请求前注册默认 provider
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();

    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![fetch_text, download_apk])
        .run(tauri::generate_context!())
        .expect("error while running receipt app");
}
