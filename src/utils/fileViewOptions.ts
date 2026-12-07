/**
 * 文件管理器的显示偏好（列、隐藏文件等）。
 *
 * 这些偏好同时被两处读写：
 *  - `FileManager`（文件工作区里的列头开关、排序、隐藏文件）
 *  - 设置页「SSH / 终端 · 文件列表显示」
 * 两者可能在不同的窗口里（设置是独立窗口），所以写入后通过 BroadcastChannel +
 * 同窗口自定义事件广播，避免「设置改了但已经打开的文件列表没反应」。
 *
 * 存储仍沿用历史键 `portnest-file-view-options`，保持与旧版本数据兼容。
 */

export const FILE_VIEW_OPTIONS_KEY = "portnest-file-view-options";
const CHANNEL_NAME = "portnest-file-view-options";
const LOCAL_EVENT = "portnest:file-view-options";

export type FileColumnKey = "name" | "modified" | "type" | "size" | "permissions" | "owner";

export type FileViewColumns = Record<FileColumnKey, boolean>;

export const FILE_COLUMN_OPTIONS: Array<{ key: FileColumnKey; label: string; hint?: string }> = [
  { key: "name", label: "名称", hint: "必选" },
  { key: "modified", label: "修改时间" },
  { key: "type", label: "类型" },
  { key: "size", label: "大小" },
  { key: "permissions", label: "权限" },
  { key: "owner", label: "用户/组" },
];

/** 与旧版本默认值一致：名称、修改时间、类型、大小开启，权限与用户/组关闭 */
export const DEFAULT_FILE_COLUMNS: FileViewColumns = {
  name: true,
  modified: true,
  type: true,
  size: true,
  permissions: false,
  owner: false,
};

const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CHANNEL_NAME) : null;

function readAll(): Record<string, unknown> {
  if (typeof localStorage === "undefined") return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(FILE_VIEW_OPTIONS_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function readFileViewColumns(): FileViewColumns {
  const stored = readAll().columns;
  if (!stored || typeof stored !== "object") return { ...DEFAULT_FILE_COLUMNS };
  const source = stored as Record<string, unknown>;
  const next = { ...DEFAULT_FILE_COLUMNS };
  for (const key of Object.keys(next) as FileColumnKey[]) {
    if (typeof source[key] === "boolean") next[key] = source[key] as boolean;
  }
  // 名称列是行主键（图标、双击、右键都挂在上面），不允许被关掉
  next.name = true;
  return next;
}

export function readShowHiddenFiles(): boolean {
  return readAll().showHidden === true;
}

function broadcast() {
  channel?.postMessage({ revision: Date.now() });
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(LOCAL_EVENT));
}

function writeAll(next: Record<string, unknown>) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(FILE_VIEW_OPTIONS_KEY, JSON.stringify(next));
  broadcast();
}

export function writeFileViewColumns(columns: FileViewColumns, extra: Record<string, unknown> = {}) {
  const next = { ...readAll(), ...extra, columns: { ...columns, name: true } };
  writeAll(next);
}

/** 只改单个偏好（如隐藏文件），不动其它字段 */
export function patchFileViewOptions(patch: Record<string, unknown>) {
  writeAll({ ...readAll(), ...patch });
}

/** 整份写入（文件管理器保存自己的排序 / 传输选项时使用），会同步通知其它窗口 */
export function writeFileViewOptions(options: Record<string, unknown>) {
  writeAll(options);
}

/** 监听其它窗口 / 组件对显示偏好的修改，返回取消订阅函数 */
export function subscribeFileViewOptions(listener: () => void): () => void {
  const onMessage = () => listener();
  channel?.addEventListener("message", onMessage);
  const onLocal = () => listener();
  const onStorage = (event: StorageEvent) => {
    if (event.key === FILE_VIEW_OPTIONS_KEY) listener();
  };
  if (typeof window !== "undefined") {
    window.addEventListener(LOCAL_EVENT, onLocal);
    window.addEventListener("storage", onStorage);
  }
  return () => {
    channel?.removeEventListener("message", onMessage);
    if (typeof window !== "undefined") {
      window.removeEventListener(LOCAL_EVENT, onLocal);
      window.removeEventListener("storage", onStorage);
    }
  };
}
