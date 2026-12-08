// 單號分類工具：淘寶桌面版訊息同步
// 讀取以 --remote-debugging-port 啟動的淘寶桌面版聊天頁，把集運站訊息送到後端 /api/inbox/messages。
//
// 用法：
//   node taobao-desktop-sync.mjs --set-secret   設定 INBOX_SECRET（存在本機，不進 git）
//   node taobao-desktop-sync.mjs --once         只同步一次並印出結果
//   node taobao-desktop-sync.mjs --orders       立即檢查一次淘寶與 1688 已發貨訂單，新單號加到件主名下
//   node taobao-desktop-sync.mjs                常駐，每隔 POLL_MS 同步一次

import fs from "node:fs";
import { sendCtbcTaobaoDebits } from "./ctbc-taobao-notify.mjs";
import path from "node:path";
import readline from "node:readline/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const BACKEND_URL = process.env.ORDER_TOOL_BACKEND_URL || "https://order-number-production.up.railway.app";
const DEBUG_PORT = Number(process.env.TAOBAO_DEBUG_PORT || 9333);
const TARGET_CONVERSATION = process.env.TAOBAO_TARGET_CONVERSATION || "捷豹國際集運站";
const CHAT_URL = process.env.TAOBAO_CHAT_URL
  || "https://market.m.taobao.com/app/im/chat-core/index.html?spm=tbpcclient.personal_index.sidebar.message#/";
const HOME_URL = process.env.TAOBAO_HOME_URL
  || "https://pages-fast.m.taobao.com/wow/z/app/tbpc/tbhome-client/new-home?spm=tbpcclient.personal_index.sidebar.home&nativeVersion=classic";
const ENSURE_TASK_NAME = process.env.TAOBAO_ENSURE_TASK || "OrderNumberEnsureTaobao";
const RELAUNCH_COOLDOWN_MS = Number(process.env.TAOBAO_RELAUNCH_COOLDOWN_MS || 45 * 1000);
/** Full home → messages recovery when no conversation is selected. */
const CHAT_RECOVER_COOLDOWN_MS = Number(process.env.TAOBAO_CHAT_RECOVER_COOLDOWN_MS || 90 * 1000);
/** After auto-login fails, stop clicking for a while so the user can finish QR / 快速进入 by hand. */
const LOGIN_CLICK_COOLDOWN_MS = Number(process.env.TAOBAO_LOGIN_CLICK_COOLDOWN_MS || 10 * 60 * 1000);
const POLL_MS = Number(process.env.TAOBAO_POLL_MS || 15000);
const ORDER_POLL_MS = Number(process.env.TAOBAO_ORDER_POLL_MS || 60 * 60 * 1000);
const ORDER_OWNER = process.env.TAOBAO_ORDER_OWNER || "鈞";
const EXCLUDED_SELLERS = new Set((process.env.TAOBAO_EXCLUDED_SELLERS || "jiejie1378918").split(",").map((s) => s.trim()).filter(Boolean));
const ORDER_RETRY_MS = 5 * 60 * 1000;
const CHROME_1688_PORT = Number(process.env.CHROME_1688_DEBUG_PORT || 9334);
const ORDER_1688_LIST_URL = "https://air.1688.com/app/ctf-page/trade-order-list/buyer-order-list.html?page=1&pageSize=10";
const ORDER_1688_LOGIN_URL = process.env.ORDER_1688_LOGIN_URL
  || "https://login.taobao.com/member/login.jhtml?redirectURL=https%3A%2F%2Fwww.1688.com%2F";
const ORDER_1688_MAX_PAGES = 3;
/** Chat DOM can freeze on mid-history while the window looks blank; refresh sooner than a full day. */
const CHAT_STALE_REFRESH_MS = Number(process.env.TAOBAO_CHAT_STALE_REFRESH_MS || 6 * 60 * 60 * 1000);
const CHAT_STALE_REFRESH_COOLDOWN_MS = Number(process.env.TAOBAO_CHAT_STALE_REFRESH_COOLDOWN_MS || 30 * 60 * 1000);
let last1688Error = "";
let lastStaleRefreshAt = 0;
const ORDER_MAX_PAGES = 5;
const ORDER_DETAIL_DELAY_MS = 1500;
const REMARK_MAX_CHARS = 20;
const MAX_REMEMBERED_IDS = 3000;
const MAX_LOG_BYTES = 1024 * 1024;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const APP_DIR = path.join(process.env.LOCALAPPDATA || process.env.HOME || ".", "order-number-taobao-sync");
const CONFIG_FILE = path.join(APP_DIR, "config.json");
const STATE_FILE = path.join(APP_DIR, "state.json");
const LOG_FILE = path.join(APP_DIR, "sync.log");

fs.mkdirSync(APP_DIR, { recursive: true });

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
}

let lastLogLine = "";
function log(text) {
  if (text === lastLogLine) return;
  lastLogLine = text;
  const line = `${new Date().toLocaleString("zh-TW", { hour12: false })} ${text}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) {
      fs.renameSync(LOG_FILE, `${LOG_FILE}.old`);
    }
    fs.appendFileSync(LOG_FILE, `${line}\n`, "utf8");
  } catch {
    // logging must never stop the sync loop
  }
}

function getSecret() {
  return (process.env.INBOX_SECRET || readJson(CONFIG_FILE, {}).inboxSecret || "").trim();
}

async function setSecret() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const secret = (await rl.question("請貼上單號分類工具的 INBOX_SECRET，按 Enter：")).trim();
  rl.close();
  if (!secret) {
    console.log("沒有輸入，未變更。");
    return;
  }
  writeJson(CONFIG_FILE, { ...readJson(CONFIG_FILE, {}), inboxSecret: secret });
  console.log(`已儲存到 ${CONFIG_FILE}`);
}

// Runs inside the chat page. Reads the structured message DOM of the active conversation.
const EXTRACT_EXPRESSION = `(() => {
  const NOISE = new Set(["已读", "未读", "已讀", "未讀"]);
  const clean = (text) => String(text || "").split("\\n").map((l) => l.trim()).filter((l) => l && !NOISE.has(l)).join("\\n");
  const activeEl = document.querySelector(".conversation-item.active .name");
  const messages = [...document.querySelectorAll(".message-item")].map((item) => ({
    sender: clean(item.querySelector(".nick")?.innerText),
    ts: (item.querySelector(".time")?.innerText || "").trim(),
    text: clean(item.querySelector(".content")?.innerText),
    self: item.classList.contains("self")
  })).filter((m) => m.ts && m.text);
  return JSON.stringify({ active: activeEl ? activeEl.innerText.trim() : null, messages });
})()`;

/** Virtualized chat lists often stay mid-history after relaunch; jump to bottom before reading. */
const SCROLL_CHAT_BOTTOM_EXPRESSION = `(() => {
  const first = document.querySelector(".message-item");
  let el = first && first.parentElement;
  while (el && el !== document.body) {
    const style = getComputedStyle(el);
    if ((el.scrollHeight - el.clientHeight) > 40 && /(auto|scroll)/.test(style.overflowY + style.overflow)) {
      el.scrollTop = el.scrollHeight;
      return JSON.stringify({ ok: true, via: "parent", top: el.scrollTop, height: el.scrollHeight });
    }
    el = el.parentElement;
  }
  const boxes = [...document.querySelectorAll("div")].filter((node) => {
    const style = getComputedStyle(node);
    return (node.scrollHeight - node.clientHeight) > 80 && /(auto|scroll)/.test(style.overflowY + style.overflow);
  });
  boxes.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
  if (boxes[0]) {
    boxes[0].scrollTop = boxes[0].scrollHeight;
    return JSON.stringify({ ok: true, via: "largest", top: boxes[0].scrollTop, height: boxes[0].scrollHeight });
  }
  return JSON.stringify({ ok: false });
})()`;

async function scrollChatToLatest(wsUrl) {
  try {
    for (let i = 0; i < 3; i++) {
      await evaluateInPage(wsUrl, SCROLL_CHAT_BOTTOM_EXPRESSION);
      await sleep(700);
    }
  } catch {
    // reading can continue with whatever is currently mounted
  }
}

function parseTaobaoLocalMs(ts) {
  const value = Date.parse(`${String(ts || "").trim().replace(" ", "T")}+08:00`);
  return Number.isFinite(value) ? value : NaN;
}

async function listDebugPages() {
  const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`, { signal: AbortSignal.timeout(5000) });
  return res.json();
}

