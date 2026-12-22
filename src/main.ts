import "./style.css";
import { exit, getVersion, onBackButtonPress } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { platform } from "@tauri-apps/plugin-os";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  calcTotals,
  formatDateTime,
  freshOrder,
  loadData,
  money,
  parseNum,
  PAY_LABEL,
  round2,
  saveData,
  stampForFile,
  toLocalInput,
  trimQty,
  uid,
  yuan,
  type Item,
  type PayMethod,
  type ReceiptData,
} from "./model";
import { buildReceiptPdf, canvasToPngBytes, renderReceipt } from "./receipt";
import { saveReceiptFile } from "./export";

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`找不到元素 ${sel}`);
  return el;
};

const els = {
  topMeta: $<HTMLParagraphElement>("#topMeta"),
  btnNew: $<HTMLButtonElement>("#btnNew"),
  tabEdit: $<HTMLButtonElement>("#tabEdit"),
  tabPreview: $<HTMLButtonElement>("#tabPreview"),
  paneEdit: $<HTMLElement>("#paneEdit"),
  panePreview: $<HTMLElement>("#panePreview"),
  itemList: $<HTMLUListElement>("#itemList"),
  itemCount: $<HTMLSpanElement>("#itemCount"),
  itemEmpty: $<HTMLDivElement>("#itemEmpty"),
  btnAdd: $<HTMLButtonElement>("#btnAdd"),
  btnAddEmpty: $<HTMLButtonElement>("#btnAddEmpty"),
  fDiscount: $<HTMLInputElement>("#fDiscount"),
  fCash: $<HTMLInputElement>("#fCash"),
  fShowBarcode: $<HTMLInputElement>("#fShowBarcode"),
  payChips: $<HTMLDivElement>("#payChips"),
  cashFields: $<HTMLDivElement>("#cashFields"),
  sumOther: $<HTMLDListElement>("#sumOther"),
  sumSubtotal: $<HTMLElement>("#sumSubtotal"),
  sumDiscount: $<HTMLElement>("#sumDiscount"),
  sumDue: $<HTMLElement>("#sumDue"),
  sumChange: $<HTMLElement>("#sumChange"),
  shortRow: $<HTMLDivElement>("#shortRow"),
  sumShort: $<HTMLElement>("#sumShort"),
  sumSubtotal2: $<HTMLElement>("#sumSubtotal2"),
  sumDiscount2: $<HTMLElement>("#sumDiscount2"),
  sumDue2: $<HTMLElement>("#sumDue2"),
  btnInfoToggle: $<HTMLButtonElement>("#btnInfoToggle"),
  infoBody: $<HTMLDivElement>("#infoBody"),
  receiptCanvas: $<HTMLCanvasElement>("#receiptCanvas"),
  pngBtns: Array.from(document.querySelectorAll<HTMLButtonElement>(".js-png")),
  pdfBtns: Array.from(document.querySelectorAll<HTMLButtonElement>(".js-pdf")),
  barTotal: $<HTMLElement>("#barTotal"),
  barSub: $<HTMLSpanElement>("#barSub"),
  btnReview: $<HTMLButtonElement>("#btnReview"),
  barReview: $<HTMLDivElement>("#barReview"),
  barExport: $<HTMLDivElement>("#barExport"),
  sheetBackdrop: $<HTMLDivElement>("#sheetBackdrop"),
  itemSheet: $<HTMLElement>("#itemSheet"),
  sheetTitle: $<HTMLHeadingElement>("#sheetTitle"),
  sheetCancel: $<HTMLButtonElement>("#sheetCancel"),
  itemForm: $<HTMLFormElement>("#itemForm"),
  fName: $<HTMLInputElement>("#fName"),
  fPrice: $<HTMLInputElement>("#fPrice"),
  fQty: $<HTMLInputElement>("#fQty"),
  qtyMinus: $<HTMLButtonElement>("#qtyMinus"),
  qtyPlus: $<HTMLButtonElement>("#qtyPlus"),
  formError: $<HTMLParagraphElement>("#formError"),
  sheetSubtotal: $<HTMLElement>("#sheetSubtotal"),
  btnDelete: $<HTMLButtonElement>("#btnDelete"),
  btnSaveItem: $<HTMLButtonElement>("#btnSaveItem"),
  toast: $<HTMLDivElement>("#toast"),
  btnSettings: $<HTMLButtonElement>("#btnSettings"),
  settingsBackdrop: $<HTMLDivElement>("#settingsBackdrop"),
  settingsSheet: $<HTMLElement>("#settingsSheet"),
  settingsDone: $<HTMLButtonElement>("#settingsDone"),
  appVersion: $<HTMLParagraphElement>("#appVersion"),
  btnCheckUpdate: $<HTMLButtonElement>("#btnCheckUpdate"),
  updateBox: $<HTMLDivElement>("#updateBox"),
  updateStatus: $<HTMLParagraphElement>("#updateStatus"),
  updateNotes: $<HTMLParagraphElement>("#updateNotes"),
  updateProgress: $<HTMLDivElement>("#updateProgress"),
  updateBar: $<HTMLSpanElement>("#updateBar"),
  btnInstallUpdate: $<HTMLButtonElement>("#btnInstallUpdate"),
};

