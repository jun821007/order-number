const EMPTY_DATA = { friends: [], taiwan_parcel_groups: [] };

const rawConfig = window.ORDER_TOOL_CONFIG || {};
const backendConfig = {
  baseUrl: (rawConfig.backend?.baseUrl || "").trim(),
  loadPath: rawConfig.backend?.loadPath || "/api/order-tool/data",
  savePath: rawConfig.backend?.savePath || "/api/order-tool/data",
  saveMethod: rawConfig.backend?.saveMethod || "PUT",
  responseDataField: rawConfig.backend?.responseDataField || "",
  requestDataField: rawConfig.backend?.requestDataField || "",
  headers: rawConfig.backend?.headers || {}
};
const AUTH_TOKEN_STORAGE_KEY = "order_tool_auth_token";

const els = {
  friendList: document.getElementById("friendList"),
  friendListToggleArea: document.getElementById("friendListToggleArea"),
  friendListStateText: document.getElementById("friendListStateText"),
  friendListBody: document.getElementById("friendListBody"),
  addFriendBtn: document.getElementById("addFriendBtn"),
  backHomeBtn: document.getElementById("backHomeBtn"),
  emptyState: document.getElementById("emptyState"),
  friendPanel: document.getElementById("friendPanel"),

  manualToolsCard: document.getElementById("manualToolsCard"),
  manualToolsBody: document.getElementById("manualToolsBody"),
  manualToolsStateText: document.getElementById("manualToolsStateText"),
  bulkInput: document.getElementById("bulkInput"),
  bulkFriendSelect: document.getElementById("bulkFriendSelect"),
  bulkAddBtn: document.getElementById("bulkAddBtn"),

  bulkInboundInput: document.getElementById("bulkInboundInput"),
  bulkInboundPriority: document.getElementById("bulkInboundPriority"),
  bulkInboundBtn: document.getElementById("bulkInboundBtn"),
  copyBulkInboundResultBtn: document.getElementById("copyBulkInboundResultBtn"),
  copyBulkInboundWeightTrackingRemarkBtn: document.getElementById("copyBulkInboundWeightTrackingRemarkBtn"),
  bulkInboundResult: document.getElementById("bulkInboundResult"),

  shipCard: document.getElementById("shipCard"),
  shipBody: document.getElementById("shipBody"),
  bulkShipInput: document.getElementById("bulkShipInput"),
  bulkShipTaiwanInput: document.getElementById("bulkShipTaiwanInput"),
  bulkShipBtn: document.getElementById("bulkShipBtn"),
  copyBulkShipResultBtn: document.getElementById("copyBulkShipResultBtn"),
  bulkShipResult: document.getElementById("bulkShipResult"),

  searchInput: document.getElementById("searchInput"),
  ownerFilter: document.getElementById("ownerFilter"),
  statusFilter: document.getElementById("statusFilter"),
  priorityFilter: document.getElementById("priorityFilter"),
  selectAll: document.getElementById("selectAll"),
  selectAllMobile: document.getElementById("selectAllMobile"),
  selectedCountText: document.getElementById("selectedCountText"),
  selectedCountTopText: document.getElementById("selectedCountTopText"),
  parcelTbody: document.getElementById("parcelTbody"),
  parcelCardList: document.getElementById("parcelCardList"),
  parcelCountText: document.getElementById("parcelCountText"),
  markArrivedBtn: document.getElementById("markArrivedBtn"),
  markShippedBtn: document.getElementById("markShippedBtn"),
  copyChinaBtn: document.getElementById("copyChinaBtn"),
  copyChinaRemarkBtn: document.getElementById("copyChinaRemarkBtn"),
  copyTaiwanBtn: document.getElementById("copyTaiwanBtn"),

  shippedTitle: document.getElementById("shippedTitle"),
  shippedTaiwanSearch: document.getElementById("shippedTaiwanSearch"),
  shippedSummaryList: document.getElementById("shippedSummaryList"),

  persistenceBadge: document.getElementById("persistenceBadge"),
  friendMenuBtn: document.getElementById("friendMenuBtn"),
  logoutBtn: document.getElementById("logoutBtn"),
  sidebar: document.getElementById("sidebar"),
  sidebarBackdrop: document.getElementById("sidebarBackdrop"),
  toast: document.getElementById("toast"),
  inboxCard: document.getElementById("inboxCard"),
  inboxPendingList: document.getElementById("inboxPendingList"),
  inboxLogList: document.getElementById("inboxLogList"),
  inboxSyncStatus: document.getElementById("inboxSyncStatus"),
  inboxSyncDetail: document.getElementById("inboxSyncDetail"),
  taobaoSyncStatus: document.getElementById("taobaoSyncStatus"),
  lineSyncStatus: document.getElementById("lineSyncStatus"),
  inboxLineSyncStatus: document.getElementById("inboxLineSyncStatus"),
  authOverlay: document.getElementById("authOverlay"),
  loginUsername: document.getElementById("loginUsername"),
  loginPassword: document.getElementById("loginPassword"),
  loginRemember: document.getElementById("loginRemember"),
  loginBtn: document.getElementById("loginBtn"),
  authError: document.getElementById("authError")
};

const state = {
  data: { ...EMPTY_DATA },
  selectedFriendId: null,
  bulkTargetFriendId: "",
  selectedParcelIds: new Set(),
  saveQueue: Promise.resolve(),
  syncBase: null,
  serverVersion: null,
  saving: false,
  syncing: false,
  pendingSyncRender: false,
  inbox: { pending: [], log: [], sync: null, syncLine: null },
  trackingStatus: { items: {}, fetchedAt: 0 },
  shippedCollapsed: true,
  openShippedMonths: new Set(),
  friendListCollapsed: true,
  manualToolsCollapsed: true,
  shipCollapsed: true,
  tableOwnerFilter: "all",
  bulkInboundCopyText: "",
  bulkInboundCopyWeightTrackingRemarkText: "",
  bulkShipCopyText: "",
  authReady: false,
  sidebarMenuOpen: false,
  shippingEditingIds: new Set(),
  shippingCreateFormKeys: new Set()
};

const STATUS_LABEL = {
  pending_arrival: "未到集運倉",
  arrived_at_warehouse: "已到集運倉",
  shipped_to_taiwan: "已出轉運台灣"
};

function buildStatusOptions(selected) {
  return ["pending_arrival", "arrived_at_warehouse", "shipped_to_taiwan"]
    .map((value) => `<option value="${value}" ${value === selected ? "selected" : ""}>${STATUS_LABEL[value]}</option>`)
    .join("");
}

function getStatusSelectClass(status) {
  return `status-select status-select-${status}`;
}

function parseTaiwanTrackingIds(raw) {
  const lf = String.fromCharCode(10);
  const cr = String.fromCharCode(13);
  const normalized = (raw || "")
    .replaceAll("，", ",")
    .replaceAll(cr, lf);
  const parts = normalized
    .split(",")
    .flatMap((part) => part.split(lf))
    .map((line) => line.trim())
    .filter(Boolean);
  return [...new Set(parts)];
}

const UNSET_TAIWAN_PREFIX = "__UNSET_TW__";

function formatTaiwanTrackingDisplay(raw) {
  return parseTaiwanTrackingIds(raw).join(String.fromCharCode(10));
}

