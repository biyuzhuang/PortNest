import { Component, For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { api, type ConnectionRecord, type TunnelRule, type TunnelRuntimeInfo } from "../utils/api";
import { TUNNEL_TYPE_LABEL, parseTunnelRules, tunnelHostPort, tunnelRuntimeTarget } from "../utils/tunnel";
import { Icon } from "./Icon";

interface TunnelStripProps {
  connection: ConnectionRecord;
  /** 全局隧道运行列表；组件内部按当前连接与状态过滤 */
  runtimes: TunnelRuntimeInfo[];
  onManage: () => void;
  onEdit: (connection: ConnectionRecord) => void;
  onChanged: () => void;
}

interface StripItem {
  runtime: TunnelRuntimeInfo;
  rule?: TunnelRule;
}

interface Selection {
  runtimeId: string;
  left: number;
  top: number;
}

interface Notice {
  kind: "ok" | "error";
  text: string;
}

const POPOVER_WIDTH = 288;
const POPOVER_ESTIMATED_HEIGHT = 196;
const VIEWPORT_MARGIN = 8;

/**
 * 终端会话头部下方的隧道状态条：只在有运行中/异常隧道时出现。
 * 点击胶囊弹出轻量操作层（测试 / 停止 / 重试 / 编辑规则），不遮挡终端。
 */
export const TunnelStrip: Component<TunnelStripProps> = (props) => {
  const rules = createMemo(() => parseTunnelRules(props.connection));
  const items = createMemo<StripItem[]>(() => {
    const ruleList = rules();
    const order = new Map(ruleList.map((rule, index) => [rule.id, index]));
    return props.runtimes
      .filter(runtime => runtime.connection_id === props.connection.id && runtime.status !== "stopped")
      .slice()
      .sort((a, b) => (order.get(a.rule_id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.rule_id) ?? Number.MAX_SAFE_INTEGER))
      .map(runtime => ({ runtime, rule: ruleList.find(rule => rule.id === runtime.rule_id) }));
  });

  const [selection, setSelection] = createSignal<Selection | null>(null);
  const [busy, setBusy] = createSignal<"test" | "stop" | "start" | null>(null);
  const [notice, setNotice] = createSignal<Notice | null>(null);
  let chipsRef: HTMLDivElement | undefined;
  let popoverRef: HTMLDivElement | undefined;

  const selectedItem = createMemo(() => {
    const current = selection();
    return current ? items().find(item => item.runtime.id === current.runtimeId) : undefined;
  });

  const closePopover = () => {
    setSelection(null);
    setNotice(null);
    setBusy(null);
  };

  // 选中的隧道停止或被移除后收起弹层
  createEffect(() => {
    if (selection() && !selectedItem()) setSelection(null);
  });

  // 切换连接时收起弹层（正常情况下会话切换会重建本组件，这里兜底）
  createEffect(() => {
    void props.connection.id;
    closePopover();
  });

  const handlePointerDown = (event: MouseEvent) => {
    if (!selection()) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (popoverRef?.contains(target) || chipsRef?.contains(target)) return;
    closePopover();
  };
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !selection()) return;
    event.stopPropagation();
    closePopover();
  };
  const handleResize = () => { if (selection()) closePopover(); };

  onMount(() => {
    document.addEventListener("mousedown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleResize);
  });
  onCleanup(() => {
    document.removeEventListener("mousedown", handlePointerDown, true);
    document.removeEventListener("keydown", handleKeyDown, true);
    window.removeEventListener("resize", handleResize);
  });

  const openPopover = (item: StripItem, anchor: HTMLElement) => {
    if (selection()?.runtimeId === item.runtime.id) { closePopover(); return; }
    const rect = anchor.getBoundingClientRect();
    const left = Math.max(VIEWPORT_MARGIN, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN));
    const below = rect.bottom + 6;
    const top = below + POPOVER_ESTIMATED_HEIGHT > window.innerHeight - VIEWPORT_MARGIN
      ? Math.max(VIEWPORT_MARGIN, rect.top - POPOVER_ESTIMATED_HEIGHT - 6)
      : below;
    setNotice(null);
    setBusy(null);
    setSelection({ runtimeId: item.runtime.id, left, top });
  };

  const testSelected = async () => {
    const item = selectedItem();
    if (!item) return;
    setBusy("test"); setNotice(null);
    try {
      const result = await api.probeTunnel(item.runtime.id, props.connection.host, props.connection.port);
      setNotice({ kind: "ok", text: `测试成功：${result}` });
    } catch (reason) {
      setNotice({ kind: "error", text: `测试失败：${String(reason)}` });
    } finally { setBusy(null); }
  };

  const stopSelected = async () => {
    const item = selectedItem();
    if (!item) return;
    setBusy("stop"); setNotice(null);
    try {
      await api.stopTunnel(item.runtime.id);
      closePopover();
      props.onChanged();
    } catch (reason) {
      setNotice({ kind: "error", text: `停止失败：${String(reason)}` });
    } finally { setBusy(null); }
  };

  const retrySelected = async () => {
    const item = selectedItem();
    if (!item) return;
    setBusy("start"); setNotice(null);
    try {
      await api.startTunnel(props.connection.id, item.runtime.rule_id);
      props.onChanged();
      setNotice({ kind: "ok", text: "已发起重试" });
    } catch (reason) {
      setNotice({ kind: "error", text: `重试失败：${String(reason)}` });
    } finally { setBusy(null); }
  };

  const editSelected = () => {
    const connection = props.connection;
    closePopover();
    props.onEdit(connection);
  };

  const chipTitle = (runtime: TunnelRuntimeInfo) => {
    const name = runtime.name || "隧道";
    if (runtime.status === "error") return `${name}启动失败：${runtime.error || "未知错误"}`;
    if (runtime.status === "starting") return `${name}正在启动`;
    if (runtime.status === "stopping") return `${name}正在停止`;
    return runtime.tunnel_type === "dynamic"
      ? `${name}：${tunnelHostPort(runtime.bind_host, runtime.bind_port)}（SOCKS5 代理）`
      : `${name}：${tunnelHostPort(runtime.bind_host, runtime.bind_port)} → ${tunnelRuntimeTarget(runtime)}`;
  };

  const dotClass = (status: TunnelRuntimeInfo["status"]) =>
    status === "running" ? "is-running" : status === "error" ? "is-error" : "is-pending";

  return (
    <Show when={items().length > 0}>
      <div class="tunnel-strip" role="region" aria-label="运行中的 SSH 隧道">
        <div
          class="tunnel-strip-chips"
          ref={element => (chipsRef = element)}
          onScroll={() => { if (selection()) closePopover(); }}
        >
          <For each={items()}>
            {item => {
              const runtime = () => item.runtime;
              const selected = () => selection()?.runtimeId === item.runtime.id;
              return (
                <button
                  type="button"
                  class={`tunnel-chip is-${runtime().status}`}
                  classList={{ active: selected() }}
                  aria-haspopup="dialog"
                  aria-expanded={selected()}
                  title={chipTitle(runtime())}
                  onClick={event => openPopover(item, event.currentTarget)}
                >
                  <span class="tunnel-chip-dot" />
                  <span class="tunnel-chip-port">{runtime().bind_port}</span>
                  <Show when={runtime().status === "error"}>
                    <span class="tunnel-chip-fail">启动失败</span>
                  </Show>
                  <Show when={runtime().status === "running"}>
                    <span class="tunnel-chip-target">
                      {runtime().tunnel_type === "dynamic" ? "· SOCKS5" : `→ ${tunnelRuntimeTarget(runtime())}`}
                    </span>
                    <Show when={runtime().active_connections > 0}>
                      <span class="tunnel-chip-meta">· 活动 {runtime().active_connections}</span>
                    </Show>
                  </Show>
                  <Show when={runtime().status === "starting"}><span class="tunnel-chip-meta">启动中</span></Show>
                  <Show when={runtime().status === "stopping"}><span class="tunnel-chip-meta">停止中</span></Show>
                </button>
              );
            }}
          </For>
        </div>
        <span class="tunnel-strip-spacer" />
        <button type="button" class="tunnel-strip-manage" title="打开隧道管理面板" onClick={props.onManage}>
          管理全部
          <Icon name="chevronRight" size={12} />
        </button>
      </div>

      <Show when={selectedItem()}>
        {item => {
          const runtime = () => item().runtime;
          const rule = () => item().rule;
          const status = () => runtime().status;
          return (
            <div
              class="tunnel-pop"
              role="dialog"
              aria-label={`隧道 ${runtime().name || "详情"}`}
              ref={element => (popoverRef = element)}
              style={{ left: `${selection()?.left ?? 0}px`, top: `${selection()?.top ?? 0}px` }}
            >
              <div class="tunnel-pop-head">
                <span class={`tunnel-dot ${dotClass(status())}`} />
                <span class="tunnel-pop-name" title={runtime().name}>{runtime().name || "未命名隧道"}</span>
                <span class="tunnel-tag">{TUNNEL_TYPE_LABEL[runtime().tunnel_type]}</span>
                <span class="tunnel-pop-spacer" />
                <button type="button" class="tunnel-pop-close" aria-label="关闭" title="关闭" onClick={closePopover}>
                  <Icon name="close" size={12} />
                </button>
              </div>

              <div class="tunnel-pop-mapping">
                <span class="is-bind">{tunnelHostPort(runtime().bind_host, runtime().bind_port)}</span>
                <Show
                  when={runtime().tunnel_type === "dynamic"}
                  fallback={
                    <>
                      <span class="is-arrow">→</span>
                      <span>{tunnelRuntimeTarget(runtime())}</span>
                    </>
                  }
                >
                  <span class="tunnel-pop-suffix">· SOCKS5 代理</span>
                </Show>
              </div>

              <Show when={status() === "running"}>
                <div class="tunnel-pop-meta">
                  活动连接 {runtime().active_connections} · 累计 {runtime().total_connections}
                  <Show when={rule()?.auto_start}> · 随连接启动</Show>
                </div>
              </Show>
              <Show when={status() === "error"}>
                <div class="tunnel-pop-error">{runtime().error || "启动失败，请检查规则配置"}</div>
              </Show>
              <Show when={status() === "starting"}><div class="tunnel-pop-meta">正在建立隧道连接…</div></Show>
              <Show when={status() === "stopping"}><div class="tunnel-pop-meta">正在停止…</div></Show>

              <Show when={notice()}>
                {current => (
                  <div class={`tunnel-pop-notice is-${current().kind}`} role={current().kind === "error" ? "alert" : "status"}>
                    {current().text}
                  </div>
                )}
              </Show>

              <div class="tunnel-pop-actions">
                <Show when={status() === "running"}>
                  <button type="button" class="tunnel-btn sm" disabled={busy() !== null} onClick={() => void testSelected()}>
                    {busy() === "test" ? "测试中…" : "测试"}
                  </button>
                  <button type="button" class="tunnel-btn sm danger" disabled={busy() !== null} onClick={() => void stopSelected()}>
                    {busy() === "stop" ? "停止中…" : "停止"}
                  </button>
                </Show>
                <Show when={status() === "error"}>
                  <button type="button" class="tunnel-btn sm primary" disabled={busy() !== null} onClick={() => void retrySelected()}>
                    {busy() === "start" ? "重试中…" : "重试"}
                  </button>
                </Show>
                <Show when={status() === "starting" || status() === "stopping"}>
                  <button type="button" class="tunnel-btn sm" disabled>
                    {status() === "starting" ? "启动中…" : "停止中…"}
                  </button>
                </Show>
                <span class="tunnel-pop-spacer" />
                <button type="button" class="tunnel-btn sm quiet" disabled={busy() !== null} onClick={editSelected}>
                  编辑规则
                </button>
              </div>
            </div>
          );
        }}
      </Show>
    </Show>
  );
};
