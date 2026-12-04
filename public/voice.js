// 音控：瀏覽器的語音辨識（Web Speech API，zh-TW，Chrome／Edge 才有，要網路）。
// 說「齒輪開」「月球開」「星鏈關」「打開銀河」，一句也可以講好幾個（「星座開銀河關」）。
// 不碰 app.js 的內部：直接按左側設定欄的按鈕，開／關的狀態看按鈕的 aria-pressed（或 aria-expanded、.active）。
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const $ = (id) => document.getElementById(id);

// 設定列捲動的說法：「設定上捲」「設定往上捲」「側欄向上捲動」「設定滾輪上」…（比單獨的「設定」「向上捲動」長，會先比到）
const panelScroll = (d) => ['設定', '設定列', '設定欄', '設定列表', '側欄', '選單', '齒輪'].flatMap((p) =>
  [`${d}捲`, `往${d}捲`, `向${d}捲`, `${d}滾`, `往${d}滾`, `向${d}滾`, `滾輪${d}`, `滾輪往${d}`, `滾輪向${d}`, `捲${d}`, `往${d}`, `向${d}`].map((s) => p + s));

// [目標, 說法…]。比對時長的說法先比（「衛星雲圖」不會被當成「衛星」），也收錄常見的同音誤認
const TARGETS = [
  ['settings-toggle', '齒輪', '設定', '選單', '側欄', '尺輪', '持輪', '次輪', '齒論', '吃論', '赤輪'],
  ['panel-toggle', '衛星清單', '追蹤清單', '清單', '列表'],
  ['earth-view', '地球'],
  ['lunar-toggle', '月球', '月亮'],
  ['solar-toggle', '太陽系'],
  ['view:space', '太空俯瞰', '俯瞰', '太空'],
  ['view:sky', '仰望', '看天空', '天空'],
  ['reset', '重置視角', '重置', '重設'],
  ['starlink-toggle', '星鏈', '星鍊', '星練', '星連', 'starlink'],
  ['clouds-toggle', '衛星雲圖', '雲圖', '雲層'],
  ['weather-toggle', '溫度', '天氣', '風'],
  ['sats-toggle', '人造衛星', '衛星'],
  ['orbits-toggle', '軌道'],
  ['borders-toggle', '邊框', '海岸線'],
  ['landmarks-toggle', '地標'],
  ['names-toggle', '地名'],
  ['shade-toggle', '光影增強', '光影'],
  ['milkyway-toggle', '銀河'],
  ['const-toggle', '星座'],
  ['meteors-toggle', '流星'],
  ['comets-toggle', '彗星', '慧星', '會星'],
  ['skyclouds-toggle', '白雲', '雲朵', '白色的雲', '積雲', '百雲'],
  ['fog-toggle', '霧氣', '起霧', '大霧', '濃霧', '霧', '霧器'],
  ['rainbow-toggle', '彩虹', '彩紅', '採虹', '踩虹', '虹', 'rainbow'],
  ['storm-toggle', '烏雲閃電', '閃電', '打雷', '雷雨', '烏雲', '下雨'],
  ['geomag-toggle', '地磁', '磁場'],
  ['aurora-toggle', '極光'],
  ['grid-toggle', '經緯線', '經緯'],
  ['altaz-toggle', '地平格線', '格線'],
  ['horizon-toggle', '地平線', '地平綫', '地平面'],
  ['music-toggle', '音樂'],
  ['spin-toggle', '地球自轉', '自轉'],
  ['replay-toggle', '回放'],
  ['sim-toggle', '加速模擬', '模擬'],
  ['faster', '加速', '變快', '快一點', '快點', '加快', '再快', 'speedup', 'quickly', 'quikly', 'faster', 'quick'],
  ['slower', '減速', '變慢', '慢一點', '慢點', '放慢', '再慢', 'slowdown', 'slowly', 'sloly', 'slower', 'slow'],
  ['zoom-in', '放大', '變大', '拉近', '靠近', '近一點', 'zoomin', 'roomin', 'zoomon', '祖母in'],
  ['wheel-up', '滾輪上', '滾輪往上', '滾輪向上', '滾論上', '滾倫上', '滾動上', '滾動往上', '往上滾', '向上滾', '滾上',
    '向上捲動', '往上捲動', '向上捲', '往上捲', '捲動向上', '捲動往上', '像上捲動', '向上轉動', '向上滾動'],
  ['wheel-down', '滾輪下', '滾輪往下', '滾輪向下', '滾論下', '滾倫下', '滾動下', '滾動往下', '往下滾', '向下滾', '滾下',
    '向下捲動', '往下捲動', '向下捲', '往下捲', '捲動向下', '捲動往下', '像下捲動', '向下轉動', '向下滾動'],
  ['panel-up', ...panelScroll('上')],
  ['panel-down', ...panelScroll('下')],
  ['zoom-out', '縮小', '變小', '拉遠', '遠一點', 'zoomout', 'roomout', '祖母out'],
  ['home', '回家 My Home', 'gobackmyhome', 'gobackhome', 'gobacktomyhome', 'myhome', 'mayhome', 'gohome', 'home', '回家', '回到家', '我的家', '回我家', '回家吧'],
  ['voice', '音控', '聲控', '語音'],
  ['read-hint', '念跑馬燈', '唸跑馬燈', '讀跑馬燈', '念出跑馬燈', '唸出跑馬燈', '朗讀跑馬燈', '念說明', '唸說明'],
  ['hint-toggle', '跑馬燈', '跑馬'],
  ['hush', '安靜', '閉嘴', '別念了', '不要念了', '停止朗讀'],
  ['text', '所有文字', '全部文字', '文字', '字幕'],
  // 仰望時轉向方位（dir:方位角）。雙字的「東北」比單字的「東」長，會先比到
  ['dir:45', '東北', 'northeast'],
  ['dir:135', '東南', 'southeast'],
  ['dir:225', '西南', 'southwest'],
  ['dir:315', '西北', 'northwest'],
  ['dir:0', '北', '北方', '北邊', '北面', '正北', 'north'],
  ['dir:90', '東', '東方', '東邊', '東面', '正東', '冬', 'east'],
  ['dir:180', '南', '南方', '南邊', '南面', '正南', 'south'],
  ['dir:270', '西', '西方', '西邊', '西面', '正西', 'west'],
  ['fullscreen', '全螢幕', 'f11', 'f十一', 'ef11', '按f11', '全屏', '滿版', '大螢幕', '全畫面'],
];
// [說法, 目標, 正式名稱（提示顯示用，例如誤認成「持輪」也顯示「齒輪」）]
const ALIASES = TARGETS.flatMap(([id, ...names]) => names.map((n) => [n, id, names[0]])).sort((a, b) => b[0].length - a[0].length);
const SCENES = ['earth-view', 'lunar-toggle', 'solar-toggle'];
// 動作，不是開關（只說名稱就執行，提示不加「切換」）
const ONCE = new Set(['speed', 'shutdown-ask', 'shutdown-confirm', 'quit-ask', 'quit-confirm', 'power-cancel', 'home', 'zoom-in', 'zoom-out', 'wheel-up', 'wheel-down', 'panel-up', 'panel-down', 'faster', 'slower', 'reset', 'read-hint', 'hush',
  'dir:0', 'dir:45', 'dir:90', 'dir:135', 'dir:180', 'dir:225', 'dir:270', 'dir:315']);