function createUnsetTaiwanTrackingId() {
  return `${UNSET_TAIWAN_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function isUnsetTaiwanTrackingId(value) {
  return (value || "").startsWith(UNSET_TAIWAN_PREFIX);
}

function getTaiwanTrackingDisplayValue(value) {
  if (!value) return "";
  if (isUnsetTaiwanTrackingId(value)) return "未填台灣單號";
  return formatTaiwanTrackingDisplay(value);
}

function normalizeTaiwanTrackingInput(raw) {
  const parsed = parseTaiwanTrackingIds(raw || "");
  return parsed.length ? parsed.join(String.fromCharCode(10)) : createUnsetTaiwanTrackingId();
}

const PRIORITY_LABEL = {
  normal: "一般",
  priority: "急"
};

function uid() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso() {
  return new Date().toISOString();
}

function formatTime(iso) {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("zh-TW", { hour12: false });
}

function formatDateOnly(iso) {
  if (!iso) return "-";
  return new Date(iso).toLocaleDateString("zh-TW");
}

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => els.toast.classList.add("hidden"), 1700);
}

function updatePersistenceBadge() {
  if (!els.persistenceBadge) return;
  els.persistenceBadge.classList.add("hidden");
}

function updateFriendListCollapseUI() {
  els.friendListBody.classList.toggle("hidden", state.friendListCollapsed);
  els.friendListStateText.textContent = state.friendListCollapsed ? "展開" : "收起";
}

function updateSectionCollapseUI() {
  if (els.manualToolsBody) {
    els.manualToolsBody.classList.toggle("hidden", state.manualToolsCollapsed);
  }
  if (els.manualToolsStateText) {
    els.manualToolsStateText.textContent = state.manualToolsCollapsed ? "展開" : "收起";
  }
  if (els.shipBody) els.shipBody.classList.toggle("hidden", state.shipCollapsed);
}

function updateBulkAddAvailability() {
  els.bulkAddBtn.disabled = !state.bulkTargetFriendId;
}

function shouldUseSidebarDrawer() {
  return window.matchMedia("(max-width: 1100px), (min-width: 900px) and (max-width: 1366px) and (orientation: landscape)").matches;
}

function isMobileView() {
  return window.matchMedia("(max-width: 768px)").matches;
}

function updateSidebarMenuUI() {
  const useDrawer = shouldUseSidebarDrawer();
  if (!els.sidebar || !els.sidebarBackdrop) return;

  if (!useDrawer) state.sidebarMenuOpen = false;
  els.sidebar.classList.toggle("open", useDrawer && state.sidebarMenuOpen);
  els.sidebarBackdrop.classList.toggle("hidden", !(useDrawer && state.sidebarMenuOpen));
}

function closeSidebarMenu() {
  if (!state.sidebarMenuOpen) return;
  state.sidebarMenuOpen = false;
  updateSidebarMenuUI();
}

function getEndpoint(path) {
  if (!backendConfig.baseUrl) return "";
  return `${backendConfig.baseUrl.replace(/\/$/, "")}${path}`;
}

function resolvePayloadData(payload, fieldName) {
  if (!fieldName) return payload;
  return payload?.[fieldName];
}

function buildRequestBody(data, fieldName) {
  if (!fieldName) return data;
  return { [fieldName]: data };
}

function normalizeShippingEntry(entry) {
  return {
    id: entry?.id || uid(),
    name: (entry?.name || "").trim(),
    phone: (entry?.phone || "").trim(),
    address: (entry?.address || "").trim()
  };
}

function normalizeShippingList(rawList, fallbackSingle) {
  if (Array.isArray(rawList)) {
    return rawList.map((entry) => normalizeShippingEntry(entry));
  }
  if (fallbackSingle && typeof fallbackSingle === "object") {
    const normalized = normalizeShippingEntry(fallbackSingle);
    if (normalized.name || normalized.phone || normalized.address) return [normalized];
  }
  return [];
}

function normalizeShippingProfiles(rawProfiles) {
  const p = rawProfiles || {};
  return {
    convenience_list: normalizeShippingList(p.convenience_list, p.convenience),
    address_list: normalizeShippingList(p.address_list, p.address)
  };
}

function normalizeDataShape(raw) {
  const friendsRaw = Array.isArray(raw?.friends) ? raw.friends : [];
  const friends = friendsRaw.map((friend) => {
    const shippingProfiles = normalizeShippingProfiles(friend?.shipping_profiles);
    return {
      ...friend,
      parcels: Array.isArray(friend?.parcels) ? friend.parcels : [],
      shipping_profiles: shippingProfiles
    };
  });

  const groupsRaw = Array.isArray(raw?.taiwan_parcel_groups) ? raw.taiwan_parcel_groups : [];
  const groups = groupsRaw.map((group) => ({
    ...group,
    settlement_total_cny: Number.isFinite(Number(group?.settlement_total_cny)) ? Number(group.settlement_total_cny) : null,
    settlement_total_twd: Number.isFinite(Number(group?.settlement_total_twd)) ? Number(group.settlement_total_twd) : null,
    shipping_method: (group?.shipping_method || "").trim(),
    shipping_address: (group?.shipping_address || "").trim()
  }));

  return { friends, taiwan_parcel_groups: groups };
}

function buildHttpError(response, fallbackMessage) {
  const error = new Error(fallbackMessage || `請求失敗(${response.status})`);
  error.status = response.status;
  return error;
}

function setAuthOverlayVisible(visible) {
  if (!els.authOverlay) return;
  els.authOverlay.classList.toggle("hidden", !visible);
}

function setAuthError(message) {
  if (!els.authError) return;
  if (!message) {
    els.authError.textContent = "";
    els.authError.classList.add("hidden");
    return;
  }
  els.authError.textContent = message;
  els.authError.classList.remove("hidden");
}

function setLogoutVisible(visible) {
  if (!els.logoutBtn) return;
  els.logoutBtn.classList.toggle("hidden", !visible);
}

function getStoredAuthToken() {
  try {
    return localStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function setStoredAuthToken(token, remember) {
  try {
    localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    if (!token) return;
    if (remember) localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    else sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
  } catch {
    // ignore storage access issues
  }
}

function clearStoredAuthToken() {
  try {
    localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage access issues
  }
}

function withAuthHeader(baseHeaders = {}) {
  const token = getStoredAuthToken();
  if (!token) return { ...baseHeaders };
  return {
    ...baseHeaders,
    Authorization: `Bearer ${token}`
  };
}

function getAuthEndpoint(path) {
  return getEndpoint(path);
}

async function authRequest(path, options = {}) {
  const url = getAuthEndpoint(path);
  if (!url) throw new Error("請先設定 backend.baseUrl");
  const mergedHeaders = withAuthHeader({
    ...backendConfig.headers,
    ...(options.headers || {})
  });
  const response = await fetch(url, {
    ...options,
    credentials: "include",
    headers: mergedHeaders
  });
  return response;
}

async function checkSession() {
  try {
    const response = await authRequest("/api/auth/session", { method: "GET" });
    if (!response.ok) return false;
    return true;
  } catch {
    return false;
  }
}

async function loginWithPassword() {
  const username = (els.loginUsername?.value || "").trim();
  const password = String(els.loginPassword?.value || "");
  const remember = Boolean(els.loginRemember?.checked);

  if (!username || !password) {
    setAuthError("請輸入帳號與密碼");
    return false;
  }

  const response = await authRequest("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, remember })
  });
  let loginPayload = null;
  try {
    loginPayload = await response.json();
  } catch {
    loginPayload = null;
  }

  if (!response.ok) {
    if (response.status === 401) {
      setAuthError("帳號或密碼錯誤");
      return false;
    }
    if (response.status === 429) {
      setAuthError("嘗試次數過多，請稍後再試");
      return false;
    }
    if (response.status === 503) {
      setAuthError("後端尚未設定登入帳密，請先設定環境變數");
      return false;
    }
    throw buildHttpError(response, `登入失敗(${response.status})`);
  }

  if (loginPayload?.session_token) {
    setStoredAuthToken(loginPayload.session_token, remember);
  }

  setAuthError("");
  if (els.loginPassword) els.loginPassword.value = "";
  return true;
}

async function logoutSession() {
  try {
    await authRequest("/api/auth/logout", { method: "POST" });
  } catch (error) {
    console.error(error);
  }
  clearStoredAuthToken();
  state.authReady = false;
  setLogoutVisible(false);
  setAuthOverlayVisible(true);
  if (els.loginPassword) els.loginPassword.value = "";
}

async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast("已複製");
  } catch {
    toast("複製失敗，請手動複製");
  }
}

async function loadFromBackend() {
  const url = getEndpoint(backendConfig.loadPath);
  if (!url) throw new Error("請先設定 backend.baseUrl");
  const response = await fetch(url, {
    method: "GET",
    headers: withAuthHeader(backendConfig.headers),
    credentials: "include"
  });
  if (!response.ok) throw buildHttpError(response, `讀取失敗(${response.status})`);
  const json = resolvePayloadData(await response.json(), backendConfig.responseDataField);
  return { data: normalizeDataShape(json), version: Number(json?.version) || 0 };
}

function cloneData(data) {
  return JSON.parse(JSON.stringify(data));
}

function sameValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function mergeFields(base, local, server, skipKeys = []) {
  const out = { ...server };
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(local || {}), ...Object.keys(server || {})]);
  keys.forEach((key) => {
    if (skipKeys.includes(key)) return;
    if (sameValue(local?.[key], base?.[key])) return;
    if (local && key in local) out[key] = local[key];
    else delete out[key];
  });
  return out;
}

function mergeById(baseList, localList, serverList, mergeItem) {
  const baseMap = new Map((baseList || []).map((item) => [item.id, item]));
  const localMap = new Map((localList || []).map((item) => [item.id, item]));
  const seen = new Set();
  const result = [];

  (serverList || []).forEach((serverItem) => {
    seen.add(serverItem.id);
    const baseItem = baseMap.get(serverItem.id);
    const localItem = localMap.get(serverItem.id);
    if (!localItem) {
      if (!baseItem) result.push(serverItem);
      return;
    }
    result.push(baseItem ? mergeItem(baseItem, localItem, serverItem) : localItem);
  });

  (localList || []).forEach((localItem) => {
    if (seen.has(localItem.id)) return;
    const baseItem = baseMap.get(localItem.id);
    if (baseItem && sameValue(baseItem, localItem)) return;
    result.push(localItem);
  });

  return result;
}

function mergeIdArray(base = [], local = [], server = []) {
  const removed = new Set(base.filter((id) => !local.includes(id)));
  const added = local.filter((id) => !base.includes(id));
  const out = server.filter((id) => !removed.has(id));
  added.forEach((id) => {
    if (!out.includes(id)) out.push(id);
  });
  return out;
}

// Three-way merge: keep this device's changes since the last sync on top of the server's latest data.
function mergeData(base, local, server) {
  return {
    friends: mergeById(base.friends, local.friends, server.friends, (b, l, s) => ({
      ...mergeFields(b, l, s, ["parcels"]),
      parcels: mergeById(b.parcels, l.parcels, s.parcels, (pb, pl, ps) => mergeFields(pb, pl, ps))
    })),
    taiwan_parcel_groups: mergeById(base.taiwan_parcel_groups, local.taiwan_parcel_groups, server.taiwan_parcel_groups, (b, l, s) => ({
      ...mergeFields(b, l, s, ["china_tracking_ids"]),
      china_tracking_ids: mergeIdArray(b.china_tracking_ids, l.china_tracking_ids, s.china_tracking_ids)
    }))
  };
}

function applyServerSnapshot(serverRaw) {
  const server = normalizeDataShape(serverRaw);
  const base = state.syncBase || server;
  state.data = mergeData(base, state.data, server);
  state.syncBase = cloneData(server);
  state.serverVersion = Number(serverRaw?.version) || 0;
  cleanupTaiwanGroups();
  recalcGroupWeights();
  if (state.selectedFriendId && !state.data.friends.some((f) => f.id === state.selectedFriendId)) {
    state.selectedFriendId = state.data.friends[0]?.id || null;
  }
}

function isUserEditing() {
  if (state.shippingEditingIds.size || state.shippingCreateFormKeys.size) return true;
  const el = document.activeElement;
  if (!el || !["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) return false;
  return Boolean(el.closest("#friendList, #parcelTbody, #parcelCardList, #shippedSummaryList"));
}

function renderAfterSync() {
  if (isUserEditing()) {
    state.pendingSyncRender = true;
    return;
  }
  state.pendingSyncRender = false;
  render();
}

async function saveToBackend() {
  const url = getEndpoint(backendConfig.savePath);
  if (!url) throw new Error("請先設定 backend.baseUrl");
  if (state.serverVersion === null) throw new Error("尚未成功讀取後端資料，暫停儲存以免覆蓋");

  state.saving = true;
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const snapshot = cloneData(state.data);
      const response = await fetch(url, {
        method: backendConfig.saveMethod,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...withAuthHeader(backendConfig.headers)
        },
        body: JSON.stringify({ data: snapshot, base_version: state.serverVersion })
      });

      if (response.status === 409) {
        const json = await response.json();
        applyServerSnapshot(json.data);
        renderAfterSync();
        continue;
      }
      if (!response.ok) throw buildHttpError(response, `儲存失敗(${response.status})`);

      const saved = await response.json();
      state.syncBase = snapshot;
      state.serverVersion = Number.isInteger(saved?.version) ? saved.version : state.serverVersion;
      return;
    }
    throw new Error("同步衝突重試失敗");
  } finally {
    state.saving = false;
  }
}

function handleUnauthorized() {
  clearStoredAuthToken();
  state.authReady = false;
  setLogoutVisible(false);
  setAuthOverlayVisible(true);
  setAuthError("登入已過期，請重新登入");
}

function enqueuePersist() {
  state.saveQueue = state.saveQueue.then(async () => {
    await saveToBackend();
  }).catch((error) => {
    console.error(error);
    if (error?.status === 401) {
      handleUnauthorized();
      return;
    }
    toast("後端儲存失敗，請稍後重試");
  });
}

async function refreshFromServer() {
  if (!state.authReady || state.syncing || state.saving || document.hidden) return;
  if (state.serverVersion === null) return;
  state.syncing = true;
  try {
    await state.saveQueue;
    const startVersion = state.serverVersion;
    const { data, version } = await loadFromBackend();
    if (state.saving || state.serverVersion !== startVersion) return;

    if (version === state.serverVersion) {
      if (state.pendingSyncRender) renderAfterSync();
      return;
    }

    const hadLocalChanges = !sameValue(state.data, state.syncBase);
    applyServerSnapshot({ ...data, version });
    if (hadLocalChanges) enqueuePersist();
    renderAfterSync();
  } catch (error) {
    console.error(error);
    if (error?.status === 401) handleUnauthorized();
  } finally {
    state.syncing = false;
  }
}

function getFriend() {
  return state.data.friends.find((f) => f.id === state.selectedFriendId) || null;
}

function findParcelOwnerById(parcelId) {
  for (const friend of state.data.friends) {
    const parcel = friend.parcels.find((p) => p.id === parcelId);
    if (parcel) return { friend, parcel };
  }
  return null;
}

function getScopeFriends() {
  if (state.tableOwnerFilter === "all") return state.data.friends;
  return state.data.friends.filter((f) => f.id === state.tableOwnerFilter);
}

function ownerCode(name) {
  const t = (name || "").trim();
  if (!t) return "?";
  const m = t.match(/[A-Za-z0-9]/);
  return m ? m[0].toUpperCase() : t[0];
}

function buildTrackingIndex() {
  const map = new Map();
  state.data.friends.forEach((friend) => {
    friend.parcels.forEach((parcel) => {
      const key = (parcel.tracking_id_china || "").toLowerCase();
      if (!map.has(key)) map.set(key, []);
      map.get(key).push({ friend, parcel });
    });
  });
  return map;
}

function cleanupTaiwanGroups() {
  const existingParcelIds = new Set();
  state.data.friends.forEach((friend) => friend.parcels.forEach((p) => existingParcelIds.add(p.id)));
  state.data.taiwan_parcel_groups.forEach((group) => {
    group.china_tracking_ids = group.china_tracking_ids.filter((id) => existingParcelIds.has(id));
  });
  state.data.taiwan_parcel_groups = state.data.taiwan_parcel_groups.filter((g) => g.china_tracking_ids.length > 0);
}

function getTaiwanGroupById(id) {
  return state.data.taiwan_parcel_groups.find((g) => g.id === id) || null;
}

function getTaiwanIdForParcel(parcel) {
  if (!parcel.taiwan_parcel_group_id) return "";
  return getTaiwanGroupById(parcel.taiwan_parcel_group_id)?.tracking_id_taiwan || "";
}

function upsertTaiwanGroupByTracking(trackingId) {
  let group = state.data.taiwan_parcel_groups.find((g) => g.tracking_id_taiwan === trackingId);
  if (!group) {
    group = {
      id: uid(),
      tracking_id_taiwan: trackingId,
      china_tracking_ids: [],
      total_weight_kg: 0,
      settlement_total_cny: null,
      settlement_total_twd: null,
      shipping_method: "",
      shipping_address: "",
      created_at: nowIso()
    };
    state.data.taiwan_parcel_groups.push(group);
  }
  return group;
}

function linkParcelToTaiwanGroup(parcelId, groupId) {
  state.data.taiwan_parcel_groups.forEach((group) => {
    group.china_tracking_ids = group.china_tracking_ids.filter((id) => id !== parcelId);
  });
  const target = getTaiwanGroupById(groupId);
  if (target && !target.china_tracking_ids.includes(parcelId)) target.china_tracking_ids.push(parcelId);
}

function recalcGroupWeights() {
  const parcels = new Map();
  state.data.friends.forEach((f) => f.parcels.forEach((p) => parcels.set(p.id, p)));
  state.data.taiwan_parcel_groups.forEach((group) => {
    group.total_weight_kg = group.china_tracking_ids.reduce((sum, id) => sum + (parcels.get(id)?.weight_kg || 0), 0);
  });
}

function persistAndRender(message) {
  cleanupTaiwanGroups();
  recalcGroupWeights();
  enqueuePersist();
  render();
  if (message) toast(message);
}

function getFilteredFriends() {
  return [...state.data.friends];
}

function getShippingListKey(type) {
  return type === "convenience" ? "convenience_list" : "address_list";
}

function getShippingCreateFormKey(friendId, type) {
  return `${friendId}:${type}`;
}

function getShippingTypeLabel(type) {
  return type === "convenience" ? "超商" : "地址";
}

function ensureFriendShippingProfiles(friend) {
  if (!friend.shipping_profiles || typeof friend.shipping_profiles !== "object") {
    friend.shipping_profiles = normalizeShippingProfiles(null);
    return;
  }
  friend.shipping_profiles = normalizeShippingProfiles(friend.shipping_profiles);
}

function getFriendShippingList(friend, type) {
  ensureFriendShippingProfiles(friend);
  return friend.shipping_profiles[getShippingListKey(type)] || [];
}

function escapeAttr(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function copyShippingEntry(friendId, type, entryId) {
  const friend = state.data.friends.find((f) => f.id === friendId);
  if (!friend) return;
  const entry = getFriendShippingList(friend, type).find((item) => item.id === entryId);
  if (!entry) return;
  copyText(`${entry.name || "-"}
${entry.phone || "-"}
${entry.address || "-"}`);
}

function addShippingEntry(friendId, type, payload) {
  const friend = state.data.friends.find((f) => f.id === friendId);
  if (!friend) return;

  const name = (payload?.name || "").trim();
  const phone = (payload?.phone || "").trim();
  const address = (payload?.address || "").trim();
  if (!name && !phone && !address) return toast("請至少輸入一個欄位");

  const list = getFriendShippingList(friend, type);
  list.push({ id: uid(), name, phone, address });
  state.shippingCreateFormKeys.delete(getShippingCreateFormKey(friendId, type));
  persistAndRender(`已新增${getShippingTypeLabel(type)}資訊`);
}

function saveShippingEntry(friendId, type, entryId, payload) {
  const friend = state.data.friends.find((f) => f.id === friendId);
  if (!friend) return;
  const list = getFriendShippingList(friend, type);
  const entry = list.find((item) => item.id === entryId);
  if (!entry) return;

  entry.name = (payload?.name || "").trim();
  entry.phone = (payload?.phone || "").trim();
  entry.address = (payload?.address || "").trim();
  state.shippingEditingIds.delete(entryId);
  persistAndRender(`已更新${getShippingTypeLabel(type)}資訊`);
}

function deleteShippingEntry(friendId, type, entryId) {
  const friend = state.data.friends.find((f) => f.id === friendId);
  if (!friend) return;
  const list = getFriendShippingList(friend, type);
  const label = getShippingTypeLabel(type);
  if (!confirm(`確定刪除此筆${label}資訊？`)) return;
  if (!confirm("刪除後無法復原，確定刪除？")) return;
  friend.shipping_profiles[getShippingListKey(type)] = list.filter((item) => item.id !== entryId);
  state.shippingEditingIds.delete(entryId);
  persistAndRender(`已刪除${label}資訊`);
}

function renderShippingSection(friend, type, title) {
  const list = getFriendShippingList(friend, type);
  const formKey = getShippingCreateFormKey(friend.id, type);
  const showCreateForm = state.shippingCreateFormKeys.has(formKey);

  const rows = list.map((item) => {
    const isEditing = state.shippingEditingIds.has(item.id);
    const readonlyAttr = isEditing ? "" : "readonly";
    const entryClass = isEditing ? "shipping-entry" : "shipping-entry shipping-entry-readonly";
    return `
      <div class="${entryClass}" data-shipping-entry-id="${item.id}" data-shipping-type="${type}">
        <input type="text" data-shipping-field="name" placeholder="姓名" value="${escapeAttr(item.name)}" ${readonlyAttr} />
        <input type="text" data-shipping-field="phone" placeholder="電話" value="${escapeAttr(item.phone)}" ${readonlyAttr} />
        <input type="text" data-shipping-field="address" placeholder="${title === "超商" ? "門市/地址" : "地址"}" value="${escapeAttr(item.address)}" ${readonlyAttr} />
        <div class="button-row tight wrap">
          <button class="btn small" data-friend-save-shipping="${friend.id}" data-shipping-type="${type}" data-shipping-entry-id="${item.id}">${isEditing ? "儲存" : "修改"}</button>
          <button class="btn danger small" data-friend-delete-shipping="${friend.id}" data-shipping-type="${type}" data-shipping-entry-id="${item.id}">刪除</button>
          <button class="btn small" data-friend-copy-shipping="${friend.id}" data-shipping-type="${type}" data-shipping-entry-id="${item.id}">複製資訊</button>
        </div>
      </div>`;
  }).join("");

  const createArea = showCreateForm
    ? `
      <div class="shipping-entry shipping-entry-new" data-shipping-type="${type}">
        <input type="text" data-shipping-new-field="name" placeholder="姓名" />
        <input type="text" data-shipping-new-field="phone" placeholder="電話" />
        <input type="text" data-shipping-new-field="address" placeholder="${title === "超商" ? "門市/地址" : "地址"}" />
        <div class="button-row tight wrap">
          <button class="btn small primary" data-friend-add-shipping="${friend.id}" data-shipping-type="${type}">儲存新增</button>
          <button class="btn small" data-cancel-shipping-form="${friend.id}" data-shipping-type="${type}">取消</button>
        </div>
      </div>`
    : `<div class="button-row tight"><button class="btn small primary" data-open-shipping-form="${friend.id}" data-shipping-type="${type}">新增${title}資訊</button></div>`;

  return `
    <div class="shipping-section">
      <div class="shipping-section-title">${title}</div>
      ${rows || '<div class="shipping-empty">尚無資料</div>'}
      ${createArea}
    </div>`;
}

function deleteFriend(friendId) {
  const target = state.data.friends.find((f) => f.id === friendId);
  if (!target) return;
  if (!confirm(`確定刪除朋友「${target.name}」與其全部單號？`)) return;

  state.data.friends = state.data.friends.filter((f) => f.id !== friendId);
  state.selectedParcelIds.clear();
  if (state.selectedFriendId === friendId) state.selectedFriendId = state.data.friends[0]?.id || null;
  if (state.bulkTargetFriendId === friendId) state.bulkTargetFriendId = "";

  for (const key of [...state.shippingCreateFormKeys]) {
    if (key.startsWith(`${friendId}:`)) state.shippingCreateFormKeys.delete(key);
  }

  persistAndRender("已刪除朋友");
}

function renderFriendList() {
  const friends = getFilteredFriends();
  els.friendList.innerHTML = "";

  if (friends.length === 0) {
    const li = document.createElement("li");
    li.className = "friend-item";
    li.textContent = state.data.friends.length ? "找不到符合單號的朋友" : "尚未建立朋友";
    els.friendList.appendChild(li);
    return;
  }

  friends.forEach((friend) => {
    const selected = friend.id === state.selectedFriendId;

    const li = document.createElement("li");
    li.className = `friend-item ${selected ? "active" : ""}`;
    li.innerHTML = `
      <div class="friend-item-header">
        <div class="friend-item-name" data-friend-select="${friend.id}">${friend.name}</div>
        <div class="button-row tight wrap">
          <button class="btn danger small" data-friend-delete="${friend.id}">刪除</button>
        </div>
      </div>
      ${selected ? `<details class="friend-shipping-details"><summary>寄件資訊</summary><div class="friend-inline-info">${renderShippingSection(friend, "address", "地址")}${renderShippingSection(friend, "convenience", "超商")}</div></details>` : ""}
    `;
    els.friendList.appendChild(li);
  });

  els.friendList.querySelectorAll("[data-friend-select]").forEach((el) => {
    el.addEventListener("click", () => {
      state.selectedFriendId = el.getAttribute("data-friend-select");
      state.selectedParcelIds.clear();
      render();
    });
  });

  els.friendList.querySelectorAll("[data-open-shipping-form]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const key = getShippingCreateFormKey(
        btn.getAttribute("data-open-shipping-form"),
        btn.getAttribute("data-shipping-type") || "address"
      );
      state.shippingCreateFormKeys.add(key);
      renderFriendList();
    });
  });

  els.friendList.querySelectorAll("[data-cancel-shipping-form]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const key = getShippingCreateFormKey(
        btn.getAttribute("data-cancel-shipping-form"),
        btn.getAttribute("data-shipping-type") || "address"
      );
      state.shippingCreateFormKeys.delete(key);
      renderFriendList();
    });
  });

  els.friendList.querySelectorAll("[data-friend-add-shipping]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const wrapper = btn.closest(".shipping-entry-new");
      if (!wrapper) return;
      const payload = {
        name: wrapper.querySelector('[data-shipping-new-field="name"]')?.value || "",
        phone: wrapper.querySelector('[data-shipping-new-field="phone"]')?.value || "",
        address: wrapper.querySelector('[data-shipping-new-field="address"]')?.value || ""
      };
      addShippingEntry(
        btn.getAttribute("data-friend-add-shipping"),
        btn.getAttribute("data-shipping-type") || "address",
        payload
      );
    });
  });

  els.friendList.querySelectorAll("[data-friend-save-shipping]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const entryId = btn.getAttribute("data-shipping-entry-id");
      if (!state.shippingEditingIds.has(entryId)) {
        state.shippingEditingIds.add(entryId);
        renderFriendList();
        return;
      }
      const wrapper = btn.closest(".shipping-entry");
      if (!wrapper) return;
      const payload = {
        name: wrapper.querySelector('[data-shipping-field="name"]')?.value || "",
        phone: wrapper.querySelector('[data-shipping-field="phone"]')?.value || "",
        address: wrapper.querySelector('[data-shipping-field="address"]')?.value || ""
      };
      saveShippingEntry(
        btn.getAttribute("data-friend-save-shipping"),
        btn.getAttribute("data-shipping-type") || "address",
        entryId,
        payload
      );
    });
  });

  els.friendList.querySelectorAll("[data-friend-copy-shipping]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      copyShippingEntry(
        btn.getAttribute("data-friend-copy-shipping"),
        btn.getAttribute("data-shipping-type") || "address",
        btn.getAttribute("data-shipping-entry-id")
      );
    });
  });

  els.friendList.querySelectorAll("[data-friend-delete-shipping]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteShippingEntry(
        btn.getAttribute("data-friend-delete-shipping"),
        btn.getAttribute("data-shipping-type") || "address",
        btn.getAttribute("data-shipping-entry-id")
      );
    });
  });

  els.friendList.querySelectorAll("[data-friend-delete]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteFriend(btn.getAttribute("data-friend-delete"));
    });
  });
}

function renderFriendSelects() {
  const previousBulk = state.bulkTargetFriendId;
  const previousOwnerFilter = state.tableOwnerFilter;

  const fill = (selectEl, placeholder) => {
    selectEl.innerHTML = `<option value="">${placeholder}</option>`;
    state.data.friends.forEach((friend) => {
      const opt = document.createElement("option");
      opt.value = friend.id;
      opt.textContent = friend.name;
      selectEl.appendChild(opt);
    });
  };

  fill(els.bulkFriendSelect, "請先選擇朋友");

  els.ownerFilter.innerHTML = '<option value="all">全部件主</option>';
  state.data.friends.forEach((friend) => {
    const opt = document.createElement("option");
    opt.value = friend.id;
    opt.textContent = friend.name;
    els.ownerFilter.appendChild(opt);
  });

  if (state.data.friends.some((f) => f.id === previousBulk)) {
    state.bulkTargetFriendId = previousBulk;
    els.bulkFriendSelect.value = previousBulk;
  } else {
    state.bulkTargetFriendId = "";
  }

  if (previousOwnerFilter === "all" || state.data.friends.some((f) => f.id === previousOwnerFilter)) {
    state.tableOwnerFilter = previousOwnerFilter;
  } else {
    state.tableOwnerFilter = "all";
  }
  els.ownerFilter.value = state.tableOwnerFilter;

  updateBulkAddAvailability();
}

function addFriend() {
  const name = prompt("朋友名稱：");
  if (!name) return;
  state.data.friends.push({
    id: uid(),
    name: name.trim(),
    receipt_info: { name: "", phone: "", address: "", id_number: "" },
    shipping_profiles: {
      convenience_list: [],
      address_list: []
    },
    parcels: []
  });
  state.selectedFriendId = state.data.friends[state.data.friends.length - 1].id;
  persistAndRender("已新增朋友");
}

const UNASSIGNED_OWNER_NAME = "件主未填";
const LEGACY_UNASSIGNED_OWNER_NAME = "未分件主";

function isUnassignedOwner(friend) {
  const name = (friend?.name || "").trim();
  return name === UNASSIGNED_OWNER_NAME || name === LEGACY_UNASSIGNED_OWNER_NAME;
}

function splitUnassignedTargets(parcels) {
  const blocked = [];
  const allowed = [];
  (parcels || []).forEach((parcel) => {
    const owner = findParcelOwnerById(parcel.id);
    if (isUnassignedOwner(owner?.friend)) blocked.push(parcel);
    else allowed.push(parcel);
  });
  return { blocked, allowed };
}

function unassignedShipNotice(parcels) {
  const ids = [...new Set((parcels || []).map((parcel) => parcel.tracking_id_china).filter(Boolean))];
  return `還在件主未填，請先選定件主${ids.length ? `：${ids.join("、")}` : ""}`;
}

function addBulkParcels() {
  const friend = state.data.friends.find((f) => f.id === state.bulkTargetFriendId);
  if (!friend) return toast("請先選擇朋友");

  const lines = els.bulkInput.value.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return toast("請先輸入至少一筆單號");

  const trackingIndex = buildTrackingIndex();

  const batchSeen = new Set();
  const duplicated = [];
  let inserted = 0;
  let directArrived = 0;
  let moved = 0;

  lines.forEach((line) => {
    const parts = line.split(/\s+/).filter(Boolean);
    if (!parts.length) return;

    let tracking = "";
    let remark = "";
    let weight = 0;
    let status = "pending_arrival";
    let arrivedTime = null;

    // 支援格式：重量 單號 品名（直接入轉運倉）
    const parsedWeight = Number.parseFloat(parts[0]);
    const hasWeightPrefix = /^\d+(?:\.\d+)?$/.test(parts[0]) && /^[A-Za-z0-9]+$/.test(parts[1] || "") &&
      Number.isFinite(parsedWeight) && parsedWeight >= 0 && parsedWeight <= 100 && parts.length >= 2;
    if (hasWeightPrefix) {
      tracking = (parts[1] || "").trim();
      remark = parts.slice(2).join(" ").trim();
      weight = parsedWeight;
      status = "arrived_at_warehouse";
      arrivedTime = nowIso();
      directArrived += 1;
    } else {
      // 原本格式：單號 品名
      tracking = (parts[0] || "").trim();
      remark = parts.slice(1).join(" ").trim();
    }

    const key = tracking.toLowerCase();
    if (!tracking) return;

    if (batchSeen.has(key)) {
      duplicated.push(`${tracking}（本次重複）`);
      return;
    }
    batchSeen.add(key);

    const entries = trackingIndex.get(key) || [];
    if (entries.length) {
      const onlyUnassigned = entries.every(({ friend: owner }) => isUnassignedOwner(owner));
      if (onlyUnassigned && !isUnassignedOwner(friend)) {
        if (hasWeightPrefix) directArrived -= 1;
        entries.forEach(({ friend: source, parcel }) => {
          source.parcels = source.parcels.filter((item) => item.id !== parcel.id);
          if (remark) parcel.remark = remark;
          friend.parcels.push(parcel);
        });
        trackingIndex.set(key, entries.map(({ parcel }) => ({ friend, parcel })));
        moved += entries.length;
        return;
      }
      const other = entries.find(({ friend: owner }) => !isUnassignedOwner(owner)) || entries[0];
      duplicated.push(`${tracking}（已存在：${other.friend.name || "-"}）`);
      return;
    }

    const parcel = {
      id: uid(),
      tracking_id_china: tracking,
      remark,
      status,
      shipping_priority: "normal",
      weight_kg: weight,
      taiwan_parcel_group_id: null,
      created_at: nowIso(),
      arrived_at_warehouse_time: arrivedTime,
      shipped_to_taiwan_time: null
    };
    friend.parcels.push(parcel);
    trackingIndex.set(key, [{ friend, parcel }]);
    inserted += 1;
  });

  if (!inserted && !moved) {
    if (duplicated.length) {
      const preview = duplicated.slice(0, 5).join("、");
      return toast(`沒有新增，單號重複：${preview}${duplicated.length > 5 ? "..." : ""}`);
    }
    return toast("沒有新增資料（可能都重複）");
  }

  state.selectedFriendId = friend.id;
  els.bulkInput.value = "";
  const summary = [];
  if (inserted) summary.push(`已新增 ${inserted} 筆（直接入轉運倉 ${directArrived} 筆）`);
  if (moved) summary.push(`從件主未填搬走 ${moved} 筆`);
  if (duplicated.length) summary.push(`略過重複 ${duplicated.length} 筆`);
  persistAndRender(summary.join("，"));
}

function runBulkInbound() {
  const lines = els.bulkInboundInput.value.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return toast("請先輸入批量入庫資料");

  const priority = els.bulkInboundPriority.value || "normal";
  const trackingIndex = buildTrackingIndex();
  const now = nowIso();

  const processed = [];
  const processedWeightTrackingRemark = [];
  const invalid = [];
  const missing = [];

  lines.forEach((line) => {
    if (/^合計|^合计|^total/i.test(line.replace(/\s+/g, ""))) return;
    const match = line.match(/^([0-9]+(?:\.[0-9]+)?)\s+([A-Za-z0-9]+)$/);
    if (!match) return invalid.push(line);

    const weight = Number.parseFloat(match[1]);
    const tracking = match[2];
    const entries = trackingIndex.get(tracking.toLowerCase()) || [];

    if (!entries.length) {
      missing.push(tracking);
      return;
    }

    entries.forEach(({ friend, parcel }) => {
      parcel.weight_kg = Number.isFinite(weight) ? weight : parcel.weight_kg;
      parcel.status = "arrived_at_warehouse";
      parcel.shipping_priority = priority;
      parcel.arrived_at_warehouse_time = now;
      parcel.shipped_to_taiwan_time = null;
      if (parcel.taiwan_parcel_group_id) {
        linkParcelToTaiwanGroup(parcel.id, "");
        parcel.taiwan_parcel_group_id = null;
      }
      const weightText = Number(parcel.weight_kg || 0).toFixed(1);
      const ownerName = friend.name || "-";
      const remarkText = (parcel.remark || "").trim() || "-";
      processed.push(`${weightText} ${parcel.tracking_id_china} ${ownerName} ${remarkText}`);
      processedWeightTrackingRemark.push(`${weightText} ${parcel.tracking_id_china} ${remarkText}`);
    });
  });

  const output = [];
  if (processed.length) {
    output.push(processed.join("\n"));
    output.push(`\n合計 ${processed.length} 件`);
  }
  if (missing.length) output.push(`\n單號未key，無法帶入：${missing.join(", ")}`);
  if (invalid.length) output.push(`\n格式錯誤：\n${invalid.join("\n")}`);

  els.bulkInboundResult.textContent = output.join("\n").trim() || "沒有可處理資料";
  state.bulkInboundCopyText = processed.join("\n");
  state.bulkInboundCopyWeightTrackingRemarkText = processedWeightTrackingRemark.join("\n");

  if (processed.length) {
    persistAndRender(`已批量入庫 ${processed.length} 件${missing.length ? `，未key ${missing.length} 件` : ""}`);
  } else {
    render();
    if (missing.length) toast(`有 ${missing.length} 筆單號未key，無法帶入`);
  }
}

function runBulkShip() {
  const lines = els.bulkShipInput.value.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return toast("請先輸入批量出轉運資料");

  const twList = parseTaiwanTrackingIds(els.bulkShipTaiwanInput.value || "");
  const batchTracking = twList.length ? twList.join("\n") : `BATCH-${new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)}`;
  const trackingIndex = buildTrackingIndex();
  const now = nowIso();

  const processed = [];
  const notFound = [];
  const invalid = [];
  const blocked = [];
  let group = null;

  lines.forEach((line) => {
    if (/^合計|^合计|^total/i.test(line.replace(/\s+/g, ""))) return;
    const match = line.match(/^([0-9]+(?:\.[0-9]+)?)\s+([A-Za-z0-9]+)$/);
    if (!match) return invalid.push(line);

    const weight = Number.parseFloat(match[1]);
    const tracking = match[2];
    const entries = trackingIndex.get(tracking.toLowerCase()) || [];
    if (!entries.length) return notFound.push(tracking);

    entries.forEach(({ friend, parcel }) => {
      if (isUnassignedOwner(friend)) {
        blocked.push(parcel.tracking_id_china || tracking);
        return;
      }
      if (!group) group = upsertTaiwanGroupByTracking(batchTracking);
      parcel.weight_kg = Number.isFinite(weight) ? weight : parcel.weight_kg;
      parcel.status = "shipped_to_taiwan";
      parcel.taiwan_parcel_group_id = group.id;
      parcel.shipped_to_taiwan_time = now;
      linkParcelToTaiwanGroup(parcel.id, group.id);
      processed.push(`${Number(parcel.weight_kg || 0).toFixed(1)} ${parcel.tracking_id_china} ${ownerCode(friend.name)}`);
    });
  });

  const output = [];
  if (processed.length) {
    output.push(processed.join("\n"));
    output.push(`\n合計 ${processed.length} 件`);
  }
  if (blocked.length) output.push(`\n還在件主未填，請先選定件主：${[...new Set(blocked)].join(", ")}`);
  if (notFound.length) output.push(`\n找不到單號：${notFound.join(", ")}`);
  if (invalid.length) output.push(`\n格式錯誤：\n${invalid.join("\n")}`);

  els.bulkShipResult.textContent = output.join("\n").trim() || "沒有可處理資料";
  state.bulkShipCopyText = processed.join("\n");

  if (processed.length) {
    persistAndRender(`已批量出轉運 ${processed.length} 件`);
  } else {
    render();
  }
}

function getFilteredParcels(friend) {
  const keyword = els.searchInput.value.trim().toLowerCase();
  const status = els.statusFilter.value;
  const priority = els.priorityFilter.value;
  const ownerName = (friend.name || "").toLowerCase();
  const receiptName = (friend.receipt_info?.name || "").toLowerCase();

  return friend.parcels.filter((parcel) => {
    const tw = getTaiwanIdForParcel(parcel).toLowerCase();
    const inKeyword =
      !keyword ||
      parcel.tracking_id_china.toLowerCase().includes(keyword) ||
      (parcel.remark || "").toLowerCase().includes(keyword) ||
      tw.includes(keyword) ||
      ownerName.includes(keyword) ||
      receiptName.includes(keyword);
    const inStatus = !status || parcel.status === status;
    const inPriority = !priority || parcel.shipping_priority === priority;
    return inKeyword && inStatus && inPriority;
  });
}

function historySummary(parcel) {
  const arr = [];
  if (parcel.arrived_at_warehouse_time) arr.push(`入庫: ${formatTime(parcel.arrived_at_warehouse_time)}`);
  if (Number.isFinite(Number(parcel.paid_twd))) {
    const rate = Number(parcel.paid_rate);
    arr.push(`付了: ${Number(parcel.paid_twd)}${Number.isFinite(rate) ? `（匯率 ${rate}）` : ""}`);
  }
  if (parcel.shipped_to_taiwan_time) arr.push(`出貨: ${formatTime(parcel.shipped_to_taiwan_time)}`);
  return arr.length ? arr.join(" | ") : `建立: ${formatTime(parcel.created_at)}`;
}

function compareByNewestShipped(a, b) {
  return new Date(b.shipped_to_taiwan_time || 0).getTime() - new Date(a.shipped_to_taiwan_time || 0).getTime();
}

function deleteParcel(parcelId) {
  const owner = findParcelOwnerById(parcelId);
  if (!owner) return;
  const { friend, parcel } = owner;
  if (!confirm(`\u78ba\u5b9a\u522a\u9664\u55ae\u865f ${parcel.tracking_id_china}\uff1f`)) return;
  friend.parcels = friend.parcels.filter((p) => p.id !== parcelId);
  state.selectedParcelIds.delete(parcelId);
  persistAndRender("\u5df2\u522a\u9664\u55ae\u865f");
}

function editParcel(parcelId) {
  const owner = findParcelOwnerById(parcelId);
  if (!owner) return;
  const { friend, parcel } = owner;

  const remark = prompt("備註：", parcel.remark || "");
  if (remark === null) return;

  const statusInput = prompt("狀態(未到/已到/已出)：", parcel.status);
  const priorityInput = prompt("優先級(一般/急)：", PRIORITY_LABEL[parcel.shipping_priority] || "一般");
  const weightInput = prompt("重量(kg)：", String(parcel.weight_kg || 0));
  const twInput = prompt("台灣單號(可留空解除綁定；可用逗號分隔多個)：", getTaiwanIdForParcel(parcel));

  const statusMap = {
    未到: "pending_arrival",
    已到: "arrived_at_warehouse",
    已出: "shipped_to_taiwan",
    pending: "pending_arrival",
    arrived: "arrived_at_warehouse",
    shipped: "shipped_to_taiwan",
    pending_arrival: "pending_arrival",
    arrived_at_warehouse: "arrived_at_warehouse",
    shipped_to_taiwan: "shipped_to_taiwan"
  };

  const parsePriority = (v) => {
    const t = (v || "").trim().toLowerCase();
    if (["priority", "urgent", "急"].includes(t)) return "priority";
    if (["normal", "一般"].includes(t)) return "normal";
    return parcel.shipping_priority;
  };

  const nextStatus = statusMap[(statusInput || "").trim()] || parcel.status;
  const nextPriority = parsePriority(priorityInput);
  const nextWeight = Number.parseFloat(weightInput || "0");
  const twList = parseTaiwanTrackingIds(twInput || "");
  const tw = twList.join("\n");
  const shipBlocked = isUnassignedOwner(friend) && (nextStatus === "shipped_to_taiwan" || Boolean(tw));

  parcel.remark = remark.trim();
  parcel.shipping_priority = nextPriority;
  parcel.weight_kg = Number.isFinite(nextWeight) && nextWeight >= 0 ? nextWeight : parcel.weight_kg;

  if (shipBlocked) {
    if (nextStatus !== "shipped_to_taiwan") {
      parcel.status = nextStatus;
      if (parcel.status === "arrived_at_warehouse" && !parcel.arrived_at_warehouse_time) parcel.arrived_at_warehouse_time = nowIso();
      if (parcel.status === "pending_arrival" || parcel.status === "arrived_at_warehouse") {
        if (parcel.taiwan_parcel_group_id) {
          linkParcelToTaiwanGroup(parcel.id, "");
          parcel.taiwan_parcel_group_id = null;
        }
        parcel.shipped_to_taiwan_time = null;
      }
    }
    confirm(`${unassignedShipNotice([parcel])}\n\n這次不會出貨。`);
    persistAndRender("已更新單號");
    return;
  }

  parcel.status = nextStatus;
  if (parcel.status === "arrived_at_warehouse" && !parcel.arrived_at_warehouse_time) parcel.arrived_at_warehouse_time = nowIso();
  if (parcel.status === "shipped_to_taiwan" && !parcel.shipped_to_taiwan_time) parcel.shipped_to_taiwan_time = nowIso();

  if (!tw) {
    parcel.taiwan_parcel_group_id = null;
    linkParcelToTaiwanGroup(parcel.id, "");
  } else {
    const group = upsertTaiwanGroupByTracking(tw);
    parcel.status = "shipped_to_taiwan";
    parcel.taiwan_parcel_group_id = group.id;
    if (!parcel.shipped_to_taiwan_time) parcel.shipped_to_taiwan_time = nowIso();
    linkParcelToTaiwanGroup(parcel.id, group.id);
  }

  persistAndRender("已更新單號");
}

function updateParcelWeight(parcelId, nextWeight, message = "") {
  const owner = findParcelOwnerById(parcelId);
  if (!owner || !Number.isFinite(nextWeight) || nextWeight < 0) return false;
  owner.parcel.weight_kg = Number(nextWeight.toFixed(1));
  persistAndRender(message);
  return true;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function updateParcelRemark(parcelId, nextRemark, message = "") {
  const owner = findParcelOwnerById(parcelId);
  if (!owner) return false;
  owner.parcel.remark = String(nextRemark || "").trim();
  persistAndRender(message);
  return true;
}

function startRemarkEdit(parcelId, anchor) {
  const owner = findParcelOwnerById(parcelId);
  if (!owner || !anchor) return;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "remark-input";
  input.value = owner.parcel.remark || "";
  input.setAttribute("aria-label", "備註");
  const finish = (save) => {
    if (input.dataset.done === "1") return;
    input.dataset.done = "1";
    if (save) {
      const next = input.value.trim();
      if (next !== String(owner.parcel.remark || "").trim()) {
        updateParcelRemark(parcelId, next, "已更新備註");
        return;
      }
    }
    renderParcelRows();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
  anchor.replaceWith(input);
  input.focus();
  input.select();
}

function updateParcelStatus(parcelId, nextStatus, message = "") {
  const owner = findParcelOwnerById(parcelId);
  if (!owner || !STATUS_LABEL[nextStatus]) return false;

  if (nextStatus === "shipped_to_taiwan" && isUnassignedOwner(owner.friend)) {
    confirm(`${unassignedShipNotice([owner.parcel])}\n\n這次不會出貨。`);
    render();
    return false;
  }

  const { parcel } = owner;
  parcel.status = nextStatus;

  if (nextStatus === "pending_arrival") {
    if (parcel.taiwan_parcel_group_id) {
      linkParcelToTaiwanGroup(parcel.id, "");
      parcel.taiwan_parcel_group_id = null;
    }
    parcel.shipped_to_taiwan_time = null;
  }

  if (nextStatus === "arrived_at_warehouse") {
    if (!parcel.arrived_at_warehouse_time) parcel.arrived_at_warehouse_time = nowIso();
    if (parcel.taiwan_parcel_group_id) {
      linkParcelToTaiwanGroup(parcel.id, "");
      parcel.taiwan_parcel_group_id = null;
    }
    parcel.shipped_to_taiwan_time = null;
  }

  if (nextStatus === "shipped_to_taiwan") {
    if (!parcel.shipped_to_taiwan_time) parcel.shipped_to_taiwan_time = nowIso();
  }

  persistAndRender(message);
  return true;
}

function updateSelectedCountUI() {
  if (els.selectedCountText) {
    els.selectedCountText.textContent = `已選 ${state.selectedParcelIds.size}`;
  }
  if (els.selectedCountTopText) {
    els.selectedCountTopText.textContent = `已勾選 ${state.selectedParcelIds.size} 筆`;
  }
}

function visibleTaiwanTracking(parcel) {
  const shipped = getTaiwanIdForParcel(parcel);
  if (shipped) return getTaiwanTrackingDisplayValue(shipped);
  return String(parcel.detected_taiwan_tracking || "").trim();
}

function ownerCellHtml(parcel, ownerName) {
  if (!isUnassignedOwner({ name: ownerName })) return ownerName || "-";
  const options = state.data.friends
    .filter((friend) => !isUnassignedOwner(friend))
    .map((friend) => `<option value="${friend.id}">${friend.name}</option>`)
    .join("");
  return `<select data-reassign-id="${parcel.id}"><option value="">件主未填</option>${options}</select>`;
}

function moveUnassignedParcel(parcelId, friendId) {
  const owner = findParcelOwnerById(parcelId);
  const target = state.data.friends.find((friend) => friend.id === friendId);
  if (!owner || !target || !isUnassignedOwner(owner.friend) || isUnassignedOwner(target)) return;
  const { friend, parcel } = owner;
  friend.parcels = friend.parcels.filter((item) => item.id !== parcel.id);
  target.parcels.push(parcel);
  state.selectedFriendId = target.id;
  persistAndRender(`已改件主為 ${target.name}`);
}

function buildParcelRow(parcel, ownerName, className = "") {
  const tr = document.createElement("tr");
  if (className) tr.className = className;
  const tw = visibleTaiwanTracking(parcel);
  tr.innerHTML = `
    <td><input type="checkbox" data-parcel-id="${parcel.id}" ${state.selectedParcelIds.has(parcel.id) ? "checked" : ""}></td>
    <td><button class="link-btn" data-edit-id="${parcel.id}">${parcel.tracking_id_china}</button></td>
    <td><button type="button" class="remark-btn" data-remark-id="${parcel.id}" title="點一下改備註">${escapeHtml(parcel.remark) || "-"}</button></td>
    <td>${ownerCellHtml(parcel, ownerName)}</td>
    <td><select class="${getStatusSelectClass(parcel.status)}" data-status-id="${parcel.id}">${buildStatusOptions(parcel.status)}</select></td>
    <td>${PRIORITY_LABEL[parcel.shipping_priority] || parcel.shipping_priority}</td>
    <td><input class="weight-input" type="number" min="0" step="0.1" value="${Number(parcel.weight_kg || 0).toFixed(1)}" data-weight-id="${parcel.id}"></td>
    <td><span class="tw-display">${tw || "-"}</span></td>
    <td>${historySummary(parcel)}</td>
    <td>
      <div class="button-row tight">
        <button class="btn small" data-copy-one="${parcel.id}">複製</button>
        <button class="btn danger small" data-delete-parcel="${parcel.id}">刪除</button>
      </div>
    </td>
  `;
  return tr;
}

function buildParcelCard(parcel, ownerName, className) {
  const tw = visibleTaiwanTracking(parcel);
  const div = document.createElement("div");
  div.className = "parcel-card " + (className || "");
  div.innerHTML = `
    <label class="parcel-card-check"><input type="checkbox" data-parcel-id="${parcel.id}" ${state.selectedParcelIds.has(parcel.id) ? "checked" : ""}></label>
    <div class="parcel-card-body">
      <div class="parcel-card-top">
        <div class="parcel-card-tracking"><button class="link-btn" data-edit-id="${parcel.id}">${parcel.tracking_id_china}</button></div>
        <div class="parcel-card-owner">${ownerCellHtml(parcel, ownerName)}</div>
      </div>
      <div class="parcel-card-line">
        <div class="parcel-card-remark"><button type="button" class="remark-btn" data-remark-id="${parcel.id}" title="點一下改備註">${escapeHtml(parcel.remark) || "＋備註"}</button></div>
        <div class="parcel-card-date">${formatDateOnly(parcel.shipped_to_taiwan_time || parcel.arrived_at_warehouse_time || parcel.created_at)}</div>
      </div>
      ${tw ? '<div class="parcel-card-tw tw-display">台灣: ' + tw + "</div>" : ""}
      <div class="parcel-card-actions">
        <select class="${getStatusSelectClass(parcel.status)}" data-status-id="${parcel.id}">${buildStatusOptions(parcel.status)}</select>
        <span class="mobile-weight-editor">
          <input class="weight-input" type="number" min="0" step="0.1" value="${Number(parcel.weight_kg || 0).toFixed(1)}" data-weight-id="${parcel.id}" aria-label="重量(kg)">
          <label>kg</label>
        </span>
        <span class="parcel-card-btns">
          <button class="btn small" data-copy-one="${parcel.id}">複製</button>
          <button class="btn danger small" data-delete-parcel="${parcel.id}">刪除</button>
        </span>
      </div>
    </div>
  `;
  return div;
}

function renderParcelRows() {
  const scopedRows = [];
  getScopeFriends().forEach((friend) => {
    getFilteredParcels(friend).forEach((parcel) => scopedRows.push({ friend, parcel }));
  });

  const activeRows = scopedRows.filter((row) => row.parcel.status !== "shipped_to_taiwan");
  const shippedRows = scopedRows
    .filter((row) => row.parcel.status === "shipped_to_taiwan")
    .sort((a, b) => compareByNewestShipped(a.parcel, b.parcel));
  const keywordActive = Boolean((els.searchInput?.value || "").trim());
  const forceExpandShipped = els.statusFilter.value === "shipped_to_taiwan" || (keywordActive && shippedRows.length > 0);
  const hideShipped = !forceExpandShipped && state.shippedCollapsed;

  els.parcelTbody.innerHTML = "";
  activeRows.forEach(({ friend, parcel }) => {
    els.parcelTbody.appendChild(buildParcelRow(parcel, friend.name));
  });

  if (shippedRows.length) {
    const tr = document.createElement("tr");
    tr.className = "collapse-row";
    tr.innerHTML = `<td colspan="10"><button class="collapse-toggle" data-toggle-shipped>${hideShipped ? "\u5c55\u958b" : "\u6536\u8d77"} \u5df2\u51fa\u8f49\u904b\u5230\u53f0\u7063 (${shippedRows.length})</button></td>`;
    els.parcelTbody.appendChild(tr);
    if (!hideShipped) {
      shippedRows.forEach(({ friend, parcel }) => {
        els.parcelTbody.appendChild(buildParcelRow(parcel, friend.name, "shipped-row"));
      });
    }
  }

  if (!scopedRows.length) {
    const tr = document.createElement("tr");
    tr.innerHTML = '<td colspan="10">\u6c92\u6709\u7b26\u5408\u689d\u4ef6\u7684\u55ae\u865f</td>';
    els.parcelTbody.appendChild(tr);
  }

  els.parcelTbody.querySelectorAll("input[data-parcel-id]").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const id = e.target.getAttribute("data-parcel-id");
      if (e.target.checked) state.selectedParcelIds.add(id);
      else state.selectedParcelIds.delete(id);
      updateSelectedCountUI();
    });
  });

  els.parcelTbody.querySelectorAll("select[data-reassign-id]").forEach((select) => {
    select.addEventListener("change", (e) => {
      const friendId = e.target.value;
      if (!friendId) return;
      moveUnassignedParcel(e.target.getAttribute("data-reassign-id"), friendId);
    });
  });
  els.parcelTbody.querySelectorAll("select[data-status-id]").forEach((select) => {
    select.addEventListener("change", (e) => {
      const id = e.target.getAttribute("data-status-id");
      updateParcelStatus(id, e.target.value, "");
    });
  });

  els.parcelTbody.querySelectorAll("button[data-edit-id]").forEach((btn) => {
    btn.addEventListener("click", () => editParcel(btn.getAttribute("data-edit-id")));
  });

  els.parcelTbody.querySelectorAll("input[data-weight-id]").forEach((input) => {
    input.addEventListener("change", (e) => {
      const id = e.target.getAttribute("data-weight-id");
      const value = Number.parseFloat(e.target.value || "");
      if (!Number.isFinite(value) || value < 0) {
        toast("重量格式錯誤");
        renderParcelRows();
        return;
      }
      updateParcelWeight(id, value, "");
    });
  });

  els.parcelTbody.querySelectorAll("button[data-remark-id]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      startRemarkEdit(btn.getAttribute("data-remark-id"), btn);
    });
  });

  els.parcelTbody.querySelectorAll("button[data-copy-one]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-copy-one");
      const owner = findParcelOwnerById(id);
      if (owner?.parcel) copyText(owner.parcel.tracking_id_china);
    });
  });

  els.parcelTbody.querySelectorAll("button[data-delete-parcel]").forEach((btn) => {
    btn.addEventListener("click", () => deleteParcel(btn.getAttribute("data-delete-parcel")));
  });

  const toggle = els.parcelTbody.querySelector("button[data-toggle-shipped]");
  if (toggle) {
    toggle.addEventListener("click", () => {
      state.shippedCollapsed = !state.shippedCollapsed;
      renderParcelRows();
    });
  }

  const selectableIds = activeRows.map((row) => row.parcel.id);
  els.selectAll.checked = selectableIds.length > 0 && selectableIds.every((id) => state.selectedParcelIds.has(id));
  if (els.selectAllMobile) els.selectAllMobile.checked = els.selectAll.checked;

  // Mobile card view
  if (els.parcelCardList) {
    els.parcelCardList.innerHTML = "";
    if (isMobileView()) {
      activeRows.forEach(({ friend, parcel }) => {
        els.parcelCardList.appendChild(buildParcelCard(parcel, friend.name));
      });
      if (shippedRows.length) {
        const divider = document.createElement("div");
        divider.className = "parcel-card-divider";
        divider.innerHTML = '<button class="collapse-toggle" data-toggle-shipped-mobile>' + (hideShipped ? "\u5c55\u958b" : "\u6536\u8d77") + ' \u5df2\u51fa\u8f49\u904b\u5230\u53f0\u7063 (' + shippedRows.length + ')</button>';
        els.parcelCardList.appendChild(divider);
        if (!hideShipped) {
          shippedRows.forEach(({ friend, parcel }) => {
            els.parcelCardList.appendChild(buildParcelCard(parcel, friend.name, "shipped-row"));
          });
        }
      }
      if (!scopedRows.length) {
        const empty = document.createElement("div");
        empty.className = "parcel-card-empty";
        empty.textContent = "\u6c92\u6709\u7b26\u5408\u689d\u4ef6\u7684\u55ae\u865f";
        els.parcelCardList.appendChild(empty);
      }
      els.parcelCardList.querySelectorAll("input[data-parcel-id]").forEach((cb) => {
        cb.addEventListener("change", (e) => {
          const id = e.target.getAttribute("data-parcel-id");
          if (e.target.checked) state.selectedParcelIds.add(id);
          else state.selectedParcelIds.delete(id);
          updateSelectedCountUI();
        });
      });
      els.parcelCardList.querySelectorAll("select[data-reassign-id]").forEach((select) => {
        select.addEventListener("change", (e) => {
          const friendId = e.target.value;
          if (!friendId) return;
          moveUnassignedParcel(e.target.getAttribute("data-reassign-id"), friendId);
        });
      });
      els.parcelCardList.querySelectorAll("select[data-status-id]").forEach((select) => {
        select.addEventListener("change", (e) => {
          const id = e.target.getAttribute("data-status-id");
          updateParcelStatus(id, e.target.value, "");
        });
      });
      els.parcelCardList.querySelectorAll("button[data-edit-id]").forEach((btn) => {
        btn.addEventListener("click", () => editParcel(btn.getAttribute("data-edit-id")));
      });
      els.parcelCardList.querySelectorAll("input[data-weight-id]").forEach((input) => {
        input.addEventListener("change", (e) => {
          const id = e.target.getAttribute("data-weight-id");
          const value = Number.parseFloat(e.target.value || "");
          if (!Number.isFinite(value) || value < 0) {
            toast("重量格式錯誤");
            renderParcelRows();
            return;
          }
          updateParcelWeight(id, value, "");
        });
      });
      els.parcelCardList.querySelectorAll("button[data-remark-id]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          startRemarkEdit(btn.getAttribute("data-remark-id"), btn);
        });
      });
      els.parcelCardList.querySelectorAll("button[data-copy-one]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-copy-one");
          const owner = findParcelOwnerById(id);
          if (owner?.parcel) copyText(owner.parcel.tracking_id_china);
        });
      });
      els.parcelCardList.querySelectorAll("button[data-delete-parcel]").forEach((btn) => {
        btn.addEventListener("click", () => deleteParcel(btn.getAttribute("data-delete-parcel")));
      });
      const mobileToggle = els.parcelCardList.querySelector("button[data-toggle-shipped-mobile]");
      if (mobileToggle) {
        mobileToggle.addEventListener("click", () => {
          state.shippedCollapsed = !state.shippedCollapsed;
          renderParcelRows();
        });
      }
    }
  }

  if (els.parcelCountText) els.parcelCountText.textContent = `\u76ee\u524d\u5171 ${scopedRows.length} \u7b46\u55ae\u865f`;
  updateSelectedCountUI();
}

function updateTaiwanGroupInfo(rawTaiwanId, nextValues) {
  const target = state.data.taiwan_parcel_groups.find((g) => (g.tracking_id_taiwan || "").trim() === rawTaiwanId);
  if (!target) return toast("找不到要修改的已出轉運資料");

  const nextTracking = normalizeTaiwanTrackingInput(nextValues?.trackingId || "");
  if (nextTracking !== rawTaiwanId) {
    const duplicated = state.data.taiwan_parcel_groups.some((g) => g.id !== target.id && (g.tracking_id_taiwan || "").trim() === nextTracking);
    if (duplicated) return toast("台灣單號已存在，請確認後重試");
  }

  target.tracking_id_taiwan = nextTracking;
  target.shipping_method = (nextValues?.shippingMethod || "").trim();
  target.shipping_address = (nextValues?.shippingAddress || "").trim();
  target.settlement_total_cny = Number(nextValues.cny.toFixed(2));
  target.settlement_total_twd = Number(nextValues.twd.toFixed(2));
  persistAndRender("已更新此單資料");
}

function renderShippedSummary() {
  const NL = String.fromCharCode(10);
  const shippedRows = [];
  getScopeFriends().forEach((friend) => {
    friend.parcels
      .filter((p) => p.status === "shipped_to_taiwan")
      .forEach((parcel) => shippedRows.push({ friend, parcel }));
  });

  const scopeLabel = state.tableOwnerFilter === "all"
    ? "全部件主"
    : (state.data.friends.find((f) => f.id === state.tableOwnerFilter)?.name || "指定件主");
  els.shippedTitle.textContent = `${scopeLabel} 已轉出運包裹清單與總重量`;

  if (!els.shippedSummaryList) return;

  const keyword = (els.shippedTaiwanSearch?.value || "").trim().toLowerCase();
  const groupMetaMap = new Map();
  state.data.taiwan_parcel_groups.forEach((g) => {
    const rawTaiwanId = (g.tracking_id_taiwan || "").trim();
    groupMetaMap.set(rawTaiwanId, {
      deliveredAt: g.delivered_at || "",
      settlementCny: Number.isFinite(Number(g.settlement_total_cny)) ? Number(g.settlement_total_cny) : null,
      settlementTwd: Number.isFinite(Number(g.settlement_total_twd)) ? Number(g.settlement_total_twd) : null,
      shippingMethod: (g.shipping_method || "").trim(),
      shippingAddress: (g.shipping_address || "").trim()
    });
  });
  const groupMap = new Map();

  shippedRows.forEach(({ friend, parcel }) => {
    const rawTaiwanId = (getTaiwanIdForParcel(parcel) || "").trim();
    if (!rawTaiwanId) return;
    const displayTaiwanId = getTaiwanTrackingDisplayValue(rawTaiwanId);
    const searchText = `${displayTaiwanId} ${rawTaiwanId}`.toLowerCase();
    if (keyword && !searchText.includes(keyword)) return;

    const shippedAt = parcel.shipped_to_taiwan_time || "";
    const ts = Number.isFinite(new Date(shippedAt).getTime()) ? new Date(shippedAt).getTime() : 0;

    if (!groupMap.has(rawTaiwanId)) {
      const meta = groupMetaMap.get(rawTaiwanId) || { deliveredAt: "", settlementCny: null, settlementTwd: null, shippingMethod: "", shippingAddress: "" };
      groupMap.set(rawTaiwanId, {
        rawTaiwanId,
        displayTaiwanId,
        deliveredAt: meta.deliveredAt,
        latestTs: ts,
        latestDate: formatDateOnly(shippedAt),
        settlementCny: meta.settlementCny,
        settlementTwd: meta.settlementTwd,
        shippingMethod: meta.shippingMethod,
        shippingAddress: meta.shippingAddress,
        items: []
      });
    }

    const group = groupMap.get(rawTaiwanId);
    if (ts >= group.latestTs) {
      group.latestTs = ts;
      group.latestDate = formatDateOnly(shippedAt);
    }

    group.items.push({
      weight: Number(parcel.weight_kg || 0),
      chinaTracking: parcel.tracking_id_china,
      ownerName: friend.name || "-",
      remark: (parcel.remark || "").trim(),
      ts
    });
  });

  const groups = [...groupMap.values()].sort((a, b) => b.latestTs - a.latestTs);
  groups.forEach((group) => {
    group.items.sort((a, b) => {
      const ownerOrder = (a.ownerName || "").localeCompare((b.ownerName || ""), "zh-TW");
      if (ownerOrder !== 0) return ownerOrder;
      return b.ts - a.ts;
    });
  });

  els.shippedSummaryList.innerHTML = "";

  if (!groups.length) {
    els.shippedSummaryList.textContent = "目前沒有符合條件的已轉出資料。";
    return;
  }

  const formatWeightText = (value) => Number(value || 0).toFixed(1).replace(/\.0$/, "");
  const formatItemLine = (item) => `${item.weight.toFixed(1)} ${item.chinaTracking} ${item.ownerName}${item.remark ? ` ${item.remark}` : ""}`;
  const totalWeight = groups.reduce((sum, group) => {
    return sum + group.items.reduce((sub, item) => sub + item.weight, 0);
  }, 0);

  const totalEl = document.createElement("div");
  totalEl.className = "shipped-summary-total";
  totalEl.textContent = `合計重量: ${Number(totalWeight || 0).toFixed(1)}kg`;
  els.shippedSummaryList.appendChild(totalEl);

  // Bulk catch-up: old groups whose carrier status is unknown/stuck are almost certainly delivered.
  const STALE_DAYS = 7;
  const staleCutoff = Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000;
  const staleGroups = groups.filter((group) => {
    if (group.deliveredAt || isUnsetTaiwanTrackingId(group.rawTaiwanId)) return false;
    if (!group.latestTs || group.latestTs > staleCutoff) return false;
    const confirmed = parseTaiwanTrackingIds(group.rawTaiwanId)
      .map((id) => state.trackingStatus.items[normalizeTrackingForStatus(id, group.shippingMethod)])
      .filter(Boolean);
    return !(confirmed.length && confirmed.every((row) => row.status === "已到貨"));
  });
  if (staleGroups.length) {
    const bulkBtn = document.createElement("button");
    bulkBtn.type = "button";
    bulkBtn.className = "btn small";
    bulkBtn.textContent = `把出貨超過 ${STALE_DAYS} 天的 ${staleGroups.length} 組標為已到貨`;
    bulkBtn.addEventListener("click", () => {
      if (!confirm(`確定把 ${staleGroups.length} 組（出貨超過 ${STALE_DAYS} 天、尚未標記到貨）標為已到貨？`)) return;
      const stamp = nowIso();
      staleGroups.forEach((group) => {
        const target = state.data.taiwan_parcel_groups.find((g) => (g.tracking_id_taiwan || "").trim() === group.rawTaiwanId);
        if (target) target.delivered_at = stamp;
      });
      persistAndRender(`已標記 ${staleGroups.length} 組為已到貨`);
    });
    els.shippedSummaryList.appendChild(bulkBtn);
  }

  // Group by shipped month: current month stays flat, older months are folded away.
  const monthKeyOf = (ts) => {
    if (!ts) return "unknown";
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };
  const nowDate = new Date();
  const currentMonthKey = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}`;
  const monthBuckets = new Map();
  const getGroupContainer = (group) => {
    const key = monthKeyOf(group.latestTs);
    if (key === currentMonthKey) return els.shippedSummaryList;
    if (!monthBuckets.has(key)) {
      const wrap = document.createElement("details");
      wrap.className = "shipped-month";
      wrap.open = !!keyword || state.openShippedMonths.has(key);
      wrap.addEventListener("toggle", () => {
        if (keyword) return;
        if (wrap.open) state.openShippedMonths.add(key);
        else state.openShippedMonths.delete(key);
      });
      const head = document.createElement("summary");
      const body = document.createElement("div");
      body.className = "shipped-month-body";
      wrap.append(head, body);
      els.shippedSummaryList.appendChild(wrap);
      monthBuckets.set(key, { key, head, body, count: 0, weight: 0 });
    }
    const bucket = monthBuckets.get(key);
    bucket.count += 1;
    bucket.weight += group.items.reduce((sum, item) => sum + item.weight, 0);
    return bucket.body;
  };

  groups.forEach((group) => {
    const detail = document.createElement("details");
    detail.className = "shipped-group";

    const summary = document.createElement("summary");
    const summaryTaiwan = document.createElement("span");
    summaryTaiwan.className = "tw-copy-trigger";
    summaryTaiwan.textContent = `台灣單號 ${group.displayTaiwanId}`;
    summaryTaiwan.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (isUnsetTaiwanTrackingId(group.rawTaiwanId)) return toast("此單尚未填台灣單號");
      copyText(formatTaiwanTrackingDisplay(group.rawTaiwanId));
    });
    summary.append(summaryTaiwan, document.createTextNode(` | 日期 ${group.latestDate}`));
    const trackingBadge = buildTrackingBadge(group);
    if (trackingBadge) summary.append(document.createTextNode(" "), trackingBadge);
    detail.appendChild(summary);

    const groupWeight = group.items.reduce((sum, item) => sum + item.weight, 0);

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn small shipped-copy-btn";
    copyBtn.textContent = "複製此單號內容";
    copyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const lines = [
        `台灣單號 ${group.displayTaiwanId} | 日期 ${group.latestDate}`,
        ...group.items.map((item) => formatItemLine(item))
      ];
      lines.push("");
      lines.push(`此單號合計重量: ${Number(groupWeight || 0).toFixed(1)}kg`);
      lines.push(`寄出方式: ${group.shippingMethod || "未填"}`);
      lines.push(`地址: ${group.shippingAddress || "-"}`);
      lines.push(`出貨時間: ${group.latestDate}`);
      copyText(lines.join(NL));
    });

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn small shipped-copy-btn";
    editBtn.textContent = "修改";
    editBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();

      const currentTracking = isUnsetTaiwanTrackingId(group.rawTaiwanId) ? "" : group.rawTaiwanId;
      const trackingInput = prompt("修改台灣單號（可留空）：", currentTracking);
      if (trackingInput === null) return;

      const methodInput = prompt("修改寄出方式（超商/黑貓/新竹）：", group.shippingMethod || "超商");
      if (methodInput === null) return;
      const shippingMethod = (methodInput || "").trim();
      if (!["超商", "黑貓", "新竹"].includes(shippingMethod)) return toast("寄出方式僅可填：超商/黑貓/新竹");

      const shippingAddressInput = prompt("修改地址/門市（可空白）：", group.shippingAddress || "");
      if (shippingAddressInput === null) return;
      const shippingAddress = (shippingAddressInput || "").trim();

      const cnyInput = prompt("修改總金額人民幣：", String(group.settlementCny ?? ""));
      if (cnyInput === null) return;
      const cny = Number.parseFloat((cnyInput || "").trim());
      if (!Number.isFinite(cny) || cny < 0) return toast("人民幣金額格式錯誤");

      const twdInput = prompt("修改總金額台幣：", String(group.settlementTwd ?? ""));
      if (twdInput === null) return;
      const twd = Number.parseFloat((twdInput || "").trim());
      if (!Number.isFinite(twd) || twd < 0) return toast("台幣金額格式錯誤");

      updateTaiwanGroupInfo(group.rawTaiwanId, {
        trackingId: trackingInput,
        shippingMethod,
        shippingAddress,
        cny,
        twd
      });
    });

    const ownerWeightMap = new Map();
    group.items.forEach((item) => {
      ownerWeightMap.set(item.ownerName, (ownerWeightMap.get(item.ownerName) || 0) + item.weight);
    });
    const ownerNames = [...ownerWeightMap.keys()];

    const tools = document.createElement("div");
    tools.className = "shipped-owner-tools";

    const amountInfo = document.createElement("div");
    amountInfo.className = "shipped-amount-info";
    const groupFxRate = (Number.isFinite(group.settlementCny) && group.settlementCny > 0 && Number.isFinite(group.settlementTwd))
      ? (group.settlementTwd / group.settlementCny).toFixed(4)
      : "-";
    amountInfo.textContent = `寄出方式：${group.shippingMethod || "未填"} | 地址：${group.shippingAddress || "-"} | 總金額人民幣：${group.settlementCny ?? "-"} | 總金額台幣：${group.settlementTwd ?? "-"} | 匯率：${groupFxRate}`;

    const ownerSelect = document.createElement("select");
    ownerNames.forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      ownerSelect.appendChild(opt);
    });

    const ownerWeightInput = document.createElement("input");
    ownerWeightInput.type = "number";
    ownerWeightInput.min = "0";
    ownerWeightInput.step = "0.1";

    const syncOwnerWeight = () => {
      const selectedOwner = ownerSelect.value;
      const ownerWeight = ownerWeightMap.get(selectedOwner) || 0;
      ownerWeightInput.value = Number(ownerWeight || 0).toFixed(1);
    };
    syncOwnerWeight();
    ownerSelect.addEventListener("change", syncOwnerWeight);

    const copyOwnerBtn = document.createElement("button");
    copyOwnerBtn.type = "button";
    copyOwnerBtn.className = "btn small";
    copyOwnerBtn.textContent = "複製件主單號";
    copyOwnerBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const owner = ownerSelect.value;
      const ownerItems = group.items.filter((item) => item.ownerName === owner);
      if (!ownerItems.length) return toast("此件主沒有資料");
      copyText(ownerItems.map((item) => formatItemLine(item)).join(NL));
    });

    const settleCopyBtn = document.createElement("button");
    settleCopyBtn.type = "button";
    settleCopyBtn.className = "btn small";
    settleCopyBtn.textContent = "結算複製";
    settleCopyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const owner = ownerSelect.value;
      const ownerItems = group.items.filter((item) => item.ownerName === owner);
      if (!ownerItems.length) return toast("此件主沒有資料");

      const ownerWeight = Number.parseFloat((ownerWeightInput.value || "").trim());
      if (!Number.isFinite(ownerWeight) || ownerWeight < 0) return toast("件主總重格式錯誤");

      if (groupWeight <= 0) return toast("此包裹總重為 0，無法結算");

      if (!Number.isFinite(group.settlementCny) || !Number.isFinite(group.settlementTwd)) {
        return toast("此筆未填結帳人民幣/台幣總金額");
      }

      const cnyUnit = group.settlementCny / groupWeight;
      const twdUnit = group.settlementTwd / groupWeight;
      const ownerCny = cnyUnit * ownerWeight;
      const ownerTwd = twdUnit * ownerWeight;
      const fxRate = group.settlementCny > 0 ? (group.settlementTwd / group.settlementCny) : null;

      const lines = [`台灣單號 ${group.displayTaiwanId}`, ...ownerItems.map((item) => formatItemLine(item))];
      lines.push(`總重${formatWeightText(ownerWeight)}kg`);
      lines.push(`寄出方式: ${group.shippingMethod || "未填"}`);
      lines.push(`地址: ${group.shippingAddress || "-"}`);
      if (Number.isFinite(fxRate)) {
        lines.push(`匯率(台幣/人民幣): *${fxRate.toFixed(4)}*`);
      }
      lines.push(`人民幣${group.settlementCny}/總重${formatWeightText(groupWeight)} = *${cnyUnit.toFixed(2)}*`);
      lines.push(`${cnyUnit.toFixed(2)}*${formatWeightText(ownerWeight)} = *${ownerCny.toFixed(2)}*`);
      lines.push(`台幣${group.settlementTwd}/總重${formatWeightText(groupWeight)} = *${twdUnit.toFixed(2)}*`);
      lines.push(`${twdUnit.toFixed(2)}*${formatWeightText(ownerWeight)} = *${ownerTwd.toFixed(2)}*`);
      copyText(lines.join(NL));
    });

    tools.append("件主", ownerSelect, "件主總重", ownerWeightInput, copyOwnerBtn, settleCopyBtn);

    const ul = document.createElement("ul");
    ul.className = "shipped-group-items";

    let currentOwner = "";
    group.items.forEach((item) => {
      if (item.ownerName !== currentOwner) {
        currentOwner = item.ownerName;
        const ownerLi = document.createElement("li");
        ownerLi.className = "owner-divider";
        ownerLi.textContent = `【${currentOwner}】`;
        ul.appendChild(ownerLi);
      }
      const li = document.createElement("li");
      li.textContent = formatItemLine(item);
      ul.appendChild(li);
    });

    const footer = document.createElement("div");
    footer.className = "shipped-group-footer";
    footer.innerHTML = `此單號合計重量: ${Number(groupWeight || 0).toFixed(1)}kg<br>出貨時間: ${group.latestDate}`;

    const deliveredBtn = document.createElement("button");
    deliveredBtn.type = "button";
    deliveredBtn.className = "btn small shipped-copy-btn";
    deliveredBtn.textContent = group.deliveredAt ? "取消已到貨" : "標記已到貨";
    deliveredBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      setTaiwanGroupDelivered(group.rawTaiwanId, !group.deliveredAt);
    });

    detail.appendChild(copyBtn);
    detail.appendChild(editBtn);
    detail.appendChild(deliveredBtn);
    detail.appendChild(amountInfo);
    detail.appendChild(tools);
    detail.appendChild(ul);
    detail.appendChild(footer);
    getGroupContainer(group).appendChild(detail);
  });

  monthBuckets.forEach((bucket) => {
    const label = bucket.key === "unknown"
      ? "日期不明"
      : `${bucket.key.slice(0, 4)} 年 ${Number(bucket.key.slice(5))} 月`;
    bucket.head.textContent = `${label}｜${bucket.count} 組｜${bucket.weight.toFixed(1)}kg（點開查看）`;
  });
}

