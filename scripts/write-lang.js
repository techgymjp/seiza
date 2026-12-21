// 言語データ (JSON) から js/lang/<言語>.js を書き出す。
// 使い方: node scripts/write-lang.js <言語コード> <data.json>
//   data.json = { name, str, dir16, dir8, planets, presets, con }
// Google Play へのリンクの文言 (store*) は Web 版だけなので web-only の目印で囲む
const fs = require('fs');
const path = require('path');
const [code, file] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const q = (v) => JSON.stringify(v);
const lines = [];
lines.push(`// ${d.name} (${code})`);
lines.push(`(window.I18N_LANGS = window.I18N_LANGS || {})[${q(code)}] = {`);
lines.push(`  name: ${q(d.name)},`);
lines.push('  str: {');
const web = ['storeGet', 'storeName', 'storeTm'];
for (const [k, v] of Object.entries(d.str)) {
  if (web.includes(k)) continue;
  lines.push(`    ${k}: ${q(v)},`);
}
if (web.some((k) => d.str[k])) {
  lines.push('    // web-only:start');
  for (const k of web) if (d.str[k]) lines.push(`    ${k}: ${q(d.str[k])},`);
  lines.push('    // web-only:end');
}
lines.push('  },');
for (const k of ['dir16', 'dir8', 'planets', 'presets']) lines.push(`  ${k}: ${q(d[k])},`);
// コンパスの文字盤 (北・東・南・西) を短くしたいときだけ
if (d.compass) lines.push(`  compass: ${q(d.compass)},`);
if (d.con) {
  lines.push('  con: {');
  for (const [id, c] of Object.entries(d.con)) lines.push(`    ${id}: ${q(c)},`);
  lines.push('  },');
}
lines.push('};');
fs.writeFileSync(path.join(__dirname, '..', 'js', 'lang', `${code}.js`), lines.join('\n') + '\n');
console.log(`js/lang/${code}.js`);
