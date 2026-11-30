// 擬真星空：耶魯亮星星表（BSC5，9096 顆、到 6.5 等，public/stars.json）＋銀河背景（ESO/S. Brunier 全天銀河全景 eso0932a，CC BY 4.0）。
// - 星星位置是真的（赤經赤緯 J2000），大小和亮度依星等，顏色依表面溫度（黑體近似，再往白色淡化，肉眼看到的星色本來就很淡）。
// - 銀河貼圖是銀道座標的等距長方投影（中央 = 銀河中心，上方是銀道北，銀經往左增加），shader 裡用 J2000 赤道→銀道矩陣對齊。
// - 回傳的 Group 是「赤道座標系」：+X = 春分點（赤經 0°）、+Y = 天球北極、−Z = 赤經 90°（和地球畫面 geoToVec 的經度方向一樣）。
//   地球畫面：rotation.y = −GMST（星星在地球固定座標裡繞地軸轉）。
//   黃道座標的畫面（太陽系、月球）：rotation.x = −黃赤交角（ECLIPTIC_TILT），+Y 變成黃道北極。
// - 半徑 1，用的地方自己 scale／position（通常跟著鏡頭、放在遠裁切面裡面）。
import * as THREE from 'three';
import { addConstellations, setConstellationGlow } from './constellations.js';

const DEG = Math.PI / 180;
export const OBLIQUITY = 23.4393 * DEG;
export const ECLIPTIC_TILT = -OBLIQUITY; // 赤道座標的 Group 設 rotation.x = 這個值就變成黃道座標

let starData = null;
function loadStars() {
  starData ??= fetch('stars.json').then((r) => r.json()).catch((err) => {
    console.warn('星表讀取失敗', err);
    return { data: [] };
  });
  return starData;
}

// 黑體溫度 → RGB（Tanner Helland 的近似式），0–1
function tempRgb(k) {
  const t = THREE.MathUtils.clamp(k, 1000, 40000) / 100;
  let r, g, b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const c = (x) => THREE.MathUtils.clamp(x, 0, 255) / 255;
  return [c(r), c(g), c(b)];
}

// 銀道 → J2000 赤道（A 的轉置；A 是赤道 → 銀道）
const GAL = [
  -0.0548755604, -0.8734370902, -0.4838350155,
  0.4941094279, -0.4448296300, 0.7469822445,
  -0.8676661490, -0.1980763734, 0.4559837762,
];

function milkyWay(texUrl) {
  const tex = new THREE.TextureLoader().load(texUrl);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, gain: { value: 1 }, A: { value: new THREE.Matrix3().fromArray(GAL).transpose() } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D map;
      uniform float gain;
      uniform mat3 A;
      varying vec3 vDir;
      void main() {
        vec3 s = normalize(vDir);
        vec3 eq = vec3(s.x, -s.z, s.y);           // 場景（赤道）→ 赤道直角座標 (x 春分點, y 赤經 90°, z 北極)
        vec3 g = A * eq;                           // 銀道直角座標
        float l = atan(g.y, g.x);
        float b = asin(clamp(g.z, -1.0, 1.0));
        vec2 uv = vec2(fract(0.5 - l / 6.28318530718), 0.5 + b / 3.14159265359);
        vec3 c = texture2D(map, uv).rgb;            // 已是線性（貼圖 sRGB）
        // 扣掉照片的天空底色（不然整個太空變灰），銀河本體拉亮、加一點飽和度，塵埃帶的棕色、核心的暖黃才明顯
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        float keep = smoothstep(0.0025, 0.02, lum);
        c = max(c - 0.0025, 0.0) * keep;
        c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.35);
        c = max(c, 0.0) * 2.2;
        gl_FragColor = vec4(c * gain, 1.0);
        #include <colorspace_fragment>
      }`,
    // 加法混色：只把銀河的光加到背景上（白天的藍天、太空的黑都看得到）；透明物件最後才畫，所以要 depthTest 才會被地球擋住
    side: THREE.BackSide, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat);
  m.renderOrder = -1000;
  m.frustumCulled = false;
  return m;
}

// 銀河星塵：星表只到 6.5 等，銀河照片裡的小星點又被濾掉了（放大時是一顆顆模糊的方塊），
// 所以另外撒 DUST_COUNT 顆很暗的小星點，沿銀道面集中、往銀心更密，看起來才是「滿滿的星星」。位置是隨機的（固定亂數種子），不是真的星
const DUST_COUNT = 40000;
function starDust(pixelRatio) {
  let seed = 20261130;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const pos = new Float32Array(DUST_COUNT * 3), col = new Float32Array(DUST_COUNT * 3), amp = new Float32Array(DUST_COUNT);
  for (let i = 0; i < DUST_COUNT; i++) {
    let l, b;
    if (rnd() < 0.7) {
      // 銀盤：銀緯是拉普拉斯分布（尺度 5°），銀經往銀心集中
      do { l = (rnd() * 2 - 1) * Math.PI; } while (rnd() > 0.35 + 0.65 * Math.exp(-(l * l) / (2 * 1.0 * 1.0)));
      const u = rnd() - 0.5;
      b = -Math.sign(u) * 5 * DEG * Math.log(1 - 2 * Math.abs(u)) * (1 + 0.8 * Math.exp(-(l * l) / 0.3));
      b = THREE.MathUtils.clamp(b, -Math.PI / 2, Math.PI / 2);
    } else {
      l = rnd() * 2 * Math.PI;
      b = Math.asin(rnd() * 2 - 1);
    }
    const g = [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
    // 銀道 → 赤道：GAL 是赤道 → 銀道（列優先），反過來用轉置
    const e = [0, 1, 2].map((k) => GAL[k] * g[0] + GAL[3 + k] * g[1] + GAL[6 + k] * g[2]);
    pos.set([e[0], e[2], -e[1]], i * 3);
    const t = rnd();
    const c = t < 0.25 ? [0.75, 0.85, 1] : t < 0.6 ? [1, 0.92, 0.8] : [1, 1, 1];
    col.set(c, i * 3);
    amp[i] = 0.12 + 0.55 * Math.pow(rnd(), 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('amp', new THREE.BufferAttribute(amp, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { pixelRatio: { value: pixelRatio }, gain: { value: 1 } },
    vertexShader: /* glsl */`
      attribute vec3 color;
      attribute float amp;
      uniform float pixelRatio;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vColor = color;
        vAlpha = amp;
        gl_PointSize = (1.3 + amp * 1.6) * pixelRatio;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float gain;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vColor, exp(-r2 * 3.0) * vAlpha * gain);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = -999;
  pts.frustumCulled = false;
  return pts;
}

