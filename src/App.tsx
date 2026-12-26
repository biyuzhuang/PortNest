import { Component, createSignal, onMount, onCleanup, Show, For, createEffect, createMemo } from "solid-js";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import packageInfo from "../package.json";
import { Sidebar } from "./components/Sidebar";
import { RightPanel } from "./components/RightPanel";
import { ServerOverview } from "./components/ServerOverview";
import { readTerminalSelection, readTerminalTranscript, refitTerminal } from "./components/TerminalView";
import { getOverviewSettings } from "./stores/dashboardStore";
import { ConnectionForm, type ApiRequestSeed, type ConnectionFormTab } from "./components/ConnectionForm";
import { TerminalView } from "./components/TerminalView";
import { AssetList } from "./components/AssetList";
import { SessionImportExport } from "./components/SessionImportExport";
import { SshKeyPicker } from "./components/SshKeyPicker";
import { CommandBroadcast } from "./components/CommandBroadcast";
import { TunnelPanel } from "./components/TunnelPanel";
import { TunnelStrip } from "./components/TunnelStrip";
import { FeedbackHost } from "./components/FeedbackHost";
import { TextContextMenu } from "./components/TextContextMenu";
import { AIAssistant, type AssistantMode } from "./components/AIAssistant";
import { DatabaseWorkspace } from "./components/DatabaseWorkspace";
import { ApiWorkspace } from "./components/api/ApiWorkspace";
import { ApiNewRequestModal } from "./components/api/ApiNewRequestModal";
import { AssetContextMenu } from "./components/AssetContextMenu";
import { apiStore } from "./stores/apiStore";
import { ProtocolIcon } from "./components/ProtocolIcon";
import { ColorIcon } from "./components/ColorIcon";
import { Icon } from "./components/Icon";
import { BrandMark } from "./components/BrandMark";
import { openSettingsWindow } from "./utils/settingsWindow";
import { connectionStore, flattenFolders, folderPathLabel } from "./stores/connectionStore";
import { initTheme, getTerminalSettings } from "./stores/themeStore";
import { sessionStore, type SessionTab } from "./stores/sessionStore";
import { dbStatusStore } from "./stores/dbStatusStore";
import { uiStore } from "./stores/uiStore";
import { tabSettings, initTabSettings, tabActivity, clearTabActivity } from "./stores/tabSettings";
import { aiContextStore } from "./stores/aiContextStore";
import { feedback } from "./stores/feedbackStore";
import { api, isDatabaseProtocol, parseLocalProfile, ProtocolInfo, SshApiError, type ConnectionRecord, type ConnectionConfig, type TunnelRuntimeInfo } from "./utils/api";
import type { ApiRequestRecord } from "./utils/apiClient";
import { sftpChannels } from "./utils/sftpChannels";
import { positionMenuAtPointer } from "./utils/menuPlacement";
import "./App.css";

type ContextMenuState = {
  x: number;
  y: number;
  sessionId: string;
} | null;

