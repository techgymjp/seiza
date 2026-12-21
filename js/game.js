// 星座みつけ - メインロジック
(function () {
  'use strict';
  const A = window.Astro;
  const T = window.I18N;
  const tr = T.t;
  // Android アプリ(Capacitor)で動いているか。Web 版では Capacitor がないので何もしない
  const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const plugin = (name) => (NATIVE && window.Capacitor.Plugins ? window.Capacitor.Plugins[name] : null);
  const Ads = window.Ads || { available: false, canReward: false, hasBanner: false, showing: false, initDone: Promise.resolve(), showInterstitial: async () => {}, showRewarded: async () => 'unavailable', setBanner() {}, showPrivacyOptions: async () => {} };
  const REDO_MAX = 5;      // 広告を見てお題をやり直せる回数 (1 ゲーム)
  const REDO_WAIT = 6;     // やり直しの案内を出しておく秒数 (過ぎたら答えを見る)
  const D2R = A.D2R;

  // ---------------------------------------------------------------
  // 設定
  // ---------------------------------------------------------------
  const DIFFICULTY = {
    easy: { label: 'かんたん', magLimit: 4.0, showShape: true, showLines: true },
    normal: { label: 'ふつう', magLimit: 5.0, showShape: true, showLines: true },
    hard: { label: 'むずかしい', magLimit: 6.0, showShape: false, showLines: false },
  };
  const MAX_ROUNDS = 5;
  const DEFAULT_LOCATION = { lat: 35.681, lon: 139.767 };
  const PRESETS = [
    { label: '札幌', lat: 43.062, lon: 141.354 },
    { label: '東京', lat: 35.681, lon: 139.767 },
    { label: '大阪', lat: 34.702, lon: 135.496 },
    { label: '福岡', lat: 33.59, lon: 130.401 },
    { label: '那覇', lat: 26.212, lon: 127.681 },
    { label: 'シンガポール', lat: 1.352, lon: 103.82 },
    { label: 'シドニー', lat: -33.869, lon: 151.209 },
    { label: 'ロンドン', lat: 51.507, lon: -0.128 },
    { label: 'ニューヨーク', lat: 40.713, lon: -74.006 },
  ];
  const STORAGE_KEY = 'seiza-mitsuke-v1';
  // シェアするときのURL (ゲームを紹介する記事)
  const SHARE_URL = 'https://techgym.jp/column/claude-code-game-seiza/';

  // ---------------------------------------------------------------
  // 恒星カタログと星座の対応づけ
  // ---------------------------------------------------------------
  const raw = window.STAR_DATA;
  const catRa = [], catDec = [], catMag = [], catBv = [];
  for (let i = 0; i < raw.length; i += 4) {
    catRa.push(raw[i]); catDec.push(raw[i + 1]); catMag.push(raw[i + 2]); catBv.push(raw[i + 3]);
  }

  function angDist(ra1, dec1, ra2, dec2) {
    const c = Math.sin(dec1 * D2R) * Math.sin(dec2 * D2R)
      + Math.cos(dec1 * D2R) * Math.cos(dec2 * D2R) * Math.cos((ra1 - ra2) * D2R);
    return Math.acos(Math.max(-1, Math.min(1, c))) / D2R;
  }

  const CONS = window.CONSTELLATIONS;
  const starOwner = new Map(); // カタログ index -> 星座 id
  CONS.forEach((con) => {
    con.catIdx = con.stars.map((s) => {
      const ra = s.ra * 15;
      let best = -1, bestD = 0.6;
      for (let i = 0; i < catRa.length; i++) {
        if (Math.abs(catDec[i] - s.dec) > bestD) continue;
        const dd = angDist(ra, s.dec, catRa[i], catDec[i]);
        if (dd < bestD) { bestD = dd; best = i; }
      }
      if (best < 0) {
        catRa.push(ra); catDec.push(s.dec); catMag.push(s.mag); catBv.push(0.6);
        best = catRa.length - 1;
      }
      starOwner.set(best, con.id);
      return best;
    });
  });

  // 星座絵の座標系 (中心からの角度・度、天の北極が上) での星の位置
  CONS.forEach((con) => {
    const vs = con.stars.map((st) => {
      const ra = st.ra * 15 * D2R, de = st.dec * D2R;
      return [Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de)];
    });
    let c = [0, 0, 0];
    vs.forEach((v) => { c[0] += v[0]; c[1] += v[1]; c[2] += v[2]; });
    const cl = Math.hypot(c[0], c[1], c[2]);
    c = c.map((x) => x / cl);
    let u = [-c[2] * c[0], -c[2] * c[1], 1 - c[2] * c[2]];
    const ul = Math.hypot(u[0], u[1], u[2]);
    u = u.map((x) => x / ul);
    const r = [c[1] * u[2] - c[2] * u[1], c[2] * u[0] - c[0] * u[2], c[0] * u[1] - c[1] * u[0]];
    const d3 = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    con.chartPts = vs.map((v) => {
      const k = 2 / (1 + d3(v, c));
      return [(k * d3(v, r)) / D2R, (-k * d3(v, u)) / D2R];
    });
    const fig = (window.CONSTELLATION_FIGURES || {})[con.id];
    con.figure = fig ? fig.map((d) => ({ path: new Path2D(d), closed: /z\s*$/i.test(d) })) : null;
    con.figureBox = fig ? pathBox(fig) : null;
  });

  // SVG パス文字列のおおよその範囲 (制御点を含む)
  function pathBox(list) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
    list.forEach((d) => {
      const re = /([MLQAZ])([^MLQAZ]*)/gi;
      let m;
      while ((m = re.exec(d))) {
        const nums = (m[2].match(/-?\d*\.?\d+(?:e-?\d+)?/gi) || []).map(Number);
        if (m[1].toUpperCase() === 'A') {
          for (let i = 0; i + 6 < nums.length; i += 7) add(nums[i + 5], nums[i + 6]);
        } else {
          for (let i = 0; i + 1 < nums.length; i += 2) add(nums[i], nums[i + 1]);
        }
      }
    });
    return [x0, y0, x1, y1];
  }

  // 最小二乗でアフィン変換 (src -> dst) を求める: [A, B, C, D, E, F] で X = Ax + By + C, Y = Dx + Ey + F
  function fitAffine(src, dst) {
    if (src.length < 3) return null;
    let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, n = src.length;
    let bx = [0, 0, 0], by = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const [x, y] = src[i], [X, Y] = dst[i];
      sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y;
      bx[0] += x * X; bx[1] += y * X; bx[2] += X;
      by[0] += x * Y; by[1] += y * Y; by[2] += Y;
    }
    const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
    const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
      - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const det = det3(M);
    if (Math.abs(det) < 1e-9) return null;
    const solve = (b) => [0, 1, 2].map((k) => {
      const m = M.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)));
      return det3(m) / det;
    });
    const [A, B, C] = solve(bx), [D, E, F] = solve(by);
    return [A, B, C, D, E, F];
  }

  // 星座絵を描く (dst: 各星の描画先座標, scale: キャンバスのピクセル倍率)
  function drawFigurePaths(c2, con, dst, alpha, scale, lineCss) {
    if (!con.figure || alpha <= 0) return;
    const src = [], dd = [];
    con.chartPts.forEach((p, k) => { if (dst[k]) { src.push(p); dd.push(dst[k]); } });
    const T = fitAffine(src, dd);
    if (!T) return;
    const [A, B, C, D, E, F] = T;
    const sc = Math.sqrt(Math.abs(A * E - B * D));
    if (!(sc > 0)) return;
    c2.save();
    c2.setTransform(scale * A, scale * D, scale * B, scale * E, scale * C, scale * F);
    c2.lineWidth = (lineCss || 1.5) / sc;
    c2.lineJoin = 'round';
    c2.lineCap = 'round';
    c2.globalAlpha = alpha;
    c2.strokeStyle = 'rgba(165, 205, 255, 0.85)';
    c2.fillStyle = 'rgba(140, 185, 255, 0.12)';
    con.figure.forEach((f) => { if (f.closed) c2.fill(f.path); c2.stroke(f.path); });
    c2.restore();
  }

  const N = catRa.length;
  const sinDec = new Float64Array(N), cosDec = new Float64Array(N);
  for (let i = 0; i < N; i++) { sinDec[i] = Math.sin(catDec[i] * D2R); cosDec[i] = Math.cos(catDec[i] * D2R); }
  const scrX = new Float32Array(N), scrY = new Float32Array(N), scrR = new Float32Array(N);
  const scrVis = new Uint8Array(N);
  const twinkle = new Float32Array(N);
  for (let i = 0; i < N; i++) twinkle[i] = Math.random() * Math.PI * 2;

  function bvColor(bv) {
    const stops = [
      [-0.3, [155, 180, 255]], [0.0, [200, 215, 255]], [0.4, [248, 247, 255]],
      [0.8, [255, 240, 205]], [1.2, [255, 210, 150]], [1.8, [255, 170, 110]],
    ];
    if (bv <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      if (bv <= stops[i][0]) {
        const [b0, c0] = stops[i - 1], [b1, c1] = stops[i];
        const t = (bv - b0) / (b1 - b0);
        return c0.map((c, k) => Math.round(c + (c1[k] - c) * t));
      }
    }
    return stops[stops.length - 1][1];
  }
  const starRGB = [];
  for (let i = 0; i < N; i++) starRGB.push(bvColor(catBv[i]).join(','));

  // 星の光のにじみ画像を色ごとに用意しておく
  const BV_BUCKETS = [-0.2, 0.1, 0.4, 0.7, 1.0, 1.4];
  const starBucket = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    let b = 0, bd = 9;
    BV_BUCKETS.forEach((v, k) => { const dd = Math.abs(v - catBv[i]); if (dd < bd) { bd = dd; b = k; } });
    starBucket[i] = b;
  }
  const glowSprites = BV_BUCKETS.map((bv) => {
    const size = 64;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d');
    const rgb = bvColor(bv).join(',');
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.08, `rgba(${rgb},0.95)`);
    grad.addColorStop(0.22, `rgba(${rgb},0.35)`);
    grad.addColorStop(0.5, `rgba(${rgb},0.08)`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return cv;
  });

  // ---------------------------------------------------------------
  // 状態
  // ---------------------------------------------------------------
  const state = {
    lat: DEFAULT_LOCATION.lat,
    lon: DEFAULT_LOCATION.lon,
    locKind: 'default', // default | current | custom | previous | preset:番号
    locStatus: { key: 'st_locating' },
    timeOffset: 0, // 実時刻からのずれ (ms)。0 なら現在時刻
    view: { az: 180, alt: 40, fov: 90 },
    deviceHeading: null, // スマホのコンパスの方角
    difficulty: 'normal',
    screen: 'title', // title | play | solved | result
    rounds: [],
    roundIndex: 0,
    round: null,
    totalScore: 0,
    history: [],
    muted: false,
    effects: [],
    solvedCons: [], // このゲームで見つけた星座 (うっすら線を残す)
    hintArrowUntil: 0,
    figureShownAt: {},
  };

  const saved = loadSave();
  state.difficulty = saved.difficulty || 'normal';
  state.muted = !!saved.muted;
  state.bgm = saved.bgm !== false; // BGM は最初はオン

  function loadSave() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch (e) { return {}; }
  }
  function writeSave(patch) {
    try {
      const cur = loadSave();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.assign(cur, patch)));
    } catch (e) { /* 保存できなくても遊べる */ }
  }

  const simNow = () => Date.now() + state.timeOffset;

  // ---------------------------------------------------------------
  // DOM
  // ---------------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const canvas = $('sky');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, DPR = 1;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
  }
  window.addEventListener('resize', resize);
  resize();

  // ---------------------------------------------------------------
  // 投影 (ステレオ投影, 視線方向を画面中央に)
  // ---------------------------------------------------------------
  const basis = { c: [0, 1, 0], u: [0, 0, 1], r: [1, 0, 0], S: 1, cx: 0, cy: 0 };

  function makeBasis(az, alt) {
    const a = alt * D2R, z = az * D2R;
    const c = [Math.cos(a) * Math.sin(z), Math.cos(a) * Math.cos(z), Math.sin(a)];
    const u = [-Math.sin(a) * Math.sin(z), -Math.sin(a) * Math.cos(z), Math.cos(a)];
    const r = [Math.cos(z), -Math.sin(z), 0];
    return { c, u, r };
  }

  function updateBasis() {
    const b = makeBasis(state.view.az, state.view.alt);
    basis.c = b.c; basis.u = b.u; basis.r = b.r;
    basis.S = (Math.max(W, H) / 2) / (2 * Math.tan((state.view.fov * D2R) / 4));
    basis.cx = W / 2; basis.cy = H / 2;
  }

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // v: ENU ベクトル -> 画面座標
  function project(v, out) {
    const d = dot(v, basis.c);
    if (d < -0.5) return false;
    const k = 2 / (1 + d);
    out[0] = basis.cx + k * dot(v, basis.r) * basis.S;
    out[1] = basis.cy - k * dot(v, basis.u) * basis.S;
    return true;
  }

  // 天体の情報
  let sky = { lst: 0, jd: 0, sun: null, moon: null, planets: [] };

  function computeSky() {
    const jd = A.julianDate(simNow());
    const lst = A.localSiderealDeg(jd, state.lon);
    const ss = A.solarSystem(jd);
    const mn = A.moon(jd);
    const sunV = A.equToEnu(ss.sun.ra, ss.sun.dec, lst, state.lat);
    const moonV = A.equToEnu(mn.ra, mn.dec, lst, state.lat);
    // 月の視差 (地平に近いほど低く見える)
    const par = Math.asin(1 / mn.distEarthRadii);
    const mAlt = Math.asin(moonV[2]) - par * Math.cos(Math.asin(moonV[2]));
    const mAz = Math.atan2(moonV[0], moonV[1]);
    const moonTopo = [Math.cos(mAlt) * Math.sin(mAz), Math.cos(mAlt) * Math.cos(mAz), Math.sin(mAlt)];
    sky = {
      jd, lst,
      sun: { v: sunV, alt: Math.asin(sunV[2]) / D2R },
      moon: { v: moonTopo, alt: mAlt / D2R, elong: mn.elong },
      planets: ss.planets.map((p) => {
        const v = A.equToEnu(p.ra, p.dec, lst, state.lat);
        return Object.assign({ v, alt: Math.asin(v[2]) / D2R }, p);
      }),
    };
  }

  function starEnu(i, lst) {
    const H = (lst - catRa[i]) * D2R;
    const p = state.lat * D2R;
    const sp = Math.sin(p), cp = Math.cos(p);
    const sH = Math.sin(H), cH = Math.cos(H);
    return [-cosDec[i] * sH, cp * sinDec[i] - sp * cosDec[i] * cH, sp * sinDec[i] + cp * cosDec[i] * cH];
  }

  function conCenterEnu(con, lst) {
    const s = [0, 0, 0];
    con.catIdx.forEach((i) => { const v = starEnu(i, lst); s[0] += v[0]; s[1] += v[1]; s[2] += v[2]; });
    const l = Math.hypot(s[0], s[1], s[2]);
    return [s[0] / l, s[1] / l, s[2] / l];
  }

  function conMinAlt(con, lst) {
    let m = 90;
    con.catIdx.forEach((i) => { m = Math.min(m, Math.asin(starEnu(i, lst)[2]) / D2R); });
    return m;
  }

  // 今の時刻・場所で見える星座
  function visibleConstellations() {
    const jd = A.julianDate(simNow());
    const lst = A.localSiderealDeg(jd, state.lon);
    return CONS.filter((c) => conMinAlt(c, lst) > 5);
  }

  // ---------------------------------------------------------------
  // 描画
  // ---------------------------------------------------------------
  const tmp = [0, 0];

  function starRadius(mag, limit) {
    const zoom = Math.pow(90 / state.view.fov, 0.35);
    return Math.max(0.7, Math.min(5, (0.8 + (limit - mag) * 0.65) * zoom));
  }

  function render(t) {
    updateBasis();
    computeSky();
    const diff = DIFFICULTY[state.difficulty];
    const limit = diff.magLimit;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    const col = { top: '#000003', bot: '#050b1e' }; // 空はいつも夜の黒
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, col.top); g.addColorStop(1, col.bot);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // 恒星
    const lst = sky.lst;
    const p = state.lat * D2R;
    const sp = Math.sin(p), cp = Math.cos(p);
    const c = basis.c, u = basis.u, r = basis.r, S = basis.S, cx = basis.cx, cy = basis.cy;
    const v = [0, 0, 0];
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < N; i++) {
      scrVis[i] = 0;
      if (catMag[i] > limit && !starOwner.has(i)) continue;
      const Hh = (lst - catRa[i]) * D2R;
      const sH = Math.sin(Hh), cH = Math.cos(Hh);
      v[0] = -cosDec[i] * sH;
      v[1] = cp * sinDec[i] - sp * cosDec[i] * cH;
      v[2] = sp * sinDec[i] + cp * cosDec[i] * cH;
      if (v[2] < -0.02) continue;
      const d = v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
      if (d < -0.5) continue;
      const k = 2 / (1 + d);
      const x = cx + k * (v[0] * r[0] + v[1] * r[1] + v[2] * r[2]) * S;
      const y = cy - k * (v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) * S;
      if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
      const mag = Math.min(catMag[i], limit);
      const rad = starRadius(mag, limit);
      scrX[i] = x; scrY[i] = y; scrR[i] = rad; scrVis[i] = 1;
      // またたき (明るい星ほどはっきり)
      let alpha = 0.82 + 0.18 * Math.sin(t / (300 + (i % 7) * 60) + twinkle[i]);
      // 地平線近くは減光
      if (v[2] < 0.08) alpha *= 0.4 + 0.6 * Math.max(0, v[2] / 0.08);
      // 光のにじみ (加算合成で光って見える)
      const sprite = glowSprites[starBucket[i]];
      const gs = rad * 9 + 4;
      ctx.globalAlpha = alpha * Math.min(1, 0.45 + rad * 0.2);
      ctx.drawImage(sprite, x - gs / 2, y - gs / 2, gs, gs);
      // 明るい星には光条
      if (rad > 2.6) {
        const len = rad * 6;
        ctx.globalAlpha = alpha * 0.35;
        ctx.fillStyle = `rgb(${starRGB[i]})`;
        ctx.fillRect(x - len, y - 0.5, len * 2, 1);
        ctx.fillRect(x - 0.5, y - len, 1, len * 2);
      }
      // 芯 (白く明るく)
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x, y, Math.max(0.6, rad * 0.55), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    drawFigures();
    drawSolvedConstellations();
    drawRoundLines(t);
    drawSolarSystem();
    drawGround();
    drawEffects(t);
    drawHintArrow(t);
  }

  function lineBetween(i, j) {
    ctx.beginPath();
    ctx.moveTo(scrX[i], scrY[i]);
    ctx.lineTo(scrX[j], scrY[j]);
    ctx.stroke();
  }

  function drawFigures() {
    const now = performance.now();
    state.solvedCons.forEach((con) => {
      const t0 = state.figureShownAt[con.id] || 0;
      const current = state.round && state.round.con === con;
      // 正解直後は星座線のあとにふわっと浮かび上がり、次の問題からはうっすら残す
      const k = Math.max(0, Math.min(1, (now - t0 - 900) / 1500));
      const alpha = current ? k : 0.35;
      const dst = con.catIdx.map((i) => (scrVis[i] ? [scrX[i], scrY[i]] : null));
      drawFigurePaths(ctx, con, dst, alpha, DPR, 1.6);
    });
  }

  function drawSolvedConstellations() {
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255, 214, 120, 0.35)';
    state.solvedCons.forEach((con) => {
      con.lines.forEach(([a, b]) => {
        const i = con.catIdx[a], j = con.catIdx[b];
        if (scrVis[i] && scrVis[j]) lineBetween(i, j);
      });
    });
  }

  function drawRoundLines(t) {
    const rd = state.round;
    if (!rd) return;
    ctx.lineCap = 'round';
    // なぞった線
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = 'rgba(120, 220, 255, 0.85)';
    ctx.shadowColor = 'rgba(120, 220, 255, 0.8)';
    ctx.shadowBlur = 8;
    rd.segments.forEach(([i, j]) => { if (scrVis[i] && scrVis[j]) lineBetween(i, j); });
    // 指からのびる線
    if (pointer.mode === 'trace' && pointer.lastStar >= 0 && scrVis[pointer.lastStar]) {
      ctx.strokeStyle = 'rgba(120, 220, 255, 0.45)';
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(scrX[pointer.lastStar], scrY[pointer.lastStar]);
      ctx.lineTo(pointer.x, pointer.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.shadowBlur = 0;
    // 見つけた星
    rd.found.forEach((i) => {
      if (!scrVis[i]) return;
      ctx.strokeStyle = 'rgba(140, 230, 255, 0.95)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(scrX[i], scrY[i], 9 + Math.sin(t / 250) * 1.5, 0, Math.PI * 2); ctx.stroke();
    });
    // 正解したら星座線をアニメーション表示
    if (rd.solvedAt) {
      const prog = Math.min(1, (performance.now() - rd.solvedAt) / 1200);
      const con = rd.con;
      ctx.strokeStyle = 'rgba(255, 214, 120, 0.95)';
      ctx.shadowColor = 'rgba(255, 200, 90, 0.9)';
      ctx.shadowBlur = 12;
      ctx.lineWidth = 2.6;
      const n = con.lines.length;
      con.lines.forEach(([a, b], k) => {
        const i = con.catIdx[a], j = con.catIdx[b];
        if (!scrVis[i] || !scrVis[j]) return;
        const local = Math.max(0, Math.min(1, prog * n - k * 0.6));
        if (local <= 0) return;
        ctx.beginPath();
        ctx.moveTo(scrX[i], scrY[i]);
        ctx.lineTo(scrX[i] + (scrX[j] - scrX[i]) * local, scrY[i] + (scrY[j] - scrY[i]) * local);
        ctx.stroke();
      });
      ctx.shadowBlur = 0;
      // 星の名前
      if (prog >= 1) {
        ctx.font = '11px sans-serif';
        ctx.fillStyle = 'rgba(255, 236, 190, 0.9)';
        ctx.textAlign = 'left';
        con.catIdx.forEach((i, k) => {
          if (scrVis[i] && con.stars[k].mag < 2.6) ctx.fillText(T.starName(con, k), scrX[i] + 8, scrY[i] - 6);
        });
      }
    }
  }

  function drawLabel(text, x, y, color) {
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillText(text, x + 1, y + 1);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function drawSolarSystem() {
    const pt = [0, 0];
    const degPx = (deg) => basis.S * deg * D2R;
    // 惑星
    sky.planets.forEach((pl) => {
      if (pl.alt < -0.5 || !project(pl.v, pt)) return;
      ctx.fillStyle = pl.color;
      ctx.shadowColor = pl.color; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(pt[0], pt[1], pl.size, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      drawLabel(T.planetName(pl.id), pt[0] + pl.size + 4, pt[1] + 4, '#ffd9a8');
    });
    // 太陽
    if (sky.sun.alt > -1 && project(sky.sun.v, pt)) {
      const rad = Math.max(12, degPx(0.27));
      const sg = ctx.createRadialGradient(pt[0], pt[1], rad * 0.3, pt[0], pt[1], rad * 3);
      sg.addColorStop(0, 'rgba(255,250,220,1)');
      sg.addColorStop(0.35, 'rgba(255,230,140,0.6)');
      sg.addColorStop(1, 'rgba(255,220,120,0)');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(pt[0], pt[1], rad * 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fffbe6';
      ctx.beginPath(); ctx.arc(pt[0], pt[1], rad, 0, Math.PI * 2); ctx.fill();
      drawLabel(tr('sun'), pt[0] + rad + 4, pt[1] + 4, '#fff2b0');
    }
    // 月 (満ち欠けつき)
    if (sky.moon.alt > -1 && project(sky.moon.v, pt)) {
      const rad = Math.max(10, degPx(0.26));
      // 太陽の方向 (画面上)
      const sv = sky.sun.v, mv = sky.moon.v;
      const toward = [mv[0] + sv[0] * 0.02, mv[1] + sv[1] * 0.02, mv[2] + sv[2] * 0.02];
      const l = Math.hypot(toward[0], toward[1], toward[2]);
      const p2 = [0, 0];
      let ang = 0;
      if (project([toward[0] / l, toward[1] / l, toward[2] / l], p2)) ang = Math.atan2(p2[1] - pt[1], p2[0] - pt[0]);
      const phase = (1 - Math.cos(sky.moon.elong * D2R)) / 2; // 輝面比
      ctx.save();
      ctx.translate(pt[0], pt[1]);
      ctx.rotate(ang);
      ctx.fillStyle = 'rgba(40,44,60,0.85)';
      ctx.beginPath(); ctx.arc(0, 0, rad, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f4f1dc';
      ctx.shadowColor = '#f4f1dc'; ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(0, 0, rad, -Math.PI / 2, Math.PI / 2, false); // 太陽側の半円
      const ex = rad * Math.abs(1 - 2 * phase);
      ctx.ellipse(0, 0, ex, rad, 0, Math.PI / 2, -Math.PI / 2, phase < 0.5);
      ctx.fill();
      ctx.restore();
      drawLabel(tr('moon'), pt[0] + rad + 4, pt[1] + 4, '#f4f1dc');
    }
  }

  function drawGround() {
    const alt0 = state.view.alt;
    const az0 = state.view.az;
    const p1 = [0, 0], p2 = [0, 0], p3 = [0, 0];
    project(A.altAzToEnu(0, az0), p2);
    project(A.altAzToEnu(0, az0 - 90), p1);
    project(A.altAzToEnu(0, az0 + 90), p3);
    ctx.save();
    const ground = ctx.createLinearGradient(0, p2[1], 0, Math.max(p2[1] + 1, H));
    ground.addColorStop(0, 'rgba(18, 32, 26, 0.97)');
    ground.addColorStop(1, 'rgba(6, 12, 10, 1)');
    ctx.fillStyle = ground;
    ctx.beginPath();
    // 3点を通る円を求める
    const ax = p1[0], ay = p1[1], bx = p2[0], by = p2[1], cxp = p3[0], cyp = p3[1];
    const dd = 2 * (ax * (by - cyp) + bx * (cyp - ay) + cxp * (ay - by));
    let ok = false;
    if (Math.abs(alt0) > 0.3 && Math.abs(dd) > 1e-6) {
      const ux = ((ax * ax + ay * ay) * (by - cyp) + (bx * bx + by * by) * (cyp - ay) + (cxp * cxp + cyp * cyp) * (ay - by)) / dd;
      const uy = ((ax * ax + ay * ay) * (cxp - bx) + (bx * bx + by * by) * (ax - cxp) + (cxp * cxp + cyp * cyp) * (bx - ax)) / dd;
      const R = Math.hypot(ax - ux, ay - uy);
      if (R < 60000) {
        ok = true;
        const centerInside = Math.hypot(basis.cx - ux, basis.cy - uy) < R;
        if (alt0 > 0 === centerInside) {
          // 画面中央 (空) が円の内側 -> 地面は円の外側
          ctx.rect(-10, -10, W + 20, H + 20);
          ctx.moveTo(ux + R, uy);
          ctx.arc(ux, uy, R, 0, Math.PI * 2, true);
          ctx.fill('evenodd');
        } else {
          ctx.arc(ux, uy, R, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    if (!ok) {
      // ほぼ直線
      let tx = p3[0] - p1[0], ty = p3[1] - p1[1];
      const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
      let nx = -ty, ny = tx;
      if (ny < 0) { nx = -nx; ny = -ny; }
      const F = 1e5;
      ctx.moveTo(p1[0] - tx * F, p1[1] - ty * F);
      ctx.lineTo(p3[0] + tx * F, p3[1] + ty * F);
      ctx.lineTo(p3[0] + tx * F + nx * F, p3[1] + ty * F + ny * F);
      ctx.lineTo(p1[0] - tx * F + nx * F, p1[1] - ty * F + ny * F);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 方角ラベル
    const labels = T.dir8Labels();
    ctx.textAlign = 'center';
    labels.forEach((lb, k) => {
      const v = A.altAzToEnu(0, k * 45);
      if (dot(v, basis.c) < 0.05) return;
      const pt = [0, 0];
      if (!project(v, pt)) return;
      if (pt[0] < -30 || pt[0] > W + 30 || pt[1] < -30 || pt[1] > H + 30) return;
      ctx.font = k % 2 === 0 ? 'bold 16px sans-serif' : '13px sans-serif';
      ctx.fillStyle = k === 0 ? '#ff8f8f' : 'rgba(220, 235, 255, 0.85)';
      ctx.fillText(lb, pt[0], pt[1] + 22);
      ctx.fillRect(pt[0] - 0.5, pt[1], 1, 8);
    });
  }

  function drawEffects(t) {
    const now = performance.now();
    state.effects = state.effects.filter((e) => now - e.t < e.dur);
    state.effects.forEach((e) => {
      const k = (now - e.t) / e.dur;
      if (k < 0 || !scrVis[e.idx]) return;
      const x = scrX[e.idx], y = scrY[e.idx];
      if (e.kind === 'miss') {
        ctx.strokeStyle = `rgba(255, 90, 90, ${1 - k})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(x, y, 8 + k * 14, 0, Math.PI * 2); ctx.stroke();
      } else if (e.kind === 'hit') {
        ctx.strokeStyle = `rgba(140, 240, 255, ${1 - k})`;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x, y, 8 + k * 26, 0, Math.PI * 2); ctx.stroke();
      } else if (e.kind === 'hint') {
        const a = 0.5 + 0.5 * Math.sin(k * Math.PI * 8);
        ctx.strokeStyle = `rgba(255, 230, 120, ${a})`;
        ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(x, y, 18 + 4 * a, 0, Math.PI * 2); ctx.stroke();
      }
    });
  }

  function drawHintArrow(t) {
    const rd = state.round;
    if (!rd || rd.solvedAt || performance.now() > state.hintArrowUntil) return;
    const v = conCenterEnu(rd.con, sky.lst);
    const pt = [0, 0];
    const vis = project(v, pt) && pt[0] > 40 && pt[0] < W - 40 && pt[1] > 90 && pt[1] < H - 90;
    if (vis) return;
    const ang = Math.atan2(-dot(v, basis.u), dot(v, basis.r));
    const R = Math.min(W, H) * 0.32;
    const x = W / 2 + Math.cos(ang) * R, y = H / 2 + Math.sin(ang) * R;
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang);
    ctx.globalAlpha = 0.6 + 0.4 * Math.sin(t / 150);
    ctx.fillStyle = '#ffe27a';
    ctx.beginPath(); ctx.moveTo(26, 0); ctx.lineTo(-10, -16); ctx.lineTo(-2, 0); ctx.lineTo(-10, 16); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // ---------------------------------------------------------------
  // 星座の形 (サムネイル)
  // ---------------------------------------------------------------
  // mode 'sky': 今の空での見え方 (天頂が上) / 'chart': 星図 (天の北極が上)
  function drawShape(cv, con, mode, opts) {
    opts = opts || {};
    const c2 = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    c2.clearRect(0, 0, w, h);
    let vecs, cvec, up;
    if (mode === 'sky') {
      vecs = con.catIdx.map((i) => starEnu(i, sky.lst || A.localSiderealDeg(A.julianDate(simNow()), state.lon)));
      up = [0, 0, 1];
    } else {
      vecs = con.catIdx.map((i) => [cosDec[i] * Math.cos(catRa[i] * D2R), cosDec[i] * Math.sin(catRa[i] * D2R), sinDec[i]]);
      up = [0, 0, 1];
    }
    cvec = [0, 0, 0];
    vecs.forEach((v) => { cvec[0] += v[0]; cvec[1] += v[1]; cvec[2] += v[2]; });
    const l = Math.hypot(cvec[0], cvec[1], cvec[2]);
    cvec = cvec.map((x) => x / l);
    let uu = [up[0] - dot(up, cvec) * cvec[0], up[1] - dot(up, cvec) * cvec[1], up[2] - dot(up, cvec) * cvec[2]];
    const ul = Math.hypot(uu[0], uu[1], uu[2]) || 1;
    uu = uu.map((x) => x / ul);
    const rr = [cvec[1] * uu[2] - cvec[2] * uu[1], cvec[2] * uu[0] - cvec[0] * uu[2], cvec[0] * uu[1] - cvec[1] * uu[0]];
    const pts = vecs.map((v) => {
      const d = dot(v, cvec), k = 2 / (1 + d);
      return [k * dot(v, rr), -k * dot(v, uu)];
    });
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    if (opts.figure && con.figureBox) {
      const T = fitAffine(con.chartPts, pts);
      if (T) {
        const [bx0, by0, bx1, by1] = con.figureBox;
        [[bx0, by0], [bx1, by0], [bx0, by1], [bx1, by1]].forEach(([x, y]) => {
          xs.push(T[0] * x + T[1] * y + T[2]);
          ys.push(T[3] * x + T[4] * y + T[5]);
        });
      }
    }
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const pad = opts.pad || w * 0.14;
    const sc = Math.min((w - pad * 2) / Math.max(maxX - minX, 1e-6), (h - pad * 2) / Math.max(maxY - minY, 1e-6));
    const ox = w / 2 - ((minX + maxX) / 2) * sc, oy = h / 2 - ((minY + maxY) / 2) * sc;
    const P = pts.map((p) => [ox + p[0] * sc, oy + p[1] * sc]);
    if (opts.figure) drawFigurePaths(c2, con, P, opts.figureAlpha || 0.9, 1, Math.max(1, w / 110));
    if (opts.lines !== false) {
      c2.strokeStyle = opts.lineColor || 'rgba(140, 210, 255, 0.75)';
      c2.lineWidth = Math.max(1, w / 70);
      c2.lineCap = 'round';
      con.lines.forEach(([a, b]) => {
        c2.beginPath(); c2.moveTo(P[a][0], P[a][1]); c2.lineTo(P[b][0], P[b][1]); c2.stroke();
      });
    }
    con.stars.forEach((s, k) => {
      const rad = Math.max(1.6, (w / 55) * (1 + (3.5 - Math.min(s.mag, 4.5)) * 0.3));
      c2.fillStyle = opts.starColor || '#fff';
      c2.beginPath(); c2.arc(P[k][0], P[k][1], rad, 0, Math.PI * 2); c2.fill();
    });
  }

  // ---------------------------------------------------------------
  // 入力 (なぞる / ドラッグで見回す / ピンチで拡大)
  // ---------------------------------------------------------------
  const pointer = { mode: null, id: null, x: 0, y: 0, lastX: 0, lastY: 0, lastStar: -1, missed: new Set() };
  const activePointers = new Map();
  let pinchStart = null;

  function hitTest(x, y, strict) {
    const rd = state.round;
    let bestT = -1, bestTD = 26;
    let bestO = -1, bestOD = 1e9;
    for (let i = 0; i < N; i++) {
      if (!scrVis[i]) continue;
      const dx = scrX[i] - x, dy = scrY[i] - y;
      if (Math.abs(dx) > 30 || Math.abs(dy) > 30) continue;
      const dist = Math.hypot(dx, dy);
      if (rd && rd.targetSet.has(i)) {
        if (dist < bestTD) { bestTD = dist; bestT = i; }
      } else {
        // お題以外の星は、なぞる道すじがすぐ近くを通ったときだけミスにする
        const lim = strict ? 6 : 4 + scrR[i];
        if (dist < lim && dist < bestOD) { bestOD = dist; bestO = i; }
      }
    }
    if (bestT >= 0) return bestT;
    return bestO;
  }

  function touchStar(i) {
    const rd = state.round;
    if (!rd || rd.solvedAt || i < 0) return;
    if (i === pointer.lastStar) return;
    if (rd.targetSet.has(i)) {
      const isNew = !rd.found.has(i);
      if (isNew) {
        rd.found.add(i);
        state.effects.push({ idx: i, kind: 'hit', t: performance.now(), dur: 600 });
        sound.note(requiredFound(rd) || 1);
      }
      const prev = pointer.lastStar;
      if (prev >= 0 && prev !== i) {
        const key = prev < i ? prev + '-' + i : i + '-' + prev;
        if (!rd.segKeys.has(key)) { rd.segKeys.add(key); rd.segments.push([prev, i]); }
      }
      pointer.lastStar = i;
      updateTask();
      if (requiredFound(rd) === rd.required.size) solveRound();
    } else if (!pointer.missed.has(i)) {
      pointer.missed.add(i);
      rd.misses++;
      state.effects.push({ idx: i, kind: 'miss', t: performance.now(), dur: 500 });
      sound.miss();
      updateTask();
    }
  }

  function requiredFound(rd) {
    let n = 0;
    rd.required.forEach((i) => { if (rd.found.has(i)) n++; });
    return n;
  }

  function traceAlong(x0, y0, x1, y1) {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / 5));
    for (let s = 1; s <= steps; s++) {
      const x = x0 + ((x1 - x0) * s) / steps, y = y0 + ((y1 - y0) * s) / steps;
      const i = hitTest(x, y);
      if (i >= 0) touchStar(i);
    }
  }

  function degPerPx() {
    return state.view.fov / Math.max(W, H);
  }

  // 操作:
  //   ゲーム中のタッチ … 1本指でなぞる / 2本指で空を動かす・ピンチで拡大縮小
  //   マウス           … 星からドラッグでなぞる / 何もないところをドラッグで空を動かす / ホイールで拡大縮小
  //   ゲーム中以外     … 1本指・マウスのドラッグで空を動かす
  let pendingTimer = null;

  function startTrace(x, y) {
    pointer.mode = 'trace';
    const hit = hitTest(x, y);
    if (hit >= 0) touchStar(hit);
  }

  function flushPending() {
    if (pointer.mode !== 'pending') return;
    clearTimeout(pendingTimer);
    pendingTimer = null;
    startTrace(pointer.x, pointer.y);
  }

  function centroid() {
    const ps = [...activePointers.values()];
    const [a, b] = ps;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size >= 2) {
      // 2本指: なぞるのをやめて、空の移動・拡大縮小へ
      clearTimeout(pendingTimer);
      pendingTimer = null;
      const c = centroid();
      pinchStart = { d: Math.max(c.d, 1), fov: state.view.fov, x: c.x, y: c.y };
      pointer.mode = 'pinch';
      pointer.lastStar = -1;
      return;
    }
    pointer.id = e.pointerId;
    pointer.x = pointer.lastX = e.clientX;
    pointer.y = pointer.lastY = e.clientY;
    pointer.missed = new Set();
    pointer.lastStar = -1;
    const playing = state.screen === 'play' && state.round && !state.round.solvedAt;
    if (!playing) {
      pointer.mode = 'pan';
    } else if (e.pointerType === 'mouse') {
      // マウス: 星の上から始めたらなぞる、それ以外は空を動かす
      const hit = hitTest(e.clientX, e.clientY, true);
      if (hit >= 0) { pointer.mode = 'trace'; touchStar(hit); } else pointer.mode = 'pan';
    } else {
      // タッチ: 2本目の指が来るかを少しだけ待ってから、なぞり始める
      pointer.mode = 'pending';
      pendingTimer = setTimeout(flushPending, 90);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (activePointers.has(e.pointerId)) activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointer.mode === 'pinch') {
      if (activePointers.size < 2 || !pinchStart) return;
      const c = centroid();
      const k = degPerPx();
      state.view.az = A.norm360(state.view.az - (c.x - pinchStart.x) * k);
      state.view.alt = Math.max(-10, Math.min(85, state.view.alt + (c.y - pinchStart.y) * k));
      pinchStart.x = c.x; pinchStart.y = c.y;
      setFov(pinchStart.fov * (pinchStart.d / Math.max(c.d, 1)));
      return;
    }
    if (e.pointerId !== pointer.id) return;
    const x = e.clientX, y = e.clientY;
    if (pointer.mode === 'pending' && Math.hypot(x - pointer.lastX, y - pointer.lastY) > 6) flushPending();
    if (pointer.mode === 'trace') {
      traceAlong(pointer.x, pointer.y, x, y);
    } else if (pointer.mode === 'pan') {
      const k = degPerPx();
      state.view.az = A.norm360(state.view.az - (x - pointer.x) * k);
      state.view.alt = Math.max(-10, Math.min(85, state.view.alt + (y - pointer.y) * k));
    }
    if (pointer.mode !== 'pending') { pointer.x = x; pointer.y = y; }
  });

  function endPointer(e) {
    activePointers.delete(e.pointerId);
    if (pointer.mode === 'pending' && e.pointerId === pointer.id) flushPending(); // 星をタップ
    if (pointer.mode === 'pinch') {
      // 2本指の操作中に指を1本離しても、残りの指ではなぞらない
      if (activePointers.size === 0) { pointer.mode = null; pinchStart = null; }
      return;
    }
    if (e.pointerId === pointer.id || activePointers.size === 0) {
      pointer.mode = null; pointer.id = null; pointer.lastStar = -1;
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    setFov(state.view.fov * Math.exp(e.deltaY * 0.0012));
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    const step = 5;
    if (e.key === 'ArrowLeft') { state.view.az = A.norm360(state.view.az - step); }
    else if (e.key === 'ArrowRight') { state.view.az = A.norm360(state.view.az + step); }
    else if (e.key === 'ArrowUp') { state.view.alt = Math.min(85, state.view.alt + step); }
    else if (e.key === 'ArrowDown') { state.view.alt = Math.max(-10, state.view.alt - step); }
    else if (e.key === '+' || e.key === '=') setFov(state.view.fov / 1.15);
    else if (e.key === '-') setFov(state.view.fov * 1.15);
  });

  function setFov(f) {
    state.view.fov = Math.max(25, Math.min(150, f));
  }

  // ---------------------------------------------------------------
  // スマホのコンパス (スタートしたときの方角を表示の向きにする)
  // ---------------------------------------------------------------
  let iosHeadingOffset = null;

  function onOrientation(e, absolute) {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    let alpha = e.alpha;
    if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) {
      // iOS: alpha は相対値なので、コンパス方位との差でそろえる
      const off = A.norm360(360 - e.webkitCompassHeading - e.alpha);
      iosHeadingOffset = iosHeadingOffset == null ? off : iosHeadingOffset + angleDiff(off, iosHeadingOffset) * 0.1;
      alpha = e.alpha + iosHeadingOffset;
    } else if (!absolute && !e.absolute) {
      return; // 方位がわからない
    }
    const a = alpha * D2R, b = e.beta * D2R, g = e.gamma * D2R;
    const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
    // 端末の背面 (カメラ側) が向いている方向。ほぼ水平に持っているときは端末の上端の方向を使う
    const back = [-(cA * sG + cG * sA * sB), -(sA * sG - cA * cG * sB), -(cB * cG)];
    const top = [-cB * sA, cA * cB, sB];
    const dir = Math.abs(back[2]) < 0.94 ? back : top;
    state.deviceHeading = A.norm360(Math.atan2(dir[0], dir[1]) / D2R);
  }

  function angleDiff(a, b) {
    return ((a - b + 540) % 360) - 180;
  }

  function setupOrientation() {
    if ('ondeviceorientationabsolute' in window) {
      window.addEventListener('deviceorientationabsolute', (e) => onOrientation(e, true));
    } else {
      window.addEventListener('deviceorientation', (e) => onOrientation(e, false));
    }
  }

  async function requestOrientationPermission() {
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') return;
      }
    } catch (e) { /* 拒否されても手動で遊べる */ }
  }

  // スタート時にコンパスの方角を読み取り、その方角の空を表示する (追従はしない)
  async function applyStartHeading() {
    // コンパスがあるのはスマホ・タブレットだけなので、パソコンでは待たない
    if (!navigator.maxTouchPoints || typeof DeviceOrientationEvent === 'undefined') return;
    await requestOrientationPermission();
    const t0 = performance.now();
    while (state.deviceHeading == null && performance.now() - t0 < 700) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (state.deviceHeading != null) {
      state.view.az = state.deviceHeading;
      state.view.alt = 40;
    }
  }

  // ---------------------------------------------------------------
  // 位置情報
  // ---------------------------------------------------------------
  function requestLocation() {
    if (!navigator.geolocation) {
      state.locStatus = { key: 'st_noGeo' };
      refreshTitle();
      return;
    }
    state.locStatus = { key: 'st_locating' };
    refreshTitle();
    navigator.geolocation.getCurrentPosition((pos) => {
      setLocation(pos.coords.latitude, pos.coords.longitude, 'current');
      state.locStatus = { key: 'st_current' };
      refreshTitle();
    }, () => {
      state.locStatus = { key: 'st_failed' };
      refreshTitle();
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  }

  function setLocation(lat, lon, kind) {
    state.lat = Math.max(-89.9, Math.min(89.9, lat));
    state.lon = ((lon + 540) % 360) - 180;
    state.locKind = kind;
    writeSave({ loc: { lat: state.lat, lon: state.lon, kind } });
  }

  function locLabel() {
    const k = state.locKind || 'default';
    if (k.startsWith('preset:')) {
      const i = +k.slice(7);
      return PRESETS[i] ? T.presetLabel(i, PRESETS[i].label) : tr('loc_custom');
    }
    return tr('loc_' + k) || tr('loc_custom');
  }

  // ---------------------------------------------------------------
  // ゲーム進行
  // ---------------------------------------------------------------
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  function startGame() {
    computeSky();
    const vis = visibleConstellations();
    if (vis.length === 0) {
      $('titleMsg').textContent = tr('noVisibleStart');
      return;
    }
    state.rounds = shuffle(vis).slice(0, MAX_ROUNDS);
    state.roundIndex = 0;
    state.totalScore = 0;
    state.history = [];
    state.solvedCons = [];
    state.redoUsed = 0;
    showOverlay(null);
    state.screen = 'play';
    document.body.classList.add('playing');
    startRound();
  }

  function startRound() {
    const con = state.rounds[state.roundIndex];
    state.round = {
      con,
      targetSet: new Set(con.catIdx), // さわってもミスにならない星
      // 正解に必要な星 = 星座の線でつながっている星 (すばる・みなみじゅうじ座のε星などは除く)
      required: new Set(con.lines.flat().map((k) => con.catIdx[k])),
      found: new Set(),
      segments: [],
      segKeys: new Set(),
      misses: 0,
      hints: 0,
      startTime: performance.now(),
      pausedMs: 0,      // ポーズや案内の表示で止まっていた時間
      pausedAt: 0,
      solvedAt: 0,
      gaveUp: false,
    };
    state.screen = 'play';
    state.hintArrowUntil = 0;
    // 「おおぐま座（北斗七星）」はかっこの前で改行する
    setTaskName(con);
    const diff = DIFFICULTY[state.difficulty];
    const thumb = $('thumb');
    thumb.hidden = !diff.showShape;
    // 星座イラストを背景に薄く重ねる
    if (diff.showShape) drawShape(thumb, con, 'sky', { lines: diff.showLines, figure: true, figureAlpha: 0.75, pad: 6 });
    updateTask();
  }

  function setTaskName(con) {
    const name = T.conName(con);
    // 「おおぐま座（北斗七星）」などはかっこの前で改行する
    $('taskName').textContent = name.replace('（', '\n（').replace(' (', '\n(');
    const main = name.replace(/[（(].*[）)]/, '').trim();
    // 漢字・かな・ハングルは 1 字が大きいので、字数の基準を分ける
    const wide = ['ja', 'zh-TW', 'ko'].includes(T.lang);
    $('taskName').classList.toggle('long', wide ? main.length > 5 : main.length > 9);
  }

  function elapsedSec() {
    const rd = state.round;
    if (!rd) return 0;
    const end = rd.solvedAt || rd.pausedAt || performance.now();
    return (end - rd.startTime - rd.pausedMs) / 1000;
  }

  function roundScore(rd) {
    if (rd.gaveUp) return 0;
    const t = elapsedSec();
    const base = 1000;
    const timePenalty = Math.min(500, Math.floor(t * 4));
    return Math.max(100, base - timePenalty - rd.misses * 30 - rd.hints * 150);
  }

  function solveRound(gaveUp) {
    const rd = state.round;
    rd.solvedAt = performance.now();
    rd.gaveUp = !!gaveUp;
    if (gaveUp) {
      // 答えを見せる: 見回して星座を画面中央に
      rd.con.catIdx.forEach((i) => rd.found.add(i));
    } else {
      sound.fanfare();
    }
    const score = roundScore(rd);
    state.totalScore += score;
    state.history.push({ con: rd.con, score, time: elapsedSec(), misses: rd.misses, hints: rd.hints, gaveUp: rd.gaveUp });
    state.solvedCons.push(rd.con);
    state.figureShownAt[rd.con.id] = performance.now();
    pointer.mode = null; pointer.lastStar = -1;
    if (!gaveUp) {
      const zukan = loadSave().zukan || {};
      zukan[rd.con.id] = (zukan[rd.con.id] || 0) + 1;
      writeSave({ zukan });
    }
    centerOn(rd.con);
    updateTask();
    setTimeout(() => showSolvedCard(score), gaveUp ? 900 : 1500);
  }

  function centerOn(con) {
    const lst = sky.lst;
    const v = conCenterEnu(con, lst);
    const aa = A.enuToAltAz(v);
    let radius = 0;
    con.catIdx.forEach((i) => {
      radius = Math.max(radius, Math.acos(Math.max(-1, Math.min(1, dot(starEnu(i, lst), v)))) / D2R);
    });
    // 正解カードとお題の枠のあいだの空いている場所に、星座全体が入るようにする
    const sheetH = Math.min(H * (H <= 640 ? 0.56 : 0.52), 420);
    const hudBottom = ($('task').getBoundingClientRect().bottom || 100) + 8;
    const freeTop = hudBottom, freeBottom = Math.max(hudBottom + 80, H - sheetH - 8);
    const freeH = freeBottom - freeTop;
    const maxDim = Math.max(W, H);
    const fitFov = Math.max(25, Math.min(120, (2 * radius * maxDim) / (0.85 * Math.min(freeH, W))));
    const shiftPx = H / 2 - (freeTop + freeBottom) / 2;
    const shift = shiftPx * (fitFov / maxDim);
    animateView(aa.az, Math.max(-10, Math.min(80, aa.alt - shift)), fitFov);
  }

  let viewAnim = null;
  function animateView(az, alt, fov) {
    viewAnim = {
      fromAz: state.view.az, fromAlt: state.view.alt, toAz: az, toAlt: alt,
      fromFov: state.view.fov, toFov: fov || state.view.fov, t0: performance.now(), dur: 700,
    };
  }
  function updateViewAnim() {
    if (!viewAnim) return;
    const k = Math.min(1, (performance.now() - viewAnim.t0) / viewAnim.dur);
    const e = 1 - Math.pow(1 - k, 3);
    state.view.az = A.norm360(viewAnim.fromAz + angleDiff(viewAnim.toAz, viewAnim.fromAz) * e);
    state.view.alt = viewAnim.fromAlt + (viewAnim.toAlt - viewAnim.fromAlt) * e;
    state.view.fov = viewAnim.fromFov + (viewAnim.toFov - viewAnim.fromFov) * e;
    if (k >= 1) viewAnim = null;
  }

  function positionText(con) {
    const v = conCenterEnu(con, sky.lst);
    const aa = A.enuToAltAz(v);
    return tr('position', { dir: T.dir16(aa.az), alt: Math.round(aa.alt) });
  }

  function showSolvedCard(score) {
    const rd = state.round;
    const con = rd.con;
    state.screen = 'solved';
    $('solvedTitle').textContent = rd.gaveUp ? tr('answer') : tr('found');
    $('solvedName').textContent = T.conName(con);
    $('solvedMeta').textContent = tr('solvedMeta', { season: T.season(con.season), pos: positionText(con) });
    $('solvedDesc').textContent = T.conDesc(con);
    const bright = con.stars.map((st, k) => (st.mag < 2.6 ? T.starName(con, k) : null)).filter(Boolean);
    $('solvedStars').textContent = bright.length ? tr('brightStars', { list: bright.join(tr('listSep')) }) : '';
    $('solvedScore').textContent = rd.gaveUp
      ? tr('zeroPoints')
      : tr('scoreDetail', { n: score, sec: Math.round(elapsedSec()), miss: rd.misses, hint: rd.hints });
    drawShape($('solvedShape'), con, 'sky', { lineColor: 'rgba(255, 214, 120, 0.9)', figure: true, pad: 10 });
    $('btnNext').textContent = state.roundIndex + 1 < state.rounds.length ? tr('nextCon') : tr('seeResult');
    showOverlay('solved');
  }

  function nextRound() {
    state.roundIndex++;
    if (state.roundIndex < state.rounds.length) {
      showOverlay(null);
      startRound();
    } else {
      showResult();
    }
  }

  function showResult() {
    state.screen = 'result';
    state.round = null;
    document.body.classList.remove('playing');
    const best = loadSave().best || 0;
    const isBest = state.totalScore > best;
    if (isBest) writeSave({ best: state.totalScore });
    $('resultScore').textContent = tr('points', { n: state.totalScore });
    $('resultBest').textContent = isBest ? tr('newBest') : tr('bestIs', { n: best });
    const list = $('resultList');
    list.innerHTML = '';
    state.history.forEach((h) => {
      const li = document.createElement('li');
      li.innerHTML = `<span>${T.conName(h.con)}</span><span>${h.gaveUp ? tr('gaveUp') : tr('points', { n: h.score })}</span>`;
      list.appendChild(li);
    });
    $('resultRedo').hidden = !state.redoUsed;
    $('resultRedo').textContent = state.redoUsed ? tr('redoUsed', { n: state.redoUsed }) : '';
    $('shareStatus').textContent = '';
    showOverlay('result');
  }

  // 結果のシェア: スマホは共有メニュー、使えなければ文章をコピー
  async function shareResult() {
    const found = state.history.filter((h) => !h.gaveUp).map((h) => T.conName(h.con));
    let text = tr('shareText', { n: state.totalScore, list: found.length ? found.join(tr('listSep')) : tr('shareNone') });
    if (state.redoUsed) text = text.replace('\n', tr('shareRedo', { n: state.redoUsed }) + '\n');
    const url = SHARE_URL;
    const status = $('shareStatus');
    status.textContent = '';
    const share = plugin('Share');
    if (share) {
      // アプリ: Android の共有メニュー
      try { await share.share({ title: tr('appTitle'), text, url, dialogTitle: tr('share') }); } catch (e) { /* キャンセル */ }
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({ title: tr('appTitle'), text, url });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return; // 自分でキャンセルした
      }
    }
    const all = text + '\n' + url;
    try {
      await navigator.clipboard.writeText(all);
      status.textContent = tr('copied');
    } catch (e) {
      // 古いブラウザ向け
      const ta = document.createElement('textarea');
      ta.value = all;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand && document.execCommand('copy');
      ta.remove();
      status.textContent = ok ? tr('copied') : tr('copyFail');
    }
  }

  function useHint() {
    const rd = state.round;
    if (!rd || rd.solvedAt) return;
    rd.hints++;
    // 星座が画面の真ん中に来るように空を動かす (必要なら全体が入るまで広げる)
    const lst = sky.lst;
    const cv = conCenterEnu(rd.con, lst);
    let radius = 0;
    rd.con.catIdx.forEach((i) => {
      const v = starEnu(i, lst);
      radius = Math.max(radius, Math.acos(Math.max(-1, Math.min(1, dot(v, cv)))) / D2R);
    });
    const needFov = Math.min(150, ((2 * radius) / 0.7) * (Math.max(W, H) / Math.min(W, H)));
    const aa = A.enuToAltAz(cv);
    // 大きい星座は全体が入るまで広げ、小さい星座は星がなぞりやすい大きさまで拡大する
    animateView(aa.az, Math.max(-10, Math.min(85, aa.alt)), Math.max(25, needFov));
    // まだ見つけていない星を1つ光らせる (いちばん明るい星から)
    const rest = [...rd.required].filter((i) => !rd.found.has(i)).sort((a, b) => catMag[a] - catMag[b]);
    if (rest.length) state.effects.push({ idx: rest[0], kind: 'hint', t: performance.now() + 900, dur: 3500 });
    updateTask();
  }

  function giveUp() {
    const rd = state.round;
    if (!rd || rd.solvedAt) return;
    solveRound(true);
  }

  function quitToTitle() {
    closePause(false);
    closeRedo();
    state.round = null;
    state.screen = 'title';
    document.body.classList.remove('playing');
    refreshTitle();
    showOverlay('title');
  }

  // ---------- 全画面広告 (アプリのみ) ----------
  // 「スタート」「もういちど」「タイトルへ」「ポーズからの再開」のたびに出す
  let adBusy = false;
  async function withInterstitial(next) {
    if (adBusy) return;
    if (Ads.available) {
      adBusy = true;
      await Ads.showInterstitial(3000);
      adBusy = false;
    }
    next();
  }

  // ゲームを始める: スタート音 → (アプリなら全画面広告) → コンパスの方角を読む → 開始
  async function beginGame() {
    sound.unlock();
    sound.start();
    if (Ads.available) await withInterstitial(() => {});
    await applyStartHeading();
    startGame();
  }

  // ---------- ポーズ ----------
  function pauseClock() {
    const rd = state.round;
    if (rd && !rd.solvedAt && !rd.pausedAt) rd.pausedAt = performance.now();
  }
  function resumeClock() {
    const rd = state.round;
    if (rd && rd.pausedAt) { rd.pausedMs += performance.now() - rd.pausedAt; rd.pausedAt = 0; }
  }
  function isPlaying() {
    return state.screen === 'play' || state.screen === 'solved';
  }
  function openPause() {
    if (!isPlaying() || !$('pause').hidden || !$('redo').hidden) return;
    pauseClock();
    pointer.mode = null;
    $('pause').hidden = false;
    updateBanner();
  }
  function closePause(resume) {
    if ($('pause').hidden) return;
    $('pause').hidden = true;
    if (resume) resumeClock();
    updateBanner();
  }

  // ---------- 広告を見てお題をやり直す (アプリのリワード広告) ----------
  // 🏳️ を押したとき、答えを見る前に「広告を見てやり直す」を出す。数秒で自動的に答えへ進む
  const redo = { active: false, busy: false, t: 0, timer: null };
  function askGiveUp() {
    const rd = state.round;
    if (!rd || rd.solvedAt) return;
    if (!Ads.canReward || state.redoUsed >= REDO_MAX) { giveUp(); return; }
    pauseClock();
    Object.assign(redo, { active: true, busy: false, t: REDO_WAIT });
    $('btnRedoWatch').disabled = false;
    $('btnRedoWatch').textContent = tr('redoWatch');
    $('redoNote').textContent = tr('redoNote', { n: REDO_MAX - state.redoUsed, max: REDO_MAX });
    $('btnRedoAnswer').textContent = tr('redoAnswer', { s: redo.t });
    $('redo').hidden = false;
    clearInterval(redo.timer);
    redo.timer = setInterval(() => {
      if (redo.busy) return;
      redo.t--;
      $('btnRedoAnswer').textContent = tr('redoAnswer', { s: Math.max(0, redo.t) });
      if (redo.t <= 0) { closeRedo(); resumeClock(); giveUp(); }
    }, 1000);
  }
  function closeRedo() {
    redo.active = false;
    clearInterval(redo.timer);
    redo.timer = null;
    $('redo').hidden = true;
  }
  async function watchRedo() {
    if (!redo.active || redo.busy) return;
    redo.busy = true;
    $('btnRedoWatch').disabled = true;
    $('btnRedoWatch').textContent = tr('redoLoading');
    const result = await Ads.showRewarded();
    if (!redo.active) return;
    if (result === 'unavailable') {
      $('redoNote').textContent = tr('redoFail');
      setTimeout(() => { if (redo.active) { closeRedo(); resumeClock(); giveUp(); } }, 2000);
      return;
    }
    closeRedo();
    if (result !== 'rewarded') { resumeClock(); giveUp(); return; }
    // このお題の成績を取り消して、同じお題を最初からやり直す (見ている方向はそのまま)
    state.redoUsed++;
    startRound();
  }

  // ---------------------------------------------------------------
  // HUD
  // ---------------------------------------------------------------
  function updateTask() {
    const rd = state.round;
    if (!rd) return;
    $('taskProgress').textContent = tr('progress', { a: requiredFound(rd), b: rd.required.size });
    $('roundLabel').textContent = tr('round', { a: state.roundIndex + 1, b: state.rounds.length });
    $('scoreLabel').textContent = tr('points', { n: state.totalScore });
    $('missLabel').textContent = rd.misses ? tr('miss', { n: rd.misses }) : '';
  }

  function fmtTime(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    if (T.lang !== 'ja') {
      try {
        return d.toLocaleString(T.lang, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
      } catch (e) { /* 書式が使えないときは数字だけ */ }
    }
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // 右上のコンパス: いま見ている方角 (画面中央の方角) を示す
  let lastCompassAz = null;
  function updateCompass() {
    const az = state.view.az;
    if (lastCompassAz !== null && Math.abs(angleDiff(az, lastCompassAz)) < 0.2) return;
    lastCompassAz = az;
    $('compassDial').setAttribute('transform', `rotate(${(-az).toFixed(1)} 50 50)`);
    // 文字は回さずに立てたままにする
    document.querySelectorAll('#compassDial text').forEach((el) => {
      el.setAttribute('transform', `rotate(${az.toFixed(1)} ${el.getAttribute('x')} ${el.getAttribute('y')})`);
    });
    $('compassLabel').textContent = `${T.dir16(az)} ${Math.round(az)}°`;
  }

  let lastHud = 0;
  function updateHud(now) {
    if (now - lastHud < 200) return;
    lastHud = now;
    const t = elapsedSec();
    $('timerLabel').textContent = state.round ? `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}` : '';
    const latAbs = Math.abs(state.lat).toFixed(1);
    const latS = T.lang === 'ja' ? `${state.lat >= 0 ? '北緯' : '南緯'}${latAbs}°` : `${latAbs}°${state.lat >= 0 ? 'N' : 'S'}`;
    const timeS = fmtTime(simNow()) + (state.timeOffset ? tr('setTimeMark') : '');
    $('infoLoc').textContent = T.lang === 'ja' ? `📍${locLabel()}（${latS}）` : `📍${locLabel()} (${latS})`;
    $('infoTime').textContent = `🕘${timeS}`;
    $('infoDir').textContent = `🧭${tr('viewDir', { dir: T.dir16(state.view.az), alt: Math.round(state.view.alt) })}`;
  }

  // ---------------------------------------------------------------
  // オーバーレイ・設定
  // ---------------------------------------------------------------
  function showOverlay(name) {
    ['title', 'howto', 'solved', 'result', 'settings', 'zukan'].forEach((n) => {
      $(n).hidden = n !== name;
    });
    state.overlay = name;
    updateBanner();
  }

  // バナー広告: タイトル・あそびかた・ポーズ・結果画面だけ (プレイ中は操作の邪魔になるので出さない)
  function updateBanner() {
    const paused = !$('pause').hidden;
    const want = paused || ['title', 'howto', 'result'].includes(state.overlay);
    Ads.setBanner(want);
    // バナーと画面下のボタンが重ならないよう、下をあける
    document.body.classList.toggle('banner-space', want && Ads.hasBanner);
  }

  function refreshTitle() {
    $('locStatus').textContent = tr(state.locStatus.key, { place: locLabel() });
    computeSky();
    const vis = visibleConstellations();
    const el = $('visibleList');
    el.innerHTML = '';
    if (vis.length === 0) {
      el.textContent = tr('noVisible');
    } else {
      vis.forEach((c) => {
        const s = document.createElement('span');
        s.className = 'chip';
        s.textContent = T.conName(c);
        el.appendChild(s);
      });
    }
    const objs = [];
    if (sky.moon.alt > 0) objs.push(tr('moon'));
    sky.planets.forEach((p) => { if (p.alt > 0) objs.push(T.planetName(p.id)); });
    $('visiblePlanets').textContent = objs.length ? tr('moonPlanets', { list: objs.join(tr('listSep')) }) : '';
    $('titleMsg').textContent = '';
    document.querySelectorAll('[data-diff]').forEach((b) => b.classList.toggle('active', b.dataset.diff === state.difficulty));
    $('bestLabel').textContent = loadSave().best ? tr('best', { n: loadSave().best }) : '';
  }

  function openSettings() {
    $('setLat').value = state.lat.toFixed(3);
    $('setLon').value = state.lon.toFixed(3);
    const d = new Date(simNow());
    const p = (n) => String(n).padStart(2, '0');
    $('setTime').value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    settingsReturn = state.screen;
    showOverlay('settings');
  }
  let settingsReturn = 'title';

  function closeSettings(apply) {
    if (apply) {
      const lat = parseFloat($('setLat').value), lon = parseFloat($('setLon').value);
      if (!isNaN(lat) && !isNaN(lon) && (Math.abs(lat - state.lat) > 1e-4 || Math.abs(lon - state.lon) > 1e-4)) {
        const pi = PRESETS.findIndex((pp) => Math.abs(pp.lat - lat) < 1e-3 && Math.abs(pp.lon - lon) < 1e-3);
        setLocation(lat, lon, pi >= 0 ? 'preset:' + pi : 'custom');
        state.locStatus = { key: 'st_place', place: true };
      }
      const tv = $('setTime').value;
      if (tv) {
        const ms = new Date(tv).getTime();
        if (!isNaN(ms) && Math.abs(ms - simNow()) > 60000) state.timeOffset = ms - Date.now();
      }
    }
    if (settingsReturn === 'title') { refreshTitle(); showOverlay('title'); }
    else if (settingsReturn === 'solved') showOverlay('solved');
    else if (settingsReturn === 'result') showOverlay('result');
    else showOverlay(null);
  }

  function openZukan() {
    const grid = $('zukanGrid');
    grid.innerHTML = '';
    const zukan = loadSave().zukan || {};
    const lst = A.localSiderealDeg(A.julianDate(simNow()), state.lon);
    let count = 0;
    CONS.forEach((con) => {
      const found = !!zukan[con.id];
      if (found) count++;
      // この緯度から見えるか (いちばん高く上ったときの高度)
      const maxAlt = Math.min(...con.stars.map((s) => 90 - Math.abs(state.lat - s.dec)));
      const card = document.createElement('div');
      card.className = 'zcard' + (found ? ' found' : '');
      const cv = document.createElement('canvas');
      cv.width = 240; cv.height = 180;
      drawShape(cv, con, 'chart', found ? { lineColor: 'rgba(255,214,120,0.85)', figure: true, pad: 8 } : { lines: false, starColor: 'rgba(255,255,255,0.35)' });
      const name = document.createElement('div');
      name.className = 'zname';
      name.textContent = found ? T.conName(con) : tr('unknown');
      const sub = document.createElement('div');
      sub.className = 'zsub';
      const nowAlt = conMinAlt(con, lst);
      const season = T.season(con.season);
      sub.textContent = maxAlt <= 0 ? tr('notVisibleHere') : nowAlt > 5 ? tr('visibleNow', { season }) : tr('seasonCon', { season });
      card.append(cv, name, sub);
      grid.appendChild(card);
    });
    $('zukanCount').textContent = `${count} / ${CONS.length}`;
    showOverlay('zukan');
  }

  // ---------------------------------------------------------------
  // 効果音 (Web Audio)
  // ---------------------------------------------------------------
  const sound = (() => {
    let ac = null;
    let out = null;
    function ensure() {
      if (state.muted) return null;
      if (!ac) {
        // BGM と同じ音声出力を使う (別々に鳴らすと足し合わさって割れやすい)
        const shared = window.BGM && window.BGM.audio();
        if (shared) { ac = shared.ac; out = shared.out; }
        else {
          try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
          out = ac.destination;
        }
      }
      if (ac.state !== 'running') { const p = ac.resume(); if (p && p.catch) p.catch(() => {}); }
      return ac;
    }
    function tone(freq, dur, type, vol, delay) {
      const a = ensure();
      if (!a) return;
      const t0 = a.currentTime + (delay || 0);
      const o = a.createOscillator(), g = a.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol || 0.15, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(out);
      o.start(t0); o.stop(t0 + dur + 0.05);
    }
    const scale = [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760, 2093, 2349, 2637, 3136];
    return {
      unlock: ensure,
      note: (n) => tone(scale[Math.min(n - 1, scale.length - 1)], 0.5, 'sine', 0.2),
      // スタート: キラキラと上がっていく音
      start: () => {
        [659, 784, 988, 1319, 1568, 1976].forEach((f, i) => tone(f, 0.9, 'sine', 0.13, i * 0.07));
        tone(2637, 1.2, 'sine', 0.05, 0.42);
      },
      miss: () => tone(240, 0.2, 'square', 0.05),
      fanfare: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.6, 'triangle', 0.15, i * 0.11)),
    };
  })();

  // ---------------------------------------------------------------
  // ボタン
  // ---------------------------------------------------------------
  function bind(id, fn) { $(id).addEventListener('click', fn); }

  bind('btnStart', beginGame);
  bind('btnHowto', () => showOverlay('howto'));
  bind('btnHowtoPlay', beginGame);
  bind('btnHowtoBack', () => withInterstitial(() => { refreshTitle(); showOverlay('title'); }));
  bind('btnResume', () => withInterstitial(() => closePause(true)));
  bind('btnPauseTitle', () => withInterstitial(quitToTitle));
  bind('btnRedoWatch', watchRedo);
  bind('btnRedoAnswer', () => { if (!redo.active || redo.busy) return; closeRedo(); resumeClock(); giveUp(); });
  document.querySelectorAll('[data-diff]').forEach((b) => b.addEventListener('click', () => {
    state.difficulty = b.dataset.diff;
    writeSave({ difficulty: state.difficulty });
    refreshTitle();
  }));
  bind('btnHint', useHint);
  bind('btnGiveUp', askGiveUp);
  bind('btnNext', nextRound);
  bind('btnAgain', beginGame);
  bind('btnToTitle', () => withInterstitial(quitToTitle));
  bind('btnShare', shareResult);
  bind('btnQuit', openPause);
  bind('btnZoomIn', () => setFov(state.view.fov / 1.25));
  bind('btnZoomOut', () => setFov(state.view.fov * 1.25));
  bind('btnSettings', openSettings);
  bind('btnTitleSettings', openSettings);
  bind('btnSettingsOk', () => closeSettings(true));
  bind('btnSettingsCancel', () => closeSettings(false));
  bind('btnGeo', () => {
    if (!navigator.geolocation) return;
    $('geoStatus').textContent = tr('geo_getting');
    navigator.geolocation.getCurrentPosition((pos) => {
      $('setLat').value = pos.coords.latitude.toFixed(3);
      $('setLon').value = pos.coords.longitude.toFixed(3);
      setLocation(pos.coords.latitude, pos.coords.longitude, 'current');
      state.locStatus = { key: 'st_current' };
      $('geoStatus').textContent = tr('geo_ok');
    }, () => { $('geoStatus').textContent = tr('geo_fail'); }, { timeout: 10000 });
  });
  bind('btnNow', () => {
    state.timeOffset = 0;
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    $('setTime').value = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  });
  bind('btnZukan', openZukan);
  bind('btnZukanClose', () => { refreshTitle(); showOverlay('title'); });
  bind('btnMute', () => {
    state.muted = !state.muted;
    writeSave({ muted: state.muted });
    $('btnMute').textContent = state.muted ? '🔇' : '🔊';
  });
  $('btnMute').textContent = state.muted ? '🔇' : '🔊';

  // BGM: ブラウザの自動再生制限があるため、タップ・クリックしたときに鳴らし始める。
  // スマホでは指が触れた瞬間 (pointerdown) は音を出せる操作とみなされないので、
  // 指を離したとき・クリック・キー入力のたびに再開を試みる。
  let audioUnlocked = false;
  function applyBgm() {
    $('btnBgm').classList.toggle('active', state.bgm);
    $('btnBgm').classList.toggle('off', !state.bgm);
    $('btnBgm').title = state.bgm ? tr('t_bgmOff') : tr('t_bgmOn');
    if (!window.BGM) return;
    if (state.bgm && audioUnlocked) window.BGM.start();
    else window.BGM.stop();
  }
  function onUserGesture() {
    audioUnlocked = true;
    sound.unlock();
    if (state.bgm && window.BGM) window.BGM.start();
  }
  ['pointerup', 'touchend', 'click', 'keydown'].forEach((type) => {
    window.addEventListener(type, onUserGesture, true);
  });
  bind('btnBgm', () => {
    audioUnlocked = true;
    state.bgm = !state.bgm;
    writeSave({ bgm: state.bgm });
    applyBgm();
  });
  applyBgm();

  const presetSel = $('setPreset');
  function buildPresets() {
    presetSel.querySelectorAll('option[value]:not([value=""])').forEach((o) => o.remove());
    PRESETS.forEach((pp, k) => {
      const o = document.createElement('option');
      o.value = k; o.textContent = T.presetLabel(k, pp.label);
      presetSel.appendChild(o);
    });
  }
  buildPresets();

  // 言語の切りかえ
  function applyLanguage() {
    T.applyStatic();
    buildPresets();
    applyBgm();
    refreshTitle();
    if (state.round) { setTaskName(state.round.con); updateTask(); }
    lastCompassAz = null;
  }
  $('langSel').addEventListener('change', (e) => {
    T.setLang(e.target.value);
    applyLanguage();
  });
  presetSel.addEventListener('change', () => {
    const pp = PRESETS[presetSel.value];
    if (!pp) return;
    $('setLat').value = pp.lat; $('setLon').value = pp.lon;
  });

  // ---------------------------------------------------------------
  // 起動
  // ---------------------------------------------------------------
  if (saved.loc) {
    state.lat = saved.loc.lat; state.lon = saved.loc.lon; state.locKind = saved.loc.kind || 'previous';
  }
  T.applyStatic();
  setupOrientation();
  requestLocation();
  computeSky();
  refreshTitle();
  showOverlay('title');

  function loop(t) {
    updateViewAnim();
    render(t);
    updateCompass();
    updateHud(t);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // ---------- アプリ (Android) ----------
  // 戻るボタン: プレイ中はポーズ (ポーズ中なら再開)、タイトル・結果画面ではアプリを終了
  if (plugin('App')) {
    plugin('App').addListener('backButton', () => {
      if (adBusy || Ads.showing) return;
      if (!$('redo').hidden) return;
      if (!$('pause').hidden) { withInterstitial(() => closePause(true)); return; }
      if (isPlaying()) { openPause(); return; }
      if (state.overlay === 'settings') { closeSettings(false); return; }
      if (state.overlay === 'zukan') { $('btnZukanClose').click(); return; }
      if (state.overlay === 'howto') { $('btnHowtoBack').click(); return; }
      plugin('App').exitApp();
    });
  }
  // 別のアプリに切り替えたらポーズする (音は bgm.js が止める)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.screen === 'play' && state.round && !state.round.solvedAt) openPause();
  });
  // タイトル画面の下に、バージョン・プライバシーポリシー・広告の設定 (EU など) を出す (アプリのみ)
  if (NATIVE) {
    $('legal').hidden = false;
    if (window.APP_VERSION && window.APP_VERSION !== 'dev') $('buildInfo').textContent = window.APP_VERSION + ' |';
    Ads.initDone.then(() => { if (Ads.privacyOptionsRequired) $('adPrivacy').hidden = false; });
    $('adPrivacyLink').addEventListener('click', (e) => { e.preventDefault(); Ads.showPrivacyOptions(); });
  }
  updateBanner();

  // テスト・デバッグ用 (アプリには入れない)
  // web-only:start
  window.__seiza = { state, CONS, drawShape, scrX, scrY, scrVis, setLocation, startGame, centerOn, visibleConstellations, refreshTitle };
  // web-only:end
})();
