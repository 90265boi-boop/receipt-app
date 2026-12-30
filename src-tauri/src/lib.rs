use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;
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

/// 下载专用：连接 15 秒；连续 30 秒收不到任何数据视为卡死（超时）；单次请求最多 15 分钟。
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

fn emit_progress(app: &AppHandle, downloaded: u64, total: u64) {
    let _ = app.emit(
        "update-progress",
        UpdateProgress { downloaded, total },
    );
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

fn sha256_hex(hasher: Sha256) -> String {
    hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// 单连接下载（慢速网络 / 服务器不支持 Range 时的回退）。返回文件 SHA-256。
fn download_single(
    agent: &ureq::Agent,
    url: &str,
    dest: &Path,
    app: &AppHandle,
) -> Result<String, String> {
    let mut resp = agent
        .get(url)
        .header("Accept", "application/octet-stream")
        .call()
        .map_err(|e| describe_net_error("下载失败", e))?;
    if resp.status() != 200 {
        return Err(format!("下载失败：HTTP {}", resp.status()));
    }
    let total = resp.body().content_length().unwrap_or(0);
    emit_progress(app, 0, total);
    let mut reader = resp.body_mut().as_reader();
    let mut file = File::create(dest).map_err(|e| format!("写入文件失败：{e}"))?;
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
            emit_progress(app, downloaded, total);
        }
    }
    file.flush().ok();
    Ok(sha256_hex(hasher))
}

/// 多连接分段下载：把文件切成多段，各自用 Range 请求并行下载，最后合并并校验。
/// GitHub 的下载 CDN 支持 Range，但单连接在部分网络下会被限速；多连接可以明显缩短下载时间。
fn download_parallel(
    url: &str,
    total: u64,
    dest: &Path,
    app: &AppHandle,
) -> Result<String, String> {
    let workers = 6u64.min((total + 1024 * 1024 - 1) / (1024 * 1024)).max(1);
    let chunk = (total + workers - 1) / workers;
    let downloaded = Arc::new(AtomicU64::new(0));
    let last_emit = Arc::new(AtomicU64::new(0));
    let aborted = Arc::new(AtomicBool::new(false));
    let mut parts: Vec<PathBuf> = Vec::new();
    let mut handles = Vec::new();
    let failure: Arc<std::sync::Mutex<Option<String>>> = Arc::new(std::sync::Mutex::new(None));

    emit_progress(app, 0, total);

    for i in 0..workers {
        let start = i * chunk;
        if start >= total {
            break;
        }
        let end = ((i + 1) * chunk - 1).min(total - 1);
        let part = dest.with_extension(format!("apk.part{i}"));
        parts.push(part.clone());
        let url = url.to_string();
        let dest_owned = dest.to_path_buf();
        let _ = dest_owned;
        let downloaded = Arc::clone(&downloaded);
        let last_emit = Arc::clone(&last_emit);
        let aborted = Arc::clone(&aborted);
        let failure = Arc::clone(&failure);
        let app = app.clone();

        handles.push(thread::spawn(move || {
            let agent = build_download_agent();
            let mut pos = start;
            let mut attempts = 0u32;
            let mut file = match File::create(&part) {
                Ok(f) => f,
                Err(e) => {
                    *failure.lock().unwrap() = Some(format!("创建临时文件失败：{e}"));
                    aborted.store(true, Ordering::Relaxed);
                    return;
                }
            };
            let mut buf = vec![0u8; 64 * 1024];
            while pos <= end {
                if aborted.load(Ordering::Relaxed) {
                    return;
                }
                let range = format!("bytes={pos}-{end}");
                let res = agent
                    .get(&url)
                    .header("Accept", "application/octet-stream")
                    .header("Range", &range)
                    .call();
                let mut resp = match res {
                    Ok(r) if r.status() == 206 => r,
                    Ok(r) => {
                        *failure.lock().unwrap() = Some(format!("分段下载失败：HTTP {}", r.status()));
                        aborted.store(true, Ordering::Relaxed);
                        return;
                    }
                    Err(e) => {
                        attempts += 1;
                        if attempts > 5 {
                            *failure.lock().unwrap() = Some(describe_net_error("下载中断", e));
                            aborted.store(true, Ordering::Relaxed);
                            return;
                        }
                        thread::sleep(Duration::from_millis(600));
                        continue;
                    }
                };
                let mut reader = resp.body_mut().as_reader();
                let mut read_ok = true;
                loop {
                    if aborted.load(Ordering::Relaxed) {
                        return;
                    }
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            let take = n.min((end - pos + 1) as usize);
                            if let Err(e) = file.write_all(&buf[..take]) {
                                *failure.lock().unwrap() = Some(format!("写入文件失败：{e}"));
                                aborted.store(true, Ordering::Relaxed);
                                return;
                            }
                            pos += take as u64;
                            let d = downloaded.fetch_add(take as u64, Ordering::Relaxed) + take as u64;
                            let last = last_emit.load(Ordering::Relaxed);
                            if d - last >= 256 * 1024
                                && last_emit
                                    .compare_exchange(last, d, Ordering::Relaxed, Ordering::Relaxed)
                                    .is_ok()
                            {
                                emit_progress(&app, d, total);
                            }
                            if pos > end {
                                break;
                            }
                        }
                        Err(e) => {
                            read_ok = false;
                            attempts += 1;
                            if attempts > 5 {
                                *failure.lock().unwrap() = Some(format!("下载中断：{e}"));
                                aborted.store(true, Ordering::Relaxed);
                                return;
                            }
                            break;
                        }
                    }
                }
                if pos > end {
                    break;
                }
                if !read_ok || pos <= end {
                    attempts += 1;
                    if attempts > 5 {
                        *failure.lock().unwrap() = Some("下载中断：网络连接不稳定，请重试".into());
                        aborted.store(true, Ordering::Relaxed);
                        return;
                    }
                    thread::sleep(Duration::from_millis(400));
                }
            }
            let _ = file.flush();
        }));
    }

    for h in handles {
        let _ = h.join();
    }
    if aborted.load(Ordering::Relaxed) || downloaded.load(Ordering::Relaxed) < total {
        for p in &parts {
            let _ = std::fs::remove_file(p);
        }
        let msg = failure
            .lock()
            .unwrap()
            .clone()
            .unwrap_or_else(|| "分段下载未完成".into());
        return Err(msg);
    }

    let mut out = File::create(dest).map_err(|e| format!("写入文件失败：{e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let combine = (|| -> Result<(), String> {
        for p in &parts {
            let mut f = File::open(p).map_err(|e| format!("读取临时文件失败：{e}"))?;
            loop {
                let n = f.read(&mut buf).map_err(|e| format!("读取临时文件失败：{e}"))?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n]).map_err(|e| format!("写入文件失败：{e}"))?;
                hasher.update(&buf[..n]);
            }
        }
        out.flush().ok();
        Ok(())
    })();
    for p in &parts {
        let _ = std::fs::remove_file(p);
    }
    combine?;
    Ok(sha256_hex(hasher))
}

