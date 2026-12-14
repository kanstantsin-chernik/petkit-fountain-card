# Open PetKit Fountain Card

A compact, English Lovelace card for the **PetKit Eversweet Ultra AI** water fountain (model W7H) on the
[PetKit custom integration](https://github.com/Jezza34000/homeassistant_petkit) (`petkit`) by Jezza34000:
status, clean water tank, waste water drawer and filter, **Drain** / **Refill** and a flow toggle, today's
drinking, the camera and its event pictures, the history, and the fountain's settings, in four tabs.

<p>
  <img src="docs/screenshots/phone-light-main.png" width="320" alt="Main tab on a phone, light theme">
  <img src="docs/screenshots/phone-dark-main.png" width="320" alt="Main tab on a phone, dark theme">
</p>
<p>
  <img src="docs/screenshots/phone-light-history.png" width="240" alt="History tab, phone, light">
  <img src="docs/screenshots/phone-dark-camera.png" width="240" alt="Camera tab, phone, dark">
</p>

All screenshots come from the mock test harness with a made-up fountain, made-up pets, synthetic history
and placeholder camera pictures; its icons are the same Material Design Icons Home Assistant draws.

- Lovelace type: `custom:open-petkit-fountain-card`
- One ES module (`petkit-fountain-card.js`), vanilla custom element, no build step, no external imports.
- Works next to the integration's own cards and other PetKit cards (its element name is unique).

## Requirements

- Home Assistant with the **PetKit** custom integration (HACS) set up for your PetKit account.
- Tested with Home Assistant 2026.12, PetKit integration 1.30.0 (pypetkitapi 1.31.2) and an Eversweet
  Ultra AI (W7H). Other PetKit fountains work as far as their entities go: anything your model doesn't
  have is simply not shown, and a few entities of other models (tank level %, filter %, power switch,
  water quality, battery) are used when present.

## Install

### HACS (custom repository)

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/kanstantsin-chernik/petkit-fountain-card`,
   type **Dashboard**.
2. Find **Open PetKit Fountain Card** in HACS and **Download** it.
3. Reload the browser (or the Companion app).

### Manual

1. Download `petkit-fountain-card.js` from the
   [latest release](https://github.com/kanstantsin-chernik/petkit-fountain-card/releases/latest).
2. Copy it to `/config/www/petkit-fountain-card/petkit-fountain-card.js`.
3. **Settings → Dashboards → ⋮ → Resources → Add resource**: URL
   `/local/petkit-fountain-card/petkit-fountain-card.js`, type **JavaScript module**. (YAML alternative:
   `frontend: extra_module_url: [/local/petkit-fountain-card/petkit-fountain-card.js]` in
   `configuration.yaml`, then restart.)
4. Reload the browser. After updating the file later, add or bump a `?v=` suffix on the resource URL
   (e.g. `…/petkit-fountain-card.js?v=1.0.1`) so phones don't keep a cached copy.

### Add the card

```yaml
type: custom:open-petkit-fountain-card
device_id: 0123456789abcdef0123456789abcdef
```

It also shows up in the dashboard card picker as *Open PetKit Fountain Card*, with the first PetKit
fountain already filled in. To find a device id by hand: **Settings → Devices & services → Devices**,
open the fountain, and copy the last part of the page URL.

## Configuration

```yaml
type: custom:open-petkit-fountain-card
device_id: 0123456789abcdef0123456789abcdef   # required
title: Hallway fountain                      # optional
image: /local/petkit-fountain-card/fountain.png   # optional: your own picture of the fountain
filter_days: 30                              # optional: filter bar scale when only "days left" exists
flow_mode: Continuous                        # optional: mode the Flow toggle switches back to
camera: true                                 # optional: false hides the Camera tab
camera_view: live                            # optional: live (default) or snapshot
entities:                                    # optional overrides
  filter_days: sensor.my_filter_days_left
```

| Option | Default | Description |
|---|---|---|
| `device_id` | required | The PetKit fountain device. |
| `title` | device name | Title in the header. |
| `image` | built-in drawing | URL of a picture for the header (about 70 × 80 px, transparent PNG works best). |
| `filter_days` | `30` | Days that fill the filter bar when the fountain reports only *filter left days*. |
| `flow_mode` | last mode | The mode the Flow toggle turns back on (otherwise the last one in the history, else the first). |
| `camera` | `true` | `false` hides the Camera tab. |
| `camera_view` | `live` | `live` embeds Home Assistant's own camera player; `snapshot` shows the camera picture, reloaded every 10 s. |
| `schedule_tz_fix` | `true` | Read the next water change / flush as local times (see [Times](#times)). Set `false` once the integration sends them in real UTC. |
| `entities` | auto | Override any discovered entity, keyed as in the table below. |

### The picture

No product photo is bundled: PetKit's photos are theirs. Without `image:` the header shows an original
drawing of a fountain whose water takes the status colour. To use a photo, put a picture you are allowed
to use (for example your own photo of your fountain, cropped and with a transparent background) in
`/config/www/petkit-fountain-card/fountain.png` and set `image: /local/petkit-fountain-card/fountain.png`.
A small status dot then sits on the picture; if the picture fails to load the drawing comes back.

### How entities are found

Everything is discovered from Home Assistant's entity registry: entities of the fountain's device are
matched by the integration's `translation_key` (falling back to the entity id suffix), never by their
names, so renamed entities and other languages work. Entities that are missing, disabled or not readable
just hide their row; the Care+ subscription entities are not used.

| Key | Entity (translation key) | Used for |
|---|---|---|
| `water_state`, `water_low`, `water_empty`, `water_installed` | `sensor.*_clean_water_tank_state`, `binary_sensor.*_clean_water_tank_{low,empty,installed}` | Water tank row, status, history |
| `waste_full`, `waste_installed` | `binary_sensor.*_waste_tank_{full,installed}` | Drawer row, status, history |
| `filter_days`, `filter_pct`, `replace_filter` | `sensor.*_filter_left_days`, `sensor.*_filter_percent`, `binary_sensor.*_replace_filter` | Filter bar, status |
| `drain`, `refill`, `reset_filter` | `button.*_drain`, `button.*_refill`, `button.*_reset_filter` | Drain, Refill, filter reset |
| `flow`, `power` | `select.*_flow` (`Do not flow` / `Continuous` / `Intermittent` / `Motion activated`), `switch.*_power` (other models) | Flow toggle, Settings |
| `drink_count`, `drink_avg`, `last_pet`, `raw_drink` | `sensor.*_drink_count`, `sensor.*_average_drink_time`, `sensor.*_last_pet_to_drink`, `sensor.*_raw_drink_data` | Header, Today row, drink history |
| `adding_water`, `flushing`, `disinfecting`, `pump`, `tray_low` | `binary_sensor.*` | Status, history |
| `next_change`, `next_flush` | `sensor.*_next_water_change`, `sensor.*_next_flush` | Next row, Settings |
| `device_status`, `error`, `rssi`, `battery` | `sensor.*` | Status, Settings |
| `camera` + `image.*` | `camera.*`, `image.*_last_drink_event`, `image.*_last_pet_detect_event` | Camera tab |
| settings | `select.*_auto_dran_and_refill`, `select.*_auto_drain_and_flush`, `number.*_{fountain_run_time,sleep_time,pet_notify_interval}`, the `switch.*` entities | Settings |
| `water_level`, `waste_level`, `tds`, `last_clean` | `sensor.*` on models that have them | Level bars, water quality row |

## Features

### Header

<img src="docs/screenshots/phone-light-refilling.png" width="240" alt="Refilling"> <img src="docs/screenshots/phone-dark-drawer-full.png" width="240" alt="Drawer full, dark">

The picture, the name, a status chip and one line such as *Last drink 12 min ago (Mochi) · 7 today ·
Continuous*. The chip (tap it for details) is **Ready** (blue), **Refilling / Flushing / Disinfecting**
(yellow), **Water low / Tray low / Filter low** (orange), **Drawer full / Water empty / No drawer /
Replace filter / Error** (red), or **Flow off / Quiet hours / Offline** (grey).

### Main

- **Water tank** and **Drawer** rows: *OK*, *Low*, *Empty*, *Full* or *Not installed* (bars instead
  on models that report a level), and the **Filter** bar with the days left; its small ↻ icon resets
  the filter (`button.press` on the Reset filter button) after a confirmation.
- **Drain** and **Refill** press the integration's buttons (`button.press`) after a confirmation. They
  are greyed out while the fountain is busy or offline (the integration makes them unavailable then).
- **Flow** switches the water off and on: it sets the Flow select to *Do not flow* and back to the
  previous mode (or switches `switch.*_power` on models that have one). No confirmation.
- **Today**: drinks today and the average drink time, plus a chip per pet the camera recognised.
- **Next**: the next automatic water change and flush; a water-quality row on models with TDS / last
  cleaning sensors; warnings such as a low water tray.

### Camera

Shown only when the fountain has a readable `camera.*` or `image.*` entity. The live view is Home
Assistant's own camera player (a `picture-entity` card made with the card helpers, so WebRTC works as in
the more-info dialog); `camera_view: snapshot` or a frontend without the card helpers shows the camera
picture instead. Below it, the last drink and last pet pictures with their times. Tap anything for its
more-info dialog.

### History

The last 15 events, newest first, with **Show all**, from the recorder's history of the last 30 days
(`history/history_during_period`): drinks (named by the camera's drink events where they reach, counted
from the drink counter before that), refills, drain & flush runs and disinfection with their durations,
water tank low / empty / refilled, drawer full / emptied / removed, low tray, filter resets, pump and flow
changes, and offline periods. Filter pills: **All / Drinks / Water / Device**.

### Settings

<img src="docs/screenshots/phone-light-settings.png" width="240" alt="Settings tab">

Flow mode, intermittent run and sleep time, auto refill, the automatic drain & refill and drain & flush
schedules, the next water change and flush; pet and drink detection, pet tracking, camera, night vision,
microphone, video timestamp and notifications; indicator and alarm lights, system sound, do not disturb
and child lock; and device info: connection, Wi-Fi signal, battery, pump, firmware and model. Each uses
the native action of its domain (`select.select_option`, `number.set_value`, `switch.turn_on` / `turn_off`).

### Times

Absolute times follow the time zone chosen in your Home Assistant profile (*server* or *local*, i.e.
the browser's) and its 12/24-hour setting. Timestamps without an offset, such as the event pictures'
times, are the server's clock and are read in the server's time zone.

The `petkit` integration (1.30.0 and earlier) reads PetKit's next water change / flush, which PetKit
sends as local times like `2026/12/15 09:00`, and labels them UTC, so a 9:00 AM water change in New York
shows as 4:00 AM everywhere in Home Assistant. For the integration's own entities the card reads those
digits as a wall-clock time in Home Assistant's time zone, the zone the integration gives PetKit by
default. If you set a different time zone in the integration's advanced options, or once the integration
is fixed, set `schedule_tz_fix: false`.

### Layout

Light and dark themes through Home Assistant's theme variables; works from a 360 px phone up.

<img src="docs/screenshots/desktop-dark-history.png" width="420" alt="History, desktop, dark">

## Development

```sh
python3 -m venv .venv && .venv/bin/pip install playwright pillow
.venv/bin/python test/e2e.py              # browser tests against the mock hass (uses installed Chrome)
.venv/bin/python test/docs_screenshots.py # regenerate docs/screenshots/
```

`test/index.html` is a mock Home Assistant (`hass.states`, `entities`, `devices`, `formatEntityState`,
`callService`, `callWS` for history) fed by the synthetic `test/fixture.json`, with the clock pinned to
15:00; `?variant=` switches to refilling, drawer-full, water-empty, offline, missing-entities, other-model
and camera states, `?image=` sets a picture and `?helpers=1` fakes the card helpers for the live camera.
The tests check every tab, the exact service calls of each button, toggle and setting, the
confirmations, missing and unavailable entities, a bad `device_id`, failing history, the camera tab
appearing and disappearing, the dark theme and a 360 px width.

`./deploy.sh` copies the card (and any file in the git-ignored `assets/local/`, such as your own
`fountain.png`) to a Home Assistant host over SSH and bumps the `?v=` of its `extra_module_url` entry;
settings live in a git-ignored `deploy.json` (see `deploy.example.json`), and `DRY_RUN=1 ./deploy.sh`
only reports what it would do.

## Credits

- [Jezza34000/homeassistant_petkit](https://github.com/Jezza34000/homeassistant_petkit) and
  [py-petkit-api](https://github.com/Jezza34000/py-petkit-api), which expose the fountain to Home
  Assistant; entity names and texts follow them.
- The test harness draws the card's icons from [Material Design Icons](https://pictogrammers.com/library/mdi/)
  path data (`@mdi/js`, Apache-2.0), vendored in `test/mdi-icons.js`; the card itself uses Home
  Assistant's own `ha-icon`.
- The layout follows [Open Litter-Robot Card](https://github.com/kanstantsin-chernik/litter-robot-card).

PetKit and Eversweet are trademarks of their owner. This project is not affiliated with or endorsed by
PetKit.

## License

MIT, see [LICENSE](LICENSE).
