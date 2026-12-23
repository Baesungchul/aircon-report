/* tools/test-blog-learn.js — 고친 글에서 말투·내용을 배우는 기능 (www/js/blog_learn.js) */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const rd = (f) => fs.readFileSync(path.join(__dirname, '..', 'www', 'js', f), 'utf8');
let bad = 0, ok = 0;
function chk(n, f) { try { f(); ok++; console.log('  ✅ ' + n); } catch (e) { bad++; console.log('  ❌ ' + n + ' — ' + e.message); } }
const must = (c, m) => { if (!c) throw new Error(m || '조건 불일치'); };
const store = {};
let pf = 'pf_1';
const ctx = { console: { log() {}, warn() {} }, localStorage: { getItem: (k) => k in store ? store[k] : null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  Profiles: { forCurrentWork: () => ({ id: pf }), key: (b, p) => p === 'pf_1' ? b : b + '__' + p } };
ctx.window = ctx; vm.createContext(ctx); vm.runInContext(rd('blog_learn.js'), ctx);
const B = ctx.BlogLearn;
const T = '추천 제목\n1. 제목 하나\n2. 제목 둘\n3. 제목 셋\n\n';
const it = (type, rule, drop) => ({ type, rule, before: '', after: '', drop: drop ? [drop] : [] });

console.log('\n[고친 글 학습]');
chk('추천 제목 정리·사진 표시·해시태그·띄어쓰기는 수정으로 보지 않는다', () => {
  const a = T + '## 분해\n\n에어컨을 세척했습니다. 확인했습니다.\n\n(사진: 🔴 작업 전 1)\n\n#평택에어컨 #청소';
  const b = '제목 둘\n\n분해\n에어컨을  세척했습니다.\n확인했습니다.\n#평택에어컨';
  must(B.diff(a, b).length === 0, JSON.stringify(B.diff(a, b)));
});
chk('짧게 고친 문장도 찾는다', () => {
  const d = B.diff(T + '세척했습니다. 문의 주세요.', '세척했어요. 문의 주세요.');
  must(d.length === 1 && d[0].a === '세척했습니다.' && d[0].b === '세척했어요.', JSON.stringify(d));
});
chk('개인정보가 든 규칙은 버린다', () => {
  const r = B.parse(JSON.stringify([it('fact', '101동 202호는 벽걸이입니다'), it('fact', '연락처는 010-1234-5678입니다'), it('fact', '고압 세척기를 씁니다')]), 'naver');
  must(r.length === 1);
});
chk('말투는 네이버 글에서만 배운다', () => must(B.parse(JSON.stringify([it('tone', 'x'), it('fact', 'y')]), 'insta').length === 1));
chk('이 작업에만 해당하는 사실은 규칙으로 저장하지 않는다', () => {
  B.apply([it('once', '벽걸이 2대입니다')], 'pf_1'); must(B.count('pf_1') === 0);
});
chk('말투는 업종 공통, 내용은 업종별', () => {
  B.apply([it('tone', '문장 끝을 「~했어요」로 씁니다'), it('fact', '약품을 쓰지 않습니다')], 'pf_1');
  must(B.blocks('naver').length === 2); must(B.blocks('daangn').length === 1);
  pf = 'pf_2'; must(B.blocks('naver').length === 1 && /내 말투/.test(B.blocks('naver')[0])); pf = 'pf_1';
});
chk('어긋나는 옛 규칙은 새 규칙으로 바뀌고 10개를 넘지 않는다', () => {
  B.apply([it('tone', '문장 끝을 「~합니다」로 씁니다', '문장 끝을 「~했어요」로 씁니다')], 'pf_1');
  must(B.list('tone').length === 1 && /합니다/.test(B.list('tone')[0].t));
  for (let i = 0; i < 15; i++) B.apply([it('fact', '규칙 ' + i)], 'pf_1');
  must(B.list('fact').length === 10);
});
chk('정한 말투는 「확인할 표현」에서 빠진다', () => {
  must(!B.allows('해요')); B.apply([it('tone', '「~했어요」로 씁니다')], 'pf_1'); must(B.allows('해요'));
});
chk('지침은 어긋나는 줄만 바뀌고 나머지는 글자 그대로다', () => {
  const g = '- 「합니다」체로 작성\n- 벽걸이 80,000원\n- 약품 세척을 강조\n- 연락처 010-1111-2222';
  const raw = [{ type: 'tone', rule: '해요체로 씁니다', conflicts: [{ g: 'G1', find: '- 「합니다」체로 작성', replace: '- 「해요」체로 작성' }, { g: 'G1', find: '지침에 없는 줄', replace: 'x' }, { g: 'G2', find: '합니다', replace: '해요' }] },
    { type: 'fact', rule: '약품을 쓰지 않습니다', conflicts: [{ g: 'G1', find: '약품 세척을 강조', replace: '' }] }];
  const r = B.parse(JSON.stringify(raw), 'naver', [{ ch: 'naver', text: g }, { ch: 'insta', text: '합니다' }]);
  must(r[0].conflicts.length === 1 && r[1].conflicts.length === 1, JSON.stringify(r));
  const o = B.patchGuide(g, r[0].conflicts.concat(r[1].conflicts));
  must(o === '- 「해요」체로 작성\n- 벽걸이 80,000원\n- 연락처 010-1111-2222', o);
  must(B.patchGuide('- 가\n- 나', [{ find: '나', replace: '- 다' }]) === '- 가\n- 다');
});
chk('「지침 유지」를 고른 줄은 다시 묻지 않는다', () => {
  const g = { ch: 'naver', pf: 'pf_1' }; B.keep(g, '- 「합니다」체로 작성');
  must(B.kept(g, '「합니다」체') && !B.kept(g, '벽걸이 80,000원') && !B.kept({ ch: 'insta', pf: 'pf_1' }, '「합니다」체'));
});
chk('여러 규칙을 나누어 저장해도 엉뚱한 규칙이 지워지지 않는다', () => {
  B.save('tone', ['A', 'B', 'C'].map(t => ({ t, at: 1 })), 'pf_1');
  B.apply([it('tone', 'X', 'A')], 'pf_1'); B.apply([it('tone', 'Y', 'B')], 'pf_1');
  must(B.list('tone').map(x => x.t).join() === 'C,X,Y', B.list('tone').map(x => x.t).join());
});
chk('대기 창은 뒤로가기로 지워지지 않는다', () => {
  const st = rd('state.js'); must(/_BACK_SKIP_IDS = \{\s*overlay:1/.test(st) && /busy\.classList\.contains\('show'\)/.test(st));
});
chk('끄면 배우지도 적용하지도 않는다', () => { store.ai_blog_learn_off = '1'; must(B.blocks('naver').length === 0 && B.offer({ chId: 'naver', base: 'a', text: 'b' }) === false); });
chk('세 가지 글 작성 경로가 모두 학습한 규칙을 쓴다', () => {
  const ai = rd('ai.js'); must((ai.match(/guideBlocks\(/g) || []).length === 4);
});
chk('여러 플랫폼에서 고친 글을 한 번에 넘긴다 — 고친 것이 없으면 묻지 않는다', () => {
  delete store.ai_blog_learn_off;
  must(B.offer({ parts: [{ chId: 'naver', base: '확인했습니다.', text: '확인했습니다.' }, { chId: 'insta', base: '세척했습니다.', text: '세척했습니다.' }] }) === false);
});
console.log((bad ? '❌ 실패 ' + bad : '✅ 통과') + ' / ' + ok + '건');
process.exit(bad ? 1 : 0);
