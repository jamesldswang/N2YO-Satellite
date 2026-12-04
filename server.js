'use strict';
// Local proxy for the N2YO REST API, plus a static file server for public/.
// N2YO sends no CORS header, so the browser cannot call it directly, and this
// also keeps the API key out of client code.
const http = require('http');
const fs = require('fs');
const path = require('path');
const util = require('util');
const zlib = require('zlib');
const os = require('os');
const { startCollector } = require('./collector');

const ENV_FILE = path.join(__dirname, '.env');
try { process.loadEnvFile(ENV_FILE); } catch { /* .env is optional */ }

// Re-read .env while no key is set, so a key typed in after start-up works
// on the next page refresh without restarting the server. parseEnv rather
// than loadEnvFile: the latter never overwrites a variable that is already
// set, and the .env.example template sets the key to an empty string.
function apiKey() {
  if (!process.env.N2YO_API_KEY) {
    try {
      const key = util.parseEnv(fs.readFileSync(ENV_FILE, 'utf8')).N2YO_API_KEY;
      if (key) process.env.N2YO_API_KEY = key;
    } catch { /* still missing */ }
  }
  return (process.env.N2YO_API_KEY || '').trim();
}
const BASE = process.env.N2YO_BASE || 'https://api.n2yo.com/rest/v1/satellite';
const PORT = Number(process.env.PORT) || 8000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const VERSION = require('./package.json').version;

// Geographic centre of Taiwan; az/el from N2YO are relative to this point.
const OBSERVER = { name: '台灣', lat: 23.6978, lng: 120.9605, alt: 0 };
// 使用者的家（三峽），地球上畫一個標記；觀測點仍是台灣中心
const HOME = { name: 'My Home', lat: 24.936545907612018, lng: 121.3762174543655 };

const POSITIONS_SECONDS = 300; // N2YO maximum per request
const POSITIONS_TTL = 200e3;   // the client refetches once under 90 s of data remains
const TLE_TTL = 6 * 3600e3;
const ERROR_TTL = 30e3;        // stops a bad key or id from burning hourly quota

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const cache = new Map();
function cached(key, ttl, load) {
  const hit = cache.get(key);
  if (hit && Date.now() < hit.expires) return hit.promise;
  const entry = { expires: Infinity, promise: null }; // shared while in flight
  entry.promise = load().then(
    (value) => { entry.expires = Date.now() + ttl; return value; },
    (err) => { entry.expires = Date.now() + ERROR_TTL; throw err; },
  );
  cache.set(key, entry);
  return entry.promise;
}

async function n2yo(route) {
  const key = apiKey();
  if (!key) throw new ApiError(401, '尚未設定 N2YO API Key');
  let res;
  try {
    res = await fetch(`${BASE}/${route}&apiKey=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new ApiError(502, '無法連線到 N2YO'); // the fetch error could echo the URL and key
  }
  let body;
  try { body = await res.json(); } catch { throw new ApiError(502, 'N2YO 回應格式錯誤'); }
  if (body.error) {
    const invalidKey = /api key/i.test(body.error);
    throw new ApiError(invalidKey ? 401 : 502, invalidKey ? 'N2YO API Key 無效' : `N2YO：${body.error}`);
  }
  return body;
}

function getPositions(id) {
  const { lat, lng, alt } = OBSERVER;
  return cached(`positions:${id}`, POSITIONS_TTL, async () => {
    const body = await n2yo(`positions/${id}/${lat}/${lng}/${alt}/${POSITIONS_SECONDS}/`);
    const positions = (body.positions || [])
      .map((p) => ({
        t: p.timestamp, lat: p.satlatitude, lng: p.satlongitude,
        alt: p.sataltitude, az: p.azimuth, el: p.elevation,
      }))
      .filter((p) => Object.values(p).every(Number.isFinite));
    if (!positions.length) throw new ApiError(404, '查無此衛星的位置資料');
    return {
      satid: body.info?.satid ?? Number(id),
      satname: body.info?.satname || `#${id}`,
      transactions: body.info?.transactionscount ?? null,
      positions,
    };
  });
}

function getTle(id) {
  return cached(`tle:${id}`, TLE_TTL, async () => {
    const body = await n2yo(`tle/${id}`);
    const lines = String(body.tle || '').split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) throw new ApiError(404, '查無此衛星的 TLE');
    return { satid: Number(id), line1: lines[0], line2: lines[1] };
  });
}

// N2YO's own pass predictions. The page computes passes itself with SGP4;
// these exist so tools/check-passes.js can compare against N2YO. Both
// endpoints are limited to 100 requests per hour, hence the long cache.
const PASS_DAYS = 3;
const PASS_ARG = { radio: 10, visual: 1 }; // min elevation (°) / min visible seconds
function getPasses(kind, id) {
  const { lat, lng, alt } = OBSERVER;
  return cached(`${kind}passes:${id}`, 3600e3, async () => {
    const fetchedAt = Date.now(); // N2YO predicts from this moment; the response may be served from cache later
    const body = await n2yo(`${kind}passes/${id}/${lat}/${lng}/${alt}/${PASS_DAYS}/${PASS_ARG[kind]}/`);
    return {
      satid: body.info?.satid ?? Number(id),
      satname: body.info?.satname || `#${id}`,
      days: PASS_DAYS,
      fetchedAt,
      passes: body.passes || [],
    };
  });
}

// Starlink: thousands of satellites, far beyond N2YO's quota, so the whole
// constellation's TLEs come from CelesTrak in one file (no key needed).
// CelesTrak updates it every 2 hours and refuses a repeat download before
// then (HTTP 200 with a plain-text notice), so the file is kept on disk and
// survives restarts; a refused or failed download keeps the old copy.
const STARLINK_URL = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle';
// 資料（星鏈 TLE、歷史備份、雲圖歷史）放在固定位置，不放在程式資料夾裡：
// 打包版每一版是不同資料夾，放在程式旁邊的話，換新版累積的歷史就不見了。
// DATA_DIR 可以在 .env 改（測試時也用它隔開，不碰使用者的資料）。
const CACHE_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'SatelliteTracker');
// 1.3.x 以前放在程式資料夾的 .cache/：第一次啟動時搬過來（複製，不覆蓋已有的檔案）
(function migrateOldCache() {
  const old = path.join(__dirname, '.cache');
  try {
    if (path.resolve(old) === CACHE_DIR || !fs.existsSync(old)) return;
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.cpSync(old, CACHE_DIR, { recursive: true, force: false, errorOnExist: false });
  } catch (err) {
    console.log(`搬移舊的 .cache 失敗：${err.message}`);
  }
})();
const STARLINK_FILE = path.join(CACHE_DIR, 'starlink.tle');
const STARLINK_TTL = 2.5 * 3600e3;
const STARLINK_RETRY = 30 * 60e3;
let starlink = null;           // { text, fetchedAt }
let starlinkError = null;
let starlinkNextTry = 0;
let starlinkLoading = null;

