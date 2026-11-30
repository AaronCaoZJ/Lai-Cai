#!/usr/bin/env python3
"""
来财看板启动器。

    python lai_cai.py            装了 pywebview 就开一个独立窗口，否则用默认浏览器打开
    python lai_cai.py --widget   小组件模式：小窗口、置顶，只显示「今日已赚」
    python lai_cai.py --browser  强制用浏览器打开

看板本身是纯静态网页（index.html），不需要任何依赖，直接双击 index.html 也能用。
独立窗口需要: pip install pywebview
"""
from __future__ import annotations

import argparse
import pathlib
import webbrowser

HERE = pathlib.Path(__file__).resolve().parent


def main() -> None:
    p = argparse.ArgumentParser(description="来财 · 上班赚钱实时看板")
    p.add_argument("--widget", action="store_true", help="小组件模式：小窗口、置顶")
    p.add_argument("--browser", action="store_true", help="用浏览器打开，不开独立窗口")
    a = p.parse_args()

    url = (HERE / "index.html").as_uri() + ("?widget" if a.widget else "")
    if not a.browser:
        try:
            import webview  # pywebview
        except ImportError:
            print("没装 pywebview，改用浏览器打开（pip install pywebview 可以开独立窗口）。")
        else:
            w, h = (540, 560) if a.widget else (1240, 900)
            webview.create_window("来财", url, width=w, height=h, min_size=(360, 420), on_top=a.widget)
            try:
                webview.start(private_mode=False)   # 关掉隐私模式，设置才能存下来
            except TypeError:                       # 老版本 pywebview 没有 private_mode
                webview.start()
            return
    webbrowser.open(url)


if __name__ == "__main__":
    main()
