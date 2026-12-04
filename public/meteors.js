// 流星：從地面仰望時，隨機劃過天空的發光短線（tail.js 的發光帶子，頭亮尾淡）。
// 畫在星空 Group 裡（赤道座標），流星雨的輻射點就是固定的赤經赤緯；每顆流星沿大圓「遠離輻射點」的方向飛。
// 流星雨期間（MAJOR_SHOWERS，極大日前後幾天）輻射點的流星變多，其他時候只有零星的偶發流星。
// 數量比真實多（真實的流星雨極大每小時幾十到一百多顆），不然要盯很久才看得到一顆。
import * as THREE from 'three';
import { makeTail, setTailPoints, TAIL_POINTS } from './tail.js';

const DEG = Math.PI / 180;
const POOL = 16;
const R = 0.97; // 星空 Group 裡的半徑（星星在 1，星座線 0.995）

// 主要流星雨：極大日（月、日）、輻射點赤經赤緯（度）、ZHR（每小時天頂流星數）、活動半寬（天）、母體
export const MAJOR_SHOWERS = [
  { name: '象限儀座流星雨', month: 1, day: 3, ra: 230, dec: 49, zhr: 110, width: 1, parent: '小行星 2003 EH1', nameEn: "Quadrantids", parentEn: "asteroid 2003 EH1" },
  { name: '天琴座流星雨', month: 4, day: 22, ra: 271, dec: 34, zhr: 18, width: 2, parent: '柴契爾彗星', nameEn: "Lyrids", parentEn: "Comet Thatcher" },
  { name: '寶瓶座 η 流星雨', month: 5, day: 6, ra: 338, dec: -1, zhr: 50, width: 4, parent: '哈雷彗星', nameEn: "Eta Aquariids", parentEn: "Halley's Comet" },
  { name: '英仙座流星雨', month: 8, day: 12, ra: 48, dec: 58, zhr: 100, width: 4, parent: '斯威夫特－塔特爾彗星', nameEn: "Perseids", parentEn: "Comet Swift–Tuttle" },
  { name: '獵戶座流星雨', month: 10, day: 21, ra: 95, dec: 16, zhr: 20, width: 4, parent: '哈雷彗星', nameEn: "Orionids", parentEn: "Halley's Comet" },
  { name: '獅子座流星雨', month: 11, day: 17, ra: 152, dec: 22, zhr: 15, width: 2, parent: '坦普－塔特爾彗星', nameEn: "Leonids", parentEn: "Comet Tempel–Tuttle" },
  { name: '雙子座流星雨', month: 12, day: 14, ra: 112, dec: 33, zhr: 150, width: 2.5, parent: '小行星法厄同', nameEn: "Geminids", parentEn: "asteroid Phaethon" },
  { name: '小熊座流星雨', month: 12, day: 22, ra: 217, dec: 76, zhr: 10, width: 1.5, parent: '塔特爾彗星', nameEn: "Ursids", parentEn: "Comet Tuttle" },
];

// 赤經赤緯 → 星空 Group 的座標（+X 春分點、+Y 北極、−Z 赤經 90°）
export function raDecDir(ra, dec, out = new THREE.Vector3()) {
  const c = Math.cos(dec * DEG);
  return out.set(c * Math.cos(ra * DEG), Math.sin(dec * DEG), -c * Math.sin(ra * DEG));
}

// ms 時正在活動的流星雨：[{ shower, act（0–1）, days（離極大幾天，負的是還沒到）}]，最活躍的在前
export function activeShowers(ms) {
  const d = new Date(ms);
  const out = [];
  for (const s of MAJOR_SHOWERS) {
    let best = Infinity;
    for (const y of [d.getUTCFullYear() - 1, d.getUTCFullYear(), d.getUTCFullYear() + 1]) {
      const days = (ms - Date.UTC(y, s.month - 1, s.day)) / 864e5;
      if (Math.abs(days) < Math.abs(best)) best = days;
    }
    const act = Math.exp(-((best / s.width) ** 2));
    if (act > 0.02) out.push({ shower: s, act, days: best });
  }
  return out.sort((a, b) => b.act * b.shower.zhr - a.act * a.shower.zhr);
}

