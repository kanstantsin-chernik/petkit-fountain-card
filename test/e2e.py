"""Browser test for the card using the mock hass in test/index.html.

Run from the repo root (needs `pip install playwright`; uses the installed Google Chrome):
    python3 test/e2e.py
Files are served from the repo by Playwright request interception (no web server needed).
The harness pins the clock to 15:00 local time. Screenshots go to test/screenshots/ (git-ignored).
"""
import mimetypes
import os
import sys
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BASE = "http://card.test/test/index.html"
OUT = os.path.join(os.path.dirname(__file__), "screenshots")
os.makedirs(OUT, exist_ok=True)
TAG = "open-petkit-fountain-card"
P = "cat_fountain"
failures = []


def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond:
        failures.append(msg)


def open_page(browser, w, h, query="", tz="UTC"):
    phone = w < 600
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if phone else 1,
                              has_touch=phone, is_mobile=phone, timezone_id=tz, locale="en-US")

    def serve(route):
        path = os.path.join(ROOT, route.request.url.split("http://card.test/", 1)[1].split("?")[0])
        if not os.path.isfile(path):
            return route.fulfill(status=404, body="not found")
        ctype = "text/javascript" if path.endswith(".js") else (mimetypes.guess_type(path)[0] or "application/octet-stream")
        with open(path, "rb") as f:
            route.fulfill(status=200, body=f.read(), headers={"content-type": ctype, "cache-control": "no-store"})

    ctx.route("http://card.test/**", serve)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "404" not in m.text else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(f"{BASE}?{query}")
    page.wait_for_function("window.__ready === true")
    page.wait_for_timeout(300)
    return ctx, page, errors


def q(page, js):
    """Evaluate `js` with r = the card's shadow root."""
    return page.evaluate(f"() => {{ const c = document.querySelector('{TAG}'); const r = c.shadowRoot; return ({js}); }}")


def click(page, selector):
    page.locator(f"{TAG} >> {selector}").first.click()
    page.wait_for_timeout(120)


def tab(page, name):
    click(page, f'button[data-tab="{name}"]')


def tabs(page):
    return q(page, "[...r.querySelectorAll('.tab')].map(b => b.dataset.tab)")


def calls(page):
    return page.evaluate("window.__calls")


def last_call(page):
    c = calls(page)
    return c[-1] if c else None


def dialog_open(page):
    return page.locator(f"{TAG} >> #dlg").is_visible()


def chip(page):
    return q(page, "[r.querySelector('.chip').textContent.trim(), r.querySelector('.chip').className]")


def btns(page):
    return q(page, "[...r.querySelectorAll('.btns .btn')].map(b => [b.textContent.trim(), b.disabled])")


def rows(page):
    return q(page, "Object.fromEntries([...r.querySelectorAll('.lvl')].map(b => [b.querySelector('.ll').textContent, "
                   "(b.querySelector('.stv') || b.querySelector('b')).textContent.trim() + '|' + b.className]))")


def ev_labels(page):
    return q(page, "[...r.querySelectorAll('.ev-main')].map(e => e.textContent)")


def shot(page, name):
    page.screenshot(path=os.path.join(OUT, name), full_page=True)