// Every successful download is also kept as a gzipped, timestamped copy in
// .cache/starlink-history/ (UTC, e.g. 2026-11-11T08-41Z.tle.gz, ~0.4 MB),
// for replaying past times later. Copies older than STARLINK_KEEP_DAYS go.
const HISTORY_DIR = path.join(CACHE_DIR, 'starlink-history');
const STARLINK_KEEP_DAYS = Number(process.env.STARLINK_KEEP_DAYS) || 30;

function archiveStarlink(text, fetchedAt) {
  try {
    fs.mkdirSync(HISTORY_DIR, { recursive: true });
    fs.writeFileSync(path.join(HISTORY_DIR, `${stampOf(fetchedAt)}Z.tle.gz`), zlib.gzipSync(text));
    const cutoff = Date.now() - STARLINK_KEEP_DAYS * 86400e3;
    for (const name of fs.readdirSync(HISTORY_DIR)) {
      const file = path.join(HISTORY_DIR, name);
      if (name.endsWith('.tle.gz') && fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file);
    }
  } catch (err) {
    console.log(`星鏈歷史備份失敗：${err.message}`);
  }
}

const looksLikeTle = (text) => /^1 [0-9 ]{5}/m.test(text) && /^2 [0-9 ]{5}/m.test(text);

async function refreshStarlink() {
  try {
    let res;
    try {
      res = await fetch(STARLINK_URL, { signal: AbortSignal.timeout(60000) });
    } catch {
      throw new Error('無法連線到 CelesTrak');
    }
    const text = await res.text();
    if (!res.ok || !looksLikeTle(text)) {
      throw new Error(/not updated/i.test(text)
        ? 'CelesTrak 每 2 小時才更新一次，剛下載過，請稍後再試'
        : `CelesTrak 回應錯誤（HTTP ${res.status}）`);
    }
    starlink = { text, fetchedAt: Date.now() };
    starlinkError = null;
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(`${STARLINK_FILE}.tmp`, text);
    fs.renameSync(`${STARLINK_FILE}.tmp`, STARLINK_FILE);
    archiveStarlink(text, starlink.fetchedAt);
  } catch (err) {
    starlinkError = err.message;
    starlinkNextTry = Date.now() + STARLINK_RETRY;
  }
}

async function getStarlink() {
  if (!starlink) {
    try {
      const text = fs.readFileSync(STARLINK_FILE, 'utf8');
      if (looksLikeTle(text)) starlink = { text, fetchedAt: fs.statSync(STARLINK_FILE).mtimeMs };
    } catch { /* no saved copy yet */ }
  }
  if ((!starlink || Date.now() - starlink.fetchedAt > STARLINK_TTL) && Date.now() >= starlinkNextTry) {
    starlinkLoading ??= refreshStarlink().finally(() => { starlinkLoading = null; });
    if (!starlink) await starlinkLoading; // first time: wait; otherwise refresh in the background
  }
  if (!starlink) throw new ApiError(503, starlinkError || '星鏈資料下載中');
  return starlink;
}

// Once Starlink has been used (a saved copy exists), keep downloading in the
// background while the server runs, so the history keeps growing even with
// the page closed. getStarlink() itself respects the 2.5 h TTL and retry delay.
setInterval(() => {
  if (starlink || fs.existsSync(STARLINK_FILE)) getStarlink().catch(() => {});
}, 10 * 60e3);

// Cloud imagery: CWA open data O-B0033-001, the Himawari-9 full-disk infrared
// (B13) image, 5500×5500 in the satellite's own geostationary projection
// (140.7°E), with no coastlines or text drawn on it. The opendata API only
// redirects to this public S3 bucket, so no CWA key is needed. A new image
// arrives every 10 minutes; a failed check keeps the previous image.
const CLOUDS_META = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Observation/O-B0033-001.json';
const CLOUDS_HOST = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/';
const CLOUDS_CHECK = 5 * 60e3; // 新圖每 10 分鐘一張；5 分鐘看一次才不會因為上架時間飄移而漏掉
// 每張新雲圖另存一份到 clouds-history/（檔名是觀測時間，UTC），給回放用；每張約 3.4 MB，保留 CLOUDS_KEEP_HOURS 小時
const CLOUDS_HISTORY_DIR = path.join(CACHE_DIR, 'clouds-history');
const CLOUDS_KEEP_HOURS = Number(process.env.CLOUDS_KEEP_HOURS) || 24;
let clouds = null;             // { image: Buffer, obsTime: ISO string, checkedAt }
let cloudsError = null;
let cloudsLoading = null;

async function refreshClouds() {
  try {
    let meta;
    try {
      meta = await (await fetch(CLOUDS_META, { signal: AbortSignal.timeout(15000) })).json();
    } catch {
      throw new Error('無法取得氣象署雲圖資訊');
    }
    const ds = meta?.cwaopendata?.dataset;
    const obsTime = ds?.ObsTime?.Datetime;
    const url = ds?.Resource?.ProductURL;
    if (!obsTime || typeof url !== 'string' || !url.startsWith(CLOUDS_HOST)) throw new Error('氣象署雲圖資訊格式不符');
    if (!clouds || clouds.obsTime !== obsTime) {
      let res;
      try {
        res = await fetch(url, { signal: AbortSignal.timeout(60000) });
      } catch {
        throw new Error('無法下載氣象署雲圖');
      }
      const image = Buffer.from(await res.arrayBuffer());
      if (!res.ok || image[0] !== 0xff || image[1] !== 0xd8) throw new Error(`氣象署雲圖下載失敗（HTTP ${res.status}）`);
      clouds = { image, obsTime, checkedAt: Date.now() };
      archiveClouds(image, obsTime);
    } else {
      clouds.checkedAt = Date.now();
    }
    cloudsError = null;
  } catch (err) {
    cloudsError = err.message;
    if (clouds) clouds.checkedAt = Date.now(); // keep the old image; try again next period
  }
}

