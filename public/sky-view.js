// 仰望：站在月球或任一行星（含冥王星）的表面往天空看。地球的仰望（台灣）在 app.js，這裡是其他天體。
// - 太陽、行星、地球、月亮都在真實方向（planets.js 日心位置、sun-moon.js 月亮），大小是真實的視直徑，
//   太小時放大到至少 MIN_PX 像素（看得到相位：亮面朝太陽）。
// - 星空是 starfield.js 的真實星表＋銀河（黃道座標），地平線、方位、仰角 30°／60° 的圈和地球仰望一樣。
// - 觀測點的地平座標用 bodies.js 的 IAU 自轉模型，所以天體會照那顆星球的自轉東升西落（火星一天 24.6 小時、木星 9.9 小時…）。
// - 有大氣的（火星、金星）白天天空變亮、星星消失；金星被厚雲包住，地面看不到星空。
// 場景座標同太陽系示意：黃道 x → +X、黃道北 → +Y、黃道 y → −Z；鏡頭在原點。
import * as THREE from 'three';
import { L } from './i18n.js';
import { PLANETS, planetPosition } from './planets.js';
import { moonEcliptic } from './sun-moon.js';
import { makeStarSky, setSkyBrightness, ECLIPTIC_TILT } from './starfield.js';
import { BODIES, AU_KM, bodyAxes, eclToScene, bodyTexture, orientBody, makeSaturnRing, saturnRingTexture } from './bodies.js';

const DEG = Math.PI / 180;
const D = 100;          // 天體畫在離鏡頭 D 的地方（只有方向和視大小有意義）
const GROUND_R = 50;    // 地面半球（比 D 近，才擋得住地平線下的天體）
const MIN_PX = 5;       // 行星、月亮至少幾像素（直徑）
const SUN_MIN_PX = 9;
const EARTH_KM = 6371;
export const HOME_LOOK_EL = 25;

// 觀測點（緯度、東經）、地面顏色、大氣（sky：白天的天空顏色；glowMin：最暗時的天空亮度，金星一直是厚雲）
export const SITES = {
  moon: { place: '靜海基地（阿波羅 11 號）', lat: 0.674, lon: 23.473, ground: 0x2a2a2a },
  mercury: { place: '卡路里盆地', lat: 30.5, lon: 170.2, ground: 0x2b2826 },
  venus: { place: '金星 13 號著陸點', lat: -7.5, lon: 303, ground: 0x3a2a18, sky: 0xc98b3e, glowMin: 1, cloudy: true },
  mars: { place: '傑澤羅撞擊坑（毅力號）', lat: 18.44, lon: 77.45, ground: 0x4a2a1a, sky: 0xc9a07a },
  jupiter: { place: '大紅斑附近的雲頂', lat: -22, lon: 0, ground: 0x6b5a45, gas: true },
  saturn: { place: '北緯 30° 的雲頂', lat: 30, lon: 0, ground: 0x6e6450, gas: true },
  uranus: { place: '赤道雲頂', lat: 0, lon: 0, ground: 0x3e6a70, gas: true },
  neptune: { place: '赤道雲頂', lat: 0, lon: 0, ground: 0x24366e, gas: true },
  pluto: { place: '史波尼克平原（湯博區）', lat: 25, lon: 175, ground: 0x4d4238 },
};
export const SKY_BODIES = ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];

