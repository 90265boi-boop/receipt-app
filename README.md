# 小票机（ReceiptSim）

用 Tauri 2 写的模拟小票应用：手机上录商品、算金额，实时生成一张 80mm 热敏纸风格的小票，可保存 PNG 图片或导出 PDF。界面按 Android 手机优先设计，宽屏下自动变成左右并排，支持应用内检查更新。

> 小票仅用于演示 / 打印效果预览，不是真实交易凭证（票面本身不再印标注，见设置里的「关于」）。

- 仓库：<https://github.com/90265boi-boop/receipt-app>
- 下载：<https://github.com/90265boi-boop/receipt-app/releases/latest>（APK + `latest.json`）
- 版本：v0.1.0（首个公开版本）→ v0.2.0（设置里可关闭小票条形码；首个通过应用内更新推送的版本）→ v0.2.1（返回键改由 Tauri `onBackButtonPress` 统一接管，多任务回来恢复上次页面）→ v0.3.0（开单页移除「单据信息」表单，小票「应收」改为「金额」）→ v0.4.0（移除「结算」块，只保留小票样式与金额统计；新增「历史订单」）→ v0.5.0（小票只留抬头 + 商品明细 + 金额，抬头可在开单页编辑）→ v0.6.0（商品行右侧新增删除按钮；首次打开不再带示例商品）→ v0.6.1（应用内更新：MB 进度、30 秒卡死超时、HyperOS「安装未知应用」授权引导、浏览器下载兜底）→ v0.6.2（与 v0.6.1 功能相同，用于验证 v0.6.1 → v0.6.2 的应用内升级链路）→ v0.7.0（数据落盘到手机应用目录；PNG 直接保存到系统相册 Pictures/小票机，保存更快）

## 功能

这是一个**只模拟小票样式 + 统计金额**的工具，不包含开店收银逻辑（没有优惠、支付方式、实收找零等）。

- **小票抬头**：开单页最上方的「小票抬头」输入框，可随时编辑（默认「拾光便利店」），改完立刻反映到小票预览和导出的 PNG / PDF；「新建一单」时保留
- **商品**：添加、编辑、删除商品（名称、单价、数量，数量支持 − / + 步进和小数）；每行右侧有独立的删除按钮（垃圾桶），点一下直接删除，点行内其他位置仍是打开编辑面板（编辑面板里也可以删除）
- **默认状态**：首次打开不带示例商品，只有默认抬头「拾光便利店」和空商品列表（合计 ¥0.00）
- **金额统计**：自动按「数量 × 单价」汇总金额与件数，底部栏实时显示「合计 ¥xx · 共 n 件」
- **小票预览**：Canvas 实时排版，票面只有：抬头 → 商品明细（品名 / 金额）→ 商品数量 → 加粗的「金额」行；不再有分店、地址、电话、单号、时间、收银员、底部寄语、条形码
- **导出**：
  - 保存 PNG 图片（宽 1152px，对应 80mm 约 366dpi），文件名「小票_抬头_时间.png」；Android 10+ **直接保存到系统相册** `Pictures/小票机/`，相册里立刻可见，并复用已画好的预览画布以加快保存
  - 导出 PDF（单页，页宽 80mm，页高随内容等比变化），文件名「小票_抬头_时间.pdf」，Android 上保存在「下载/小票机」（应用专属下载目录）
- **历史订单**：顶栏历史按钮 → 列表（抬头、存档时间、件数、金额）→ 点开查看当时的小票，可再次保存图片（进相册）/ 导出 PDF，也可删除；最多保留 100 条
- **自动保存（数据存在手机本机）**：当前小票与历史订单同时写入 `localStorage` 和应用私有目录的文件 `data/current.json`、`data/history.json`；应用更新、切后台、被系统回收后再打开都会恢复，卸载应用才会清除
- **新建一单**：当前小票（有商品时）自动存入历史订单，然后保留抬头、清空商品
- **设置与更新**：右上角设置按钮 → 当前版本、检查更新、下载并调起系统安装；更新包含 SHA-256 校验

## 目录结构

