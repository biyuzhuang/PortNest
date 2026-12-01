import { invoke } from "@tauri-apps/api/core";

/**
 * 接口调用（HTTP）前端类型与命令封装。
 *
 * 与 SSH / 数据库资产的关系：接口是同级资产，数据同样只落在本机 SQLite，
 * 不经过任何云端账号；请求统一由 Rust 侧发出（见 commands/api_client.rs）。
 */

export type ApiMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";

export const API_METHODS: ApiMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

/** 键值行：查询参数 / 请求头 / 环境变量共用 */
export interface ApiKv {
  key: string;
  value: string;
  enabled: boolean;
  secret?: boolean;
}

export type ApiAuthKind = "none" | "bearer" | "basic" | "apikey";

export interface ApiAuth {
  kind: ApiAuthKind;
  token: string;
  username: string;
  password: string;
  key: string;
  value: string;
  location: "header" | "query";
}

export type ApiAssertionSource = "status" | "body" | "duration";
export type ApiAssertionOp = "eq" | "ne" | "contains" | "lt" | "gt" | "exists";

export interface ApiAssertion {
  source: ApiAssertionSource;
  op: ApiAssertionOp;
  value: string;
  path: string;
}

export interface ApiCollection {
  id: string;
  name: string;
  parent_id?: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

/** 后端记录：params/headers/assertions/auth 是 JSON 字符串，读取时用 parse* 还原 */
export interface ApiRequestRecord {
  id: string;
  collection_id?: string | null;
  name: string;
  method: string;
  url: string;
  params: string;
  headers: string;
  body_type: string;
  body: string;
  auth: string;
  assertions: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface ApiEnvironmentRecord {
  id: string;
  name: string;
  variables: string;
  active: boolean;
  created_at: number;
  updated_at: number;
}

export interface ApiHistoryRecord {
  id: string;
  request_id?: string | null;
  name: string;
  method: string;
  url: string;
  status?: number | null;
  duration_ms: number;
  size: number;
  response_headers: string;
  response_body: string;
  error?: string | null;
  created_at: number;
}

export interface ApiHeaderPair {
  key: string;
  value: string;
}

export interface ApiAssertionResult {
  label: string;
  passed: boolean;
  detail: string;
}

export interface ApiSendResult {
  history_id?: string | null;
  status?: number | null;
  status_text: string;
  headers: ApiHeaderPair[];
  body: string;
  size: number;
  duration_ms: number;
  resolved_url: string;
  request_method: string;
  resolved_headers: ApiHeaderPair[];
  error?: string | null;
  truncated: boolean;
  assertions: ApiAssertionResult[];
}

export interface ApiSendPayload {
  request_id?: string | null;
  name: string;
  method: string;
  url: string;
  params: ApiKv[];
  headers: ApiKv[];
  body_type: string;
  body: string;
  auth: ApiAuth;
  assertions: ApiAssertion[];
  variables: Record<string, string>;
  timeout_ms: number;
  verify_tls: boolean;
  follow_redirects: boolean;
  proxy: string;
  record_history: boolean;
}

const safeParse = <T,>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
};

export const parseKvList = (raw?: string | null): ApiKv[] => {
  const list = safeParse<unknown>(raw, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map(item => ({
      key: String(item.key ?? ""),
      value: String(item.value ?? ""),
      enabled: item.enabled === undefined ? true : Boolean(item.enabled),
      secret: Boolean(item.secret),
    }));
};

export const defaultAuth = (): ApiAuth => ({
  kind: "none",
  token: "",
  username: "",
  password: "",
  key: "",
  value: "",
  location: "header",
});

export const parseAuth = (raw?: string | null): ApiAuth => {
  const parsed = safeParse<Partial<ApiAuth>>(raw, {});
  const kind = parsed.kind;
  return {
    ...defaultAuth(),
    ...parsed,
    kind: kind === "bearer" || kind === "basic" || kind === "apikey" ? kind : "none",
    location: parsed.location === "query" ? "query" : "header",
  };
};

export const parseAssertions = (raw?: string | null): ApiAssertion[] => {
  const list = safeParse<unknown>(raw, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map(item => ({
      source: (item.source === "body" || item.source === "duration" ? item.source : "status") as ApiAssertionSource,
      op: (["eq", "ne", "contains", "lt", "gt", "exists"].includes(String(item.op)) ? item.op : "eq") as ApiAssertionOp,
      value: String(item.value ?? ""),
      path: String(item.path ?? ""),
    }));
};

const call = <T,>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args);

export const apiClientApi = {
  listCollections: () => call<ApiCollection[]>("api_list_collections"),
  saveCollection: (input: { id?: string; name: string; parent_id?: string | null; sort_order?: number }) =>
    call<ApiCollection>("api_save_collection", { input }),
  deleteCollection: (id: string) => call<void>("api_delete_collection", { id }),

  listRequests: () => call<ApiRequestRecord[]>("api_list_requests"),
  saveRequest: (input: {
    id?: string;
    collection_id?: string | null;
    name: string;
    method: string;
    url: string;
    params: ApiKv[];
    headers: ApiKv[];
    body_type: string;
    body: string;
    auth: ApiAuth;
    assertions: ApiAssertion[];
    sort_order?: number;
  }) => call<ApiRequestRecord>("api_save_request", { input }),
  deleteRequest: (id: string) => call<void>("api_delete_request", { id }),

  listEnvironments: () => call<ApiEnvironmentRecord[]>("api_list_environments"),
  saveEnvironment: (input: { id?: string; name: string; variables: ApiKv[]; active: boolean }) =>
    call<ApiEnvironmentRecord>("api_save_environment", { input }),
  deleteEnvironment: (id: string) => call<void>("api_delete_environment", { id }),
  activateEnvironment: (id: string | null) => call<void>("api_activate_environment", { id }),

  listHistory: (limit?: number) => call<ApiHistoryRecord[]>("api_list_history", { limit }),
  clearHistory: () => call<void>("api_clear_history"),

  send: (input: ApiSendPayload) => call<ApiSendResult>("api_send_request", { input }),
};
