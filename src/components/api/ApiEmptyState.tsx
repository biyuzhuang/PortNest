import { Component, For, Show } from "solid-js";
import { ColorIcon } from "../ColorIcon";
import { apiStore } from "../../stores/apiStore";
import { openSettingsWindow } from "../../utils/settingsWindow";

/**
 * 接口模块的空态：还没打开任何请求时的落地页。
 * 与资产列表空态（AssetList）同一套排版，只是把「新建连接」换成「新建请求」。
 */
export const ApiEmptyState: Component<{ compact?: boolean }> = (props) => {
  const recent = () => apiStore.history().slice(0, 3);

  const cards = [
    {
      title: "新建集合",
      hint: "按服务或业务域分组，可嵌套文件夹。",
      action: () => {
        const name = window.prompt("新集合名称");
        if (name?.trim()) void apiStore.createCollection(name.trim(), null);
      },
    },
    {
      title: "从 cURL 导入",
      hint: "把浏览器或终端里复制到的命令直接变成请求。",
      action: () => apiStore.openNewRequestDialog(null, "curl"),
    },
    {
      title: "配置环境变量",
      hint: "把 baseUrl、token 抽成变量，切换环境即可复用。",
      action: () => void openSettingsWindow("api"),
    },
  ];

  return (
    <div class="api-empty" style={{ height: "100%", padding: props.compact ? "32px 24px" : "56px 32px" }}>
      <span class="api-empty-icon">
        <ColorIcon name="api" size={26} />
      </span>
      <h3>选择一个请求，或新建一个</h3>
      <p>
        集合、环境与历史都存在本机的加密库里。没有账号、没有云端同步，换机器时导出即可搬走。
      </p>
      <div class="api-empty-actions">
        <button class="api-btn primary" style={{ height: "32px", "padding-inline": "16px" }} onClick={() => apiStore.openNewRequestDialog(null, "manual")}>
          新建请求
        </button>
        <button class="api-btn" style={{ height: "32px" }} onClick={() => apiStore.openNewRequestDialog(null, "curl")}>
          从 cURL 导入
        </button>
      </div>
      <div class="api-card-grid">
        <For each={cards}>
          {card => (
            <button class="api-card" onClick={card.action}>
              <b>{card.title}</b>
              <span>{card.hint}</span>
            </button>
          )}
        </For>
      </div>
      <Show when={recent().length > 0}>
        <div class="api-empty-recent">
          <span>最近发送</span>
          <For each={recent()}>
            {record => (
              <button
                class="api-chip"
                title={record.url}
                onClick={() => {
                  const tab = apiStore.openDraft({ name: record.name, method: record.method, url: record.url });
                  apiStore.patchTab(tab.id, { responseOpen: true });
                }}
              >
                <span class={`api-m ${record.method.toLowerCase()}`} style={{ "margin-right": "6px" }}>{record.method.slice(0, 4)}</span>
                {record.name || record.url}
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
};