/** True when at least one real web page exists (home/chat/login). file:// + about:blank only = shell after user closed the main window. */
function hasUsableTaobaoUi(targets) {
  return (targets || []).some((t) => t.type === "page" && /^https?:\/\//i.test(t.url || ""));
}

async function probeTaobao() {
  try {
    const targets = await listDebugPages();
    if (!hasUsableTaobaoUi(targets)) return { error: "TAOBAO_SHELL_ONLY", targets };
    return { targets };
  } catch {
    return { error: "TAOBAO_NOT_RUNNING" };
  }
}

async function inspectChatPage(page) {
  try {
    const raw = await evaluateInPage(page.webSocketDebuggerUrl, `JSON.stringify({
      convCount: document.querySelectorAll(".conversation-item").length,
      names: [...document.querySelectorAll(".conversation-item .name")].map((n) => n.innerText.trim()).filter(Boolean),
      active: document.querySelector(".conversation-item.active .name")?.innerText?.trim() || null,
      msgCount: document.querySelectorAll(".message-item").length,
      newestTs: (() => {
        const times = [...document.querySelectorAll(".message-item .time")]
          .map((el) => (el.innerText || "").trim())
          .filter(Boolean);
        return times.length ? times[times.length - 1] : null;
      })(),
      brokenUi: /安装完整版组件|安裝完整版元件|可使用查询聊天记录/.test(document.body?.innerText || ""),
      loggedOut: /您需要登录才能继续访问|請先登入|重新登[录錄]|扫码登|掃碼登|登录后继续|登入後繼續/.test(document.body?.innerText || "")
    })`);
    return JSON.parse(raw);
  } catch {
    return { convCount: 0, names: [], active: null, msgCount: 0, newestTs: null, brokenUi: false, loggedOut: true };
  }
}

/** Scan open pages for update / re-login gates that still leave old chat DOM readable (false green). */
const CAPTURE_BLOCKER_EXPRESSION = `(() => {
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  };
  const UPDATE_RE = /发现新版本|發現新版本|立即更新|版本更新|有新版本|更新并重|更新並重|马上更新|馬上更新|马上升级|馬上升級|立即升级|立即升級/;
  const LOGIN_RE = /重新登[录錄]|请(?:先)?登录|請(?:先)?登入|扫码登|掃碼登|您需要登录|登录后继续|登入後繼續|立即登[录錄入]|快速进入|快速進入|账号登录|帳號登入/;
  let update = false;
  let login = false;
  let sample = "";
  const mark = (text) => {
    const t = String(text || "").replace(/\\s+/g, " ").trim();
    if (!t) return;
    if (UPDATE_RE.test(t)) update = true;
    if (LOGIN_RE.test(t)) login = true;
    if ((update || login) && !sample) sample = t.slice(0, 80);
  };
  const href = location.href || "";
  const title = document.title || "";
  if (/login\\.taobao\\.com|loginPop/i.test(href) || /登陆|登錄|登录/.test(title)) login = true;
  mark(title);
  const nodes = [
    ...document.querySelectorAll("dialog,[role='dialog'],.modal,.dialog,.popup,.overlay,.mask,[class*='modal'],[class*='dialog'],[class*='popup'],[class*='update'],[class*='login'],[class*='Login']")
  ].filter(visible);
  for (const el of nodes) mark((el.innerText || "").slice(0, 600));
  // Strong whole-page phrases unlikely to be casual chat text.
  const body = (document.body?.innerText || "").replace(/\\s+/g, " ").slice(0, 4000);
  if (/发现新版本|發現新版本|更新并重启|更新並重啟|您需要登录才能继续|請先登入才能/.test(body)) {
    mark(body);
  }
  return JSON.stringify({ update, login, sample, href: href.slice(0, 120) });
})()`;

async function detectCaptureBlockers({ ignoreOrphanLogin = false } = {}) {
  let targets;
  try {
    targets = await listDebugPages();
  } catch {
    return null;
  }
  let update = false;
  let loginTab = false;
  let loginVisible = false;
  for (const page of targets.filter((t) => t.type === "page" && t.webSocketDebuggerUrl)) {
    const isLogin = isLoginPage(page);
    if (isLogin && !(await isEmptyLoginShell(page)) && !(await isRewardLoginPage(page))) loginTab = true;
    if (isHomePage(page)) {
      try {
        const home = JSON.parse(await evaluateInPage(page.webSocketDebuggerUrl, HOME_LOGIN_VISIBLE_EXPRESSION));
        if (home.visible) {
          loginTab = true;
          loginVisible = true;
        }
      } catch {
        // ignore
      }
    }
    if (!/^https?:\/\//i.test(page.url || "") && !isLogin) continue;
    try {
      if (isLogin && !(await isEmptyLoginShell(page)) && !(await isRewardLoginPage(page))) {
        const state = JSON.parse(await evaluateInPage(page.webSocketDebuggerUrl, LOGIN_VISIBLE_EXPRESSION));
        if (state.visible) loginVisible = true;
      }
      // Skip empty changelog shells; only real force-update copy counts.
      if ((page.title || "").includes("更新日志") || (page.url || "").includes("/dialog/")) {
        const raw = await evaluateInPage(page.webSocketDebuggerUrl, CAPTURE_BLOCKER_EXPRESSION);
        const info = JSON.parse(raw);
        if (info.update) update = true;
        continue;
      }
      // Only scan update overlays on normal pages. Do NOT treat nav「登录」text as a gate.
      if (/^https?:\/\//i.test(page.url || "")) {
        const raw = await evaluateInPage(page.webSocketDebuggerUrl, CAPTURE_BLOCKER_EXPRESSION);
        const info = JSON.parse(raw);
        if (info.update) update = true;
      }
    } catch {
      // page may be closing
    }
  }
  // Reward loginPop must never block a healthy chat session.
  const loginBlocking = loginTab && (!ignoreOrphanLogin || loginVisible);
  if (ignoreOrphanLogin && !update && !loginBlocking) return null;
  if (!update && !loginBlocking) return null;
  if (update && loginBlocking) return { kind: "update_login", detail: "淘寶需更新並登入" };
  if (update) return { kind: "update", detail: "淘寶需處理更新" };
  return { kind: "login", detail: "淘寶需手動登入" };
}

async function dismissRewardLoginPops() {
  let targets;
  try {
    targets = await listDebugPages();
  } catch {
    return false;
  }
  let dismissed = false;
  for (const page of targets.filter((t) => t.type === "page" && (t.url || "").includes("loginPop"))) {
    try {
      const raw = await evaluateInPage(page.webSocketDebuggerUrl, REWARD_LOGIN_DISMISS_EXPRESSION);
      const result = JSON.parse(raw);
      if (result.ok) {
        log(`已略過獎勵登入彈窗（${result.text || "下次再说"}）`);
        dismissed = true;
        await sleep(500);
        await closeDebugPage(page);
      }
    } catch {
      // popup may already be closing
    }
  }
  return dismissed;
}

async function closeOrphanLoginPages() {
  let targets;
  try {
    targets = await listDebugPages();
  } catch {
    return;
  }
  for (const page of targets.filter(isLoginPage)) {
    // Reward splash should be dismissed, not treated as a real login gate.
    if ((page.url || "").includes("loginPop")) {
      try {
        const raw = await evaluateInPage(page.webSocketDebuggerUrl, REWARD_LOGIN_DISMISS_EXPRESSION);
        if (JSON.parse(raw).ok) {
          await sleep(300);
          await closeDebugPage(page);
          continue;
        }
      } catch {
        // fall through
      }
    }
    try {
      const state = JSON.parse(await evaluateInPage(page.webSocketDebuggerUrl, LOGIN_VISIBLE_EXPRESSION));
      // Keep the tab if 快速进入 / real 立即登录 is still on screen — user may be finishing it.
      if (state.visible) continue;
    } catch {
      // closing is fine
    }
    await closeDebugPage(page);
  }
}

async function isRewardLoginPage(page) {
  if (!(page.url || "").includes("loginPop")) return false;
  try {
    const raw = await evaluateInPage(page.webSocketDebuggerUrl, `JSON.stringify({
      reward: /首次登|领奖励|領獎勵|下次再说|下次再說|淘金币|淘金幣/.test(document.body?.innerText || "")
    })`);
    return Boolean(JSON.parse(raw).reward);
  } catch {
    return false;
  }
}

let loginClickCooldownUntil = 0;
let lastLoginClickAt = 0;

async function closeDebugPage(page) {
  try {
    await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/close/${page.id}`, { signal: AbortSignal.timeout(3000) });
  } catch {
    // ignore
  }
}

async function findChatPage() {
  let targets;
  try {
    targets = await listDebugPages();
  } catch {
    return { error: "TAOBAO_NOT_RUNNING" };
  }
  const candidates = targets.filter((t) => t.type === "page" && t.url.includes("/app/im/"));
  if (!candidates.length) return { error: "CHAT_NOT_OPEN" };

  const inspected = [];
  for (const page of candidates) {
    const info = await inspectChatPage(page);
    // Prefer the real sidebar chat (has conversations) over the empty navigated clone.
    // Critical: when two 捷豹 tabs exist, prefer the one whose newest message is later
    // (stale mid-history clones used to eat heartbeats while today's 单号 sat in the other tab).
    let score = info.convCount + (info.msgCount || 0);
    if (info.names.includes(TARGET_CONVERSATION)) score += 100;
    if (info.active === TARGET_CONVERSATION) score += 50;
    if (page.url.includes("spm=")) score += 5;
    const newestMs = parseTaobaoLocalMs(info.newestTs);
    if (info.loggedOut || info.convCount === 0) score -= 1000;
    inspected.push({ page, info, score, newestMs: Number.isFinite(newestMs) ? newestMs : 0 });
  }

  const maxNewest = Math.max(0, ...inspected.map((item) => item.newestMs));
  for (const item of inspected) {
    if (maxNewest > 0 && item.newestMs === maxNewest) item.score += 400;
  }

  inspected.sort((a, b) => {
    if (b.newestMs !== a.newestMs && (a.info.active === TARGET_CONVERSATION || b.info.active === TARGET_CONVERSATION)) {
      // Among usable 捷豹 tabs, newest message wins outright.
      if (a.info.active === TARGET_CONVERSATION && b.info.active === TARGET_CONVERSATION) {
        return b.newestMs - a.newestMs;
      }
    }
    if (b.score !== a.score) return b.score - a.score;
    return b.newestMs - a.newestMs;
  });
  const best = inspected[0] || null;

  // Close empty/logged-out/stale duplicate chat tabs so we don't keep picking the wrong one.
  for (const item of inspected) {
    if (item.page.id === best?.page?.id) continue;
    if (item.info.loggedOut || item.info.convCount === 0 || item.info.msgCount === 0) {
      await closeDebugPage(item.page);
      continue;
    }
    if (best && item.newestMs && best.newestMs - item.newestMs > 6 * 60 * 60 * 1000) {
      log(`關掉過期聊天分頁（最新 ${item.info.newestTs || "舊"}，保留 ${best.info.newestTs || "新"}）`);
      await closeDebugPage(item.page);
    }
  }

  if (!best || best.score < 0) return { error: "CHAT_NOT_OPEN" };
  return { page: best.page, info: best.info };
}

let lastRelaunchAt = 0;

async function relaunchTaobaoDesktop(reason = "closed") {
  const now = Date.now();
  if (now - lastRelaunchAt < RELAUNCH_COOLDOWN_MS) {
    log("淘寶桌面版剛重開過，稍後再試");
    return false;
  }
  lastRelaunchAt = now;
  if (reason === "shell") {
    log("淘寶主視窗已關（只剩背景程序），正在強制重開…");
  } else {
    log("淘寶桌面版已關閉或不是同步模式，正在自動重開…");
  }
  try {
    await execFileAsync("schtasks.exe", ["/Run", "/TN", ENSURE_TASK_NAME], { windowsHide: true });
    log(`已觸發重開排程 ${ENSURE_TASK_NAME}`);
  } catch (error) {
    log(`自動重開失敗：${error.message}`);
    return false;
  }
  for (let i = 0; i < 55; i++) {
    await sleep(1000);
    const probe = await probeTaobao();
    if (!probe.error) {
      log("淘寶桌面版已重新開啟（同步模式）");
      return true;
    }
  }
  log("自動重開逾時：請手動點桌面「淘寶同步」捷徑");
  return false;
}

function cdpCall(wsUrl, method, params = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`DevTools 逾時：${method}`));
    }, timeoutMs);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id: 1, method, params }));
    });
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      if (msg.error) reject(new Error(msg.error.message || method));
      else resolve(msg.result);
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("DevTools 連線失敗"));
    });
  });
}

async function pickNavigablePage() {
  const targets = await listDebugPages();
  return targets.find((t) => t.type === "page" && t.url.includes("new-home"))
    || targets.find((t) => t.type === "page" && /^https?:/i.test(t.url) && !t.url.includes("/app/im/"))
    || targets.find((t) => t.type === "page" && t.url.includes("/app/im/"))
    || targets.find((t) => t.type === "page" && t.url === "about:blank")
    || targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl)
    || null;
}

async function navigateAnyPage(url) {
  const candidate = await pickNavigablePage();
  if (!candidate?.webSocketDebuggerUrl) return false;
  await cdpCall(candidate.webSocketDebuggerUrl, "Page.navigate", { url });
  return true;
}

async function openChatPageViaNavigate() {
  // Prefer bringing up the sidebar chat URL; avoid leaving behind empty "please login" clones.
  if (!(await navigateAnyPage(CHAT_URL))) return false;
  for (let i = 0; i < 25; i++) {
    await sleep(1000);
    const found = await findChatPage();
    if (found.page && found.info?.convCount > 0) return true;
  }
  return false;
}

let lastChatRecoverAt = 0;

/**
 * When no conversation is selected: home (check login) → messages → 捷豹.
 * Heartbeat texts stay plain Chinese (no 「對話 無」).
 */
async function recoverChatViaHomeAndMessages(secret) {
  const now = Date.now();
  if (now - lastChatRecoverAt < CHAT_RECOVER_COOLDOWN_MS) {
    return { ok: false, detail: "聊天室還沒選好" };
  }
  lastChatRecoverAt = now;
  log("聊天室還沒選好，先回首頁檢查登入，再進消息…");
  try {
    await postHeartbeat(secret, { ok: false, detail: "正在重開聊天室" });
  } catch {
    // continue recovery even if heartbeat fails
  }

  await navigateAnyPage(HOME_URL);
  await sleep(2500);
  await dismissRewardLoginPops();

  if (await homeLoginCardVisible()) {
    log("首頁看起來未登入，嘗試自動登入…");
    const gate = await clearLoginGates({ force: true });
    if (!gate.cleared) return { ok: false, detail: "淘寶需手動登入" };
    await sleep(2000);
  } else {
    await clearLoginGates();
  }

  if (!(await openChatPageViaNavigate())) {
    return { ok: false, detail: "還沒打開消息頁" };
  }

  let found = await findChatPage();
  if (!found.page) return { ok: false, detail: "還沒打開消息頁" };
  found = await ensureTargetConversation(found);
  await sleep(1000);
  await scrollChatToLatest(found.page.webSocketDebuggerUrl);
  let snapshot = JSON.parse(await evaluateInPage(found.page.webSocketDebuggerUrl, EXTRACT_EXPRESSION));
  if (snapshot.active === TARGET_CONVERSATION) {
    log("已重開並選回捷豹聊天室");
    return { ok: true, found, snapshot };
  }

  await selectTargetConversation(found.page.webSocketDebuggerUrl);
  await sleep(1200);
  await scrollChatToLatest(found.page.webSocketDebuggerUrl);
  snapshot = JSON.parse(await evaluateInPage(found.page.webSocketDebuggerUrl, EXTRACT_EXPRESSION));
  if (snapshot.active === TARGET_CONVERSATION) {
    log("已重開並選回捷豹聊天室");
    return { ok: true, found, snapshot };
  }
  return { ok: false, detail: "聊天室還沒選好", found, snapshot };
}

async function selectTargetConversation(wsUrl) {
  const expression = `(() => {
    const target = ${JSON.stringify(TARGET_CONVERSATION)};
    const items = [...document.querySelectorAll(".conversation-item")];
    const names = items.map((el) => (el.querySelector(".name")?.innerText || "").trim()).filter(Boolean);
    if (!names.length) return JSON.stringify({ ok: false, loading: true, names: [] });
    const hit = items.find((el) => (el.querySelector(".name")?.innerText || "").trim() === target);
    if (!hit) return JSON.stringify({ ok: false, loading: false, names: names.slice(0, 30) });
    const clickable = hit.querySelector(".name") || hit;
    clickable.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    clickable.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    clickable.click();
    const active = document.querySelector(".conversation-item.active .name")?.innerText?.trim() || null;
    const shopTitle = document.querySelector(".shopName__f8d760, .ww_message .name, .shopInfo .name")?.innerText?.trim() || "";
    return JSON.stringify({ active, shopTitle, loading: false, clicked: true });
  })()`;
  for (let attempt = 0; attempt < 20; attempt++) {
    const raw = await evaluateInPage(wsUrl, expression);
    const result = JSON.parse(raw);
    if (result.active === TARGET_CONVERSATION) return true;
    if (result.clicked) {
      await sleep(1000);
      const snap = JSON.parse(await evaluateInPage(wsUrl, EXTRACT_EXPRESSION));
      if (snap.active === TARGET_CONVERSATION) return true;
      if (snap.messages?.length && (result.shopTitle || "").includes(TARGET_CONVERSATION)) return true;
    }
    await sleep(result.loading ? 2000 : 1500);
  }
  return false;
}

function isLoginPage(page) {
  return page.type === "page" && (
    page.url.includes("loginPop")
    || page.url.includes("login.taobao.com")
    || /登陆|登錄|登录/.test(page.title || "")
  );
}

/** Reward splash 「首次登录领奖励」— clicking 立即登录 starts a fake re-login loop. Dismiss with 下次再说. */
const REWARD_LOGIN_DISMISS_EXPRESSION = `(() => {
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  };
  const body = document.body?.innerText || "";
  const href = location.href || "";
  if (!href.includes("loginPop")) return JSON.stringify({ ok: false, reason: "not-pop" });
  if (!/首次登|领奖励|領獎勵|淘金币|淘金幣|下次再说|下次再說/.test(body)) {
    return JSON.stringify({ ok: false, reason: "not-reward" });
  }
  const btn = [...document.querySelectorAll("button,a,div,span")].find((el) => {
    const t = (el.innerText || "").trim();
    return visible(el) && (/^下次再说$|^下次再說$/.test(t));
  });
  if (!btn) return JSON.stringify({ ok: false, reason: "no-dismiss", sample: body.replace(/\\s+/g, " ").slice(0, 80) });
  btn.click();
  return JSON.stringify({ ok: true, text: (btn.innerText || "").trim() });
})()`;

const LOGIN_CLICK_EXPRESSION = `(() => {
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  };
  const body = document.body?.innerText || "";
  const href = location.href || "";
  let btn = null;
  // Havana confirm-login page (QR + 快速进入) — this is the step that often blocks automation.
  if (href.includes("login.taobao.com") && /快速进入|快速進入/.test(body)) {
    btn = document.querySelector("button.fm-button.fm-submit")
      || [...document.querySelectorAll("button")].find((el) => /^快速进入$|^快速進入$/.test((el.innerText || "").trim()));
  }
  // Real loginPop only — NEVER click 立即登录 on the reward splash (首次登录领奖励); that restarts login.
  if (!btn && href.includes("loginPop") && /立即登/.test(body) && !/首次登|领奖励|領獎勵|下次再说|下次再說/.test(body)) {
    btn = document.querySelector(".login-btn-in");
  }
  if (!btn || !visible(btn)) {
    return JSON.stringify({ ok: false, reason: "no-btn", href: href.slice(0, 80) });
  }
  btn.click();
  return JSON.stringify({ ok: true, text: (btn.innerText || "").trim().replace(/\\s+/g, "") });
})()`;

/** Logged-out home card 「立即登录」on new-home (not the reward loginPop). */
const HOME_LOGIN_CLICK_EXPRESSION = `(() => {
  const visible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  };
  const btn = document.querySelector("[class*='loginButton']")
    || [...document.querySelectorAll("[class*='loginCard'] button, [class*='loginCard'] [class*='cardFooter'], button, a, div, span")]
      .find((el) => visible(el) && /^立即登[录錄入]$/.test((el.innerText || "").trim()));
  if (!btn || !visible(btn)) {
    return JSON.stringify({
      ok: false,
      reason: "no-home-btn",
      hasCard: !!document.querySelector("[class*='loginCard']"),
      sample: (document.body?.innerText || "").replace(/\\s+/g, " ").slice(0, 80)
    });
  }
  btn.click();
  return JSON.stringify({ ok: true, text: (btn.innerText || "").trim().replace(/\\s+/g, ""), className: String(btn.className || "").slice(0, 60) });
})()`;

const HOME_LOGIN_VISIBLE_EXPRESSION = `JSON.stringify({
  visible: (() => {
    const btn = document.querySelector("[class*='loginButton']")
      || [...document.querySelectorAll("[class*='loginCard'] [class*='cardFooter'], [class*='loginCard'] button, button, a, div, span")]
        .find((el) => {
          const t = (el.innerText || "").trim();
          if (!/^立即登[录錄入]$/.test(t)) return false;
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
        });
    return Boolean(btn);
  })()
})`;

const LOGIN_VISIBLE_EXPRESSION = `JSON.stringify({
  visible: (() => {
    const nodes = [
      document.querySelector(".login-btn-in"),
      document.querySelector("button.fm-button.fm-submit"),
      ...document.querySelectorAll("button,a,div")
    ].filter(Boolean);
    return nodes.some((el) => {
      const t = (el.innerText || "").trim();
      if (!(/^立即登[录錄入]$/.test(t) || /^快速进入$/.test(t) || /^快速進入$/.test(t))) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  })()
})`;

function isHomePage(page) {
  const url = page.url || "";
  return page.type === "page" && (
    url.includes("tbhome-client")
    || url.includes("new-home")
    || url.includes("tbhome/pc-growth")
    || (page.title || "") === "首页"
    || (page.title || "") === "首頁"
  );
}

async function isEmptyLoginShell(page) {
  if (!(page.url || "").includes("loginPop")) return false;
  try {
    const raw = await evaluateInPage(page.webSocketDebuggerUrl, `JSON.stringify({
      empty: !(document.body && String(document.body.innerText || "").trim())
    })`);
    return Boolean(JSON.parse(raw).empty);
  } catch {
    return false;
  }
}

async function clickImmediateLogin() {
  let targets;
  try {
    targets = await listDebugPages();
  } catch {
    return false;
  }
  const loginPages = targets.filter(isLoginPage);
  if (!loginPages.length) return false;

  let clicked = false;
  for (const page of loginPages) {
    if (await isEmptyLoginShell(page)) continue;
    if (await isRewardLoginPage(page)) continue;
    try {
      const raw = await evaluateInPage(page.webSocketDebuggerUrl, LOGIN_CLICK_EXPRESSION);
      const result = JSON.parse(raw);
      if (result.ok) {
        log(`已自動點「${result.text || "登入"}」`);
        clicked = true;
        break;
      }
    } catch {
      // popup may already be closing
    }
  }
  if (!clicked) return false;

  // After login the app may briefly restart; wait for debug port and for login buttons to disappear.
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    try {
      await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`, { signal: AbortSignal.timeout(2000) });
      const pages = await listDebugPages();
      const pops = pages.filter(isLoginPage);
      if (!pops.length) return true;
      let anyVisible = false;
      for (const pop of pops) {
        if (await isEmptyLoginShell(pop) || await isRewardLoginPage(pop)) continue;
        const state = JSON.parse(await evaluateInPage(pop.webSocketDebuggerUrl, LOGIN_VISIBLE_EXPRESSION));
        if (state.visible) anyVisible = true;
      }
      if (!anyVisible) return true;
    } catch {
      // port down while app settles after login
    }
  }
  return true;
}