// 辨識結果偶爾是簡體字
const SIMP = { 万: '萬', 两: '兩', 点: '點', 滚: '滾', 卷: '捲', 栏: '欄', 选: '選', 变: '變', 减: '減', 开: '開', 关: '關', 链: '鏈', 齿: '齒', 轮: '輪', 云: '雲', 图: '圖', 转: '轉', 闪: '閃', 电: '電', 极: '極', 银: '銀',
  设: '設', 单: '單', 乐: '樂', 纬: '緯', 线: '線', 标: '標', 卫: '衛', 阳: '陽', 视: '視', 拟: '擬', 轨: '軌', 边: '邊', 层: '層',
  风: '風', 温: '溫', 气: '氣', 显: '顯', 启: '啟', 闭: '閉', 进: '進', 乌: '烏', 场: '場', 经: '經', 观: '觀', 动: '動', 掉: '掉',
  范: '範', 盘: '盤', 罗: '羅', 览: '覽', 号: '號', 声: '聲', 控: '控', 语: '語', 统: '統', 华: '華', 慧: '慧', 会: '會', 东: '東', 雾: '霧' };
const normalize = (t) => [...t.toLowerCase()].map((c) => SIMP[c] ?? c).join('').replace(/[\s，。、！？,!?「」]|\.(?!\d)/g, ''); // 數字中間的小數點留著（1.5 萬）

