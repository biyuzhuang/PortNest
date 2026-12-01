import { Component, For, Show, createMemo, createSignal, onMount } from "solid-js";
import { Icon } from "../Icon";
import { apiStore } from "../../stores/apiStore";
import { connectionStore } from "../../stores/connectionStore";
import { feedback } from "../../stores/feedbackStore";
import { API_METHODS, defaultAuth, type ApiAuth, type ApiKv, type ApiMethod } from "../../utils/apiClient";

/**
 * 新建请求：一份弹窗同时服务「手动填写」和「粘贴 cURL」。
 * 与新建连接弹窗同一视觉规格（560 宽、44 头、右侧主按钮）。
 */

interface ParsedCurl {
  method: string;
  url: string;
  headers: ApiKv[];
  body: string;
  bodyType: string;
  username?: string;
  password?: string;
}

/** 把 cURL 命令切成 token：支持单/双引号、反斜杠续行 */
const tokenize = (raw: string): string[] => {
  const text = raw.replace(/\\\r?\n/g, " ").replace(/\r?\n/g, " ");
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let started = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = null;
      else if (char === "\\" && quote === '"' && index + 1 < text.length) {
        current += text[index + 1];
        index += 1;
      } else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += char;
    started = true;
  }
  if (started) tokens.push(current);
  return tokens;
};

