import { Channel, invoke } from "@tauri-apps/api/core";

export type SshErrorCode = "AUTHENTICATION" | "HOST_KEY" | "ENCODING" | "PORT_IN_USE" | "FORWARD_REJECTED" | "PROXY" | "REMOTE_CLOSED" | "SSH_ERROR";

export class SshApiError extends Error {
  constructor(
    public readonly code: SshErrorCode,
    message: string,
    public readonly retryable: boolean,
    public readonly detail?: unknown,
  ) {
    super(message);
    this.name = "SshError";
  }
}

const normalizeSshError = (cause: unknown): SshApiError => {
  if (cause instanceof SshApiError) return cause;
  const structured = typeof cause === "object" && cause !== null ? cause as Record<string, unknown> : undefined;
  const message = typeof structured?.message === "string" ? structured.message : String(cause);
  if (/authentication|permission denied|认证|密码错误/i.test(message)) return new SshApiError("AUTHENTICATION", message, false, cause);
  if (/host key|主机密钥|known_hosts/i.test(message)) return new SshApiError("HOST_KEY", message, false, cause);
  if (/编码|encoding|无法使用.*字符/i.test(message)) return new SshApiError("ENCODING", message, false, cause);
  if (/address.*in use|端口.*占用|监听.*失败/i.test(message)) return new SshApiError("PORT_IN_USE", message, false, cause);
  if (/forward.*reject|转发.*拒绝|不支持.*转发/i.test(message)) return new SshApiError("FORWARD_REJECTED", message, false, cause);
  if (/proxy|代理/i.test(message)) return new SshApiError("PROXY", message, true, cause);
  if (/remote.*closed|远端.*关闭|connection.*closed|broken pipe|连接已关闭/i.test(message)) return new SshApiError("REMOTE_CLOSED", message, true, cause);
  return new SshApiError("SSH_ERROR", message, typeof structured?.retryable === "boolean" ? structured.retryable : true, cause);
};

const sshInvoke = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
  try { return await invoke<T>(command, args); }
  catch (cause) { throw normalizeSshError(cause); }
};

// Connection types
export type TunnelType = "local" | "remote" | "dynamic";

export interface TunnelRule {
  id: string;
  name: string;
  tunnel_type: TunnelType;
  enabled: boolean;
  auto_start: boolean;
  bind_host: string;
  bind_port: number;
  target_host?: string;
  target_port?: number;
  allow_public_bind?: boolean;
}

export type TunnelStatus = "starting" | "running" | "stopping" | "stopped" | "error";

export interface TunnelRuntimeInfo {
  id: string;
  connection_id: string;
  rule_id: string;
  name: string;
  tunnel_type: TunnelType;
  bind_host: string;
  bind_port: number;
  target_host?: string;
  target_port?: number;
  status: TunnelStatus;
  active_connections: number;
  total_connections: number;
  error?: string;
}

export interface ConnectionConfig {
  id?: string;
  name: string;
  protocol: string;
  host: string;
  port: number;
  username: string;
  auth_type: string;
  password?: string;
  private_key?: string;
  passphrase?: string;
  key_id?: string;
  options?: string;
  tags?: string;
  color?: string;
  folder_id?: string;
  proxy_type?: "socks5" | "http" | "ssh_jump";
  proxy_host?: string;
  proxy_port?: number;
  proxy_username?: string;
  proxy_password?: string;
  jump_connection_id?: string;
  encoding?: string;
  timeout_ms?: number;
  database?: string;
  ssl_mode?: string;
  shell_type?: string;
  cwd?: string;
  custom_command?: string;
  tunnel_rules?: TunnelRule[];
}

export interface ConnectionRecord {
  id: string;
  name: string;
  protocol: string;
  host: string;
  port: number;
  username?: string;
  credential_id: string;
  options?: string;
  tags?: string;
  color?: string;
  folder_id?: string;
  sort_order: number;
  created_at: number;
  last_connected_at?: number;
}

export interface ConnectionResponse {
  id: string;
  name: string;
  protocol: string;
  status: string;
}

export interface ProtocolInfo {
  id: string;
  name: string;
}

export interface FolderRecord {
  id: string;
  name: string;
  parent_id: string | null;
  sort_order: number;
  created_at: number;
}

export interface SessionImportResult {
  folders: number;
  connections: number;
  skipped: number;
  password_required: number;
  private_key_required: number;
  warnings: string[];
}

export interface AIAnalyzeResult {
  summary: string;
  issues: Array<{
    severity: "Info" | "Warning" | "Error" | "Critical";
    title: string;
    description: string;
    suggestion?: string;
  }>;
  recommendations: string[];
  health_score: number;
}

export interface ShellOpenResponse {
  shell_id: string;
  encoding: string;
}

// ---------------------------------------------------------------------------
// 服务器概览（阶段三：SSH 主机状态仪表盘）
// ---------------------------------------------------------------------------

export interface DashboardSectionIssue {
  section: string;
  reason: string;
  stale: boolean;
}

export interface DashboardSystemInfo {
  hostname: string;
  os: string;
  kernel: string;
  arch: string;
  uptime_secs: number;
  load: [number, number, number];
  users: number;
  cores: number;
}

export interface DashboardCoreUsage {
  index: number;
  percent: number;
  user: number;
  system: number;
  iowait: number;
}

export interface DashboardCpuInfo {
  total: number;
  user: number;
  system: number;
  iowait: number;
  steal: number;
  cores: DashboardCoreUsage[];
}

export interface DashboardMemoryInfo {
  total_b: number;
  used_b: number;
  available_b: number;
  percent: number;
  swap_total_b: number;
  swap_used_b: number;
  swap_percent: number;
}

export interface DashboardMountInfo {
  fs: string;
  mount: string;
  total_b: number;
  used_b: number;
  avail_b: number;
  percent: number;
}

export interface DashboardDiskInfo {
  root_percent: number | null;
  root_total_b: number;
  root_used_b: number;
  mounts: DashboardMountInfo[];
}

