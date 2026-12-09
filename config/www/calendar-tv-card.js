/*
 * calendar-tv-card — full-screen morning dashboard for the TV.
 * Clock + current weather + hourly rain/snow strip (met.no / YR) + 5-day agenda.
 *
 * Config:
 *   type: custom:calendar-tv-card
 *   weather: weather.turbinveien
 *   location: Turbinveien
 *   hours: 12
 *   days: 5
 *   latitude: 59.9227        # for sunrise/sunset
 *   longitude: 10.7517
 *   training: calendar.training   # shown as its own 7-day strip
 *   calendars:
 *     - entity: calendar.google
 *       name: Thijs
 *       color: "#5B9DFF"
 */

const CONDITION = {
  "clear-night": { icon: "mdi:weather-night", label: "Clear" },
  cloudy: { icon: "mdi:weather-cloudy", label: "Cloudy" },
  exceptional: { icon: "mdi:alert-circle-outline", label: "Exceptional" },
  fog: { icon: "mdi:weather-fog", label: "Fog" },
  hail: { icon: "mdi:weather-hail", label: "Hail" },
  lightning: { icon: "mdi:weather-lightning", label: "Thunder" },
  "lightning-rainy": { icon: "mdi:weather-lightning-rainy", label: "Thunderstorms" },
  partlycloudy: { icon: "mdi:weather-partly-cloudy", label: "Partly cloudy" },
  pouring: { icon: "mdi:weather-pouring", label: "Heavy rain" },
  rainy: { icon: "mdi:weather-rainy", label: "Rain" },
  snowy: { icon: "mdi:weather-snowy", label: "Snow" },
  "snowy-rainy": { icon: "mdi:weather-snowy-rainy", label: "Sleet" },
  sunny: { icon: "mdi:weather-sunny", label: "Sunny" },
  windy: { icon: "mdi:weather-windy", label: "Windy" },
  "windy-variant": { icon: "mdi:weather-windy-variant", label: "Windy" },
};
const SNOW = new Set(["snowy", "snowy-rainy", "hail"]);
const NIGHT_ICON = { sunny: "mdi:weather-night", partlycloudy: "mdi:weather-night-partly-cloudy" };

const pad = (n) => String(n).padStart(2, "0");
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Sunrise/sunset (NOAA-style sunrise equation). Returns {rise, set} as Date or null (polar day/night).
function sunTimes(day, lat, lon) {
  const rad = Math.PI / 180;
  const noon = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), 12);
  const n = Math.round(noon / 864e5 + 2440587.5 - 2451545 + 0.0008);
  const Js = n - lon / 360;
  const M = (357.5291 + 0.98560028 * Js) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const L = (M + C + 180 + 102.9372) % 360;
  const Jt = 2451545 + Js + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * L * rad);
  const dec = Math.asin(Math.sin(L * rad) * Math.sin(23.4397 * rad));
  const cosW = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec));
  if (cosW < -1 || cosW > 1) return null;
  const w = Math.acos(cosW) / rad;
  const toDate = (J) => new Date((J - 2440587.5) * 864e5);
  return { rise: toDate(Jt - w / 360), set: toDate(Jt + w / 360) };
}

// intervals.icu titles look like "VirtualBike: 1h5m Sweet spot 3x10" or "WeightTraining: Gym A".
const SPORT = [
  [/weight|strength|gym/i, "mdi:dumbbell", "Strength"],
  [/virtual.*(bike|ride)/i, "mdi:bike-fast", "Indoor ride"],
  [/bike|ride|cycl/i, "mdi:bike", "Ride"],
  [/run/i, "mdi:run", "Run"],
  [/swim/i, "mdi:swim", "Swim"],
  [/walk|hike/i, "mdi:hiking", "Walk"],
  [/yoga|mobility|stretch/i, "mdi:yoga", "Mobility"],
  [/ski/i, "mdi:ski-cross-country", "Ski"],
  [/row/i, "mdi:rowing", "Row"],
];
// Expected intensity, 1 (easy) .. 5 (max). Uses workout type keywords, gym RPE, or training load per hour.
const LEVELS = [
  null,
  { name: "Recovery", color: "#60A5FA" },
  { name: "Endurance", color: "#4ADE80" },
  { name: "Tempo", color: "#FACC15" },
  { name: "Threshold", color: "#FB923C" },
  { name: "Max", color: "#F87171" },
];
function intensity(title, desc, minutes) {
  const t = `${title}`.toLowerCase();
  const d = `${desc || ""}`;
  const rpe = /RPE\s*(\d+(?:\.\d)?)/i.exec(d);
  const load = /(\d+)\s*training load/i.exec(d);
  if (/weight|strength|gym/.test(t)) {
    if (rpe) {
      const r = +rpe[1];
      return { level: r >= 9 ? 5 : r >= 8 ? 4 : r >= 6 ? 3 : 2, label: `RPE ${rpe[1]}` };
    }
    return { level: 3, label: "Strength" };
  }
  const kw = [
    [/ramp|ftp test|\btest\b/, 5, "Max test"],
    [/vo2|anaerob|sprint|max/, 5, "VO2 max"],
    [/threshold|over.?under|\bz4\b/, 4, "Threshold"],
    [/sweet ?spot/, 4, "Sweet spot"],
    [/tempo|\bz3\b/, 3, "Tempo"],
    [/endurance|\bz2\b|easy|long/, 2, "Endurance"],
    [/recovery|\bz1\b|spin/, 1, "Recovery"],
  ].find(([re]) => re.test(t));
  if (kw) return { level: kw[1], label: kw[2] };
  if (load && minutes) {
    const IF = Math.sqrt(+load[1] / ((minutes / 60) * 100));
    const level = IF < 0.6 ? 1 : IF < 0.75 ? 2 : IF < 0.83 ? 3 : IF < 0.92 ? 4 : 5;
    return { level, label: LEVELS[level].name };
  }
  return { level: 2, label: "Workout" };
}

