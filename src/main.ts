import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-sans-sc/chinese-simplified-400.css";
import "@fontsource/ibm-plex-sans-sc/chinese-simplified-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "./carbon-tokens.css";
import "./style.css";
import { exit, getVersion, onBackButtonPress } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { platform } from "@tauri-apps/plugin-os";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  calcTotals,
  formatSavedAt,
  freshOrder,
  loadData,
  loadHistory,
  money,
  parseNum,
  pushHistory,
  round2,
  stampOf,
  trimQty,
  uid,
  yuan,
  type HistoryOrder,
  type Item,
  type ReceiptData,
} from "./model";
import { buildReceiptPdf, canvasToPngBytes, renderReceipt } from "./receipt";
import { saveReceiptFile } from "./export";
import { flushStorage, loadFromDisk, persistCurrent, persistHistory } from "./storage";

const $ = <T extends HTMLElement>(sel: string): T => {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`找不到元素 ${sel}`);
  return el;
};

const els = {
  btnNew: $<HTMLButtonElement>("#btnNew"),
  fStoreName: $<HTMLInputElement>("#fStoreName"),
  tabEdit: $<HTMLButtonElement>("#tabEdit"),
  tabPreview: $<HTMLButtonElement>("#tabPreview"),
  paneEdit: $<HTMLElement>("#paneEdit"),
  panePreview: $<HTMLElement>("#panePreview"),
  itemList: $<HTMLUListElement>("#itemList"),
  itemCount: $<HTMLSpanElement>("#itemCount"),
  itemEmpty: $<HTMLDivElement>("#itemEmpty"),
  btnAdd: $<HTMLButtonElement>("#btnAdd"),
  btnAddEmpty: $<HTMLButtonElement>("#btnAddEmpty"),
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
  btnHistory: $<HTMLButtonElement>("#btnHistory"),
  historyBackdrop: $<HTMLDivElement>("#historyBackdrop"),
  historySheet: $<HTMLElement>("#historySheet"),
  historyListView: $<HTMLDivElement>("#historyListView"),
  historyDetailView: $<HTMLDivElement>("#historyDetailView"),
  historyDone: $<HTMLButtonElement>("#historyDone"),
  historyList: $<HTMLUListElement>("#historyList"),
  historyEmpty: $<HTMLDivElement>("#historyEmpty"),
  historyBack: $<HTMLButtonElement>("#historyBack"),
  historyDetailClose: $<HTMLButtonElement>("#historyDetailClose"),
  historyDetailMeta: $<HTMLParagraphElement>("#historyDetailMeta"),
  historyCanvas: $<HTMLCanvasElement>("#historyCanvas"),
  btnHistoryDelete: $<HTMLButtonElement>("#btnHistoryDelete"),
  btnHistoryPng: $<HTMLButtonElement>("#btnHistoryPng"),
  btnHistoryPdf: $<HTMLButtonElement>("#btnHistoryPdf"),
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
  updateProgressText: $<HTMLParagraphElement>("#updateProgressText"),
  btnInstallUpdate: $<HTMLButtonElement>("#btnInstallUpdate"),
  btnBrowserUpdate: $<HTMLButtonElement>("#btnBrowserUpdate"),
};

const TABLET_QUERY = window.matchMedia("(min-width: 960px)");

let data: ReceiptData = loadData();
let orders: HistoryOrder[] = loadHistory();
let viewingHistoryId: string | null = null;
let activeTab: "edit" | "preview" = "edit";
let editingId: string | null = null;
let busy = false;
let toastTimer = 0;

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