const App: Component = () => {
  const isTauriRuntime = () => Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
  const withAppWindow = (action: (appWindow: ReturnType<typeof getCurrentWindow>) => Promise<unknown>) => {
    if (isTauriRuntime()) {
      void action(getCurrentWindow());
    }
  };
  const [showForm, setShowForm] = createSignal(false);
  const [showSessionTransfer, setShowSessionTransfer] = createSignal(false);
  const [showKeyManager, setShowKeyManager] = createSignal(false);
  const [showNewFolderDialog, setShowNewFolderDialog] = createSignal(false);
  const [newFolderName, setNewFolderName] = createSignal("");
  const [newFolderParentId, setNewFolderParentId] = createSignal<string | null>(null);
  const [newFolderTouched, setNewFolderTouched] = createSignal(false);
  const [editingConnection, setEditingConnection] = createSignal<ConnectionConfig | null>(null);
  const [editInitialTab, setEditInitialTab] = createSignal<ConnectionFormTab>("general");
  const [newConnectionDefaultFolderId, setNewConnectionDefaultFolderId] = createSignal<string | undefined>(undefined);
  const [newConnectionDefaultProtocol, setNewConnectionDefaultProtocol] = createSignal<string>("ssh");
  const [newApiCollectionId, setNewApiCollectionId] = createSignal<string | undefined>(undefined);
  const [protocols, setProtocols] = createSignal<ProtocolInfo[]>([]);
  const sessions = sessionStore.sessions;
  const setSessions = sessionStore.setSessions;
  const activeSessionId = sessionStore.activeSessionId;
  const setActiveSessionId = sessionStore.setActiveSessionId;
  const [assetListActive, setAssetListActive] = createSignal(false);
  const [rightPanelWidth, setRightPanelWidth] = createSignal(Number(localStorage.getItem("portnest-right-panel-width")) || 352);
  const [sidebarWidth, setSidebarWidth] = createSignal(Number(localStorage.getItem("portnest-sidebar-width")) || 264);
  const [tabContextMenu, setTabContextMenu] = createSignal<ContextMenuState>(null);
  // 接口标签的右键菜单：与 SSH 标签用同一套菜单组件与落点逻辑
  const [apiTabMenu, setApiTabMenu] = createSignal<{ x: number; y: number; tabId: string } | null>(null);
  let tabContextMenuRef: HTMLDivElement | undefined;
  const [showAppMenu, setShowAppMenu] = createSignal(false);
  let appMenuRef: HTMLDivElement | undefined;
  let quickSearchInput: HTMLInputElement | undefined;
  const [showAbout, setShowAbout] = createSignal(false);
  const [showAIAssistant, setShowAIAssistant] = createSignal(false);
  const [aiAssistantMode, setAiAssistantMode] = createSignal<AssistantMode>("general");
  const [showCloseConfirm, setShowCloseConfirm] = createSignal(false);
  const [saveCloseChoice, setSaveCloseChoice] = createSignal(false);
  const [isWindowMaximized, setIsWindowMaximized] = createSignal(false);
  const [appVersion, setAppVersion] = createSignal(packageInfo.version);
  const [showCommandComposer, setShowCommandComposer] = createSignal(false);
  const [composerHeight, setComposerHeight] = createSignal(Number(localStorage.getItem("portnest-composer-height")) || 320);

  // 拖动撰写窗格上缘分界条调整窗格高度；外窗口尺寸不变，终端区自动让出空间（内部滚动）。
  const startComposerResize = (event: MouseEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = composerHeight();
    document.body.style.userSelect = "none";
    const onMove = (move: MouseEvent) => {
      setComposerHeight(Math.max(140, Math.min(600, startHeight - (move.clientY - startY))));
    };
    const stop = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", stop);
      document.body.style.userSelect = "";
      localStorage.setItem("portnest-composer-height", String(composerHeight()));
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", stop);
  };

  const [showTunnels, setShowTunnels] = createSignal(false);
  const [tunnelConnection, setTunnelConnection] = createSignal<ConnectionRecord | null>(null);
  const [showQuickSwitcher, setShowQuickSwitcher] = createSignal(false);
  const [quickQuery, setQuickQuery] = createSignal("");

  createEffect(() => {
    if (!showQuickSwitcher()) return;
    queueMicrotask(() => quickSearchInput?.focus());
  });
  const [tunnelRuntimes, setTunnelRuntimes] = createSignal<TunnelRuntimeInfo[]>([]);
  const reconnectTimers = new Map<string, number>();
  let allowWindowClose = false;
  let unlistenWindowClose: (() => void) | undefined;

  const openCloseConfirm = () => {
    setSaveCloseChoice(uiStore.windowCloseAction() !== "ask");
    setShowCloseConfirm(true);
  };
  const saveClosePreference = (action: "close" | "fold") => {
    uiStore.setWindowCloseAction(saveCloseChoice() ? action : "ask");
  };
  const confirmWindowClose = async (remember = true) => {
    if (remember) saveClosePreference("close");
    allowWindowClose = true;
    setShowCloseConfirm(false);
    if (isTauriRuntime()) {
      unlistenWindowClose?.();
      unlistenWindowClose = undefined;
      try {
        await invoke("quit_app");
      } catch (error) {
        console.error("[window] unable to quit application", error);
        await getCurrentWindow().destroy().catch(destroyError => {
          console.error("[window] unable to destroy main window", destroyError);
        });
      }
      return;
    }
    window.close();
  };
  const foldWindow = async (remember = true) => {
    if (remember) saveClosePreference("fold");
    setShowCloseConfirm(false);
    if (!isTauriRuntime()) return;
    try {
      const mainWindow = getCurrentWindow();
      await mainWindow.setSkipTaskbar(true);
      await mainWindow.hide();
    } catch (error) {
      console.warn("[window] unable to fold window to tray", error);
    }
  };
  const openAIAssistant = (mode: AssistantMode = "general") => {
    setAiAssistantMode(mode);
    setShowAIAssistant(true);
  };
  const requestWindowClose = () => {
    const action = uiStore.windowCloseAction();
    if (action === "close") { void confirmWindowClose(false); return; }
    if (action === "fold") { void foldWindow(false); return; }
    openCloseConfirm();
  };
  const toggleWindowMaximize = async () => {
    if (!isTauriRuntime()) return;
    const appWindow = getCurrentWindow();
    await appWindow.toggleMaximize();
    setIsWindowMaximized(await appWindow.isMaximized());
  };

  onMount(() => {
    if (!isTauriRuntime()) return;
    const appWindow = getCurrentWindow();
    const windowSizeStorageKey = "portnest-window-size-v1";
    const windowFitStorageKey = "portnest-window-fit-v4";
    let unlistenResize: (() => void) | undefined;
    let resizeSaveTimer: number | undefined;
    let windowLayoutReady = false;

    const readSavedWindowSize = () => {
      try {
        const raw = localStorage.getItem(windowSizeStorageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { width?: unknown; height?: unknown };
        const width = Number(parsed.width);
        const height = Number(parsed.height);
        if (!Number.isFinite(width) || !Number.isFinite(height) || width < 480 || height < 360) return null;
        return { width: Math.round(width), height: Math.round(height) };
      } catch {
        return null;
      }
    };

    const persistWindowSize = async () => {
      if (!windowLayoutReady) return;
      try {
        if (await appWindow.isMaximized()) return;
        const [size, scale] = await Promise.all([appWindow.innerSize(), appWindow.scaleFactor()]);
        const width = Math.round(size.width / scale);
        const height = Math.round(size.height / scale);
        if (width < 480 || height < 360) return;
        localStorage.setItem(windowSizeStorageKey, JSON.stringify({ width, height }));
      } catch (error) {
        console.warn("[window] unable to persist window size", error);
      }
    };

    const applyInitialWindowSize = async () => {
      const saved = readSavedWindowSize();
      if (saved) {
        const maxWidth = Math.max(960, Math.min(1880, Math.round(window.screen.availWidth * .98)));
        const maxHeight = Math.max(600, Math.min(1160, Math.round(window.screen.availHeight * .98)));
        const width = Math.max(960, Math.min(saved.width, maxWidth));
        const height = Math.max(600, Math.min(saved.height, maxHeight));
        await appWindow.setSize(new LogicalSize(width, height));
        await appWindow.center();
        return;
      }
      if (localStorage.getItem(windowFitStorageKey) !== "1") {
        const width = Math.max(960, Math.min(1880, Math.round(window.screen.availWidth * 0.96)));
        const height = Math.max(600, Math.min(1160, Math.round(window.screen.availHeight * 0.93)));
        await appWindow.setSize(new LogicalSize(width, height));
        await appWindow.center();
        localStorage.setItem(windowFitStorageKey, "1");
      }
    };

    void applyInitialWindowSize()
      .catch(error => console.warn("[window] unable to apply initial window size", error))
      .finally(() => {
        window.setTimeout(() => { windowLayoutReady = true; }, 450);
      });

    void appWindow.isMaximized().then(setIsWindowMaximized);
    void appWindow.onCloseRequested(event => {
      if (allowWindowClose) return;
      void persistWindowSize();
      event.preventDefault();
      requestWindowClose();
    }).then(unlisten => { unlistenWindowClose = unlisten; });
    void appWindow.onResized(() => {
      void appWindow.isMaximized().then(setIsWindowMaximized);
      if (!windowLayoutReady) return;
      window.clearTimeout(resizeSaveTimer);
      resizeSaveTimer = window.setTimeout(() => { void persistWindowSize(); }, 450);
    }).then(unlisten => { unlistenResize = unlisten; });
    onCleanup(() => {
      window.clearTimeout(resizeSaveTimer);
      unlistenWindowClose?.();
      unlistenResize?.();
    });
  });

  const activeSession = () => sessions().find(s => s.id === activeSessionId());

  // 接口标签与 SSH / 数据库标签共用一条标签栏：只要有激活的接口标签，
  // 主区就展示接口工作区，SSH 会话在后台继续存活（与文件传输切走的处理一致）。
  const apiTabs = apiStore.tabs;
  const activeApiTab = apiStore.activeTab;
  const apiActive = () => Boolean(activeApiTab());

  // Single source for the human status label used by the status bar.
  const sessionStatusLabel = (session: SessionTab) => {
    switch (session.status) {
      case "connected": return "已连接";
      case "connecting": return "连接中";
      case "reconnecting": return session.reconnectAttempt ? `重连中 ${session.reconnectAttempt}` : "重连中";
      case "restored": return "待恢复";
      case "error": return "连接错误";
      case "disconnected": return "已断开";
      default: return "已结束";
    }
  };
  const isBusyStatus = (status: SessionTab["status"]) => status === "connecting" || status === "reconnecting";
  // 状态用彩色图标：连接中琥珀、失败红、其余绿
  const sessionStateColorIcon = (status: SessionTab["status"]): "loading" | "alert" | "power" =>
    isBusyStatus(status) ? "loading" : status === "error" ? "alert" : "power";

  // 服务器概览开合会改变终端区宽度。ResizeObserver 的防抖偶发漏掉最终一次
  // 布局，导致 xterm 画布与容器不一致（终端显示异常）。这里在布局稳定后
  // 对活动会话终端强制再执行一次 fit + resizeShell。
  createEffect(() => {
    const collapsed = uiStore.overviewCollapsed();
    const sessionId = activeSessionId();
    if (!sessionId) return;
    const handle = window.setTimeout(() => {
      refitTerminal(sessionId);
    }, 160);
    onCleanup(() => window.clearTimeout(handle));
    void collapsed;
  });
  const quickConnections = createMemo(() => {
    const query = quickQuery().trim().toLowerCase();
    return [...connectionStore.state.connections]
      .filter(connection => !query || `${connection.name} ${connection.host} ${connection.username || ""}`.toLowerCase().includes(query))
      .sort((a, b) => (b.last_connected_at || 0) - (a.last_connected_at || 0))
      .slice(0, 12);
  });
  const showRightPanel = () => {
    const session = activeSession();
    if (apiActive()) return false;
    return !assetListActive() && session?.connection.protocol === "ssh";
  };

  // P0-3: derive the 1-based position of a session among its siblings for the
  // same connection, and the total sibling count. The badge is shown only when
  // total > 1. Closing a middle tab re-numbers the remaining ones in insertion
  // order, so the badge never collides with a freshly created tab.
  const tabPosition = createMemo(() => {
    const totalByConn = new Map<string, number>();
    for (const s of sessions()) {
      totalByConn.set(s.connection.id, (totalByConn.get(s.connection.id) ?? 0) + 1);
    }
    const result = new Map<string, { index: number; total: number }>();
    const seen = new Map<string, number>();
    for (const s of sessions()) {
      const idx = (seen.get(s.connection.id) ?? 0) + 1;
      seen.set(s.connection.id, idx);
      result.set(s.id, { index: idx, total: totalByConn.get(s.connection.id) ?? 1 });
    }
    return result;
  });

  // P1-4: resolve the session the right-click menu currently targets, so the menu
  // JSX can check protocol / pinned without re-deriving it inline.
  const tabContextMenuTarget = createMemo(() => {
    const m = tabContextMenu();
    if (!m) return undefined;
    return sessions().find(s => s.id === m.sessionId);
  });

  onMount(async () => {
    if (isTauriRuntime()) {
      try { setAppVersion(await getVersion()); } catch (error) { console.warn("[version] unable to read runtime version", error); }
    }
    initTheme();
    initTabSettings();

    if (!isTauriRuntime()) {
      setProtocols([{ id: "ssh", name: "SSH" }, { id: "local", name: "本地终端" }, { id: "mysql", name: "MySQL" }, { id: "postgresql", name: "PostgreSQL" }, { id: "highgo", name: "HighGo 瀚高数据库" }]);
      sessionStore.hydrate([], tabSettings().restoreTabsOnStartup);
      return;
    }

    // Load connections from database first
    await connectionStore.loadConnections();
    sessionStore.hydrate(connectionStore.state.connections, tabSettings().restoreTabsOnStartup);

    try {
      const supportedProtocols = await api.getProtocols();
      setProtocols(supportedProtocols.filter(protocol => ["ssh", "local", "mysql", "postgresql", "highgo"].includes(protocol.id)));
    } catch (e) {
      console.error("Failed to get protocols:", e);
    }

  });

  createEffect(() => {
    void sessions();
    void activeSessionId();
    sessionStore.persist();
  });

  // SFTP 通道跟随 shell 生命周期：只有 shell 真正消失（会话关闭、断线、重连）时才回收，
  // 切换标签不会关闭通道，从而保证后台文件传输不被打断。
  createEffect(() => {
    const aliveShellIds = sessions()
      .map(session => session.shellId)
      .filter((id): id is string => Boolean(id));
    sftpChannels.prune(aliveShellIds);
  });

  const handleGlobalKeyDown = (event: KeyboardEvent) => {
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && event.key.toLowerCase() === "k") {
      event.preventDefault(); setQuickQuery(""); setShowQuickSwitcher(true); return;
    }
    if (modifier && !event.shiftKey && event.key.toLowerCase() === "n") {
      event.preventDefault(); handleNewConnection(); return;
    }
    if (showQuickSwitcher() && event.key === "Escape") { event.preventDefault(); setShowQuickSwitcher(false); return; }
    const element = event.target as HTMLElement | null;
    if (element?.matches("input, textarea, select, [contenteditable=true]")) return;
    if (modifier && event.key.toLowerCase() === "w" && activeApiTab()) {
      event.preventDefault(); void closeApiTab(activeApiTab()!.id); return;
    }
    if (modifier && event.key.toLowerCase() === "w" && activeSessionId()) {
      event.preventDefault(); void handleCloseSession(activeSessionId()!); return;
    }
    if (modifier && event.key.toLowerCase() === "s" && activeApiTab()) {
      event.preventDefault();
      void apiStore.saveTab(activeApiTab()!.id).then(
        () => feedback.success("请求已保存"),
        error => feedback.error("保存失败：" + String(error instanceof Error ? error.message : error)),
      );
      return;
    }
    if (modifier && event.shiftKey && event.key.toLowerCase() === "t") {
      event.preventDefault(); sessionStore.restoreClosed(); setAssetListActive(false); return;
    }
    if (modifier && event.shiftKey && event.key.toLowerCase() === "a") {
      event.preventDefault(); openAIAssistant("general"); return;
    }
    if (event.ctrlKey && event.key === "Tab" && sessions().length > 1) {
      event.preventDefault();
      const current = sessions().findIndex(session => session.id === activeSessionId());
      const direction = event.shiftKey ? -1 : 1;
      const next = (current + direction + sessions().length) % sessions().length;
      handleSwitchSession(sessions()[next].id);
    }
  };
  onMount(() => {
    window.addEventListener("keydown", handleGlobalKeyDown);
    const unregisterAgentLauncher = aiContextStore.registerAgentLauncher(mode => openAIAssistant(mode));
    onCleanup(unregisterAgentLauncher);
  });
  onCleanup(() => window.removeEventListener("keydown", handleGlobalKeyDown));

  // 接口目录与请求在启动时就拉一次，环境名称与变量数在状态栏、工作区都能直接显示
  onMount(() => {
    void apiStore.load().catch(() => undefined);
  });

  onMount(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!showAppMenu()) return;
      const target = event.target instanceof Node ? event.target : null;
      if (target && appMenuRef?.contains(target)) return;
      setShowAppMenu(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!showAppMenu() || event.key !== "Escape") return;
      event.preventDefault();
      setShowAppMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    onCleanup(() => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    });
  });

  onMount(() => {
    const keepTerminalUsable = () => {
      if (window.innerWidth < 960 && !uiStore.filesCollapsed()) uiStore.setFilesCollapsed(true);
    };
    keepTerminalUsable();
    window.addEventListener("resize", keepTerminalUsable);
    onCleanup(() => window.removeEventListener("resize", keepTerminalUsable));
  });

  const refreshTunnels = () => {
    void api.listTunnels().then(setTunnelRuntimes).catch(error => console.error("[tunnels] refresh failed:", error));
  };

  onMount(() => {
    if (!isTauriRuntime()) return;
    refreshTunnels();
    const timer = window.setInterval(refreshTunnels, 2000);
    onCleanup(() => window.clearInterval(timer));
  });

  const runningTunnelCount = (connectionId: string) => tunnelRuntimes().filter(runtime => runtime.connection_id === connectionId && runtime.status === "running").length;

  const chooseQuickConnection = (connection: ConnectionRecord) => {
    const existing = sessions().find(session => session.connection.id === connection.id);
    setShowQuickSwitcher(false);
    if (existing) handleSwitchSession(existing.id); else void handleConnect(connection);
  };

  const isBuiltinConnection = (connId: string) => connId.startsWith("builtin-");

  // 终端类会话（SSH 与本地终端）才能挂载 TerminalView；文件管理类能力仍按
  // 协议在各自组件内单独门控（如 showRightPanel 仅 SSH）。
  const isTerminalSession = (session: SessionTab) =>
    (session.connection.protocol === "ssh" || session.connection.protocol === "local")
    && session.viewMode === "terminal";

  const createSession = (conn: ConnectionRecord) => {
    const newSession = sessionStore.create(conn, "connecting");
    setAssetListActive(false);
    // 接口请求标签和工作区标签共用同一条轨道：新建/切入工作区会话时必须
    // 释放接口的 activeTabId，否则主区会继续渲染接口详情，看起来像「点开了别的资产
    // 但标签还是这个接口」。
    apiStore.setActiveTabId(null);
    return newSession.id;
  };

  const openShellForSession = async (sessionId: string, conn: ConnectionRecord) => {
    const cols = 120;
    const rows = 30;

    console.log("[openShell] Opening shell for:", conn.name, conn.id);
    sessionStore.update(sessionId, { status: "connecting", error: undefined });
    const session = sessions().find(s => s.id === sessionId);
    const profile = session?.localProfile;
    const response = profile
      ? await api.openLocalShell(cols, rows, profile)
      : await api.openShell(conn.id, cols, rows);
    console.log("[openShell] Shell opened:", response.shell_id);

    if (!sessions().some(s => s.id === sessionId)) {
      console.log("[openShell] Session closed during openShell, disconnecting");
      await api.disconnectShell(response.shell_id);
      return;
    }

    const encodingOverride = sessions().find(session => session.id === sessionId)?.encodingOverride;
    const effectiveEncoding = encodingOverride
      ? await api.setShellEncoding(response.shell_id, encodingOverride)
      : response.encoding;

    setSessions(prev => prev.map(s =>
      s.id === sessionId ? {
        ...s,
        shellId: response.shell_id,
        status: "connected",
        error: undefined,
        reconnectAttempt: undefined,
        encoding: effectiveEncoding,
      } : s
    ));
  };

  const recoverChangedHostKey = async (sessionId: string, conn: ConnectionRecord, cause: unknown) => {
    if (!(cause instanceof SshApiError) || cause.code !== "HOST_KEY") return false;
    const fingerprint = cause.message.match(/新指纹:\s*(\S+)/)?.[1];
    if (!fingerprint) return false;
    const accepted = await feedback.confirm(
      `${cause.message}\n\n这可能是服务器重装导致，也可能表示连接被劫持。请先通过服务器控制台或可信渠道核对新指纹。确认该变化可信后，是否移除旧记录并重新连接？`,
      "SSH 主机身份已变化",
    );
    if (!accepted || !sessions().some(session => session.id === sessionId)) return false;
    await api.updateSshHostKey(conn.id, fingerprint);
    await openShellForSession(sessionId, conn);
    feedback.success(`已更新 ${conn.host}:${conn.port} 的 SSH 主机密钥`);
    return true;
  };

  // 一键打开默认本地终端（不创建连接记录，不参与资产树）
  const openQuickLocalTerminal = () => {
    const record: ConnectionRecord = {
      id: "local-quick",
      name: "本地终端",
      protocol: "local",
      host: "本机",
      port: 0,
      username: "",
      credential_id: "",
      sort_order: 0,
      created_at: Math.floor(Date.now() / 1000),
    };
    const session = sessionStore.create(record, "connecting", { transient: true, localProfile: {} });
    setAssetListActive(false);
    apiStore.setActiveTabId(null);
    void openShellForSession(session.id, record).catch(error => {
      console.error("打开本地终端失败:", error);
      sessionStore.update(session.id, { status: "error", error: String(error), shellId: undefined });
    });
  };

  /**
   * 数据库连接是「一个连接一个工作区」：同一 connection 已有会话时，直接切过去，
   * 不新建标签、也不重复调用 databaseConnect。仅当会话尚未连上（恢复态/失败态）时才补一次连接。
   */
  const reuseDatabaseSession = async (conn: ConnectionRecord) => {
    const existing = sessions().find(session => session.connection.id === conn.id && !session.transient);
    if (!existing) return false;
    setActiveSessionId(existing.id);
    setAssetListActive(false);
    apiStore.setActiveTabId(null);
    if (existing.status === "connected" || existing.status === "connecting") return true;
    sessionStore.update(existing.id, { status: "connecting", error: undefined, viewMode: "database" });
    dbStatusStore.markConnecting(conn.id);
    try {
      await api.databaseConnect(conn.id);
      sessionStore.update(existing.id, { status: "connected", error: undefined, viewMode: "database" });
      void dbStatusStore.refresh(conn.id);
    } catch (error) {
      dbStatusStore.markFailed(conn.id, String(error));
      sessionStore.update(existing.id, { status: "error", error: String(error), viewMode: "database" });
    }
    return true;
  };

  const handleConnect = async (conn: ConnectionRecord) => {
    console.log("[handleConnect] Starting connection:", conn.name, conn.id, "builtin:", isBuiltinConnection(conn.id));

    // 数据库连接重复打开：直接激活已有工作区标签，不新建连接
    if (isDatabaseProtocol(conn.protocol) && await reuseDatabaseSession(conn)) return;

    if (conn.protocol === "ssh") {
      const sessionId = createSession(conn);
      uiStore.setFilesCollapsed(!getTerminalSettings().openFileManagerOnConnect);
      console.log("[handleConnect] Created session:", sessionId);

      (async () => {
        try {
          await openShellForSession(sessionId, conn);
        } catch (e) {
          console.error("SSH connection failed:", e);
          try {
            if (await recoverChangedHostKey(sessionId, conn, e)) return;
          } catch (recoveryError) {
            e = recoveryError;
            console.error("SSH host key recovery failed:", recoveryError);
          }
          sessionStore.update(sessionId, { status: "error", error: String(e), shellId: undefined });
        }
      })();
    } else if (conn.protocol === "local") {
      const sessionId = createSession(conn);
      console.log("[handleConnect] Created local terminal session:", sessionId);

      (async () => {
        try {
          await openShellForSession(sessionId, conn);
        } catch (e) {
          console.error("本地终端打开失败:", e);
          sessionStore.update(sessionId, { status: "error", error: String(e), shellId: undefined });
        }
      })();
    } else if (isDatabaseProtocol(conn.protocol)) {
      const sessionId = createSession(conn);
      dbStatusStore.markConnecting(conn.id);
      try {
        await api.databaseConnect(conn.id);
        sessionStore.update(sessionId, { status: "connected", error: undefined, viewMode: "database" });
        void dbStatusStore.refresh(conn.id);
      } catch (e) {
        dbStatusStore.markFailed(conn.id, String(e));
        sessionStore.update(sessionId, { status: "error", error: String(e), viewMode: "database" });
      }
    } else {
      feedback.info("暂不支持此连接类型");
    }
  };

  // Release any remote resources owned by session before it is dropped from state.
  // Called from handleCloseSession. remainingSessions is the post-close snapshot so we
  // can decide whether this session was the last tab of a given connection (relevant for
  // docker, which uses a single per-connection session).
  const closeSessionResources = async (session: SessionTab, remainingSessions: SessionTab[]) => {
    if (session.shellId) {
      try {
        await api.disconnectShell(session.shellId);
      } catch (e) {
        console.error("[closeSessionResources] disconnectShell failed:", session.id, e);
      }
    }
    if (isDatabaseProtocol(session.connection.protocol) && !remainingSessions.some(item => item.connection.id === session.connection.id)) {
      try { await api.databaseDisconnect(session.connection.id); } catch (e) { console.error("[database] disconnect failed", e); }
      dbStatusStore.clear(session.connection.id);
    }

    // The active SFTP channel is owned by RightPanel and shares this Shell's
    // SSH transport. RightPanel closes the channel when the active tab changes.

  };

  // P0-2: keep session tabs in sync with the connection store. If a connection
  // record is removed (e.g. user deletes it in Sidebar), any open session for
  // that connection becomes an orphan; close it and release its resources.
  // First run sees an empty sessions list and early-returns, so the optional
  // defer workaround mentioned in the task spec is not needed here.
  createEffect(() => {
    const validIds = new Set(connectionStore.state.connections.map(c => c.id));
    const current = sessions();
    const orphans = current.filter(s => !validIds.has(s.connection.id) && !s.transient);
    if (orphans.length === 0) return;

    const remaining = current.filter(s => validIds.has(s.connection.id));
    const closingActive = orphans.some(s => s.id === activeSessionId());

    void (async () => {
      try {
        for (const s of orphans) {
          await closeSessionResources(s, remaining);
        }
        setSessions(remaining);
        if (closingActive) {
          setActiveSessionId(remaining[0]?.id ?? null);
        }
      } catch (e) {
        console.error("[orphanCleanup] failed:", e);
      }
    })();
  });

  // 活动数据库会话的探活：30s 一次，窗口失焦时跳过，避免后台产生无意义查询。
  // 失败即把状态置为 degraded，状态栏出现「连接已失效 · 重试」，但不清空已打开的标签。
  createEffect(() => {
    const session = activeSession();
    if (!session || !isDatabaseProtocol(session.connection.protocol)) return;
    if (session.status !== "connected") return;
    const connectionId = session.connection.id;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (dbStatusStore.status(connectionId) === "degraded") return;
      void dbStatusStore.refresh(connectionId);
    }, 30_000);
    onCleanup(() => window.clearInterval(timer));
  });

  // 关闭会话前的二次确认：终端、SSH 标签与数据库连接共用同一策略，
  // 避免误触导致正在执行的命令、文件传输或未提交事务被中断。
  // 已断开 / 报错 / 从上次工作区恢复但尚未连接，以及数据库连接已失效的标签，
  // 都没有正在执行的工作，只是移除标签，不再打扰用户。
  const confirmClose = async (targets: SessionTab[]): Promise<boolean> => {
    if (targets.length === 0) return true;
    if (!getTerminalSettings().confirmBeforeClose) return true;
    const live = targets.filter(item => {
      if (item.status === "disconnected" || item.status === "error" || item.status === "restored") return false;
      // 数据库探活失败时 session.status 仍为 connected，但连接实际上已经不可用
      if (isDatabaseProtocol(item.connection.protocol) && dbStatusStore.status(item.connection.id) === "degraded") return false;
      return true;
    });
    if (live.length === 0) return true;
    const names = live.map(item => item.displayName || item.connection.name);
    if (live.length === 1) {
      const isDatabase = isDatabaseProtocol(live[0].connection.protocol);
      const detail = isDatabase
        ? "断开后将丢失未提交的修改与查询结果。"
        : "正在执行的命令与文件传输将被中断。";
      return await feedback.confirm(`确定要${isDatabase ? "断开" : "关闭"}“${names[0]}”吗？${detail}`, isDatabase ? "关闭数据库连接" : "关闭会话");
    }
    const preview = names.slice(0, 3).join("、") + (names.length > 3 ? " 等" : "");
    return await feedback.confirm(`确定要关闭这 ${live.length} 个会话（${preview}）吗？正在执行的命令与文件传输将被中断。`, "关闭会话");
  };

  /**
   * 关闭接口标签：草稿或有未保存修改时先确认，避免丢掉刚填的请求。
   * 与 SSH / 数据库共用同一条「关闭前确认」偏好。
   */
  const closeApiTab = async (tabId: string) => {
    const tab = apiTabs().find(item => item.id === tabId);
    if (!tab) return;
    if (getTerminalSettings().confirmBeforeClose && tab.dirty) {
      const confirmed = await feedback.confirm(
        `“${tab.name || "未命名请求"}”还有未保存的修改，确定关闭吗？`,
        "关闭标签",
      );
      if (!confirmed) return;
    }
    apiStore.closeTab(tabId);
  };

  const handleCloseSession = async (sessionId: string) => {
    console.log("[App] handleCloseSession:", sessionId);
    const currentSessions = sessions();
    const session = currentSessions.find(s => s.id === sessionId);
    if (session && !(await confirmClose([session]))) return;
    clearTabActivity(sessionId);
    const closingIndex = currentSessions.findIndex(s => s.id === sessionId);
    const closingActive = activeSessionId() === sessionId;
    const newSessions = currentSessions.filter(s => s.id !== sessionId);

    if (session) {
      const timer = reconnectTimers.get(sessionId);
      if (timer !== undefined) window.clearTimeout(timer);
      reconnectTimers.delete(sessionId);
      await closeSessionResources(session, newSessions);
      sessionStore.pushClosed(session);
    }

    // 先切换活跃会话，再更新 sessions 列表，避免短暂的无活跃会话状态
    if (closingActive) {
      if (newSessions.length > 0) {
        const adjacentSession = newSessions[Math.min(Math.max(closingIndex, 0), newSessions.length - 1)];
        setActiveSessionId(adjacentSession.id);
      } else {
        setActiveSessionId(null);
      }
    }

    setSessions(newSessions);
  };

  // P1-4: batched close helper used by the "close others / right / all" actions.
  // Releases resources for each id, then commits the remaining set in a single
  // setSessions call to avoid intermediate flicker. Falls back active to the first
  // remaining tab (or null) if the active tab was among the closed ones.
  const closeSessions = async (idsToClose: string[]) => {
    if (idsToClose.length === 0) return;
    const current = sessions();
    const targets = idsToClose
      .map(id => current.find(item => item.id === id))
      .filter((item): item is SessionTab => Boolean(item));
    if (!(await confirmClose(targets))) return;
    const idSet = new Set(idsToClose);
    const remaining = current.filter(s => !idSet.has(s.id));
    for (const id of idsToClose) {
      const s = current.find(x => x.id === id);
      if (s) await closeSessionResources(s, remaining);
    }
    setSessions(remaining);
    if (!remaining.some(s => s.id === activeSessionId())) {
      setActiveSessionId(remaining[0]?.id ?? null);
    }
  };

  // P1-4: SSH reconnect — close the existing transport and reopen a fresh one.
  // Clearing shellId makes RightPanel discard the old SFTP channel as well.
  const handleReconnect = async (sessionId: string, automatic = false, attempt = 0) => {
    const session = sessions().find(s => s.id === sessionId);
    setTabContextMenu(null);
    if (!session) return;
    if (isDatabaseProtocol(session.connection.protocol)) {
      sessionStore.update(sessionId, { status: "connecting", error: undefined });
      try {
        await api.databaseConnect(session.connection.id);
        sessionStore.update(sessionId, { status: "connected", viewMode: "database" });
        void dbStatusStore.refresh(session.connection.id);
      } catch (e) {
        dbStatusStore.markFailed(session.connection.id, String(e));
        sessionStore.update(sessionId, { status: "error", error: String(e), viewMode: "database" });
      }
      return;
    }
    if (session.connection.protocol !== "ssh" && session.connection.protocol !== "local") return;
    const nextAttempt = automatic ? attempt + 1 : 0;
    sessionStore.update(sessionId, {
      status: automatic ? "reconnecting" : "connecting",
      reconnectAttempt: nextAttempt || undefined,
      error: undefined,
    });
    if (session.shellId) {
      try { await api.disconnectShell(session.shellId); } catch (e) { console.error("[handleReconnect] disconnectShell failed:", e); }
    }
    setSessions(prev => prev.map(s => s.id === sessionId ? { ...s, shellId: undefined } : s));
    try {
      await openShellForSession(sessionId, session.connection);
    } catch (e) {
      console.error("[handleReconnect] openShell failed:", e);
      try {
        if (await recoverChangedHostKey(sessionId, session.connection, e)) return;
      } catch (recoveryError) {
        e = recoveryError;
        console.error("[handleReconnect] SSH host key recovery failed:", recoveryError);
      }
      const message = String(e);
      sessionStore.update(sessionId, { status: "error", error: message, shellId: undefined });
      const retryable = e instanceof SshApiError ? e.retryable : !/认证|主机密钥|Authentication|host key/i.test(message);
      if (automatic && retryable && nextAttempt < 5 && sessions().some(item => item.id === sessionId)) {
        const delays = [1000, 2000, 5000, 10000, 15000];
        const timer = window.setTimeout(() => {
          reconnectTimers.delete(sessionId);
          void handleReconnect(sessionId, true, nextAttempt);
        }, delays[nextAttempt] ?? 15000);
        reconnectTimers.set(sessionId, timer);
        sessionStore.update(sessionId, { status: "reconnecting", reconnectAttempt: nextAttempt });
      }
    }
  };

  const handleSessionDisconnected = (sessionId: string, error?: unknown) => {
    const message = error ? String(error) : "远端连接已关闭";
    sessionStore.update(sessionId, { status: "disconnected", error: message, shellId: undefined });
    if (getTerminalSettings().reconnectOnDisconnect) {
      void handleReconnect(sessionId, true, 0);
    }
  };

  const handleSessionEnded = (sessionId: string) => {
    sessionStore.update(sessionId, { status: "disconnected", error: undefined, shellId: undefined });
  };

  const handleSetEncoding = async (sessionId: string, encoding: string) => {
    const session = sessions().find(item => item.id === sessionId);
    if (!session?.shellId) return;
    try {
      const normalized = await api.setShellEncoding(session.shellId, encoding);
      sessionStore.update(sessionId, { encodingOverride: normalized });
    } catch (error) {
      sessionStore.update(sessionId, { error: String(error) });
    }
  };

  // P1-4: rename tab. P0-3 keeps displayName as the override slot, so writing
  // here takes effect on the tab label immediately.
  const handleRename = async (sessionId: string) => {
    const session = sessions().find(s => s.id === sessionId);
    if (!session) return;
    const currentName = session.displayName || session.connection.name;
    const next = await feedback.prompt("输入新的标签名称", currentName, "重命名标签");
    setTabContextMenu(null);
    if (next === null) return;
    const trimmed = next.trim();
    if (trimmed === currentName) return;
    setSessions(prev => prev.map(s => s.id === sessionId ? { ...s, displayName: trimmed || undefined } : s));
  };

  // P1-4: copy "host:port (username)" to clipboard.
  const handleCopyConnectionInfo = async (sessionId: string) => {
    const session = sessions().find(s => s.id === sessionId);
    setTabContextMenu(null);
    if (!session) return;
    const c = session.connection;
    const userPart = c.username ? ` (${c.username})` : "";
    const text = c.protocol === "local"
      ? `${c.name}（本地终端）`
      : `${c.host}:${c.port}${userPart}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      console.error("[handleCopyConnectionInfo] clipboard write failed:", e);
    }
  };

  // P1-4: pin / unpin a tab. Pinned tabs survive "close others" and "close all".
  const handleTogglePin = (sessionId: string) => {
    setSessions(prev => prev.map(s => s.id === sessionId ? { ...s, pinned: !s.pinned } : s));
    setTabContextMenu(null);
  };

  // P1-4: close every non-pinned tab except the target (which is preserved even
  // if it is not pinned, since it is the tab the user right-clicked on).
  const handleCloseOthers = (sessionId: string) => {
    setTabContextMenu(null);
    const idsToClose = sessions()
      .filter(s => s.id !== sessionId && !s.pinned)
      .map(s => s.id);
    void closeSessions(idsToClose);
  };

  // P1-4: close every tab strictly to the right of the target, including pinned
  // ones — per the spec, "close right" affects fixed tabs as well.
  const handleCloseRight = (sessionId: string) => {
    setTabContextMenu(null);
    const current = sessions();
    const idx = current.findIndex(s => s.id === sessionId);
    if (idx < 0) return;
    const idsToClose = current.slice(idx + 1).map(s => s.id);
    void closeSessions(idsToClose);
  };

  // P1-4: close every non-pinned tab. Pinned tabs (including the right-clicked
  // one if it happens to be pinned) stay open.
  const handleCloseAll = () => {
    setTabContextMenu(null);
    const idsToClose = sessions().filter(s => !s.pinned).map(s => s.id);
    void closeSessions(idsToClose);
  };

  const handleSwitchSession = (sessionId: string) => {
    clearTabActivity(sessionId);
    setActiveSessionId(sessionId);
    setAssetListActive(false);
    setApiTabMenu(null);
    // 切回 SSH / 数据库标签时让出主区给会话工作区
    apiStore.setActiveTabId(null);
  };

  const handleDuplicateSession = async (sessionId: string) => {
    const session = sessions().find(s => s.id === sessionId);
    if (!session || !session.connection?.id) return;
    // 数据库工作区不允许同一连接开多个副本：重复操作只切回原标签
    if (isDatabaseProtocol(session.connection.protocol)) {
      handleSwitchSession(sessionId);
      setTabContextMenu(null);
      return;
    }

    const newSession = sessionStore.create(
      { ...session.connection },
      "connecting",
      { transient: session.transient, localProfile: session.localProfile },
    );
    const newSessionId = newSession.id;
    setAssetListActive(false);
    setTabContextMenu(null);

    if (session.connection.protocol === "ssh" || session.connection.protocol === "local") {
      void openShellForSession(newSessionId, session.connection).catch(error => {
        sessionStore.update(newSessionId, { status: "error", error: String(error), shellId: undefined });
      });
    } else if (isDatabaseProtocol(session.connection.protocol)) {
      void api.databaseConnect(session.connection.id)
        .then(() => {
          sessionStore.update(newSessionId, { status: "connected", viewMode: "database" });
          void dbStatusStore.refresh(session.connection.id);
        })
        .catch(error => {
          dbStatusStore.markFailed(session.connection.id, String(error));
          sessionStore.update(newSessionId, { status: "error", error: String(error), viewMode: "database" });
        });
    }
  };

  const handleTabContextMenu = (e: MouseEvent, sessionId: string) => {
    e.preventDefault();
    // 先按鼠标位置渲染，挂载后由 createEffect 依据真实尺寸做翻转 / 限高校正
    setTabContextMenu({ x: e.clientX, y: e.clientY, sessionId });
  };

  // 标签右键菜单落点校正：右侧放不下翻到左侧、下方放不下翻到上方，
  // 整个视口都装不下时限制高度并出现滚动条。
  createEffect(() => {
    const menu = tabContextMenu();
    if (!menu) return;
    const place = () => {
      const element = tabContextMenuRef;
      if (!element) return false;
      positionMenuAtPointer(element, menu.x, menu.y);
      return true;
    };
    if (!place()) requestAnimationFrame(place);
  });

  const handleBack = () => {
    const currentId = activeSessionId();
    if (currentId) {
      handleCloseSession(currentId);
    }
  };

  const handleNewConnection = (folderId?: string, protocol?: string) => {
    // 接口请求与 SSH / 数据库共用同一个新建窗口，只是默认选中的协议不同
    setNewConnectionDefaultFolderId(folderId);
    setNewConnectionDefaultProtocol(protocol || "ssh");
    if (protocol !== "api") setNewApiCollectionId(undefined);
    setEditingConnection(null);
    setEditInitialTab("general");
    setShowForm(true);
    if (protocol === "api") void apiStore.load(true).catch(() => undefined);
  };

  /** 从资产树 / 资产列表新建请求：带入当前目录，仍走共享新建窗口 */
  const handleNewApiRequest = (collectionId?: string) => {
    setNewApiCollectionId(collectionId);
    handleNewConnection(undefined, "api");
  };

  /** 打开接口请求：已有标签就激活，否则新建工作区标签 */
  const handleOpenApiRequest = (record: ApiRequestRecord) => {
    // 从资产树 / 资产列表右键打开时要切回工作区，否则标签虽已激活，
    // 主区还停在资产列表上，看起来就像「点击没反应」。
    setAssetListActive(false);
    const existing = apiStore.tabs().find(tab => tab.requestId === record.id);
    if (existing) {
      apiStore.setActiveTabId(existing.id);
      return;
    }
    apiStore.openSaved(record);
  };

  const handleEdit = async (conn: ConnectionRecord, tab: ConnectionFormTab = "general") => {
    try {
      const config = await api.getConnectionConfig(conn.id);
      setEditInitialTab(tab);
      setEditingConnection(config);
      setShowForm(true);
    } catch (error) {
      console.error("Load connection credentials error:", error);
      feedback.error("读取会话凭据失败：" + error);
    }
  };

  const handleSave = async (config: ConnectionConfig, mode: "save" | "save-connect" = "save") => {
    try {
      const result = await api.saveConnection(config);
      await connectionStore.loadConnections();
      setShowForm(false);
      setEditingConnection(null);
      setEditInitialTab("general");
      if (mode === "save-connect") {
        const connection = connectionStore.state.connections.find(item => item.id === result.id);
        if (connection) void handleConnect(connection);
      }
      feedback.success(mode === "save-connect" ? "连接已保存，正在连接" : "连接已保存");
    } catch (e) {
      console.error("Save connection error:", e);
      feedback.error("保存连接失败: " + e);
      throw e;
    }
  };

  /** 共享新建窗口里保存接口请求：直接落地为请求标签并打开 */
  const handleSaveApiRequest = async (seed: ApiRequestSeed, mode: "save" | "save-connect" = "save") => {
    try {
      const tab = apiStore.openDraft({
        name: seed.name,
        method: seed.method,
        url: seed.url,
        collectionId: seed.collectionId,
        params: seed.params,
        headers: seed.headers,
        body: seed.body,
        bodyType: seed.bodyType,
        auth: seed.auth,
      });
      setShowForm(false);
      setEditingConnection(null);
      setEditInitialTab("general");
      await apiStore.saveTab(tab.id);
      feedback.success(mode === "save-connect" ? "请求已保存并打开" : "请求已保存");
    } catch (error) {
      feedback.error("保存请求失败：" + String(error instanceof Error ? error.message : error));
      throw error;
    }
  };

  const handleCancel = () => {
    setShowForm(false);
    setEditingConnection(null);
    setEditInitialTab("general");
  };

  const handleDelete = async (conn: ConnectionRecord) => {
    if (await feedback.confirm(`确定删除连接“${conn.name}”吗？`, "删除连接")) {
      try {
        await connectionStore.deleteConnection(conn.id);
      } catch (e) {
        console.error("Delete connection error:", e);
        feedback.error("删除连接失败: " + e);
      }
    }
  };

  const handleDeleteMany = async (connections: ConnectionRecord[]) => {
    if (connections.length === 0) return;
    if (!await feedback.confirm(`确定删除选中的 ${connections.length} 个连接吗？此操作不可撤销。`, "批量删除")) return;
    try {
      await Promise.all(connections.map(connection => api.deleteConnection(connection.id)));
      await connectionStore.loadConnections();
    } catch (e) {
      console.error("Batch delete connections error:", e);
      await connectionStore.loadConnections();
      feedback.error("批量删除未能全部完成，列表已刷新，请检查剩余连接。错误: " + e);
    }
  };

  const handleCopyConnection = (conn: ConnectionRecord) => {
    const newConn = conn.protocol === "local"
      ? { ...conn, id: undefined as unknown as string, name: conn.name + " (副本)", ...parseLocalProfile(conn.options) }
      : { ...conn, id: undefined as unknown as string, name: conn.name + " (副本)" };
    setEditingConnection(newConn as unknown as ConnectionConfig);
    setShowForm(true);
  };

  const folderNameError = () => {
    const name = newFolderName().trim();
    if (!name) return "请输入文件夹名称";
    if (name.length > 64) return "文件夹名称不能超过 64 个字符";
    const parentId = newFolderParentId();
    if (connectionStore.state.folders.some(folder => folder.parentId === parentId && folder.name.trim().toLowerCase() === name.toLowerCase())) {
      return "当前目录已存在同名文件夹";
    }
    return "";
  };

  const handleCreateFolder = async () => {
    setNewFolderTouched(true);
    const name = newFolderName().trim();
    if (!name || folderNameError()) return;
    try {
      await connectionStore.addFolder(name, newFolderParentId());
      setShowNewFolderDialog(false);
      setNewFolderName("");
      setNewFolderParentId(null);
      setNewFolderTouched(false);
    } catch (e) {
      console.error("Create folder error:", e);
      feedback.error("创建文件夹失败: " + e);
    }
  };

  const handleNewFolder = (parentId?: string) => {
    setNewFolderParentId(parentId ?? null);
    setNewFolderName("");
    setNewFolderTouched(false);
    setShowNewFolderDialog(true);
  };

  const startResize = (e: MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = rightPanelWidth();

    const onMouseMove = (e: MouseEvent) => {
      const delta = startX - e.clientX;
      const appBody = document.querySelector<HTMLElement>(".app-body");
      const sidebar = document.querySelector<HTMLElement>(".sidebar");
      const availableWidth = Math.max(320, (appBody?.clientWidth || window.innerWidth) - (sidebar?.offsetWidth || 0));
      const newWidth = Math.min(availableWidth, Math.max(320, startWidth + delta));
      setRightPanelWidth(newWidth);
    };

    const onMouseUp = () => {
      localStorage.setItem("portnest-right-panel-width", String(rightPanelWidth()));
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  const startSidebarResize = (event: MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth();
    const collapseWidth = 50;
    let collapsed = false;
    const finish = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    const onMouseMove = (moveEvent: MouseEvent) => {
      if (collapsed) return;
      const nextWidth = Math.min(480, startWidth + moveEvent.clientX - startX);
      if (nextWidth <= collapseWidth) {
        collapsed = true;
        setSidebarWidth(startWidth);
        finish();
        uiStore.setAssetTreeVisible(false);
        return;
      }
      setSidebarWidth(nextWidth);
    };
    const onMouseUp = () => {
      if (!collapsed && sidebarWidth() > collapseWidth) {
        localStorage.setItem("portnest-sidebar-width", String(sidebarWidth()));
      }
      finish();
    };
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  return (
    <div class="app-container">
      <div class="app-titlebar">
        <span class="titlebar-title" data-tauri-drag-region><BrandMark size={22} /><span>PortNest</span></span>
        <span class="titlebar-divider" />
        <Show when={activeSession()}>
          <span class="titlebar-crumb" data-tauri-drag-region>
            <ProtocolIcon kind={activeSession()!.connection.protocol} size={16} />
            <b>{activeSession()!.displayName || activeSession()!.connection.name}</b>
            <span class="titlebar-crumb-host">
              {activeSession()!.connection.protocol === "local"
                ? "本机"
                : `${activeSession()!.connection.username}@${activeSession()!.connection.host}:${activeSession()!.connection.port}`}
            </span>
          </span>
        </Show>
        <div class="titlebar-spacer" data-tauri-drag-region />
        <button class="titlebar-search" title="快速切换 Ctrl+K" aria-label="快速切换连接" onClick={() => { setQuickQuery(""); setShowQuickSwitcher(true); }}>
          <Icon name="search" size={13} />
          <span>搜索连接、命令或设置</span>
          <kbd>Ctrl K</kbd>
        </button>
        <div class="titlebar-actions">
          <button class="titlebar-btn" title="设置" aria-label="设置" onClick={() => void openSettingsWindow()}>
            <Icon name="settings" />
          </button>
          <div class="app-menu-container" ref={appMenuRef}>
            <button class="titlebar-btn" title="更多" aria-label="更多操作" aria-expanded={showAppMenu()} onClick={() => setShowAppMenu(!showAppMenu())}>
              <Icon name="more" />
            </button>
            <Show when={showAppMenu()}>
              <div class="app-menu-dropdown">
                <button class="app-menu-item" onClick={() => { setShowAppMenu(false); handleNewConnection(); }}>
                  <span class="app-menu-icon"><Icon name="plus" size={14} /></span>
                  <span class="app-menu-label">新建终端连接</span>
                  <span class="app-menu-shortcut">Ctrl+N</span>
                </button>
                <button class="app-menu-item" onClick={() => { setShowAppMenu(false); setQuickQuery(""); setShowQuickSwitcher(true); }}>
                  <span class="app-menu-icon"><Icon name="search" size={14} /></span>
                  <span class="app-menu-label">快速搜索</span>
                  <span class="app-menu-shortcut">Ctrl+K</span>
                </button>
                <Show when={activeSession()}>
                  <button class="app-menu-item" onClick={() => { handleBack(); setShowAppMenu(false); }}>
                    <span class="app-menu-icon"><Icon name="back" size={14} /></span>
                    <span class="app-menu-label">关闭当前标签</span>
                    <span class="app-menu-shortcut">Ctrl+W</span>
                  </button>
                </Show>
                <div class="app-menu-divider" />
                <button class="app-menu-item" onClick={() => { setShowSessionTransfer(true); setShowAppMenu(false); }}>
                  <span class="app-menu-icon"><Icon name="transfer" size={14} /></span>
                  <span class="app-menu-label">导入 / 导出会话</span>
                </button>
                <button class="app-menu-item" onClick={() => { setShowKeyManager(true); setShowAppMenu(false); }}>
                  <span class="app-menu-icon"><Icon name="key" size={14} /></span>
                  <span class="app-menu-label">密钥管理器</span>
                </button>
                <button class="app-menu-item" onClick={() => { void openSettingsWindow(); setShowAppMenu(false); }}>
                  <span class="app-menu-icon"><Icon name="settings" size={14} /></span>
                  <span class="app-menu-label">设置</span>
                </button>
                <div class="app-menu-divider" />
                <button class="app-menu-item" onClick={() => { setShowAbout(true); setShowAppMenu(false); }}>
                  <span class="app-menu-icon"><Icon name="info" size={14} /></span>
                  <span class="app-menu-label">关于 PortNest</span>
                </button>
                <button class="app-menu-item" onClick={() => { setShowAppMenu(false); requestWindowClose(); }}>
                  <span class="app-menu-icon"><Icon name="close" size={14} /></span>
                  <span class="app-menu-label">关闭窗口</span>
                  <span class="app-menu-shortcut">Alt+F4</span>
                </button>
              </div>
              <div class="app-menu-overlay" aria-hidden="true" onClick={() => setShowAppMenu(false)} />
            </Show>
          </div>
          <div class="titlebar-window-controls">
            <button class="titlebar-btn titlebar-btn-win" onClick={() => withAppWindow(appWindow => appWindow.minimize())} title="最小化" aria-label="最小化窗口">
              <Icon name="minimize" />
            </button>
            <button class="titlebar-btn titlebar-btn-win" onClick={() => void toggleWindowMaximize()} title={isWindowMaximized() ? "还原窗口" : "最大化"} aria-label={isWindowMaximized() ? "还原窗口" : "最大化窗口"}>
              <Icon name={isWindowMaximized() ? "restore" : "maximize"} />
            </button>
            <button class="titlebar-btn titlebar-btn-win titlebar-btn-close" onClick={requestWindowClose} title="关闭" aria-label="关闭窗口">
              <Icon name="close" />
            </button>
          </div>
        </div>
      </div>
      <div class={`app-body ${showAIAssistant() ? "ai-dock-open" : ""} ${uiStore.filesStacked() && showRightPanel() && !uiStore.filesCollapsed() && !showAIAssistant() ? "files-layout-stacked" : ""}`}>
        <Sidebar
          width={sidebarWidth()}
          selectedId={activeSession()?.connection.id}
          onConnect={handleConnect}
          onEdit={handleEdit}
          onDelete={handleDelete}
        onOpenSettings={() => void openSettingsWindow()}
        onOpenAI={() => { if (showAIAssistant()) setShowAIAssistant(false); else openAIAssistant("general"); }}
        aiOpen={showAIAssistant()}
        onCloseAI={() => setShowAIAssistant(false)}
        onOpenTransfer={() => setShowSessionTransfer(true)}
        onNewConnection={handleNewConnection}
        onNewApiRequest={handleNewApiRequest}
        onOpenApiRequest={handleOpenApiRequest}
        onNewFolder={handleNewFolder}
        onCopyConnection={handleCopyConnection}
        onOpenLocalTerminal={openQuickLocalTerminal}
        onOpenTunnels={(connection) => { setTunnelConnection(connection); setShowTunnels(true); }}
      />
      <div class="sidebar-splitter" hidden={!uiStore.assetTreeVisible()} onMouseDown={startSidebarResize} />

      <Show when={sessions().length === 0 && apiTabs().length === 0}>
        <main class="main-content">
          <AssetList
            onConnect={handleConnect}
            onEdit={handleEdit}
            onCopy={handleCopyConnection}
            onDelete={handleDelete}
            onDeleteMany={handleDeleteMany}
            onNewConnection={handleNewConnection}
            onNewFolder={handleNewFolder}
            onOpenTransfer={() => setShowSessionTransfer(true)}
            onOpenApiRequest={handleOpenApiRequest}
          />
        </main>
      </Show>

      <Show when={sessions().length > 0 || apiTabs().length > 0}>
        <main class="main-content with-tabs">
          <div class={`session-header ${tabSettings().multiRowTabs ? "multi-row" : ""}`}>
            <div
              class={`session-tabs ${tabSettings().multiRowTabs ? "multi-row" : ""} ${tabSettings().autoShrinkTabs ? "auto-shrink" : ""}`}
              role="tablist"
              aria-label="会话标签"
            >
              <button
                class={`session-list-tab ${assetListActive() && !apiActive() ? "active" : ""}`}
                role="tab"
                aria-selected={assetListActive() && !apiActive()}
                title="资产列表"
                aria-label="资产列表"
                onClick={() => {
                  setAssetListActive(true);
                  apiStore.setActiveTabId(null);
                }}
              >
                <Icon name="home" size={15} />
              </button>
              <For each={sessions()}>
                {(session) => {
                  const isActive = () => activeSessionId() === session.id;
                  return (
                    <div
                      class={`session-tab ${isActive() ? "active" : ""} ${tabSettings().tabActivityFlash && !isActive() && tabActivity()[session.id] ? "has-activity" : ""}`}
                      data-kind={session.connection.protocol}
                      role="tab"
                      tabIndex={0}
                      aria-selected={isActive()}
                      onClick={() => handleSwitchSession(session.id)}
                      onKeyDown={event => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          handleSwitchSession(session.id);
                        }
                      }}
                      onAuxClick={event => {
                        if (event.button !== 1 || !tabSettings().middleClickCloseTab) return;
                        event.preventDefault();
                        void handleCloseSession(session.id);
                      }}
                      onContextMenu={(e) => handleTabContextMenu(e, session.id)}
                    >
                      <Show when={session.pinned}>
                        <span class="session-tab-pin" title="已固定"><Icon name="pin" size={13} /></span>
                      </Show>
                      <span class="session-tab-terminal-icon"><ProtocolIcon kind={session.connection.protocol} size={15} /></span>
                      <span class={`session-tab-status status-${session.status}`} title={session.status} />
                      <span class="session-tab-name">{session.displayName || session.connection.name}</span>
                      <Show when={runningTunnelCount(session.connection.id) > 0}>
                        <span class="session-tab-tunnel" title={`${runningTunnelCount(session.connection.id)} 条隧道运行中`}>⇄{runningTunnelCount(session.connection.id)}</span>
                      </Show>
                      <Show when={(tabPosition().get(session.id)?.index ?? 0) > 1}>
                        <span class="session-tab-badge">{tabPosition().get(session.id)?.index}</span>
                      </Show>
                      <button
                        class="session-tab-close"
                        title={`关闭 ${session.displayName || session.connection.name}`}
                        aria-label={`关闭 ${session.displayName || session.connection.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCloseSession(session.id);
                        }}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </div>
                  );
                }}
              </For>
              {/* 接口请求标签：与 SSH / 数据库标签同一条轨道、同一套关闭与右键语义 */}
              <For each={apiTabs()}>
                {(tab) => (
                  <div
                    class={`session-tab api-tab ${apiStore.activeTabId() === tab.id ? "active" : ""}`}
                    data-kind="api"
                    role="tab"
                    tabIndex={0}
                    aria-selected={apiStore.activeTabId() === tab.id}
                    title={`${tab.method} ${tab.url || "尚未填写地址"}`}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setAssetListActive(false);
                        apiStore.setActiveTabId(tab.id);
                      }
                    }}
                    onAuxClick={event => {
                      if (event.button !== 1 || !tabSettings().middleClickCloseTab) return;
                      event.preventDefault();
                      void closeApiTab(tab.id);
                    }}
                    onClick={() => {
                      setAssetListActive(false);
                      apiStore.setActiveTabId(tab.id);
                    }}
                    onContextMenu={event => {
                      event.preventDefault();
                      event.stopPropagation();
                      setApiTabMenu({ x: event.clientX, y: event.clientY, tabId: tab.id });
                    }}
                  >
                    <span class="session-tab-terminal-icon">
                      <span class={`api-m ${tab.method.toLowerCase()}`} style={{ "min-width": "30px", "font-size": "9px" }}>
                        {tab.method.slice(0, 4)}
                      </span>
                    </span>
                    <span class="session-tab-status status-connected" />
                    <span class="session-tab-name">
                      {tab.name || "未命名请求"}
                      <Show when={tab.dirty}><span class="api-tab-dirty" title="未保存"> •</span></Show>
                    </span>
                    <button
                      class="session-tab-close"
                      title={`关闭 ${tab.name || "未命名请求"}`}
                      aria-label={`关闭 ${tab.name || "未命名请求"}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void closeApiTab(tab.id);
                      }}
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                )}
              </For>
            </div>
            <Show when={!assetListActive() && !apiActive() ? activeSession() : undefined}>{session => (
              <div class="session-actions">
                <Show when={!isDatabaseProtocol(session().connection.protocol)}>
                  <label class="session-encoding" title="终端编码">
                    <select
                      value={session().encodingOverride || session().encoding || "UTF-8"}
                      disabled={!session().shellId}
                      aria-label="终端编码"
                      onChange={event => void handleSetEncoding(session().id, event.currentTarget.value)}
                    >
                      <option>UTF-8</option><option>GBK</option><option>GB2312</option><option>GB18030</option><option>Big5</option><option>Shift-JIS</option><option>EUC-KR</option><option>ISO-8859-1</option><option>Windows-1252</option><option>CP437</option>
                    </select>
                  </label>
                </Show>
                <Show when={session().connection.protocol === "ssh"}>
                  <button class="session-action-btn" title="端口转发" onClick={() => { setTunnelConnection(session().connection); setShowTunnels(true); }}>
                    <Icon name="link" size={13} />
                    <span>隧道</span>
                    <Show when={runningTunnelCount(session().connection.id) > 0}>{runningTunnelCount(session().connection.id)}</Show>
                  </button>
                </Show>
                <Show when={!isDatabaseProtocol(session().connection.protocol)}>
                  <button
                    class="session-action-btn"
                    title="命令广播"
                    disabled={sessions().filter(item => item.status === "connected").length === 0}
                    aria-expanded={showCommandComposer()}
                    onClick={() => setShowCommandComposer(value => !value)}
                  >
                    <Icon name="transfer" size={13} />
                    <span>广播</span>
                  </button>
                </Show>
                <button
                  class="session-action-btn"
                  title={isDatabaseProtocol(session().connection.protocol) ? "AI SQL 助手" : "AI 终端助手"}
                  onClick={() => openAIAssistant(isDatabaseProtocol(session().connection.protocol) ? "sql" : "terminal")}
                >
                  <Icon name="sparkles" size={13} />
                  <span>AI</span>
                </button>
                <button class="session-action-btn" title="重新连接" onClick={() => void handleReconnect(session().id)}>
                  <Icon name="refresh" size={13} />
                  <span>重连</span>
                </button>
              </div>
            )}</Show>
            {/* 接口标签的动作区：保留与 SSH 一致的「右侧工具」位置，只是内容换成环境与保存 */}
            <Show when={!assetListActive() && apiActive()}>
              <div class="session-actions">
                <button
                  class="session-action-btn"
                  title="新建请求"
                  onClick={() => handleNewApiRequest(uiStore.selectedAssetFolderId() ?? undefined)}
                >
                  <Icon name="plus" size={13} />
                  <span>新建请求</span>
                </button>
                <button
                  class="session-action-btn"
                  title={activeApiTab()!.requestId ? "保存到目录（Ctrl+S）" : "保存为新请求"}
                  onClick={() => {
                    const tab = activeApiTab();
                    if (!tab) return;
                    void apiStore.saveTab(tab.id).then(
                      () => feedback.success("请求已保存"),
                      error => feedback.error("保存失败：" + String(error instanceof Error ? error.message : error)),
                    );
                  }}
                >
                  <Icon name="save" size={13} />
                  <span>保存</span>
                </button>
                <button
                  class="session-action-btn"
                  title="历史记录"
                  onClick={() => {
                    void apiStore.loadHistory().then(() => feedback.info("历史已刷新")).catch(
                      error => feedback.error("读取历史失败：" + String(error)),
                    );
                  }}
                >
                  <Icon name="clock" size={13} />
                  <span>历史</span>
                </button>
              </div>
            </Show>
          </div>

          {/* 终端内联隧道条：仅当前 SSH 会话存在运行中/异常隧道时出现 */}
          <Show keyed when={!assetListActive() && !apiActive() ? (activeSession()?.connection.protocol === "ssh" ? activeSession() : undefined) : undefined}>
            {(session) => (
              <TunnelStrip
                connection={session.connection}
                runtimes={tunnelRuntimes()}
                onManage={() => { setTunnelConnection(session.connection); setShowTunnels(true); }}
                onEdit={(connection) => void handleEdit(connection, "tunnel")}
                onChanged={refreshTunnels}
              />
            )}
          </Show>

          <Show when={tabContextMenu()}>
            <div
              class="tab-context-menu"
              ref={element => (tabContextMenuRef = element)}
              style={{ left: tabContextMenu()!.x + "px", top: tabContextMenu()!.y + "px" }}
            >
              <Show when={["ssh", "local"].includes(tabContextMenuTarget()?.connection.protocol ?? "")}>
                <button class="tab-context-menu-item" onClick={() => handleReconnect(tabContextMenu()!.sessionId)}>
                  <Icon name="refresh" size={14} /><span>断开重连</span>
                </button>
                <div class="tab-context-menu-divider" />
              </Show>
              <button class="tab-context-menu-item" onClick={() => handleRename(tabContextMenu()!.sessionId)}>
                <Icon name="edit" size={14} /><span>重命名</span>
              </button>
              <button class="tab-context-menu-item" onClick={() => handleCopyConnectionInfo(tabContextMenu()!.sessionId)}>
                <Icon name="copy" size={14} /><span>复制连接信息</span>
              </button>
              <button class="tab-context-menu-item" onClick={() => handleDuplicateSession(tabContextMenu()!.sessionId)}>
                <Icon name="copy" size={14} /><span>复制标签页</span>
              </button>
              <div class="tab-context-menu-divider" />
              <button class="tab-context-menu-item" onClick={() => handleCloseOthers(tabContextMenu()!.sessionId)}>
                <Icon name="close" size={14} /><span>关闭其他</span>
              </button>
              <button class="tab-context-menu-item" onClick={() => handleCloseRight(tabContextMenu()!.sessionId)}>
                <Icon name="close" size={14} /><span>关闭右侧</span>
              </button>
              <button class="tab-context-menu-item" onClick={() => handleCloseAll()}>
                <Icon name="close" size={14} /><span>关闭全部</span>
              </button>
              <div class="tab-context-menu-divider" />
              <button class="tab-context-menu-item" onClick={() => handleTogglePin(tabContextMenu()!.sessionId)}>
                <Icon name="pin" size={14} /><span>{tabContextMenuTarget()?.pinned ? "取消固定" : "固定标签"}</span>
              </button>
              <div class="tab-context-menu-divider" />
              <button class="tab-context-menu-item" onClick={() => {
                handleCloseSession(tabContextMenu()!.sessionId);
                setTabContextMenu(null);
              }}>
                <Icon name="close" size={14} /><span>关闭标签页</span>
              </button>
            </div>
            <div class="tab-context-menu-overlay" aria-hidden="true" onClick={() => setTabContextMenu(null)} />
          </Show>

           <Show when={assetListActive()}>
            <div class="session-asset-list">
              <AssetList
                onConnect={handleConnect}
                onEdit={handleEdit}
                onCopy={handleCopyConnection}
                onDelete={handleDelete}
                onDeleteMany={handleDeleteMany}
                onNewConnection={handleNewConnection}
                onNewFolder={handleNewFolder}
                onOpenTransfer={() => setShowSessionTransfer(true)}
                onOpenApiRequest={handleOpenApiRequest}
              />
            </div>
          </Show>

          <div
            class="content-body"
            style={{
              position: "relative",
              flex: 1,
              overflow: "hidden",
              display: assetListActive() && !apiActive() ? "none" : "block",
            }}
          >
            <For each={sessions()}>
              {(session) => {
                const sessionActive = createMemo(() => activeSessionId() === session.id);
                const sessionVisible = createMemo(() => sessionActive() && !assetListActive() && !apiActive());
                return (
                  <div
                    class="session-content-wrapper"
                    style={{
                      display: sessionActive() && !apiActive() && !assetListActive() ? "flex" : "none",
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%"
                    }}
                  >
                    {isTerminalSession(session) && (
                      <TerminalView
                        sessionKey={session.id}
                        connection={session.connection}
                        visible={sessionVisible}
                        shellId={session.shellId}
                        onDisconnected={(error) => handleSessionDisconnected(session.id, error)}
                        onEnded={() => handleSessionEnded(session.id)}
                      />
                    )}
                    <Show when={isDatabaseProtocol(session.connection.protocol) && session.status === "connected"}>
                      <DatabaseWorkspace connection={session.connection} visible={sessionVisible()} onCloseConnection={() => void handleCloseSession(session.id)} />
                    </Show>
                    <Show when={(isDatabaseProtocol(session.connection.protocol) ? session.status !== "connected" : !session.shellId || session.status !== "connected")}>
                      <div class={`session-state-overlay state-${session.status}`}>
                        <span class={`session-state-icon status-${session.status}`}>
                          <ColorIcon name={sessionStateColorIcon(session.status)} size={22} class={isBusyStatus(session.status) ? "status-spin" : undefined} />
                        </span>
                        <h3>{session.status === "restored" ? "会话已从上次工作区恢复"
                          : session.status === "connecting" ? (session.connection.protocol === "local" ? "正在打开本地终端" : "正在建立 SSH 连接")
                          : session.status === "reconnecting" ? (session.connection.protocol === "local" ? "正在重新打开本地终端" : "正在重新连接")
                          : session.status === "error" ? (session.connection.protocol === "local" ? "本地终端打开失败" : "SSH 连接失败")
                          : (session.connection.protocol === "local" ? "本地终端已关闭" : session.error ? "SSH 会话已断开" : "SSH 会话已结束")}</h3>
                        <Show when={session.error}><p>{session.error}</p></Show>
                        <div>
                          <button class="primary" disabled={session.status === "connecting" || session.status === "reconnecting"} onClick={() => void handleReconnect(session.id)}>{session.status === "restored" ? "连接" : "重试"}</button>
                          <button onClick={() => void handleEdit(session.connection)}>编辑连接</button>
                          <Show when={session.error}><button onClick={() => void navigator.clipboard.writeText(session.error || "").then(() => feedback.success("错误信息已复制"), error => feedback.error("复制失败：" + error))}>复制错误</button></Show>
                          <button onClick={() => void handleCloseSession(session.id)}>关闭标签</button>
                        </div>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
            {/* 接口工作区：与 SSH / 数据库会话共用同一块内容区，切换标签即切换内容 */}
            <Show keyed when={apiActive() && !assetListActive() ? activeApiTab()!.id : null}>
              {tabId => (
                <div
                  class="session-content-wrapper"
                  style={{ display: "flex", position: "absolute", inset: 0, width: "100%", height: "100%" }}
                >
                  <ApiWorkspace tabId={tabId} />
                </div>
              )}
            </Show>

            {/* 隧道面板挂在终端内容区内：只覆盖终端窗口，不越出到标签栏、右侧面板或状态栏 */}
            <Show when={showTunnels() && (tunnelConnection() || activeSession()?.connection)}>
              <TunnelPanel
                connection={(tunnelConnection() || activeSession()!.connection)!}
                onClose={() => { setShowTunnels(false); setTunnelConnection(null); }}
                onEditConnection={(connection) => {
                  setShowTunnels(false);
                  setTunnelConnection(null);
                  void handleEdit(connection, "tunnel");
                }}
                onChanged={refreshTunnels}
              />
            </Show>
          </div>
           <Show when={showCommandComposer() && !!activeSession() && !isDatabaseProtocol(activeSession()!.connection.protocol)}>
             <div class="command-composer-resizer" aria-hidden="true" onMouseDown={startComposerResize} />
             <CommandBroadcast sessions={sessions()} activeSessionId={activeSessionId()} onClose={() => setShowCommandComposer(false)} height={composerHeight()} />
           </Show>
        </main>
        <Show when={showRightPanel() && !showAIAssistant()}>
          <div class="panel-splitter" onMouseDown={startResize} hidden={uiStore.filesCollapsed()} />
          <RightPanel connection={activeSession()?.connection} sessionId={activeSession()?.id} shellId={activeSession()?.shellId} style={{ width: `${rightPanelWidth()}px` }} />
          <Show when={uiStore.filesCollapsed()}>
            <button
              class="right-panel-expand-tab"
              onClick={() => uiStore.setFilesCollapsed(false)}
              title="展开文件面板"
              aria-label="展开文件面板"
            >
              <span class="right-panel-expand-tab-icon">📂</span>
              <span class="right-panel-expand-tab-arrow">‹</span>
            </button>
          </Show>
        </Show>
        {/* 服务器概览：SSH 会话激活或面板展开时显示；收起时为右缘精简导轨。
            仅在会话健康（connected）时采集；总开关关闭时整个面板不渲染，
            卸载时取消采集并释放会话租约。 */}
        <Show when={(showRightPanel() || (activeSession()?.connection.protocol === "ssh" && !uiStore.overviewCollapsed())) && getOverviewSettings().enabled && !showAIAssistant()}>
          <ServerOverview connection={activeSession()?.connection} sessionConnected={activeSession()?.status === "connected"} />
        </Show>
      </Show>

      <Show when={apiTabMenu()}>
        <AssetContextMenu
          x={apiTabMenu()!.x}
          y={apiTabMenu()!.y}
          title={apiTabs().find(tab => tab.id === apiTabMenu()!.tabId)?.name || "接口标签"}
          items={[
            {
              label: "保存",
              icon: "save",
              shortcut: "Ctrl+S",
              onSelect: () => {
                const tabId = apiTabMenu()!.tabId;
                setApiTabMenu(null);
                void apiStore.saveTab(tabId).then(
                  () => feedback.success("请求已保存"),
                  error => feedback.error("保存失败：" + String(error instanceof Error ? error.message : error)),
                );
              },
            },
            {
              label: "关闭标签页",
              icon: "close",
              shortcut: "Ctrl+W",
              separatorBefore: true,
              onSelect: () => {
                const tabId = apiTabMenu()!.tabId;
                setApiTabMenu(null);
                void closeApiTab(tabId);
              },
            },
            {
              label: "关闭其他接口标签",
              icon: "close",
              onSelect: () => {
                const tabId = apiTabMenu()!.tabId;
                setApiTabMenu(null);
                apiStore.closeTabs(apiTabs().filter(tab => tab.id !== tabId).map(tab => tab.id));
              },
            },
            {
              label: "关闭全部接口标签",
              icon: "close",
              danger: true,
              onSelect: () => {
                setApiTabMenu(null);
                apiStore.closeTabs(apiTabs().map(tab => tab.id));
              },
            },
          ]}
          onClose={() => setApiTabMenu(null)}
        />
      </Show>

      <Show when={showForm()}>
        <ConnectionForm
          connection={editingConnection() || undefined}
          protocols={protocols()}
          onSave={handleSave}
          onSaveApiRequest={handleSaveApiRequest}
          onCancel={handleCancel}
          defaultFolderId={newConnectionDefaultFolderId()}
          defaultProtocol={newConnectionDefaultProtocol()}
          defaultApiCollectionId={newApiCollectionId()}
          initialTab={editInitialTab()}
        />
      </Show>

      <Show when={showSessionTransfer()}>
        <SessionImportExport onClose={() => setShowSessionTransfer(false)} />
      </Show>
      <Show when={showKeyManager()}>
        <SshKeyPicker onClose={() => setShowKeyManager(false)} onSelect={() => setShowKeyManager(false)} />
      </Show>
      <Show when={apiStore.newRequestDialog()}>
        <ApiNewRequestModal />
      </Show>

      <Show when={showNewFolderDialog()}>
        <div class="modal-overlay folder-create-overlay">
          <div
            class="folder-create-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="folder-create-title"
            onClick={event => event.stopPropagation()}
            onKeyDown={event => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setShowNewFolderDialog(false);
                return;
              }
              if (event.key === "Enter" && (event.target as HTMLElement)?.tagName === "INPUT") {
                event.preventDefault();
                void handleCreateFolder();
              }
            }}
          >
            <header class="folder-create-header">
              <span class="folder-create-icon"><ColorIcon name="folder" size={26} /></span>
              <div class="folder-create-heading">
                <h3 id="folder-create-title">{newFolderParentId() ? "新建子文件夹" : "新建文件夹"}</h3>
              </div>
              <button type="button" class="folder-create-close" onClick={() => setShowNewFolderDialog(false)} aria-label="关闭">
                <Icon name="close" size={16} />
              </button>
            </header>

            <div class="folder-create-body">
              <div class="folder-location-card">
                <span class="folder-location-icon"><ColorIcon name="folderOpen" size={17} /></span>
                <div>
                  <small>创建位置</small>
                  <select
                    class="folder-location-select"
                    value={newFolderParentId() ?? ""}
                    onChange={event => {
                      setNewFolderParentId(event.currentTarget.value || null);
                      setNewFolderTouched(false);
                    }}
                  >
                    <option value="">资产列表（根目录）</option>
                    <For each={flattenFolders(connectionStore.state.folders)}>
                      {({ folder }) => <option value={folder.id}>{folderPathLabel(connectionStore.state.folders, folder.id)}</option>}
                    </For>
                  </select>
                </div>
              </div>

              <label class={`folder-name-field ${newFolderTouched() && folderNameError() ? "invalid" : ""}`}>
                <span>文件夹名称</span>
                <div class="folder-name-input">
                  <ColorIcon name="folder" size={16} />
                  <input
                    class="field-flush"
                    autofocus
                    type="text"
                    maxlength={64}
                    placeholder="例如：生产环境"
                    value={newFolderName()}
                    onInput={event => setNewFolderName(event.currentTarget.value)}
                    onBlur={() => setNewFolderTouched(true)}
                  />
                  <Show when={newFolderName()}>
                    <button type="button" class="folder-name-clear" onClick={() => setNewFolderName("")} aria-label="清空名称">
                      <Icon name="close" size={13} />
                    </button>
                  </Show>
                </div>
                <div class="folder-name-meta">
                  <span class="folder-name-message">{newFolderTouched() && folderNameError()}</span>
                  <span class="folder-name-count">{newFolderName().length}/64</span>
                </div>
              </label>
            </div>

            <footer class="folder-create-footer">
              <span class="folder-dialog-hint"><kbd>Enter</kbd> 创建</span>
              <div class="folder-create-actions">
                <button type="button" class="connect-save-button primary" disabled={!!folderNameError()} onClick={() => void handleCreateFolder()}>创建文件夹</button>
              </div>
            </footer>
          </div>
        </div>
      </Show>

      <Show when={showAbout()}>
        <div class="modal-overlay" role="presentation" onClick={() => setShowAbout(false)}>
          <div class="modal-content" role="dialog" aria-modal="true" aria-labelledby="about-dialog-title" onClick={(e) => e.stopPropagation()} style={{ "max-width": "360px" }} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setShowAbout(false); } }}>
            <h2 id="about-dialog-title">PortNest</h2>
            <p style={{ color: "var(--text-muted)", "font-size": "13px", "margin-bottom": "8px" }}>
              版本 {appVersion()}
            </p>
            <div class="form-actions" style={{ "margin-top": "20px" }}>
              <button class="btn-save" onClick={() => setShowAbout(false)}>关闭</button>
            </div>
          </div>
        </div>
      </Show>
      <Show when={showCloseConfirm()}>
        <div class="modal-overlay close-confirm-overlay" role="presentation" onClick={() => setShowCloseConfirm(false)}>
          <div class="close-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="close-confirm-title" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setShowCloseConfirm(false); } }}>
            <h3 id="close-confirm-title" class="close-confirm-title">关闭窗口</h3>
            <div class="close-confirm-footer">
              <label class="close-confirm-remember">
                <input type="checkbox" checked={saveCloseChoice()} onChange={event => setSaveCloseChoice(event.currentTarget.checked)} />
                <span>保存此次选项</span>
              </label>
              <div class="close-confirm-actions">
                <button type="button" class="close-confirm-action close-confirm-cancel" onClick={() => setShowCloseConfirm(false)}>取消</button>
                <button type="button" class="close-confirm-action close-confirm-exit" onClick={() => void confirmWindowClose()}>退出应用</button>
                <button type="button" class="close-confirm-action close-confirm-fold" onClick={() => void foldWindow()}>折叠到托盘</button>
              </div>
            </div>
          </div>
        </div>
      </Show>
      <Show when={showQuickSwitcher()}>
        <div class="quick-switcher-overlay" role="presentation" onClick={() => setShowQuickSwitcher(false)}>
          <div class="quick-switcher" role="dialog" aria-modal="true" aria-label="快速切换" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setShowQuickSwitcher(false); } }}>
            <div class="quick-switcher-search">
              <input ref={quickSearchInput} autofocus value={quickQuery()} placeholder="搜索连接、主机或用户…" onInput={event => setQuickQuery(event.currentTarget.value)} onKeyDown={event => {
                if (event.key === "Enter" && quickConnections()[0]) chooseQuickConnection(quickConnections()[0]);
              }} />
            </div>
            <div class="quick-switcher-results">
              <For each={quickConnections()}>{connection => {
                const opened = () => sessions().find(session => session.connection.id === connection.id);
                return <button onClick={() => chooseQuickConnection(connection)}>
                  <span class={`session-status-dot status-${opened()?.status || "restored"}`} />
                  <span><strong>{connection.name}</strong><small>{connection.protocol === "local" ? "本机终端" : `${connection.username}@${connection.host}:${connection.port}`}</small></span>
                  <em>{opened() ? "切换标签" : "新建会话"}</em>
                </button>;
              }}</For>
              <Show when={quickConnections().length === 0}>
                <div class="quick-switcher-empty">
                  <Icon name="search" size={18} />
                  <p>没有匹配的连接</p>
                  <small>Ctrl+N 新建终端连接</small>
                </div>
              </Show>
            </div>
            <footer><kbd>Enter</kbd> 打开　<kbd>Esc</kbd> 关闭　<kbd>Ctrl K</kbd> 快速切换</footer>
          </div>
        </div>
      </Show>
      <Show when={showAIAssistant()}>
        <AIAssistant connection={activeSession()?.connection} shellId={activeSession()?.shellId} initialMode={aiAssistantMode()} onModeChange={setAiAssistantMode} terminalContext={() => { const session = activeSession(); if (!session) return ""; const transcript = readTerminalTranscript(session.id, 160); const selection = readTerminalSelection(session.id); return [selection ? "当前终端选区:\n" + selection : "", transcript ? "最近终端输出:\n" + transcript : ""].filter(Boolean).join("\n\n"); }} sqlContext={() => { const base = aiContextStore.sqlContext(); const selection = aiContextStore.sqlSelection(); return [base, selection ? "当前 SQL 选区:\n" + selection : ""].filter(Boolean).join("\n\n"); }} onClose={() => setShowAIAssistant(false)} />
      </Show>
      <FeedbackHost />
      <TextContextMenu />
      </div>

      <footer class="app-statusbar">
        {/* 接口标签：状态栏换成「方法 / 环境 / 上次结果」，与终端状态栏同一位置 */}
        <Show when={apiActive()}>
          <span class="app-statusbar-item">
            <span class="status-dot online" />
            {activeApiTab()?.sending ? "发送中" : "接口就绪"}
            <b>{activeApiTab()?.name || "未命名请求"}</b>
          </span>
          <span class="app-statusbar-item mono">
            {activeApiTab() ? `${activeApiTab()!.method} ${activeApiTab()!.url || "尚未填写地址"}` : "HTTPS / REST"}
          </span>
          <span class="app-statusbar-item">
            环境 {apiStore.activeEnvironment()?.name ?? "未选择"} · {Object.keys(apiStore.environmentVariables()).length} 个变量
          </span>
          <Show when={activeApiTab()?.response}>
            <span class="app-statusbar-item mono">
              上次 {activeApiTab()!.response!.status ?? "ERR"} · {activeApiTab()!.response!.duration_ms}ms
            </span>
          </Show>
          <span class="app-statusbar-spacer" />
          <span class="app-statusbar-item">{apiTabs().length} 个接口标签</span>
          <span class="app-statusbar-item mono">v{appVersion()}</span>
        </Show>
        <Show when={!apiActive()}>
        <span class="app-statusbar-item">
          <span class={`status-dot ${activeSession() ? `status-${activeSession()!.status}` : "online"}`} />
          {activeSession() ? sessionStatusLabel(activeSession()!) : "就绪"}
          <Show when={activeSession()}>
            <b>{activeSession()!.displayName || activeSession()!.connection.name}</b>
          </Show>
        </span>
        <Show when={activeSession()}>
          <span class="app-statusbar-item mono">
            {activeSession()!.connection.protocol === "local"
              ? "本机"
              : `${activeSession()!.connection.host}:${activeSession()!.connection.port}`}
          </span>
        </Show>
        <Show when={activeSession() && isDatabaseProtocol(activeSession()!.connection.protocol)}>
          <Show
            when={dbStatusStore.status(activeSession()!.connection.id) === "degraded"}
            fallback={
              <>
                <Show when={dbStatusStore.info(activeSession()!.connection.id)?.server_version}>
                  <span class="app-statusbar-item mono">
                    {dbStatusStore.info(activeSession()!.connection.id)!.server_version}
                  </span>
                </Show>
                <Show when={dbStatusStore.info(activeSession()!.connection.id)?.latency_ms != null}>
                  <span class="app-statusbar-item mono">
                    {dbStatusStore.info(activeSession()!.connection.id)!.latency_ms}ms
                  </span>
                </Show>
              </>
            }
          >
            <button
              type="button"
              class="app-statusbar-item app-statusbar-retry"
              title={dbStatusStore.entry(activeSession()!.connection.id)?.error || "重新建立数据库连接"}
              onClick={() => {
                const session = activeSession();
                if (session) void handleReconnect(session.id);
              }}
            >
              <span class="status-dot status-error" />
              连接已失效 · 重试
            </button>
          </Show>
        </Show>
        <span class="app-statusbar-spacer" />
        <Show when={activeSession() && !isDatabaseProtocol(activeSession()!.connection.protocol)}>
          <span class="app-statusbar-item mono">{activeSession()!.encodingOverride || activeSession()!.encoding || "UTF-8"}</span>
        </Show>
        <Show when={activeSession() && runningTunnelCount(activeSession()!.connection.id) > 0}>
          <span class="app-statusbar-item">隧道 {runningTunnelCount(activeSession()!.connection.id)}</span>
        </Show>
        <span class="app-statusbar-item">{sessions().length} 个标签</span>
        <span class="app-statusbar-item mono">v{appVersion()}</span>
        </Show>
      </footer>
    </div>
  );
};

export default App;
