/*
 * Open PetKit Fountain Card: a compact Lovelace card for PetKit water fountains
 * (built for the Eversweet Ultra AI, model W7H) on the `petkit` custom integration
 * by Jezza34000 (https://github.com/Jezza34000/homeassistant_petkit).
 *
 * Single ES module, no build step, no external imports.
 * Element: <open-petkit-fountain-card>   Lovelace type: custom:open-petkit-fountain-card
 *
 * MIT licensed; see README for credits.
 */

const VERSION = '1.0.1';
const TAG = 'open-petkit-fountain-card';
const DOMAIN = 'petkit';

/* ---------------------------------------------------------------- helpers */

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const pretty = (s) => {
  s = String(s ?? '').replace(/_/g, ' ');
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
};

/** "EVERSWEET ULTRA AI" -> "Eversweet Ultra AI" (short words stay upper-case). */
const unshout = (s) => {
  s = String(s ?? '').trim();
  if (!s || s !== s.toUpperCase() || !/[A-Z]{4}/.test(s)) return s;
  return s
    .split(/(\s+)/)
    .map((w) => (w.length <= 2 ? w : w.charAt(0) + w.slice(1).toLowerCase()))
    .join('');
};

const BAD = new Set(['unavailable', 'unknown', '', undefined, null]);
const isOk = (so) => !!so && !BAD.has(so.state);
const isOn = (so) => so?.state === 'on';

const fmtNum = (v, digits = 1) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v ?? '');
  return n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: 0 });
};

const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : `${d} d ago`;
};

const until = (t) => {
  const s = (t - Date.now()) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s <= 60) return 'now';
  if (s < 3600) return `in ${Math.round(s / 60)} min`;
  if (s < 86400) return `in ${Math.round(s / 3600)} h`;
  return `in ${Math.round(s / 86400)} d`;
};

