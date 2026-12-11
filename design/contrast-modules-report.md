# PortNest — Level 3 彩区对比度验证报告

由 `design/tools/contrast-modules.py` 生成。色值直接解析 `src/styles/tokens.css`
与 `src/styles/color-zones.css`，与 `contrast.py` 的 176 组语义校验互补。

| 用途 | 阈值 | 依据 |
| --- | --- | --- |
| 模块色图形 / 标识条 | ≥ 3.0:1 | WCAG 1.4.11 非文本对比度 |
| 淡彩底上的正文 / 次要文字 | ≥ 4.5:1 | WCAG 1.4.3 |
| 类型色条（装饰） | ≥ 1.5:1 | 面板分隔线同档 |

`#mix` 表示 `color-mix(in srgb, 模块色 X%, transparent)` 合成到该皮肤底色后的实际色。

## 汇总

| 皮肤 | 模式 | 通过 / 总数 | 最低比值 |
| --- | --- | --- | --- |
| aurora | light | 43 / 43 | 2.15:1 |
| aurora | dark | 43 / 43 | 6.36:1 |
| ember | light | 43 / 43 | 2.15:1 |
| ember | dark | 43 / 43 | 6.07:1 |
| frost | light | 43 / 43 | 2.15:1 |
| frost | dark | 43 / 43 | 5.71:1 |
| midnight | light | 43 / 43 | 2.10:1 |
| midnight | dark | 43 / 43 | 5.95:1 |
| mist | light | 43 / 43 | 2.11:1 |
| mist | dark | 43 / 43 | 5.83:1 |

**未通过项合计：0 / 430**
