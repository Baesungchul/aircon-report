/* tools/test-sns-write.js — 한번에 쓰기 (www/js/ai.js runSnsJob · splitSns) */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'www', 'js', 'ai.js'), 'utf8');
let bad = 0, ok = 0;
async function chk(n, f) { try { await f(); ok++; console.log('  ✅ ' + n); } catch (e) { bad++; console.log('  ❌ ' + n + ' — ' + e.message); } }
const must = (c, m) => { if (!c) throw new Error(m || '조건 불일치'); };
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('코드를 찾지 못했습니다: ' + a); return src.slice(i, j); };
let paid = 0, blog, sns;
const ctx = { Subs: { consumeAI() { paid++; } }, structById: () => null,
  generatePost: async () => blog(), generateMixPost: async () => ({ text: blog() }), generateSnsPosts: async (c) => sns(c) };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(cut('  function splitSns(', '  /* 고른 플랫폼 글을 동시에') + cut('  async function runSnsJob(', '  async function generatePost('), ctx);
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
  await chk('빈 블로그 글은 실패로 보고 차감하지 않는다', async () => {
    paid = 0; blog = () => ' '; const r = await ctx.runSnsJob({ paid: {} }, ['naver']); must(r.naver.err && paid === 0);
  });
  console.log((bad ? '❌ 실패 ' + bad : '✅ 통과') + ' / ' + ok + '건');
  process.exit(bad ? 1 : 0);
})();
