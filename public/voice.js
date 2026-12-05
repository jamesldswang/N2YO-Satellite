// 音控：瀏覽器的語音辨識（Web Speech API，zh-TW，Chrome／Edge 才有，要網路）。
// 說「齒輪開」「月球開」「星鏈關」「打開銀河」，一句也可以講好幾個（「星座開銀河關」）。
// 不碰 app.js 的內部：直接按左側設定欄的按鈕，開／關的狀態看按鈕的 aria-pressed（或 aria-expanded、.active）。
import { DEFAULT_COMMANDS, mergeSaved } from './voice-commands.js';
import { L, isEn, setLang } from './i18n.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const $ = (id) => document.getElementById(id);

// 診斷紀錄（「音控有時突然失效」用）：開始、停止、錯誤、聽到的字、執行或略過的原因。
// 每 10 秒送到伺服器 /api/voice-log（存資料資料夾的 voice-log.txt），主控台也可以 kolobVoiceLog() 看最近的
const TAB = Math.random().toString(36).slice(2, 7); // 分辨同時開著的分頁
const recentLog = [];
let logQueue = [];
function vlog(kind, detail = '') {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  const flags = `${document.hidden ? ' hidden' : ''}${document.hasFocus() ? '' : ' blur'}`;
  const line = `${stamp} [${location.port || '-'}/${TAB}${flags}] ${kind}${detail ? ` ${detail}` : ''}`;
  recentLog.push(line);
  if (recentLog.length > 200) recentLog.shift();
  logQueue.push(line);
  if (logQueue.length > 400) logQueue = logQueue.slice(-400);
}
function flushLog(keepalive = false) {
  if (!logQueue.length) return;
  const lines = logQueue;
  logQueue = [];
  fetch('/api/voice-log', { method: 'POST', keepalive, headers: { 'Content-Type': 'application/json', 'X-Kolob': '1' }, body: JSON.stringify({ lines }) })
    .catch(() => { /* 伺服器是舊版或關了：紀錄只留在主控台 */ });
}
setInterval(flushLog, 10000);
addEventListener('pagehide', () => flushLog(true));
window.kolobVoiceLog = () => recentLog.join('\n');

// 指令和同義字：預設在 voice-commands.js，使用者在同義字設定頁（synonyms.html）改過的存在伺服器（/api/synonyms）。
// 中文、英文的說法都一直有效（中文辨識也常常聽成英文字）；顯示的正式名稱依目前的語言
let ALIASES = [];   // [說法（已正規化）, 目標, 正式名稱]，長的先比
let COMMANDS = DEFAULT_COMMANDS;
function buildAliases(cmds) {
  COMMANDS = cmds;
  ALIASES = cmds.flatMap((c) => {
    const name = (isEn ? c.en?.[0] : c.zh?.[0]) || c.zh?.[0] || c.en?.[0] || c.id;
    return [...(c.zh ?? []), ...(c.en ?? [])].map((n) => [normalize(n), c.id, name]).filter(([n]) => n);
  }).sort((a, b) => b[0].length - a[0].length);
}
async function loadSynonyms() {
  try {
    const r = await fetch('/api/synonyms', { cache: 'no-store' });
    const d = r.ok ? await r.json() : null;
    const merged = mergeSaved(d);
    if (merged) { buildAliases(merged); return; }
  } catch { /* 伺服器沒回應就用預設 */ }
  buildAliases(DEFAULT_COMMANDS);
}
// 設定頁存檔時通知這個網頁重新載入同義字
try { new BroadcastChannel('kolob-synonyms').onmessage = () => loadSynonyms(); } catch { /* 舊瀏覽器 */ }
const SCENES = ['earth-view', 'lunar-toggle', 'solar-toggle'];
// 動作，不是開關（只說名稱就執行，提示不加「切換」）
const ONCE = new Set(['speed', 'lang', 'synonyms', 'shutdown-ask', 'shutdown-confirm', 'quit-ask', 'quit-confirm', 'power-cancel', 'home', 'zoom-in', 'zoom-out', 'wheel-up', 'wheel-down', 'panel-up', 'panel-down', 'faster', 'slower', 'reset', 'read-hint', 'hush',
  'dir:0', 'dir:45', 'dir:90', 'dir:135', 'dir:180', 'dir:225', 'dir:270', 'dir:315']);

// 辨識結果偶爾是簡體字
const SIMP = { 万: '萬', 两: '兩', 点: '點', 滚: '滾', 卷: '捲', 栏: '欄', 选: '選', 变: '變', 减: '減', 开: '開', 关: '關', 链: '鏈', 齿: '齒', 轮: '輪', 云: '雲', 图: '圖', 转: '轉', 闪: '閃', 电: '電', 极: '極', 银: '銀',
  设: '設', 单: '單', 乐: '樂', 纬: '緯', 线: '線', 标: '標', 卫: '衛', 阳: '陽', 视: '視', 拟: '擬', 轨: '軌', 边: '邊', 层: '層',
  风: '風', 温: '溫', 气: '氣', 显: '顯', 启: '啟', 闭: '閉', 进: '進', 乌: '烏', 场: '場', 经: '經', 观: '觀', 动: '動', 掉: '掉',
  范: '範', 盘: '盤', 罗: '羅', 览: '覽', 号: '號', 声: '聲', 控: '控', 语: '語', 统: '統', 华: '華', 慧: '慧', 会: '會', 东: '東', 雾: '霧' };