export class Meteors {
  // group：星空 Group（app.js 的 stars）
  constructor(group) {
    this.group = group;
    this.pool = Array.from({ length: POOL }, () => {
      const mesh = makeTail(new THREE.Color(1, 1, 1));
      mesh.renderOrder = 6;
      group.add(mesh);
      return { mesh, live: false, pts: Array.from({ length: TAIL_POINTS }, () => new THREE.Vector3()) };
    });
    this.enabled = false;
    this.next = 0;
    this.last = 0;
    this._up = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._r = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._d = new THREE.Vector3();
  }

  setEnabled(on) {
    this.enabled = on;
    if (!on) for (const m of this.pool) { m.live = false; m.mesh.visible = false; }
  }

  // 每幀呼叫。ms：模擬時刻（決定哪個流星雨）；upWorld：觀測點天頂（世界座標）；show：現在是不是地球仰望；
  // glow：天空亮度（0 夜、1 白天），白天幾乎看不到流星
  update(ms, upWorld, show, glow, pixelRatio = 1) {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - (this.last || now));
    this.last = now;
    if (!this.enabled || !show) {
      for (const m of this.pool) if (m.mesh.visible) m.mesh.visible = false;
      return;
    }
    // 天頂換到星空 Group 的座標（Group 只有旋轉和等比縮放）
    this.group.getWorldQuaternion(this._q).invert();
    const up = this._up.copy(upWorld).applyQuaternion(this._q).normalize();

    const showers = activeShowers(ms);
    // 每秒幾顆：偶發 0.3 顆，流星雨依 ZHR 加上去（最多約 2 顆／秒）
    const rate = 0.3 + showers.reduce((sum, a) => sum + 1.7 * Math.min(1, a.shower.zhr / 150) * a.act, 0);
    this.next -= dt;
    if (this.next <= 0) {
      this.next = -Math.log(1 - Math.random()) / rate; // 卜瓦松過程
      this.spawn(showers, rate, up, now);
    }

    for (const m of this.pool) {
      if (!m.live) continue;
      const k = (now - m.t0) / m.dur;
      if (k >= 1) { m.live = false; m.mesh.visible = false; continue; }
      // 頭從 0 跑到 len，尾巴長度先變長再隨頭一起往前
      const head = m.len * k;
      const tail = Math.min(head, m.len * 0.6);
      for (let i = 0; i < TAIL_POINTS; i++) {
        const a = head - (tail * i) / (TAIL_POINTS - 1);
        m.pts[i].copy(m.s).multiplyScalar(Math.cos(a)).addScaledVector(m.d, Math.sin(a)).multiplyScalar(R);
      }
      setTailPoints(m.mesh, m.pts);
      const u = m.mesh.material.uniforms;
      // 亮度：很快亮起、最後一下子燒完（偶爾最後爆亮一下）
      const env = Math.min(1, k * 6) * (1 - k ** 3) * (m.flare && k > 0.75 ? 1.6 : 1);
      u.opacity.value = env * m.bright * (1 - 0.85 * glow);
      u.widthPx.value = m.width * pixelRatio * (m.flare && k > 0.75 ? 1.5 : 1);
      m.mesh.visible = true;
    }
  }

  spawn(showers, rate, up, now) {
    const m = this.pool.find((x) => !x.live);
    if (!m) return;
    // 選流星雨（依各自的流星數比例）或偶發流星（隨機輻射點）
    let pick = Math.random() * rate - 0.3;
    let shower = null;
    for (const a of showers) {
      pick -= 1.7 * Math.min(1, a.shower.zhr / 150) * a.act;
      if (pick < 0) { shower = a.shower; break; }
    }
    const radiant = shower ? raDecDir(shower.ra, shower.dec, this._r) : this._r.randomDirection();
    // 起點：地平線上 12° 以上，離輻射點 8°–80°
    let ok = false;
    for (let tries = 0; tries < 30 && !ok; tries++) {
      this._s.randomDirection();
      const el = this._s.dot(up), dist = Math.acos(THREE.MathUtils.clamp(this._s.dot(radiant), -1, 1));
      ok = el > Math.sin(12 * DEG) && dist > 8 * DEG && dist < 80 * DEG;
    }
    if (!ok) return;
    m.s = (m.s || new THREE.Vector3()).copy(this._s);
    // 沿大圓遠離輻射點的切線方向：−radiant 垂直於起點的分量（要和起點垂直，點才會留在球面上）
    m.d = (m.d || new THREE.Vector3()).copy(this._s).multiplyScalar(this._s.dot(radiant)).sub(radiant).normalize();
    if (m.d.lengthSq() < 0.5) return;
    m.len = (10 + Math.random() * 28) * DEG;
    m.dur = 0.5 + Math.random() * 1.0;
    m.t0 = now;
    m.bright = 1.0 + Math.random() * 1.2;
    m.width = 5 + Math.random() * 6;
    m.flare = Math.random() < 0.15;
    // 顏色：大多白偏黃，少數偏綠（鎂、鎳）或偏橘（鈉）
    const r = Math.random();
    m.mesh.material.uniforms.color.value.setRGB(...(r < 0.6 ? [1, 0.95, 0.8] : r < 0.85 ? [0.6, 1, 0.75] : [1, 0.7, 0.4]));
    m.live = true;
  }
}