const TABLET_QUERY = window.matchMedia("(min-width: 960px)");

let data: ReceiptData = loadData();
let activeTab: "edit" | "preview" = "edit";
let editingId: string | null = null;
let discountText = data.discount > 0 ? money(data.discount) : "";
let cashTouched = data.cashReceived !== null;
let cashText = data.cashReceived !== null ? money(data.cashReceived) : "";
let busy = false;
let toastTimer = 0;

const TEXT_FIELDS = [
  "storeName",
  "branch",
  "address",
  "phone",
  "cashier",
  "orderNo",
  "datetime",
  "note",
  "footer",
] as const;

/* ---------- 小工具 ---------- */

function showToast(msg: string, ms = 2600): void {
  window.clearTimeout(toastTimer);
  els.toast.textContent = msg;
  els.toast.hidden = false;
  toastTimer = window.setTimeout(() => {
    els.toast.hidden = true;
  }, ms);
}

function sanitizeFileName(v: string): string {
  return v.trim().replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 48);
}

function shortPath(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? `…${parts.slice(-2).join("/")}` : p;
}

/* ---------- 渲染 ---------- */

function renderItems(t: ReturnType<typeof calcTotals>): void {
  els.itemList.textContent = "";
  els.itemCount.textContent = `${trimQty(t.count)} 件`;
  els.itemEmpty.hidden = data.items.length > 0;

  const frag = document.createDocumentFragment();
  for (const it of data.items) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "item-row";
    btn.dataset.id = it.id;
    btn.setAttribute("aria-label", `编辑商品 ${it.name}，小计 ${yuan(it.qty * it.price)}`);

    const main = document.createElement("span");
    main.className = "item-main";
    const name = document.createElement("span");
    name.className = "item-name";
    name.textContent = it.name;
    const sub = document.createElement("span");
    sub.className = "item-sub";
    sub.textContent = `${yuan(it.price)} × ${trimQty(it.qty)}`;
    main.append(name, sub);

    const amt = document.createElement("span");
    amt.className = "item-amt";
    amt.textContent = yuan(it.qty * it.price);

    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("class", "item-edit");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4");
    icon.append(path);

    btn.append(main, amt, icon);
    li.append(btn);
    frag.append(li);
  }
  els.itemList.append(frag);
}

function renderPreview(): void {
  const rendered = renderReceipt(data);
  els.receiptCanvas.width = rendered.canvas.width;
  els.receiptCanvas.height = rendered.canvas.height;
  const ctx = els.receiptCanvas.getContext("2d");
  if (ctx) ctx.drawImage(rendered.canvas, 0, 0);
}

function previewVisible(): boolean {
  return TABLET_QUERY.matches || activeTab === "preview";
}

function render(): void {
  const t = calcTotals(data);
  const cash = data.payMethod === "cash";

  els.topMeta.textContent = `${data.orderNo || "未填单号"} · ${formatDateTime(data.datetime)}`;
  renderItems(t);

  // 优惠
  if (document.activeElement !== els.fDiscount) {
    els.fDiscount.value = discountText;
  }

  // 支付方式
  const radios = els.payChips.querySelectorAll<HTMLInputElement>('input[name="pay"]');
  radios.forEach((r) => {
    r.checked = r.value === data.payMethod;
  });
  els.cashFields.hidden = !cash;
  els.sumOther.hidden = cash;

  // 实收现金：未手动改过时跟随应收
  if (!cashTouched) {
    cashText = money(t.due);
    data.cashReceived = null;
  }
  if (document.activeElement !== els.fCash) {
    els.fCash.value = cash ? cashText : "";
  }

  els.sumSubtotal.textContent = yuan(t.subtotal);
  els.sumDiscount.textContent = t.discount > 0 ? `-${yuan(t.discount)}` : "-¥0.00";
  els.sumDue.textContent = yuan(t.due);
  els.sumChange.textContent = yuan(t.change);
  els.shortRow.hidden = t.short <= 0;
  els.sumShort.textContent = `还差 ${yuan(t.short)}`;
  els.sumSubtotal2.textContent = yuan(t.subtotal);
  els.sumDiscount2.textContent = t.discount > 0 ? `-${yuan(t.discount)}` : "-¥0.00";
  els.sumDue2.textContent = yuan(t.due);

  els.barTotal.textContent = yuan(t.due);
  els.barSub.textContent = `共 ${trimQty(t.count)} 件 · ${PAY_LABEL[data.payMethod]}`;

  if (previewVisible()) renderPreview();
  saveData(data);
}

