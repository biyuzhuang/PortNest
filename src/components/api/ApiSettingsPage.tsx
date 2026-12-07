import { Component, For, Show, createMemo, createSignal, onMount } from "solid-js";
import { Icon } from "../Icon";
import { ApiKvEditor } from "./ApiKvEditor";
import { apiStore } from "../../stores/apiStore";
import { getApiSettings, setApiSettings, type ApiSettings } from "../../utils/apiSettings";
import { API_METHODS, parseKvList, type ApiKv } from "../../utils/apiClient";
import {
  API_BODY_TYPES,
  API_REQUEST_DEFAULTS,
  hasRequestDefaultsOverride,
  isRequestDefaultOverridden,
  requestDefaults,
  resetRequestDefaults,
  updateRequestDefaults,
} from "../../utils/apiRequestDefaults";
import { feedback } from "../../stores/feedbackStore";

/** 设置页 · 接口调用：请求默认值 + 环境与变量 */
export const ApiSettingsPage: Component = () => {
  const [settings, setSettings] = createSignal<ApiSettings>(getApiSettings());
  const [selectedEnvId, setSelectedEnvId] = createSignal<string | null>(null);
  const [envName, setEnvName] = createSignal("");
  const [envVariables, setEnvVariables] = createSignal<ApiKv[]>([]);
  const [dirty, setDirty] = createSignal(false);

  onMount(() => {
    void apiStore.load(true).then(() => {
      const active = apiStore.environments().find(item => item.active) ?? apiStore.environments()[0];
      if (active) selectEnvironment(active.id);
    }).catch(error => feedback.error("读取接口环境失败：" + String(error)));
  });

  const selectEnvironment = (id: string) => {
    const environment = apiStore.environments().find(item => item.id === id);
    if (!environment) return;
    setSelectedEnvId(id);
    setEnvName(environment.name);
    setEnvVariables(parseKvList(environment.variables));
    setDirty(false);
  };

  const update = <K extends keyof ApiSettings>(key: K, value: ApiSettings[K]) => {
    const next = { ...settings(), [key]: value };
    setSettings(next);
    setApiSettings(next);
  };

  const createEnvironment = async () => {
    try {
      const record = await apiStore.saveEnvironment({
        name: `环境 ${apiStore.environments().length + 1}`,
        variables: [{ key: "baseUrl", value: "https://api.example.com", enabled: true }],
        active: apiStore.environments().length === 0,
      });
      selectEnvironment(record.id);
    } catch (error) {
      feedback.error("新建环境失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const saveEnvironment = async () => {
    const id = selectedEnvId();
    if (!id) return;
    try {
      await apiStore.saveEnvironment({
        id,
        name: envName().trim() || "未命名环境",
        variables: envVariables(),
        active: Boolean(apiStore.environments().find(item => item.id === id)?.active),
      });
      setDirty(false);
      feedback.success("环境已保存");
    } catch (error) {
      feedback.error("保存失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const deleteEnvironment = async (id: string) => {
    const environment = apiStore.environments().find(item => item.id === id);
    if (!environment) return;
    const confirmed = await feedback.confirm(`删除环境「${environment.name}」？其中的变量会一并删除。`, "删除环境");
    if (!confirmed) return;
    try {
      await apiStore.deleteEnvironment(id);
      setSelectedEnvId(null);
      const next = apiStore.environments()[0];
      if (next) selectEnvironment(next.id);
      feedback.success(`已删除环境「${environment.name}」`);
    } catch (error) {
      feedback.error("删除失败：" + String(error instanceof Error ? error.message : error));
    }
  };

  const parsedCount = createMemo(() => envVariables().filter(row => row.key.trim()).length);
  const envActive = () => Boolean(apiStore.environments().find(item => item.id === selectedEnvId())?.active);

  // 每一项都把「系统默认是什么」直接写在旁边，用户不必去翻代码；
  // 默认值从 API_REQUEST_DEFAULTS 计算，改系统默认时这里自动跟着变。
  const systemDefaults = createMemo(() => ({
    headers: API_REQUEST_DEFAULTS.headers.map(row => `${row.key}: ${row.value}`).join(" · ") || "无",
    params: API_REQUEST_DEFAULTS.params.map(row => `${row.key}=${row.value}`).join("；") || "无",
    body: API_REQUEST_DEFAULTS.body.trim() ? API_REQUEST_DEFAULTS.body : "空",
    bodyType: API_BODY_TYPES.find(item => item.value === API_REQUEST_DEFAULTS.bodyType)?.label ?? API_REQUEST_DEFAULTS.bodyType,
  }));

  const restoreField = (field: "method" | "params" | "headers" | "bodyType" | "body") => resetRequestDefaults([field]);

  return (
    <div class="settings-page api-settings-page">
      <div class="settings-page-heading">
        <h2>接口调用</h2>
        <p>HTTP 请求默认参数与可复用变量。请求全部由本机发出，不经过云端。</p>
        <span class="api-settings-scope">仅本机</span>
      </div>

      <div class="settings-grid">
        <div class="settings-card">
          <div class="settings-card-title"><strong>请求默认值</strong><span>每次发送都会使用这些设置</span></div>

          <label>
            <span><b>超时时间</b><small>单个请求的最长等待时间</small></span>
            <span class="api-inline">
              <input
                type="number"
                min="1000"
                step="1000"
                value={settings().timeoutMs}
                style={{ width: "96px", "text-align": "right" }}
                onChange={event => update("timeoutMs", Math.max(1000, Number(event.currentTarget.value) || 30000))}
              />
              <em style={{ "font-style": "normal", color: "var(--text-3)" }}>ms</em>
            </span>
          </label>

          <label>
            <span><b>校验 HTTPS 证书</b><small>内网自签名证书可临时关闭</small></span>
            <button
              type="button"
              class={`settings-switch ${settings().verifyTls ? "on" : ""}`}
              role="switch"
              aria-checked={settings().verifyTls}
              onClick={() => update("verifyTls", !settings().verifyTls)}
            ><span /></button>
          </label>

          <label>
            <span><b>自动跟随跳转</b><small>关闭后 3xx 响应会直接展示</small></span>
            <button
              type="button"
              class={`settings-switch ${settings().followRedirects ? "on" : ""}`}
              role="switch"
              aria-checked={settings().followRedirects}
              onClick={() => update("followRedirects", !settings().followRedirects)}
            ><span /></button>
          </label>

          <label>
            <span><b>历史保留条数</b><small>超出后只在列表中截断，不删除库内数据</small></span>
            <input
              type="number"
              min="20"
              max="500"
              step="10"
              value={settings().maxHistory}
              style={{ width: "96px", "text-align": "right" }}
              onChange={event => update("maxHistory", Math.min(500, Math.max(20, Number(event.currentTarget.value) || 100)))}
            />
          </label>
        </div>

        <div class="settings-card">
          <div class="settings-card-title"><strong>代理与网络</strong><span>只影响接口请求，不影响 SSH / 数据库</span></div>
          <label>
            <span><b>代理地址</b><small>留空直连，例如 http://127.0.0.1:7897</small></span>
            <input
              class="api-input mono"
              value={settings().proxy}
              placeholder="http://127.0.0.1:7897"
              style={{ width: "100%", "max-width": "260px", "font-size": "11.5px" }}
              onInput={event => update("proxy", event.currentTarget.value)}
            />
          </label>
          <label>
            <span><b>删除前二次确认</b><small>删除目录 / 请求时先确认</small></span>
            <button
              type="button"
              class={`settings-switch ${settings().confirmDelete ? "on" : ""}`}
              role="switch"
              aria-checked={settings().confirmDelete}
              onClick={() => update("confirmDelete", !settings().confirmDelete)}
            ><span /></button>
          </label>
          <p class="settings-appearance-note">
            证书校验、代理与超时都会随请求一起下发给 Rust 侧的 HTTP 客户端；WebView 不直接发起请求，因此不受页面 CORS 限制。
          </p>
        </div>
      </div>

      <div class="settings-grid settings-grid-single" style={{ "margin-top": "14px" }}>
        <div class="settings-card">
          <div class="settings-card-title">
            <strong>新建请求默认值</strong>
            <span>新建请求时自动带入，未改动的项使用系统默认值</span>
          </div>

          <div class="api-defaults">
            <div class="api-defaults-row">
              <div class="api-defaults-copy">
                <b>默认请求方法</b>
                <small>系统默认 {API_REQUEST_DEFAULTS.method}</small>
              </div>
              <select
                value={requestDefaults().method}
                onChange={event => updateRequestDefaults({ method: event.currentTarget.value })}
              >
                <For each={API_METHODS}>{item => <option value={item}>{item}</option>}</For>
              </select>
              <Show when={isRequestDefaultOverridden("method")}>
                <button class="api-defaults-reset" onClick={() => restoreField("method")}>恢复默认</button>
              </Show>
            </div>

            <div class="api-defaults-row">
              <div class="api-defaults-copy">
                <b>默认请求体类型</b>
                <small>系统默认 {systemDefaults().bodyType}</small>
              </div>
              <select
                value={requestDefaults().bodyType}
                onChange={event => updateRequestDefaults({ bodyType: event.currentTarget.value })}
              >
                <For each={API_BODY_TYPES}>{item => <option value={item.value}>{item.label}</option>}</For>
              </select>
              <Show when={isRequestDefaultOverridden("bodyType")}>
                <button class="api-defaults-reset" onClick={() => restoreField("bodyType")}>恢复默认</button>
              </Show>
            </div>

            <div class="api-defaults-block">
              <header class="api-defaults-head">
                <div class="api-defaults-copy">
                  <b>默认请求头</b>
                  <small>系统默认 {systemDefaults().headers}</small>
                  <small>请求体为 JSON / 表单时，再按类型自动补一条 Content-Type</small>
                </div>
                <Show when={isRequestDefaultOverridden("headers")}>
                  <span class="api-defaults-tag is-custom">已自定义</span>
                  <button class="api-defaults-reset" onClick={() => restoreField("headers")}>恢复默认</button>
                </Show>
              </header>
              <div class="api-settings-table">
                <ApiKvEditor
                  rows={requestDefaults().headers}
                  onChange={rows => updateRequestDefaults({ headers: rows })}
                  keyPlaceholder="请求头"
                  valuePlaceholder="值，可用 {{变量}}"
                />
              </div>
            </div>

            <div class="api-defaults-block">
              <header class="api-defaults-head">
                <div class="api-defaults-copy">
                  <b>默认查询参数</b>
                  <small>系统默认 {systemDefaults().params}</small>
                </div>
                <Show when={isRequestDefaultOverridden("params")}>
                  <span class="api-defaults-tag is-custom">已自定义</span>
                  <button class="api-defaults-reset" onClick={() => restoreField("params")}>恢复默认</button>
                </Show>
              </header>
              <div class="api-settings-table">
                <ApiKvEditor
                  rows={requestDefaults().params}
                  onChange={rows => updateRequestDefaults({ params: rows })}
                  keyPlaceholder="参数名"
                  valuePlaceholder="值，可用 {{变量}}"
                />
              </div>
            </div>

            <div class="api-defaults-block">
              <header class="api-defaults-head">
                <div class="api-defaults-copy">
                  <b>默认请求体</b>
                  <small>系统默认 {systemDefaults().body}；请求体类型为「无」时不发送</small>
                </div>
                <Show when={isRequestDefaultOverridden("body")}>
                  <span class="api-defaults-tag is-custom">已自定义</span>
                  <button class="api-defaults-reset" onClick={() => restoreField("body")}>恢复默认</button>
                </Show>
              </header>
              <textarea
                class="api-defaults-body"
                value={requestDefaults().body}
                placeholder={API_REQUEST_DEFAULTS.body || "系统默认为空"}
                spellcheck={false}
                onInput={event => updateRequestDefaults({ body: event.currentTarget.value })}
              />
            </div>

            <div class="api-env-actions">
              <p class="settings-appearance-note">
                这些值只决定「新建请求」的初始内容，已保存的请求不会被改写；鉴权与断言默认不预置，可在请求页按需添加。
              </p>
              <span class="api-env-buttons">
                <button
                  class="settings-inline-button"
                  disabled={!hasRequestDefaultsOverride()}
                  onClick={() => resetRequestDefaults()}
                >
                  全部恢复默认
                </button>
              </span>
            </div>
          </div>
        </div>
      </div>

      <div class="settings-grid settings-grid-single" style={{ "margin-top": "14px" }}>
        <div class="settings-card">
          <div class="settings-card-title">
            <strong>环境与变量</strong>
            <span>在地址、请求头、请求体中用 <code>{"{{变量名}}"}</code> 引用</span>
          </div>

          <div class="api-env-tabs">
            <For each={apiStore.environments()}>
              {environment => (
                <button
                  class={`api-chip ${selectedEnvId() === environment.id ? "is-on" : ""}`}
                  onClick={() => selectEnvironment(environment.id)}
                >
                  <Show when={environment.active}><span class="api-dot is-on" style={{ "margin-right": "5px", display: "inline-block" }} /></Show>
                  {environment.name}
                </button>
              )}
            </For>
            <button class="api-chip" onClick={() => void createEnvironment()}>
              <Icon name="plus" size={11} /> 新建环境
            </button>
          </div>

          <Show
            when={selectedEnvId()}
            fallback={
              <p class="settings-appearance-note" style={{ "margin-top": "10px" }}>
                还没有环境。建一个「本地」或「测试」环境，把 baseUrl、token 这类值放进去，请求里写 <code>{"{{baseUrl}}"}</code> 就能复用。
              </p>
            }
          >
            <div class="api-env-editor">
              <div class="api-env-head">
                <input
                  class="api-input"
                  value={envName()}
                  style={{ width: "220px" }}
                  onInput={event => { setEnvName(event.currentTarget.value); setDirty(true); }}
                />
                <button
                  type="button"
                  class={`api-env-active ${envActive() ? "is-on" : ""}`}
                  title={envActive() ? "点击取消当前环境" : "把这个环境设为当前环境"}
                  onClick={() => {
                    const id = selectedEnvId();
                    if (id) void apiStore.activateEnvironment(envActive() ? null : id);
                  }}
                >
                  <Icon name={envActive() ? "check" : "power"} size={11} />
                  {envActive() ? "当前环境" : "设为当前环境"}
                </button>
                <span class="api-env-count-hint">{parsedCount()} 个变量</span>
                <Show when={dirty()}>
                  <span class="api-env-dirty">未保存</span>
                </Show>
              </div>
              <div class="api-settings-table">
                <ApiKvEditor
                  rows={envVariables()}
                  onChange={rows => { setEnvVariables(rows); setDirty(true); }}
                  keyPlaceholder="变量名"
                  valuePlaceholder="值"
                />
              </div>
              <div class="api-env-actions">
                <p class="settings-appearance-note">
                  变量只存在本机数据库；请求历史里保存的是已替换后的地址，敏感值请用环境变量而非直接写在请求里。
                </p>
                <span class="api-env-buttons">
                  <button class="settings-inline-button danger" onClick={() => void deleteEnvironment(selectedEnvId()!)}>删除环境</button>
                  <button class="settings-inline-button primary" disabled={!dirty()} onClick={() => void saveEnvironment()}>保存</button>
                </span>
              </div>
            </div>
          </Show>
        </div>
      </div>
    </div>
  );
};
