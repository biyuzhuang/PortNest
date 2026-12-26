/* @refresh reload */
// Design tokens first: every later stylesheet resolves its colours through them.
import "./styles/tokens.css";
import { render } from "solid-js/web";
import App from "./App";
import { SettingsModal } from "./components/SettingsModal";
import { FeedbackHost } from "./components/FeedbackHost";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { initTheme } from "./stores/themeStore";
import { initUiZoom } from "./stores/zoomStore";
import { initDatabaseSettings } from "./stores/databaseSettings";
import { installFocusManager } from "./utils/focusManager";
import "./visual-refresh.css";
// Loaded last so the asset tree can override the older global layers.
import "./components/AssetList.css";
// Final layer: aligns the remaining pages, menus and expanders with the tree.
import "./components/Surfaces.css";
// Theme skins layer: owns palettes per data-skin/data-theme and re-introduces gradients.
import "./components/Themes.css";
// Application shell: titlebar, rail, session header, status bar.
import "./styles/shell.css";
// Asset tree panel: rows, filters, folder counts.
import "./styles/tree.css";
// Right dock: SFTP panel, path bar, file rows, transfers.
import "./styles/panel.css";
// Form controls and primary-action typography.
import "./styles/forms.css";
// Command palette, menus and modal shells.
import "./styles/overlays.css";
// Create/edit asset window: compact geometry wins over the legacy App.css
// metrics, so it is loaded after every other layer.
import "./components/ConnectionForm.css";
// Database workspace: its own denser control chrome (28px rows) must win over the
// global form layer, so it is imported last — after forms.css and App.css.
import "./styles/database/index.css";
// API client workspace: shares tokens with the SSH/database chrome (28px rows,
// 32px controls) but owns its own request/response geometry.
import "./styles/api.css";
// Unified component contract: focus, motion, numeric alignment and state
// aliases. Loaded last so it settles equal-specificity ties.
import "./styles/unified.css";
// SSH 隧道：管理抽屉与终端内联状态条（在统一契约之后、色区层之前加载）。
import "./styles/tunnel.css";
// Level 3 彩区：模块主题色、类型色条与图标井（纯加法层，必须最后加载）。
// 移除本行即可整体回滚到 Level 0。见 design/DESIGN-SPEC.md §3.1。
import "./styles/color-zones.css";

const isSettingsWindow = new URLSearchParams(window.location.search).get("window") === "settings";
document.addEventListener("contextmenu", event => event.preventDefault(), { capture: true });
// Bubble phase so xterm's Ctrl+F search runs first; only suppress WebView2's native find.
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
    event.preventDefault();
  }
});
initTheme();
initUiZoom();
initDatabaseSettings();
// One guard covers both the main window and the standalone settings window.
if (document.body) installFocusManager();
else document.addEventListener("DOMContentLoaded", installFocusManager, { once: true });
render(
  () => isSettingsWindow
    ? <>
        <SettingsModal standalone onClose={() => {
          if ((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) void getCurrentWindow().close();
          else window.close();
        }} />
        <FeedbackHost />
      </>
    : <App />,
  document.getElementById("root") as HTMLElement,
);