// 歷史檔名：UTC 時間到分鐘，例如 2026-11-11T22-20Z.jpg、2026-11-11T21-39Z.tle.gz
const stampOf = (ms) => new Date(ms).toISOString().slice(0, 16).replace(':', '-');
const HISTORY_NAME = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})Z\.(?:jpg|tle\.gz)$/;
const timeOfName = (name) => {
  const m = name.match(HISTORY_NAME);
  return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:00Z`) : NaN;
};

function archiveClouds(image, obsTime) {
  try {
    fs.mkdirSync(CLOUDS_HISTORY_DIR, { recursive: true });
    const file = path.join(CLOUDS_HISTORY_DIR, `${stampOf(Date.parse(obsTime))}Z.jpg`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, image);
    const cutoff = Date.now() - CLOUDS_KEEP_HOURS * 3600e3;
    for (const name of fs.readdirSync(CLOUDS_HISTORY_DIR)) {
      if (name.endsWith('.jpg') && timeOfName(name) < cutoff) fs.unlinkSync(path.join(CLOUDS_HISTORY_DIR, name));
    }
  } catch (err) {
    console.log(`雲圖歷史備份失敗：${err.message}`);
  }
}

// 回放用：列出有哪些歷史資料（時間由舊到新）
function listHistory(dir, ext) {
  try {
    return fs.readdirSync(dir)
      .filter((name) => name.endsWith(ext) && Number.isFinite(timeOfName(name)))
      .map((name) => ({ t: timeOfName(name), file: name }))
      .sort((a, b) => a.t - b.t);
  } catch {
    return [];
  }
}

// 開過一次雲圖之後（有歷史資料夾），伺服器開著就在背景持續存，網頁關掉也一樣
setInterval(() => {
  if (clouds || fs.existsSync(CLOUDS_HISTORY_DIR)) getClouds().catch(() => {});
}, CLOUDS_CHECK);

// 地磁活動 Kp 指數（NOAA SWPC 每分鐘的即時估計值，公開、不用金鑰），給極光圖層決定極光橢圓的大小和亮度。
// 回傳最新一筆和檔案裡（約最近 6 小時）的最大值；快取 10 分鐘
const KP_URL = 'https://services.swpc.noaa.gov/json/planetary_k_index_1m.json';
const KP_TTL = 10 * 60e3;
async function getKp() {
  return cached('kp', KP_TTL, async () => {
    let res;
    try {
      res = await fetch(KP_URL, { signal: AbortSignal.timeout(20000) });
    } catch {
      throw new ApiError(502, '無法連線到 NOAA SWPC');
    }
    if (!res.ok) throw new ApiError(502, `NOAA SWPC 回應 HTTP ${res.status}`);
    let list;
    try { list = await res.json(); } catch { throw new ApiError(502, 'NOAA SWPC 資料格式錯誤'); }
    const rows = (Array.isArray(list) ? list : [])
      .map((r) => ({ t: Date.parse(`${r?.time_tag}Z`), kp: Number(r?.estimated_kp ?? r?.kp_index) }))
      .filter((r) => Number.isFinite(r.t) && Number.isFinite(r.kp));
    if (!rows.length) throw new ApiError(502, 'NOAA SWPC 沒有 Kp 資料');
    const last = rows[rows.length - 1];
    return { kp: last.kp, time: last.t, max: Math.max(...rows.map((r) => r.kp)), source: 'NOAA SWPC' };
  });
}

// 氣象署測站即時觀測（O-A0003-001，約 360 站、每 10 分鐘，公開 S3 不用授權碼），給溫度／風圖層用。
// 只回傳畫面需要的欄位；缺測（-99 之類）變成 null。
const WEATHER_URL = 'https://cwaopendata.s3.ap-northeast-1.amazonaws.com/Observation/O-A0003-001.json';
const WEATHER_TTL = 3 * 60e3;
async function getWeather() {
  return cached('weather', WEATHER_TTL, async () => {
    let res;
    try {
      res = await fetch(WEATHER_URL, { signal: AbortSignal.timeout(30000) });
    } catch {
      throw new ApiError(502, '無法連線到氣象署');
    }
    if (!res.ok) throw new ApiError(502, `氣象署回應 HTTP ${res.status}`);
    const list = (await res.json())?.cwaopendata?.dataset?.Station;
    if (!Array.isArray(list)) throw new ApiError(502, '氣象署資料格式不符');
    const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > -90 ? n : null; };
    const stations = [];
    let obsTime = 0;
    for (const st of list) {
      const wgs = (st.GeoInfo?.Coordinates || []).find((c) => c.CoordinateName === 'WGS84') || {};
      const lat = num(wgs.StationLatitude), lon = num(wgs.StationLongitude);
      const t = Date.parse(st.ObsTime?.DateTime);
      if (lat === null || lon === null || !Number.isFinite(t)) continue;
      const w = st.WeatherElement || {};
      obsTime = Math.max(obsTime, t);
      const wx = String(w.Weather ?? '').trim();
      stations.push({
        id: String(st.StationId), name: String(st.StationName || ''), county: String(st.GeoInfo?.CountyName || ''),
        alt: num(st.GeoInfo?.StationAltitude), lat, lon, t,
        temp: num(w.AirTemperature), wdir: num(w.WindDirection), wspd: num(w.WindSpeed),
        hum: num(w.RelativeHumidity), pres: num(w.AirPressure), gust: num(w.GustInfo?.PeakGustSpeed),
        rain: num(w.Now?.Precipitation), wx: wx && !/^-9{2,}/.test(wx) ? wx : '',
      });
    }
    return { obsTime, stations };
  });
}

// 溫度／風回放：collector.js 每天一個 weather-history/<台灣日期>.csv（前幾天是 .csv.gz）。
// 整天一次回傳：測站清單 + 每個觀測時刻一格，v 是 WEATHER_FIELDS × 測站數（依 stations 的順序，缺測 null）。
// 一天 144 格 × 約 360 站，gzip 後約 0.5 MB。
const WEATHER_HISTORY_DIR = path.join(CACHE_DIR, 'weather-history');
const WEATHER_DAY = /^(\d{4}-\d{2}-\d{2})\.csv(?:\.gz)?$/;
const WEATHER_TODAY_TTL = 5 * 60e3; // 今天的檔案還在寫
const WEATHER_DAYS_CACHED = 4;
const weatherDays = new Map();
// 欄位名稱和 /api/weather 的測站物件一樣，前端直接套用
const WEATHER_FIELDS = [
  ['temp', 'temp_c'], ['wdir', 'wind_dir_deg'], ['wspd', 'wind_speed_ms'], ['hum', 'humidity_pct'],
  ['pres', 'pressure_hpa'], ['gust', 'gust_ms'], ['rain', 'precip_mm'],
]; // 日期 -> { json(gzip Buffer), expires }

function listWeatherDays() {
  try {
    const days = new Set();
    for (const name of fs.readdirSync(WEATHER_HISTORY_DIR)) {
      const m = name.match(WEATHER_DAY);
      if (m) days.add(m[1]);
    }
    // t 是那天台灣時間 00:00
    return [...days].sort().map((day) => ({ t: Date.parse(`${day}T00:00:00+08:00`), file: day }));
  } catch {
    return [];
  }
}

// 簡單的 CSV 解析（collector.js 只在有逗號、引號、換行時加引號）
function parseCsvLine(line) {
  if (!line.includes('"')) return line.split(',');
  const out = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

function readWeatherDay(day) {
  const base = path.join(WEATHER_HISTORY_DIR, `${day}.csv`);
  let text;
  try { text = zlib.gunzipSync(fs.readFileSync(`${base}.gz`)).toString('utf8'); } catch {
    try { text = fs.readFileSync(base, 'utf8'); } catch { return null; }
  }
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const col = Object.fromEntries(parseCsvLine(lines[0]).map((name, i) => [name, i]));
  const num = (s) => { if (s === undefined || s === '') return null; const n = Number(s); return Number.isFinite(n) && n > -90 ? n : null; };
  const stations = [], index = new Map(), byTime = new Map();
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const c = parseCsvLine(line);
    const t = Date.parse(c[col.obs_time]);
    const id = c[col.station_id];
    const lat = num(c[col.lat]), lon = num(c[col.lon]);
    if (!Number.isFinite(t) || !id || lat === null || lon === null) continue;
    if (!index.has(id)) {
      index.set(id, stations.length);
      stations.push({ id, name: c[col.station_name] || '', county: c[col.county] || '', alt: num(c[col.alt_m]), lat, lon });
    }
    if (!byTime.has(t)) byTime.set(t, new Map());
    byTime.get(t).set(index.get(id), WEATHER_FIELDS.map(([, name]) => num(c[col[name]])));
  }
  const n = WEATHER_FIELDS.length;
  const frames = [...byTime.keys()].sort((a, b) => a - b).map((t) => {
    const v = new Array(stations.length * n).fill(null);
    for (const [i, vals] of byTime.get(t)) v.splice(i * n, n, ...vals);
    return { t, v };
  });
  return { day, fields: WEATHER_FIELDS.map(([key]) => key), stations, frames };
}

function getWeatherDay(day) {
  const hit = weatherDays.get(day);
  if (hit && Date.now() < hit.expires) return hit.body;
  const data = readWeatherDay(day);
  if (!data) return null;
  const body = zlib.gzipSync(JSON.stringify(data));
  const today = !fs.existsSync(path.join(WEATHER_HISTORY_DIR, `${day}.csv.gz`));
  weatherDays.delete(day);
  weatherDays.set(day, { body, expires: today ? Date.now() + WEATHER_TODAY_TTL : Infinity });
  while (weatherDays.size > WEATHER_DAYS_CACHED) weatherDays.delete(weatherDays.keys().next().value);
  return body;
}

async function getClouds() {
  if (!clouds || Date.now() - clouds.checkedAt > CLOUDS_CHECK) {
    cloudsLoading ??= refreshClouds().finally(() => { cloudsLoading = null; });
    if (!clouds) await cloudsLoading; // first time: wait; otherwise refresh in the background
  }
  if (!clouds) throw new ApiError(503, cloudsError || '雲圖下載中');
  return clouds;
}

// 台灣高解析影像圖塊：白天是 EOX Sentinel-2 cloudless（CC BY-NC-SA 4.0，要標示出處，不能商用），
// 夜晚燈光是 NASA Black Marble（EOX 轉成 WMS；原始約 500 m，所以只做到 nightMaxZ 層）。
// 117.75–122.75°E、21.5–26.5°N 這個 5° 見方切成四分樹，第 z 層每邊 2^z 塊，每塊 512×512，
// 經緯度方格（EPSG:4326），y 從南邊數。第一次要的時候才向 EOX WMS 下載，存在資料資料夾，之後直接讀檔。
const TW_TILES = {
  west: 117.75, south: 21.5, size: 5, maxZ: 6, px: 512, layer: 's2cloudless-2025',
  nightLayer: 'blackmarble', nightMaxZ: 2,
  credit: 'EOxCloudless 2025 © EOX IT Services GmbH（含修改過的 Copernicus Sentinel 2025 資料），CC BY-NC-SA 4.0；夜間燈光：NASA Black Marble',
  creditUrl: 'https://cloudless.eox.at',
};
const TW_TILE_ROOT = path.join(CACHE_DIR, 'tw-tiles');
const TW_MAX_FETCH = 4; // 同時向 EOX 下載幾塊
const twInFlight = new Map();
const twWaiting = [];
let twFetching = 0;
function twSlot() {
  if (twFetching < TW_MAX_FETCH) { twFetching++; return Promise.resolve(); }
  return new Promise((resolve) => twWaiting.push(resolve));
}
function twRelease() {
  const next = twWaiting.shift();
  if (next) next(); else twFetching--;
}
async function fetchTwTile(layer, z, x, y, file) {
  await twSlot();
  try {
    const d = TW_TILES.size / 2 ** z;
    const w = TW_TILES.west + x * d, s = TW_TILES.south + y * d;
    const url = 'https://tiles.maps.eox.at/wms?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&STYLES=&SRS=EPSG:4326&FORMAT=image/jpeg'
      + `&LAYERS=${layer}&BBOX=${w},${s},${w + d},${s + d}&WIDTH=${TW_TILES.px}&HEIGHT=${TW_TILES.px}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(30e3) });
    if (!r.ok || !(r.headers.get('content-type') || '').startsWith('image/jpeg')) throw new ApiError(502, '影像圖塊下載失敗');
    const image = Buffer.from(await r.arrayBuffer());
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(`${file}.tmp`, image);
    await fs.promises.rename(`${file}.tmp`, file);
    return image;
  } catch (err) {
    throw err instanceof ApiError ? err : new ApiError(502, '影像圖塊下載失敗');
  } finally {
    twRelease();
  }
}
async function getTwTile(layer, z, x, y) {
  const file = path.join(TW_TILE_ROOT, layer, String(z), `${x}_${y}.jpg`);
  try { return await fs.promises.readFile(file); } catch { /* 還沒下載 */ }
  const key = `${layer}/${z}/${x}/${y}`;
  if (!twInFlight.has(key)) {
    const p = fetchTwTile(layer, z, x, y, file);
    twInFlight.set(key, p);
    p.then(() => twInFlight.delete(key), () => twInFlight.delete(key));
  }
  return twInFlight.get(key);
}

