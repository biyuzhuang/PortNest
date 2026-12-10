import { Component, createSignal, For, Show, createMemo, onMount, onCleanup } from "solid-js";
import {
  connectionStore,
  ConnectionFolder,
  ConnectionRecord,
  countFolderConnections,
  sortAssetsByTreeOrder,
} from "../stores/connectionStore";
import { includesApiAssets, matchesAssetFilter, uiStore, type AssetFilter } from "../stores/uiStore";
import { feedback } from "../stores/feedbackStore";
import { apiStore } from "../stores/apiStore";
import { ProtocolIcon } from "./ProtocolIcon";
import { ColorIcon } from "./ColorIcon";
import { Icon } from "./Icon";
import { AssetContextMenu, type AssetMenuAction, type AssetMenuHeaderAction } from "./AssetContextMenu";
import { api } from "../utils/api";
import type { ApiRequestRecord } from "../utils/apiClient";

interface SidebarProps {
  width?: number;
  onConnect: (conn: ConnectionRecord) => void;
  onEdit: (conn: ConnectionRecord) => void;
  onDelete: (conn: ConnectionRecord) => void;
  onOpenSettings?: () => void;
  onOpenAI?: () => void;
  onOpenTransfer?: () => void;
  onNewConnection?: (folderId?: string, protocol?: string) => void;
  onNewApiRequest?: (collectionId?: string) => void;
  onOpenApiRequest?: (request: ApiRequestRecord) => void;
  onNewFolder?: (parentId?: string) => void;
  onCopyConnection?: (conn: ConnectionRecord) => void;
  onOpenLocalTerminal?: () => void;
  onOpenTunnels?: (conn: ConnectionRecord) => void;
  selectedId?: string;
  aiOpen?: boolean;
  onCloseAI?: () => void;
}

