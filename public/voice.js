// 音控：瀏覽器的語音辨識（Web Speech API，zh-TW，Chrome／Edge 才有，要網路）。
// 說「齒輪開」「月球開」「星鏈關」「打開銀河」，一句也可以講好幾個（「星座開銀河關」）。
// 不碰 app.js 的內部：直接按左側設定欄的按鈕，開／關的狀態看按鈕的 aria-pressed（或 aria-expanded、.active）。
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const $ = (id) => document.getElementById(id);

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
  ['storm-toggle', '烏雲閃電', '閃電', '打雷', '雷雨', '烏雲', '下雨'],
  ['geomag-toggle', '地磁', '磁場'],
  ['aurora-toggle', '極光'],
  ['grid-toggle', '經緯線', '經緯'],
  ['altaz-toggle', '地平格線', '格線'],
  ['music-toggle', '音樂'],
  ['spin-toggle', '地球自轉', '自轉'],
  ['replay-toggle', '回放'],
  ['sim-toggle', '加速模擬', '加速', '模擬'],
  ['voice', '音控', '聲控', '語音'],
  ['read-hint', '念跑馬燈', '唸跑馬燈', '讀跑馬燈', '念出跑馬燈', '唸出跑馬燈', '朗讀跑馬燈', '念說明', '唸說明'],
  ['hint-toggle', '跑馬燈', '跑馬'],
  ['hush', '安靜', '閉嘴', '別念了', '不要念了', '停止朗讀'],
  ['text', '所有文字', '全部文字', '文字', '字幕'],
  ['fullscreen', '全螢幕', '全屏', '滿版', '大螢幕', '全畫面'],
];
// [說法, 目標, 正式名稱（提示顯示用，例如誤認成「持輪」也顯示「齒輪」）]
const ALIASES = TARGETS.flatMap(([id, ...names]) => names.map((n) => [n, id, names[0]])).sort((a, b) => b[0].length - a[0].length);
const SCENES = ['earth-view', 'lunar-toggle', 'solar-toggle'];

// 辨識結果偶爾是簡體字
const SIMP = { 开: '開', 关: '關', 链: '鏈', 齿: '齒', 轮: '輪', 云: '雲', 图: '圖', 转: '轉', 闪: '閃', 电: '電', 极: '極', 银: '銀',
  设: '設', 单: '單', 乐: '樂', 纬: '緯', 线: '線', 标: '標', 卫: '衛', 阳: '陽', 视: '視', 拟: '擬', 轨: '軌', 边: '邊', 层: '層',
  风: '風', 温: '溫', 气: '氣', 显: '顯', 启: '啟', 闭: '閉', 进: '進', 乌: '烏', 场: '場', 经: '經', 观: '觀', 动: '動', 掉: '掉',
  范: '範', 盘: '盤', 罗: '羅', 览: '覽', 号: '號', 声: '聲', 控: '控', 语: '語', 统: '統', 华: '華', 慧: '慧', 会: '會' };
const normalize = (t) => [...t.toLowerCase()].map((c) => SIMP[c] ?? c).join('').replace(/[\s，。、！？,.!?「」]/g, '');

function findTarget(text) {
  for (const [alias, id, name] of ALIASES) if (text.includes(alias)) return { id, name };
  return null;
}

// 「星鏈開銀河關」→ [[星鏈, on], [銀河, off]]；「打開星鏈」的「開」在前面也可以；沒說開關就切換
export function parse(raw) {
  const parts = normalize(raw).split(/(開啟|打開|開|關閉|關掉|關)/);
  const cmds = [];
  let pending = null;
  for (let i = 0; i < parts.length; i += 2) {
    const t = findTarget(parts[i]);
    const word = parts[i + 1];
    const act = word ? (word.includes('開') ? 'on' : 'off') : null;
    if (t) { cmds.push({ ...t, act: act ?? pending ?? 'toggle' }); pending = null; }
    else if (act) pending = act;
  }
  return cmds;
}

// 執行一個指令；回傳 true 表示有對應的按鈕（就算狀態本來就是那樣）
function apply({ id, act }) {
  if (id === 'voice') { if (act !== 'on') setVoice(false); return true; }
  if (id === 'fullscreen') { fullscreen(act); return true; }
  if (id === 'read-hint') { if (act === 'off') hush(); else readHint(); return true; }
  if (id === 'hush') { hush(); return true; }
  if (id === 'text') { setTextOn(act === 'toggle' ? document.body.classList.contains('text-off') : act === 'on'); return true; }
  if (id.startsWith('view:')) {
    let v = id.slice(5);
    if (act === 'off') v = v === 'sky' ? 'space' : 'sky';
    document.querySelector(`[data-view="${v}"]`)?.click();
    return true;
  }
  const b = $(id);
  if (!b || b.disabled) return false;
  if (SCENES.includes(id)) {
    const active = b.classList.contains('active');
    if (act === 'off') { if (active && id !== 'earth-view') $('earth-view').click(); }
    else if (!active) b.click();
    return true;
  }
  const attr = b.getAttribute('aria-pressed') ?? b.getAttribute('aria-expanded');
  let cur = attr == null ? null : attr === 'true';
  if (id === 'replay-toggle') cur = document.body.classList.contains('replaying');
  if (cur == null) { if (act !== 'off') b.click(); return true; }
  const want = act === 'toggle' ? !cur : act === 'on';
  if (want !== cur) b.click();
  return true;
}