// ---------- 月球視角：NASA JPL Horizons 的月心星曆 ----------
// 繞月衛星不能用 TLE／SGP4（那是繞地球的模型），改用 Horizons 的向量表：月球中心（500@301）、
// J2000 黃道座標（km、km/s），每 10 分鐘一筆、含速度（前端用 Hermite 內插）。地球、太陽也一起抓，座標系才一致。
// 一次抓 LUNAR_BLOCK_DAYS 天（從 1970-01-01 起每 4 天一段，對齊段落才能共用快取；10000 倍時一天只要 8.6 秒，
// 一天一段會來不及、也打太多次 Horizons），快取 6 小時；不用金鑰。
const HORIZONS = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const LUNAR_BODIES = [
  { id: '-85', name: 'LRO', kind: 'sat' },              // NASA 月球勘測軌道器
  { id: '-155', name: 'Danuri', kind: 'sat' },          // 韓國 KPLO
  { id: '-152', name: 'Chandrayaan-2', kind: 'sat' },   // 印度
  { id: '-192', name: 'ARTEMIS P1', kind: 'sat' },      // THEMIS-B
  { id: '-193', name: 'ARTEMIS P2', kind: 'sat' },      // THEMIS-C
  { id: '399', name: '地球', kind: 'earth' },
  { id: '10', name: '太陽', kind: 'sun' },
];
const LUNAR_STEP_MIN = 10;
const LUNAR_BLOCK_DAYS = 4;
const lunarBlockStart = (day) => {
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 864e5);
  return new Date((n - (((n % LUNAR_BLOCK_DAYS) + LUNAR_BLOCK_DAYS) % LUNAR_BLOCK_DAYS)) * 864e5).toISOString().slice(0, 10);
};
const LUNAR_TTL = 6 * 3600e3;
const TDB_MINUS_UTC_MS = 69184; // TT − UTC = 32.184 + 37 閏秒；TDB 和 TT 差不到 2 毫秒

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
// Horizons 的「2026-DEC-20 00:01:09.1836」（TDB）→ UTC 毫秒
function horizonsTime(str) {
  const m = str.match(/(\d{4})-([A-Z]{3})-(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
  if (!m || !MONTHS[m[2]]) return NaN;
  return Date.UTC(+m[1], MONTHS[m[2]] - 1, +m[3], +m[4], +m[5], +m[6]) - TDB_MINUS_UTC_MS;
}
// UTC 毫秒 → Horizons 的 TDB 時間字串（到分鐘）
const tdbString = (ms) => new Date(ms + TDB_MINUS_UTC_MS).toISOString().slice(0, 16).replace('T', ' ');

async function horizonsQuery(id, startMs, stopMs) {
  const u = new URL(HORIZONS);
  const q = {
    format: 'json', COMMAND: `'${id}'`, EPHEM_TYPE: 'VECTORS', CENTER: "'500@301'",
    START_TIME: `'${tdbString(startMs)}'`, STOP_TIME: `'${tdbString(stopMs)}'`, STEP_SIZE: `'${LUNAR_STEP_MIN}m'`,
    OBJ_DATA: 'NO', REF_PLANE: 'ECLIPTIC', REF_SYSTEM: 'ICRF', VEC_TABLE: '2', VEC_CORR: 'NONE',
    OUT_UNITS: 'KM-S', CSV_FORMAT: 'YES',
  };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      return String(json.result || json.error || '');
    } catch (err) {
      if (attempt >= 1) throw new Error(`無法連到 JPL Horizons（${err.message}）`);
      await new Promise((r) => setTimeout(r, 1500)); // Horizons 忙碌時（503）稍等再試一次
    }
  }
}