const normalize = (t) => [...t.toLowerCase()].map((c) => SIMP[c] ?? c).join('').replace(/[\s，。、！？,!?「」'’-]|\.(?!\d)/g, ''); // 數字中間的小數點留著（1.5 萬）
buildAliases(DEFAULT_COMMANDS);
loadSynonyms();

// 英文的開／關：先換成「開」「關」再去掉空白（要用單字邊界，不然 moon、horizon 裡的 on 會被切開）
const enOnOff = (t) => t.toLowerCase()
  .replace(/\b(turn|switch)\s+(on|off)\b/g, '$2')
  .replace(/\b(on|open|show|enable)\b/g, ' 開 ')
  .replace(/\b(off|close|hide|disable)\b/g, ' 關 ');

// 「加速100」「加速模擬一千倍」「加快到 1.5 萬」：帶數字 = 直接設成那個倍速。
// 「加速一點／一下／一些」是「快一點」，不是 1 倍
const SPEED_RE = /(?:加速模擬|加速|加快|倍速)(?:到|至|成|為)?([\d.]+[十百千萬]*|[零〇一二兩三四五六七八九十百千萬](?:[零〇一二兩三四五六七八九十百千萬]|點(?=[零〇一二三四五六七八九]))*)(?!\d|[點下些])/;
// 「加速最高」「加速到最大」「加速模擬最快」：滑桿拉到最右邊（上限依畫面）
const SPEED_MAX_RE = /(?:加速模擬|加速|加快|倍速)(?:到|至|成|為)?最(?:高|大|快)(?:值|倍速|倍|速)?/;
// 英文：「speed 100」「speed up to 1000」「faster 5k」「speed 2 thousand」「100 times faster」
const SPEED_EN_RE = /(?:speedup|speed|faster|simulation|simulate|accelerate)(?:to|at|by|x)?([\d.]+)(k|thousand|hundred|million)?(?:x|times)?|([\d.]+)(k|thousand|hundred)?(?:x|times)(?:faster|speed)/;
const SPEED_MAX_EN_RE = /(?:speedup|speed|faster|simulation)(?:to|at)?(?:the)?(?:max|maximum|fastest|top|full)(?:speed)?|(?:max|maximum|top|full)(?:imum)?speed/;
const EN_UNITS = { k: 1000, thousand: 1000, hundred: 100, million: 1e6 };
const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000 };
function parseNumber(t) {
  const m = t.match(/^([\d.]+)([十百千萬]*)$/);
  if (m) return [...m[2]].reduce((v, u) => v * (UNITS[u] ?? 10000), Number(m[1]));
  if (t.includes('萬')) { // 三萬五 = 35000、一點五萬 = 15000
    const i = t.indexOf('萬'), hi = parseNumber(t.slice(0, i) || '一'), rest = t.slice(i + 1);
    return hi * 10000 + (!rest ? 0 : rest.length === 1 && rest in DIGITS ? DIGITS[rest] * 1000 : parseNumber(rest));
  }
  if (t.includes('點')) return Number(t.split('點').map((s) => (s && [...s].every((c) => c in DIGITS) ? [...s].map((c) => DIGITS[c]).join('') : parseNumber(s))).join('.'));
  if ([...t].every((c) => c in DIGITS)) return Number([...t].map((c) => DIGITS[c]).join('')); // 一〇〇
  let v = 0, d = null, unit = 1;
  for (const c of t) {
    if (c in UNITS) { v += (d ?? 1) * UNITS[c]; unit = UNITS[c]; d = null; }
    else { d = DIGITS[c]; if (d === 0) { unit = 10; d = null; } }
  }
  return v + (d ?? 0) * (unit > 10 ? unit / 10 : 1); // 一百五 = 150、一百零五 = 105
}
// 回傳 { id, name, value, re }（re = 比到的那段，切掉後才找其他指令）
function findSpeed(text) {
  const max = L('加速最高', 'speed max');
  if (SPEED_MAX_RE.test(text)) return { id: 'speed', name: max, value: Infinity, re: SPEED_MAX_RE };
  if (SPEED_MAX_EN_RE.test(text)) return { id: 'speed', name: max, value: Infinity, re: SPEED_MAX_EN_RE };
  let value = NaN, re = null;
  const m = text.match(SPEED_RE);
  if (m) { value = parseNumber(m[1]); re = SPEED_RE; }
  else {
    const e = text.match(SPEED_EN_RE);
    if (e) { value = Number(e[1] ?? e[3]) * (EN_UNITS[e[2] ?? e[4]] ?? 1); re = SPEED_EN_RE; }
  }
  return value > 0 && Number.isFinite(value) ? { id: 'speed', name: L(`加速${value}倍`, `speed ${value}x`), value, re } : null;
}

// 設定列捲動：「設定」「齒輪」（和同音誤認）後面接「上／下」就是捲動，不管後面辨識成什麼字
// （「設定上捲」常被聽成「設定上卷」「設定上傳」「設定上」，以前會變成開關設定選單）
const PANEL_RE = /(?:設定|齒輪|尺輪|持輪|次輪|齒論|吃論|赤輪|側欄|選單)(?:列表|列|欄)?(?:往|向)?(上|下)(?:捲動|捲|滾動|滾|傳|轉|面|拉)?/;
// 英文（已去空白、小寫）：settings／gear／menu／sidebar 前後有 scroll 都算（「Gear scroll down」以前被當成一般的 scroll down 轉 3D 畫面）
const PANEL_EN_RE = /(?:scroll(?:the)?)?(?:settings?|gears?|menu|sidebar)(?:list|panel|bar)?(?:scroll(?:ing)?)?(up|down)/;
const panelMatch = (t) => { const m = t.match(PANEL_RE) ?? t.match(PANEL_EN_RE); return m ? { re: m[0], up: m[1] === '上' || m[1] === 'up' } : null; };

function findTarget(text) {
  for (const [alias, id, name] of ALIASES) if (text.includes(alias)) return { id, name, alias };
  return null;
}

// 「星鏈開銀河關」→ [[星鏈, on], [銀河, off]]；「打開星鏈」的「開」在前面也可以；沒說開關就切換
// 含「關」字的關機、關閉程式指令：一般的切段會把「關機」切成「關」＋「機」，所以先整句比對（確定、取消要排在前面）
const POWER = [
  [/取消關機|不要關機|停止關機|取消關閉|不要關閉|^取消$|cancelshutdown|abortshutdown|dontshutdown|cancelquit|^cancel$/, 'power-cancel', '取消', 'cancel'],
  [/確定關機|確認關機|確定要關機|confirmshutdown|yesshutdown/, 'shutdown-confirm', '確定關機', 'confirm shutdown'],
  [/確定關閉|確認關閉|確定結束|確認結束|confirmquit|confirmclose|confirmexit|yesquit/, 'quit-confirm', '確定關閉', 'confirm quit'],
  [/關閉程式|關掉程式|結束程式|離開程式|程式關|關閉這個程式|關閉系統|關掉系統|結束系統|離開系統|系統關閉|系統關|關系統|closesystem|closethesystem|exitsystem|exitthesystem|quitsystem|quitapp|exitapp|closeapp|closeprogram|quitprogram|exitprogram/, 'quit-ask', '關閉程式', 'quit app'],
  [/關機|關閉電腦|關掉電腦|關電腦|電腦關|shutdown|shutdowncomputer|turnoffcomputer|turnoffthecomputer/, 'shutdown-ask', '關機', 'shutdown'],
];

export function parse(raw) {
  for (const [re, id, zh, en] of POWER) if (re.test(normalize(raw))) return [{ id, name: L(zh, en), act: 'toggle' }];
  const parts = normalize(enOnOff(raw)).split(/(開啟|打開|開|關閉|關掉|關)/);
  const cmds = [];
  let pending = null;
  for (let i = 0; i < parts.length; i += 2) {
    // 加速＋數字後面可以再接別的指令（「加速200星座開」）
    const speed = findSpeed(parts[i]);
    if (speed) { const { re, ...c } = speed; cmds.push({ ...c, act: 'toggle' }); parts[i] = parts[i].replace(re, ''); }
    const pm = panelMatch(parts[i]);
    if (pm) {
      const id = pm.up ? 'panel-up' : 'panel-down';
      cmds.push({ id, name: L(id === 'panel-up' ? '設定上捲' : '設定下捲', id === 'panel-up' ? 'settings scroll up' : 'settings scroll down'), act: 'toggle' });
      parts[i] = parts[i].replace(pm.re, '');
    }
    const t = findTarget(parts[i]);
    const word = parts[i + 1];
    const act = word ? (word.includes('開') ? 'on' : 'off') : null;
    // 前面已經有一個還沒用掉的開／關（「打開銀河」「turn off constellations and show …」），這段用它，
    // 後面的開／關留給下一段；不然用後面的（「星鏈開銀河關」）
    if (t) {
      if (pending) { cmds.push({ ...t, act: pending }); pending = act; }
      else { cmds.push({ ...t, act: act ?? 'toggle' }); pending = null; }
    } else if (act) pending = act;
  }
  return cmds;
}

// 執行一個指令；回傳 true 表示有對應的按鈕（就算狀態本來就是那樣）
// c.state 記執行後的狀態（on／off），提示才能顯示「開」「關」，不是「切換」
function apply(c) {
  const { id, act } = c;
  const set = (on) => { c.state = on ? 'on' : 'off'; return true; };
  if (id === 'voice') { if (act !== 'on') setVoice(false); return set(act === 'on'); }
  if (id === 'fullscreen') { const full = isBrowserFull(); fullscreen(act); return set(act === 'toggle' ? !full : act === 'on'); }
  if (id.startsWith('shutdown-') || id.startsWith('quit-') || id === 'power-cancel') { power(id); return true; }
  if (id === 'zoom-in' || id === 'zoom-out') { zoom(id === 'zoom-in' ? -1 : 1); return true; }
  // 滾輪上／下：像滑鼠滾輪轉 3 格（比「放大／縮小」小一點）；滾輪往上 = 拉近
  if (id === 'wheel-up' || id === 'wheel-down') { zoom(id === 'wheel-up' ? -1 : 1, 3, 100); return true; }
  // 設定上捲／下捲：左側設定列像滑鼠滾輪轉 3 格（合成的滾輪事件不會真的捲動，所以直接捲）；收起時先展開
  if (id === 'panel-up' || id === 'panel-down') {
    setTextOn(true);
    if ($('bar').classList.contains('collapsed')) $('settings-toggle').click();
    $('bar-tools').scrollBy({ top: id === 'panel-up' ? -300 : 300, behavior: 'smooth' });
    return true;
  }
  if (id === 'home') return Boolean(window.kolob?.goHome());
  // 語言：說「英文／English」換英文、「中文／Chinese」換中文，「語言」切換（會重新整理頁面）
  if (id === 'lang') {
    const a = c.alias ?? '';
    const next = /英文|english/.test(a) ? 'en' : /中文|chinese/.test(a) ? 'zh' : isEn ? 'zh' : 'en';
    setTimeout(() => setLang(next), 900); // 先讓提示顯示一下
    return true;
  }
  if (id === 'synonyms') {
    const w = window.open('synonyms.html', '_blank');
    if (!w) setTimeout(() => toast(L('🎤 瀏覽器擋住了新分頁：請按側欄的「同義字」', '🎤 The browser blocked the new tab: press "Synonyms" in the sidebar'), 'err', 5000), 0);
    return true;
  }
  if (id.startsWith('dir:')) {
    const r = window.kolob?.faceDir(Number(id.slice(4)));
    setTimeout(() => toast(r ? `🎤 ${r}` : L('🎤 方位只能在「仰望」時用（先說「仰望」）', '🎤 Directions only work in the sky view (say "look up" first)'), r ? 'ok' : 'err', 3500), 0);
    return true;
  }
  if (id === 'speed') {
    const r = window.kolob?.simSet(c.value);
    if (r) setTimeout(() => toast(`🎤 ${r}`, 'ok'), 0);
    return Boolean(r);
  }
  if (id === 'faster' || id === 'slower') {
    const r = window.kolob?.simStep(id === 'faster' ? 2 : 0.5);
    if (r) setTimeout(() => toast(`🎤 ${r}`, 'ok'), 0);
    return Boolean(r);
  }
  if (id === 'read-hint') { if (act === 'off') hush(); else readHint(); return true; }
  if (id === 'hush') { hush(); return true; }
  if (id === 'text') { const on = act === 'toggle' ? document.body.classList.contains('text-off') : act === 'on'; setTextOn(on); return set(on); }
  if (id.startsWith('view:')) {
    let v = id.slice(5);
    if (act === 'off') v = v === 'sky' ? 'space' : 'sky';
    document.querySelector(`[data-view="${v}"]`)?.click();
    return set(act !== 'off');
  }
  const b = $(id);
  if (!b || b.disabled) return false;
  if (SCENES.includes(id)) {
    const active = b.classList.contains('active');
    if (act === 'off') { if (active && id !== 'earth-view') $('earth-view').click(); }
    else if (!active) b.click();
    return set(act !== 'off');
  }
  const pressed = () => (id === 'replay-toggle' ? document.body.classList.contains('replaying')
    : (b.getAttribute('aria-pressed') ?? b.getAttribute('aria-expanded')) === 'true');
  const attr = b.getAttribute('aria-pressed') ?? b.getAttribute('aria-expanded');
  let cur = attr == null ? null : attr === 'true';
  if (id === 'replay-toggle') cur = document.body.classList.contains('replaying');
  if (cur == null) { if (act !== 'off') b.click(); return set(act !== 'off'); }
  const want = act === 'toggle' ? !cur : act === 'on';
  if (want !== cur) b.click();
  set(pressed()); // 按完再讀一次按鈕（有些按鈕在某些畫面按了不會變）
  // 彩虹：說明在哪個方向，或為什麼現在看不到（太陽太高、晚上）
  if (id === 'rainbow-toggle' && want) {
    const note = window.kolob?.rainbowNote();
    if (note) setTimeout(() => toast(`🎤 ${note}`, 'ok', 6000), 0);
  }
  return true;
}

// 念跑馬燈：speechSynthesis 用溫柔的女聲（台灣國語優先）念提示列的文字。
// 念的時候麥克風會聽到自己的聲音，所以朗讀中（和念完 1 秒內）只接受「安靜」之類的停止指令。
// Chrome 一句太長（約 15 秒以上）會念到一半停掉、而且不觸發 onend，以前因此一直當成「朗讀中」、音控全部失效：
// 現在分成短句排隊念，「朗讀中」直接看 speechSynthesis.speaking
// Edge 的線上自然語音名稱是中文（曉臻 = HsiaoChen、曉雨 = HsiaoYu），本機語音是英文（Yating、Hanhan）
const FEMALE = [/曉臻|HsiaoChen/i, /曉雨|HsiaoYu/i, /Yating/i, /Hanhan/i, /Google 國語/, /晓晓|Xiaoxiao/i, /晓伊|Xiaoyi/i, /Huihui/i, /Yaoyao/i, /Google 普通话/, /Tingting/i, /Meijia/i];
const MALE = /Zhiwei|YunJhe|Yunxi|Yunyang|Kangkang|Yunjian|雲哲|云希|云健|云扬|云夏|雲龍/i;
let speakingUntil = 0;
let utterLeft = 0;      // 自己排隊、還沒念完的段數（不看別人的 speechSynthesis）
let speakDeadline = 0;  // 最晚應該念完的時間：過了還說在念就是卡住了
const FEMALE_EN = [/Aria/i, /Jenny/i, /Ava/i, /Emma/i, /Michelle/i, /Zira/i, /Google US English/i, /Samantha/i];
function pickVoice() {
  const voices = speechSynthesis.getVoices();
  if (isEn) {
    for (const re of FEMALE_EN) { const v = voices.find((x) => re.test(x.name) && /^en/i.test(x.lang)); if (v) return v; }
    return voices.find((v) => /^en[-_]US/i.test(v.lang)) ?? voices.find((v) => /^en/i.test(v.lang)) ?? null;
  }
  for (const re of FEMALE) { const v = voices.find((x) => re.test(x.name)); if (v) return v; }
  return voices.find((v) => /zh[-_]TW/i.test(v.lang) && !MALE.test(v.name))
    ?? voices.find((v) => /^zh/i.test(v.lang) && !MALE.test(v.name)) ?? null;
}
const speakable = (t) => t.replace(/・/g, '，').replace(/°/g, '度').replace(/(\d)\s*km\b/g, '$1 公里').replace(/×/g, '倍')
  .replace(/＋/g, '加').replace(/／/g, '或').replace(/CC BY 4\.0/g, '').replace(/[（(]\s*[)）]/g, '');
function readHint() {
  if (!window.speechSynthesis) { toast(L('🔈 這個瀏覽器不能念文字', '🔈 This browser cannot read text aloud'), 'err'); return; }
  const text = $('hint')?.textContent.trim();
  if (!text) { toast(L('🔈 跑馬燈現在沒有文字', '🔈 The hint bar is empty'), 'err'); return; }
  speechSynthesis.cancel();
  const v = pickVoice();
  // 依標點切成 60 字以內的段落排隊念
  const chunks = [];
  for (const part of speakable(text).split(/(?<=[，。；])/)) {
    if (chunks.length && (chunks.at(-1) + part).length <= 60) chunks[chunks.length - 1] += part;
    else chunks.push(part);
  }
  for (const c of chunks.filter((c) => c.trim())) {
    const u = new SpeechSynthesisUtterance(c);
    if (v) u.voice = v;
    u.lang = v?.lang ?? L('zh-TW', 'en-US');
    u.rate = 0.92; // 慢一點、音調稍高一點比較溫柔
    u.pitch = 1.1;
    u.volume = 1;
    u.onend = u.onerror = () => { utterLeft = Math.max(0, utterLeft - 1); speakingUntil = performance.now() + 1000; };
    speechSynthesis.speak(u);
    utterLeft++;
  }
  speakingUntil = performance.now() + 1500; // speechSynthesis.speaking 還沒變 true 之前
  speakDeadline = performance.now() + text.length * 400 + 10000; // 約每秒 2.5 字，再多給 10 秒
  vlog('read-hint', `${utterLeft} 段 ${text.length} 字`);
  setTimeout(() => toast(`🔈 ${v ? v.name.replace(/^Microsoft\s*/, '').replace(/\s*(Online|-).*$/, '') : L('預設聲音', 'default voice')}${L(' 念跑馬燈中…（說「安靜」停止）', ' reading the hint… (say "quiet" to stop)')}`, 'ok', 4000), 0);
}
function hush() { window.speechSynthesis?.cancel(); utterLeft = 0; speakingUntil = performance.now() + 500; }
// 朗讀中：自己還有沒念完的段落、而且瀏覽器也說在念。Edge 的線上語音偶爾念完了 speaking 還一直是 true，
// 以前會讓音控整個沒反應（只接受「安靜」），現在超過預計時間就當成卡住、取消掉
function speaking() {
  const now = performance.now();
  if (now < speakingUntil) return true;
  if (utterLeft > 0 && window.speechSynthesis?.speaking) {
    if (now < speakDeadline) return true;
    vlog('speak-stuck', `還剩 ${utterLeft} 段，取消朗讀`);
    window.speechSynthesis.cancel();
    utterLeft = 0;
  }
  return false;
}
// 有些瀏覽器的聲音清單是非同步載入的
window.speechSynthesis?.addEventListener?.('voiceschanged', () => {});

// 文字關：畫面上除了 ⚙ 以外的文字全部藏起來（衛星和地名標籤、星座名稱、側欄、清單、跑馬燈、鏡頭高度、出處…），
// 只看畫面。不記在瀏覽器裡（重新整理就回來）；說「文字開」或按 ⚙ 恢復
function setTextOn(on) { document.body.classList.toggle('text-off', !on); }
$('settings-toggle')?.addEventListener('click', () => setTextOn(true), true);

// 放大／縮小：在畫面中央送幾次滾輪事件，每個畫面（太空俯瞰、仰望、月球、太陽系、行星仰望）都用自己原本的滾輪縮放。
// OrbitControls 依 deltaY 大小縮放（250 ≈ 0.88 倍距離），仰望改視野不看大小（每次 0.88／0.92 倍）
const ZOOM_TICKS = 5;
function zoom(dir, ticks = ZOOM_TICKS, delta = 250) {
  const c = $('scene');
  if (!c) return;
  const r = c.getBoundingClientRect();
  for (let i = 0; i < ticks; i++) {
    setTimeout(() => c.dispatchEvent(new WheelEvent('wheel', {
      deltaY: dir * delta, deltaMode: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true,
    })), i * 60);
  }
}

// 全螢幕（效果同 F11）：網頁自己不能進入全螢幕（Fullscreen API 要點擊當下，語音和模擬的點擊都不算），
// 所以請本機伺服器按一下真的 F11（server.js 的 /api/f11，Windows SendKeys）——瀏覽器本身的全螢幕，和自己按 F11 一樣。
// 只在這個網頁是焦點視窗時才送（F11 會送到最前面的視窗）。伺服器按不了（不是 Windows 等）才退回
// Fullscreen API：被擋時改成「下一次點畫面或按鍵就進入」
const isBrowserFull = () => Boolean(document.fullscreenElement)
  || (Math.abs(innerHeight - screen.height) <= 2 && Math.abs(innerWidth - screen.width) <= 2);
let fsArmed = false;
async function pressF11() {
  try {
    const r = await fetch('/api/f11', { method: 'POST', headers: { 'X-Kolob': '1' } });
    return r.ok;
  } catch { return false; }
}
async function fullscreen(act) {
  const cur = isBrowserFull();
  const want = act === 'toggle' ? !cur : act === 'on';
  if (want === cur) return;
  if (!want && document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
  if (!document.hasFocus()) { toast(L('🎤 這個網頁不是最前面的視窗，不按 F11（先點一下網頁）', '🎤 This page is not the foreground window, F11 not sent (click the page first)'), 'err', 5000); return; }
  if (await pressF11()) return;
  if (!want) { toast(L('🎤 按 F11 或 Esc 離開全螢幕', '🎤 Press F11 or Esc to leave full screen'), 'err', 5000); return; }
  document.documentElement.requestFullscreen?.().catch(() => {
    if (fsArmed) return;
    fsArmed = true;
    toast(L('🎤 瀏覽器規定要點一下才能全螢幕：點畫面任何地方（或按任一鍵）', '🎤 The browser needs a click for full screen: click anywhere (or press a key)'), 'err', 8000);
    const go = () => {
      fsArmed = false;
      removeEventListener('pointerdown', go, true);
      removeEventListener('keydown', go, true);
      document.documentElement.requestFullscreen?.().catch(() => {});
      $('voice-toast').hidden = true;
    };
    addEventListener('pointerdown', go, true);
    addEventListener('keydown', go, true);
  });
}

// 關機／關閉程式：兩段確認。先說「關機」（或「關閉程式」）跳出確認框，10 秒內說「確定關機」（「確定關閉」）
// 或按確認框的按鈕才執行；沒確認就取消，聽錯一句不會關機。關機是 server.js 的 shutdown /s /t 60，
// 倒數 60 秒內說「取消關機」或按「取消」可以取消（shutdown /a）。關閉程式：伺服器按 Ctrl+W 關掉網頁後結束
const CONFIRM_MS = 10000;
let powerAsk = null;   // { kind: 'shutdown' | 'quit', until, timer }
let shutdownAt = 0;    // 已排定關機的時間（performance.now）
let powerTick = 0;
function powerBox() {
  let box = $('power-box');
  if (!box) {
    box = document.createElement('div');
    box.id = 'power-box';
    box.setAttribute('role', 'alertdialog');
    box.innerHTML = '<p class="msg"></p><p class="sub"></p><div class="btns"><button type="button" class="ok"></button><button type="button" class="no"></button></div>';
    box.querySelector('.no').textContent = L('取消', 'Cancel');
    box.querySelector('.ok').addEventListener('click', () => power(powerAsk?.kind === 'quit' ? 'quit-confirm' : 'shutdown-confirm'));
    box.querySelector('.no').addEventListener('click', () => power('power-cancel'));
    document.body.append(box);
  }
  return box;
}
function showPower(msg, sub, okText) {
  const box = powerBox();
  box.querySelector('.msg').textContent = msg;
  box.querySelector('.sub').textContent = sub;
  const ok = box.querySelector('.ok');
  ok.hidden = !okText;
  ok.textContent = okText ?? '';
  box.hidden = false;
}
function hidePower() { const box = $('power-box'); if (box) box.hidden = true; }
async function postPower(path) {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'X-Kolob': '1' } });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
async function power(id) {
  const now = performance.now();
  if (id === 'shutdown-ask' || id === 'quit-ask') {
    const kind = id === 'shutdown-ask' ? 'shutdown' : 'quit';
    clearTimeout(powerAsk?.timer);
    powerAsk = { kind, until: now + CONFIRM_MS, timer: setTimeout(() => { powerAsk = null; hidePower(); toast(L('🎤 沒有確認，取消了', '🎤 Not confirmed, cancelled'), 'ok'); }, CONFIRM_MS) };
    if (kind === 'shutdown') showPower(L('要關閉電腦嗎？', 'Shut down the computer?'), L('10 秒內說「確定關機」或按下面的按鈕；沒確認就取消', 'Say "confirm shutdown" or press the button within 10 s; otherwise it is cancelled'), L('確定關機', 'Confirm shutdown'));
    else showPower(L('要關閉這個程式嗎？', 'Quit this app?'), L('會關掉這個網頁、停止伺服器（背景資料收集也會停）。10 秒內說「確定關閉」或按下面的按鈕', 'Closes this page and stops the server (background data collection stops too). Say "confirm quit" or press the button within 10 s'), L('確定關閉', 'Confirm quit'));
    return;
  }
  if (id === 'power-cancel') {
    clearTimeout(powerAsk?.timer);
    powerAsk = null;
    if (shutdownAt) {
      clearInterval(powerTick);
      shutdownAt = 0;
      const r = await postPower('/api/shutdown-cancel');
      showPower(r ? L('已取消關機', 'Shutdown cancelled') : L('取消失敗：請在命令列執行 shutdown /a', 'Cancel failed: run shutdown /a in a command prompt'), '', null);
      setTimeout(hidePower, 3000);
    } else hidePower();
    return;
  }
  // 確定：要先問過、而且還在 10 秒內，類型也要對
  const kind = id === 'shutdown-confirm' ? 'shutdown' : 'quit';
  if (!powerAsk || powerAsk.kind !== kind || now > powerAsk.until) {
    // 延到下一輪：handle() 執行完會再蓋一次「聽到什麼」的提示
    setTimeout(() => toast(L(`🎤 要先說「${kind === 'shutdown' ? '關機' : '關閉程式'}」，再說「確定」`, `🎤 Say "${kind === 'shutdown' ? 'shutdown' : 'quit app'}" first, then confirm`), 'err', 4000), 0);
    return;
  }
  clearTimeout(powerAsk.timer);
  powerAsk = null;
  if (!document.hasFocus() && kind === 'quit') { showPower(L('這個網頁不是最前面的視窗', 'This page is not the foreground window'), L('先點一下網頁再說一次', 'Click the page and say it again'), null); setTimeout(hidePower, 4000); return; }
  if (kind === 'quit') {
    const r = await postPower('/api/quit');
    showPower(r ? L('程式關閉中…', 'Quitting…') : L('關閉失敗（伺服器沒有回應）', 'Quit failed (no response from the server)'), r ? L('網頁和伺服器都會關掉；要再開請執行 start.cmd', 'The page and server will close; run start.cmd to start again') : '', null);
    if (!r) setTimeout(hidePower, 4000);
    return;
  }
  const r = await postPower('/api/shutdown');
  if (!r) { showPower(L('關機失敗', 'Shutdown failed'), L('伺服器沒有回應，或不是 Windows', 'No response from the server, or not Windows'), null); setTimeout(hidePower, 4000); return; }
  shutdownAt = performance.now() + r.seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((shutdownAt - performance.now()) / 1000));
    showPower(L(`${left} 秒後關機`, `Shutting down in ${left} s`), L('說「取消關機」或按「取消」；沒存檔的程式 Windows 會等你處理', 'Say "cancel shutdown" or press Cancel; Windows waits for unsaved programs'), null);
  };
  tick();
  clearInterval(powerTick);
  powerTick = setInterval(tick, 500);
}

