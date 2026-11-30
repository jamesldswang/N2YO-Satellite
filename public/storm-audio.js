// 雷聲和雨聲（Web Audio 即時合成，不用音檔）。
// 雷聲照真實的物理順序：閃電後隔「距離 ÷ 聲速」秒才聽到。
// - 近的落雷（< 3.5 km）：先是撕裂般的「霹啪」（一串很短的高頻爆裂聲）
// - 接著一聲「轟」（寬頻雜訊，越遠高頻被空氣吸收得越多，聽起來越悶）
// - 然後是長長的隆隆聲：閃電通道每一段離你的距離不同，聲音陸續到達，再加上地面、雲層的回音，
//   所以是好幾波起伏、越來越低沉的低頻（棕色雜訊＋60 Hz 附近的共振＋20–80 Hz 的悶響），最後拖著殘響慢慢消失。
//   距離越遠隆隆聲拖越久、越低沉。雲間閃電沒有霹啪聲，只有比較柔和的隆隆聲。
// - 雨聲：白雜訊經過帶通（滴答的高頻）加上低頻的「嘩」，音量跟著雨量。
// 瀏覽器規定要使用者點過頁面才能出聲，所以 AudioContext 在 unlock()（按「烏雲閃電」或第一次點擊）時才建立。

const MAX_VOICES = 6;

function rnd(a, b) { return a + Math.random() * (b - a); }

export class StormAudio {
  constructor() {
    this.ctx = null;
    this.active = false;
    this.voices = 0;
    this.muted = false;
  }

  // 使用者手勢裡呼叫：建立或恢復 AudioContext
  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      try { this.build(); } catch (err) { console.warn('Web Audio 無法使用', err); return; }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  build() {
    const ctx = this.ctx = new AudioContext();
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 10; comp.ratio.value = 8; comp.attack.value = 0.004; comp.release.value = 0.5;
    // 壓縮後再補音量（makeup gain）：雷聲整體大聲，但最大聲的霹啪、轟不會爆音
    const makeup = ctx.createGain();
    makeup.gain.value = 2.4;
    this.master.connect(comp).connect(makeup).connect(ctx.destination);
    // 回音：程式產生的 5 秒殘響（左右聲道不同的衰減雜訊，越後面越低沉）
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(8, 2.2);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.55;
    this.reverb.connect(this.wet).connect(this.master);
    // 雜訊來源
    this.white = this.noise(4, 'white');
    this.brown = this.noise(20, 'brown');
    // 雨聲：一直在跑，用音量控制
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.white; rainSrc.loop = true;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7500;
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = this.brown; roarSrc.loop = true;
    const roarLp = ctx.createBiquadFilter(); roarLp.type = 'lowpass'; roarLp.frequency.value = 700;
    this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0;
    const roarGain = ctx.createGain(); roarGain.gain.value = 2.2;
    rainSrc.connect(hp).connect(lp).connect(this.rainGain);
    roarSrc.connect(roarLp).connect(roarGain).connect(this.rainGain);
    this.rainGain.connect(this.master);
    rainSrc.start(); roarSrc.start();
  }