function starPoints(data, pixelRatio) {
  const n = data.length / 4;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), mag = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const ra = data[i * 4] * DEG, dec = data[i * 4 + 1] * DEG;
    pos[i * 3] = Math.cos(dec) * Math.cos(ra);
    pos[i * 3 + 1] = Math.sin(dec);
    pos[i * 3 + 2] = -Math.cos(dec) * Math.sin(ra);
    const [r, g, b] = tempRgb(data[i * 4 + 3]);
    // 原色轉成線性（shader 最後輸出 sRGB）；要淡化多少、加多少飽和度由 shader 依亮度決定（天文館式的星色）
    const lin = (x) => Math.pow(x, 2.2);
    col.set([lin(r), lin(g), lin(b)], i * 3);
    mag[i] = data[i * 4 + 2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('mag', new THREE.BufferAttribute(mag, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      pixelRatio: { value: pixelRatio },
      limit: { value: 6.5 },   // 極限星等（天空亮的時候調低）
      gain: { value: 1 },
      time: { value: 0 },
      twinkle: { value: 0 },   // 有大氣的地面仰望才閃爍
      colorAmt: { value: 1 },  // 星色強度（0 = 全白，1 = 天文館式加強）
      zenith: { value: new THREE.Vector3() }, // 觀測點天頂（星空 Group 的座標）；零向量 = 不知道，閃爍不分高低
    },
    vertexShader: /* glsl */`
      attribute vec3 color;
      attribute float mag;
      uniform float pixelRatio, limit, time, twinkle;
      uniform vec3 zenith;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vBright;
      varying vec3 vScint;
      float hash1(float n) { return fract(sin(n) * 43758.5453); }
      // 平滑的一維隨機雜訊（時間上不規則、沒有固定節奏）
      float vnoise(float x) { float i = floor(x), f = fract(x); return mix(hash1(i), hash1(i + 1.0), f * f * (3.0 - 2.0 * f)); }
      void main() {
        // 亮的星（4 等以上）顏色、光暈比較明顯；暗星只有淡淡的顏色
        vBright = clamp((4.0 - mag) / 3.5, 0.0, 1.0);
        // 亮度 ∝ 10^(-0.4 m)；大小只隨亮度的 1/4 次方變（不然一等星會大到像月亮）
        float flux = pow(10.0, -0.4 * (mag - 1.0));
        float size = clamp(3.0 * pow(flux, 0.25) + 1.2, 1.8, 10.0) * (1.0 + 0.8 * vBright); // 亮星畫大一點，光暈才看得出顏色
        float a = clamp(pow(10.0, -0.4 * (mag - limit + 1.2)) * 3.0, 0.0, 1.0);
        a *= 1.0 - smoothstep(limit - 0.4, limit + 0.3, mag);
        // 閃爍（大氣湍流）：兩層不同速度的隨機雜訊；越接近地平線（光走過的大氣越厚）閃得越厲害，天頂幾乎不閃
        float seed = fract(sin(dot(position, vec3(12.9898, 78.233, 37.719))) * 43758.5453) * 1000.0;
        float h = dot(zenith, zenith) > 0.5 ? max(dot(position, zenith), 0.0) : 0.5;
        float air = pow(1.0 - h, 2.5);
        float amp = twinkle * mix(0.08, 0.75, air);
        float n = vnoise(time * 7.0 + seed) * 0.6 + vnoise(time * 19.0 + seed * 1.7) * 0.4;
        float tw = max(0.15, 1.0 + amp * (n - 0.5) * 2.2);
        // 低空的亮星：大氣色散，顏色在紅、綠、藍之間亂跳（天狼星在冬天低空最明顯）
        float cs = twinkle * air * vBright;
        vScint = vec3(vnoise(time * 11.0 + seed * 2.3), vnoise(time * 11.0 + seed * 3.1), vnoise(time * 11.0 + seed * 4.7)) - 0.5;
        vScint *= cs * 1.4;
        vColor = color;
        vAlpha = a * tw;
        gl_PointSize = size * pixelRatio;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float gain, colorAmt;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vBright;
      varying vec3 vScint;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        // 星色：溫度的顏色再加飽和（亮星加多一點），中心偏白、外圍光暈帶顏色，像天文館的投影
        float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
        vec3 tint = max(mix(vec3(lum), vColor, 1.6 + 1.4 * vBright), 0.0);
        tint /= max(max(tint.r, max(tint.g, tint.b)), 1e-3);              // 最亮的通道 = 1
        tint = mix(vec3(1.0), tint, colorAmt * (0.45 + 0.55 * vBright));   // 暗星只淡淡上色
        float core = exp(-r2 * 5.0), halo = exp(-r2 * 1.6) * (0.3 + 0.35 * vBright);
        vec3 col = (core * mix(tint, vec3(1.0), 0.25) + halo * tint) / (core + halo);
        col = max(col * (1.0 + vScint), 0.0); // 閃爍時的顏色跳動
        gl_FragColor = vec4(col * gain, (core + halo) * vAlpha * gain);
        #include <colorspace_fragment>
      }`,
    // 透明物件在不透明物件之後才畫，所以要 depthTest，才會被地球、月球擋住
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = -999;
  pts.frustumCulled = false;
  return pts;
}

// 銀河開關（銀河照片＋星塵，不含星表的真實星星）：所有畫面的星空一起開關，之後才建的星空（月球、太陽系視角）也套用
let milkyWayOn = true;
const skies = new Set();
function applyMilkyWay(group) {
  for (const k of ['milkyWay', 'dust']) if (group.userData[k]) group.userData[k].visible = milkyWayOn;
}
export function setMilkyWay(on) {
  milkyWayOn = on;
  for (const g of skies) applyMilkyWay(g);
}

// texBase：貼圖資料夾（'textures'）。星表非同步載入，載好前只有銀河。
export function makeStarSky(texBase = 'textures', { milkyWay: withMilkyWay = true } = {}) {
  const group = new THREE.Group();
  group.name = 'star-sky';
  if (withMilkyWay) {
    group.add(group.userData.milkyWay = milkyWay(`${texBase}/milkyway_eso_4096.jpg`));
    group.add(group.userData.dust = starDust(Math.min(window.devicePixelRatio || 1, 2)));
    applyMilkyWay(group);
    skies.add(group);
  }
  group.userData.points = null;
  addConstellations(group); // 星座連線（constellations.js，開關在那邊）
  loadStars().then(({ data }) => {
    if (!data?.length) return;
    const pts = starPoints(data, Math.min(window.devicePixelRatio || 1, 2));
    group.add(group.userData.points = pts);
    if (group.userData.pending) setSkyBrightness(group, group.userData.pending);
  });
  return group;
}

// 天空亮度：0 = 全黑的太空，1 = 白天（看不到星星）。地面仰望時依太陽仰角設定；twinkle：是否閃爍
// zenith：觀測點天頂的世界方向（給了的話，越接近地平線的星星閃得越厲害）
const _q = new THREE.Quaternion();
export function setSkyBrightness(group, { glow = 0, twinkle = false, time = 0, zenith = null } = {}) {
  group.userData.pending = { glow, twinkle, time, zenith };
  setConstellationGlow(group, glow);
  const pts = group.userData.points;
  const mw = group.userData.milkyWay;
  if (mw) mw.material.uniforms.gain.value = Math.max(0, 1 - glow * 3);
  const dust = group.userData.dust;
  if (dust) dust.material.uniforms.gain.value = Math.max(0, 1 - glow * 4);
  if (!pts) return;
  const u = pts.material.uniforms;
  u.limit.value = THREE.MathUtils.lerp(6.5, -1.5, Math.min(1, glow));
  u.gain.value = glow >= 1 ? 0 : 1;
  u.twinkle.value = twinkle ? 1 : 0;
  u.time.value = time % 10000; // 避免 shader 的浮點精度不夠
  if (zenith) u.zenith.value.copy(zenith).applyQuaternion(group.getWorldQuaternion(_q).invert()).normalize();
  else u.zenith.value.set(0, 0, 0);
}
