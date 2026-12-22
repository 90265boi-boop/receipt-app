export interface Item {
  id: string;
  name: string;
  qty: number;
  price: number;
}

export interface ReceiptData {
  storeName: string;
  branch: string;
  address: string;
  phone: string;
  cashier: string;
  orderNo: string;
  /** datetime-local 值，形如 2026-12-22T14:30:05 */
  datetime: string;
  items: Item[];
  note: string;
  footer: string;
  /** 是否在小票底部打印条形码（装饰码，按单号生成） */
  showBarcode: boolean;
}

export interface Totals {
  count: number;
  /** 商品金额合计（保留两位小数） */
  total: number;
}

/** 历史订单：保存一份小票快照 */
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

export function toLocalInput(dt: Date): string {
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(
    dt.getMinutes(),
  )}:${pad(dt.getSeconds())}`;
}

/** 把 datetime-local 值格式化成像小票一样的日期时间 */
export function formatDateTime(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v || "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}:${pad(d.getSeconds())}`;
}

export function stampForFile(v: string): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "receipt";
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export function newOrderNo(now = new Date()): string {
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const seq = pad(Math.floor(Math.random() * 9000) + 1000, 4);
  return `${date}-${seq}`;
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export function sampleItems(): Item[] {
  return [
    { id: uid(), name: "农夫山泉 饮用天然水 550ml", qty: 2, price: 2 },
    { id: uid(), name: "北海道牛乳风味软面包（原味 120g）", qty: 1, price: 8.5 },
    { id: uid(), name: "全麦吐司", qty: 1, price: 12.8 },
    { id: uid(), name: "手冲拿铁（大杯）", qty: 1, price: 18 },
  ];
}

export function defaultData(): ReceiptData {
  const now = new Date();
  return {
    storeName: "拾光便利店",
    branch: "中山路店",
    address: "中山路 88 号 1 层",
    phone: "021-5550 1234",
    cashier: "小周",
    orderNo: newOrderNo(now),
    datetime: toLocalInput(now),
    items: sampleItems(),
    note: "",
    footer: "谢谢惠顾，欢迎再次光临",
    showBarcode: true,
  };
}

/** 新建一单：保留店铺抬头与条形码设置，清空商品，重新生成单号和时间 */
export function freshOrder(prev: ReceiptData): ReceiptData {
  const now = new Date();
  return {
    ...prev,
    orderNo: newOrderNo(now),
    datetime: toLocalInput(now),
    items: [],
    note: "",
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
    branch: typeof s.branch === "string" ? s.branch : fallback.branch,
    address: typeof s.address === "string" ? s.address : fallback.address,
    phone: typeof s.phone === "string" ? s.phone : fallback.phone,
    cashier: typeof s.cashier === "string" ? s.cashier : fallback.cashier,
    orderNo: typeof s.orderNo === "string" ? s.orderNo : fallback.orderNo,
    datetime: typeof s.datetime === "string" ? s.datetime : fallback.datetime,
    items,
    note: typeof s.note === "string" ? s.note : fallback.note,
    footer: typeof s.footer === "string" ? s.footer : fallback.footer,
    showBarcode: typeof s.showBarcode === "boolean" ? s.showBarcode : fallback.showBarcode,
  };
}

/** 读取本地保存的当前小票，字段缺失或类型不对时回退到默认值 */
export function loadData(): ReceiptData {
  const base = defaultData();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    return sanitizeData(JSON.parse(raw) as Partial<ReceiptData>, base);
  } catch {
    return base;
  }
}

export function saveData(d: ReceiptData): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(d));
  } catch {
    /* 存储不可用时忽略，内存里仍可继续使用 */
  }
}

/** 读取历史订单（最新在前）；数据损坏的条目会被丢弃 */
export function loadHistory(): HistoryOrder[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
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
