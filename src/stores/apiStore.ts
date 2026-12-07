import { createMemo, createSignal } from "solid-js";
import {
  apiClientApi,
  defaultAuth,
  parseAssertions,
  parseAuth,
  parseKvList,
  type ApiAssertion,
  type ApiAuth,
  type ApiCollection,
  type ApiEnvironmentRecord,
  type ApiHistoryRecord,
  type ApiKv,
  type ApiRequestRecord,
  type ApiSendResult,
} from "../utils/apiClient";
import { getApiSettings } from "../utils/apiSettings";
import { applyRequestDefaults } from "../utils/apiRequestDefaults";

/**
 * 接口调用模块的前端状态。
 *
 * 与 sessionStore 的关系：SSH / 数据库用「会话标签」表达一个正在使用中的资产，
 * 接口请求沿用同一心智 —— 一个请求 = 一个标签，标签里既可承载已保存的请求，
 * 也可承载还没落库的草稿（对应侧栏的「未保存的请求」）。
 */

export type ApiRequestSection = "params" | "headers" | "body" | "auth" | "assertions";
export type ApiResponseSection = "body" | "headers" | "request" | "assertions" | "timeline";

export interface ApiTab {
  id: string;
  /** 已保存请求的 id；草稿为空 */
  requestId?: string;
  collectionId?: string | null;
  name: string;
  method: string;
  url: string;
  params: ApiKv[];
  headers: ApiKv[];
  bodyType: string;
  body: string;
  auth: ApiAuth;
  assertions: ApiAssertion[];
  /** 与磁盘版本不一致（关闭前需要确认） */
  dirty: boolean;
  requestSection: ApiRequestSection;
  responseSection: ApiResponseSection;
  sending: boolean;
  response?: ApiSendResult;
  /** 响应面板是否展开 */
  responseOpen: boolean;
  startedAt?: number;
}

const [collections, setCollections] = createSignal<ApiCollection[]>([]);
const [requests, setRequests] = createSignal<ApiRequestRecord[]>([]);
const [environments, setEnvironments] = createSignal<ApiEnvironmentRecord[]>([]);
const [history, setHistory] = createSignal<ApiHistoryRecord[]>([]);
const [tabs, setTabs] = createSignal<ApiTab[]>([]);
const [activeTabId, setActiveTabId] = createSignal<string | null>(null);
const [loaded, setLoaded] = createSignal(false);
const [loading, setLoading] = createSignal(false);
const [draft, setDraftSignal] = createSignal<ApiTab | null>(null);

/**
 * 设置窗口与主窗口是两个独立 WebView，环境/变量必须跨窗口同步，
 * 否则在设置页改完回到主界面仍然是「未选择环境」。
 * 这里只用事件通知对端重新读库，不搬运数据，避免两边状态打架。
 */
const API_ENV_SYNC_CHANNEL = "portnest-api-environment-changed";
const envSyncChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(API_ENV_SYNC_CHANNEL) : null;
const isTauriWindow = () =>
  typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

let pendingEnvReload = false;
const reloadEnvironments = () => {
  if (loading()) {
    pendingEnvReload = true;
    return;
  }
  void load(true).catch(() => undefined);
};

if (typeof window !== "undefined") {
  window.addEventListener(API_ENV_SYNC_CHANNEL, reloadEnvironments);
  if (envSyncChannel) envSyncChannel.onmessage = reloadEnvironments;
  // 兜底：跨窗口事件偶尔丢一条时，切回主窗口再读一次库
  window.addEventListener("focus", reloadEnvironments);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reloadEnvironments();
  });
  if (isTauriWindow()) {
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen(API_ENV_SYNC_CHANNEL, reloadEnvironments))
      .catch(() => undefined);
  }
}

/** 环境变更后通知其它窗口（设置页 ↔ 主界面）重新读取 */
const notifyEnvironmentChanged = () => {
  window.dispatchEvent(new Event(API_ENV_SYNC_CHANNEL));
  envSyncChannel?.postMessage("changed");
  if (isTauriWindow()) {
    void import("@tauri-apps/api/event")
      .then(({ emit }) => emit(API_ENV_SYNC_CHANNEL, "changed"))
      .catch(() => undefined);
  }
};

/** 新建请求弹窗：null 关闭；mode 区分「手动填写」与「粘贴 cURL」 */
export interface ApiNewRequestDialog {
  collectionId: string | null;
  mode: "manual" | "curl";
}
const [newRequestDialog, setNewRequestDialog] = createSignal<ApiNewRequestDialog | null>(null);