```
receipt-app/
├─ index.html            页面骨架
├─ src/
│  ├─ main.ts            界面交互、导航/返回键、表单绑定、导出与更新流程
│  ├─ model.ts           数据模型、金额计算、本地存储
│  ├─ receipt.ts         Canvas 小票排版 + PNG / PDF 生成
│  ├─ export.ts          各平台保存文件（桌面另存为 / Android 下载目录 / 浏览器下载）
│  └─ style.css          手机优先样式，≥960px 自动双栏
├─ src-tauri/
│  ├─ src/lib.rs         Tauri 入口、插件注册、更新用的 fetch_text / download_apk 命令
│  ├─ tauri.conf.json    窗口、打包、版本号、更新端点配置
│  ├─ capabilities/default.json  权限配置
│  └─ gen/android/       Android 工程（已按本仓库需要改好：应用名、签名、权限、主题等）
├─ scripts/make-latest.mjs        生成 latest.json 与规范命名的 APK
├─ release-notes/<version>.md     每个版本的更新说明
├─ .github/workflows/release.yml  推 tag 后自动构建并发布 Release（需配置 Secrets）
├─ samples/              在 Android 模拟器上实际导出的小票示例（PNG + PDF）
├─ UI-REVIEW.md          用 Taste Skill 做的 UI/UX 审核记录与真机验证结果
├─ RELEASE.md            发版、签名、更新机制说明
└─ app-icon.png          应用图标源文件（1024px）
```

## 开发与运行

```bash
cd receipt-app
npm install
npm run dev            # 浏览器里调试（导出走浏览器下载；更新检查仅提示不支持）
npm run tauri dev      # 桌面窗口运行
```

## 构建 Android APK

需要：Rust（带 Android target）、JDK 17、Android SDK（platform 37、build-tools 36）、NDK 27。

```bash
# 1. 安装 Rust Android 目标（国内可先设置 RUSTUP_DIST_SERVER=https://rsproxy.cn）
rustup target add aarch64-linux-android x86_64-linux-android

# 2. 调试包（x86_64，模拟器用）
npx tauri android build --debug --target x86_64 --apk --ci

# 3. 发布包（arm64-v8a 真机 + x86_64 模拟器，一个 universal APK）
npx tauri android build --target aarch64 x86_64 --apk --ci
```

需要设置的环境变量：

| 变量 | 说明 |
| --- | --- |
| `ANDROID_HOME` / `ANDROID_SDK_ROOT` | Android SDK 路径 |
| `NDK_HOME` | NDK 路径（如 `.../ndk/27.0.12077973`） |
| `JAVA_HOME` | JDK 17 路径 |

产物位置：`src-tauri/gen/android/app/build/outputs/apk/universal/<debug|release>/`。

> **中文路径注意**：如果项目放在含中文的目录下（例如 `D:\Documents\默认项目`），Android NDK 的 `ld.lld` 在链接阶段会读不到 `target` 里的文件（报 `cannot find version script` / `cannot open ...rcgu.o`）。给 `CARGO_TARGET_DIR` 指定一个纯英文路径即可：
>
> ```powershell
> $env:CARGO_TARGET_DIR = "E:\tauri-target\receipt-app"
> ```
>
> 发布签名（`gen/android/keystore.properties`）、`latest.json` 生成、GitHub Release 上传与签名密钥备份见 [RELEASE.md](./RELEASE.md)。

### Android 工程里做过的定制（都随仓库提交，重新 `android init` 后需要重做）

- `app/src/main/res/values/strings.xml`：应用名改为「小票机」
- `gradle/wrapper/gradle-wrapper.properties`：Gradle 发行包改用腾讯云镜像（`services.gradle.org` 在部分网络下超时）
- `build.gradle.kts`：在 `google()` / `mavenCentral()` 前加了阿里云 Maven 镜像；读取 `keystore.properties` 给 release 包签名
- `gradle.properties`：追加 `android.overridePathCheck=true`，允许在含中文的工程路径下构建（AGP 默认会拒绝）
- `AndroidManifest.xml`：竖屏锁定、`REQUEST_INSTALL_PACKAGES`（应用内更新安装 APK）、`adjustResize`
- `MainActivity.kt`：强制浅色系统栏、注入 `ReceiptAndroid` 桥接（`saveImageToGallery` 保存 PNG 到系统相册、`installApk` / `canInstallPackages` / `openInstallPermissionSettings` / `openUrl` 用于应用内更新）
- 主题 `themes.xml`（含 `values-night`）：始终使用 `Theme.Material3.Light` 并关闭 `forceDarkAllowed`，HyperOS / MIUI 深色模式下界面与图标对比度不会错乱

## 应用内更新

打开右上角设置按钮，面板会自动检查并显示当前版本：

- 发现新版本 → 显示更新说明 → 「下载并安装」→ 进度条 + 「已下载 x MB / y MB」→ 校验 SHA-256 → 「继续安装 → 安装」（系统安装器）→ 应用被替换
- 已是最新 → 显示「已是最新版本」
- **「安装未知应用」授权**（HyperOS / Android 8+ 必需）：第一次点「下载并安装」时会先检查授权，未打开会直接跳到本应用的开关页；打开开关返回后再点一次「下载并安装」即可，避免下载完才被系统拦下
- **下载兜底**：更新区域始终有「用浏览器打开下载链接」；应用内下载连续 30 秒没数据或超过 15 分钟会报超时，并保留该入口。用浏览器下载同一个 APK（签名一致）后点安装即可覆盖升级
- 失败提示会给出原因（网络超时 / GitHub API 受限 / 校验失败等），按钮变为「重新检查更新」可重试

