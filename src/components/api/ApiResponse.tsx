import { Component, For, Show, createMemo, createSignal } from "solid-js";
import type { JSX } from "solid-js";
import { Icon } from "../Icon";
import type { ApiSendResult } from "../../utils/apiClient";
import type { ApiResponseSection } from "../../stores/apiStore";

interface Props {
  response?: ApiSendResult;
  sending: boolean;
  section: ApiResponseSection;
  onSectionChange: (section: ApiResponseSection) => void;
  onCopy: (text: string, label: string) => void;
}

const statusClass = (status?: number | null) => {
  if (!status) return "idle";
  if (status >= 200 && status < 300) return "ok";
  if (status >= 300 && status < 400) return "warn";
  return "bad";
};

const formatSize = (size: number): string => {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(2)} MB`;
};

const formatTime = (ms: number): string => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`);

/** 轻量 JSON 着色：只处理字符串 / 数字 / 布尔 / null，不引入编辑器依赖 */
const highlightJson = (text: string): JSX.Element => {
  const token = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b/g;
  const nodes: JSX.Element[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = token.exec(text)) !== null) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    if (match[1]) {
      nodes.push(<span class={match[2] ? "j-key" : "j-str"}>{match[1]}</span>);
      if (match[2]) nodes.push(match[2]);
    } else if (match[3]) {
      nodes.push(<span class="j-num">{match[3]}</span>);
    } else if (match[4]) {
      nodes.push(<span class="j-bool">{match[4]}</span>);
    } else if (match[5]) {
      nodes.push(<span class="j-null">{match[5]}</span>);
    }
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return <>{nodes}</>;
};