export interface DashboardNetworkInfo {
  rx_bytes: number;
  tx_bytes: number;
  rx_rate: number | null;
  tx_rate: number | null;
  interfaces: Array<{ name: string; rx_bytes: number; tx_bytes: number }>;
}

export interface DashboardProcessInfo {
  pid: number;
  cpu: number;
  mem_percent: number;
  rss_b: number;
  name: string;
}

export interface DashboardGpuInfo {
  name: string;
  utilization: number;
  temperature: number;
  mem_used_b: number;
  mem_total_b: number;
  power_watts: number | null;
}

export interface DashboardSnapshot {
  connection_id: string;
  collected_at: number;
  duration_ms: number;
  backend_supported: boolean;
  message?: string | null;
  issues: DashboardSectionIssue[];
  system?: DashboardSystemInfo | null;
  cpu?: DashboardCpuInfo | null;
  memory?: DashboardMemoryInfo | null;
  disk?: DashboardDiskInfo | null;
  network?: DashboardNetworkInfo | null;
  processes?: DashboardProcessInfo[] | null;
  gpu?: DashboardGpuInfo[] | null;
}

export type SftpConflictPolicy = "overwrite" | "skip" | "rename" | "resume";

export interface SftpTransferOptions {
  conflict_policy?: SftpConflictPolicy;
  verify_checksum?: boolean;
  rate_limit_bps?: number;
}

export interface SftpQueueConfig {
  max_concurrent: number;
  rate_limit_bps: number;
  active: number;
}

export interface SftpTextFile {
  content: string;
  size: number;
  checksum: string;
}

export interface SftpTransferResult {
  transfer_id: string;
  status: string;
  transferred: number;
  total: number;
  actual_destination: string;
  checksum?: string | null;
}

export interface SftpTransferRecord {
  id: string;
  connection_id: string;
  direction: "upload" | "download" | "upload_dir" | "download_dir";
  source_path: string;
  destination_path: string;
  actual_destination: string;
  file_name: string;
  conflict_policy: SftpConflictPolicy;
  verify_checksum: boolean;
  status: "queued" | "running" | "cancelling" | "done" | "skipped" | "cancelled" | "error" | "interrupted";
  transferred: number;
  total: number;
  checksum?: string | null;
  error?: string | null;
  created_at: number;
  updated_at: number;
  completed_at?: number | null;
}

export interface SshRouteTestResult {
  success: boolean;
  route: string;
  stage: string;
  message: string;
  suggestion?: string;
}

export interface LocalShellProfile {
  shellType?: string;
  cwd?: string;
  customCommand?: string;
  encoding?: string;
}

/** 解析连接 options JSON 中的本地终端配置 */
export const parseLocalProfile = (options?: string): { shell_type?: string; cwd?: string; custom_command?: string } => {
  try {
    const parsed = JSON.parse(options || "{}") as Record<string, unknown>;
    return {
      shell_type: typeof parsed.shell_type === "string" ? parsed.shell_type : undefined,
      cwd: typeof parsed.cwd === "string" ? parsed.cwd : undefined,
      custom_command: typeof parsed.custom_command === "string" ? parsed.custom_command : undefined,
    };
  } catch {
    return {};
  }
};

export const localShellDisplayName = (shellType?: string): string => {
  switch (shellType) {
    case "cmd": return "命令提示符 (cmd)";
    case "powershell":
    case "powershell5": return "PowerShell 5.1";
    case "powershell7":
    case "pwsh": return "PowerShell 7";
    case "bash": return "Git Bash";
    case "wsl": return "WSL";
    case "custom": return "自定义命令";
    default: return "本地终端";
  }
};

export interface SshKeyRecord {
  id: string;
  name: string;
  file_name: string;
  key_type: string;
  created_at: number;
  updated_at: number;
}

export interface AssetOrderItem {
  id: string;
  parent_id: string | null;
  sort_order: number;
}

export interface PingResult {
  reachable: boolean;
  latency_ms: number | null;
}

export interface QueryColumnMetadata {
  name: string;
  type_name: string;
  charset: number;
  flags: number;
}

export interface QueryResult {
  columns: string[];
  column_metadata?: QueryColumnMetadata[];
  rows: Array<{ values: any[] }>;
  affected_rows: number;
  execution_time_ms: number;
  last_insert_id?: number;
  truncated?: boolean;
  /** 实际执行的语句，用于表数据页底部的 SQL 状态栏 */
  statement?: string | null;
}

/** 批量执行时单条语句的结果；失败时 result 为 null、error 有内容 */
export interface StatementOutcome {
  /** 从 1 开始，与界面「结果 N」对应 */
  index: number;
  statement: string;
  result: QueryResult | null;
  error: string | null;
  duration_ms: number;
}

/** 批量执行的总体结果。transaction 说明这批语句是否在自动事务里 */
export interface BatchExecutionResult {
  statements: StatementOutcome[];
  /** committed | rolled_back | rollback_failed | manual | none */
  transaction: "committed" | "rolled_back" | "rollback_failed" | "manual" | "none";
  /** 含隐式提交语句（MySQL DDL），回滚无法覆盖 */
  partial: boolean;
  error: string | null;
}

/** 表数据页排序要求（后端会按 information_schema 校验列名） */
export interface RowOrderBy { column: string; direction: "asc" | "desc" }

/** 表数据页筛选条件：指定列或整表 LIKE 匹配（v1，保留兼容） */
export interface RowFilter { column?: string | null; text: string }

/** 多条件筛选的操作符白名单，必须与 Rust 侧 `RowFilterOperator` 一致 */
export type RowFilterOperator =
  | "contains" | "not_contains" | "starts_with" | "ends_with"
  | "eq" | "ne" | "gt" | "gte" | "lt" | "lte"
  | "between" | "is_null" | "is_not_null";

export interface RowFilterCondition {
  column: string;
  operator: RowFilterOperator;
  value?: string | null;
  value2?: string | null;
}

/** 多条件筛选规格（v2）。conditions 为空等价于不筛选。 */
export interface RowFilterSpec {
  conjunction: "and" | "or";
  conditions: RowFilterCondition[];
}