/* ---------- 标签页、面板与 Android 返回键 ---------- */

type SheetKind = "none" | "item" | "settings";

interface NavState {
  __receiptNav: true;
  tab: "edit" | "preview";
  sheet: SheetKind;
}

const NAV_BASE: NavState = { __receiptNav: true, tab: "edit", sheet: "none" };
const LAST_TAB_KEY = "receipt-sim:last-tab";

// 本地导航栈与浏览器 history 一一对应：底层是开单首页，
// 打开小票预览 / 商品面板 / 设置面板时各压入一条记录。
// Android 的返回键（三键导航的三角键或全面屏手势）会让 WebView 执行 history.back()，
// 这里按「设置面板 → 商品面板 → 小票预览 → 退出应用」逐级返回。
const navStack: NavState[] = [NAV_BASE];
let navState: NavState = NAV_BASE;

function readNav(): NavState {
  const s = history.state as Partial<NavState> | null;
  if (
    s &&
    s.__receiptNav === true &&
    (s.tab === "edit" || s.tab === "preview") &&
    (s.sheet === "none" || s.sheet === "item" || s.sheet === "settings")
  ) {
    return { __receiptNav: true, tab: s.tab, sheet: s.sheet };
  }
  return NAV_BASE;
}

function sameNav(a: NavState, b: NavState): boolean {
  return a.tab === b.tab && a.sheet === b.sheet;
}

function applyNav(next: NavState): void {
  const prev = navState;
  navState = next;
  activeTab = next.tab;

  const sheetChanged = prev.sheet !== next.sheet;
  const tabChanged = prev.tab !== next.tab;
  const anySheet = next.sheet !== "none";

  // 面板显隐
  if (next.sheet !== "item") {
    els.itemSheet.hidden = true;
    if (prev.sheet === "item") {
      els.sheetBackdrop.hidden = true;
      editingId = null;
    }
  }
  if (next.sheet !== "settings") {
    els.settingsSheet.hidden = true;
    if (prev.sheet === "settings") els.settingsBackdrop.hidden = true;
  }
  if (next.sheet === "item" && sheetChanged) {
    els.sheetBackdrop.hidden = false;
    els.itemSheet.hidden = false;
    window.setTimeout(() => {
      if (navState.sheet === "item") els.fName.focus();
    }, 60);
  }
  if (next.sheet === "settings" && sheetChanged) {
    els.settingsBackdrop.hidden = false;
    els.settingsSheet.hidden = false;
    void refreshVersionLabel();
    // 每次打开自动检查一次；已有待安装更新或正在下载时不打断
    if (isTauri() && !pendingUpdate && !updateChecking && !updateInstalling) {
      void handleCheckUpdate();
    }
  }
  document.body.style.overflow = anySheet ? "hidden" : "";
  if (next.sheet === "none" && prev.sheet !== "none") {
    (document.activeElement as HTMLElement | null)?.blur();
  }

  // 标签页与底部操作栏
  const preview = next.tab === "preview";
  els.tabEdit.setAttribute("aria-selected", String(!preview));
  els.tabPreview.setAttribute("aria-selected", String(preview));
  els.paneEdit.hidden = preview;
  els.panePreview.hidden = !preview;
  els.barReview.hidden = preview;
  els.barExport.hidden = !preview;
  if (preview) renderPreview();
  if (tabChanged && !anySheet) window.scrollTo({ top: 0 });
  if (tabChanged) {
    // 记住停留的页面：应用在后台被系统回收后，从多任务切回来仍回到这一页
    try {
      localStorage.setItem(LAST_TAB_KEY, next.tab);
    } catch {
      /* 存储不可用时忽略 */
    }
  }
}

/** 进入下一层界面（小票预览 / 商品面板 / 设置面板） */
function goNav(next: { tab: "edit" | "preview"; sheet?: SheetKind }): void {
  const target: NavState = { __receiptNav: true, tab: next.tab, sheet: next.sheet ?? "none" };
  if (sameNav(target, navState)) return;
  navStack.push(target);
  history.pushState(target, "");
  applyNav(target);
}