// 畫面上方的小提示：聽到什麼、做了什麼
let toastTimer = 0;
function toast(text, kind = '', ms = 2500) {
  const el = $('voice-toast');
  if (!el) return;
  el.textContent = text;
  el.className = kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, kind === 'interim' ? 4000 : ms); // 暫定的字一直沒有最後結果時也會消失
}

// 測試用、也可以從主控台呼叫：runCommand('星鏈開齒輪開')
export const runCommand = (text) => handle([text]);

function handle(alternatives) {
  for (const alt of alternatives) {
    let cmds = parse(alt);
    // 朗讀中麥克風聽到的多半是自己念的字，只接受停止
    if (speaking()) {
      const n = cmds.length;
      cmds = cmds.filter((c) => c.id === 'hush' || (c.id === 'read-hint' && c.act === 'off'));
      if (n > cmds.length) vlog('ignored-speaking', alt);
    }
    if (!cmds.length) continue;
    const done = cmds.filter(apply);
    vlog('run', `${alt} → ${cmds.map((c) => `${c.id}:${c.act}${done.includes(c) ? '' : '(按鈕不能用)'}`).join(' ')}`);
    const verb = isEn ? { on: ' on', off: ' off', toggle: ' toggled' } : { on: '開', off: '關', toggle: '切換' };
    toast(`🎤 ${alt}　→　${done.map((c) => `${c.name}${ONCE.has(c.id) && c.act === 'toggle' ? '' : verb[c.state ?? c.act]}`).join(L('、', ', ')) || L('按鈕不能用', 'button unavailable')}`, done.length ? 'ok' : 'err');
    return;
  }
  if (speaking()) return;
  vlog('not-understood', alternatives.join(' | '));
  toast(`🎤 ${alternatives[0]}　${L('（聽不懂，例如說「星鏈開」「月球開」「齒輪關」）', '(not understood; try "Starlink on", "moon", "settings off")')}`, 'err');
}