export interface MysqlDatabaseInfo { name: string; charset?: string; collation?: string }
export interface MysqlCharsetInfo { name: string; description: string; default_collation: string; collations: string[] }
export interface MysqlSqlImportResult { total: number; completed: number; failures: Array<{ statement: number; summary: string }> }
export interface MysqlSqlExportResult { tables: number; rows: number; bytes: number }
export interface MysqlTableInfo { name: string; kind: string; engine?: string; rows?: number; comment: string; data_length?: number; index_length?: number; auto_increment?: number; collation?: string; created_at?: string; updated_at?: string; row_format?: string; checked_at?: string; data_free?: number; max_data_length?: number; create_options?: string }
export interface MysqlColumnInfo { name: string; data_type: string; column_type: string; nullable: boolean; default_value?: string; extra: string; comment: string; key: string; charset?: string; collation?: string; ordinal: number; generation_expression?: string }
export interface MysqlIndexInfo { name: string; unique: boolean; /** 是否主键索引（MySQL 主键名恒为 PRIMARY，PostgreSQL 为 `<表>_pkey`） */ primary?: boolean; column?: string; sequence: number; prefix_length?: number; direction?: string; index_type: string }
export interface MysqlColumnDefinition { name: string; column_type: string; nullable: boolean; default_value?: string; auto_increment: boolean; charset?: string; collation?: string; comment: string; generation_expression?: string; extra?: string }
export interface MysqlIndexDefinition { name: string; kind: "PRIMARY" | "UNIQUE" | "INDEX"; columns: Array<{ name: string; prefix_length?: number; direction?: string }> }
export interface MysqlForeignKeyDefinition {
  name: string;
  columns: string[];
  referenced_table: string;
  /** PostgreSQL 允许跨 schema 引用；MySQL 恒为空 */
  referenced_schema?: string | null;
  referenced_columns: string[];
  on_delete?: string;
  on_update?: string;
}
export interface MysqlTableDefinition { database: string; name: string; original_name?: string; engine?: string; charset?: string; collation?: string; comment: string; columns: MysqlColumnDefinition[]; indexes: MysqlIndexDefinition[]; foreign_keys?: MysqlForeignKeyDefinition[] }
export interface MysqlAutocompleteItem { table: string; column: string }
export interface MysqlExplainResult { json_plan?: unknown; columns: string[]; rows: unknown[][]; message?: string }
export interface MysqlTableChangeSet {
  inserts: Array<Record<string, unknown>>;
  updates: Array<{ values: Record<string, unknown>; original: Record<string, unknown> }>;
  deletes: Array<Record<string, unknown>>;
}

// 通用数据库工作区类型。保留 MySQL 旧名称以兼容已有代码，同时为新数据库
// 协议提供语义中性的别名，避免 UI 与某一种数据库耦合。
export type DatabaseInfo = MysqlDatabaseInfo;
export type DatabaseCharsetInfo = MysqlCharsetInfo;
export type DatabaseSqlImportResult = MysqlSqlImportResult;
export type DatabaseSqlExportResult = MysqlSqlExportResult;
export type DatabaseTableInfo = MysqlTableInfo;
export type DatabaseColumnInfo = MysqlColumnInfo;
export type DatabaseIndexInfo = MysqlIndexInfo;
export type DatabaseColumnDefinition = MysqlColumnDefinition;
export type DatabaseIndexDefinition = MysqlIndexDefinition;
export type DatabaseTableDefinition = MysqlTableDefinition;
export type DatabaseForeignKeyDefinition = MysqlForeignKeyDefinition;
export type DatabaseAutocompleteItem = MysqlAutocompleteItem;
export type DatabaseExplainResult = MysqlExplainResult;
export type DatabaseTableChangeSet = MysqlTableChangeSet;

// ---- 数据库连接诊断（迭代 A） -------------------------------------------

export type DbTestStageStatus = "ok" | "warn" | "skipped" | "failed";

export interface DbTestStage {
  id: string;
  label: string;
  status: DbTestStageStatus;
  duration_ms: number;
  detail?: string | null;
  hint?: string | null;
}

export interface DbTlsInfo {
  mode: string;
  negotiated: boolean;
  protocol?: string | null;
  cipher?: string | null;
  verified?: boolean | null;
}

export interface DbTestReport {
  ok: boolean;
  stages: DbTestStage[];
  rtt_ms: number;
  server_version?: string | null;
  tls?: DbTlsInfo | null;
  current_database?: string | null;
  charset?: string | null;
  timezone?: string | null;
  read_only?: boolean | null;
  warnings: string[];
  error_code?: string | null;
  error_message?: string | null;
  error_hint?: string | null;
}

export interface DbConnectionInfo {
  protocol: string;
  state: "connected" | "degraded" | string;
  latency_ms?: number | null;
  server_version?: string | null;
  current_database?: string | null;
  read_only?: boolean | null;
  tls_mode?: string | null;
  pool_min: number;
  pool_max: number;
}

/** 支持数据库管理工作区的协议。新增数据库时只需扩展此集合。 */
export const DATABASE_PROTOCOLS = ["mysql", "postgresql", "highgo"] as const;
export const isDatabaseProtocol = (protocol?: string): boolean =>
  !!protocol && (DATABASE_PROTOCOLS as readonly string[]).includes(protocol);

/** PostgreSQL 系协议：PostgreSQL 与瀚高数据库共用同一套 SQL/管理实现。 */
export const POSTGRES_COMPATIBLE_PROTOCOLS = ["postgresql", "highgo"] as const;
export const isPostgresCompatibleProtocol = (protocol?: string): boolean =>
  !!protocol && (POSTGRES_COMPATIBLE_PROTOCOLS as readonly string[]).includes(protocol);
export interface ChatMessage {
  role: string;
  content: string;
}

export interface ChatResponse {
  message: ChatMessage;
  analysis?: AIAnalyzeResult;
}

export interface AIProviderModel {
  model: string;
  enabled: boolean;
  context_window: number;
  max_output: number;
  temperature?: number | null;
  supports_tool_calling: boolean;
  supports_image_input: boolean;
  supports_image_output: boolean;
}