// 念跑馬燈：speechSynthesis 用溫柔的女聲（台灣國語優先）念提示列的文字。
// 念的時候麥克風會聽到自己的聲音，所以朗讀中（和念完 1 秒內）只接受「安靜」之類的停止指令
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
  const u = new SpeechSynthesisUtterance(speakable(text));
  const v = pickVoice();
  if (v) u.voice = v;
  u.lang = v?.lang ?? 'zh-TW';
  u.rate = 0.92; // 慢一點、音調稍高一點比較溫柔
  u.pitch = 1.1;
  u.volume = 1;
  speakingUntil = Infinity;
  u.onend = u.onerror = () => { speakingUntil = performance.now() + 1000; };
  speechSynthesis.speak(u);
  setTimeout(() => toast(`🔈 ${v ? v.name.replace(/^Microsoft\s*/, '').replace(/\s*(Online|-).*$/, '') : '預設聲音'} 念跑馬燈中…（說「安靜」停止）`, 'ok', 4000), 0);
}
function hush() { window.speechSynthesis?.cancel(); speakingUntil = performance.now() + 500; }
const speaking = () => performance.now() < speakingUntil;
// 有些瀏覽器的聲音清單是非同步載入的
window.speechSynthesis?.addEventListener?.('voiceschanged', () => {});

// 文字關：畫面上除了 ⚙ 以外的文字全部藏起來（衛星和地名標籤、星座名稱、側欄、清單、跑馬燈、鏡頭高度、出處…），
// 只看畫面。不記在瀏覽器裡（重新整理就回來）；說「文字開」或按 ⚙ 恢復
function setTextOn(on) { document.body.classList.toggle('text-off', !on); }
$('settings-toggle')?.addEventListener('click', () => setTextOn(true), true);

// 全螢幕（Fullscreen API，效果同 F11）。瀏覽器規定進入全螢幕要在點擊／按鍵當下，語音不算，
// 所以被擋時改成「下一次點畫面或按鍵就進入」；離開全螢幕不受限制。
// 自己按 F11 的全螢幕是瀏覽器的，網頁關不掉（document.fullscreenElement 是 null）
let fsArmed = false;
function fullscreen(act) {
  const cur = Boolean(document.fullscreenElement);
  const want = act === 'toggle' ? !cur : act === 'on';
  if (want === cur) return;
  if (!want) { document.exitFullscreen?.().catch(() => {}); return; }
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

// 畫面上方的小提示：聽到什麼、做了什麼
let toastTimer = 0;
function toast(text, kind = '', ms = 2500) {
  const el = $('voice-toast');
  if (!el) return;
  el.textContent = text;
  el.className = kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  if (kind !== 'interim') toastTimer = setTimeout(() => { el.hidden = true; }, ms);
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
    toast(`🎤 ${alt}　→　${done.map((c) => `${c.name}${verb[c.act]}`).join('、') || '按鈕不能用'}`, done.length ? 'ok' : 'err');
    return;
  }
  if (speaking()) return;
  toast(`🎤 ${alternatives[0]}　（聽不懂，例如說「星鏈開」「月球開」「齒輪關」）`, 'err');
}

let rec = null;
let on = false;
let retryMs = 300;

function start() {
  rec = new SR();
  rec.lang = 'zh-TW';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 3;
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (!r.isFinal) { if (!speaking()) toast(`🎤 ${r[0].transcript}…`, 'interim'); continue; }
      handle([...r].map((a) => a.transcript.trim()).filter(Boolean));
    }
    retryMs = 300;
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      setVoice(false);
      toast('🎤 麥克風被瀏覽器擋住了：網址列左邊的鎖頭 → 允許麥克風，再按一次「音控」', 'err');
    } else if (e.error === 'network') {
      retryMs = 5000;
      toast('🎤 語音辨識要連網路（Chrome／Edge 用線上服務），5 秒後重試', 'err');
    } else if (e.error === 'audio-capture') {
      setVoice(false);
      toast('🎤 找不到麥克風', 'err');
    }
  };
  // Chrome 安靜一陣子就會自己停，開著的話重新開始聽
  rec.onend = () => { if (on) setTimeout(() => { if (on) try { rec.start(); } catch { /* 已經在聽 */ } }, retryMs); };
  try { rec.start(); } catch { /* 已經在聽 */ }
}

export function setVoice(next) {
  if (next && !SR) { toast('🎤 這個瀏覽器不支援語音辨識，請用 Chrome 或 Edge', 'err'); next = false; }
  on = next;
  localStorage.setItem('voice-enabled', on ? '1' : '0');
  $('voice-toggle')?.setAttribute('aria-pressed', String(on));
  document.body.classList.toggle('voice-on', on);
  if (on) { if (!rec) start(); else try { rec.start(); } catch { /* 已經在聽 */ } toast('🎤 音控開了：說「齒輪開」「月球開」「星鏈關」…', 'ok'); }
  else if (rec) { rec.onend = null; rec.abort(); rec = null; }
}

const btn = $('voice-toggle');
if (btn) {
  if (!SR) btn.title += '（這個瀏覽器不支援，請用 Chrome 或 Edge）';
  btn.addEventListener('click', () => setVoice(!on));
}
const q = new URLSearchParams(location.search).get('voice');
if (q === '1' || (q !== '0' && localStorage.getItem('voice-enabled') === '1')) setVoice(true);