// 「加速100」「加速模擬一千倍」「加快到 1.5 萬」：帶數字 = 直接設成那個倍速。
// 「加速一點／一下／一些」是「快一點」，不是 1 倍
const SPEED_RE = /(?:加速模擬|加速|加快|倍速)(?:到|至|成|為)?([\d.]+[十百千萬]*|[零〇一二兩三四五六七八九十百千萬](?:[零〇一二兩三四五六七八九十百千萬]|點(?=[零〇一二三四五六七八九]))*)(?!\d|[點下些])/;
// 「加速最高」「加速到最大」「加速模擬最快」：滑桿拉到最右邊（上限依畫面）
const SPEED_MAX_RE = /(?:加速模擬|加速|加快|倍速)(?:到|至|成|為)?最(?:高|大|快)(?:值|倍速|倍|速)?/;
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
function findSpeed(text) {
  if (SPEED_MAX_RE.test(text)) return { id: 'speed', name: '加速最高', value: Infinity };
  const m = text.match(SPEED_RE);
  const value = m ? parseNumber(m[1]) : NaN;
  return value > 0 && Number.isFinite(value) ? { id: 'speed', name: `加速${value}倍`, value } : null;
}

function findTarget(text) {

  for (const [alias, id, name] of ALIASES) if (text.includes(alias)) return { id, name };
  return null;
}

// 「星鏈開銀河關」→ [[星鏈, on], [銀河, off]]；「打開星鏈」的「開」在前面也可以；沒說開關就切換
// 含「關」字的關機、關閉程式指令：一般的切段會把「關機」切成「關」＋「機」，所以先整句比對（確定、取消要排在前面）
const POWER = [
  [/取消關機|不要關機|停止關機|取消關閉|不要關閉|^取消$/, 'power-cancel', '取消'],
  [/確定關機|確認關機|確定要關機/, 'shutdown-confirm', '確定關機'],
  [/確定關閉|確認關閉|確定結束|確認結束/, 'quit-confirm', '確定關閉'],
  [/關閉程式|關掉程式|結束程式|離開程式|程式關|關閉這個程式|quitapp|exitapp/, 'quit-ask', '關閉程式'],
  [/關機|關閉電腦|關掉電腦|關電腦|電腦關|shutdown|shutdowncomputer/, 'shutdown-ask', '關機'],
];