async function homeLoginCardVisible() {
  try {
    const pages = (await listDebugPages()).filter(isHomePage);
    for (const page of pages) {
      const state = JSON.parse(await evaluateInPage(page.webSocketDebuggerUrl, HOME_LOGIN_VISIBLE_EXPRESSION));
      if (state.visible) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

async function clickHomeLoginCard() {
  let targets;
  try {
    targets = await listDebugPages();
  } catch {
    return false;
  }
  for (const page of targets.filter(isHomePage)) {
    try {
      const raw = await evaluateInPage(page.webSocketDebuggerUrl, HOME_LOGIN_CLICK_EXPRESSION);
      const result = JSON.parse(raw);
      if (result.ok) {
        log(`已自動點首頁「${result.text || "立即登录"}」`);
        return true;
      }
    } catch {
      // page may be navigating
    }
  }
  return false;
}

async function loginPopupVisibleNow() {
  try {
    const pages = await listDebugPages();
    for (const page of pages.filter(isLoginPage)) {
      if (await isEmptyLoginShell(page) || await isRewardLoginPage(page)) continue;
      const state = JSON.parse(await evaluateInPage(page.webSocketDebuggerUrl, LOGIN_VISIBLE_EXPRESSION));
      if (state.visible) return true;
    }
  } catch {
    // ignore
  }
  return false;
}

async function waitForLoginPopup(maxSeconds = 15) {
  for (let i = 0; i < maxSeconds; i++) {
    if (await loginPopupVisibleNow()) return true;
    await sleep(1000);
  }
  return false;
}

/**
 * Only click when a login gate is already visible.
 * Do NOT wait around hoping a popup appears — that used to re-trigger login every poll and drop sessions.
 */
async function hasLoginTab() {
  try {
    const pages = (await listDebugPages()).filter(isLoginPage);
    for (const page of pages) {
      if (await isEmptyLoginShell(page)) continue;
      if (await isRewardLoginPage(page)) continue;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function clearLoginGates({ force = false } = {}) {
  const now = Date.now();
  const homeLogin = await homeLoginCardVisible();
  const loginTab = await hasLoginTab();
  const visible = await loginPopupVisibleNow();
  if (!homeLogin && !loginTab && !visible) {
    return { clicked: false, cleared: true, cooling: false };
  }
  if (!force && now < loginClickCooldownUntil) {
    log(`登入冷卻中（還有 ${Math.ceil((loginClickCooldownUntil - now) / 1000)} 秒），先不自動點，請手動完成登入`);
    return { clicked: false, cleared: false, cooling: true };
  }
  // Avoid hammering 快速进入 every 15s while the Havana page is still open.
  if (!force && lastLoginClickAt && now - lastLoginClickAt < 90 * 1000) {
    return { clicked: false, cleared: false, cooling: false };
  }

  let clicked = false;
  try {
    // Step 0: logged-out home card → opens Havana / confirm-login.
    if (homeLogin && await clickHomeLoginCard()) {
      clicked = true;
      lastLoginClickAt = Date.now();
      await waitForLoginPopup(12);
    }
    if (await clickImmediateLogin()) {
      clicked = true;
      lastLoginClickAt = Date.now();
    }
    // Second step may appear after the first click (立即登录 → 快速进入).
    if (await waitForLoginPopup(8)) {
      if (await clickImmediateLogin()) {
        clicked = true;
        lastLoginClickAt = Date.now();
      }
    }
  } catch (error) {
    log(`自動登入點擊失敗：${error.message}`);
  }

  const stillHome = await homeLoginCardVisible();
  const stillVisible = await loginPopupVisibleNow();
  const stillTab = await hasLoginTab();
  const still = stillHome || stillVisible || stillTab;
  if (still) {
    loginClickCooldownUntil = Date.now() + LOGIN_CLICK_COOLDOWN_MS;
    log(`自動登入未清掉擋路，進入 ${Math.round(LOGIN_CLICK_COOLDOWN_MS / 60000)} 分鐘冷卻，請手動點「快速进入」或掃碼`);
  } else if (clicked) {
    loginClickCooldownUntil = 0;
  }
  return { clicked, cleared: !still, cooling: still };
}

async function ensureTargetConversation(found) {
  if (!found?.page) return found;
  if (found.info?.active === TARGET_CONVERSATION) return found;
  try {
    const snapshot = JSON.parse(await evaluateInPage(found.page.webSocketDebuggerUrl, EXTRACT_EXPRESSION));
    if (snapshot.active === TARGET_CONVERSATION) return found;
    log(`對話不是「${TARGET_CONVERSATION}」，正在自動切換…`);
    if (await selectTargetConversation(found.page.webSocketDebuggerUrl)) {
      log(`已切到「${TARGET_CONVERSATION}」`);
      return await findChatPage();
    }
    log(`自動切換對話失敗，目前請手動點「${TARGET_CONVERSATION}」`);
  } catch (error) {
    log(`檢查對話失敗：${error.message}`);
  }
  return found;
}

async function ensureChatReady() {
  let probe = await probeTaobao();
  if (probe.error === "TAOBAO_NOT_RUNNING" || probe.error === "TAOBAO_SHELL_ONLY") {
    if (!(await relaunchTaobaoDesktop(probe.error === "TAOBAO_SHELL_ONLY" ? "shell" : "closed"))) {
      return { error: "TAOBAO_NOT_RUNNING" };
    }
    await sleep(4000);
  }

  // Dismiss reward splash first. Clicking its「立即登录」was restarting Havana login every poll.
  await dismissRewardLoginPops();

  // Prefer an already-usable chat tab. Do not poke real login gates first — that was dropping sessions.
  let found = await findChatPage();
  if (found.page && found.info?.convCount > 0 && !found.info?.loggedOut) {
    await closeOrphanLoginPages();
    const blockers = await detectCaptureBlockers({ ignoreOrphanLogin: true });
    if (blockers) {
      log(`偵測到擋路：${blockers.detail}`);
      return { error: blockers.kind === "update" ? "NEED_UPDATE" : "NEED_MANUAL_LOGIN", detail: blockers.detail };
    }
    return ensureTargetConversation(found);
  }

  const gate = await clearLoginGates();
  if (!gate.cleared) {
    const detail = "淘寶需手動登入";
    log(`偵測到擋路：${detail}`);
    return { error: "NEED_MANUAL_LOGIN", detail };
  }

  const blockers = await detectCaptureBlockers();
  if (blockers) {
    log(`偵測到擋路：${blockers.detail}`);
    if (blockers.kind !== "update") {
      loginClickCooldownUntil = Math.max(loginClickCooldownUntil, Date.now() + LOGIN_CLICK_COOLDOWN_MS);
    }
    return { error: blockers.kind === "update" ? "NEED_UPDATE" : "NEED_MANUAL_LOGIN", detail: blockers.detail };
  }

  found = await findChatPage();
  if (found.error === "TAOBAO_NOT_RUNNING") {
    if (await relaunchTaobaoDesktop("closed")) {
      await sleep(4000);
      await clearLoginGates({ force: true });
      found = await findChatPage();
    }
  } else {
    probe = await probeTaobao();
    if (probe.error === "TAOBAO_SHELL_ONLY" && await relaunchTaobaoDesktop("shell")) {
      await sleep(4000);
      await clearLoginGates({ force: true });
      found = await findChatPage();
    }
  }

  if (found.page && found.info?.convCount > 0) {
    return ensureTargetConversation(found);
  }

  if (found.error === "CHAT_NOT_OPEN") {
    log("聊天頁未開啟，正在自動打開消息…");
    try {
      if (await openChatPageViaNavigate()) {
        found = await findChatPage();
      } else {
        const again = await probeTaobao();
        if (again.error === "TAOBAO_SHELL_ONLY" || again.error === "TAOBAO_NOT_RUNNING") {
          if (await relaunchTaobaoDesktop(again.error === "TAOBAO_SHELL_ONLY" ? "shell" : "closed")) {
            await sleep(4000);
            await clearLoginGates({ force: true });
            return await findChatPage();
          }
        }
        log("自動打開聊天頁失敗，請在淘寶點「消息」");
        return found;
      }
    } catch (error) {
      log(`自動打開聊天頁失敗：${error.message}`);
      const again = await probeTaobao();
      if (again.error && await relaunchTaobaoDesktop(again.error === "TAOBAO_SHELL_ONLY" ? "shell" : "closed")) {
        await sleep(4000);
        await clearLoginGates({ force: true });
        return await findChatPage();
      }
      return found;
    }
  }
  if (!found.page) return found;
  return ensureTargetConversation(found);
}

function evaluateInPage(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error("DevTools 逾時"));
    }, 30000);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
    });
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      if (msg.error || msg.result?.exceptionDetails) reject(new Error("頁面讀取失敗"));
      else resolve(msg.result.result.value);
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("DevTools 連線失敗"));
    });
  });
}