let rec = null;
let on = false;
let listening = false;   // 麥克風真的在聽（onstart 到 onend）
let everStarted = false; // 成功開始過（之後的 not-allowed 多半是暫時的，例如分頁在背景）
let retryMs = 300;
let lastEvent = 0;       // 最後一次聽到聲音／結果的時間（看門狗用）
let lastTry = 0;
let restartTimer = 0;
let session = 0;         // 每次重新開始聽 +1，結果的編號才不會跟上一輪混在一起
const executed = new Map(); // `${session}:${結果編號}` → 已經執行的指令數（暫定結果先執行的部分，最後結果不重複執行）
let interimTimer = 0;
const speedDone = new Map(); // 同上的 key → 這段話已經設過的倍速（先聽到「加速」「加速1」，後來變成「加速100」要改成 100）
const lastSpeed = (cmds) => cmds.findLast((c) => c.id === 'speed') ?? null;

function setListening(v) {
  listening = v;
  document.body.classList.toggle('voice-listening', v);
}

// 把指令組回一句話（「星鏈開銀河關」暫定時先執行了星鏈開，最後結果只剩「銀河關」要執行）
const cmdsText = (cmds) => cmds.map((c) => `${c.name}${c.act === 'on' ? L('開', ' on') : c.act === 'off' ? L('關', ' off') : ''}`).join(' ');