export interface AIProviderConfig {
  id: string;
  enabled: boolean;
  provider: string;
  protocol: "openai_chat" | "anthropic" | "ollama" | string;
  endpoint: string;
  api_key: string;
  /** 当前启用模型，后端会与 models 中首个启用项保持同步。 */
  model: string;
  models: AIProviderModel[];
  display_name: string;
  context_window: number;
  max_output: number;
  temperature?: number | null;
  custom_headers: Record<string, string>;
  custom_user_agent?: string;
  proxy_mode?: "auto" | "none" | string;
  remark?: string;
}

export interface AIChatMessage {
  role: "user" | "assistant" | "system" | string;
  content: string;
}

export interface AIChatRequest {
  mode: "general" | "terminal" | "sql" | string;
  messages: AIChatMessage[];
  connection_id?: string | null;
  user_context?: string | null;
  provider_id?: string | null;
  model?: string | null;
}

export interface AIChatResponse {
  content: string;
  provider: string;
  model: string;
}

export interface AIChatStreamEvent {
  kind: "start" | "delta" | "done" | "error" | string;
  delta?: string | null;
  provider?: string | null;
  model?: string | null;
}

export interface AiToolAuditRecord {
  id: string;
  created_at: number;
  connection_id?: string | null;
  mode: string;
  tool_name: string;
  payload: string;
  risk: string;
  status: string;
  result?: string | null;
}

export interface AiToolAuditRequest {
  connection_id?: string | null;
  mode: string;
  tool_name: string;
  payload: string;
  risk: string;
  status: string;
  result?: string | null;
}

export interface CommandVariable { name: string; default_value?: string; choices?: string[]; sensitive?: boolean }
export interface CommandSnippet { id: string; kind: "snippet" | "task"; name: string; description?: string; content: string; folder?: string; tags: string; variables: string; favorite: boolean; created_at: number; updated_at: number }

