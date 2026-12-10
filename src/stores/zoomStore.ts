import { createSignal } from "solid-js";

/**
 * 整体缩放（外观 · 基础）。
 *
 * 采用「页面级缩放」而不是放大字号：Tauri 里走 WebView 的 setZoom，浏览器预览
 * 退回根元素 `zoom`。两者都会把文字、图标、终端画布、数据库表格一起等比缩放，
 * 且保持布局尺寸与鼠标坐标一致（单纯改 font-size 无法做到）。
 */

export const ZOOM_MIN = 50;
export const ZOOM_MAX = 200;
export const ZOOM_STEP = 10;
export const ZOOM_DEFAULT = 100;

/**
 * 显示比例与真实放大倍数的换算基准。
 *
 * 旧的 110% 是实际观感最合适的一档，因此把它作为新的 100%：
 * 界面上显示的百分比 × 1.1 = 真正应用到 WebView 的缩放倍数。
 * 其余档位（80% / 120% …）同样以这个基准等比换算，档位间隔仍是 10%。
 */
export const ZOOM_BASE_SCALE = 1.1;

export const zoomLevels: number[] = Array.from(
  { length: (ZOOM_MAX - ZOOM_MIN) / ZOOM_STEP + 1 },
  (_, index) => ZOOM_MIN + index * ZOOM_STEP,
);

const STORAGE_KEY = "portnest-ui-zoom";

const normalize = (value: number) => {
  if (!Number.isFinite(value)) return ZOOM_DEFAULT;
  const stepped = Math.round(value / ZOOM_STEP) * ZOOM_STEP;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, stepped));
};

const readStoredZoom = (): number => {
  if (typeof localStorage === "undefined") return ZOOM_DEFAULT;
  const stored = Number(localStorage.getItem(STORAGE_KEY));
  return Number.isFinite(stored) && stored > 0 ? normalize(stored) : ZOOM_DEFAULT;
};

const [zoom, setZoomSignal] = createSignal<number>(readStoredZoom());
export { zoom };

const zoomChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("portnest-ui-zoom") : null;

const isTauri = () =>
  typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

/** 把百分比落到当前 WebView；失败时退回 CSS zoom，保证设置不会「点了没反应」 */
async function applyZoom(percent: number) {
  if (typeof document === "undefined") return;
  const scale = percent / 100;
  const effectiveScale = Number((scale * ZOOM_BASE_SCALE).toFixed(4));
  if (isTauri()) {
    try {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      await getCurrentWebview().setZoom(effectiveScale);
      document.documentElement.style.removeProperty("zoom");
      document.getElementById("pn-zoom-compensation")?.remove();
      return;
    } catch {
      // 权限未授予或 API 不可用时继续走 CSS 方案
    }
  }
  // Browser-preview fallback: CSS `zoom` scales rendered content, but vw/vh
  // units inside the page still resolve against the unzoomed viewport, so
  // `.app-container { width: 100vw; height: 100vh }` overflowed by exactly the
  // zoom factor. Inject one precise compensation rule rather than editing the
  // shared layout; the Tauri path above never sees it.
  document.documentElement.style.zoom = String(effectiveScale);
  let compensator = document.getElementById("pn-zoom-compensation") as HTMLStyleElement | null;
  if (!compensator) {
    compensator = document.createElement("style");
    compensator.id = "pn-zoom-compensation";
    document.head.appendChild(compensator);
  }
  // Doubled class raises specificity above the base `.app-container` rule
  // without depending on the #root wrapper that Solid renders.
  compensator.textContent =
    `.app-container.app-container { width: calc(100vw / ${effectiveScale}); height: calc(100vh / ${effectiveScale}); }`;
}

export function setUiZoom(value: number) {
  const next = normalize(value);
  setZoomSignal(next);
  localStorage.setItem(STORAGE_KEY, String(next));
  void applyZoom(next);
  zoomChannel?.postMessage(next);
}

/** Ctrl + 滚轮：每一档 10%，到边界即停 */
export function stepUiZoom(direction: 1 | -1) {
  setUiZoom(zoom() + direction * ZOOM_STEP);
}

export function resetUiZoom() {
  setUiZoom(ZOOM_DEFAULT);
}

zoomChannel?.addEventListener("message", event => {
  const next = normalize(Number(event.data));
  setZoomSignal(next);
  void applyZoom(next);
});

export function initUiZoom() {
  if (typeof window !== "undefined") {
    const sync = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      const next = normalize(Number(event.newValue));
      setZoomSignal(next);
      void applyZoom(next);
    };
    window.addEventListener("storage", sync);

    // Ctrl + 滚轮缩放；不按 Ctrl 时保持页面正常滚动
    window.addEventListener(
      "wheel",
      event => {
        if (!event.ctrlKey) return;
        // 捕获阶段截断：终端、表格等内部滚轮不再收到这次事件，避免「又缩放又滚动」
        event.preventDefault();
        event.stopPropagation();
        stepUiZoom(event.deltaY < 0 ? 1 : -1);
      },
      { passive: false, capture: true },
    );
  }
  void applyZoom(zoom());
}