// 抓一段（day 起 LUNAR_BLOCK_DAYS 天）。星曆在段落中間開始或結束時，Horizons 整段都不給，
// 所以從錯誤訊息讀出星曆的範圍，縮短時間再抓一次；完全沒有時回傳 error 和 until／from（UTC 毫秒）給前端顯示。
async function horizonsVectors(body, day) {
  const base = { id: body.id, name: body.name, kind: body.kind };
  let startMs = Date.parse(`${day}T00:00:00Z`);
  let stopMs = startMs + LUNAR_BLOCK_DAYS * 864e5;
  let limits = {};
  let text = '';
  for (let tries = 0; tries < 3; tries++) {
    text = await horizonsQuery(body.id, startMs, stopMs);
    if (/\$\$SOE/.test(text)) break;
    const after = text.match(/No ephemeris for target[^\n]*after A\.D\. ([^\n]*)/);
    const prior = text.match(/No ephemeris for target[^\n]*prior to A\.D\. ([^\n]*)/);
    const until = after ? horizonsTime(after[1]) : NaN;
    const from = prior ? horizonsTime(prior[1]) : NaN;
    if (Number.isFinite(until)) { limits.until = until; if (until - 60e3 > startMs + 20 * 60e3) { stopMs = Math.min(stopMs, until - 60e3); continue; } }
    if (Number.isFinite(from)) { limits.from = from; if (from + 60e3 < stopMs - 20 * 60e3) { startMs = Math.max(startMs, from + 60e3); continue; } }
    return { ...base, ...limits, error: /No ephemeris/i.test(text) ? '這段時間沒有星曆' : '星曆格式不符' };
  }
  const m = text.match(/\$\$SOE([\s\S]*?)\$\$EOE/);
  if (!m) return { ...base, ...limits, error: '星曆格式不符' };
  const rows = m[1].trim().split('\n').map((l) => l.split(',').map((x) => x.trim()));
  const t0 = (Number(rows[0][0]) - 2440587.5) * 864e5 - TDB_MINUS_UTC_MS;
  const data = [];
  for (const r of rows) for (let k = 2; k < 8; k++) data.push(Math.round(Number(r[k]) * 1e6) / 1e6);
  if (data.some((v) => !Number.isFinite(v))) return { ...base, error: '星曆格式不符' };
  return { ...base, ...limits, t0: Math.round(t0), step: LUNAR_STEP_MIN * 60e3, data };
}