function renderFriendPanel() {
  els.emptyState.classList.add("hidden");
  els.friendPanel.classList.remove("hidden");

  renderParcelRows();
  renderShippedSummary();
}

function render() {
  updateFriendListCollapseUI();
  updateSectionCollapseUI();
  updateSidebarMenuUI();
  renderFriendList();
  renderFriendSelects();
  renderFriendPanel();
  renderInbox();
}

function markSelectedArrived() {
  const selected = [];
  state.data.friends.forEach((friend) => {
    friend.parcels.forEach((parcel) => {
      if (state.selectedParcelIds.has(parcel.id)) selected.push(parcel);
    });
  });
  if (!selected.length) return toast("\u8acb\u5148\u52fe\u9078\u55ae\u865f");

  const now = nowIso();
  selected.forEach((parcel) => {
    parcel.status = "arrived_at_warehouse";
    parcel.arrived_at_warehouse_time = now;
    parcel.shipped_to_taiwan_time = null;
    if (parcel.taiwan_parcel_group_id) {
      linkParcelToTaiwanGroup(parcel.id, "");
      parcel.taiwan_parcel_group_id = null;
    }
  });

  state.selectedParcelIds.clear();
  persistAndRender("\u5df2\u66f4\u65b0\u70ba\u5df2\u5230\u96c6\u904b\u5009");
}

