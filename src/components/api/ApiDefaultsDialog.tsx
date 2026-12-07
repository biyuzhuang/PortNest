import { Component, For, Show } from "solid-js";
import { Icon } from "../Icon";
import { getApiSettings } from "../../utils/apiSettings";
import {
  API_BODY_TYPES,
  API_REQUEST_DEFAULTS,
  defaultContentType,
  isRequestDefaultOverridden,
  requestDefaults,
  type ApiRequestDefaultsField,
} from "../../utils/apiRequestDefaults";
import { openSettingsWindow } from "../../utils/settingsWindow";
import type { ApiKv } from "../../utils/apiClient";

/**
 * 请求页 · 默认参数。
 *
 * 把「新建请求实际会带入的全部默认参数」一次性摆出来：请求内容取自
 * utils/apiRequestDefaults.ts 的当前生效值，发送参数取自接口设置。
 * 每项都标出来源（系统默认 / 已自定义），避免用户以为请求头是自己手写的。
 */

interface Props {
  onClose: () => void;
}

const bodyTypeLabel = (value: string) =>
  API_BODY_TYPES.find(item => item.value === value)?.label ?? value;

const KvValues: Component<{ rows: ApiKv[]; separator: string }> = props => (
  <Show when={props.rows.length > 0} fallback={<span class="api-defaults-empty">无</span>}>
    <span class="api-defaults-kv">
      <For each={props.rows}>
        {row => (
          <code classList={{ "is-off": !row.enabled }}>
            {row.key.trim() || "（空键）"}
            {row.value ? `${props.separator}${row.value}` : ""}
          </code>
        )}
      </For>
    </span>
  </Show>
);

export const ApiDefaultsDialog: Component<Props> = props => {
  const settings = () => getApiSettings();
  const defaults = () => requestDefaults();

  const source = (field: ApiRequestDefaultsField) =>
    isRequestDefaultOverridden(field) ? { label: "已自定义", custom: true } : { label: "系统默认", custom: false };

  return (
    <div
      class="api-defaults-overlay"
      onMouseDown={event => { if (event.target === event.currentTarget) props.onClose(); }}
    >
      <section
        class="api-defaults-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="默认参数"
        tabindex={-1}
        ref={element => window.setTimeout(() => element.focus(), 0)}
        onKeyDown={event => { if (event.key === "Escape") props.onClose(); }}
      >
        <header>
          <Icon name="settings" size={13} />
          <strong>默认参数</strong>
          <span class="api-defaults-sub">新建请求会带入以下配置</span>
          <button class="api-defaults-close" aria-label="关闭" title="关闭" onClick={props.onClose}>
            <Icon name="close" size={12} />
          </button>
        </header>

        <div class="api-defaults-scroll">
          <div class="api-defaults-group">
            <h4>请求内容</h4>

            <div class="api-defaults-item">
              <span class="api-defaults-key">请求方法</span>
              <span class="api-defaults-val"><code>{defaults().method}</code></span>
              <span class="api-defaults-tag" classList={{ "is-custom": source("method").custom }}>{source("method").label}</span>
            </div>

            <div class="api-defaults-item">
              <span class="api-defaults-key">请求体类型</span>
              <span class="api-defaults-val">
                <code>{bodyTypeLabel(defaults().bodyType)}</code>
                <Show when={defaults().bodyType === "none"}>
                  <span class="api-defaults-note">不发送请求体</span>
                </Show>
              </span>
              <span class="api-defaults-tag" classList={{ "is-custom": source("bodyType").custom }}>{source("bodyType").label}</span>
            </div>

            <div class="api-defaults-item">
              <span class="api-defaults-key">查询参数</span>
              <span class="api-defaults-val"><KvValues rows={defaults().params} separator="=" /></span>
              <span class="api-defaults-tag" classList={{ "is-custom": source("params").custom }}>{source("params").label}</span>
            </div>

            <div class="api-defaults-item">
              <span class="api-defaults-key">请求头</span>
              <span class="api-defaults-val">
                <KvValues rows={defaults().headers} separator=": " />
                <span class="api-defaults-note is-block">
                  {defaultContentType(defaults().bodyType)
                    ? `请求体类型为「${bodyTypeLabel(defaults().bodyType)}」，另自动追加 Content-Type: ${defaultContentType(defaults().bodyType)}`
                    : "请求体为 JSON / 表单时，另自动追加对应 Content-Type"}
                </span>
              </span>
              <span class="api-defaults-tag" classList={{ "is-custom": source("headers").custom }}>{source("headers").label}</span>
            </div>

            <div class="api-defaults-item is-block">
              <span class="api-defaults-key">请求体</span>
              <span class="api-defaults-val">
                <Show when={defaults().body.trim()} fallback={<span class="api-defaults-empty">空</span>}>
                  <pre class="api-defaults-code">{defaults().body}</pre>
                </Show>
              </span>
              <span class="api-defaults-tag" classList={{ "is-custom": source("body").custom }}>{source("body").label}</span>
            </div>

            <div class="api-defaults-item">
              <span class="api-defaults-key">鉴权</span>
              <span class="api-defaults-val">
                <code>无</code>
                <span class="api-defaults-note">需要时在请求页「鉴权」分区配置</span>
              </span>
              <span class="api-defaults-tag">系统默认</span>
            </div>

            <div class="api-defaults-item">
              <span class="api-defaults-key">断言</span>
              <span class="api-defaults-val"><span class="api-defaults-empty">无</span></span>
              <span class="api-defaults-tag">系统默认</span>
            </div>
          </div>

          <div class="api-defaults-group">
            <h4>发送参数</h4>

            <div class="api-defaults-item">
              <span class="api-defaults-key">超时时间</span>
              <span class="api-defaults-val"><code>{settings().timeoutMs} ms</code></span>
              <span class="api-defaults-tag">设置页</span>
            </div>

            <div class="api-defaults-item">
              <span class="api-defaults-key">证书校验</span>
              <span class="api-defaults-val"><code>{settings().verifyTls ? "开启" : "关闭"}</code></span>
              <span class="api-defaults-tag">设置页</span>
            </div>

            <div class="api-defaults-item">
              <span class="api-defaults-key">跟随跳转</span>
              <span class="api-defaults-val"><code>{settings().followRedirects ? "开启" : "关闭"}</code></span>
              <span class="api-defaults-tag">设置页</span>
            </div>

            <div class="api-defaults-item">
              <span class="api-defaults-key">代理</span>
              <span class="api-defaults-val">
                <Show when={settings().proxy.trim()} fallback={<code>直连</code>}>
                  <code>{settings().proxy}</code>
                </Show>
              </span>
              <span class="api-defaults-tag">设置页</span>
            </div>
          </div>
        </div>

        <footer class="api-defaults-foot">
          <span class="api-defaults-note-line">
            <Icon name="info" size={12} />
            默认值只在新建请求时带入，当前请求的改动不会回写。系统默认：{API_REQUEST_DEFAULTS.method}、请求体 {bodyTypeLabel(API_REQUEST_DEFAULTS.bodyType)}
          </span>
          <button
            class="api-defaults-open"
            onClick={() => { void openSettingsWindow("api"); props.onClose(); }}
          >
            <Icon name="settings" size={12} />
            修改默认值
          </button>
        </footer>
      </section>
    </div>
  );
};