/** 界面上的「取消 / 完成 / 返回」都走 history.back()，界面与 history 栈保持一致 */
function navBack(): void {
  if (navStack.length <= 1) return;
  navStack.pop();
  const prev = navStack[navStack.length - 1];
  applyNav(prev);
  history.back();
}

// 系统返回键 / 浏览器后退：把本地栈对齐到 history.state 再应用
window.addEventListener("popstate", () => {
  const actual = readNav();
  const top = navStack[navStack.length - 1];
  if (!sameNav(actual, top)) {
    let i = navStack.length - 1;
    while (i > 0 && !sameNav(navStack[i], actual)) i--;
    if (sameNav(navStack[i], actual)) navStack.length = i + 1;
    else navStack.splice(0, navStack.length, actual);
  }
  applyNav(actual);
});

function selectTab(tab: "edit" | "preview"): void {
  if (navState.sheet !== "none") {
    navBack();
    return;
  }
  if (navState.tab === tab) return;
  if (tab === "edit") navBack(); // 小票预览是从开单页进入的，回开单 = 后退一层
  else goNav({ tab: "preview", sheet: "none" });
}

els.tabEdit.addEventListener("click", () => selectTab("edit"));
els.tabPreview.addEventListener("click", () => selectTab("preview"));
els.btnReview.addEventListener("click", () => goNav({ tab: "preview", sheet: "none" }));

TABLET_QUERY.addEventListener("change", () => {
  applyNav(navState);
  render();
});

/* ---------- 文本字段绑定 ---------- */

for (const key of TEXT_FIELDS) {
  const input = document.querySelector<HTMLInputElement>(`[data-field="${key}"]`);
  if (!input) continue;
  input.value = data[key];
  input.addEventListener("input", () => {
    data[key] = input.value;
    render();
  });
}

els.fDiscount.addEventListener("input", () => {
  discountText = els.fDiscount.value;
  data.discount = Math.max(0, parseNum(discountText));
  render();
});

els.fDiscount.addEventListener("blur", () => {
  if (discountText.trim() !== "") {
    discountText = money(parseNum(discountText));
  }
  render();
});

els.fCash.addEventListener("input", () => {
  cashTouched = true;
  cashText = els.fCash.value;
  data.cashReceived = Math.max(0, parseNum(cashText));
  render();
});

els.fCash.addEventListener("blur", () => {
  if (cashText.trim() !== "") cashText = money(parseNum(cashText));
  render();
});

els.payChips.addEventListener("change", (ev) => {
  const target = ev.target as HTMLInputElement;
  if (target.name !== "pay") return;
  data.payMethod = target.value as PayMethod;
  render();
});

els.fShowBarcode.checked = data.showBarcode !== false;
els.fShowBarcode.addEventListener("change", () => {
  data.showBarcode = els.fShowBarcode.checked;
  render();
});

els.btnInfoToggle.addEventListener("click", () => {
  const open = els.infoBody.hidden;
  els.infoBody.hidden = !open;
  els.btnInfoToggle.textContent = open ? "收起" : "展开";
  els.btnInfoToggle.setAttribute("aria-expanded", String(open));
});

/* ---------- 新建一单 ---------- */

els.btnNew.addEventListener("click", () => {
  data = freshOrder(data);
  discountText = "";
  cashTouched = false;
  cashText = "";
  for (const key of TEXT_FIELDS) {
    const input = document.querySelector<HTMLInputElement>(`[data-field="${key}"]`);
    if (input) input.value = data[key];
  }
  if (navState.sheet !== "none") navBack();
  if (navState.tab === "preview") navBack();
  render();
  showToast(`已新建一单，单号 ${data.orderNo}`);
});

/* ---------- 商品编辑面板 ---------- */

function sheetSubtotalUpdate(): void {
  const price = parseNum(els.fPrice.value);
  const qty = parseNum(els.fQty.value);
  els.sheetSubtotal.textContent = yuan(round2(price * qty));
  // 用户一开始修改，就收起上一次的校验提示
  els.formError.hidden = true;
}

function showFormError(msg: string, focus?: HTMLElement): void {
  els.formError.textContent = msg;
  els.formError.hidden = false;
  focus?.focus();
}

function openSheet(item?: Item): void {
  editingId = item?.id ?? null;
  els.sheetTitle.textContent = item ? "编辑商品" : "添加商品";
  els.fName.value = item?.name ?? "";
  els.fPrice.value = item ? money(item.price) : "";
  els.fQty.value = item ? trimQty(item.qty) : "1";
  els.btnDelete.hidden = !item;
  els.formError.hidden = true;
  sheetSubtotalUpdate();

  goNav({ tab: "edit", sheet: "item" });
}

