# 发布与更新流程

本仓库的发布物是 GitHub Releases 上的 **APK** 和 **latest.json**（应用内更新清单）。
应用启动后打开右上角「设置与更新」会自动检查；也可以手动点「检查更新」。

- 仓库：<https://github.com/90265boi-boop/receipt-app>
- 更新清单地址：`https://github.com/90265boi-boop/receipt-app/releases/latest/download/latest.json`
- 更新包命名：`ReceiptSim_<version>_universal.apk`（同时包含 `arm64-v8a` 与 `x86_64`，真机和模拟器都能装）

## 一次发布的完整步骤

1. **升版本**：改 `src-tauri/tauri.conf.json` 里的 `version`（例如 `0.1.0` → `0.2.0`）。
   Android 的 `versionCode` 会由 Tauri CLI 按版本号自动生成（`0.1.0` → `1000`，`0.2.0` → `2000`），无需手改。
2. **构建 release APK**（需要 JDK 17、Android SDK、NDK 27，环境变量见 README）：

   ```powershell
   $env:ANDROID_HOME = "C:\Users\a5\AppData\Local\Android\Sdk"
   $env:NDK_HOME = "E:\AndroidBuildTools\sdk\ndk\27.0.12077973"
   $env:JAVA_HOME = "E:\AndroidBuildTools\jdk17"
   $env:CARGO_TARGET_DIR = "E:\tauri-target\receipt-app"   # 中文路径下必须用纯英文 target 目录
   $env:Path = "E:\AndroidBuildTools\jdk17\bin;C:\Users\a5\AppData\Local\Android\Sdk\platform-tools;C:\Program Files\nodejs;$env:Path"
   npx tauri android build --target aarch64 x86_64 --apk --ci
   ```

   产物：`src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`
   （`gen/android/keystore.properties` 存在时会用它签名，见下文「签名」）。
3. **生成 latest.json 和规范命名的 APK**：

   ```powershell
   node scripts/make-latest.mjs 0.2.0 src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk "更新说明，可多行"
   ```

   输出在 `release-out/`：`ReceiptSim_0.2.0_universal.apk` 与 `latest.json`（含 `version / notes / apk_url / sha256 / size`）。
