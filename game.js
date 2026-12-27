/* Angry Birds HD — self-contained slingshot physics game */
(() => {
  'use strict';

  const { Engine, Bodies, Body, Composite, Events, Sleeping } = Matter;

  // ── Constants & small helpers ─────────────────────────────────────────────
  const TAU = Math.PI * 2;
  const WORLD_H = 720;
  const GROUND_Y = 598;
  const MAX_DRAG = 120;
  const POWER = 0.19;
  const FIXED_DT = 1000 / 60;
  const GRAVITY = 1.05;
  const GRAVITY_STEP = GRAVITY * 0.001 * (FIXED_DT * FIXED_DT); // ≈ 0.2917 px/step²
  const AIR_DRAG = 0.006;
  const SAVE_KEY = 'angryBirdsHdSave_v1';
  const PIG_SCORE = 5000;
  const KING_SCORE = 8000;
  const CLEAR_SCORE = 10000;
  const FLOCK_SCORE = 10000;
  const MAX_LEVELS = 8;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const BIRDS = {
    red: { name: 'Red', radius: 22, ability: null },
    yellow: { name: 'Chuck', radius: 21, ability: { badge: 'TAP TO DASH!', label: 'DASH!' } },
    black: { name: 'Bomb', radius: 23, ability: { badge: 'TAP TO EXPLODE!', label: 'BOOM!' } }
  };

  const MATERIALS = {
    wood: { hp: 95, density: 0.0023, friction: 0.78, restitution: 0.06, score: 500, damage: 1.0 },
    stone: { hp: 215, density: 0.0042, friction: 0.86, restitution: 0.03, score: 750, damage: 0.68 },
    ice: { hp: 46, density: 0.0014, friction: 0.24, restitution: 0.12, score: 300, damage: 1.3 },
    tnt: { hp: 32, density: 0.0024, friction: 0.65, restitution: 0.05, score: 1000, damage: 1.5 }
  };

  // ── Persistence ───────────────────────────────────────────────────────────
  function loadSave() {
    const base = { unlocked: 1, lastLevel: 0, stars: {}, best: {}, muted: false };
    try {
      const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return base;
      return {
        unlocked: clamp(parseInt(raw.unlocked, 10) || 1, 1, MAX_LEVELS),
        lastLevel: clamp(parseInt(raw.lastLevel, 10) || 0, 0, MAX_LEVELS - 1),
        stars: raw.stars && typeof raw.stars === 'object' ? raw.stars : {},
        best: raw.best && typeof raw.best === 'object' ? raw.best : {},
        muted: !!raw.muted
      };
    } catch (_) { return base; }
  }
  let save = loadSave();
  function persist() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (_) {}
  }

  // ── Synthesised sound effects ─────────────────────────────────────────────
  const Sound = {
    ac: null, master: null, noiseBuf: null, lastHit: 0,
    init() {
      if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume().catch(() => {}); return; }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ac = new AC();
        this.master = this.ac.createGain();
        this.master.gain.value = 0.55;
        this.master.connect(this.ac.destination);
        const len = Math.floor(this.ac.sampleRate * 1.0);
        this.noiseBuf = this.ac.createBuffer(1, len, this.ac.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      } catch (_) { this.ac = null; }
    },
    ready() { return !!this.ac && !save.muted; },
    tone(freq, dur, opts = {}) {
      if (!this.ready()) return;
      try {
        const t = this.ac.currentTime + (opts.delay || 0);
        const o = this.ac.createOscillator(), g = this.ac.createGain();
        o.type = opts.type || 'sine';
        o.frequency.setValueAtTime(Math.max(20, freq), t);
        if (opts.to) o.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t + dur);
        const vol = opts.vol == null ? 0.2 : opts.vol;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(vol, t + Math.min(0.015, dur * 0.25));
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(this.master);
        o.start(t); o.stop(t + dur + 0.04);
      } catch (_) {}
    },
    noise(dur, vol = 0.2, freq = 800, opts = {}) {
      if (!this.ready()) return;
      try {
        const t = this.ac.currentTime + (opts.delay || 0);
        const src = this.ac.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
        const f = this.ac.createBiquadFilter(); f.type = opts.type || 'lowpass';
        f.frequency.setValueAtTime(Math.max(30, freq), t);
        if (opts.to) f.frequency.exponentialRampToValueAtTime(Math.max(30, opts.to), t + dur);
        f.Q.value = opts.q == null ? 0.8 : opts.q;
        const g = this.ac.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(vol, t + Math.min(0.02, dur * 0.2));
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(f); f.connect(g); g.connect(this.master);
        src.start(t); src.stop(t + dur + 0.04);
      } catch (_) {}
    },
    click() { this.tone(620, 0.055, { to: 840, type: 'triangle', vol: 0.07 }); },
    stretch() { this.tone(140, 0.08, { to: 190, type: 'triangle', vol: 0.04 }); },
    launch() { this.noise(0.24, 0.2, 1900, { to: 450, type: 'bandpass', q: 1.2 }); this.tone(210, 0.22, { to: 640, type: 'triangle', vol: 0.14 }); },
    hit(mat, power = 1) {
      const now = performance.now();
      if (now - this.lastHit < 55) return;
      this.lastHit = now;
      const p = clamp(power, 0.18, 1);
      if (mat === 'ice') { this.tone(1300, 0.08, { to: 900, type: 'triangle', vol: 0.06 + p * 0.05 }); this.noise(0.06, 0.07 * p, 3200, { type: 'highpass' }); }
      else if (mat === 'stone') { this.noise(0.11, 0.2 * p, 430, { to: 180 }); this.tone(88, 0.15, { to: 46, type: 'sine', vol: 0.2 * p }); }
      else { this.noise(0.09, 0.15 * p, 720, { to: 300 }); this.tone(125, 0.12, { to: 58, type: 'triangle', vol: 0.13 * p }); }
    },
    breakMat(mat) {
      if (mat === 'ice') {
        this.noise(0.24, 0.22, 3600, { to: 1500, type: 'highpass' });
        this.tone(1700, 0.12, { to: 2200, type: 'triangle', vol: 0.07 });
        this.tone(2400, 0.15, { to: 1600, type: 'sine', vol: 0.05, delay: 0.045 });
      } else if (mat === 'stone') {
        this.noise(0.32, 0.32, 320, { to: 100 });
        this.tone(70, 0.28, { to: 36, type: 'sine', vol: 0.28 });
      } else {
        this.noise(0.24, 0.26, 950, { to: 320, type: 'bandpass', q: 1.1 });
        this.tone(165, 0.16, { to: 68, type: 'triangle', vol: 0.18 });
      }
    },
    pop() {
      this.tone(540, 0.1, { to: 210, type: 'square', vol: 0.1 });
      this.tone(320, 0.2, { to: 105, type: 'triangle', vol: 0.2, delay: 0.06 });
      this.noise(0.12, 0.11, 680, {});
    },
    oink() { this.tone(255, 0.09, { to: 185, type: 'sawtooth', vol: 0.05 }); this.tone(300, 0.11, { to: 205, type: 'sawtooth', vol: 0.05, delay: 0.105 }); },
    boom() {
      this.noise(0.62, 0.48, 900, { to: 70 });
      this.tone(115, 0.55, { to: 30, type: 'sine', vol: 0.42 });
      this.noise(0.16, 0.2, 2800, { type: 'highpass' });
    },
    dash() { this.noise(0.24, 0.22, 600, { to: 2800, type: 'bandpass', q: 1.4 }); this.tone(360, 0.2, { to: 920, type: 'sawtooth', vol: 0.08 }); },
    clear() { this.tone(660, 0.12, { type: 'triangle', vol: 0.1 }); this.tone(880, 0.16, { type: 'triangle', vol: 0.1, delay: 0.1 }); },
    win() {
      [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.26, { type: 'triangle', vol: 0.14, delay: i * 0.11 }));
      [523, 659, 784].forEach((f) => this.tone(f, 0.6, { type: 'sine', vol: 0.07, delay: 0.58 }));
    },
    fail() {
      [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.3, { to: f * 0.94, type: 'triangle', vol: 0.12, delay: i * 0.16 }));
    }
  };

  // ── Level layouts (local x measured from stage anchor, bottom measured up) ─
  const LEVELS = [
    {
      name: 'Sunny Start', birds: ['red', 'red', 'yellow'], stars: [20000, 30000, 36500],
      build(a) {
        a.b(125, 0, 18, 95, 'wood'); a.b(215, 0, 18, 95, 'wood');
        a.b(170, 95, 132, 18, 'wood');
        a.p(170, 0, 22); a.p(170, 113, 20);
        a.b(286, 0, 34, 34, 'ice');
      }
    },
    {
      name: 'Twin Towers', birds: ['red', 'red', 'yellow', 'red'], stars: [32000, 46000, 55000],
      build(a) {
        a.b(84, 0, 16, 86, 'wood'); a.b(156, 0, 16, 86, 'wood'); a.b(120, 86, 104, 16, 'wood');
        a.p(120, 0, 22); a.p(120, 102, 19);
        a.b(285, 0, 120, 20, 'stone'); a.b(250, 20, 16, 74, 'wood'); a.b(320, 20, 16, 74, 'wood');
        a.b(285, 94, 96, 16, 'wood'); a.p(285, 20, 22);
      }
    },
    {
      name: 'Glass House', birds: ['yellow', 'red', 'black'], stars: [28000, 38000, 45000],
      build(a) {
        a.b(110, 0, 16, 98, 'ice'); a.b(190, 0, 16, 98, 'ice');
        a.b(150, 98, 112, 16, 'wood');
        a.p(150, 0, 22); a.p(150, 114, 21);
        a.b(222, 0, 36, 36, 'tnt');
        a.b(275, 0, 16, 70, 'ice'); a.b(345, 0, 16, 70, 'ice');
        a.b(310, 70, 100, 14, 'wood'); a.p(310, 0, 22);
      }
    },
    {
      name: 'Stone Fortress', birds: ['red', 'yellow', 'black', 'red'], stars: [36000, 50000, 60000],
      build(a) {
        a.b(100, 0, 22, 92, 'stone'); a.b(185, 0, 22, 92, 'stone');
        a.b(142.5, 92, 128, 18, 'stone'); a.p(142.5, 0, 22);
        a.b(106, 110, 16, 72, 'wood'); a.b(180, 110, 16, 72, 'wood');
        a.b(143, 182, 106, 16, 'wood'); a.p(143, 110, 20); a.p(143, 198, 19);
        a.b(260, 0, 16, 65, 'wood'); a.b(330, 0, 16, 65, 'wood');
        a.b(295, 65, 98, 15, 'ice'); a.p(295, 0, 22);
      }
    },
    {
      name: 'TNT Party', birds: ['yellow', 'red', 'black', 'red'], stars: [36000, 50000, 60000],
      build(a) {
        a.b(85, 0, 18, 82, 'wood'); a.b(235, 0, 18, 82, 'wood');
        a.b(160, 82, 180, 16, 'wood'); a.p(160, 0, 22);
        a.b(98, 98, 38, 38, 'tnt');
        a.b(157, 98, 40, 40, 'wood');
        a.p(208, 98, 20);
        a.b(238, 98, 16, 56, 'ice');
        a.b(157, 138, 16, 58, 'wood');
        a.b(238, 154, 16, 42, 'ice');
        a.b(197.5, 196, 132, 16, 'wood');
        a.p(197.5, 212, 22);
        a.p(314, 0, 20);
      }
    },
    {
      name: 'Sky Bridge', birds: ['yellow', 'red', 'black', 'red', 'yellow'], stars: [38000, 53000, 64000],
      build(a) {
        a.b(90, 0, 16, 120, 'wood'); a.b(150, 0, 16, 120, 'wood');
        a.b(290, 0, 16, 120, 'wood'); a.b(350, 0, 16, 120, 'wood');
        a.b(220, 120, 272, 16, 'wood');
        a.p(120, 136, 20); a.p(320, 136, 20);
        a.p(184, 0, 22);
        a.b(260, 0, 36, 36, 'tnt');
      }
    },
    {
      name: 'Pyramid Puzzle', birds: ['red', 'yellow', 'black', 'red'], stars: [37000, 52000, 62000],
      build(a) {
        a.b(112, 0, 64, 18, 'stone'); a.b(180, 0, 64, 18, 'stone'); a.b(248, 0, 64, 18, 'stone');
        a.b(112, 18, 16, 56, 'wood'); a.b(248, 18, 16, 56, 'wood');
        a.b(180, 74, 168, 16, 'wood');
        a.p(180, 18, 20); a.p(180, 90, 20);
        a.b(330, 0, 76, 20, 'stone');
        a.b(300, 20, 14, 70, 'wood'); a.b(360, 20, 14, 70, 'wood');
        a.b(330, 90, 90, 14, 'ice');
        a.p(330, 20, 20); a.p(330, 104, 19);
      }
    },
    {
      name: "Pig King's Castle", birds: ['red', 'yellow', 'black', 'red', 'black'], stars: [45000, 62000, 74000],
      build(a) {
        a.b(95, 0, 22, 142, 'stone'); a.b(335, 0, 22, 142, 'stone');
        a.b(160, 0, 16, 98, 'wood'); a.b(270, 0, 16, 98, 'wood');
        a.b(215, 98, 200, 18, 'wood');
        a.b(215, 0, 40, 40, 'tnt');
        a.p(129, 0, 19); a.p(301, 0, 19);
        a.p(215, 116, 32, 'king');
        a.b(152, 116, 16, 84, 'stone'); a.b(278, 116, 16, 84, 'stone');
        a.b(215, 200, 156, 18, 'stone');
        a.p(215, 218, 20);
      }
    }
  ];

  // ── DOM references ────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const UI = {
    score: $('score'), scorePill: $('scorePill'), levelNum: $('levelNum'), levelName: $('levelName'),
    levelTotal: $('levelTotal'), birds: $('birds'), dock: document.querySelector('.bird-dock'),
    hint: $('hint'), hintText: $('hintText'), powerBadge: $('powerBadge'), powerText: $('powerText'),
    pausePanel: $('pausePanel'), pauseSoundBtn: $('pauseSoundBtn'), levelPanel: $('levelPanel'),
    levelGrid: $('levelGrid'), resultPanel: $('resultPanel'), resultRibbon: $('resultRibbon'),
    resultTitle: $('resultTitle'), resultSub: $('resultSub'), resultScore: $('resultScore'),
    resultBest: $('resultBest'), bonusBreak: $('bonusBreak'), stars: $('stars'), nextBtn: $('nextBtn'),
    againBtn: $('againBtn'), resultMascot: $('resultMascot'), totalStars: $('totalStars'),
    progressFill: $('progressFill'), soundBtn: $('soundBtn')
  };
  UI.levelTotal.textContent = MAX_LEVELS;
  const starEls = Array.from(UI.stars.querySelectorAll('.star'));

  // Shared state (populated in later sections)
  let W = 0, H = 0, DPR = 1;
  const cam = { scale: 1, ox: 0, oy: 0, worldW: 1280, portrait: false, groundScreen: 0 };
  const sling = { x: 155, anchorX: 157, anchorY: GROUND_Y - 158, backX: 0, backY: 0, frontX: 0, frontY: 0 };
  const game = {
    engine: null, world: null, levelIndex: 0, state: 'idle', paused: false, score: 0, time: 0,
    cloudTime: 0, lastTime: 0, acc: 0, shake: 0, bodyId: 0, width: 0, worldW: 1280,
    blocks: [], pigs: [], particles: [], floats: [], shockwaves: [], queue: [], currentBird: null,
    drag: null, shotAge: 0, trailTimer: 0, restTimer: 0, clearPending: false, clearTimer: 0,
    killQueue: [], breakQueue: [], processingQueues: false, queuesDirty: false,
    shotsFired: 0, mapFrom: null, badgeKey: '', hintTimer: 0, hintShown: false,
    resultAnim: null, seed: 7, lastSavedLevel: 0
  };

  // Exports for later chunks (same closure)
  const core = { game, cam, sling, UI, starEls, Sound, LEVELS, BIRDS, MATERIALS, save, persist };
  window.__angryCore = core;

  // ── Camera, canvas & decorative scenery ──────────────────────────────────
  const bg = { clouds: [], trees: [], ground: [] };
  let pendingResizeRestart = false;

  function computeCamera() {
    const aspect = W / H;
    cam.portrait = aspect < 0.95;
    if (cam.portrait) {
      cam.worldW = W < 600 ? 800 : 1040;
      cam.scale = W / cam.worldW;
      cam.ox = 0;
      const bottom = Math.max(108, Math.min(190, H * 0.16));
      cam.groundScreen = H - bottom;
      cam.oy = cam.groundScreen - GROUND_Y * cam.scale;
    } else {
      cam.worldW = 1280;
      cam.scale = Math.min(W / 1180, H / 690);
      cam.ox = (W - 1280 * cam.scale) / 2;
      cam.oy = H - 720 * cam.scale;
      cam.groundScreen = cam.oy + GROUND_Y * cam.scale;
    }
    const ww = cam.worldW;
    sling.x = cam.portrait ? (ww <= 800 ? 98 : Math.max(114, ww * 0.125)) : 156;
    sling.anchorX = sling.x + 1;
    sling.anchorY = GROUND_Y - 158;
    sling.backX = sling.x - 22;
    sling.backY = GROUND_Y - 132;
    sling.frontX = sling.x + 19;
    sling.frontY = GROUND_Y - 142;
    game.worldW = ww;
  }

  function buildDecor() {
    const rng = mulberry32(9281 + Math.round(W * 3));
    bg.trees = [];
    for (let i = 0; i < 12; i++) {
      bg.trees.push({ x: rng() * W, s: 0.55 + rng() * 0.8, tint: rng() });
    }
    const rngW = mulberry32(1892 + Math.round(cam.worldW));
    bg.ground = [];
    const n = Math.floor(cam.worldW / 17);
    for (let i = 0; i < n; i++) {
      const r = rngW();
      bg.ground.push({
        x: rngW() * cam.worldW,
        kind: r < 0.58 ? 'tuft' : r < 0.86 ? 'flower' : 'rock',
        s: 0.7 + rngW() * 0.7, c: rngW(), a: rngW()
      });
    }
    const cr = mulberry32(772);
    const cloudSlots = [
      [0.04, 0.12, 0.95], [0.26, 0.36, 0.72], [0.47, 0.08, 0.9], [0.67, 0.27, 0.64],
      [0.88, 0.13, 0.92], [0.17, 0.54, 0.6], [0.61, 0.55, 0.56], [0.98, 0.5, 0.68]
    ];
    bg.clouds = cloudSlots.map((s) => ({
      u: s[0], v: s[1], size: s[2], speed: 0.0035 + cr() * 0.0055, flip: cr() > 0.5
    }));
  }

  function resizeCanvas() {
    W = window.innerWidth;
    H = window.innerHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(W * DPR));
    canvas.height = Math.max(1, Math.round(H * DPR));
    computeCamera();
    buildDecor();
  }

  // ── Level construction & HUD ──────────────────────────────────────────────
  function makeCracks(seed) {
    const rng = mulberry32(seed * 7919 + 31);
    const cracks = [];
    for (let i = 0; i < 3; i++) {
      let px = rng() * 0.8 - 0.4, py = rng() * 0.8 - 0.4;
      const pts = [[px, py]];
      for (let j = 0; j < 3; j++) {
        px = clamp(px + (rng() - 0.5) * 0.38, -0.48, 0.48);
        py = clamp(py + (rng() - 0.5) * 0.38, -0.48, 0.48);
        pts.push([px, py]);
      }
      cracks.push(pts);
    }
    return cracks;
  }

  function makeSpeckles(seed) {
    const rng = mulberry32(seed * 3571 + 17);
    const dots = [];
    for (let i = 0; i < 9; i++) {
      dots.push({ x: (rng() - 0.5) * 0.82, y: (rng() - 0.5) * 0.82, r: 0.8 + rng() * 2.4, a: 0.1 + rng() * 0.25 });
    }
    return dots;
  }

  function spawnBlock(x, bottom, w, h, mat) {
    const spec = MATERIALS[mat] || MATERIALS.wood;
    const id = ++game.bodyId;
    const body = Bodies.rectangle(x, GROUND_Y - bottom - h / 2, w, h, {
      label: 'block', density: spec.density, friction: spec.friction, frictionStatic: 0.92,
      restitution: spec.restitution, frictionAir: 0.006
    });
    const areaFactor = clamp(Math.sqrt((w * h) / 1900), 0.72, 1.5);
    const hp = Math.round(spec.hp * areaFactor);
    const data = {
      type: 'block', material: mat, w, h, hp, maxHp: hp, score: spec.score,
      flash: 0, dead: false, seed: id, cracks: makeCracks(id), speckles: makeSpeckles(id)
    };
    body.plugin.game = data;
    Composite.add(game.world, body);
    game.blocks.push(body);
    return body;
  }

  function spawnPig(x, bottom, r, kind) {
    const id = ++game.bodyId;
    const body = Bodies.circle(x, GROUND_Y - bottom - r, r, {
      label: 'pig', density: 0.0015, friction: 0.65, frictionStatic: 0.85, restitution: 0.22, frictionAir: 0.008
    });
    const hp = kind === 'king' ? 190 : Math.round(70 + (r - 18) * 2.2);
    const data = {
      type: 'pig', hp, maxHp: hp, radius: r, kind: kind || 'normal', dead: false,
      flash: 0, seed: id, oinked: 0
    };
    body.plugin.game = data;
    Composite.add(game.world, body);
    game.pigs.push(body);
    return body;
  }

  function startLevel(index, opts = {}) {
    game.levelIndex = clamp(index | 0, 0, LEVELS.length - 1);
    const data = LEVELS[game.levelIndex];
    game.score = 0;
    game.state = 'aim';
    game.paused = false;
    game.blocks = [];
    game.pigs = [];
    game.particles = [];
    game.floats = [];
    game.shockwaves = [];
    game.killQueue = [];
    game.breakQueue = [];
    game.processingQueues = false;
    game.queuesDirty = false;
    game.queue = data.birds.slice(1);
    game.currentBird = { type: data.birds[0], launched: false, specialUsed: false, body: null };
    game.drag = null;
    game.shotAge = 0;
    game.trailTimer = 0;
    game.restTimer = 0;
    game.clearPending = false;
    game.clearTimer = 0;
    game.shake = 0;
    game.acc = 0;
    game.shotsFired = 0;
    game.mapFrom = null;
    game.badgeKey = '';
    game.resultAnim = null;
    game.bodyId = 0;

    game.engine = Engine.create();
    game.world = game.engine.world;
    game.engine.gravity.x = 0;
    game.engine.gravity.y = GRAVITY;
    game.engine.enableSleeping = true;
    game.engine.positionIterations = 10;
    game.engine.velocityIterations = 8;
    Events.on(game.engine, 'collisionStart', onCollisionStart);

    const ground = Bodies.rectangle(cam.worldW / 2, GROUND_Y + 80, cam.worldW * 8 + 4000, 160, {
      isStatic: true, friction: 0.95, restitution: 0.04, label: 'ground'
    });
    ground.plugin.game = { type: 'ground' };
    Composite.add(game.world, ground);

    const stageX = cam.worldW - 478;
    const api = {
      b(x, bottom, w, h, mat = 'wood') { spawnBlock(stageX + x, bottom, w, h, mat); },
      tnt(x, bottom, w = 38, h = 38) { spawnBlock(stageX + x, bottom, w, h, 'tnt'); },
      p(x, bottom, r = 22, kind = 'normal') { spawnPig(stageX + x, bottom, r, kind); }
    };
    data.build(api);

    UI.pausePanel.classList.add('hidden');
    UI.levelPanel.classList.add('hidden');
    UI.resultPanel.classList.add('hidden');
    game.lastTime = performance.now();
    game.time = 0;

    updateHUD(false);
    updateBirdDock();
    updatePowerBadge();
    if (!opts.keepHint) showHint('Drag the bird back, then release to launch!');
    else hideHint();
    pendingResizeRestart = false;
    if (opts.paused) {
      game.paused = true;
      UI.pausePanel.classList.remove('hidden');
      updateSoundUI();
    }
  }

  function updateHUD(bump) {
    UI.score.textContent = fmt(game.score);
    UI.levelNum.textContent = String(game.levelIndex + 1);
    UI.levelName.textContent = LEVELS[game.levelIndex].name;
    if (bump) {
      UI.scorePill.classList.remove('bump');
      void UI.scorePill.offsetWidth;
      UI.scorePill.classList.add('bump');
    }
  }

  function remainingBirds() {
    let n = game.queue.length;
    if (game.currentBird && !game.currentBird.launched) n++;
    return n;
  }

  function addScore(amount, x, y, label, opts = {}) {
    game.score += Math.round(amount);
    updateHUD(true);
    if (label !== false && x != null) {
      const text = label || ('+' + fmt(amount));
      game.floats.push({
        x, y, text, color: opts.color || '#fff1a8', size: opts.size || 28,
        life: 1.3, max: 1.3, vy: opts.vy || -56
      });
    }
  }

  // ── Small SVG tokens for the flock dock ───────────────────────────────────
  function birdTokenSVG(type) {
    if (type === 'yellow') {
      return '<svg viewBox="0 0 48 48"><path d="M23 5 35 20 40 40 22 44 6 39 10 20Z" fill="#ffd02e" stroke="#875613" stroke-width="2.8" stroke-linejoin="round"/><path d="M13 25 9 31M31 19l2 10" stroke="#5d3510" stroke-width="2.2" stroke-linecap="round"/><circle cx="29" cy="24" r="2.2" fill="#24130b"/><path d="m32 27 10 3-10 4z" fill="#f39319" stroke="#76420f" stroke-width="1.4"/><path d="M21 23q5-4 9 0" stroke="#56300f" stroke-width="2.3" fill="none" stroke-linecap="round"/></svg>';
    }
    if (type === 'black') {
      return '<svg viewBox="0 0 48 48"><path d="M25 10q6-8 10-5" fill="none" stroke="#513620" stroke-width="2.5" stroke-linecap="round"/><circle cx="36" cy="5" r="3" fill="#ffc52f"/><circle cx="25" cy="26" r="18" fill="#2e333b" stroke="#111419" stroke-width="3"/><circle cx="27" cy="22" r="6" fill="#fff"/><circle cx="29" cy="22" r="2.4" fill="#16181c"/><path d="m35 25 10 4-10 4z" fill="#ffb526" stroke="#713b11" stroke-width="1.4"/><path d="M18 20q5-4 10-1" stroke="#111419" stroke-width="3" fill="none" stroke-linecap="round"/><ellipse cx="22" cy="37" rx="9" ry="4" fill="#626b77" opacity=".7"/></svg>';
    }
    return '<svg viewBox="0 0 48 48"><path d="M10 23 2 17c5-1 9 1 11 4M10 28 2 29c5 2 8 2 11 1" fill="#8e1e1c" stroke="#611515" stroke-width="1.6"/><circle cx="25" cy="26" r="17" fill="#e84031" stroke="#74201b" stroke-width="2.8"/><path d="M17 19q6-5 11-2M24 17q6-3 10 2" stroke="#591715" stroke-width="2.8" fill="none" stroke-linecap="round"/><circle cx="24" cy="23" r="2.3" fill="#24100d"/><circle cx="32" cy="23" r="2.3" fill="#24100d"/><path d="m33 26 11 4-11 4z" fill="#ffc42f" stroke="#763b11" stroke-width="1.5"/><ellipse cx="25" cy="36" rx="9" ry="4" fill="#f5e3b0" opacity=".75"/></svg>';
  }

  function updateBirdDock() {
    const types = [];
    if (game.currentBird && !game.currentBird.launched && (game.state === 'aim' || game.state === 'idle')) types.push(game.currentBird.type);
    types.push(...game.queue);
    UI.birds.innerHTML = types.map((t) => `<span class="bird-token">${birdTokenSVG(t)}</span>`).join('');
    UI.dock.classList.toggle('empty', types.length === 0);
  }

  function showHint(text, duration = 9000) {
    clearTimeout(game.hintTimer);
    UI.hintText.textContent = text;
    UI.hint.classList.remove('out', 'flying');
    if (duration > 0) game.hintTimer = setTimeout(() => UI.hint.classList.add('out'), duration);
  }

  function hideHint() {
    clearTimeout(game.hintTimer);
    UI.hint.classList.add('out');
  }

  // ── Particles & floating effects ──────────────────────────────────────────
  function spawnParticle(p) {
    if (game.particles.length < 560) game.particles.push(p);
  }

  function debrisBurst(x, y, w, h, mat) {
    const palettes = {
      wood: ['#e1a257', '#c47c37', '#f0c07f', '#8d5525'],
      stone: ['#b7c0c5', '#8f999f', '#6e787e', '#d3d9db'],
      ice: ['#d5f8ff', '#98e4f8', '#5cc3e8', '#eefcff'],
      tnt: ['#f15a3d', '#b62b22', '#ffcf3e', '#3b2a24']
    };
    const cols = palettes[mat] || palettes.wood;
    const count = mat === 'stone' ? 15 : 17;
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU), sp = rand(70, 310);
      const life = rand(0.65, 1.25);
      spawnParticle({
        kind: 'shard', x: x + rand(-w * 0.34, w * 0.34), y: y + rand(-h * 0.34, h * 0.34),
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - rand(60, 190), rot: rand(0, TAU), vr: rand(-9, 9),
        size: rand(4, 11), aspect: rand(0.45, 1.4), color: pick(cols), life, max: life, gravity: 800, bounce: true
      });
    }
    for (let i = 0; i < 4; i++) {
      const life = rand(0.35, 0.62);
      spawnParticle({
        kind: 'puff', x: x + rand(-w * 0.3, w * 0.3), y: y + rand(-h * 0.3, h * 0.3),
        vx: rand(-45, 45), vy: rand(-75, -15), size: rand(12, 24), grow: rand(28, 46),
        color: '224,210,188', life, max: life, gravity: -25, drag: 0.97
      });
    }
    sparkBurst(x, y, ['#ffe38a', '#ffb347', '#fff6d5'], 8, 260);
  }

  function sparkBurst(x, y, colors, count = 10, speed = 280, gravity = 180) {
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU), sp = rand(speed * 0.35, speed), life = rand(0.25, 0.6);
      spawnParticle({
        kind: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30,
        size: rand(2, 4.5), color: pick(colors), life, max: life, gravity, drag: 0.985
      });
    }
  }

  function featherBurst(x, y, type, count = 3) {
    const colors = type === 'yellow' ? ['#ffe45c', '#ffc42f', '#fff3ad'] : type === 'black' ? ['#4b515e', '#2b3038', '#707887'] : ['#f05a45', '#c82f28', '#ff8a66'];
    for (let i = 0; i < count; i++) {
      const life = rand(0.7, 1.35);
      spawnParticle({
        kind: 'feather', x: x + rand(-8, 8), y: y + rand(-8, 8), vx: rand(-90, 30), vy: rand(-55, 45),
        rot: rand(0, TAU), vr: rand(-5, 5), size: rand(6, 10), color: pick(colors),
        life, max: life, gravity: 130, drag: 0.965
      });
    }
  }

  function pigBurst(x, y, r) {
    const greens = ['#a9e35b', '#84c93d', '#6cae2e', '#c9ef84'];
    for (let i = 0; i < 14; i++) {
      const a = rand(0, TAU), sp = rand(80, 320), life = rand(0.55, 1.05);
      spawnParticle({
        kind: 'blob', x: x + rand(-r * 0.4, r * 0.4), y: y + rand(-r * 0.4, r * 0.4),
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - rand(70, 190), size: rand(4, 10),
        color: pick(greens), life, max: life, gravity: 760, bounce: true
      });
    }
    for (let i = 0; i < 4; i++) {
      const a = rand(-Math.PI, 0), sp = rand(100, 230), life = rand(0.55, 1.0);
      spawnParticle({
        kind: 'star', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, size: rand(9, 15),
        rot: rand(0, TAU), vr: rand(-7, 7), color: '#ffe168', life, max: life, gravity: 520, drag: 0.985
      });
    }
    for (let i = 0; i < 5; i++) {
      const life = rand(0.4, 0.7);
      spawnParticle({
        kind: 'puff', x: x + rand(-r * 0.5, r * 0.5), y: y + rand(-r * 0.5, r * 0.5),
        vx: rand(-40, 40), vy: rand(-65, -10), size: rand(14, 26), grow: rand(26, 44),
        color: '226,242,194', life, max: life, gravity: -20, drag: 0.97
      });
    }
  }

  function explosionEffects(x, y, radius) {
    for (let i = 0; i < 28; i++) {
      const a = rand(0, TAU), sp = rand(radius * 0.9, radius * 3.4), life = rand(0.25, 0.65);
      spawnParticle({
        kind: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, size: rand(2.5, 6),
        color: pick(['#fff1a0', '#ffc43b', '#ff7a2e', '#ff4d2e']), life, max: life, gravity: 280, drag: 0.975
      });
    }
    for (let i = 0; i < 14; i++) {
      const a = rand(0, TAU), d = rand(0, radius * 0.5), life = rand(0.5, 1.05);
      spawnParticle({
        kind: 'puff', x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, vx: Math.cos(a) * rand(25, 120),
        vy: Math.sin(a) * rand(25, 90) - rand(15, 65), size: rand(16, 32), grow: rand(46, 86),
        color: i % 3 === 0 ? '255,170,66' : i % 3 === 1 ? '106,96,90' : '255,222,132',
        life, max: life, gravity: -38, drag: 0.965
      });
    }
    sparkBurst(x, y, ['#fff5cc', '#ffd04a', '#ff8e3a'], 18, radius * 3.2, 220);
    game.shockwaves.push({ x, y, r: 14, maxR: radius * 1.18, life: 0.5, max: 0.5 });
    game.shockwaves.push({ x, y, r: 6, maxR: radius * 0.72, life: 0.34, max: 0.34 });
  }

  function confettiBurst(count = 130) {
    const cols = ['#ffd43b', '#ff5b45', '#48b7ef', '#7ed34f', '#ff8bc2', '#fff3c4', '#b07cff'];
    const top = (-cam.oy) / cam.scale;
    for (let i = 0; i < count; i++) {
      const life = rand(2.2, 4.0);
      spawnParticle({
        kind: 'confetti', x: rand(-40, cam.worldW + 40), y: top + rand(-40, 120),
        vx: rand(-70, 70), vy: rand(30, 160), size: rand(5, 11), aspect: rand(1.1, 2.2),
        rot: rand(0, TAU), vr: rand(-8, 8), color: pick(cols), life, max: life, gravity: 120, drag: 0.992,
        sway: rand(1.2, 3.2), phase: rand(0, TAU)
      });
    }
  }

  function spawnTrail(x, y, type, speed) {
    const colors = type === 'yellow' ? '#ffe35a' : type === 'black' ? '#ff9f32' : '#fff3d6';
    const life = rand(0.2, 0.42);
    spawnParticle({
      kind: 'spark', x: x + rand(-5, 5), y: y + rand(-5, 5), vx: -speed * 18 + rand(-30, 30), vy: rand(-35, 35),
      size: rand(2, 4.5), color: colors, life, max: life, gravity: 0, drag: 0.97
    });
  }

  // ── Collision damage, destruction & explosions ─────────────────────────────
  function onCollisionStart(evt) {
    for (const pair of evt.pairs) {
      const a = pair.bodyA, b = pair.bodyB;
      if (!a || !b) continue;
      const da = a.plugin && a.plugin.game, db = b.plugin && b.plugin.game;
      if (!da && !db) continue;
      const rel = Math.hypot(a.velocity.x - b.velocity.x, a.velocity.y - b.velocity.y);
      if (rel < 2.0) continue;
      const mass = Math.min(a.mass || 0, b.mass || 0);
      const power = Math.pow(Math.max(0, rel - 1.5), 2) * mass * 0.62;
      if (power < 5) continue;

      let blockMat = 'wood';
      if (da && da.type === 'block') blockMat = da.material;
      if (db && db.type === 'block') blockMat = db.material;
      const hasPig = (da && da.type === 'pig') || (db && db.type === 'pig');
      if (hasPig && power > 28) Sound.oink();
      if (power > 10) Sound.hit(blockMat, clamp(power / 260, 0.2, 1));
      applyImpact(a, da, power, rel);
      applyImpact(b, db, power, rel);
    }
  }

  function applyImpact(body, data, power, rel) {
    if (!data || data.dead || rel < 2.6 || power < 7) return;
    if (data.type === 'block') {
      const mult = (MATERIALS[data.material] && MATERIALS[data.material].damage) || 1;
      damageBody(body, data, power * mult);
    } else if (data.type === 'pig') {
      if (power * 1.05 >= data.hp) {
        damageBody(body, data, power * 1.05);
      } else {
        data.hp -= power * 0.32;
        data.flash = Math.min(1, 0.3 + power / 190);
      }
    }
  }

  function damageBody(body, data, amount) {
    if (!data || data.dead) return;
    data.hp -= amount;
    data.flash = 1;
    if (data.hp <= 0) {
      data.dead = true;
      if (data.type === 'pig') {
        if (!game.killQueue.includes(body)) game.killQueue.push(body);
      } else if (data.type === 'block') {
        if (!game.breakQueue.includes(body)) game.breakQueue.push(body);
      }
    }
  }

  function explode(x, y, radius, strength = 1) {
    const bodies = [...game.blocks, ...game.pigs];
    const reach = radius + 30;
    for (const body of bodies) {
      const d = body.plugin.game;
      if (!d || d.dead) continue;
      const dx = body.position.x - x, dy = body.position.y - y;
      const dist = Math.hypot(dx, dy) || 1;
      if (dist > reach) continue;
      const fall = clamp(1 - dist / reach, 0, 1);
      const nx = dx / dist, ny = dy / dist;
      Sleeping.set(body, false);
      Body.setVelocity(body, {
        x: body.velocity.x + nx * (17 * strength * fall + 2) + rand(-1, 1),
        y: body.velocity.y + ny * (15 * strength * fall + 2) - 5 * fall
      });
      Body.setAngularVelocity(body, body.angularVelocity + rand(-0.3, 0.3) * fall);
      damageBody(body, d, (d.type === 'pig' ? 230 : 190) * strength * fall);
    }
  }

  function processQueues() {
    if (game.processingQueues) { game.queuesDirty = true; return; }
    game.processingQueues = true;
    let guard = 0;
    while ((game.killQueue.length || game.breakQueue.length) && guard++ < 30) {
      while (game.killQueue.length) {
        const body = game.killQueue.shift();
        const d = body.plugin && body.plugin.game;
        if (!d || !d.type) continue;
        Composite.remove(game.world, body);
        game.pigs = game.pigs.filter((p) => p !== body);
        const isKing = d.kind === 'king';
        const pts = isKing ? KING_SCORE : PIG_SCORE;
        pigBurst(body.position.x, body.position.y, d.radius);
        addScore(pts, body.position.x, body.position.y - d.radius * 0.8, '+' + fmt(pts), {
          color: isKing ? '#fff09a' : '#fff6c8', size: isKing ? 36 : 29
        });
        Sound.pop();
        game.shake = Math.max(game.shake, isKing ? 16 : 8);
      }
      while (game.breakQueue.length) {
        const body = game.breakQueue.shift();
        const d = body.plugin && body.plugin.game;
        if (!d || !d.type) continue;
        Composite.remove(game.world, body);
        game.blocks = game.blocks.filter((b) => b !== body);
        const x = body.position.x, y = body.position.y;
        debrisBurst(x, y, d.w, d.h, d.material);
        addScore(d.score, null, null, false);
        if (d.material === 'tnt') {
          Sound.boom();
          game.shake = Math.max(game.shake, 25);
          explosionEffects(x, y, 190);
          game.floats.push({ x, y: y - 24, text: 'TNT!', color: '#ffb347', size: 34, life: 1.1, max: 1.1, vy: -48 });
          explode(x, y, 185, 1);
        } else {
          Sound.breakMat(d.material);
          game.shake = Math.max(game.shake, d.material === 'stone' ? 6 : 3.5);
        }
      }
      game.queuesDirty = false;
    }
    game.processingQueues = false;
  }

  // ── Slingshot input, launching & bird abilities ────────────────────────────
  function aimBirdPos() {
    if (game.drag) return { x: game.drag.x, y: game.drag.y };
    return { x: sling.anchorX, y: sling.anchorY + Math.sin(game.time * 2.4) * 2.2 };
  }

  function eventToWorld(e) {
    const r = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) - cam.ox) / cam.scale,
      y: ((e.clientY - r.top) - cam.oy) / cam.scale
    };
  }

  function moveDrag(p) {
    if (!game.drag) return;
    let dx = p.x - sling.anchorX, dy = p.y - sling.anchorY;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_DRAG) { dx = dx / dist * MAX_DRAG; dy = dy / dist * MAX_DRAG; }
    game.drag.x = sling.anchorX + dx;
    game.drag.y = sling.anchorY + dy;
  }

  function launchBird(sx, sy, vx, vy) {
    const cb = game.currentBird;
    if (!cb) return;
    const spec = BIRDS[cb.type];
    const body = Bodies.circle(sx, sy, spec.radius, {
      label: 'bird', density: 0.0042, friction: 0.4, frictionStatic: 0.4, restitution: 0.36, frictionAir: AIR_DRAG
    });
    body.plugin.game = { type: 'bird' };
    Body.setVelocity(body, { x: vx, y: vy });
    Body.setAngularVelocity(body, 0.08);
    Composite.add(game.world, body);
    cb.body = body;
    cb.launched = true;
    cb.specialUsed = false;
    game.state = 'flying';
    game.shotAge = 0;
    game.trailTimer = 0;
    game.shotsFired++;
    game.drag = null;
    hideHint();
    Sound.launch();
    featherBurst(sx, sy, cb.type, 2);
    sparkBurst(sx, sy, ['#fff4cc', '#ffd65a'], 6, 160, 60);
    updateBirdDock();
    updatePowerBadge();
  }

  function releaseDrag() {
    if (!game.drag) return;
    const d = game.drag;
    game.drag = null;
    if (game.state !== 'aim') return;
    const dx = sling.anchorX - d.x, dy = sling.anchorY - d.y;
    if (Math.hypot(dx, dy) < 14) return;
    launchBird(d.x, d.y, dx * POWER, dy * POWER);
  }

  function defaultLaunch() {
    if (game.state !== 'aim' || !game.currentBird || game.paused) return;
    const bx = sling.anchorX - 92, by = sling.anchorY + 42;
    launchBird(bx, by, (sling.anchorX - bx) * POWER, (sling.anchorY - by) * POWER);
  }

  function activateAbility() {
    const cb = game.currentBird;
    if (game.state !== 'flying' || !cb || !cb.body || cb.specialUsed) return;
    const ability = BIRDS[cb.type].ability;
    if (!ability) return;
    cb.specialUsed = true;
    updatePowerBadge();
    const body = cb.body;
    const p = body.position;
    if (cb.type === 'yellow') {
      const v = body.velocity;
      const sp = Math.hypot(v.x, v.y) || 1;
      const target = Math.max(sp * 1.34, 18);
      Sleeping.set(body, false);
      Body.setVelocity(body, { x: v.x / sp * target, y: v.y / sp * target + 1.4 });
      sparkBurst(p.x, p.y, ['#fff3a0', '#ffd23b', '#ff9d2e'], 20, 320, 30);
      game.floats.push({ x: p.x, y: p.y - 44, text: ability.label, color: '#ffe66b', size: 34, life: 0.95, max: 0.95, vy: -44 });
      Sound.dash();
      game.shake = Math.max(game.shake, 5);
    } else if (cb.type === 'black') {
      const R = 182;
      explosionEffects(p.x, p.y, R);
      Sound.boom();
      game.shake = Math.max(game.shake, 25);
      explode(p.x, p.y, R, 1);
      processQueues();
      Body.setVelocity(body, { x: -body.velocity.x * 0.22, y: -5 });
      featherBurst(p.x, p.y, 'black', 7);
    }
  }

  function cancelDrag() { game.drag = null; }

  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    Sound.init();
    if (game.paused || game.state === 'idle' || game.state === 'clearing' || game.state === 'won' || game.state === 'lost') return;
    const p = eventToWorld(e);
    if (game.state === 'aim' && game.currentBird && !game.currentBird.launched) {
      if (Math.hypot(p.x - sling.anchorX, p.y - sling.anchorY) <= 98) {
        game.drag = { pointerId: e.pointerId, x: sling.anchorX, y: sling.anchorY };
        moveDrag(p);
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
        Sound.stretch();
        e.preventDefault();
      }
    } else if (game.state === 'flying' && game.shotAge > 0.07) {
      activateAbility();
      e.preventDefault();
    }
  }

  function onPointerMove(e) {
    if (!game.drag || game.drag.pointerId !== e.pointerId) return;
    moveDrag(eventToWorld(e));
    e.preventDefault();
  }

  function onPointerUp(e) {
    if (!game.drag || game.drag.pointerId !== e.pointerId) return;
    releaseDrag();
    e.preventDefault();
  }

  function onPointerCancel(e) {
    if (game.drag && game.drag.pointerId === e.pointerId) cancelDrag();
  }

  function updatePowerBadge() {
    const cb = game.currentBird;
    const ability = cb && BIRDS[cb.type].ability;
    let s = null;
    if (!game.paused && game.state === 'flying' && cb && cb.launched && !cb.specialUsed && ability && game.shotAge > 0.06) {
      s = cb.type + '|' + ability.badge;
    }
    if (s === game.badgeKey) return;
    game.badgeKey = s;
    if (!s) { UI.powerBadge.className = 'power-badge hidden'; return; }
    UI.powerBadge.className = 'power-badge ' + cb.type;
    UI.powerText.textContent = ability.badge;
    UI.powerBadge.classList.remove('hidden');
  }

  // ── Round flow: shot settling, clearing, failing ────────────────────────────
  function beginClear() {
    if (game.state === 'clearing' || game.state === 'won' || game.state === 'lost') return;
    game.state = 'clearing';
    game.clearPending = true;
    game.clearTimer = 0;
    game.drag = null;
    hideHint();
    updatePowerBadge();
    Sound.clear();
  }

  function endShot() {
    if (game.state !== 'flying') return;
    game.state = 'between';
    game.restTimer = 0;
    game.shotAge = 0;
    if (game.currentBird) game.currentBird.landed = true;
    updatePowerBadge();
  }

  function nextBird() {
    if (game.state !== 'between') return;
    if (game.currentBird && game.currentBird.body) {
      Composite.remove(game.world, game.currentBird.body);
      game.currentBird.body = null;
    }
    if (game.queue.length === 0) { finishLevel(false); return; }
    game.currentBird = { type: game.queue.shift(), launched: false, specialUsed: false, body: null };
    game.state = 'aim';
    game.restTimer = 0;
    game.shotAge = 0;
    game.drag = null;
    game.badgeKey = '';
    updateBirdDock();
    updatePowerBadge();
    Sound.ready();
  }

  function updateState(dt) {
    for (const b of game.blocks) {
      const d = b.plugin.game;
      if (d.flash > 0) d.flash = Math.max(0, d.flash - dt * 4.5);
    }
    for (const p of game.pigs) {
      const d = p.plugin.game;
      if (d.flash > 0) d.flash = Math.max(0, d.flash - dt * 4.2);
    }
    if (game.state === 'idle' || game.state === 'won' || game.state === 'lost') return;

    if (game.state === 'clearing') {
      game.clearTimer += dt;
      if (game.clearTimer >= 0.85) finishLevel(true);
      return;
    }

    if (game.pigs.length === 0 && (game.state === 'aim' || game.state === 'flying' || game.state === 'between')) {
      beginClear();
      return;
    }

    if (game.state === 'flying' && game.currentBird && game.currentBird.body) {
      const cb = game.currentBird, b = cb.body;
      game.shotAge += dt;
      const sp = Math.hypot(b.velocity.x, b.velocity.y);
      if (sp > 2.4 && game.shotAge > 0.05) {
        game.trailTimer -= dt;
        if (game.trailTimer <= 0) {
          spawnTrail(b.position.x, b.position.y, cb.type, sp);
          if (Math.random() < 0.22) featherBurst(b.position.x, b.position.y, cb.type, 1);
          game.trailTimer = 0.055;
        }
      }
      const slow = game.shotAge > 1.15 && sp < 0.55;
      const out = b.position.x < -160 || b.position.x > cam.worldW + 320 || b.position.y > 900 || b.position.y < -1100;
      if (slow || out || game.shotAge > 9.5) endShot();
    } else if (game.state === 'between') {
      game.restTimer += dt;
      if (game.restTimer >= 0.55) nextBird();
    }
  }

  function updateEffects(dt) {
    for (const p of game.particles) {
      if (p.drag) {
        const d = Math.pow(p.drag, dt * 60);
        p.vx *= d; p.vy *= d;
      }
      p.vy += (p.gravity == null ? 600 : p.gravity) * dt;
      if (p.kind === 'confetti') p.x += Math.sin((p.phase || 0) + p.life * (p.sway || 2)) * 24 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind !== 'spark' && p.kind !== 'puff') p.rot = (p.rot || 0) + (p.vr || 0) * dt;
      if (p.bounce && p.y > GROUND_Y - 2) {
        p.y = GROUND_Y - 2;
        if (p.vy > 0) p.vy *= -0.36;
        p.vx *= 0.64;
        p.vr = (p.vr || 0) * 0.55;
        if (Math.abs(p.vy) < 24) p.vy = 0;
      }
      if (p.kind === 'puff') p.size += (p.grow || 26) * dt;
      p.life -= dt;
    }
    if (game.particles.length) game.particles = game.particles.filter((p) => p.life > 0);

    for (const f of game.floats) {
      f.y += f.vy * dt;
      f.vy *= Math.pow(0.985, dt * 60);
      f.life -= dt;
    }
    if (game.floats.length) game.floats = game.floats.filter((f) => f.life > 0);

    for (const s of game.shockwaves) s.life -= dt;
    if (game.shockwaves.length) game.shockwaves = game.shockwaves.filter((s) => s.life > 0);

    if (game.shake > 0.05) game.shake *= Math.exp(-7.5 * dt);
    else game.shake = 0;
  }

  function stepPhysics(dt) {
    if (!game.engine || game.state === 'idle' || game.state === 'won' || game.state === 'lost') return;
    game.acc += Math.min(dt * 1000, 55);
    let steps = 0;
    while (game.acc >= FIXED_DT && steps < 3) {
      Engine.update(game.engine, FIXED_DT);
      processQueues();
      game.acc -= FIXED_DT;
      steps++;
    }
    if (steps >= 3) game.acc = 0;
  }

  function finishLevel(win) {
    if (game.state === 'won' || game.state === 'lost') return;
    game.state = win ? 'won' : 'lost';
    game.paused = false;
    game.drag = null;
    hideHint();
    game.badgeKey = '';
    updatePowerBadge();

    const idx = game.levelIndex;
    const level = LEVELS[idx];
    let stars = 0;
    let breakdown = null;
    if (win) {
      const rem = remainingBirds();
      const flock = rem * FLOCK_SCORE;
      game.score += CLEAR_SCORE + flock;
      breakdown = { rem, flock };
      stars = game.score >= level.stars[2] ? 3 : game.score >= level.stars[1] ? 2 : 1;
      save.stars[idx] = Math.max(save.stars[idx] || 0, stars);
      save.unlocked = Math.max(save.unlocked, Math.min(LEVELS.length, idx + 2));
      save.lastLevel = Math.min(LEVELS.length - 1, idx + 1);
    } else {
      save.lastLevel = idx;
    }
    save.best[idx] = Math.max(save.best[idx] || 0, game.score);
    persist();
    updateHUD(false);
    openResult(win, stars, breakdown);
    if (win) {
      Sound.win();
      confettiBurst(150);
      game.shake = Math.max(game.shake, 4);
    } else {
      Sound.fail();
    }
  }

  function openResult(win, stars, breakdown) {
    const idx = game.levelIndex;
    const isFinal = idx === LEVELS.length - 1;
    UI.resultPanel.classList.toggle('fail', !win);
    UI.resultRibbon.textContent = win ? 'LEVEL CLEAR' : 'LEVEL FAILED';
    UI.resultRibbon.classList.toggle('fail', !win);
    UI.resultTitle.textContent = win ? (isFinal ? 'ADVENTURE COMPLETE!' : 'LEVEL CLEAR!') : 'LEVEL FAILED!';
    UI.resultSub.textContent = win
      ? (isFinal ? 'All eight forts toppled — the whole flock is free!'
        : breakdown.rem >= 2 ? 'What a shot! The pigs never stood a chance.' : 'The fort is down and the pigs are out!')
      : 'The pigs held their ground. Line up another shot!';
    UI.resultMascot.parentElement.classList.toggle('sad', !win);
    starEls.forEach((el, i) => {
      el.classList.remove('lit');
      el.style.animationDelay = '';
      void el.offsetWidth;
      if (i < stars) {
        el.style.animationDelay = (0.2 + i * 0.18) + 's';
        el.classList.add('lit');
      }
    });
    UI.stars.setAttribute('aria-label', stars + ' out of 3 stars');
    UI.resultBest.textContent = fmt(save.best[idx] || game.score);
    UI.bonusBreak.innerHTML = win
      ? `<b>+${fmt(CLEAR_SCORE)}</b> clear bonus${breakdown.flock ? ` &nbsp;·&nbsp; <b>+${fmt(breakdown.flock)}</b> for ${breakdown.rem} unused bird${breakdown.rem === 1 ? '' : 's'}` : ''}`
      : 'Tip: aim for the supports to bring the whole fort down.';
    game.resultAnim = { t: 0, dur: 0.8, to: game.score };
    UI.resultScore.textContent = '0';
    UI.nextBtn.classList.toggle('hidden', !win);
    UI.nextBtn.innerHTML = isFinal ? 'FINISH ADVENTURE <span class="btn-arrow">★</span>' : 'NEXT LEVEL <span class="btn-arrow">▶</span>';
    UI.againBtn.classList.toggle('btn-primary', !win);
    UI.againBtn.classList.toggle('btn-ghost', win);
    UI.againBtn.textContent = win ? 'REPLAY' : 'TRY AGAIN';
    UI.resultPanel.classList.remove('hidden');
  }

  // ── Menus, map & button wiring ──────────────────────────────────────────────
  function updateSoundUI() {
    document.body.classList.toggle('muted', save.muted);
    UI.pauseSoundBtn.textContent = 'SOUND: ' + (save.muted ? 'OFF' : 'ON');
  }

  function toggleMuted() {
    save.muted = !save.muted;
    persist();
    updateSoundUI();
    if (!save.muted) { Sound.init(); Sound.click(); }
  }

  function openPause() {
    if (game.state === 'won' || game.state === 'lost' || game.state === 'idle' || game.paused) return;
    game.paused = true;
    cancelDrag();
    game.badgeKey = '';
    updatePowerBadge();
    hideHint();
    UI.pausePanel.classList.remove('hidden');
    updateSoundUI();
    Sound.click();
  }

  function resumeGame() {
    if (!game.paused || UI.pausePanel.classList.contains('hidden')) return;
    UI.pausePanel.classList.add('hidden');
    game.paused = false;
    game.acc = 0;
    game.lastTime = performance.now();
    Sound.click();
  }

  function togglePause() {
    if (UI.pausePanel.classList.contains('hidden')) openPause();
    else resumeGame();
  }

  function restartLevel() {
    Sound.init();
    Sound.click();
    startLevel(game.levelIndex);
  }

  function nextLevelOrFinish() {
    Sound.init();
    Sound.click();
    if (game.levelIndex < LEVELS.length - 1) startLevel(game.levelIndex + 1);
    else openLevelMap('result');
  }

  function renderLevelMap() {
    const total = LEVELS.reduce((sum, _, i) => sum + (Number(save.stars[i]) || 0), 0);
    UI.totalStars.textContent = String(total);
    UI.progressFill.style.width = (total / (LEVELS.length * 3) * 100) + '%';
    const lockSvg = '<svg viewBox="0 0 24 24"><path d="M7 10V8a5 5 0 0 1 10 0v2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><rect x="4" y="10" width="16" height="11" rx="3" fill="currentColor"/></svg>';
    UI.levelGrid.innerHTML = LEVELS.map((lv, i) => {
      const locked = i >= save.unlocked;
      const stars = Number(save.stars[i]) || 0;
      const best = Number(save.best[i]) || 0;
      const starHtml = [0, 1, 2].map((k) => `<span class="${k < stars ? 'on' : ''}">★</span>`).join('');
      const info = locked ? `${lv.birds.length} BIRDS` : best ? `BEST ${fmt(best)}` : 'NOT PLAYED YET';
      return `<button class="level-tile${locked ? ' locked' : ''}${i === game.levelIndex ? ' current' : ''}" data-level="${i}" ${locked ? 'disabled' : ''} aria-label="Level ${i + 1}: ${lv.name}${locked ? ', locked' : ', ' + stars + ' stars'}">
        <span class="level-num">${locked ? '?' : i + 1}</span>
        <span class="tile-name">${lv.name}</span>
        <span class="tile-stars" aria-hidden="true">${starHtml}</span>
        <span class="tile-best">${info}</span>
        ${locked ? `<span class="tile-lock" aria-hidden="true">${lockSvg}</span><span class="tile-birds">${lv.birds.length} BIRDS</span>` : ''}
      </button>`;
    }).join('');
  }

  function openLevelMap(from) {
    if (from === 'game' && (game.state === 'idle' || game.state === 'clearing')) return;
    Sound.init();
    Sound.click();
    game.mapFrom = from;
    game.paused = true;
    cancelDrag();
    hideHint();
    game.badgeKey = '';
    updatePowerBadge();
    UI.pausePanel.classList.add('hidden');
    UI.resultPanel.classList.add('hidden');
    UI.levelPanel.classList.remove('hidden');
    renderLevelMap();
  }

  function closeLevelMap() {
    if (UI.levelPanel.classList.contains('hidden')) return;
    Sound.click();
    UI.levelPanel.classList.add('hidden');
    const from = game.mapFrom;
    game.mapFrom = null;
    if (pendingResizeRestart && from !== 'result') {
      pendingResizeRestart = false;
      const wasPause = from === 'pause';
      startLevel(game.levelIndex, { keepHint: true });
      if (wasPause) {
        game.paused = true;
        updatePowerBadge();
        hideHint();
        UI.pausePanel.classList.remove('hidden');
        updateSoundUI();
      }
      return;
    }
    if (from === 'pause') {
      UI.pausePanel.classList.remove('hidden');
    } else if (from === 'result') {
      UI.resultPanel.classList.remove('hidden');
      game.paused = false;
      game.lastTime = performance.now();
    } else {
      game.paused = false;
      game.acc = 0;
      game.lastTime = performance.now();
    }
  }

  function selectLevel(index) {
    if (!Number.isInteger(index) || index < 0 || index >= save.unlocked) return;
    Sound.init();
    Sound.click();
    startLevel(index);
  }

  $('restartBtn').addEventListener('click', restartLevel);
  $('pauseBtn').addEventListener('click', togglePause);
  $('resumeBtn').addEventListener('click', resumeGame);
  $('pauseRestartBtn').addEventListener('click', restartLevel);
  UI.pauseSoundBtn.addEventListener('click', toggleMuted);
  $('pauseLevelsBtn').addEventListener('click', () => openLevelMap('pause'));
  $('levelsBtn').addEventListener('click', () => {
    if (!UI.levelPanel.classList.contains('hidden')) closeLevelMap();
    else if (!UI.pausePanel.classList.contains('hidden')) openLevelMap('pause');
    else if (!UI.resultPanel.classList.contains('hidden')) openLevelMap('result');
    else openLevelMap('game');
  });
  $('closeLevelsBtn').addEventListener('click', closeLevelMap);
  UI.levelGrid.addEventListener('click', (e) => {
    const tile = e.target.closest('[data-level]');
    if (!tile || tile.disabled) return;
    selectLevel(parseInt(tile.dataset.level, 10));
  });
  UI.nextBtn.addEventListener('click', nextLevelOrFinish);
  UI.againBtn.addEventListener('click', restartLevel);
  $('resultLevelsBtn').addEventListener('click', () => openLevelMap('result'));
  UI.soundBtn.addEventListener('click', () => { Sound.init(); toggleMuted(); });

  canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
  canvas.addEventListener('pointermove', onPointerMove, { passive: false });
  canvas.addEventListener('pointerup', onPointerUp, { passive: false });
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    const key = e.key.toLowerCase();
    const anyOverlay = !UI.pausePanel.classList.contains('hidden') || !UI.levelPanel.classList.contains('hidden') || !UI.resultPanel.classList.contains('hidden');
    if (key === 'escape' || key === 'p') {
      if (!UI.levelPanel.classList.contains('hidden')) closeLevelMap();
      else if (!UI.pausePanel.classList.contains('hidden')) resumeGame();
      else if (!anyOverlay) togglePause();
      e.preventDefault();
    } else if (key === 'r' && UI.levelPanel.classList.contains('hidden')) {
      restartLevel();
    } else if (key === 'm') {
      Sound.init(); toggleMuted();
    } else if (key === 'l') {
      if (!UI.levelPanel.classList.contains('hidden')) closeLevelMap();
      else if (!anyOverlay) openLevelMap('game');
    } else if (key === ' ' || key === 'enter') {
      const tag = document.activeElement && document.activeElement.tagName;
      if (anyOverlay || tag === 'BUTTON') return;
      if (game.state === 'aim' && !game.drag) { defaultLaunch(); e.preventDefault(); }
      else if (game.state === 'flying') { activateAbility(); e.preventDefault(); }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (game.engine && !game.paused && !['won', 'lost', 'idle', 'clearing'].includes(game.state) && UI.levelPanel.classList.contains('hidden')) openPause();
    } else if (game.engine) {
      game.lastTime = performance.now();
      game.acc = 0;
    }
  });

  let resizeTimer = 0;
  function handleResize() {
    resizeCanvas();
    if (!game.engine) return;
    if (!UI.levelPanel.classList.contains('hidden')) { pendingResizeRestart = true; return; }
    if (game.state === 'won' || game.state === 'lost' || game.state === 'idle') return;
    const wasPauseOpen = !UI.pausePanel.classList.contains('hidden');
    startLevel(game.levelIndex, { keepHint: true, paused: wasPauseOpen });
  }
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(handleResize, 120);
  });
  window.addEventListener('orientationchange', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(handleResize, 180);
  });

  // ── Background scenery ──────────────────────────────────────────────────────
  function drawCloud(c) {
    const horizon = cam.groundScreen;
    const x = (((c.u + game.cloudTime * c.speed) % 1.3) - 0.15) * W;
    const base = Math.min(horizon - 38, 20 + c.v * (horizon - 72));
    const s = c.size * Math.max(0.55, Math.min(1.15, W / 1200));
    ctx.save();
    ctx.translate(x, base);
    ctx.scale(c.flip ? -s : s, s);
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = 'rgba(118,186,220,.28)';
    ctx.beginPath(); ctx.ellipse(4, 15, 92, 17, 0, 0, TAU); ctx.fill();
    const puffs = [[-76, 6, 29], [-46, -9, 35], [-10, -20, 41], [28, -15, 36], [60, -2, 30], [86, 7, 22]];
    ctx.fillStyle = '#e9f8ff';
    for (const p of puffs) { ctx.beginPath(); ctx.arc(p[0], p[1], p[2], 0, TAU); ctx.fill(); }
    ctx.fillStyle = '#ffffff';
    for (const p of puffs) { ctx.beginPath(); ctx.arc(p[0] - 2, p[1] - 4, p[2] * 0.9, 0, TAU); ctx.fill(); }
    ctx.restore();
  }

  function ridgePath(horizon, amp, freq, phase, lift) {
    ctx.beginPath();
    ctx.moveTo(-10, horizon + 60);
    for (let x = -10; x <= W + 24; x += 18) {
      const k = Math.sin(x * freq + phase) * 0.55 + Math.sin(x * freq * 1.9 + phase * 2.3) * 0.28 + 0.52;
      ctx.lineTo(x, horizon - lift - k * amp);
    }
    ctx.lineTo(W + 24, horizon + 60);
    ctx.closePath();
  }

  function drawTree(t, horizon) {
    const sc = (0.62 + t.s) * Math.max(0.55, Math.min(1.12, W / 1100));
    const x = t.x;
    const h = 62 * sc;
    const leafA = t.tint < 0.5 ? '#4f9a51' : '#438d4e';
    const leafB = t.tint < 0.5 ? '#6fb55c' : '#5ea95a';
    ctx.fillStyle = '#5e7a3d';
    ctx.fillRect(x - 3.2 * sc, horizon - h * 0.62, 6.4 * sc, h * 0.72);
    ctx.fillStyle = leafA;
    ctx.beginPath();
    ctx.arc(x - 14 * sc, horizon - h * 0.66, 18 * sc, 0, TAU);
    ctx.arc(x + 14 * sc, horizon - h * 0.68, 18 * sc, 0, TAU);
    ctx.arc(x, horizon - h * 0.96, 22 * sc, 0, TAU);
    ctx.fill();
    ctx.fillStyle = leafB;
    ctx.beginPath();
    ctx.arc(x - 8 * sc, horizon - h * 0.94, 12 * sc, 0, TAU);
    ctx.arc(x + 11 * sc, horizon - h * 0.84, 11 * sc, 0, TAU);
    ctx.fill();
  }

  function drawBackground() {
    const horizon = cam.groundScreen;
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#2f96df');
    sky.addColorStop(0.45, '#70ccf5');
    sky.addColorStop(0.82, '#c7eff9');
    sky.addColorStop(1, '#f7f0c7');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, horizon + 2);

    // Sun and warm halo
    const sunX = W * (cam.portrait ? 0.79 : 0.83);
    const sunY = Math.max(46, horizon - Math.min(horizon * 0.67, H * 0.43));
    const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, Math.max(160, Math.min(W, H) * 0.42));
    glow.addColorStop(0, 'rgba(255,248,186,.9)');
    glow.addColorStop(0.26, 'rgba(255,235,150,.42)');
    glow.addColorStop(1, 'rgba(255,240,180,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, horizon + 4);
    ctx.save();
    ctx.translate(sunX, sunY);
    ctx.rotate(game.cloudTime * 0.025);
    ctx.fillStyle = 'rgba(255,244,180,.1)';
    for (let i = 0; i < 10; i++) {
      ctx.rotate(TAU / 10);
      ctx.beginPath(); ctx.moveTo(-7, -52); ctx.lineTo(0, -128 - (i % 3) * 16); ctx.lineTo(7, -52); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    const disk = ctx.createRadialGradient(sunX - 12, sunY - 14, 4, sunX, sunY, 48);
    disk.addColorStop(0, '#fffde1');
    disk.addColorStop(0.65, '#ffed92');
    disk.addColorStop(1, '#ffd55c');
    ctx.fillStyle = disk;
    ctx.beginPath(); ctx.arc(sunX, sunY, 43, 0, TAU); ctx.fill();

    for (const c of bg.clouds) drawCloud(c);

    // Distant bird silhouettes
    ctx.strokeStyle = 'rgba(50,104,145,.24)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const bx = ((W * (0.18 + i * 0.13) + game.cloudTime * (11 + i * 3)) % (W + 90)) - 45;
      const by = Math.max(40, horizon * (0.2 + i * 0.075)) + Math.sin(game.cloudTime * 0.7 + i) * 5;
      const ws = 7 + i * 1.5;
      const flap = Math.sin(game.cloudTime * 4.5 + i * 2) * 3;
      ctx.beginPath();
      ctx.moveTo(bx - ws, by + flap);
      ctx.quadraticCurveTo(bx - ws * 0.4, by - 4, bx, by);
      ctx.quadraticCurveTo(bx + ws * 0.4, by - 4, bx + ws, by + flap);
      ctx.stroke();
    }

    // Layered rolling hills
    ridgePath(horizon, 88, 0.0052, 1.2, 54);
    let g = ctx.createLinearGradient(0, horizon - 130, 0, horizon);
    g.addColorStop(0, '#9ee2d4');
    g.addColorStop(1, '#78cbb6');
    ctx.fillStyle = g; ctx.fill();
    ridgePath(horizon, 58, 0.0082, 3.7, 24);
    g = ctx.createLinearGradient(0, horizon - 90, 0, horizon);
    g.addColorStop(0, '#7dcca8');
    g.addColorStop(1, '#58ac7e');
    ctx.fillStyle = g; ctx.fill();

    // Treeline just behind the turf
    for (const t of bg.trees) drawTree(t, horizon);

    // Ground
    const gg = ctx.createLinearGradient(0, horizon, 0, H);
    gg.addColorStop(0, '#8bd352');
    gg.addColorStop(0.45, '#69b63e');
    gg.addColorStop(1, '#407b2c');
    ctx.fillStyle = gg;
    ctx.fillRect(0, horizon, W, H - horizon + 2);

    const strip = ctx.createLinearGradient(0, horizon, 0, horizon + 26);
    strip.addColorStop(0, 'rgba(197,240,116,.85)');
    strip.addColorStop(1, 'rgba(150,214,84,0)');
    ctx.fillStyle = strip;
    ctx.fillRect(0, horizon, W, 26);

    // Grass fringe on the horizon
    for (let x = -8; x < W + 24; x += 21) {
      const r = Math.abs(Math.sin(x * 12.9898) * 43758.5453) % 1;
      const h = 4 + r * 8;
      ctx.fillStyle = r > 0.5 ? '#69b641' : '#9cd95e';
      ctx.beginPath();
      ctx.moveTo(x - 3, horizon + 2);
      ctx.lineTo(x + (r > 0.5 ? 2 : 5), horizon - h);
      ctx.lineTo(x + 8, horizon + 2);
      ctx.fill();
    }

    // Soft field patches and small blossoms in screen space
    const fieldH = Math.max(30, H - horizon);
    for (let i = 0; i < 28; i++) {
      const px = (i * 193 + 47) % (W + 60) - 30;
      const py = horizon + 22 + ((i * 71 + 13) % Math.max(40, fieldH * 0.85));
      const rx = 38 + (i % 5) * 18;
      ctx.fillStyle = i % 2 ? 'rgba(46,105,38,.09)' : 'rgba(202,238,124,.08)';
      ctx.beginPath(); ctx.ellipse(px, py, rx, rx * 0.25, 0, 0, TAU); ctx.fill();
    }
    for (let i = 0; i < Math.max(6, Math.floor(W / 135)); i++) {
      const fx = (i * 179 + 83) % W;
      const fy = horizon + 34 + ((i * 61 + 21) % Math.max(30, Math.min(130, fieldH - 28)));
      const s = 0.75 + (i % 3) * 0.18;
      ctx.save();
      ctx.translate(fx, fy);
      ctx.scale(s, s);
      ctx.strokeStyle = 'rgba(48,111,42,.65)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, 6); ctx.lineTo(0, -4); ctx.stroke();
      const petal = i % 2 ? '#fff8e0' : '#ffe276';
      ctx.fillStyle = petal;
      for (let k = 0; k < 5; k++) {
        const a = k * TAU / 5;
        ctx.beginPath(); ctx.arc(Math.cos(a) * 4, -6 + Math.sin(a) * 4, 2.7, 0, TAU); ctx.fill();
      }
      ctx.fillStyle = i % 2 ? '#ffc43b' : '#f08b3e';
      ctx.beginPath(); ctx.arc(0, -6, 2.1, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }

  // ── World decor, shadows & aim guide ────────────────────────────────────────
  function drawGroundDecor() {
    for (const d of bg.ground) {
      const x = d.x, y = GROUND_Y + 4, s = d.s;
      if (d.kind === 'tuft') {
        const dark = d.c > 0.5 ? '#3f8d36' : '#4a9b3d';
        const light = d.c > 0.5 ? '#77c14d' : '#84ca56';
        ctx.strokeStyle = dark; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y); ctx.quadraticCurveTo(x - 3 * s, y - 8 * s, x - 8 * s, y - 12 * s);
        ctx.moveTo(x + 2, y); ctx.quadraticCurveTo(x + 1, y - 11 * s, x - 1 * s, y - 17 * s);
        ctx.moveTo(x + 4, y); ctx.quadraticCurveTo(x + 8 * s, y - 8 * s, x + 11 * s, y - 11 * s);
        ctx.stroke();
        ctx.strokeStyle = light; ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x + 1, y); ctx.quadraticCurveTo(x + 4 * s, y - 8 * s, x + 5 * s, y - 13 * s);
        ctx.stroke();
      } else if (d.kind === 'flower') {
        const fx = x, fy = y - 12 * s;
        ctx.strokeStyle = '#3d8936'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x, y + 2); ctx.quadraticCurveTo(x - 3 * s, y - 6 * s, fx, fy); ctx.stroke();
        ctx.fillStyle = '#64b247';
        ctx.beginPath(); ctx.ellipse(x + 4 * s, y - 3 * s, 5 * s, 2.4 * s, -0.5, 0, TAU); ctx.fill();
        const petal = d.c < 0.34 ? '#fffaf0' : d.c < 0.67 ? '#ffe170' : '#ffb5cf';
        ctx.fillStyle = petal;
        for (let k = 0; k < 5; k++) {
          const a = k * TAU / 5 + d.a;
          ctx.beginPath(); ctx.arc(fx + Math.cos(a) * 4.6 * s, fy + Math.sin(a) * 4.6 * s, 3.2 * s, 0, TAU); ctx.fill();
        }
        ctx.fillStyle = '#f0a22e';
        ctx.beginPath(); ctx.arc(fx, fy, 2.5 * s, 0, TAU); ctx.fill();
      } else {
        ctx.fillStyle = '#7f8d82';
        ctx.beginPath(); ctx.ellipse(x, y - 4 * s, 8 * s, 5 * s, -0.15, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.28)';
        ctx.beginPath(); ctx.ellipse(x - 2 * s, y - 6 * s, 4 * s, 2 * s, -0.2, 0, TAU); ctx.fill();
      }
    }
  }

  function drawWorldShadows() {
    ctx.save();
    ctx.fillStyle = 'rgba(28,66,25,.25)';
    ctx.beginPath(); ctx.ellipse(sling.x + 8, GROUND_Y + 9, 42, 10, 0, 0, TAU); ctx.fill();

    const shadow = (x, y, rad) => {
      const hgt = Math.max(0, GROUND_Y - y);
      if (hgt > 600) return;
      const f = clamp(1 - hgt / 600, 0, 1);
      const rx = rad * (0.62 + f * 0.55);
      const ry = 4 + rx * 0.17;
      ctx.fillStyle = `rgba(29,67,26,${(0.25 * f).toFixed(3)})`;
      ctx.beginPath(); ctx.ellipse(x, GROUND_Y + 8, rx, ry, 0, 0, TAU); ctx.fill();
    };

    for (const b of game.blocks) {
      const d = b.plugin.game;
      shadow(b.position.x, b.position.y + Math.max(d.w, d.h) * 0.36, Math.max(d.w, d.h) * 0.46);
    }
    for (const p of game.pigs) {
      const d = p.plugin.game;
      shadow(p.position.x, p.position.y + d.radius, d.radius * 1.15);
    }
    if (game.state === 'flying' && game.currentBird && game.currentBird.body) {
      const b = game.currentBird.body;
      shadow(b.position.x, b.position.y + 18, 28);
    }
    ctx.restore();
  }

  function drawTrajectory() {
    if (game.state !== 'aim' || !game.drag) return;
    const pos = aimBirdPos();
    const dx = sling.anchorX - pos.x, dy = sling.anchorY - pos.y;
    if (Math.hypot(dx, dy) < 12) return;
    let vx = dx * POWER, vy = dy * POWER;
    let x = pos.x, y = pos.y;
    let idx = 0;
    const dragK = 1 - AIR_DRAG;
    ctx.save();
    for (let step = 1; step <= 92; step++) {
      vx *= dragK; vy = (vy + GRAVITY_STEP) * dragK;
      x += vx; y += vy;
      if (x < -80 || x > cam.worldW + 120 || y > GROUND_Y - 6) break;
      if (step % 4 === 0) {
        idx++;
        const alpha = clamp(1 - idx / 24, 0.08, 0.92);
        const r = clamp(6.2 - idx * 0.16, 2.6, 6.2);
        ctx.fillStyle = `rgba(74,45,22,${(alpha * 0.28).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(x, y + 1.5, r + 1.4, 0, TAU); ctx.fill();
        ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      }
    }
    ctx.restore();
  }

  // ── Slingshot, blocks, pigs and birds ───────────────────────────────────────
  function roundRectPath(c, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  function getBandTarget() {
    if (game.state === 'aim' && game.currentBird && !game.currentBird.launched) return aimBirdPos();
    if (game.state === 'flying' && game.currentBird && game.currentBird.launched && game.shotAge < 0.45) {
      const k = Math.exp(-game.shotAge * 9);
      return {
        x: sling.anchorX + Math.sin(game.shotAge * 62) * 15 * k,
        y: sling.anchorY + Math.cos(game.shotAge * 50) * 8 * k
      };
    }
    return { x: sling.anchorX, y: sling.anchorY };
  }

  function drawBand(from, to, width) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#3b1c12'; ctx.lineWidth = width + 3.4;
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
    ctx.strokeStyle = '#7d3e26'; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,196,132,.28)'; ctx.lineWidth = Math.max(1.2, width * 0.2);
    ctx.beginPath(); ctx.moveTo(from.x, from.y - 1.6); ctx.lineTo(to.x, to.y - 1.6); ctx.stroke();
    ctx.restore();
  }

  function strokeTimber(pts, width) {
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const l = pts[pts.length - 1];
      ctx.lineTo(l[0], l[1]);
    };
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    trace(); ctx.strokeStyle = '#452512'; ctx.lineWidth = width + 6; ctx.stroke();
    const g = ctx.createLinearGradient(sling.x - 20, 0, sling.x + 24, 0);
    g.addColorStop(0, '#834a22'); g.addColorStop(0.48, '#b26c30'); g.addColorStop(1, '#74401e');
    trace(); ctx.strokeStyle = g; ctx.lineWidth = width; ctx.stroke();
    trace(); ctx.strokeStyle = 'rgba(255,205,137,.2)'; ctx.lineWidth = Math.max(2, width * 0.18); ctx.stroke();
    ctx.restore();
  }

  function drawSlingBack() {
    ctx.save();
    strokeTimber([[sling.x + 3, GROUND_Y + 8], [sling.x + 1, GROUND_Y - 36], [sling.x - 5, GROUND_Y - 86], [sling.backX, sling.backY]], 17);
    ctx.strokeStyle = 'rgba(72,35,15,.36)'; ctx.lineWidth = 1.8; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sling.x - 3, GROUND_Y - 8);
    ctx.quadraticCurveTo(sling.x - 7, GROUND_Y - 44, sling.x - 10, GROUND_Y - 86);
    ctx.moveTo(sling.x + 6, GROUND_Y - 18);
    ctx.quadraticCurveTo(sling.x + 3, GROUND_Y - 50, sling.x - 3, GROUND_Y - 82);
    ctx.stroke();
    drawBand({ x: sling.backX, y: sling.backY }, getBandTarget(), 7.4);
    ctx.restore();
  }

  function drawSlingFront() {
    const target = getBandTarget();
    drawBand({ x: sling.frontX, y: sling.frontY }, target, 8.2);
    ctx.save();
    strokeTimber([[sling.x + 1, GROUND_Y - 60], [sling.x + 5, GROUND_Y - 102], [sling.frontX, sling.frontY]], 14);
    // rope lashings
    ctx.strokeStyle = '#4f2a15'; ctx.lineWidth = 4.2; ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const y = GROUND_Y - 60 - i * 6;
      ctx.beginPath(); ctx.moveTo(sling.x - 8, y + 2); ctx.quadraticCurveTo(sling.x + 2, y - 2, sling.x + 12, y + 1); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,213,150,.32)'; ctx.lineWidth = 1.5;
    for (let i = 0; i < 3; i++) {
      const y = GROUND_Y - 62 - i * 6;
      ctx.beginPath(); ctx.moveTo(sling.x - 6, y + 2); ctx.quadraticCurveTo(sling.x + 2, y - 1, sling.x + 10, y + 1); ctx.stroke();
    }
    // Leather pocket around the waiting bird
    if (game.state === 'aim' && game.currentBird && !game.currentBird.launched) {
      const pos = aimBirdPos();
      const r = BIRDS[game.currentBird.type].radius;
      const ang = Math.atan2(sling.anchorY - pos.y, sling.anchorX - pos.x);
      ctx.save();
      ctx.translate(pos.x + Math.cos(ang) * r * 0.6, pos.y + Math.sin(ang) * r * 0.6);
      ctx.rotate(ang);
      roundRectPath(ctx, -6.5, -r * 0.86, 13, r * 1.72, 6);
      ctx.fillStyle = '#4b2817'; ctx.fill();
      ctx.strokeStyle = '#2b160c'; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,202,132,.22)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(-2, -r * 0.66); ctx.lineTo(-2, r * 0.66); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawCracks(d, w, h) {
    const ratio = clamp(d.hp / d.maxHp, 0, 1);
    const count = ratio < 0.36 ? 3 : ratio < 0.68 ? 2 : ratio < 0.9 ? 1 : 0;
    if (!count) return;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = d.material === 'ice' ? 'rgba(24,92,126,.58)' : 'rgba(42,25,14,.6)';
    ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.06);
    for (let i = 0; i < count; i++) {
      const pts = d.cracks[i];
      ctx.beginPath();
      pts.forEach((p, j) => { if (j) ctx.lineTo(p[0] * w, p[1] * h); else ctx.moveTo(p[0] * w, p[1] * h); });
      ctx.stroke();
      const chip = pts[1];
      ctx.fillStyle = 'rgba(255,255,255,.2)';
      ctx.beginPath(); ctx.arc((pts[0][0] + 0.025) * w, (pts[0][1] + 0.02) * h, Math.max(1.2, Math.min(w, h) * 0.055), 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  function drawWoodBlock(d, w, h, r) {
    ctx.save();
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    g.addColorStop(0, '#f1b862'); g.addColorStop(0.52, '#d78d42'); g.addColorStop(1, '#b66b2c');
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#6b3e1c'; ctx.lineWidth = Math.max(2, Math.min(w, h) * 0.09); ctx.stroke();
    ctx.save();
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r); ctx.clip();
    ctx.strokeStyle = 'rgba(100,55,20,.3)'; ctx.lineWidth = 1.4;
    const along = w >= h;
    if (along) {
      for (const ly of [-0.24, 0.06, 0.3]) {
        ctx.beginPath();
        ctx.moveTo(-w / 2, ly * h);
        ctx.bezierCurveTo(-w * 0.16, ly * h - 3, w * 0.12, ly * h + 3, w / 2, ly * h);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(92,48,17,.28)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(-w * 0.22, -h * 0.13, Math.min(8, w * 0.09), Math.min(4, h * 0.15), 0, 0, TAU); ctx.stroke();
    } else {
      for (const lx of [-0.24, 0.04, 0.28]) {
        ctx.beginPath();
        ctx.moveTo(lx * w, -h / 2);
        ctx.bezierCurveTo(lx * w - 2.5, -h * 0.16, lx * w + 2.5, h * 0.12, lx * w, h / 2);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(92,48,17,.28)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(w * 0.1, h * 0.2, Math.min(4, w * 0.18), Math.min(7, h * 0.09), 0, 0, TAU); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,236,188,.45)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-w / 2 + 6, -h / 2 + 4); ctx.lineTo(w / 2 - 6, -h / 2 + 4); ctx.stroke();
    ctx.restore();
    const inset = clamp(Math.min(w, h) * 0.17, 5, 9);
    const nr = clamp(Math.min(w, h) * 0.075, 1.4, 2.3);
    ctx.fillStyle = 'rgba(83,45,20,.66)';
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      ctx.beginPath(); ctx.arc(sx * (w / 2 - inset), sy * (h / 2 - inset), nr, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  function drawStoneBlock(d, w, h, r) {
    ctx.save();
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    g.addColorStop(0, '#c7d0d5'); g.addColorStop(0.5, '#959fa6'); g.addColorStop(1, '#737e86');
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#4b555d'; ctx.lineWidth = Math.max(2.1, Math.min(w, h) * 0.085); ctx.stroke();
    ctx.save();
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r); ctx.clip();
    d.speckles.forEach((sp, i) => {
      ctx.fillStyle = i % 2 ? `rgba(255,255,255,${sp.a.toFixed(3)})` : `rgba(43,54,62,${(sp.a * 0.8).toFixed(3)})`;
      ctx.beginPath(); ctx.ellipse(sp.x * w, sp.y * h, sp.r, sp.r * 0.75, i, 0, TAU); ctx.fill();
    });
    ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-w / 2 + 6, -h / 2 + 5); ctx.lineTo(w / 2 - 8, -h / 2 + 5); ctx.stroke();
    ctx.fillStyle = 'rgba(40,50,58,.16)';
    ctx.fillRect(-w / 2, h * 0.3, w, h * 0.2);
    ctx.restore();
    ctx.restore();
  }

  function drawIceBlock(d, w, h, r) {
    ctx.save();
    const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
    g.addColorStop(0, '#e2fbff'); g.addColorStop(0.45, '#9ce7fa'); g.addColorStop(1, '#58c1e8');
    ctx.globalAlpha = 0.93;
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
    ctx.fillStyle = g; ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#2c82ac'; ctx.lineWidth = Math.max(2.1, Math.min(w, h) * 0.08); ctx.stroke();
    ctx.save();
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r); ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,.32)';
    ctx.beginPath(); ctx.moveTo(-w * 0.42, -h / 2); ctx.lineTo(-w * 0.1, -h / 2); ctx.lineTo(-w * 0.42, h / 2); ctx.lineTo(-w * 0.8, h / 2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.2)';
    ctx.beginPath(); ctx.moveTo(w * 0.12, -h / 2); ctx.lineTo(w * 0.24, -h / 2); ctx.lineTo(-w * 0.08, h / 2); ctx.lineTo(-w * 0.2, h / 2); ctx.closePath(); ctx.fill();
    d.speckles.forEach((sp, i) => {
      if (i % 2) return;
      ctx.fillStyle = 'rgba(255,255,255,.45)';
      ctx.beginPath(); ctx.arc(sp.x * w, sp.y * h, sp.r * 0.8, 0, TAU); ctx.fill();
    });
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(-w / 2 + 5, -h / 2 + 5); ctx.lineTo(w / 2 - 6, -h / 2 + 5); ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  function drawTntBlock(d, w, h, r, time) {
    ctx.save();
    // fuse & spark
    ctx.strokeStyle = '#4c3522'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -h / 2);
    ctx.quadraticCurveTo(-1, -h / 2 - 8, 5, -h / 2 - 10);
    ctx.quadraticCurveTo(10, -h / 2 - 11, 9, -h / 2 - 17);
    ctx.stroke();
    const pulse = 0.82 + Math.sin(time * 16 + d.seed) * 0.18;
    ctx.save();
    ctx.translate(9, -h / 2 - 18);
    ctx.scale(pulse, pulse);
    const sg = ctx.createRadialGradient(0, 0, 1, 0, 0, 15);
    sg.addColorStop(0, 'rgba(255,250,190,.95)'); sg.addColorStop(0.45, 'rgba(255,178,48,.55)'); sg.addColorStop(1, 'rgba(255,120,30,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(0, 0, 15, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#ffb32e'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(6, 0); ctx.moveTo(0, -6); ctx.lineTo(0, 6); ctx.stroke();
    ctx.fillStyle = '#fff6b5'; ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, TAU); ctx.fill();
    ctx.restore();

    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    g.addColorStop(0, '#f46a4a'); g.addColorStop(0.5, '#d53d30'); g.addColorStop(1, '#a92420');
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = '#541a16'; ctx.lineWidth = Math.max(2.4, Math.min(w, h) * 0.085); ctx.stroke();
    ctx.save();
    roundRectPath(ctx, -w / 2, -h / 2, w, h, r); ctx.clip();
    ctx.fillStyle = 'rgba(255,214,86,.88)';
    ctx.fillRect(-w / 2, -h / 2 + 3, w, 4.5);
    ctx.fillRect(-w / 2, h / 2 - 7.5, w, 4.5);
    ctx.fillStyle = 'rgba(75,24,20,.34)';
    for (let x = -w / 2 - 6; x < w / 2 + 6; x += 11) {
      ctx.beginPath(); ctx.moveTo(x, h / 2); ctx.lineTo(x + 5, h / 2); ctx.lineTo(x + 11, h / 2 - 7); ctx.lineTo(x + 6, h / 2 - 7); ctx.closePath(); ctx.fill();
    }
    if (d.hp / d.maxHp < 0.55) {
      ctx.fillStyle = `rgba(255,208,80,${(0.16 + Math.sin(time * 10) * 0.1).toFixed(3)})`;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
    ctx.restore();
    ctx.save();
    ctx.font = `800 ${Math.round(Math.min(h * 0.52, w * 0.42, 21))}px "Lilita One", Impact, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.strokeStyle = '#541612'; ctx.lineWidth = 4.5;
    ctx.strokeText('TNT', 0, 1.8);
    ctx.fillStyle = '#fff1b4'; ctx.fillText('TNT', 0, 1.8);
    ctx.restore();
    ctx.restore();
  }

  function drawBlock(b, time) {
    const d = b.plugin.game;
    if (!d) return;
    const w = d.w, h = d.h;
    ctx.save();
    ctx.translate(b.position.x, b.position.y);
    ctx.rotate(b.angle);
    const r = Math.min(6.5, Math.min(w, h) * 0.25);
    if (d.material === 'wood') drawWoodBlock(d, w, h, r);
    else if (d.material === 'stone') drawStoneBlock(d, w, h, r);
    else if (d.material === 'ice') drawIceBlock(d, w, h, r);
    else drawTntBlock(d, w, h, r, time);
    if (d.material !== 'tnt') drawCracks(d, w, h);
    if (d.flash > 0) {
      roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
      ctx.fillStyle = `rgba(255,255,255,${(d.flash * 0.52).toFixed(3)})`;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPig(p, time) {
    const d = p.plugin.game;
    if (!d) return;
    const ratio = clamp(d.hp / d.maxHp, 0, 1);
    ctx.save();
    ctx.translate(p.position.x, p.position.y);
    ctx.rotate(clamp(p.angle * 0.16, -0.22, 0.22) + Math.sin(time * 2.6 + d.seed) * 0.022);
    ctx.scale(d.radius / 24, d.radius / 24);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // Ears behind the head
    for (const side of [-1, 1]) {
      ctx.fillStyle = side < 0 ? '#88cb3e' : '#7bc135';
      ctx.strokeStyle = '#426d1c'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(side * 15.5, -19, 8.5, 10.2, side * 0.35, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(64,104,25,.55)';
      ctx.beginPath(); ctx.ellipse(side * 15.5, -18.5, 4, 5.2, side * 0.35, 0, TAU); ctx.fill();
    }

    // Head
    const g = ctx.createRadialGradient(-7, -10, 3, 0, 0, 27);
    g.addColorStop(0, '#c8f37a'); g.addColorStop(0.46, '#8ed13f'); g.addColorStop(1, '#5c9a28');
    ctx.fillStyle = g; ctx.strokeStyle = '#3c6b19'; ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(0, 0, 24, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.34)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(-3, -2, 18.5, Math.PI * 1.04, Math.PI * 1.42); ctx.stroke();

    if (d.kind === 'king') {
      ctx.fillStyle = '#ffcf35'; ctx.strokeStyle = '#7c4710'; ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-14, -20); ctx.lineTo(-17, -31); ctx.lineTo(-7, -26); ctx.lineTo(0, -34);
      ctx.lineTo(7, -26); ctx.lineTo(17, -31); ctx.lineTo(14, -20); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#e9533c'; ctx.beginPath(); ctx.arc(0, -25, 2.5, 0, TAU); ctx.fill();
      ctx.fillStyle = '#59b8ef'; ctx.beginPath(); ctx.arc(-8.5, -23.5, 1.7, 0, TAU); ctx.fill(); ctx.beginPath(); ctx.arc(8.5, -23.5, 1.7, 0, TAU); ctx.fill();
    }

    // Snout
    ctx.fillStyle = '#bfeb70'; ctx.strokeStyle = '#47771b'; ctx.lineWidth = 2.8;
    ctx.beginPath(); ctx.ellipse(0, 7, 11.5, 9, 0, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#3c6418';
    ctx.beginPath(); ctx.ellipse(-4.4, 7, 2.3, 3.2, 0, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(4.4, 7, 2.3, 3.2, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.38)'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.ellipse(0, 5, 8.2, 5.4, 0, Math.PI * 1.08, Math.PI * 1.55); ctx.stroke();

    // Eyes
    for (const side of [-1, 1]) {
      ctx.fillStyle = '#fffdf1'; ctx.strokeStyle = '#3f6b1b'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.ellipse(side * 8.8, -5.8, 5.7, 6.2, 0, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#233a15';
      ctx.beginPath(); ctx.arc(side * 8.8 - 1.4, -5.1, 2.8, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(side * 8.8 - 2.2, -6.2, 1.05, 0, TAU); ctx.fill();
    }
    ctx.strokeStyle = '#335b15'; ctx.lineWidth = 3;
    if (ratio > 0.55) {
      ctx.beginPath();
      ctx.moveTo(-15, -13.5); ctx.lineTo(-4.8, -10.4);
      ctx.moveTo(15, -13.5); ctx.lineTo(4.8, -10.4);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-15, -10.2); ctx.lineTo(-4.8, -13.2);
      ctx.moveTo(15, -10.2); ctx.lineTo(4.8, -13.2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(87,62,130,.3)';
      ctx.beginPath(); ctx.ellipse(-16, 4, 4.6, 3.4, 0.4, 0, TAU); ctx.fill();
    }
    // Mouth & cheeks
    ctx.strokeStyle = '#3b6618'; ctx.lineWidth = 2.3;
    ctx.beginPath();
    if (ratio > 0.5) { ctx.moveTo(-4.5, 17.2); ctx.quadraticCurveTo(0, 20, 4.5, 17.2); }
    else { ctx.moveTo(-4.5, 19); ctx.quadraticCurveTo(0, 16.2, 4.5, 19); }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,122,122,.22)';
    ctx.beginPath(); ctx.ellipse(-15.5, 8, 4, 2.7, 0.1, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(15.5, 8, 4, 2.7, -0.1, 0, TAU); ctx.fill();

    if (d.flash > 0) {
      ctx.fillStyle = `rgba(255,255,255,${(d.flash * 0.5).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(0, 0, 24, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  function drawBirdShape(type, time) {
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (type === 'yellow') {
      // tail
      ctx.fillStyle = '#daa01b'; ctx.strokeStyle = '#70430f'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(-21, 10, 9, 3.8, 0.35, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(-22, 5, 9, 3.6, -0.1, 0, TAU); ctx.fill(); ctx.stroke();
      // head tuft (dark like Chuck)
      ctx.fillStyle = '#3b2b1c'; ctx.strokeStyle = '#21160d'; ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-8, -15); ctx.quadraticCurveTo(-12, -27, -2, -20);
      ctx.quadraticCurveTo(-2, -32, 5, -21);
      ctx.quadraticCurveTo(12, -26, 10, -17); ctx.closePath(); ctx.fill(); ctx.stroke();
      // body
      const g = ctx.createLinearGradient(-14, -22, 16, 22);
      g.addColorStop(0, '#ffec6e'); g.addColorStop(0.5, '#ffd12c'); g.addColorStop(1, '#efa617');
      ctx.fillStyle = g; ctx.strokeStyle = '#7f4d10'; ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(-20, 13); ctx.quadraticCurveTo(-24, 4, -13, -14);
      ctx.quadraticCurveTo(-5, -26, 5, -20); ctx.quadraticCurveTo(18, -14, 22, 4);
      ctx.quadraticCurveTo(24, 16, 11, 21); ctx.lineTo(-8, 21.5);
      ctx.quadraticCurveTo(-17, 21, -20, 13); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(255,247,204,.72)';
      ctx.beginPath(); ctx.ellipse(2, 12, 10.5, 7, -0.08, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(180,105,12,.25)';
      ctx.beginPath(); ctx.ellipse(-12, 8, 6.4, 9.5, -0.3, 0, TAU); ctx.fill();
      // eyes
      for (const [ex, ey, rx, ry, px] of [[2.2, -5.2, 5.3, 6.3, 3.8], [12.2, -4.4, 4.7, 5.7, 13.1]]) {
        ctx.fillStyle = '#fffdf2'; ctx.strokeStyle = '#69420e'; ctx.lineWidth = 1.7;
        ctx.beginPath(); ctx.ellipse(ex, ey, rx, ry, 0, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1d130a'; ctx.beginPath(); ctx.arc(px, ey + 0.7, 2.5, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px - 0.8, ey - 0.4, 0.95, 0, TAU); ctx.fill();
      }
      ctx.strokeStyle = '#3d2a10'; ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-4, -13.2); ctx.lineTo(6.2, -9.6);
      ctx.moveTo(18.5, -11.8); ctx.lineTo(11, -9.2);
      ctx.stroke();
      // beak
      ctx.fillStyle = '#f69a1c'; ctx.strokeStyle = '#6f370c'; ctx.lineWidth = 1.9;
      ctx.beginPath(); ctx.moveTo(13, -0.4); ctx.lineTo(29.5, 4.2); ctx.lineTo(13, 9.5); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,224,132,.6)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(15, 1.6); ctx.lineTo(24.5, 4.2); ctx.stroke();
    } else if (type === 'black') {
      // tail
      ctx.fillStyle = '#20242b'; ctx.strokeStyle = '#0c0e12'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(-24, 2, 9.5, 4, 0.1, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(-23, -5, 8.5, 3.5, -0.3, 0, TAU); ctx.fill(); ctx.stroke();
      // body
      const g = ctx.createRadialGradient(-7, -9, 3, 0, 0, 25);
      g.addColorStop(0, '#616a75'); g.addColorStop(0.46, '#343a43'); g.addColorStop(1, '#13161a');
      ctx.fillStyle = g; ctx.strokeStyle = '#080a0d'; ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.arc(0, 0, 21.5, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(128,139,151,.65)';
      ctx.beginPath(); ctx.ellipse(3, 11, 11.5, 7.4, 0, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(-1, -1, 17, Math.PI * 1.06, Math.PI * 1.4); ctx.stroke();
      // eyes
      for (const [ex, px] of [[4, 6.2], [13.8, 15]]) {
        ctx.fillStyle = '#fffdf4'; ctx.strokeStyle = '#0b0d10'; ctx.lineWidth = 1.7;
        ctx.beginPath(); ctx.ellipse(ex, -6.2, 5.3, 6, 0, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#111317'; ctx.beginPath(); ctx.arc(px, -5.4, 2.6, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px - 0.9, -6.4, 1, 0, TAU); ctx.fill();
      }
      ctx.strokeStyle = '#090b0d'; ctx.lineWidth = 3.3;
      ctx.beginPath();
      ctx.moveTo(-2, -14.4); ctx.lineTo(7.2, -10.3);
      ctx.moveTo(20.8, -13.8); ctx.lineTo(12.6, -10.3);
      ctx.stroke();
      // beak
      ctx.fillStyle = '#ffc531'; ctx.strokeStyle = '#6e3a0e'; ctx.lineWidth = 1.9;
      ctx.beginPath(); ctx.moveTo(12.5, -1.8); ctx.lineTo(29, 3.4); ctx.lineTo(12.5, 8.8); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ed8d1b';
      ctx.beginPath(); ctx.moveTo(13, 3.8); ctx.lineTo(25.4, 3.8); ctx.lineTo(13, 8.8); ctx.closePath(); ctx.fill();
      // fuse & spark
      ctx.strokeStyle = '#4c3b2a'; ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-1, -21.2); ctx.quadraticCurveTo(1, -29, 8, -29); ctx.quadraticCurveTo(14, -29, 12.5, -34);
      ctx.stroke();
      const pulse = 0.86 + Math.sin(time * 18) * 0.2;
      ctx.save(); ctx.translate(12.5, -35); ctx.scale(pulse, pulse);
      ctx.strokeStyle = '#ffc42f'; ctx.lineWidth = 2.3;
      ctx.beginPath(); ctx.moveTo(-4.5, 0); ctx.lineTo(4.5, 0); ctx.moveTo(0, -4.5); ctx.lineTo(0, 4.5); ctx.stroke();
      ctx.fillStyle = '#fff4a8'; ctx.beginPath(); ctx.arc(0, 0, 2.4, 0, TAU); ctx.fill();
      ctx.restore();
    } else {
      // tail feathers
      ctx.fillStyle = '#99211d'; ctx.strokeStyle = '#5b1513'; ctx.lineWidth = 2;
      for (const [ey, rot] of [[-6, -0.4], [1, 0.05], [7, 0.42]]) {
        ctx.beginPath(); ctx.ellipse(-24, ey, 9.5, 3.8, rot, 0, TAU); ctx.fill(); ctx.stroke();
      }
      // head tuft
      ctx.fillStyle = '#c92c26'; ctx.strokeStyle = '#681815'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-8, -19); ctx.quadraticCurveTo(-12, -30, -2, -23);
      ctx.quadraticCurveTo(-1, -35, 6, -22); ctx.closePath(); ctx.fill(); ctx.stroke();
      // body
      const g = ctx.createRadialGradient(-7, -9, 2, 0, 0, 25);
      g.addColorStop(0, '#ff7b5d'); g.addColorStop(0.45, '#e83a30'); g.addColorStop(1, '#b31e22');
      ctx.fillStyle = g; ctx.strokeStyle = '#6c1917'; ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.arc(0, 0, 21, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(250,235,188,.86)';
      ctx.beginPath(); ctx.ellipse(3.5, 10.5, 12.4, 8.4, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(122,22,22,.3)';
      ctx.beginPath(); ctx.ellipse(-13, 6.5, 6.8, 10.5, -0.18, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.26)'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(-2, -1, 17, Math.PI * 1.04, Math.PI * 1.42); ctx.stroke();
      // eyes
      for (const [ex, ey, rx, ry, px] of [[4.6, -6.6, 5.6, 6.1, 6.4], [13.7, -6.3, 5, 5.5, 15, ]]) {
        ctx.fillStyle = '#fffdf2'; ctx.strokeStyle = '#571512'; ctx.lineWidth = 1.7;
        ctx.beginPath(); ctx.ellipse(ex, ey, rx, ry, 0, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#1d0e0d'; ctx.beginPath(); ctx.arc(px, ey + 0.4, 2.5, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px - 0.8, ey - 0.7, 0.95, 0, TAU); ctx.fill();
      }
      ctx.strokeStyle = '#4a1211'; ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-2.2, -14); ctx.lineTo(7, -10.4);
      ctx.moveTo(20.4, -13.8); ctx.lineTo(12.6, -10.2);
      ctx.stroke();
      // beak
      ctx.fillStyle = '#ffc631'; ctx.strokeStyle = '#773b0e'; ctx.lineWidth = 1.9;
      ctx.beginPath(); ctx.moveTo(11, -3); ctx.lineTo(29.5, 2.1); ctx.lineTo(11.4, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ef8f1c';
      ctx.beginPath(); ctx.moveTo(12, 3); ctx.lineTo(25.4, 2.6); ctx.lineTo(11.4, 8); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,236,185,.65)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(14, -0.6); ctx.lineTo(23.5, 2); ctx.stroke();
    }
    ctx.restore();
  }

  function drawBirdAt(x, y, type, rot, time) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot || 0);
    drawBirdShape(type, time);
    ctx.restore();
  }

  function aimBirdRotation() {
    const pos = aimBirdPos();
    if (!game.drag) return Math.sin(game.time * 2.4 + 0.6) * 0.035;
    const dx = sling.anchorX - pos.x, dy = sling.anchorY - pos.y;
    return clamp(Math.atan2(dy, dx) * 0.55, -0.55, 0.55);
  }

  function drawWorldBodies(time) {
    for (const b of game.blocks) drawBlock(b, time);
    for (const p of game.pigs) drawPig(p, time);
    const cb = game.currentBird;
    if (!cb) return;
    if (!cb.launched && (game.state === 'aim' || game.state === 'clearing' || game.state === 'won' || game.state === 'lost')) {
      const pos = aimBirdPos();
      const pulse = 1 + Math.sin(time * 2.4) * 0.016;
      drawBirdAt(pos.x, pos.y + Math.sin(time * 2.4) * 1.6, cb.type, aimBirdRotation(), time);
    } else if (cb.body) {
      const b = cb.body;
      const sp = Math.hypot(b.velocity.x, b.velocity.y);
      let rot = clamp(Math.atan2(b.velocity.y, Math.max(5, Math.abs(b.velocity.x))) * 0.52, -0.62, 0.62);
      if (sp < 2) rot = clamp(b.angle * 0.16, -0.35, 0.35);
      drawBirdAt(b.position.x, b.position.y, cb.type, rot, time);
      if (cb.type === 'black' && game.state === 'flying' && !cb.specialUsed) {
        ctx.save();
        ctx.globalAlpha = 0.22 + Math.sin(time * 12) * 0.08;
        const g = ctx.createRadialGradient(b.position.x, b.position.y, 10, b.position.x, b.position.y, 52);
        g.addColorStop(0, 'rgba(255,120,50,.4)'); g.addColorStop(1, 'rgba(255,120,50,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(b.position.x, b.position.y, 52, 0, TAU); ctx.fill();
        ctx.restore();
      }
    }
  }

  // ── Effects drawing ────────────────────────────────────────────────────────
  function drawStarPath(x, y, outer, inner, points = 5, rot = -Math.PI / 2) {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const a = rot + i * Math.PI / points;
      const rr = i % 2 === 0 ? outer : inner;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
  }

  function drawEffects(time) {
    // Expanding shock rings
    for (const s of game.shockwaves) {
      const k = 1 - s.life / s.max;
      const rad = lerp(s.r, s.maxR, 1 - Math.pow(1 - k, 2.2));
      const alpha = clamp(s.life / s.max, 0, 1);
      ctx.save();
      ctx.strokeStyle = `rgba(255,236,172,${(alpha * 0.82).toFixed(3)})`;
      ctx.lineWidth = 2 + 11 * alpha;
      ctx.beginPath(); ctx.arc(s.x, s.y, rad, 0, TAU); ctx.stroke();
      ctx.strokeStyle = `rgba(255,142,54,${(alpha * 0.55).toFixed(3)})`;
      ctx.lineWidth = 1 + 5 * alpha;
      ctx.beginPath(); ctx.arc(s.x, s.y, rad * 0.82, 0, TAU); ctx.stroke();
      ctx.restore();
    }

    for (const p of game.particles) {
      const a = clamp(p.life / p.max, 0, 1);
      if (p.kind === 'puff') {
        const fade = Math.pow(a, 0.75) * 0.82;
        const g = ctx.createRadialGradient(p.x, p.y, Math.max(1, p.size * 0.12), p.x, p.y, p.size);
        g.addColorStop(0, `rgba(${p.color},${(fade * 0.78).toFixed(3)})`);
        g.addColorStop(0.58, `rgba(${p.color},${(fade * 0.32).toFixed(3)})`);
        g.addColorStop(1, `rgba(${p.color},0)`);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      } else if (p.kind === 'spark') {
        const fade = Math.min(1, a * 2.4);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fade;
        ctx.strokeStyle = p.color; ctx.lineWidth = p.size; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.024, p.y - p.vy * 0.024);
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'shard') {
        const fade = Math.min(1, a * 2.6);
        const w = p.size * (p.aspect || 1), h = p.size * 0.72;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y); ctx.rotate(p.rot || 0);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        if ((p.aspect || 1) > 1.05) {
          ctx.moveTo(-w * 0.5, h * 0.42); ctx.lineTo(w * 0.46, h * 0.5); ctx.lineTo(w * 0.2, -h * 0.5); ctx.lineTo(-w * 0.36, -h * 0.28);
          ctx.closePath();
        } else {
          ctx.rect(-w / 2, -h / 2, w, h);
        }
        ctx.fill();
        ctx.strokeStyle = 'rgba(42,25,14,.34)'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.24)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(-w * 0.26, -h * 0.2); ctx.lineTo(w * 0.22, -h * 0.26); ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'blob') {
        const fade = Math.min(1, a * 2.5);
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.3)';
        ctx.beginPath(); ctx.arc(p.x - p.size * 0.28, p.y - p.size * 0.3, p.size * 0.3, 0, TAU); ctx.fill();
        ctx.restore();
      } else if (p.kind === 'star') {
        const fade = Math.min(1, a * 2.6);
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y); ctx.rotate(p.rot || 0);
        drawStarPath(0, 0, p.size, p.size * 0.44, 5, -Math.PI / 2);
        ctx.fillStyle = p.color; ctx.fill();
        ctx.strokeStyle = 'rgba(126,76,18,.55)'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'feather') {
        const fade = Math.min(1, a * 2.4);
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y); ctx.rotate(p.rot || 0);
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.ellipse(0, 0, p.size * 0.85, p.size * 0.38, 0, 0, TAU); ctx.fill();
        ctx.strokeStyle = 'rgba(52,27,20,.35)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(-p.size * 0.8, 0); ctx.lineTo(p.size * 0.8, 0); ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'confetti') {
        const fade = Math.min(1, a * 4);
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y); ctx.rotate(p.rot || 0);
        const squash = 0.35 + Math.abs(Math.sin((p.life || 0) * 7 + (p.phase || 0))) * 0.65;
        ctx.scale(1, squash);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.36, p.size, p.size * (p.aspect || 1.4) * 0.5);
        ctx.restore();
      }
    }

    for (const f of game.floats) {
      const a = clamp(f.life / f.max * 1.7, 0, 1);
      const age = 1 - f.life / f.max;
      const pop = 0.72 + Math.min(1, age * 7) * 0.28;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(f.x, f.y);
      ctx.scale(pop, pop);
      ctx.font = `800 ${f.size}px "Baloo 2", "Arial Black", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(72,40,18,.92)';
      ctx.lineWidth = Math.max(4, f.size * 0.24);
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
  }

  // ── Compositing, loop & boot ────────────────────────────────────────────────
  function render() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawBackground();

    const sh = game.shake > 0.05 ? game.shake : 0;
    const shx = sh ? (Math.random() * 2 - 1) * sh : 0;
    const shy = sh ? (Math.random() * 2 - 1) * sh : 0;
    ctx.save();
    ctx.translate(cam.ox + shx, cam.oy + shy);
    ctx.scale(cam.scale, cam.scale);

    drawGroundDecor();
    drawWorldShadows();
    drawSlingBack();
    drawWorldBodies(game.time);
    drawTrajectory();
    drawSlingFront();
    drawEffects(game.time);
    ctx.restore();

    const vg = ctx.createRadialGradient(W * 0.5, H * 0.46, Math.min(W, H) * 0.42, W * 0.5, H * 0.5, Math.max(W, H) * 0.8);
    vg.addColorStop(0, 'rgba(24,58,38,0)');
    vg.addColorStop(1, 'rgba(14,34,25,.2)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }

  function loop(now) {
    requestAnimationFrame(loop);
    let dt = (now - game.lastTime) / 1000;
    game.lastTime = now;
    if (!Number.isFinite(dt) || dt < 0) dt = 0;
    dt = Math.min(dt, 0.05);
    game.cloudTime += dt;

    if (!game.paused) {
      game.time += dt;
      if (game.state !== 'idle') {
        stepPhysics(dt);
        updateState(dt);
        updateEffects(dt);
      }
      if (game.resultAnim) {
        const a = game.resultAnim;
        a.t += dt;
        const k = clamp(a.t / a.dur, 0, 1);
        const eased = 1 - Math.pow(1 - k, 3);
        UI.resultScore.textContent = fmt(a.to * eased);
        if (k >= 1) {
          UI.resultScore.textContent = fmt(a.to);
          game.resultAnim = null;
        }
      }
    }
    updatePowerBadge();
    render();
  }

  function initGame() {
    resizeCanvas();
    updateSoundUI();
    const params = new URLSearchParams(window.location.search);
    const q = parseInt(params.get('level'), 10) - 1;
    const start = Number.isInteger(q) && q >= 0 && q < LEVELS.length
      ? q
      : Math.min(save.lastLevel || 0, save.unlocked - 1);
    startLevel(start);
    game.lastTime = performance.now();
    window.requestAnimationFrame(loop);
  }

  // Small debug/test surface (also handy for level authors)
  window.__angryGame = {
    game, cam, sling, LEVELS, BIRDS, MATERIALS, save, UI,
    startLevel, launchBird, activateAbility, finishLevel, explode, processQueues, nextLevelOrFinish,
    aimBirdPos, getBandTarget, openLevelMap, closeLevelMap, openPause, resumeGame
  };

  initGame();
})();