async function postToBackend(endpoint, body, secret) {
  const res = await fetch(`${BACKEND_URL}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status, code: json.error });
  return json;
}

function postMessages(messages, secret) {
  return postToBackend("/api/inbox/messages", { messages, conversation: TARGET_CONVERSATION }, secret);
}

async function postHeartbeat(secret, payload) {
  try {
    await postToBackend("/api/inbox/heartbeat", {
      ok: payload.ok !== false,
      detail: String(payload.detail || "").slice(0, 200),
      conversation: String(payload.conversation || TARGET_CONVERSATION).slice(0, 100)
    }, secret);
  } catch (error) {
    if (error.status === 401) log("密鑰錯誤：請執行 node taobao-desktop-sync.mjs --set-secret");
    // heartbeat must not stop the sync loop
  }
}

// Calls Taobao's own mtop API from inside a logged-in Taobao page, so the app's cookies and signing are reused.
async function mtopRequest(wsUrl, options) {
  const expression = `new Promise((resolve) => {
    if (!window.lib || !window.lib.mtop) return resolve(JSON.stringify({ err: "NO_MTOP" }));
    window.lib.mtop.request(${JSON.stringify(options)})
      .then((r) => resolve(JSON.stringify({ ok: r })))
      .catch((e) => resolve(JSON.stringify({ err: e })));
  })`;
  const result = JSON.parse(await evaluateInPage(wsUrl, expression));
  if (result.err) {
    const ret = Array.isArray(result.err?.ret) ? result.err.ret.join(",") : String(result.err);
    throw new Error(`淘寶介面錯誤 ${options.api}：${ret}`);
  }
  return result.ok;
}

async function fetchShippedOrders(wsUrl) {
  const orders = [];
  for (let page = 1; page <= ORDER_MAX_PAGES; page++) {
    const res = await mtopRequest(wsUrl, {
      api: "mtop.taobao.order.queryboughtlistv2",
      v: "1.0",
      ecode: 1,
      type: "GET",
      timeout: 15000,
      data: { tabCode: "waitConfirm", page, OrderType: "OrderList", appName: "tborder", appVersion: "3.0", condition: JSON.stringify({ version: "1.0.0" }) }
    });
    const result = JSON.parse(res.data.result);
    (result.mainOrders || []).forEach((order) => {
      orders.push({
        id: String(order.id),
        seller: order.seller?.nick || "",
        titles: (order.subOrders || []).map((sub) => sub.itemInfo?.title || "").filter(Boolean)
      });
    });
    if (page >= Number(result.page?.totalPage || 1)) break;
  }
  return orders;
}

async function queryLogistics(wsUrl, params) {
  const res = await mtopRequest(wsUrl, {
    api: "mtop.taobao.logistics.detailorlist.query",
    v: "1.0",
    timeout: 15000,
    ttid: "#t#ip##_h5_web_default",
    data: params
  });
  return res.data || {};
}

// One order may ship in several packages; Taobao then returns a package list instead of a single trace.
async function getTrackingNumbers(wsUrl, orderId) {
  const detail = await queryLogistics(wsUrl, { orderId });
  const blocks = Object.values(detail.data || {});
  if (detail.endpoint?.page !== "logisticsPackageList") {
    const company = blocks.find((block) => block?.tag === "popupBodyCompony");
    const mailNo = company?.fields?.mailNo;
    return mailNo ? [mailNo] : [];
  }

  const numbers = [];
  for (const block of blocks.filter((b) => b?.tag === "pakcage" || b?.tag === "package")) {
    const query = String(block.fields?.rightBtnUrl || "").split("?")[1] || "";
    const params = Object.fromEntries(new URLSearchParams(query));
    if (params.mailNo) {
      numbers.push(params.mailNo);
      continue;
    }
    if (!params.orderId) continue;
    await sleep(ORDER_DETAIL_DELAY_MS);
    const sub = await queryLogistics(wsUrl, { orderId: params.orderId, logisticsOrderId: params.logisticsOrderId });
    const company = Object.values(sub.data || {}).find((b) => b?.tag === "popupBodyCompony");
    if (company?.fields?.mailNo) numbers.push(company.fields.mailNo);
  }
  return [...new Set(numbers)];
}

function shortRemark(titles) {
  return titles.join("、").replace(/\s+/g, " ").trim().slice(0, REMARK_MAX_CHARS);
}

async function syncOrders() {
  const secret = getSecret();
  if (!secret) return;
  const found = await findChatPage();
  if (found.error) {
    log("略過訂單檢查：淘寶桌面版沒有開或沒登入");
    return false;
  }
  const wsUrl = found.page.webSocketDebuggerUrl;

  const orders = (await fetchShippedOrders(wsUrl))
    .filter((order) => !seenOrders.has(order.id) && !EXCLUDED_SELLERS.has(order.seller));
  if (!orders.length) {
    log("淘寶訂單檢查完成｜沒有新發貨的訂單");
    return true;
  }

  const parcels = [];
  const resolvedOrderIds = [];
  for (const order of orders) {
    await sleep(ORDER_DETAIL_DELAY_MS);
    try {
      const numbers = await getTrackingNumbers(wsUrl, order.id);
      // Orders without a tracking number are virtual goods or "no logistics needed"; never revisit them.
      numbers.forEach((tracking) => parcels.push({ tracking, remark: shortRemark(order.titles), order_id: order.id }));
      resolvedOrderIds.push(order.id);
    } catch (error) {
      log(`查詢訂單 ${order.id} 物流失敗：${error.message}`);
    }
  }

  return submitParcels("淘寶", parcels, resolvedOrderIds, secret);
}

async function submitParcels(label, parcels, resolvedOrderIds, secret) {
  if (parcels.length) {
    try {
      const result = await postToBackend("/api/inbox/orders", { owner: ORDER_OWNER, orders: parcels }, secret);
      log(`${label}訂單檢查完成｜新增單號 ${result.added || 0} 筆，已存在 ${result.existing || 0} 筆`);
    } catch (error) {
      if (error.code === "OWNER_NOT_FOUND") log(`單號分類工具裡找不到件主「${ORDER_OWNER}」`);
      else if (error.status === 401) log("密鑰錯誤：請執行 node taobao-desktop-sync.mjs --set-secret");
      else log(`${label}送出訂單失敗：${error.message}${error.cause ? ` (${error.cause.code || error.cause.message})` : ""}`);
      return false;
    }
  } else {
    log(`${label}訂單檢查完成｜${resolvedOrderIds.length} 筆新訂單都沒有快遞單號`);
  }

  resolvedOrderIds.forEach((id) => seenOrders.add(id));
  saveState();
  return true;
}

// 1688 runs in a dedicated Chrome profile (Chrome, unlike the Taobao app, can open background tabs over CDP).
class ChromeSession {
  static async open(url) {
    const version = await (await fetch(`http://127.0.0.1:${CHROME_1688_PORT}/json/version`, { signal: AbortSignal.timeout(5000) })).json();
    const session = new ChromeSession(new WebSocket(version.webSocketDebuggerUrl));
    await new Promise((resolve, reject) => {
      session.ws.addEventListener("open", resolve, { once: true });
      session.ws.addEventListener("error", () => reject(new Error("Chrome 連線失敗")), { once: true });
    });
    const created = await session.send("Target.createTarget", { url, background: true });
    session.targetId = created.targetId;
    session.sessionId = (await session.send("Target.attachToTarget", { targetId: session.targetId, flatten: true })).sessionId;
    return session;
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      const handler = msg.id && this.pending.get(msg.id);
      if (!handler) return;
      this.pending.delete(msg.id);
      if (msg.error) handler.reject(new Error(msg.error.message));
      else handler.resolve(msg.result);
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Chrome 逾時：${method}`));
      }, 30000);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); }
      });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, this.sessionId);
    if (result.exceptionDetails) throw new Error("1688 頁面執行失敗");
    return result.result.value;
  }

  async close() {
    try {
      if (this.targetId) await this.send("Target.closeTarget", { targetId: this.targetId });
    } catch {
      // tab may already be gone
    }
    this.ws.close();
  }
}

async function mtop1688(session, api, data) {
  const raw = await session.evaluate(`new Promise((resolve) => {
    if (!window.lib || !window.lib.mtop) return resolve(JSON.stringify({ err: "NO_MTOP" }));
    window.lib.mtop.request({ api: ${JSON.stringify(api)}, v: "1.0", ecode: 1, type: "GET", dataType: "json", valueType: "string", timeout: 15000, data: ${JSON.stringify(data)} })
      .then((r) => resolve(JSON.stringify({ ok: r })))
      .catch((e) => resolve(JSON.stringify({ err: e })));
  })`);
  const result = JSON.parse(raw);
  if (result.err) {
    const ret = Array.isArray(result.err?.ret) ? result.err.ret.join(",") : JSON.stringify(result.err);
    throw new Error(`1688 介面錯誤 ${api}：${ret}`);
  }
  return result.ok;
}

async function waitFor1688Page(session) {
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const state = JSON.parse(await session.evaluate(`JSON.stringify({ host: location.host, ready: !!(window.lib && window.lib.mtop) })`));
    if (/login/i.test(state.host)) return "LOGGED_OUT";
    if (state.ready) return "READY";
  }
  return "TIMEOUT";
}

async function open1688LoginInVisibleChrome() {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${CHROME_1688_PORT}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
    const page = (targets || []).find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!page) return false;
    await cdpCall(page.webSocketDebuggerUrl, "Page.navigate", { url: ORDER_1688_LOGIN_URL });
    log("已打開 1688 登入／驗證頁，請在同步專用 Chrome 完成登入");
    return true;
  } catch (error) {
    log(`無法打開 1688 登入頁：${error.message}`);
    return false;
  }
}

function mark1688SessionExpired(detail = "1688需重新登入") {
  last1688Error = detail;
  return open1688LoginInVisibleChrome();
}

async function sync1688Orders() {
  const secret = getSecret();
  if (!secret) return;

  let session;
  try {
    session = await ChromeSession.open(ORDER_1688_LIST_URL);
  } catch {
    log("略過 1688：同步專用 Chrome 沒有開（點桌面「淘寶同步」捷徑或重新登入 Windows）");
    last1688Error = "1688 Chrome沒開";
    return false;
  }

  try {
    const pageState = await waitFor1688Page(session);
    if (pageState === "LOGGED_OUT") {
      log("1688 已登出：請在同步專用 Chrome 重新登入 1688");
      await mark1688SessionExpired("1688需重新登入");
      return false;
    }
    if (pageState !== "READY") {
      log("1688 訂單頁載入逾時");
      last1688Error = "1688頁面逾時";
      return false;
    }

    const orders = [];
    for (let page = 1; page <= ORDER_1688_MAX_PAGES; page++) {
      let res;
      try {
        res = await mtop1688(session, "mtop.1688.trading.dataline.service", {
          serviceId: "OrderListDataLineService.buyerOrderList",
          param: JSON.stringify({ page, pageSize: 20 })
        });
      } catch (error) {
        if (/SESSION_EXPIRED|Session过期|Session過期|FAIL_SYS_SESSION/i.test(error.message)) {
          log("1688 Session 已過期：請在同步專用 Chrome 完成身份驗證／重新登入");
          await mark1688SessionExpired("1688需重新登入");
          return false;
        }
        throw error;
      }
      const payload = res.data?.data?.result ?? res.data?.result;
      const list = typeof payload === "string" ? JSON.parse(payload) : payload;
      const rows = list?.data?.data || [];
      rows.forEach((row) => orders.push({
        id: `1688:${row.idStr || row.id}`,
        orderId: String(row.idStr || row.id),
        status: row.status,
        titles: (row.orderEntries || []).map((entry) => entry.productName || "").filter(Boolean)
      }));
      if (page >= Number(list?.data?.pages || 1)) break;
      await sleep(ORDER_DETAIL_DELAY_MS);
    }

    // Include recent unseen "success" too: during a Session outage an order can leave
    // waitbuyerreceive before we ever see it, and would otherwise be missed forever.
    const fresh = orders.filter((order) => (
      (order.status === "waitbuyerreceive" || order.status === "success")
      && !seenOrders.has(order.id)
    ));
    if (!fresh.length) {
      log("1688 訂單檢查完成｜沒有新發貨的訂單");
      last1688Error = "";
      return true;
    }

    const trace = await mtop1688(session, "mtop.1688.MtopLgtTraceService.queryTrace", { orderIds: fresh.map((o) => o.orderId).join(",") });
    const traceResult = typeof trace.data?.result === "string" ? JSON.parse(trace.data.result) : trace.data?.result;
    const traceByOrder = new Map((traceResult || []).map((item) => [String(item.orderId), item.trace || []]));
    const parcels = [];
    const resolved = [];
    // waitbuyerreceive without mailNo: retry later. success without mailNo: mark seen (no logistics / too old).
    fresh.forEach((order) => {
      const numbers = [...new Set((traceByOrder.get(order.orderId) || []).map((t) => t.mailNo).filter(Boolean))];
      if (!numbers.length) {
        if (order.status === "success") resolved.push(order.id);
        return;
      }
      numbers.forEach((tracking) => parcels.push({ tracking, remark: shortRemark(order.titles), order_id: order.orderId }));
      resolved.push(order.id);
    });
    const submitted = await submitParcels("1688 ", parcels, resolved, secret);
    last1688Error = "";
    return submitted;
  } finally {
    await session.close();
  }
}

async function maybeSyncOrders() {
  if (Date.now() - lastOrderCheck < ORDER_POLL_MS) return;
  let ok = true;
  for (const job of [syncOrders, sync1688Orders]) {
    try {
      if ((await job()) === false) ok = false;
    } catch (error) {
      ok = false;
      log(`訂單檢查錯誤：${error.message}`);
      if (/SESSION_EXPIRED|Session过期|Session過期|FAIL_SYS_SESSION/i.test(error.message)) {
        await mark1688SessionExpired("1688需重新登入");
      }
    }
  }
  lastOrderCheck = ok ? Date.now() : Date.now() - ORDER_POLL_MS + ORDER_RETRY_MS;
  saveState();
}

const state = readJson(STATE_FILE, {});
let sentIds = new Set(state.sentIds || []);
let seenOrders = new Set(state.seenOrders || []);
let lastOrderCheck = Number(state.lastOrderCheck || 0);

function saveState() {
  sentIds = new Set([...sentIds].slice(-MAX_REMEMBERED_IDS));
  seenOrders = new Set([...seenOrders].slice(-MAX_REMEMBERED_IDS));
  writeJson(STATE_FILE, { sentIds: [...sentIds], seenOrders: [...seenOrders], lastOrderCheck });
}

function rememberSent(ids) {
  ids.forEach((id) => sentIds.add(id));
  saveState();
}

async function syncOnce() {
  const secret = getSecret();
  if (!secret) {
    log("尚未設定密鑰：請執行 node taobao-desktop-sync.mjs --set-secret");
    return;
  }

  try {
    await sendCtbcTaobaoDebits({ log, secret });
  } catch (error) {
    log(`中國信託扣款未送出：${error.message}`);
  }

  let found = await ensureChatReady();
  if (found.error === "TAOBAO_NOT_RUNNING") {
    log("淘寶桌面版沒有以同步模式執行（找不到除錯埠）");
    await postHeartbeat(secret, { ok: false, detail: "淘寶桌面沒開著" });
    return;
  }
  if (found.error === "NEED_MANUAL_LOGIN" || found.error === "NEED_UPDATE") {
    log(found.detail || "淘寶需手動處理更新／登入");
    await postHeartbeat(secret, { ok: false, detail: found.detail || "淘寶需手動登入" });
    return;
  }
  if (found.error === "CHAT_NOT_OPEN" || !found.page) {
    log("聊天頁未開啟，嘗試回首頁再進消息…");
    const recovered = await recoverChatViaHomeAndMessages(secret);
    if (!recovered.ok || !recovered.found?.page) {
      await postHeartbeat(secret, { ok: false, detail: recovered.detail || "還沒打開消息頁" });
      return;
    }
    found = recovered.found;
  }

  // Chat is usable; ignore leftover login tabs without a visible gate (those were causing false yellow).
  const blockers = await detectCaptureBlockers({ ignoreOrphanLogin: true });
  if (blockers) {
    log(`畫面仍有擋路：${blockers.detail}`);
    await postHeartbeat(secret, { ok: false, detail: blockers.detail });
    return;
  }
  await closeOrphanLoginPages();

  // After relaunch/login the IM list often stays mid-history (e.g. stuck on 11/7 while phone has today's inbound).
  await scrollChatToLatest(found.page.webSocketDebuggerUrl);
  let snapshot = JSON.parse(await evaluateInPage(found.page.webSocketDebuggerUrl, EXTRACT_EXPRESSION));
  if (snapshot.active !== TARGET_CONVERSATION) {
    const tip = snapshot.active
      ? `開到別的聊天（${snapshot.active}），回首頁再進消息…`
      : "聊天室還沒選好，回首頁再進消息…";
    log(tip);
    const recovered = await recoverChatViaHomeAndMessages(secret);
    if (recovered.ok && recovered.snapshot) {
      found = recovered.found;
      snapshot = recovered.snapshot;
    } else {
      await postHeartbeat(secret, {
        ok: false,
        detail: recovered.detail || "聊天室還沒選好",
        conversation: snapshot.active || ""
      });
      return;
    }
  }

  // Blank message pane (active chat but 0 bubbles) means the IM shell froze; rebuild via home→消息.
  const pageInfo = await inspectChatPage(found.page);
  if (pageInfo.active && pageInfo.msgCount === 0) {
    log("聊天室已選但訊息區空白，回首頁再進消息拉最新…");
    const recovered = await recoverChatViaHomeAndMessages(secret);
    if (recovered.ok && recovered.snapshot) {
      found = recovered.found;
      snapshot = recovered.snapshot;
    }
  }

  // Mid-history freeze: re-select sooner than a full day so same-day inbound is not missed.
  const newestTs = snapshot.messages?.[snapshot.messages.length - 1]?.ts || "";
  const newestAgeMs = newestTs ? Date.now() - parseTaobaoLocalMs(newestTs) : Number.POSITIVE_INFINITY;
  const staleDue = Number.isFinite(newestAgeMs) && newestAgeMs > CHAT_STALE_REFRESH_MS;
  if (staleDue && Date.now() - lastStaleRefreshAt >= CHAT_STALE_REFRESH_COOLDOWN_MS) {
    lastStaleRefreshAt = Date.now();
    log(`畫面訊息偏舊（最新 ${newestTs || "無"}），重新點對話拉最新…`);
    await selectTargetConversation(found.page.webSocketDebuggerUrl);
    await sleep(1200);
    await scrollChatToLatest(found.page.webSocketDebuggerUrl);
    snapshot = JSON.parse(await evaluateInPage(found.page.webSocketDebuggerUrl, EXTRACT_EXPRESSION));
  }

  const messages = snapshot.messages.map((m) => ({ id: `${m.ts}|${m.text}`, ts: m.ts, sender: m.sender, self: m.self, text: m.text }));
  const unsent = messages.filter((m) => !sentIds.has(m.id));
  if (!unsent.length) {
    log(`運作中｜畫面 ${messages.length} 則，沒有新訊息`);
    if (last1688Error) {
      await postHeartbeat(secret, { ok: false, detail: last1688Error });
    } else {
      await postHeartbeat(secret, { ok: true, detail: `畫面 ${messages.length} 則` });
    }
    return;
  }

  try {
    const result = await postMessages(unsent, secret);
    rememberSent(unsent.map((m) => m.id));
    log(`送出 ${unsent.length} 則｜入庫 ${result.inbound || 0}、待出貨 ${result.quotes || 0}、台灣單號 ${result.taiwan || 0}`);
    if (last1688Error) {
      await postHeartbeat(secret, { ok: false, detail: last1688Error });
    } else {
      await postHeartbeat(secret, { ok: true, detail: `剛送出 ${unsent.length} 則` });
    }
  } catch (error) {
    if (error.status === 401) log("密鑰錯誤：請執行 node taobao-desktop-sync.mjs --set-secret");
    else log(`送出失敗：${error.message}`);
    await postHeartbeat(secret, { ok: false, detail: `送出失敗：${error.message}` });
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--set-secret")) return setSecret();
  if (args.includes("--once")) return syncOnce();
  if (args.includes("--ensure")) {
    const found = await ensureChatReady();
    console.log(JSON.stringify(found.error ? found : { ok: true, url: found.page.url }));
    return;
  }
  if (args.includes("--orders")) {
    await syncOrders();
    await sync1688Orders();
    return;
  }

  log(`常駐同步啟動（聊天每 ${POLL_MS / 1000} 秒、訂單每 ${ORDER_POLL_MS / 60000} 分鐘；淘寶關掉會自動重開並進捷豹對話）`);
  for (;;) {
    try {
      await syncOnce();
    } catch (error) {
      log(`同步錯誤：${error.message}`);
    }
    await maybeSyncOrders();
    await sleep(POLL_MS);
  }
}

main();