// 執行一段話裡還沒執行過的指令
function runFrom(key, alternatives) {
  const n = executed.get(key) ?? 0;
  if (n === 0) {
    const best = alternatives.find((a) => parse(a).length);
    executed.set(key, best ? parse(best).length : 0);
    speedDone.set(key, best ? lastSpeed(parse(best))?.value : undefined);
    handle(best ? [best] : alternatives);
    return;
  }
  const first = parse(alternatives.find((a) => parse(a).length) ?? '');
  const sp = lastSpeed(first.slice(0, n));
  if (sp && sp.value !== speedDone.get(key)) { speedDone.set(key, sp.value); handle([sp.name]); }
  for (const alt of alternatives) {
    const cmds = parse(alt);
    if (cmds.length > n) { executed.set(key, cmds.length); handle([cmdsText(cmds.slice(n))]); return; }
  }
  vlog('skip-done', `${alternatives[0]}（這段話已執行過 ${n} 個指令）`);
}

// 自己呼叫 abort()／stop() 時設 true：之後的 aborted 錯誤是自己造成的。不是自己造成的 aborted
// 多半是另一個分頁（或另一個網址，例如 8000 和 8001 同時開著）開始聽，把這邊踢掉了
let selfStop = false;
function stopRec(how = 'abort') {
  if (!rec) return;
  selfStop = true;
  try { rec[how](); } catch { /* 已經停了 */ }
}
let quickRestart = false; // 執行完指令自己結束這一段，馬上重新開始