function notesHtml(desc) {
  const lines = `${desc || ""}`.replace(/\\n/g, "\n").split(/\n/);
  let html = "";
  let list = false;
  const close = () => {
    if (list) html += "</ul>";
    list = false;
  };
  lines.forEach((raw, i) => {
    const l = raw.trim();
    if (!l) return close();
    if (/^(-|•|\d+\.)\s+/.test(l)) {
      if (!list) html += "<ul>";
      list = true;
      html += `<li>${esc(l.replace(/^(-|•)\s+/, ""))}</li>`;
      return;
    }
    close();
    const next = (lines[i + 1] || "").trim();
    if (l.length < 48 && !/[.:;!?]$/.test(l) && /^(-|•)\s+/.test(next)) html += `<h4>${esc(l)}</h4>`;
    else if (/^\d+\s*training load$/i.test(l)) html += `<p class="muted">${esc(l)}</p>`;
    else html += `<p>${esc(l)}</p>`;
  });
  close();
  return html || `<p class="muted">No notes for this workout.</p>`;
}

function parseWorkout(title) {
  const m = /^([A-Za-z]+):\s*(.*)$/.exec(title || "");
  const type = m ? m[1] : "";
  let rest = m ? m[2] : title || "";
  const dm = /^((?:\d+h)?(?:\d+m)?)\s+(.*)$/.exec(rest);
  let dur = "";
  if (dm && dm[1]) {
    dur = dm[1].replace(/h(?=\d)/, "h ");
    rest = dm[2];
  }
  const s = SPORT.find(([re]) => re.test(type || rest)) || [null, "mdi:heart-pulse", type || "Workout"];
  let minutes = 0;
  if (dur) {
    const h = /(\d+)h/.exec(dur);
    const m = /(\d+)m/.exec(dur);
    minutes = (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0);
  }
  return { icon: s[1], sport: s[2], name: rest || s[2], dur, minutes };
}

function parseWhen(w) {
  if (w.dateTime) return { date: new Date(w.dateTime), allDay: false };
  const [y, m, d] = w.date.split("-").map(Number);
  return { date: new Date(y, m - 1, d), allDay: true };
}

class CalendarTvCard extends HTMLElement {
  setConfig(config) {
    if (!config.weather && !config.calendars) throw new Error("Set weather and/or calendars");
    this._config = { hours: 12, days: 5, location: "", calendars: [], ...config };
    this._events = [];
    this._forecast = [];
    this._built = false;
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (!this._built) this._build();
    if (first) this._start();
    this._renderWeatherNow();
  }

  getCardSize() {
    return 12;
  }

  connectedCallback() {
    if (this._hass && !this._timers) this._start();
  }

  disconnectedCallback() {
    (this._timers || []).forEach(clearInterval);
    this._timers = null;
    if (this._unsub) this._unsub.then((u) => u && u()).catch(() => {});
    this._unsub = null;
  }

  _start() {
    if (this._timers) return;
    this._tick();
    this._loadEvents();
    this._subscribeForecast();
    this._timers = [
      setInterval(() => this._tick(), 1000),
      setInterval(() => this._loadEvents(), 10 * 60 * 1000),
    ];
  }