/** 关闭商品面板（走后退，和系统返回键同一条路径） */
function closeSheet(): void {
  if (navState.sheet === "item") navBack();
}

els.btnAdd.addEventListener("click", () => openSheet());
els.btnAddEmpty.addEventListener("click", () => openSheet());
els.sheetCancel.addEventListener("click", closeSheet);
els.sheetBackdrop.addEventListener("click", closeSheet);

els.fName.addEventListener("input", sheetSubtotalUpdate);
els.fPrice.addEventListener("input", sheetSubtotalUpdate);
els.fQty.addEventListener("input", sheetSubtotalUpdate);

els.qtyMinus.addEventListener("click", () => {
  const cur = parseNum(els.fQty.value);
  els.fQty.value = trimQty(Math.max(1, round2(cur - 1)));
  sheetSubtotalUpdate();
});

els.qtyPlus.addEventListener("click", () => {
  const cur = parseNum(els.fQty.value);
  els.fQty.value = trimQty(Math.max(1, round2(cur + 1)));
  sheetSubtotalUpdate();
});

els.itemList.addEventListener("click", (ev) => {
  const row = (ev.target as HTMLElement).closest<HTMLButtonElement>(".item-row");
  if (!row?.dataset.id) return;
  const item = data.items.find((it) => it.id === row.dataset.id);
  if (item) openSheet(item);
});

function saveItem(): void {
  const name = els.fName.value.trim();
  const price = round2(Math.max(0, parseNum(els.fPrice.value)));
  const qty = Math.round(parseNum(els.fQty.value) * 1000) / 1000;

  if (!name) return showFormError("请填写商品名称", els.fName);
  if (!Number.isFinite(price) || price <= 0) return showFormError("单价要大于 0 元", els.fPrice);
  if (!Number.isFinite(qty) || qty <= 0) return showFormError("数量要大于 0", els.fQty);

  if (editingId) {
    const idx = data.items.findIndex((it) => it.id === editingId);
    if (idx >= 0) data.items[idx] = { ...data.items[idx], name, price, qty };
    closeSheet();
    render();
    showToast(`已更新「${name}」`);
  } else {
    data.items.push({ id: uid(), name, price, qty });
    closeSheet();
    render();
    showToast(`已添加「${name}」`);
  }
}

els.btnSaveItem.addEventListener("click", saveItem);
els.itemForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  saveItem();
});
els.itemForm.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter") return;
  const target = ev.target as HTMLElement;
  if (target.tagName !== "INPUT") return;
  ev.preventDefault();
  saveItem();
});

els.btnDelete.addEventListener("click", () => {
  if (!editingId) return;
  const target = data.items.find((it) => it.id === editingId);
  data.items = data.items.filter((it) => it.id !== editingId);
  closeSheet();
  render();
  showToast(target ? `已删除「${target.name}」` : "已删除商品");
});

document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  if (!els.itemSheet.hidden) {
    ev.preventDefault();
    closeSheet();
  } else if (!els.settingsSheet.hidden) {
    ev.preventDefault();
    closeSettings();
  }
});

/* ---------- 导出图片 / PDF ---------- */

function setBusy(next: boolean): void {
  busy = next;
  for (const btn of [...els.pngBtns, ...els.pdfBtns]) {
    btn.disabled = next;
    btn.style.opacity = next ? "0.6" : "";
  }
}

async function exportReceipt(kind: "png" | "pdf"): Promise<void> {
  if (busy) return;
  if (data.items.length === 0) {
    showToast("还没有商品，先添加商品再导出");
    return;
  }
  setBusy(true);
  try {
    const rendered = renderReceipt(data);
    const bytes = kind === "png" ? await canvasToPngBytes(rendered.canvas) : await buildReceiptPdf(rendered.canvas);
    const fileBase = sanitizeFileName(data.orderNo) || "receipt";
    const fileName = `小票_${fileBase}_${stampForFile(data.datetime)}.${kind}`;
    const res = await saveReceiptFile(fileName, bytes, kind);
    if (!res) return; // 用户取消保存
    if (res.kind === "browser") {
      showToast(`已开始下载 ${fileName}`, 3200);
    } else if (res.kind === "dialog") {
      showToast(`已保存到 ${shortPath(res.path)}`, 3200);
    } else {
      showToast(`已保存到 下载/${res.path}`, 3600);
    }
  } catch (err) {
    console.error(err);
    const msg = err instanceof Error ? err.message : String(err);
    showToast(`导出失败：${msg}`, 4000);
  } finally {
    setBusy(false);
  }
}

for (const btn of els.pngBtns) btn.addEventListener("click", () => void exportReceipt("png"));
for (const btn of els.pdfBtns) btn.addEventListener("click", () => void exportReceipt("pdf"));

