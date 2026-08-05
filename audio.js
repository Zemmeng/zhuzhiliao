/*
 * 竹知了发声引擎 —— 纯 Web Audio 实时合成，无任何音频素材。
 *
 * 真实竹知了的发声链路：绳子在松香上粘滑摩擦（产生锯齿状弛豫振动）
 * → 振动沿绳传到筒口薄膜 → 空心竹筒作共鸣腔放大成「哇——」声。
 *
 * 合成思路对应：
 *   - 锯齿波 + 少量噪声 = 摩擦源
 *   - 低频锯齿 LFO 做幅度调制 = 粘滑摩擦的颗粒感（沙哑的「呱」味）
 *   - 两个 bandpass 共振峰从低往高扫 = 「w → a」的口型，也就是「哇」
 *   - 转速越快：音量越大、共振峰越亮、基频略升
 */
(function () {
  'use strict';

  function makeNoiseBuffer(ctx) {
    const len = ctx.sampleRate * 1.5;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  const ZhiliaoAudio = {
    ctx: null,
    master: null,
    noiseBuf: null,
    whoosh: null,
    muted: false,

    /** 初始化（需在用户手势里调用一次以解锁自动播放限制） */
    ensure() {
      // iOS 17+：申请 playback 音频会话，否则静音拨键会把 Web Audio 压掉
      if (navigator.audioSession) {
        try { navigator.audioSession.type = 'playback'; } catch (_) { /* 忽略 */ }
      }
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 0.9;
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.ratio.value = 6;
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
        this.noiseBuf = makeNoiseBuffer(this.ctx);
        this._startWhoosh();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    },

    get ready() {
      return !!this.ctx && this.ctx.state === 'running';
    },

    setMuted(m) {
      this.muted = m;
      if (this.master) {
        this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.02);
      }
    },

    /** 持续的风声/摩擦底噪，随转速起伏 */
    _startWhoosh() {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 260;
      bp.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(bp);
      bp.connect(g);
      g.connect(this.master);
      src.start();
      this.whoosh = { bp, g };
    },

    /** 每帧调用：revPerSec 当前转速（圈/秒） */
    setSpin(revPerSec) {
      if (!this.whoosh || !this.ready) return;
      const t = this.ctx.currentTime;
      const k = Math.min(1, revPerSec / 6);
      this.whoosh.g.gain.setTargetAtTime(0.035 * k, t, 0.08);
      this.whoosh.bp.frequency.setTargetAtTime(250 + 900 * k, t, 0.1);
    },

    /**
     * 哇一声。每转满一圈触发一次。
     * @param {number} intensity 0..1，由转速映射
     * @param {number} dur 秒，转得越快「哇」越短促
     * @param {number} [pitch=1] 每只竹知了的音高倍率（筒有大小，声有高低）
     */
    wah(intensity, dur, pitch) {
      pitch = pitch || 1;
      const ctx = this.ensure();
      if (!this.ready) return;
      const k = Math.max(0, Math.min(1, intensity));
      dur = Math.max(0.09, Math.min(0.4, dur));
      const t0 = ctx.currentTime;
      const t1 = t0 + dur + 0.06;

      // ---- 总包络：快起、缓落 ----
      const env = ctx.createGain();
      const peak = 0.22 + 0.55 * k;
      env.gain.setValueAtTime(0, t0);
      env.gain.linearRampToValueAtTime(peak, t0 + 0.018);
      env.gain.setValueAtTime(peak, t0 + dur * 0.5);
      env.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      env.connect(this.master);

      // ---- 共振峰：从 /w/ 扫到 /a/ ----
      const fp = Math.sqrt(pitch); // 共鸣腔大小随筒身走一半
      const f1 = ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.Q.value = 5;
      f1.frequency.setValueAtTime(280 * fp, t0);
      f1.frequency.exponentialRampToValueAtTime((640 + 260 * k) * fp, t0 + dur * 0.45);
      const f2 = ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.Q.value = 8;
      f2.frequency.setValueAtTime(590 * fp, t0);
      f2.frequency.exponentialRampToValueAtTime((1150 + 450 * k) * fp, t0 + dur * 0.45);
      const f1g = ctx.createGain();
      f1g.gain.value = 1.0;
      const f2g = ctx.createGain();
      f2g.gain.value = 0.7;
      f1.connect(f1g);
      f1g.connect(env);
      f2.connect(f2g);
      f2g.connect(env);

      // ---- 粘滑摩擦的颗粒感：低频锯齿做 AM ----
      const am = ctx.createGain();
      am.gain.value = 0.55;
      const lfo = ctx.createOscillator();
      lfo.type = 'sawtooth';
      lfo.frequency.setValueAtTime(50 + 42 * k, t0);
      lfo.frequency.linearRampToValueAtTime(68 + 55 * k, t0 + dur);
      const lfoG = ctx.createGain();
      lfoG.gain.value = 0.45;
      lfo.connect(lfoG);
      lfoG.connect(am.gain);

      // ---- 摩擦源：锯齿波（带一点点音高滑动和随机失谐）----
      const base = (95 + 45 * k + (Math.random() * 10 - 5)) * pitch;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(base, t0);
      osc.frequency.linearRampToValueAtTime(base * 1.12, t0 + dur * 0.55);
      osc.frequency.linearRampToValueAtTime(base * 0.94, t0 + dur);
      const osc2 = ctx.createOscillator();
      osc2.type = 'square';
      osc2.frequency.value = base * 2.02;
      const o2g = ctx.createGain();
      o2g.gain.value = 0.25;

      osc.connect(am);
      osc2.connect(o2g);
      o2g.connect(am);
      am.connect(f1);
      am.connect(f2);

      // ---- 一点气声噪声，模拟绳膜的沙沙质感 ----
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuf;
      noise.loop = true;
      const ng = ctx.createGain();
      ng.gain.value = 0.05 + 0.1 * k;
      noise.connect(ng);
      ng.connect(f2);

      osc.start(t0);
      osc2.start(t0);
      lfo.start(t0);
      noise.start(t0);
      osc.stop(t1);
      osc2.stop(t1);
      lfo.stop(t1);
      noise.stop(t1);
    },
  };

  window.ZhiliaoAudio = ZhiliaoAudio;
})();
