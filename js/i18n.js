// 言語の切りかえ (15 言語)
// 言語ごとの文言は js/lang/<言語>.js にあり、window.I18N_LANGS[<言語>] に入る。
// 選ぶ順番: URL の ?lang= → 前回選んだ言語 → 端末の言語 → 英語
(function () {
  'use strict';

  const STORAGE_KEY = 'seiza-mitsuke-v1';
  const L = window.I18N_LANGS || {};
  // タイトル画面の言語メニューに並べる順
  const ORDER = ['ja', 'en', 'es', 'pt', 'de', 'fr', 'it', 'ko', 'zh-TW', 'id', 'ru', 'vi', 'tr', 'th', 'ar'];
  const RTL = ['ar'];

  // 端末や URL の言語コードを、このゲームの言語コードにする (なければ null)
  function normalize(code) {
    const c = String(code || '').toLowerCase().replace('_', '-');
    if (!c) return null;
    if (c.startsWith('zh')) {
      // 繁体字 (台湾・香港・マカオ) だけ対応
      return /-(tw|hk|mo|hant)/.test(c) ? 'zh-TW' : null;
    }
    if (c === 'in' || c.startsWith('in-')) return 'id'; // 古いインドネシア語のコード
    const base = c.split('-')[0];
    return L[base] ? base : null;
  }

  function detect() {
    try {
      const q = new URLSearchParams(location.search).get('lang');
      if (normalize(q)) return normalize(q);
    } catch (e) { /* URL を読めなくても動く */ }
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (L[saved.lang]) return saved.lang;
    } catch (e) { /* 保存がなくても動く */ }
    const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en'];
    for (const l of langs) {
      const n = normalize(l);
      if (n) return n;
    }
    return 'en';
  }

  const cur = () => L[I.lang] || L.en;
  // 見つからない文言は英語 → 日本語の順に探す
  function lookup(key) {
    for (const d of [cur(), L.en, L.ja]) {
      if (d && d.str && d.str[key] != null) return d.str[key];
    }
    return null;
  }
  function conEntry(con) {
    if (I.lang === 'ja') return null; // 日本語は constellations.js のデータを使う
    return (cur().con && cur().con[con.id]) || (L.en.con && L.en.con[con.id]) || null;
  }

  const I = {
    lang: 'en',
    languages: ORDER.filter((c) => L[c]).map((c) => ({ code: c, name: L[c].name })),
    get rtl() { return RTL.includes(I.lang); },
    t(key, vars) {
      let s = lookup(key);
      if (s == null) return key;
      if (typeof s !== 'string') return s;
      if (vars) Object.keys(vars).forEach((k) => { s = s.split('{' + k + '}').join(vars[k]); });
      return s;
    },
    season(jaSeason) {
      const m = lookup('season');
      return (m && m[jaSeason]) || jaSeason;
    },
    conName(con) { const e = conEntry(con); return e ? e.name : con.name; },
    conDesc(con) { const e = conEntry(con); return e ? e.desc : con.desc; },
    starName(con, k) { const e = conEntry(con); return e && e.stars && e.stars[k] ? e.stars[k] : con.stars[k].name; },
    planetName(id) { return (cur().planets || L.en.planets)[id] || id; },
    dir16(az) { return (cur().dir16 || L.en.dir16)[Math.round((((az % 360) + 360) % 360) / 22.5) % 16]; },
    dir8Labels() { return cur().dir8 || L.en.dir8; },
    presetLabel(i, ja) { const p = cur().presets || L.en.presets; return (p && p[i]) || ja; },
    setLang(lang) {
      if (!L[lang]) return;
      I.lang = lang;
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
        saved.lang = lang;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      } catch (e) { /* 保存できなくても切りかえはできる */ }
    },
    // HTML の data-i18n などを書きかえる
    applyStatic() {
      document.documentElement.lang = I.lang;
      document.documentElement.dir = I.rtl ? 'rtl' : 'ltr';
      document.title = I.t('appTitle');
      document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = I.t(el.dataset.i18n); });
      document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = I.t(el.dataset.i18nHtml); });
      document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = I.t(el.dataset.i18nTitle); });
      document.querySelectorAll('[data-i18n-aria]').forEach((el) => { el.setAttribute('aria-label', I.t(el.dataset.i18nAria)); });
      const ul = document.getElementById('howtoList');
      if (ul) {
        // パソコン向けの操作説明は、アプリでは出さない
        const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
        const items = I.t('howto').slice();
        if (!native) items.splice(4, 0, I.t('howtoPc'));
        ul.innerHTML = items.map((h) => `<li>${h}</li>`).join('');
      }
      const pl = document.getElementById('privacyLink');
      if (pl) pl.href = I.t('privacyUrl');
      // 言語メニュー
      const sel = document.getElementById('langSel');
      if (sel) {
        if (!sel.options.length) {
          I.languages.forEach((l) => {
            const o = document.createElement('option');
            o.value = l.code; o.textContent = l.name;
            sel.appendChild(o);
          });
        }
        sel.value = I.lang;
      }
      // コンパスの文字
      const c = document.querySelectorAll('#compassDial text');
      const d = I.dir8Labels();
      const k = cur().compass || [d[0], d[2], d[4], d[6]];
      if (c.length === 4) k.forEach((t, i) => { c[i].textContent = t; });
    },
  };
  I.lang = detect();

  window.I18N = I;
})();