实现：Android 走自带通道（用 GitHub API 读取最新 Release → 比对版本 → 下载 APK 到缓存并校验 SHA-256 → `FileProvider` 调起系统安装器），桌面端走官方 `tauri-plugin-updater`。细节和 HyperOS 的安装确认提示见 [RELEASE.md](./RELEASE.md#应用内更新的实现说明)。

> 网络提示：检查更新与下载都访问 `api.github.com` / GitHub 的 CDN。在直连 GitHub 受限的网络下，检查 20 秒超时、下载 30 秒无数据超时都会明确报错；此时点「用浏览器打开下载链接」，借助浏览器（或系统代理）下载同一个 APK 再安装即可。

## Android 适配（HyperOS / 三键导航 / 全面屏）

- **底部三键（≡ 多任务 / ▢ 主页 / ‹ 返回）与全面屏手势**：
  - 返回键（‹ 或手势）由应用通过 Tauri 官方 `onBackButtonPress` 统一接管，固定按「关闭设置面板 → 关闭商品面板 → 小票预览回到开单 → 开单首页再按退出应用」逐级返回；在首页按返回调用 `exit(0)` 结束任务回到桌面，不会出现空白页或误退。软键盘打开时第一次返回只收起键盘（系统行为）。
  - 界面内「取消 / 完成 / 切换标签」与系统返回共用同一套状态栈，不会出现返回错层。
  - ▢ 主页键 / ≡ 多任务键交给系统：应用退到后台保留现场；若进程被系统回收，再次进入会回到上次停留的页面（开单或小票预览），单据数据从本地存储恢复。
  - 三键导航和手势导航下，底部结算栏与内容都会自动避让系统导航区。
- **Redmi Note 14 Pro（2712×1220，440dpi，HyperOS 3，Android 16）**：CSS 视口 443×986，DPR 2.75；布局、字号、触控目标按该尺寸验证（模拟器 AVD 就是相同分辨率与 DPI）。
- **HyperOS 深色模式**：应用始终浅色，状态栏/导航栏强制深色图标与透明底，禁止系统强制深色。
- **软键盘**：edge-to-edge 下用 `VisualViewport` 计算键盘高度，商品面板整体抬到键盘上方。
- **竖屏锁定**：手机端固定竖屏，避免 POS 场景误旋转。

## 导出文件保存位置

| 内容 | 平台 | 行为 |
| --- | --- | --- |
| PNG 图片 | Android 10+ | 通过 MediaStore 直接写入系统相册 `Pictures/小票机/`（无需存储权限，相册立即可见）；Toast 提示「已保存到相册」 |
| PNG 图片 | Android 9 及以下 | 回退到应用专属下载目录 `Android/data/com.receiptsim.app/files/Download/小票机/` |
| PDF | Android | 应用专属外部下载目录：`Android/data/com.receiptsim.app/files/Download/小票机/`，无需存储权限 |
| PNG / PDF | 桌面（Windows / macOS / Linux） | 弹出系统「另存为」对话框 |
| PNG / PDF | 浏览器（`npm run dev`） | 直接触发浏览器下载 |

应用数据文件位置（Android）：`/data/user/0/com.receiptsim.app/files/data/current.json` 与 `history.json`（应用私有目录，随应用卸载删除）。

## 界面与审核

界面按 Android 手机优先设计：开单页（只有「商品」列表）与「小票预览」页用底部固定栏切换，底栏在开单页显示「合计 + 看小票」、在预览页变成「保存图片 / 导出 PDF」；历史订单与设置都是面板，从顶栏图标打开；商品编辑面板会跟随软键盘抬高，保存按钮始终可点。宽屏下自动变成「左侧编辑 + 右侧实时小票」双栏。

测试与审核记录见 [UI-REVIEW.md](./UI-REVIEW.md)，导出效果见 `samples/`。

## 已知限制

- PDF 内嵌的是高分辨率 PNG（图片型 PDF），文字不可选中；好处是中文在任何阅读器里都不会缺字
- Android 上 PDF 仍写入应用专属下载目录（`Android/data/...`），文件管理器不易直接看到，未接入系统分享面板；PNG 已直接进系统相册
- 应用内更新仅支持 Android 与桌面构建；桌面版尚未发布，`latest.json` 里的 `platforms` 字段暂为空
- GitHub Actions 自动发布工作流 `.github/workflows/release.yml` 尚未在 Actions 上实际跑过（本机验证的是手动构建 + `gh release create` 流程）