// Tauri API wrapper
export const api = {
  // Connection management
  async saveConnection(config: ConnectionConfig): Promise<ConnectionResponse> {
    return invoke("save_connection", { config });
  },

  async getConnections(): Promise<ConnectionRecord[]> {
    return invoke("get_connections");
  },

  async getConnectionConfig(id: string): Promise<ConnectionConfig> {
    return invoke("get_connection_config", { id });
  },

  async deleteConnection(id: string): Promise<void> {
    return invoke("delete_connection", { id });
  },

  async analyzeConnection(connectionId: string): Promise<AIAnalyzeResult> {
    return invoke("analyze_connection", { connectionId });
  },

  async getProtocols(): Promise<ProtocolInfo[]> {
    return invoke("get_protocols");
  },

  async pingHost(host: string, port: number): Promise<PingResult> {
    return invoke("ping_host", { host, port });
  },

  // Dashboard operations
  async dashboardCollect(connectionId: string): Promise<DashboardSnapshot> {
    return invoke("dashboard_collect", { connectionId });
  },

  async dashboardCancel(connectionId: string): Promise<void> {
    return invoke("dashboard_cancel", { connectionId });
  },

  async updateSshHostKey(connectionId: string, fingerprint: string): Promise<void> {
    return sshInvoke("update_ssh_host_key", { connectionId, fingerprint });
  },

  // Shell operations
  async openShell(connectionId: string, cols: number, rows: number): Promise<ShellOpenResponse> {
    return sshInvoke("open_shell", { connectionId, cols, rows });
  },

  async openLocalShell(cols: number, rows: number, profile?: LocalShellProfile): Promise<ShellOpenResponse> {
    return invoke("open_local_shell", {
      cols,
      rows,
      shellType: profile?.shellType ?? null,
      cwd: profile?.cwd ?? null,
      customCommand: profile?.customCommand ?? null,
      encoding: profile?.encoding ?? null,
    });
  },

  async writeShell(shellId: string, data: string): Promise<void> {
    return sshInvoke("write_shell", { shellId, data });
  },

  async readShell(shellId: string): Promise<string> {
    return sshInvoke("read_shell", { shellId });
  },

  async setShellEncoding(shellId: string, encoding: string): Promise<string> {
    return sshInvoke("set_shell_encoding", { shellId, encoding });
  },

  async resizeShell(shellId: string, cols: number, rows: number): Promise<void> {
    return sshInvoke("resize_shell", { shellId, cols, rows });
  },

  async closeShell(shellId: string): Promise<void> {
    return sshInvoke("close_shell", { shellId });
  },

  async disconnectShell(shellId: string): Promise<void> {
    return sshInvoke("disconnect_shell", { shellId });
  },

  async startTunnel(connectionId: string, ruleId: string): Promise<TunnelRuntimeInfo> {
    return sshInvoke("start_tunnel", { connectionId, ruleId });
  },

  async stopTunnel(tunnelId: string): Promise<void> {
    return sshInvoke("stop_tunnel", { tunnelId });
  },

  async listTunnels(connectionId?: string): Promise<TunnelRuntimeInfo[]> {
    return sshInvoke("list_tunnels", { connectionId: connectionId ?? null });
  },

  async probeTunnel(tunnelId: string, dynamicHost: string, dynamicPort: number): Promise<string> {
    return sshInvoke("probe_tunnel", { tunnelId, dynamicHost, dynamicPort });
  },

  async stopAllTunnels(connectionId?: string): Promise<void> {
    return sshInvoke("stop_all_tunnels", { connectionId: connectionId ?? null });
  },


  // AI chat operations
  async chatWithAI(connectionId: string, message: string): Promise<ChatResponse> {
    return invoke("chat_with_ai", { connectionId, message });
  },
  async aiGetConfig(): Promise<AIProviderConfig | null> { return invoke("ai_get_config"); },
  async aiGetConfigs(): Promise<AIProviderConfig[]> { return invoke("ai_get_configs"); },
  async aiSaveConfig(config: AIProviderConfig): Promise<AIProviderConfig> { return invoke("ai_save_config", { config }); },
  async aiDeleteConfig(id: string): Promise<void> { return invoke("ai_delete_config", { id }); },
  async aiTestConfig(config: AIProviderConfig): Promise<string> { return invoke("ai_test_config", { config }); },
  async aiListModels(config: AIProviderConfig): Promise<string[]> { return invoke("ai_list_models", { config }); },
  async aiChat(request: AIChatRequest): Promise<AIChatResponse> { return invoke("ai_chat", { request }); },
  async aiChatStream(request: AIChatRequest, onEvent: (event: AIChatStreamEvent) => void): Promise<void> {
    const channel = new Channel<AIChatStreamEvent>();
    channel.onmessage = onEvent;
    return invoke("ai_chat_stream", { request, onEvent: channel });
  },
  async aiAuditTool(request: AiToolAuditRequest): Promise<AiToolAuditRecord> { return invoke("ai_audit_tool", { request }); },
  async aiListToolAudit(limit = 50): Promise<AiToolAuditRecord[]> { return invoke("ai_list_tool_audit", { limit }); },
  async aiClearToolAudit(): Promise<void> { return invoke("ai_clear_tool_audit"); },

  // SFTP operations
  async openSftp(connectionId: string): Promise<{ sftp_id: string }> {
    return sshInvoke("open_sftp", { connectionId });
  },

  async openSftpForShell(shellId: string): Promise<{ sftp_id: string }> {
    return sshInvoke("open_sftp_for_shell", { shellId });
  },

  async listSftpDir(sftpId: string, path: string, timeoutSecs?: number): Promise<FileInfo[]> {
    return sshInvoke("list_sftp_dir", { sftpId, path, timeoutSecs: timeoutSecs ?? null });
  },

  /** 用系统默认程序打开远程文件（先由后端下载到临时目录） */
  async sftpOpenExternally(sftpId: string, remotePath: string): Promise<void> {
    return sshInvoke("sftp_open_externally", { sftpId, remotePath });
  },

  async sftpDownload(sftpId: string, remotePath: string, localPath: string, options?: SftpTransferOptions): Promise<SftpTransferResult> {
    return sshInvoke("sftp_download", { sftpId, remotePath, localPath, options: options ?? null });
  },

  async sftpUpload(sftpId: string, localPath: string, remotePath: string, options?: SftpTransferOptions): Promise<SftpTransferResult> {
    return sshInvoke("sftp_upload", { sftpId, localPath, remotePath, options: options ?? null });
  },

  async sftpDownloadDirectory(sftpId: string, remotePath: string, localPath: string, options?: SftpTransferOptions): Promise<SftpTransferResult> {
    return sshInvoke("sftp_download_directory", { sftpId, remotePath, localPath, options: options ?? null });
  },

  async sftpUploadDirectory(sftpId: string, localPath: string, remotePath: string, options?: SftpTransferOptions): Promise<SftpTransferResult> {
    return sshInvoke("sftp_upload_directory", { sftpId, localPath, remotePath, options: options ?? null });
  },

  async sftpCreateDir(sftpId: string, path: string): Promise<void> {
    return sshInvoke("sftp_create_dir", { sftpId, path });
  },
  async mysqlConnect(connectionId: string): Promise<void> { return invoke("mysql_connect", { connectionId }); },
  async mysqlDisconnect(connectionId: string): Promise<void> { return invoke("mysql_disconnect", { connectionId }); },
  async mysqlListDatabases(connectionId: string): Promise<MysqlDatabaseInfo[]> { return invoke("mysql_list_databases", { connectionId }); },
  async mysqlListCharsets(connectionId: string): Promise<MysqlCharsetInfo[]> { return invoke("mysql_list_charsets", { connectionId }); },
  async mysqlListTables(connectionId: string, database: string): Promise<MysqlTableInfo[]> { return invoke("mysql_list_tables", { connectionId, database }); },
  async mysqlListColumns(connectionId: string, database: string, table: string): Promise<MysqlColumnInfo[]> { return invoke("mysql_list_columns", { connectionId, database, table }); },
  async mysqlListIndexes(connectionId: string, database: string, table: string): Promise<MysqlIndexInfo[]> { return invoke("mysql_list_indexes", { connectionId, database, table }); },
  async mysqlExecuteSql(connectionId: string, sql: string, database?: string): Promise<QueryResult> { return invoke("mysql_execute_sql", { connectionId, sql, database: database || null }); },
  async mysqlCancelQuery(connectionId: string): Promise<void> { return invoke("mysql_cancel_query", { connectionId }); },
  async mysqlAutocomplete(connectionId: string, database: string): Promise<MysqlAutocompleteItem[]> { return invoke("mysql_autocomplete", { connectionId, database }); },
  async mysqlExplainSql(connectionId: string, sql: string, database?: string): Promise<MysqlExplainResult> { return invoke("mysql_explain_sql", { connectionId, sql, database: database || null }); },
  async mysqlSaveSql(path: string, sql: string): Promise<void> { return invoke("mysql_save_sql", { path, sql }); },
  async mysqlFetchRows(connectionId: string, database: string, table: string, page = 1, pageSize = 100): Promise<QueryResult> { return invoke("mysql_fetch_rows", { connectionId, database, table, page, pageSize }); },
  async mysqlCreateDatabase(connectionId: string, name: string, charset = "utf8mb4", collation?: string): Promise<void> { return invoke("mysql_create_database", { connectionId, name, charset, collation: collation || null }); },
  async mysqlDropDatabase(connectionId: string, database: string): Promise<void> { return invoke("mysql_drop_database", { connectionId, database }); },
  async mysqlCreateTable(connectionId: string, definition: MysqlTableDefinition): Promise<{ statements: string[]; completed: number; error?: string }> { return invoke("mysql_create_table", { connectionId, definition }); },
  async mysqlPreviewTable(connectionId: string, definition: MysqlTableDefinition): Promise<string[]> { return invoke("mysql_preview_table", { connectionId, definition }); },
  async mysqlApplyTable(connectionId: string, definition: MysqlTableDefinition, preview?: string[]): Promise<{ statements: string[]; completed: number; error?: string }> { return invoke("mysql_apply_table", { connectionId, definition, preview: preview && preview.length ? preview : null }); },
  async mysqlTableAction(connectionId: string, database: string, table: string, action: "truncate" | "drop" | "rename" | "clone", target?: string): Promise<void> { return invoke("mysql_table_action", { connectionId, database, table, action, target: target || null }); },
  async mysqlShowCreate(connectionId: string, database: string, table: string): Promise<string> { return invoke("mysql_show_create", { connectionId, database, table }); },
  async mysqlMutateRow(connectionId: string, database: string, table: string, action: "insert" | "update" | "delete", values: Record<string, unknown>, original: Record<string, unknown> = {}): Promise<number> { return invoke("mysql_mutate_row", { connectionId, database, table, action, mutation: { values, original } }); },
  async mysqlApplyTableChanges(connectionId: string, database: string, table: string, changes: MysqlTableChangeSet): Promise<number> { return invoke("mysql_apply_table_changes", { connectionId, database, table, changes }); },
  async mysqlImportCsv(connectionId: string, database: string, table: string, csv: string): Promise<number> { return invoke("mysql_import_csv", { connectionId, database, table, csv }); },
  async mysqlImportSql(connectionId: string, path: string, database?: string, continueOnError = false): Promise<MysqlSqlImportResult> { return invoke("mysql_import_sql", { connectionId, options: { path, database: database || null, continue_on_error: continueOnError } }); },
  async mysqlExportSql(connectionId: string, path: string, database: string): Promise<MysqlSqlExportResult> { return invoke("mysql_export_sql", { connectionId, options: { path, database } }); },

  // 通用数据库 API：MySQL / PostgreSQL 共用同一套方法，后端按连接协议分派。
  async databaseConnect(connectionId: string): Promise<void> { return invoke("database_connect", { connectionId }); },
  async databaseDisconnect(connectionId: string): Promise<void> { return invoke("database_disconnect", { connectionId }); },
  async databaseListDatabases(connectionId: string): Promise<DatabaseInfo[]> { return invoke("database_list_databases", { connectionId }); },
  async databaseListCharsets(connectionId: string): Promise<DatabaseCharsetInfo[]> { return invoke("database_list_charsets", { connectionId }); },
  async databaseListTables(connectionId: string, database: string): Promise<DatabaseTableInfo[]> { return invoke("database_list_tables", { connectionId, database }); },
  async databaseListColumns(connectionId: string, database: string, table: string): Promise<DatabaseColumnInfo[]> { return invoke("database_list_columns", { connectionId, database, table }); },
  async databaseListIndexes(connectionId: string, database: string, table: string): Promise<DatabaseIndexInfo[]> { return invoke("database_list_indexes", { connectionId, database, table }); },
  async databaseExecuteSql(connectionId: string, sql: string, database?: string): Promise<QueryResult> { return invoke("database_execute_sql", { connectionId, sql, database: database || null }); },
  /** 一次提交多条语句，返回逐条结果；后端遇到第一条失败即停止 */
  async databaseExecuteSqlBatch(connectionId: string, sql: string, database?: string, stopOnError = true): Promise<BatchExecutionResult> { return invoke("database_execute_sql_batch", { connectionId, sql, database: database || null, stopOnError }); },
  async databaseCancelQuery(connectionId: string): Promise<void> { return invoke("database_cancel_query", { connectionId }); },
  async databaseAutocomplete(connectionId: string, database: string): Promise<DatabaseAutocompleteItem[]> { return invoke("database_autocomplete", { connectionId, database }); },
  async databaseExplainSql(connectionId: string, sql: string, database?: string): Promise<DatabaseExplainResult> { return invoke("database_explain_sql", { connectionId, sql, database: database || null }); },
  async databaseSaveSql(path: string, sql: string): Promise<void> { return invoke("database_save_sql", { path, sql }); },
  async databaseFetchRows(connectionId: string, database: string, table: string, page = 1, pageSize = 100, orderBy?: RowOrderBy | null, filter?: RowFilter | null, orders?: RowOrderBy[] | null, filters?: RowFilterSpec | null): Promise<QueryResult> { return invoke("database_fetch_rows", { connectionId, database, table, page, pageSize, orderBy: orderBy ?? null, filter: filter && filter.text.trim() ? filter : null, orders: orders && orders.length ? orders : null, filters: filters && filters.conditions.length ? filters : null }); },
  async databaseListForeignKeys(connectionId: string, database: string, table: string): Promise<DatabaseForeignKeyDefinition[]> { return invoke("database_list_foreign_keys", { connectionId, database, table }); },
  async databaseCreateDatabase(connectionId: string, name: string, charset = "utf8mb4", collation?: string): Promise<void> { return invoke("database_create_database", { connectionId, name, charset, collation: collation || null }); },
  async databaseDropDatabase(connectionId: string, database: string): Promise<void> { return invoke("database_drop_database", { connectionId, database }); },
  async databaseCreateTable(connectionId: string, definition: DatabaseTableDefinition): Promise<{ statements: string[]; completed: number; error?: string }> { return invoke("database_create_table", { connectionId, definition }); },
  async databasePreviewTable(connectionId: string, definition: DatabaseTableDefinition): Promise<string[]> { return invoke("database_preview_table", { connectionId, definition }); },
  async databaseApplyTable(connectionId: string, definition: DatabaseTableDefinition, preview?: string[]): Promise<{ statements: string[]; completed: number; error?: string }> { return invoke("database_apply_table", { connectionId, definition, preview: preview && preview.length ? preview : null }); },
  async databaseTableAction(connectionId: string, database: string, table: string, action: "truncate" | "drop" | "rename" | "clone", target?: string): Promise<void> { return invoke("database_table_action", { connectionId, database, table, action, target: target || null }); },
  async databaseShowCreate(connectionId: string, database: string, table: string): Promise<string> { return invoke("database_show_create", { connectionId, database, table }); },
  async databaseMutateRow(connectionId: string, database: string, table: string, action: "insert" | "update" | "delete", values: Record<string, unknown>, original: Record<string, unknown> = {}): Promise<number> { return invoke("database_mutate_row", { connectionId, database, table, action, mutation: { values, original } }); },
  async databaseApplyTableChanges(connectionId: string, database: string, table: string, changes: DatabaseTableChangeSet): Promise<number> { return invoke("database_apply_table_changes", { connectionId, database, table, changes }); },
  async databaseImportCsv(connectionId: string, database: string, table: string, csv: string): Promise<number> { return invoke("database_import_csv", { connectionId, database, table, csv }); },
  async databaseImportSql(connectionId: string, path: string, database?: string, continueOnError = false): Promise<DatabaseSqlImportResult> { return invoke("database_import_sql", { connectionId, options: { path, database: database || null, continue_on_error: continueOnError } }); },
  async databaseExportSql(connectionId: string, path: string, database: string, table?: string): Promise<DatabaseSqlExportResult> { return invoke("database_export_sql", { connectionId, options: { path, database, table: table || null } }); },
  /** 用尚未保存的配置探测一条数据库连接（分阶段报告） */
  async databaseTestConnection(config: ConnectionConfig): Promise<DbTestReport> { return invoke("database_test_connection", { config }); },
  /** 连通性检查，返回往返耗时（毫秒） */
  async databasePing(connectionId: string): Promise<number> { return invoke("database_ping", { connectionId }); },
  /** 已建立连接的服务器信息（版本 / 当前库 / TLS / 只读） */
  async databaseConnectionInfo(connectionId: string): Promise<DbConnectionInfo> { return invoke("database_connection_info", { connectionId }); },

  async sftpCreateFile(sftpId: string, path: string): Promise<void> {
    return sshInvoke("sftp_create_file", { sftpId, path });
  },

  async cancelSftpTransfer(sftpId: string, transferId: string): Promise<void> {
    return sshInvoke("sftp_cancel_transfer", { sftpId, transferId });
  },

  async listSftpTransfers(connectionId: string): Promise<SftpTransferRecord[]> {
    return sshInvoke("list_sftp_transfers", { connectionId });
  },

  async retrySftpTransfer(sftpId: string, transferId: string): Promise<SftpTransferResult> {
    return sshInvoke("sftp_retry_transfer", { sftpId, transferId });
  },

  async clearSftpTransferHistory(connectionId: string): Promise<number> {
    return sshInvoke("clear_sftp_transfer_history", { connectionId });
  },

  async configureSftpTransferQueue(maxConcurrent: number, rateLimitBps: number): Promise<SftpQueueConfig> {
    return sshInvoke("configure_sftp_transfer_queue", { maxConcurrent, rateLimitBps });
  },

  async getSftpTransferQueue(): Promise<SftpQueueConfig> {
    return sshInvoke("get_sftp_transfer_queue");
  },

  async sftpSetPermissions(sftpId: string, path: string, mode: number): Promise<void> {
    return sshInvoke("sftp_set_permissions", { sftpId, path, mode });
  },

  async sftpSetOwner(sftpId: string, path: string, uid?: number, gid?: number): Promise<void> {
    return sshInvoke("sftp_set_owner", { sftpId, path, uid: uid ?? null, gid: gid ?? null });
  },

  async sftpReadTextFile(sftpId: string, path: string): Promise<SftpTextFile> {
    return sshInvoke("sftp_read_text_file", { sftpId, path });
  },

  async sftpWriteTextFile(sftpId: string, path: string, content: string, expectedChecksum: string): Promise<string> {
    return sshInvoke("sftp_write_text_file", { sftpId, path, content, expectedChecksum });
  },

  async sftpDeleteFile(sftpId: string, path: string): Promise<void> {
    return sshInvoke("sftp_delete_file", { sftpId, path });
  },

  async sftpDeleteDir(sftpId: string, path: string): Promise<void> {
    return sshInvoke("sftp_delete_dir", { sftpId, path });
  },

  async sftpRename(sftpId: string, oldPath: string, newPath: string): Promise<void> {
    return sshInvoke("sftp_rename", { sftpId, oldPath, newPath });
  },

  async closeSftp(sftpId: string): Promise<void> {
    return sshInvoke("close_sftp", { sftpId });
  },
  async closeSftpIndependent(sftpId: string): Promise<void> {
    return sshInvoke("close_sftp_independent", { sftpId });
  },

  // Folder operations
  async getFolders(): Promise<FolderRecord[]> {
    return invoke("get_folders");
  },

  async saveFolder(id: string, name: string, parentId?: string): Promise<void> {
    return invoke("save_folder", { id, name, parentId: parentId ?? null });
  },

  async deleteFolder(id: string): Promise<void> {
    return invoke("delete_folder", { id });
  },

  async moveConnectionToFolder(connectionId: string, folderId?: string): Promise<void> {
    return invoke("move_connection_to_folder", { connectionId, folderId: folderId ?? null });
  },

  async renameFolder(id: string, name: string): Promise<void> {
    return invoke("rename_folder", { id, name });
  },

  async getSshKeys(): Promise<SshKeyRecord[]> {
    return invoke("get_ssh_keys");
  },

  async saveSshKey(name: string, fileName: string, privateKey: string): Promise<SshKeyRecord> {
    return invoke("save_ssh_key", { name, fileName, privateKey });
  },

  async deleteSshKey(id: string): Promise<void> {
    return invoke("delete_ssh_key", { id });
  },

  async exportSessions(includePasswords: boolean, includePrivateKeys: boolean): Promise<string> {
    return invoke("export_sessions", { includePasswords, includePrivateKeys });
  },

  async importSessions(json: string): Promise<SessionImportResult> {
    return invoke("import_sessions", { json });
  },

  async importXshellSessions(sessionDir: string): Promise<SessionImportResult> {
    return invoke("import_xshell_sessions", { sessionDir });
  },

  async detectXshellSessionsDir(): Promise<string | null> {
    return invoke("detect_xshell_sessions_dir");
  },

  async updateAssetOrder(connections: AssetOrderItem[], folders: AssetOrderItem[]): Promise<void> {
    return invoke("update_asset_order", { connections, folders });
  },

  async readClipboardText(): Promise<string> {
    return invoke("read_clipboard_text");
  },

  async writeClipboardText(text: string): Promise<void> {
    return invoke("write_clipboard_text", { text });
  },

  // Test connection
  async testConnection(config: ConnectionConfig): Promise<string> {
    return sshInvoke("test_connection", { config });
  },

  async testSshRoute(config: ConnectionConfig): Promise<SshRouteTestResult> {
    return invoke("test_ssh_route", { config });
  },

  async saveCommandSnippet(input: { id?: string; kind: "snippet" | "task"; name: string; description?: string; content: string; folder?: string; tags?: string[]; variables?: CommandVariable[]; favorite?: boolean }): Promise<CommandSnippet> {
    return invoke("save_command_snippet", { input });
  },
  async listCommandSnippets(kind?: "snippet" | "task", query?: string): Promise<CommandSnippet[]> {
    return invoke("list_command_snippets", { kind, query });
  },
  async deleteCommandSnippet(id: string): Promise<void> { return invoke("delete_command_snippet", { id }); },
  async renderCommandSnippet(content: string, variables: CommandVariable[], values: Record<string, string>): Promise<string> {
    return invoke("render_command_snippet", { content, variables, values });
  },

};

