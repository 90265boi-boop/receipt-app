import { calcTotals, money, trimQty, yuan, type ReceiptData } from "./model";

/** 小票逻辑宽度（约等于 80mm 热敏纸 576 点） */
export const RECEIPT_W = 576;
/** 导出倍率：2 倍后宽 1152px，对应 80mm 约 366dpi */
const SCALE = 2;
const PAD = 36;

const INK = "#141414";
const MUTED = "#4d4d4d";
/** Carbon 字体：拉丁字符用 IBM Plex Sans，中文用随应用打包的 IBM Plex Sans SC */
const FONT =
  '"IBM Plex Sans", "IBM Plex Sans SC", "Helvetica Neue", Arial, "PingFang SC", "Microsoft YaHei", sans-serif';

/** 按字符宽度折行（中文逐字折，英文尽量按词，超长词再按字符折） */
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

/**
 * 按当前数据绘制整张小票，返回需要的逻辑高度。
 * 票面只有：抬头（可编辑）→ 商品明细 → 商品数量 + 金额。
 * record=false 时只测量高度、不真正落笔。
 */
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
  const kv = (label: string, value: string, size = 22, weight = 400, lh = 36) => {
    y += lh;
    font(size, weight);
    put(label, left, "left");
    put(value, right, "right");
  };

  ctx.fillStyle = INK;
  ctx.textBaseline = "alphabetic";

  // ---- 抬头（可在开单页编辑；留空则不打印） ----
  const title = d.storeName.trim();
  if (title) {
    font(42, 700);
    for (const line of wrapLines(ctx, title, span)) {
      y += 56;
      put(line, cx, "center");
    }
  }

  dash(title ? 16 : 0, 18);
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

  // ---- 合计：只有件数和金额 ----
  dash(12, 22);
  kv("商品数量", `${trimQty(t.count)} 件`, 22, 400, 36);
  y += 4;
  kv("金额", yuan(t.total), 34, 700, 54);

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

/** 生成单页 PDF：页面宽 80mm，高度随小票内容等比变化；pngDataUrl 可复用已经编码好的 PNG，避免重复编码 */
export async function buildReceiptPdf(canvas: HTMLCanvasElement, pngDataUrl?: string): Promise<Uint8Array> {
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
  pdf.addImage(pngDataUrl ?? canvas.toDataURL("image/png"), "PNG", 0, 0, pageW, pageH, undefined, "FAST");
  const buf = pdf.output("arraybuffer");
  return new Uint8Array(buf);
}
