import { api } from "./api";

/**
 * 每个 SSH 会话（shell）独立持有一个 SFTP 通道。
 *
 * 之前文件面板在切换标签时总是先 close_sftp 再重开，导致正在进行的上传/下载
 * 随通道关闭而中断。这里把通道按 shellId 缓存起来：切换会话只是切换展示的
 * 通道，原通道（以及它上面正在跑的传输）继续存活；只有 shell 真正消失时
 * 才释放通道。
 */
const channels = new Map<string, string>();
const opening = new Map<string, Promise<string>>();

const closeChannel = (sftpId: string) => {
  void api.closeSftp(sftpId).catch(error => {
    console.warn("[sftpChannels] 关闭 SFTP 通道失败:", error);
  });
};

export const sftpChannels = {
  /** 已建立的通道（未建立时返回 undefined） */
  get(shellId: string): string | undefined {
    return channels.get(shellId);
  },

  /** 取得（必要时创建）某个 shell 对应的 SFTP 通道，并发调用会复用同一个打开流程 */
  async acquire(shellId: string): Promise<string> {
    const existing = channels.get(shellId);
    if (existing) return existing;
    const inflight = opening.get(shellId);
    if (inflight) return inflight;
    const task = api.openSftpForShell(shellId)
      .then(response => {
        channels.set(shellId, response.sftp_id);
        return response.sftp_id;
      })
      .finally(() => opening.delete(shellId));
    opening.set(shellId, task);
    return task;
  },

  /** 释放某个 shell 的通道（后端在传输进行中会延迟真正关闭） */
  release(shellId: string): void {
    const sftpId = channels.get(shellId);
    if (!sftpId) return;
    channels.delete(shellId);
    closeChannel(sftpId);
  },

  /** 清理已不存在的 shell（会话关闭、断线后 shellId 被清空等） */
  prune(aliveShellIds: Iterable<string>): void {
    const alive = new Set(aliveShellIds);
    for (const shellId of [...channels.keys()]) {
      if (!alive.has(shellId)) sftpChannels.release(shellId);
    }
  },

  /** 应用退出前统一释放（尽力而为） */
  releaseAll(): void {
    for (const [shellId] of [...channels.entries()]) sftpChannels.release(shellId);
  },
};