  noise(sec, kind) {
    const ctx = this.ctx;
    const n = Math.floor(sec * ctx.sampleRate);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last; } else d[i] = w;
      peak = Math.max(peak, Math.abs(d[i]));
    }
    for (let i = 0; i < n; i++) d[i] /= peak;
    return buf;
  }

  impulse(sec, decay) {
    const ctx = this.ctx;
    const n = Math.floor(sec * ctx.sampleRate);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / ctx.sampleRate;
        // 越後面越低沉：一階低通的係數隨時間變小
        const k = 0.5 * Math.exp(-t / 1.2) + 0.03;
        lp += k * ((Math.random() * 2 - 1) - lp);
        d[i] = lp * Math.exp(-t / decay) * (t < 0.02 ? t / 0.02 : 1);
      }
    }
    return buf;
  }

  // 有在用（烏雲閃電開著而且在仰望）才出聲
  setActive(on) {
    if (this.ctx && on === this.active) return;
    this.active = on;
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, on ? 0.3 : 0.15);
  }

  setRain(level) {
    if (!this.ctx || Math.abs(level - (this.rainLevel ?? -1)) < 0.01) return;
    this.rainLevel = level;
    this.rainGain.gain.setTargetAtTime(0.16 * level * level, this.ctx.currentTime, 0.5);
  }

  // 雜訊片段：從緩衝區隨機位置開始播
  src(buf, when, dur) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(when, Math.random() * (buf.duration - 1));
    s.stop(when + dur);
    return s;
  }

  // distKm：距離；kind：'cg' 落雷、'ic' 雲間；delay：幾秒後才聽到；pan：−1 左 … 1 右
  thunder(distKm, kind, delay, pan = 0) {
    if (!this.ctx || !this.active || this.ctx.state !== 'running' || this.voices >= MAX_VOICES) return;
    const ctx = this.ctx;
    const T = ctx.currentTime + delay;
    const loud = Math.min(1, 3 / (1 + distKm * 0.5)) * (kind === 'ic' ? 0.7 : 1);
    const dur = 10 + distKm * 1.5 + rnd(0, 6);  // 隆隆聲總長（約 11–30 秒）
    const out = ctx.createStereoPanner();
    out.pan.value = Math.max(-0.85, Math.min(0.85, pan * (0.4 + 0.5 * Math.min(1, 2 / distKm))));
    out.connect(this.master);
    const send = ctx.createGain();
    send.gain.value = 0.5 + Math.min(0.5, distKm / 12); // 越遠回音比例越大
    out.connect(send).connect(this.reverb);
    this.voices++;
    setTimeout(() => { this.voices--; out.disconnect(); send.disconnect(); }, (delay + dur + 1) * 1000);

    // 1. 霹啪：近的落雷才有，一串 6–12 個很短的高頻爆裂
    if (kind === 'cg' && distKm < 3.5) {
      const crackAmp = loud * (1 - distKm / 3.5) * 1.1;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1400;
      const g = ctx.createGain(); g.gain.value = 0;
      hp.connect(g).connect(out);
      const s = this.src(this.white, T, 0.5);
      s.connect(hp);
      let t = T;
      const n = 6 + Math.floor(Math.random() * 7);
      for (let i = 0; i < n; i++) {
        const a = crackAmp * rnd(0.4, 1) * (1 - i / (n * 1.3));
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(a, t + 0.002);
        g.gain.exponentialRampToValueAtTime(0.001, t + rnd(0.012, 0.04));
        t += rnd(0.008, 0.035);
      }
    }

    // 2. 轟：寬頻，越遠越悶
    {
      const t0 = T + (kind === 'cg' && distKm < 3.5 ? 0.06 : 0);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.max(250, 4200 / (1 + distKm)), t0);
      lp.frequency.exponentialRampToValueAtTime(160, t0 + 1.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(loud * (kind === 'cg' ? 1.3 : 0.6), t0 + (kind === 'cg' ? 0.015 : 0.12));
      g.gain.exponentialRampToValueAtTime(0.001, t0 + rnd(0.9, 1.6));
      this.src(this.white, t0, 1.8).connect(lp).connect(g).connect(out);
    }

    // 3. 隆隆聲：好幾波起伏（聲音從閃電通道不同段落陸續到達），濾波越來越低
    {
      const t0 = T + 0.08;
      const N = 256;
      const curve = new Float32Array(N);
      const swells = 6 + Math.floor(Math.random() * 6);
      const bumps = [];
      for (let i = 0; i < swells; i++) {
        bumps.push({ at: i === 0 ? 0.02 : rnd(0.03, 0.8), amp: i === 0 ? 1 : rnd(0.4, 0.95), rise: rnd(0.02, 0.07), fall: rnd(0.1, 0.3) });
      }
      for (let i = 0; i < N; i++) {
        const x = i / (N - 1);
        let v = 0;
        for (const b of bumps) {
          const dx = x - b.at;
          v += b.amp * (dx < 0 ? Math.exp(-((dx / b.rise) ** 2)) : Math.exp(-dx / b.fall));
        }
        // 細微的抖動（滾動感），整體越後面越小，最後收到 0
        v *= (0.85 + 0.3 * Math.random()) * Math.exp(-x * 0.8) * Math.min(1, (1 - x) * 6);
        curve[i] = Math.max(0, v) * loud * 1.4;
      }
      curve[0] = 0;
      const g = ctx.createGain();
      g.gain.value = 0;
      g.gain.setValueCurveAtTime(curve, t0, dur);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.9;
      lp.frequency.setValueAtTime(Math.max(180, 900 / (1 + distKm * 0.4)), t0);
      lp.frequency.exponentialRampToValueAtTime(95, t0 + dur);
      const res = ctx.createBiquadFilter(); res.type = 'peaking'; res.frequency.value = rnd(48, 70); res.Q.value = 1.2; res.gain.value = 9;
      this.src(this.brown, t0, dur + 0.1).connect(lp).connect(res).connect(g).connect(out);
      // 胸口感受到的悶響：20–80 Hz，比隆隆聲慢一點起來、拖更久
      const sub = ctx.createBiquadFilter(); sub.type = 'lowpass'; sub.frequency.value = 80; sub.Q.value = 2.5;
      const sg = ctx.createGain();
      sg.gain.value = 0;
      const subCurve = curve.map((v, i) => (i < 3 ? 0 : (curve[i - 1] + curve[i - 2] + v) / 3 * 2.2));
      sg.gain.setValueCurveAtTime(subCurve, t0 + 0.15, dur);
      this.src(this.brown, t0 + 0.15, dur + 0.2).connect(sub).connect(sg).connect(out);
    }
  }
}