function markSelectedShipped() {
  const selected = [];
  state.data.friends.forEach((friend) => {
    friend.parcels.forEach((parcel) => {
      if (state.selectedParcelIds.has(parcel.id)) selected.push(parcel);
    });
  });
  if (!selected.length) return toast("請先勾選單號");

  const { blocked, allowed } = splitUnassignedTargets(selected);
  if (!allowed.length) {
    confirm(`${unassignedShipNotice(blocked)}\n\n這次不會出貨。`);
    return;
  }
  if (blocked.length && !confirm(`${unassignedShipNotice(blocked)}\n\n其餘 ${allowed.length} 筆繼續出貨？`)) return;

  let targets = allowed;
  const alreadyShipped = targets.filter((parcel) => parcel.status === "shipped_to_taiwan");
  if (alreadyShipped.length) {
    const moveToo = confirm(
      `選取中有 ${alreadyShipped.length} 筆已經是「已出轉運」（屬於其他台灣單號）。\n\n` +
      `按「確定」：一起移到這次的新單\n按「取消」：只處理未出轉運的 ${allowed.length - alreadyShipped.length} 筆`
    );
    if (!moveToo) targets = allowed.filter((parcel) => parcel.status !== "shipped_to_taiwan");
  }
  if (!targets.length) return toast("沒有需要標記的單號");

  const hasPending = targets.some((parcel) => parcel.status === "pending_arrival");
  if (hasPending && !confirm("選取中包含『未到集運倉』單號，確定仍要改為已出轉運嗎？")) return;

  const details = promptShipmentDetails();
  if (!details) return;
  shipParcels(targets, details);
}

