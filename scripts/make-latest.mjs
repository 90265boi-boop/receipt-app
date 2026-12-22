// 生成应用内更新用的 latest.json
// 用法：node scripts/make-latest.mjs <version> <路径/到/ReceiptSim_x.y.z_universal.apk> "<更新说明>"
// 输出：release-out/latest.json（并把 APK 复制成规范文件名放进 release-out/）
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const [version, apkInput, notes = ""] = process.argv.slice(2);
if (!version || !apkInput) {
  console.error("用法：node scripts/make-latest.mjs <version> <apk 路径> \"<更新说明>\"");
  process.exit(1);
}
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`版本号必须是 x.y.z 形式，收到：${version}`);
  process.exit(1);
}

const REPO = "90265boi-boop/receipt-app";
const outDir = path.resolve("release-out");
fs.mkdirSync(outDir, { recursive: true });

const apkName = `ReceiptSim_${version}_universal.apk`;
const apkOut = path.join(outDir, apkName);
fs.copyFileSync(apkInput, apkOut);

const buf = fs.readFileSync(apkOut);
const sha256 = crypto.createHash("sha256").update(buf).digest("hex");

const manifest = {
  version,
  notes: notes.trim(),
  pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  apk_url: `https://github.com/${REPO}/releases/download/v${version}/${apkName}`,
  sha256,
  size: buf.length,
  // 桌面端 tauri-plugin-updater 的占位；将来发布桌面版时把对应平台的 url/signature 填进来
  platforms: {},
};

const latestPath = path.join(outDir, "latest.json");
fs.writeFileSync(latestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log(`APK   : ${apkOut} (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
console.log(`SHA256: ${sha256}`);
console.log(`清单  : ${latestPath}`);