/* ---------- 渲染：当前小票 ---------- */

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

    // 右侧独立的删除按钮：不进入编辑面板，点一下直接删掉这一行
    const del = document.createElement("button");
    del.type = "button";
    del.className = "item-del";
    del.dataset.id = it.id;
    del.setAttribute("aria-label", `删除 ${it.name}`);
    del.title = "删除";
    const trash = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    trash.setAttribute("viewBox", "0 0 24 24");
    trash.setAttribute("aria-hidden", "true");
    const trashPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    trashPath.setAttribute("d", "M4 7h16M9.5 7V5h5v2M6.5 7l.8 12.5h9.4L17.5 7M10 11v5M14 11v5");
    trash.append(trashPath);
    del.append(trash);

    li.append(btn, del);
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
  // 抬头输入框：正在输入时不打断光标，其余时候与数据保持一致
  if (document.activeElement !== els.fStoreName) {
    els.fStoreName.value = data.storeName;
  }
  renderItems(t);
  els.barTotal.textContent = yuan(t.total);
  els.barSub.textContent = `共 ${trimQty(t.count)} 件`;
  if (previewVisible()) renderPreview();
  // 数据持久化到本机：localStorage + 应用数据目录 data/current.json
  persistCurrent(data);
}

/* ---------- 历史订单 ---------- */

function currentHistoryOrder(): HistoryOrder | null {
  return orders.find((h) => h.id === viewingHistoryId) ?? null;
}

function renderHistoryList(): void {
  els.historyList.textContent = "";
  els.historyEmpty.hidden = orders.length > 0;
  const frag = document.createDocumentFragment();
  for (const order of orders) {
    const t = calcTotals(order.data);
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "history-row";
    btn.dataset.id = order.id;
    const title = order.data.storeName.trim() || "未命名抬头";
    btn.setAttribute("aria-label", `查看历史订单 ${title}，金额 ${yuan(t.total)}`);

    const main = document.createElement("span");
    main.className = "history-main";
    const no = document.createElement("span");
    no.className = "history-no";
    no.textContent = title;
    const sub = document.createElement("span");
    sub.className = "history-sub";
    sub.textContent = `${formatSavedAt(order.savedAt)} · ${trimQty(t.count)} 件`;
    main.append(no, sub);

    const amt = document.createElement("span");
    amt.className = "history-amt";
    amt.textContent = yuan(t.total);

    const chev = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    chev.setAttribute("viewBox", "0 0 24 24");
    chev.setAttribute("aria-hidden", "true");
    chev.setAttribute("class", "history-chev");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M9.5 6l6 6-6 6");
    chev.append(path);

    btn.append(main, amt, chev);
    li.append(btn);
    frag.append(li);
  }
  els.historyList.append(frag);
}

function renderHistoryDetail(): void {
  const order = currentHistoryOrder();
  if (!order) return;
  const rendered = renderReceipt(order.data);
  els.historyCanvas.width = rendered.canvas.width;
  els.historyCanvas.height = rendered.canvas.height;
  const ctx = els.historyCanvas.getContext("2d");
  if (ctx) ctx.drawImage(rendered.canvas, 0, 0);
  const t = calcTotals(order.data);
  els.historyDetailMeta.textContent = `${formatSavedAt(order.savedAt)} · ${trimQty(t.count)} 件 · 合计 ${yuan(t.total)}`;
}

/* ---------- 标签页、面板与 Android 返回键 ---------- */

type SheetKind = "none" | "item" | "settings" | "history" | "historyOrder";

interface NavState {
  __receiptNav: true;
  tab: "edit" | "preview";
  sheet: SheetKind;
}

const NAV_BASE: NavState = { __receiptNav: true, tab: "edit", sheet: "none" };
const LAST_TAB_KEY = "receipt-sim:last-tab";

// 本地导航栈与浏览器 history 一一对应：底层是开单首页，
// 打开小票预览 / 商品面板 / 设置面板 / 历史订单时各压入一条记录。
// 每次返回都逐级出栈：设置面板 → 商品面板 → 历史详情 → 历史列表 → 小票预览 → 开单首页。
const navStack: NavState[] = [NAV_BASE];
let navState: NavState = NAV_BASE;

const SHEET_KINDS: SheetKind[] = ["none", "item", "settings", "history", "historyOrder"];