export const Sidebar: Component<SidebarProps> = (props) => {
  const { state } = connectionStore;
  const [expandedFolders, setExpandedFolders] = createSignal<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [contextMenuConn, setContextMenuConn] = createSignal<ConnectionRecord | null>(null);
  const [contextMenuApi, setContextMenuApi] = createSignal<ApiRequestRecord | null>(null);
  const [showContextMenu, setShowContextMenu] = createSignal(false);
  const [showApiContextMenu, setShowApiContextMenu] = createSignal(false);
  const [dragOverFolderId, setDragOverFolderId] = createSignal<string | null>(null);
  const [dragOverRoot, setDragOverRoot] = createSignal(false);
  const [draggingConnectionId, setDraggingConnectionId] = createSignal<string | null>(null);
  const [draggingFolderId, setDraggingFolderId] = createSignal<string | null>(null);
  const [draggingApiId, setDraggingApiId] = createSignal<string | null>(null);
  type FolderDropMode = "inside" | "before" | "after";
  const [folderDropTarget, setFolderDropTarget] = createSignal<{ folderId: string | null; mode: FolderDropMode } | null>(null);
  const [contextMenuFolder, setContextMenuFolder] = createSignal<ConnectionFolder | null>(null);
  const [showFolderMenu, setShowFolderMenu] = createSignal(false);

  let folderDropCleanup: (() => void) | undefined;
  let folderDragEndedAt = 0;
  let folderExpandTimer: number | undefined;
  let pendingExpandFolderId: string | null = null;

  const toggleFolder = (folderId: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  };

  const handleDragEnded = () => {
    setDraggingConnectionId(null);
    setDraggingFolderId(null);
    setDraggingApiId(null);
    setDragOverFolderId(null);
    setDragOverRoot(false);
  };

  type DragAsset = { kind: "connection" | "folder" | "api"; id: string };

  const getDraggedAsset = (event: DragEvent): DragAsset | null => {
    const connectionId = event.dataTransfer?.getData("application/x-portnest-connection");
    if (connectionId) return { kind: "connection", id: connectionId };
    const folderId = event.dataTransfer?.getData("application/x-portnest-folder");
    if (folderId) return { kind: "folder", id: folderId };
    const apiId = event.dataTransfer?.getData("application/x-portnest-api");
    if (apiId) return { kind: "api", id: apiId };
    const fallback = event.dataTransfer?.getData("text/plain") || "";
    if (fallback.startsWith("folder:")) return { kind: "folder", id: fallback.slice(7) };
    if (fallback.startsWith("connection:")) return { kind: "connection", id: fallback.slice(11) };
    if (fallback.startsWith("api:")) return { kind: "api", id: fallback.slice(4) };
    if (draggingFolderId()) return { kind: "folder", id: draggingFolderId()! };
    if (draggingConnectionId()) return { kind: "connection", id: draggingConnectionId()! };
    if (draggingApiId()) return { kind: "api", id: draggingApiId()! };
    return null;
  };

  const sortedConnections = (folderId: string | null) =>
    sortAssetsByTreeOrder(
      state.connections.filter(connection => (connection.folder_id ?? null) === folderId)
    );

  const sortedFolders = (parentId: string | null) =>
    sortAssetsByTreeOrder(
      state.folders.filter(folder => folder.parentId === parentId)
    );

  const showApiAssets = () => includesApiAssets();

  const apiMatches = (record: ApiRequestRecord) => {
    const query = searchQuery().trim().toLowerCase();
    if (!query) return true;
    return record.name.toLowerCase().includes(query)
      || record.url.toLowerCase().includes(query)
      || record.method.toLowerCase().includes(query);
  };

  /** 请求所属目录；目录已被删除的请求回落到根目录 */
  const apiRequestFolder = (record: ApiRequestRecord) =>
    record.collection_id && state.folders.some(folder => folder.id === record.collection_id)
      ? record.collection_id
      : null;

  /** 目录内的接口请求；搜索时同样按所属目录渲染，避免根目录重复 */
  const apiRequestsOf = (folderId: string | null) =>
    [...apiStore.requests()]
      .filter(item => apiRequestFolder(item) === folderId && apiMatches(item))
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

  const rootApiRequests = () =>
    searchQuery().trim()
      ? apiStore.requests().filter(apiMatches).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
      : apiRequestsOf(null);

  const countApiInFolder = (folderId: string): number => {
    const direct = apiStore.requests().filter(item => item.collection_id === folderId && apiMatches(item)).length;
    return state.folders
      .filter(folder => folder.parentId === folderId)
      .reduce((total, folder) => total + countApiInFolder(folder.id), direct);
  };

  const persistConnectionMove = (
    connectionId: string,
    folderId: string | null,
    targetId?: string,
    after = false,
  ) => {
    const dragged = state.connections.find(connection => connection.id === connectionId);
    if (!dragged) return;
    const siblings = sortedConnections(folderId).filter(connection => connection.id !== connectionId);
    let index = targetId ? siblings.findIndex(connection => connection.id === targetId) : siblings.length;
    if (index < 0) index = siblings.length;
    if (after && targetId) index += 1;
    siblings.splice(index, 0, { ...dragged, folder_id: folderId ?? undefined });
    const updates = new Map(siblings.map((connection, order) => [
      connection.id,
      { ...connection, folder_id: folderId ?? undefined, sort_order: order },
    ]));
    const next = state.connections.map(connection => updates.get(connection.id) ?? connection);
    void connectionStore.saveAssetOrder(next, [...state.folders]).catch(error =>
      console.error("[Sidebar] 保存会话排序失败:", error)
    );
  };

  const folderContains = (folderId: string, possibleChildId: string) => {
    let current = state.folders.find(folder => folder.id === possibleChildId);
    while (current) {
      if (current.parentId === folderId) return true;
      current = current.parentId
        ? state.folders.find(folder => folder.id === current!.parentId)
        : undefined;
    }
    return false;
  };

  const persistFolderMove = (
    folderId: string,
    parentId: string | null,
    targetId?: string,
    after = false,
  ) => {
    if (folderId === parentId || (parentId && folderContains(folderId, parentId))) return;
    const dragged = state.folders.find(folder => folder.id === folderId);
    if (!dragged) return;
    const sourceParentId = dragged.parentId;
    const siblings = sortedFolders(parentId).filter(folder => folder.id !== folderId);
    let index = targetId ? siblings.findIndex(folder => folder.id === targetId) : siblings.length;
    if (index < 0) index = siblings.length;
    if (after && targetId) index += 1;
    siblings.splice(index, 0, { ...dragged, parentId });
    const updates = new Map<string, ConnectionFolder>();
    const reindex = (parent: string | null, list: ConnectionFolder[]) => {
      list.forEach((folder, order) => updates.set(folder.id, { ...folder, parentId: parent, sort_order: order }));
    };
    reindex(parentId, siblings);
    if (sourceParentId !== parentId) {
      reindex(sourceParentId, sortedFolders(sourceParentId).filter(folder => folder.id !== folderId));
    }
    const next = state.folders.map(folder => updates.get(folder.id) ?? folder);
    void connectionStore.saveAssetOrder([...state.connections], next).catch(error => {
      console.error("[Sidebar] 保存文件夹排序失败:", error);
      feedback.error("移动文件夹失败：" + error);
    });
  };

  const handleFolderDragOver = (event: DragEvent, folderId: string) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    setDragOverRoot(false);
    setDragOverFolderId(folderId);
  };

  const handleRootDragOver = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    setDragOverFolderId(null);
    setDragOverRoot(true);
  };

  const handleDrop = (event: DragEvent, folderId: string | null) => {
    event.preventDefault();
    event.stopPropagation();
    const asset = getDraggedAsset(event);
    handleDragEnded();
    if (!asset) return;
    if (asset.kind === "connection") {
      persistConnectionMove(asset.id, folderId);
    } else if (asset.kind === "api") {
      void apiStore.placeRequest(asset.id, folderId);
    } else {
      persistFolderMove(asset.id, folderId);
    }
  };

  const handleFolderDrop = (event: DragEvent, folder: ConnectionFolder) => {
    event.preventDefault();
    event.stopPropagation();
    const asset = getDraggedAsset(event);
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const ratio = (event.clientY - rect.top) / Math.max(rect.height, 1);
    handleDragEnded();
    if (!asset) return;
    if (asset.kind === "connection") {
      persistConnectionMove(asset.id, folder.id);
      setExpandedFolders(previous => new Set(previous).add(folder.id));
      return;
    }
    // 接口请求只能放进目录，不参与目录的排序
    if (asset.kind === "api") {
      void apiStore.placeRequest(asset.id, folder.id);
      setExpandedFolders(previous => new Set(previous).add(folder.id));
      return;
    }
    if (ratio < 0.3) {
      persistFolderMove(asset.id, folder.parentId, folder.id, false);
    } else if (ratio > 0.7) {
      persistFolderMove(asset.id, folder.parentId, folder.id, true);
    } else {
      persistFolderMove(asset.id, folder.id);
      setExpandedFolders(previous => new Set(previous).add(folder.id));
    }
  };

  const handleDropZoneLeave = (event: DragEvent, folderId: string | null) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && (event.currentTarget as HTMLElement).contains(nextTarget)) return;
    if (folderId === null) {
      setDragOverRoot(false);
    } else if (dragOverFolderId() === folderId) {
      setDragOverFolderId(null);
    }
  };

  const expandFolderWithAncestors = (folderId: string | null) => {
    const ids: string[] = [];
    const visited = new Set<string>();
    let current = folderId ? state.folders.find(folder => folder.id === folderId) : undefined;
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      ids.push(current.id);
      current = current.parentId
        ? state.folders.find(folder => folder.id === current!.parentId)
        : undefined;
    }
    if (!ids.length) return;
    setExpandedFolders(previous => {
      const next = new Set(previous);
      ids.forEach(id => next.add(id));
      return next;
    });
  };

  const clearFolderExpandTimer = () => {
    window.clearTimeout(folderExpandTimer);
    folderExpandTimer = undefined;
    pendingExpandFolderId = null;
  };

  const scheduleFolderExpand = (folderId: string | null) => {
    if (folderId === pendingExpandFolderId) return;
    window.clearTimeout(folderExpandTimer);
    folderExpandTimer = undefined;
    pendingExpandFolderId = folderId;
    if (!folderId || expandedFolders().has(folderId)) return;
    folderExpandTimer = window.setTimeout(() => {
      setExpandedFolders(previous => new Set(previous).add(folderId));
    }, 500);
  };

  const autoScrollSidebar = (clientY: number) => {
    const nav = document.querySelector<HTMLElement>(".sidebar-nav");
    if (!nav) return;
    const rect = nav.getBoundingClientRect();
    if (clientY < rect.top + 24) nav.scrollTop -= 10;
    else if (clientY > rect.bottom - 24) nav.scrollTop += 10;
  };

  const resolveFolderDropTarget = (clientX: number, clientY: number, draggedId: string) => {
    const element = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const header = element?.closest<HTMLElement>(".folder-header[data-folder-id]");
    if (header) {
      const folderId = header.dataset.folderId!;
      if (folderId === draggedId || folderContains(draggedId, folderId)) return null;
      const rect = header.getBoundingClientRect();
      const ratio = (clientY - rect.top) / Math.max(rect.height, 1);
      const mode: FolderDropMode = ratio < 0.28 ? "before" : ratio > 0.72 ? "after" : "inside";
      return { folderId, mode };
    }
    const children = element?.closest<HTMLElement>(".folder-children[data-folder-id]");
    if (children) {
      const folderId = children.dataset.folderId!;
      if (folderId === draggedId || folderContains(draggedId, folderId)) return null;
      return { folderId, mode: "inside" as FolderDropMode };
    }
    if (element?.closest(".connection-list, .sidebar-nav")) {
      return { folderId: null, mode: "inside" as FolderDropMode };
    }
    return null;
  };

  const applyFolderDrop = (
    folderId: string,
    drop: { folderId: string | null; mode: FolderDropMode } | null,
  ) => {
    if (!drop) return;
    const dragged = state.folders.find(folder => folder.id === folderId);
    if (!dragged) return;
    if (drop.folderId === null) {
      if (dragged.parentId === null) return;
      persistFolderMove(folderId, null);
    } else if (drop.mode === "inside") {
      if (dragged.parentId !== drop.folderId) persistFolderMove(folderId, drop.folderId);
      expandFolderWithAncestors(drop.folderId);
    } else {
      const target = state.folders.find(folder => folder.id === drop.folderId);
      if (!target) return;
      persistFolderMove(folderId, target.parentId, target.id, drop.mode === "after");
    }
    setExpandedFolders(previous => new Set(previous).add(folderId));
  };

  const beginFolderPointerDrag = (event: PointerEvent, folderId: string) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest(".folder-toggle")) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;

    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("keydown", handlePointerKey);
      clearFolderExpandTimer();
      setDraggingFolderId(null);
      setFolderDropTarget(null);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      folderDropCleanup = undefined;
      if (active) folderDragEndedAt = Date.now();
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5) return;
        active = true;
        setDraggingFolderId(folderId);
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      moveEvent.preventDefault();
      const drop = resolveFolderDropTarget(moveEvent.clientX, moveEvent.clientY, folderId);
      setFolderDropTarget(drop);
      scheduleFolderExpand(drop?.mode === "inside" ? drop.folderId : null);
      autoScrollSidebar(moveEvent.clientY);
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      const drop = active ? resolveFolderDropTarget(upEvent.clientX, upEvent.clientY, folderId) : null;
      cleanup();
      if (active) applyFolderDrop(folderId, drop);
    };

    const handlePointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== event.pointerId) return;
      cleanup();
    };

    const handlePointerKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") cleanup();
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: false });
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("keydown", handlePointerKey);
    folderDropCleanup = cleanup;
  };

  onCleanup(() => {
    folderDropCleanup?.();
    clearFolderExpandTimer();
  });

  /* ---------- 资产行拖拽（连接 / 接口请求） ----------
   * WebView2 里原生 HTML5 draggable 不可靠（鼠标会变成禁止符号），
   * 文件夹早已改用 pointer 事件实现；资产行同样复用这套机制，
   * 保证拖到哪里都能拿到不变的落点判定。 */

  type AssetRef = { kind: "connection" | "api"; id: string };
  type AssetDrop =
    | { type: "folder"; folderId: string | null }
    | { type: "asset"; kind: "connection" | "api"; id: string; after: boolean };

  const [assetDropHint, setAssetDropHint] = createSignal<{ id: string; after: boolean } | null>(null);
  let assetDragCleanup: (() => void) | undefined;

  const resolveAssetDropTarget = (clientX: number, clientY: number, dragged: AssetRef): AssetDrop | null => {
    const element = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const row = element?.closest<HTMLElement>("[data-asset-kind]");
    if (row?.dataset.assetId) {
      const kind = row.dataset.assetKind as "connection" | "api";
      const id = row.dataset.assetId;
      if (kind === dragged.kind && id === dragged.id) return null;
      const rect = row.getBoundingClientRect();
      return { type: "asset", kind, id, after: clientY > rect.top + rect.height / 2 };
    }
    const header = element?.closest<HTMLElement>(".folder-header[data-folder-id]");
    if (header?.dataset.folderId) {
      return { type: "folder", folderId: header.dataset.folderId };
    }
    const children = element?.closest<HTMLElement>(".folder-children[data-folder-id]");
    if (children?.dataset.folderId) {
      return { type: "folder", folderId: children.dataset.folderId };
    }
    if (element?.closest(".connection-list, .sidebar-nav")) {
      return { type: "folder", folderId: null };
    }
    return null;
  };

  /** 目标行所在目录：跨类型拖动时只能落到它的目录里，不能插进另一种资产之间 */
  const folderOfAsset = (drop: { kind: "connection" | "api"; id: string }) =>
    drop.kind === "connection"
      ? state.connections.find(item => item.id === drop.id)?.folder_id ?? null
      : apiStore.requests().find(item => item.id === drop.id)?.collection_id ?? null;

  const applyAssetDrop = (dragged: AssetRef, drop: AssetDrop | null) => {
    if (!drop) return;
    if (dragged.kind === "connection") {
      if (drop.type === "folder") {
        persistConnectionMove(dragged.id, drop.folderId);
        return;
      }
      const folderId = folderOfAsset(drop);
      persistConnectionMove(
        dragged.id,
        folderId,
        drop.kind === "connection" ? drop.id : undefined,
        drop.after,
      );
      return;
    }
    if (drop.type === "folder") {
      void apiStore.placeRequest(dragged.id, drop.folderId);
      return;
    }
    const folderId = folderOfAsset(drop);
    const siblings = apiRequestsOf(folderId).filter(item => item.id !== dragged.id);
    if (drop.kind === "api") {
      const targetIndex = siblings.findIndex(item => item.id === drop.id);
      const index = targetIndex < 0 ? siblings.length : targetIndex + (drop.after ? 1 : 0);
      void apiStore.placeRequest(dragged.id, folderId, index);
    } else {
      void apiStore.placeRequest(dragged.id, folderId);
    }
  };

  const beginAssetPointerDrag = (event: PointerEvent, asset: AssetRef) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest(".folder-toggle")) return;
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;

    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("keydown", handlePointerKey);
      clearFolderExpandTimer();
      setDraggingConnectionId(null);
      setDraggingApiId(null);
      setDragOverFolderId(null);
      setDragOverRoot(false);
      setAssetDropHint(null);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      assetDragCleanup = undefined;
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5) return;
        active = true;
        if (asset.kind === "connection") setDraggingConnectionId(asset.id);
        else setDraggingApiId(asset.id);
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      moveEvent.preventDefault();
      const drop = resolveAssetDropTarget(moveEvent.clientX, moveEvent.clientY, asset);
      setDragOverFolderId(drop?.type === "folder" ? drop.folderId : null);
      setDragOverRoot(drop?.type === "folder" && drop.folderId === null);
      setAssetDropHint(drop?.type === "asset" ? { id: drop.id, after: drop.after } : null);
      scheduleFolderExpand(drop?.type === "folder" ? drop.folderId : null);
      autoScrollSidebar(moveEvent.clientY);
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      const drop = active ? resolveAssetDropTarget(upEvent.clientX, upEvent.clientY, asset) : null;
      cleanup();
      if (active) applyAssetDrop(asset, drop);
    };

    const handlePointerCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== event.pointerId) return;
      cleanup();
    };

    const handlePointerKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") cleanup();
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: false });
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("keydown", handlePointerKey);
    assetDragCleanup = cleanup;
  };

  onCleanup(() => assetDragCleanup?.());

  const filteredConnections = createMemo(() => {
    const query = searchQuery().toLowerCase();
    // 根目录区块只显示不在任何文件夹里的连接；已经在文件夹里的连接由
    // 对应 folder 的子列表渲染，否则同一条连接会同时出现在根目录和文件夹里，
    // 看上去像"移动后存在两份"。搜索时仍全表搜，便于按名字找到文件夹里的连接。
    if (!query) return sortedConnections(null).filter(c => matchesAssetFilter(c.protocol));
    return [...state.connections].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)).filter(
      (c) => matchesAssetFilter(c.protocol) &&
        (c.name.toLowerCase().includes(query) || c.host.toLowerCase().includes(query))
    );
  });

  const visibleFolderNodes = createMemo(() => {
    const result: Array<{ folder: ConnectionFolder; depth: number }> = [];
    const appendChildren = (parentId: string | null, depth: number) => {
      for (const folder of sortedFolders(parentId)) {
        result.push({ folder, depth });
        if (expandedFolders().has(folder.id)) appendChildren(folder.id, depth + 1);
      }
    };
    appendChildren(null, 0);
    return result;
  });

  const displayedConnectionCount = createMemo(() => {
    const query = searchQuery().trim().toLowerCase();
    const validFolderIds = new Set(state.folders.map(folder => folder.id));
    const connectionCount = state.connections.filter(connection => {
      if (!matchesAssetFilter(connection.protocol)) return false;
      if (connection.folder_id && !validFolderIds.has(connection.folder_id)) return false;
      if (!query) return true;
      return connection.name.toLowerCase().includes(query)
        || connection.host.toLowerCase().includes(query);
    }).length;
    const apiCount = showApiAssets() ? apiStore.requests().filter(apiMatches).length : 0;
    return connectionCount + apiCount;
  });

  const folderConnectionCount = (folderId: string) =>
    countFolderConnections(
      folderId,
      state.connections,
      state.folders,
      connection => matchesAssetFilter(connection.protocol),
    ) + (showApiAssets() ? countApiInFolder(folderId) : 0);

  // 只切换筛选条件；资产树的展开/收起完全由左侧「资产树」按钮决定，
  // 收起状态下点筛选不会把树顶出来。
  const selectAssetFilter = (filter: AssetFilter) => {
    uiStore.setAssetFilter(filter);
  };

  const [contextMenuPos, setContextMenuPos] = createSignal<{ x: number; y: number }>({ x: 0, y: 0 });

  const handleContextMenu = (e: MouseEvent, conn: ConnectionRecord) => {
    e.preventDefault();
    e.stopPropagation();
    // 关闭 folder/背景 的右键菜单，避免与连接菜单同时出现（"新建终端连接"等不应该在会话上出现）
    setShowFolderMenu(false);
    setShowApiContextMenu(false);
    setContextMenuConn(conn);
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setShowContextMenu(true);
  };

  const handleApiContextMenu = (e: MouseEvent, request: ApiRequestRecord) => {
    e.preventDefault();
    e.stopPropagation();
    setShowContextMenu(false);
    setShowFolderMenu(false);
    setContextMenuApi(request);
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setShowApiContextMenu(true);
  };

  const handleFolderContextMenu = (e: MouseEvent, folder: ConnectionFolder) => {
    e.preventDefault();
    e.stopPropagation();
    setShowContextMenu(false);
    setShowApiContextMenu(false);
    setContextMenuFolder(folder);
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setShowFolderMenu(true);
  };

  const terminalConnectionActions = (targetFolderId?: string | null): AssetMenuAction[] => [
    { label: "SSH 连接", icon: "terminal", onSelect: () => props.onNewConnection?.(targetFolderId ?? undefined, "ssh") },
    { label: "本地终端", icon: "terminal", onSelect: () => props.onNewConnection?.(targetFolderId ?? undefined, "local") },
  ];

  const databaseConnectionActions = (targetFolderId?: string | null): AssetMenuAction[] => [
    { label: "MySQL", icon: "database", onSelect: () => props.onNewConnection?.(targetFolderId ?? undefined, "mysql") },
    { label: "PostgreSQL", icon: "database", onSelect: () => props.onNewConnection?.(targetFolderId ?? undefined, "postgresql") },
    { label: "瀚高数据库", icon: "database", onSelect: () => props.onNewConnection?.(targetFolderId ?? undefined, "highgo") },
  ];

  const moreActions = (): AssetMenuAction[] => [
    { label: "通过文本批量导入 SSH", icon: "terminal", disabled: true },
    { label: "ssh-copy-id", icon: "key", disabled: true },
    { label: "批量创建 Docker 连接", icon: "docker", disabled: true, separatorBefore: true },
    { label: "Ping", icon: "refresh", onSelect: () => void connectionStore.loadConnections() },
    { label: "导入", icon: "import", onSelect: () => props.onOpenTransfer?.(), separatorBefore: true },
    { label: "导出", icon: "export", onSelect: () => props.onOpenTransfer?.() },
  ];

  const copyConnectionInfo = (connection: ConnectionRecord) => {
    const text = connection.protocol === "local"
      ? `${connection.name}（本地终端）`
      : `${connection.username || ""}@${connection.host}:${connection.port}`;
    void navigator.clipboard.writeText(text);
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

  const connectionHeaderActions = (connection: ConnectionRecord): AssetMenuHeaderAction[] => [
    { label: "复制连接信息", icon: "copy", onSelect: () => copyConnectionInfo(connection) },
    { label: "剪切", icon: "scissors", disabled: true },
    { label: "创建副本", icon: "copyPlus", onSelect: () => props.onCopyConnection?.(connection) },
  ];

  const connectionMenuItems = (connection: ConnectionRecord): AssetMenuAction[] => [
    { label: "打开", icon: "play", onSelect: () => props.onConnect(connection) },
    { label: "刷新", icon: "refresh", onSelect: () => void connectionStore.loadConnections() },
    { label: "新标签页打开", icon: "plus", onSelect: () => props.onConnect(connection) },
    { label: "新窗口打开", icon: "copyPlus", disabled: true },
    { label: "同屏打开", icon: "view", disabled: true },
    { label: "新建目录", icon: "folder", separatorBefore: true, onSelect: () => props.onNewFolder?.(connection.folder_id ?? undefined) },
    { label: "新建终端连接", icon: "terminal", children: terminalConnectionActions(connection.folder_id) },
    { label: "新建数据库连接", icon: "database", children: databaseConnectionActions(connection.folder_id) },
    { label: "新建接口请求", icon: "globe", separatorBefore: true, onSelect: () => props.onNewConnection?.(connection.folder_id, "api") },
    { label: "克隆", icon: "copyPlus", onSelect: () => props.onCopyConnection?.(connection) },
    { label: "编辑", icon: "edit", onSelect: () => props.onEdit(connection) },
    { label: "删除", icon: "trash", danger: true, onSelect: () => props.onDelete(connection) },
    { label: "重命名", icon: "edit", onSelect: () => void renameConnection(connection) },
    { label: "更多", icon: "chevronDown", children: moreActions() },
  ];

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

  // 接口请求的右键菜单与终端 / 数据库保持同一套条目顺序，只是把动作换成请求动作
  const apiConnectionMenuItems = (request: ApiRequestRecord): AssetMenuAction[] => {
    const folder = apiRequestFolder(request);
    return [
      { label: "打开", icon: "play", onSelect: () => props.onOpenApiRequest?.(request) },
      { label: "刷新", icon: "refresh", onSelect: () => { void apiStore.load(true); void connectionStore.loadConnections(); } },
      { label: "新标签页打开", icon: "plus", onSelect: () => props.onOpenApiRequest?.(request) },
      { label: "新窗口打开", icon: "copyPlus", disabled: true },
      { label: "同屏打开", icon: "view", disabled: true },
      { label: "新建目录", icon: "folder", separatorBefore: true, onSelect: () => props.onNewFolder?.(folder ?? undefined) },
      { label: "新建终端连接", icon: "terminal", children: terminalConnectionActions(folder) },
      { label: "新建数据库连接", icon: "database", children: databaseConnectionActions(folder) },
      { label: "新建接口请求", icon: "globe", separatorBefore: true, onSelect: () => props.onNewConnection?.(folder ?? undefined, "api") },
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

  const apiHeaderActions = (request: ApiRequestRecord): AssetMenuHeaderAction[] => [
    {
      label: "复制请求地址",
      icon: "copy",
      onSelect: () => void navigator.clipboard.writeText(`${request.method} ${request.url}`),
    },
    { label: "剪切", icon: "scissors", disabled: true },
    {
      label: "创建副本",
      icon: "copyPlus",
      onSelect: () => void apiStore.duplicateRequest(request).then(
        () => feedback.success("已复制一份"),
        error => feedback.error("复制失败：" + String(error instanceof Error ? error.message : error)),
      ),
    },
  ];

  const folderMenuItems = (): AssetMenuAction[] => {
    const folder = contextMenuFolder();
    return [
      { label: "新建目录", icon: "folder", onSelect: () => props.onNewFolder?.(folder?.id) },
      { label: "新建终端连接", icon: "terminal", children: terminalConnectionActions(folder?.id) },
      { label: "新建数据库连接", icon: "database", children: databaseConnectionActions(folder?.id) },
      { label: "新建接口请求", icon: "globe", separatorBefore: true, onSelect: () => props.onNewConnection?.(folder?.id, "api") },
      { label: "删除", icon: "trash", danger: true, disabled: !folder, separatorBefore: true, onSelect: () => { if (!folder) return; void (async () => { if (await feedback.confirm("确定要删除此目录吗？目录内的连接和接口请求会移动到上级目录。", "删除目录")) { await connectionStore.deleteFolder(folder.id); await apiStore.load(true).catch(() => undefined); } })(); } },
      { label: "重命名", icon: "edit", disabled: !folder, onSelect: () => { if (!folder) return; void (async () => { const nextName = await feedback.prompt("请输入新的文件夹名称", folder.name, "重命名文件夹"); if (nextName?.trim() && nextName.trim() !== folder.name) await connectionStore.renameFolder(folder.id, nextName.trim()); })(); } },
      { label: "复制", icon: "copy", disabled: true },
      { label: "剪切", icon: "scissors", disabled: true },
      { label: "粘贴", icon: "copyPlus", disabled: true },
      { label: "刷新", icon: "refresh", separatorBefore: true, onSelect: () => void connectionStore.loadConnections() },
      { label: "更多", icon: "chevronDown", children: moreActions() },
    ];
  };

  const handleSidebarContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setShowContextMenu(false);
    setShowApiContextMenu(false);
    setContextMenuFolder(null);
    setContextMenuPos({ x: e.clientX, y: e.clientY });
    setShowFolderMenu(true);
  };

  // 整个窗口任意位置点击都应能关闭这两个右键菜单（仅在点击落在菜单外部时关闭）。
  // 菜单自身的 onClick={e => e.stopPropagation()} 已能阻止菜单项点击冒泡；这里只兜底：
  // 若 mousedown 落在 .context-menu 之外，则关闭菜单。
  onMount(() => {
    const handleDocMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(".context-menu, .asset-context-menu")) return;
      setShowContextMenu(false);
      setShowFolderMenu(false);
      setShowApiContextMenu(false);
    };
    document.addEventListener("mousedown", handleDocMouseDown);
    onCleanup(() => document.removeEventListener("mousedown", handleDocMouseDown));
  });

  const folderDropClass = (folderId: string) => {
    const target = folderDropTarget();
    return target?.folderId === folderId ? `drop-${target.mode}` : "";
  };

  return (
    <div class={`sidebar ${uiStore.assetTreeVisible() ? "" : "tree-collapsed"}`} style={`--asset-sidebar-width:${props.width || 286}px`} role="presentation" onClick={() => { setShowContextMenu(false); setShowFolderMenu(false); setShowApiContextMenu(false); }}>
      <nav class="module-rail" aria-label="功能导航">
        <div class="module-rail-primary">
          <button
            class={`module-rail-btn ${!props.aiOpen && uiStore.assetTreeVisible() ? "active" : ""}`}
            data-module="assets"
            title={props.aiOpen || !uiStore.assetTreeVisible() ? "显示资产树" : "收起资产树"}
            aria-pressed={uiStore.assetTreeVisible()}
            onClick={() => {
              if (props.aiOpen) {
                props.onCloseAI?.();
                uiStore.setAssetTreeVisible(true);
                return;
              }
              uiStore.toggleAssetTree();
            }}
          >
            <span><ColorIcon name="assets" /></span><small>资产树</small>
          </button>

          <div class="module-rail-divider" role="separator" aria-orientation="horizontal" />

          <div class="module-rail-filters" role="group" aria-label="资产筛选">
            <button
              class={`module-rail-btn ${uiStore.assetFilter() === "all" ? "active" : ""}`}
              data-module="assets"
              title="显示全部资产"
              aria-pressed={uiStore.assetFilter() === "all"}
              onClick={() => { props.onCloseAI?.(); selectAssetFilter("all"); }}
            >
              <span><ColorIcon name="list" /></span><small>全部</small>
            </button>
            <button
              class={`module-rail-btn ${uiStore.assetFilter() === "terminal" ? "active" : ""}`}
              data-module="terminal"
              title="只看终端资产"
              aria-pressed={uiStore.assetFilter() === "terminal"}
              onClick={() => { props.onCloseAI?.(); selectAssetFilter("terminal"); }}
            >
              <span><ColorIcon name="terminal" /></span><small>终端</small>
            </button>
            <button
              class={`module-rail-btn ${uiStore.assetFilter() === "database" ? "active" : ""}`}
              data-module="database"
              title="只看数据库资产"
              aria-pressed={uiStore.assetFilter() === "database"}
              onClick={() => { props.onCloseAI?.(); selectAssetFilter("database"); }}
            >
              <span><ColorIcon name="database" /></span><small>数据库</small>
            </button>
            <button
              class={`module-rail-btn ${uiStore.assetFilter() === "api" ? "active" : ""}`}
              data-module="api"
              title="只看接口请求"
              aria-pressed={uiStore.assetFilter() === "api"}
              onClick={() => { props.onCloseAI?.(); selectAssetFilter("api"); }}
            >
              <span><ColorIcon name="api" /></span><small>接口</small>
            </button>
          </div>
        </div>
        <div class="module-rail-bottom">
          <button class={`module-rail-btn ${props.aiOpen ? "active" : ""}`} data-module="ai" title="PortNest AI（Ctrl+Shift+A）" aria-pressed={!!props.aiOpen} onClick={() => props.onOpenAI?.()}>
            <span><ColorIcon name="ai" /></span><small>AI</small>
          </button>
          <button class="module-rail-btn" title="设置" onClick={() => { props.onCloseAI?.(); props.onOpenSettings?.(); }}>
            <span><ColorIcon name="settings" /></span><small>设置</small>
          </button>
        </div>
      </nav>

      <div class="asset-sidebar">
      <div class="sidebar-header">
        <strong>资产列表</strong>
        <div class="sidebar-header-actions">
          <button title="搜索" onClick={() => { setSearchOpen(true); window.setTimeout(() => document.querySelector<HTMLInputElement>(".search-input")?.focus(), 0); }}><Icon name="search" /></button>
          <button title="新建终端连接" onClick={() => props.onNewConnection?.()}><Icon name="plus" /></button>
          <button title="新建目录" onClick={() => props.onNewFolder?.()}><Icon name="folder" /></button>
          <button title="打开默认本地终端" onClick={() => props.onOpenLocalTerminal?.()}><Icon name="terminal" /></button>
          <button title="刷新" onClick={() => void connectionStore.loadConnections()}><Icon name="refresh" /></button>
        </div>
      </div>

      <Show when={searchOpen()}>
        <div class="sidebar-search">
          <div class="search-wrapper">
            <span class="search-icon"><Icon name="search" /></span>
            <input
              type="text"
              placeholder="搜索资产..."
              value={searchQuery()}
              onInput={(e) => setSearchQuery(e.currentTarget.value)}
              onKeyDown={event => { if (event.key === "Escape") { setSearchQuery(""); setSearchOpen(false); } }}
              class="search-input field-flush"
            />
          </div>
        </div>
      </Show>

      <div class="sidebar-nav" onContextMenu={handleSidebarContextMenu}>
        <div class="nav-section">
          <div class="nav-section-title">
            <span>资产列表</span>
            <span class="conn-count">{displayedConnectionCount()}</span>
          </div>

          <Show when={!searchQuery() && state.folders.length > 0}>
            <For each={visibleFolderNodes()}>
              {(node) => {
                const folder = node.folder;
                return (
                <div class="folder-item">
                  <div
                    class={`folder-header ${dragOverFolderId() === folder.id ? "drag-over" : ""} ${uiStore.selectedAssetFolderId() === folder.id ? "selected" : ""} ${draggingFolderId() === folder.id ? "dragging" : ""} ${folderDropClass(folder.id)}`}
                    data-folder-id={folder.id}
                    onPointerDown={(event) => beginFolderPointerDrag(event, folder.id)}
                    onClick={() => {
                      if (Date.now() - folderDragEndedAt < 250) return;
                      uiStore.setSelectedAssetFolderId(folder.id);
                      toggleFolder(folder.id);
                    }}
                    onContextMenu={(e) => handleFolderContextMenu(e, folder)}
                    onDragEnter={(event) => handleFolderDragOver(event, folder.id)}
                    onDragOver={(event) => handleFolderDragOver(event, folder.id)}
                    onDragLeave={(event) => handleDropZoneLeave(event, folder.id)}
                    onDrop={(event) => handleFolderDrop(event, folder)}
                    style={{ "margin-left": `${node.depth * 13}px` }}
                  >
                    <span class="folder-icon">
                      <ColorIcon name={expandedFolders().has(folder.id) ? "folderOpen" : "folder"} size={15} />
                    </span>
                    <span class="folder-name">{folder.name}</span>
                    <span class="folder-count">
                      {folderConnectionCount(folder.id)}
                    </span>
                    <span class={`folder-toggle ${expandedFolders().has(folder.id) ? "expanded" : ""}`}>
                      <Icon name="chevronRight" size={14} />
                    </span>
                  </div>
                  <Show when={expandedFolders().has(folder.id)}>
                    <div
                      class={`folder-children ${dragOverFolderId() === folder.id ? "drag-over" : ""} ${folderDropClass(folder.id)}`}
                      data-folder-id={folder.id}
                      onDragEnter={(event) => handleFolderDragOver(event, folder.id)}
                      onDragOver={(event) => handleFolderDragOver(event, folder.id)}
                      onDragLeave={(event) => handleDropZoneLeave(event, folder.id)}
                      onDrop={(event) => handleDrop(event, folder.id)}
                    >
                      <For each={sortedConnections(folder.id).filter(c => matchesAssetFilter(c.protocol))}>
                        {(conn) => (
                          <ConnectionItem
                            conn={conn}
                            selected={props.selectedId === conn.id}
                            onConnect={props.onConnect}
                            onContextMenu={handleContextMenu}
                            dragging={draggingConnectionId() === conn.id}
                            onPointerDown={(event, item) => beginAssetPointerDrag(event, { kind: "connection", id: item.id })}
                            dropHint={assetDropHint()?.id === conn.id ? (assetDropHint()!.after ? "after" : "before") : null}
                          />
                        )}
                      </For>
                      <Show when={showApiAssets()}>
                        <For each={apiRequestsOf(folder.id)}>
                          {request => (
                            <ApiAssetItem
                              request={request}
                              selected={apiStore.tabs().some(tab => tab.requestId === request.id && tab.id === apiStore.activeTabId())}
                              onOpen={record => props.onOpenApiRequest?.(record)}
                              onContextMenu={handleApiContextMenu}
                              dragging={draggingApiId() === request.id}
                              onPointerDown={(event, item) => beginAssetPointerDrag(event, { kind: "api", id: item.id })}
                              dropHint={assetDropHint()?.id === request.id ? (assetDropHint()!.after ? "after" : "before") : null}
                            />
                          )}
                        </For>
                      </Show>
                    </div>
                  </Show>
                </div>
                );
              }}
            </For>
          </Show>

          <div
            class={`connection-list ${dragOverRoot() ? "drag-over" : ""} ${draggingFolderId() && folderDropTarget()?.folderId === null ? "folder-root-drop" : ""}`}
            onDragEnter={handleRootDragOver}
            onDragOver={handleRootDragOver}
            onDragLeave={(event) => handleDropZoneLeave(event, null)}
            onDrop={(event) => handleDrop(event, null)}
          >
            <Show when={state.connections.find(connection => connection.id === draggingConnectionId())?.folder_id}>
              <div class="root-drop-hint">拖到这里移出文件夹</div>
            </Show>
            <Show when={draggingApiId() && apiStore.requests().find(item => item.id === draggingApiId())?.collection_id}>
              <div class="root-drop-hint">拖到这里移出目录</div>
            </Show>
            <Show when={draggingFolderId() && folderDropTarget()?.folderId === null}>
              <div class="root-drop-hint">松开以移动到根目录</div>
            </Show>
            <For each={filteredConnections()}>
              {(conn) => (
                <ConnectionItem
                  conn={conn}
                  selected={props.selectedId === conn.id}
                  onConnect={props.onConnect}
                  onContextMenu={handleContextMenu}
                  dragging={draggingConnectionId() === conn.id}
                  onPointerDown={(event, item) => beginAssetPointerDrag(event, { kind: "connection", id: item.id })}
                  dropHint={assetDropHint()?.id === conn.id ? (assetDropHint()!.after ? "after" : "before") : null}
                />
              )}
            </For>
            <Show when={showApiAssets()}>
              <For each={rootApiRequests()}>
                {request => (
                  <ApiAssetItem
                    request={request}
                    selected={apiStore.tabs().some(tab => tab.requestId === request.id && tab.id === apiStore.activeTabId())}
                    onOpen={record => props.onOpenApiRequest?.(record)}
                    onContextMenu={handleApiContextMenu}
                    dragging={draggingApiId() === request.id}
                    onPointerDown={(event, item) => beginAssetPointerDrag(event, { kind: "api", id: item.id })}
                    dropHint={assetDropHint()?.id === request.id ? (assetDropHint()!.after ? "after" : "before") : null}
                  />
                )}
              </For>
            </Show>
          </div>
        </div>
      </div>

      <Show when={showContextMenu() && contextMenuConn()}>
        <AssetContextMenu
          x={contextMenuPos().x}
          y={contextMenuPos().y}
          headerActions={connectionHeaderActions(contextMenuConn()!)}
          items={connectionMenuItems(contextMenuConn()!)}
          onClose={() => setShowContextMenu(false)}
        />
      </Show>

      <Show when={showFolderMenu()}>
        <AssetContextMenu
          x={contextMenuPos().x}
          y={contextMenuPos().y}
          items={folderMenuItems()}
          onClose={() => setShowFolderMenu(false)}
        />
      </Show>

      <Show when={showApiContextMenu() && contextMenuApi()}>
        <AssetContextMenu
          x={contextMenuPos().x}
          y={contextMenuPos().y}
          headerActions={apiHeaderActions(contextMenuApi()!)}
          items={apiConnectionMenuItems(contextMenuApi()!)}
          onClose={() => setShowApiContextMenu(false)}
        />
      </Show>

      </div>

    </div>
  );
};

