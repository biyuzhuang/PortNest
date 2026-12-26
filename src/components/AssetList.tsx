import { activateOnKeys } from "../utils/keyboard";
import { Component, For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import {
  connectionStore,
  ConnectionFolder,
  countFolderConnections,
  folderTrail,
  sortAssetsByTreeOrder,
} from "../stores/connectionStore";
import { api, type ConnectionRecord } from "../utils/api";
import { includesApiAssets, matchesAssetFilter, uiStore } from "../stores/uiStore";
import { apiStore } from "../stores/apiStore";
import { feedback } from "../stores/feedbackStore";
import { ProtocolIcon } from "./ProtocolIcon";
import type { ApiRequestRecord } from "../utils/apiClient";
import { Icon } from "./Icon";
import { ColorIcon } from "./ColorIcon";
import { AssetContextMenu, type AssetMenuAction, type AssetMenuHeaderAction } from "./AssetContextMenu";

interface AssetListProps {
  onConnect: (connection: ConnectionRecord) => void;
  onEdit: (connection: ConnectionRecord) => void;
  onCopy: (connection: ConnectionRecord) => void;
  onDelete: (connection: ConnectionRecord) => void;
  onDeleteMany: (connections: ConnectionRecord[]) => void;
  onNewConnection: (folderId?: string, protocol?: string) => void;
  // 传入 parentId 时在该目录下创建子目录；不传时沿用当前列表目录。
  onNewFolder: (parentId?: string) => void;
  onOpenTransfer?: () => void;
  onOpenApiRequest?: (request: ApiRequestRecord) => void;
}

const PING_VISIBILITY_KEY = "portnest-asset-ping-visible";

const getStoredPingVisibility = () => {
  try {
    return localStorage.getItem(PING_VISIBILITY_KEY) !== "false";
  } catch {
    return true;
  }
};

export const AssetList: Component<AssetListProps> = (props) => {
  const [query, setQuery] = createSignal("");
  const folderId = uiStore.selectedAssetFolderId;
  const setFolderId = uiStore.setSelectedAssetFolderId;
  const [selectedIds, setSelectedIds] = createSignal<Set<string>>(new Set());
  const [selectionAnchorId, setSelectionAnchorId] = createSignal<string | null>(null);
  const [showPing, setShowPing] = createSignal(getStoredPingVisibility());
  const [pingStates, setPingStates] = createSignal<Record<string, {
    status: "testing" | "online" | "offline";
    latency?: number;
  }>>({});
  const testedConnections = new Set<string>();
  const [contextMenu, setContextMenu] = createSignal<{ x: number; y: number } | null>(null);
  const [moreMenu, setMoreMenu] = createSignal<{ x: number; y: number } | null>(null);
  const [connectionMenu, setConnectionMenu] = createSignal<{
    x: number;
    y: number;
    connection: ConnectionRecord;
  } | null>(null);
  const [apiMenu, setApiMenu] = createSignal<{
    x: number;
    y: number;
    request: ApiRequestRecord;
  } | null>(null);
  const [folderMenu, setFolderMenu] = createSignal<{
    x: number;
    y: number;
    folder: ConnectionFolder;
  } | null>(null);

  const currentFolder = createMemo(() =>
    connectionStore.state.folders.find(folder => folder.id === folderId())
  );

  // 从接口模块切回终端 / 数据库时，选中的目录可能是接口目录，回到根目录
  createEffect(() => {
    const selected = folderId();
    if (selected && !connectionStore.state.loading && !currentFolder()) setFolderId(null);
  });

  const trail = createMemo(() => folderTrail(connectionStore.state.folders, folderId()));
  let breadcrumbRef: HTMLDivElement | undefined;
  let breadcrumbObserver: ResizeObserver | undefined;

  const pinBreadcrumbToEnd = () => {
    queueMicrotask(() => {
      if (breadcrumbRef) breadcrumbRef.scrollLeft = breadcrumbRef.scrollWidth;
    });
  };

  createEffect(() => {
    folderId();
    pinBreadcrumbToEnd();
    queueMicrotask(() => {
      const element = breadcrumbRef;
      breadcrumbObserver?.disconnect();
      if (!element) return;
      breadcrumbObserver = new ResizeObserver(pinBreadcrumbToEnd);
      breadcrumbObserver.observe(element);
    });
  });

  onCleanup(() => breadcrumbObserver?.disconnect());

  const visibleFolders = createMemo(() => {
    if (query().trim()) return [];
    return sortAssetsByTreeOrder(
      connectionStore.state.folders.filter(folder => folder.parentId === folderId())
    );
  });

  const visibleConnections = createMemo(() => {
    const normalized = query().trim().toLowerCase();
    return sortAssetsByTreeOrder(connectionStore.state.connections.filter(connection => {
      if (!matchesAssetFilter(connection.protocol)) return false;
      if (normalized) {
        return connection.name.toLowerCase().includes(normalized)
          || connection.host.toLowerCase().includes(normalized)
          || (connection.username ?? "").toLowerCase().includes(normalized);
      }
      return (connection.folder_id ?? null) === folderId();
    }));
  });

  const apiRequestFolder = (record: ApiRequestRecord) =>
    record.collection_id && connectionStore.state.folders.some(folder => folder.id === record.collection_id)
      ? record.collection_id
      : null;

  const visibleApiRequests = createMemo(() => {
    if (!includesApiAssets()) return [];
    const keyword = query().trim().toLowerCase();
    const list = [...apiStore.requests()].sort((left, right) =>
      left.sort_order - right.sort_order || left.name.localeCompare(right.name)
    );
    if (keyword) {
      return list.filter(item =>
        item.name.toLowerCase().includes(keyword)
        || item.url.toLowerCase().includes(keyword)
        || item.method.toLowerCase().includes(keyword)
      );
    }
    return list.filter(item => apiRequestFolder(item) === folderId());
  });

  const countApiInFolder = (targetFolderId: string): number => {
    const direct = apiStore.requests().filter(item => apiRequestFolder(item) === targetFolderId).length;
    return connectionStore.state.folders
      .filter(folder => folder.parentId === targetFolderId)
      .reduce((total, folder) => total + countApiInFolder(folder.id), direct);
  };

  const folderConnectionCount = (targetFolderId: string) =>
    countFolderConnections(
      targetFolderId,
      connectionStore.state.connections,
      connectionStore.state.folders,
      connection => matchesAssetFilter(connection.protocol),
    ) + (includesApiAssets() ? countApiInFolder(targetFolderId) : 0);

  const filterTitle = createMemo(() => ({
    all: "资产列表",
    terminal: "终端资产",
    database: "数据库资产",
    api: "接口请求",
  })[uiStore.assetFilter()]);

  createEffect(() => {
    uiStore.assetFilter();
    folderId();
    setSelectedIds(new Set<string>());
    setSelectionAnchorId(null);
  });

  const selectedConnections = createMemo(() => {
    const ids = selectedIds();
    return visibleConnections().filter(connection => ids.has(connection.id));
  });

  const selectedApiCount = createMemo(() => {
    const ids = selectedIds();
    return visibleApiRequests().filter(item => ids.has(item.id)).length;
  });

  const selectAsset = (event: MouseEvent, id: string, entries: Array<{ id: string }>) => {
    if (event.shiftKey && selectionAnchorId()) {
      const anchorIndex = entries.findIndex(item => item.id === selectionAnchorId());
      const currentIndex = entries.findIndex(item => item.id === id);
      if (anchorIndex >= 0 && currentIndex >= 0) {
        const next = event.ctrlKey || event.metaKey ? new Set(selectedIds()) : new Set<string>();
        const start = Math.min(anchorIndex, currentIndex);
        const end = Math.max(anchorIndex, currentIndex);
        for (let index = start; index <= end; index += 1) next.add(entries[index].id);
        setSelectedIds(next);
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) {
      const next = new Set(selectedIds());
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSelectedIds(next);
    } else {
      setSelectedIds(new Set([id]));
    }
    setSelectionAnchorId(id);
  };

  const selectConnection = (event: MouseEvent, connection: ConnectionRecord) =>
    selectAsset(event, connection.id, visibleConnections());

  const testConnectionLatency = async (connection: ConnectionRecord, force = false) => {
    if (connection.protocol === "local") return;
    if (!force && testedConnections.has(connection.id)) return;
    testedConnections.add(connection.id);
    setPingStates(previous => ({
      ...previous,
      [connection.id]: { status: "testing" },
    }));
    try {
      const result = await api.pingHost(connection.host, connection.port);
      setPingStates(previous => ({
        ...previous,
        [connection.id]: result.reachable
          ? { status: "online", latency: result.latency_ms ?? 0 }
          : { status: "offline" },
      }));
    } catch {
      setPingStates(previous => ({
        ...previous,
        [connection.id]: { status: "offline" },
      }));
    }
  };

  const refreshVisibleLatencies = () => {
    for (const connection of visibleConnections()) {
      void testConnectionLatency(connection, true);
    }
  };

  const togglePingVisibility = () => {
    const next = !showPing();
    setShowPing(next);
    try {
      localStorage.setItem(PING_VISIBILITY_KEY, String(next));
    } catch {
      // WebView 隐私模式下存储可能不可用，保持当前会话状态即可。
    }
  };

  createEffect(() => {
    for (const connection of visibleConnections()) {
      void testConnectionLatency(connection);
    }
  });

  const renderLatency = (connection: ConnectionRecord) => {
    if (connection.protocol === "local") {
      return <span class="asset-muted">本机</span>;
    }
    if (!showPing()) return <span class="asset-muted">已隐藏</span>;
    const state = pingStates()[connection.id];
    if (!state || state.status === "testing") {
      return <span class="asset-latency testing">测试中…</span>;
    }
    if (state.status === "offline") {
      return <span class="asset-latency offline">Timeout</span>;
    }
    return <span class="asset-latency online">{state.latency}ms</span>;
  };

  const formatTime = (timestamp?: number) => {
    if (!timestamp) return "—";
    return new Date(timestamp * 1000).toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).replace(/\//g, "-");
  };

  const renameConnection = async (connection: ConnectionRecord) => {
    const name = await feedback.prompt("请输入新的连接名称", connection.name, "重命名连接");
    if (!name?.trim() || name.trim() === connection.name) return;
    try {
      const config = await api.getConnectionConfig(connection.id);
      await connectionStore.saveConnection({ ...config, name: name.trim() });
    } catch (error) {
      feedback.error("重命名连接失败：" + error);
    }
  };

  // 不传目标时沿用当前列表目录；文件夹右键菜单传入该文件夹 id，新建的资产
  // 直接落在被右键的目录里（与左侧资产树的右键行为一致）。
  const terminalConnectionActions = (targetFolderId?: string): AssetMenuAction[] => [
    { label: "SSH 连接", icon: "terminal", onSelect: () => props.onNewConnection(targetFolderId ?? folderId() ?? undefined, "ssh") },
    { label: "本地终端", icon: "terminal", onSelect: () => props.onNewConnection(targetFolderId ?? folderId() ?? undefined, "local") },
  ];

  const databaseConnectionActions = (targetFolderId?: string): AssetMenuAction[] => [
    { label: "MySQL", icon: "database", onSelect: () => props.onNewConnection(targetFolderId ?? folderId() ?? undefined, "mysql") },
    { label: "PostgreSQL", icon: "database", onSelect: () => props.onNewConnection(targetFolderId ?? folderId() ?? undefined, "postgresql") },
    { label: "瀚高数据库", icon: "database", onSelect: () => props.onNewConnection(targetFolderId ?? folderId() ?? undefined, "highgo") },
  ];

  const moreActions = (): AssetMenuAction[] => [
    { label: "通过文本批量导入 SSH", icon: "terminal", disabled: true },
    { label: "ssh-copy-id", icon: "key", disabled: true },
    { label: "批量创建 Docker 连接", icon: "docker", disabled: true, separatorBefore: true },
    { label: "Ping", icon: "refresh", onSelect: refreshVisibleLatencies },
    { label: "导入", icon: "import", onSelect: () => props.onOpenTransfer?.(), separatorBefore: true },
    { label: "导出", icon: "export", onSelect: () => props.onOpenTransfer?.() },
  ];

  const copyConnectionText = (connection: ConnectionRecord) => {
    const text = connection.protocol === "local"
      ? `${connection.name}（本地终端）`
      : `${connection.username || ""}@${connection.host}:${connection.port}`;
    void navigator.clipboard.writeText(text);
  };

  const connectionHeaderActions = (connection: ConnectionRecord): AssetMenuHeaderAction[] => [
    { label: "复制连接信息", icon: "copy", onSelect: () => copyConnectionText(connection) },
    { label: "剪切", icon: "scissors", disabled: true },
    { label: "创建副本", icon: "copyPlus", onSelect: () => props.onCopy(connection) },
  ];

  const openApiMenu = (event: MouseEvent, request: ApiRequestRecord) => {
    event.preventDefault();
    event.stopPropagation();
    if (!selectedIds().has(request.id)) setSelectedIds(new Set([request.id]));
    setConnectionMenu(null);
    setContextMenu(null);
    setFolderMenu(null);
    setApiMenu({ x: event.clientX, y: event.clientY, request });
  };

  const renameApiRequest = async (request: ApiRequestRecord) => {
    const name = await feedback.prompt("请输入新的请求名称", request.name, "重命名请求");
    if (!name?.trim() || name.trim() === request.name) return;
    try {
      await apiStore.renameRequest(request.id, name.trim());
    } catch (error) {
      feedback.error("重命名失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const removeApiRequest = async (request: ApiRequestRecord) => {
    if (!await feedback.confirm(`删除请求「${request.name}」？历史记录会保留。`, "删除请求")) return;
    try {
      await apiStore.deleteRequest(request.id);
      feedback.success("请求已删除");
    } catch (error) {
      feedback.error("删除失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  // 与连接行使用同一套菜单结构，保证右键体验一致
  const apiMenuItems = (request: ApiRequestRecord): AssetMenuAction[] => {
    const folder = apiRequestFolder(request);
    return [
      { label: "打开", icon: "play", onSelect: () => props.onOpenApiRequest?.(request) },
      { label: "刷新", icon: "refresh", onSelect: () => { void connectionStore.loadConnections(); void apiStore.load(true); } },
      { label: "新标签页打开", icon: "plus", onSelect: () => props.onOpenApiRequest?.(request) },
      { label: "新窗口打开", icon: "copyPlus", disabled: true },
      { label: "同屏打开", icon: "view", disabled: true },
      { label: "新建目录", icon: "folder", separatorBefore: true, onSelect: () => props.onNewFolder() },
      { label: "新建终端连接", icon: "terminal", children: terminalConnectionActions() },
      { label: "新建数据库连接", icon: "database", children: databaseConnectionActions() },
      { label: "新建接口请求", icon: "globe", separatorBefore: true, onSelect: () => props.onNewConnection(folder ?? undefined, "api") },
      {
        label: "克隆",
        icon: "copyPlus",
        onSelect: () => void apiStore.duplicateRequest(request).then(
          () => feedback.success("已复制一份"),
          error => feedback.error("复制失败：" + String(error instanceof Error ? error.message : error)),
        ),
      },
      { label: "编辑", icon: "edit", onSelect: () => props.onOpenApiRequest?.(request) },
      { label: "删除", icon: "trash", danger: true, onSelect: () => void removeApiRequest(request) },
      { label: "重命名", icon: "edit", onSelect: () => void renameApiRequest(request) },
      { label: "更多", icon: "chevronDown", children: moreActions() },
    ];
  };

  const openContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    setConnectionMenu(null);
    setApiMenu(null);
    setFolderMenu(null);
    setMoreMenu(null);
    // 直接传光标坐标，落点由 AssetContextMenu 按真实尺寸翻转/限高
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const openConnectionMenu = (event: MouseEvent, connection: ConnectionRecord) => {
    event.preventDefault();
    event.stopPropagation();
    if (!selectedIds().has(connection.id)) {
      setSelectedIds(new Set([connection.id]));
      setSelectionAnchorId(connection.id);
    }
    setContextMenu(null);
    setApiMenu(null);
    setFolderMenu(null);
    setMoreMenu(null);
    setConnectionMenu({
      x: event.clientX,
      y: event.clientY,
      connection,
    });
  };

  // 表格里的文件夹行此前没有绑定右键事件，事件冒泡到 asset-workspace 后打开
  // 的是「空白区菜单」，其中删除/重命名恒为 disabled。这里补齐文件夹自身的
  // 右键菜单，动作与左侧资产树 Sidebar.folderMenuItems 保持同一套 store 调用。
  const deleteFolder = async (folder: ConnectionFolder) => {
    if (!await feedback.confirm("确定要删除此目录吗？目录内的连接和接口请求会移动到上级目录。", "删除目录")) return;
    try {
      await connectionStore.deleteFolder(folder.id);
      await apiStore.load(true).catch(() => undefined);
    } catch (error) {
      feedback.error("删除目录失败：" + error);
    }
  };

  const renameFolder = async (folder: ConnectionFolder) => {
    const nextName = await feedback.prompt("请输入新的文件夹名称", folder.name, "重命名文件夹");
    if (!nextName?.trim() || nextName.trim() === folder.name) return;
    try {
      await connectionStore.renameFolder(folder.id, nextName.trim());
    } catch (error) {
      feedback.error("重命名目录失败：" + error);
    }
  };

  const folderMenuItems = (folder: ConnectionFolder): AssetMenuAction[] => [
    { label: "打开", icon: "folder", onSelect: () => { setFolderId(folder.id); setSelectedIds(new Set<string>()); setSelectionAnchorId(null); } },
    { label: "新建目录", icon: "folder", separatorBefore: true, onSelect: () => props.onNewFolder(folder.id) },
    { label: "新建终端连接", icon: "terminal", children: terminalConnectionActions(folder.id) },
    { label: "新建数据库连接", icon: "database", children: databaseConnectionActions(folder.id) },
    { label: "新建接口请求", icon: "globe", separatorBefore: true, onSelect: () => props.onNewConnection(folder.id, "api") },
    { label: "重命名", icon: "edit", separatorBefore: true, onSelect: () => void renameFolder(folder) },
    { label: "删除", icon: "trash", danger: true, onSelect: () => void deleteFolder(folder) },
    { label: "刷新", icon: "refresh", separatorBefore: true, onSelect: () => void connectionStore.loadConnections() },
    { label: "更多", icon: "chevronDown", children: moreActions() },
  ];

  const openFolderMenu = (event: MouseEvent, folder: ConnectionFolder) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu(null);
    setConnectionMenu(null);
    setApiMenu(null);
    setMoreMenu(null);
    setFolderMenu({ x: event.clientX, y: event.clientY, folder });
  };

  const openMoreMenu = (event: MouseEvent) => {
    event.stopPropagation();
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    setConnectionMenu(null);
    setContextMenu(null);
    setFolderMenu(null);
    setMoreMenu({ x: rect.left, y: rect.bottom + 4 });
  };

  const refreshAssets = () => {
    void connectionStore.loadConnections();
    refreshVisibleLatencies();
  };

  const closeMenus = () => {
    setContextMenu(null);
    setConnectionMenu(null);
    setApiMenu(null);
    setFolderMenu(null);
    setMoreMenu(null);
  };

  const clearSelectionFromBlankArea = (event: MouseEvent) => {
    if (event.target !== event.currentTarget) return;
    setSelectedIds(new Set<string>());
    setSelectionAnchorId(null);
  };

  return (
    <section class="asset-workspace" onContextMenu={openContextMenu} onClick={closeMenus}>
      <div class="asset-toolbar">
        <div class="asset-toolbar-row">
          <div class="asset-toolbar-title">
            <span class="asset-list-icon"><Icon name="list" size={16} /></span>
            <Show when={currentFolder()} fallback={<span class="asset-toolbar-heading">{filterTitle()}</span>}>
              <div class="asset-breadcrumb" ref={breadcrumbRef} title={trail().map(node => node.name).join(" / ")}>
                <button class="asset-breadcrumb-link" onClick={() => setFolderId(null)}>资产列表</button>
                <For each={trail()}>
                  {(node, index) => (
                    <>
                      <span class="asset-breadcrumb-separator">/</span>
                      <Show
                        when={index() < trail().length - 1}
                        fallback={<span class="asset-toolbar-heading" title={node.name}>{node.name}</span>}
                      >
                        <button class="asset-breadcrumb-link" onClick={() => setFolderId(node.id)}>{node.name}</button>
                      </Show>
                    </>
                  )}
                </For>
              </div>
            </Show>
          </div>
          <span class="asset-toolbar-meta">{visibleFolders().length} 个目录 · {visibleConnections().length + visibleApiRequests().length} 个资产</span>
          <div class="asset-selection" classList={{ "is-empty": selectedConnections().length === 0 && !selectedApiCount() }}>已选择 <strong>{selectedConnections().length + selectedApiCount()}</strong> 个资产</div>
          <label class="asset-search">
            <Icon name="search" size={15} />
            <input
              class="field-flush"
              value={query()}
              onInput={event => setQuery(event.currentTarget.value)}
              placeholder="名称, 地址, 方法"
            />
          </label>
          <div class="asset-toolbar-actions">
            <button class="asset-icon-button" title="回到资产列表根目录" aria-label="回到资产列表根目录" onClick={() => { setFolderId(null); setQuery(""); }}>
              <Icon name="home" size={16} />
            </button>
            <button class="asset-icon-button" title="刷新连接列表" aria-label="刷新连接列表" onClick={refreshAssets}>
              <Icon name="refresh" size={16} />
            </button>
            <button class="asset-icon-button asset-ping-toggle" title="测试当前列表延迟" aria-label="测试当前列表延迟" onClick={refreshVisibleLatencies}>
              <Icon name="activity" size={16} />
            </button>
            <button class="asset-icon-button asset-primary" title="新建终端连接" aria-label="新建终端连接" onClick={() => props.onNewConnection(folderId() ?? undefined)}>
              <Icon name="plus" size={16} />
            </button>
            <button class="asset-icon-button asset-folder-add" title="新建文件夹" aria-label="新建文件夹" onClick={() => props.onNewFolder()}>
              <Icon name="folder" size={16} />
              <i>+</i>
            </button>
            <button
              class={`asset-icon-button asset-ping-visibility ${showPing() ? "active" : ""}`}
              title={showPing() ? "隐藏 Ping 延迟" : "显示 Ping 延迟"}
              aria-label={showPing() ? "隐藏 Ping 延迟" : "显示 Ping 延迟"}
              onClick={togglePingVisibility}
            >
              <Icon name={showPing() ? "eye" : "eyeOff"} size={16} />
            </button>
            <button class="asset-icon-button" title="更多操作" aria-label="更多操作" onClick={openMoreMenu}>
              <Icon name="chevronDown" size={16} />
            </button>
          </div>
        </div>
      </div>

      <div class="asset-table" role="presentation" onClick={clearSelectionFromBlankArea}>
        <div class="asset-row asset-table-head">
          <div>名称 <span class="asset-sort-indicator"><Icon name="chevronUp" size={11} /></span></div>
          <div>{uiStore.assetFilter() === "api" ? "—" : "延迟"}</div>
          <div>{uiStore.assetFilter() === "api" ? "地址" : "Host"}</div>
          <div>{uiStore.assetFilter() === "api" ? "方法" : "User"}</div>
          <div>创建时间</div>
          <div>{uiStore.assetFilter() === "api" ? "更新时间" : "最近连接"}</div>
        </div>

        <Show when={currentFolder() && !query().trim()}>
          <div
            class="asset-row asset-folder-row asset-parent-row"
            title="返回上级目录"
            onDblClick={() => {
              setFolderId(currentFolder()?.parentId ?? null);
              setSelectedIds(new Set<string>());
              setSelectionAnchorId(null);
            }}
          >
            <div class="asset-name-cell"><span class="asset-folder-icon"><ColorIcon name="folder" size={16} /></span>..</div>
            <div>—</div><div>—</div><div>—</div><div>—</div>
            <div>—</div>
          </div>
        </Show>

        <For each={visibleFolders()}>
          {(folder) => (
            <div
              class="asset-row asset-folder-row"
              title={folder.name}
              onContextMenu={(event) => openFolderMenu(event, folder)}
              onDblClick={() => {
                setFolderId(folder.id);
                setSelectedIds(new Set<string>());
                setSelectionAnchorId(null);
              }}
            >
              <div class="asset-name-cell"><span class="asset-folder-icon"><ColorIcon name="folder" size={16} /></span>{folder.name}</div>
              <div>—</div><div>—</div><div>—</div><div>—</div>
              <div>
                {folderConnectionCount(folder.id)} 个资产
              </div>
            </div>
          )}
        </For>

        <For each={visibleConnections()}>
          {(connection) => (
            <div
              class={`asset-row asset-connection-row ${selectedIds().has(connection.id) ? "selected" : ""}`}
              role="button"
              tabIndex={0}
              aria-pressed={selectedIds().has(connection.id)}
              onKeyDown={activateOnKeys}
              classList={{ "has-color": Boolean(connection.color) }}
              style={connection.color ? { "--connection-color": connection.color } : undefined}
              onClick={(event) => selectConnection(event, connection)}
              onDblClick={() => props.onConnect(connection)}
              onContextMenu={(event) => openConnectionMenu(event, connection)}
            >
              <div class="asset-name-cell"><span class={`asset-terminal-icon protocol-${connection.protocol}`}><ProtocolIcon kind={connection.protocol} size={18} /></span>{connection.name}</div>
              <div>{renderLatency(connection)}</div>
              <div class="asset-mono asset-host-cell"><Icon name="copy" size={11} /><span>{connection.protocol === "local" ? "本机" : `${connection.host}:${connection.port}`}</span></div>
              <div class="asset-mono">{connection.protocol === "local" ? "—" : (connection.username || "—")}</div>
              <div class="asset-time-cell">{formatTime(connection.created_at)}</div>
              <div class="asset-time-cell">{formatTime(connection.last_connected_at)}</div>
            </div>
          )}
        </For>

        <For each={visibleApiRequests()}>
          {(request) => (
            <div
              class={`asset-row asset-connection-row ${selectedIds().has(request.id) ? "selected" : ""}`}
              role="button"
              tabIndex={0}
              aria-pressed={selectedIds().has(request.id)}
              onKeyDown={activateOnKeys}
              onClick={(event) => selectAsset(event, request.id, visibleApiRequests())}
              onDblClick={() => props.onOpenApiRequest?.(request)}
              onContextMenu={(event) => openApiMenu(event, request)}
            >
              <div class="asset-name-cell"><span class="asset-terminal-icon protocol-api"><ProtocolIcon kind="api" size={18} /></span>{request.name}</div>
              <div class="asset-muted">—</div>
              <div class="asset-mono asset-host-cell" title={request.url}><Icon name="copy" size={11} /><span>{request.url || "—"}</span></div>
              <div class="asset-mono">{request.method}</div>
              <div class="asset-time-cell">{formatTime(request.created_at)}</div>
              <div class="asset-time-cell">{formatTime(request.updated_at)}</div>
            </div>
          )}
        </For>

        <Show when={visibleFolders().length === 0 && visibleConnections().length === 0 && visibleApiRequests().length === 0}>
          <div class="asset-empty">
            <span><ProtocolIcon kind={uiStore.assetFilter() === "database" ? "database" : uiStore.assetFilter() === "api" ? "api" : "terminal"} size={16} /></span>
            <strong>{query() ? "没有匹配的资产" : "暂无资产"}</strong>
            <button onClick={() => uiStore.assetFilter() === "api" ? props.onNewConnection(folderId() ?? undefined, "api") : props.onNewConnection(folderId() ?? undefined)}>{uiStore.assetFilter() === "api" ? "新建接口请求" : "新建终端连接"}</button>
          </div>
        </Show>
      </div>

      <Show when={contextMenu()}>
        <AssetContextMenu
          x={contextMenu()!.x}
          y={contextMenu()!.y}
          items={[
            { label: "新建目录", icon: "folder", onSelect: () => props.onNewFolder() },
            { label: "新建终端连接", icon: "terminal", children: terminalConnectionActions() },
            { label: "新建数据库连接", icon: "database", children: databaseConnectionActions() },
            { label: "新建接口请求", icon: "globe", separatorBefore: true, onSelect: () => props.onNewConnection(folderId() ?? undefined, "api") },
            { label: "删除", icon: "trash", disabled: true, separatorBefore: true },
            { label: "重命名", icon: "edit", disabled: true },
            { label: "复制", icon: "copy", disabled: true },
            { label: "剪切", icon: "scissors", disabled: true },
            { label: "粘贴", icon: "copyPlus", disabled: true },
            { label: "刷新", icon: "refresh", separatorBefore: true, onSelect: () => { void connectionStore.loadConnections(); refreshVisibleLatencies(); } },
            { label: "更多", icon: "chevronDown", children: moreActions() },
          ]}
          onClose={() => setContextMenu(null)}
        />
      </Show>

      <Show when={folderMenu()}>
        <AssetContextMenu
          x={folderMenu()!.x}
          y={folderMenu()!.y}
          title={folderMenu()!.folder.name}
          items={folderMenuItems(folderMenu()!.folder)}
          onClose={closeMenus}
        />
      </Show>

      <Show when={apiMenu()}>
        {state => (
          <AssetContextMenu
            x={state().x}
            y={state().y}
            headerActions={[
              {
                label: "复制请求地址",
                icon: "copy",
                onSelect: () => void navigator.clipboard.writeText(`${state().request.method} ${state().request.url}`),
              },
              { label: "剪切", icon: "scissors", disabled: true },
              {
                label: "创建副本",
                icon: "copyPlus",
                onSelect: () => void apiStore.duplicateRequest(state().request).then(
                  () => feedback.success("已复制一份"),
                  error => feedback.error("复制失败：" + String(error instanceof Error ? error.message : error)),
                ),
              },
            ]}
            items={apiMenuItems(state().request)}
            onClose={closeMenus}
          />
        )}
      </Show>

      <Show when={moreMenu()}>
        <AssetContextMenu
          x={moreMenu()!.x}
          y={moreMenu()!.y}
          items={moreActions()}
          onClose={() => setMoreMenu(null)}
        />
      </Show>

      <Show when={connectionMenu()}>
        <Show
          when={selectedConnections().length > 1}
          fallback={
            <AssetContextMenu
              x={connectionMenu()!.x}
              y={connectionMenu()!.y}
              headerActions={connectionHeaderActions(connectionMenu()!.connection)}
              items={[
                { label: "打开", icon: "play", onSelect: () => props.onConnect(connectionMenu()!.connection) },
                { label: "刷新", icon: "refresh", onSelect: () => { void connectionStore.loadConnections(); void testConnectionLatency(connectionMenu()!.connection, true); } },
                { label: "新标签页打开", icon: "plus", onSelect: () => props.onConnect(connectionMenu()!.connection) },
                { label: "新窗口打开", icon: "copyPlus", disabled: true },
                { label: "同屏打开", icon: "view", disabled: true },
                { label: "新建目录", icon: "folder", separatorBefore: true, onSelect: () => props.onNewFolder() },
                { label: "新建终端连接", icon: "terminal", children: terminalConnectionActions() },
                { label: "新建数据库连接", icon: "database", children: databaseConnectionActions() },
                { label: "新建接口请求", icon: "globe", separatorBefore: true, onSelect: () => props.onNewConnection(connectionMenu()!.connection.folder_id, "api") },
                { label: "克隆", icon: "copyPlus", onSelect: () => props.onCopy(connectionMenu()!.connection) },
                { label: "编辑", icon: "edit", onSelect: () => props.onEdit(connectionMenu()!.connection) },
                { label: "删除", icon: "trash", danger: true, onSelect: () => props.onDelete(connectionMenu()!.connection) },
                { label: "重命名", icon: "edit", onSelect: () => void renameConnection(connectionMenu()!.connection) },
                { label: "更多", icon: "chevronDown", children: moreActions() },
              ]}
              onClose={closeMenus}
            />
          }
        >
          <AssetContextMenu
            x={connectionMenu()!.x}
            y={connectionMenu()!.y}
            headerActions={[
              { label: "复制", icon: "copy", disabled: true },
              { label: "剪切", icon: "scissors", disabled: true },
              { label: "删除", icon: "trash", onSelect: () => props.onDeleteMany(selectedConnections()) },
            ]}
            items={[
              { label: `删除所选连接（${selectedConnections().length}）`, icon: "trash", danger: true, onSelect: () => props.onDeleteMany(selectedConnections()) },
              { label: "复制所选连接", icon: "copyPlus", disabled: true },
              { label: "剪切所选连接", icon: "scissors", disabled: true },
              { label: "导出所选连接", icon: "export", onSelect: () => props.onOpenTransfer?.(), separatorBefore: true },
            ]}
            onClose={closeMenus}
          />
        </Show>
      </Show>
    </section>
  );
};