function makeRec() {
  if (rec) { rec.onend = rec.onerror = rec.onresult = rec.onstart = null; stopRec(); }
  setListening(false);
  rec = new SR();
  rec.lang = L('zh-TW', 'en-US'); // 英文介面聽英文（中文的說法也還是比得到，例如辨識成拼音以外的英文字）
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 3;
  rec.onstart = () => { session++; selfStop = false; setListening(true); everStarted = true; lastEvent = performance.now(); vlog('start', `session ${session} ${rec.lang}`); };
  rec.onaudiostart = rec.onsoundstart = rec.onspeechstart = () => { lastEvent = performance.now(); };
  rec.onresult = (e) => {
    lastEvent = performance.now();
    retryMs = 300;
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      const key = `${session}:${i}`;
      if (r.isFinal) {
        clearTimeout(interimTimer);
        const alts = [...r].map((a) => a.transcript.trim()).filter(Boolean);
        vlog('final', alts.join(' | '));
        runFrom(key, alts);
        continue;
      }
      // 暫定結果：有背景音樂、雷聲時，瀏覽器常常一直等不到「說完了」，最後結果遲遲不來。
      // 暫定的文字停住 0.7 秒、而且是明確的指令（有說開／關，或是放大、回家這類動作）就先執行
      const t = r[0].transcript.trim();
      if (!speaking()) toast(`🎤 ${t}…`, 'interim');
      const clear = parse(t).filter((c) => c.act !== 'toggle' || ONCE.has(c.id));
      const sp = lastSpeed(clear);
      if (clear.length > (executed.get(key) ?? 0) || (sp && sp.value !== speedDone.get(key))) {
        clearTimeout(interimTimer);
        interimTimer = setTimeout(() => {
          vlog('interim', t);
          runFrom(key, [t]);
          // 執行完就結束這一段、重新開始：不然之後說的話會接在同一段裡，前面的字又一直被改寫，
          // 「已經執行過幾個指令」對不上，新的指令會被當成執行過而跳過（以前「有時失效」的原因之一）
          endSegment('after-interim');
        }, 700);
      } else if (t.length > 60) endSegment('long-interim'); // 背景音樂被一直聽成字，越接越長
    }
  };
  rec.onerror = (e) => {
    lastEvent = performance.now();
    if (e.error !== 'no-speech' && !(e.error === 'aborted' && selfStop)) vlog('error', e.error);
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      if (!everStarted) {
        setVoice(false);
        toast(L('🎤 麥克風被瀏覽器擋住了：網址列左邊的鎖頭 → 允許麥克風，再按一次「音控」', '🎤 The microphone is blocked: click the lock icon left of the address bar → allow microphone, then press Voice again'), 'err', 6000);
      } else retryMs = 3000; // 用過了才被擋，多半是分頁在背景，等一下再試
    } else if (e.error === 'network') {
      retryMs = 5000;
      toast(L('🎤 語音辨識要連網路（Chrome／Edge 用線上服務），5 秒後重試', '🎤 Speech recognition needs the internet; retrying in 5 s'), 'err');
    } else if (e.error === 'audio-capture') {
      retryMs = 5000;
      toast(L('🎤 抓不到麥克風（被其他程式占用或拔掉了？），5 秒後重試', '🎤 No microphone (in use by another app or unplugged?); retrying in 5 s'), 'err');
    } else if (e.error === 'aborted' && !selfStop && !document.hasFocus()) {
      // 被別的分頁搶走了，而且這邊不是正在用的視窗：讓給它，回到這個視窗時再接回來（不然兩邊一直互搶，都斷斷續續）
      yieldVoice('aborted-by-other');
    }
    // no-speech（一陣子沒人說話）、自己的 aborted 不用處理，onend 會接著重新開始
  };
  // 瀏覽器安靜一陣子、或連線一段時間就會自己停，開著的話重新開始聽
  rec.onend = () => {
    setListening(false);
    selfStop = false;
    vlog('end');
    if (quickRestart) { quickRestart = false; scheduleRestart(30); } else scheduleRestart();
  };
}
function endSegment(why) {
  if (!listening) return;
  vlog('segment-end', why);
  quickRestart = true;
  stopRec('stop'); // stop 會先送出最後結果（已執行的不會重複）再 onend
}

