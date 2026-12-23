/* tools/test-multi-post.js — 여러 작업을 합친 글 (www/js/multi_post.js)
   ☠️ 지키는 것
     · 다른 작업 폴더를 읽기만 한다(쓰기·삭제 코드가 없다)
     · 사진이 다른 작업의 자리로 밀리지 않는다
     · 글과 함께 올라가는 mix 에 작업명·호수·전화번호가 없다 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'multi_post.js'), 'utf8');
let bad = 0, ok = 0;
async function chk(n, f) { try { await f(); ok++; console.log('  ✅ ' + n); } catch (e) { bad++; console.log('  ❌ ' + n + ' — ' + e.message); } }
const must = (c, m) => { if (!c) throw new Error(m || '조건 불일치'); };

const file = (txt) => ({ kind: 'file', getFile: async () => ({ text: async () => txt }) });
function dir(name, c) {
  return { kind: 'directory', name, c,
    async getDirectoryHandle(k) { if (!c[k]) throw new Error('NF'); return c[k]; },
    async getFileHandle(k) { if (!c[k]) throw new Error('NF'); return c[k]; },
    async *entries() { for (const k in c) yield [k, c[k]]; } };
}
function work(f, apt, n, start, extra) {
  const metas = (t) => Array.from({ length: n }, (_, i) => ({ fname: t + '_image0' + (i + 1) + '.jpg', pid: f + t + i }));
  const s = Object.assign({ workId: 'id' + f, apt, date: f.slice(0, 10), units: [{ name: '101동 202호', workNum: 1,
    beforeCount: n, afterCount: n, beforeMeta: metas('B'), afterMeta: metas('A'), specials: [],
    customer: { phone: '010-9999-8888', startTime: start } }] }, extra);
  return { sess: s, h: dir(f, { work01: dir('work01', {}), '_session.json': file(JSON.stringify(s)) }) };
}
const D = '2026-12-23';
const A = work(D + '_0900', '가', 5, '09:00'), B = work(D + '_1300', '나', 5, '13:00'),
      C = work(D + '_1500', '다', 5, '15:00'), X = work(D + '_1700', '라', 2, '17:00', { profileId: 'pf_x' }),
      Y = work('2026-12-22_1000', '마', 2, '10:00');
const root = dir('root', {}); [A, B, C, X, Y].forEach(w => { root.c[w.h.name] = w.h; });
const u0 = A.sess.units[0], wd = A.h.c.work01;
const ph = (m) => ({ id: m.pid, fileName: m.fname, _workDir: wd });
const ctx = { console: { log() {}, warn() {} }, photoFolderHandle: root, currentFolderName: D + '_0900', currentWorkId: 'id' + D + '_0900',
  currentWorkType: 'household', units: [{ name: u0.name, _workNum: 1, customer: u0.customer, before: u0.beforeMeta.map(ph), after: u0.afterMeta.map(ph), specials: [] }],
  document: { getElementById: (i) => ({ value: i === 'aptName' ? '가' : D }) }, loadWorkIndex: async () => ({ works: [] }),
  Profiles: { forCurrentWork: () => ({ id: 'pf_1' }), ownOf: (s) => ({ id: s.profileId || 'pf_1' }) } };
ctx.window = ctx; vm.createContext(ctx); vm.runInContext(src, ctx);
const M = ctx.MultiPost;
const mk = (k, n) => '(사진: ' + { before: '🔴 작업 전', after: '🟢 작업 후', special: '⚠️ 특이사항' }[k] + ' ' + n + ')';

(async () => {
  console.log('\n[여러 작업 글]');
  let works, items, mix;
  await chk('폴더를 읽기만 한다', () => must(!/createWritable|removeEntry|create:\s*true|units\s*=[^=]/.test(src.replace(/\/\*[\s\S]*?\*\//g, ''))));
  await chk('같은 날짜·같은 업종만, 열린 작업은 빼고 나온다', async () => {
    const r = await M.listWorks(D);
    must(r.rows.map(x => x.apt).join() === '나,다', r.rows.map(x => x.apt).join()); must(r.other === 1);
  });
  await chk('3건이면 작업마다 4장씩 12장', async () => {
    works = await M.loadWorks([{ folder: '' }, { folder: D + '_1500' }, { folder: D + '_1300' }]);
    must(works.map(w => w.apt).join() === '가,나,다', '시간 순서가 아닙니다');
    items = M.number(M.candidates(works).slice(0, M.MAX_PHOTOS));
    const c = [0, 0, 0]; items.forEach(x => c[x.w]++); must(c.join() === '4,4,4', c.join());
    must(items.filter(x => x.kind === 'before').map(x => x.n).join() === '1,2,3,4,5,6');
  });
  await chk('저장값에 작업명·호수·전화번호가 없고 중첩 배열이 없다', () => {
    mix = M.toMix(works, items); const j = JSON.stringify(mix);
    must(!/202호|9999|"가"|"나"/.test(j)); must(!/\[\[|\],\[/.test(j));
  });
  await chk('다시 열면 같은 사진을 같은 번호로 찾는다', async () => {
    must(await M.begin(mix) === 0);
    must(M.active().map(x => x.p.id + x.n).join() === items.map(x => x.p.id + x.n).join());
  });
  await chk('AI 가 표시를 빠뜨려도 번호를 지키고, 같은 작업 자리에 채운다', () => {
    const t = '첫 문단\n\n' + mk('before', 1) + '\n\n소제목나\n\n(사진: 작업 후 3)\n\n소제목다\n\n' + mk('after', 5) + '\n\n' + mk('before', 77) + '\n\n마지막';
    const o = M.fixMarkers(t, items, mk);
    items.forEach(x => must(o.split(mk(x.kind, x.n)).length === 2, mk(x.kind, x.n) + ' 가 한 번이 아닙니다'));
    must(!o.includes('77'));
    const sec = (x) => { const p = o.indexOf(mk(x.kind, x.n)); return p < o.indexOf('소제목나') ? 0 : p < o.indexOf('소제목다') ? 1 : 2; };
    items.forEach(x => must(sec(x) === x.w, mk(x.kind, x.n) + ' 가 다른 작업 자리에 있습니다'));
  });
  await chk('사진이 지워지면 빈 칸으로 남기고 PC 링크에서만 번호를 당긴다', async () => {
    const s = JSON.parse(JSON.stringify(B.sess)); s.units[0].beforeMeta.shift();
    root.c[D + '_1300'].c['_session.json'] = file(JSON.stringify(s));
    must(await M.begin(mix) === 1); must(M.active().length === 12);
    const o = M.alignText(mk('before', 2) + '|' + mk('before', 3) + '|' + mk('before', 4));
    must(o === mk('before', 2) + '||' + mk('before', 3), o);
  });
  await chk('구조 — 자동은 차례대로, 날짜가 다르면 하루 기록형을 빼고, 고르면 그대로', () => {
    const ai = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'ai.js'), 'utf8');
    const a = ai.indexOf('  var MIX_STRUCTS = ['), b = ai.indexOf('  function mixStructGuide(', a), st = {};
    const c = { localStorage: { getItem: k => st[k] || null, setItem: (k, v) => { st[k] = v; } } };
    vm.createContext(c); vm.runInContext(ai.slice(a, b) + ';this.f = mixStructOf;', c);
    const seq = (d, n) => Array.from({ length: n }, () => c.f('auto', d).id).join();
    must(seq(true, 4) === 'group,diff,day,group'); must(!seq(false, 6).includes('day'));
    const n = st.ai_blog_mix_struct_next; must(c.f('day', false).id === 'day' && st.ai_blog_mix_struct_next === n, '직접 골랐는데 차례가 넘어갔습니다');
  });
  await chk('닫으면 한 작업 글로 돌아간다', () => { M.end(); must(M.active() === null); });
  console.log((bad ? '❌ 실패 ' + bad : '✅ 통과') + ' / ' + ok + '건');
  process.exit(bad ? 1 : 0);
})();
