export type PayMethod = "cash" | "wechat" | "alipay" | "card";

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
  discount: number;
  payMethod: PayMethod;
  /** 实收现金；用户未改动时跟随应收 */
  cashReceived: number | null;
  note: string;
  footer: string;
  /** 是否在小票底部打印条形码（装饰码，按单号生成） */
  showBarcode: boolean;
}

export interface Totals {
  count: number;
  subtotal: number;
  discount: number;
  due: number;
  received: number;
  change: number;
  short: number;
}

export const PAY_LABEL: Record<PayMethod, string> = {
  cash: "现金",
  wechat: "微信支付",
  alipay: "支付宝",
  card: "银行卡",
};

export const STORAGE_KEY = "receipt-sim:v1";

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
  const subtotal = round2(d.items.reduce((s, it) => s + round2((it.qty || 0) * (it.price || 0)), 0));
  const discount = Math.min(Math.max(0, round2(d.discount || 0)), subtotal);
  const due = round2(subtotal - discount);
  const received = d.payMethod === "cash" ? Math.max(0, round2(d.cashReceived ?? due)) : due;
  const change = d.payMethod === "cash" ? round2(Math.max(0, received - due)) : 0;
  const short = d.payMethod === "cash" ? round2(Math.max(0, due - received)) : 0;
  return { count, subtotal, discount, due, received, change, short };
}

function pad(n: number, len = 2): string {
  return String(n).padStart(len, "0");
}

export function toLocalInput(dt: Date): string {
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(
    dt.getMinutes(),
  )}:${pad(dt.getSeconds())}`;
}

/** 把 datetime-local 值格式化成小票上的日期时间 */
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
    discount: 3.3,
    payMethod: "cash",
    cashReceived: 50,
    note: "",
    footer: "谢谢惠顾，欢迎再次光临",
    showBarcode: true,
  };
}

/** 新建一单：保留店铺抬头，清空商品，重新生成单号和时间 */
export function freshOrder(prev: ReceiptData): ReceiptData {
  const now = new Date();
  return {
    ...prev,
    orderNo: newOrderNo(now),
    datetime: toLocalInput(now),
    items: [],
    discount: 0,
    cashReceived: null,
    note: "",
  };
}

/** 读取本地保存的数据，字段缺失或类型不对时回退到默认值 */
export function loadData(): ReceiptData {
  const base = defaultData();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<ReceiptData>;
    const items: Item[] = Array.isArray(saved.items)
      ? saved.items
          .filter((it) => it && typeof it.name === "string")
          .map((it) => ({
            id: typeof it.id === "string" ? it.id : uid(),
            name: it.name,
            qty: Math.max(0, parseNum(it.qty)),
            price: Math.max(0, parseNum(it.price)),
          }))
      : base.items;
    const pay = saved.payMethod;
    return {
      storeName: typeof saved.storeName === "string" ? saved.storeName : base.storeName,
      branch: typeof saved.branch === "string" ? saved.branch : base.branch,
      address: typeof saved.address === "string" ? saved.address : base.address,
      phone: typeof saved.phone === "string" ? saved.phone : base.phone,
      cashier: typeof saved.cashier === "string" ? saved.cashier : base.cashier,
      orderNo: typeof saved.orderNo === "string" ? saved.orderNo : base.orderNo,
      datetime: typeof saved.datetime === "string" ? saved.datetime : base.datetime,
      items,
      discount: Math.max(0, parseNum(saved.discount)),
      payMethod: pay === "cash" || pay === "wechat" || pay === "alipay" || pay === "card" ? pay : base.payMethod,
      cashReceived:
        saved.cashReceived === null || saved.cashReceived === undefined ? null : Math.max(0, parseNum(saved.cashReceived)),
      note: typeof saved.note === "string" ? saved.note : base.note,
      footer: typeof saved.footer === "string" ? saved.footer : base.footer,
      showBarcode: typeof saved.showBarcode === "boolean" ? saved.showBarcode : base.showBarcode,
    };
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