  _build() {
    this._built = true;
    const root = this.shadowRoot || this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>${STYLE}</style>
      <canvas class="neon" aria-hidden="true"></canvas>
      <div class="tv">
        <section class="left">
          <div class="clock"><span class="time"></span></div>
          <div class="date"></div>
          <div class="sun">
            <span><ha-icon icon="mdi:weather-sunset-up"></ha-icon><b class="sunrise"></b></span>
            <span><ha-icon icon="mdi:weather-sunset-down"></ha-icon><b class="sunset"></b></span>
            <span class="daylen"></span>
          </div>
          <div class="now">
            <ha-icon class="now-icon"></ha-icon>
            <div class="now-text">
              <div class="now-temp"></div>
              <div class="now-cond"></div>
              <div class="now-meta"></div>
            </div>
          </div>
          <div class="precip-summary"></div>
          <div class="hours"></div>
        </section>
        <section class="right">
          <div class="agenda-head">
            <span>Agenda</span>
            <span class="legend"></span>
          </div>
          <div class="agenda"></div>
          <div class="training-wrap">
            <div class="training-head"><span>Training</span><span class="training-sum"></span></div>
            <div class="training"></div>
          </div>
        </section>
      </div>
      <div class="modal" hidden>
        <div class="sheet" role="dialog">
          <button class="close" aria-label="Close">×</button>
          <div class="sheet-body"></div>
        </div>
      </div>`;
    this.$ = (sel) => root.querySelector(sel);
    if (this._config.backdrop !== false) startBackdrop(this.$(".neon"), this.$(".tv"));
    const modal = this.$(".modal");
    modal.addEventListener("click", (ev) => {
      if (ev.target === modal || ev.target.closest(".close")) modal.hidden = true;
    });
    root.addEventListener("keydown", (ev) => ev.key === "Escape" && (modal.hidden = true));
    this.$(".training").addEventListener("click", (ev) => {
      const el = ev.target.closest(".wo[data-i]");
      if (el) this._openWorkout(+el.dataset.i);
    });
    this.$(".legend").innerHTML = this._config.calendars
      .map((c) => `<span class="chip"><i style="background:${esc(c.color)}"></i>${esc(c.name || c.entity)}</span>`)
      .join("");
  }

  _tick() {
    const now = new Date();
    const t = hhmm(now);
    if (this._lastTime !== t) {
      this._lastTime = t;
      this.$(".time").textContent = t;
      this.$(".date").textContent = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
      const k = dayKey(now);
      if (this._lastDay !== k) {
        this._lastDay = k;
        this._loadEvents();
      }
      this._renderSun(now);
      this._renderAgenda();
      this._renderTraining();
      this._renderHours();
    }
  }

  _renderSun(now) {
    const lat = this._config.latitude ?? this._hass.config?.latitude;
    const lon = this._config.longitude ?? this._hass.config?.longitude;
    const el = this.$(".sun");
    if (lat == null || lon == null) return (el.style.display = "none");
    const t = sunTimes(now, lat, lon);
    if (!t) return (el.style.display = "none");
    el.style.display = "";
    this.$(".sunrise").textContent = hhmm(t.rise);
    this.$(".sunset").textContent = hhmm(t.set);
    const mins = Math.round((t.set - t.rise) / 6e4);
    this.$(".daylen").textContent = `${Math.floor(mins / 60)}h ${pad(mins % 60)}m daylight`;
  }

  /* ---------- weather ---------- */

  _subscribeForecast() {
    const id = this._config.weather;
    if (!id || !this._hass.connection) return;
    this._unsub = this._hass.connection
      .subscribeMessage(
        (msg) => {
          this._forecast = msg.forecast || [];
          this._renderHours();
        },
        { type: "weather/subscribe_forecast", forecast_type: "hourly", entity_id: id }
      )
      .catch((e) => console.error("calendar-tv-card forecast", e));
  }

  _isNight(date) {
    const sun = this._hass.states["sun.sun"];
    if (!sun) {
      const h = date.getHours();
      return h < 8 || h >= 16;
    }
    const rise = new Date(sun.attributes.next_rising);
    const set = new Date(sun.attributes.next_setting);
    // Shift to the same day as `date` for a rough day/night test.
    const at = (ref) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), ref.getHours(), ref.getMinutes());
    return date < at(rise) || date >= at(set);
  }

  _icon(cond, date) {
    if (date && this._isNight(date) && NIGHT_ICON[cond]) return NIGHT_ICON[cond];
    return (CONDITION[cond] || CONDITION.cloudy).icon;
  }

  _renderWeatherNow() {
    const st = this._hass.states[this._config.weather];
    if (!st) return;
    const a = st.attributes;
    const unit = a.temperature_unit || "°C";
    const key = `${st.state}|${a.temperature}|${a.wind_speed}|${a.humidity}`;
    if (key === this._lastNow) return;
    this._lastNow = key;
    this.$(".now-icon").setAttribute("icon", this._icon(st.state, new Date()));
    this.$(".now-temp").textContent = `${Math.round(a.temperature)}${unit.replace("C", "")}`;
    this.$(".now-cond").textContent = `${(CONDITION[st.state] || { label: st.state }).label}${
      this._config.location ? " · " + this._config.location : ""
    }`;
    const wind = a.wind_speed != null ? `${Math.round((a.wind_speed / 3.6) * 10) / 10} m/s wind` : "";
    const hum = a.humidity != null ? `${Math.round(a.humidity)}% humidity` : "";
    this.$(".now-meta").textContent = [wind, hum].filter(Boolean).join("  ·  ");
  }

  _renderHours() {
    if (!this.$) return;
    const now = new Date();
    const startHour = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours());
    const items = this._forecast
      .filter((f) => new Date(f.datetime) >= startHour)
      .slice(0, this._config.hours);
    if (!items.length) {
      this.$(".hours").innerHTML = "";
      this.$(".precip-summary").textContent = "";
      return;
    }
    const maxP = Math.max(2, ...items.map((f) => f.precipitation || 0));
    this.$(".hours").innerHTML = items
      .map((f) => {
        const d = new Date(f.datetime);
        const p = f.precipitation || 0;
        const snow = SNOW.has(f.condition);
        const h = p > 0 ? Math.max(6, Math.round((p / maxP) * 100)) : 0;
        return `
          <div class="hour">
            <div class="h-time">${pad(d.getHours())}</div>
            <ha-icon icon="${this._icon(f.condition, d)}"></ha-icon>
            <div class="h-temp">${Math.round(f.temperature)}°</div>
            <div class="bar-wrap"><div class="bar ${snow ? "snow" : "rain"}" style="height:${h}%"></div></div>
            <div class="h-mm ${p > 0 ? "" : "dry"}">${p > 0 ? (p < 10 ? p.toFixed(1) : Math.round(p)) : "–"}</div>
          </div>`;
      })
      .join("");

    // Plain-language summary for the coming hours.
    const wet = items.filter((f) => (f.precipitation || 0) >= 0.1);
    let text;
    if (!wet.length) text = `Dry for the next ${items.length} hours`;
    else {
      const first = new Date(wet[0].datetime);
      const total = wet.reduce((s, f) => s + f.precipitation, 0);
      const kind = wet.some((f) => SNOW.has(f.condition))
        ? wet.every((f) => SNOW.has(f.condition)) ? "Snow" : "Rain and snow"
        : "Rain";
      const when = first <= startHour ? "now" : `from ${pad(first.getHours())}:00`;
      text = `${kind} ${when} · ${total.toFixed(1)} mm next ${items.length} h`;
    }
    this.$(".precip-summary").textContent = text;
  }

  /* ---------- calendar ---------- */

  async _loadEvents() {
    if (!this._hass) return;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    // the training strip shows 7 days even when the agenda shows fewer
    end.setDate(end.getDate() + Math.max(this._config.days, this._config.training ? 7 : 0));
    const q = `start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`;
    const cals = [...this._config.calendars];
    if (this._config.training) cals.push({ entity: this._config.training, _training: true });
    const results = await Promise.all(
      cals.map((c, i) =>
        this._hass
          .callApi("GET", `calendars/${c.entity}?${q}`)
          .then((evs) => evs.map((e) => ({ ...e, _cal: i })))
          .catch((e) => {
            console.error("calendar-tv-card", c.entity, e);
            return [];
          })
      )
    );
    this._events = results.flat().map((e) => {
      const s = parseWhen(e.start);
      const en = parseWhen(e.end);
      return { title: e.summary, description: e.description, location: e.location, start: s.date, end: en.date, allDay: s.allDay, cal: e._cal, training: !!cals[e._cal]._training };
    });
    this._renderAgenda();
    this._renderTraining();
  }

  _renderAgenda() {
    if (!this.$) return;
    const now = new Date();
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const days = [];
    for (let i = 0; i < this._config.days; i++) {
      const d0 = new Date(today);
      d0.setDate(d0.getDate() + i);
      const d1 = new Date(d0);
      d1.setDate(d1.getDate() + 1);
      const evs = this._events
        .filter((e) => !e.training)
        .filter((e) => e.start < d1 && e.end > d0 && !(i === 0 && !e.allDay && e.end <= now))
        .sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start) || a.title.localeCompare(b.title));
      days.push({ d0, d1, i, evs });
    }

    const label = (d0, i) =>
      i === 0 ? "Today" : i === 1 ? "Tomorrow" : d0.toLocaleDateString("en-GB", { weekday: "long" });

    this.$(".agenda").innerHTML = days
      .map(({ d0, d1, i, evs }) => {
        const rows = evs.length
          ? evs
              .map((e) => {
                const cal = this._config.calendars[e.cal] || {};
                const live = !e.allDay && e.start <= now && e.end > now;
                const time = e.allDay
                  ? "All day"
                  : `${e.start < d0 ? "…" : hhmm(e.start)}<span class="to">${e.end > d1 ? "…" : hhmm(e.end)}</span>`;
                return `
                  <div class="ev ${live ? "live" : ""}" style="--c:${esc(cal.color || "#8aa4ff")}">
                    <div class="ev-time ${e.allDay ? "allday" : ""}">${time}</div>
                    <div class="ev-body">
                      <div class="ev-title">${esc(e.title)}</div>
                      ${e.location ? `<div class="ev-loc">${esc(e.location.split("\n")[0])}</div>` : ""}
                    </div>
                    ${live ? `<div class="ev-now">Now</div>` : ""}
                  </div>`;
              })
              .join("")
          : `<div class="empty">Nothing planned</div>`;
        return `
          <div class="day ${i === 0 ? "today" : ""}">
            <div class="day-head">
              <span class="day-name">${label(d0, i)}</span>
              <span class="day-date">${d0.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
            </div>
            ${rows}
          </div>`;
      })
      .join("");
  }
}

CalendarTvCard.prototype._renderTraining = function () {
  if (!this.$) return;
  const wrap = this.$(".training-wrap");
  if (!this._config.training) return (wrap.style.display = "none");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // The coach's weekly note ("Coach: week of …") is in the same feed but isn't a session.
  const all = this._events.filter((e) => e.training && !/^(coach|note)\b/i.test(e.title || ""));
  this._workouts = [];
  let count = 0;
  this.$(".training").innerHTML = Array.from({ length: 7 }, (_, i) => {
    const d0 = new Date(today);
    d0.setDate(d0.getDate() + i);
    const d1 = new Date(d0);
    d1.setDate(d1.getDate() + 1);
    const ws = all
      .filter((e) => e.start < d1 && e.end > d0)
      .map((e) => {
        const w = { ...parseWorkout(e.title), ev: e, day: d0 };
        w.int = intensity(e.title, e.description, w.minutes);
        w.i = this._workouts.push(w) - 1;
        return w;
      });
    count += ws.length;
    const day = i === 0 ? "Today" : d0.toLocaleDateString("en-GB", { weekday: "short" });
    const body = ws.length
      ? ws
          .map(
            (w) => `
          <div class="wo" data-i="${w.i}" style="--ic:${LEVELS[w.int.level].color}">
            <ha-icon icon="${w.icon}"></ha-icon>
            <div class="wo-name">${esc(w.name)}</div>
            <div class="wo-meta">${w.dur ? `<b>${esc(w.dur)}</b>` : ""}<span>${esc(w.int.label)}</span></div>
            <div class="wo-level">${[1, 2, 3, 4, 5].map((n) => `<i class="${n <= w.int.level ? "on" : ""}"></i>`).join("")}</div>
          </div>`
          )
          .join("")
      : `<div class="rest">Rest</div>`;
    const top = ws.reduce((m, w) => Math.max(m, w.int.level), 0);
    const style = top ? `style="--ic:${LEVELS[top].color}"` : "";
    return `<div class="tday ${i === 0 ? "today" : ""} ${ws.length ? "" : "off"}" ${style}><div class="tday-name">${day}</div>${body}</div>`;
  }).join("");
  this.$(".training-sum").textContent = count ? `${count} session${count > 1 ? "s" : ""} in 7 days` : "";
};

CalendarTvCard.prototype._openWorkout = function (i) {
  const w = this._workouts && this._workouts[i];
  if (!w) return;
  const lv = LEVELS[w.int.level];
  const load = /(\d+)\s*training load/i.exec(w.ev.description || "");
  const date = w.day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  this.$(".sheet-body").innerHTML = `
    <div class="sheet-head" style="--ic:${lv.color}">
      <ha-icon icon="${w.icon}"></ha-icon>
      <div>
        <div class="sheet-title">${esc(w.name)}</div>
        <div class="sheet-sub">${esc(date)} · ${esc(w.sport)}</div>
      </div>
    </div>
    <div class="sheet-stats" style="--ic:${lv.color}">
      <span class="pill">${esc(w.int.label)}</span>
      ${w.dur ? `<span class="stat"><b>${esc(w.dur)}</b> duration</span>` : ""}
      ${load ? `<span class="stat"><b>${load[1]}</b> training load</span>` : ""}
      <span class="stat">Intensity <span class="wo-level big">${[1, 2, 3, 4, 5]
        .map((n) => `<i class="${n <= w.int.level ? "on" : ""}"></i>`)
        .join("")}</span></span>
    </div>
    <div class="notes">${notesHtml((w.ev.description || "").replace(/\n?\s*\d+\s*training load\s*$/i, ""))}</div>`;
  this.$(".modal").hidden = false;
};

// The neon backdrop shared with Mission Control (/local/backdrop.js): warping grid, Game of Life,
// creatures — in its TV mode (24 fps, coarse grid, no glow). Turn off with `backdrop: false`.
// absolute, from this module's own URL: on the TV the page runs on the cast receiver's site, not on HA
const BACKDROP_URL = new URL("/local/backdrop.js?v=8", import.meta.url).href;
function startBackdrop(canvas, tv) {
  const go = () => { if (self.NeonBackdrop && self.NeonBackdrop.mount(canvas, { tv: true })) tv.classList.add("neon-on"); };
  if (self.NeonBackdrop) return go();
  let s = document.querySelector(`script[data-neon]`);
  if (!s) { s = document.createElement("script"); s.src = BACKDROP_URL; s.dataset.neon = "1"; document.head.appendChild(s); }
  s.addEventListener("load", go);
}

const STYLE = `
  :host { display:block; height:100vh; }
  * { box-sizing:border-box; }
  .tv {
    --bg:#0B0E14; --panel:rgba(255,255,255,0.035); --line:rgba(255,255,255,0.08);
    --fg:#F2F4F8; --muted:#8C95A6; --faint:#5A6273; --accent:#7FB2FF; --rain:#4C9AFF; --snow:#DDE7F5;
    height:100vh; width:100%; overflow:hidden;
    display:grid; grid-template-columns: minmax(0,1fr) minmax(0,1.15fr); gap:3.2vw;
    padding:4.2vh 3.6vw;
    background: radial-gradient(120% 90% at 0% 0%, #17202F 0%, var(--bg) 55%), var(--bg);
    color:var(--fg);
    font-family: "Inter", "Roboto", "Segoe UI", system-ui, sans-serif;
    font-feature-settings: "tnum" 1;
    -webkit-font-smoothing: antialiased;
  }
  .neon { position:fixed; inset:0; width:100vw; height:100vh; z-index:0; }
  .tv { position:relative; z-index:1; }
  /* with the backdrop running: no flat background, darker panels so text stays readable across the room */
  .tv.neon-on { background: transparent; --panel: rgba(8,11,18,0.82); --line: rgba(255,255,255,0.1); }
  .tv.neon-on .left { background: radial-gradient(ellipse 75% 60% at 35% 40%, rgba(5,8,14,0.72), rgba(5,8,14,0) 75%); border-radius: 40px; }
  .left { display:flex; flex-direction:column; min-height:0; }
  .clock { line-height:0.9; }
  .time { font-size: clamp(64px, 11.5vw, 260px); font-weight:200; letter-spacing:-0.04em; }
  .date { margin-top:1.2vh; font-size: clamp(18px, 2vw, 44px); font-weight:400; color:var(--muted); }
  .sun { margin-top:1.4vh; display:flex; align-items:center; gap:1.6vw; font-size: clamp(13px, 1.1vw, 24px); color:var(--muted); }
  .sun span { display:inline-flex; align-items:center; gap:0.45vw; }
  .sun ha-icon { --mdc-icon-size: clamp(18px, 1.5vw, 32px); color:#F5B86B; }
  .sun b { color:var(--fg); font-weight:500; }
  .daylen { color:var(--faint); }
  .now { margin-top:4vh; display:flex; align-items:center; gap:1.6vw; }
  .now-icon { --mdc-icon-size: clamp(56px, 6.4vw, 140px); color:var(--accent); }
  .now-temp { font-size: clamp(40px, 4.8vw, 110px); font-weight:300; line-height:1; letter-spacing:-0.02em; }
  .now-cond { margin-top:0.6vh; font-size: clamp(15px, 1.35vw, 30px); color:var(--fg); }
  .now-meta { margin-top:0.4vh; font-size: clamp(12px, 1vw, 22px); color:var(--muted); }
  .precip-summary {
    margin-top:auto; padding-top:3vh;
    font-size: clamp(14px, 1.15vw, 26px); color:var(--fg); font-weight:500;
  }
  .hours {
    margin-top:1.6vh; display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0,1fr);
    background:var(--panel); border:1px solid var(--line); border-radius:18px; padding:1.8vh 0.6vw;
  }
  .hour { display:flex; flex-direction:column; align-items:center; gap:0.7vh; min-width:0; }
  .hour + .hour { border-left:1px solid rgba(255,255,255,0.04); }
  .h-time { font-size: clamp(11px, 0.9vw, 20px); color:var(--muted); }
  .hour ha-icon { --mdc-icon-size: clamp(18px, 1.7vw, 38px); color:#C9D3E3; }
  .h-temp { font-size: clamp(13px, 1.1vw, 24px); font-weight:500; }
  .bar-wrap { height: 12vh; width:38%; display:flex; align-items:flex-end; border-bottom:1px solid var(--line); }
  .bar { width:100%; border-radius:4px 4px 1px 1px; }
  .bar.rain { background: linear-gradient(180deg, #7DB6FF, var(--rain)); }
  .bar.snow { background: linear-gradient(180deg, #FFFFFF, var(--snow)); }
  .h-mm { font-size: clamp(10px, 0.8vw, 18px); color:#9CC4FF; }
  .h-mm.dry { color:var(--faint); }

  .right {
    min-height:0; display:flex; flex-direction:column;
    background:var(--panel); border:1px solid var(--line); border-radius:24px; padding:3.2vh 2.2vw 1.5vh;
  }
  .agenda-head {
    display:flex; justify-content:space-between; align-items:baseline;
    font-size: clamp(12px, 0.95vw, 20px); text-transform:uppercase; letter-spacing:0.14em; color:var(--muted);
    padding-bottom:1.6vh; border-bottom:1px solid var(--line);
  }
  .legend { display:flex; gap:1.2vw; text-transform:none; letter-spacing:0; }
  .chip { display:inline-flex; align-items:center; gap:0.45vw; }
  .chip i { width:0.6vw; height:0.6vw; min-width:8px; min-height:8px; border-radius:50%; display:inline-block; }
  .agenda { flex:1; min-height:0; overflow:hidden; padding-top:0.6vh;
    -webkit-mask-image: linear-gradient(180deg, #000 88%, transparent); mask-image: linear-gradient(180deg, #000 88%, transparent); }
  .day { padding:1.8vh 0 0.6vh; }
  .day-head { display:flex; align-items:baseline; gap:0.8vw; margin-bottom:0.9vh; }
  .day-name { font-size: clamp(16px, 1.45vw, 32px); font-weight:600; }
  .day.today .day-name { color:var(--accent); }
  .day-date { font-size: clamp(12px, 0.95vw, 20px); color:var(--faint); }
  .ev {
    display:grid; grid-template-columns: 5.4vw 1fr auto; align-items:center; column-gap:1.2vw;
    padding:1vh 1vw 1vh 1.4vw; margin:0.5vh 0; border-radius:12px; position:relative;
  }
  .ev::before { content:""; position:absolute; left:0; top:22%; bottom:22%; width:4px; border-radius:2px; background:var(--c); }
  .ev.live { background: rgba(127,178,255,0.09); }
  .ev-time { font-size: clamp(13px, 1.05vw, 23px); color:var(--fg); font-weight:500; display:flex; flex-direction:column; line-height:1.25; }
  .ev-time .to { color:var(--faint); font-weight:400; font-size:0.85em; }
  .ev-time.allday { color:var(--muted); font-weight:400; }
  .ev-title { font-size: clamp(14px, 1.2vw, 26px); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .ev-loc { font-size: clamp(11px, 0.85vw, 18px); color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-top:0.2vh; }
  .ev-now { font-size: clamp(10px, 0.75vw, 16px); text-transform:uppercase; letter-spacing:0.12em; color:var(--accent);
    border:1px solid rgba(127,178,255,0.5); border-radius:999px; padding:0.3vh 0.7vw; }
  .training-wrap { margin-top:1.2vh; padding-top:1.8vh; border-top:1px solid var(--line); }
  .training-head { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:1.2vh;
    font-size: clamp(12px, 0.95vw, 20px); text-transform:uppercase; letter-spacing:0.14em; color:var(--muted); }
  .training-sum { text-transform:none; letter-spacing:0; color:var(--faint); }
  .training { display:grid; grid-template-columns: repeat(7, minmax(0,1fr)); gap:0.6vw; }
  .tday { --ic:#4ADE80; border-radius:14px; padding:1.2vh 0.6vw 1.3vh;
    background: color-mix(in srgb, var(--ic) 8%, transparent); border:1px solid color-mix(in srgb, var(--ic) 22%, transparent);
    display:flex; flex-direction:column; align-items:center; text-align:center; gap:0.5vh; min-width:0; }
  .tday.off { background:transparent; border-color:var(--line); }
  .tday.today { border-color:rgba(127,178,255,0.65); box-shadow: inset 0 0 0 1px rgba(127,178,255,0.25); }
  .tday-name { font-size: clamp(11px, 0.85vw, 18px); color:var(--muted); text-transform:uppercase; letter-spacing:0.08em; }
  .tday.today .tday-name { color:var(--accent); font-weight:600; }
  .wo { display:flex; flex-direction:column; align-items:center; gap:0.3vh; min-width:0; width:100%; cursor:pointer; border-radius:10px; }
  .wo:hover { background: rgba(255,255,255,0.04); }
  .wo + .wo { margin-top:0.6vh; padding-top:0.6vh; border-top:1px solid rgba(255,255,255,0.06); }
  .wo ha-icon { --mdc-icon-size: clamp(20px, 1.8vw, 40px); color:var(--ic); }
  .wo-name { font-size: clamp(11px, 0.85vw, 18px); line-height:1.2; width:100%;
    display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
  .wo-meta { display:flex; flex-wrap:wrap; justify-content:center; gap:0 0.4vw; font-size: clamp(10px, 0.78vw, 17px); color:var(--muted); }
  .wo-meta b { color:var(--ic); font-weight:600; }
  .wo-level { display:inline-flex; gap:3px; margin-top:0.3vh; }
  .wo-level i { width:clamp(5px,0.45vw,10px); height:clamp(5px,0.45vw,10px); border-radius:2px; background:rgba(255,255,255,0.12); }
  .wo-level i.on { background:var(--ic); }
  .wo-level.big i { width:12px; height:12px; border-radius:3px; }

  .modal { position:fixed; inset:0; z-index:10; display:flex; align-items:center; justify-content:center;
    background:rgba(5,7,12,0.62); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
  .modal[hidden] { display:none; }
  .sheet { position:relative; width:min(760px, 92vw); max-height:86vh; overflow:auto; border-radius:22px; padding:28px 32px 30px;
    background:#121722; border:1px solid var(--line); box-shadow: 0 30px 80px rgba(0,0,0,0.55); color:var(--fg); }
  .close { position:absolute; top:14px; right:16px; width:36px; height:36px; border-radius:50%; border:0; cursor:pointer;
    background:rgba(255,255,255,0.06); color:var(--muted); font-size:22px; line-height:36px; }
  .close:hover { background:rgba(255,255,255,0.12); color:var(--fg); }
  .sheet-head { display:flex; align-items:center; gap:16px; padding-right:40px; }
  .sheet-head ha-icon { --mdc-icon-size:40px; color:var(--ic); padding:10px; border-radius:14px;
    background: color-mix(in srgb, var(--ic) 14%, transparent); }
  .sheet-title { font-size:26px; font-weight:600; line-height:1.2; }
  .sheet-sub { margin-top:4px; color:var(--muted); font-size:15px; }
  .sheet-stats { display:flex; flex-wrap:wrap; align-items:center; gap:10px 22px; margin:20px 0 6px; padding:14px 0;
    border-top:1px solid var(--line); border-bottom:1px solid var(--line); font-size:15px; color:var(--muted); }
  .sheet-stats b { color:var(--fg); font-weight:600; }
  .pill { color:var(--ic); border:1px solid color-mix(in srgb, var(--ic) 55%, transparent);
    background: color-mix(in srgb, var(--ic) 12%, transparent); border-radius:999px; padding:4px 12px; font-weight:600; }
  .notes { font-size:16px; line-height:1.55; color:#D6DBE4; }
  .notes p { margin:12px 0; }
  .notes p.muted { color:var(--faint); }
  .notes h4 { margin:18px 0 6px; font-size:13px; text-transform:uppercase; letter-spacing:0.12em; color:var(--muted); }
  .notes ul { margin:4px 0 10px; padding-left:20px; }
  .notes li { margin:3px 0; }
  .notes li::marker { color:var(--faint); }
  .rest { margin:auto 0; font-size: clamp(11px, 0.85vw, 18px); color:var(--faint); }
  .empty { color:var(--faint); font-size: clamp(13px, 1vw, 22px); padding:0.6vh 1vw 0.8vh; }
`;

if (!customElements.get("calendar-tv-card")) customElements.define("calendar-tv-card", CalendarTvCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "calendar-tv-card", name: "Calendar TV card", description: "Clock, weather and agenda for a TV" });
