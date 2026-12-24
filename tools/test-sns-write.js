/* tools/test-sns-write.js — 한번에 쓰기 (www/js/ai.js runSnsJob · splitSns) */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'ai.js'), 'utf8');
let bad = 0, ok = 0;
async function chk(n, f) { try { await f(); ok++; console.log('  ✅ ' + n); } catch (e) { bad++; console.log('  ❌ ' + n + ' — ' + e.message); } }
const must = (c, m) => { if (!c) throw new Error(m || '조건 불일치'); };
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('코드를 찾지 못했습니다: ' + a); return src.slice(i, j); };
let paid = 0, blog, sns;
let saved = [];
const ctx = { setTimeout, console: { log() {}, warn() {} }, savePostToWork: (k) => { saved.push(k); return 'id_' + k; }, Subs: { consumeAI() { paid++; } }, structById: () => null,
  generatePost: async () => blog(), generateMixPost: async () => ({ text: blog() }), generateSnsPosts: async (c) => sns(c) };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(cut('  function failAgain(', '  var _abortCtls') + cut('  function splitSns(', '  /* 고른 플랫폼 글을 동시에') + cut('  async function runSnsJob(', '  async function generatePost('), ctx);
const ALL = ['naver', 'daangn', 'insta', 'facebook'];
const full = (c) => ({ texts: Object.fromEntries(c.map(k => [k, k + ' 글'])) });
const boom = () => { throw new Error('서버 오류'); };
(async () => {
  console.log('\n[블로그·SNS 한번에 쓰기]');
  await chk('구분 줄로 글을 나누고, 고르지 않은 플랫폼은 버린다', () => {
    const t = ctx.splitSns('=== daangn ===\n당근\n== Insta ==\n인스타\n#태그\n=== facebook ===\n페북', ['daangn', 'insta']);
    must(JSON.stringify(t) === JSON.stringify({ daangn: '당근', insta: '인스타\n#태그' }), JSON.stringify(t));
  });
  await chk('하나만 고르면 구분 줄이 없어도 글로 받는다. 여러 개면 받지 않는다', () => {
    must(ctx.splitSns('그냥 글', ['insta']).insta === '그냥 글'); must(!Object.keys(ctx.splitSns('그냥 글', ['insta', 'daangn'])).length);
  });
  await chk('4개를 만들어도 2회, SNS 3개는 1회, 블로그만은 1회', async () => {
    blog = () => '블로그'; sns = full;
    paid = 0; await ctx.runSnsJob({ paid: {} }, ALL); must(paid === 2, paid);
    paid = 0; await ctx.runSnsJob({ paid: {} }, ALL.slice(1)); must(paid === 1, paid);
    paid = 0; await ctx.runSnsJob({ paid: {} }, ['naver']); must(paid === 1, paid);
  });
  await chk('한쪽이 실패해도 나머지는 남고, 실패한 쪽은 차감하지 않는다', async () => {
    paid = 0; blog = boom; sns = full; const r = await ctx.runSnsJob({ paid: {} }, ALL);
    must(r.naver.err && r.insta.text && paid === 1, paid);
  });
  await chk('일부만 빠진 묶음은 다시 만들어도 더 차감하지 않는다', async () => {
    paid = 0; const job = { paid: {} }; sns = () => ({ texts: { daangn: 'x' } });
    const r = await ctx.runSnsJob(job, ['daangn', 'insta']); must(r.insta.err && paid === 1);
    sns = full; const q = await ctx.runSnsJob(job, ['insta']); must(q.insta.text && paid === 1, paid);
  });
  await chk('구분 줄이 조금 달라도 나눈다', () => {
    const t = ctx.splitSns('**=== 당근 소식 ===**\nA\n=== insta (인스타그램) ===\nB', ['daangn', 'insta']); must(t.daangn === 'A' && t.insta === 'B', JSON.stringify(t));
  });
  await chk('늦는 글을 기다리지 않고 먼저 온 글부터 저장한다', async () => {
    saved = []; let go; blog = () => '블로그'; sns = (c) => new Promise(r => { go = () => r(full(c)); });
    const p = ctx.runSnsJob({ paid: {} }, ALL); await new Promise(r => setTimeout(r, 10)); must(saved.join() === 'naver', saved.join());
    go(); const r = await p; must(saved.length === 4 && r.insta.pid === 'id_insta');
  });
  await chk('다시 만들기는 1회만 차감하고, 실패하면 보던 글을 둔다', async () => {
    const c2 = Object.assign(ctx, { CHANNELS: { insta: { label: '인스타그램' } }, openSteps: () => ({ set() {}, close() {}, end: async () => {} }), toast() {}, styleCheck: () => null, nextAutoStruct: () => ({ id: 'compare' }) });
    vm.runInContext(cut('  function takeResult(', '  function showFailTab('), c2);
    const tabs = { cur: 0, job: { st: { id: 'steps' }, paid: { sns: 1 } }, items: [{ ch: 'insta', text: '앞 글', pid: 'p1', done: true, ctx: { base: '앞 글' } }] };
    paid = 0; sns = boom; must(await c2.redoTab(tabs) === false && tabs.items[0].text === '앞 글' && tabs.items[0].done && paid === 0);
    sns = full; must(await c2.redoTab(tabs) && tabs.items[0].text === 'insta 글' && !tabs.items[0].done && paid === 1 && tabs.job.st.id === 'steps' && tabs.old.length === 1, paid);
  });
  await chk('구분 줄 대신 플랫폼 이름을 제목으로 써도 나눈다. 본문에 나온 이름은 나누지 않는다', () => {
    const t = ctx.splitSns('## 당근 소식\nA\n**[인스타그램]**\nB\n인스타 글', ['daangn', 'insta']); must(t.daangn === 'A' && t.insta === 'B\n인스타 글', JSON.stringify(t));
  });
  await chk('AI 가 글 대신 다른 말을 하면 그 내용을 실패 이유로 보여 준다', async () => {
    paid = 0; sns = () => ({ texts: {}, raw: '사진은 에어컨입니다' }); const r = await ctx.runSnsJob({ paid: {} }, ['daangn', 'insta']);
    must(/사진은 에어컨입니다/.test(r.insta.err) && paid === 0);
  });
  await chk('일시적인 실패는 한 번만 다시 하고, 차감은 1회다', async () => {
    paid = 0; let n = 0; sns = (c) => { if (++n === 1) throw ctx.failAgain('끊김', 1); return full(c); };
    let r = await ctx.runSnsJob({ paid: {} }, ['daangn', 'insta']); must(r.insta.text && n === 2 && paid === 1, n + '/' + paid);
    n = 0; sns = () => { n++; throw ctx.failAgain('끊김', 1); }; r = await ctx.runSnsJob({ paid: {} }, ['insta']); must(r.insta.err === '끊김' && n === 2, n);
    n = 0; sns = () => { n++; throw new Error('잘못된 요청'); }; await ctx.runSnsJob({ paid: {} }, ['insta']); must(n === 1, n);
  });
  await chk('진행 상태를 플랫폼별로 실제 결과대로 알린다', async () => {
    const log = []; let n = 0; blog = () => '블로그'; sns = () => { if (++n === 1) throw ctx.failAgain('끊김', 1); return { texts: { daangn: 'x' } }; };
    await ctx.runSnsJob({ paid: {}, on: (k, s) => log.push(k + ':' + s) }, ['naver', 'daangn', 'insta']);
    must(log.join() === 'naver:run,daangn:run,insta:run,naver:done,daangn:again,insta:again,daangn:done,insta:fail' || log.join() === 'naver:run,daangn:run,insta:run,daangn:again,insta:again,naver:done,daangn:done,insta:fail', log.join());
  });
  await chk('업종 확인: 분명히 다르다고 답할 때만 막는다', () => {
    vm.runInContext(cut('  function parseInd(', '  /* 돌려주는 값: null = 맞음'), ctx);
    must(ctx.parseInd('```json\n{"match":false,"seen":"에어컨","works":[2,2,9]}\n```', 3).works.join() === '2');
    ['{"match":true}', '모르겠습니다', '{"match":false}', '{깨짐}', ''].forEach(x => must(ctx.parseInd(x, 1) === null, x));
    must(ctx.parseInd('{"match":false,"seen":"에어컨","works":9}', 1).works.join() === '1');
  });
  await chk('그대로 작성: 내 업종에 맞는 것이 있으면 그 업종으로, 일부 작업만 다르면 두 이름을 함께 쓴다', async () => {
    let as = null, seen = []; ctx.Profiles = { list: () => [{ id: 'a', name: '세탁기청소' }, { id: 'b', name: '에어컨청소' }], writeAs: p => { as = p; } };
    must(ctx.asProfile({ seen: '에어컨', works: [1], fit: '에어컨청소' }, '세탁기청소', 1).id === 'b');
    must(ctx.asProfile({ seen: '에어컨', works: [1], fit: '' }, '세탁기청소', 1).name === '에어컨');
    must(ctx.asProfile({ seen: '에어컨', works: [2], fit: '에어컨청소' }, '세탁기청소', 2).name === '세탁기청소·에어컨');
    blog = () => { seen.push(as && as.id); return 'x'; }; await ctx.runSnsJob({ paid: {}, as: { id: 'b' } }, ['naver']); must(seen[0] === 'b' && as === null);
    blog = boom; await ctx.runSnsJob({ paid: {}, as: { id: 'b' } }, ['naver']); must(as === null, '실패 뒤에도 풀려야 한다');
    delete ctx.Profiles;
  });
  await chk('합친 글을 함께 쓴 작업에 반영한다 — 같은 글은 한 번만, 고치면 바뀌고, 지우면 지워진다', () => {
    vm.runInContext(cut('  function applyShared(', '  async function writeSharedPosts('), ctx);
    const own = { id: 'own', text: '내 글' }, P = [own], x = (t, g) => [{ px: { id: 'm', text: t, at: 2 }, gone: g }];
    must(ctx.applyShared(P, x('A')).length === 1 && P.length === 2);
    must(ctx.applyShared(P, x('A')).length === 0 && P.length === 2, '같은 글이면 쓰지 않는다');
    ctx.applyShared(P, x('B')); must(P.length === 2 && P[1].text === 'B');
    ctx.applyShared(P, x('B', true)); must(P.length === 1 && P[0] === own); must(ctx.applyShared(P, x('B', true)).length === 0);
  });
  await chk('작업 파일에는 글을 차례대로 쓴다', () => must(/_postsQ\.then\(function \(\) \{ return writePostsToFolder/.test(src)));
  await chk('빈 블로그 글은 실패로 보고 차감하지 않는다', async () => {
    paid = 0; blog = () => ' '; const r = await ctx.runSnsJob({ paid: {} }, ['naver']); must(r.naver.err && paid === 0);
  });
  console.log((bad ? '❌ 실패 ' + bad : '✅ 통과') + ' / ' + ok + '건');
  process.exit(bad ? 1 : 0);
})();