// day 可以是段落裡的任何一天，回傳整段（start = 段落第一天）
function getLunarDay(anyDay) {
  const day = lunarBlockStart(anyDay);
  return cached(`lunar:${day}`, LUNAR_TTL, async () => {
    const bodies = [];
    // 一個一個抓：Horizons 同一個 IP 同時多個請求會回 503
    for (const b of LUNAR_BODIES) {
      try {
        bodies.push(await horizonsVectors(b, day));
      } catch (err) {
        bodies.push({ id: b.id, name: b.name, kind: b.kind, error: err.message });
      }
    }
    if (bodies.every((b) => b.error)) throw Object.assign(new Error('JPL Horizons 沒有回傳資料'), { status: 502 });
    return { start: day, days: LUNAR_BLOCK_DAYS, bodies };
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png' };

function serveStatic(pathname, res) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { res.writeHead(400).end(); return; }
  const file = path.resolve(PUBLIC_DIR, `.${decoded === '/' ? '/index.html' : decoded}`);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

// 音控「全螢幕」：網頁不能自己進入 F11 全螢幕（語音、模擬的點擊都不算使用者操作），
// 所以由這台電腦上的伺服器用 Windows 的 WScript.Shell.SendKeys 按一下真的 F11（送到目前在最前面的視窗，
// 網頁只在自己是焦點視窗時才呼叫）。只接受 POST、只按 F11、只接受本機自己這個網頁發出的請求：
// Host／Origin 要是 localhost 或 127.0.0.1（擋 DNS rebinding 和其他網站），還要自訂標頭 X-Kolob（其他網站送不出來，會卡在 CORS 預檢）
let f11Busy = false;
function sameLocalOrigin(req) {
  const host = req.headers.host ?? '';
  const okHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return okHost && req.headers.origin === `http://${host}` && req.headers['x-kolob'] === '1';
}
function pressF11(req, res) {
  if (!sameLocalOrigin(req)) { sendJson(res, 403, { error: 'forbidden' }); return; }
  if (process.platform !== 'win32') { sendJson(res, 501, { error: '只支援 Windows' }); return; }
  if (f11Busy) { sendJson(res, 429, { error: 'busy' }); return; }
  f11Busy = true;
  const { execFile } = require('child_process');
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(New-Object -ComObject WScript.Shell).SendKeys('{F11}')"],
    { windowsHide: true, timeout: 10000 }, (err) => {
      setTimeout(() => { f11Busy = false; }, 800); // 連按兩次會開了又關
      sendJson(res, err ? 500 : 200, err ? { error: '按 F11 失敗' } : { ok: true });
    });
}

// 音控「關機」「關閉程式」（網頁那邊要先說一次、再說「確定」才會呼叫）。和 F11 一樣只接受本機這個網頁的 POST。
// POWER_DRY=1（測試用）：只回應、不真的關機或結束，免得測試時把電腦關掉
const POWER_DRY = process.env.POWER_DRY === '1';
const SHUTDOWN_SEC = 60;
function powerCmd(req, res, action) {
  if (!sameLocalOrigin(req)) { sendJson(res, 403, { error: 'forbidden' }); return; }
  if (process.platform !== 'win32' && action !== 'quit') { sendJson(res, 501, { error: '只支援 Windows' }); return; }
  if (POWER_DRY) { console.log(`[POWER_DRY] ${action}`); sendJson(res, 200, { ok: true, dry: true, seconds: SHUTDOWN_SEC }); return; }
  const { execFile } = require('child_process');
  if (action === 'shutdown' || action === 'cancel') {
    // shutdown /s /t 60：60 秒後關機（Windows 會跳出通知），期間 shutdown /a 可以取消；
    // 不加 /f，有沒存檔的程式時 Windows 會等使用者處理
    const args = action === 'shutdown'
      ? ['/s', '/t', String(SHUTDOWN_SEC), '/c', `奔向口拉卜：音控關機，${SHUTDOWN_SEC} 秒後關機（說「取消關機」或執行 shutdown /a 取消）`]
      : ['/a'];
    execFile('shutdown.exe', args, { windowsHide: true, timeout: 10000 }, (err) => {
      // 取消時本來就沒有排定的關機，shutdown /a 會回錯誤（1116），當成成功
      if (err && action === 'shutdown') sendJson(res, 500, { error: '關機指令失敗' });
      else sendJson(res, 200, { ok: true, seconds: SHUTDOWN_SEC });
    });
    return;
  }
  // 關閉程式：先回應，按 Ctrl+W 關掉網頁（網頁只在自己是焦點視窗時呼叫），再結束伺服器
  sendJson(res, 200, { ok: true });
  console.log('音控：關閉程式');
  const done = () => { server.close(); setTimeout(() => process.exit(0), 300); };
  if (process.platform !== 'win32') { setTimeout(done, 500); return; }
  setTimeout(() => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(New-Object -ComObject WScript.Shell).SendKeys('^w')"],
    { windowsHide: true, timeout: 10000 }, done), 600);
}

// 音控同義字（synonyms.html 設定頁）：使用者改過的整份指令表存在資料資料夾的 voice-synonyms.json，
// 沒有這個檔就回 { commands: null }（網頁用 voice-commands.js 的預設）。存檔、還原預設只接受本機這個網頁（同 F11）
const SYNONYMS_FILE = path.join(CACHE_DIR, 'voice-synonyms.json');
const SYN_MAX_BYTES = 512 * 1024;
function cleanCommands(list) {
  if (!Array.isArray(list) || list.length > 500) return null;
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const words = (v) => (Array.isArray(v) ? v.map((w) => str(w, 60)).filter(Boolean).slice(0, 300) : []);
  const out = [];
  for (const c of list) {
    const id = str(c?.id, 40);
    if (!/^[\w:.-]+$/.test(id)) return null;
    out.push({ id, zh: words(c.zh), en: words(c.en), desc: str(c.desc, 200), descEn: str(c.descEn, 200) });
  }
  return out;
}
// 存檔時預設表有哪些動作：之後新版加的動作不在裡面，網頁會自動補上預設說法
const cleanIds = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[\w:.-]{1,40}$/.test(x)).slice(0, 500) : []);
function synonymsApi(req, res) {
  if (req.method === 'GET') {
    let commands = null, savedAt = null, knownIds = [];
    try {
      const d = JSON.parse(fs.readFileSync(SYNONYMS_FILE, 'utf8'));
      commands = cleanCommands(d.commands);
      savedAt = d.savedAt ?? null;
      knownIds = cleanIds(d.knownIds);
    } catch { /* 沒存過或壞掉：用預設 */ }
    sendJson(res, 200, { commands, savedAt, knownIds });
    return;
  }
  if (!sameLocalOrigin(req)) { sendJson(res, 403, { error: 'forbidden' }); return; }
  if (req.method === 'DELETE') {
    fs.rm(SYNONYMS_FILE, { force: true }, (err) => sendJson(res, err ? 500 : 200, err ? { error: '刪除失敗' } : { ok: true }));
    return;
  }
  if (req.method !== 'PUT') { res.writeHead(405).end(); return; }
  let size = 0;
  const chunks = [];
  req.on('data', (c) => {
    size += c.length;
    if (size > SYN_MAX_BYTES) { sendJson(res, 413, { error: '太大' }); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    if (size > SYN_MAX_BYTES) return;
    let commands, knownIds = [];
    try {
      const d = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      commands = cleanCommands(d.commands);
      knownIds = cleanIds(d.knownIds);
    } catch { commands = null; }
    if (!commands) { sendJson(res, 400, { error: '格式不對' }); return; }
    const savedAt = new Date().toISOString();
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      const tmp = `${SYNONYMS_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ savedAt, knownIds, commands }, null, 1));
      fs.renameSync(tmp, SYNONYMS_FILE);
      sendJson(res, 200, { ok: true, savedAt, count: commands.length });
    } catch { sendJson(res, 500, { error: '存檔失敗' }); }
  });
}

// 音控診斷紀錄：網頁每 10 秒把新的事件（開始、停止、錯誤、聽到的字、略過的原因）送來，附加到資料資料夾的 voice-log.txt，
// 「音控有時失效」時可以事後查。只接受本機這個網頁（同 F11）；檔案超過 VOICE_LOG_MAX 就只留後半
const VOICE_LOG_FILE = path.join(CACHE_DIR, 'voice-log.txt');
const VOICE_LOG_MAX = 400 * 1024;
function voiceLogApi(req, res) {
  if (!sameLocalOrigin(req)) { sendJson(res, 403, { error: 'forbidden' }); return; }
  let size = 0;
  const chunks = [];
  req.on('data', (c) => { size += c.length; if (size <= 64 * 1024) chunks.push(c); });
  req.on('end', () => {
    if (size > 64 * 1024) { sendJson(res, 413, { error: '太大' }); return; }
    let lines;
    try { lines = JSON.parse(Buffer.concat(chunks).toString('utf8')).lines; } catch { lines = null; }
    if (!Array.isArray(lines)) { sendJson(res, 400, { error: '格式不對' }); return; }
    const text = lines.slice(0, 500).map((l) => String(l).replace(/[\r\n]+/g, ' ').slice(0, 400)).join('\n');
    try {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.appendFileSync(VOICE_LOG_FILE, `${text}\n`);
      if (fs.statSync(VOICE_LOG_FILE).size > VOICE_LOG_MAX) {
        const all = fs.readFileSync(VOICE_LOG_FILE, 'utf8');
        const keep = all.slice(Math.floor(all.length / 2));
        fs.writeFileSync(VOICE_LOG_FILE, keep.slice(keep.indexOf('\n') + 1));
      }
      sendJson(res, 200, { ok: true });
    } catch { sendJson(res, 500, { error: '寫入失敗' }); }
  });
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/api/voice-log' && req.method === 'POST') { voiceLogApi(req, res); return; }
  if (pathname === '/api/f11' && req.method === 'POST') { pressF11(req, res); return; }
  if (pathname === '/api/shutdown' && req.method === 'POST') { powerCmd(req, res, 'shutdown'); return; }
  if (pathname === '/api/shutdown-cancel' && req.method === 'POST') { powerCmd(req, res, 'cancel'); return; }
  if (pathname === '/api/quit' && req.method === 'POST') { powerCmd(req, res, 'quit'); return; }
  if (pathname === '/api/synonyms') { synonymsApi(req, res); return; }
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }

  if (pathname === '/api/config') {
    sendJson(res, 200, { observer: OBSERVER, home: HOME, hasKey: Boolean(apiKey()), version: VERSION, twTiles: TW_TILES });
    return;
  }
  if (pathname === '/api/starlink') {
    try {
      const { text, fetchedAt } = await getStarlink();
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Fetched-At': String(Math.round(fetchedAt)),
      });
      res.end(text);
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : '伺服器錯誤' });
    }
    return;
  }
  if (pathname === '/api/clouds') {
    try {
      const { image, obsTime } = await getClouds();
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Obs-Time': obsTime });
      res.end(image);
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : '伺服器錯誤' });
    }
    return;
  }
  if (pathname === '/api/kp') {
    try {
      sendJson(res, 200, await getKp());
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : '伺服器錯誤' });
    }
    return;
  }
  if (pathname === '/api/weather') {
    try {
      sendJson(res, 200, await getWeather());
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : '伺服器錯誤' });
    }
    return;
  }
  if (pathname === '/api/history') {
    sendJson(res, 200, {
      starlink: listHistory(HISTORY_DIR, '.tle.gz'),
      clouds: listHistory(CLOUDS_HISTORY_DIR, '.jpg'),
      weather: listWeatherDays(),
    });
    return;
  }
  const lunarMatch = pathname.match(/^\/api\/lunar\/(\d{4}-\d{2}-\d{2})$/);
  if (lunarMatch) {
    const t = Date.parse(`${lunarMatch[1]}T00:00:00Z`);
    if (!Number.isFinite(t) || Math.abs(t - Date.now()) > 400 * 864e5) { sendJson(res, 400, { error: '日期超出範圍' }); return; }
    try {
      sendJson(res, 200, await getLunarDay(lunarMatch[1]));
    } catch (err) {
      sendJson(res, err.status || 502, { error: err.status ? err.message : (err.message || '伺服器錯誤') });
    }
    return;
  }
  const weatherMatch = pathname.match(/^\/api\/weather\/history\/(\d{4}-\d{2}-\d{2})$/);
  if (weatherMatch) {
    const body = getWeatherDay(weatherMatch[1]);
    if (!body) { sendJson(res, 404, { error: '找不到這天的測站資料' }); return; }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store' });
    res.end(body);
    return;
  }
  const histMatch = pathname.match(/^\/api\/(starlink|clouds)\/history\/([^/]+)$/);
  if (histMatch) {
    const [, kind, name] = histMatch;
    const ok = HISTORY_NAME.test(name) && name.endsWith(kind === 'starlink' ? '.tle.gz' : '.jpg');
    if (!ok) { sendJson(res, 400, { error: '檔名不對' }); return; }
    fs.readFile(path.join(kind === 'starlink' ? HISTORY_DIR : CLOUDS_HISTORY_DIR, name), (err, data) => {
      if (err) { sendJson(res, 404, { error: '找不到這份歷史資料' }); return; }
      res.writeHead(200, kind === 'starlink'
        ? { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'max-age=86400' }
        : { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400', 'X-Obs-Time': new Date(timeOfName(name)).toISOString() });
      res.end(data);
    });
    return;
  }
  const twMatch = pathname.match(/^\/api\/twtile\/(day|night)\/(\d)\/(\d{1,2})\/(\d{1,2})\.jpg$/);
  if (twMatch) {
    const night = twMatch[1] === 'night';
    const [z, x, y] = twMatch.slice(2).map(Number);
    if (z > (night ? TW_TILES.nightMaxZ : TW_TILES.maxZ) || x >= 2 ** z || y >= 2 ** z) { sendJson(res, 400, { error: '圖塊編號不對' }); return; }
    try {
      const image = await getTwTile(night ? TW_TILES.nightLayer : TW_TILES.layer, z, x, y);
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=604800' });
      res.end(image);
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : '伺服器錯誤' });
    }
    return;
  }
  const passMatch = pathname.match(/^\/api\/passes\/(radio|visual)\/(\d{1,6})$/);
  if (passMatch) {
    try {
      sendJson(res, 200, await getPasses(passMatch[1], passMatch[2]));
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : '伺服器錯誤' });
    }
    return;
  }
  const match = pathname.match(/^\/api\/(positions|tle)\/(\d{1,6})$/);
  if (match) {
    try {
      sendJson(res, 200, await (match[1] === 'positions' ? getPositions(match[2]) : getTle(match[2])));
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : '伺服器錯誤' });
    }
    return;
  }
  if (pathname.startsWith('/api/')) { sendJson(res, 404, { error: 'Not found' }); return; }
  serveStatic(pathname, res);
});

// 啟動參數（start.cmd / start.vbs 會帶）：--open 啟動後打開瀏覽器；--gui 有問題時跳出對話框（背景執行沒有視窗可看）
const OPEN_BROWSER = process.argv.includes('--open');
const GUI = process.argv.includes('--gui');
const PAGE_URL = `http://localhost:${PORT}`;

function openBrowser() {
  const { spawn } = require('child_process');
  spawn('explorer.exe', [PAGE_URL], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

function showDialog(msg, icon) {
  if (!GUI) return;
  const { spawnSync } = require('child_process');
  // 訊息走環境變數，免得引號、中文在命令列裡出問題；TopMost 讓對話框不會躲在其他視窗後面
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; ' +
    `[void][System.Windows.Forms.MessageBox]::Show($f, $env:KOLOB_MSG, 'Satellite Tracker', 'OK', '${icon}')`],
  { windowsHide: true, env: { ...process.env, KOLOB_MSG: msg } });
}

// 誰在用這個 port：null = 沒人；{ ours, version } = 有人回應。
// 兩個位址都要試：瀏覽器的 localhost 可能先連 IPv6 的 ::1，別的程式若聽在 [::]:port，
// 我們綁 127.0.0.1 不會失敗，但瀏覽器會連到它（就是那個「Not found」）。
async function whoIsOnPort() {
  for (const host of ['127.0.0.1', '[::1]']) {
    try {
      const res = await fetch(`http://${host}:${PORT}/api/config`, { signal: AbortSignal.timeout(3000) });
      const body = await res.json().catch(() => null);
      return body && body.version && body.twTiles ? { ours: true, version: body.version } : { ours: false };
    } catch (err) {
      if (err.name === 'TimeoutError') return { ours: false }; // 連得上但不回應：也是別的程式
    }
  }
  return null;
}

function portOwner() {
  const { execFileSync } = require('child_process');
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
      `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ` +
      'ForEach-Object { $p = Get-Process -Id $_ -ErrorAction SilentlyContinue; if ($p) { "$($p.ProcessName)（PID $($p.Id)）$($p.Path)" } }'],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 }).trim();
  } catch { return ''; }
}