const newTabId = () => `api-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const requestToTab = (record: ApiRequestRecord): ApiTab => ({
  id: newTabId(),
  requestId: record.id,
  collectionId: record.collection_id ?? null,
  name: record.name,
  method: record.method,
  url: record.url,
  params: parseKvList(record.params),
  headers: parseKvList(record.headers),
  bodyType: record.body_type || "none",
  body: record.body,
  auth: parseAuth(record.auth),
  assertions: parseAssertions(record.assertions),
  dirty: false,
  requestSection: "params",
  responseSection: "body",
  sending: false,
  responseOpen: Boolean(record.id),
});

const patchTab = (tabId: string, patch: Partial<ApiTab> | ((tab: ApiTab) => Partial<ApiTab>)) => {
  setTabs(previous => previous.map(tab => {
    if (tab.id !== tabId) return tab;
    const next = typeof patch === "function" ? patch(tab) : patch;
    return { ...tab, ...next };
  }));
};

/** 已激活环境 + 该环境里解析出来的变量表 */
const activeEnvironment = createMemo(() => environments().find(item => item.active) ?? null);

const environmentVariables = createMemo<Record<string, string>>(() => {
  const environment = activeEnvironment();
  if (!environment) return {};
  const result: Record<string, string> = {};
  for (const row of parseKvList(environment.variables)) {
    if (row.key.trim() && row.enabled !== false) result[row.key.trim()] = row.value;
  }
  return result;
});

/** `{{name}}` 替换；未定义变量保持原样，便于用户发现漏配 */
const resolveVariables = (raw: string, extra: Record<string, string> = {}) => {
  if (!raw || !raw.includes("{{")) return raw;
  const vars = { ...environmentVariables(), ...extra };
  return raw.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (whole, name: string) => {
    const value = vars[name.trim()];
    return value === undefined ? whole : value;
  });
};

const unresolvedVariables = (raw: string) => {
  if (!raw) return [];
  const vars = environmentVariables();
  const found = new Set<string>();
  for (const match of raw.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) {
    const name = match[1].trim();
    if (vars[name] === undefined) found.add(name);
  }
  return [...found];
};

const load = async (force = false) => {
  if (loading()) return;
  if (loaded() && !force) return;
  setLoading(true);
  try {
    const [nextCollections, nextRequests, nextEnvironments] = await Promise.all([
      apiClientApi.listCollections(),
      apiClientApi.listRequests(),
      apiClientApi.listEnvironments(),
    ]);
    setCollections(nextCollections);
    setRequests(nextRequests);
    setEnvironments(nextEnvironments);
    setLoaded(true);
  } finally {
    setLoading(false);
    if (pendingEnvReload) {
      pendingEnvReload = false;
      void load(true).catch(() => undefined);
    }
  }
};

const loadHistory = async () => {
  const records = await apiClientApi.listHistory(getApiSettings().maxHistory);
  setHistory(records);
  return records;
};

const childrenOf = (parentId: string | null) =>
  collections()
    .filter(item => (item.parent_id ?? null) === parentId)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh-CN"));

const requestsOf = (collectionId: string | null) =>
  requests()
    .filter(item => (item.collection_id ?? null) === collectionId)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh-CN"));

/** 打开一个已保存的请求：同 id 已开则直接激活，避免重复标签 */
const openSaved = (record: ApiRequestRecord) => {
  const existing = tabs().find(tab => tab.requestId === record.id);
  if (existing) {
    setActiveTabId(existing.id);
    return existing;
  }
  const tab = requestToTab(record);
  setTabs(previous => [...previous, tab]);
  setActiveTabId(tab.id);
  return tab;
};

/** 打开一个未保存的草稿（新建请求 / 从 cURL、历史、示例复制） */
const openDraft = (seed: Partial<ApiTab> = {}) => {
  // 默认内容统一由 utils/apiRequestDefaults.ts 维护：seed 里给了的字段原样保留，
  // 没给的才补默认值，因此粘贴 cURL、历史回放这类路径不会被默认配置改写。
  const defaults = applyRequestDefaults(seed);
  const tab: ApiTab = {
    id: newTabId(),
    name: seed.name ?? "未命名请求",
    method: defaults.method,
    url: seed.url ?? "",
    params: defaults.params,
    headers: defaults.headers,
    bodyType: defaults.bodyType,
    body: defaults.body,
    auth: seed.auth ?? defaultAuth(),
    assertions: defaults.assertions,
    collectionId: seed.collectionId ?? null,
    dirty: true,
    requestSection: seed.requestSection ?? (defaults.bodyType !== "none" ? "body" : "params"),
    responseSection: "body",
    sending: false,
    responseOpen: false,
  };
  setTabs(previous => [...previous, tab]);
  setActiveTabId(tab.id);
  return tab;
};

const closeTab = (tabId: string) => {
  const list = tabs();
  const index = list.findIndex(tab => tab.id === tabId);
  if (index < 0) return;
  const remaining = list.filter(tab => tab.id !== tabId);
  setTabs(remaining);
  if (activeTabId() === tabId) {
    const next = remaining[Math.min(index, remaining.length - 1)];
    setActiveTabId(next?.id ?? null);
  }
};

const closeTabs = (ids: string[]) => {
  if (ids.length === 0) return;
  const idSet = new Set(ids);
  const remaining = tabs().filter(tab => !idSet.has(tab.id));
  setTabs(remaining);
  if (activeTabId() && idSet.has(activeTabId()!)) {
    setActiveTabId(remaining[remaining.length - 1]?.id ?? null);
  }
};

const activeTab = createMemo(() => tabs().find(tab => tab.id === activeTabId()) ?? null);

/** 保存标签对应的请求：草稿会转正，写入后同步侧栏树 */
const saveTab = async (tabId: string) => {
  const tab = tabs().find(item => item.id === tabId);
  if (!tab) return undefined;
  const record = await apiClientApi.saveRequest({
    id: tab.requestId,
    collection_id: tab.collectionId ?? null,
    name: tab.name.trim() || "未命名请求",
    method: tab.method,
    url: tab.url,
    params: tab.params,
    headers: tab.headers,
    body_type: tab.bodyType,
    body: tab.body,
    auth: tab.auth,
    assertions: tab.assertions,
    sort_order: tab.requestId ? undefined : Date.now(),
  });
  setRequests(previous => {
    const index = previous.findIndex(item => item.id === record.id);
    if (index < 0) return [...previous, record];
    const next = previous.slice();
    next[index] = record;
    return next;
  });
  patchTab(tabId, { requestId: record.id, name: record.name, dirty: false });
  return record;
};

const send = async (tabId: string) => {
  const tab = tabs().find(item => item.id === tabId);
  if (!tab || tab.sending) return undefined;
  const settings = getApiSettings();
  patchTab(tabId, { sending: true, responseOpen: true, responseSection: "body", startedAt: Date.now() });
  try {
    const result = await apiClientApi.send({
      request_id: tab.requestId ?? null,
      name: tab.name,
      method: tab.method,
      url: tab.url,
      params: tab.params,
      headers: tab.headers,
      body_type: tab.bodyType,
      body: tab.body,
      auth: tab.auth,
      assertions: tab.assertions,
      variables: environmentVariables(),
      timeout_ms: settings.timeoutMs,
      verify_tls: settings.verifyTls,
      follow_redirects: settings.followRedirects,
      proxy: settings.proxy,
      record_history: true,
    });
    patchTab(tabId, { sending: false, response: result });
    void loadHistory().catch(() => undefined);
    return result;
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error);
    patchTab(tabId, {
      sending: false,
      response: {
        status: null,
        status_text: "",
        headers: [],
        body: "",
        size: 0,
        duration_ms: 0,
        resolved_url: tab.url,
        request_method: tab.method,
        resolved_headers: [],
        error: message,
        truncated: false,
        assertions: [],
      },
    });
    throw error;
  }
};

const createCollection = async (name: string, parentId: string | null = null) => {
  const record = await apiClientApi.saveCollection({ name, parent_id: parentId, sort_order: Date.now() });
  setCollections(previous => [...previous, record]);
  return record;
};

const renameCollection = async (id: string, name: string) => {
  const current = collections().find(item => item.id === id);
  if (!current) return;
  const record = await apiClientApi.saveCollection({ id, name, parent_id: current.parent_id, sort_order: current.sort_order });
  setCollections(previous => previous.map(item => (item.id === id ? record : item)));
};

const deleteCollection = async (id: string) => {
  await apiClientApi.deleteCollection(id);
  // 后端把子目录上移、目录内请求移到根目录，这里重新拉一次保持一致
  const [nextCollections, nextRequests] = await Promise.all([
    apiClientApi.listCollections(),
    apiClientApi.listRequests(),
  ]);
  setCollections(nextCollections);
  setRequests(nextRequests);
  setTabs(previous => previous.map(tab =>
    tab.collectionId === id && !tab.requestId ? { ...tab, collectionId: null } : tab
  ));
};

const deleteRequest = async (id: string) => {
  await apiClientApi.deleteRequest(id);
  setRequests(previous => previous.filter(item => item.id !== id));
  const tab = tabs().find(item => item.requestId === id);
  if (tab) closeTab(tab.id);
};

/** 重命名 / 复制：都复用同一条保存命令，避免两套写库路径 */
const renameRequest = async (id: string, name: string) => {
  const record = requests().find(item => item.id === id);
  if (!record) return;
  const saved = await apiClientApi.saveRequest({
    id,
    collection_id: record.collection_id ?? null,
    name,
    method: record.method,
    url: record.url,
    params: parseKvList(record.params),
    headers: parseKvList(record.headers),
    body_type: record.body_type,
    body: record.body,
    auth: parseAuth(record.auth),
    assertions: parseAssertions(record.assertions),
    sort_order: record.sort_order,
  });
  setRequests(previous => previous.map(item => (item.id === id ? saved : item)));
  setTabs(previous => previous.map(tab => (tab.requestId === id ? { ...tab, name: saved.name } : tab)));
};

/**
 * 拖拽移动请求：放进目标目录的第 index 位（index 为 null 时追加到末尾）。
 * 目录内重新编号后只保存真正变化的记录。
 */
const placeRequest = async (id: string, collectionId: string | null, index: number | null = null) => {
  const all = requests();
  const moving = all.find(item => item.id === id);
  if (!moving) return;
  const siblings = all
    .filter(item => item.id !== id && (item.collection_id ?? null) === collectionId)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const insertAt = index === null ? siblings.length : Math.max(0, Math.min(index, siblings.length));
  siblings.splice(insertAt, 0, moving);

  const targetOrder = new Map(siblings.map((item, order) => [item.id, order + 1]));
  const touched: ApiRequestRecord[] = [];
  const next = all.map(item => {
    const order = targetOrder.get(item.id);
    if (order === undefined) return item;
    const nextCollection = item.id === id ? collectionId : item.collection_id ?? null;
    if (order === item.sort_order && (item.collection_id ?? null) === nextCollection) return item;
    const updated = { ...item, collection_id: nextCollection, sort_order: order };
    touched.push(updated);
    return updated;
  });
  setRequests(next);

  // 只落库有变化的行；数量很小，逐个保存比新增批量命令更稳妥
  for (const record of touched) {
    try {
      await apiClientApi.saveRequest({
        id: record.id,
        collection_id: record.collection_id ?? null,
        name: record.name,
        method: record.method,
        url: record.url,
        params: parseKvList(record.params),
        headers: parseKvList(record.headers),
        body_type: record.body_type,
        body: record.body,
        auth: parseAuth(record.auth),
        assertions: parseAssertions(record.assertions),
        sort_order: record.sort_order,
      });
    } catch (error) {
      console.error("[apiStore] 保存请求位置失败:", error);
    }
  }
};

const duplicateRequest = async (record: ApiRequestRecord) => {
  const saved = await apiClientApi.saveRequest({
    collection_id: record.collection_id ?? null,
    name: `${record.name} 副本`,
    method: record.method,
    url: record.url,
    params: parseKvList(record.params),
    headers: parseKvList(record.headers),
    body_type: record.body_type,
    body: record.body,
    auth: parseAuth(record.auth),
    assertions: parseAssertions(record.assertions),
    sort_order: Date.now(),
  });
  setRequests(previous => [...previous, saved]);
  return saved;
};

const saveEnvironment = async (input: { id?: string; name: string; variables: ApiKv[]; active: boolean }) => {
  const record = await apiClientApi.saveEnvironment(input);
  setEnvironments(previous => {
    const next = previous.map(item => (record.active && item.id !== record.id ? { ...item, active: false } : item));
    const index = next.findIndex(item => item.id === record.id);
    if (index < 0) return [...next, record];
    next[index] = record;
    return next;
  });
  notifyEnvironmentChanged();
  return record;
};

const deleteEnvironment = async (id: string) => {
  await apiClientApi.deleteEnvironment(id);
  setEnvironments(previous => previous.filter(item => item.id !== id));
  notifyEnvironmentChanged();
};

const activateEnvironment = async (id: string | null) => {
  await apiClientApi.activateEnvironment(id);
  setEnvironments(previous => previous.map(item => ({ ...item, active: item.id === id })));
  notifyEnvironmentChanged();
};

const clearHistory = async () => {
  await apiClientApi.clearHistory();
  setHistory([]);
};


export const apiStore = {
  collections,
  requests,
  environments,
  history,
  tabs,
  activeTabId,
  activeTab,
  activeEnvironment,
  environmentVariables,
  loaded,
  loading,
  draft,
  setDraft: setDraftSignal,
  newRequestDialog,
  openNewRequestDialog: (collectionId: string | null = null, mode: "manual" | "curl" = "manual") =>
    setNewRequestDialog({ collectionId, mode }),
  closeNewRequestDialog: () => setNewRequestDialog(null),
  setActiveTabId,
  load,
  loadHistory,
  childrenOf,
  requestsOf,
  openSaved,
  openDraft,
  patchTab,
  closeTab,
  closeTabs,
  saveTab,
  send,
  createCollection,
  renameCollection,
  deleteCollection,
  deleteRequest,
  renameRequest,
  placeRequest,
  duplicateRequest,
  saveEnvironment,
  deleteEnvironment,
  activateEnvironment,
  clearHistory,
  resolveVariables,
  unresolvedVariables,
};