def confirm_flow(page, act, payload, label):
    n0 = len(calls(page))
    click(page, f'button[data-act="{act}"]')
    check(dialog_open(page), f"{label} asks for confirmation")
    shot(page, f"phone360-confirm-{act}.png")
    click(page, '#dlg-btns button[data-v="0"]')
    check(len(calls(page)) == n0 and not dialog_open(page), f"dismissed {label} sends nothing")
    click(page, f'button[data-act="{act}"]')
    click(page, '#dlg-btns button[data-v="1"]')
    check(last_call(page) == payload, f"{label} payload {last_call(page)}")


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", headless=True)

    # ---- 360 px phone, light: header, every tab, no horizontal overflow
    ctx, page, errors = open_page(browser, 360, 780)
    check(q(page, "r.querySelector('.name').textContent") == "Cat fountain", "device name from the device registry (name_by_user)")
    c = chip(page)
    check(c[0] == "Ready" and "ready" in c[1], f"status chip Ready/blue {c}")
    check("ready" in q(page, "r.querySelector('svg.ft').getAttribute('class')"), "SVG fountain accent follows status (ready)")
    meta = q(page, "r.querySelector('.meta')?.textContent || ''")
    check(meta == "Last drink 12 min ago (Mochi) · 7 today · Continuous", f"header meta line {meta!r}")
    ph = q(page, "r.querySelector('.pic').getBoundingClientRect().height")
    check(72 <= ph <= 84, f"header picture is ~80 px tall ({ph})")
    check(tabs(page) == ["main", "camera", "history", "settings"], f"tabs Main | Camera | History | Settings {tabs(page)}")
    rw = rows(page)
    check(rw.get("Water tank", "").startswith("OK|") and " ok" in rw["Water tank"], f"water tank status row OK {rw.get('Water tank')}")
    check(rw.get("Drawer", "").startswith("OK|"), f"drawer status row OK {rw.get('Drawer')}")
    check(rw.get("Filter", "").startswith("22 d|"), f"filter bar in days {rw.get('Filter')}")
    fw = q(page, "r.querySelector('.lvl[data-row=filter] .bar i').style.width")
    check(fw.startswith("73.3"), f"filter bar scaled to 30 days ({fw})")
    check(q(page, "!!r.querySelector('.lvl-wrap .ibtn[data-act=reset-filter]')"), "reset filter is a small icon on the filter row")
    shot(page, "phone360-light-main.png")
    b = q(page, "[...r.querySelectorAll('.btns .btn')].map(b => [b.textContent.trim(), b.disabled, Math.round(b.getBoundingClientRect().top), Math.round(b.getBoundingClientRect().height)])")
    check([x[0] for x in b] == ["Drain", "Refill", "Flow"], f"exactly Drain / Refill + the Flow toggle {b}")
    check(len({x[2] for x in b}) == 1, "the buttons share one row")
    check(all(32 <= x[3] <= 40 for x in b), f"buttons are small (32-40 px) {[x[3] for x in b]}")
    check(q(page, "r.querySelector('[data-act=flow]').getAttribute('aria-checked')") == "true", "Flow toggle on while flowing")
    today = q(page, "r.querySelector('[data-row=today] b').textContent.replace(/\\s+/g, ' ').trim()")
    check(today.startswith("7 drinks · avg 38 s") and "Mochi 3" in today and "Tofu 2" in today and "Unknown" not in today, f"today stats + per-pet chips {today!r}")
    nxt = q(page, "r.querySelector('[data-row=schedule] b').textContent")
    check(nxt == "Water change in 18 h · flush in 2 d", f"next water change / flush {nxt!r}")
    check(not q(page, "!!r.querySelector('[data-row=quality]')"), "no water quality row without TDS / last-clean entities")
    txt = q(page, "r.querySelector('ha-card').textContent")
    check("Care" not in txt, "erroring Care+ entities are hidden")
    for t in ["camera", "history", "settings", "main"]:
        tab(page, t)
        page.wait_for_timeout(150)
        html = q(page, "r.getElementById('tab').innerHTML")
        check(len(html) > 100, f"tab {t} renders content")
        missing = q(page, "[...r.querySelectorAll('ha-icon[data-missing]')].map(i => i.getAttribute('icon'))")
        check(not missing, f"tab {t}: every icon is in test/mdi-icons.js {missing}")
        ow = page.evaluate("document.documentElement.scrollWidth")
        check(ow <= 360, f"tab {t}: no horizontal overflow at 360 px ({ow})")
        shot(page, f"phone360-light-{t}.png")
    hs = q(page, "[...r.querySelectorAll('.tab')].map(b => Math.round(b.getBoundingClientRect().height))")
    check(all(h <= 56 for h in hs), f"tab bar is compact {hs}")

    # actions: confirm first; exact payloads
    confirm_flow(page, "drain", {"domain": "button", "service": "press", "data": {"entity_id": f"button.{P}_drain"}}, "Drain")
    confirm_flow(page, "refill", {"domain": "button", "service": "press", "data": {"entity_id": f"button.{P}_refill"}}, "Refill")
    confirm_flow(page, "reset-filter", {"domain": "button", "service": "press", "data": {"entity_id": f"button.{P}_reset_filter"}}, "Reset filter")
    page.wait_for_timeout(150)
    check(rows(page).get("Filter", "").startswith("30 d"), "filter row follows the state push after reset")
    # Flow toggle -> select "Do not flow", then back to the previous mode
    click(page, 'button[data-act="flow"]')
    check(last_call(page) == {"domain": "select", "service": "select_option", "data": {"entity_id": f"select.{P}_flow", "option": "Do not flow"}}, f"Flow off payload {last_call(page)}")
    page.wait_for_timeout(150)
    check(chip(page)[0] == "Flow off", f"chip shows Flow off {chip(page)}")
    check(q(page, "r.querySelector('[data-act=flow]').getAttribute('aria-checked')") == "false", "Flow toggle off")
    click(page, 'button[data-act="flow"]')
    check(last_call(page) == {"domain": "select", "service": "select_option", "data": {"entity_id": f"select.{P}_flow", "option": "Continuous"}}, f"Flow on restores the previous mode {last_call(page)}")
    page.wait_for_timeout(150)
    # tap targets open more-info
    click(page, '.lvl[data-row=water]')
    click(page, '.chip')
    more = page.evaluate("window.__more")
    check(more[-2:] == [f"sensor.{P}_clean_water_tank_state", f"sensor.{P}_device_status"], f"rows and chip open more-info {more}")
    check(not errors, f"no console errors (phone light) {errors}")
    ctx.close()

    # ---- History
    ctx, page, errors = open_page(browser, 360, 780)
    ws = page.evaluate("window.__ws")
    check(ws and ws[0]["type"] == "history/history_during_period" and f"sensor.{P}_drink_count" in ws[0]["entity_ids"]
          and f"binary_sensor.{P}_waste_tank_full" in ws[0]["entity_ids"] and ws[0]["minimal_response"] and ws[0]["no_attributes"],
          f"history WS request {ws[:1]}")
    start, end = ws[0]["start_time"], ws[0]["end_time"]
    span = page.evaluate(f"(Date.parse('{end}') - Date.parse('{start}')) / 86400e3")
    check(round(span) == 30, f"30 days of history ({span})")
    tab(page, "history")
    page.wait_for_timeout(150)
    n = q(page, "r.querySelectorAll('.ev').length")
    check(n == 15, f"15 events before Show all ({n})")
    first = q(page, "[...r.querySelectorAll('.ev')].slice(0, 3).map(e => e.querySelector('.ev-main').textContent + ' | ' + e.querySelector('time').textContent)")
    check(first[0] == "Mochi drank | 12 min ago" and first[1] == "Refill · 2 min | 1 h ago" and first[2].startswith("Tofu drank"), f"newest first with relative times {first}")
    more = q(page, "r.querySelector('[data-act=hist-all]').textContent")
    click(page, '[data-act="hist-all"]')
    alln = q(page, "r.querySelectorAll('.ev').length")
    check(alln > 15 and more == f"Show all {alln}", f"Show all expands ({more} -> {alln})")
    pills = q(page, "[...r.querySelectorAll('.pills .mbtn')].map(b => [b.textContent, Math.round(b.getBoundingClientRect().height)])")
    check([p[0] for p in pills] == ["All", "Drinks", "Water", "Device"] and all(32 <= p[1] <= 36 for p in pills), f"filter pills {pills}")
    click(page, '[data-act="hfilter"][data-f="drink"]')
    click(page, '[data-act="hist-all"]')
    labels = ev_labels(page)
    check(labels and all(l == "Drink" or l.endswith("drank") or l.endswith("drinks") for l in labels), f"Drinks filter {set(labels)}")
    check(labels.count("Mochi drank") == 3 and labels.count("Tofu drank") == 2, "camera drink events name the pet")
    check(len(labels) > 100, f"older drinks come from the drink counter ({len(labels)})")
    click(page, '[data-act="hfilter"][data-f="water"]')
    click(page, '[data-act="hist-all"]')
    labels = ev_labels(page)
    for want in ["Refill · 2 min", "Drain & flush · 4 min", "Drawer full", "Drawer emptied", "Drawer removed", "Drawer put back",
                 "Water tank low", "Water tank empty", "Water tank refilled", "Disinfection · 15 min", "Water tray low"]:
        check(want in labels, f"water history has {want!r}")
    shot(page, "phone360-light-history-water.png")
    click(page, '[data-act="hfilter"][data-f="device"]')
    labels = ev_labels(page)
    for want in ["Filter reset", "Pump off", "Pump on", "Flow: Intermittent", "Flow: Do not flow", "Offline", "Back online"]:
        check(want in labels, f"device history has {want!r}")
    check(len(page.evaluate("window.__ws")) == 1, "history fetched once, not per render")

    # ---- Settings: native controls per domain
    tab(page, "settings")
    labels = q(page, "[...r.querySelectorAll('.ctl .cl')].map(e => e.textContent.trim())")
    for want in ["Flow", "Run time", "Sleep time", "Auto refill", "Auto drain & refill", "Auto drain & flush", "Next water change", "Next flush",
                 "Pet detection", "Drink detection", "Pet tracking", "Camera", "Night vision", "Microphone", "Video timestamp", "Notify interval",
                 "Indicator light", "Low water light", "Empty tank light", "Drawer full light", "System sound", "Do not disturb", "Child lock",
                 "Status", "Wi-Fi", "Pump", "Firmware", "Model"]:
        check(want in labels, f"settings row {want}")
    check("Heater" not in labels and "Power" not in labels and "Battery" not in labels, "no heater / power / battery rows on a W7H without them")
    vals = q(page, "Object.fromEntries([...r.querySelectorAll('.ctl.info')].map(e => [e.querySelector('.cl').textContent, e.querySelector('.val').textContent]))")
    check(vals.get("Status") == "Online · mains power" and vals.get("Wi-Fi") == "-58 dBm · good" and vals.get("Firmware") == "123"
          and vals.get("Model") == "Eversweet Ultra AI · W7H", f"device info {vals}")
    check(q(page, f"r.querySelector('[data-entity=\"switch.{P}_camera\"]').getAttribute('aria-checked')") == "true", "camera switch state (not the camera entity)")
    page.locator(f'{TAG} >> select[data-entity="select.{P}_flow"]').select_option("Intermittent")
    page.wait_for_timeout(100)
    check(last_call(page) == {"domain": "select", "service": "select_option", "data": {"entity_id": f"select.{P}_flow", "option": "Intermittent"}}, f"flow select payload {last_call(page)}")
    page.locator(f'{TAG} >> select[data-entity="select.{P}_auto_dran_and_refill"]').select_option("Every 2 days")
    page.wait_for_timeout(100)
    check(last_call(page) == {"domain": "select", "service": "select_option", "data": {"entity_id": f"select.{P}_auto_dran_and_refill", "option": "Every 2 days"}}, f"auto drain & refill payload {last_call(page)}")
    page.locator(f'{TAG} >> select[data-entity="select.{P}_auto_drain_and_flush"]').select_option("Disabled")
    page.wait_for_timeout(100)
    check(last_call(page) == {"domain": "select", "service": "select_option", "data": {"entity_id": f"select.{P}_auto_drain_and_flush", "option": "Disabled"}}, f"auto drain & flush payload {last_call(page)}")
    for eid, typed, want in [(f"number.{P}_fountain_run_time", "5", 5), (f"number.{P}_sleep_time", "30", 24), (f"number.{P}_pet_notify_interval", "75", 80)]:
        loc = page.locator(f'{TAG} >> input[data-entity="{eid}"]')
        loc.fill(typed)
        loc.dispatch_event("change")
        page.wait_for_timeout(100)
        check(last_call(page) == {"domain": "number", "service": "set_value", "data": {"entity_id": eid, "value": want}}, f"number {eid.split('.')[1]} {typed} -> {want} {last_call(page)}")
    n0 = len(calls(page))
    loc = page.locator(f'{TAG} >> input[data-entity="number.{P}_fountain_run_time"]')
    loc.fill("")
    loc.dispatch_event("change")
    check(len(calls(page)) == n0, "an empty number sends nothing")
    sw = ["auto_refill", "pet_detection", "drink_detection", "pet_tracking", "camera", "night_vision", "microphone", "display_timestamp",
          "indicator_light", "clean_water_lack_alarm_light", "clean_water_empty_alarm_light", "waste_tank_full_alarm_light", "system_sound",
          "do_not_disturb", "child_lock"]
    for s in sw:
        eid = f"switch.{P}_{s}"
        before = page.evaluate(f"window.__hass.states['{eid}'].state")
        click(page, f'button[data-act="toggle"][data-entity="{eid}"]')
        want = {"domain": "switch", "service": "turn_off" if before == "on" else "turn_on", "data": {"entity_id": eid}}
        check(last_call(page) == want, f"switch {s} payload {last_call(page)}")
    shot(page, "phone360-light-settings-after.png")
    check(not errors, f"no console errors (history/settings) {errors}")
    stub = page.evaluate(f"customElements.get('{TAG}').getStubConfig(window.__hass)")
    check(stub == {"device_id": "dev000000000000000000000fountain"}, f"getStubConfig finds the fountain {stub}")
    reg = page.evaluate(f"window.customCards.find(c => c.type === '{TAG}')")
    check(reg and reg["name"] == "Open PetKit Fountain Card", "registered in window.customCards")
    err = page.evaluate(f"() => {{ try {{ document.createElement('{TAG}').setConfig({{}}); return ''; }} catch (e) {{ return e.message; }} }}")
    check("device_id" in err, f"setConfig without device_id explains itself {err!r}")
    ctx.close()

    # ---- Camera tab: snapshot fallback, event images, more-info, live via card helpers, hiding
    ctx, page, errors = open_page(browser, 360, 780)
    tab(page, "camera")
    page.wait_for_timeout(150)
    src = q(page, "r.querySelector('#camwrap img.camimg')?.getAttribute('src') || ''")
    check(src.startswith("data:image/svg+xml"), f"snapshot view uses the camera's entity_picture ({src[:30]})")
    shots = q(page, "[...r.querySelectorAll('.shot')].map(s => [...s.querySelectorAll('.cap > *')].map(x => x.textContent).join(' '))")
    check(shots == ["Last drink 12 min ago", "Last pet seen 40 min ago"], f"event images with timestamps {shots}")
    click(page, '.shot')
    click(page, '#camwrap .snap')
    more = page.evaluate("window.__more")
    check(more[-2:] == [f"image.{P}_last_drink_event", f"camera.{P}"], f"tap opens more-info {more}")
    shot(page, "phone360-light-camera.png")
    tab(page, "main")
    check(q(page, "r.getElementById('camwrap').hidden && !r.getElementById('camwrap').firstChild"), "camera view is torn down off its tab")
    tab(page, "camera")
    page.evaluate(f"window.__drop('camera.{P}', 'image.{P}_last_drink_event', 'image.{P}_last_pet_detect_event')")
    page.wait_for_timeout(150)
    check(tabs(page) == ["main", "history", "settings"], f"camera tab disappears when the entities go away {tabs(page)}")
    check(q(page, "r.querySelector('.tab.on').dataset.tab") == "main" and q(page, "r.getElementById('camwrap').hidden"), "falls back to Main")
    check(not errors, f"no console errors (camera) {errors}")
    ctx.close()
    ctx, page, errors = open_page(browser, 360, 780, "helpers=1")
    tab(page, "camera")
    page.wait_for_timeout(200)
    cfg = q(page, "r.querySelector('#camwrap stub-picture-entity-card')?.config")
    check(cfg == {"type": "picture-entity", "entity": f"camera.{P}", "camera_view": "live", "show_name": False, "show_state": False}, f"live view through HA's picture-entity card {cfg}")
    page.evaluate(f"window.__push('sensor.{P}_drink_count', '8')")
    page.wait_for_timeout(100)
    same = q(page, "r.querySelectorAll('#camwrap stub-picture-entity-card').length")
    check(same == 1, "live view survives state updates")
    tab(page, "history")
    tab(page, "camera")
    check(q(page, "!!r.querySelector('#camwrap stub-picture-entity-card')"), "live view comes back on the tab")
    shot(page, "phone360-light-camera-live.png")
    check(not errors, f"no console errors (live camera) {errors}")
    ctx.close()
    for query, want_tabs, label in [("variant=nocam", ["main", "history", "settings"], "no camera entities -> no Camera tab"),
                                    ("variant=camonly", ["main", "camera", "history", "settings"], "camera without event images")]:
        ctx, page, errors = open_page(browser, 360, 780, query)
        check(tabs(page) == want_tabs, f"{label} {tabs(page)}")
        if "camera" in want_tabs:
            tab(page, "camera")
            check(q(page, "!r.querySelector('.shot') && !!r.querySelector('#camwrap img')"), "camera only: picture, no strip")
        check(not errors, f"{label}: no console errors {errors}")
        ctx.close()
    ctx, page, errors = open_page(browser, 360, 780, "variant=camna")
    tab(page, "camera")
    check("Camera unavailable" in q(page, "r.getElementById('camwrap').textContent"), "unavailable camera says so")
    ctx.close()

    # ---- states: header chip + main
    for query, want_chip, tone in [("variant=refilling", "Refilling", "busy"), ("variant=drawerfull", "Drawer full", "bad"),
                                   ("variant=waterempty", "Water empty", "bad"), ("variant=nodrawer", "No drawer", "bad"),
                                   ("variant=filterlow", "Filter low", "warn"), ("variant=flowoff", "Flow off", "off"),
                                   ("variant=offline", "Offline", "off"), ("variant=allunavail", "Offline", "off")]:
        ctx, page, errors = open_page(browser, 360, 780, query)
        c = chip(page)
        check(c[0] == want_chip and tone in c[1], f"{query}: chip {c}")
        b = btns(page)
        if query in ("variant=offline", "variant=allunavail"):
            check(all(x[1] for x in b), f"{query}: buttons disabled {b}")
        if query == "variant=refilling":
            check([x[1] for x in b] == [True, True, False], f"Drain / Refill disabled while refilling, Flow still works {b}")
        if query == "variant=refilling":
            check("Refilling…" in q(page, "r.querySelector('.meta').textContent"), "busy meta")
            check("pulse" in q(page, "r.querySelector('svg.ft').getAttribute('class')"), "accent pulses while busy")
        if query == "variant=drawerfull":
            rw = rows(page)
            check(rw["Drawer"].startswith("Full|") and " bad" in rw["Drawer"] and rw["Water tank"].startswith("Low|") and " warn" in rw["Water tank"], f"drawer full + water low rows {rw}")
            check(q(page, "[...r.querySelectorAll('.line')].some(l => l.textContent.includes('Water tray low'))"), "tray low warning line")
        if query == "variant=nodrawer":
            check(rows(page)["Drawer"].startswith("Not installed"), "drawer not installed row")
        if query == "variant=flowoff":
            check(q(page, "r.querySelector('[data-act=flow]').getAttribute('aria-checked')") == "false", "flow toggle off")
        if query == "variant=offline":
            check("Offline since" in q(page, "r.querySelector('.meta').textContent"), "offline meta")
        for t in ["camera", "history", "settings", "main"]:
            if t in tabs(page):
                tab(page, t)
        check(not errors and "Render error" not in q(page, "r.querySelector('ha-card').textContent"), f"{query}: no errors {errors}")
        shot(page, f"phone360-{query.split('=')[1]}.png")
        ctx.close()

    # ---- missing entities: rows disappear, nothing throws
    ctx, page, errors = open_page(browser, 360, 780, "variant=missing")
    check([x[0] for x in btns(page)] == ["Refill", "Flow"], f"no drain button entity -> no Drain {btns(page)}")
    rw = rows(page)
    check("Water tank" not in rw and rw.get("Filter", "").startswith("–"), f"no water tank sensors, unavailable filter {rw}")
    check(not q(page, "!!r.querySelector('.ibtn')"), "no reset filter entity -> no reset icon")
    check(not q(page, "!!r.querySelector('[data-row=schedule]')"), "no schedule line")
    today = q(page, "r.querySelector('[data-row=today] b')?.textContent || ''")
    check(today.strip() == "7 drinks · avg 38 s", f"today line without the camera's drink events {today!r}")
    meta = q(page, "r.querySelector('.meta').textContent")
    check(meta.startswith("Last drink") and "(" not in meta, f"last drink from history without the camera sensors {meta!r}")
    shot(page, "phone360-missing-main.png")
    tab(page, "settings")
    labels = q(page, "[...r.querySelectorAll('.ctl .cl')].map(e => e.textContent.trim())")
    check("Night vision" not in labels and "Sleep time" not in labels and "Wi-Fi" not in labels and "Pump" not in labels and "Flow" in labels, f"missing settings hidden {labels}")
    tab(page, "history")
    page.wait_for_timeout(150)
    check(q(page, "r.querySelectorAll('.ev').length") > 0, "history still works")
    check(not errors, f"no console errors (missing) {errors}")
    ctx.close()

    # ---- other models: level bars, filter %, power switch, water quality, battery
    ctx, page, errors = open_page(browser, 360, 780, "variant=levels")
    rw = rows(page)
    check(rw.get("Water tank", "").startswith("64%") and rw.get("Drawer", "").startswith("85%|") and " warn" in rw["Drawer"], f"level bars when % sensors exist {rw}")
    check(rw.get("Filter", "").startswith("73% · 22 d"), f"filter % and days {rw.get('Filter')}")
    ql = q(page, "r.querySelector('[data-row=quality] b')?.textContent || ''")
    check(ql == "42 ppm · cleaned 3 d ago", f"water quality row {ql!r}")
    click(page, 'button[data-act="flow"]')
    check(last_call(page) == {"domain": "switch", "service": "turn_off", "data": {"entity_id": f"switch.{P}_power"}}, f"power switch drives the toggle {last_call(page)}")
    tab(page, "settings")
    vals = q(page, "Object.fromEntries([...r.querySelectorAll('.ctl.info')].map(e => [e.querySelector('.cl').textContent, e.querySelector('.val').textContent]))")
    check(vals.get("Battery") == "88%", f"battery info {vals.get('Battery')}")
    tab(page, "main")
    shot(page, "phone360-levels.png")
    check(not errors, f"no console errors (levels) {errors}")
    ctx.close()

    # ---- bad config / no WS / failing history
    for query, label in [("cfg=bad", "unknown device_id"), ("variant=empty", "device without entities"), ("variant=nows", "no callWS"), ("ws=fail", "history WS failing")]:
        ctx, page, errors = open_page(browser, 360, 780, query)
        for t in ["camera", "history", "settings", "main"]:
            if t in tabs(page):
                tab(page, t)
        txt = q(page, "r.querySelector('ha-card').textContent")
        check(not errors and "Render error" not in txt, f"{label}: renders without errors {errors}")
        if query in ("cfg=bad", "variant=empty"):
            check("No PetKit fountain entities found" in txt and tabs(page) == ["main", "history", "settings"], f"{label}: friendly message")
        if query == "ws=fail":
            tab(page, "history")
            check("History unavailable" in q(page, "r.getElementById('tab').textContent"), "history error is shown")
        shot(page, f"phone360-{label.replace(' ', '-')}.png")
        ctx.close()

    # ---- overrides: title, entities, filter scale; image option and its fallback
    ctx, page, errors = open_page(browser, 360, 780, "cfg=override")
    check(q(page, "r.querySelector('.name').textContent") == "Hallway fountain", "title override")
    check(rows(page)["Filter"].startswith("38 d"), "entities override (filter_days -> another sensor)")
    check(q(page, "r.querySelector('.lvl[data-row=filter] .bar i').style.width").startswith("63.3"), "filter_days option rescales the bar")
    check(not errors, f"no console errors (override) {errors}")
    ctx.close()
    ctx, page, errors = open_page(browser, 360, 780, "image=/test/picture.svg")
    page.wait_for_timeout(200)
    check(q(page, "r.querySelector('img.photo')?.naturalWidth > 0 && !r.querySelector('svg.ft')"), "image option shows the picture")
    check("ready" in q(page, "r.querySelector('.pic .badge').className") and q(page, "getComputedStyle(r.querySelector('.pic .badge')).backgroundColor") == "rgb(33, 150, 243)", "blue status badge on the picture")
    shot(page, "phone360-image.png")
    ctx.close()
    ctx, page, errors = open_page(browser, 360, 780, "image=/no/such.png")
    page.wait_for_timeout(300)
    check(q(page, "!r.querySelector('img.photo') && !!r.querySelector('svg.ft')"), "broken image falls back to the SVG")
    check(not errors, f"no console errors (broken image) {errors}")
    ctx.close()

    # ---- dark theme
    ctx, page, errors = open_page(browser, 360, 780, "theme=dark&variant=drawerfull")
    bg = q(page, "getComputedStyle(r.querySelector('ha-card')).backgroundColor")  # harness ha-card mimics HA's
    check(bg == "rgb(28, 28, 28)", f"dark theme follows HA variables ({bg})")
    check("bad" in q(page, "r.querySelector('svg.ft').getAttribute('class')"), "accent is red when the drawer is full")
    shot(page, "phone360-dark-drawerfull.png")
    for t in ["camera", "history", "settings"]:
        tab(page, t)
        page.wait_for_timeout(100)
        ow = page.evaluate("document.documentElement.scrollWidth")
        check(ow <= 360, f"dark {t}: no overflow ({ow})")
        shot(page, f"phone360-dark-{t}.png")
    check(not errors, f"no console errors (dark) {errors}")
    ctx.close()

    # ---- desktop light + dark
    for theme in ["light", "dark"]:
        ctx, page, errors = open_page(browser, 1280, 800, f"theme={theme}")
        for t in ["main", "camera", "history", "settings"]:
            tab(page, t)
            shot(page, f"desktop-{theme}-{t}.png")
        check(not errors, f"no console errors (desktop {theme}) {errors}")
        ctx.close()

    # ---- time zones. Fixture times come the way the petkit integration sends them: next water change /
    # flush as the server-zone wall clock labelled +00:00, event images as naive server wall-clock times.
    NY, TOKYO = "America/New_York", "Asia/Tokyo"

    def settings_vals(page):
        tab(page, "settings")
        return q(page, "Object.fromEntries([...r.querySelectorAll('.ctl.info')].map(e => [e.querySelector('.cl').textContent, e.querySelector('.val').textContent]))")

    def tomorrow_wd(page, zone):
        now = datetime.fromtimestamp(page.evaluate("Date.now()") / 1000, ZoneInfo(zone))
        return (now + timedelta(days=1)).strftime("%a")

    def captions(page):
        tab(page, "camera")
        return q(page, "[...r.querySelectorAll('.shot .cap')].map(c => c.textContent.trim())")

    # browser and server in New York (a typical home): 9:00 AM schedule shows as 9:00 AM local
    ctx, page, errors = open_page(browser, 360, 780, "variant=tzcase", tz=NY)
    wd = tomorrow_wd(page, NY)
    nxt = q(page, "r.querySelector('[data-row=schedule] b')?.textContent")
    check(nxt == "Water change in 18 h · flush in 19 h", f"NY: Next row counts from 3 PM to tomorrow 9/10 AM {nxt!r}")
    sv = settings_vals(page)
    check(sv.get("Next water change") == f"{wd} 9:00 AM (in 18 h)" and sv.get("Next flush") == f"{wd} 10:00 AM (in 19 h)",
          f"NY: petkit schedule times read as local wall clock {sv.get('Next water change')!r} / {sv.get('Next flush')!r}")
    cap = captions(page)
    check(cap == ["Last drink12 min ago", "Last pet seen30 min ago"], f"NY: naive and aware image times {cap}")
    tab(page, "history")
    titles = q(page, "[...r.querySelectorAll('.ev time')].map(t => t.title)")
    want = (datetime.fromtimestamp(page.evaluate("Date.now()") / 1000, ZoneInfo(NY)) - timedelta(minutes=12)).strftime("%-m/%-d/%Y, %-I:%M:%S %p")
    check(want in titles, f"NY: history tooltip in local time ({want!r} in {titles[:3]})")
    shot(page, "phone360-tz-newyork-settings.png")
    check(not errors, f"no console errors (tz NY) {errors}")
    ctx.close()

    # same server, browser in Tokyo, profile set to the server's zone: still New York times
    ctx, page, errors = open_page(browser, 360, 780, f"variant=tzcase&tz={NY}&ltz=server", tz=TOKYO)
    wd = tomorrow_wd(page, NY)
    sv = settings_vals(page)
    check(sv.get("Next water change", "").startswith(f"{wd} 9:00 AM (") and sv.get("Next flush", "").startswith(f"{wd} 10:00 AM ("),
          f"Tokyo browser, server zone: New York times {sv.get('Next water change')!r} / {sv.get('Next flush')!r}")
    cap = captions(page)
    check(cap == ["Last drink12 min ago", "Last pet seen30 min ago"], f"Tokyo browser: naive image times read in the server zone {cap}")
    tab(page, "history")
    titles = q(page, "[...r.querySelectorAll('.ev time')].map(t => t.title)")
    want = (datetime.fromtimestamp(page.evaluate("Date.now()") / 1000, ZoneInfo(NY)) - timedelta(minutes=12)).strftime("%-m/%-d/%Y, %-I:%M:%S %p")
    check(want in titles, f"Tokyo browser, server zone: history tooltip in New York time ({want!r})")
    check(not errors, f"no console errors (tz Tokyo/server) {errors}")
    ctx.close()

    # browser in Tokyo, profile on local time: the same instants in Tokyo time (9 AM New York = 11 PM Tokyo)
    ctx, page, errors = open_page(browser, 360, 780, f"variant=tzcase&tz={NY}&ltz=local", tz=TOKYO)
    sv = settings_vals(page)
    check(" 11:00 PM (" in sv.get("Next water change", "") and " 12:00 AM (" in sv.get("Next flush", ""),
          f"Tokyo browser, local zone: converted {sv.get('Next water change')!r} / {sv.get('Next flush')!r}")
    check(not errors, f"no console errors (tz Tokyo/local) {errors}")
    ctx.close()

    # 24-hour profile setting
    ctx, page, errors = open_page(browser, 360, 780, "variant=tzcase&tf=24", tz=NY)
    sv = settings_vals(page)
    check(sv.get("Next water change", "").endswith(" 09:00 (in 18 h)"), f"24-hour format {sv.get('Next water change')!r}")
    ctx.close()

    # schedule_tz_fix: false, or a non-petkit entity: the timestamp is taken as real UTC (9:00 UTC = 4:00 AM New York)
    for query, label in [("variant=tzcase&schedfix=0", "schedule_tz_fix: false"), ("variant=tzcase,notpetkit", "non-petkit entity")]:
        ctx, page, errors = open_page(browser, 360, 780, query, tz=NY)
        sv = settings_vals(page)
        check(sv.get("Next water change", "").endswith(" 4:00 AM (in 13 h)"), f"{label}: no reinterpretation {sv.get('Next water change')!r}")
        ctx.close()

    browser.close()

print(f"\n{len(failures)} failure(s)")
sys.exit(1 if failures else 0)
