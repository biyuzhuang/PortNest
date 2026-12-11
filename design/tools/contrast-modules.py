#!/usr/bin/env python3
"""PortNest — Level 3 彩区对比度校验。

与 design/tools/contrast.py 互补：contrast.py 用硬编码色表校验 176 组语义对；
本脚本直接解析 src/styles/tokens.css 与 src/styles/color-zones.css 的**真实落地
值**，校验新增的模块色、类型色条与淡彩底，覆盖全部 data-skin × data-theme。

判定标准（design/DESIGN-SPEC.md §3.1）：
  · 模块色作为可辨识图形 / 标识条   ≥ 3.0:1   (WCAG 1.4.11 非文本)
  · 淡彩底上的正文 / 次要文字       ≥ 4.5:1   (WCAG 1.4.3)
  · 类型色条（纯装饰，不承担信息）  ≥ 1.5:1   (与面板分隔线同档)

Run:  python design/tools/contrast-modules.py
"""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TOKENS = ROOT / "src" / "styles" / "tokens.css"
ZONES = ROOT / "src" / "styles" / "color-zones.css"
OUT = ROOT / "design" / "contrast-modules-report.md"

# settings 为 2026-12-11 增设的中性设置窗口色，同样须通过 3:1 非文本阈值。
MODULES = ("assets", "terminal", "database", "api", "ai", "settings")
ZONE_KEYS = ("mysql", "postgresql", "highgo", "local", "docker", "ssh", "api")