function promptShipmentDetails(defaults = {}) {
  const trackingTaiwanRaw = prompt("輸入台灣單號（可留空，之後可在此單修改）：", defaults.taiwanTracking || "") || "";
  const taiwanTrackingId = normalizeTaiwanTrackingInput(trackingTaiwanRaw);

  const existingGroup = state.data.taiwan_parcel_groups.find((g) => g.tracking_id_taiwan === taiwanTrackingId);
  if (existingGroup) {
    const mergeOk = confirm(
      `台灣單號「${getTaiwanTrackingDisplayValue(taiwanTrackingId)}」已經有 ${existingGroup.china_tracking_ids.length} 件在已轉出清單。\n\n確定要併入同一張嗎？`
    );
    if (!mergeOk) {
      toast("已取消，請改用新的台灣單號");
      return null;
    }
  }

  const methodRaw = prompt("輸入寄出方式（超商/黑貓/新竹，必填）：", "新竹");
  if (methodRaw === null) {
    toast("已略過操作");
    return null;
  }
  const shippingMethod = (methodRaw || "").trim();
  if (!["超商", "黑貓", "新竹"].includes(shippingMethod)) {
    toast("寄出方式僅可填：超商/黑貓/新竹");
    return null;
  }

  const shippingAddressRaw = prompt("輸入地址/門市（可空白）：", defaults.address || "");
  if (shippingAddressRaw === null) {
    toast("已略過操作");
    return null;
  }

  const cnyRaw = prompt("輸入人民幣總金額（必填）：", defaults.cny ?? "");
  if (cnyRaw === null) {
    toast("已略過操作");
    return null;
  }
  const cny = Number.parseFloat(String(cnyRaw).trim());
  if (!Number.isFinite(cny) || cny < 0) {
    toast("人民幣金額格式錯誤");
    return null;
  }

  const twdDefault = Number.isFinite(Number(defaults.twd)) ? String(defaults.twd) : "";
  const twdRaw = prompt("輸入台幣總金額（必填）：", twdDefault);
  if (twdRaw === null) {
    toast("已略過操作");
    return null;
  }
  const twd = Number.parseFloat((twdRaw || "").trim());
  if (!Number.isFinite(twd) || twd < 0) {
    toast("台幣金額格式錯誤");
    return null;
  }

  return { taiwanTrackingId, shippingMethod, shippingAddress: (shippingAddressRaw || "").trim(), cny, twd };
}

