// 顯示語言：繁體中文（zh，預設）／英文（en）。存在 localStorage `lang`，網址 `?lang=en` 也可以。
// 換語言會重新整理頁面（動態產生的文字太多，重新整理最單純）。
// 程式裡的文字用 L('中文', 'English')；index.html 的固定文字由 applyStatic() 依下面的 STATIC 表換掉。
const q = new URLSearchParams(location.search).get('lang');
export const lang = q === 'en' || q === 'zh' ? q : (localStorage.getItem('lang') === 'en' ? 'en' : 'zh');
export const isEn = lang === 'en';
export const L = (zh, en) => (isEn ? en : zh);

export function setLang(next) {
  if (next !== 'en' && next !== 'zh') next = isEn ? 'zh' : 'en';
  localStorage.setItem('lang', next);
  const u = new URL(location.href);
  u.searchParams.delete('lang');
  location.replace(u.href);
}

// [選擇器, 文字（null = 不改）, title（null = 不改）]
const STATIC = [
  ['#settings-toggle', null, 'Open / close the settings sidebar'],
  ['#bar-tools .group:nth-of-type(1) h2', 'Scene', null],
  ['#earth-view', 'Earth', 'Back to the Earth scene (satellites around Taiwan)'],
  ['#lunar-toggle', 'Moon', 'Moon view: the Moon in the center with lunar orbiters (LRO, Danuri, Chandrayaan-2, ARTEMIS P1/P2), Earth and Sun at true positions and sizes (NASA JPL Horizons). Turns on 60× time simulation'],
  ['#solar-toggle', 'Solar system', 'Solar system sketch: true directions of the planets, Pluto and the Moon (JPL elements), HD textures, real spin axes; distances square-rooted, sizes enlarged. Turns on 100,000× time simulation'],
  ['#bar-tools .group:nth-of-type(2) h2', 'View', null],
  ['[data-view="space"]', 'From space', 'View from space'],
  ['[data-view="sky"]', 'Look up', 'Stand on the surface and look at the sky: Taiwan on Earth, the Moon in the Moon scene, the planet chosen below in the solar system scene'],
  ['label.row-field', null, 'Where to look up from: Taiwan or an aurora site on Earth (turns on the aurora), or the surface of the Moon or a planet'],
  ['#reset', 'Reset view', null],
  ['#bar-tools .group:nth-of-type(3) h2', 'Layers <small>hover for data</small>', null],
  ['#starlink-toggle', 'Starlink', 'Show all Starlink satellites'],
  ['#clouds-toggle', 'Satellite clouds', 'Himawari infrared cloud imagery from the Central Weather Administration (every 10 minutes)'],
  ['#weather-toggle', 'Temp / wind', 'Live temperature (dot color) and wind (arrows point downwind: green = light, blue = moderate, yellow = strong) at about 360 CWA stations'],
  ['#weather-legend b.wind.s', 'Light &lt;3.4', null],
  ['#weather-legend b.wind.m', 'Moderate 3.4–8', null],
  ['#weather-legend b.wind.l', 'Strong ≥8 m/s', null],
  ['#bar-tools .group:nth-of-type(4) h2', 'Sun &amp; Moon <small>hover for position</small>', null],
  ['#bar-tools .group:nth-of-type(4) .starlink:nth-of-type(1) .body-name', '☀ Sun', null],
  ['#bar-tools .group:nth-of-type(4) .starlink:nth-of-type(2) .body-name', '☾ Moon', null],
  ['#bar-tools .group:nth-of-type(5) h2', 'Display', null],
  ['#sats-toggle', 'Satellites', 'Show satellites (tracked list, Starlink, lunar orbiters: models, names, orbits). Off hides them all; the list keeps updating'],
  ['#orbits-toggle', 'Orbits', 'Satellite orbit lines and tails'],
  ['#borders-toggle', 'Borders', 'Taiwan coastline (cyan outline)'],
  ['#landmarks-toggle', 'Landmark', 'Go to My Home (same as the voice command: stop rotation and fly to home); press again at home to hide the pin'],
  ['#names-toggle', 'Place names', 'Show place names ("Taiwan" and My Home)'],
  ['#shade-toggle', 'Shading', 'Stronger sunlight: brighter day side, darker night side, sharper terminator; crater shadows in the Moon view'],
  ['#milkyway-toggle', 'Milky Way', 'Milky Way (ESO all-sky photo and faint stars along the galactic plane; real stars unaffected)'],
  ['#const-toggle', 'Constellations', 'Constellation lines and names (hover a name for details; the 12 zodiac signs glow)'],
  ['#meteors-toggle', 'Meteors', 'Meteors seen from Taiwan (switches to the sky view; showers radiate from their radiant)'],
  ['#comets-toggle', 'Comets', 'Comets Halley, Encke, Hale-Bopp (approximate orbits). Tails point away from the Sun and grow near it (lengths exaggerated)'],
  ['#storm-toggle', 'Storm', 'Dark clouds, lightning, thunder (delayed by distance), then rain (simulated, not real weather; switches to the sky view)'],
  ['#skyclouds-toggle', 'Clouds', 'Fluffy cumulus drifting east in the sky view (simulated; switches to the sky view)'],
  ['#fog-toggle', 'Fog', 'Fog, thicker toward the horizon (switches to the sky view)'],
  ['#rainbow-toggle', 'Rainbow', 'Rainbow at its true position: a 42° circle around the antisolar point, red outside; sometimes (about 1 in 4) a faint secondary bow outside it. Not visible when the Sun is above 42° or at night'],
  ['#geomag-toggle', 'Geomagnetism', "Earth's magnetic field lines (tilted dipole, IGRF 2025), solar-wind shaping (sketch), Van Allen belts and magnetic poles"],
  ['#aurora-toggle', 'Aurora', 'Auroral ovals sized by the live NOAA SWPC Kp index; simulated colored curtains in the north from Taiwan (a real Kp 8–9 superstorm shows mostly a low red glow). For real auroras pick an aurora site in "From"'],
  ['#grid-toggle', 'Lat/long', 'Latitude / longitude lines every 15° (equator red, tropics orange)'],
  ['#altaz-toggle', 'Sky grid', 'Altitude / azimuth grid in the sky view (30°, 60° circles and 45° azimuth lines)'],
  ['#horizon-toggle', 'Horizon', 'Yellow horizon line in the sky view'],
  ['#music-toggle', '♪ Music', 'Background music (YouTube, needs internet)'],
  ['#hint-toggle', 'Hint bar', 'Scrolling help at the bottom (voice "read the hint" reads it aloud)'],
  ['#cursor-toggle', 'Cursor', 'Mouse cursor: off hides it right away (for recording, screenshots, demos); it shows again when you move back onto the sidebar or the list'],
  ['#voice-toggle', '🎤 Voice', 'Voice control: say "Starlink on", "moon", "settings off", "speed 100", "go home"; several commands in one sentence work. "voice off" stops it (Chrome / Edge speech recognition, needs internet). Edit the phrases on the Synonyms page'],
  ['#esg-link', 'ESG dashboard', null],
  ['#synonyms-link', 'Synonyms', 'Voice command synonyms: list, search, add, edit, delete (Chinese and English)'],
  ['#lang-group h2', 'Language', null],
  ['#bar-tools .group:nth-of-type(6) h2', 'Time', null],
  ['#spin-toggle', 'Rotation', 'Space-fixed view: the stars stay still and you see bodies rotate. Earth: 15° per hour (turns on 200× simulation). Moon: 27.3-day rotation (10,000×)'],
  ['#replay-toggle', 'Replay', null],
  ['#sim-toggle', 'Simulate', null],
  ['#panel-toggle', null, 'Collapse the satellite list'],
  ['[data-tab="list"]', 'Tracking', null],
  ['[data-tab="passes"]', 'Passes', null],
  ['#add-id', null, null],
  ['#add button[type=submit]', 'Add', null],
  ['#tab-passes .note', 'Next 3 days, max elevation ≥ 10°, Taiwan time. Click to simulate from 1 minute before the pass.', null],
  ['#replay-play', '⏸ Pause', null],
  ['#replay-exit', 'Exit replay', null],
];