interface ConnectionItemProps {
  conn: ConnectionRecord;
  selected: boolean;
  onConnect: (conn: ConnectionRecord) => void;
  onContextMenu: (e: MouseEvent, conn: ConnectionRecord) => void;
  dragging: boolean;
  onPointerDown: (event: PointerEvent, conn: ConnectionRecord) => void;
  dropHint: "before" | "after" | null;
  builtin?: boolean;
}

const ConnectionItem: Component<ConnectionItemProps> = (props) => {
  const connectionSummary = props.conn.protocol === "local"
    ? props.conn.name
    : `${props.conn.username ? `${props.conn.username}@` : ""}${props.conn.host}:${props.conn.port}`;

  return (
    <div
      class={`connection-item ${props.selected ? "selected" : ""} ${props.builtin ? "builtin" : ""} ${props.dragging ? "dragging" : ""}`}
      classList={{
        "has-color": Boolean(props.conn.color),
        "drop-before": props.dropHint === "before",
        "drop-after": props.dropHint === "after",
      }}
      style={props.conn.color ? { "--connection-color": props.conn.color } : undefined}
      data-asset-kind="connection"
      data-asset-id={props.conn.id}
      onPointerDown={event => props.onPointerDown(event, props.conn)}
      onDblClick={() => props.onConnect(props.conn)}
      onContextMenu={(e) => props.onContextMenu(e, props.conn)}
    >
      <span class={`conn-icon protocol-${props.conn.protocol}`}>
        <ProtocolIcon kind={props.conn.protocol} size={16} />
      </span>
      <span class="conn-name" title={`${props.conn.name}\n${connectionSummary}`}>{props.conn.name}</span>
    </div>
  );
};