export const parseCurl = (raw: string): ParsedCurl | null => {
  const tokens = tokenize(raw.trim());
  if (tokens.length === 0) return null;
  if (tokens[0].toLowerCase() !== "curl") return null;
  let method = "";
  let url = "";
  const headers: ApiKv[] = [];
  let body = "";
  let username: string | undefined;
  let password: string | undefined;
  const positional: string[] = [];
  const bodyType = { value: "none" };

  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    const next = () => tokens[++index] ?? "";
    switch (token) {
      case "-X":
      case "--request":
        method = next().toUpperCase();
        break;
      case "-H":
      case "--header": {
        const header = next();
        const split = header.indexOf(":");
        if (split > 0) {
          headers.push({ key: header.slice(0, split).trim(), value: header.slice(split + 1).trim(), enabled: true });
        }
        break;
      }
      case "-d":
      case "--data":
      case "--data-raw":
      case "--data-binary": {
        const value = next();
        body = body ? `${body}&${value}` : value;
        if (!method) method = "POST";
        bodyType.value = "form";
        break;
      }
      case "-u":
      case "--user": {
        const pair = next();
        const split = pair.indexOf(":");
        username = split >= 0 ? pair.slice(0, split) : pair;
        password = split >= 0 ? pair.slice(split + 1) : "";
        break;
      }
      case "--url":
        url = next();
        break;
      case "-F":
      case "--form": {
        const value = next();
        body = body ? `${body}&${value}` : value;
        if (!method) method = "POST";
        bodyType.value = "form";
        break;
      }
      case "--compressed":
      case "-s":
      case "-i":
      case "-v":
      case "-k":
      case "-L":
      case "--insecure":
      case "--location":
      case "--silent":
        break;
      default:
        if (token.startsWith("-")) break;
        positional.push(token);
    }
  }
  if (!url) url = positional[0] ?? "";
  if (!url) return null;
  if (!method) method = body ? "POST" : "GET";
  if (bodyType.value === "form" && /^\s*[[{]/.test(body)) bodyType.value = "json";
  return { method, url, headers, body, bodyType: bodyType.value, username, password };
};

const curlSample = `curl -X POST 'https://api.example.com/v1/login' \\
  -H 'Content-Type: application/json' \\
  -d '{"username":"demo","password":"secret"}'`;

export const ApiNewRequestModal: Component = () => {
  const dialog = () => apiStore.newRequestDialog()!;
  const [mode, setMode] = createSignal<"manual" | "curl">(dialog()?.mode ?? "manual");
  const [name, setName] = createSignal("");
  const [collectionId, setCollectionId] = createSignal<string | null>(dialog()?.collectionId ?? null);
  const [method, setMethod] = createSignal<ApiMethod>("GET");
  const [url, setUrl] = createSignal("");
  const [curl, setCurl] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let urlInput: HTMLInputElement | undefined;

  onMount(() => {
    if (mode() === "manual") queueMicrotask(() => urlInput?.focus());
  });

  const parsed = createMemo(() => (mode() === "curl" ? parseCurl(curl()) : null));

  // 接口和终端、数据库共用资产目录，保存位置直接列同一棵目录树
  const collectionOptions = createMemo(() => {
    const rows: Array<{ id: string; label: string; depth: number }> = [{ id: "", label: "根目录", depth: 0 }];
    const depthOf = (folderId: string): number => {
      let depth = 0;
      let current = connectionStore.state.folders.find(folder => folder.id === folderId);
      const visited = new Set<string>();
      while (current?.parentId && !visited.has(current.id)) {
        visited.add(current.id);
        depth += 1;
        current = connectionStore.state.folders.find(folder => folder.id === current!.parentId);
      }
      return depth;
    };
    for (const folder of [...connectionStore.state.folders].sort((left, right) =>
      left.sort_order - right.sort_order || left.name.localeCompare(right.name)
    )) {
      rows.push({ id: folder.id, label: folder.name, depth: depthOf(folder.id) });
    }
    return rows;
  });

  const close = () => apiStore.closeNewRequestDialog();

  const submit = async (openNow: boolean) => {
    if (busy()) return;
    let tabSeed: {
      name: string;
      method: string;
      url: string;
      params?: ApiKv[];
      headers?: ApiKv[];
      body?: string;
      bodyType?: string;
      auth?: ApiAuth;
    };
    if (mode() === "curl") {
      const result = parsed();
      if (!result) {
        feedback.info("没有识别到有效的 cURL 命令");
        return;
      }
      tabSeed = {
        name: name().trim() || result.url.replace(/^https?:\/\//, "").slice(0, 40),
        method: result.method,
        url: result.url,
        headers: result.headers,
        body: result.body,
        bodyType: result.bodyType,
        // cURL 里的 -u user:pass 直接转成 Basic Auth，省得用户再手填一遍
        auth: result.username
          ? { ...defaultAuth(), kind: "basic", username: result.username, password: result.password ?? "" }
          : undefined,
      };
    } else {
      if (!url().trim()) {
        feedback.info("请填写请求地址");
        urlInput?.focus();
        return;
      }
      tabSeed = {
        name: name().trim() || url().trim().replace(/^https?:\/\//, "").slice(0, 40),
        method: method(),
        url: url().trim(),
      };
    }
    const tab = apiStore.openDraft({ ...tabSeed, collectionId: collectionId() });
    close();
    if (openNow) return;
    // 「保存并打开」：先落库，切到已保存状态
    try {
      setBusy(true);
      await apiStore.saveTab(tab.id);
      feedback.success("请求已保存");
    } catch (error) {
      feedback.error("保存失败：" + String(error instanceof Error ? error.message : error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      class="modal-overlay"
      onMouseDown={event => { if (event.target === event.currentTarget) close(); }}
    >
      <div class="api-modal" role="dialog" aria-label="新建请求" onMouseDown={event => event.stopPropagation()}>
        <div class="api-modal-head">
          <Icon name="plus" size={15} />
          <strong>新建请求</strong>
          <div class="api-seg">
            <button class={mode() === "manual" ? "is-on" : ""} onClick={() => setMode("manual")}>手动填写</button>
            <button class={mode() === "curl" ? "is-on" : ""} onClick={() => setMode("curl")}>粘贴 cURL</button>
          </div>
          <button class="api-kv-del" style={{ opacity: 1, width: "26px" }} aria-label="关闭" onClick={close}>
            <Icon name="close" size={14} />
          </button>
        </div>

        <div class="api-modal-body">
          <div class="api-field">
            <label>名称</label>
            <input
              class="api-input"
              value={name()}
              placeholder={mode() === "curl" ? "留空则按地址自动命名" : "例如：获取用户列表"}
              onInput={event => setName(event.currentTarget.value)}
            />
          </div>
          <div class="api-field">
            <label>保存到</label>
            <select
              class="api-select"
              value={collectionId() ?? ""}
              onChange={event => setCollectionId(event.currentTarget.value || null)}
            >
              <For each={collectionOptions()}>
                {option => <option value={option.id ?? ""}>{"　".repeat(option.depth)}{option.label}</option>}
              </For>
            </select>
          </div>

          <Show
            when={mode() === "manual"}
            fallback={
              <>
                <div class="api-field">
                  <label>cURL 命令</label>
                  <textarea
                    class="api-textarea"
                    style={{ "min-height": "132px" }}
                    value={curl()}
                    placeholder={curlSample}
                    spellcheck={false}
                    onInput={event => setCurl(event.currentTarget.value)}
                  />
                </div>
                <div class="api-hint" style={{ "margin-top": 0 }}>
                  <Icon name={parsed() ? "check" : "info"} size={12} />
                  <Show
                    when={parsed()}
                    fallback={<span>支持 -X / -H / -d / -u / --url；粘贴后自动解析方法、请求头与请求体。</span>}
                  >
                    <span style={{ color: "var(--text-2)" }}>
                      已解析：<b>{parsed()!.method}</b> {parsed()!.url}
                      {parsed()!.headers.length > 0 ? ` · ${parsed()!.headers.length} 个请求头` : ""}
                      {parsed()!.body ? " · 含请求体" : ""}
                    </span>
                  </Show>
                </div>
              </>
            }
          >
            <div style={{ display: "grid", "grid-template-columns": "104px 1fr", gap: "10px" }}>
              <div class="api-field">
                <label>方法</label>
                <select class="api-select" value={method()} onChange={event => setMethod(event.currentTarget.value as ApiMethod)}>
                  <For each={API_METHODS}>{item => <option value={item}>{item}</option>}</For>
                </select>
              </div>
              <div class="api-field">
                <label>请求地址</label>
                <input
                  ref={element => (urlInput = element)}
                  class="api-input mono"
                  value={url()}
                  placeholder="https://api.example.com/v1/users"
                  spellcheck={false}
                  onInput={event => setUrl(event.currentTarget.value)}
                  onKeyDown={event => { if (event.key === "Enter") void submit(false); }}
                />
              </div>
            </div>
            <div class="api-hint" style={{ "margin-top": 0 }}>
              <Icon name="info" size={12} />
              <span>地址里可以直接写 <code>{"{{baseUrl}}"}</code> 这类变量，发送时会按当前环境替换。</span>
            </div>
          </Show>
        </div>

        <div class="api-modal-foot">
          <span class="api-foot-hint">请求只发往本机记录的目标，不经过云端</span>
          <button class="api-btn" onClick={close}>取消</button>
          <button class="api-btn" disabled={busy()} onClick={() => void submit(true)}>直接打开</button>
          <button class="api-btn primary" disabled={busy()} onClick={() => void submit(false)}>保存并打开</button>
        </div>
      </div>
    </div>
  );
};