/* ---------- 设置与更新 ---------- */

/**
 * Android 的更新检查走 GitHub API：api.github.com 在直连 github.com 不稳定的网络下通常仍可访问，
 * 且 Release 资源自带 sha256 摘要与下载地址。同一个 Release 里也附带 latest.json，
 * 供桌面端 tauri-plugin-updater 与静态镜像使用。
 */
const UPDATE_API_URL = "https://api.github.com/repos/90265boi-boop/receipt-app/releases/latest";

interface GithubReleaseAsset {
  name: string;
  size?: number;
  digest?: string | null;
  url: string;
}

interface GithubRelease {
  tag_name?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GithubReleaseAsset[];
}

interface AndroidUpdateInfo {
  version: string;
  notes?: string;
  pub_date?: string;
  apk_url: string;
  sha256: string;
  size?: number;
}

interface ReceiptAndroidBridge {
  installApk(path: string): boolean;
}

let pendingUpdate: Update | null = null;
let pendingAndroid: AndroidUpdateInfo | null = null;
let currentVersion = "";
let updateChecking = false;
let updateInstalling = false;
let currentPlatform = "";

function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "未知错误");
  return raw.length > 120 ? `${raw.slice(0, 117)}…` : raw;
}

async function detectPlatform(): Promise<string> {
  if (currentPlatform) return currentPlatform;
  try {
    currentPlatform = (await platform()) || "";
  } catch {
    currentPlatform = "";
  }
  return currentPlatform;
}

async function refreshVersionLabel(): Promise<void> {
  if (!isTauri()) {
    els.appVersion.textContent = "开发预览";
    return;
  }
  try {
    currentVersion = await getVersion();
    els.appVersion.textContent = `v${currentVersion}`;
  } catch {
    els.appVersion.textContent = "未知";
  }
}

/** 比较两个语义化版本号：a > b 返回 1，a < b 返回 -1，相同返回 0 */
function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.replace(/^v/i, "").split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function setUpdateStatus(text: string, kind: "" | "ok" | "err" = ""): void {
  els.updateBox.hidden = false;
  els.updateStatus.textContent = text;
  els.updateStatus.dataset.kind = kind;
}

function setInstallBusy(busy: boolean): void {
  els.btnInstallUpdate.disabled = busy;
  els.btnCheckUpdate.disabled = busy || updateChecking;
}

function resetUpdateBox(): void {
  els.updateBox.hidden = true;
  els.updateNotes.hidden = true;
  els.updateNotes.textContent = "";
  els.updateProgress.hidden = true;
  els.updateBar.style.width = "0%";
  els.btnInstallUpdate.hidden = true;
  els.btnInstallUpdate.disabled = false;
  els.btnInstallUpdate.textContent = "下载并安装";
  els.btnCheckUpdate.disabled = false;
  els.btnCheckUpdate.textContent = "检查更新";
  updateChecking = false;
  updateInstalling = false;
  pendingAndroid = null;
}

