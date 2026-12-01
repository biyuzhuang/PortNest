"""把 mock.css / mock.js 内联进各设计稿页面，让每个 HTML 都能单文件双击打开。

mock.css 与 mock.js 仍是唯一真源：改完样式后重新跑一次本脚本即可（可重复执行）。
用法：python design/api-client/build-inline.py
"""
import re
from pathlib import Path

HERE = Path(__file__).parent
CSS = (HERE / "mock.css").read_text(encoding="utf-8")
JS = (HERE / "mock.js").read_text(encoding="utf-8")

CSS_PATTERN = re.compile(
    r'<link rel="stylesheet" href="mock\.css">|<style data-src="mock\.css">[\s\S]*?</style>'
)
JS_PATTERN = re.compile(
    r'<script src="mock\.js"></script>|<script data-src="mock\.js">[\s\S]*?</script>'
)

for name in ["index.html", "v1-collections.html", "v2-debugger.html", "v3-scenario.html"]:
    path = HERE / name
    html = path.read_text(encoding="utf-8")
    html, css_count = CSS_PATTERN.subn("<style data-src=\"mock.css\">\n" + CSS + "\n</style>", html, count=1)
    html, js_count = JS_PATTERN.subn("<script data-src=\"mock.js\">\n" + JS + "\n</script>", html, count=1)
    path.write_text(html, encoding="utf-8")
    print(f"inlined {name}: css={css_count} js={js_count} size={len(html)}")