interface ApiAssetItemProps {
  request: ApiRequestRecord;
  selected: boolean;
  onOpen: (request: ApiRequestRecord) => void;
  onContextMenu: (e: MouseEvent, request: ApiRequestRecord) => void;
  dragging: boolean;
  onPointerDown: (event: PointerEvent, request: ApiRequestRecord) => void;
  dropHint: "before" | "after" | null;
}

/** 接口请求在资产树里的行：与终端、数据库连接同一结构、同一行高、同一套指针拖拽 */
const ApiAssetItem: Component<ApiAssetItemProps> = (props) => (
  <div
    class={`connection-item ${props.selected ? "selected" : ""} ${props.dragging ? "dragging" : ""}`}
    classList={{ "drop-before": props.dropHint === "before", "drop-after": props.dropHint === "after" }}
    title={`${props.request.name}\n${props.request.method} ${props.request.url}`}
    data-asset-kind="api"
    data-asset-id={props.request.id}
    onPointerDown={event => props.onPointerDown(event, props.request)}
    onDblClick={() => props.onOpen(props.request)}
    onContextMenu={event => props.onContextMenu(event, props.request)}
  >
    <span class="conn-icon protocol-api"><ProtocolIcon kind="api" size={16} /></span>
    <span class="conn-name">{props.request.name}</span>
  </div>
);
