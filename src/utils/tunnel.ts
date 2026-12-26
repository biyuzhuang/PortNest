import type { ConnectionRecord, TunnelRule, TunnelRuntimeInfo, TunnelType } from "./api";

export const TUNNEL_TYPE_LABEL: Record<TunnelType, string> = {
  local: "本地转发",
  remote: "远程转发",
  dynamic: "动态 SOCKS5",
};

/** 从连接配置的 options JSON 中解析隧道规则；解析失败按未配置处理。 */
export const parseTunnelRules = (connection: ConnectionRecord): TunnelRule[] => {
  try { return JSON.parse(connection.options || "{}").tunnel_rules || []; }
  catch { return []; }
};

export const tunnelHostPort = (host: string | undefined, port: number | undefined) => `${host || ""}:${port ?? ""}`;

/** 面板头部展示的连接目标：user@host，非 22 端口时带上端口。 */
export const tunnelEndpoint = (connection: ConnectionRecord) => {
  const hostPart = connection.port && connection.port !== 22 ? `${connection.host}:${connection.port}` : connection.host;
  return connection.username ? `${connection.username}@${hostPart}` : hostPart;
};

/** 规则的完整映射文本（用于复制、提示与无障碍标签）。 */
export const tunnelMappingText = (rule: TunnelRule) => {
  const bind = tunnelHostPort(rule.bind_host, rule.bind_port);
  return rule.tunnel_type === "dynamic"
    ? `${bind} · SOCKS5 代理`
    : `${bind} → ${tunnelHostPort(rule.target_host, rule.target_port)}`;
};

export const tunnelRuntimeTarget = (runtime: TunnelRuntimeInfo) =>
  runtime.tunnel_type === "dynamic" ? "SOCKS5 代理" : tunnelHostPort(runtime.target_host, runtime.target_port);