const tryPretty = (body: string): { text: string; json: boolean } => {
  const trimmed = body.trim();
  if (!trimmed) return { text: "", json: false };
  if (!/^[[{]/.test(trimmed)) return { text: body, json: false };
  try {
    return { text: JSON.stringify(JSON.parse(trimmed), null, 2), json: true };
  } catch {
    return { text: body, json: false };
  }
};

export const ApiResponse: Component<Props> = (props) => {
  const [pretty, setPretty] = createSignal(true);

  const body = createMemo(() => {
    const response = props.response;
    if (!response) return { text: "", json: false };
    const source = response.body ?? "";
    if (!pretty()) return { text: source, json: false };
    return tryPretty(source);
  });

  const copies = () => {
    const response = props.response;
    if (!response) return "";
    return `${response.request_method} ${response.resolved_url}\n${response.status ?? ""} ${response.status_text}\n\n${body().text}`;
  };

  const tabs: Array<{ key: ApiResponseSection; label: string }> = [
    { key: "body", label: "响应体" },
    { key: "headers", label: "响应头" },
    { key: "request", label: "实际请求" },
    { key: "assertions", label: "断言" },
    { key: "timeline", label: "时间线" },
  ];

  return (
    <section class="api-response" aria-label="响应">
      <div class="api-resp-head">
        <Show
          when={props.response}
          fallback={<span class="api-status idle">{props.sending ? "等待响应…" : "尚未发送"}</span>}
        >
          {response => (
            <>
              <Show
                when={response().error}
                fallback={
                  <>
                    <span class={`api-status ${statusClass(response().status)}`}>
                      {response().status ?? "—"} {response().status_text}
                    </span>
                    <span class="api-tag">{formatSize(response().size)}</span>
                    <span class="api-tag">{formatTime(response().duration_ms)}</span>
                  </>
                }
              >
                <span class="api-status bad">请求失败</span>
              </Show>
            </>
          )}
        </Show>
        <div class="api-resp-tabs" role="tablist">
          <For each={tabs}>
            {tab => (
              <button
                class={`api-resp-tab ${props.section === tab.key ? "is-on" : ""}`}
                role="tab"
                aria-selected={props.section === tab.key}
                onClick={() => props.onSectionChange(tab.key)}
              >
                {tab.label}
              </button>
            )}
          </For>
        </div>
        <div class="api-resp-actions">
          <Show when={props.response && props.section === "body" && body().json}>
            <button onClick={() => setPretty(value => !value)}>{pretty() ? "原始" : "美化"}</button>
          </Show>
          <Show when={props.response}>
            <button onClick={() => props.onCopy(copies(), "响应已复制")}>复制</button>
          </Show>
        </div>
      </div>

      <div class="api-resp-body">
        <Show
          when={props.response}
          fallback={
            <div class="api-empty" style={{ padding: "28px 16px" }}>
              <p>{props.sending ? "请求已发出，正在等待服务端返回…" : "发送请求后，响应体会显示在这里。"}</p>
            </div>
          }
        >
          {response => (
            <>
              <Show when={response().error}>
                <div class="api-assert-list">
                  <div class="api-assert-item fail" style={{ "align-items": "flex-start" }}>
                    <Icon name="alert" size={14} />
                    <div>
                      <div class="api-assert-label">请求未完成</div>
                      <div class="api-assert-detail" style={{ "margin-top": "4px", "white-space": "pre-wrap" }}>{response().error}</div>
                    </div>
                  </div>
                </div>
              </Show>

              <Show when={!response().error}>
                <Show when={props.section === "body"}>
                  <Show
                    when={body().text}
                    fallback={<div class="api-empty" style={{ padding: "24px 16px" }}><p>响应体为空（204 或服务端未返回内容）。</p></div>}
                  >
                    <pre class="api-code">{body().json && pretty() ? highlightJson(body().text) : body().text}</pre>
                  </Show>
                  <Show when={response().truncated}>
                    <div class="api-hint" style={{ padding: "0 12px 10px" }}>
                      <Icon name="alert" size={12} />
                      响应超过 4 MB，此处只显示前 4 MB。
                    </div>
                  </Show>
                </Show>

                <Show when={props.section === "headers"}>
                  <table class="api-headers-table">
                    <tbody>
                      <For each={response().headers}>
                        {pair => (
                          <tr>
                            <td>{pair.key}</td>
                            <td>{pair.value}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </Show>

                <Show when={props.section === "request"}>
                  <div class="api-editor-pad">
                    <div class="api-hint" style={{ "margin-top": 0 }}>
                      <Icon name="send" size={12} />
                      <span style={{ "font-family": "var(--font-mono)", color: "var(--text-1)" }}>
                        {response().request_method} {response().resolved_url}
                      </span>
                    </div>
                  </div>
                  <table class="api-headers-table">
                    <tbody>
                      <For each={response().resolved_headers}>
                        {pair => (
                          <tr>
                            <td>{pair.key}</td>
                            <td>{pair.value}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </Show>

                <Show when={props.section === "assertions"}>
                  <Show
                    when={response().assertions.length > 0}
                    fallback={
                      <div class="api-empty" style={{ padding: "24px 16px" }}>
                        <p>这个请求还没有断言。切到「断言」分区可以为状态码、响应字段或耗时设置校验。</p>
                      </div>
                    }
                  >
                    <div class="api-assert-list">
                      <For each={response().assertions}>
                        {item => (
                          <div class={`api-assert-item ${item.passed ? "pass" : "fail"}`}>
                            <span class="api-assert-verdict">{item.passed ? "通过" : "失败"}</span>
                            <span class="api-assert-label">{item.label}</span>
                            <span class="api-assert-detail">{item.detail}</span>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>

                <Show when={props.section === "timeline"}>
                  <div class="api-assert-list">
                    <div class="api-assert-item">
                      <span class="api-assert-verdict" style={{ color: "var(--text-3)" }}>总计</span>
                      <span class="api-assert-label">请求往返耗时</span>
                      <span class="api-assert-detail">{formatTime(response().duration_ms)}</span>
                    </div>
                    <div class="api-assert-item">
                      <span class="api-assert-verdict" style={{ color: "var(--text-3)" }}>大小</span>
                      <span class="api-assert-label">响应体字节数</span>
                      <span class="api-assert-detail">{formatSize(response().size)}</span>
                    </div>
                    <div class="api-assert-item">
                      <span class="api-assert-verdict" style={{ color: "var(--text-3)" }}>方法</span>
                      <span class="api-assert-label">{response().request_method}</span>
                      <span class="api-assert-detail">{response().status ?? "无响应"}</span>
                    </div>
                  </div>
                </Show>
              </Show>
            </>
          )}
        </Show>
      </div>
    </section>
  );
};
