import { isTauri } from "@tauri-apps/api/core";
import { BaseDirectory, exists, mkdir, readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import {
  parseData,
  parseHistory,
  saveData,
  saveHistory,
  type HistoryOrder,
  type ReceiptData,
} from "./model";

/**
 * 本机持久化：
 * - 第一层：localStorage（同步写入，启动时立即可用）
 * - 第二层：应用数据目录 data/current.json、data/history.json（真正的文件，落在手机应用私有目录里，
 *   卸载应用前一直保留；即使 WebView 缓存被清理也能恢复）
 */
const DIR = "data";
const CURRENT_FILE = `${DIR}/current.json`;
const HISTORY_FILE = `${DIR}/history.json`;
const fsOpts = { baseDir: BaseDirectory.AppData };

export interface DiskSnapshot {
  current: ReceiptData | null;
  history: HistoryOrder[] | null;
}

let dirReady = false;
let pendingCurrent: ReceiptData | null = null;
let pendingHistory: HistoryOrder[] | null = null;
let currentTimer = 0;
let historyTimer = 0;
let writing = false;

async function readIfExists(path: string): Promise<string | null> {
  try {
    if (!(await exists(path, fsOpts))) return null;
    return await readTextFile(path, fsOpts);
  } catch (err) {
    console.warn(`读取 ${path} 失败`, err);
    return null;
  }
}

/** 启动时读取数据文件；文件不存在或损坏时返回 null（调用方继续使用 localStorage 里的数据） */
export async function loadFromDisk(): Promise<DiskSnapshot> {
  if (!isTauri()) return { current: null, history: null };
  const [curRaw, hisRaw] = await Promise.all([readIfExists(CURRENT_FILE), readIfExists(HISTORY_FILE)]);
  return { current: parseData(curRaw), history: parseHistory(hisRaw) };
}

async function writePending(): Promise<void> {
  if (writing) return;
  if (!pendingCurrent && !pendingHistory) return;
  writing = true;
  try {
    if (!dirReady) {
      if (!(await exists(DIR, fsOpts))) await mkdir(DIR, fsOpts);
      dirReady = true;
    }
    if (pendingCurrent) {
      const d = pendingCurrent;
      pendingCurrent = null;
      await writeTextFile(CURRENT_FILE, JSON.stringify(d), fsOpts);
    }
    if (pendingHistory) {
      const h = pendingHistory;
      pendingHistory = null;
      await writeTextFile(HISTORY_FILE, JSON.stringify(h), fsOpts);
    }
  } catch (err) {
    console.warn("写入本机数据文件失败（本地缓存仍然有效）", err);
  } finally {
    writing = false;
    // 写入期间又有新数据进来 → 再写一轮
    if (pendingCurrent || pendingHistory) void writePending();
  }
}

/** 保存当前小票：立即写 localStorage，并防抖 250ms 后写入应用数据目录 */
export function persistCurrent(data: ReceiptData): void {
  saveData(data);
  if (!isTauri()) return;
  pendingCurrent = data;
  window.clearTimeout(currentTimer);
  currentTimer = window.setTimeout(() => void writePending(), 250);
}

/** 保存历史订单：立即写 localStorage，并很快写入应用数据目录 */
export function persistHistory(list: HistoryOrder[]): void {
  saveHistory(list);
  if (!isTauri()) return;
  pendingHistory = list;
  window.clearTimeout(historyTimer);
  historyTimer = window.setTimeout(() => void writePending(), 30);
}

/** 立即把尚未落盘的数据写入文件（应用切到后台 / 关闭前调用） */
export async function flushStorage(): Promise<void> {
  window.clearTimeout(currentTimer);
  window.clearTimeout(historyTimer);
  await writePending();
}