def hex_to_rgb(value: str) -> tuple[float, float, float]:
    value = value.strip().lstrip("#")
    if len(value) == 3:
        value = "".join(c * 2 for c in value)
    return tuple(int(value[i : i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]


def linearize(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def luminance_rgb(rgb: tuple[float, float, float]) -> float:
    r, g, b = (linearize(c) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def ratio_rgb(a, b) -> float:
    la, lb = luminance_rgb(a), luminance_rgb(b)
    lo, hi = min(la, lb), max(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def ratio_hex(fg: str, bg: str) -> float:
    return ratio_rgb(hex_to_rgb(fg), hex_to_rgb(bg))


def mix(fg: str, bg: str, alpha: float):
    """color-mix(in srgb, <fg> <alpha>, transparent) 合成到 <bg> 上的实际色。"""
    f, b = hex_to_rgb(fg), hex_to_rgb(bg)
    return tuple(b[i] * (1 - alpha) + f[i] * alpha for i in range(3))


def root_blocks(css: str) -> dict[str, dict[str, str]]:
    """抓出所有根级 :root 变量块；key 是 :root 之后的选择器后缀。"""
    blocks: dict[str, dict[str, str]] = {}
    for sel, body in re.findall(r":root([^{}]*)\{([^{}]*)\}", css, re.S):
        key = sel.strip()
        found = dict(re.findall(r"--([\w-]+)\s*:\s*([^;]+);", body))
        if found:
            blocks.setdefault(key, {}).update(found)
    return blocks


def main() -> int:
    token_css = TOKENS.read_text(encoding="utf-8")
    zone_css = ZONES.read_text(encoding="utf-8")
    tb, zb = root_blocks(token_css), root_blocks(zone_css)

    light_mod = {k: tb[""][f"module-{k}"].strip() for k in MODULES}
    dark_root = tb.get('[data-theme="dark"]', {})
    dark_mod = {k: dark_root.get(f"module-{k}", light_mod[k]).strip() for k in MODULES}
    light_zone = {k: zb[""].get(f"zone-{k}", "").strip() for k in ZONE_KEYS}
    dark_b = zb.get('[data-theme="dark"]', {})
    dark_zone = {k: dark_b.get(f"zone-{k}", light_zone[k]).strip() for k in ZONE_KEYS}

    skins: dict[tuple[str, str], dict[str, str]] = {}
    for sel, body in re.findall(r":root([^{}]*)\{([^{}]*)\}", token_css, re.S):
        m = re.search(r'\[data-skin="([^"]+)"\]\[data-theme="(light|dark)"\]', sel)
        if m:
            skins[(m.group(1), m.group(2))] = dict(re.findall(r"--([\w-]+)\s*:\s*([^;]+);", body))

    rows: list[dict] = []

    def add(skin: str, mode: str, label: str, fg: str, bg: str, value: float, minimum: float) -> None:
        rows.append(dict(skin=skin, mode=mode, label=label, fg=fg, bg=bg,
                         ratio=round(value, 2), min=minimum, ok=value >= minimum))

    for (skin, mode), v in sorted(skins.items()):
        base, shell = v["surface-base"].strip(), v["surface-shell"].strip()
        t1, t2 = v["text-1"].strip(), v["text-2"].strip()
        mods = dark_mod if mode == "dark" else light_mod
        zones = dark_zone if mode == "dark" else light_zone

        for name, color in mods.items():
            for bg_name, bg in (("base", base), ("shell", shell)):
                add(skin, mode, f"{name} 图形 / {bg_name}", color, bg, ratio_hex(color, bg), 3.0)
            well = mix(color, base, 0.10)
            add(skin, mode, f"{name} 图标 / 10% 图标井", color, "#mix", ratio_rgb(hex_to_rgb(color), well), 3.0)
            for alpha, text, tname in ((0.13, t1, "text-1"), (0.16, t2, "text-2"),
                                       (0.22, t1, "text-1")):
                bottom = mix(color, base, alpha)
                add(skin, mode, f"{name} 彩底 {int(alpha*100)}% / {tname}", text, "#mix",
                    ratio_rgb(hex_to_rgb(text), bottom), 4.5)

        for name, color in zones.items():
            if color:
                add(skin, mode, f"类型色条 {name} / shell", color, shell, ratio_hex(color, shell), 1.5)

    lines = [
        "# PortNest — Level 3 彩区对比度验证报告",
        "",
        "由 `design/tools/contrast-modules.py` 生成。色值直接解析 `src/styles/tokens.css`",
        "与 `src/styles/color-zones.css`，与 `contrast.py` 的 176 组语义校验互补。",
        "",
        "| 用途 | 阈值 | 依据 |",
        "| --- | --- | --- |",
        "| 模块色图形 / 标识条 | ≥ 3.0:1 | WCAG 1.4.11 非文本对比度 |",
        "| 淡彩底上的正文 / 次要文字 | ≥ 4.5:1 | WCAG 1.4.3 |",
        "| 类型色条（装饰） | ≥ 1.5:1 | 面板分隔线同档 |",
        "",
        "`#mix` 表示 `color-mix(in srgb, 模块色 X%, transparent)` 合成到该皮肤底色后的实际色。",
        "",
        "## 汇总",
        "",
        "| 皮肤 | 模式 | 通过 / 总数 | 最低比值 |",
        "| --- | --- | --- | --- |",
    ]
    summary = []
    for skin in sorted({s for s, _ in skins}):
        for mode in ("light", "dark"):
            group = [r for r in rows if r["skin"] == skin and r["mode"] == mode]
            if not group:
                continue
            bad = [r for r in group if not r["ok"]]
            worst = min(r["ratio"] for r in group)
            summary.append((skin, mode, len(group) - len(bad), len(group), worst))
            lines.append(f"| {skin} | {mode} | {len(group) - len(bad)} / {len(group)} | {worst:.2f}:1 |")
    lines.append("")

    failures = [r for r in rows if not r["ok"]]
    if failures:
        lines += ["## 未通过项", "",
                  "| 皮肤 | 模式 | 检查项 | 前景 | 背景 | 实测 | 要求 |",
                  "| --- | --- | --- | --- | --- | --- | --- |"]
        for r in failures:
            lines.append(f"| {r['skin']} | {r['mode']} | {r['label']} | `{r['fg']}` | `{r['bg']}` | "
                         f"**{r['ratio']}:1** | ≥ {r['min']}:1 |")
        lines.append("")
    lines.append(f"**未通过项合计：{len(failures)} / {len(rows)}**")
    lines.append("")

    OUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"report: {OUT}")
    print(f"skins: {', '.join(sorted({s for s, _ in skins}))}  checks: {len(rows)}")
    if failures:
        print(f"FAIL: {len(failures)} pair(s) below threshold")
        for r in failures[:20]:
            print(f"  {r['skin']}/{r['mode']}: {r['label']} = {r['ratio']} < {r['min']}")
        return 1
    print("OK: every checked pair meets its threshold")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