// File info type
export interface FileInfo {
  name: string;
  path: string;
  size: number;
  is_dir: boolean;
  is_link: boolean;
  modified: number | null;
  permissions?: string;
  owner_group?: string;
  uid?: number | null;
  gid?: number | null;
}

// Docker types
export interface DockerContainerInfo {
  id: string;
  names: string[];
  image: string;
  image_id: string;
  command: string;
  created: number;
  state: string;
  status: string;
  ports: PortBinding[];
  labels: Record<string, string>;
}

export interface PortBinding {
  private_port: number;
  public_port: number | null;
  ip: string | null;
  protocol: string;
}

export interface ContainerStats {
  id: string;
  name: string;
  cpu_percent: number;
  memory_usage: number;
  memory_limit: number;
  memory_percent: number;
  network_rx: number;
  network_tx: number;
}

export interface DockerImageInfo {
  id: string;
  repo_tags: string[];
  size: number;
  created: number;
}

export interface VolumeInfo {
  name: string;
  driver: string;
  mountpoint: string;
  created: string;
}

export interface NetworkInfo {
  id: string;
  name: string;
  driver: string;
  scope: string;
}

export interface DockerSystemInfo {
  containers: number;
  containers_running: number;
  images: number;
  server_version: string;
  operating_system: string;
  architecture: string;
}