/** Android：读取 GitHub 最新 Release，与当前版本比较 */
async function checkAndroidUpdate(): Promise<void> {
  await refreshVersionLabel();
  let raw: string;
  try {
    raw = await invoke<string>("fetch_text", { url: UPDATE_API_URL });
  } catch (err) {
    const msg = errorText(err);
    if (msg.includes("404")) {
      setUpdateStatus("还没有可用的发布版本", "ok");
      return;
    }
    throw err;
  }

  const release = JSON.parse(raw) as GithubRelease;
  const version = (release.tag_name ?? "").replace(/^v/i, "");
  const assets = release.assets ?? [];
  const apk =
    assets.find((a) => a.name.endsWith(".apk") && a.name.includes("universal")) ??
    assets.find((a) => a.name.endsWith(".apk"));
  if (!version || !apk) throw new Error("发布页里没有找到 APK 安装包");
  const digest = (apk.digest ?? "").replace(/^sha256:/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error("发布资源缺少 SHA-256 校验值");

  const current = currentVersion || (await getVersion());
  if (compareVersions(version, current) > 0) {
    pendingAndroid = { version, notes: release.body ?? "", apk_url: apk.url, sha256: digest, size: apk.size };
    setUpdateStatus(`发现新版本 v${version}`);
    const notes = (release.body ?? "").trim();
    if (notes) {
      els.updateNotes.textContent = notes;
      els.updateNotes.hidden = false;
    }
    els.btnInstallUpdate.hidden = false;
  } else {
    setUpdateStatus("已是最新版本", "ok");
  }
}

async function handleCheckUpdate(): Promise<void> {
  if (updateChecking || updateInstalling) return;
  if (!isTauri()) {
    setUpdateStatus("浏览器预览中不支持应用内更新，请在安装的 App 里检查", "err");
    return;
  }
  updateChecking = true;
  pendingUpdate = null;
  pendingAndroid = null;
  els.btnCheckUpdate.disabled = true;
  els.btnCheckUpdate.textContent = "检查中…";
  els.btnInstallUpdate.hidden = true;
  els.updateNotes.hidden = true;
  els.updateProgress.hidden = true;
  setUpdateStatus("正在检查更新…");

  try {
    const plat = await detectPlatform();
    if (plat === "android") {
      // Android 用自带的更新通道：GitHub Release 清单 + 应用内下载 + 系统安装器
      await checkAndroidUpdate();
      return;
    }
    // 桌面端走官方 tauri-plugin-updater
    const update = await check({ timeout: 20000 });
    if (update) {
      pendingUpdate = update;
      setUpdateStatus(`发现新版本 v${update.version}`);
      const notes = (update.body ?? "").trim();
      if (notes) {
        els.updateNotes.textContent = notes;
        els.updateNotes.hidden = false;
      }
      els.btnInstallUpdate.hidden = false;
    } else {
      setUpdateStatus("已是最新版本", "ok");
    }
  } catch (err) {
    console.error(err);
    setUpdateStatus(`检查更新失败：${errorText(err)}`, "err");
  } finally {
    updateChecking = false;
    els.btnCheckUpdate.disabled = false;
    els.btnCheckUpdate.textContent = "检查更新";
  }
}

/** Android：下载带进度与 SHA-256 校验的 APK，再调起系统安装界面 */
async function installAndroidUpdate(info: AndroidUpdateInfo): Promise<void> {
  updateInstalling = true;
  setInstallBusy(true);
  els.btnInstallUpdate.textContent = "准备下载…";
  els.updateProgress.hidden = false;
  els.updateProgress.setAttribute("aria-valuenow", "0");
  els.updateBar.style.width = "0%";

  let total = info.size ?? 0;
  let unlisten: (() => void) | null = null;

  try {
    unlisten = await listen<{ downloaded: number; total: number }>("update-progress", (ev) => {
      const { downloaded, total: reported } = ev.payload;
      if (reported > 0) total = reported;
      const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
      els.updateBar.style.width = `${pct}%`;
      els.updateProgress.setAttribute("aria-valuenow", String(pct));
      els.btnInstallUpdate.textContent = total > 0 ? `正在下载 ${pct}%` : "正在下载…";
    });

    const fileName = `ReceiptSim_${info.version.replace(/[^\w.-]/g, "_")}.apk`;
    const path = await invoke<string>("download_apk", {
      url: info.apk_url,
      fileName,
      expectedSha256: info.sha256,
    });
    els.updateBar.style.width = "100%";
    els.updateProgress.setAttribute("aria-valuenow", "100");
    els.btnInstallUpdate.textContent = "正在调起安装…";

    const bridge = (window as unknown as { ReceiptAndroid?: ReceiptAndroidBridge }).ReceiptAndroid;
    const launched = bridge && typeof bridge.installApk === "function" ? bridge.installApk(path) : false;
    if (!launched) throw new Error("无法调起系统安装界面");

    pendingAndroid = null;
    updateInstalling = false;
    els.updateProgress.hidden = true;
    els.btnInstallUpdate.hidden = true;
    els.btnCheckUpdate.disabled = false;
    setUpdateStatus("安装包已下载并通过校验，请在系统安装界面点「继续安装」→「安装」完成更新", "ok");
  } catch (err) {
    console.error(err);
    updateInstalling = false;
    pendingAndroid = null;
    els.updateProgress.hidden = true;
    els.btnInstallUpdate.textContent = "重新检查更新";
    els.btnInstallUpdate.hidden = false;
    setInstallBusy(false);
    setUpdateStatus(`更新失败：${errorText(err)}`, "err");
  } finally {
    unlisten?.();
  }
}

async function handleInstallUpdate(): Promise<void> {
  if (updateInstalling) return;
  if (pendingAndroid) {
    await installAndroidUpdate(pendingAndroid);
    return;
  }
  const update = pendingUpdate;
  if (!update) {
    // 没有待安装的更新（例如失败后按钮变成「重新检查更新」）→ 重新检查
    void handleCheckUpdate();
    return;
  }
  updateInstalling = true;
  setInstallBusy(true);
  els.btnInstallUpdate.textContent = "准备下载…";
  els.updateProgress.hidden = false;
  els.updateProgress.setAttribute("aria-valuenow", "0");
  els.updateBar.style.width = "0%";

  let total = 0;
  let done = 0;
  let lastPaint = 0;

  try {
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? 0;
      } else if (event.event === "Progress") {
        done += event.data.chunkLength;
        const now = Date.now();
        const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
        if (now - lastPaint > 80 || pct >= 100) {
          lastPaint = now;
          els.updateBar.style.width = `${pct}%`;
          els.updateProgress.setAttribute("aria-valuenow", String(pct));
          els.btnInstallUpdate.textContent = total > 0 ? `正在下载 ${pct}%` : "正在下载…";
        }
      } else if (event.event === "Finished") {
        els.updateBar.style.width = "100%";
        els.btnInstallUpdate.textContent = "正在安装…";
      }
    });

    const plat = await detectPlatform();
    if (plat === "android" || plat === "ios") {
      // 移动端会调起系统安装器，用户确认后由系统替换应用
      updateInstalling = false;
      pendingUpdate = null;
      els.updateProgress.hidden = true;
      els.btnInstallUpdate.hidden = true;
      els.btnCheckUpdate.disabled = false;
      setUpdateStatus("安装包已下载，请在系统安装界面点「继续安装」→「安装」完成更新", "ok");
    } else {
      setUpdateStatus("更新已安装，正在重启…", "ok");
      await relaunch();
    }
  } catch (err) {
    console.error(err);
    updateInstalling = false;
    pendingUpdate = null;
    els.updateProgress.hidden = true;
    els.btnInstallUpdate.textContent = "重新检查更新";
    els.btnInstallUpdate.hidden = false;
    setInstallBusy(false);
    setUpdateStatus(`更新失败：${errorText(err)}`, "err");
  }
}

