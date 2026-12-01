import { createSignal } from "solid-js";

/**
 * 接口调用的全局偏好（本机 localStorage，与终端设置同一套持久化方式）。
 *
 * 设置页运行在独立的 Tauri 窗口，storage 事件在 WebView2 之间不保证送达，
 * 所以这里同时用 BroadcastChannel + Tauri 事件做跨窗口同步，并用 focus 兜底。
 */
export interface ApiSettings {
  /** 单次请求超时，毫秒 */
  timeoutMs: number;
  /** 校验 HTTPS 证书；内网自签名场景可关掉 */
  verifyTls: boolean;
  /** 自动跟随 3xx 跳转 */
  followRedirects: boolean;
  /** 代理地址，形如 http://127.0.0.1:7890；留空表示直连 */
  proxy: string;
  /** 删除目录 / 请求前二次确认 */
  confirmDelete: boolean;
  /** 历史记录保留条数（超出后由列表截断显示） */
  maxHistory: number;
}

const KEY = "portnest-api-settings";
const SYNC_CHANNEL = "portnest-api-settings-changed";

export const defaultApiSettings = (): ApiSettings => ({
  timeoutMs: 30000,
  verifyTls: true,
  followRedirects: true,
  proxy: "",
  confirmDelete: true,
  maxHistory: 100,
});

const read = (): ApiSettings => {
  try {
    const stored = localStorage.getItem(KEY);
    if (!stored) return defaultApiSettings();
    const merged = { ...defaultApiSettings(), ...JSON.parse(stored) } as ApiSettings;
    if (!Number.isFinite(merged.timeoutMs) || merged.timeoutMs < 1000) merged.timeoutMs = 30000;
    merged.maxHistory = Math.min(500, Math.max(20, Number(merged.maxHistory) || 100));
    return merged;
  } catch {
    return defaultApiSettings();
  }
};

const [apiSettings, setApiSettingsSignal] = createSignal<ApiSettings>(read());
export const [apiSettingsRevision, setApiSettingsRevision] = createSignal(0);

export const getApiSettings = () => apiSettings();

const isTauriWindow = () =>
  typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
const syncChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(SYNC_CHANNEL) : null;
let applyingRemote = false;

function applyIncoming(next: ApiSettings) {
  if (!next) return;
  applyingRemote = true;
  setApiSettingsSignal(next);
  setApiSettingsRevision(value => value + 1);
  applyingRemote = false;
}

export const setApiSettings = (next: ApiSettings) => {
  localStorage.setItem(KEY, JSON.stringify(next));
  setApiSettingsSignal(next);
  setApiSettingsRevision(value => value + 1);
  if (applyingRemote) return;

  window.dispatchEvent(new CustomEvent(SYNC_CHANNEL, { detail: next }));
  syncChannel?.postMessage(next);
  if (isTauriWindow()) {
    void import("@tauri-apps/api/event")
      .then(({ emit }) => emit(SYNC_CHANNEL, next))
      .catch(() => undefined);
  }
};

if (typeof window !== "undefined") {
  window.addEventListener(SYNC_CHANNEL, event => applyIncoming((event as CustomEvent<ApiSettings>).detail));
  if (syncChannel) syncChannel.onmessage = event => applyIncoming(event.data as ApiSettings);
  window.addEventListener("storage", event => {
    if (event.key === KEY || event.key === null) applyIncoming(read());
  });
  // 切回主窗口时再核一次，防止跨窗口事件在 WebView2 上偶发丢失
  const resync = () => applyIncoming(read());
  window.addEventListener("focus", resync);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resync();
  });
  if (isTauriWindow()) {
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen<ApiSettings>(SYNC_CHANNEL, event => applyIncoming(event.payload)))
      .catch(() => undefined);
  }
}