function shipParcels(targets, details) {
  const { blocked, allowed } = splitUnassignedTargets(targets);
  if (!allowed.length) {
    toast(blocked.length ? `${unassignedShipNotice(blocked)}。這次不會出貨。` : "沒有需要標記的單號");
    return;
  }

  const group = upsertTaiwanGroupByTracking(details.taiwanTrackingId);
  group.settlement_total_cny = Number(details.cny.toFixed(2));
  group.settlement_total_twd = Number(details.twd.toFixed(2));
  group.shipping_method = details.shippingMethod;
  group.shipping_address = details.shippingAddress;
  allowed.forEach((parcel) => {
    parcel.status = "shipped_to_taiwan";
    parcel.taiwan_parcel_group_id = group.id;
    if (!parcel.shipped_to_taiwan_time) parcel.shipped_to_taiwan_time = nowIso();
    linkParcelToTaiwanGroup(parcel.id, group.id);
  });

  state.selectedParcelIds.clear();
  persistAndRender(blocked.length
    ? `已更新為已出轉運；${unassignedShipNotice(blocked)}`
    : "已更新為已出轉運");
}

function applySyncPill(el, sync) {
  if (!el) return;
  const info = sync || { state: "offline", label: "淘寶同步未連線", detail: "" };
  el.classList.remove("sync-running", "sync-degraded", "sync-offline");
  el.classList.add(
    info.state === "running" ? "sync-running" : info.state === "degraded" ? "sync-degraded" : "sync-offline"
  );
  el.textContent = info.label || "淘寶同步未連線";
  const tip = [info.detail, info.conversation, info.lastHeartbeatAt ? `心跳 ${formatTime(info.lastHeartbeatAt)}` : ""]
    .filter(Boolean)
    .join("｜");
  el.title = tip || info.label || "";
}

