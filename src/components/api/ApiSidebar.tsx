import { Component, For, Show, createMemo, createSignal, onMount } from "solid-js";
import { Icon } from "../Icon";
import { ColorIcon } from "../ColorIcon";
import { AssetContextMenu, type AssetMenuAction } from "../AssetContextMenu";
import { apiStore } from "../../stores/apiStore";
import { feedback } from "../../stores/feedbackStore";
import { openSettingsWindow } from "../../utils/settingsWindow";
import type { ApiCollection, ApiHistoryRecord, ApiRequestRecord } from "../../utils/apiClient";

/**
 * 接口模块的侧栏：集合树 + 未保存请求 + 历史。
 *
 * 与资产树的差异只在「分组语义」，行高、图标、右键菜单、折叠交互全部沿用 Sidebar，
 * 这样从 SSH / 数据库切过来不会感觉换了一个产品。
 */

interface RowMenuState {
  x: number;
  y: number;
  kind: "collection" | "request";
  id: string;
  name: string;
}

export const ApiSidebar: Component = () => {
  const [query, setQuery] = createSignal("");
  const [collapsed, setCollapsed] = createSignal<Set<string>>(new Set());
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [editingValue, setEditingValue] = createSignal("");
  const [menu, setMenu] = createSignal<RowMenuState | null>(null);
  const [envMenu, setEnvMenu] = createSignal<{ x: number; y: number } | null>(null);
  const [historyOpen, setHistoryOpen] = createSignal(true);
  let renameInput: HTMLInputElement | undefined;

  onMount(() => {
    void apiStore.load().catch(() => undefined);
    void apiStore.loadHistory().catch(() => undefined);
  });

  const keyword = () => query().trim().toLowerCase();

  const matches = (text: string) => !keyword() || text.toLowerCase().includes(keyword());

  const visibleCollections = createMemo(() => {
    if (!keyword()) return apiStore.collections();
    return apiStore.collections().filter(item => matches(item.name));
  });

  const visibleRequests = (collectionId: string | null) => {
    const list = apiStore.requestsOf(collectionId);
    return keyword() ? list.filter(item => matches(item.name) || matches(item.url)) : list;
  };

  const rootCollections = () => visibleCollections().filter(item => (item.parent_id ?? null) === null);
  const unsavedTabs = () => apiStore.tabs().filter(tab => !tab.requestId);
  const drafts = () => unsavedTabs().filter(tab => matches(tab.name) || matches(tab.url));
  const historyRows = () => {
    const list = apiStore.history().slice(0, 24);
    return keyword()
      ? list.filter(item => matches(item.name) || matches(item.url))
      : list;
  };

  const isCollapsed = (id: string) => collapsed().has(id);
  const toggleCollapse = (id: string) =>
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const startRename = (item: { id: string; name: string }) => {
    setEditingId(item.id);
    setEditingValue(item.name);
    queueMicrotask(() => renameInput?.select());
  };

  const commitRename = async (kind: "collection" | "request", id: string) => {
    const name = editingValue().trim();
    setEditingId(null);
    if (!name) return;
    try {
      if (kind === "collection") await apiStore.renameCollection(id, name);
      else await apiStore.renameRequest(id, name);
    } catch (error) {
      feedback.error("重命名失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const openRequest = (record: ApiRequestRecord) => {
    const tab = apiStore.openSaved(record);
    void tab;
  };

  const collectionMenuItems = (item: ApiCollection): AssetMenuAction[] => [
    { label: "新建请求", icon: "plus", onSelect: () => apiStore.openNewRequestDialog(item.id, "manual") },
    { label: "新建子集合", icon: "folder", onSelect: () => void createChild(item.id) },
    { label: "重命名", icon: "edit", shortcut: "F2", onSelect: () => startRename(item) },
    { label: "在设置中编辑环境与变量", icon: "settings", separatorBefore: true, onSelect: () => void openSettingsWindow("api") },
    {
      label: "删除集合",
      icon: "trash",
      danger: true,
      separatorBefore: true,
      onSelect: () => void removeCollection(item),
    },
  ];

  const requestMenuItems = (record: ApiRequestRecord): AssetMenuAction[] => [
    { label: "打开", icon: "play", onSelect: () => openRequest(record) },
    { label: "复制一份", icon: "copyPlus", onSelect: () => void duplicate(record) },
    { label: "重命名", icon: "edit", shortcut: "F2", onSelect: () => startRename(record) },
    {
      label: "删除请求",
      icon: "trash",
      danger: true,
      separatorBefore: true,
      onSelect: () => void removeRequest(record),
    },
  ];

  const createChild = async (parentId: string | null) => {
    const name = window.prompt(parentId ? "新子集合名称" : "新集合名称");
    if (!name?.trim()) return;
    try {
      await apiStore.createCollection(name.trim(), parentId);
    } catch (error) {
      feedback.error("创建集合失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const removeCollection = async (item: ApiCollection) => {
    const confirmed = await feedback.confirm(
      `删除集合「${item.name}」？其中的请求会移动到「未分类」，不会丢失。`,
      "删除集合",
    );
    if (!confirmed) return;
    try {
      await apiStore.deleteCollection(item.id);
      feedback.success("集合已删除");
    } catch (error) {
      feedback.error("删除失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const removeRequest = async (record: ApiRequestRecord) => {
    const confirmed = await feedback.confirm(`删除请求「${record.name}」？历史记录会保留。`, "删除请求");
    if (!confirmed) return;
    try {
      await apiStore.deleteRequest(record.id);
      feedback.success("请求已删除");
    } catch (error) {
      feedback.error("删除失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const duplicate = async (record: ApiRequestRecord) => {
    try {
      await apiStore.duplicateRequest(record);
      feedback.success("已复制一份");
    } catch (error) {
      feedback.error("复制失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const openHistory = (record: ApiHistoryRecord) => {
    let headers: Array<{ key: string; value: string }> = [];
    try {
      headers = JSON.parse(record.response_headers || "[]");
    } catch {
      headers = [];
    }
    const tab = apiStore.openDraft({
      name: record.name || record.url,
      method: record.method,
      url: record.url,
    });
    apiStore.patchTab(tab.id, {
      responseOpen: true,
      response: {
        history_id: record.id,
        status: record.status ?? null,
        status_text: "",
        headers,
        body: record.response_body,
        size: record.size,
        duration_ms: record.duration_ms,
        resolved_url: record.url,
        request_method: record.method,
        resolved_headers: [],
        error: record.error ?? null,
        truncated: false,
        assertions: [],
      },
    });
  };

  const renderRequestRow = (record: ApiRequestRecord, depth: number) => {
    const active = () => apiStore.tabs().some(tab => tab.requestId === record.id && tab.id === apiStore.activeTabId());
    return (
      <div
        class={`api-row is-request ${active() ? "is-active" : ""}`}
        style={{ "padding-left": `${8 + depth * 14}px` }}
        onClick={() => openRequest(record)}
        onContextMenu={event => {
          event.preventDefault();
          event.stopPropagation();
          setMenu({ x: event.clientX, y: event.clientY, kind: "request", id: record.id, name: record.name });
        }}
        title={`${record.method} ${record.url}`}
      >
        <span class={`api-m ${record.method.toLowerCase()}`}>{record.method.slice(0, 4)}</span>
        <Show
          when={editingId() === record.id}
          fallback={<span class="api-name">{record.name}</span>}
        >
          <input
            ref={element => (renameInput = element)}
            class="api-kv-input"
            style={{ height: "20px", "min-height": "20px" }}
            value={editingValue()}
            onInput={event => setEditingValue(event.currentTarget.value)}
            onClick={event => event.stopPropagation()}
            onBlur={() => void commitRename("request", record.id)}
            onKeyDown={event => {
              if (event.key === "Enter") void commitRename("request", record.id);
              if (event.key === "Escape") setEditingId(null);
            }}
          />
        </Show>
      </div>
    );
  };

  const renderCollection = (item: ApiCollection, depth: number) => {
    const requests = () => visibleRequests(item.id);
    const children = () => visibleCollections().filter(child => child.parent_id === item.id);
    const total = () => requests().length;
    return (
      <div>
        <div
          class="api-row"
          style={{ "padding-left": `${4 + depth * 14}px` }}
          onClick={() => toggleCollapse(item.id)}
          onContextMenu={event => {
            event.preventDefault();
            event.stopPropagation();
            setMenu({ x: event.clientX, y: event.clientY, kind: "collection", id: item.id, name: item.name });
          }}
        >
          <span class={`api-caret ${isCollapsed(item.id) ? "" : "is-open"}`}>
            <Icon name="chevronRight" size={12} />
          </span>
          <ColorIcon name={isCollapsed(item.id) ? "folder" : "folderOpen"} size={14} />
          <Show
            when={editingId() === item.id}
            fallback={<span class="api-name">{item.name}</span>}
          >
            <input
              ref={element => (renameInput = element)}
              class="api-kv-input"
              style={{ height: "20px", "min-height": "20px" }}
              value={editingValue()}
              onInput={event => setEditingValue(event.currentTarget.value)}
              onClick={event => event.stopPropagation()}
              onBlur={() => void commitRename("collection", item.id)}
              onKeyDown={event => {
                if (event.key === "Enter") void commitRename("collection", item.id);
                if (event.key === "Escape") setEditingId(null);
              }}
            />
          </Show>
          <span class="api-meta">{total()}</span>
          <span class="api-actions">
            <button
              title="新建请求"
              aria-label="新建请求"
              onClick={event => {
                event.stopPropagation();
                apiStore.openNewRequestDialog(item.id, "manual");
              }}
            >
              <Icon name="plus" size={12} />
            </button>
          </span>
        </div>
        <Show when={!isCollapsed(item.id)}>
          <For each={children()}>{child => renderCollection(child, depth + 1)}</For>
          <For each={requests()}>{record => renderRequestRow(record, depth + 1)}</For>
        </Show>
      </div>
    );
  };

  const activeEnvLabel = () => apiStore.activeEnvironment()?.name ?? "未选择环境";
  const envCount = () => Object.keys(apiStore.environmentVariables()).length;

  return (
    <div class="asset-sidebar api-sidebar">
      <div class="sidebar-header">
        <strong>接口集合</strong>
        <div class="sidebar-header-actions">
          <button title="搜索请求" onClick={() => document.querySelector<HTMLInputElement>(".api-sidebar-search")?.focus()}>
            <Icon name="search" />
          </button>
          <button title="新建请求" onClick={() => apiStore.openNewRequestDialog(null, "manual")}>
            <Icon name="plus" />
          </button>
          <button title="新建集合" onClick={() => void createChild(null)}>
            <Icon name="folder" />
          </button>
          <button title="从 cURL 导入" onClick={() => apiStore.openNewRequestDialog(null, "curl")}>
            <Icon name="code" />
          </button>
          <button title="刷新" onClick={() => void apiStore.load(true)}>
            <Icon name="refresh" />
          </button>
        </div>
      </div>

      <div class="sidebar-search">
        <div class="search-wrapper">
          <span class="search-icon"><Icon name="search" /></span>
          <input
            class="search-input field-flush api-sidebar-search"
            value={query()}
            placeholder="筛选集合、请求与历史"
            onInput={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === "Escape") setQuery("");
            }}
          />
        </div>
      </div>

      <div class="api-scroll">
        <div class="api-group">集合</div>
        <Show
          when={apiStore.collections().length > 0}
          fallback={
            <div class="api-row is-empty" style={{ "padding-left": "10px" }}>
              还没有集合，点上方 + 新建
            </div>
          }
        >
          <For each={rootCollections()}>{item => renderCollection(item, 0)}</For>
        </Show>

        <Show when={visibleRequests(null).length > 0}>
          <div class="api-group">未分类</div>
          <For each={visibleRequests(null)}>{record => renderRequestRow(record, 0)}</For>
        </Show>

        <Show when={drafts().length > 0}>
          <div class="api-group">未保存的请求</div>
          <For each={drafts()}>
            {tab => (
              <div
                class={`api-row is-request ${apiStore.activeTabId() === tab.id ? "is-active" : ""}`}
                style={{ "padding-left": "8px" }}
                onClick={() => apiStore.setActiveTabId(tab.id)}
                title={tab.url || "尚未填写地址"}
              >
                <span class={`api-m ${tab.method.toLowerCase()}`}>{tab.method.slice(0, 4)}</span>
                <span class="api-name">{tab.name || "未命名请求"}</span>
                <span class="api-meta">草稿</span>
              </div>
            )}
          </For>
        </Show>

        <div class="api-group" style={{ cursor: "pointer" }} onClick={() => setHistoryOpen(value => !value)}>
          <span class={`api-caret ${historyOpen() ? "is-open" : ""}`} style={{ "margin-left": "-2px" }}>
            <Icon name="chevronRight" size={10} />
          </span>
          历史
          <span style={{ "margin-left": "auto", "text-transform": "none", "letter-spacing": 0 }}>
            {apiStore.history().length > 0 ? (
              <button
                class="api-kv-del"
                style={{ opacity: 1, width: "16px", height: "16px", display: "inline-grid" }}
                title="清空历史"
                aria-label="清空历史"
                onClick={event => {
                  event.stopPropagation();
                  void apiStore.clearHistory().then(() => feedback.success("历史已清空"));
                }}
              >
                <Icon name="trash" size={11} />
              </button>
            ) : null}
          </span>
        </div>
        <Show when={historyOpen()}>
          <Show
            when={historyRows().length > 0}
            fallback={<div class="api-row is-empty" style={{ "padding-left": "10px" }}>还没有发送记录</div>}
          >
            <For each={historyRows()}>
              {record => (
                <div class="api-history-row" onClick={() => openHistory(record)} title={`${record.method} ${record.url}`}>
                  <span class={`api-m ${record.method.toLowerCase()}`}>{record.method.slice(0, 4)}</span>
                  <span class="api-url-mini">{record.url.replace(/^https?:\/\//, "")}</span>
                  <span class={`api-status-mini ${record.error ? "bad" : (record.status ?? 0) < 400 ? "ok" : "warn"}`}>
                    {record.error ? "ERR" : record.status ?? "—"}
                  </span>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </div>

      <div class="api-envbar">
        <button
          class="api-env-pill"
          title="切换环境"
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect();
            setEnvMenu({ x: rect.left, y: rect.top - 6 });
          }}
        >
          <span class={`api-dot ${apiStore.activeEnvironment() ? "is-on" : ""}`} />
          环境 <b>{activeEnvLabel()}</b>
          <Icon name="chevronUp" size={10} />
        </button>
        <span class="api-env-count">{envCount()} 个变量</span>
      </div>

      <Show when={menu()}>
        <AssetContextMenu
          x={menu()!.x}
          y={menu()!.y}
          title={menu()!.name}
          items={
            menu()!.kind === "collection"
              ? collectionMenuItems(apiStore.collections().find(item => item.id === menu()!.id)!)
              : requestMenuItems(apiStore.requests().find(item => item.id === menu()!.id)!)
          }
          onClose={() => setMenu(null)}
        />
      </Show>

      <Show when={envMenu()}>
        <AssetContextMenu
          x={envMenu()!.x}
          y={envMenu()!.y}
          title="切换环境"
          items={[
            ...apiStore.environments().map(environment => ({
              label: environment.name,
              icon: "globe" as const,
              current: environment.active,
              onSelect: () => {
                void apiStore.activateEnvironment(environment.id).then(() => feedback.success(`已切换到「${environment.name}」`));
              },
            })),
            {
              label: "不使用环境",
              icon: "close" as const,
              current: !apiStore.activeEnvironment(),
              separatorBefore: apiStore.environments().length > 0,
              onSelect: () => void apiStore.activateEnvironment(null),
            },
            {
              label: "编辑环境与变量…",
              icon: "settings" as const,
              separatorBefore: true,
              onSelect: () => void openSettingsWindow("api"),
            },
          ]}
          onClose={() => setEnvMenu(null)}
        />
      </Show>
    </div>
  );
};