// 天體材質：貼圖 × 朝太陽那面的亮度（每顆有自己的太陽方向，所以月亮、金星、水星看得出相位）
function bodyMaterial(map, color) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, hasMap: { value: map ? 1 : 0 }, color: { value: new THREE.Color(color ?? 0xffffff) }, sunDir: { value: new THREE.Vector3(1, 0, 0) }, skyGlow: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      varying vec3 vN;
      void main() {
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D map;
      uniform float hasMap;
      uniform vec3 color, sunDir;
      uniform float skyGlow;
      varying vec2 vUv;
      varying vec3 vN;
      void main() {
        vec3 c = hasMap > 0.5 ? texture2D(map, vUv).rgb : color;
        float d = dot(normalize(vN), sunDir);
        float light = smoothstep(-0.04, 0.12, d) * (0.35 + 0.75 * max(d, 0.0));
        // 有大氣的星球白天仰望：天體的光加在天空上（暗面看不到、亮面變淡），夜晚不透明（擋住星星）
        gl_FragColor = vec4(c * (0.015 * (1.0 - skyGlow) + light * 1.15), 1.0 - skyGlow);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,245,220,1)');
  grad.addColorStop(0.18, 'rgba(255,225,160,0.55)');
  grad.addColorStop(0.45, 'rgba(255,190,110,0.12)');
  grad.addColorStop(1, 'rgba(255,160,60,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 黃道座標 AU 的日心位置（{x,y,z}）
function helio(id, ms) {
  if (id === 'sun') return { x: 0, y: 0, z: 0 };
  if (id === 'moon') {
    const e = helio('earth', ms);
    const m = moonEcliptic(ms);
    const r = (m.dist * EARTH_KM) / AU_KM;
    return { x: e.x + r * Math.cos(m.lat) * Math.cos(m.lon), y: e.y + r * Math.cos(m.lat) * Math.sin(m.lon), z: e.z + r * Math.sin(m.lat) };
  }
  return planetPosition(PLANETS.find((p) => p.id === id), ms);
}

export class SkyView {
  // earthMap：地球畫面的日間貼圖 uniform（共用）
  constructor(canvas, earthMap) {
    this.canvas = canvas;
    this.earthMap = earthMap;
    this.on = false;
    this.body = 'moon';
    this.track = null;      // 點名稱後一直對準的天體 id
    this.lookAz = 180;
    this.lookEl = HOME_LOOK_EL;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1000);

    this.stars = makeStarSky('textures');
    this.stars.rotation.x = ECLIPTIC_TILT;
    this.stars.scale.setScalar(800);
    this.scene.add(this.stars);

    // 天體
    this.items = [];
    const ids = ['sun', ...PLANETS.map((p) => p.id), 'moon'];
    for (const id of ids) {
      const b = BODIES[id];
      let mesh;
      if (id === 'sun') {
        mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.MeshBasicMaterial({ map: bodyTexture('sun'), color: 0xfff1d0 }));
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        this.sunGlow = glow;
        this.scene.add(glow);
      } else {
        mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), bodyMaterial(bodyTexture(id)));
        if (id === 'saturn') {
          this.ringMat = new THREE.MeshBasicMaterial({ map: saturnRingTexture(), side: THREE.DoubleSide, transparent: true, depthWrite: false, color: 0xbbbbbb });
          mesh.add(makeSaturnRing(1, this.ringMat));
        }
      }
      this.scene.add(mesh);
      this.items.push({ id, mesh, km: b.km, label: null, dir: new THREE.Vector3() });
    }
    this.byId = new Map(this.items.map((it) => [it.id, it]));

    // 地面、地平線、仰角圈（本地座標：+Y 天頂、−Z 北、+X 東；update() 依觀測點轉向）
    this.local = new THREE.Group();
    this.groundMat = new THREE.MeshBasicMaterial({ color: 0x222222, side: THREE.BackSide });
    const ground = new THREE.Mesh(new THREE.SphereGeometry(GROUND_R, 48, 12, 0, Math.PI * 2, Math.PI / 2 + 0.004, Math.PI / 2), this.groundMat);
    this.local.add(ground);
    const ringLine = (el, color, opacity) => {
      const pts = [];
      for (let i = 0; i <= 180; i++) {
        const a = (i / 180) * Math.PI * 2, r = Math.cos(el * DEG) * (GROUND_R - 1);
        pts.push(new THREE.Vector3(Math.sin(a) * r, Math.sin(el * DEG) * (GROUND_R - 1), -Math.cos(a) * r));
      }
      return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    };
    // 地平座標格線（app.js「地平格線」開關，setAltAz）：仰角 30°、60° 的圈和每 45° 的方位線
    this.altAzLines = [ringLine(30, 0x8fa6c4, 0.3), ringLine(60, 0x8fa6c4, 0.3)];
    for (let az = 0; az < 360; az += 45) {
      const pts = [];
      for (let el = 0; el <= 90; el += 3) {
        const r = Math.cos(el * DEG) * (GROUND_R - 1);
        pts.push(new THREE.Vector3(Math.sin(az * DEG) * r, Math.sin(el * DEG) * (GROUND_R - 1), -Math.cos(az * DEG) * r));
      }
      this.altAzLines.push(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x8fa6c4, transparent: true, opacity: 0.22, depthWrite: false })));
    }
    this.horizonLine = ringLine(0, 0xffd166, 0.9); // 黃色地平線（app.js「地平線」開關，setHorizon）
    this.local.add(this.horizonLine, ...this.altAzLines);
    this.scene.add(this.local);

    // 標籤
    this.labelsEl = document.createElement('div');
    this.labelsEl.id = 'sky-labels';
    this.labelsEl.hidden = true;
    document.getElementById('labels').after(this.labelsEl);
    for (const it of this.items) {
      const b = BODIES[it.id];
      it.label = this.makeLabel(L(`${b.name} ${b.en}`, b.en), it.id === 'sun' ? 'sun' : it.id === 'earth' ? 'earth' : '');
      // 點名稱：對準並放大到看得到圓面（行星的相位、土星環）
      it.label.classList.add('clickable');
      it.label.title = L('點一下對準並放大', 'Click to aim and zoom in');
      it.label.addEventListener('click', () => this.zoomTo(it.id));
    }
    this.compass = [[L('北', 'N'), 0], [L('東', 'E'), 90], [L('南', 'S'), 180], [L('西', 'W'), 270]].map(([t, az]) => ({ az, el: this.makeLabel(t, 'compass') }));

    // 拖曳轉視線、滾輪縮放
    this.drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.on) return;
      this.drag = { x: e.clientX, y: e.clientY };
      this.track = null;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.on || !this.drag) return;
      const k = this.camera.fov / canvas.clientHeight;
      this.lookAz = (this.lookAz - (e.clientX - this.drag.x) * k + 360) % 360;
      this.lookEl = THREE.MathUtils.clamp(this.lookEl + (e.clientY - this.drag.y) * k, -10, 89);
      this.drag = { x: e.clientX, y: e.clientY };
    });
    const end = () => { this.drag = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => {
      if (!this.on) return;
      e.preventDefault();
      this.camera.fov = THREE.MathUtils.clamp(this.camera.fov * (e.deltaY > 0 ? 1.08 : 0.92), 0.01, 100);
      this.camera.updateProjectionMatrix();
    }, { passive: false });

    this.up = new THREE.Vector3(); this.north = new THREE.Vector3(); this.east = new THREE.Vector3();
    this.info = {};   // 給 app.js 的提示列：{ sun: {el, az}, place }
    this._v = new THREE.Vector3(); this._m = new THREE.Matrix4(); this._p = new THREE.Vector3();
  }

  // app.js「地平格線」開關
  setAltAz(on) {
    for (const l of this.altAzLines) l.visible = on;
  }

  // app.js「地平線」開關
  setHorizon(on) {
    this.horizonLine.visible = on;
  }

  makeLabel(text, kind) {
    const el = document.createElement('div');
    el.className = `label sky-label ${kind}`;
    el.textContent = text;
    this.labelsEl.append(el);
    return el;
  }

  setOn(on) {
    this.on = on;
    this.labelsEl.hidden = !on;
    this.drag = null;
  }

  setBody(id) {
    if (!SITES[id]) return;
    this.body = id;
    this.resetLook();
  }

  resetLook() {
    this.track = null;
    this.lookAz = 180;
    this.lookEl = HOME_LOOK_EL;
    this.camera.fov = 70;
    this.camera.updateProjectionMatrix();
  }

  // 對準某個天體（點清單用）
  lookAt(id) {
    const it = this.byId.get(id);
    if (!it) return;
    const h = this.horizontal(it.dir);
    this.lookAz = h.az;
    this.lookEl = THREE.MathUtils.clamp(h.el, -10, 89);
  }

  // 對準並放大：圓面約佔畫面高度的 1/4（最多放大到視野 0.01°，像望遠鏡）
  zoomTo(id) {
    const it = this.byId.get(id);
    if (!it) return;
    this.lookAt(id);
    this.track = id; // 加速模擬時天體跑得快，之後每幀繼續對準，直到拖曳或重置
    this.camera.fov = THREE.MathUtils.clamp((it.angDeg ?? 1) * 4, 0.01, 70);
    this.camera.updateProjectionMatrix();
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // 場景方向 → 地平座標（度）
  horizontal(dir) {
    const el = Math.asin(THREE.MathUtils.clamp(dir.dot(this.up), -1, 1)) / DEG;
    const az = (Math.atan2(dir.dot(this.east), dir.dot(this.north)) / DEG + 360) % 360;
    return { el, az };
  }

  update(ms) {
    const site = SITES[this.body];
    // 觀測點的天頂、北、東（黃道座標 → 場景座標）
    const ax = bodyAxes(this.body, ms);
    const X = eclToScene(ax.x, new THREE.Vector3()), Yv = eclToScene(ax.y, new THREE.Vector3()), Z = eclToScene(ax.z, new THREE.Vector3());
    const la = site.lat * DEG, lo = site.lon * DEG;
    this.up.copy(X).multiplyScalar(Math.cos(la) * Math.cos(lo)).addScaledVector(Yv, Math.cos(la) * Math.sin(lo)).addScaledVector(Z, Math.sin(la)).normalize();
    this.north.copy(Z).addScaledVector(this.up, -Z.dot(this.up)).normalize();
    this.east.crossVectors(this.north, this.up);
    // 本地座標：+X 東、+Y 天頂、+Z 南
    this.local.quaternion.setFromRotationMatrix(this._m.makeBasis(this.east, this.up, this._v.copy(this.north).negate()));

    const obs = helio(this.body, ms);
    const sunPos = eclToScene(helio('sun', ms), new THREE.Vector3());
    const pxScale = (2 * Math.tan((this.camera.fov * DEG) / 2)) / Math.max(1, this.canvas.clientHeight);
    let sunH = null;
    for (const it of this.items) {
      const shown = it.id !== this.body;
      it.mesh.visible = shown;
      it.label.style.display = 'none';
      if (!shown) continue;
      const h = helio(it.id, ms);
      const rel = eclToScene({ x: h.x - obs.x, y: h.y - obs.y, z: h.z - obs.z }, this._p);
      const distKm = rel.length() * AU_KM;
      it.dir.copy(rel).normalize();
      it.distKm = distKm;
      const angR = Math.asin(Math.min(1, it.km / distKm));      // 視半徑（弧度）
      const minR = ((it.id === 'sun' ? SUN_MIN_PX : MIN_PX) / 2) * pxScale; // 最小半徑（tan）
      const r = D * Math.max(Math.tan(angR), minR);
      it.mesh.position.copy(it.dir).multiplyScalar(D);
      it.mesh.scale.setScalar(r);
      it.angDeg = (2 * angR) / DEG;
      if (it.id === 'sun') {
        sunH = this.horizontal(it.dir);
        this.sunGlow.position.copy(it.mesh.position);
        this.sunGlow.scale.setScalar(Math.max(r * 9, D * 70 * pxScale));
        orientBody(it.mesh, 'sun', ms);
      } else {
        // 亮面朝太陽：太陽相對這顆天體的方向
        it.mesh.material.uniforms.sunDir.value.copy(sunPos).sub(eclToScene(h, this._v)).normalize();
        if (it.id === 'earth') {
          const u = it.mesh.material.uniforms;
          if (this.earthMap.value && u.map.value !== this.earthMap.value) { u.map.value = this.earthMap.value; u.hasMap.value = 1; }
          orientBody(it.mesh, 'earth', ms);
        } else orientBody(it.mesh, it.id, ms);
      }
    }
    this.info = { sun: sunH, place: site.place, lat: site.lat, lon: site.lon };
    if (this.track) this.lookAt(this.track);

    // 天空亮度：有大氣的星球依太陽仰角變亮；金星一直是厚雲
    const day = sunH ? THREE.MathUtils.smoothstep(sunH.el, -12, 4) : 0;
    let glow = 0;
    if (site.sky) glow = Math.max(site.glowMin ?? 0, day);
    const sky = site.sky ? new THREE.Color(0x000000).lerp(new THREE.Color(site.sky), site.cloudy ? 0.15 + 0.6 * day : day * 0.9) : new THREE.Color(0x000000);
    this.scene.background.copy(sky);
    setSkyBrightness(this.stars, { glow, twinkle: Boolean(site.sky), time: performance.now() / 1000, zenith: this.up });
    for (const it of this.items) { const u = it.mesh.material.uniforms; if (u?.skyGlow) u.skyGlow.value = glow; }
    // 厚雲時太陽、行星也看不到
    for (const it of this.items) if (site.cloudy && it.id !== this.body) it.mesh.visible = false;
    this.sunGlow.visible = !site.cloudy;
    this.groundMat.color.set(site.ground).multiplyScalar(0.25 + 0.75 * day);

    // 鏡頭
    const az = this.lookAz * DEG, el = this.lookEl * DEG;
    const dir = this._v.copy(this.north).multiplyScalar(Math.cos(el) * Math.cos(az)).addScaledVector(this.east, Math.cos(el) * Math.sin(az)).addScaledVector(this.up, Math.sin(el));
    this.camera.position.set(0, 0, 0);
    this.camera.up.copy(this.up);
    this.camera.lookAt(dir);
    this.camera.updateMatrixWorld();
    this.placeLabels(pxScale, site);
  }

  placeLabels(pxScale, site) {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const put = (el, world, dx = 0, dy = 0) => {
      const v = this._p.copy(world).project(this.camera);
      const ok = v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05;
      el.style.display = ok ? '' : 'none';
      if (ok) el.style.transform = `translate(${(((v.x + 1) / 2) * w + dx).toFixed(1)}px, ${(((1 - v.y) / 2) * h + dy).toFixed(1)}px)`;
    };
    for (const it of this.items) {
      if (!it.mesh.visible) continue;
      if (this.horizontal(it.dir).el < -0.5) continue; // 地平線下
      const rPx = it.mesh.scale.x / (D * pxScale);
      put(it.label, it.mesh.position, rPx * 0.7 + 4, -rPx * 0.7 - 4);
    }
    for (const c of this.compass) {
      const a = c.az * DEG;
      const v = this._v.copy(this.north).multiplyScalar(Math.cos(a)).addScaledVector(this.east, Math.sin(a)).multiplyScalar(GROUND_R);
      put(c.el, v);
    }
    void site;
  }
}