// <select id="sky-body"> 的選項
const OPTIONS = {
  earth: 'Earth (Taiwan)', 'site:tromso': 'Tromsø, Norway', 'site:fairbanks': 'Fairbanks, Alaska', 'site:yellowknife': 'Yellowknife, Canada',
  'site:reykjavik': 'Reykjavík, Iceland', 'site:hobart': 'Hobart, Australia (aurora australis)', moon: 'Moon', mercury: 'Mercury', venus: 'Venus',
  mars: 'Mars', jupiter: 'Jupiter', saturn: 'Saturn', uranus: 'Uranus', neptune: 'Neptune', pluto: 'Pluto',
};

export function applyStatic() {
  document.documentElement.lang = isEn ? 'en' : 'zh-Hant';
  if (!isEn) return;
  for (const [sel, text, title] of STATIC) {
    const el = document.querySelector(sel);
    if (!el) continue;
    if (text != null) {
      if (el.matches('label.row-field')) continue;
      el.innerHTML = text;
    }
    if (title != null) el.title = title;
  }
  const field = document.querySelector('label.row-field');
  if (field?.firstChild?.nodeType === 3) field.firstChild.textContent = 'From ';
  const sel = document.getElementById('sky-body');
  if (sel) {
    sel.setAttribute('aria-label', 'Look up from');
    for (const o of sel.options) if (OPTIONS[o.value]) o.textContent = OPTIONS[o.value];
    const groups = sel.querySelectorAll('optgroup');
    if (groups[0]) groups[0].label = 'Earth · aurora sites';
    if (groups[1]) groups[1].label = 'Other worlds';
  }
  const check = document.querySelector('label.check');
  if (check?.lastChild?.nodeType === 3) check.lastChild.textContent = ' Naked-eye only'; // 只換文字，checkbox 不動
  const add = document.getElementById('add-id');
  if (add) { add.placeholder = 'NORAD number or name'; add.setAttribute('aria-label', 'NORAD number or name'); }
}

// 側欄的語言切換鈕（index.html 的 #lang-zh／#lang-en）
export function wireLangButtons() {
  for (const l of ['zh', 'en']) {
    const b = document.getElementById(`lang-${l}`);
    if (!b) continue;
    b.classList.toggle('active', lang === l);
    b.setAttribute('aria-pressed', String(lang === l));
    b.addEventListener('click', () => { if (lang !== l) setLang(l); });
  }
}