// 同時開好幾個分頁（或 8000、8001 兩個網址）時，瀏覽器一次只讓一個分頁聽：只讓正在用的視窗聽，其他的讓出來。
// 同網址的分頁用 BroadcastChannel 互相通知；不同網址收不到，就靠上面「被踢掉時不是焦點視窗就讓出」
let yielded = false;
const voiceChan = (() => { try { return new BroadcastChannel('kolob-voice'); } catch { return null; } })();
function claimVoice() { yielded = false; voiceChan?.postMessage({ type: 'claim', tab: TAB }); }
function yieldVoice(why) {
  if (yielded) return;
  yielded = true;
  vlog('yield', why);
  clearTimeout(restartTimer);
  stopRec();
  setListening(false);
  toast(L('🎤 音控交給另一個分頁了（回到這個視窗會自動接回來）', '🎤 Voice moved to another tab (it comes back when you return to this window)'), 'err', 5000);
}
function resumeVoice(why) {
  if (!on || !yielded) return;
  vlog('resume', why);
  claimVoice();
  scheduleRestart(0);
}
if (voiceChan) {
  voiceChan.onmessage = (e) => {
    const m = e.data;
    if (!on || m?.tab === TAB) return;
    if (m.type === 'claim') yieldVoice(`claim ${m.tab}`);
    else if (m.type === 'release') resumeVoice(`release ${m.tab}`);
  };
  addEventListener('pagehide', () => { if (on && !yielded) voiceChan.postMessage({ type: 'release', tab: TAB }); });
}
addEventListener('focus', () => { if (on && yielded) resumeVoice('focus'); else if (on) claimVoice(); });

