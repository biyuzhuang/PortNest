/**
 * SFTP 工作区设置（设置页 → SSH / 终端 → SFTP 与文件列表显示）。
 *
 * 与 SSH / 终端的行为设置分开存放：这里的每一项都直接决定文件管理器的动作，
 * 而 terminalSettings 更多是终端自身的输入输出行为。
 *
 * 读取一律走 localStorage：设置可能来自独立设置窗口，写入后由各组件在下一次
 * 动作时读取最新值，避免「设置改了但已打开的文件管理器还用旧值」。
 */

export type SftpDefaultEditor = "builtin" | "system";
export type SftpDoubleClickAction = "auto" | "editor" | "system" | "select";

export interface SftpSettings {
  /** 文本文件默认用内置编辑器还是系统默认程序打开 */
  defaultEditor: SftpDefaultEditor;
  /** 文件列表读取超时（秒），0 表示不限制 */
  listTimeoutSec: number;
  /** 下载 / 另存为的默认目录，空字符串表示由系统决定 */
  downloadDir: string;
  /** 双击文件的动作 */
  doubleClickAction: SftpDoubleClickAction;
}

const STORAGE_KEY = "portnest-sftp-settings";

export const SFTP_LIST_TIMEOUT_MIN = 5;
export const SFTP_LIST_TIMEOUT_MAX = 600;
export const SFTP_LIST_TIMEOUT_DEFAULT = 60;

export const SFTP_SETTINGS_DEFAULTS: SftpSettings = {
  defaultEditor: "builtin",
  listTimeoutSec: SFTP_LIST_TIMEOUT_DEFAULT,
  downloadDir: "",
  doubleClickAction: "auto",
};

const normalizeTimeout = (value: unknown): number => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return SFTP_LIST_TIMEOUT_DEFAULT;
  if (numeric === 0) return 0;
  return Math.min(SFTP_LIST_TIMEOUT_MAX, Math.max(SFTP_LIST_TIMEOUT_MIN, Math.round(numeric)));
};

export function getSftpSettings(): SftpSettings {
  if (typeof localStorage === "undefined") return { ...SFTP_SETTINGS_DEFAULTS };
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null") as Partial<SftpSettings> | null;
    if (!stored) return { ...SFTP_SETTINGS_DEFAULTS };
    return {
      defaultEditor: stored.defaultEditor === "system" ? "system" : "builtin",
      listTimeoutSec: normalizeTimeout(stored.listTimeoutSec),
      downloadDir: typeof stored.downloadDir === "string" ? stored.downloadDir : "",
      doubleClickAction:
        stored.doubleClickAction === "editor" || stored.doubleClickAction === "system" || stored.doubleClickAction === "select"
          ? stored.doubleClickAction
          : "auto",
    };
  } catch {
    return { ...SFTP_SETTINGS_DEFAULTS };
  }
}

export function setSftpSettings(patch: Partial<SftpSettings>) {
  const next = { ...getSftpSettings(), ...patch };
  next.listTimeoutSec = normalizeTimeout(next.listTimeoutSec);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}

/** 判断是否适合进内置文本编辑器：常见文本后缀，且不是超大文件 */
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "log", "conf", "cfg", "ini", "env", "json", "json5", "yaml", "yml", "toml", "xml",
  "html", "htm", "css", "scss", "less", "js", "mjs", "cjs", "jsx", "ts", "tsx", "vue", "svelte",
  "py", "rb", "php", "go", "rs", "java", "kt", "kts", "c", "h", "cc", "cpp", "hpp", "cs", "swift",
  "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "sql", "gradle", "properties", "lock", "service", "nginx", "gitignore",
]);

/** 没有后缀、但本身就是纯文本的常见文件名 */
const TEXT_FILENAMES = new Set([
  ".env", ".gitignore", ".dockerignore", ".editorconfig", ".npmrc", ".bashrc", ".zshrc", ".profile", ".vimrc",
  "dockerfile", "makefile", "procfile", "readme", "license", "changelog",
]);

export function isTextLikeFile(name: string, size = 0): boolean {
  if (size > 2 * 1024 * 1024) return false;
  const lower = name.toLowerCase();
  if (TEXT_FILENAMES.has(lower)) return true;
  const trimmed = lower.startsWith(".") ? lower.slice(1) : lower;
  if (!trimmed.includes(".")) return false;
  const extension = trimmed.split(".").pop() || "";
  return TEXT_EXTENSIONS.has(extension);
}
