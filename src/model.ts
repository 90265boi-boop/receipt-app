export interface Item {
  id: string;
  name: string;
  qty: number;
  price: number;
}

/** 一张小票：只有可编辑的抬头 + 商品明细，金额由商品自动汇总 */
export interface ReceiptData {
  /** 小票抬头（店名），可在开单页直接编辑 */
  storeName: string;
  items: Item[];
}

export interface Totals {
  count: number;
  /** 商品金额合计（保留两位小数） */
  total: number;
}

/** 历史订单：保存一份小票快照及存档时间 */
export interface HistoryOrder {
  id: string;
  /** 存入历史的时间（ISO 字符串） */
  savedAt: string;
  data: ReceiptData;
}

export const STORAGE_KEY = "receipt-sim:v1";
export const HISTORY_KEY = "receipt-sim:history:v1";
export const HISTORY_LIMIT = 100;

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function parseNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** 不带符号的金额，保留两位小数 */
export function money(n: number): string {
  const v = Math.abs(round2(n));
  return v.toFixed(2);
}

/** 带 ¥ 的金额，负数写成 -¥3.00 */
export function yuan(n: number, sign = false): string {
  const v = round2(n);
  const body = `¥${Math.abs(v).toFixed(2)}`;
  if (v < 0) return `-${body}`;
  return sign && v > 0 ? `+${body}` : body;
}

export function trimQty(n: number): string {
  const v = Math.round(n * 1000) / 1000;
  return Number.isInteger(v) ? String(v) : String(v).replace(/0+$/, "");
}

export function calcTotals(d: ReceiptData): Totals {
  const count = round2(d.items.reduce((s, it) => s + (it.qty || 0), 0));
  const total = round2(d.items.reduce((s, it) => s + round2((it.qty || 0) * (it.price || 0)), 0));
  return { count, total };
}

function pad(n: number, len = 2): string {
  return String(n).padStart(len, "0");
}

/** 日期 → "YYYY-MM-DD HH:mm"（历史订单列表 / 详情用） */
export function formatSavedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso || "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 日期 → "YYYYMMDD-HHmm"（导出文件名用） */
export function stampOf(date: Date): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(
    date.getMinutes(),
  )}`;
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** 首次打开时的默认小票：只有默认抬头，不带任何示例商品 */
export function defaultData(): ReceiptData {
  return {
    storeName: "拾光便利店",
    items: [],
  };
}

/** 新建一单：保留抬头，清空商品 */
export function freshOrder(prev: ReceiptData): ReceiptData {
  return {
    storeName: prev.storeName,
    items: [],
  };
}

/** 把存储里的数据规整成合法的 ReceiptData（旧版本遗留字段直接忽略） */
function sanitizeData(saved: Partial<ReceiptData> | undefined | null, fallback: ReceiptData): ReceiptData {
  const s = saved ?? {};
  const items: Item[] = Array.isArray(s.items)
    ? s.items
        .filter((it) => it && typeof it.name === "string")
        .map((it) => ({
          id: typeof it.id === "string" ? it.id : uid(),
          name: it.name,
          qty: Math.max(0, parseNum(it.qty)),
          price: Math.max(0, parseNum(it.price)),
        }))
    : fallback.items;
  return {
    storeName: typeof s.storeName === "string" ? s.storeName : fallback.storeName,
    items,
  };
}

/** 解析一段 JSON 文本为当前小票；文本为空或不是合法对象时返回 null */
export function parseData(raw: string | null | undefined): ReceiptData | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Partial<ReceiptData> | null;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    return sanitizeData(obj, defaultData());
  } catch {
    return null;
  }
}

/** 读取本地保存的当前小票，字段缺失或类型不对时回退到默认值 */
export function loadData(): ReceiptData {
  try {
    return parseData(localStorage.getItem(STORAGE_KEY)) ?? defaultData();
  } catch {
    return defaultData();
  }
}

export function saveData(d: ReceiptData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(d));
  } catch {
    /* 存储不可用时忽略，内存里仍可继续使用 */
  }
}

/** 解析一段 JSON 文本为历史订单列表；文本为空或不是数组时返回 null，损坏的条目会被丢弃 */
export function parseHistory(raw: string | null | undefined): HistoryOrder[] | null {
  if (!raw) return null;
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return null;
    const base = defaultData();
    const list: HistoryOrder[] = [];
    for (const entry of arr) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Partial<HistoryOrder>;
      if (!e.data || typeof e.data !== "object") continue;
      list.push({
        id: typeof e.id === "string" ? e.id : uid(),
        savedAt: typeof e.savedAt === "string" ? e.savedAt : new Date().toISOString(),
        data: sanitizeData(e.data, base),
      });
    }
    return list.slice(0, HISTORY_LIMIT);
  } catch {
    return null;
  }
}

/** 读取历史订单（最新在前） */
export function loadHistory(): HistoryOrder[] {
  try {
    return parseHistory(localStorage.getItem(HISTORY_KEY)) ?? [];
  } catch {
    return [];
  }
}

export function saveHistory(list: HistoryOrder[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_LIMIT)));
  } catch {
    /* 存储不可用时忽略 */
  }
}

/** 把当前小票存进历史（浅拷贝一份快照），超出上限时丢弃最旧的 */
export function pushHistory(list: HistoryOrder[], data: ReceiptData): HistoryOrder[] {
  const snapshot: ReceiptData = { ...data, items: data.items.map((it) => ({ ...it })) };
  const entry: HistoryOrder = { id: uid(), savedAt: new Date().toISOString(), data: snapshot };
  return [entry, ...list].slice(0, HISTORY_LIMIT);
}
