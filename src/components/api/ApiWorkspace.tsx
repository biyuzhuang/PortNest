import { Component, For, Index, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { Icon } from "../Icon";
import { AssetContextMenu, type AssetMenuAction } from "../AssetContextMenu";
import { ApiKvEditor } from "./ApiKvEditor";
import { ApiResponse } from "./ApiResponse";
import { apiStore, type ApiRequestSection, type ApiTab } from "../../stores/apiStore";
import { API_METHODS, type ApiAssertion, type ApiAssertionSource, type ApiAuthKind, type ApiHistoryRecord, type ApiKv, type ApiMethod } from "../../utils/apiClient";
import { feedback } from "../../stores/feedbackStore";
import { openSettingsWindow } from "../../utils/settingsWindow";
import { CODE_LANGUAGES, generateCode, type CodeLanguage } from "../../utils/apiCodegen";
import { ApiDefaultsDialog } from "./ApiDefaultsDialog";

interface Props {
  tabId: string;
}

const methodClass = (method: string) => `api-m ${method.toLowerCase()}`;

/** 标签刚被关闭时的一帧兜底，避免访问到 undefined */
const emptyTab = (): ApiTab => ({
  id: "",
  name: "",
  method: "GET",
  url: "",
  params: [],
  headers: [],
  bodyType: "none",
  body: "",
  auth: { kind: "none", token: "", username: "", password: "", key: "", value: "", location: "header" },
  assertions: [],
  dirty: false,
  requestSection: "params",
  responseSection: "body",
  sending: false,
  responseOpen: false,
});

const bodyTypes: Array<{ value: string; label: string; placeholder: string }> = [
  { value: "none", label: "无", placeholder: "" },
  { value: "json", label: "JSON", placeholder: '{\n  "name": "PortNest"\n}' },
  { value: "form", label: "表单", placeholder: "name=PortNest&env=dev" },
  { value: "text", label: "文本", placeholder: "纯文本请求体" },
];

const assertionSources: Array<{ value: ApiAssertionSource; label: string }> = [
  { value: "status", label: "状态码" },
  { value: "body", label: "响应字段" },
  { value: "duration", label: "耗时" },
];

export const ApiWorkspace: Component<Props> = (props) => {
  // 以 id 从 store 取当前标签：每次编辑都会生成新的 tab 对象，直接持有快照会读到旧值
  const tab = () => apiStore.tabs().find(item => item.id === props.tabId) ?? emptyTab();
  const patch = (value: Partial<ApiTab>) => {
    if (!props.tabId) return;
    apiStore.patchTab(props.tabId, { ...value, dirty: true });
  };

  const [methodOpen, setMethodOpen] = createSignal(false);

  // 方法下拉：点面板外或按 Esc 收起，避免面板一直挂在那里挡住请求体分区
  createEffect(() => {
    if (!methodOpen()) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest(".api-method-slot")) setMethodOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMethodOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    onCleanup(() => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    });
  });
  const [ratio, setRatio] = createSignal(0.42);
  const [envMenu, setEnvMenu] = createSignal<{ x: number; y: number } | null>(null);
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [codeOpen, setCodeOpen] = createSignal(false);
  const [defaultsOpen, setDefaultsOpen] = createSignal(false);
  const [codeLang, setCodeLang] = createSignal<CodeLanguage>("curl");
  let rootRef: HTMLDivElement | undefined;

  // 代码按当前请求 + 当前环境变量即时生成；未定义的变量保留原样并提示
  const generatedCode = createMemo(() => {
    if (!codeOpen()) return null;
    const current = tab();
    return generateCode(
      {
        method: current.method,
        url: current.url,
        params: current.params,
        headers: current.headers,
        bodyType: current.bodyType,
        body: current.body,
        auth: current.auth,
      },
      codeLang(),
      apiStore.environmentVariables(),
    );
  });

  onMount(() => {
    void apiStore.loadHistory().catch(() => undefined);
  });

  const openHistory = (record: ApiHistoryRecord) => {
    let headers: Array<{ key: string; value: string }> = [];
    try {
      headers = JSON.parse(record.response_headers || "[]");
    } catch {
      headers = [];
    }
    const draft = apiStore.openDraft({ name: record.name || record.url, method: record.method, url: record.url });
    apiStore.patchTab(draft.id, {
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
    setHistoryOpen(false);
  };

  const envMenuItems = (): AssetMenuAction[] => [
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
  ];

  const counts = () => ({
    params: tab().params.length,
    headers: tab().headers.length,
    assertions: tab().assertions.length,
    body: tab().bodyType !== "none" && tab().body.trim() ? 1 : 0,
  });

  const sections: Array<{ key: ApiRequestSection; label: string; count?: number }> = [
    { key: "params", label: "参数" },
    { key: "headers", label: "请求头" },
    { key: "body", label: "请求体" },
    { key: "auth", label: "鉴权" },
    { key: "assertions", label: "断言" },
  ];

  const sectionCount = (key: ApiRequestSection): number => {
    const value = counts()[key as keyof ReturnType<typeof counts>];
    return typeof value === "number" ? value : 0;
  };

  const switchMethod = (method: ApiMethod) => {
    setMethodOpen(false);
    patch({ method });
  };

  const save = async () => {
    try {
      await apiStore.saveTab(tab().id);
      feedback.success(tab().requestId ? "请求已更新" : "请求已保存到目录");
    } catch (error) {
      feedback.error("保存失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const send = async () => {
    if (!tab().url.trim()) {
      feedback.info("请先填写请求地址");
      return;
    }
    try {
      await apiStore.send(tab().id);
    } catch (error) {
      feedback.error("请求失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const copy = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(
      () => feedback.success(label),
      error => feedback.error("复制失败：" + error),
    );
  };

  // 上下分栏拖动：编辑区与响应各自保留最小高度，避免拖出可视区
  const startResize = (event: MouseEvent) => {
    event.preventDefault();
    if (!rootRef) return;
    const box = rootRef.getBoundingClientRect();
    const movable = box.height - 34 - 32; // 去掉请求条与分区标签
    document.body.style.userSelect = "none";
    const onMove = (move: MouseEvent) => {
      const offset = move.clientY - box.top - 34 - 32;
      setRatio(Math.max(0.18, Math.min(0.78, offset / Math.max(1, movable))));
    };
    const stop = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", stop);
      document.body.style.userSelect = "";
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", stop);
  };

  const updateAssertion = (index: number, value: Partial<ApiAssertion>) => {
    patch({ assertions: tab().assertions.map((item, position) => (position === index ? { ...item, ...value } : item)) });
  };

  const resolvedPreview = () => apiStore.resolveVariables(tab().url);
  const missingVars = () => apiStore.unresolvedVariables(tab().url);

  return (
    <div
      class="api-workspace"
      ref={element => (rootRef = element)}
      onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          void send();
        }
      }}
      onClick={event => {
        const target = event.target as HTMLElement | null;
        if (!target?.closest(".api-history-pop") && !target?.closest(".api-workspace-tools")) {
          setHistoryOpen(false);
        }
      }}
    >
      <div class="api-reqbar-shell">
        <div class="api-reqbar">
          <div class="api-url-combo">
            <div class="api-method-slot">
              <button class="api-method-btn" aria-haspopup="listbox" aria-expanded={methodOpen()} onClick={() => setMethodOpen(value => !value)}>
                <span class={methodClass(tab().method)}>{tab().method}</span>
                <Icon name="chevronDown" size={12} />
              </button>
              <Show when={methodOpen()}>
                <div class="api-method-list" role="listbox" aria-label="请求方法">
                  <For each={API_METHODS}>
                    {method => (
                      <button
                        type="button"
                        class="api-method-option"
                        classList={{ "is-on": tab().method === method }}
                        role="option"
                        aria-selected={tab().method === method}
                        onClick={() => switchMethod(method)}
                      >
                        <span class={methodClass(method)}>{method}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>

            <div class="api-url-wrap">
              <input
                class="field-flush"
                value={tab().url}
                placeholder="https://api.example.com/v1/users 或 {{baseUrl}}/v1/users"
                spellcheck={false}
                aria-label="请求地址"
                onInput={event => patch({ url: event.currentTarget.value })}
                onFocus={() => setMethodOpen(false)}
              />
              <Show when={missingVars().length > 0}>
                <span class="api-url-hint is-warn" title={`未定义的变量：${missingVars().join("、")}`}>
                  未定义 {missingVars().join("、")}
                </span>
              </Show>
              <Show when={missingVars().length === 0 && resolvedPreview() !== tab().url}>
                <span class="api-url-hint" title={resolvedPreview()}>
                  已解析变量
                </span>
              </Show>
            </div>
          </div>

          <div class="api-reqbar-actions">
            <button
              class={`api-badge-btn ${tab().dirty ? "is-dirty" : ""}`}
              title={tab().requestId ? "保存到目录（Ctrl+S）" : "保存为新请求"}
              onClick={() => void save()}
            >
              <Icon name="save" size={13} />
              <span class="api-btn-label">{tab().dirty ? "保存" : "已保存"}</span>
            </button>
            <button class={`api-send ${tab().sending ? "is-busy" : ""}`} disabled={tab().sending} onClick={() => void send()}>
              <Icon name="send" size={13} />
              <span class="api-btn-label">{tab().sending ? "发送中" : "发送"}</span>
            </button>
          </div>

          <div class="api-workspace-tools">
            <button
              class="api-badge-btn api-env-btn"
              title={`切换环境（当前：${apiStore.activeEnvironment()?.name ?? "未选择环境"}）`}
              onClick={event => {
                const rect = event.currentTarget.getBoundingClientRect();
                setEnvMenu({ x: rect.left, y: rect.bottom + 4 });
              }}
            >
              <span class={`api-dot ${apiStore.activeEnvironment() ? "is-on" : ""}`} />
              <span class="api-env-name">{apiStore.activeEnvironment()?.name ?? "未选择环境"}</span>
              <Icon name="chevronDown" size={11} />
            </button>
            <button
              class={`api-badge-btn ${historyOpen() ? "is-active" : ""}`}
              title="发送历史"
              onClick={() => setHistoryOpen(value => !value)}
            >
              <Icon name="clock" size={13} />
              <span class="api-tool-label">历史</span>
            </button>
            <button
              class={`api-badge-btn ${codeOpen() ? "is-active" : ""}`}
              title="从当前请求生成 cURL / JavaScript / Python / Java 代码"
              onClick={() => setCodeOpen(true)}
            >
              <Icon name="code" size={13} />
              <span class="api-tool-label">代码</span>
            </button>
            <button
              class={`api-badge-btn ${defaultsOpen() ? "is-active" : ""}`}
              title="查看新建请求会带入的全部默认参数"
              onClick={() => setDefaultsOpen(true)}
            >
              <Icon name="settings" size={13} />
              <span class="api-tool-label">默认参数</span>
            </button>
          </div>
        </div>

        <Show when={historyOpen()}>
          <div class="api-history-pop" onMouseDown={event => event.stopPropagation()}>
            <header>
              <strong>发送历史</strong>
              <span class="api-history-pop-actions">
                <button title="刷新" aria-label="刷新" onClick={() => void apiStore.loadHistory()}>
                  <Icon name="refresh" size={12} />
                </button>
                <button
                  title="清空历史"
                  aria-label="清空历史"
                  onClick={() => void apiStore.clearHistory().then(() => feedback.success("历史已清空"))}
                >
                  <Icon name="trash" size={12} />
                </button>
                <button title="关闭" aria-label="关闭" onClick={() => setHistoryOpen(false)}>
                  <Icon name="close" size={12} />
                </button>
              </span>
            </header>
            <div class="api-history-pop-list">
              <Show
                when={apiStore.history().length > 0}
                fallback={<div class="api-history-pop-empty">还没有发送记录</div>}
              >
                <For each={apiStore.history().slice(0, 40)}>
                  {record => (
                    <button class="api-history-row" onClick={() => openHistory(record)} title={`${record.method} ${record.url}`}>
                      <span class={`api-m ${record.method.toLowerCase()}`}>{record.method.slice(0, 4)}</span>
                      <span class="api-url-mini">{record.url.replace(/^https?:\/\//, "")}</span>
                      <span class={`api-status-mini ${record.error ? "bad" : (record.status ?? 0) < 400 ? "ok" : "warn"}`}>
                        {record.error ? "ERR" : record.status ?? "—"}
                      </span>
                    </button>
                  )}
                </For>
              </Show>
            </div>
          </div>
        </Show>
      </div>


      <Show when={envMenu()}>
        <AssetContextMenu
          x={envMenu()!.x}
          y={envMenu()!.y}
          title="切换环境"
          items={envMenuItems()}
          onClose={() => setEnvMenu(null)}
        />
      </Show>

      <div class="api-sections">
        <For each={sections}>
          {section => (
            <button
              class={`api-section ${tab().requestSection === section.key ? "is-on" : ""}`}
              onClick={() => apiStore.patchTab(tab().id, { requestSection: section.key })}
            >
              {section.label}
              <Show when={sectionCount(section.key) > 0}>
                <span class="api-n">{sectionCount(section.key)}</span>
              </Show>
            </button>
          )}
        </For>
        <div class="api-sections-right">
          <Show when={tab().dirty}>
            <span title="有未保存的修改">未保存</span>
          </Show>
          <span class="api-tag">Ctrl ↵ 发送</span>
        </div>
      </div>

      <div class="api-editor" style={{ flex: `0 0 ${(ratio() * 100).toFixed(2)}%` }}>
        <Show when={tab().requestSection === "params"}>
          <ApiKvEditor
            rows={tab().params}
            keyPlaceholder="参数名"
            valuePlaceholder="参数值，可用 {{变量}}"
            onChange={(rows: ApiKv[]) => patch({ params: rows })}
          />
          <div class="api-hint" style={{ padding: "0 12px" }}>
            <Icon name="info" size={12} />
            <span>
              这里的参数会自动拼到地址后面（不做手动编码）。
              <Show when={apiStore.activeEnvironment()}>
                {" "}当前环境「{apiStore.activeEnvironment()!.name}」共 {Object.keys(apiStore.environmentVariables()).length} 个变量。
              </Show>
            </span>
          </div>
        </Show>

        <Show when={tab().requestSection === "headers"}>
          <ApiKvEditor
            rows={tab().headers}
            keyPlaceholder="请求头"
            valuePlaceholder="值，可用 {{变量}}"
            onChange={(rows: ApiKv[]) => patch({ headers: rows })}
          />
          <div class="api-hint" style={{ padding: "0 12px" }}>
            <Icon name="info" size={12} />
            <span>Content-Type 会按「请求体」类型自动补齐，显式写了以你写的为准。</span>
          </div>
        </Show>

        <Show when={tab().requestSection === "body"}>
          <div class="api-editor-pad">
            <div class="api-bodybar">
              <div class="api-body-types" role="group" aria-label="请求体类型">
                <For each={bodyTypes}>
                  {type => (
                    <button
                      class={`api-body-type ${tab().bodyType === type.value ? "is-on" : ""}`}
                      onClick={() => patch({ bodyType: type.value })}
                    >
                      {type.label}
                    </button>
                  )}
                </For>
              </div>
              <Show when={tab().bodyType === "json"}>
                <button
                  class="api-body-format"
                  disabled={!tab().body.trim()}
                  title="按 2 空格缩进重新排版 JSON"
                  onClick={() => {
                    try {
                      patch({ body: JSON.stringify(JSON.parse(tab().body), null, 2) });
                    } catch {
                      feedback.warning("当前内容不是合法 JSON，无法美化");
                    }
                  }}
                >
                  <Icon name="sparkles" size={12} />
                  美化 JSON
                </button>
              </Show>
              <Show when={tab().bodyType === "form"}>
                <span class="api-body-tip">按 <code>key=value&amp;key=value</code> 书写</span>
              </Show>
            </div>
            <Show
              when={tab().bodyType !== "none"}
              fallback={<div class="api-hint" style={{ "margin-top": 0 }}><Icon name="info" size={12} /><span>GET / HEAD 通常不需要请求体；需要时先选一种类型。</span></div>}
            >
              <textarea
                class="api-textarea"
                value={tab().body}
                placeholder={bodyTypes.find(type => type.value === tab().bodyType)?.placeholder}
                spellcheck={false}
                onInput={event => patch({ body: event.currentTarget.value })}
              />
            </Show>
          </div>
        </Show>

        <Show when={tab().requestSection === "auth"}>
          <div class="api-editor-pad">
            <div class="api-auth-grid">
              <div class="api-field">
                <label>鉴权方式</label>
                <select
                  class="api-select"
                  value={tab().auth.kind}
                  onChange={event => patch({ auth: { ...tab().auth, kind: event.currentTarget.value as ApiAuthKind } })}
                >
                  <option value="none">无</option>
                  <option value="bearer">Bearer Token</option>
                  <option value="basic">Basic Auth</option>
                  <option value="apikey">API Key</option>
                </select>
              </div>
              <Show when={tab().auth.kind === "bearer"}>
                <div class="api-field">
                  <label>Token</label>
                  <input
                    class="api-input mono"
                    value={tab().auth.token}
                    placeholder="eyJhbGciOi… 或 {{token}}"
                    onInput={event => patch({ auth: { ...tab().auth, token: event.currentTarget.value } })}
                  />
                </div>
              </Show>
              <Show when={tab().auth.kind === "basic"}>
                <div class="api-field">
                  <label>用户名</label>
                  <input
                    class="api-input mono"
                    value={tab().auth.username}
                    onInput={event => patch({ auth: { ...tab().auth, username: event.currentTarget.value } })}
                  />
                </div>
                <div class="api-field">
                  <label>密码</label>
                  <input
                    class="api-input mono"
                    type="password"
                    value={tab().auth.password}
                    onInput={event => patch({ auth: { ...tab().auth, password: event.currentTarget.value } })}
                  />
                </div>
              </Show>
              <Show when={tab().auth.kind === "apikey"}>
                <div class="api-field">
                  <label>Key 名称</label>
                  <input
                    class="api-input mono"
                    value={tab().auth.key}
                    placeholder="X-Api-Key"
                    onInput={event => patch({ auth: { ...tab().auth, key: event.currentTarget.value } })}
                  />
                </div>
                <div class="api-field">
                  <label>Key 值</label>
                  <input
                    class="api-input mono"
                    value={tab().auth.value}
                    placeholder="{{apiKey}}"
                    onInput={event => patch({ auth: { ...tab().auth, value: event.currentTarget.value } })}
                  />
                </div>
                <div class="api-field">
                  <label>附加位置</label>
                  <select
                    class="api-select"
                    value={tab().auth.location}
                    onChange={event => patch({ auth: { ...tab().auth, location: event.currentTarget.value === "query" ? "query" : "header" } })}
                  >
                    <option value="header">请求头</option>
                    <option value="query">查询参数</option>
                  </select>
                </div>
              </Show>
              <div class="api-hint">
                <Icon name="lock" size={12} />
                <span>凭据只保存在本机加密库，不会同步到任何服务器；日志与历史里会自动脱敏显示。</span>
              </div>
            </div>
          </div>
        </Show>

        <Show when={tab().requestSection === "assertions"}>
          <div class="api-editor-pad">
            <div class="api-assert-row" style={{ color: "var(--text-3)", "font-size": "10.5px", "font-weight": 600 }}>
              <span>来源</span><span>比较</span><span>期望值</span><span>字段路径</span><span />
            </div>
            <Index each={tab().assertions}>
              {(assertion, index) => (
                <div class="api-assert-row">
                  <select
                    class="api-select"
                    value={assertion().source}
                    onChange={event => updateAssertion(index, { source: event.currentTarget.value as ApiAssertionSource })}
                  >
                    <For each={assertionSources}>{source => <option value={source.value}>{source.label}</option>}</For>
                  </select>
                  <select
                    class="api-select"
                    value={assertion().op}
                    onChange={event => updateAssertion(index, { op: event.currentTarget.value as ApiAssertion["op"] })}
                  >
                    <option value="eq">等于</option>
                    <option value="ne">不等于</option>
                    <option value="contains">包含</option>
                    <option value="lt">小于</option>
                    <option value="gt">大于</option>
                    <option value="exists">存在</option>
                  </select>
                  <input
                    class="api-input mono"
                    value={assertion().value}
                    placeholder={assertion().source === "status" ? "200" : assertion().source === "duration" ? "500" : "期望值"}
                    onInput={event => updateAssertion(index, { value: event.currentTarget.value })}
                  />
                  <input
                    class="api-input mono"
                    value={assertion().path}
                    placeholder={assertion().source === "body" ? "data.0.id" : "—"}
                    disabled={assertion().source !== "body"}
                    onInput={event => updateAssertion(index, { path: event.currentTarget.value })}
                  />
                  <button
                    class="api-kv-del"
                    style={{ opacity: 1 }}
                    aria-label="删除断言"
                    onClick={() => patch({ assertions: tab().assertions.filter((_, position) => position !== index) })}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              )}
            </Index>
            <button
              class="api-kv-add"
              style={{ "border-bottom": 0, "margin-top": "6px" }}
              onClick={() => patch({ assertions: [...tab().assertions, { source: "status", op: "eq", value: "200", path: "" }] })}
            >
              <Icon name="plus" size={12} />
              添加断言
            </button>
            <div class="api-hint">
              <Icon name="info" size={12} />
              <span>断言在收到响应后立即执行，结果显示在响应区的「断言」页签；批量运行时也会汇总。</span>
            </div>
          </div>
        </Show>
      </div>

      <div class="api-splitter" role="separator" aria-orientation="horizontal" onMouseDown={startResize} />

      <ApiResponse
        response={tab().response}
        sending={tab().sending}
        section={tab().responseSection}
        onSectionChange={section => apiStore.patchTab(tab().id, { responseSection: section })}
        onCopy={copy}
      />

      <Show when={codeOpen()}>
        <div
          class="api-code-overlay"
          onMouseDown={event => { if (event.target === event.currentTarget) setCodeOpen(false); }}
        >
          <section
            class="api-code-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="生成代码"
            tabindex={-1}
            ref={element => window.setTimeout(() => element.focus(), 0)}
            onKeyDown={event => { if (event.key === "Escape") setCodeOpen(false); }}
          >
            <header class="api-code-head">
              <div class="api-code-title">
                <Icon name="code" size={13} />
                <strong>生成代码</strong>
                <span class="api-code-target">
                  <b>{tab().method}</b>
                  {tab().url || "未填写请求地址"}
                </span>
              </div>
              <button class="api-code-close" aria-label="关闭" title="关闭" onClick={() => setCodeOpen(false)}>
                <Icon name="close" size={12} />
              </button>
            </header>

            <div class="api-code-langs" role="tablist" aria-label="代码语言">
              <For each={CODE_LANGUAGES}>
                {item => (
                  <button
                    role="tab"
                    aria-selected={codeLang() === item.value}
                    class={codeLang() === item.value ? "is-on" : ""}
                    title={item.hint}
                    onClick={() => setCodeLang(item.value)}
                  >
                    {item.label}
                  </button>
                )}
              </For>
            </div>

            <pre class="api-code-block"><code>{generatedCode()?.code ?? ""}</code></pre>

            <footer class="api-code-foot">
              <span class={`api-code-note ${generatedCode()?.unresolved.length ? "is-warn" : ""}`}>
                <Icon name={generatedCode()?.unresolved.length ? "alert" : "info"} size={12} />
                <Show
                  when={generatedCode()?.unresolved.length}
                  fallback={<span>变量已按当前环境替换，可复制后直接运行。</span>}
                >
                  <span>未定义的变量保留 <code>{"{{name}}"}</code>：{generatedCode()!.unresolved.join("、")}</span>
                </Show>
              </span>
              <button class="api-code-copy" onClick={() => copy(generatedCode()?.code ?? "", "代码已复制到剪贴板")}>
                <Icon name="copyPlus" size={12} />
                复制代码
              </button>
            </footer>
          </section>
        </div>
      </Show>

      <Show when={defaultsOpen()}>
        <ApiDefaultsDialog onClose={() => setDefaultsOpen(false)} />
      </Show>
    </div>
  );
};
