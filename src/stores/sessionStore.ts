import { createSignal, type Setter } from "solid-js";
import { api, isDatabaseProtocol, type ConnectionRecord, type LocalShellProfile } from "../utils/api";

export type SessionStatus = "restored" | "connecting" | "connected" | "reconnecting" | "disconnected" | "error";

export interface SessionTab {
  id: string;
  connection: ConnectionRecord;
  viewMode: "terminal" | "database";
  activeTab: "query" | "structure" | "security" | "monitor" | "ai";
  displayName?: string;
  shellId?: string;
  pinned?: boolean;
  status: SessionStatus;
  error?: string;
  reconnectAttempt?: number;
  encoding?: string;
  encodingOverride?: string;
  /** 本地终端快捷入口会话：不落库、不参与资产树，也不持久化/可恢复 */
  transient?: boolean;
  /** 本地终端快捷会话的启动配置（无连接记录时使用） */
  localProfile?: LocalShellProfile;
}

interface SessionSnapshotV1 {
  version: 1;
  activeConnectionId: string | null;
  tabs: Array<{
    connectionId: string;
    displayName?: string;
    pinned?: boolean;
  }>;
}

const STORAGE_KEY = "portnest-session-snapshot-v1";
const [sessions, setSessions] = createSignal<SessionTab[]>([]);
const [activeSessionId, setActiveSessionId] = createSignal<string | null>(null);
const [hydrated, setHydrated] = createSignal(false);
const closedSessions: SessionTab[] = [];
const writeQueues = new Map<string, Promise<void>>();

const newId = (connectionId: string) =>
  `${connectionId}-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

const find = (sessionId: string) => sessions().find(session => session.id === sessionId);

const update = (sessionId: string, patch: Partial<SessionTab>) => {
  setSessions(previous => previous.map(session => session.id === sessionId ? { ...session, ...patch } : session));
};

const sendText = (sessionId: string, data: string): Promise<void> => {
  const previous = writeQueues.get(sessionId) ?? Promise.resolve();
  const pending = previous.catch(() => undefined).then(async () => {
    const session = find(sessionId);
    if (!session?.shellId || session.status !== "connected") {
      throw new Error(`会话 ${session?.displayName || session?.connection.name || sessionId} 当前不可写入`);
    }
    await api.writeShell(session.shellId, data);
  });
  writeQueues.set(sessionId, pending);
  void pending.finally(() => {
    if (writeQueues.get(sessionId) === pending) writeQueues.delete(sessionId);
  }).catch(() => undefined);
  return pending;
};

const create = (
  connection: ConnectionRecord,
  status: SessionStatus = "connecting",
  extra: Partial<Pick<SessionTab, "transient" | "localProfile">> = {},
) => {
  const session: SessionTab = {
    id: newId(connection.id),
    connection,
    viewMode: isDatabaseProtocol(connection.protocol) ? "database" : "terminal",
    activeTab: "query",
    status,
    ...extra,
  };
  setSessions(previous => [...previous, session]);
  setActiveSessionId(session.id);
  return session;
};

const persist = () => {
  // The connection list is loaded asynchronously. Avoid replacing a valid
  // snapshot with an empty one before hydrate() has had a chance to read it.
  if (!hydrated()) return;
  const active = find(activeSessionId() || "");
  const snapshot: SessionSnapshotV1 = {
    version: 1,
    activeConnectionId: active?.connection.id ?? null,
    tabs: sessions().filter(session => !session.transient).map(session => ({
      connectionId: session.connection.id,
      displayName: session.displayName,
      pinned: session.pinned,
    })),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
};

/**
 * @param restore 「设置 · 通用 · 基础 · 标签 · 恢复上次标签」；关闭时只标记完成水合，
 *                不读取快照，但 persist() 仍会记录本次会话，重新开启后可继续恢复。
 */
const hydrate = (connections: ConnectionRecord[], restore = true) => {
  if (sessions().length > 0) {
    setHydrated(true);
    return;
  }
  if (!restore) {
    setHydrated(true);
    return;
  }
  let snapshot: SessionSnapshotV1 | undefined;
  try {
    snapshot = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null") || undefined;
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
  if (!snapshot || snapshot.version !== 1) {
    setHydrated(true);
    return;
  }
  const byId = new Map(connections.map(connection => [connection.id, connection]));
  const restored = snapshot.tabs.flatMap(tab => {
    const connection = byId.get(tab.connectionId);
    if (!connection) return [];
    return [{
      id: newId(connection.id),
      connection,
      viewMode: (isDatabaseProtocol(connection.protocol) ? "database" : "terminal") as "database" | "terminal",
      activeTab: "query" as const,
      status: "restored" as const,
      displayName: tab.displayName,
      pinned: tab.pinned,
    }];
  });
  setSessions(restored);
  const active = restored.find(session => session.connection.id === snapshot?.activeConnectionId) ?? restored[0];
  setActiveSessionId(active?.id ?? null);
  setHydrated(true);
};

const pushClosed = (session: SessionTab) => {
  if (session.transient) {
    writeQueues.delete(session.id);
    return;
  }
  closedSessions.push({ ...session, shellId: undefined, status: "restored", error: undefined });
  if (closedSessions.length > 20) closedSessions.shift();
  writeQueues.delete(session.id);
};

const restoreClosed = () => {
  const closed = closedSessions.pop();
  if (!closed) return undefined;
  const restored = { ...closed, id: newId(closed.connection.id) };
  setSessions(previous => [...previous, restored]);
  setActiveSessionId(restored.id);
  return restored;
};

export const sessionStore: {
  sessions: typeof sessions;
  setSessions: Setter<SessionTab[]>;
  activeSessionId: typeof activeSessionId;
  setActiveSessionId: Setter<string | null>;
  find: typeof find;
  create: typeof create;
  update: typeof update;
  sendText: typeof sendText;
  persist: typeof persist;
  hydrate: typeof hydrate;
  pushClosed: typeof pushClosed;
  restoreClosed: typeof restoreClosed;
} = {
  sessions,
  setSessions,
  activeSessionId,
  setActiveSessionId,
  find,
  create,
  update,
  sendText,
  persist,
  hydrate,
  pushClosed,
  restoreClosed,
};
