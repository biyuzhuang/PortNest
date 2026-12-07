import { createMemo, createSignal } from "solid-js";
import type { ApiAssertion, ApiKv } from "./apiClient";

/**
 * 新建请求的默认配置（唯一维护点）。
 *
 * 分两层：
 * - `API_REQUEST_DEFAULTS`：系统默认值。改这里等于改「出厂设置」，也是设置页
 *   「恢复默认」的目标值。
 * - 用户覆盖：设置页写入本机 localStorage，只保存真正改过的字段。没改过的项
 *   始终跟随系统默认（升级后也能吃到新的出厂值），改回默认值时覆盖项会被删除。
 *
 * 三条边界，用于保证与既有行为兼容：
 * 1. 只作用于未落库的草稿。已保存的请求从 api_requests 表读出后按原样还原，
 *    不会被补默认值 —— 老资产在升级后保持完全不变。
 * 2. 调用方显式传入的字段优先。粘贴 cURL、从历史回放这类路径要复刻原始请求，
 *    不能被默认配置污染；只有「没传」的字段才补默认值。
 * 3. 默认请求头的值与 Rust 侧 commands/api_client.rs 的自动补齐规则保持一致：
 *    请求体为 JSON / 表单且未显式写 Content-Type 时，后端会补
 *    `application/json; charset=utf-8` / `application/x-www-form-urlencoded`。
 *    这里预置同样的值，只是把隐式行为变成可见、可改、可删的一行，实际发出的字节不变。
 */

export interface ApiRequestDefaultsConfig {
  method: string;
  /** 查询参数：系统默认不预置业务参数，避免每个新请求都要先删一遍 */
  params: ApiKv[];
  /** 通用请求头：与具体业务无关、几乎所有 REST 接口都接受的那几条 */
  headers: ApiKv[];
  bodyType: string;
  body: string;
  assertions: ApiAssertion[];
}

/** 设置页「默认请求体类型」下拉可选项；与 ApiWorkspace 的请求体按钮保持一致 */
export const API_BODY_TYPES: Array<{ value: string; label: string }> = [
  { value: "none", label: "无" },
  { value: "json", label: "JSON" },
  { value: "form", label: "表单" },
  { value: "text", label: "文本" },
];

const BODY_TYPE_VALUES = new Set(API_BODY_TYPES.map(item => item.value));

/** 后端会自动补齐的 Content-Type，键为请求体类型；未列出的类型（none / text）不预置 */
const CONTENT_TYPE_BY_BODY: Record<string, string> = {
  json: "application/json; charset=utf-8",
  form: "application/x-www-form-urlencoded",
};

/** 不带请求体的方法：即使请求体类型选成 json，也不该预置 Content-Type */
const BODYLESS_METHODS = new Set(["GET", "HEAD"]);

/**
 * 系统默认请求头。
 *
 * 对齐 Postman「新建请求」自动附带的那几条，但只保留对本程序**确实安全**的：
 *
 * | Postman 自动头 | 这里 | 原因 |
 * | --- | --- | --- |
 * | `Accept` | 预置 `application/json` | Postman 的默认值是「任意类型」通配符；本项目面向 REST，直接要 JSON 更省事 |
 * | `Content-Type` | 按请求体类型追加（见 CONTENT_TYPE_BY_BODY） | 只在有请求体时出现，GET 不会凭空多一行 |
 * | `Accept-Encoding` | 预置 `gzip, deflate, br` | 与 reqwest 的 gzip/brotli/deflate feature 对应，正文自动解码；代码生成时各语言会自行处理这一项 |
 * | `Cache-Control` | 预置 `no-cache` | 调试时强制取最新响应，避免被中间层缓存骗 |
 * | `Accept-Language` | 预置中文优先 | 部分网关按语言返回错误文案，调试时更易读；不需要可直接关掉 |
 * | `User-Agent` | **不预置** | 后端 `Client::builder().user_agent("PortNest/<版本>")` 统一附加；再放一行会让「删掉它」变成假动作 |
 * | `Connection` | **不预置** | HTTP/1.1 默认就是 keep-alive，而 HTTP/2 明确禁止该头，写上反而可能让请求失败 |
 */
export const API_REQUEST_DEFAULT_HEADERS: ApiKv[] = [
  { key: "Accept", value: "application/json", enabled: true },
  { key: "Accept-Language", value: "zh-CN,zh;q=0.9,en;q=0.8", enabled: true },
  { key: "Accept-Encoding", value: "gzip, deflate, br", enabled: true },
  { key: "Cache-Control", value: "no-cache", enabled: true },
];