async function fetchInboxState() {
  if (!state.authReady) return;
  try {
    const response = await authRequest("/api/inbox/state", { method: "GET" });
    if (!response.ok) return;
    const json = await response.json();
    state.inbox = {
      pending: json.pending || [],
      log: json.log || [],
      sync: json.sync || { state: "offline", label: "淘寶同步未連線" },
      syncLine: json.syncLine || { state: "offline", label: "LINE記事本同步未連線" }
    };
    renderInbox();
  } catch (error) {
    console.error(error);
  }
}

// Carrier status comes from 主控台 via our backend. Failure just hides the badges.
const TRACKING_STATUS_REFRESH_MS = 60 * 1000;
let trackingStatusLoading = false;

async function fetchTrackingStatus(force = false) {
  if (!state.authReady || trackingStatusLoading) return;
  if (!force && Date.now() - state.trackingStatus.fetchedAt < TRACKING_STATUS_REFRESH_MS) return;
  trackingStatusLoading = true;
  try {
    const response = await authRequest("/api/order-tool/tracking-status", { method: "GET" });
    if (!response.ok) return;
    const json = await response.json();
    state.trackingStatus = { items: json.items || {}, fetchedAt: Date.now() };
    renderShippedSummary();
  } catch (error) {
    console.error(error);
  } finally {
    trackingStatusLoading = false;
  }
}

/** Same key rules as the backend/主控台: letters (超商) keep alnum uppercase, otherwise digits only. */
function normalizeTrackingForStatus(rawId, shippingMethod) {
  const compact = String(rawId || "").trim().replace(/\s+/g, "");
  if ((shippingMethod || "").trim() === "超商" || /[a-zA-Z]/.test(compact)) {
    return compact.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  }
  return compact.replace(/\D/g, "");
}