export function parse(raw) {
  const n = normalize(raw);
  for (const [re, id, name] of POWER) if (re.test(n)) return [{ id, name, act: 'toggle' }];
  const parts = n.split(/(開啟|打開|開|關閉|關掉|關)/);
  const cmds = [];
  let pending = null;
  for (let i = 0; i < parts.length; i += 2) {
    // 加速＋數字後面可以再接別的指令（「加速200星座開」）
    const speed = findSpeed(parts[i]);
    if (speed) { cmds.push({ ...speed, act: 'toggle' }); parts[i] = parts[i].replace(speed.value === Infinity ? SPEED_MAX_RE : SPEED_RE, ''); }
    const t = findTarget(parts[i]);
    const word = parts[i + 1];
    const act = word ? (word.includes('開') ? 'on' : 'off') : null;
    if (t) { cmds.push({ ...t, act: act ?? pending ?? 'toggle' }); pending = null; }
    else if (act) pending = act;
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
  if (id.startsWith('dir:')) {
    const r = window.kolob?.faceDir(Number(id.slice(4)));
    setTimeout(() => toast(r ? `🎤 ${r}` : '🎤 方位只能在「仰望」時用（先說「仰望」）', r ? 'ok' : 'err', 3500), 0);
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
function pickVoice() {
  const voices = speechSynthesis.getVoices();
  for (const re of FEMALE) { const v = voices.find((x) => re.test(x.name)); if (v) return v; }
  return voices.find((v) => /zh[-_]TW/i.test(v.lang) && !MALE.test(v.name))
    ?? voices.find((v) => /^zh/i.test(v.lang) && !MALE.test(v.name)) ?? null;
}
const speakable = (t) => t.replace(/・/g, '，').replace(/°/g, '度').replace(/(\d)\s*km\b/g, '$1 公里').replace(/×/g, '倍')
  .replace(/＋/g, '加').replace(/／/g, '或').replace(/CC BY 4\.0/g, '').replace(/[（(]\s*[)）]/g, '');
function readHint() {
  if (!window.speechSynthesis) { toast('🔈 這個瀏覽器不能念文字', 'err'); return; }
  const text = $('hint')?.textContent.trim();
  if (!text) { toast('🔈 跑馬燈現在沒有文字', 'err'); return; }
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
    u.lang = v?.lang ?? 'zh-TW';
    u.rate = 0.92; // 慢一點、音調稍高一點比較溫柔
    u.pitch = 1.1;
    u.volume = 1;
    u.onend = u.onerror = () => { speakingUntil = performance.now() + 1000; };
    speechSynthesis.speak(u);
  }
  speakingUntil = performance.now() + 1500; // speechSynthesis.speaking 還沒變 true 之前
  setTimeout(() => toast(`🔈 ${v ? v.name.replace(/^Microsoft\s*/, '').replace(/\s*(Online|-).*$/, '') : '預設聲音'} 念跑馬燈中…（說「安靜」停止）`, 'ok', 4000), 0);
}
function hush() { window.speechSynthesis?.cancel(); speakingUntil = performance.now() + 500; }
const speaking = () => Boolean(window.speechSynthesis?.speaking) || performance.now() < speakingUntil;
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
  if (!document.hasFocus()) { toast('🎤 這個網頁不是最前面的視窗，不按 F11（先點一下網頁）', 'err', 5000); return; }
  if (await pressF11()) return;
  if (!want) { toast('🎤 按 F11 或 Esc 離開全螢幕', 'err', 5000); return; }
  document.documentElement.requestFullscreen?.().catch(() => {
    if (fsArmed) return;
    fsArmed = true;
    toast('🎤 瀏覽器規定要點一下才能全螢幕：點畫面任何地方（或按任一鍵）', 'err', 8000);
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
    box.innerHTML = '<p class="msg"></p><p class="sub"></p><div class="btns"><button type="button" class="ok"></button><button type="button" class="no">取消</button></div>';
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
    powerAsk = { kind, until: now + CONFIRM_MS, timer: setTimeout(() => { powerAsk = null; hidePower(); toast('🎤 沒有確認，取消了', 'ok'); }, CONFIRM_MS) };
    if (kind === 'shutdown') showPower('要關閉電腦嗎？', '10 秒內說「確定關機」或按下面的按鈕；沒確認就取消', '確定關機');
    else showPower('要關閉這個程式嗎？', '會關掉這個網頁、停止伺服器（背景資料收集也會停）。10 秒內說「確定關閉」或按下面的按鈕', '確定關閉');
    return;
  }
  if (id === 'power-cancel') {
    clearTimeout(powerAsk?.timer);
    powerAsk = null;
    if (shutdownAt) {
      clearInterval(powerTick);
      shutdownAt = 0;
      const r = await postPower('/api/shutdown-cancel');
      showPower(r ? '已取消關機' : '取消失敗：請在命令列執行 shutdown /a', '', null);
      setTimeout(hidePower, 3000);
    } else hidePower();
    return;
  }
  // 確定：要先問過、而且還在 10 秒內，類型也要對
  const kind = id === 'shutdown-confirm' ? 'shutdown' : 'quit';
  if (!powerAsk || powerAsk.kind !== kind || now > powerAsk.until) {
    // 延到下一輪：handle() 執行完會再蓋一次「聽到什麼」的提示
    setTimeout(() => toast(`🎤 要先說「${kind === 'shutdown' ? '關機' : '關閉程式'}」，再說「確定」`, 'err', 4000), 0);
    return;
  }
  clearTimeout(powerAsk.timer);
  powerAsk = null;
  if (!document.hasFocus() && kind === 'quit') { showPower('這個網頁不是最前面的視窗', '先點一下網頁再說一次', null); setTimeout(hidePower, 4000); return; }
  if (kind === 'quit') {
    const r = await postPower('/api/quit');
    showPower(r ? '程式關閉中…' : '關閉失敗（伺服器沒有回應）', r ? '網頁和伺服器都會關掉；要再開請執行 start.cmd' : '', null);
    if (!r) setTimeout(hidePower, 4000);
    return;
  }
  const r = await postPower('/api/shutdown');
  if (!r) { showPower('關機失敗', '伺服器沒有回應，或不是 Windows', null); setTimeout(hidePower, 4000); return; }
  shutdownAt = performance.now() + r.seconds * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((shutdownAt - performance.now()) / 1000));
    showPower(`${left} 秒後關機`, '說「取消關機」或按「取消」；沒存檔的程式 Windows 會等你處理', null);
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
    if (speaking()) cmds = cmds.filter((c) => c.id === 'hush' || (c.id === 'read-hint' && c.act === 'off'));
    if (!cmds.length) continue;
    const done = cmds.filter(apply);
    const verb = { on: '開', off: '關', toggle: '切換' };
    toast(`🎤 ${alt}　→　${done.map((c) => `${c.name}${ONCE.has(c.id) && c.act === 'toggle' ? '' : verb[c.state ?? c.act]}`).join('、') || '按鈕不能用'}`, done.length ? 'ok' : 'err');
    return;
  }
  if (speaking()) return;
  toast(`🎤 ${alternatives[0]}　（聽不懂，例如說「星鏈開」「月球開」「齒輪關」）`, 'err');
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
const cmdsText = (cmds) => cmds.map((c) => `${c.name}${c.act === 'on' ? '開' : c.act === 'off' ? '關' : ''}`).join('');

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
}