/** 系统默认值（出厂设置） */
export const API_REQUEST_DEFAULTS: ApiRequestDefaultsConfig = {
  method: "GET",
  params: [],
  headers: API_REQUEST_DEFAULT_HEADERS.map(row => ({ ...row })),
  bodyType: "none",
  body: "",
  assertions: [],
};

/** 可被用户覆盖的字段（断言与鉴权不在默认配置里，避免给每个新请求塞空行） */
export type ApiRequestDefaultsField = "method" | "params" | "headers" | "bodyType" | "body";

export const REQUEST_DEFAULTS_FIELDS: ApiRequestDefaultsField[] = ["method", "params", "headers", "bodyType", "body"];

const KEY = "portnest-api-request-defaults";
const SYNC_CHANNEL = "portnest-api-request-defaults-changed";

const cloneRows = (rows: ApiKv[]): ApiKv[] => rows.map(row => ({ ...row }));
const sameRows = (left: ApiKv[], right: ApiKv[]) => JSON.stringify(left) === JSON.stringify(right);

/** 读库容错：只接受形状正确的字段，避免一条脏数据让新建请求直接崩掉 */
const sanitizeRows = (raw: unknown): ApiKv[] | undefined => {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map(item => ({
      key: String(item.key ?? ""),
      value: String(item.value ?? ""),
      enabled: item.enabled === undefined ? true : Boolean(item.enabled),
      ...(item.secret ? { secret: true } : {}),
    }));
};

const readOverride = (): Partial<ApiRequestDefaultsConfig> => {
  if (typeof localStorage === "undefined") return {};
  try {
    const stored = localStorage.getItem(KEY);
    if (!stored) return {};
    const parsed = JSON.parse(stored) as Record<string, unknown>;
    const override: Partial<ApiRequestDefaultsConfig> = {};
    if (typeof parsed.method === "string" && parsed.method.trim()) override.method = parsed.method.trim().toUpperCase();
    if (typeof parsed.bodyType === "string" && BODY_TYPE_VALUES.has(parsed.bodyType)) override.bodyType = parsed.bodyType;
    if (typeof parsed.body === "string") override.body = parsed.body;
    const params = sanitizeRows(parsed.params);
    if (params) override.params = params;
    const headers = sanitizeRows(parsed.headers);
    if (headers) override.headers = headers;
    return override;
  } catch {
    return {};
  }
};

const [override, setOverrideSignal] = createSignal<Partial<ApiRequestDefaultsConfig>>(readOverride());

const cloneConfig = (config: ApiRequestDefaultsConfig): ApiRequestDefaultsConfig => ({
  method: config.method,
  params: cloneRows(config.params),
  headers: cloneRows(config.headers),
  bodyType: config.bodyType,
  body: config.body,
  assertions: config.assertions.map(item => ({ ...item })),
});

/** 当前生效的默认配置：覆盖项优先，其余跟随系统默认 */
const currentDefaults = createMemo<ApiRequestDefaultsConfig>(() => {
  const current = override();
  const base = API_REQUEST_DEFAULTS;
  return {
    method: current.method ?? base.method,
    params: current.params ?? base.params,
    headers: current.headers ?? base.headers,
    bodyType: current.bodyType ?? base.bodyType,
    body: current.body ?? base.body,
    assertions: base.assertions,
  };
});

/**
 * 对外只暴露克隆：界面拿到的是副本，无论怎么改行都不会污染 memo 缓存或系统默认。
 * 请求详情页的所有编辑都写回 apiStore 的 tab，与这里完全隔离。
 */
export const requestDefaults = () => cloneConfig(currentDefaults());

/** 某一项是否已被用户改过（设置页用它显示「已自定义」） */
export const isRequestDefaultOverridden = (field: ApiRequestDefaultsField) => override()[field] !== undefined;

export const hasRequestDefaultsOverride = () => Object.keys(override()).length > 0;

const isTauriWindow = () =>
  typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

const syncChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(SYNC_CHANNEL) : null;

const broadcast = () => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SYNC_CHANNEL));
  syncChannel?.postMessage("changed");
  if (isTauriWindow()) {
    void import("@tauri-apps/api/event")
      .then(({ emit }) => emit(SYNC_CHANNEL, "changed"))
      .catch(() => undefined);
  }
};

const persist = (next: Partial<ApiRequestDefaultsConfig>) => {
  setOverrideSignal(next);
  if (typeof localStorage !== "undefined") {
    if (Object.keys(next).length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(next));
  }
  broadcast();
};

