"""Regenerate the README screenshots in docs/screenshots/ from the mock harness.

Uses only the synthetic fixture (made-up fountain, pets and history) and its placeholder camera pictures.
Run from the repo root (needs `pip install playwright pillow`; uses the installed Google Chrome):
    python3 test/docs_screenshots.py
PNGs are quantized to 256 colours when Pillow is available to keep them small.
"""
import mimetypes
import os

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, ".."))
OUT = os.path.join(ROOT, "docs", "screenshots")
os.makedirs(OUT, exist_ok=True)
BASE = "http://card.test/test/index.html"
TAG = "open-petkit-fountain-card"


def open_page(browser, w, h, query=""):
    phone = w < 600
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if phone else 1,
                              has_touch=phone, is_mobile=phone, timezone_id="UTC", locale="en-US")

    def serve(route):
        path = os.path.join(ROOT, route.request.url.split("http://card.test/", 1)[1].split("?")[0])
        if not os.path.isfile(path):
            return route.fulfill(status=404, body="not found")
        ctype = "text/javascript" if path.endswith(".js") else (mimetypes.guess_type(path)[0] or "application/octet-stream")
        with open(path, "rb") as f:
            route.fulfill(status=200, body=f.read(), headers={"content-type": ctype, "cache-control": "no-store"})

    ctx.route("http://card.test/**", serve)
    page = ctx.new_page()
    page.goto(f"{BASE}?{query}")
    page.wait_for_function("window.__ready === true")
    page.wait_for_timeout(400)
    return ctx, page


def tab(page, name):
    page.locator(f'{TAG} >> button[data-tab="{name}"]').first.click()
    page.wait_for_timeout(200)


def shot(page, name):
    path = os.path.join(OUT, name)
    page.locator("#wrap").screenshot(path=path)
    try:
        from PIL import Image
        im = Image.open(path).convert("RGB")
        im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(path, optimize=True)
    except ImportError:
        pass
    print(f"{name}: {os.path.getsize(path) // 1024} KB")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)
    for theme in ["light", "dark"]:
        ctx, page = open_page(browser, 360, 780, f"theme={theme}")
        for t in ["main", "camera", "history", "settings"]:
            tab(page, t)
            shot(page, f"phone-{theme}-{t}.png")
        ctx.close()
    ctx, page = open_page(browser, 360, 780, "variant=refilling")
    shot(page, "phone-light-refilling.png")
    ctx.close()
    ctx, page = open_page(browser, 360, 780, "theme=dark&variant=drawerfull")
    shot(page, "phone-dark-drawer-full.png")
    ctx.close()
    for theme in ["light", "dark"]:
        ctx, page = open_page(browser, 1280, 800, f"theme={theme}")
        for t in ["main", "history"]:
            tab(page, t)
            shot(page, f"desktop-{theme}-{t}.png")
        ctx.close()
    browser.close()
