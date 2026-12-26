import { Component, For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { api, type ConnectionRecord, type TunnelRule, type TunnelRuntimeInfo } from "../utils/api";
import { TUNNEL_TYPE_LABEL, parseTunnelRules, tunnelEndpoint, tunnelHostPort, tunnelMappingText } from "../utils/tunnel";
import { Icon } from "./Icon";

interface TunnelPanelProps {
  connection: ConnectionRecord;
  onClose: () => void;
  /** 打开连接编辑并定位到「隧道」页签 */
  onEditConnection?: (connection: ConnectionRecord) => void;
  /** 隧道状态变化后通知外层刷新全局运行列表 */
  onChanged?: () => void;
}

interface TunnelItem {
  rule: TunnelRule;
  runtime?: TunnelRuntimeInfo;
}

interface TunnelGroup {
  key: "running" | "error" | "stopped";
  title: string;
  items: TunnelItem[];
}

export const TunnelPanel: Component<TunnelPanelProps> = (props) => {
  const [runtimes, setRuntimes] = createSignal<TunnelRuntimeInfo[]>([]);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [message, setMessage] = createSignal<string | null>(null);
  const [copiedRuleId, setCopiedRuleId] = createSignal<string | null>(null);
  const rules = createMemo(() => parseTunnelRules(props.connection));
  let refreshTimer: number | undefined;
  let messageTimer: number | undefined;
  let copiedTimer: number | undefined;

  const refresh = async (connectionId = props.connection.id) => {
    try { setRuntimes(await api.listTunnels(connectionId)); }
    catch (reason) { setError(String(reason)); }
  };

  createEffect(() => {
    // 连接切换时清空旧状态并重新拉取运行信息
    const connectionId = props.connection.id;
    setRuntimes([]);
    setBusy(null);
    setError(null);
    setMessage(null);
    setCopiedRuleId(null);
    void refresh(connectionId);
  });

  // 非模态侧滑面板不接管焦点，Esc 在窗口层面监听；若上层还有模态框或菜单，
  // 先把 Esc 让给它们处理。
  const handleWindowKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (document.querySelector('[aria-modal="true"], .app-menu-overlay, .tab-context-menu-overlay, .hexhub-context-overlay, .file-options-overlay')) return;
    event.preventDefault();
    props.onClose();
  };

  onMount(() => {
    refreshTimer = window.setInterval(() => { if (busy() === null) void refresh(); }, 1500);
    window.addEventListener("keydown", handleWindowKeyDown);
  });
  onCleanup(() => {
    if (refreshTimer !== undefined) window.clearInterval(refreshTimer);
    if (messageTimer !== undefined) window.clearTimeout(messageTimer);
    if (copiedTimer !== undefined) window.clearTimeout(copiedTimer);
    window.removeEventListener("keydown", handleWindowKeyDown);
  });

  const runtimeFor = (ruleId: string) => runtimes().find(runtime => runtime.rule_id === ruleId && runtime.status !== "stopped");
  const runningCount = createMemo(() => runtimes().filter(item => item.status === "running").length);
  const errorCount = createMemo(() => rules().filter(rule => runtimeFor(rule.id)?.status === "error").length);
  const anyBusy = () => busy() !== null;
  const isBusy = (ruleId: string, action: string) => busy() === `${ruleId}:${action}`;

  const groups = createMemo<TunnelGroup[]>(() => {
    const items: TunnelItem[] = rules().map(rule => ({ rule, runtime: runtimeFor(rule.id) }));
    const running = items.filter(item => item.runtime && item.runtime.status !== "error");
    const errored = items.filter(item => item.runtime?.status === "error");
    const stopped = items.filter(item => !item.runtime);
    return [
      { key: "running" as const, title: "运行中", items: running },
      { key: "error" as const, title: "异常", items: errored },
      { key: "stopped" as const, title: "已停止", items: stopped },
    ].filter(group => group.items.length > 0);
  });

  const flashMessage = (text: string) => {
    setMessage(text);
    if (messageTimer !== undefined) window.clearTimeout(messageTimer);
    messageTimer = window.setTimeout(() => setMessage(null), 4000);
  };

  const openEditor = () => {
    if (!props.onEditConnection) return;
    props.onEditConnection(props.connection);
  };

  const start = async (rule: TunnelRule) => {
    setBusy(`${rule.id}:start`); setError(null); setMessage(null);
    try {
      await api.startTunnel(props.connection.id, rule.id);
      await refresh();
      props.onChanged?.();
    } catch (reason) {
      setError(`${rule.name || "隧道"}启动失败：${String(reason)}`);
      await refresh();
    } finally { setBusy(null); }
  };

  const stop = async (runtime: TunnelRuntimeInfo) => {
    setBusy(`${runtime.rule_id}:stop`); setError(null); setMessage(null);
    try {
      await api.stopTunnel(runtime.id);
      await refresh();
      props.onChanged?.();
    } catch (reason) {
      setError(`停止失败：${String(reason)}`);
    } finally { setBusy(null); }
  };

  const test = async (rule: TunnelRule) => {
    setBusy(`${rule.id}:test`); setError(null); setMessage(null);
    let tempRuntime: TunnelRuntimeInfo | undefined;
    try {
      // 运行中直接探测现有监听；未启动时临时拉起一条、测完释放
      let probeRuntime = runtimeFor(rule.id);
      if (!probeRuntime) {
        tempRuntime = await api.startTunnel(props.connection.id, rule.id);
        probeRuntime = tempRuntime;
      }
      const result = await api.probeTunnel(probeRuntime.id, props.connection.host, props.connection.port);
      flashMessage(`${rule.name || "隧道"}测试成功：${result}${tempRuntime ? "；测试监听已释放" : ""}`);
    } catch (reason) {
      setError(`测试失败：${String(reason)}`);
    } finally {
      if (tempRuntime) await api.stopTunnel(tempRuntime.id).catch(() => undefined);
      await refresh();
      props.onChanged?.();
      setBusy(null);
    }
  };

  const startAll = async () => {
    setBusy("all:startAll"); setError(null); setMessage(null);
    const pending = rules().filter(rule => rule.enabled && !runtimeFor(rule.id));
    if (pending.length === 0) { setBusy(null); return; }
    const results = await Promise.allSettled(pending.map(rule => api.startTunnel(props.connection.id, rule.id)));
    const failed = results.filter(result => result.status === "rejected");
    if (failed.length) setError(`${failed.length} 条隧道启动失败：${String((failed[0] as PromiseRejectedResult).reason)}`);
    else flashMessage(`已启动 ${pending.length} 条隧道`);
    await refresh();
    props.onChanged?.();
    setBusy(null);
  };

  const stopAll = async () => {
    setBusy("all:stopAll"); setError(null); setMessage(null);
    try {
      await api.stopAllTunnels(props.connection.id);
      flashMessage("已停止全部隧道");
      await refresh();
      props.onChanged?.();
    } catch (reason) {
      setError(String(reason));
    } finally { setBusy(null); }
  };

  const copyAddress = async (rule: TunnelRule) => {
    const text = tunnelHostPort(rule.bind_host, rule.bind_port);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedRuleId(rule.id);
      if (copiedTimer !== undefined) window.clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => setCopiedRuleId(null), 1600);
    } catch (reason) {
      setError(`复制失败：${String(reason)}`);
    }
  };

  const canStartAll = () => rules().some(rule => rule.enabled && !runtimeFor(rule.id));
  const canStopAll = () => runtimes().some(item => item.status !== "stopped");

  return (
    <div class="workspace-drawer-overlay tunnel-drawer-overlay" role="presentation">
      <aside
        class="workspace-drawer tunnel-drawer"
        role="dialog"
        aria-label="SSH 隧道"
      >
        <header class="workspace-drawer-header">
          <div class="tunnel-head-text">
            <h3>SSH 隧道</h3>
            <p class="tunnel-head-sub" title={`${props.connection.name} · ${tunnelEndpoint(props.connection)}`}>
              <span>{props.connection.name}</span>
              <span class="tunnel-head-dot">·</span>
              <span class="tunnel-mono">{tunnelEndpoint(props.connection)}</span>
            </p>
          </div>
          <button type="button" class="tunnel-close" aria-label="关闭" title="关闭" onClick={props.onClose}>
            <Icon name="close" size={14} />
          </button>
        </header>

        <Show when={error()}><div class="tunnel-banner is-error" role="alert">{error()}</div></Show>
        <Show when={message()}><div class="tunnel-banner is-ok" role="status">{message()}</div></Show>

        <Show
          when={rules().length > 0}
          fallback={
            <div class="tunnel-empty">
              <div class="tunnel-empty-diagram" aria-hidden="true">
                <span class="tunnel-diagram-node">
                  <span class="tunnel-diagram-label">本机</span>
                  <span class="tunnel-diagram-addr">127.0.0.1:8080</span>
                </span>
                <span class="tunnel-diagram-link">
                  <span>SSH 加密通道</span>
                  <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true"><path d="M5 1v9M1.8 7.2L5 10.5l3.2-3.3" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" /></svg>
                </span>
                <span class="tunnel-diagram-node">
                  <span class="tunnel-diagram-label">远端</span>
                  <span class="tunnel-diagram-addr">10.0.0.21:3306</span>
                </span>
              </div>
              <div class="tunnel-empty-title">还没有配置隧道</div>
              <p class="tunnel-empty-desc">把远端服务映射到本机，<br />或把本机服务开放给远端。</p>
              <button type="button" class="tunnel-btn primary tunnel-empty-cta" disabled={!props.onEditConnection} onClick={openEditor}>
                <Icon name="plus" size={14} />
                配置隧道
              </button>
              <div class="tunnel-empty-hint">前往「编辑连接 → 隧道」</div>
            </div>
          }
        >
          <div class="tunnel-toolbar">
            <div class="tunnel-summary">
              <span class={`tunnel-dot ${errorCount() > 0 ? "is-error" : runningCount() > 0 ? "is-running" : ""}`} />
              <span>运行中</span>
              <strong>{runningCount()}</strong>
              <span>/ {rules().length} 条</span>
              <Show when={errorCount() > 0}>
                <span class="tunnel-meta-sep">·</span>
                <span class="tunnel-summary-error">异常 {errorCount()}</span>
              </Show>
            </div>
            <button type="button" class="tunnel-btn sm" disabled={anyBusy() || !canStartAll()} onClick={() => void startAll()}>
              {isBusy("all", "startAll") ? "启动中…" : "全部启动"}
            </button>
            <button type="button" class="tunnel-btn sm" disabled={anyBusy() || !canStopAll()} onClick={() => void stopAll()}>
              {isBusy("all", "stopAll") ? "停止中…" : "全部停止"}
            </button>
          </div>

          <div class="tunnel-body">
            <For each={groups()}>
              {group => (
                <section class="tunnel-group" aria-label={group.title}>
                  <div class="tunnel-group-head">
                    <span class="tunnel-group-title">{group.title}</span>
                    <span class="tunnel-group-count">{group.items.length}</span>
                  </div>
                  <For each={group.items}>
                    {item => {
                      const rule = item.rule;
                      const runtime = () => runtimeFor(rule.id);
                      const status = () => runtime()?.status;
                      const typeLabel = TUNNEL_TYPE_LABEL[rule.tunnel_type];
                      const target = tunnelHostPort(rule.target_host, rule.target_port);
                      return (
                        <article class={`tunnel-card ${status() === "error" ? "is-error" : ""}`}>
                          <div class="tunnel-card-head">
                            <span class={`tunnel-dot ${status() === "error" ? "is-error" : status() === "running" ? "is-running" : status() === "starting" || status() === "stopping" ? "is-pending" : ""}`} />
                            <span class="tunnel-name" title={rule.name}>{rule.name}</span>
                            <span class="tunnel-tag">{typeLabel}</span>
                            <Show when={rule.auto_start}><span class="tunnel-tag">随连接启动</span></Show>
                            <Show when={!rule.enabled}><span class="tunnel-tag is-warn">已禁用</span></Show>
                            <div class="tunnel-card-actions">
                              <Show
                                when={runtime()}
                                fallback={
                                  <>
                                    <button
                                      type="button"
                                      class="tunnel-btn sm"
                                      disabled={!rule.enabled || anyBusy()}
                                      title={rule.enabled ? "临时启动并探测目标连通性" : "此规则未启用，请先在连接编辑中启用"}
                                      onClick={() => void test(rule)}
                                    >
                                      {isBusy(rule.id, "test") ? "测试中…" : "测试"}
                                    </button>
                                    <button
                                      type="button"
                                      class="tunnel-btn sm primary"
                                      disabled={!rule.enabled || anyBusy()}
                                      title={rule.enabled ? "启动此隧道" : "此规则未启用，请先在连接编辑中启用"}
                                      onClick={() => void start(rule)}
                                    >
                                      {isBusy(rule.id, "start") ? "启动中…" : "启动"}
                                    </button>
                                  </>
                                }
                              >
                                {current => (
                                  <>
                                    <Show when={current().status === "error"}>
                                      <button type="button" class="tunnel-btn sm quiet" disabled={anyBusy()} onClick={openEditor}>编辑</button>
                                      <button type="button" class="tunnel-btn sm primary" disabled={anyBusy()} onClick={() => void start(rule)}>
                                        {isBusy(rule.id, "start") ? "重试中…" : "重试"}
                                      </button>
                                    </Show>
                                    <Show when={current().status === "running"}>
                                      <button type="button" class="tunnel-btn sm" disabled={anyBusy()} title="探测隧道连通性" onClick={() => void test(rule)}>
                                        {isBusy(rule.id, "test") ? "测试中…" : "测试"}
                                      </button>
                                      <button type="button" class="tunnel-btn sm danger" disabled={anyBusy()} onClick={() => void stop(current())}>
                                        {isBusy(rule.id, "stop") ? "停止中…" : "停止"}
                                      </button>
                                    </Show>
                                    <Show when={current().status === "starting" || current().status === "stopping"}>
                                      <button type="button" class="tunnel-btn sm" disabled>
                                        {current().status === "starting" ? "启动中…" : "停止中…"}
                                      </button>
                                    </Show>
                                  </>
                                )}
                              </Show>
                            </div>
                          </div>

                          <div class="tunnel-mapping" title={tunnelMappingText(rule)}>
                            <span class="is-bind">{tunnelHostPort(rule.bind_host, rule.bind_port)}</span>
                            <Show
                              when={rule.tunnel_type === "dynamic"}
                              fallback={
                                <>
                                  <span class="is-arrow">→</span>
                                  <span class="is-target">{target}</span>
                                </>
                              }
                            >
                              <span class="is-suffix">· SOCKS5 代理</span>
                            </Show>
                            <button
                              type="button"
                              class={`tunnel-copy ${copiedRuleId() === rule.id ? "is-copied" : ""}`}
                              title={copiedRuleId() === rule.id ? "已复制监听地址" : `复制监听地址 ${tunnelHostPort(rule.bind_host, rule.bind_port)}`}
                              aria-label={`复制监听地址 ${tunnelHostPort(rule.bind_host, rule.bind_port)}`}
                              onClick={() => void copyAddress(rule)}
                            >
                              <Icon name={copiedRuleId() === rule.id ? "check" : "copy"} size={12} />
                            </button>
                          </div>

                          <Show when={runtime()}>
                            {current => (
                              <>
                                <Show when={current().status === "running"}>
                                  <div class="tunnel-meta">
                                    <span>活动 {current().active_connections}</span>
                                    <span class="tunnel-meta-sep">·</span>
                                    <span>累计 {current().total_connections}</span>
                                  </div>
                                </Show>
                                <Show when={current().status === "error"}>
                                  <div class="tunnel-meta is-error" title={current().error}>{current().error || "启动失败，请检查规则配置"}</div>
                                </Show>
                                <Show when={current().status === "starting"}><div class="tunnel-meta">正在建立隧道连接…</div></Show>
                                <Show when={current().status === "stopping"}><div class="tunnel-meta">正在停止…</div></Show>
                              </>
                            )}
                          </Show>
                        </article>
                      );
                    }}
                  </For>
                </section>
              )}
            </For>
          </div>

          <footer class="tunnel-foot">
            <button
              type="button"
              class="tunnel-btn sm quiet tunnel-foot-edit"
              disabled={!props.onEditConnection}
              title="打开连接编辑并定位到「隧道」页签"
              onClick={openEditor}
            >
              <Icon name="plus" size={13} />
              新增 / 编辑隧道
            </button>
            <span class="tunnel-foot-hint">在连接编辑中打开</span>
          </footer>
        </Show>
      </aside>
    </div>
  );
};
