import { Component, Show, createSignal, createEffect, on } from "solid-js";
import { FileManager } from "./FileManager";
import { ConnectionRecord } from "../utils/api";
import { sftpChannels } from "../utils/sftpChannels";
import { uiStore } from "../stores/uiStore";
import "./RightPanel.css";
import { Icon } from "./Icon";

interface RightPanelProps {
  connection: ConnectionRecord | undefined;
  style?: any;
  sessionId?: string;
  shellId?: string;
}

export const RightPanel: Component<RightPanelProps> = (props) => {
  const [sftpId, setSftpId] = createSignal<string | null>(null);

  // SFTP 通道按 shellId 缓存（见 utils/sftpChannels）：切换标签时只切换展示的通道，
  // 不会关闭原通道，因此后台正在进行的文件传输可以继续。通道的回收统一由
  // App 中的 prune 依据仍存活的 shell 列表处理。
  const openSftpForShell = async (shellId: string) => {
    const conn = props.connection;
    if (!conn || conn.protocol !== "ssh") return;
    try {
      const id = await sftpChannels.acquire(shellId);
      // 等待期间可能已切到别的会话，此时只缓存不展示
      if (props.shellId === shellId && !uiStore.filesCollapsed()) setSftpId(id);
    } catch (e) {
      console.error("SFTP open error:", e);
    }
  };

  // 面板展开且活动会话是 SSH 时切换到该会话的 SFTP 通道；折叠时仅隐藏不关闭，
  // 避免打断正在进行的传输。
  createEffect(on(() => [props.shellId, props.connection?.protocol, uiStore.filesCollapsed()] as const, () => {
    const shellId = props.shellId;
    if (!shellId || props.connection?.protocol !== "ssh") {
      setSftpId(null);
      return;
    }
    const cached = sftpChannels.get(shellId);
    if (cached) {
      setSftpId(cached);
      return;
    }
    setSftpId(null);
    // 面板收起时不新建通道，展开时本效果会因 filesCollapsed 变化重新执行
    if (uiStore.filesCollapsed()) return;
    void openSftpForShell(shellId);
  }));

  return (
    <div class="right-panel" style={props.style} hidden={uiStore.filesCollapsed()}>
      <button
        class="right-panel-collapse-btn"
        onClick={() => uiStore.setFilesCollapsed(true)}
        title="收起文件面板"
        aria-label="收起文件面板"
      >
        <Icon name="chevronRight" size={15} />
      </button>
      <div class="right-panel-top">
        <Show when={props.connection} fallback={<div class="right-panel-empty">
          <span class="right-panel-empty-icon"><Icon name="folder" size={30} /></span>
          <span>选择服务器查看文件</span>
        </div>}>
          <FileManager connection={props.connection!} sessionKey={props.sessionId} sftpId={sftpId() ?? undefined} />
        </Show>
      </div>
    </div>
  );
};