function makeRec() {
  if (rec) { rec.onend = rec.onerror = rec.onresult = rec.onstart = null; try { rec.abort(); } catch { /* 已經停了 */ } }
  setListening(false);
  rec = new SR();
  rec.lang = 'zh-TW';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 3;
  rec.onstart = () => { session++; setListening(true); everStarted = true; lastEvent = performance.now(); };
  rec.onaudiostart = rec.onsoundstart = rec.onspeechstart = () => { lastEvent = performance.now(); };
  rec.onresult = (e) => {
    lastEvent = performance.now();
    retryMs = 300;
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      const key = `${session}:${i}`;
      if (r.isFinal) {
        clearTimeout(interimTimer);
        runFrom(key, [...r].map((a) => a.transcript.trim()).filter(Boolean));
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
        interimTimer = setTimeout(() => runFrom(key, [t]), 700);
      }
    }
  };
  rec.onerror = (e) => {
    lastEvent = performance.now();
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      if (!everStarted) {
        setVoice(false);
        toast('🎤 麥克風被瀏覽器擋住了：網址列左邊的鎖頭 → 允許麥克風，再按一次「音控」', 'err', 6000);
      } else retryMs = 3000; // 用過了才被擋，多半是分頁在背景，等一下再試
    } else if (e.error === 'network') {
      retryMs = 5000;
      toast('🎤 語音辨識要連網路（Chrome／Edge 用線上服務），5 秒後重試', 'err');
    } else if (e.error === 'audio-capture') {
      retryMs = 5000;
      toast('🎤 抓不到麥克風（被其他程式占用或拔掉了？），5 秒後重試', 'err');
    }
    // no-speech（一陣子沒人說話）、aborted（自己重新開始）不用處理，onend 會接著重新開始
  };
  // 瀏覽器安靜一陣子、或連線一段時間就會自己停，開著的話重新開始聽
  rec.onend = () => { setListening(false); scheduleRestart(); };
}

function scheduleRestart(ms = retryMs) {
  clearTimeout(restartTimer);
  if (!on) return;
  restartTimer = setTimeout(() => {
    if (!on || listening || document.hidden) return; // 分頁在背景時等回到前景（visibilitychange）
    lastTry = performance.now();
    try { rec.start(); } catch {
      // 舊的辨識物件卡住了（InvalidStateError 之類）：整個換新的
      makeRec();
      try { rec.start(); } catch { /* 看門狗會再試 */ }
    }
  }, ms);
}

// 看門狗：開著卻沒在聽（重新開始失敗、onend 沒觸發）就重來；在聽但 40 秒沒有任何聲音事件就重開一輪
setInterval(() => {
  if (!on || !rec || document.hidden) return;
  const now = performance.now();
  if (!listening && now - lastTry > 4000) scheduleRestart(0);
  else if (listening && now - lastEvent > 40000) { lastEvent = now; try { rec.abort(); } catch { /* onend 會重新開始 */ } }
}, 2000);
document.addEventListener('visibilitychange', () => { if (on && !document.hidden && !listening) scheduleRestart(0); });

export function setVoice(next) {
  if (next && !SR) { toast('🎤 這個瀏覽器不支援語音辨識，請用 Chrome 或 Edge', 'err'); next = false; }
  on = next;
  localStorage.setItem('voice-enabled', on ? '1' : '0');
  $('voice-toggle')?.setAttribute('aria-pressed', String(on));
  document.body.classList.toggle('voice-on', on);
  clearTimeout(restartTimer);
  if (on) {
    retryMs = 300;
    if (!rec) makeRec();
    scheduleRestart(0);
    toast('🎤 音控開了：說「齒輪開」「月球開」「星鏈關」…', 'ok');
  } else if (rec) {
    rec.onend = null;
    try { rec.abort(); } catch { /* 已經停了 */ }
    rec = null;
    setListening(false);
  }
}

const btn = $('voice-toggle');
if (btn) {
  if (!SR) btn.title += '（這個瀏覽器不支援，請用 Chrome 或 Edge）';
  btn.addEventListener('click', () => setVoice(!on));
}
const q = new URLSearchParams(location.search).get('voice');
if (q === '1' || (q !== '0' && localStorage.getItem('voice-enabled') === '1')) setVoice(true);