function formatStatusAge(iso) {
  const ts = Date.parse(iso || "");
  if (!Number.isFinite(ts)) return "";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Returns a badge element for a shipped group, or null when 主控台 has no record (e.g. older than 7 days). */
const TRACKING_FAILURE_TEXT = /failed|HTTP|fetch|timeout|逾時|查詢失敗|驗證碼|OCR|已停用|尚未支援|未回結果|異常|錯誤/i;

function buildTrackingBadge(group) {
  if (!group) return null;

  // Manual mark wins: the carrier lookup can fail (e.g. HCT blocks the server IP) while the parcel already arrived.
  if (group.deliveredAt) {
    const manual = document.createElement("span");
    manual.className = "tracking-badge tracking-arrived";
    manual.textContent = "已到貨";
    manual.title = `手動標記 ${formatStatusAge(group.deliveredAt)}`;
    return manual;
  }
  if (isUnsetTaiwanTrackingId(group.rawTaiwanId)) return null;

  const rows = parseTaiwanTrackingIds(group.rawTaiwanId)
    .map((id) => state.trackingStatus.items[normalizeTrackingForStatus(id, group.shippingMethod)])
    .filter(Boolean);
  if (!rows.length) return null;

  const pendingRows = rows.filter((row) => row.status !== "已到貨");
  const arrivedAll = pendingRows.length === 0;
  const pick = arrivedAll ? rows[0] : pendingRows[0];
  const isFailureText = !arrivedAll && TRACKING_FAILURE_TEXT.test(pick.status_text || "");
  const checked = formatStatusAge(pick.last_check_date);

  const badge = document.createElement("span");
  if (isFailureText) {
    // Do not claim "運輸中" when the lookup itself is broken; the real state is unknown.
    badge.className = "tracking-badge tracking-unknown";
    badge.textContent = "貨態查不到";
    badge.title = [pick.carrier, checked ? `最後查詢 ${checked}` : "", "物流網站暫時查不到，可手動標記已到貨"].filter(Boolean).join("｜");
    return badge;
  }
  badge.className = `tracking-badge ${arrivedAll ? "tracking-arrived" : "tracking-transit"}`;
  const label = arrivedAll ? "已到貨" : "運輸中";
  const text = pick.status_text || "";
  badge.textContent = text ? `${label}・${text}` : label;
  badge.title = [pick.carrier, checked ? `最後查詢 ${checked}` : "", pick.status_text].filter(Boolean).join("｜");
  return badge;
}

function setTaiwanGroupDelivered(rawTaiwanId, delivered) {
  const target = state.data.taiwan_parcel_groups.find((g) => (g.tracking_id_taiwan || "").trim() === rawTaiwanId);
  if (!target) return toast("找不到這組台灣單號");
  if (delivered) target.delivered_at = nowIso();
  else delete target.delivered_at;
  persistAndRender(delivered ? "已標記為已到貨" : "已取消已到貨");
}

function formatInboxLogText(entry) {
  const text = String(entry?.text || "");
  if (/^(淘寶|LINE)\//.test(text)) return text;
  if (/LINE記事本/.test(text)) {
    return `LINE/${text.replace(/^LINE記事本自動新增\s*/, "記事本自動新增 ")}`;
  }
  if (/微信面單/.test(text) || entry?.type === "wechat_label") {
    return `微信/${text.replace(/^微信面單入庫\s*/, "入庫 ")}`;
  }
  if (
    entry?.type === "inbound"
    || entry?.type === "quote"
    || entry?.type === "taiwan"
    || entry?.type === "orders"
    || /淘寶訂單自動新增|自動入庫|收到出貨報價|台灣單號/.test(text)
  ) {
    const body = text.replace(/^淘寶訂單自動新增\s*/, "訂單自動新增 ");
    return `淘寶/${body}`;
  }
  return text;
}

async function resolvePendingShipment(id, action) {
  try {
    await authRequest(`/api/inbox/pending/${encodeURIComponent(id)}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action })
    });
  } catch (error) {
    console.error(error);
  }
  await fetchInboxState();
}

function confirmPendingShipment(pending) {
  const index = buildTrackingIndex();
  const targets = [];
  const missing = [];
  const alreadyShipped = [];
  const unassigned = [];

  pending.items.forEach((item) => {
    const entries = index.get(item.tracking.toLowerCase()) || [];
    if (!entries.length) {
      missing.push(item.tracking);
      return;
    }
    entries.forEach(({ friend, parcel }) => {
      if (parcel.status === "shipped_to_taiwan") alreadyShipped.push(item.tracking);
      else if (isUnassignedOwner(friend)) unassigned.push(item.tracking);
      else targets.push({ parcel, weight: item.weight });
    });
  });

  const uniqueList = (list) => [...new Set(list)];
  if (!targets.length) {
    if (unassigned.length) {
      const lines = [`還在件主未填，請先選定件主：${uniqueList(unassigned).join("、")}`];
      if (alreadyShipped.length) lines.push(`已出轉運：${uniqueList(alreadyShipped).join("、")}`);
      if (missing.length) lines.push(`還沒 key：${uniqueList(missing).join("、")}`);
      lines.push("這次不會出貨。");
      confirm(lines.join("\n"));
      return;
    }
    if (confirm("這筆報價的單號都已出轉運或還沒 key，要直接略過嗎？")) resolvePendingShipment(pending.id, "dismissed");
    return;
  }
  const notes = [];
  if (unassigned.length) notes.push(`還在件主未填，請先選定件主：${uniqueList(unassigned).join("、")}`);
  if (missing.length) notes.push(`還沒 key：${missing.join("、")}`);
  if (alreadyShipped.length) notes.push(`已出轉運：${alreadyShipped.join("、")}`);
  if (notes.length && !confirm(`${notes.join("\n")}\n\n其餘 ${targets.length} 筆照常出貨？`)) return;

  const details = promptShipmentDetails({
    address: pending.address,
    cny: pending.cny,
    twd: pending.paid_twd,
    taiwanTracking: pending.taiwan_tracking
  });
  if (!details) return;

  targets.forEach(({ parcel, weight }) => {
    if (Number.isFinite(weight)) parcel.weight_kg = weight;
  });
  shipParcels(targets.map(({ parcel }) => parcel), details);
  resolvePendingShipment(pending.id, "confirmed");
}

function renderInbox() {
  if (!els.inboxCard) return;
  const { pending, log, sync, syncLine } = state.inbox;
  const hasSyncInfo = Boolean(sync?.lastHeartbeatAt || syncLine?.lastHeartbeatAt || sync?.state || syncLine?.state || log.length);
  els.inboxCard.classList.toggle("hidden", !pending.length && !log.length && !hasSyncInfo);
  applySyncPill(els.taobaoSyncStatus, sync);
  applySyncPill(els.inboxSyncStatus, sync);
  applySyncPill(els.lineSyncStatus, syncLine || { state: "offline", label: "LINE記事本同步未連線" });
  applySyncPill(els.inboxLineSyncStatus, syncLine || { state: "offline", label: "LINE記事本同步未連線" });
  if (els.inboxSyncDetail) {
    const parts = [];
    if (sync?.detail || sync?.conversation || sync?.lastHeartbeatAt) {
      parts.push([
        "淘寶",
        sync.detail,
        sync.conversation,
        sync.lastHeartbeatAt ? `最近回報 ${formatTime(sync.lastHeartbeatAt)}` : ""
      ].filter(Boolean).join("｜"));
    }
    if (syncLine?.detail || syncLine?.conversation || syncLine?.lastHeartbeatAt) {
      parts.push([
        "LINE",
        syncLine.detail,
        syncLine.conversation,
        syncLine.lastHeartbeatAt ? `最近回報 ${formatTime(syncLine.lastHeartbeatAt)}` : ""
      ].filter(Boolean).join("｜"));
    }
    els.inboxSyncDetail.textContent = parts.join(" ／ ");
    els.inboxSyncDetail.classList.toggle("hidden", !parts.length);
  }

  els.inboxPendingList.innerHTML = "";
  if (!pending.length) {
    const empty = document.createElement("p");
    empty.className = "helper-text";
    empty.textContent = "目前沒有待確認的出貨。";
    els.inboxPendingList.appendChild(empty);
  }

  const index = buildTrackingIndex();
  pending.forEach((item) => {
    const box = document.createElement("div");
    box.className = "inbox-pending";

    const title = document.createElement("div");
    title.className = "inbox-pending-title";
    title.textContent = `待確認出貨｜${item.message_ts || ""}`;

    const list = document.createElement("ul");
    item.items.forEach((line) => {
      const entry = (index.get(line.tracking.toLowerCase()) || [])[0];
      const li = document.createElement("li");
      const owner = entry ? entry.friend.name : "（單號未key）";
      const remark = entry?.parcel?.remark ? ` ${entry.parcel.remark}` : "";
      const shipped = entry?.parcel?.status === "shipped_to_taiwan" ? "（已出轉運）" : "";
      li.textContent = `${Number(line.weight).toFixed(1)} ${line.tracking} ${owner}${remark}${shipped}`;
      if (!entry) li.className = "inbox-missing";
      list.appendChild(li);
    });

    const meta = document.createElement("div");
    meta.className = "inbox-pending-meta";
    const paidTwd = Number(item.paid_twd);
    const paidRate = Number(item.paid_rate);
    const paidText = Number.isFinite(paidTwd)
      ? `｜已付台幣 ${paidTwd}${Number.isFinite(paidRate) ? `（匯率 ${paidRate}）` : ""}`
      : "";
    meta.textContent = `合計 ${item.total_weight ?? "-"}kg｜人民幣 ${item.cny ?? "未抓到"}${paidText}｜地址：${item.address || "未抓到"}｜台灣單號：${item.taiwan_tracking || "還沒收到"}`;

    const actions = document.createElement("div");
    actions.className = "button-row wrap";
    const confirmBtn = document.createElement("button");
    confirmBtn.className = "btn success";
    confirmBtn.textContent = "確認出貨";
    confirmBtn.addEventListener("click", () => confirmPendingShipment(item));
    const dismissBtn = document.createElement("button");
    dismissBtn.className = "btn";
    dismissBtn.textContent = "略過";
    dismissBtn.addEventListener("click", () => {
      if (confirm("確定略過這筆出貨報價？")) resolvePendingShipment(item.id, "dismissed");
    });
    actions.append(confirmBtn, dismissBtn);

    box.append(title, list, meta, actions);
    els.inboxPendingList.appendChild(box);
  });

  els.inboxLogList.innerHTML = "";
  [...log].reverse().slice(0, 10).forEach((entry) => {
    const li = document.createElement("li");
    li.textContent = `${formatTime(entry.at)}｜${formatInboxLogText(entry)}`;
    els.inboxLogList.appendChild(li);
  });
}

function copySelectedChina() {
  const text = [];
  state.data.friends.forEach((friend) => {
    friend.parcels.forEach((parcel) => {
      if (state.selectedParcelIds.has(parcel.id)) text.push(parcel.tracking_id_china);
    });
  });
  if (!text.length) return toast("\u6c92\u6709\u53ef\u8907\u88fd\u8cc7\u6599");
  copyText(text.join("\n"));
}

function copySelectedChinaWithRemark() {
  const text = [];
  let totalWeight = 0;
  state.data.friends.forEach((friend) => {
    friend.parcels.forEach((parcel) => {
      if (!state.selectedParcelIds.has(parcel.id)) return;
      const weightText = Number(parcel.weight_kg || 0).toFixed(1);
      totalWeight += Number(parcel.weight_kg || 0);
      const remark = (parcel.remark || "").trim();
      text.push(remark ? `${weightText} ${parcel.tracking_id_china} ${remark}` : `${weightText} ${parcel.tracking_id_china}`);
    });
  });
  if (!text.length) return toast("沒有可複製資料");
  text.push(`總重量累計: ${totalWeight.toFixed(1)}kg`);
  copyText(text.join("\n"));
}

function copySelectedTaiwan() {
  const taiwanIds = new Set();
  state.data.friends.forEach((friend) => {
    friend.parcels.forEach((parcel) => {
      if (!state.selectedParcelIds.has(parcel.id)) return;
      const rawTaiwanId = (getTaiwanIdForParcel(parcel) || "").trim();
      if (!rawTaiwanId || isUnsetTaiwanTrackingId(rawTaiwanId)) return;
      const tw = formatTaiwanTrackingDisplay(rawTaiwanId);
      parseTaiwanTrackingIds(tw).forEach((id) => taiwanIds.add(id));
    });
  });
  const text = [...taiwanIds].join("\n");
  if (!text) return toast("\u6c92\u6709\u53ef\u8907\u88fd\u8cc7\u6599");
  copyText(text);
}

function toggleSelectAll(checked) {
  const rows = [];
  getScopeFriends().forEach((friend) => {
    getFilteredParcels(friend)
      .filter((parcel) => parcel.status !== "shipped_to_taiwan")
      .forEach((parcel) => rows.push(parcel));
  });
  rows.forEach((parcel) => {
    if (checked) state.selectedParcelIds.add(parcel.id);
    else state.selectedParcelIds.delete(parcel.id);
  });
  renderParcelRows();
}

async function loadDataAndRender() {
  try {
    const { data, version } = await loadFromBackend();
    state.data = data;
    state.syncBase = cloneData(data);
    state.serverVersion = version;
  } catch (error) {
    console.error(error);
    if (error?.status === 401) {
      handleUnauthorized();
      return false;
    }
    state.data = { ...EMPTY_DATA };
    state.syncBase = null;
    state.serverVersion = null;
    toast("後端資料讀取失敗，請先確認 Railway API 設定");
  }

  state.selectedFriendId = state.data.friends[0]?.id || null;
  render();
  fetchInboxState();
  fetchTrackingStatus(true);
  return true;
}

async function init() {
  updatePersistenceBadge();
  updateFriendListCollapseUI();
  updateSidebarMenuUI();
  setLogoutVisible(false);
  setAuthOverlayVisible(true);
  setAuthError("");

  els.friendListToggleArea.addEventListener("click", () => {
    state.friendListCollapsed = !state.friendListCollapsed;
    updateFriendListCollapseUI();
  });

  if (els.friendMenuBtn) {
    els.friendMenuBtn.addEventListener("click", () => {
      if (!shouldUseSidebarDrawer()) return;
      state.sidebarMenuOpen = !state.sidebarMenuOpen;
      if (state.sidebarMenuOpen) {
        state.friendListCollapsed = false;
        updateFriendListCollapseUI();
      }
      updateSidebarMenuUI();
    });
  }

  if (els.loginBtn) {
    els.loginBtn.addEventListener("click", async () => {
      if (state.authReady) return;
      const button = els.loginBtn;
      button.disabled = true;
      setAuthError("");
      try {
        const ok = await loginWithPassword();
        if (!ok) return;
        state.authReady = true;
        setAuthOverlayVisible(false);
        setLogoutVisible(true);
        await loadDataAndRender();
      } catch (error) {
        console.error(error);
        setAuthError("登入失敗，請稍後再試");
      } finally {
        button.disabled = false;
      }
    });
  }

  if (els.loginPassword) {
    els.loginPassword.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && els.loginBtn) {
        e.preventDefault();
        els.loginBtn.click();
      }
    });
  }

  if (els.logoutBtn) {
    els.logoutBtn.addEventListener("click", async () => {
      await logoutSession();
      setAuthError("");
      if (els.loginUsername) els.loginUsername.focus();
    });
  }

  if (els.sidebarBackdrop) {
    els.sidebarBackdrop.addEventListener("click", closeSidebarMenu);
  }

  window.addEventListener("resize", () => {
    if (!shouldUseSidebarDrawer()) state.sidebarMenuOpen = false;
    updateSidebarMenuUI();
  });

  els.addFriendBtn.addEventListener("click", addFriend);
  if (els.backHomeBtn) els.backHomeBtn.addEventListener("click", closeSidebarMenu);

  const toggleCardByBlankClick = (cardEl, stateKey) => {
    if (!cardEl) return;
    cardEl.addEventListener("click", (e) => {
      if (e.target.closest("input,textarea,select,button,a,label")) return;
      state[stateKey] = !state[stateKey];
      updateSectionCollapseUI();
    });
  };

  toggleCardByBlankClick(els.manualToolsCard, "manualToolsCollapsed");

  els.bulkFriendSelect.addEventListener("change", (e) => {
    state.bulkTargetFriendId = e.target.value;
    updateBulkAddAvailability();
  });

  els.ownerFilter.addEventListener("change", (e) => {
    state.tableOwnerFilter = e.target.value || "all";
    state.selectedParcelIds.clear();
    renderFriendPanel();
  });

  els.bulkAddBtn.addEventListener("click", addBulkParcels);
  els.bulkInboundBtn.addEventListener("click", runBulkInbound);
  els.copyBulkInboundResultBtn.addEventListener("click", () => {
    if (!state.bulkInboundCopyText) return toast("目前沒有可複製的批量入庫結果");
    copyText(state.bulkInboundCopyText);
  });
  if (els.copyBulkInboundWeightTrackingRemarkBtn) {
    els.copyBulkInboundWeightTrackingRemarkBtn.addEventListener("click", () => {
      if (!state.bulkInboundCopyWeightTrackingRemarkText) return toast("目前沒有可複製資料");
      copyText(state.bulkInboundCopyWeightTrackingRemarkText);
    });
  }

  if (els.bulkShipBtn) els.bulkShipBtn.addEventListener("click", runBulkShip);
  if (els.copyBulkShipResultBtn) els.copyBulkShipResultBtn.addEventListener("click", () => {
    if (!state.bulkShipCopyText) return toast("目前沒有可複製的批量結果");
    copyText(state.bulkShipCopyText);
  });

  [els.searchInput, els.ownerFilter, els.statusFilter, els.priorityFilter].forEach((el) => {
    el.addEventListener("input", renderFriendPanel);
    el.addEventListener("change", renderFriendPanel);
  });

  els.selectAll.addEventListener("change", (e) => toggleSelectAll(e.target.checked));
  if (els.selectAllMobile) els.selectAllMobile.addEventListener("change", (e) => toggleSelectAll(e.target.checked));
  if (els.markArrivedBtn) els.markArrivedBtn.addEventListener("click", markSelectedArrived);
  els.markShippedBtn.addEventListener("click", markSelectedShipped);
  els.copyChinaBtn.addEventListener("click", copySelectedChina);
  if (els.copyChinaRemarkBtn) els.copyChinaRemarkBtn.addEventListener("click", copySelectedChinaWithRemark);
  if (els.copyTaiwanBtn) els.copyTaiwanBtn.addEventListener("click", copySelectedTaiwan);
  if (els.shippedTaiwanSearch) {
    els.shippedTaiwanSearch.addEventListener("input", renderShippedSummary);
  }

  const syncNow = () => {
    refreshFromServer();
    fetchInboxState();
    fetchTrackingStatus();
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) syncNow();
  });
  window.addEventListener("focus", syncNow);
  setInterval(syncNow, 15000);

  const hasSession = await checkSession();
  if (hasSession) {
    state.authReady = true;
    setAuthOverlayVisible(false);
    setLogoutVisible(true);
    await loadDataAndRender();
  } else {
    state.authReady = false;
    setAuthOverlayVisible(true);
    setLogoutVisible(false);
    if (els.loginUsername) els.loginUsername.focus();
  }
}

init();