function portBusy(info) {
  if (info && info.ours) {
    console.log(`伺服器已經在執行了（版本 ${info.version}）：${PAGE_URL}`);
    if (info.version !== VERSION) {
      const msg = `已經有另一個版本（${info.version}）的伺服器在 ${PAGE_URL} 執行，可能是舊資料夾或開機自動啟動的那一個。\n\n` +
        `這次打開的網頁會是那個舊版。要改用這個版本（${VERSION}），請先結束舊的伺服器（見 README.md「啟動」一節），再重新啟動。`;
      console.log(msg);
      showDialog(msg, 'Information');
    }
    if (OPEN_BROWSER) openBrowser();
    process.exit(0); // 載入時就有計時器在跑，不明確結束的話這個多餘的程序會一直留著
  }
  const owner = portOwner();
  const msg = `連接埠 ${PORT} 已經被其他程式占用${owner ? `：\n${owner}` : '。'}\n\n` +
    `衛星追蹤的伺服器沒有啟動。請關掉那個程式，或在 .env 加一行 PORT=8080（換一個沒人用的號碼）再重新啟動。`;
  console.error(msg);
  showDialog(msg, 'Warning');
  process.exit(1);
}

server.on('error', async (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  portBusy(await whoIsOnPort() || { ours: false });
});

(async () => {
  const existing = await whoIsOnPort();
  if (existing) { portBusy(existing); return; }
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`奔向口拉卜 Hie to Kolob. ${VERSION}：${PAGE_URL}`);
    if (!apiKey()) console.log('尚未設定 N2YO_API_KEY，請見 README.md');
    // 開始監聽才收集：重複啟動時第二個會因 port 被占用而結束，不會兩個一起寫檔
    startCollector(CACHE_DIR);
    if (OPEN_BROWSER) openBrowser();
  });
})();