const dur = (ms) => {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${fmtNum(s / 3600)} h`;
};

/*
 * Time zones. Home Assistant sends aware timestamps (ISO with an offset); a naive one (no offset,
 * e.g. an image entity's last update) is the server's wall clock, so it is read in the server's
 * time zone (`hass.config.time_zone`), not the browser's. Absolute times are shown in the zone picked
 * in the user's profile: `hass.locale.time_zone` `server` -> the server's, otherwise the browser's.
 */
const _dtf = new Map();
const tzParts = (t, tz) => {
  let f = _dtf.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    _dtf.set(tz, f);
  }
  const p = {};
  for (const { type, value } of f.formatToParts(new Date(t))) p[type] = Number(value);
  return p;
};

/** Offset of `tz` from UTC at instant `t`, in ms (browser zone when `tz` is empty). */
const tzOffset = (t, tz) => {
  if (!tz) return -new Date(t).getTimezoneOffset() * 60000;
  const p = tzParts(t, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(t / 1000) * 1000;
};

/** Epoch ms of a wall-clock time in `tz` (month 0-based); browser zone when `tz` is empty or unknown. */
const wallToEpoch = (y, mo, d, h, mi, s, ms, tz) => {
  const g = Date.UTC(y, mo, d, h, mi, s, ms);
  try {
    const t = g - tzOffset(g, tz);
    return g - tzOffset(t, tz); // second pass lands on the right side of a DST change
  } catch (e) {
    return new Date(y, mo, d, h, mi, s, ms).getTime();
  }
};

const NAIVE_TS = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?$/;

/** A state or attribute timestamp -> epoch ms or null; naive values are wall-clock times in `tz`. */
const parseTs = (v, tz) => {
  if (typeof v !== 'string') return null;
  const m = NAIVE_TS.exec(v.trim());
  if (m) return wallToEpoch(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0), +((m[7] || '0') + '00').slice(0, 3), tz);
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

/** Midnight today in `tz`, as epoch ms. */
const startOfToday = (tz) => {
  try {
    if (tz) {
      const p = tzParts(Date.now(), tz);
      return wallToEpoch(p.year, p.month - 1, p.day, 0, 0, 0, 0, tz);
    }
  } catch (e) {
    /* unknown zone: fall through to the browser's */
  }
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/*
 * Entity discovery: [key, domain, translation keys, entity-id suffixes].
 * Matched among the fountain device's registry entries, by translation_key first,
 * then by the entity id ending in `_<suffix>`. Keys marked "other models" are not
 * created for a W7H but are used when present.
 */
const SPEC = [
  // status
  ['device_status', 'sensor', ['device_status'], ['device_status']],
  ['error', 'sensor', ['error_message'], ['error', 'error_message']],
  ['rssi', 'sensor', ['rssi'], ['rssi']],
  ['battery', 'sensor', ['battery'], ['battery']],
  ['on_ac', 'binary_sensor', ['on_ac_power'], ['on_ac_power']],
  ['dnd_state', 'binary_sensor', ['do_not_disturb_state'], ['do_not_disturb_state']],
  // drinking
  ['drink_count', 'sensor', ['drink_count'], ['drink_count']],
  ['drink_avg', 'sensor', ['drink_time_avg'], ['average_drink_time', 'drink_time_avg']],
  ['last_pet', 'sensor', ['last_drink_pet'], ['last_pet_to_drink', 'last_drink_pet']],
  ['raw_drink', 'sensor', ['raw_drink_data'], ['raw_drink_data']],
  // tanks, tray, filter
  ['water_state', 'sensor', ['clean_water_tank_state'], ['clean_water_tank_state']],
  ['water_level', 'sensor', ['clean_water_tank_level', 'water_level'], ['clean_water_tank_level', 'water_level']], // other models
  ['water_low', 'binary_sensor', ['clean_water_tank_low', 'lack_warning'], ['clean_water_tank_low', 'lack_warning']],
  ['water_empty', 'binary_sensor', ['clean_water_tank_empty'], ['clean_water_tank_empty']],
  ['water_installed', 'binary_sensor', ['clean_water_tank_installed'], ['clean_water_tank_installed']],
  ['waste_level', 'sensor', ['waste_tank_level', 'waste_water_level'], ['waste_tank_level', 'waste_water_level']], // other models
  ['waste_full', 'binary_sensor', ['waste_tank_full'], ['waste_tank_full']],
  ['waste_installed', 'binary_sensor', ['waste_tank_installed'], ['waste_tank_installed']],
  ['tray_low', 'binary_sensor', ['recirculation_tray_low'], ['recirculation_tray_low']],
  ['filter_pct', 'sensor', ['filter_percent'], ['filter_percent', 'filter']],
  ['filter_days', 'sensor', ['filter_left_days'], ['filter_left_days']],
  ['replace_filter', 'binary_sensor', ['replace_filter'], ['replace_filter']],
  ['tds', 'sensor', ['tds', 'water_quality', 'water_purity'], ['tds', 'water_quality', 'water_purity']], // other models
  ['last_clean', 'sensor', ['last_clean', 'last_cleaning', 'last_deep_clean'], ['last_clean', 'last_cleaning', 'last_deep_clean']], // other models
  // running states
  ['adding_water', 'binary_sensor', ['add_water_state'], ['adding_water']],
  ['flushing', 'binary_sensor', ['flush_state'], ['flushing']],
  ['disinfecting', 'binary_sensor', ['disinfect_state'], ['disinfecting']],
  ['pump', 'binary_sensor', ['pump_running'], ['pump', 'pump_running']],
  ['water_pump', 'binary_sensor', ['water_pump_running'], ['water_pump_running']],
  ['heater_installed', 'binary_sensor', ['heater_installed'], ['heater_installed']],
  ['heater_temp', 'sensor', ['heater_real_temp'], ['heater_real_temperature', 'heater_real_temp']],
  ['next_flush', 'sensor', ['next_flush_time'], ['next_flush']],
  ['next_change', 'sensor', ['next_water_change_time'], ['next_water_change']],
  // actions
  ['drain', 'button', ['drain'], ['drain']],
  ['refill', 'button', ['refill'], ['refill']],
  ['reset_filter', 'button', ['reset_filter'], ['reset_filter']],
  ['power', 'switch', ['power'], ['power']], // other models
  // settings
  ['flow', 'select', ['flow', 'working_mode'], ['flow', 'working_mode']],
  ['auto_refill', 'switch', ['auto_refill'], ['auto_refill']],
  ['auto_drain_refill', 'select', ['auto_drain_refill'], ['auto_dran_and_refill', 'auto_drain_and_refill']],
  ['auto_drain_flush', 'select', ['auto_drain_flush'], ['auto_drain_and_flush']],
  ['fountain_time', 'number', ['fountain_time'], ['fountain_run_time', 'fountain_time']],
  ['sleep_time', 'number', ['sleep_time'], ['sleep_time']],
  ['heater', 'switch', ['heater_switch'], ['heater']],
  ['pet_detection', 'switch', ['pet_detection'], ['pet_detection']],
  ['drink_detection', 'switch', ['drink_detection'], ['drink_detection']],
  ['pet_tracking', 'switch', ['pet_tracking'], ['pet_tracking']],
  ['camera_switch', 'switch', ['camera'], ['camera']],
  ['night_vision', 'switch', ['night_vision'], ['night_vision']],
  ['microphone', 'switch', ['microphone'], ['microphone']],
  ['video_timestamp', 'switch', ['video_timestamp'], ['display_timestamp', 'video_timestamp']],
  ['pet_notify', 'switch', ['pet_notify'], ['pet_notify']],
  ['pet_notify_interval', 'number', ['pet_notify_interval'], ['pet_notify_interval']],
  ['flush_notify', 'switch', ['flush_notify'], ['flush_notify']],
  ['water_change_notify', 'switch', ['water_change_notify'], ['water_change_notify']],
  ['indicator_light', 'switch', ['indicator_light'], ['indicator_light']],
  ['lack_light', 'switch', ['clean_water_lack_light'], ['clean_water_lack_alarm_light', 'clean_water_lack_light']],
  ['empty_light', 'switch', ['clean_water_empty_light'], ['clean_water_empty_alarm_light', 'clean_water_empty_light']],
  ['full_light', 'switch', ['waste_water_full_light'], ['waste_tank_full_alarm_light', 'waste_water_full_light']],
  ['system_sound', 'switch', ['system_notification'], ['system_sound', 'system_notification']],
  ['dnd', 'switch', ['do_not_disturb'], ['do_not_disturb']],
  ['child_lock', 'switch', ['child_lock'], ['child_lock']],
  ['firmware', 'update', [], ['firmware']],
];

const TABS = [
  ['main', 'Main', 'mdi:view-dashboard-outline'],
  ['camera', 'Camera', 'mdi:cctv'],
  ['history', 'History', 'mdi:history'],
  ['settings', 'Settings', 'mdi:cog-outline'],
];

const IMAGE_LABEL = { last_drink_event: 'Last drink', last_pet_detect_event: 'Last pet seen' };
const SNAP_REFRESH = 10e3; // snapshot mode: reload the camera picture every 10 s while the tab is open
const HIST_DAYS = 30;
const HIST_PAGE = 15;
const FILTER_DAYS = 30; // bar scale when only "filter left days" exists
const UNKNOWN_PET = new Set(['', 'unknown', 'none']);
const OFF_FLOW = /^(do not flow|pause|off|stop)/i;
const DEVICE_STATUS = { offline: 'Offline', online_ac: 'Online · mains power', online_battery: 'Online · on battery' };

/** An original line drawing of a box-shaped fountain: tower, camera strip, front tray, tank gauge. */
const fountainSvg = (tone, label) => `
  <svg class="ft ${tone}" viewBox="0 0 70 80" role="img" aria-label="${esc(label)}">
    <rect class="body" x="14" y="6" width="50" height="58" rx="8"/>
    <rect class="lid" x="12" y="3" width="54" height="9" rx="4"/>
    <rect class="cam" x="24" y="18" width="26" height="8" rx="4"/>
    <circle class="lens" cx="33" cy="22" r="2"/>
    <circle class="lens" cx="40" cy="22" r="2"/>
    <rect class="spout" x="35" y="29" width="4" height="15" rx="2"/>
    <rect class="gauge" x="56" y="24" width="4" height="28" rx="2"/>
    <rect class="level" x="56" y="34" width="4" height="18" rx="2"/>
    <path class="tray" d="M3 45 H51 L47 60 Q46.5 62 44 62 H10 Q7.5 62 7 60 Z"/>
    <path class="water" d="M8 47.5 H46 L45 51 H9 Z"/>
    <rect class="base" x="10" y="62" width="50" height="14" rx="3"/>
  </svg>`;

/* ------------------------------------------------------------------ card */

class OpenPetkitFountainCard extends HTMLElement {
  static getStubConfig(hass) {
    const ents = hass?.entities || {};
    const hit = Object.entries(ents).find(
      ([eid, e]) => e.platform === DOMAIN && e.device_id && (e.translation_key === 'clean_water_tank_state' || /^button\..*_refill$/.test(eid)),
    );
    return { device_id: hit ? hit[1].device_id : '' };
  }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._tab = 'main';
    this._snap = {};
    this._pending = new Set();
    this._hist = null; // { at, series: {eid: [[t, s]]}, events: [...] }
    this._histFilter = 'all';
    this._histAll = false;
  }

  setConfig(config) {
    if (!config || typeof config.device_id !== 'string' || !config.device_id.trim()) {
      throw new Error('open-petkit-fountain-card: `device_id` (the PetKit fountain device) is required');
    }
    this._config = { ...config, device_id: config.device_id.trim() };
    this._disc = null;
    this._hist = null;
    this._histKey = null;
    this._built = false;
    this._imgFailed = false;
    this._snap = {};
    if (this._hass) this._update(true);
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    this._update(false);
  }

  get hass() {
    return this._hass;
  }

  disconnectedCallback() {
    clearInterval(this._snapT);
    const slot = this.shadowRoot.getElementById('camwrap');
    if (slot) slot.dataset.mode = 'detached';
  }

  connectedCallback() {
    if (this._built && this._hass) this._syncCam();
  }

  getCardSize() {
    return 6;
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6, rows: 'auto' };
  }

  /* ------------------------------------------------------------ discovery */

  _discover() {
    const h = this._hass;
    const ents = h.entities || {};
    const devs = h.devices || {};
    const d = this._disc;
    if (d && d.ents === ents && d.devs === devs) return d;
    const dev = this._config.device_id;
    const map = {};
    const own = Object.entries(ents)
      .filter(([, e]) => e.device_id === dev)
      .sort(([a], [b]) => a.localeCompare(b));
    const taken = new Set();
    for (const [key, domain, tks] of SPEC) {
      const hit = own.find(([eid, e]) => eid.startsWith(`${domain}.`) && e.translation_key && tks.includes(e.translation_key));
      if (hit) {
        map[key] = hit[0];
        taken.add(hit[0]);
      }
    }
    for (const [key, domain, , sfx] of SPEC) {
      if (map[key]) continue;
      const hit = own.find(([eid]) => !taken.has(eid) && eid.startsWith(`${domain}.`) && sfx.some((s) => eid.endsWith(`_${s}`) || eid === `${domain}.${s}`));
      if (hit) {
        map[key] = hit[0];
        taken.add(hit[0]);
      }
    }
    if (!map.firmware) {
      const upd = own.find(([eid]) => eid.startsWith('update.'));
      if (upd) map.firmware = upd[0];
    }
    const cam = own.find(([eid]) => eid.startsWith('camera.'));
    if (cam) map.camera = cam[0];
    for (const [k, v] of Object.entries(this._config.entities || {})) if (typeof v === 'string' && v) map[k] = v;
    const order = Object.keys(IMAGE_LABEL);
    const images = own
      .filter(([eid]) => eid.startsWith('image.'))
      .sort(([, a], [, b]) => ((order.indexOf(a.translation_key) + 1 || 99) - (order.indexOf(b.translation_key) + 1 || 99)))
      .map(([eid, e]) => ({ eid, tk: e.translation_key }));
    const device = devs[dev];
    this._disc = {
      ents,
      devs,
      map,
      found: own.length > 0 || Object.keys(this._config.entities || {}).length > 0,
      name: unshout(device?.name_by_user || device?.name || ''),
      device,
      images,
    };
    return this._disc;
  }

  _eid(key) {
    return this._discover().map[key];
  }

  /** Tracked state getter: records the dependency for the section being rendered. */
  _s(eid) {
    if (!eid) return undefined;
    if (this._deps) this._deps.add(eid);
    return this._hass.states[eid];
  }

  _k(key) {
    return this._s(this._eid(key));
  }

  /* ---------------------------------------------------------------- time */

  /** The server's time zone: where naive timestamps and the fountain's own day come from. */
  _serverTz() {
    return this._hass?.config?.time_zone || undefined;
  }

  /** The zone absolute times are shown in, per the user's profile (server or browser). */
  _viewTz() {
    return this._hass?.locale?.time_zone === 'server' ? this._serverTz() : undefined;
  }

  _ts(so) {
    return parseTs(so?.state, this._serverTz());
  }

  /**
   * Next water change / flush. The petkit integration (up to at least 1.30.0) parses PetKit's local
   * "YYYY/MM/DD HH:MM" schedule and labels it UTC, so 9:00 in New York arrives as 09:00+00:00. Read
   * those wall-clock digits in the server's time zone (what the integration hands PetKit as the
   * account zone by default). Only for entities of the petkit platform; `schedule_tz_fix: false`
   * turns it off once the integration sends real UTC.
   */
  _schedTs(key) {
    const so = this._k(key);
    const t = this._ts(so);
    if (t == null || this._config.schedule_tz_fix === false) return t;
    if (this._hass.entities?.[so.entity_id]?.platform !== DOMAIN) return t;
    if (!/(?:Z|[+-]00:?00)$/.test(String(so.state).trim())) return t;
    const d = new Date(t);
    return wallToEpoch(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), 0, this._serverTz());
  }

  _hour12() {
    const f = this._hass?.locale?.time_format;
    return f === '12' ? true : f === '24' ? false : undefined;
  }

  _fmtTime(t, opts) {
    const o = { ...opts, hour12: this._hour12() };
    const tz = this._viewTz();
    if (tz) o.timeZone = tz;
    try {
      return new Date(t).toLocaleString(undefined, o);
    } catch (e) {
      delete o.timeZone;
      return new Date(t).toLocaleString(undefined, o);
    }
  }

  _fmt(so, state) {
    if (!so) return '';
    const st = state ?? so.state;
    try {
      if (this._hass.formatEntityState) {
        const out = this._hass.formatEntityState(so, st);
        if (out && out !== st) return out;
      }
    } catch (e) {
      /* fall through */
    }
    return pretty(st);
  }

  _name() {
    if (this._config.title) return this._config.title;
    const d = this._discover();
    if (d.name) return d.name;
    const fn = this._hass.states[d.map.water_state || d.map.refill]?.attributes?.friendly_name || '';
    return unshout(fn.replace(/\s*(clean water tank state|refill)\s*$/i, '').trim()) || 'Water fountain';
  }

  /* --------------------------------------------------------------- camera */

  /** Camera and event-image entities the user can read (present in hass.states). */
  _camInfo() {
    if (this._config.camera === false) return { cam: null, images: [] };
    const d = this._discover();
    const st = this._hass.states;
    const cam = d.map.camera && st[d.map.camera] ? d.map.camera : null;
    const images = d.images.filter((i) => st[i.eid]);
    return { cam, images };
  }

  _hasCam() {
    const c = this._camInfo();
    return !!(c.cam || c.images.length);
  }

  _url(p) {
    if (!p) return '';
    return this._hass.hassUrl && p.startsWith('/') ? this._hass.hassUrl(p) : p;
  }

  /** The camera view: HA's own picture-entity card (live WebRTC/HLS) when the card helpers exist, else a refreshed snapshot. */
  _syncCam() {
    const slot = this.shadowRoot.getElementById('camwrap');
    if (!slot) return;
    const { cam } = this._camInfo();
    const show = this._tab === 'camera' && !!cam;
    const na = show && this._hass.states[cam]?.state === 'unavailable';
    const mode = !show ? '' : na ? 'na' : `${cam}|${this._config.camera_view || ''}`;
    if (mode === slot.dataset.mode) return;
    clearInterval(this._snapT);
    slot.dataset.mode = mode;
    slot.textContent = '';
    slot.hidden = !show;
    slot.classList.toggle('na', na);
    if (!show) return;
    if (na) {
      slot.innerHTML = '<div class="muted center">Camera unavailable</div>';
      return;
    }
    this._mountCamera(slot, cam);
  }

  _mountCamera(slot, cam) {
    const live = this._config.camera_view !== 'snapshot' && typeof window.loadCardHelpers === 'function';
    if (live) {
      if (this._liveCard && this._liveCard._opfEntity === cam) {
        slot.appendChild(this._liveCard);
        this._liveCard.hass = this._hass;
        return;
      }
      if (!this._liveLoading) {
        this._liveLoading = true;
        window
          .loadCardHelpers()
          .then((helpers) => {
            const el = helpers.createCardElement({ type: 'picture-entity', entity: cam, camera_view: 'live', show_name: false, show_state: false });
            el._opfEntity = cam;
            el.hass = this._hass;
            this._liveCard = el;
            const s = this.shadowRoot.getElementById('camwrap');
            if (s && this._tab === 'camera' && s.dataset.mode === `${cam}|${this._config.camera_view || ''}`) {
              s.textContent = '';
              s.appendChild(el);
            }
          })
          .catch((e) => {
            console.warn(`${TAG}: live camera unavailable, using snapshots`, e);
            this._config = { ...this._config, camera_view: 'snapshot' };
            this._syncCam();
          })
          .finally(() => (this._liveLoading = false));
      }
      return;
    }
    const pic = this._hass.states[cam]?.attributes?.entity_picture;
    if (!pic) {
      slot.innerHTML = '<div class="muted center">No camera picture.</div>';
      return;
    }
    const src = () => {
      const u = this._url(pic);
      return u.startsWith('data:') ? u : `${u}${u.includes('?') ? '&' : '?'}_t=${Date.now()}`;
    };
    slot.innerHTML = `<button class="snap" data-act="more" data-entity="${esc(cam)}" aria-label="Camera"><img class="camimg" alt="Camera snapshot" src="${esc(src())}"></button>`;
    this._snapT = setInterval(() => {
      const img = this.shadowRoot.querySelector('img.camimg');
      const p2 = this._hass.states[cam]?.attributes?.entity_picture;
      if (!img || this._tab !== 'camera' || !p2) return clearInterval(this._snapT);
      const u = this._url(p2);
      img.src = u.startsWith('data:') ? u : `${u}${u.includes('?') ? '&' : '?'}_t=${Date.now()}`;
    }, SNAP_REFRESH);
  }

  _cameraTab() {
    const { cam, images } = this._camInfo();
    if (!cam && !images.length) return '<div class="muted center">No camera.</div>';
    const tiles = images
      .map(({ eid, tk }) => {
        const so = this._s(eid);
        const pic = so?.attributes?.entity_picture;
        const t = this._ts(so);
        const label = IMAGE_LABEL[tk] || (so?.attributes?.friendly_name || '').replace(/^.*?(last )/i, 'Last ') || 'Event';
        return `<button class="shot" data-act="more" data-entity="${esc(eid)}" aria-label="${esc(label)}">
          ${pic && so.state !== 'unavailable' ? `<img src="${esc(this._url(pic))}" alt="${esc(label)}">` : '<span class="noimg"><ha-icon icon="mdi:image-off-outline"></ha-icon></span>'}
          <span class="cap"><span>${esc(label)}</span><time>${t ? esc(ago(t)) : '–'}</time></span></button>`;
      })
      .join('');
    return tiles ? `<div class="shots">${tiles}</div>` : '<div class="muted small center">Tap the picture for the camera\'s details.</div>';
  }

  /* --------------------------------------------------------------- status */

  _offline() {
    const ds = this._k('device_status');
    if (ds) return ds.state === 'offline' || ds.state === 'unavailable';
    const probe = ['water_state', 'waste_full', 'flow', 'refill'].map((k) => this._k(k)).filter(Boolean);
    return probe.length > 0 && probe.every((so) => so.state === 'unavailable');
  }

  /** Clean water tank: { text, tone, eid } or null. */
  _waterInfo() {
    const inst = this._k('water_installed');
    const st = this._k('water_state');
    const low = this._k('water_low');
    const empty = this._k('water_empty');
    const eid = st?.entity_id || empty?.entity_id || low?.entity_id || inst?.entity_id;
    if (!eid) return null;
    if (inst?.state === 'off') return { text: 'Not installed', tone: 'bad', eid: inst.entity_id };
    if (isOk(st)) {
      if (st.state === 'empty') return { text: 'Empty', tone: 'bad', eid };
      if (st.state === 'low') return { text: 'Low', tone: 'warn', eid };
      if (st.state === 'normal') return { text: 'OK', tone: 'ok', eid };
    }
    if (isOn(empty)) return { text: 'Empty', tone: 'bad', eid: empty.entity_id };
    if (isOn(low)) return { text: 'Low', tone: 'warn', eid: low.entity_id };
    if (isOk(empty) || isOk(low)) return { text: 'OK', tone: 'ok', eid };
    return { text: isOk(st) ? this._fmt(st) : 'Unknown', tone: 'off', eid };
  }

  /** Waste water drawer: { text, tone, eid } or null. */
  _wasteInfo() {
    const inst = this._k('waste_installed');
    const full = this._k('waste_full');
    const eid = full?.entity_id || inst?.entity_id;
    if (!eid) return null;
    if (inst?.state === 'off') return { text: 'Not installed', tone: 'bad', eid: inst.entity_id };
    if (isOn(full)) return { text: 'Full', tone: 'bad', eid: full.entity_id };
    if (isOk(full)) return { text: 'OK', tone: 'ok', eid };
    return { text: 'Unknown', tone: 'off', eid };
  }

  /** Filter life: { pct (0-100 or NaN), text, tone, eid } or null. */
  _filterInfo() {
    const pct = this._k('filter_pct');
    const days = this._k('filter_days');
    const rep = this._k('replace_filter');
    if (!pct && !days) return null;
    const p = isOk(pct) ? Math.max(0, Math.min(100, Number(pct.state))) : NaN;
    const d = isOk(days) ? Math.max(0, Number(days.state)) : NaN;
    const max = Number(this._config.filter_days) > 0 ? Number(this._config.filter_days) : FILTER_DAYS;
    const width = Number.isFinite(p) ? p : Number.isFinite(d) ? Math.min(100, (d / max) * 100) : NaN;
    const parts = [];
    if (Number.isFinite(p)) parts.push(`${Math.round(p)}%`);
    if (Number.isFinite(d)) parts.push(`${fmtNum(d, 0)} d`);
    let tone = '';
    if (isOn(rep) || (Number.isFinite(d) && d <= 0) || (Number.isFinite(p) && p <= 0)) tone = 'bad';
    else if ((Number.isFinite(d) && d <= 7) || (Number.isFinite(p) && p <= 20)) tone = 'warn';
    const low = isOn(rep) || (Number.isFinite(d) && d <= 3) || (Number.isFinite(p) && p <= 10);
    return { width, text: parts.join(' · ') || '–', tone, low, eid: (pct || days).entity_id };
  }

  /** The flow on/off control: a `power` switch (other models) or the flow select's "Do not flow" option. */
  _flowCtl() {
    const pw = this._k('power');
    if (pw) return { kind: 'switch', so: pw, on: isOn(pw), disabled: pw.state === 'unavailable' };
    const fl = this._k('flow');
    if (!fl) return null;
    const opts = fl.attributes?.options || [];
    const offOpt = opts.find((o) => OFF_FLOW.test(o));
    if (!offOpt) return null;
    return { kind: 'select', so: fl, on: isOk(fl) && fl.state !== offOpt, offOpt, disabled: fl.state === 'unavailable' };
  }

  _statusInfo() {
    if (this._offline()) return { label: 'Offline', tone: 'off', long: 'Fountain offline', eid: this._eid('device_status') };
    const err = this._k('error');
    if (isOk(err) && !/^no error$/i.test(err.state)) return { label: 'Error', tone: 'bad', long: err.state, eid: err.entity_id };
    for (const [key, label] of [
      ['adding_water', 'Refilling'],
      ['flushing', 'Flushing'],
      ['disinfecting', 'Disinfecting'],
    ]) {
      const so = this._k(key);
      if (isOn(so)) return { label, tone: 'busy', long: `${label}…`, eid: so.entity_id, busy: true };
    }
    const waste = this._wasteInfo();
    if (waste?.text === 'Full') return { label: 'Drawer full', tone: 'bad', long: 'Waste water drawer full: empty it', eid: waste.eid };
    if (waste?.text === 'Not installed') return { label: 'No drawer', tone: 'bad', long: 'Waste water drawer not installed', eid: waste.eid };
    const water = this._waterInfo();
    if (water?.text === 'Not installed') return { label: 'No water tank', tone: 'bad', long: 'Clean water tank not installed', eid: water.eid };
    if (water?.text === 'Empty') return { label: 'Water empty', tone: 'bad', long: 'Clean water tank empty: refill it', eid: water.eid };
    if (water?.text === 'Low') return { label: 'Water low', tone: 'warn', long: 'Clean water tank low', eid: water.eid };
    const tray = this._k('tray_low');
    if (isOn(tray)) return { label: 'Tray low', tone: 'warn', long: 'Water tray low', eid: tray.entity_id };
    const fi = this._filterInfo();
    if (fi?.low) return { label: fi.tone === 'bad' ? 'Replace filter' : 'Filter low', tone: fi.tone === 'bad' ? 'bad' : 'warn', long: `Filter: ${fi.text}`, eid: fi.eid };
    const fc = this._flowCtl();
    if (fc && isOk(fc.so) && !fc.on) return { label: fc.kind === 'switch' ? 'Off' : 'Flow off', tone: 'off', long: 'Water is not flowing', eid: fc.so.entity_id };
    const bat = this._k('battery');
    if (this._k('device_status')?.state === 'online_battery') return { label: 'On battery', tone: 'warn', long: `On battery${isOk(bat) ? ` · ${bat.state}%` : ''}`, eid: this._eid('device_status') };
    if (isOn(this._k('dnd_state'))) return { label: 'Quiet hours', tone: 'off', long: 'Do not disturb', eid: this._eid('dnd_state') };
    return { label: 'Ready', tone: 'ready', long: 'Ready', eid: this._eid('device_status') || water?.eid };
  }

  /** Drink events from the raw drink data sensor's `events` attribute (not kept by the recorder). */
  _rawDrinks() {
    const raw = this._k('raw_drink');
    const evs = Array.isArray(raw?.attributes?.events) ? raw.attributes.events : [];
    return evs
      .map((e) => ({ t: Number(e?.timestamp) * 1000, pet: String(e?.pet_name ?? '').trim(), id: e?.event_id }))
      .filter((e) => Number.isFinite(e.t) && e.t > 0)
      .sort((a, b) => b.t - a.t);
  }

  _lastDrink() {
    const cand = [];
    const lp = this._k('last_pet');
    const t = Number(lp?.attributes?.timestamp);
    if (Number.isFinite(t) && t > 0) cand.push({ t: t * 1000, pet: isOk(lp) ? lp.state : '' });
    const raw = this._rawDrinks();
    if (raw.length) cand.push(raw[0]);
    const h = this._hist?.events.find((e) => e.cat === 'drink');
    if (h) cand.push({ t: h.t, pet: h.who || '' });
    cand.sort((a, b) => b.t - a.t);
    return cand[0] || null;
  }

  _flowText() {
    const fl = this._k('flow');
    return isOk(fl) && !OFF_FLOW.test(fl.state) ? this._fmt(fl) : '';
  }

  /* --------------------------------------------------------------- render */

  _update(force) {
    if (!this._hass) return;
    if (!this._built) {
      this._build();
      force = true;
    }
    const hasCam = this._hasCam();
    if (hasCam !== this._hadCam) {
      this._hadCam = hasCam;
      if (!hasCam && this._tab === 'camera') this._tab = 'main';
      this._renderTabs();
      force = true;
    }
    for (const s of ['header', 'tab']) if (force || this._changed(s)) this._render(s);
    this._syncCam();
    if (this._liveCard) this._liveCard.hass = this._hass;
    this._maybeLoadHistory();
  }

  _changed(section) {
    const snap = this._snap[section];
    if (!snap) return true;
    if (snap.disc !== this._discover()) return true;
    for (const [eid, so] of snap.states) if (this._hass.states[eid] !== so) return true;
    return false;
  }

  _render(section) {
    const el = this._el?.[section];
    if (!el) return;
    const active = this.shadowRoot.activeElement;
    if (active && el.contains(active) && active.matches('select, input')) {
      this._pending.add(section);
      return;
    }
    this._deps = new Set();
    try {
      el.innerHTML = section === 'header' ? this._header() : this._tabContent();
    } catch (e) {
      console.error(`${TAG}: render ${section} failed`, e);
      el.innerHTML = `<div class="err">Render error: ${esc(e.message)}</div>`;
    }
    const states = new Map();
    for (const eid of this._deps) states.set(eid, this._hass.states[eid]);
    this._snap[section] = { disc: this._discover(), states };
    this._deps = null;
    if (section === 'header') {
      const img = el.querySelector('img.photo');
      if (img)
        img.addEventListener('error', () => {
          this._imgFailed = true;
          this._render('header');
        });
    }
  }

  _build() {
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>${STYLE}</style>
      <ha-card>
        <div class="hdr" id="header"></div>
        <nav class="tabs" role="tablist" id="tabs"></nav>
        <div class="cam" id="camwrap" hidden data-mode=""></div>
        <section id="tab"></section>
        <div class="toast" id="toast" role="status" aria-live="polite"></div>
        <div class="dlg-bg" id="dlg" hidden>
          <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-text">
            <div id="dlg-body"></div>
            <div class="dlg-btns" id="dlg-btns"></div>
          </div>
        </div>
      </ha-card>`;
    this._el = { header: root.getElementById('header'), tab: root.getElementById('tab') };
    this._renderTabs();
    if (!this._listening) {
      root.addEventListener('click', (e) => this._onClick(e));
      root.addEventListener('change', (e) => this._onChange(e));
      root.addEventListener('focusout', () => {
        if (!this._pending.size) return;
        setTimeout(() => {
          const p = [...this._pending];
          this._pending.clear();
          p.forEach((s) => this._render(s));
        }, 0);
      });
      this._listening = true;
    }
    this._built = true;
  }

  _renderTabs() {
    const nav = this.shadowRoot.getElementById('tabs');
    nav.innerHTML = TABS.filter(([id]) => id !== 'camera' || this._hasCam()).map(
      ([id, label, icon]) => `
        <button class="tab ${this._tab === id ? 'on' : ''}" role="tab" aria-selected="${this._tab === id}"
          data-act="tab" data-tab="${id}" aria-label="${label}">
          <ha-icon icon="${icon}"></ha-icon><span>${label}</span>
        </button>`,
    ).join('');
  }

  /* ---------------------------------------------------------------- header */

  _picture(tone, label) {
    const src = typeof this._config.image === 'string' ? this._config.image.trim() : '';
    if (src && !this._imgFailed) {
      const url = this._hass.hassUrl && src.startsWith('/') ? this._hass.hassUrl(src) : src;
      return `<div class="pic photo-wrap"><img class="photo" src="${esc(url)}" alt="${esc(label)}"><i class="badge ${tone}"></i></div>`;
    }
    return `<div class="pic">${fountainSvg(tone, label)}</div>`;
  }

  _header() {
    const d = this._discover();
    if (!d.found) {
      return `<div class="hdr-row">${this._picture('off', 'Water fountain')}
        <div class="hdr-text"><div class="name">${esc(this._config.title || 'Water fountain')}</div>
        <div class="meta">No PetKit fountain entities found for device <code>${esc(this._config.device_id)}</code>.</div></div></div>`;
    }
    const si = this._statusInfo();
    const meta = [];
    if (si.label === 'Offline') {
      const ds = this._k('device_status');
      const since = Date.parse(ds?.last_changed);
      if (Number.isFinite(since)) meta.push(`Offline since ${ago(since)}`);
    } else {
      const last = this._lastDrink();
      if (last) meta.push(`Last drink ${ago(last.t)}${last.pet && !UNKNOWN_PET.has(last.pet.toLowerCase()) ? ` (${last.pet})` : ''}`);
      const dc = this._k('drink_count');
      if (isOk(dc)) meta.push(`${fmtNum(dc.state, 0)} today`);
      if (si.busy) meta.push(si.long);
      else {
        const flow = this._flowText();
        if (flow) meta.push(flow);
      }
    }
    return `
      <div class="hdr-row">
        ${this._picture(si.tone + (si.busy ? ' pulse' : ''), `${this._name()}: ${si.long}`)}
        <div class="hdr-text">
          <div class="name">${esc(this._name())}</div>
          <button class="chip ${si.tone}" ${si.eid ? `data-act="more" data-entity="${esc(si.eid)}"` : 'disabled'} title="${esc(si.long)}">
            <i class="led"></i>${esc(si.label)}</button>
          ${meta.length ? `<div class="meta">${meta.map(esc).join(' · ')}</div>` : ''}
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------------ tabs */

  _tabContent() {
    if (!this._discover().found) return '<div class="muted center">Check the card\'s <code>device_id</code>.</div>';
    if (this._tab === 'camera') return this._cameraTab();
    if (this._tab === 'history') return this._historyTab();
    if (this._tab === 'settings') return this._settingsTab();
    return this._mainTab();
  }

  _levelBar(key, label, icon, kind) {
    const so = this._k(key);
    if (!so) return '';
    const v = isOk(so) ? Math.max(0, Math.min(100, Number(so.state))) : NaN;
    let tone = '';
    if (Number.isFinite(v)) {
      if (kind === 'waste') tone = v >= 100 ? 'bad' : v >= 80 ? 'warn' : '';
      else tone = v <= 10 ? 'bad' : v <= 25 ? 'warn' : '';
    }
    return `<button class="lvl ${tone}" data-act="more" data-entity="${esc(so.entity_id)}" aria-label="${label} ${Number.isFinite(v) ? Math.round(v) + '%' : 'unknown'}">
      <ha-icon icon="${icon}"></ha-icon><span class="ll">${label}</span>
      <span class="bar"><i style="width:${Number.isFinite(v) ? v : 0}%"></i></span>
      <b>${Number.isFinite(v) ? Math.round(v) + '%' : '–'}</b></button>`;
  }

  _statusRow(info, label, icon, key) {
    if (!info) return '';
    return `<button class="lvl st ${info.tone}" data-act="more" data-entity="${esc(info.eid)}" data-row="${key}" aria-label="${label}: ${esc(info.text)}">
      <ha-icon icon="${icon}"></ha-icon><span class="ll">${label}</span><span class="fill"></span>
      <span class="stv"><i class="led"></i>${esc(info.text)}</span></button>`;
  }

  _filterRow() {
    const fi = this._filterInfo();
    if (!fi) return '';
    const rs = this._k('reset_filter');
    const w = Number.isFinite(fi.width) ? fi.width : 0;
    return `<div class="lvl-wrap">
      <button class="lvl ${fi.tone}" data-act="more" data-entity="${esc(fi.eid)}" data-row="filter" aria-label="Filter ${esc(fi.text)}">
        <ha-icon icon="mdi:air-filter"></ha-icon><span class="ll">Filter</span>
        <span class="bar"><i style="width:${w}%"></i></span><b class="wide">${esc(fi.text)}</b></button>
      ${rs ? `<button class="ibtn" data-act="reset-filter" title="Reset filter" aria-label="Reset filter" ${rs.state === 'unavailable' ? 'disabled' : ''}><ha-icon icon="mdi:restart"></ha-icon></button>` : ''}
    </div>`;
  }

  _mainTab() {
    const offline = this._offline();
    const rows = [];
    const water = this._k('water_level')
      ? this._levelBar('water_level', 'Water tank', 'mdi:cup-water', 'water')
      : this._statusRow(this._waterInfo(), 'Water tank', 'mdi:cup-water', 'water');
    const waste = this._k('waste_level')
      ? this._levelBar('waste_level', 'Drawer', 'mdi:tray-full', 'waste')
      : this._statusRow(this._wasteInfo(), 'Drawer', 'mdi:tray-full', 'waste');
    rows.push(water, waste, this._filterRow());
    const bars = rows.filter(Boolean).join('');

    const btns = [];
    const busy = ['adding_water', 'flushing', 'disinfecting'].some((k) => isOn(this._k(k)));
    const drain = this._k('drain');
    const refill = this._k('refill');
    if (drain) {
      btns.push(`<button class="btn" data-act="drain" ${offline || busy || drain.state === 'unavailable' ? 'disabled' : ''} title="Drain the water tray into the waste drawer"><ha-icon icon="mdi:water-minus"></ha-icon>Drain</button>`);
    }
    if (refill) {
      btns.push(`<button class="btn primary" data-act="refill" ${offline || busy || refill.state === 'unavailable' ? 'disabled' : ''} title="Refill the tray from the clean water tank"><ha-icon icon="mdi:water-plus"></ha-icon>Refill</button>`);
    }
    const fc = this._flowCtl();
    if (fc) {
      btns.push(`<button class="btn tgl ${fc.on ? 'on' : ''}" data-act="flow" role="switch" aria-checked="${fc.on}" aria-label="Flow" ${offline || fc.disabled ? 'disabled' : ''}
        title="${fc.on ? 'Water is flowing: tap to stop' : 'Water is not flowing: tap to start'}"><ha-icon icon="mdi:fountain"></ha-icon>Flow<span class="mini"><span></span></span></button>`);
    }

    const lines = [];
    const tray = this._k('tray_low');
    if (isOn(tray)) lines.push(`<button class="line warn" data-act="more" data-entity="${esc(tray.entity_id)}"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Water tray low</span></button>`);
    const err = this._k('error');
    if (isOk(err) && !/^no error$/i.test(err.state))
      lines.push(`<button class="line bad" data-act="more" data-entity="${esc(err.entity_id)}"><ha-icon icon="mdi:alert-outline"></ha-icon><span>${esc(err.state)}</span></button>`);
    const today = this._todayLine();
    if (today) lines.push(today);
    const quality = this._qualityLine();
    if (quality) lines.push(quality);
    const sched = this._scheduleLine();
    if (sched) lines.push(sched);
    return `
      ${bars ? `<div class="bars">${bars}</div>` : ''}
      ${btns.length ? `<div class="btns n${btns.length}">${btns.join('')}</div>` : ''}
      ${lines.length ? `<div class="lines">${lines.join('')}</div>` : ''}`;
  }

  /** Today: device drink count, average drink time, and per-pet counts from the camera's drink events. */
  _todayLine() {
    const dc = this._k('drink_count');
    const avg = this._k('drink_avg');
    const raw = this._k('raw_drink');
    if (!dc && !avg && !raw) return '';
    const t0 = startOfToday(this._serverTz());
    const todays = this._rawDrinks().filter((e) => e.t >= t0);
    const per = new Map();
    for (const e of todays) if (!UNKNOWN_PET.has(e.pet.toLowerCase())) per.set(e.pet, (per.get(e.pet) || 0) + 1);
    const parts = [];
    if (isOk(dc)) parts.push(`${fmtNum(dc.state, 0)} ${Number(dc.state) === 1 ? 'drink' : 'drinks'}`);
    else if (raw && todays.length) parts.push(`${todays.length} ${todays.length === 1 ? 'drink' : 'drinks'}`);
    if (isOk(avg) && Number(avg.state) > 0) parts.push(`avg ${fmtNum(avg.state, 0)} s`);
    if (!parts.length && !per.size) return '';
    const pets = [...per.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([n, c]) => `<span class="pchip">${esc(n)} <b>${c}</b></span>`)
      .join('');
    return `<button class="line" data-act="more" data-entity="${esc((dc || avg || raw).entity_id)}" data-row="today">
      <ha-icon icon="mdi:paw"></ha-icon><span>Today</span><b class="today">${esc(parts.join(' · '))}${pets ? `<span class="pchips">${pets}</span>` : ''}</b></button>`;
  }

  /** Water quality (TDS) and the last cleaning, on models that report them. */
  _qualityLine() {
    const tds = this._k('tds');
    const lc = this._k('last_clean');
    const parts = [];
    if (isOk(tds)) parts.push(`${fmtNum(tds.state, 0)}${tds.attributes?.unit_of_measurement ? ` ${tds.attributes.unit_of_measurement}` : ''}`);
    const lct = this._ts(lc);
    if (lct) parts.push(`cleaned ${ago(lct)}`);
    if (!parts.length) return '';
    return `<button class="line" data-act="more" data-entity="${esc((isOk(tds) ? tds : lc).entity_id)}" data-row="quality">
      <ha-icon icon="mdi:water-check"></ha-icon><span>Water quality</span><b>${esc(parts.join(' · '))}</b></button>`;
  }

  _scheduleLine() {
    const nc = this._schedTs('next_change');
    const nf = this._schedTs('next_flush');
    const parts = [];
    if (nc) parts.push(`water change ${until(nc)}`);
    if (nf) parts.push(`flush ${until(nf)}`);
    if (!parts.length) return '';
    const txt = parts.join(' · ');
    return `<button class="line" data-act="more" data-entity="${esc(this._eid(nc ? 'next_change' : 'next_flush'))}" data-row="schedule">
      <ha-icon icon="mdi:calendar-clock"></ha-icon><span>Next</span><b>${esc(txt.charAt(0).toUpperCase() + txt.slice(1))}</b></button>`;
  }

  _historyTab() {
    if (!this._hass.callWS) return '<div class="muted center">History needs a newer Home Assistant.</div>';
    if (!this._hist) return `<div class="muted center">${this._histErr ? `History unavailable: ${esc(this._histErr)}` : 'Loading history…'}</div>`;
    const all = this._hist.events;
    const filters = [
      ['all', 'All'],
      ['drink', 'Drinks'],
      ['water', 'Water'],
      ['device', 'Device'],
    ];
    if (!filters.some(([f]) => f === this._histFilter)) this._histFilter = 'all';
    const list = all.filter((e) => this._histFilter === 'all' || e.cat === this._histFilter);
    const shown = this._histAll ? list : list.slice(0, HIST_PAGE);
    const rows = shown
      .map(
        (e) => `<div class="ev ${e.tone || ''}"><ha-icon icon="${e.icon}"></ha-icon>
          <span class="ev-main">${esc(e.label)}${e.sub ? `<span class="muted"> · ${esc(e.sub)}</span>` : ''}</span>
          <time title="${esc(this._fmtTime(e.t))}">${esc(ago(e.t))}</time></div>`,
      )
      .join('');
    return `
      <div class="pills" role="group" aria-label="Filter">${filters
        .map(([f, l]) => `<button class="mbtn ${this._histFilter === f ? 'on' : ''}" data-act="hfilter" data-f="${f}">${l}</button>`)
        .join('')}</div>
      ${rows || `<div class="muted center">No events in the last ${HIST_DAYS} days.</div>`}
      ${list.length > HIST_PAGE ? `<div class="row-end"><button class="link" data-act="hist-all">${this._histAll ? 'Show fewer' : `Show all ${list.length}`}</button></div>` : ''}`;
  }

  _settingsTab() {
    const rows = [];
    const sel = (key, label) => {
      const so = this._k(key);
      if (!so) return;
      const opts = so.attributes?.options || [];
      rows.push(`<div class="ctl"><span class="cl">${label}</span>
        <select data-entity="${esc(so.entity_id)}" aria-label="${label}" ${so.state === 'unavailable' || !opts.length ? 'disabled' : ''}>
          ${isOk(so) && !opts.includes(so.state) ? `<option selected>${esc(this._fmt(so))}</option>` : ''}
          ${!isOk(so) ? '<option selected>–</option>' : ''}
          ${opts.map((o) => `<option value="${esc(o)}" ${o === so.state ? 'selected' : ''}>${esc(this._fmt(so, o))}</option>`).join('')}
        </select></div>`);
    };
    const tog = (key, label) => {
      const so = this._k(key);
      if (!so) return;
      rows.push(this._toggleRow(label, so.state === 'on', `data-act="toggle" data-entity="${esc(so.entity_id)}"`, so.state === 'unavailable'));
    };
    const num = (key, label) => {
      const so = this._k(key);
      if (!so) return;
      const a = so.attributes || {};
      const u = a.unit_of_measurement || '';
      rows.push(`<div class="ctl"><span class="cl">${label}</span><span class="numw">
        <input type="number" data-act="num" data-entity="${esc(so.entity_id)}" aria-label="${label}" inputmode="numeric"
          ${a.min != null ? `min="${esc(a.min)}"` : ''} ${a.max != null ? `max="${esc(a.max)}"` : ''} step="${esc(a.step ?? 1)}"
          value="${isOk(so) ? esc(Number(so.state)) : ''}" ${so.state === 'unavailable' ? 'disabled' : ''}>${u ? `<span class="unit">${esc(u)}</span>` : ''}</span></div>`);
    };
    const info = (label, value, eid) =>
      value &&
      rows.push(
        `<div class="ctl info"><span class="cl">${label}</span>${eid ? `<button class="val linkish" data-act="more" data-entity="${esc(eid)}">${esc(value)}</button>` : `<span class="val">${esc(value)}</span>`}</div>`,
      );
    const head = (t) => rows.push(`<div class="gh">${t}</div>`);
    const when = (key) => {
      const t = this._schedTs(key);
      return t ? `${this._fmtTime(t, { weekday: 'short', hour: 'numeric', minute: '2-digit' })} (${until(t)})` : '';
    };

    head('Water');
    if (this._k('power')) tog('power', 'Power');
    sel('flow', 'Flow');
    num('fountain_time', 'Run time');
    num('sleep_time', 'Sleep time');
    tog('auto_refill', 'Auto refill');
    sel('auto_drain_refill', 'Auto drain & refill');
    sel('auto_drain_flush', 'Auto drain & flush');
    info('Next water change', when('next_change'), this._eid('next_change'));
    info('Next flush', when('next_flush'), this._eid('next_flush'));
    if (isOn(this._k('heater_installed')) || this._k('heater')) {
      tog('heater', 'Heater');
      const ht = this._k('heater_temp');
      if (isOk(ht)) info('Water temperature', `${fmtNum(ht.state)} ${ht.attributes?.unit_of_measurement || ''}`.trim(), ht.entity_id);
    }
    head('Detection & camera');
    tog('pet_detection', 'Pet detection');
    tog('drink_detection', 'Drink detection');
    tog('pet_tracking', 'Pet tracking');
    tog('camera_switch', 'Camera');
    tog('night_vision', 'Night vision');
    tog('microphone', 'Microphone');
    tog('video_timestamp', 'Video timestamp');
    tog('pet_notify', 'Pet notifications');
    num('pet_notify_interval', 'Notify interval');
    tog('flush_notify', 'Flush notifications');
    tog('water_change_notify', 'Water change notifications');
    head('Lights & sound');
    tog('indicator_light', 'Indicator light');
    tog('lack_light', 'Low water light');
    tog('empty_light', 'Empty tank light');
    tog('full_light', 'Drawer full light');
    tog('system_sound', 'System sound');
    tog('dnd', 'Do not disturb');
    tog('child_lock', 'Child lock');
    head('Device');
    const ds = this._k('device_status');
    if (ds) info('Status', isOk(ds) ? DEVICE_STATUS[ds.state] || this._fmt(ds) : 'Unavailable', ds.entity_id);
    const rssi = this._k('rssi');
    if (isOk(rssi)) {
      const r = Number(rssi.state);
      const q = r >= -60 ? 'good' : r >= -70 ? 'fair' : 'weak';
      info('Wi-Fi', `${fmtNum(r, 0)} ${rssi.attributes?.unit_of_measurement || 'dBm'} · ${q}`, rssi.entity_id);
    }
    const bat = this._k('battery');
    if (isOk(bat)) info('Battery', `${fmtNum(bat.state, 0)}%`, bat.entity_id);
    const pump = this._k('pump');
    if (isOk(pump)) info('Pump', pump.state === 'on' ? 'Running' : 'Stopped', pump.entity_id);
    const fw = this._k('firmware');
    const dev = this._discover().device;
    if (fw) {
      const iv = fw.attributes?.installed_version;
      info('Firmware', `${iv || this._fmt(fw)}${fw.state === 'on' ? ` · update ${fw.attributes?.latest_version || 'available'}` : ''}`, fw.entity_id);
    } else if (dev?.sw_version) info('Firmware', String(dev.sw_version));
    if (dev?.model || dev?.model_id) info('Model', [unshout(dev.model)?.replace(/\bAi$/, 'AI'), dev.model_id].filter(Boolean).join(' · '));
    // drop group headings that ended up without rows
    const out = rows.filter((r, i) => !(r.startsWith('<div class="gh">') && (i === rows.length - 1 || rows[i + 1].startsWith('<div class="gh">'))));
    return `<div class="settings">${out.join('')}</div><div class="muted small center">Open PetKit Fountain Card v${VERSION}</div>`;
  }

  _toggleRow(label, on, attrs, disabled) {
    return `<div class="ctl"><span class="cl">${label}</span>
      <button class="toggle ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${label}" ${attrs} ${disabled ? 'disabled' : ''}><span></span></button></div>`;
  }

  /* --------------------------------------------------------------- history */

  _histIds() {
    const m = this._discover().map;
    const keys = [
      'drink_count', 'last_pet', 'water_state', 'water_low', 'water_empty', 'water_installed', 'water_level', 'waste_full',
      'waste_installed', 'waste_level', 'tray_low', 'adding_water', 'flushing', 'disinfecting', 'pump', 'filter_days',
      'filter_pct', 'device_status', 'flow', 'power', 'tds', 'last_clean',
    ];
    return [...new Set(keys.map((k) => m[k]).filter((e) => e && this._hass.states[e]))];
  }

  /** Reload when a watched entity changes (debounced), or every 10 minutes. */
  _maybeLoadHistory() {
    if (!this._hass.callWS) return;
    const ids = this._histIds();
    if (!ids.length) return;
    const raw = this._hass.states[this._eid('raw_drink')];
    const key = ids.map((e) => `${e}=${this._hass.states[e]?.last_changed || ''}`).join('|') + `|${raw?.last_updated || ''}`;
    const stale = !this._hist || Date.now() - this._hist.at > 10 * 60e3;
    if (key === this._histKey && !stale) return;
    if (this._histBusy) return;
    const first = !this._histKey;
    this._histKey = key;
    clearTimeout(this._histT);
    this._histT = setTimeout(() => this._loadHistory(ids), first ? 0 : 1500);
  }

  async _loadHistory(ids) {
    this._histBusy = true;
    const end = new Date();
    const start = new Date(end.getTime() - HIST_DAYS * 86400e3);
    try {
      const res = await this._hass.callWS({
        type: 'history/history_during_period',
        start_time: start.toISOString(),
        end_time: end.toISOString(),
        entity_ids: ids,
        minimal_response: true,
        no_attributes: true,
        significant_changes_only: false,
      });
      const series = {};
      for (const eid of ids) {
        const out = [];
        for (const it of res?.[eid] || []) {
          const t = (it.lc ?? it.lu ?? 0) * 1000 || Date.parse(it.last_changed || it.last_updated);
          const s = it.s ?? it.state;
          if (!Number.isFinite(t) || BAD.has(s)) {
            if (s === 'unavailable' && Number.isFinite(t) && eid === this._eid('device_status')) out.push([t, 'offline']);
            continue;
          }
          if (out.length && out[out.length - 1][1] === s) continue;
          out.push([t, s]);
        }
        series[eid] = out;
      }
      this._hist = { at: Date.now(), start: start.getTime(), series, events: this._events(series, start.getTime()) };
      this._histErr = null;
    } catch (e) {
      this._histErr = e?.message || String(e);
    } finally {
      this._histBusy = false;
    }
    this._render('header');
    if (this._tab === 'history') this._render('tab');
  }

  _events(series, start) {
    const m = this._discover().map;
    const ev = [];
    const fresh = (t) => t > start + 60e3; // the first point is the state at the window start
    const ser = (key) => (m[key] && series[m[key]]) || [];
    const push = (e) => ev.push(e);
    /** on-off runs of a binary sensor -> one event each, with its duration */
    const runs = (key, cat, icon, label) => {
      const s = ser(key);
      for (let i = 0; i < s.length; i++) {
        const [t, st] = s[i];
        if (st !== 'on' || !fresh(t)) continue;
        const off = s.slice(i + 1).find(([, x]) => x !== 'on');
        push({ t, cat, icon, label, sub: off ? dur(off[0] - t) : 'running' });
      }
    };
    /** transitions of a binary problem sensor */
    const problem = (key, cat, icon, onLabel, offLabel, tone = 'bad') => {
      const s = ser(key);
      for (let i = 1; i < s.length; i++) {
        const [t, st] = s[i];
        if (!fresh(t)) continue;
        if (st === 'on') push({ t, cat, icon: 'mdi:alert-outline', tone, label: onLabel });
        else if (st === 'off' && s[i - 1][1] === 'on' && offLabel) push({ t, cat, icon, tone: 'ok', label: offLabel });
      }
    };

    // drinks: the camera's drink events (with the pet) where they reach, the drink counter before that
    const raw = this._rawDrinks();
    const rawFrom = raw.length ? raw[raw.length - 1].t - 5 * 60e3 : Infinity;
    for (const e of raw) {
      if (e.t < start) continue;
      const named = !UNKNOWN_PET.has(e.pet.toLowerCase());
      push({ t: e.t, cat: 'drink', icon: 'mdi:paw', label: named ? `${e.pet} drank` : 'Drink', who: named ? e.pet : '' });
    }
    const dc = ser('drink_count');
    for (let i = 1; i < dc.length; i++) {
      const [t, n] = dc[i];
      const d = Number(n) - Number(dc[i - 1][1]);
      if (!fresh(t) || !(d > 0) || t >= rawFrom) continue;
      push({ t, cat: 'drink', icon: 'mdi:paw', label: d === 1 ? 'Drink' : `${d} drinks` });
    }

    // water tank, drawer, tray
    const ws = ser('water_state');
    if (ws.length) {
      for (let i = 1; i < ws.length; i++) {
        const [t, st] = ws[i];
        const prev = ws[i - 1][1];
        if (!fresh(t)) continue;
        if (st === 'low') push({ t, cat: 'water', icon: 'mdi:alert-outline', tone: 'warn', label: 'Water tank low' });
        else if (st === 'empty') push({ t, cat: 'water', icon: 'mdi:alert-outline', tone: 'bad', label: 'Water tank empty' });
        else if (st === 'normal' && (prev === 'low' || prev === 'empty')) push({ t, cat: 'water', icon: 'mdi:cup-water', tone: 'ok', label: 'Water tank refilled' });
      }
    } else {
      problem('water_low', 'water', 'mdi:cup-water', 'Water tank low', null, 'warn');
      problem('water_empty', 'water', 'mdi:cup-water', 'Water tank empty', 'Water tank refilled');
    }
    const wi = ser('water_installed');
    for (let i = 1; i < wi.length; i++) {
      const [t, st] = wi[i];
      if (!fresh(t)) continue;
      push(st === 'off' ? { t, cat: 'water', icon: 'mdi:cup-water', tone: 'warn', label: 'Water tank removed' } : { t, cat: 'water', icon: 'mdi:cup-water', label: 'Water tank put back' });
    }
    problem('waste_full', 'water', 'mdi:tray-full', 'Drawer full', 'Drawer emptied');
    const di = ser('waste_installed');
    for (let i = 1; i < di.length; i++) {
      const [t, st] = di[i];
      if (!fresh(t)) continue;
      push(st === 'off' ? { t, cat: 'water', icon: 'mdi:tray-full', tone: 'warn', label: 'Drawer removed' } : { t, cat: 'water', icon: 'mdi:tray-full', label: 'Drawer put back' });
    }
    problem('tray_low', 'water', 'mdi:cup-water', 'Water tray low', null, 'warn');
    runs('adding_water', 'water', 'mdi:water-plus', 'Refill');
    runs('flushing', 'water', 'mdi:water-sync', 'Drain & flush');
    runs('disinfecting', 'water', 'mdi:spray-bottle', 'Disinfection');
    const tds = ser('tds');
    const tdsUnit = this._hass.states[m.tds]?.attributes?.unit_of_measurement || '';
    for (let i = 1; i < tds.length; i++) {
      const [t, v] = tds[i];
      const p = Number(tds[i - 1][1]);
      if (!fresh(t) || !Number.isFinite(Number(v)) || (Number.isFinite(p) && Math.abs(Number(v) - p) < Math.max(5, p * 0.1))) continue;
      push({ t, cat: 'water', icon: 'mdi:water-check', label: `Water quality ${fmtNum(v, 0)} ${tdsUnit}`.trim() });
    }
    const lc = ser('last_clean');
    for (let i = 1; i < lc.length; i++) {
      const t = parseTs(lc[i][1], this._serverTz());
      if (Number.isFinite(t) && t > start) push({ t, cat: 'water', icon: 'mdi:spray-bottle', tone: 'ok', label: 'Cleaned' });
    }

    // device: filter, pump, flow, connection
    for (const key of ['filter_days', 'filter_pct']) {
      const s = ser(key);
      for (let i = 1; i < s.length; i++) {
        const [t, v] = s[i];
        if (fresh(t) && Number(v) > Number(s[i - 1][1]) + (key === 'filter_days' ? 2 : 10)) push({ t, cat: 'device', icon: 'mdi:air-filter', tone: 'ok', label: 'Filter reset' });
      }
      if (s.length) break;
    }
    const pu = ser('pump');
    for (let i = 1; i < pu.length; i++) {
      const [t, st] = pu[i];
      if (fresh(t)) push({ t, cat: 'device', icon: st === 'on' ? 'mdi:pump' : 'mdi:pump-off', label: st === 'on' ? 'Pump on' : 'Pump off' });
    }
    const pw = ser('power');
    for (let i = 1; i < pw.length; i++) {
      const [t, st] = pw[i];
      if (fresh(t)) push({ t, cat: 'device', icon: 'mdi:power', label: st === 'on' ? 'Switched on' : 'Switched off' });
    }
    const fl = ser('flow');
    const flSo = this._hass.states[m.flow];
    for (let i = 1; i < fl.length; i++) {
      const [t, st] = fl[i];
      if (fresh(t)) push({ t, cat: 'device', icon: 'mdi:fountain', label: `Flow: ${flSo ? this._fmt(flSo, st) : st}` });
    }
    const dsr = ser('device_status');
    for (let i = 1; i < dsr.length; i++) {
      const [t, st] = dsr[i];
      const prev = dsr[i - 1][1];
      if (!fresh(t)) continue;
      if (st === 'offline') push({ t, cat: 'device', icon: 'mdi:cloud-off-outline', tone: 'warn', label: 'Offline' });
      else if (prev === 'offline') push({ t, cat: 'device', icon: 'mdi:wifi', tone: 'ok', label: 'Back online' });
      else if (st === 'online_battery') push({ t, cat: 'device', icon: 'mdi:alert-outline', tone: 'warn', label: 'On battery' });
      else if (prev === 'online_battery') push({ t, cat: 'device', icon: 'mdi:power', label: 'Mains power back' });
    }
    return ev.sort((a, b) => b.t - a.t);
  }

  /* --------------------------------------------------------------- actions */

  _call(domain, service, data, okMsg) {
    this._haptic('light');
    return Promise.resolve()
      .then(() => this._hass.callService(domain, service, data))
      .then(() => {
        this._haptic('success');
        if (okMsg) this._toast(okMsg);
        return true;
      })
      .catch((err) => {
        this._haptic('failure');
        this._toast(`Failed: ${err?.message || err}`, true);
        return false;
      });
  }

  /** The mode to return to when flow is switched back on. */
  _flowOnMode(fc) {
    const opts = fc.so.attributes?.options || [];
    const ok = (o) => o && opts.includes(o) && !OFF_FLOW.test(o);
    if (ok(this._config.flow_mode)) return this._config.flow_mode;
    if (ok(this._lastFlow)) return this._lastFlow;
    const hs = this._hist?.series[fc.so.entity_id] || [];
    for (let i = hs.length - 1; i >= 0; i--) if (ok(hs[i][1])) return hs[i][1];
    return opts.find((o) => !OFF_FLOW.test(o));
  }

  async _onClick(e) {
    const btn = e.target.closest?.('[data-act]');
    if (!btn || btn.disabled) return;
    const eid = btn.dataset.entity;
    switch (btn.dataset.act) {
      case 'tab':
        this._tab = btn.dataset.tab;
        this._histAll = false;
        this._renderTabs();
        this._render('tab');
        this._syncCam();
        break;
      case 'more':
        if (eid) this.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId: eid }, bubbles: true, composed: true }));
        break;
      case 'drain':
        if (await this._confirm('Drain the fountain? The water in the tray is pumped into the waste water drawer, and the tray stays empty until it is refilled.', 'Drain'))
          this._call('button', 'press', { entity_id: this._eid('drain') }, 'Drain started');
        break;
      case 'refill':
        if (await this._confirm('Refill the fountain? Fresh water is pumped from the clean water tank into the tray.', 'Refill'))
          this._call('button', 'press', { entity_id: this._eid('refill') }, 'Refill started');
        break;
      case 'reset-filter':
        if (await this._confirm('Reset the filter life? Do this after fitting a new filter: the remaining days start over.', 'Reset filter'))
          this._call('button', 'press', { entity_id: this._eid('reset_filter') }, 'Filter reset');
        break;
      case 'flow': {
        const fc = this._flowCtl();
        if (!fc) break;
        if (fc.kind === 'switch') {
          this._call('switch', fc.on ? 'turn_off' : 'turn_on', { entity_id: fc.so.entity_id });
        } else if (fc.on) {
          this._lastFlow = fc.so.state;
          this._call('select', 'select_option', { entity_id: fc.so.entity_id, option: fc.offOpt });
        } else {
          const mode = this._flowOnMode(fc);
          if (mode) this._call('select', 'select_option', { entity_id: fc.so.entity_id, option: mode });
        }
        break;
      }
      case 'toggle': {
        const on = this._hass.states[eid]?.state === 'on';
        this._call(eid.split('.')[0], on ? 'turn_off' : 'turn_on', { entity_id: eid });
        break;
      }
      case 'hfilter':
        this._histFilter = btn.dataset.f;
        this._histAll = false;
        this._render('tab');
        break;
      case 'hist-all':
        this._histAll = !this._histAll;
        this._render('tab');
        break;
      default:
        break;
    }
  }

  _onChange(e) {
    const t = e.target;
    if (t.tagName === 'SELECT' && t.dataset.entity) {
      this._call('select', 'select_option', { entity_id: t.dataset.entity, option: t.value });
    } else if (t.dataset.act === 'num' && t.dataset.entity) {
      const so = this._hass.states[t.dataset.entity];
      let v = Number(t.value);
      if (t.value === '' || !Number.isFinite(v)) {
        t.value = isOk(so) ? Number(so.state) : '';
        return;
      }
      const a = so?.attributes || {};
      if (a.min != null) v = Math.max(Number(a.min), v);
      if (a.max != null) v = Math.min(Number(a.max), v);
      const step = Number(a.step) > 0 ? Number(a.step) : 1;
      const base = a.min != null ? Number(a.min) : 0;
      v = Math.round((v - base) / step) * step + base;
      v = Number(v.toFixed(6));
      t.value = v;
      if (isOk(so) && Number(so.state) === v) return;
      this._call('number', 'set_value', { entity_id: t.dataset.entity, value: v });
    }
  }

  _haptic(kind) {
    this.dispatchEvent(new CustomEvent('haptic', { detail: kind, bubbles: true, composed: true }));
  }

  _toast(msg, bad) {
    const t = this.shadowRoot.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.className = `toast show ${bad ? 'bad' : ''}`;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => (t.className = 'toast'), bad ? 4000 : 2200);
  }

  _dialog(bodyHtml, buttons) {
    const bg = this.shadowRoot.getElementById('dlg');
    this.shadowRoot.getElementById('dlg-body').innerHTML = bodyHtml;
    const box = this.shadowRoot.getElementById('dlg-btns');
    box.innerHTML = buttons.map(([v, l, cls]) => `<button class="${cls || ''}" data-v="${v}">${esc(l)}</button>`).join('');
    bg.hidden = false;
    return new Promise((resolve) => {
      const done = (v) => {
        bg.hidden = true;
        bg.onclick = null;
        resolve(v);
      };
      bg.onclick = (ev) => {
        ev.stopPropagation();
        if (ev.target === bg) return done(false);
        const b = ev.target.closest?.('[data-v]');
        if (b) done(b.dataset.v === '1');
      };
      box.querySelector('[data-v="0"]')?.focus();
    });
  }

  _confirm(text, ok = 'Confirm') {
    return this._dialog(`<div id="dlg-text">${esc(text)}</div>`, [
      ['0', 'Cancel', 'flat'],
      ['1', ok, 'primary'],
    ]);
  }
}

/* ----------------------------------------------------------------- styles */

const STYLE = `
:host { display:block; container-type:inline-size; --opf-r: var(--ha-card-border-radius, 12px);
  --opf-accent: var(--primary-color, #03a9f4); --opf-fg: var(--primary-text-color, #212121);
  --opf-muted: var(--secondary-text-color, #727272); --opf-div: var(--divider-color, rgba(0,0,0,.12));
  --opf-bg: var(--card-background-color, var(--ha-card-background, #fff));
  --opf-soft: color-mix(in srgb, var(--opf-fg) 6%, transparent);
  --opf-ok: var(--success-color, #43a047); --opf-warn: var(--warning-color, #ffa600); --opf-bad: var(--error-color, #db4437);
  --opf-ready: #2196f3; --opf-busy: #f4b400; --opf-orange: #fb8c00; --opf-off: #9e9e9e; }
ha-card { overflow:hidden; position:relative; padding-bottom:4px; color:var(--opf-fg); }
* { box-sizing:border-box; }
button { font:inherit; color:inherit; cursor:pointer; -webkit-tap-highlight-color:transparent; }
button:disabled { opacity:.4; cursor:default; }
button:focus-visible, select:focus-visible, input:focus-visible { outline:2px solid var(--opf-accent); outline-offset:2px; }
ha-icon { --mdc-icon-size:18px; display:inline-flex; flex:none; width:var(--mdc-icon-size); height:var(--mdc-icon-size); }
code { font-size:12px; }
.muted { color:var(--opf-muted); } .small { font-size:12px; } .center { text-align:center; padding:10px 8px; }
.err { color:var(--opf-bad); padding:12px; }

.hdr { padding:12px 16px 6px; }
.hdr-row { display:flex; align-items:center; gap:12px; }
.pic { flex:none; width:70px; height:80px; position:relative; }
.pic img.photo { width:100%; height:100%; object-fit:contain; display:block; }
.pic .badge { position:absolute; right:0; bottom:2px; width:12px; height:12px; border-radius:50%; background:var(--tone, var(--opf-off)); border:2px solid var(--opf-bg); }
.pic .badge.pulse { animation:opf-pulse 1.6s ease-in-out infinite; }
.hdr-text { flex:1; min-width:0; display:flex; flex-direction:column; align-items:flex-start; gap:4px; }
.name { font-size:16px; font-weight:500; line-height:1.2; max-width:100%; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.meta { font-size:12px; color:var(--opf-muted); line-height:1.35; }
.chip { display:inline-flex; align-items:center; gap:6px; min-height:24px; padding:0 10px 0 8px; border-radius:999px; border:none; font-size:12px; font-weight:500;
  background:color-mix(in srgb, var(--tone) 16%, transparent); color:color-mix(in srgb, var(--tone) 75%, var(--opf-fg)); --tone:var(--opf-off); }
.chip:disabled { opacity:1; }
.chip .led { width:8px; height:8px; border-radius:50%; background:var(--tone); }
.ready { --tone:var(--opf-ready); } .busy { --tone:var(--opf-busy); } .warn { --tone:var(--opf-orange); } .bad { --tone:var(--opf-bad); } .off { --tone:var(--opf-off); } .ok { --tone:var(--opf-ok); }

svg.ft { width:100%; height:100%; display:block; --tone:var(--opf-off); }
svg.ft.ready { --tone:var(--opf-ready); } svg.ft.busy { --tone:var(--opf-busy); } svg.ft.warn { --tone:var(--opf-orange); } svg.ft.bad { --tone:var(--opf-bad); }
svg.ft .body { fill:color-mix(in srgb, var(--opf-fg) 7%, var(--opf-bg)); stroke:color-mix(in srgb, var(--opf-fg) 30%, transparent); stroke-width:1.2; }
svg.ft .lid { fill:color-mix(in srgb, var(--opf-fg) 13%, var(--opf-bg)); stroke:color-mix(in srgb, var(--opf-fg) 25%, transparent); stroke-width:1; }
svg.ft .cam { fill:color-mix(in srgb, var(--opf-fg) 70%, var(--opf-bg)); }
svg.ft .lens { fill:color-mix(in srgb, var(--opf-bg) 70%, var(--tone)); }
svg.ft .spout { fill:color-mix(in srgb, var(--opf-fg) 22%, var(--opf-bg)); }
svg.ft .gauge { fill:color-mix(in srgb, var(--opf-fg) 14%, var(--opf-bg)); }
svg.ft .level { fill:var(--tone); opacity:.85; }
svg.ft .tray { fill:color-mix(in srgb, var(--opf-fg) 11%, var(--opf-bg)); stroke:color-mix(in srgb, var(--opf-fg) 35%, transparent); stroke-width:1.2; }
svg.ft .water { fill:var(--tone); }
svg.ft .base { fill:color-mix(in srgb, var(--opf-fg) 15%, var(--opf-bg)); }
svg.ft.pulse .water, svg.ft.pulse .level { animation:opf-pulse 1.6s ease-in-out infinite; }
@keyframes opf-pulse { 50% { opacity:.35; } }
@media (prefers-reduced-motion: reduce) { svg.ft.pulse .water, svg.ft.pulse .level, .pic .badge.pulse { animation:none; } }

.tabs { display:flex; gap:4px; overflow-x:auto; padding:4px 12px 8px; scrollbar-width:none; border-bottom:1px solid var(--opf-div); }
.tabs::-webkit-scrollbar { display:none; }
.tab { flex:1 0 auto; min-width:56px; display:flex; flex-direction:column; align-items:center; gap:2px; background:none; border:none; border-radius:10px; padding:6px 8px; font-size:12px; color:var(--opf-muted); }
.tab ha-icon { --mdc-icon-size:20px; }
.tab.on { color:var(--opf-accent); background:color-mix(in srgb, var(--opf-accent) 12%, transparent); font-weight:500; }

section { padding:10px 16px 6px; }

.bars { display:flex; flex-direction:column; gap:6px; }
.lvl { display:flex; align-items:center; gap:8px; width:100%; border:none; background:none; padding:2px 0; min-height:28px; font-size:13px; text-align:left; }
.lvl ha-icon { color:var(--opf-muted); }
.ll { width:76px; flex:none; }
.bar { flex:1; height:8px; border-radius:999px; background:var(--opf-soft); overflow:hidden; }
.bar i { display:block; height:100%; border-radius:inherit; background:var(--opf-accent); }
.lvl.warn .bar i { background:var(--opf-orange); } .lvl.bad .bar i { background:var(--opf-bad); }
.lvl b { width:40px; text-align:right; font-weight:500; font-variant-numeric:tabular-nums; }
.lvl b.wide { width:auto; min-width:40px; white-space:nowrap; }
.lvl .fill { flex:1; }
.stv { display:inline-flex; align-items:center; gap:6px; font-weight:500; white-space:nowrap; }
.stv .led { width:8px; height:8px; border-radius:50%; background:var(--tone, var(--opf-off)); }
.lvl.st.warn .stv, .lvl.st.bad .stv { color:color-mix(in srgb, var(--tone) 80%, var(--opf-fg)); }
.lvl-wrap { display:flex; align-items:center; gap:4px; }
.lvl-wrap .lvl { flex:1; min-width:0; }
.ibtn { flex:none; display:grid; place-items:center; width:32px; height:32px; margin-right:-6px; border-radius:50%; border:none; background:none; color:var(--opf-muted); }
.ibtn:hover { background:var(--opf-soft); color:var(--opf-accent); }

.btns { display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; margin:12px 0 8px; }
.btns.n2 { grid-template-columns:repeat(2, 1fr); } .btns.n1 { grid-template-columns:1fr; }
.btn { display:flex; align-items:center; justify-content:center; gap:6px; min-height:36px; border-radius:999px; border:1px solid var(--opf-div); background:none; font-size:13px; font-weight:500; padding:0 8px; white-space:nowrap; }
.btn.primary { background:var(--opf-accent); border-color:var(--opf-accent); color:var(--text-primary-color, #fff); }
.btn.tgl .mini { width:26px; height:16px; border-radius:999px; background:color-mix(in srgb, var(--opf-fg) 25%, transparent); position:relative; flex:none; transition:background .15s; }
.btn.tgl .mini span { position:absolute; top:2px; left:2px; width:12px; height:12px; border-radius:50%; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.3); transition:left .15s; }
.btn.tgl.on .mini { background:var(--opf-accent); } .btn.tgl.on .mini span { left:12px; }
.btn.tgl.on ha-icon { color:var(--opf-accent); }

.lines { display:flex; flex-direction:column; }
.line { display:flex; align-items:center; gap:8px; width:100%; min-height:32px; border:none; border-top:1px solid color-mix(in srgb, var(--opf-div) 60%, transparent); background:none; padding:4px 0; font-size:13px; text-align:left; }
.line > span { flex:1; min-width:0; }
.line ha-icon { color:var(--opf-muted); }
.line b { font-weight:500; text-align:right; }
.line b.today { display:flex; flex-wrap:wrap; justify-content:flex-end; align-items:center; gap:4px 6px; }
.pchips { display:inline-flex; flex-wrap:wrap; gap:4px; justify-content:flex-end; }
.pchip { font-weight:400; font-size:12px; padding:1px 8px; border-radius:999px; background:color-mix(in srgb, var(--opf-accent) 12%, transparent); white-space:nowrap; }
.pchip b { font-weight:600; }
.line.warn b, .line.bad b, .line.warn ha-icon, .line.bad ha-icon { color:var(--tone); }
.line.warn span, .line.bad span { color:color-mix(in srgb, var(--tone) 70%, var(--opf-fg)); }

.cam { margin:10px 16px 0; border-radius:12px; overflow:hidden; background:color-mix(in srgb, var(--opf-fg) 8%, var(--opf-bg)); aspect-ratio:16/9; }
.cam.na { display:grid; place-items:center; }
.cam[hidden] { display:none; }
.cam > * { display:block; width:100%; height:100%; --ha-card-border-radius:0; }
.snap { display:block; width:100%; height:100%; border:none; padding:0; background:none; }
.snap img { width:100%; height:100%; object-fit:contain; display:block; }
.shots { display:grid; grid-template-columns:repeat(auto-fill, minmax(140px, 1fr)); gap:8px; margin-top:8px; }
.shot { display:flex; flex-direction:column; border:none; padding:0; background:var(--opf-soft); border-radius:10px; overflow:hidden; text-align:left; }
.shot img, .shot .noimg { width:100%; aspect-ratio:16/9; object-fit:cover; display:grid; place-items:center; color:var(--opf-muted); }
.cap { display:flex; justify-content:space-between; gap:6px; padding:4px 8px 6px; font-size:12px; }
.cap time { color:var(--opf-muted); white-space:nowrap; }

.pills { display:flex; background:var(--opf-soft); border-radius:999px; padding:2px; gap:2px; margin-bottom:6px; }
.mbtn { flex:1 1 auto; min-width:0; min-height:32px; padding:0 8px; border:none; border-radius:999px; background:none; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.mbtn.on { background:var(--opf-bg); color:var(--opf-accent); font-weight:500; box-shadow:0 1px 3px rgba(0,0,0,.18); }
.ev { display:flex; align-items:center; gap:10px; min-height:34px; padding:4px 0; border-bottom:1px solid color-mix(in srgb, var(--opf-div) 60%, transparent); font-size:13px; }
.ev ha-icon { color:var(--opf-muted); }
.ev.ok ha-icon { color:var(--opf-ok); } .ev.warn ha-icon, .ev.bad ha-icon { color:var(--tone); }
.ev-main { flex:1; min-width:0; }
.ev time { color:var(--opf-muted); font-size:12px; white-space:nowrap; }
.row-end { display:flex; justify-content:flex-end; }
.link { background:none; border:none; color:var(--opf-accent); font-weight:500; padding:6px; font-size:13px; }

.gh { font-size:12px; font-weight:500; color:var(--opf-muted); text-transform:uppercase; letter-spacing:.04em; margin:10px 0 2px; }
.gh:first-child { margin-top:0; }
.ctl { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:40px; padding:4px 0; border-bottom:1px solid color-mix(in srgb, var(--opf-div) 60%, transparent); }
.cl { font-size:14px; flex:1 1 auto; min-width:0; }
.val { color:var(--opf-muted); font-size:13px; text-align:right; overflow-wrap:anywhere; max-width:65%; }
.val.linkish { background:none; border:none; padding:0; }
select, input[type=number] { font:inherit; font-size:13px; color:var(--opf-fg); background:var(--opf-soft); border:1px solid var(--opf-div); border-radius:8px; padding:4px 8px; min-height:32px; max-width:55%; }
select option { background:var(--opf-bg); color:var(--opf-fg); }
.numw { display:inline-flex; align-items:center; gap:6px; flex:none; }
.numw input { width:64px; max-width:none; text-align:right; }
.unit { color:var(--opf-muted); font-size:13px; min-width:22px; }
.toggle { width:40px; height:24px; border-radius:999px; border:none; background:color-mix(in srgb, var(--opf-fg) 25%, transparent); position:relative; flex:none; padding:0; transition:background .15s; }
.toggle span { position:absolute; top:3px; left:3px; width:18px; height:18px; border-radius:50%; background:#fff; box-shadow:0 1px 2px rgba(0,0,0,.3); transition:left .15s; }
.toggle.on { background:var(--opf-accent); } .toggle.on span { left:19px; }
@container (min-width: 640px) { .settings { columns:2 280px; column-gap:24px; } .settings .ctl, .settings .gh { break-inside:avoid; } }

.toast { position:fixed; left:50%; bottom:24px; transform:translate(-50%, 20px); opacity:0; pointer-events:none; background:var(--opf-fg); color:var(--opf-bg); padding:8px 14px; border-radius:999px; font-size:13px; transition:opacity .2s, transform .2s; max-width:90%; z-index:5; text-align:center; }
.toast.show { opacity:.94; transform:translate(-50%, 0); }
.toast.bad { background:var(--opf-bad); color:#fff; }
.dlg-bg { position:fixed; inset:0; background:rgba(0,0,0,.45); display:flex; align-items:center; justify-content:center; z-index:6; padding:16px; }
.dlg-bg[hidden] { display:none; }
.dlg { background:var(--opf-bg); color:var(--opf-fg); border-radius:16px; padding:18px; max-width:380px; width:100%; box-shadow:0 8px 24px rgba(0,0,0,.3); font-size:14px; line-height:1.45; }
.dlg-btns { display:flex; justify-content:flex-end; gap:8px; margin-top:16px; }
.dlg-btns button { border-radius:999px; padding:0 16px; min-height:36px; border:none; font-weight:500; }
.dlg-btns .flat { background:none; color:var(--opf-accent); }
.dlg-btns .primary { background:var(--opf-accent); color:var(--text-primary-color, #fff); }
`;

if (!customElements.get(TAG)) {
  customElements.define(TAG, OpenPetkitFountainCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === TAG)) {
  window.customCards.push({
    type: TAG,
    name: 'Open PetKit Fountain Card',
    description: 'Compact card for PetKit water fountains (Eversweet Ultra AI) on the petkit integration: status, tanks, filter, drain/refill, history, settings.',
    preview: false,
    documentationURL: 'https://github.com/kanstantsin-chernik/petkit-fountain-card',
  });
}

console.info(`%c OPEN-PETKIT-FOUNTAIN-CARD %c v${VERSION} `, 'background:#2196f3;color:#fff;border-radius:3px 0 0 3px', 'background:#444;color:#fff;border-radius:0 3px 3px 0');

export { VERSION };
