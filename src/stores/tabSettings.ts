import { createSignal } from "solid-js";

/**
 * 标签栏偏好（设置 · 通用 · 基础 · 标签）。
 *
 * 设置页运行在独立的 Tauri WebView，跨窗口通道沿用 databaseSettings 的方案：
 * 同窗口 CustomEvent + BroadcastChannel + storage 事件 + Tauri emit，缺一不可，
 * 否则主窗口拿到的永远是启动时的那份快照。
 *
 * 「关闭前确认」不在这里：它已经有唯一真值源 terminalSettings.confirmBeforeClose，
 * 终端设置页与主窗口的 confirmClose 都在消费，重复一份反而会出现两个不同状态。
 */

export interface TabSettings {
  /** 中键点击标签直接关闭 */
  middleClickCloseTab: boolean;
  /** 非当前标签有新输出时闪烁提醒 */
  tabActivityFlash: boolean;
  /** 标签过多时换行显示多行 */
  multiRowTabs: boolean;
  /** 空间不足时优先缩小标签，关闭则保持固定宽度并横向滚动 */
  autoShrinkTabs: boolean;
  /** 启动时恢复上次打开的会话标签 */
  restoreTabsOnStartup: boolean;
}

export const tabSettingsDefaults: TabSettings = {
  middleClickCloseTab: true,
  tabActivityFlash: true,
  multiRowTabs: false,
  autoShrinkTabs: true,
  restoreTabsOnStartup: true,
};

const STORAGE_KEY = "portnest-tab-settings";
const SYNC_CHANNEL = "portnest-tab-settings";

function normalize(raw: Partial<TabSettings> | null | undefined): TabSettings {
  const next = { ...tabSettingsDefaults };
  if (!raw) return next;
  // 字段全是布尔值：只接受合法布尔，坏数据回落到缺省值，不让界面被带偏
  (Object.keys(tabSettingsDefaults) as Array<keyof TabSettings>).forEach(key => {
    if (typeof raw[key] === "boolean") next[key] = raw[key];
  });
  return next;
}

export function getTabSettings(): TabSettings {
  try {
    return normalize(JSON.parse(localStorage.getItem(STORAGE_KEY) || "null") as Partial<TabSettings> | null);
  } catch {
    return { ...tabSettingsDefaults };
  }
}

const [tabSettings, setTabSettingsInternal] = createSignal<TabSettings>(getTabSettings());
export { tabSettings };

/** 变更计数：订阅方读一下它，任何来源的设置改动都会触发重算 */
const [tabSettingsEpoch, setTabSettingsEpoch] = createSignal(0);
export { tabSettingsEpoch };

const isTauriWindow = () =>
  typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

const syncChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(SYNC_CHANNEL) : null;

let lastApplied = JSON.stringify(getTabSettings());
let applyingRemote = false;

function applyIncoming(raw: Partial<TabSettings> | null | undefined) {
  if (!raw) return;
  const next = normalize(raw);
  const stamp = JSON.stringify(next);
  if (stamp === lastApplied) return;
  lastApplied = stamp;
  applyingRemote = true;
  setTabSettingsInternal(next);
  setTabSettingsEpoch(value => value + 1);
  applyingRemote = false;
}

if (typeof window !== "undefined") {
  window.addEventListener(SYNC_CHANNEL, event => {
    applyIncoming((event as CustomEvent<TabSettings>).detail);
  });
  if (syncChannel) syncChannel.onmessage = event => applyIncoming(event.data);
  window.addEventListener("storage", event => {
    if (event.key === STORAGE_KEY || event.key === null) applyIncoming(getTabSettings());
  });
  if (isTauriWindow()) {
    void import("@tauri-apps/api/event")
      .then(({ listen }) => listen<TabSettings>(SYNC_CHANNEL, event => applyIncoming(event.payload)))
      .catch(() => undefined);
  }
}

export function setTabSettings(patch: Partial<TabSettings>) {
  const next = normalize({ ...getTabSettings(), ...patch });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  lastApplied = JSON.stringify(next);
  setTabSettingsInternal(next);
  setTabSettingsEpoch(value => value + 1);
  if (applyingRemote) return;
  window.dispatchEvent(new CustomEvent(SYNC_CHANNEL, { detail: next }));
  syncChannel?.postMessage(next);
  if (isTauriWindow()) {
    void import("@tauri-apps/api/event")
      .then(({ emit }) => emit(SYNC_CHANNEL, next))
      .catch(() => undefined);
  }
}

/** 切回主窗口时再核一次 localStorage，兜住 WebView2 可能丢失的跨窗口消息 */
export function initTabSettings() {
  if (typeof window === "undefined") return;
  const resync = () => {
    const stored = getTabSettings();
    if (JSON.stringify(stored) !== lastApplied) applyIncoming(stored);
  };
  window.addEventListener("focus", resync);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resync();
  });
}

/**
 * 运行时状态：后台标签出现新输出的标记，不持久化。
 * 只在「有新活动 / 已查看」两态间变化，终端轮询每帧都调用也不会反复通知订阅者。
 */
const [tabActivity, setTabActivity] = createSignal<Record<string, true>>({});
export { tabActivity };

export const markTabActivity = (sessionId: string) => {
  setTabActivity(previous => (previous[sessionId] ? previous : { ...previous, [sessionId]: true }));
};

export const clearTabActivity = (sessionId: string) => {
  setTabActivity(previous => {
    if (!previous[sessionId]) return previous;
    const next = { ...previous };
    delete next[sessionId];
    return next;
  });
};