fn probe_total(agent: &ureq::Agent, url: &str) -> Result<Option<u64>, String> {
    let resp = agent
        .get(url)
        .header("Accept", "application/octet-stream")
        .header("Range", "bytes=0-0")
        .call()
        .map_err(|e| describe_net_error("下载失败", e))?;
    let status = resp.status();
    if status == 206 {
        let total = resp
            .headers()
            .get("content-range")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.rsplit('/').next())
            .and_then(|s| s.trim().parse::<u64>().ok());
        Ok(total)
    } else if status == 200 {
        Ok(None)
    } else {
        Err(format!("下载失败：HTTP {status}"))
    }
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
        let total = probe_total(&agent, &url)?;
        let hex = match total {
            Some(t) if t >= 2 * 1024 * 1024 => match download_parallel(&url, t, &dest, &app) {
                Ok(h) => h,
                Err(_) => {
                    // 分段下载失败（例如代理不支持 Range）→ 回退到单连接下载，避免更新失败
                    download_single(&agent, &url, &dest, &app)?
                }
            },
            _ => download_single(&agent, &url, &dest, &app)?,
        };
        if !expected.is_empty() && hex != expected {
            let _ = std::fs::remove_file(&dest);
            return Err("安装包校验失败（SHA-256 不一致），已删除下载文件".into());
        }
        // 下载成功：补发一次 100% 进度
        let final_total = total.unwrap_or(0);
        if final_total > 0 {
            emit_progress(&app, final_total, final_total);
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
