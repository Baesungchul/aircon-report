/* tools/test-guide-history.js — 지침 수정 기록 (www/js/guide_history.js) */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const rd = (f) => fs.readFileSync(path.join(__dirname, '..', 'www', 'js', f), 'utf8');
let bad = 0, ok = 0;
function chk(n, f) { try { f(); ok++; console.log('  ✅ ' + n); } catch (e) { bad++; console.log('  ❌ ' + n + ' — ' + e.message); } }
const must = (c, m) => { if (!c) throw new Error(m || '조건 불일치'); };
const st = {};
const ctx = { console: { log() {}, warn() {} }, localStorage: { getItem: (k) => k in st ? st[k] : null, setItem: (k, v) => { st[k] = String(v); } } };
ctx.window = ctx; vm.createContext(ctx); vm.runInContext(rd('guide_history.js'), ctx);
const H = ctx.GuideHistory;
const vs = (k) => H.list(k).map(x => x.v);
console.log('\n[지침 수정 기록]');
chk('첫 수정 때 수정 전 지침도 남는다', () => { H.note('a', '원래', '새것', 'edit'); must(vs('a').join() === '원래,새것'); });
chk('저장한 적 없던 때는 기본 지침으로 남는다', () => { H.note('b', null, 'x'); must(H.list('b')[0].v === null); });
chk('바뀐 것이 없으면 남기지 않는다', () => { H.note('a', '새것', '새것'); must(H.list('a').length === 2); });
chk('되돌리기 전 지침도 남아 다시 고를 수 있다', () => { H.note('a', '새것', '원래', 'restore'); must(vs('a').join() === '원래,새것,원래'); });
chk('기록 밖에서 바뀐 지침도 잃지 않는다', () => { H.note('a', '밖에서', '다음'); must(vs('a').slice(-2).join() === '밖에서,다음'); });
chk('지침마다 최근 10개만 남고, 다른 지침 기록은 그대로다', () => {
  for (let i = 0; i < 30; i++) H.note('a', i ? 'v' + (i - 1) : '다음', 'v' + i);
  must(H.list('a').length === 10 && vs('a').pop() === 'v29', H.list('a').length); must(H.list('b').length === 2);
});
chk('전체 용량을 넘지 않는다', () => {
  let p = null; for (let i = 0; i < 60; i++) { const v = i + 'ㄱ'.repeat(6000); H.note('k' + (i % 6), p, v); p = null; }
  must(st.ai_guide_history.length < 230000, st.ai_guide_history.length);
});
chk('학습한 규칙도 같은 기록에 남고, 그 시점으로 되돌아간다', () => {
  ctx.Profiles = { key: (b) => b, forCurrentWork: () => ({ id: 'pf_1' }), allKeysFor: (b) => [b, b + '__pf_2'] };
  vm.runInContext(rd('blog_learn.js'), ctx);
  const B = ctx.BlogLearn, K = 'ai_blog_tone_rules', r = (t) => ({ type: 'tone', rule: t, before: '', after: '' });
  B.apply([r('가')], 'pf_1'); B.apply([r('나')], 'pf_1');
  const h = H.list(K); must(h.map(x => JSON.parse(x.v).length).join() === '0,1,2', JSON.stringify(h));
  B.save('tone', JSON.parse(h[1].v), 'pf_1', 'restore');
  must(B.list('tone').map(x => x.t).join() === '가' && H.list(K).length === 4);
});
chk('말투를 되돌리면 그 뒤의 예시 글만 빠진다', () => {
  st.ai_blog_style_samples = JSON.stringify([{ t: '전', at: 10 }, { t: '후', at: 30 }]); st.ai_blog_style_samples__pf_2 = JSON.stringify([{ t: '후', at: 20 }]);
  ctx.BlogLearn.dropSamplesSince(20);
  must(st.ai_blog_style_samples === '[{"t":"전","at":10}]' && st.ai_blog_style_samples__pf_2 === '[]');
});
chk('지침을 되돌리면 그때 배운 규칙은 빠지고, 그때 교체된 규칙은 되살아난다', () => {
  const B = ctx.BlogLearn, it = (rule, drop) => ({ type: 'tone', rule, before: '', after: '', drop: drop ? [drop] : [] });
  delete st.ai_guide_history; B.save('tone', ['A', 'B', 'C'].map(t => ({ t, at: 1 })), 'pf_1');
  const op = Date.now() + 5;
  B.apply([it('Y', 'B')], 'pf_1', op); B.apply([it('나중')], 'pf_1');
  st.ai_blog_style_samples = JSON.stringify([{ t: 'a', at: 1000 }, { t: 'b', at: op + 10 }]);
  B.undoLearn([op], 'pf_1');
  const r = B.list('tone').map(x => x.t).sort().join(); must(r === 'A,B,C,나중', r);
  must(JSON.parse(st.ai_blog_style_samples).length === 1);
});
chk('말투 예시는 말투를 배웠을 때만 저장한다', () => {
  must(!/saveStyleSample\((?!aiText)/.test(rd('ai.js').replace(/\/\*[\s\S]*?\*\//g, '')), 'ai.js 에 따로 저장하는 곳이 남아 있습니다');
});
chk('서버 백업에 넣지 않는다', () => must(/SKIP_KEYS = \{[^}]*'ai_guide_history'/.test(rd('appdata_backup.js'))));
chk('지침이 저장되는 두 경로(직접·팀)가 모두 기록한다', () => must((rd('ai.js').match(/GuideHistory\.note\(/g) || []).length === 2));
console.log((bad ? '❌ 실패 ' + bad : '✅ 통과') + ' / ' + ok + '건'); process.exit(bad ? 1 : 0);
