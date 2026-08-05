/*
 * 竹知了 · 主逻辑
 *
 * - 你的指针就是握竹棒的手，竹筒用一根「只拉不推」的绳子（距离约束 + Verlet 积分）拴着
 * - 可以往竹棒上多拴几只，绳长、筒身、音高各不相同，甩起来「哇」声此起彼伏
 * - 每当某只竹筒绕手转满一圈，就触发它的一声「哇」（见 audio.js）
 * - 支持：鼠标/触屏画圈、自动甩、⚡ 加速、摇手机（DeviceMotion）
 */
(function () {
  'use strict';

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const speedEl = document.getElementById('speedVal');
  const hintEl = document.getElementById('hint');
  const btnLess = document.getElementById('btnLess');
  const btnMore = document.getElementById('btnMore');
  const btnAuto = document.getElementById('btnAuto');
  const btnBoost = document.getElementById('btnBoost');
  const btnShake = document.getElementById('btnShake');
  const btnMute = document.getElementById('btnMute');

  const TAU = Math.PI * 2;
  const MAX_TOYS = 6;
  // 每只的个性：绳长、绑点位置、筒身大小、音高、表情（互不相同，甩起来才不同步不扎堆）
  const LEN_K = [0.96, 0.6, 1.32, 0.78, 1.5, 1.14];
  const OFF_K = [0, -0.14, 0.14, -0.27, 0.27, -0.4];
  const SIZE_K = [1, 0.9, 1.08, 0.85, 1.15, 0.95];
  const PITCH = [1, 0.88, 1.12, 0.8, 1.22, 0.95];

  let W = 0, H = 0, DPR = 1;
  let ropeLen = 170;

  function makeToy(i) {
    return {
      lenK: LEN_K[i % LEN_K.length],
      offK: OFF_K[i % OFF_K.length],
      sizeK: SIZE_K[i % SIZE_K.length],
      pitch: PITCH[i % PITCH.length],
      face: i % MAX_TOYS,
      mass: { x: 0, y: 0, px: 0, py: 0 },
      theta: Math.PI / 2,
      omega: 0,
      revAccum: 0,
      flash: 0,
      trail: [],
    };
  }

  const state = {
    mode: 'hand',            // hand | auto | shake
    pointerDown: false,
    everTouched: false,      // 用户是否已经上过手
    pointer: { x: 0, y: 0 },
    handle: { x: 0, y: 0 },  // 手（竹棒）位置
    toys: [makeToy(0)],
    autoPhase: 0,
    autoSpeed: 0,            // 自动甩当前转速 rev/s
    boost: 0,                // ⚡ 加速的额外转速，随时间衰减
    shakeSpeed: 0,           // 摇手机估算转速 rev/s
    particles: [],           // 「哇」字粒子
    rings: [],               // 声波圆环
  };

  const toyLen = (toy) => ropeLen * toy.lenK;
  // 每只绳子绑在竹棒（横握）上的不同位置
  const anchorX = (toy) => state.handle.x + ropeLen * toy.offK;
  const anchorY = () => state.handle.y;

  // ---------------------------------------------------------------- 布局

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * DPR;
    canvas.height = H * DPR;
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ropeLen = Math.max(110, Math.min(220, Math.min(W, H) * 0.24));
    // 用户还没上手时（含加载中浏览器调整视口），把玩具直接安放到画面中心
    if (!state.everTouched && !state.pointerDown && state.mode === 'hand') restSnap();
  }

  /** 所有竹知了静止悬挂在画面中心 */
  function restSnap() {
    state.pointer.x = state.handle.x = W / 2;
    state.pointer.y = state.handle.y = H * 0.42;
    for (const toy of state.toys) hangToy(toy);
  }

  /** 单只归位：垂在自己绑点的正下方 */
  function hangToy(toy) {
    toy.mass.x = toy.mass.px = anchorX(toy);
    toy.mass.y = toy.mass.py = anchorY() + toyLen(toy);
    toy.theta = Math.PI / 2;
    toy.omega = 0;
    toy.revAccum = 0;
    toy.trail.length = 0;
  }

  window.addEventListener('resize', resize);
  resize();

  // ---------------------------------------------------------------- 输入

  // 声音解锁：iOS 只认 touchend/click 这类「抬起」手势，所以不能挂在 pointerdown 上；
  // 而且要等 AudioContext 真正 running 才隐藏提示，解锁失败下次手势会再试
  const UNLOCK_EVENTS = ['pointerup', 'touchend', 'click', 'keydown'];
  function unlockAudio() {
    // 手势已经给过了，提示就退场；万一这次没解锁成功，后续手势会继续悄悄重试
    hintEl.classList.add('gone');
    ZhiliaoAudio.ensure();
    const actx = ZhiliaoAudio.ctx;
    if (!actx) return;
    const settle = () => {
      if (actx.state !== 'running') return;
      UNLOCK_EVENTS.forEach((t) => window.removeEventListener(t, unlockAudio));
    };
    settle();
    actx.resume().then(settle).catch(() => {});
  }
  UNLOCK_EVENTS.forEach((t) => window.addEventListener(t, unlockAudio));
  // 切后台立即挂起声音（渲染循环会暂停，但音频线程不会，风声底噪会一直响）；
  // 回到前台（或来电打断结束）再接上
  document.addEventListener('visibilitychange', () => {
    const actx = ZhiliaoAudio.ctx;
    if (!actx) return;
    if (document.hidden) {
      if (actx.state === 'running') actx.suspend().catch(() => {});
    } else if (actx.state !== 'running') {
      actx.resume().catch(() => {});
    }
  });

  function pressAt(x, y) {
    canvas.classList.add('grabbing');
    state.pointerDown = true;
    state.everTouched = true;
    state.pointer.x = x;
    state.pointer.y = y;
    if (state.mode !== 'hand') setMode('hand');
  }
  function moveTo(x, y) {
    state.pointer.x = x;
    state.pointer.y = y;
  }
  function release() {
    state.pointerDown = false;
    canvas.classList.remove('grabbing');
  }

  if (window.PointerEvent) {
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      pressAt(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointermove', (e) => moveTo(e.clientX, e.clientY));
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
  } else {
    // 老内核（如微信内置浏览器）没有 Pointer Events，用 touch/mouse 补上
    canvas.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      pressAt(t.clientX, t.clientY);
      e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
      const t = e.changedTouches[0];
      moveTo(t.clientX, t.clientY);
      e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('touchend', release);
    canvas.addEventListener('touchcancel', release);
    canvas.addEventListener('mousedown', (e) => pressAt(e.clientX, e.clientY));
    window.addEventListener('mousemove', (e) => { if (state.pointerDown) moveTo(e.clientX, e.clientY); });
    window.addEventListener('mouseup', release);
  }

  // ---------------------------------------------------------------- 模式与按钮

  function setMode(mode) {
    state.mode = mode;
    btnAuto.classList.toggle('on', mode === 'auto');
    btnShake.classList.toggle('on', mode === 'shake');
    if (mode === 'auto') {
      state.autoSpeed = Math.max(state.autoSpeed, 0.5);
      // 从当前手位接续相位，避免跳变
      state.autoPhase = Math.atan2(state.handle.y - autoCenterY(), state.handle.x - autoCenterX());
    }
  }

  btnAuto.addEventListener('click', () => {
    unlockAudio();
    setMode(state.mode === 'auto' ? 'hand' : 'auto');
  });

  // 加一点力气：每次 +0.6 圈/秒，最多多 3 圈/秒，劲儿会慢慢泄掉
  btnBoost.addEventListener('click', () => {
    unlockAudio();
    if (state.mode !== 'auto') setMode('auto');
    state.boost = Math.min(3, state.boost + 0.6);
  });

  function updateCountButtons() {
    btnMore.disabled = state.toys.length >= MAX_TOYS;
    btnLess.disabled = state.toys.length <= 1;
  }
  btnMore.addEventListener('click', () => {
    unlockAudio();
    if (state.toys.length >= MAX_TOYS) return;
    const toy = makeToy(state.toys.length);
    hangToy(toy); // 从手的正下方入场，甩着甩着自己就跟上了
    state.toys.push(toy);
    updateCountButtons();
  });
  btnLess.addEventListener('click', () => {
    if (state.toys.length <= 1) return;
    state.toys.pop();
    updateCountButtons();
  });
  updateCountButtons();

  btnMute.addEventListener('click', () => {
    const muted = !ZhiliaoAudio.muted;
    ZhiliaoAudio.setMuted(muted);
    btnMute.textContent = muted ? '🔇' : '🔊';
    btnMute.setAttribute('aria-pressed', String(muted));
  });

  // 摇手机：仅在支持 DeviceMotion 的触屏设备上显示
  if (typeof DeviceMotionEvent !== 'undefined' && 'ontouchstart' in window) {
    btnShake.hidden = false;
    btnShake.addEventListener('click', async () => {
      unlockAudio();
      if (state.mode === 'shake') { setMode('hand'); return; }
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        try {
          const r = await DeviceMotionEvent.requestPermission();
          if (r !== 'granted') return;
        } catch (_) {
          return;
        }
      }
      window.addEventListener('devicemotion', onMotion);
      setMode('shake');
    });
  }

  function onMotion(e) {
    const rr = e.rotationRate;
    if (!rr) return;
    // 陀螺仪角速度（度/秒）合成 → 甩动转速估算
    const mag = Math.hypot(rr.alpha || 0, rr.beta || 0, rr.gamma || 0);
    const rev = Math.min(8, mag / 300);
    if (rev > state.shakeSpeed) state.shakeSpeed = rev;
  }

  // ---------------------------------------------------------------- 物理

  function autoCenterX() { return W / 2; }
  function autoCenterY() { return H * 0.42; }

  function updateHandle(dt) {
    if (state.mode === 'auto' || state.mode === 'shake') {
      let target;
      if (state.mode === 'auto') {
        // 缓缓加速到 ~4.5 圈/秒，带一点呼吸感；⚡ 加速在此基础上叠加
        state.boost *= Math.pow(0.82, dt);
        target = 4.5 + Math.sin(performance.now() / 1300) * 0.6 + state.boost;
        state.autoSpeed += (target - state.autoSpeed) * Math.min(1, dt * (0.55 + state.boost * 0.4));
      } else {
        state.shakeSpeed *= Math.pow(0.25, dt); // 手停下来就慢慢停
        state.autoSpeed += (state.shakeSpeed - state.autoSpeed) * Math.min(1, dt * 3);
      }
      state.autoPhase += state.autoSpeed * TAU * dt;
      const r = ropeLen * 0.45;
      state.handle.x = autoCenterX() + Math.cos(state.autoPhase) * r;
      state.handle.y = autoCenterY() + Math.sin(state.autoPhase) * r;
    } else {
      // 按住时手跟着指针走；松开后慢慢荡回画面中心
      const tx = state.pointerDown ? state.pointer.x : autoCenterX();
      const ty = state.pointerDown ? state.pointer.y : autoCenterY();
      const k = 1 - Math.exp(-dt * (state.pointerDown ? 22 : 3));
      state.handle.x += (tx - state.handle.x) * k;
      state.handle.y += (ty - state.handle.y) * k;
    }
  }

  function stepToy(toy, dt) {
    // 固定子步长，保证快速甩动时约束稳定
    const SUB = 1 / 240;
    const len = toyLen(toy);
    const ax = anchorX(toy);
    const ay = anchorY();
    const m = toy.mass;
    let acc = dt;
    while (acc > 0) {
      const h = Math.min(SUB, acc);
      acc -= h;
      const vx = (m.x - m.px) * 0.998;
      const vy = (m.y - m.py) * 0.998;
      m.px = m.x;
      m.py = m.y;
      m.x += vx;
      m.y += vy + 1600 * h * h; // 重力
      // 绳子约束：只拉不推
      const dx = m.x - ax;
      const dy = m.y - ay;
      const d = Math.hypot(dx, dy) || 1;
      if (d > len) {
        const s = len / d;
        m.x = ax + dx * s;
        m.y = ay + dy * s;
      }
    }

    // 角速度跟踪
    const theta = Math.atan2(m.y - ay, m.x - ax);
    let dTheta = theta - toy.theta;
    if (dTheta > Math.PI) dTheta -= TAU;
    if (dTheta < -Math.PI) dTheta += TAU;
    toy.theta = theta;
    const inst = dTheta / Math.max(dt, 1e-4);
    toy.omega += (inst - toy.omega) * Math.min(1, dt * 9);

    // 转满一圈 → 哇
    toy.revAccum += dTheta;
    if (Math.abs(toy.revAccum) >= TAU) {
      toy.revAccum -= Math.sign(toy.revAccum) * TAU;
      onRevolution(toy);
    }
  }

  function onRevolution(toy) {
    const revs = Math.abs(toy.omega) / TAU;
    if (revs < 1.1) return; // 甩太慢，松香吃不上劲
    const intensity = Math.max(0, Math.min(1, (revs - 1.1) / 4.5));
    const dur = Math.max(0.12, Math.min(0.32, 0.85 / revs));
    ZhiliaoAudio.wah(intensity, dur, toy.pitch);
    toy.flash = 1;
    spawnWahParticle(toy, intensity);
    state.rings.push({ x: toy.mass.x, y: toy.mass.y, r: 26 * toy.sizeK, alpha: 0.55 + 0.3 * intensity });
  }

  function spawnWahParticle(toy, intensity) {
    state.particles.push({
      x: toy.mass.x + (Math.random() - 0.5) * 30,
      y: toy.mass.y - 20,
      vx: (Math.random() - 0.5) * 60,
      vy: -70 - Math.random() * 60,
      size: (16 + intensity * 26) * toy.sizeK,
      rot: (Math.random() - 0.5) * 0.6,
      life: 1,
    });
  }

  // ---------------------------------------------------------------- 渲染

  function draw(dt) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    // 背景：夏日暖纸色
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#f2ecda');
    bg.addColorStop(1, '#e4e6cf');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    drawBambooDecor();

    const hx = state.handle.x, hy = state.handle.y;

    // 轨迹残影
    ctx.lineCap = 'round';
    for (const toy of state.toys) {
      const revs = Math.abs(toy.omega) / TAU;
      toy.trail.push({ x: toy.mass.x, y: toy.mass.y });
      if (toy.trail.length > 26) toy.trail.shift();
      if (revs > 1.4) {
        for (let i = 1; i < toy.trail.length; i++) {
          const a = (i / toy.trail.length) * 0.28 * Math.min(1, revs / 4);
          ctx.strokeStyle = `rgba(122, 142, 96, ${a})`;
          ctx.lineWidth = 2 + (i / toy.trail.length) * 9 * toy.sizeK;
          ctx.beginPath();
          ctx.moveTo(toy.trail[i - 1].x, toy.trail[i - 1].y);
          ctx.lineTo(toy.trail[i].x, toy.trail[i].y);
          ctx.stroke();
        }
      }
    }

    // 声波圆环
    for (const ring of state.rings) {
      ring.r += 260 * dt;
      ring.alpha -= dt * 1.4;
      if (ring.alpha > 0) {
        ctx.strokeStyle = `rgba(93, 122, 78, ${ring.alpha})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.r, 0, TAU);
        ctx.stroke();
      }
    }
    state.rings = state.rings.filter((r) => r.alpha > 0);

    // 绳子：慢的时候垂一点，甩起来绷直
    for (const toy of state.toys) {
      const ax = anchorX(toy), ay = anchorY();
      const revs = Math.abs(toy.omega) / TAU;
      const sag = Math.max(0, 30 - revs * 22);
      ctx.strokeStyle = '#8a7a5c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo((ax + toy.mass.x) / 2, (ay + toy.mass.y) / 2 + sag, toy.mass.x, toy.mass.y);
      ctx.stroke();
    }

    for (const toy of state.toys) {
      drawTube(toy);
      toy.flash = Math.max(0, toy.flash - dt * 4);
    }
    drawStick(hx, hy);

    // 「哇」字粒子
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of state.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 30 * dt;
      p.life -= dt * 1.1;
      if (p.life > 0) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot * (1 - p.life));
        ctx.globalAlpha = Math.min(1, p.life * 1.6);
        ctx.font = `700 ${p.size}px "Kaiti SC", "STKaiti", "KaiTi", serif`;
        ctx.fillStyle = '#4a6b3d';
        ctx.fillText('哇', 0, 0);
        ctx.restore();
      }
    }
    state.particles = state.particles.filter((p) => p.life > 0);
    ctx.globalAlpha = 1;
  }

  /** 横握的竹棒，绳子分挂在棒上不同位置，棒中段是琥珀色的松香 */
  function drawStick(hx, hy) {
    let half = 34;
    for (const toy of state.toys) half = Math.max(half, Math.abs(ropeLen * toy.offK) + 14);
    ctx.save();
    ctx.translate(hx, hy);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#c9b184';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(-half, 0);
    ctx.lineTo(half, 0);
    ctx.stroke();
    // 松香段
    ctx.strokeStyle = '#d9954a';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(-half * 0.28, 0);
    ctx.lineTo(half * 0.28, 0);
    ctx.stroke();
    // 每只绳的绑结
    ctx.fillStyle = '#8a7a5c';
    for (const toy of state.toys) {
      ctx.beginPath();
      ctx.arc(ropeLen * toy.offK, 0, 3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /** 竹筒：筒身沿绳方向，蒙膜的一端朝向绑点（绳从膜心引出） */
  function drawTube(toy) {
    const mx = toy.mass.x, my = toy.mass.y;
    const ang = Math.atan2(my - anchorY(), mx - anchorX(toy));
    const TL = 62 * toy.sizeK;  // 筒长
    const TR = 19 * toy.sizeK;  // 筒半径
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(ang);

    // 筒身
    const grad = ctx.createLinearGradient(0, -TR, 0, TR);
    grad.addColorStop(0, '#9cb56f');
    grad.addColorStop(0.5, '#7a9a52');
    grad.addColorStop(1, '#5f7c40');
    ctx.fillStyle = grad;
    ctx.fillRect(0, -TR, TL, TR * 2);

    // 竹节环
    ctx.strokeStyle = 'rgba(62, 84, 40, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(TL * 0.58, -TR);
    ctx.lineTo(TL * 0.58, TR);
    ctx.stroke();

    // 尾端开口
    ctx.fillStyle = '#3c5227';
    ctx.beginPath();
    ctx.ellipse(TL, 0, TR * 0.32, TR, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#546e38';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // 筒口薄膜（牛皮纸色），哇的时候鼓一下
    const bulge = 1 + toy.flash * 0.25;
    ctx.fillStyle = '#e0c493';
    ctx.beginPath();
    ctx.ellipse(0, 0, TR * 0.38 * bulge, TR * 1.02, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#b99a63';
    ctx.lineWidth = 2;
    ctx.stroke();
    // 膜心绳结
    ctx.fillStyle = '#8a7a5c';
    ctx.beginPath();
    ctx.arc(0, 0, 3.2, 0, TAU);
    ctx.fill();

    drawFace(toy, TL);
    ctx.restore();
  }

  /** 筒身上的小表情：每只不一样，「哇」的瞬间会张大嘴 */
  function drawFace(toy, TL) {
    const s = toy.sizeK;
    ctx.save();
    // 画在筒身中段；筒静止下垂时表情正好朝上竖直
    ctx.translate(TL * 0.42, 0);
    ctx.rotate(-Math.PI / 2);

    // 脸底色
    ctx.fillStyle = 'rgba(252, 248, 232, 0.42)';
    ctx.beginPath();
    ctx.arc(0, 1.5 * s, 12 * s, 0, TAU);
    ctx.fill();

    const ink = '#2f3d22';
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = 1.8 * s;
    ctx.lineCap = 'round';
    const ex = 5.5 * s, ey = -2 * s; // 双眼位置

    const dotEye = (x) => { ctx.beginPath(); ctx.arc(x, ey, 1.9 * s, 0, TAU); ctx.fill(); };
    const lineEye = (x) => { ctx.beginPath(); ctx.moveTo(x - 2.2 * s, ey); ctx.lineTo(x + 2.2 * s, ey); ctx.stroke(); };
    const happyEye = (x) => { ctx.beginPath(); ctx.arc(x, ey + 1.2 * s, 2.4 * s, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); };
    const roundEye = (x) => { ctx.beginPath(); ctx.arc(x, ey, 2.6 * s, 0, TAU); ctx.stroke(); };
    const scrunchEye = (x, dir) => {
      ctx.beginPath();
      ctx.moveTo(x - 2 * s * dir, ey - 2 * s);
      ctx.lineTo(x + 1.4 * s * dir, ey);
      ctx.lineTo(x - 2 * s * dir, ey + 2 * s);
      ctx.stroke();
    };

    switch (toy.face) {
      case 0: dotEye(-ex); dotEye(ex); break;          // 笑眯眯
      case 1: roundEye(-ex); roundEye(ex); break;      // 圆眼惊讶
      case 2: happyEye(-ex); happyEye(ex); break;      // 弯弯眼
      case 3: lineEye(-ex); lineEye(ex); break;        // 困困
      case 4: scrunchEye(-ex, 1); scrunchEye(ex, -1); break; // 用力闭眼 >_<
      default: dotEye(-ex); lineEye(ex); break;        // 眨眼
    }

    // 嘴：平时各有各的嘴型，「哇」的时候统一张大
    const my0 = 5.5 * s;
    if (toy.flash > 0.25) {
      ctx.beginPath();
      ctx.ellipse(0, my0, 3.4 * s, (3 + toy.flash * 3) * s, 0, 0, TAU);
      ctx.fill();
    } else if (toy.face === 1) {
      ctx.beginPath();
      ctx.arc(0, my0, 1.8 * s, 0, TAU);
      ctx.stroke();
    } else if (toy.face === 3) {
      ctx.beginPath();
      ctx.moveTo(-2 * s, my0);
      ctx.lineTo(2 * s, my0);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(0, my0 - 1.5 * s, 3.2 * s, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 角落几笔淡竹作装饰 */
  function drawBambooDecor() {
    ctx.strokeStyle = 'rgba(140, 158, 110, 0.18)';
    ctx.lineCap = 'round';
    const stalks = [
      { x: W * 0.06, lw: 14 },
      { x: W * 0.11, lw: 9 },
      { x: W * 0.95, lw: 12 },
    ];
    for (const s of stalks) {
      ctx.lineWidth = s.lw;
      for (let y = H; y > -20; y -= 78) {
        ctx.beginPath();
        ctx.moveTo(s.x, y);
        ctx.lineTo(s.x, y - 68);
        ctx.stroke();
      }
    }
  }

  // ---------------------------------------------------------------- 主循环

  let lastT = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    updateHandle(dt);
    let maxRevs = 0;
    for (const toy of state.toys) {
      stepToy(toy, dt);
      maxRevs = Math.max(maxRevs, Math.abs(toy.omega) / TAU);
    }
    ZhiliaoAudio.setSpin(maxRevs);
    speedEl.textContent = maxRevs.toFixed(1);
    draw(dt);

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // 调试钩子（供控制台/测试用）
  window.zhiliao = { state, setMode, audio: window.ZhiliaoAudio };
})();
