# 接口调用模块 · 三版设计稿

依据 `docs/接口调用功能调研报告（可复现版）.md` 的结论（**无账号、本地优先、Rust 侧发请求**）做的前端形态探索。三版共用同一套底层能力，差别只在信息架构。

打开 `index.html` 即可看到对比与取舍说明，或直接点开某一版。

| 文件 | 内容 |
| --- | --- |
| `index.html` | 对比入口：三版卡片 + 8 个维度的对照表 + 选型建议 |
| `v1-collections.html` | **方案 A · 集合优先**：接口是一等资产，集合树是入口 |
| `v2-debugger.html` | **方案 B · 调试优先**：命令面板 + 单行 composer，先发再存 |
| `v3-scenario.html` | **方案 C · 环境与场景优先**：环境/变量/断言/集合运行在第一层 |
| `mock.css` | 共用样式：令牌取自 `src/styles/tokens.css`（极光皮肤，明暗两套） |
| `mock.js` | 评审用交互：屏幕切换、明暗切换、自适应缩放 |
| `shots/` | 上一条的渲染结果（无头 Edge 生成），仅作快速浏览 |

每版都包含四屏：**入口 / 新建 / 工作区 / 设置**。顶部黑色条是评审工具条（不属于产品界面），可切换屏幕与明暗，键盘 1–4 也能切屏。

## 与现有代码的关系

- 颜色、圆角、高度、字号全部取自 `tokens.css`，没有新增设计值；深色模式直接复用 token 的第二套值。
- 布局沿用现有骨架：标题栏 36 / 导轨 54 / 资产树 264 / 会话头 36 / 状态栏 26。
- 复用的既有能力：资产树（A、C）、命令面板与快捷键（B）、多标签与报告页（C）、`reqwest` + SQLite + 密钥环（三版共用）。

## 状态

设计提案，尚未改动 `src/` 与 `src-tauri/`。选定方案后再拆实现任务。

## 重新生成截图

用仓库既有的无头 Edge 方式：

```powershell
msedge --headless=new --hide-scrollbars --window-size=1520,1000 `
  --screenshot="shots/v1-collections-workspace.png" `
  "file:///D:/code/PortNest/design/api-client/v1-collections.html?screen=workspace"
```

支持的查询参数：`?screen=entry|create|workspace|settings`、`&theme=dark`。