function scheduleRestart(ms = retryMs) {
  clearTimeout(restartTimer);
  if (!on || yielded) return;
  restartTimer = setTimeout(() => {
    if (!on || yielded || listening || document.hidden) return; // 分頁在背景時等回到前景（visibilitychange）
    lastTry = performance.now();
    try { rec.start(); } catch (err) {
      // 舊的辨識物件卡住了（InvalidStateError 之類）：整個換新的
      vlog('start-failed', err?.name ?? '');
      makeRec();
      try { rec.start(); } catch { /* 看門狗會再試 */ }
    }
  }, ms);
}

// 看門狗：開著卻沒在聽（重新開始失敗、onend 沒觸發）就重來；在聽但 40 秒沒有任何聲音事件就重開一輪
setInterval(() => {
  if (!on || !rec || yielded || document.hidden) return;
  const now = performance.now();
  if (!listening && now - lastTry > 4000) { vlog('watchdog', 'not listening'); scheduleRestart(0); }
  else if (listening && now - lastEvent > 40000) { lastEvent = now; vlog('watchdog', 'silent 40 s'); stopRec(); }
}, 2000);
document.addEventListener('visibilitychange', () => {
  vlog(document.hidden ? 'hidden' : 'visible');
  if (on && !document.hidden && !listening) { if (yielded && document.hasFocus()) resumeVoice('visible'); else scheduleRestart(0); }
});

export function setVoice(next) {
  if (next && !SR) { toast(L('🎤 這個瀏覽器不支援語音辨識，請用 Chrome 或 Edge', '🎤 This browser has no speech recognition; use Chrome or Edge'), 'err'); next = false; }
  on = next;
  localStorage.setItem('voice-enabled', on ? '1' : '0');
  $('voice-toggle')?.setAttribute('aria-pressed', String(on));
  document.body.classList.toggle('voice-on', on);
  clearTimeout(restartTimer);
  vlog(on ? 'voice-on' : 'voice-off', navigator.userAgent.match(/Edg\/[\d.]+|Chrome\/[\d.]+/)?.[0] ?? '');
  if (on) {
    retryMs = 300;
    if (!rec) makeRec();
    claimVoice();
    scheduleRestart(0);
    toast(L('🎤 音控開了：說「齒輪開」「月球開」「星鏈關」…', '🎤 Voice on: say "settings on", "moon", "Starlink off"…'), 'ok');
  } else if (rec) {
    rec.onend = null;
    stopRec();
    rec = null;
    if (!yielded) voiceChan?.postMessage({ type: 'release', tab: TAB });
    yielded = false;
    setListening(false);
  }
}

const btn = $('voice-toggle');
if (btn) {
  if (!SR) btn.title += L('（這個瀏覽器不支援，請用 Chrome 或 Edge）', ' (not supported in this browser; use Chrome or Edge)');
  btn.addEventListener('click', () => setVoice(!on));
}
const q = new URLSearchParams(location.search).get('voice');
if (q === '1' || (q !== '0' && localStorage.getItem('voice-enabled') === '1')) setVoice(true);
