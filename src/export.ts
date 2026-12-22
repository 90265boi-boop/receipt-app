import { isTauri } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { BaseDirectory, exists, mkdir, writeFile } from "@tauri-apps/plugin-fs";
import { platform } from "@tauri-apps/plugin-os";

export type FileKind = "png" | "pdf";

export interface SaveResult {
  path: string;
  /** dialog：桌面端另存为；mobile-download：手机应用专属下载目录；browser：浏览器下载 */
  kind: "dialog" | "mobile-download" | "browser";
}

const MIME: Record<FileKind, string> = { png: "image/png", pdf: "application/pdf" };
const ANDROID_FOLDER = "小票机";

function browserDownload(fileName: string, bytes: Uint8Array, kind: FileKind): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: MIME[kind] });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function saveToAppFolder(
  folder: string,
  fileName: string,
  bytes: Uint8Array,
  baseDir: BaseDirectory,
): Promise<string> {
  if (!(await exists(folder, { baseDir }))) {
    await mkdir(folder, { baseDir, recursive: true });
  }
  const rel = `${folder}/${fileName}`;
  await writeFile(rel, bytes, { baseDir });
  return rel;
}

/**
 * 保存导出文件：
 * - 浏览器开发环境：直接下载
 * - Android / iOS：写入应用专属的 Download/小票机 目录（失败时退回应用数据目录），无需额外存储权限
 * - 桌面端：弹出系统“另存为”对话框
 */
export async function saveReceiptFile(fileName: string, bytes: Uint8Array, kind: FileKind): Promise<SaveResult | null> {
  if (!isTauri()) {
    browserDownload(fileName, bytes, kind);
    return { path: fileName, kind: "browser" };
  }

  let plat = "";
  try {
    plat = await platform();
  } catch {
    plat = "";
  }

  if (plat === "android" || plat === "ios") {
    try {
      const rel = await saveToAppFolder(ANDROID_FOLDER, fileName, bytes, BaseDirectory.Download);
      return { path: rel, kind: "mobile-download" };
    } catch (first) {
      console.warn("保存到下载目录失败，改用应用数据目录", first);
      const rel = await saveToAppFolder("receipts", fileName, bytes, BaseDirectory.AppData);
      return { path: rel, kind: "mobile-download" };
    }
  }

  const path = await save({
    title: kind === "png" ? "保存小票图片" : "导出小票 PDF",
    defaultPath: fileName,
    filters: [{ name: kind === "png" ? "PNG 图片" : "PDF 文档", extensions: [kind] }],
  });
  if (!path) return null;
  await writeFile(path, bytes);
  return { path, kind: "dialog" };
}
