import { Component, For, Show, createSignal } from "solid-js";
import { Icon } from "../Icon";
import { ApiKvEditor } from "./ApiKvEditor";
import { ApiResponse } from "./ApiResponse";
import { apiStore, type ApiRequestSection, type ApiTab } from "../../stores/apiStore";
import { API_METHODS, type ApiAssertion, type ApiAssertionSource, type ApiAuthKind, type ApiKv, type ApiMethod } from "../../utils/apiClient";
import { feedback } from "../../stores/feedbackStore";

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
  const [ratio, setRatio] = createSignal(0.42);
  let rootRef: HTMLDivElement | undefined;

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
      feedback.success(tab().requestId ? "请求已更新" : "请求已保存到集合");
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
    >
      <div class="api-reqbar">
        <div style={{ position: "relative" }}>
          <button class="api-method-btn" aria-haspopup="listbox" aria-expanded={methodOpen()} onClick={() => setMethodOpen(value => !value)}>
            <span class={methodClass(tab().method)}>{tab().method}</span>
            <Icon name="chevronDown" size={12} />
          </button>
          <Show when={methodOpen()}>
            <div class="api-seg" style={{ position: "absolute", top: "34px", left: 0, "z-index": 40, display: "grid", width: "132px", background: "var(--surface-raised, var(--surface-base))", border: "1px solid var(--line)", "box-shadow": "var(--ui-menu-shadow, 0 8px 24px rgba(0,0,0,.16))" }} role="listbox">
              <For each={API_METHODS}>
                {method => (
                  <button
                    class={tab().method === method ? "is-on" : ""}
                    style={{ height: "26px", "justify-content": "flex-start", "text-align": "left" }}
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

        <button
          class={`api-badge-btn ${tab().dirty ? "is-dirty" : ""}`}
          title={tab().requestId ? "保存到集合（Ctrl+S）" : "保存为新请求"}
          onClick={() => void save()}
        >
          <Icon name="save" size={13} />
          {tab().dirty ? "保存" : "已保存"}
        </button>
        <button class={`api-send ${tab().sending ? "is-busy" : ""}`} disabled={tab().sending} onClick={() => void send()}>
          <Icon name="send" size={13} />
          {tab().sending ? "发送中" : "发送"}
        </button>
      </div>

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
              <For each={bodyTypes}>
                {type => (
                  <button
                    class={`api-chip ${tab().bodyType === type.value ? "is-on" : ""}`}
                    onClick={() => patch({ bodyType: type.value })}
                  >
                    {type.label}
                  </button>
                )}
              </For>
              <Show when={tab().bodyType === "json" && tab().body.trim()}>
                <button
                  class="api-chip"
                  style={{ "margin-left": "auto" }}
                  onClick={() => {
                    try {
                      patch({ body: JSON.stringify(JSON.parse(tab().body), null, 2) });
                    } catch {
                      feedback.info("当前内容不是合法 JSON，无法格式化");
                    }
                  }}
                >
                  美化
                </button>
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
            <For each={tab().assertions}>
              {(assertion, index) => (
                <div class="api-assert-row">
                  <select
                    class="api-select"
                    value={assertion.source}
                    onChange={event => updateAssertion(index(), { source: event.currentTarget.value as ApiAssertionSource })}
                  >
                    <For each={assertionSources}>{source => <option value={source.value}>{source.label}</option>}</For>
                  </select>
                  <select
                    class="api-select"
                    value={assertion.op}
                    onChange={event => updateAssertion(index(), { op: event.currentTarget.value as ApiAssertion["op"] })}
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
                    value={assertion.value}
                    placeholder={assertion.source === "status" ? "200" : assertion.source === "duration" ? "500" : "期望值"}
                    onInput={event => updateAssertion(index(), { value: event.currentTarget.value })}
                  />
                  <input
                    class="api-input mono"
                    value={assertion.path}
                    placeholder={assertion.source === "body" ? "data.0.id" : "—"}
                    disabled={assertion.source !== "body"}
                    onInput={event => updateAssertion(index(), { path: event.currentTarget.value })}
                  />
                  <button
                    class="api-kv-del"
                    style={{ opacity: 1 }}
                    aria-label="删除断言"
                    onClick={() => patch({ assertions: tab().assertions.filter((_, position) => position !== index()) })}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              )}
            </For>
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
    </div>
  );
};