export interface DockerContainerCreateConfig {
  image: string;
  name?: string;
  cmd?: string[];
  env?: Record<string, string>;
  labels?: Record<string, string>;
  ports?: PortMapping[];
  volumes?: VolumeMount[];
  network?: string;
}

export interface PortMapping {
  container_port: number;
  host_port: number;
  protocol: string;
}

export interface VolumeMount {
  source: string;
  target: string;
  read_only: boolean;
}

// Docker API wrapper
export const dockerApi = {
  async connect(connectionId: string): Promise<void> {
    return invoke("docker_connect", { connectionId });
  },

  async listContainers(connectionId: string, all: boolean = true): Promise<DockerContainerInfo[]> {
    return invoke("docker_list_containers", { connectionId, all });
  },

  async createContainer(connectionId: string, config: DockerContainerCreateConfig): Promise<string> {
    return invoke("docker_create_container", { connectionId, config });
  },

  async startContainer(connectionId: string, containerId: string): Promise<void> {
    return invoke("docker_start_container", { connectionId, containerId });
  },

  async stopContainer(connectionId: string, containerId: string, timeout?: number): Promise<void> {
    return invoke("docker_stop_container", { connectionId, containerId, timeout });
  },

  async restartContainer(connectionId: string, containerId: string, timeout?: number): Promise<void> {
    return invoke("docker_restart_container", { connectionId, containerId, timeout });
  },

  async killContainer(connectionId: string, containerId: string, signal?: string): Promise<void> {
    return invoke("docker_kill_container", { connectionId, containerId, signal });
  },

  async removeContainer(connectionId: string, containerId: string, force: boolean = false): Promise<void> {
    return invoke("docker_remove_container", { connectionId, containerId, force });
  },

  async logs(connectionId: string, containerId: string, tail?: number, follow: boolean = false): Promise<string> {
    return invoke("docker_logs", { connectionId, containerId, tail, follow });
  },

  async stats(connectionId: string, containerId: string): Promise<ContainerStats> {
    return invoke("docker_stats", { connectionId, containerId });
  },

  async listImages(connectionId: string): Promise<DockerImageInfo[]> {
    return invoke("docker_list_images", { connectionId });
  },

  async pullImage(connectionId: string, image: string, tag?: string): Promise<string> {
    return invoke("docker_pull_image", { connectionId, image, tag });
  },

  async removeImage(connectionId: string, imageId: string, force: boolean = false): Promise<void> {
    return invoke("docker_remove_image", { connectionId, imageId, force });
  },

  async listVolumes(connectionId: string): Promise<VolumeInfo[]> {
    return invoke("docker_list_volumes", { connectionId });
  },

  async createVolume(connectionId: string, name: string, driver: string = "local"): Promise<string> {
    return invoke("docker_create_volume", { connectionId, name, driver });
  },

  async removeVolume(connectionId: string, volumeName: string): Promise<void> {
    return invoke("docker_remove_volume", { connectionId, volumeName });
  },

  async listNetworks(connectionId: string): Promise<NetworkInfo[]> {
    return invoke("docker_list_networks", { connectionId });
  },

  async createNetwork(connectionId: string, name: string, driver: string = "bridge"): Promise<string> {
    return invoke("docker_create_network", { connectionId, name, driver });
  },

  async removeNetwork(connectionId: string, networkId: string): Promise<void> {
    return invoke("docker_remove_network", { connectionId, networkId });
  },

  async ping(connectionId: string): Promise<string> {
    return invoke("docker_ping", { connectionId });
  },

  async info(connectionId: string): Promise<DockerSystemInfo> {
    return invoke("docker_info", { connectionId });
  },

  async disconnect(connectionId: string): Promise<void> {
    return invoke("docker_disconnect", { connectionId });
  },
};
