import { calcTotals, formatDateTime, money, PAY_LABEL, trimQty, yuan, type ReceiptData } from "./model";

/** 小票逻辑宽度（约等于 80mm 热敏纸 576 点） */
export const RECEIPT_W = 576;
/** 导出倍率：2 倍后宽 1152px，对应 80mm 约 366dpi */
const SCALE = 2;
const PAD = 36;

const INK = "#141414";
const MUTED = "#4d4d4d";
const FONT =
  '"Consolas", "Roboto Mono", "Droid Sans Mono", "Liberation Mono", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", monospace';

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    for (const ch of para) {
      const test = line + ch;
      if (line && ctx.measureText(test).width > maxWidth) {
        out.push(line);
        line = ch === " " ? "" : ch;
      } else {
        line = test;
      }
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

function hashSeed(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function makeRand(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

function drawBarcode(
  ctx: CanvasRenderingContext2D,
  value: string,
  cx: number,
  top: number,
  width: number,
  height: number,
): void {
  const rand = makeRand(hashSeed(value));
  const start = Math.round(cx - width / 2);
  const end = start + width;
  let x = start;
  ctx.fillStyle = INK;
  while (x < end - 2) {
    const barW = 2 + Math.floor(rand() * 5);
    const w = Math.min(barW, end - x);
    if (w < 1) break;
    ctx.fillRect(x, top, w, height);
    x += w + 2 + Math.floor(rand() * 4);
  }
}

/** 按当前数据绘制整张小票，返回需要的逻辑高度 */
function paint(ctx: CanvasRenderingContext2D, d: ReceiptData, record: boolean): number {
  const t = calcTotals(d);
  const left = PAD;
  const right = RECEIPT_W - PAD;
  const cx = RECEIPT_W / 2;
  const span = right - left;
  let y = PAD;

  const font = (size: number, weight = 400) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
  };
  const put = (s: string, x: number, align: CanvasTextAlign = "left") => {
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  };
  const dash = (gapBefore: number, gapAfter: number) => {
    y += gapBefore;
    if (record) {
      ctx.save();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.restore();
    }
    y += gapAfter;
  };
  const rule = (gapBefore: number, gapAfter: number, lw = 1.5) => {
    y += gapBefore;
    if (record) {
      ctx.save();
      ctx.strokeStyle = INK;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.restore();
    }
    y += gapAfter;
  };
  const centered = (text: string, size: number, weight: number, lh: number, color: string) => {
    font(size, weight);
    ctx.fillStyle = color;
    for (const line of wrapLines(ctx, text, span)) {
      y += lh;
      put(line, cx, "center");
    }
    ctx.fillStyle = INK;
  };
  const kv = (label: string, value: string, size = 24, weight = 400, lh = 38, valueWeight = weight) => {
    y += lh;
    font(size, weight);
    put(label, left, "left");
    font(size, valueWeight);
    put(value, right, "right");
  };

  ctx.fillStyle = INK;
  ctx.textBaseline = "alphabetic";

  // ---- 抬头 ----
  if (d.storeName.trim()) centered(d.storeName.trim(), 40, 700, 54, INK);
  if (d.branch.trim()) centered(d.branch.trim(), 25, 600, 38, INK);
  if (d.address.trim()) centered(d.address.trim(), 21, 400, 30, MUTED);
  if (d.phone.trim()) centered(`电话：${d.phone.trim()}`, 21, 400, 30, MUTED);

  dash(14, 22);

  // ---- 单据信息 ----
  kv("单号", d.orderNo.trim(), 22, 400, 36, 600);
  kv("时间", formatDateTime(d.datetime), 22, 400, 36);
  if (d.cashier.trim()) kv("收银员", d.cashier.trim(), 22, 400, 36);

  dash(10, 20);
  rule(0, 0);

  // ---- 商品表头 ----
  font(19, 400);
  ctx.fillStyle = MUTED;
  y += 30;
  put("品名", left, "left");
  put("金额", right, "right");
  ctx.fillStyle = INK;
  rule(12, 16);

  // ---- 商品明细 ----
  for (const it of d.items) {
    const amount = yuan(it.qty * it.price);
    font(24, 700);
    const amtW = ctx.measureText(amount).width;
    font(24, 400);
    const lines = wrapLines(ctx, it.name.trim() || "未命名商品", span - amtW - 16);

    y += 32;
    font(24, 400);
    put(lines[0], left, "left");
    font(24, 700);
    put(amount, right, "right");
    for (let i = 1; i < lines.length; i++) {
      y += 32;
      font(24, 400);
      put(lines[i], left, "left");
    }
    y += 27;
    font(19, 400);
    ctx.fillStyle = MUTED;
    put(`¥${money(it.price)} × ${trimQty(it.qty)}`, left, "left");
    ctx.fillStyle = INK;
    y += 8;
  }
  if (d.items.length === 0) {
    y += 34;
    font(22, 400);
    ctx.fillStyle = MUTED;
    put("（暂无商品）", cx, "center");
    ctx.fillStyle = INK;
  }

  // ---- 合计 ----
  dash(12, 22);
  kv(`商品合计（${trimQty(t.count)} 件）`, yuan(t.subtotal));
  if (t.discount > 0) kv("优惠", `-${yuan(t.discount)}`);
  y += 4;
  kv("金额", yuan(t.due), 34, 700, 54);

  dash(14, 20);
  kv("支付方式", PAY_LABEL[d.payMethod]);
  kv("实收", yuan(t.received));
  if (d.payMethod === "cash") {
    kv("找零", yuan(t.change));
    if (t.short > 0) kv("实收不足", yuan(t.short));
  }

  // ---- 备注 ----
  if (d.note.trim()) {
    dash(14, 16);
    font(19, 400);
    ctx.fillStyle = MUTED;
    y += 28;
    put("备注", left, "left");
    ctx.fillStyle = INK;
    font(22, 400);
    for (const line of wrapLines(ctx, d.note.trim(), span)) {
      y += 32;
      put(line, left, "left");
    }
  }

  // ---- 底部寄语 ----
  if (d.footer.trim()) {
    dash(14, 14);
    centered(d.footer.trim(), 26, 700, 38, INK);
  }

  y += 26;
  centered("模拟小票 · 非真实交易凭证", 18, 400, 28, MUTED);

  // ---- 条形码（根据单号生成的装饰码，可在设置里关闭；单号文字始终保留） ----
  if (d.orderNo.trim()) {
    if (d.showBarcode !== false) {
      y += 10;
      if (record) drawBarcode(ctx, d.orderNo.trim(), cx, y, 400, 56);
      y += 56 + 28;
    } else {
      y += 26;
    }
    font(21, 600);
    put(d.orderNo.trim(), cx, "center");
  }

  return Math.ceil(y + PAD);
}

export interface RenderedReceipt {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export function renderReceipt(d: ReceiptData): RenderedReceipt {
  const measure = document.createElement("canvas");
  measure.width = RECEIPT_W;
  measure.height = 8;
  const mctx = measure.getContext("2d");
  if (!mctx) throw new Error("当前环境不支持 Canvas，无法渲染小票");
  const height = paint(mctx, d, false);

  const canvas = document.createElement("canvas");
  canvas.width = RECEIPT_W * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前环境不支持 Canvas，无法渲染小票");
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, RECEIPT_W, height);
  const finalHeight = paint(ctx, d, true);
  return { canvas, width: RECEIPT_W, height: finalHeight };
}

export async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("图片生成失败");
  return new Uint8Array(await blob.arrayBuffer());
}

/** 生成单页 PDF：页面宽 80mm，高度随小票内容等比变化 */
export async function buildReceiptPdf(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const { jsPDF } = await import("jspdf");
  const pageW = 80;
  const pageH = Math.round(((pageW * canvas.height) / canvas.width) * 100) / 100;
  const pdf = new jsPDF({
    unit: "mm",
    format: [pageW, pageH],
    orientation: "portrait",
    compress: true,
  });
  pdf.setProperties({ title: "模拟小票", creator: "小票机" });
  pdf.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, pageW, pageH, undefined, "FAST");
  const buf = pdf.output("arraybuffer");
  return new Uint8Array(buf);
}