function readNav(): NavState {
  const s = history.state as Partial<NavState> | null;
  if (
    s &&
    s.__receiptNav === true &&
    (s.tab === "edit" || s.tab === "preview") &&
    typeof s.sheet === "string" &&
    (SHEET_KINDS as string[]).includes(s.sheet)
  ) {
    return { __receiptNav: true, tab: s.tab, sheet: s.sheet as SheetKind };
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

  // 商品面板
  if (next.sheet !== "item") {
    els.itemSheet.hidden = true;
    if (prev.sheet === "item") {
      els.sheetBackdrop.hidden = true;
      editingId = null;
    }
  }
  if (next.sheet === "item" && sheetChanged) {
    els.sheetBackdrop.hidden = false;
    els.itemSheet.hidden = false;
    window.setTimeout(() => {
      if (navState.sheet === "item") els.fName.focus();
    }, 60);
  }

  // 设置面板
  if (next.sheet !== "settings") {
    els.settingsSheet.hidden = true;
    if (prev.sheet === "settings") els.settingsBackdrop.hidden = true;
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

  // 历史订单面板（列表 / 详情共用一层遮罩与面板）
  const prevHistory = prev.sheet === "history" || prev.sheet === "historyOrder";
  const nextHistory = next.sheet === "history" || next.sheet === "historyOrder";
  if (!nextHistory) {
    els.historySheet.hidden = true;
    if (prevHistory) els.historyBackdrop.hidden = true;
  } else {
    els.historyBackdrop.hidden = false;
    els.historySheet.hidden = false;
    els.historyListView.hidden = next.sheet !== "history";
    els.historyDetailView.hidden = next.sheet !== "historyOrder";
    if (next.sheet === "history" && prev.sheet !== "history") renderHistoryList();
    if (next.sheet === "historyOrder" && prev.sheet !== "historyOrder") renderHistoryDetail();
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

/** 进入下一层界面（小票预览 / 各类面板） */
function goNav(next: { tab: "edit" | "preview"; sheet?: SheetKind }): void {
  const target: NavState = { __receiptNav: true, tab: next.tab, sheet: next.sheet ?? "none" };
  if (sameNav(target, navState)) return;
  navStack.push(target);
  history.pushState(target, "");
  applyNav(target);
}

/** 一次性退回栈里满足条件的最近一层（用 history.go(-n) 保持栈同步） */
function popTo(predicate: (s: NavState) => boolean): void {
  let idx = navStack.length - 1;
  while (idx > 0 && !predicate(navStack[idx])) idx--;
  if (!predicate(navStack[idx])) return;
  const delta = navStack.length - 1 - idx;
  const target = navStack[idx];
  navStack.length = idx + 1;
  applyNav(target);
  if (delta > 0) history.go(-delta);
}

/** 界面上的「取消 / 完成 / 返回」都走 history.back()，界面与 orders 栈保持一致 */
function navBack(): void {
  if (navStack.length <= 1) return;
  navStack.pop();
  const prev = navStack[navStack.length - 1];
  applyNav(prev);
  history.back();
}

// 浏览器后退 / 桌面端侧键后退：把本地栈对齐到 history.state 再应用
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
  if (tab === navState.tab && navState.sheet === "none") return;
  if (tab === navState.tab) {
    navBack();
    return;
  }
  if (tab === "edit") {
    // 回开单首页：一路退回到栈底
    popTo((s) => s.tab === "edit" && s.sheet === "none");
    return;
  }
  goNav({ tab: "preview", sheet: "none" });
}

els.tabEdit.addEventListener("click", () => selectTab("edit"));
els.tabPreview.addEventListener("click", () => selectTab("preview"));
els.btnReview.addEventListener("click", () => goNav({ tab: "preview", sheet: "none" }));

TABLET_QUERY.addEventListener("change", () => {
  applyNav(navState);
  render();
});

els.fStoreName.addEventListener("input", () => {
  data.storeName = els.fStoreName.value;
  render();
});

/* ---------- 新建一单（当前小票自动存入历史） ---------- */

els.btnNew.addEventListener("click", () => {
  let archived = false;
  if (data.items.length > 0) {
    orders = pushHistory(orders, data);
    persistHistory(orders);
    archived = true;
  }
  data = freshOrder(data);
  if (navState.sheet !== "none") navBack();
  if (navState.tab === "preview") navBack();
  render();
  showToast(archived ? "已存入历史，已新建一单" : "已新建一单");
});

/* ---------- 历史订单面板 ---------- */

function openHistory(): void {
  if (navState.sheet === "none") goNav({ tab: navState.tab, sheet: "history" });
}

function closeHistorySheet(): void {
  if (navState.sheet !== "history" && navState.sheet !== "historyOrder") return;
  viewingHistoryId = null;
  popTo((s) => s.sheet !== "history" && s.sheet !== "historyOrder");
}

function stepBackFromHistory(): void {
  if (navState.sheet === "historyOrder") {
    viewingHistoryId = null;
    navBack();
  } else if (navState.sheet === "history") {
    navBack();
  }
}

els.btnHistory.addEventListener("click", openHistory);
els.historyDone.addEventListener("click", stepBackFromHistory);
els.historyBack.addEventListener("click", stepBackFromHistory);
els.historyDetailClose.addEventListener("click", stepBackFromHistory);
els.historyBackdrop.addEventListener("click", closeHistorySheet);

els.historyList.addEventListener("click", (ev) => {
  const row = (ev.target as HTMLElement).closest<HTMLButtonElement>(".history-row");
  if (!row?.dataset.id) return;
  viewingHistoryId = row.dataset.id;
  goNav({ tab: navState.tab, sheet: "historyOrder" });
});

els.btnHistoryDelete.addEventListener("click", () => {
  const order = currentHistoryOrder();
  if (!order) return;
  orders = orders.filter((h) => h.id !== order.id);
  persistHistory(orders);
  viewingHistoryId = null;
  navBack(); // 回到历史列表（applyNav 会重新渲染列表）
  showToast("已删除该历史订单");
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
  const target = ev.target as HTMLElement;

  // 行右侧的删除按钮：直接删除，不需要先打开编辑面板
  const del = target.closest<HTMLButtonElement>(".item-del");
  if (del?.dataset.id) {
    const item = data.items.find((it) => it.id === del.dataset.id);
    if (!item) return;
    data.items = data.items.filter((it) => it.id !== del.dataset.id);
    render();
    showToast(`已删除「${item.name}」`);
    return;
  }

  const row = target.closest<HTMLButtonElement>(".item-row");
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
  if (navState.sheet === "none") return;
  ev.preventDefault();
  if (navState.sheet === "historyOrder" || navState.sheet === "history") {
    stepBackFromHistory();
  } else {
    navBack();
  }
});

/* ---------- 导出图片 / PDF ---------- */

function setBusy(next: boolean): void {
  busy = next;
  for (const btn of [...els.pngBtns, ...els.pdfBtns, els.btnHistoryPng, els.btnHistoryPdf]) {
    btn.disabled = next;
    btn.style.opacity = next ? "0.6" : "";
  }
}

/**
 * 导出一张小票。
 * - source：要导出的数据（默认当前小票；历史详情传那条历史订单的快照）
 * - savedAt：文件名时间戳（历史订单用存档时间，当前小票用导出时刻）
 * - preRendered：已经画好的 Canvas（预览页/历史详情页里的画布），复用它可以省掉重复排版
 * Android 上的 PNG 直接经原生桥接写入系统相册（Pictures/小票机），不再绕文件目录，速度更快。
 */
async function exportReceipt(
  kind: "png" | "pdf",
  source: ReceiptData = data,
  savedAt?: string,
  preRendered?: HTMLCanvasElement,
): Promise<void> {
  if (busy) return;
  if (source.items.length === 0) {
    showToast("还没有商品，先添加商品再导出");
    return;
  }
  setBusy(true);
  try {
    const canvas =
      preRendered && preRendered.width > 0 && preRendered.height > 0 ? preRendered : renderReceipt(source).canvas;
    const fileBase = sanitizeFileName(source.storeName) || "小票";
    const when = savedAt ? new Date(savedAt) : new Date();
    const fileName = `小票_${fileBase}_${stampOf(when)}.${kind}`;

    // Android：PNG 直接保存到系统相册
    const bridge = androidBridge();
    if (kind === "png" && bridge && typeof bridge.saveImageToGallery === "function") {
      const dataUrl = canvas.toDataURL("image/png");
      const ok = bridge.saveImageToGallery(dataUrl.slice(dataUrl.indexOf(",") + 1), fileName);
      if (!ok) throw new Error("写入相册失败");
      showToast(`已保存到相册 · Pictures/小票机/${fileName}`, 3200);
      return;
    }

    const bytes =
      kind === "png"
        ? await canvasToPngBytes(canvas)
        : await buildReceiptPdf(canvas, canvas.toDataURL("image/png"));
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

for (const btn of els.pngBtns) {
  btn.addEventListener("click", () => void exportReceipt("png", data, undefined, els.receiptCanvas));
}
for (const btn of els.pdfBtns) {
  btn.addEventListener("click", () => void exportReceipt("pdf", data, undefined, els.receiptCanvas));
}
els.btnHistoryPng.addEventListener("click", () => {
  const order = currentHistoryOrder();
  if (order) void exportReceipt("png", order.data, order.savedAt, els.historyCanvas);
});
els.btnHistoryPdf.addEventListener("click", () => {
  const order = currentHistoryOrder();
  if (order) void exportReceipt("pdf", order.data, order.savedAt, els.historyCanvas);
});

/* ---------- 设置与更新 ---------- */

/**
 * Android 的更新检查走 GitHub API：api.github.com 在直连 github.com 不稳定的网络下通常仍可访问，
 * 且 Release 资源自带 sha256 摘要与下载地址。同一个 Release 里也附带 latest.json，
 * 供桌面端 tauri-plugin-updater 与静态镜像使用。
 */
const UPDATE_API_URL = "https://api.github.com/repos/90265boi-boop/receipt-app/releases/latest";
/** 应用内下载太慢 / 失败时，用系统浏览器打开的兜底地址 */
const RELEASES_PAGE_URL = "https://github.com/90265boi-boop/receipt-app/releases/latest";

interface GithubReleaseAsset {
  name: string;
  size?: number;
  digest?: string | null;
  /** API 资源地址（需要 Accept: application/octet-stream 才会返回二进制并 302 到 CDN） */
  url: string;
  /** 浏览器可直接下载的地址（github.com/.../releases/download/...） */
  browser_download_url?: string;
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
  /** 浏览器下载地址，作为应用内下载的兜底 */
  browser_url?: string;
  sha256: string;
  size?: number;
}

interface ReceiptAndroidBridge {
  installApk(path: string): boolean;
  canInstallPackages?(): boolean;
  openInstallPermissionSettings?(): boolean;
  openUrl?(url: string): boolean;
  /** 把 PNG（base64）直接写入系统相册 Pictures/小票机 */
  saveImageToGallery?(base64Png: string, displayName: string): boolean;
  /** 后台下载保活：显示进度通知 + 唤醒锁，切后台 / 锁屏继续下载 */
  startBackgroundDownload?(version: string): void;
  updateBackgroundProgress?(pct: number, text: string): void;
  stopBackgroundDownload?(): void;
  notifyUpdateReady?(version: string): void;
  clearUpdateReadyNotification?(): void;
}

let pendingUpdate: Update | null = null;
let pendingAndroid: AndroidUpdateInfo | null = null;
/** 后台下载完成但应用不在前台时暂存的安装包路径，回到前台后自动调起安装 */
let pendingInstallPath: string | null = null;
let pendingInstallVersion = "";
/** 当前「用浏览器打开」按钮要打开的地址；为空则隐藏按钮 */
let browserFallbackUrl: string | null = null;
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

function androidBridge(): ReceiptAndroidBridge | undefined {
  return (window as unknown as { ReceiptAndroid?: ReceiptAndroidBridge }).ReceiptAndroid;
}

/** 设置并显示 / 隐藏「用浏览器打开下载链接」兜底按钮 */
function setBrowserFallback(url: string | null): void {
  const bridge = androidBridge();
  browserFallbackUrl = url && typeof bridge?.openUrl === "function" ? url : null;
  els.btnBrowserUpdate.hidden = !browserFallbackUrl;
}

function hideProgress(): void {
  els.updateProgress.hidden = true;
  els.updateBar.style.width = "0%";
  els.updateProgressText.hidden = true;
  els.updateProgressText.textContent = "";
}

function setInstallBusy(next: boolean): void {
  els.btnInstallUpdate.disabled = next;
  els.btnCheckUpdate.disabled = next || updateChecking;
}

function resetUpdateBox(): void {
  els.updateBox.hidden = true;
  els.updateNotes.hidden = true;
  els.updateNotes.textContent = "";
  hideProgress();
  els.btnInstallUpdate.hidden = true;
  els.btnInstallUpdate.disabled = false;
  els.btnInstallUpdate.textContent = "下载并安装";
  els.btnCheckUpdate.disabled = false;
  els.btnCheckUpdate.textContent = "检查更新";
  updateChecking = false;
  updateInstalling = false;
  pendingAndroid = null;
  setBrowserFallback(null);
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
    const browserUrl = apk.browser_download_url || RELEASES_PAGE_URL;
    pendingAndroid = {
      version,
      notes: release.body ?? "",
      apk_url: apk.url,
      browser_url: browserUrl,
      sha256: digest,
      size: apk.size,
    };
    setUpdateStatus(`发现新版本 v${version}`);
    const notes = (release.body ?? "").trim();
    if (notes) {
      els.updateNotes.textContent = notes;
      els.updateNotes.hidden = false;
    }
    els.btnInstallUpdate.hidden = false;
    els.btnInstallUpdate.textContent = "下载并安装";
    els.btnInstallUpdate.disabled = false;
    setBrowserFallback(browserUrl);
  } else {
    setUpdateStatus("已是最新版本", "ok");
    setBrowserFallback(null);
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
  pendingInstallPath = null;
  androidBridge()?.stopBackgroundDownload?.();
  androidBridge()?.clearUpdateReadyNotification?.();
  els.btnCheckUpdate.disabled = true;
  els.btnCheckUpdate.textContent = "检查中…";
  els.btnInstallUpdate.hidden = true;
  els.updateNotes.hidden = true;
  els.updateProgress.hidden = true;
  hideProgress();
  setBrowserFallback(null);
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
    const detail = errorText(err);
    if (currentPlatform === "android") {
      // 检查失败时也给一个浏览器兜底入口，避免卡在 GitHub API 不可用
      setUpdateStatus(`检查更新失败：${detail}`, "err");
      setBrowserFallback(RELEASES_PAGE_URL);
    } else {
      setUpdateStatus(`检查更新失败：${detail}`, "err");
    }
  } finally {
    updateChecking = false;
    els.btnCheckUpdate.disabled = false;
    els.btnCheckUpdate.textContent = "检查更新";
  }
}

const mb = (bytes: number): string => (bytes / 1048576).toFixed(1);

/** 调起 Android 系统安装器并更新界面状态；返回是否成功调起 */
function launchAndroidInstaller(path: string, version: string): boolean {
  const bridge = androidBridge();
  if (!bridge || typeof bridge.installApk !== "function") return false;
  if (!bridge.installApk(path)) return false;
  pendingAndroid = null;
  pendingInstallPath = null;
  pendingInstallVersion = "";
  updateInstalling = false;
  hideProgress();
  els.btnInstallUpdate.hidden = true;
  els.btnInstallUpdate.disabled = false;
  els.btnCheckUpdate.disabled = false;
  setBrowserFallback(null);
  setUpdateStatus(
    `v${version} 安装包已下载并通过校验，请在系统安装界面点「继续安装」→「安装」完成更新`,
    "ok",
  );
  return true;
}

/** Android：下载带进度与 SHA-256 校验的 APK，再调起系统安装界面 */
async function installAndroidUpdate(info: AndroidUpdateInfo): Promise<void> {
  if (updateInstalling) return;
  const bridge = androidBridge();

  // HyperOS / Android 8+ 默认不允许普通应用安装 APK：先检查「安装未知应用」授权，
  // 没打开就带用户去本应用的开关页，授权后返回再点一次「下载并安装」，避免下载完才被拦。
  if (bridge && typeof bridge.canInstallPackages === "function" && !bridge.canInstallPackages()) {
    setUpdateStatus("需要先允许「小票机」安装未知应用：在打开的设置页打开开关，返回后再点「下载并安装」", "err");
    if (typeof bridge.openInstallPermissionSettings === "function") bridge.openInstallPermissionSettings();
    return;
  }

  updateInstalling = true;
  setInstallBusy(true);
  els.btnInstallUpdate.textContent = "准备下载…";
  els.updateProgress.hidden = false;
  els.updateProgress.setAttribute("aria-valuenow", "0");
  els.updateBar.style.width = "0%";
  // 启动前台保活服务：切到后台或锁屏时继续下载，并在通知栏显示进度
  bridge?.startBackgroundDownload?.(info.version);

  let total = info.size ?? 0;
  let unlisten: (() => void) | null = null;
  const paintProgressText = (downloaded: number) => {
    els.updateProgressText.hidden = false;
    els.updateProgressText.textContent =
      total > 0 ? `已下载 ${mb(downloaded)} MB / ${mb(total)} MB` : `已下载 ${mb(downloaded)} MB`;
  };
  paintProgressText(0);

  try {
    unlisten = await listen<{ downloaded: number; total: number }>("update-progress", (ev) => {
      const { downloaded, total: reported } = ev.payload;
      if (reported > 0) total = reported;
      const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 0;
      els.updateBar.style.width = `${pct}%`;
      els.updateProgress.setAttribute("aria-valuenow", String(pct));
      els.btnInstallUpdate.textContent = total > 0 ? `正在下载 ${pct}%` : "正在下载…";
      paintProgressText(downloaded);
      bridge?.updateBackgroundProgress?.(
        pct,
        total > 0
          ? `正在下载 ${mb(downloaded)} MB / ${mb(total)} MB`
          : `已下载 ${mb(downloaded)} MB`,
      );
    });

    const fileName = `ReceiptSim_${info.version.replace(/[^\w.-]/g, "_")}.apk`;
    const path = await invoke<string>("download_apk", {
      url: info.apk_url,
      fileName,
      expectedSha256: info.sha256,
    });
    bridge?.stopBackgroundDownload?.();
    els.updateBar.style.width = "100%";
    els.updateProgress.setAttribute("aria-valuenow", "100");
    els.updateProgressText.textContent = "下载完成，正在校验安装包…";
    els.btnInstallUpdate.textContent = "正在调起安装…";

    // 后台下载完成时先停在通知栏，等用户回到应用再调起安装器（避免后台启动 Activity 被系统限制）
    if (document.visibilityState !== "visible") {
      pendingInstallPath = path;
      pendingInstallVersion = info.version;
      bridge?.notifyUpdateReady?.(info.version);
      pendingAndroid = null;
      updateInstalling = false;
      hideProgress();
      els.btnInstallUpdate.hidden = true;
      els.btnInstallUpdate.disabled = false;
      els.btnCheckUpdate.disabled = false;
      setBrowserFallback(null);
      setUpdateStatus(`v${info.version} 已下载完成，返回应用后会自动继续安装`, "ok");
      return;
    }

    bridge?.clearUpdateReadyNotification?.();
    if (!launchAndroidInstaller(path, info.version)) throw new Error("无法调起系统安装界面");
  } catch (err) {
    console.error(err);
    bridge?.stopBackgroundDownload?.();
    updateInstalling = false;
    pendingAndroid = null;
    pendingInstallPath = null;
    pendingInstallVersion = "";
    hideProgress();
    els.btnInstallUpdate.textContent = "重新检查更新";
    els.btnInstallUpdate.hidden = false;
    setInstallBusy(false);
    // 下载失败 / 超时：保留浏览器兜底入口
    setBrowserFallback(info.browser_url ?? RELEASES_PAGE_URL);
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
  els.updateProgressText.hidden = true;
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
els.btnBrowserUpdate.addEventListener("click", () => {
  const bridge = androidBridge();
  if (!browserFallbackUrl || typeof bridge?.openUrl !== "function") return;
  const ok = bridge.openUrl(browserFallbackUrl);
  if (ok) showToast("已用浏览器打开下载链接：下载完成后点安装即可覆盖升级", 3600);
  else showToast("无法打开浏览器，请手动访问 GitHub Releases 页面");
});

/* ---------- Android 三键 / 手势返回键 ---------- */

// 接管系统返回键（Tauri 官方 onBackButtonPress），不再依赖 WebView 的 canGoBack 判断：
// - 历史详情 → 历史列表 → 关闭历史面板
// - 设置面板 / 商品面板 → 关闭面板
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

/** 小票画布用到的字体：先触发加载，加载完成后重画，避免首帧用回退字体 */
async function ensureCanvasFonts(): Promise<void> {
  const sample = "小票机合计商品数量金额0123456789¥";
  try {
    await Promise.all([
      document.fonts.load('400 24px "IBM Plex Sans"', sample),
      document.fonts.load('600 24px "IBM Plex Sans"', sample),
      document.fonts.load('400 24px "IBM Plex Sans SC"', sample),
      document.fonts.load('600 24px "IBM Plex Sans SC"', sample),
      document.fonts.ready,
    ]);
  } catch {
    /* 字体加载失败时继续使用系统回退字体 */
  }
}

history.replaceState(NAV_BASE, "");
applyNav(NAV_BASE);
syncKeyboardInset();
resetUpdateBox();
void refreshVersionLabel();
void setupAndroidBackHandler();
render();
void ensureCanvasFonts().then(() => {
  if (previewVisible()) renderPreview();
  if (navState.sheet === "historyOrder") renderHistoryDetail();
});

// 回到上次停留的页面（例如在「小票预览」时按了主页键，系统回收进程后再从多任务切回来）
try {
  if (localStorage.getItem(LAST_TAB_KEY) === "preview") {
    goNav({ tab: "preview", sheet: "none" });
  }
} catch {
  /* 存储不可用时忽略 */
}

// 本机数据文件（应用数据目录 data/current.json、data/history.json）：
// 文件存在就以文件为准（并同步回 localStorage），不存在就把当前数据落盘（从 localStorage 迁移）
void (async () => {
  if (!isTauri()) return;
  try {
    const snap = await loadFromDisk();
    if (snap.current || snap.history) {
      if (snap.current) data = snap.current;
      if (snap.history) orders = snap.history;
      render();
      if (navState.sheet === "history") renderHistoryList();
    }
    persistCurrent(data);
    persistHistory(orders);
  } catch (err) {
    console.warn("读取本机数据文件失败，继续使用本地缓存", err);
  }
})();

// 切到后台或关闭页面前，把还没写入文件的数据立刻落盘；
// 后台下载完成的情况下，回到前台后自动继续调起系统安装界面
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    void flushStorage();
    return;
  }
  if (!pendingInstallPath) return;
  const path = pendingInstallPath;
  const version = pendingInstallVersion;
  androidBridge()?.clearUpdateReadyNotification?.();
  if (!launchAndroidInstaller(path, version)) {
    pendingInstallPath = null;
    pendingInstallVersion = "";
    setBrowserFallback(RELEASES_PAGE_URL);
    setUpdateStatus("安装包已下载，请重新点击检查更新后再安装", "err");
    els.btnInstallUpdate.hidden = false;
    els.btnInstallUpdate.textContent = "重新检查更新";
    els.btnInstallUpdate.disabled = false;
  }
});
window.addEventListener("pagehide", () => {
  void flushStorage();
});
