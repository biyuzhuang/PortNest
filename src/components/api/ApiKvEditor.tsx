import { Component, Index, Show } from "solid-js";
import { Icon } from "../Icon";
import type { ApiKv } from "../../utils/apiClient";

interface Props {
  rows: ApiKv[];
  onChange: (rows: ApiKv[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  /** 提示这一列可以逐行关闭（参数 / 请求头） */
  toggleable?: boolean;
}

/**
 * 键值表：查询参数、请求头、环境变量共用。
 * 与数据库工作区的表格保持同一视觉密度（28px 行、单元格间用 1px 分隔线）。
 */
export const ApiKvEditor: Component<Props> = (props) => {
  const rows = () => props.rows ?? [];

  const update = (index: number, patch: Partial<ApiKv>) => {
    props.onChange(rows().map((row, position) => (position === index ? { ...row, ...patch } : row)));
  };

  const remove = (index: number) => {
    props.onChange(rows().filter((_, position) => position !== index));
  };

  const append = () => {
    props.onChange([...rows(), { key: "", value: "", enabled: true }]);
  };

  return (
    <div class="api-kv">
      <div class="api-kv-row is-head">
        <div class="api-kv-cell api-kv-check" />
        <div class="api-kv-cell">{props.keyPlaceholder ?? "键"}</div>
        <div class="api-kv-cell">{props.valuePlaceholder ?? "值"}</div>
        <div class="api-kv-cell" />
      </div>
      <Index each={rows()}>
        {(row, index) => (
          <div class="api-kv-row" classList={{ "is-off": props.toggleable !== false && !row().enabled }}>
            <div class="api-kv-cell api-kv-check">
              <Show when={props.toggleable !== false}>
                <input
                  type="checkbox"
                  checked={row().enabled}
                  aria-label="启用该行"
                  onChange={event => update(index, { enabled: event.currentTarget.checked })}
                />
              </Show>
            </div>
            <div class="api-kv-cell">
              <input
                class="api-kv-input field-flush"
                value={row().key}
                placeholder={props.keyPlaceholder === "变量名" ? "变量名" : "键"}
                spellcheck={false}
                onInput={event => update(index, { key: event.currentTarget.value })}
              />
            </div>
            <div class="api-kv-cell">
              <input
                class="api-kv-input field-flush"
                value={row().value}
                placeholder={row().secret ? "已隐藏，点击修改" : "值，可用 {{变量}}"}
                spellcheck={false}
                onInput={event => update(index, { value: event.currentTarget.value })}
              />
            </div>
            <div class="api-kv-cell">
              <button class="api-kv-del" title="删除该行" aria-label="删除该行" onClick={() => remove(index)}>
                <Icon name="close" size={12} />
              </button>
            </div>
          </div>
        )}
      </Index>
      <button class="api-kv-add" onClick={append}>
        <Icon name="plus" size={12} />
        添加一行
      </button>
    </div>
  );
};
