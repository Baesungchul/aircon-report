/* tools/test-quick-shoot.js — 「사진 찍기」 이름 규칙과, 사진이 다른 작업에 섞이지 않게 하는 확인 (www/js/quick_shoot.js) */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const rd = (f) => fs.readFileSync(path.join(__dirname, '..', 'www', f), 'utf8');
let bad = 0, ok = 0;
function chk(n, f) { try { f(); ok++; console.log('  ✅ ' + n); } catch (e) { bad++; console.log('  ❌ ' + n + ' — ' + e.message); } }
const must = (c, m) => { if (!c) throw new Error(m || '조건 불일치'); };
const src = rd('js/quick_shoot.js'), cam = rd('js/camera.js'), cal = rd('js/calendar.js'), css = rd('styles.css');
const ctx = { console, document: { addEventListener() {} } }; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(src, ctx);
const Q = ctx.QuickShoot;

console.log('\n[사진 찍기]');
chk('자동 이름을 만들고, 같은 이름이 있으면 번호를 붙인다', () => {
  must(Q.autoName('2026-12-04', []) === '12월 4일 작업');
  must(Q.autoName('2026-12-04', ['12월 4일 작업', '12월 4일 작업 2']) === '12월 4일 작업 3');
});
chk('자동 이름만 자동 이름으로 본다', () => {
  ['12월 4일 작업', '1월 31일 작업 2'].forEach(s => must(Q.isAuto(s), s));
  ['', '행복아파트', '12월 4일 작업 행복아파트', '행복 12월 4일 작업'].forEach(s => must(!Q.isAuto(s), s));
});
chk('고른 작업이 열렸는지 확인한 뒤에만 카메라를 연다', () => {
  const f = src.slice(src.indexOf('async function openThen'), src.indexOf('Q.start ='));
  must(/__calOpenItem[\s\S]*await waitSaved\(\)[\s\S]*if \(openedIs\(x\)\) shootCurrent/.test(f));
  must(f.indexOf('if (openedIs(x)) { shootCurrent()') < f.indexOf('await settle()') && f.indexOf('await settle()') < f.indexOf('__calOpenItem'), '저장 안 한 사진을 지키지 않습니다');
});
chk('이전 작업을 저장하는 동안에는 새 작업에 호수를 넣지 않는다', () => {
  const f = src.slice(src.indexOf('async function fresh'), src.indexOf('async function openThen'));
  must(f.lastIndexOf('await waitSaved()') > f.indexOf('await newWork(') && f.lastIndexOf('await waitSaved()') < f.indexOf('addUnit('));
});
chk('새 작업으로 넘어갈 때도 먼저 저장하고, 공유 작업은 그 작업으로 저장한다', () => {
  const f = src.slice(src.indexOf('async function fresh'), src.indexOf('async function openThen'));
  must(f.indexOf('await settle()') > 0 && f.indexOf('await settle()') < f.indexOf('await newWork('));
  must(/window\._borrowedShare = prevBorrowed/.test(rd('js/events.js')), '상대 작업 사진이 내 폴더로 저장됩니다');
});
chk('공유 작업에 올리지 못한 사진이 있으면 저장 완료로 처리하지 않는다', () => {
  const d = rd('js/dialogs.js'), a = d.indexOf('borrowed_upload_incomplete'), b = d.indexOf('_lastSaveSnapshot = quickSnapshot()', d.indexOf('saveBorrowedPhotos(units)'));
  must(a > 0 && a < b);
});
chk('이어 찍기 중 작업이 바뀌면 사진을 넣지 않는다', () => {
  must(/curUnit\(\) !== ctx\.unit/.test(cam) && /findU\(_m\.uid\) === _m\.unit/.test(cam));
});
chk('이어 찍기를 마치면 저장하고, 작업이 바뀐 경우에는 저장하지 않는다', () => {
  must(/if \(_shots && window\.QuickShoot\) QuickShoot\.saveShots\(_unit\)/.test(cam) && /ctx\.shots = 0;[^\n]*\n\s*close\(\)/.test(cam));
  must(/units\.indexOf\(u\) < 0\) return/.test(src));
});
chk('사진을 다 쓰지 못했으면 저장된 것으로 처리하지 않는다', () => {
  must(/if \(sessionFileSaved && !failed\) \{/.test(rd('js/dialogs.js')));
});
chk('아래 버튼 줄만큼 달력 바닥을 비운다', () => {
  const n = +(cal.match(/var _BOTTOM = (\d+);/) || [])[1];
  must(n && css.indexOf('.rd-body.cal-mode{overflow-y:auto;-webkit-overflow-scrolling:touch;padding:14px 14px ' + n + 'px') >= 0, 'calendar.js _BOTTOM 과 styles.css 가 다릅니다');
});
chk('달력에서 연 공용시설 작업의 유형·고객정보를 _session.json 에서 읽는다', () => {
  const d = rd('js/dialogs.js'), f = d.slice(d.indexOf('async function _restoreFromDataInner'));
  must(/_ss = _ss \|\| data\.session/.test(f) && /_fc = _fc \|\| _ss\.facilityCustomer/.test(f) && !/phone: data\.facilityCustomer/.test(f), '저장하면 고객정보가 지워집니다');
});
console.log(bad ? '\n❌ 실패 ' + bad + '건' : '\n✅ 통과 ' + ok + '건');
process.exit(bad ? 1 : 0);