function openSettings(): void {
  // 从当前标签页（开单或小票预览）上再叠一层设置面板；返回键先关面板、再回上一页
  goNav({ tab: navState.tab, sheet: "settings" });
}

function closeSettings(): void {
  if (navState.sheet === "settings") navBack();
}

els.btnSettings.addEventListener("click", openSettings);
els.settingsDone.addEventListener("click", closeSettings);
els.settingsBackdrop.addEventListener("click", closeSettings);
els.btnCheckUpdate.addEventListener("click", () => void handleCheckUpdate());
els.btnInstallUpdate.addEventListener("click", () => void handleInstallUpdate());

/* ---------- Android 三键 / 手势返回键 ---------- */

// 接管系统返回键（Tauri 官方 onBackButtonPress），不再依赖 WebView 的 canGoBack 判断：
// - 设置面板打开 → 关闭设置，回到打开前的页面
// - 商品面板打开 → 关闭商品面板
// - 在小票预览 → 回到开单
// - 已在开单首页 → 与系统一致：退出应用（结束任务回到桌面，数据已实时保存）
function handleAndroidBack(): void {
  if (navState.sheet !== "none" || navState.tab !== "edit") {
    navBack();
    return;
  }
  void exit(0).catch((err) => {
    console.warn("退出应用失败", err);
  });
}

async function setupAndroidBackHandler(): Promise<void> {
  if (!isTauri()) return;
  const plat = await detectPlatform();
  if (plat !== "android") return;
  try {
    await onBackButtonPress(() => handleAndroidBack());
  } catch (err) {
    console.warn("注册 Android 返回键监听失败，退回 WebView 默认返回行为", err);
  }
}

/* ---------- 软键盘避让 ---------- */

// Android 全面屏（edge-to-edge）下键盘弹出不会压缩布局视口，
// 这里用 VisualViewport 算出键盘高度写入 --kb，供底部面板抬高使用。
function syncKeyboardInset(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const kb = Math.max(0, Math.round(window.innerHeight - vv.height));
  document.documentElement.style.setProperty("--kb", `${kb}px`);
}

if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", syncKeyboardInset);
  window.visualViewport.addEventListener("scroll", syncKeyboardInset);
}
window.addEventListener("resize", syncKeyboardInset);

/* ---------- 启动 ---------- */

// 每次打开时，如当天日期已变则只刷新时间，不覆盖用户填写的内容
if (!data.datetime) data.datetime = toLocalInput(new Date());

history.replaceState(NAV_BASE, "");
applyNav(NAV_BASE);
syncKeyboardInset();
resetUpdateBox();
void refreshVersionLabel();
void setupAndroidBackHandler();
render();

// 回到上次停留的页面（例如在「小票预览」时按了主页键，系统回收进程后再从多任务切回来）
try {
  if (localStorage.getItem(LAST_TAB_KEY) === "preview") {
    goNav({ tab: "preview", sheet: "none" });
  }
} catch {
  /* 存储不可用时忽略 */
}