4. **创建 GitHub Release 并上传两个附件**：

   ```powershell
   gh release create v0.2.0 release-out/ReceiptSim_0.2.0_universal.apk release-out/latest.json `
     --title "v0.2.0" --notes "更新说明"
   ```

   `latest.json` 必须作为附件名称原样上传（`/releases/latest/download/latest.json` 固定指向最新 release 里的同名附件）。
5. **验证**：装上一版 APK 的机器打开「设置与更新」→ 应提示发现新版本 → 「下载并安装」→ 系统安装界面确认。

也可以直接推送 tag，让 `.github/workflows/release.yml` 在 GitHub 的机器上构建并发布（见下文）。

> **注意 GitHub 的 `latest` 规则**：`releases/latest` 与 `/releases/latest/download/...` 取的是「最近发布」的正式版，不比较版本号。补发或重建旧版本（例如重传 v0.1.0）之后，务必执行 `gh release edit v0.2.0 --latest` 把新版本重新设为 latest，否则应用内更新会认为旧版本才是最新。

## 签名（重要，需自行备份）

更新安装要求新旧 APK 使用**同一签名**；签名不一致时系统会拒绝覆盖安装，用户只能卸载重装（本地数据会丢）。

| 文件 | 位置（本机） | 说明 |
| --- | --- | --- |
| Android 签名 keystore | `C:\Users\a5\.tauri\receipt-app-android.keystore`（别名 `receipt-app`） | 密码在 `C:\Users\a5\.tauri\receipt-app-android.password` |
| 签名配置 | `src-tauri/gen/android/keystore.properties` | 已在 `.gitignore` 中，**不会入库**；格式：`storeFile=... / keyAlias=... / password=...` |
| 桌面端更新签名私钥 | `C:\Users\a5\.tauri\receipt-app.key`（公钥已写进 `tauri.conf.json` 的 `plugins.updater.pubkey`） | 只在将来发布桌面版时用得到 |

> 请把 `receipt-app-android.keystore`、对应的密码、`receipt-app.key` 备份到安全的地方。丢了 keystore 就无法给已安装用户推送可覆盖安装的更新；丢了 `receipt-app.key` 就无法给桌面版推送更新。
> 想换机器构建：把 keystore 拷过去，按上表重新创建 `keystore.properties` 即可。

## GitHub Actions 自动发布（可选）

仓库里带了 `.github/workflows/release.yml`。推送形如 `v0.2.0` 的 tag 时，它会在 Ubuntu 上装好 JDK 17 / Android SDK / NDK、执行 `tauri android build --target aarch64 x86_64 --apk`、生成 `latest.json` 并用 `gh release create` 发布到同一个 Release。

需要在仓库 Secrets 里配置：

| Secret | 内容 |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `certutil -encode keystore 后去掉头尾` 的 base64，或任意 base64 编码的 keystore 文件 |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 密码 |
| `ANDROID_KEY_ALIAS` | `receipt-app` |

未配置 Secrets 时工作流会给出 notice 并跳过构建（不会产出未签名的包，也不会把任务标红）。该工作流未在本机实际运行过，首次使用请到 Actions 页面确认日志。

## 应用内更新的实现说明

- **Android**：`tauri-plugin-updater` 官方插件目前只支持 Windows / macOS / Linux，所以 Android 走自带的更新通道：
  1. Rust 命令 `fetch_text` 请求 GitHub API 的 `releases/latest`（`https://api.github.com/repos/90265boi-boop/receipt-app/releases/latest`，20 秒超时，避开 WebView 跨域）。选它而不是直接下 `latest.json` 是因为 `api.github.com` 在直连 `github.com` 不稳定的网络下通常仍可访问，而且 Release 资源自带 `digest`（`sha256:...`）与 API 下载地址；
  2. 前端比较 `tag_name` 与当前版本，发现新版本后显示 release notes；
  3. Rust 命令 `download_apk`（ureq + rustls，带 `Accept: application/octet-stream` 跟随 302 到 CDN）把 APK 下载到应用缓存目录，边下边回报 `update-progress` 事件（界面显示百分比与 MB）；连接超时 15 秒、**连续 30 秒无数据**或整次超过 15 分钟会中止并报错；下载完成后用 API 给出的 `sha256` 校验，不一致会自动删除文件；
  4. 通过 `MainActivity.onWebViewCreate` 注入的 `ReceiptAndroid` 桥接安装：`canInstallPackages()` 先检查「安装未知应用」授权（未授权时 `openInstallPermissionSettings()` 打开本应用开关页）、`installApk(path)` 用 `FileProvider` 把缓存里的 APK 交给系统安装器（`REQUEST_INSTALL_PACKAGES` 权限已声明）、`openUrl(url)` 作为浏览器下载兜底。
- **`latest.json`** 仍会随每个 Release 上传：给桌面端 `tauri-plugin-updater`、静态镜像或未来的其他渠道使用，Android 当前不依赖它。
- **桌面**（Windows / macOS / Linux）：继续使用 `tauri-plugin-updater` + `latest.json` 的 `platforms` 字段（尚未发布桌面版，字段暂为空）。

### HyperOS / MIUI 上的更新提示

- 第一次点「安装」时，HyperOS 可能弹出「安全提示 / 未知来源应用」：选择「继续安装」并允许本应用安装未知应用即可（小米对非商店 APK 的常规确认）。
- 如果开启了「纯净模式」/「增强防护」，安装被拦截时需要在系统弹窗里选择「仍然安装」或临时关闭纯净模式。
- 系统安装器完成替换后应用会自动重启；如果没自动起来，从桌面重新打开即可，数据仍在。