// 月面撞擊閃光：月球沒有大氣，流星體直接撞上月面，在暗面閃一下（地球上的望遠鏡也觀測得到，流星雨期間比較多）。
// 加在月球的 mesh 底下（月球座標，半徑 1），每個閃光是一個固定像素大小的光點，0.1–0.5 秒。亮面上的閃光被陽光蓋過，比較淡
const FLASH_POOL = 24;
export class ImpactFlashes {
  constructor(moonMesh) {
    this.moon = moonMesh;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(FLASH_POOL * 3), 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(FLASH_POOL), 1));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(FLASH_POOL), 1));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      vertexShader: `attribute float alpha, size; varying float vA;
        void main() { vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size; }`,
      fragmentShader: `varying float vA;
        void main() { vec2 d = gl_PointCoord * 2.0 - 1.0; float r2 = dot(d, d);
          float a = vA * (exp(-r2 * 40.0) + 0.5 * exp(-r2 * 6.0));
          gl_FragColor = vec4(vec3(1.0, 0.9, 0.7) * a, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    moonMesh.add(this.points);
    this.pool = Array.from({ length: FLASH_POOL }, () => ({ live: false, p: new THREE.Vector3() }));
    this.next = 0;
    this.last = 0;
    this._q = new THREE.Quaternion();
    this._c = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  // ms：模擬時刻；cameraPos：鏡頭位置（世界座標，月心在原點）；sunDir：太陽方向（世界座標）
  update(ms, cameraPos, sunDir, on, pixelRatio = 1) {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - (this.last || now));
    this.last = now;
    this.points.visible = on;
    if (!on) return;
    this.moon.getWorldQuaternion(this._q).invert();
    const cam = this._c.copy(cameraPos).applyQuaternion(this._q).normalize();
    const sun = this._s.copy(sunDir).applyQuaternion(this._q).normalize();
    const rate = 0.6 + activeShowers(ms).reduce((sum, a) => sum + 2 * Math.min(1, a.shower.zhr / 150) * a.act, 0);
    this.next -= dt;
    if (this.next <= 0) {
      this.next = -Math.log(1 - Math.random()) / rate;
      const f = this.pool.find((x) => !x.live);
      if (f) {
        // 只在鏡頭看得到的那半邊產生（背面的看不到，產生了也浪費）
        for (let k = 0; k < 20; k++) { f.p.randomDirection(); if (f.p.dot(cam) > 0.15) break; }
        f.p.multiplyScalar(1.002);
        f.t0 = now;
        f.dur = 0.12 + Math.random() * 0.4;
        f.size = 10 + Math.random() * 18;
        f.bright = (0.6 + Math.random() * 0.8) * (f.p.dot(sun) > 0 ? 0.35 : 1);
        f.live = true;
      }
    }
    const a = this.points.geometry.attributes;
    this.pool.forEach((f, i) => {
      let alpha = 0;
      if (f.live) {
        const k = (now - f.t0) / f.dur;
        if (k >= 1) f.live = false;
        else alpha = f.bright * (k < 0.15 ? k / 0.15 : (1 - k) ** 2 / 0.72);
      }
      a.position.setXYZ(i, f.p.x, f.p.y, f.p.z);
      a.alpha.setX(i, alpha);
      a.size.setX(i, (f.size || 0) * pixelRatio);
    });
    a.position.needsUpdate = a.alpha.needsUpdate = a.size.needsUpdate = true;
  }
}