const sameValue = (field: ApiRequestDefaultsField, next: unknown) => {
  const base = API_REQUEST_DEFAULTS[field];
  if (field === "params" || field === "headers") return sameRows(next as ApiKv[], base as ApiKv[]);
  return next === base;
};

/** 更新默认值：写回系统默认值时会自动删除覆盖项，回到「跟随系统默认」状态 */
export const updateRequestDefaults = (patch: Partial<Pick<ApiRequestDefaultsConfig, ApiRequestDefaultsField>>) => {
  const next: Partial<ApiRequestDefaultsConfig> = { ...override() };
  for (const field of REQUEST_DEFAULTS_FIELDS) {
    if (!(field in patch)) continue;
    const value = patch[field];
    if (value === undefined) continue;
    if (field === "params" || field === "headers") {
      const rows = cloneRows(value as ApiKv[]);
      if (sameValue(field, rows)) delete next[field];
      else next[field] = rows;
    } else if (sameValue(field, value)) {
      delete next[field];
    } else {
      (next as Record<string, unknown>)[field] = value;
    }
  }
  persist(next);
};

/** 恢复默认：不传字段则全部恢复 */
export const resetRequestDefaults = (fields?: ApiRequestDefaultsField[]) => {
  if (!fields) {
    persist({});
    return;
  }
  const next: Partial<ApiRequestDefaultsConfig> = { ...override() };
  for (const field of fields) delete next[field];
  persist(next);
};

/** 方法统一大写；非法值交给 Rust 侧报错，这里不做白名单以免与后端清单重复维护 */
const normalizeMethod = (raw?: string) => raw?.trim().toUpperCase() || requestDefaults().method;

/** 某请求体类型对应的默认 Content-Type；没有（none / text）时为 undefined */
export const defaultContentType = (bodyType: string) => CONTENT_TYPE_BY_BODY[bodyType];

/**
 * 按请求体类型生成默认请求头。
 * 返回值每次都是新数组，调用方可以直接在界面上增删改而不影响默认配置本身。
 */
export const defaultRequestHeaders = (bodyType: string = requestDefaults().bodyType): ApiKv[] => {
  const rows = cloneRows(requestDefaults().headers);
  const contentType = CONTENT_TYPE_BY_BODY[bodyType];
  const declared = rows.some(row => row.key.trim().toLowerCase() === "content-type");
  if (contentType && !declared) rows.push({ key: "Content-Type", value: contentType, enabled: true });
  return rows;
};

/** 新建请求时可覆盖的字段集合（与 ApiTab 的可编辑部分同构） */
export interface ApiDraftSeed {
  method?: string;
  params?: ApiKv[];
  headers?: ApiKv[];
  bodyType?: string;
  body?: string;
  assertions?: ApiAssertion[];
}

/** 把种子补成一份完整的初始内容：显式给了就用用户的，没给才用默认值 */
export const applyRequestDefaults = (seed: ApiDraftSeed = {}) => {
  const defaults = requestDefaults();
  const method = normalizeMethod(seed.method);
  const bodyType = seed.bodyType ?? defaults.bodyType;
  const headerBodyType = BODYLESS_METHODS.has(method) ? "none" : bodyType;
  return {
    method,
    params: (seed.params ?? defaults.params).map(row => ({ ...row })),
    // 显式给了请求头就原样使用（cURL 导入需要一比一复刻），没给才生成默认头
    headers:
      seed.headers !== undefined
        ? seed.headers.map(row => ({ ...row }))
        : defaultRequestHeaders(headerBodyType),
    bodyType,
    body: seed.body ?? defaults.body,
    assertions: (seed.assertions ?? defaults.assertions).map(item => ({ ...item })),
  };
};

/**
 * 跨窗口同步：设置页与主窗口是两个独立 WebView，改完默认值要让主窗口立刻用新的。
 * 只广播「变了」这个事实，收到后重新读 localStorage，避免两边状态互相覆盖。
 */
if (typeof window !== "undefined") {
  const reload = () => setOverrideSignal(readOverride());
  window.addEventListener(SYNC_CHANNEL, reload);
  if (syncChannel) syncChannel.onmessage = reload;
  window.addEventListener("storage", event => {
    if (event.key === KEY || event.key === null) reload();
  });
  window.addEventListener("focus", reload);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reload();
  });
  if (isTauriWindow()) {
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen(SYNC_CHANNEL, reload))
      .catch(() => undefined);
  }
}
