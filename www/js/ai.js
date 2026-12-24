/* ═══════════════════════════════════════════════
   ai.js — Claude AI 보조 기능 (BYO 키 프로토타입)
   - 문자/캡처(이미지) 분석 → 일정(작업) 추가
   - (예정) 작업+사진 → 블로그 글 작성
   ⚠️ BYO 키: API 키를 기기 localStorage에 저장. 개인/소규모용.
      공개 배포 전엔 서버 프록시로 교체 권장.
═══════════════════════════════════════════════ */
(function () {
  'use strict';
  window.ClaudeAI = window.ClaudeAI || {}; // 문자/캡처 학습 + 이미지 학습 지원

  var KEY_LS = 'claude_api_key';
  var MODEL_LS = 'claude_model';
  var DEFAULT_MODEL = 'claude-sonnet-4-6';  // 일정추출도 소넷으로 (판독 정확도↑)

  function getKey() { try { return localStorage.getItem(KEY_LS) || ''; } catch (e) { return ''; } }
  function setKey(v) { try { localStorage.setItem(KEY_LS, v || ''); } catch (e) {} }
  function getModel() { try { return localStorage.getItem(MODEL_LS) || DEFAULT_MODEL; } catch (e) { return DEFAULT_MODEL; } }
  function setModel(v) { try { localStorage.setItem(MODEL_LS, v || DEFAULT_MODEL); } catch (e) {} }
  // 예전 기본값(Haiku)에 고정돼 있던 기존 사용자 → Sonnet으로 1회 자동 이전
  try { if (localStorage.getItem(MODEL_LS) === 'claude-haiku-4-5-20251001') localStorage.setItem(MODEL_LS, DEFAULT_MODEL); } catch (e) {}
  function toast(m, t) { if (typeof showToast === 'function') showToast(m, t || 'ok'); else alert(m); }
  function esc(s) { return String(s || '').replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function today() { return (typeof kstDateStr === 'function') ? kstDateStr() : new Date().toISOString().slice(0, 10); }

  /* ── 고객명 다듬기 (2026-09-07) ───────────────────────────────────────
     왜 필요한가: 폼에 고객명 칸이 생긴 뒤(2026-08-30)에도 분석 프롬프트에 name 키가 없어서
     이름이 한 번도 채워지지 않았다. 키를 넣는 김에, AI 가 내놓는 값이 실제로 '사람 이름'인지
     여기서 한 번 거른다 — 이 칸은 고객 목록·보고서·문자에 그대로 나가는 값이라
     "010-1234-5678", "행복아파트", "김사장님" 같은 게 들어가면 눈에 띄게 지저분해진다.
     ☠️ 못 믿을 값은 지어내지 말고 빈 문자열로 — 비어 있으면 사용자가 직접 채운다. */
  var NAME_NOT = /(아파트|빌라|오피스텔|빌딩|타워|상가|프라자|플라자|맨션|타운|하이츠|캐슬|자이|힐스테이트|래미안|푸르지오|주식회사|㈜)/;
  function _cleanName(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    if (/\d{3,}/.test(s)) return '';                 // 전화번호·호수 등 숫자 덩어리는 이름이 아니다
    if (NAME_NOT.test(s)) return '';                 // 건물·업체 이름이 잘못 들어온 경우
    s = s.replace(/^(고객명|성함|이름|예약자)\s*[:：]?\s*/, '');
    s = s.replace(/\s*(고객님|사모님|선생님|사장님|기사님|과장님|부장님|실장님|팀장님|대표님|님|씨)$/, '').trim();
    if (!s || s.length > 12) return '';
    return s;
  }
  ClaudeAI.cleanName = _cleanName;
  window.__aiCleanName = _cleanName;   /* 검사용 */

  // ── 교정 학습 저장소 (사용자가 AI 결과를 고치면 few-shot 예시로 축적) ──
  var CORR_LS = 'ai_schedule_corrections';
  /* ★ 2026-11-12 40 → 100. 프롬프트에는 여전히 8건만 싣고(비용 그대로), 이제는 '최근 8건'이 아니라
       '이번 입력과 비슷한 것' 위주로 고르므로 많이 쌓일수록 고를 거리가 늘어난다. */
  var CORR_MAX = 100;  // 최대 보관 건수
  var CORR_SHOTS = 8;  // 프롬프트에 넣을 최근 예시 수
  /* date는 상대적이라 학습 제외. ★ 2026-09-07 name(고객명) 추가 — 사용자가 고쳐 준 이름 표기가
     다음 분석의 few-shot 정답이 된다(예: 호칭을 뗀 형태, 성만 쓰는 표기). */
  /* ★ 2026-10-26 industry(업종 이름) 추가 — 사용자가 일정추가 창에서 업종을 바꿔 저장하면
       그것도 교정으로 남아 다음 분석의 예시가 된다. 옛 예시엔 이 값이 없어 '' 로 취급된다. */
  var CORR_FIELDS = ['industry', 'startTime', 'endTime', 'name', 'apt', 'unit', 'target', 'phone', 'address', 'price', 'memo'];
  function learnOff(k){ try{ return localStorage.getItem(k) === '1'; }catch(e){ return false; } }
  function setLearnOff(k, off){ try{ if(off) localStorage.setItem(k,'1'); else localStorage.removeItem(k); }catch(e){} }
  ClaudeAI.learnOff = learnOff; ClaudeAI.setLearnOff = setLearnOff;
  function getCorrections() {
    try { var a = JSON.parse(localStorage.getItem(CORR_LS) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function setCorrections(a) { try { localStorage.setItem(CORR_LS, JSON.stringify(a || [])); } catch (e) {} }
  function _normOut(o) {
    var r = {}; o = o || {};
    CORR_FIELDS.forEach(function (k) {
      var v = o[k]; if (v == null) v = '';
      if (k === 'price') v = (v === '' || v === 0 || v === '0') ? '' : String(v).replace(/[^\d]/g, '');
      r[k] = String(v).trim();
    });
    return r;
  }
  // AI 원본과 사용자 확정본이 다르면 교정 예시로 저장 (문자 원문 또는 캡처에서 읽어낸 _src가 있을 때)
  function saveCorrection(sourceText, aiRaw, finalOut) {
    if (learnOff('ai_schedule_learn_off')) return;
    try {
      /* ★ 2026-11-17 원문 2,000자 상한 — 보관 건수를 40→100 으로 늘리면서, 캡처 전사문(상한 3,000토큰)이
           그대로 쌓이면 클라우드 문서(ai_corrections/{uid}, 1MB 한도)를 넘길 수 있다.
           프롬프트에는 어차피 1,200자(SHOT_MAX)까지만 싣는다. */
      sourceText = String(sourceText || '').trim().slice(0, 2000);
      if (!sourceText) return;
      var ai = _normOut(aiRaw), fin = _normOut(finalOut);
      var changed = CORR_FIELDS.some(function (k) { return ai[k] !== fin[k]; });
      if (!changed) return; // 고친 게 없으면 저장 안 함
      var list = getCorrections().filter(function (c) { return c.in !== sourceText; }); // 같은 입력은 최신으로 교체
      list.push({ in: sourceText, out: fin, at: Date.now() });
      if (list.length > CORR_MAX) list = list.slice(list.length - CORR_MAX);
      setCorrections(list);
      try { if (window.CloudAILearn && CloudAILearn.onLocalChanged) CloudAILearn.onLocalChanged(); } catch (e) {}
    } catch (e) {}
  }
  function clearCorrections() { setCorrections([]); setIndLearn([]); try { if (window.CloudAILearn && CloudAILearn.push) CloudAILearn.push(true); } catch (e) {} }
  ClaudeAI.saveCorrection = saveCorrection;
  ClaudeAI.getCorrections = getCorrections;
  ClaudeAI.setCorrectionsRaw = function (a) { setCorrections(a); };  // 클라우드 병합 결과 반영용
  ClaudeAI.clearCorrections = clearCorrections;

  /* ══════════════════════════════════════════
     ★ 2026-11-12 업종 학습 + 비슷한 예시 고르기 (사용자 요청)
     "업종선택을 학습해서 처음보단 나중에 갈수록 더 잘 선택되도록 /
      분석된 내용을 수정하면 그 내용을 학습해서 다음 분석에 반영"
     - 교정 예시(ai_schedule_corrections)는 '고친 것'만 쌓인다. 업종은 맞았을 때도
       기록해야 갈수록 정확해지므로 따로 쌓는다: AI 분석으로 연 일정추가 창에서
       저장할 때마다 {입력, 확정 업종}.
     - 분석할 때 이번 입력과 낱말이 많이 겹치는 기록을 골라 프롬프트에 싣는다.
       드문 낱말(선반·실링팬 등)이 겹칠수록 점수가 높고, 흔한 낱말(아파트·내일)은 낮다.
  ══════════════════════════════════════════ */
  var IND_LS = 'ai_industry_learn';
  var IND_MAX = 200;   // 최대 보관 건수 (건당 수백 자 — 다 차도 100KB 안쪽)
  var IND_SHOTS = 6;   // 프롬프트에 싣는 비슷한 기록 수
  function getIndLearn() {
    try { var a = JSON.parse(localStorage.getItem(IND_LS) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function setIndLearn(a) { try { localStorage.setItem(IND_LS, JSON.stringify(a || [])); } catch (e) {} }
  function saveIndustryLearn(sourceText, indName) {
    if (learnOff('ai_schedule_learn_off')) return;
    try {
      sourceText = String(sourceText || '').trim().slice(0, 600);
      indName = String(indName || '').trim();
      if (!sourceText || !indName) return;
      var list = getIndLearn().filter(function (c) { return c.in !== sourceText; });
      list.push({ in: sourceText, ind: indName, at: Date.now() });
      if (list.length > IND_MAX) list = list.slice(list.length - IND_MAX);
      setIndLearn(list);
      try { if (window.CloudAILearn && CloudAILearn.onLocalChanged) CloudAILearn.onLocalChanged(); } catch (e) {}
    } catch (e) {}
  }
  ClaudeAI.saveIndustryLearn = saveIndustryLearn;
  ClaudeAI.getIndLearn = getIndLearn;
  ClaudeAI.setIndLearnRaw = function (a) { setIndLearn(a); };   // 클라우드 병합 결과 반영용

  /* 낱말 뽑기 — 숫자·동호수·시간 같은 값과 흔한 인사말은 빼고, 끝에 붙은 조사는 뗀다 */
  var _STOP = { '안녕하세요':1,'감사합니다':1,'내일':1,'오늘':1,'모레':1,'오전':1,'오후':1,'부탁드립니다':1,
    '부탁드려요':1,'가능할까요':1,'가능한가요':1,'문의':1,'문의드립니다':1,'예약':1,'연락처':1,'발신자':1,
    '고객':1,'고객님':1,'사장님':1,'기사님':1,'네':1,'예':1 };
  function _tokens(s) {
    s = String(s || '').replace(/\[(연락처|발신자):[^\]]*\]/g, ' ').toLowerCase();
    var seen = {};
    s.split(/[^0-9a-z가-힣]+/).forEach(function (w) {
      if (!w) return;
      w = w.replace(/(에서|으로|해주세요|해주실|부탁|입니다|이에요|예요|은|는|이|가|을|를|에|로|도|요|좀)$/, '');
      if (w.length < 2 || _STOP[w]) return;
      if (/^\d+$/.test(w)) return;
      if (/^\d+(동|호|층|시|분|대|개|원|만원|천원|일|월|년|차|평|세대)$/.test(w)) return;
      seen[w] = 1;
    });
    return Object.keys(seen);
  }
  /* 기록 목록을 이번 입력과 비슷한 순서로 — [{c, s(점수), i(원래 순번)}], 겹치는 낱말이 없으면 빠진다 */
  function _rankSimilar(list, srcText, getIn) {
    var q = _tokens(srcText);
    if (!q.length || !list.length) return [];
    var docs = list.map(function (c) { return _tokens(getIn(c)); });
    var df = {}, N = docs.length;
    docs.forEach(function (d) { d.forEach(function (w) { df[w] = (df[w] || 0) + 1; }); });
    var qs = {}; q.forEach(function (w) { qs[w] = 1; });
    return list.map(function (c, i) {
      var sc = 0;
      docs[i].forEach(function (w) { if (qs[w]) sc += Math.log(1 + N / df[w]); });
      return { c: c, s: sc, i: i };
    }).filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return (b.s - a.s) || (b.i - a.i); });
  }
  ClaudeAI._tokens = _tokens; ClaudeAI._rankSimilar = _rankSimilar;   /* 검사용 */

  /* 이번 입력과 비슷한 업종 기록 — 지금 내 업종 목록에 있는 이름만 */
  function _similarInd(srcText) {
    if (learnOff('ai_schedule_learn_off')) return [];
    var ok = function (n) {
      try { return !window.Profiles || !Profiles.matchByName || !!Profiles.matchByName(n); } catch (e) { return true; }
    };
    return _rankSimilar(getIndLearn().filter(function (c) { return c && c.ind && ok(c.ind); }), srcText,
      function (c) { return c.in; }).slice(0, IND_SHOTS);
  }
  function buildIndHints(ranked) {
    if (!ranked || !ranked.length) return '';
    var L = ['', '[업종 학습 — 이 사용자가 비슷한 입력에 직접 확정한 업종]',
      '- 이번 입력과 하는 일이 같거나 비슷하면 이 사용자가 확정한 업종을 우선해서 고른다.',
      '- 하는 일이 분명히 다르면 따르지 않는다.'];
    ranked.forEach(function (x) {
      L.push('입력: ' + JSON.stringify(String(x.c.in || '').slice(0, 200)) + ' → 업종: ' + JSON.stringify(x.c.ind));
    });
    return L.join('\n');
  }
  /* AI 가 업종을 비웠을 때만 쓰는 안전망 — 비슷한 기록 상위 3건 중 2건 이상이 같은 업종이고
     점수가 충분할 때만 그 업종으로 채운다. 애매하면 비워 둔다(창이 지금 업종으로 열린다). */
  function _indFallback(ranked) {
    if (!ranked || !ranked.length || ranked[0].s < 2) return '';
    var top = ranked[0].c.ind, agree = 0;
    ranked.slice(0, 3).forEach(function (x) { if (x.c.ind === top) agree++; });
    return agree >= 2 ? top : '';
  }
  ClaudeAI._indFallback = _indFallback;   /* 검사용 */
  // 최근 교정들을 few-shot 프롬프트 블록으로 (빈 값은 생략)
  var SHOT_MAX = 1200;   // 프롬프트에 싣는 교정 예시 1건의 최대 글자 수 (저장은 원문 그대로)
  function buildFewShot(srcText) {
    if (learnOff('ai_schedule_learn_off')) return '';
    var list = getCorrections();
    if (!list.length) return '';
    /* ★ 2026-11-12 예전엔 '최근 8건'만 실었다 → 9번째 이전에 고친 것은 다시는 반영되지 않았다.
         이제는 이번 입력과 비슷한 것 최대 5건 + 나머지는 최근 것으로 채운다(합 8건, 비용 그대로). */
    var pick = [], used = {};
    _rankSimilar(list, srcText, function (c) { return c.in; }).slice(0, 5)
      .forEach(function (x) { pick.push(x.i); used[x.i] = 1; });
    for (var k = list.length - 1; k >= 0 && pick.length < CORR_SHOTS; k--) {
      if (!used[k]) { pick.push(k); used[k] = 1; }
    }
    pick.sort(function (a, b) { return a - b; });
    var recent = pick.map(function (k) { return list[k]; });
    /* ☠️ 2026-10-26 — 예전 머리말은 '비슷한 입력은 반드시 이 정답 패턴을 따르라' 였다.
         예시는 업종이 섞여 있어서, 에어컨 건에서 고친 값(작업대상·메모)이 선반·조명 건에도
         그대로 옮겨지고, 이번 입력에 있는 내용이 예시 값에 밀려 빠졌다(사용자 신고).
       → 예시는 '칸을 나누는 방식'만 참고하고, 값은 이번 입력에서만 가져오게 한다. */
    var lines = ['', '[과거 교정 예시 — 사용자가 최종 확정한 결과다]',
      '- 이 예시는 "어떤 내용을 어느 칸에 어떤 형식으로 넣는지"와 "어떤 일이 어느 업종인지"를 보여 준다. 이번 입력과 비슷한 예시의 형식과 업종 판단을 따른다.',
      '- 이름·전화번호·주소·동호수·금액·시간·작업대상·메모의 값은 반드시 이번 입력에서만 가져온다. 예시의 값을 이번 결과에 옮겨 적지 않는다.'];
    recent.forEach(function (c) {
      var out = {};
      CORR_FIELDS.forEach(function (k) { if (c.out && c.out[k]) out[k] = c.out[k]; });
      /* ★ 2026-11-12 일정추가 창은 주소가 비면 아파트명을 주소칸에 자동으로 넣는다. 그 자동값이
           '사용자가 고친 정답'으로 저장돼 'address 에 단지명을 넣어라'를 가르치고 있었다.
           예전에 쌓인 기록에서도 그 흔적을 뺀다(어차피 창이 다시 자동으로 채운다). */
      if (out.address && out.address === out.apt) delete out.address;
      /* ☠️ 2026-09-08 (리소스 점검) — 입력 원문을 자르지 않고 그대로 싣고 있었다.
           캡처에서 읽어낸 전문이 들어오면 건당 수백~수천 자다. 예시 8건이면 그것만으로
           본 지침(2,300자)의 몇 배가 되고, 일정 분석을 부를 때마다 매번 다시 나간다
           (네이버 캘린더 일괄 가져오기는 건수만큼 곱해진다).
         → 앞 SHOT_MAX 자만 싣는다. 예시는 '패턴'을 보여 주려는 것이라 뒤쪽 긴 꼬리는
           필요 없다. 저장은 원문 그대로 두므로(아래 saveCorrection) 값을 늘리면 즉시 복구된다.
         ⚠️ 찍고쓰다는 예전부터 1,200자로 자르고 있었다 — 같은 값으로 맞춘다. */
      lines.push('입력: ' + JSON.stringify(String(c.in || '').slice(0, SHOT_MAX)));
      lines.push('정답: ' + JSON.stringify(out));
    });
    return lines.join('\n');
  }

  // ── 이미지 → 리사이즈 base64 (긴 변 maxDim 이하, JPEG) ──
  function fileToResizedBase64(file, maxDim, quality) {
    maxDim = maxDim || 1568;
    quality = quality || 0.85;
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        var img = new Image();
        img.onload = function () {
          var w = img.width, h = img.height;
          var scale = Math.min(1, maxDim / Math.max(w, h));
          var nw = Math.max(1, Math.round(w * scale)), nh = Math.max(1, Math.round(h * scale));
          var cv = document.createElement('canvas'); cv.width = nw; cv.height = nh;
          cv.getContext('2d').drawImage(img, 0, 0, nw, nh);
          var durl = cv.toDataURL('image/jpeg', quality);
          resolve({ media_type: 'image/jpeg', data: durl.split(',')[1], thumbUrl: durl });
        };
        img.onerror = function () { reject(new Error('이미지를 읽을 수 없습니다')); };
        img.src = fr.result;
      };
      fr.onerror = function () { reject(new Error('파일 읽기 실패')); };
      fr.readAsDataURL(file);
    });
  }

  // ── Claude Messages API 호출 (서버 프록시 경유 — 키는 서버에만 있음) ──
  // ⚠️ Cloudflare Worker 배포 후 실제 출력된 주소로 교체하세요.
  //    (wrangler deploy 실행 시 https://claude-proxy.<계정서브도메인>.workers.dev 형태로 출력됨)
  var PROXY_URL = 'https://vercel-proxy-orpin-pi.vercel.app/api/claude-proxy';

  // ── 토큰 사용량 → 비용 자가 집계 (조직/Admin API 없이 실제 비용 추정) ──
  //   응답의 usage(input/output 토큰)에 모델별 단가(백만 토큰당 USD)를 곱해 누적한다.
  function _priceOf(model) {
    var m = String(model || '').toLowerCase();
    if (m.indexOf('opus') >= 0) return { in: 15, out: 75 };
    if (m.indexOf('haiku') >= 0) return { in: 1, out: 5 };
    return { in: 3, out: 15 };   // sonnet(기본)
  }
  function _recordUsage(model, usage) {
    if (!usage) return;
    var it = Number(usage.input_tokens || 0), ot = Number(usage.output_tokens || 0);
    if (!it && !ot) return;
    var pr = _priceOf(model);
    var usd = it / 1e6 * pr.in + ot / 1e6 * pr.out;
    try { if (window.Subs && Subs.addAiUsage) Subs.addAiUsage(usd, it, ot); } catch (e) {}
  }

  /* ★ 2026-08-30 프록시 인증
       저장소가 공개라 PROXY_URL 이 그대로 보인다 → 프록시가 로그인한 사용자만 통과시킨다.
       여기서 Firebase ID 토큰을 붙여 보낸다. (getIdToken 은 만료 시 알아서 갱신한다)
       ⚠️ 비로그인 AI 사용은 2026-08-24 부터 0회라(subscription.js INSTALL_TASTER)
          이 헤더가 없어서 막히는 정상 사용자는 없다. */
  async function _proxyHeaders() {
    var h = { 'content-type': 'application/json' };
    var hadUser = false;
    try {
      /* ★ 2026-08-31 원인① 대응 — 앱을 막 연 직후엔 Firebase 로그인 세션 복원이 아직
           안 끝났을 수 있다. 복원 완료 신호를 최대 4초까지만 기다렸다가 Cloud.user 를
           읽는다(보통은 이미 끝나있어 체감 지연 없음). */
      if (window.Cloud && Cloud.authReadyPromise) {
        await Promise.race([
          Cloud.authReadyPromise,
          new Promise(function (r) { setTimeout(r, 4000); })
        ]);
      }
      var u = window.Cloud && Cloud.user;
      hadUser = !!u;
      if (u && u.getIdToken) {
        /* ★ 2026-08-31 원인② 대응 — getIdToken()은 캐시된 토큰이 만료에 가까우면 내부적으로
             네트워크 요청을 한다. 현장(지하 기계실·옥상 등) 신호가 불안정하면 이게 실패할 수
             있는데, 예전엔 그대로 조용히 포기해서 인증 헤더 없이 요청이 나가 401을 받았다.
             잠깐의 신호 끊김은 1.5초면 대부분 회복되므로 한 번만 재시도한다. */
        var t = null;
        try {
          t = await u.getIdToken();
        } catch (e1) {
          try {
            await new Promise(function (r) { setTimeout(r, 1500); });
            t = await u.getIdToken();
          } catch (e2) {}
        }
        if (t) h['authorization'] = 'Bearer ' + t;
      }
    } catch (e) {}
    return { headers: h, hadUser: hadUser };
  }

  /* ── 요청 중단·시간제한 (2026-09-08 리소스 점검) ─────────────────────────────
     ☠️ 예전에는 fetch 에 signal 도 타임아웃도 없었다. 사용자가 화면을 닫거나 앱을 나가도
        요청은 끝까지 진행되고 **토큰은 전액 과금**됐다. 응답이 영영 안 오면 진행 표시가
        멈춘 채로 남았다.
     → 찍고쓰다 ai.js 에 이미 있던 방식을 그대로 가져왔다.
     ⚠️ 취소는 지금 도는 요청을 모두 끊는다. 요청이 끝나면 컨트롤러를 놓는다.
     ⚠️ 중단·시간초과는 오류로 던지되 code 를 붙여, 부르는 쪽이 실패 토스트를 띄울지
        조용히 넘어갈지 가릴 수 있게 한다. */
  var AI_TIMEOUT_MS = 90000;      // 90초. 사진 6장짜리 글도 이 안에 끝난다
  var POST_TIMEOUT_MS = 150000;   // 글쓰기는 요청 2개가 신호를 나눠 쓴다. 중계 서버 한도(300초)보다는 짧게
  /* ★ 2026-12-24 일시적인 실패는 스스로 한 번 더 한다 (사용자 신고: 네이버만 되고 나머지 3개가 실패, 다시 만들기로는 성공)
       e.again = 다시 해 볼 만한 실패까지 기다릴 시간(ms). 없으면 다시 하지 않는다. */
  function failAgain(msg, ms) { var e = new Error(msg); e.again = ms; return e; }
  async function withRetry(fn, onAgain) {
    try { return await fn(); }
    catch (e) {
      if (!e || !e.again) throw e;
      console.warn('[AI] 다시 시도', e.message);
      if (onAgain) onAgain();
      await new Promise(function (r) { setTimeout(r, e.again); });
      return fn();
    }
  }
  var _abortCtls = [];            // 한번에 쓰기는 요청 2개가 동시에 돈다 (2026-12-24)
  function _dropCtl(c) { var i = _abortCtls.indexOf(c); if (i >= 0) _abortCtls.splice(i, 1); }
  ClaudeAI.cancel = function () {
    if (!_abortCtls.length) return false;
    _abortCtls.splice(0).forEach(function (c) { try { c.abort(); } catch (e) {} });
    return true;
  };

  /* ── 요청 용량 맞추기 (2026-12-23) ──
     중계 서버(Vercel)는 요청 하나를 4.5MB 까지만 받는다. 먼지·핀처럼 결이 많은 사진 12장이면 넘는다.
     넘을 때만 AI 에게 보낼 **복사본**의 압축률을 단계적으로 올린다(크기는 그대로). 원본은 건드리지 않는다. */
  var BODY_MAX = 4000000;
  async function fitImages(messages) {
    var imgs = [];
    (messages || []).forEach(function (m) {
      (Array.isArray(m.content) ? m.content : []).forEach(function (c) {
        if (c && c.type === 'image' && c.source && c.source.type === 'base64') imgs.push({ s: c.source, d: c.source.data, t: c.source.media_type });
      });
    });
    var total = function () { return imgs.reduce(function (n, x) { return n + x.s.data.length; }, 0); };
    for (var q = 0.7; imgs.length && total() > BODY_MAX && q > 0.25; q -= 0.1) {
      for (var i = 0; i < imgs.length; i++) {
        var r = await dataUrlToResizedBase64('data:' + imgs[i].t + ';base64,' + imgs[i].d, 4096, q);
        if (r && r.data.length < imgs[i].s.data.length) { imgs[i].s.data = r.data; imgs[i].s.media_type = r.media_type; }
      }
    }
  }
  async function callClaude(opts) {
    try { await fitImages(opts.messages); } catch (e) { console.warn('[AI] 사진 용량 조정 실패', e && e.message); }
    var body = {
      model: opts.model || getModel(),
      max_tokens: opts.max_tokens || 1024,
      messages: opts.messages
    };
    if (opts.system) body.system = opts.system;
    var res;
    var _hp = await _proxyHeaders();
    var ctl = null, timer = null, timedOut = false;
    try { ctl = new AbortController(); } catch (e) {}
    if (ctl) {
      _abortCtls.push(ctl);
      timer = setTimeout(function () { timedOut = true; try { ctl.abort(); } catch (e) {} }, opts.timeout || AI_TIMEOUT_MS);
    }
    try {
      res = await fetch(PROXY_URL, {
        method: 'POST',
        headers: _hp.headers,
        body: JSON.stringify(body),
        signal: ctl ? ctl.signal : undefined
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      _dropCtl(ctl);
      var aborted = e && (e.name === 'AbortError' || /abort/i.test(e.message || ''));
      if (aborted) {
        var err = new Error(timedOut ? 'AI 응답이 너무 오래 걸려 멈췄습니다. 다시 시도해 주세요.' : '취소했습니다');
        err.code = timedOut ? 'TIMEOUT' : 'CANCELLED';
        throw err;
      }
      throw failAgain('네트워크 연결이 끊겼습니다. 신호를 확인하고 다시 시도해 주세요.', 3000);
    }
    if (timer) clearTimeout(timer);
    _dropCtl(ctl);
    var data = null;
    try { data = await res.json(); } catch (e) {}
    if (res.status === 401) {
      /* ★ 2026-08-31 로컬에는 로그인되어 있었는데(hadUser) 401을 받았다면, 진짜 미로그인이
           아니라 토큰 갱신이 실패한 것(대개 네트워크 불안정)이다. 실제로는 로그인된 사용자한테
           "로그인하라"고 하면 혼란만 준다 — 정확한 원인을 알려준다. */
      if (_hp.hadUser) {
        throw failAgain('네트워크가 불안정해 인증에 실패했습니다. 신호가 좋은 곳에서 다시 시도해 주세요.', 3000);
      }
      throw new Error('AI 기능은 로그인 후 사용할 수 있습니다. 설정에서 로그인해 주세요.');
    }
    if (res.status === 503) {
      throw failAgain('인증 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.', 3000);
    }
    if (!res.ok) {
      var msg = (data && data.error && (data.error.message || data.error)) || ('HTTP ' + res.status);
      /* 429 = 1분 사용량 초과(사진이 많은 요청 2개가 겹치면 생길 수 있다). 월 한도 초과는 다시 해도 같다 */
      if (res.status === 429 && !/usage limits|monthly/i.test(String(msg))) throw failAgain('AI 사용량이 잠시 몰렸습니다. 1분 뒤 다시 시도해 주세요. (429)', 25000);
      var srv = 'AI 서버 오류(' + res.status + '): ' + String(msg).slice(0, 180);
      throw res.status >= 500 ? failAgain(srv, 3000) : new Error(srv);
    }
    try { if (data && data.usage) _recordUsage(body.model, data.usage); } catch (e) {}
    /* ☠️ 2026-09-08 — 글이 상한(max_tokens)에 걸려 잘렸는지 기록한다.
         예전엔 이걸 안 봐서, 끊긴 글을 그대로 내보내고 사장님이 통째로 다시 만들었다
         (요금 2배). 찍고쓰다가 이미 같은 방식으로 잡고 있다.
       ⚠️ 여기서 알아만 두고 던지지는 않는다 — 잘린 글도 대부분은 쓸 만해서,
          버리는 것보다 "뒷부분이 잘렸다" 고 알려 주는 쪽이 낫다. */
    try { ClaudeAI.lastTruncated = !!(data && data.stop_reason === 'max_tokens'); } catch (e) {}
    return ((data && data.content) || []).filter(function (b) { return b.type === 'text'; })
      .map(function (b) { return b.text; }).join('\n');
  }
  ClaudeAI.wasTruncated = function () { return !!ClaudeAI.lastTruncated; };
  ClaudeAI.callClaude = callClaude;
  ClaudeAI.getKey = getKey;

  // ── 캡처 이미지 → 정확한 텍스트 전사 (OCR 단계) ──
  async function transcribeImages(images) {
    /* ⚠️ 연락처 줄과 발신자 줄을 따로 뽑는다(2026-09-07).
         예전엔 한 줄뿐이라 저장된 이름이 보여도 번호만 옮겨 적게 해서 **고객명이 통째로 사라졌다**.
         [연락처:] 는 숫자만 — extractSchedule 의 정규식 안전망이 숫자만 받는다. 이름은 [발신자:] 로 분리. */
    var sys = '당신은 정밀 OCR 도구입니다. 제공된 스크린샷(문자메시지·일정 캡처)에 실제로 보이는 텍스트를 오타 없이 그대로 옮겨 적으세요. 화면 맨 위 연락처 표시줄을 먼저 봅니다: 전화번호가 보이면 첫 줄에 [연락처: 010-1234-5678] 형식으로 숫자만 옮기고, 사람 이름(저장된 이름)이 보이면 그다음 줄에 [발신자: 홍길동] 형식으로 옮깁니다. 번호와 이름이 둘 다 보이면 두 줄 모두 적습니다(하나만 보이면 그 줄만). 그다음 줄부터 대화 말풍선을 시간·순서대로 옮깁니다. 보이는 글자만 정확히 옮기고, 해석·요약·추측·없는 내용 추가는 절대 금지. 설명 없이 옮긴 텍스트만 출력하세요.';
    var content = [];
    images.forEach(function (im) {
      content.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } });
    });
    content.push({ type: 'text', text: '위 이미지에 보이는 텍스트를 그대로 정확히 옮겨 적어줘.' });
    /* ☠️ 2026-10-26 — 상한이 1,200 이었다. 대화가 길면 위에서부터 옮기다 상한에 걸려
         **가장 최근 말풍선(보통 핵심 요청)이 잘렸고**, 알리지도 않았다(사용자 신고:
         '제공한 내용이 반영 안 될 때가 있다'). 상한을 올리고 잘렸는지 기록한다. */
    var out = await callClaude({ model: getModel(), max_tokens: 3000, system: sys, messages: [{ role: 'user', content: content }] });
    transcribeImages.cut = !!ClaudeAI.lastTruncated;
    return String(out || '').trim();
  }
  ClaudeAI.transcribeImages = transcribeImages;

  /* ★ 2026-10-26 — 일정 분석에 넘길 업종 목록과 '지금 업종'.
       업종이 1개뿐이면 고를 게 없으니 판정 규칙을 붙이지 않는다. */
  function _schedIndustries() {
    var names = [], cur = '';
    try {
      if (window.Profiles && Profiles.list) {
        Profiles.list().forEach(function (p) {
          var n = p && String(p.name || '').trim();
          if (n && names.indexOf(n) < 0) names.push(n);
        });
        var c = Profiles.current && Profiles.current();
        cur = (c && String(c.name || '').trim()) || '';
      }
    } catch (e) {}
    return { names: names, cur: cur };
  }

  // ── 문자/이미지 → 일정 JSON 추출 ──
  async function extractSchedule(opts) {
    opts = opts || {};
    var text = (opts.text || '').trim();
    var images = opts.images || [];
    if (!text && !images.length) throw new Error('문자 또는 이미지를 입력해주세요');

    /* ☠️ 2026-10-26 — 예전엔 역할 문구를 '지금 업종'으로 채웠다(indFill('{업종} 기사의 일정 비서')).
         그러자 지금 에어컨 청소가 선택돼 있으면 선반 설치 문자를 넣어도 AI 가 작업대상을
         에어컨 쪽 표현으로 바꿔 적었다(사용자 신고). 역할은 업종 중립으로 두고,
         업종은 아래 [업종 판정] 규칙으로 '내용을 보고' 고르게 한다. */
    var _ind = _schedIndustries();
    var sys = '당신은 현장 작업 기사의 일정 비서입니다. 입력된 문자 텍스트 또는 문자 대화 스크린샷(이미지)에서 작업 일정 정보를 추출해 JSON 객체 하나만 출력하세요.\n' +
      '키: date(YYYY-MM-DD), startTime(HH:MM 24시간), endTime(HH:MM), name(고객 이름), apt(현장/건물/아파트명), unit(동호수), target(작업대상 — 입력에 적힌 품목·수량 표현 그대로), phone, address(도로명/지번 주소), price(숫자만), memo.\n' +
      '\n' +
      /* ★ 2026-09-07 name 추가 — 폼에 고객명 칸이 생긴 뒤에도(2026-08-30) 이 프롬프트에 키가 없어
           AI 가 이름을 아예 안 내놨다(사용자 신고: "분석한 내용에 고객명이 있어도 안 들어간다"). */
      '[고객명(name) 규칙]\n' +
      '- 사람 이름만 넣는다. "홍길동님", "김 사장님", "이과장님", "박씨" 처럼 호칭이 붙어 있으면 호칭(님/씨/사장님/과장님/고객님/기사님)을 떼고 이름만 남긴다 → "홍길동", "김", "이과장" 이 아니라 성+이름이 온전할 때만 그대로, 성만 있으면 성만.\n' +
      '- 텍스트에 "[발신자: 홍길동]" 줄이 있으면 그 이름을 name 으로 쓴다(다른 이름이 본문에 더 뚜렷하게 나오면 그쪽을 우선).\n' +
      '- 본문에서 "○○○입니다", "저는 ○○○인데요", "예약자 ○○○", "고객명 ○○○" 처럼 스스로 밝힌 이름을 찾는다.\n' +
      '- 건물·단지·상가·회사 이름(apt 에 들어갈 값)이나 우리 업체 이름·기사 이름은 절대 name 에 넣지 않는다.\n' +
      '- 사람 이름을 못 찾으면 반드시 빈 문자열("")로 둔다. 지어내지 말 것.\n' +
      '예시) "[발신자: 김영수] 내일 2시 행복아파트 101동 502호 청소요" → name:"김영수", apt:"행복아파트", unit:"101동 502호"\n' +
      '예시) "안녕하세요 박민정입니다 우미2차 203동 602호 점검 부탁드려요" → name:"박민정", apt:"우미2차", unit:"203동 602호"\n' +
      '\n' +
      '[apt·unit·address 구분 규칙 — 가장 중요, 4단계로 판단]\n' +
      '1) 먼저 도로명주소·지번주소를 찾는다: "○○로 123", "○○길 45", "○○동 123-4"처럼 "로/길" 또는 "동"+숫자 뒤에 지번이 오는 형태는 address에 넣고, apt·unit에는 포함하지 않는다.\n' +
      '2) 아파트 단지명의 "차수"(1차, 2차, 3차 등)는 그 단지 고유 이름의 일부다. 반드시 앞 이름과 붙여서 apt에 통째로 넣는다(예: "우미2차", "래미안3차"). 절대로 숫자만 떼어 unit으로 보내지 않는다.\n' +
      '3) apt: 1)의 도로명주소를 제외한, 건물/단지/상가/회사의 고유 이름만. "○○아파트", "○○빌라", "○○타운"+차수, "○○오피스텔", "○○빌딩", "○○점"처럼 이름 자체. 동(棟)/호수/층 숫자는 apt에 넣지 않는다(단, 2)의 차수는 예외로 apt에 포함).\n' +
      '4) unit: 그 건물 안에서의 세부 위치. "101동 502호", "502호", "3층 소마사무실"처럼 동(棟)·호수·층 숫자가 들어간 부분만. 단지명·차수·도로명주소는 unit에 넣지 않는다.\n' +
      '- 건물명 없이 동호수만 있으면 apt는 빈 문자열("")로 두고 unit에 동호수 전체를 넣는다.\n' +
      '- 이름과 동호수가 띄어쓰기 없이 붙어 있어도(예: "행복아파트101동502호") 이름 부분과 숫자+동/호 부분을 분리해서 각각 apt/unit에 넣는다.\n' +
      '예시) "행복아파트 101동 502호 벽걸이 청소" → address:"", apt:"행복아파트", unit:"101동 502호"\n' +
      '예시) "101동 502호 스탠드 설치" → address:"", apt:"", unit:"101동 502호"\n' +
      '예시) "라이프타워 3층 소마사무실 시스템에어컨" → address:"", apt:"라이프타워", unit:"3층 소마사무실"\n' +
      '예시) "경기대로 1188 우미2차 203동 602호 시스템에어컨 점검" → address:"경기대로 1188", apt:"우미2차", unit:"203동 602호"\n' +
      '\n' +
      '[전화번호 규칙 — 최우선] 텍스트에 "[연락처: ...]" 줄이 있으면 그 번호를 반드시 phone 값으로 사용한다. 이 형식이 아니어도 텍스트 안에 010으로 시작하는 번호가 보이면 절대 비우지 말고 phone에 채운다.\n' +
      '\n' +
      /* ★ 2026-10-26 — 칸에 안 맞는 내용을 둘 곳이 없어 AI 가 버리던 것을 memo 로 모은다 */
      '[내용 보존 규칙 — 매우 중요]\n' +
      '- target·memo 는 입력에 적힌 표현을 그대로 살린다. 업종에 맞춰 다른 말로 바꾸거나, 입력에 없는 품목·작업을 추가하지 않는다.\n' +
      '- 위 칸 어디에도 들어가지 않은 고객 요청·특이사항(주차, 출입 방법, 실외기·설치 위치, 자재, 일정 조건, 추가 요청 등)은 하나도 버리지 말고 memo 에 모두 적는다. 여러 개면 줄바꿈으로 나눈다.\n' +
      '- 대화가 여러 번 오간 경우 가장 마지막에 확정된 날짜·시간·내용을 기준으로 한다.\n' +
      '\n' +
      (_ind.names.length > 1
        ? '[업종(industry) 판정]\n' +
          '- 키 industry 를 추가한다. 값은 아래 목록 중 입력 내용에 맞는 이름 하나를 글자 그대로 적는다: ' + _ind.names.map(function (n) { return '"' + n + '"'; }).join(', ') + '\n' +
          '- 지금 앱에 선택된 업종' + (_ind.cur ? '("' + _ind.cur + '")' : '') + '은 참고일 뿐이다. 입력 내용이 다른 업종의 일이면 내용 쪽 업종을 고른다.\n' +
          '- 내용만으로 판단할 수 없으면 빈 문자열("")로 둔다. 목록에 없는 이름은 만들지 않는다.\n' +
          '\n'
        : '') +
      '모르는 값은 빈 문자열("")로, price는 모르면 0. 상대적 날짜(오늘/내일/모레/요일)는 오늘(' + today() + ') 기준으로 계산. 연도가 없으면 올해로. 스크린샷이면 대화 내용을 읽어 고객이 요청한 작업 정보를 추출.\n' +
      '입력이 이미지(캡처)일 때는 _src 키를 추가로 넣으세요: 스크린샷에서 읽은 고객 요청 핵심을 한 줄 텍스트로 옮겨 담습니다(예: "내일 2시 행복아파트 101동 502호 벽걸이 2대 청소 010-1234-5678"). 이는 학습용이며 일정 필드가 아닙니다. 텍스트로 입력된 경우엔 _src를 생략하세요.\n' +
      '코드펜스나 설명 없이 순수 JSON만 출력하세요.';

    // OCR 우선: 캡처 이미지는 먼저 '글자만 정확히' 전사한 뒤, 그 텍스트로 일정을 구조화한다
    var fromImage = images.length > 0;
    var ocrText = '';
    if (fromImage) {
      try { ocrText = await transcribeImages(images); } catch (e) { ocrText = ''; }
      var ocrCut = !!(ocrText && transcribeImages.cut);
    }
    var srcText = [text, ocrText].filter(Boolean).join('\n').trim();

    /* ★ 2026-11-12 예시는 '이번 입력과 비슷한 것'을 고르므로 글자를 다 읽은(OCR) 뒤에 붙인다 */
    var _indRanked = (_ind.names.length > 1) ? _similarInd(srcText) : [];
    sys += buildIndHints(_indRanked);
    sys += buildFewShot(srcText);

    /* 사용자 지침 (일정 분석 전용 — 설정/분석창에서 편집)
       ☠️ 과거 교정 예시(buildFewShot) **뒤**에 붙인다. 예시가 정답처럼 보여서
          앞에 두면 지침이 예시에 밀린다. 위 본문에 '[전화번호 규칙 — 최우선]' 처럼
          최우선이라고 적힌 대목도 있어, 자리와 머리말을 같이 고쳐야 이긴다. */
    try {
      var _schedGuide = getChGuide('schedule');
      if (_schedGuide) sys += '\n\n' + userGuideHead([EX_JSON]) + '\n\n' + _schedGuide;
    } catch (e) {}

    var contentArr = [];
    if (fromImage && !ocrText) {
      // 전사 실패 시에만 이미지를 직접 첨부(구버전 방식으로 폴백)
      images.forEach(function (im) {
        contentArr.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } });
      });
      var ask0 = '위 스크린샷에서 일정 정보를 추출해 JSON으로만 출력하세요.';
      contentArr.push({ type: 'text', text: text ? (text + '\n\n' + ask0) : ask0 });
    } else {
      var ask1 = (fromImage ? '아래 내용(캡처에서 읽은 문자)' : '아래 문자') + '에서 일정 정보를 추출해 JSON으로만 출력하세요.';
      contentArr.push({ type: 'text', text: srcText + '\n\n' + ask1 });
    }

    var out = await callClaude({ system: sys, max_tokens: 1200, messages: [{ role: 'user', content: contentArr }] });   // ★ 2026-10-26 800→1200: memo 가 길어지면 JSON 이 잘려 분석 실패가 났다
    var m = out.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('일정 정보를 찾지 못했습니다');
    var obj = JSON.parse(m[0]);
    // 전화번호 안전망: AI가 놓쳐도 원문(OCR 포함)에서 정규식으로 재확인해 채운다 (학습에 의존하지 않는 기본기능)
    if (!obj.phone) {
      var _pm = srcText.match(/\[연락처:\s*([\d.\-\s]+)\]/) || srcText.match(/01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}/);
      if (_pm) {
        var _pnum = (_pm[1] || _pm[0]).replace(/[^\d]/g, '');
        if (_pnum.length >= 9) obj.phone = _pnum.replace(/(\d{3})(\d{3,4})(\d{4})/, '$1-$2-$3');
      }
    }
    /* 고객명 안전망 (2026-09-07) — AI 가 비워도 전사문의 [발신자: ] 줄에서 되살린다.
       ⚠️ 저장된 이름 대신 번호가 표시된 화면도 있어서, 숫자로만 된 값은 이름이 아니다. */
    /* ★ 2026-11-12 AI 가 주소칸에 단지명을 그대로 넣었으면 주소가 없는 것으로 본다.
         (예전 학습 기록이 이렇게 가르쳤다) 일정추가 창이 주소가 비면 단지명을 넣으므로 화면은 같다. */
    if (obj.address && obj.apt && String(obj.address).trim() === String(obj.apt).trim()) obj.address = '';
    obj.name = _cleanName(obj.name);
    if (!obj.name) {
      var _nm = srcText.match(/\[발신자:\s*([^\]\n]{1,20})\]/);
      if (_nm) obj.name = _cleanName(_nm[1]);
    }
    /* ★ 2026-10-26 업종 — AI 가 고른 이름을 내 업종 id 로 바꿔 일정추가 창에 넘긴다.
         못 고르거나 목록에 없는 이름이면 profileId 를 비워 둔다 → 창은 예전처럼 지금 업종으로 열린다. */
    obj.industry = String(obj.industry || '').trim();
    if (!obj.industry) obj.industry = _indFallback(_indRanked);   // ★ 2026-11-12 학습 기록 안전망
    obj.profileId = '';
    if (obj.industry) {
      try {
        var _hit = (window.Profiles && Profiles.matchByName) ? Profiles.matchByName(obj.industry) : null;
        if (_hit) { obj.profileId = _hit.id; obj.industry = String(_hit.name || '').trim(); }
        else obj.industry = '';
      } catch (e) { obj.industry = ''; }
    }
    if (fromImage && ocrCut) obj._ocrCut = true;
    // 학습 소스: 이미지였으면 전사 텍스트를 원본으로 사용(다음 분석 few-shot 정확도↑)
    if (fromImage && srcText) obj._src = srcText;
    try { if (window.Subs) Subs.consumeAI('sched'); } catch (e) {}  // ★ 구독: 1회 차감
    return obj;
  }
  ClaudeAI.extractSchedule = extractSchedule;

  // ── 블로그: 지침/모델 저장 ──
  var GUIDE_LS = 'claude_blog_guideline';
  var BLOGMODEL_LS = 'claude_blog_model';
  var DEFAULT_BLOG_MODEL = 'claude-sonnet-4-6';
  function getGuide() { try { return localStorage.getItem(GUIDE_LS) || ''; } catch (e) { return ''; } }
  function setGuide(v) { try { localStorage.setItem(GUIDE_LS, v || ''); } catch (e) {} }
  function getBlogModel() { try { return localStorage.getItem(BLOGMODEL_LS) || DEFAULT_BLOG_MODEL; } catch (e) { return DEFAULT_BLOG_MODEL; } }
  function setBlogModel(v) { try { localStorage.setItem(BLOGMODEL_LS, v || DEFAULT_BLOG_MODEL); } catch (e) {} }

  // dataURL → 리사이즈 base64 (블로그 사진용, 비용 절감)
  function dataUrlToResizedBase64(durl, maxDim, quality) {
    maxDim = maxDim || 1024;
    return new Promise(function (resolve) {
      try {
        var img = new Image();
        img.onload = function () {
          var w = img.width, h = img.height, scale = Math.min(1, maxDim / Math.max(w, h));
          var nw = Math.max(1, Math.round(w * scale)), nh = Math.max(1, Math.round(h * scale));
          var cv = document.createElement('canvas'); cv.width = nw; cv.height = nh;
          cv.getContext('2d').drawImage(img, 0, 0, nw, nh);
          var out = cv.toDataURL('image/jpeg', quality || 0.82);
          resolve({ media_type: 'image/jpeg', data: out.split(',')[1] });
        };
        img.onerror = function () { resolve(null); };
        img.src = durl;
      } catch (e) { resolve(null); }
    });
  }

  // 현재 작업탭에 열린 작업에서 대표 사진 수집(호수당 전 1·후 1)
  /* ★ 2026-12-12 사진 고르기를 바꿨다.
       ☠️ 예전엔 호실마다 작업 전 1장·작업 후 1장(맨 앞 것)만 보냈고, 사진마다 이름표가 없었다.
          AI 는 어느 사진이 어느 호실의 전/후인지 모른 채 '전반적으로 깨끗해졌다' 수준으로만 썼다.
       → 호실마다 전·후·특이사항을 돌아가며 고르고(같은 종류는 처음 것 → 마지막 것 순),
         사진마다 「101호 · 작업 전 2/5」 같은 이름표를 붙여 넘긴다.
       ⚠️ 장수를 늘리면 요금이 는다(1024px 한 장 ≈ 입력 1,400토큰). 상한 8장. */
  function _pxUrl(px) {
    var d = (typeof px === 'string') ? px : (px && (px.dataUrl || px.thumbDataUrl));
    return (d && d.indexOf('data:image') === 0) ? d : '';
  }
  /* ★★ 2026-12-13 사진 ↔ 마커 짝 맞추기 (사용자 신고)
       "설명에 아래 사진이 마무리된 전경이라고 되어 있는데 사진은 세척 후 사진이야"
       ☠️ 원인 두 가지:
          ① 본문 마커 (사진: 🟢 작업 후 2) 의 번호는 **작업 전체에서 그 종류의 2번째 사진**이다
             (preview.js collect 순서: 호실 순서대로 전 → 후 → 특이사항). 그런데 AI 에게 보낸 사진
             이름표는 「거실 · 작업 후 2/5」(호실 안 번호)라, AI 는 어느 사진이 어느 마커인지 몰랐다.
          ② 마커는 최대 12개인데 사진은 8장만 보냈다. 못 본 마커 자리에서 AI 가
             "작업이 끝난 뒤 본체 외관 전경" 같은 내용을 지어냈다.
       → 사진마다 「이 사진 = (사진: 🟢 작업 후 2) 자리」를 이름표에 적는다.
         마커가 있는 사진을 먼저 보내고, 보내지 못한 마커는 목록으로 알려 "추측하지 말 것"을 붙인다.
       ⚠️ 번호 매기는 순서를 preview.js collect() 와 반드시 같게 유지할 것. */
  function _pxUrl(px) {
    var d = (typeof px === 'string') ? px : (px && (px.dataUrl || px.thumbDataUrl));
    return (d && d.indexOf('data:image') === 0) ? d : '';
  }
  var _KIND_TX = { before: '작업 전', after: '작업 후', special: '특이사항' };
  function markerOf(kind, n) { return '(사진: ' + MARK_EMO[kind] + ' ' + _KIND_TX[kind] + ' ' + n + ')'; }
  /* 작업의 모든 사진을 preview.js 와 같은 순서로 늘어놓고, 마커 번호를 붙인다 */
  function photoListWithMarkers(counts) {
    var all = [], seen = { before: 0, after: 0, special: 0 };
    try {
      (units || []).forEach(function (u, ui) {
        if (!u) return;
        var nm = String(u.name || ('작업 ' + (ui + 1)));
        var push = function (px, kind, label) {
          seen[kind]++;
          var n = seen[kind];
          all.push({ url: _pxUrl(px), px: px, kind: kind, unit: ui, label: label,
                     marker: (counts && n <= (counts[kind] || 0)) ? markerOf(kind, n) : '' });
        };
        (u.before || []).forEach(function (px, i, arr) { push(px, 'before', nm + ' · 작업 전 ' + (i + 1) + '/' + arr.length); });
        (u.after || []).forEach(function (px, i, arr) { push(px, 'after', nm + ' · 작업 후 ' + (i + 1) + '/' + arr.length); });
        (u.specials || []).forEach(function (s0) {
          if (!s0) return;
          var d = String(s0.desc || '').trim();
          ((s0.photos) || []).forEach(function (px) { push(px, 'special', nm + ' · 특이사항' + (d ? ' — ' + d.slice(0, 40) : '')); });
        });
      });
    } catch (e) {}
    return all;
  }
  /* counts: 마커 개수 {before, after, special} — 블로그(마커 있음)일 때만. 없으면 예전처럼 고르게. */
  async function collectWorkImages(maxN, counts, dim) {
    maxN = maxN || 8;
    var all = photoListWithMarkers(counts);
    /* 호실·종류별 줄을 만들고, 줄 안은 처음 것 → 마지막 것 → 가운데 순서 */
    function lanesOf(items) {
      var map = {}, keys = [];
      items.forEach(function (x) {
        var k = x.unit + '|' + x.kind;
        if (!map[k]) { map[k] = []; keys.push(k); }
        map[k].push(x);
      });
      return keys.map(function (k) {
        var ok = map[k], ord = [];
        if (ok.length) ord.push(ok[0]);
        if (ok.length > 1) ord.push(ok[ok.length - 1]);
        for (var i = 1; i < ok.length - 1; i++) ord.push(ok[i]);
        return ord;
      });
    }
    function roundRobin(lanes, out) {
      var more = true;
      for (var r = 0; more && out.length < maxN; r++) {
        more = false;
        for (var li = 0; li < lanes.length && out.length < maxN; li++) {
          if (lanes[li][r]) { out.push(lanes[li][r]); more = true; }
        }
      }
    }
    /* 작업을 열자마자 글을 만들면 아직 읽는 중인 사진이 있다 — 파일이 있으면 여기서 읽는다 (2026-12-24) */
    var withUrl = all.filter(function (x) { var p = x.px; return x.url || (p && typeof p === 'object' && (p.fileHandle || (p._workDir && p.fileName))); });
    var picks = [];
    /* 마커가 있는 사진 먼저 — AI 가 설명을 쓰는 자리는 그 사진들이다 */
    roundRobin(lanesOf(withUrl.filter(function (x) { return x.marker; })), picks);
    roundRobin(lanesOf(withUrl.filter(function (x) { return !x.marker; })), picks);
    var out = [];
    for (var j = 0; j < picks.length; j++) {
      var _u = picks[j].url || await resolveDataUrl(picks[j].px);
      var im = _u ? await dataUrlToResizedBase64(_u, dim || 1024) : null;
      if (im) { im.label = picks[j].label; im.marker = picks[j].marker; out.push(im); }
    }
    /* 보내지 못한 마커 — AI 가 내용을 지어내지 않게 따로 알린다 */
    var sentMk = {};
    out.forEach(function (im) { if (im.marker) sentMk[im.marker] = 1; });
    out.unseenMarkers = all.filter(function (x) { return x.marker && !sentMk[x.marker]; })
      .map(function (x) { return x.marker + ' — ' + x.label; });
    return out;
  }

  /* ═══════════════════════════════════════════════════════════
     사진 배치 마커 — 2026-09-01
     왜: 지금까지 지침이 (사진: 작업 전) (사진: 작업 후) 두 개만 만들게 했다.
         그래서 post.html 이 그 두 자리에 같은 종류 사진을 **전부 몰아넣어**,
         사진 10장이면 "글 → 전 5장 덩어리 → 글 → 후 5장 덩어리"가 됐다
         (사용자 지적 2026-09-01: "사진 수량에 맞게 본문 사이사이에 넣어달라").
     무엇: 실제 사진 장수를 세어, 장수만큼 **번호가 붙은 마커**를 만들게 한다.
           (사진: 작업 전 1) (사진: 작업 후 1) (사진: 작업 전 2) …
           → post.html 은 마커 하나당 사진 한 장만 넣는다.
     ⚠️ 마커는 PC 링크(post.html)에서만 자동으로 사진으로 바뀐다.
        모바일은 본문 중간에 사진을 자동으로 못 넣으므로 사용자가 손으로 끼워 넣는데,
        그때 마커가 '여기에 어느 사진' 인지 알려주는 표시가 된다 → **지우지 않고 그대로 둔다**(사용자 결정 2026-09-01).
     ═══════════════════════════════════════════════════════════ */

  /* 현재 작업에 실제로 붙어 있는 사진 장수 (AI 에게 넘기는 이미지 6장 제한과는 별개 —
     여기는 '마커를 몇 개 만들지'를 정하는 수치라 전량을 센다) */
  function photoInventory() {
    var inv = { before: 0, after: 0, special: 0, total: 0 };
    try {
      (units || []).forEach(function (u) {
        if (!u) return;
        inv.before += (u.before || []).length;
        inv.after += (u.after || []).length;
        (u.specials || []).forEach(function (sp) { inv.special += ((sp && sp.photos) || []).length; });
      });
    } catch (e) {}
    inv.total = inv.before + inv.after + inv.special;
    return inv;
  }
  ClaudeAI.photoInventory = photoInventory;

  /* 사진이 너무 많으면 글이 사진 도배가 된다 — 본문에 흩을 상한 */
  var MARK_MAX = 12;

  /* ★ 2026-09-01 마커 이모지 (사용자 요청) — 모바일에서 사진을 손으로 끼워 넣을 때
       긴 글 속에서 자리를 눈으로 빨리 찾기 위한 표시. 종류마다 색이 달라야 쓸모가 있다.
     ⚠️ site/post.html 의 마커 해석은 라벨의 '전/후/특이' 글자만 보므로 이모지가 있어도 그대로 동작한다.
        (이모지를 바꿔도 post.html 은 고칠 필요 없다) */
  var MARK_EMO = { before: '🔴', after: '🟢', special: '⚠️' };

  /* 인벤토리 → AI 에게 줄 '마커 배치 규칙' 문자열 */
  /* 본문에 넣을 마커 개수 — 상한을 넘으면 종류별 비율을 유지하며 줄인다(최소 1장씩은 남긴다) */
  function markCounts(inv) {
    if (!inv || !inv.total) return null;
    var b = inv.before, a = inv.after, s = inv.special, tot = inv.total;
    if (tot > MARK_MAX) {
      var sc = MARK_MAX / tot;
      b = b ? Math.max(1, Math.round(b * sc)) : 0;
      a = a ? Math.max(1, Math.round(a * sc)) : 0;
      s = s ? Math.max(1, Math.round(s * sc)) : 0;
    }
    return { before: b, after: a, special: s };
  }
  function photoMarkGuide(inv) {
    var _mc = markCounts(inv);
    if (!_mc) return '';
    var b = _mc.before, a = _mc.after, s = _mc.special;
    var mk = function (emo, label, n) {
      var out = [];
      for (var i = 1; i <= n; i++) out.push('(사진: ' + emo + ' ' + label + ' ' + i + ')');
      return out.join(' ');
    };
    var L = [];
    L.push('[사진 배치 규칙 — 다른 어떤 지침보다 우선한다]');
    L.push('이 작업에는 본문에 넣을 사진이 ' + (b + a + s) + '장 있습니다'
      + ' (작업 전 ' + b + '장, 작업 후 ' + a + '장' + (s ? ', 특이사항 ' + s + '장' : '') + ').');
    L.push('- 아래 마커를 하나도 빠뜨리지 말고, 각각 정확히 한 번씩만 본문에 넣으세요. 개수를 늘리거나 줄이지 마세요.');
    L.push('- 이모지(' + MARK_EMO.before + '작업 전 / ' + MARK_EMO.after + '작업 후 / ' + MARK_EMO.special + '특이사항)까지 그대로 옮겨 적으세요. 글에서 사진 자리를 눈으로 찾는 표시입니다.');
    if (b) L.push('  · ' + mk(MARK_EMO.before, '작업 전', b));
    if (a) L.push('  · ' + mk(MARK_EMO.after, '작업 후', a));
    if (s) L.push('  · ' + mk(MARK_EMO.special, '특이사항', s));
    L.push('- 마커는 반드시 **한 줄에 하나만** 적고, 앞뒤로 빈 줄을 두어 문단과 문단 사이에 놓습니다.');
    L.push('- 마커를 한자리에 몰아 붙이지 마세요. 마커와 마커 사이에는 최소 2~3문장 이상의 글이 있어야 합니다.');
    L.push('- 작업 전 사진을 다 쓴 뒤에 작업 후 사진을 쓰는 식으로 두 덩어리로 나누지 말고, 이야기 흐름(현장 도착 → 문제 확인 → 작업 과정 → 결과 → 마무리)에 맞게 전·후 사진을 번갈아 섞어 배치하세요.');
    /* ★ 2026-12-13 — 사진 설명은 이름표로 짝지어 준 사진에서만. 짐작으로 쓰면 틀린다(사용자 신고). */
    L.push('- 첨부한 사진마다 [사진 n] 이름표에 「이 사진 = (사진: … n) 자리」가 적혀 있습니다. 마커 앞뒤 문장에서 사진을 설명할 때는 **그 마커와 짝지어진 사진에 실제로 보이는 것만** 적으세요.');
    L.push('- 짝지어진 사진이 없는 마커는 무엇이 찍혔는지 추측해 설명하지 마세요. 앞뒤 문장은 작업 과정 이야기만 하고, 사진 내용은 말하지 않습니다.');
    L.push('- 「작업 후」 사진은 세척·수리한 부품을 가까이 찍은 사진인 경우가 많습니다. 사진에 보이지 않으면 「완성된 모습」, 「외관 전경」이라고 쓰지 마세요.');
    L.push('- [추천 제목] 블록 안, 본문 제목 줄, 맨 마지막 해시태그 줄에는 마커를 넣지 마세요.');
    L.push('- 위 형식 외의 사진 표기((사진), [사진1], [PHOTO_1] 등)는 쓰지 마세요.');
    return L.join('\n');
  }

  /* ── 마커 바로잡기 (2026-09-08 사용자 신고) ───────────────────────────────
     "참고용과 블로그앱에 복사해 붙인 텍스트가 달라. 블로그 앱 쪽에는
      (사진: 작업 전) (사진: 작업 후) 이렇게밖에 없어"

     ☠️ 원인은 AI 다. 위 배치 규칙이 '(사진: 🔴 작업 전 1)' 로 적으라고 해도, 모델이
        이모지와 번호를 빼고 '(사진: 작업 전)' 으로만 적는 일이 잦다. 그런데 참고 화면은
        **사진 목록에서 이름을 계산해** 붙이므로 늘 완전한 모양을 보여 준다.
        → 두 글자가 달라 사장님이 블로그에서 짝을 맞출 수가 없었다.

     ☠️ 번호가 없으면 사고가 하나 더 있다. (사진: 작업 전) 이 두 번 나오면 둘이
        글자까지 똑같아서, 어느 쪽에 어느 사진을 넣어야 하는지 알 길이 없다.

     → 부탁만 하지 말고 **받은 글을 우리가 고친다.** 종류(전/후/특이)만 읽어 내면
       번호는 나온 순서대로 우리가 매기면 된다. 사진보다 마커가 많으면 남는 마커는
       지운다(넣을 사진이 없는 자리는 블로그에서 그냥 지저분한 글자다).
     ⚠️ 종류를 못 읽는 마커는 손대지 않는다 — 우리가 뜻을 지어내면 안 된다.
     ⚠️ 번호는 preview.js·site/post.html 의 takeKindNth(종류, n) 와 같은 축이다.
        여기서 매기는 순서를 바꾸면 화면과 실제 자리가 어긋난다. */
  var MARK_LB = { before: '작업 전', after: '작업 후', special: '특이사항' };
  function normalizeMarkers(text, inv) {
    if (!text) return text;
    inv = inv || photoInventory();
    var cap = { before: inv.before || 0, after: inv.after || 0, special: inv.special || 0 };
    var n = { before: 0, after: 0, special: 0 };
    var out = String(text).replace(/[\(（]\s*(?:사진|이미지)\s*[:：\-]?\s*([^)）]*)[\)）]/g,
      function (whole, label) {
        var s2 = String(label || '');
        var k = /후/.test(s2) ? 'after'
              : /전/.test(s2) ? 'before'
              : /특이|추가|기타/.test(s2) ? 'special' : '';
        if (!k) return whole;               // 종류를 못 읽었다 — 그대로 둔다
        if (n[k] >= cap[k]) return '';      // 넣을 사진이 없는 마커는 지운다
        n[k] += 1;
        return '(사진: ' + MARK_EMO[k] + ' ' + MARK_LB[k] + ' ' + n[k] + ')';
      });
    /* 마커를 지우면 그 줄이 빈 줄로 남는다 — 빈 줄이 세 개 이상 겹치면 두 개로 줄인다 */
    return out.replace(/\n{3,}/g, '\n\n');
  }
  ClaudeAI.normalizeMarkers = normalizeMarkers;

  /* ── 추천 제목 3개를 글 맨 위에 (사용자 요청 2026-09-08) ──────────────────
     "글을 생성할 때 처음에 추천제목으로, 그 아래 추천하는 제목 3가지를 나열하고,
      그 아래부터 본문을 넣어줘. 사용자가 그중 하나를 선택해서 제목으로 붙여넣기 하면 되니까"

     ☠️ 왜 필요했나 — 네이버 블로그 앱은 공유로 받은 제목(EXTRA_SUBJECT)을 안 읽는다.
        그래서 제목 칸은 사장님이 손으로 채워야 하는데, 매번 좋은 제목을 지어내는 게 일이다.
        글을 만들 때 같이 지어 두면 고르기만 하면 된다. 따로 부르는 게 아니라 본문과
        한 번에 나오므로 **추가 요금이 없다**.
     ⚠️ 사용자 결정(2026-09-08): 이 블록은 **복사할 때도 그대로 둔다.**
        (물어봤고 "글에 그대로 두기" 를 골랐다 — 블로그 본문에서 직접 지운다)
        나중에 "본문에 안 담기게 해달라" 로 바뀌면, 복사·공유·PC링크 세 곳에서 걷어내면 된다.
     ⚠️ 제목 규칙은 찍고쓰다 ai.js generateTitles 와 같은 원칙이다 — 한쪽만 고치지 말 것.
     ☠️ 순위를 보장한다고 쓰지 말 것. 검색 규칙은 공개돼 있지도, 고정돼 있지도 않다.
        우리가 하는 건 '널리 통하는 원칙'을 따른 후보 셋을 주는 것뿐이고, 고르는 건 사장님이다. */
  var TITLE_BLOCK_GUIDE = [
    '[글의 맨 처음 — 추천 제목]',
    '본문을 쓰기 전에, 글 맨 위에 아래 형식 그대로 추천 제목 세 개를 먼저 적으세요.',
    '',
    '추천 제목',
    '1. (제목 후보)',
    '2. (제목 후보)',
    '3. (제목 후보)',
    '',
    '그 다음 빈 줄을 하나 두고 본문을 시작합니다.',
    '- 제목은 25~32자. 너무 길면 검색 결과에서 뒤가 잘립니다.',
    '- 지역명과 업종·작업 키워드를 앞쪽에 둡니다. 뒤로 갈수록 검색 가중치가 낮습니다.',
    '- 사람들이 실제로 검색창에 치는 말로 씁니다.',
    '- 세 개를 서로 다른 각도로: ①지역+업종 키워드 중심 ②본문의 구체적인 사실 중심 ③후기 성격',
    '- 과장·낚시·특수문자 남발은 하지 않습니다. 저품질로 걸리면 검색에서 아예 빠집니다.',
    '- 본문에 없는 내용을 제목에 넣지 않습니다.',
    '- 번호와 마침표(1. 2. 3.)만 붙이고 따옴표·설명은 붙이지 마세요.',
    '- 본문 안에서 이 세 제목을 다시 언급하지 마세요.'
  ].join('\n');

  // 현재 작업 메타 텍스트
  function currentWorkMeta() {
    var g = function (id) { var el = document.getElementById(id); return el ? (el.value || '') : ''; };
    var apt = g('aptName'), date = g('workDate'), worker = g('workerName');
    var isFac = (typeof currentWorkType !== 'undefined' && currentWorkType === 'facility');
    var lines = [];
    lines.push('현장/작업명: ' + (apt || '(미입력)'));
    if (date) lines.push('작업일: ' + date);
    if (worker) lines.push('작업자: ' + worker);
    lines.push('작업유형: ' + (isFac ? '공용시설' : '가정용'));
    try {
      (units || []).forEach(function (u) {
        var c = u.customer || {};
        var seg = '- ' + (u.name || '');
        if (c.workTarget) seg += ' / 작업대상: ' + c.workTarget;
        if (c.price) seg += ' / 가격: ' + c.price;
        if (c.memo) seg += ' / 메모: ' + c.memo;
        seg += ' / 사진 전' + ((u.before || []).length) + '·후' + ((u.after || []).length);
        lines.push(seg);
        /* ★ 2026-12-12 특이사항을 글 재료로 넘긴다.
             ☠️ 지금까지 특이사항(현장에서 발견한 문제·설명)이 글 작성에 한 줄도 안 들어갔다.
                사람이 쓴 글처럼 보이게 하는 가장 좋은 재료가 그것인데, 빠진 자리를 AI 가
                일반적인 설명으로 채웠다. */
        (u.specials || []).forEach(function (sp) {
          if (!sp) return;
          var d = String(sp.desc || '').trim();
          var np = ((sp.photos) || []).length;
          if (!d && !np) return;
          lines.push('  · 특이사항: ' + (d || '(설명 없음)') + (np ? ' (사진 ' + np + '장)' : ''));
        });
      });
    } catch (e) {}
    try {
      if (isFac && typeof facilityCustomer !== 'undefined' && facilityCustomer) {
        if (facilityCustomer.workTarget) lines.push('시설 작업대상: ' + facilityCustomer.workTarget);
        if (facilityCustomer.memo) lines.push('시설 메모: ' + facilityCustomer.memo);
      }
    } catch (e) {}
    return { apt: apt, text: lines.join('\n') };
  }

  // ── 글작성 채널 설정 (네이버/당근/인스타/페북/견적서) ──
  /* ── 채널 대표 아이콘 (2026-08-09) ─────────────────
     이모지(📝🥕📸👍)는 기기·OS마다 모양이 달라 브랜드로 안 읽혔다.
     인라인 SVG로 각 서비스의 대표 아이콘을 직접 그린다. */
  var CH_SVG = {
    naver: '<rect width="24" height="24" rx="6.5" fill="#03C75A"/>'
         + '<path d="M7.6 5.4v13.2" stroke="#fff" stroke-width="2.7" stroke-linecap="round"/>'
         + '<circle cx="12.1" cy="14.4" r="3.7" fill="none" stroke="#fff" stroke-width="2.7"/>'
         + '<path d="M18.9 9.9v8.7" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>',
    daangn: '<rect width="24" height="24" rx="6.5" fill="#FF6F0F"/>'
          + '<ellipse cx="10.4" cy="7.3" rx="2.15" ry="1.55" fill="#00A05B" transform="rotate(-28 10.4 7.3)"/>'
          + '<ellipse cx="13.3" cy="6.5" rx="2.35" ry="1.65" fill="#00A05B" transform="rotate(18 13.3 6.5)"/>'
          + '<circle cx="12" cy="14.4" r="6.1" fill="#fff"/>'
          + '<circle cx="12" cy="14.4" r="2.55" fill="#FF6F0F"/>',
    insta: '<defs><linearGradient id="acIg" x1="0" y1="1" x2="1" y2="0">'
         + '<stop offset="0" stop-color="#FEDA75"/><stop offset=".35" stop-color="#FA7E1E"/>'
         + '<stop offset=".6" stop-color="#D62976"/><stop offset=".85" stop-color="#962FBF"/>'
         + '<stop offset="1" stop-color="#4F5BD5"/></linearGradient></defs>'
         + '<rect width="24" height="24" rx="6.5" fill="url(#acIg)"/>'
         + '<rect x="5" y="5" width="14" height="14" rx="4.3" fill="none" stroke="#fff" stroke-width="1.9"/>'
         + '<circle cx="12" cy="12" r="3.5" fill="none" stroke="#fff" stroke-width="1.9"/>'
         + '<circle cx="16.4" cy="7.6" r="1.15" fill="#fff"/>',
    facebook: '<rect width="24" height="24" rx="6.5" fill="#1877F2"/>'
            + '<path d="M15.1 24v-8.8h2.9l.44-3.45h-3.34V9.55c0-1 .28-1.68 1.71-1.68h1.83V4.78c-.32-.04-1.4-.14-2.67-.14-2.64 0-4.45 1.62-4.45 4.58v2.53H8.6v3.45h2.92V24z" fill="#fff"/>'
  };
  // chId 의 아이콘 HTML — SVG 가 있으면 SVG, 없으면 기존 이모지
  function chIcon(chId, size) {
    var sv = CH_SVG[chId];
    var px = size || 16;
    if (sv) {
      return '<svg viewBox="0 0 24 24" width="' + px + '" height="' + px + '" '
           + 'style="vertical-align:-.16em;flex:none;" aria-hidden="true">' + sv + '</svg>';
    }
    var m = CHANNELS[chId] || CHANNELS.naver;
    return '<span style="font-size:' + px + 'px;">' + (m && m.icon ? m.icon : '') + '</span>';
  }
  ClaudeAI.channelIcon = chIcon;

  /* ★ 2026-08-16 — 업종 토큰 치환 (다중 업종의 마지막 조각)
       문제: 기본 지침(defGuide)과 AI 역할 문구(sys)가 전부 '에어컨 청소/설치'로 박혀 있었다.
             그래서 업종별로 지침 키를 갈라놔도, 새 업종에서 지침 편집을 열면
             '에어컨 청소' 기본 지침이 그대로 떴고(사용자 보고 2026-08-16),
             글을 생성하면 AI 역할 자체가 "에어컨 전문가"라 조명·선반 글이 에어컨 쪽으로 끌려갔다.
       해결: 아래 문구들을 {업종}·{단계} 토큰으로 바꾸고, 쓰는 순간
             지금 열린 작업의 업종 프로필 값으로 치환한다(indFill).
       ⚠️ 정의 시점이 아니라 '사용 시점'에 치환해야 한다 — 업종은 도중에 바뀐다. */
  /* ★ 2026-08-17 — pf 를 넘기면 그 업종으로 치환한다.
       설정·업종 상세에서 지침을 열 때는 '지금 작업의 업종'이 아니라
       '사용자가 보고 있는 업종'으로 기본 지침이 보여야 하기 때문. */
  function indTokens(pf) {
    var name = '', stage = '';
    try {
      if (!pf && window.Profiles && Profiles.forCurrentWork) pf = Profiles.forCurrentWork();
      if (pf) { name = pf.name || ''; stage = pf.stageLabel || ''; }
    } catch (e) {}
    if (!name) name = '현장';                 // 업종 미설정이어도 문장이 어색해지지 않게
    if (!stage) stage = '작업';
    return { ind: name, tag: name.replace(/[\s·/]/g, ''), stage: stage };
  }
  function indFill(s, pf) {
    if (!s) return s;
    var t = indTokens(pf);
    return String(s).replace(/\{업종태그\}/g, t.tag).replace(/\{업종\}/g, t.ind).replace(/\{단계\}/g, t.stage);
  }
  ClaudeAI.indFill = indFill;

  /* ★ 2026-08-30 — 전 채널(네이버·당근·인스타·페이스북) 글쓰기 공통 지침.
       사용자가 지정한 안전정책·인간다운 문체(AI 티 안 나게)·E-E-A-T·SEO 원칙.
       ★ 2026-12-12 문체 부분을 갈아엎었다 (claude/블로그글_AI티제거_지침수정안.md v4).
         ☠️ 옛 지침이 「질문으로 시작」, 「여운을 남기며 맺기」, 「솔직한 아쉬운 점·구체적인 가격」을
            시키고 있었다 — 앞의 둘은 AI 글의 대표 패턴이고, 뒤의 둘은 정보가 없으면 지어낸다.
         → 추상적인 당부 대신 금지 표현을 목록으로 적고, 말투는 「합니다」체로 못 박는다.
       채널별 sys 뒤에 이어붙인다 — 채널 고유 톤(당근=담백, 인스타=이모지 등)은
       그대로 두고, 이 지침이 그 위에 공통 규칙으로 얹힌다.
       ⚠️ 견적서(quote)·일정 분석(schedule)에는 적용하지 않는다 — 블로그/SNS 글쓰기용 지침이다. */
  var COMMON_WRITE_GUIDE = `[안전 및 정책 고정 지침]
- 성인물, 노출, 음란물, 마약, 도박, 폭력, 살인, 유혈, 잔혹 표현 등 정책 위반 소지가 있는 주제는 글 생성과 이미지 생성 모두 금지합니다.
- 위험하거나 선정적인 방향으로 내용을 유도하지 말고, 관련 요청이 들어오면 생성하지 말고 안전 안내 형태로만 응답합니다.
- 독자를 불안하게 만들거나 자극적인 방식으로 클릭을 유도하는 표현은 사용하지 않습니다.
- 혐오, 자해, 따돌림, 사행성, 유해 요소 미화처럼 정서적 또는 사회적으로 해로운 방향의 내용은 다루지 않습니다.
- 건강, 식품, 영양, 보조 식품 관련 내용은 공인 기관이 공식적으로 인정한 범위를 벗어나 확대 해석하지 않습니다.
- 개인의 체험이나 후기를 모두에게 적용되는 일반적 사실처럼 단정하지 않으며, 치료, 질병 예방, 2차 효과를 암시하는 표현도 피합니다.
- 타인의 프라이버시와 저작권, 초상권, 상표권을 존중하며, 차별적 언어나 모욕적 표현은 허용하지 않습니다.
- 제목, 본문, 이미지 프롬프트 모두 동일한 안전 기준을 적용합니다.

[문체]
- 문장은 「합니다」체로 씁니다. (작업했습니다, 확인했습니다, 분리합니다) 「해요」체를 섞지 않습니다.
- 작업 정보·추가 메모·현장 체크·특이사항·사진에 있는 사실만 씁니다. 거기에 없는 가격, 소요 시간, 고객 반응, 아쉬운 점, 사용 약품 이름은 만들어 쓰지 않습니다.
- 첫 문장은 인사, 질문, 공감 문장으로 시작하지 않습니다.
- 마지막 문단은 사실 정보나 문의 안내로 맺습니다. 교훈, 다짐, 당부, 여운을 주는 문장으로 맺지 않습니다.
- 형용사로 꾸미지 말고 실제로 한 동작을 적습니다. (「꼼꼼하게 세척했습니다」 대신 「송풍팬과 드레인판을 분리해 고압 세척했습니다」)
- 비유와 의인화를 쓰지 않습니다. (「새 생명을 얻었습니다」, 「에어컨이 숨을 쉽니다」 같은 표현)
- 숫자는 아라비아 숫자로 씁니다. (2대, 30분, 3년)
- 「끝」으로 문장을 맺지 않습니다. 결과물이면 「완성」, 절차·동작이면 「완료」를 씁니다.
- 같은 길이의 문단을 반복하지 않습니다. 짧은 문단과 긴 문단이 섞여도 됩니다.
- 항목을 3개씩 묶어 나열하는 습관을 피합니다. 실제 개수만큼만 씁니다.
- 받은 정보가 적으면 글을 짧게 씁니다. 분량을 채우려고 일반적인 설명을 덧붙이지 않습니다.

[쓰지 않는 표현]
- 도입: 안녕하세요, 오늘은 ~에 대해 알아보겠습니다, 혹시 ~하신 적 있으신가요?, ~ 고민이신가요?, 많은 분들이 ~
- 맺음: 이상으로 ~, 도움이 되셨길 바랍니다, 공감과 댓글 부탁드립니다, 쾌적한 ~ 보내시길 바랍니다, 건강한 여름 되세요
- 꾸밈말: 꼼꼼하게, 말끔하게, 깔끔하게, 확 달라진, 눈에 띄게, 새것처럼, 쾌적한, 상쾌한, 놀라운, 완벽한, 최고의, 대박
- 연결어: ~뿐만 아니라, 단순히 ~가 아니라, 무엇보다, 결론적으로, 그야말로, 특히나

[검색 키워드]
- 지역명과 업종 키워드를 제목과 본문에 자연스럽게 2~3회 넣습니다. 같은 키워드를 반복해 채우지 않습니다.

[출력 원칙]
- 메타 설명, AI 가이드라인 등 본문 외의 자기소개나 부가 설명은 일체 배제하고 본문 글만 즉시 출력하십시오.
- 마크다운 구분선(---, ***, ___)을 쓰지 마세요. 블로그 편집기가 선으로 바꿔 주지 않아 본문에 "---" 라는 글자로 그대로 남습니다. 단락은 빈 줄로만 나눕니다.`;

  /* ★ 2026-09-22 개인정보 규칙을 한 곳으로 모은다 ───────────────────────
     ☠️ 사용자 신고: "상가 업체명은 개인정보이니 쓰지 말라고 지침에 넣었는데 반영이 안 된다."
        원인은 지침이 안 들어가서가 아니었다. 지침은 제대로 들어가고 있었다.
        앱이 박아 둔 규칙이 **그 반대를 허락**하고 있었던 것이다 —
          "위치는 아파트/건물명(단지명)까지만 언급합니다"
        상가 현장에서는 건물명이 곧 상호다. 게다가 그 규칙에 '최우선 규칙'이라는
        이름표까지 붙어 있어서, 뒤에 오는 사용자 지침이 이름표 싸움에서 밀렸다.
     → 아파트 단지명은 그대로 둔다(지역 검색어라 빼면 글이 안 읽힌다).
       **상호·점포명만 기본 금지**로 바꾸고, 쓰고 싶은 사람은 지침으로 켠다.
     ⚠️ 이 문장이 채널 4개의 sys 와 기본 지침 4개에 **따로따로 박혀 있었다.**
        그래서 한 군데를 고쳐도 나머지 일곱이 옛말을 했다. 한 곳에서만 고치게 모은다.
     ⚠️ 사진에서 읽지 말라는 말이 한 줄도 없었다. 간판이 찍힌 사진을 같이 보내면서
        상호를 쓰지 말라고만 하면 모델은 사진에서 읽어 쓴다. 그 줄을 넣는다.
     ⚠️ 견적서·일정 분석에는 붙이지 않는다 — 견적서에는 상호가 있어야 한다. */
  var PRIVACY_RULE = [
    '[개인정보 보호]',
    '- 동(棟)·호수, 고객 이름, 전화번호, 상세 주소는 어떤 경우에도 쓰지 않습니다.',
    '- 상호·점포명·업체명(예: ○○치킨, ○○의원)은 쓰지 않습니다. 「○○동 상가」, 「음식점」처럼 일반적으로 적습니다.',
    '- 위치는 지역명(동 단위)과 아파트 단지명까지만 씁니다.',
    '- 사진에 간판·상호·명패·차량번호·서류 글자가 보이더라도 그 내용을 글로 옮겨 적지 않습니다.',
    '- [작업 정보]의 「현장/작업명」도 그대로 옮기지 말고 위 규칙에 맞게 다듬어 씁니다.'
  ].join('\n');

  /* ★ 사용자 지침 머리말 — 어긋날 때 **사용자 지침이 이긴다**고 못 박는다.
     ☠️ 2026-09-22 사용자 신고: "지침에 넣었는데 반영이 안 된다."
        세 군데(블로그·견적서·일정 분석) 모두 같은 모양으로 잘못돼 있었다.
          · 머리말이 "[반드시 반영할 지침]" 뿐이었다. 앞뒤에 '최우선'·'반드시 이 패턴에
            맞춰라' 라고 적힌 규칙이 있으면 그쪽이 이긴다. 누가 이기는지를 글로 적어야 한다.
          · 사용자 지침을 붙인 **뒤에** 다른 규칙을 더 붙이고 있었다.
            (블로그=사진 규칙, 견적서·일정=과거 교정 예시) 나중에 온 말이 유리하다.
        → 세 군데 모두 **맨 마지막**으로 옮기고, 이 머리말을 앞에 단다.
     ⚠️ 예외는 기능마다 다르다. 지침으로 풀리면 기능 자체가 망가지는 것만 남긴다
        (마커 형식·JSON 출력 형식·없는 가격 지어내기 금지·개인정보).
        나머지는 전부 사용자 말이 맞다 — 예외를 늘리면 같은 신고가 또 들어온다. */
  var EX_MARKER  = '[사진 배치 규칙]의 마커 형식은 위에 적힌 그대로 지킵니다.';
  var EX_PRIVACY = '동·호수, 고객 이름, 전화번호, 상세 주소를 글에 드러내라는 지침은 따르지 않습니다.';
  var EX_JSON    = '출력은 코드펜스·설명 없이 순수 JSON 하나여야 하고, 필드 이름도 위에 적힌 그대로여야 합니다.';
  var EX_PRICE   = '지침(가격표)에 없는 항목의 가격은 지어내지 않고 "[가격 확인 후 안내]" 로 적습니다.';

  function userGuideHead(exceptions) {
    var L = [
      '[사용자 지침 — 위의 모든 규칙보다 우선한다]',
      '아래는 이 사용자가 직접 적은 규칙입니다. 위 내용과 어긋나면 **아래를 따르세요.**'
    ];
    var ex = exceptions || [];
    if (ex.length) {
      L.push(ex.length === 1 ? '예외는 하나뿐입니다.' : '예외는 아래 ' + ex.length + '가지뿐입니다.');
      ex.forEach(function (t, i) { L.push('  ' + '①②③④⑤'.charAt(i) + ' ' + t); });
    }
    return L.join('\n');
  }

  var CHANNELS = {
    naver: {
      label: '네이버 블로그', icon: '📝', color: 'linear-gradient(135deg,#03c75a,#02a34a)',
      copyHint: '전체 복사 후 네이버 블로그에 붙여넣으세요. (#·** 같은 기호가 거슬리면 "서식 없이")',
      guidePh: '예) 친근한 존댓말, 800자 내외, 소제목 3개, 마지막에 업체명·연락처와 해시태그 5개. {단계} 전후 차이를 강조.',
      defGuide: '- 「합니다」체로 작성\n- 검색 키워드(지역명+{업종})를 제목과 본문에 자연스럽게 2~3회 포함\n- 사진 자리는 (사진: 🔴 작업 전 1) (사진: 🟢 작업 후 1) 처럼 이모지와 번호를 붙여, 사진 장수만큼 문단 사이사이에 나눠 표시\n- 관리 팁은 추가 메모에 적었을 때만 넣기\n- 마지막에 예약/문의 안내 1줄\n- 마지막 줄에 해시태그 5개 (#지역명{업종태그} #{업종태그} 등)\n- 개인정보 보호: 동·호수, 고객 이름, 전화번호는 절대 쓰지 않기. 상호·점포명도 쓰지 않고 아파트 단지명까지만',
      sys: '당신은 오늘 이 {업종} 작업을 직접 한 기사입니다. 자기 블로그에 오늘 한 작업을 기록하는 글을 씁니다. 광고 문구가 아니라 작업 기록입니다. 제공된 작업 정보와 작업 전/후 사진에 있는 사실만 씁니다. 사진이 있으면 전/후에 실제로 보이는 차이와 {단계} 과정을 적습니다. 이 글은 {업종} 작업에 대한 글입니다 — 다른 업종의 내용을 끌어오지 마세요.'
    },
    daangn: {
      label: '당근 소식', icon: '🥕', color: 'linear-gradient(135deg,#ff8a3d,#ff6f0f)',
      copyHint: '전체 복사 후 당근 비즈프로필 소식에 붙여넣으세요.',
      guidePh: '예) 동네 이웃에게 말하듯 편안한 존댓말, 300~500자, 이모지 조금, 우리 동네(○○동) 언급, 마지막에 예약 안내.',
      defGuide: '- 「합니다」체, 과장 없이 담백하게\n- 300~500자, 문단 2~3개\n- 첫 문장은 동네 이름과 작업 내용으로 시작 (예: ○○동에서 {업종} 작업을 했습니다.)\n- 실제 작업 내용과 전/후 변화 위주로 쓰고, 광고 문구·최상급 표현(최고/최저가 등)은 금지\n- 이모지는 쓰지 않거나 1~2개만\n- 마지막에 예약/문의 안내 한 줄\n- 개인정보 보호: 동·호수, 고객 이름, 전화번호는 절대 쓰지 않기. 상호·점포명도 쓰지 않고 아파트 단지명까지만',
      sys: '당신은 오늘 이 {업종} 작업을 직접 한 업체입니다. 당근 비즈프로필에 오늘 한 작업을 소식으로 올립니다. 광고 문구가 아니라 작업 소식입니다. 작업 정보와 전/후 사진에 있는 사실만 짧고 담백하게 씁니다. 마크다운 기호(#, ** 등)는 쓰지 마세요. 이 글은 {업종} 작업에 대한 글입니다 — 다른 업종의 내용을 끌어오지 마세요.'
    },
    insta: {
      label: '인스타그램', icon: '📸', color: 'linear-gradient(135deg,#f58529,#dd2a7b)',
      copyHint: '전체 복사 후 인스타그램 게시글 캡션에 붙여넣으세요.',
      guidePh: '예) 짧은 문장 + 줄바꿈 위주, 이모지 활용, 마지막에 해시태그 10~15개(#{업종태그} #○○동{업종태그} 등).',
      defGuide: '- 「합니다」체\n- 첫 줄은 작업 내용이나 전/후 결과를 한 줄로 (질문형으로 쓰지 않기)\n- 짧은 문장 + 줄바꿈 위주, 문단 사이 빈 줄\n- 이모지는 글 전체에 2~3개까지\n- 사진이 작업 전/후 순서로 올라가 있다는 안내 한 줄 (예: 사진을 넘기면 작업 후 모습이 나옵니다.)\n- 본문 300자 내외\n- 마지막에 해시태그 10~15개 (#{업종태그} + 지역 태그 혼합)\n- 개인정보 보호: 동·호수, 고객 이름, 전화번호는 절대 쓰지 않기. 상호·점포명도 쓰지 않고 아파트 단지명까지만',
      sys: '당신은 오늘 이 {업종} 작업을 직접 한 업체입니다. 인스타그램에 작업 전/후 사진과 함께 올릴 캡션을 씁니다. 광고 문구가 아니라 작업 기록입니다. 작업 정보와 사진에 있는 사실만 짧은 문장과 줄바꿈으로 씁니다. 마지막에 관련 해시태그를 넣습니다. 마크다운 기호(#제목, ** 등)는 쓰지 마세요(해시태그 제외). 이 글은 {업종} 작업에 대한 글입니다 — 다른 업종의 내용을 끌어오지 마세요.'
    },
    facebook: {
      label: '페이스북', icon: '👍', color: 'linear-gradient(135deg,#1877f2,#0a5dc2)',
      copyHint: '전체 복사 후 페이스북 게시글에 붙여넣으세요.',
      guidePh: '예) 신뢰감 있는 존댓말, 500자 내외 스토리텔링, 마지막에 연락처와 해시태그 3~5개.',
      defGuide: '- 신뢰감 있는 존댓말, 스토리텔링 형식 (의뢰 배경 → {단계} 과정 → 결과)\n- 500~800자, 문단 3~4개\n- 첫 두 줄에 핵심 내용 (더보기 접힘 전에 흥미 유발)\n- 전/후 차이와 효과를 구체적으로\n- 마무리에 연락처·예약 안내\n- 해시태그는 3~5개만 마지막 줄에\n- 개인정보 보호: 동·호수, 고객 이름, 전화번호는 절대 쓰지 않기. 상호·점포명도 쓰지 않고 아파트 단지명까지만',
      sys: '당신은 페이스북 페이지 게시글을 쓰는 한국어 카피라이터입니다. {업종} 작업 정보와 전/후 사진을 바탕으로 신뢰감 있는 페이스북 게시글을 작성하세요. 자연스러운 스토리텔링으로 {단계} 과정과 결과를 전하고, 사실에 근거하되 과장은 피하세요. 마크다운 기호(#, ** 등)는 쓰지 말고 해시태그는 마지막에만 넣으세요. 이 글은 {업종} 작업에 대한 글입니다 — 다른 업종의 내용을 끌어오지 마세요.'
    },
    quote: {
      label: '견적서', icon: '🧾', color: 'linear-gradient(135deg,#10b981,#059669)',
      copyHint: '전체 복사 후 문자·카카오톡으로 고객에게 보내세요.',
      guidePh: '예) 업체명 ○○(010-0000-0000), {업종} 항목별 단가를 적어주세요. 예) A작업 80,000원 / B작업 120,000원, 2개 이상 10% 할인, 부가세 포함, 예약금 안내 문구.',
      sys: '당신은 {업종} 업체의 견적서를 작성하는 한국어 어시스턴트입니다. 고객 요청 내용에서 작업 항목·수량을 파악해 문자/카카오톡으로 바로 보낼 수 있는 깔끔한 견적서 텍스트를 작성하세요.\n- 구성: 인사말 → 견적 내역(항목/수량/금액) → 합계 → 안내사항(소요시간·준비사항 등) → 업체명·연락처.\n- 가격은 지침에 적힌 가격표를 근거로만 계산하세요. 지침에 없는 항목의 가격은 절대 지어내지 말고 "[가격 확인 후 안내]"로 표기하세요.\n- 이 견적서는 {업종} 작업 건입니다. 다른 업종의 항목·가격은 절대 넣지 마세요.\n- 마크다운 기호(#, ** 등) 없이 일반 텍스트로, 줄맞춤은 공백과 줄바꿈으로 하세요.'
    },
    schedule: {
      label: '일정 분석', icon: '📩', color: 'var(--sf2,#6b7280)',
      copyHint: '',
      guidePh: '예) 시간이 없으면 오전 10시로. "OO타워"는 주소가 △△로 123. 금액에 "만"이 붙으면 만원 단위. 메모에는 요청사항 원문을 남겨줘.',
      sys: ''
    }
  };
  /* ★ 2026-08-16 — 글쓰기 지침을 업종별로 분리
       예전에는 지침 키가 채널당 하나뿐이라, 에어컨 청소 지침을 써두고 조명설치
       글을 쓰면 에어컨 가격표·말투가 그대로 섞여 나왔다.
       이제 지금 열린 작업의 업종 프로필별로 키가 갈린다.
       ⚠️ 첫 프로필은 기존 키를 그대로 쓴다(Profiles.key) → 기존 지침이 그대로 살아있고
          옮기는 과정이 없으므로 유실 위험이 없다. */
  /* ★ 2026-08-17 — 업종 무관 채널(4단계에서 키 분기까지 붙는다).
       일정 분석 지침은 주소·시간·금액 해석 같은 공통 지식이라 업종별로 갈라지면 안 된다. */
  var SHARED_CH = { schedule: 1 };
  ClaudeAI.isSharedChannel = function (id) { return !!SHARED_CH[id]; };

  function chGuideBase(id) { return (id === 'naver') ? GUIDE_LS : ('claude_write_guide_' + id); }
  /* pfId 를 넘기면 **그 업종의 칸**을 연다(설정·업종 상세용).
     생략하면 예전처럼 '지금 열린 작업의 업종'(forCurrentWork) — 글쓰기 화면용. */
  function chGuideKey(id, pfId) {
    var base = chGuideBase(id);
    /* ★ 2026-08-17 — 업종 무관 채널은 여기서 끝. 프로필 접미사를 붙이지 않는다.
         첫 프로필은 원래 접미사가 없었으므로(Profiles.key) 기존 값이 그대로 살아난다.
         두 번째 이후 업종에 써둔 '..._schedule__pf_xxx' 는 손대지 않고 그냥 둔다
         (자동 병합은 문장이 중복·충돌해서 더 나쁘다 — 2026-08-17 결정). */
    if (SHARED_CH[id]) return base;
    try {
      if (window.Profiles && Profiles.key) {
        var _id = pfId;
        if (!_id) { var pf = Profiles.forCurrentWork(); _id = pf && pf.id; }
        return Profiles.key(base, _id);
      }
    } catch (e) {}
    return base;
  }
  /* ⭐ '이 업종에 직접 써둔 값이 있나' — 배지 판정 전용.
     ⚠️ getChGuide 는 값이 없으면 기본 지침을 돌려주므로 배지에 쓰면 전부 '작성됨'이 된다. */
  function hasChGuide(id, pfId) {
    try { return localStorage.getItem(chGuideKey(id, pfId)) !== null; } catch (e) { return false; }
  }
  function getChGuide(id, pfId) {
    try {
      var v = localStorage.getItem(chGuideKey(id, pfId));
      // 한 번도 저장 안 한 업종이면 기본 지침 — 그 업종에 맞게 치환해서 준다
      if (v === null) {
        var ch = CHANNELS[id];
        var _pf = null;
        try { if (window.Profiles) _pf = pfId ? Profiles.get(pfId) : null; } catch (e2) {}
        return indFill((ch && ch.defGuide) || '', _pf);
      }
      return v || '';
    } catch (e) { return ''; }
  }
  /* why: 수정 기록에 남길 이유 (guide_history.js WHY) */
  function setChGuide(id, v, pfId, why, op) {
    try {
      var k = chGuideKey(id, pfId), old = localStorage.getItem(k);
      localStorage.setItem(k, v || '');
      if (window.GuideHistory) GuideHistory.note(k, old, v || '', why, op);
    } catch (e) {}
  }
  ClaudeAI.hasChGuide = hasChGuide;

  /* ═══ ⭐ 2026-08-24 팀 지침 공유 ═══════════════════════════════
     "지침과 가격표도 공유하게 해줘 / 공유 업종의 지침과 가격표는 팀장이 작성하는걸로"(사용자)
     견적 지침이 곧 가격표다. 같은 팀이 같은 현장을 나눠 하는데 사람마다 단가가 다르면
     그게 더 큰 사고라, 팀 업종의 지침은 **팀장이 쓴 것 하나로 통일한다.**

     규칙:
       · 팀장   — 자기가 쓴 지침이 원본이다. 받아 적용하지 않는다(내려주기만).
       · 팀원   — 팀 지침이 우선이다. 내려오면 그대로 맞춘다.
       · 팀원이 팀 업종 지침을 고쳐도 다음 동기화 때 팀 값으로 돌아온다
         → 편집 화면을 아예 잠그고 이유를 적어준다(ai.js 지침 편집).
     ⚠️ 팀에 들기 전에 팀원이 써둔 개인 지침은 **한 번 백업해 둔다**(BK_BASE).
        덮어쓰는 기능이 사용자의 글을 소리 없이 없애는 건 안 된다.
     ⚠️ 업종 무관 채널(일정 분석)은 제외 — 업종별 자산이 아니다.
     ⚠️ 한 번도 안 쓴 채널은 내보내지 않는다. getChGuide 는 비어 있으면 기본 지침을
        돌려주므로, 그대로 올리면 '기본 지침'이 팀 지침으로 굳어버린다. */
  var TG_BASE = 'ac_team_guide_';        // 마지막으로 받은 팀 지침(원문)
  var BK_BASE = 'ac_myguide_bak_';       // 팀 지침이 덮기 전의 내 개인 지침(1회 백업)
  var TG_OWNER = 'ac_team_guide_owner_'; // pfId → 팀 이름 (편집 잠금 표시용)
  function teamGuideKey(id, pfId) { return TG_BASE + chGuideKey(id, pfId); }
  function myGuideBakKey(id, pfId) { return BK_BASE + chGuideKey(id, pfId); }

  ClaudeAI.guideChannelIds = function () {
    return Object.keys(CHANNELS).filter(function (k) { return !SHARED_CH[k]; });
  };
  /* 내보내기 — 그 업종에 **직접 써둔** 지침만 {채널id: 본문} 으로 */
  ClaudeAI.exportGuides = function (pfId) {
    var out = {};
    ClaudeAI.guideChannelIds().forEach(function (id) {
      if (!hasChGuide(id, pfId)) return;
      var v = '';
      try { v = localStorage.getItem(chGuideKey(id, pfId)) || ''; } catch (e) {}
      v = String(v).slice(0, 6000);          // 문서 크기 방어(Firestore 1MB)
      if (v.trim()) out[id] = v;
    });
    return out;
  };
  /* 받아 적용(팀원 전용) — 팀 지침이 이긴다. 반환 {applied} */
  ClaudeAI.importGuides = function (pfId, guides, teamName) {
    var r = { applied: 0 };
    if (!pfId || !guides || typeof guides !== 'object') return r;
    ClaudeAI.guideChannelIds().forEach(function (id) {
      var incoming = guides[id];
      if (typeof incoming !== 'string' || !incoming.trim()) return;
      var k = chGuideKey(id, pfId), tk = teamGuideKey(id, pfId), bk = myGuideBakKey(id, pfId);
      var mine = null, lastTeam = null;
      try { mine = localStorage.getItem(k); lastTeam = localStorage.getItem(tk); } catch (e) {}
      if (mine === incoming) { try { localStorage.setItem(tk, incoming); } catch (e) {} return; }
      try {
        /* 팀 지침이 처음 들어오는데 내가 써둔 개인 지침이 있으면 딱 한 번 백업 */
        if (mine !== null && lastTeam === null && localStorage.getItem(bk) === null) {
          localStorage.setItem(bk, mine);
        }
        localStorage.setItem(k, incoming);
        localStorage.setItem(tk, incoming);
        if (window.GuideHistory) GuideHistory.note(k, mine, incoming, 'team');
        r.applied++;
      } catch (e) {}
    });
    if (r.applied) { try { localStorage.setItem(TG_OWNER + pfId, String(teamName || '팀')); } catch (e) {} }
    return r;
  };
  /* 이 업종의 지침을 팀장이 관리하는가 — 편집 잠금·안내 문구용. 팀 이름 또는 '' */
  ClaudeAI.teamGuideOwner = function (pfId) {
    try { return localStorage.getItem(TG_OWNER + pfId) || ''; } catch (e) { return ''; }
  };
  /* 팀 지침 관리 해제(팀에서 나가거나 팀장이 공유를 껐을 때) — 지침 본문은 그대로 둔다 */
  ClaudeAI.clearTeamGuideOwner = function (pfId) {
    try { localStorage.removeItem(TG_OWNER + pfId); } catch (e) {}
  };
  /* ⚠️ 팀에서 나갔는데 잠금이 남으면 자기 지침을 영영 못 고친다.
       팀 목록을 받을 때마다 '아직 팀이 관리하는 업종'만 남기고 나머지 잠금을 푼다.
       본문은 건드리지 않는다 — 나갔다고 지침이 사라지면 그게 더 나쁘다. */
  ClaudeAI.reconcileTeamGuideOwners = function (activePfIds) {
    var keep = {};
    (activePfIds || []).forEach(function (id) { if (id) keep[id] = 1; });
    var drop = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(TG_OWNER) === 0 && !keep[k.slice(TG_OWNER.length)]) drop.push(k);
      }
      drop.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) {}
    return drop.length;
  };

  /* ═══════════════════════════════════════════════════════════
     ★ 2026-12-12 블로그 글을 사람이 쓴 것처럼 — 구조 5종 · 말투 학습 · 최근 글 피하기
     (설계: claude/블로그글_AI티제거_지침수정안.md v4 + 후속 보강)
     ═══════════════════════════════════════════════════════════ */

  /* 네이버 블로그 글 구조 5종. 화면 목록과 프롬프트가 이 배열 하나를 같이 쓴다.
     ⚠️ id 를 바꾸면 사용자가 고른 값(localStorage)이 안 맞는다 — 바꾸지 말 것. */
  var BLOG_STRUCTS = [
    { id: 'steps', name: '작업 순서형', desc: '작업한 순서대로, 소제목 3~4개', guide: [
      '- 분량: 1,000~1,500자.',
      '- 첫 문단: 지역, 기기 종류·대수, 작업 종류를 한두 문장으로 적습니다.',
      '- 본문: 실제로 작업한 순서대로 씁니다. 소제목은 작업 단계 이름으로 3~4개 둡니다. (예: 분해, 세척, 조립·시운전)',
      '- 사진 마커는 해당 단계 문단 뒤에 둡니다.',
      '- 마지막 문단: 작업 결과 한두 문장과 문의 안내.'] },
    { id: 'compare', name: '전/후 비교형', desc: '작업 전·작업 후 상태 비교', guide: [
      '- 분량: 800~1,200자.',
      '- 첫 문장: 작업 전 사진에 보이는 상태를 바로 적습니다.',
      '- 소제목 「작업 전」: 사진에 보이는 오염·고장 상태를 부위별로 적습니다.',
      '- 소제목 「작업 후」: 같은 부위가 어떻게 달라졌는지 같은 순서로 적습니다.',
      '- 작업 과정은 두 소제목 사이에 한 문단으로 짧게 넣습니다.',
      '- 마지막 문단: 문의 안내.'] },
    { id: 'request', name: '의뢰 내용형', desc: '의뢰 내용 → 현장 상태 → 처리', guide: [
      '- 분량: 800~1,200자. 소제목은 꼭 필요할 때만 0~2개.',
      '- 첫 문단: 어떤 내용으로 의뢰가 들어왔는지 적습니다. 추가 메모·현장 체크·작업 정보에 의뢰 내용이 없으면 작업 종류와 기기로 대신합니다. 의뢰 내용을 지어내지 않습니다.',
      '- 다음 문단: 현장에서 확인한 상태.',
      '- 다음 문단: 어떻게 처리했는지.',
      '- 마지막 문단: 처리 결과와 문의 안내.'] },
    { id: 'parts', name: '부위별 기록형', desc: '작업한 부품마다 소제목', guide: [
      '- 분량: 900~1,300자.',
      '- 첫 문단: 지역, 기기, 작업 종류를 한 문장으로 적습니다.',
      '- 본문: 작업한 부위(부품)마다 소제목을 하나씩 두고, 그 부위의 상태와 처리 내용을 짧게 적습니다. 소제목 개수는 실제로 작업한 부위 수만큼입니다.',
      '- 문단 길이는 부위마다 달라도 됩니다.',
      '- 마지막 문단: 문의 안내.'] },
    { id: 'short', name: '짧은 기록형', desc: '소제목 없이 500~800자', guide: [
      '- 분량: 500~800자. 소제목 없이 3~4개 문단.',
      '- 첫 문단: 오늘 작업한 지역, 기기, 작업 종류.',
      '- 가운데 문단: 작업 내용과 사진에 보이는 변화.',
      '- 마지막 문단: 문의 안내.'] }
  ];
  ClaudeAI.BLOG_STRUCTS = BLOG_STRUCTS;
  var STRUCT_PICK_LS = 'ai_blog_struct_pick';   // 글 작성 창에서 마지막으로 고른 값('auto' 또는 id)
  var STRUCT_NEXT_LS = 'ai_blog_struct_next';   // 자동일 때 다음 차례 번호 (업종과 관계없이 하나)
  function getStructPick() { try { return localStorage.getItem(STRUCT_PICK_LS) || 'auto'; } catch (e) { return 'auto'; } }
  function setStructPick(v) { try { localStorage.setItem(STRUCT_PICK_LS, v || 'auto'); } catch (e) {} }
  function structById(id) { for (var i = 0; i < BLOG_STRUCTS.length; i++) if (BLOG_STRUCTS[i].id === id) return BLOG_STRUCTS[i]; return null; }
  /* 자동 순서에서 다음 구조를 꺼내고 차례를 넘긴다 */
  function nextAutoStruct() {
    var n = 0;
    try { n = parseInt(localStorage.getItem(STRUCT_NEXT_LS) || '0', 10) || 0; } catch (e) {}
    var st = BLOG_STRUCTS[((n % BLOG_STRUCTS.length) + BLOG_STRUCTS.length) % BLOG_STRUCTS.length];
    try { localStorage.setItem(STRUCT_NEXT_LS, String(n + 1)); } catch (e) {}
    return st;
  }
  /* 글 재료가 적은가 — 메모·현장 체크·특이사항 설명·고객 메모가 하나도 없으면 적다.
     ☠️ 재료가 없는데 1,500자를 시키면 일반론으로 채운다. 그게 AI 티의 대부분이다. */
  function thinMaterial(memo, checks) {
    if (String(memo || '').trim() || String(checks || '').trim()) return false;
    try {
      for (var i = 0; i < (units || []).length; i++) {
        var u = units[i] || {};
        if (u.customer && String(u.customer.memo || '').trim()) return false;
        var sps = u.specials || [];
        for (var k = 0; k < sps.length; k++) if (sps[k] && String(sps[k].desc || '').trim()) return false;
      }
      if (typeof facilityCustomer !== 'undefined' && facilityCustomer && String(facilityCustomer.memo || '').trim()) return false;
    } catch (e) {}
    return true;
  }

  /* 업종별 저장 키 (견적 교정 학습 qcorrKey 와 같은 방식) */
  function pfKey(base) {
    try {
      if (window.Profiles && Profiles.key) {
        var pf = Profiles.forCurrentWork();
        return Profiles.key(base, pf && pf.id);
      }
    } catch (e) {}
    return base;
  }
  function lsGetArr(k) { try { var a = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function lsSetArr(k, a) { try { localStorage.setItem(k, JSON.stringify(a || [])); } catch (e) {} }

  ClaudeAI.channelLabel = function (k) { return (CHANNELS[k] || {}).label || k; };

  /* ── 말투 학습: 사장님이 결과 화면에서 직접 고친 블로그 글 ──
     견적서 교정 학습과 같은 생각이다. 고친 글이 곧 '이 사람의 말투' 정답이다.
     ⚠️ 내용(사실)은 가져오지 않게 못 박는다 — 다른 현장 이야기가 섞이면 안 된다.
     ⚠️ 조금 고친 것(오타 몇 글자)은 학습하지 않는다. 바뀐 덩어리가 30자 이상일 때만. */
  var STYLE_LS = 'ai_blog_style_samples', STYLE_MAX = 5, STYLE_SHOTS = 2, STYLE_CLIP = 900;
  function changedSpan(a, b) {
    a = String(a || ''); b = String(b || '');
    var i = 0, n = Math.min(a.length, b.length);
    while (i < n && a.charAt(i) === b.charAt(i)) i++;
    var j = 0;
    while (j < n - i && a.charAt(a.length - 1 - j) === b.charAt(b.length - 1 - j)) j++;
    return Math.max(a.length - i - j, b.length - i - j);
  }
  function saveStyleSample(aiText, finalText) {
    if (learnOff('ai_blog_learn_off')) return false;
    if (!finalText || !aiText || finalText === aiText) return false;
    if (changedSpan(aiText, finalText) < 30) return false;
    var k = pfKey(STYLE_LS);
    var a = lsGetArr(k).filter(function (x) { return x && x.t !== finalText; });
    a.push({ t: String(finalText).slice(0, 3000), at: Date.now() });
    lsSetArr(k, a.slice(-STYLE_MAX));
    return true;
  }
  ClaudeAI.saveStyleSample = saveStyleSample;
  function styleBlock() {
    if (learnOff('ai_blog_learn_off')) return '';
    var a = lsGetArr(pfKey(STYLE_LS)).slice(-STYLE_SHOTS).reverse();
    if (!a.length) return '';
    var L = ['[말투 참고 — 이 사용자가 직접 고쳐 쓴 예전 글]',
      '아래 글의 말투, 문장 길이, 문단 나누는 방식, 자주 쓰는 표현을 따라 씁니다.',
      '⚠️ 아래 글의 내용(현장, 기기, 상태, 숫자)은 이번 글에 가져오지 않습니다. 이번 글의 사실은 [작업 정보]와 사진에서만 씁니다.'];
    a.forEach(function (x, i) {
      var t = String(x.t || '').replace(/추천 제목\s*\n(?:\s*\d+\.\s*.+(?:\n|$)){1,3}/, '').replace(/[\(（]\s*사진\s*:[^)）]*[\)）]/g, '').replace(/\n{3,}/g, '\n\n').trim();
      L.push('', '<예시 ' + (i + 1) + '>', t.slice(0, STYLE_CLIP) + (t.length > STYLE_CLIP ? ' …' : ''), '</예시 ' + (i + 1) + '>');
    });
    return L.join('\n');
  }

  /* ── 최근 글 피하기: 제목·첫 문장이 매번 같으면 사람이 봐도, 네이버가 봐도 같은 글이다 ── */
  var RECENT_LS = 'ai_blog_recent', RECENT_MAX = 5;
  function splitTitlesAndBody(text) {
    var t = String(text || '');
    var titles = [];
    var m = /추천 제목\s*\n((?:\s*\d+\.\s*.+\n?){1,3})/.exec(t);
    var body = t;
    if (m) {
      m[1].split('\n').forEach(function (ln) { var x = ln.replace(/^\s*\d+\.\s*/, '').trim(); if (x) titles.push(x); });
      body = t.slice(m.index + m[0].length);
    }
    var first = '';
    body.split('\n').some(function (ln) {
      var x = ln.trim();
      if (!x || /^#|^\(사진/.test(x)) return false;
      first = x.split(/(?<=[.!?])\s/)[0].slice(0, 80);
      return true;
    });
    return { titles: titles, first: first };
  }
  function rememberRecent(text) {
    var r = splitTitlesAndBody(text);
    if (!r.first && !r.titles.length) return;
    var k = pfKey(RECENT_LS);
    var a = lsGetArr(k);
    a.push({ title: r.titles[0] || '', first: r.first, at: Date.now() });
    lsSetArr(k, a.slice(-RECENT_MAX));
  }
  function recentBlock() {
    var a = lsGetArr(pfKey(RECENT_LS));
    if (!a.length) return '';
    var L = ['[최근에 쓴 글 — 이번 글은 이것들과 다르게]',
      '아래 제목·첫 문장과 같은 표현, 같은 문장 틀을 쓰지 않습니다.'];
    a.slice().reverse().forEach(function (x) {
      if (x.title) L.push('- 제목: ' + x.title);
      if (x.first) L.push('- 첫 문장: ' + x.first);
    });
    return L.join('\n');
  }

  /* ── 생성 후 문체 검사 (표시만 한다 — 글은 고치지 않는다) ──
     금지 표현이 남았는지, 「해요」체가 섞였는지, 이모지가 많은지 세어 결과 화면 위에 알려 준다.
     ⚠️ 다시 쓰게 하면 요금이 두 번 나간다. 표시만 하고 고치는 건 사장님 몫. */
  var CHECK_WORDS = ['안녕하세요', '알아보겠습니다', '고민이신가요', '있으신가요', '많은 분들이', '이상으로', '도움이 되셨', '공감과 댓글',
    '꼼꼼하게', '꼼꼼히', '말끔하게', '말끔히', '깔끔하게', '확 달라진', '눈에 띄게', '새것처럼', '쾌적한', '상쾌한', '놀라운', '완벽한', '최고의', '대박',
    '뿐만 아니라', '단순히', '무엇보다', '결론적으로', '그야말로', '특히나'];
  function styleCheck(text) {
    var t = String(text || '');
    var found = [];
    var okd = function (w) { return !!(window.BlogLearn && BlogLearn.allows(w)); };   // 내 말투로 정한 표현은 뺀다
    CHECK_WORDS.forEach(function (w) { if (t.indexOf(w) >= 0 && !okd(w)) found.push(w); });
    /* 「해요」체 — 문장 끝의 '요.' '요!' 와 줄 끝의 '요' (단, '주세요'·'세요' 요청형은 뺀다) */
    var yo = okd('해요') ? 0 : (t.match(/[가-힣](?<![세필])요(?=[.!?]|\s*\n|\s*$)/g) || []).length;
    var emo = (t.replace(/[\(（]\s*사진\s*:[^)）]*[\)）]/g, '').match(/\p{Extended_Pictographic}/gu) || []).length;
    return { words: found, yo: yo, emoji: emo };
  }
  ClaudeAI.styleCheck = styleCheck;
  function styleCheckLine(chk, chId) {
    if (!chk) return '';
    var parts = [];
    if (chk.words.length) parts.push('「' + chk.words.slice(0, 5).join('」, 「') + '」' + (chk.words.length > 5 ? ' 외 ' + (chk.words.length - 5) + '개' : ''));
    if (chk.yo) parts.push('「해요」체 ' + chk.yo + '곳');
    var emoMax = (chId === 'insta') ? 3 : (chId === 'naver' ? 0 : 2);
    if (chk.emoji > emoMax && chId !== 'naver') parts.push('이모지 ' + chk.emoji + '개');
    if (!parts.length) return '';
    return '확인할 표현: ' + parts.join(' · ');
  }

  /* ── 현장 체크(빠른 입력) — 업종과 관계없이 쓰는 4묶음 ──
     ☠️ '없는 내용은 지어내지 말라'고 했으니 재료가 없으면 글이 빈약해진다.
        메모를 길게 쓰기 어려운 현장에서 버튼 몇 번으로 재료를 넣게 한다. */
  var QUICK_CHECKS = [
    { k: '상태', opts: ['가벼움', '보통', '심함'] },
    { k: '의뢰 계기', opts: ['정기 관리', '이상 증상', '이사·입주', '처음 의뢰'] },
    { k: '사용 기간', opts: ['1년 미만', '1~3년', '3~5년', '5년 이상'] },
    { k: '방문', opts: ['첫 방문', '재방문'] }
  ];

  /* ═══════════════════════════════════════════════════════════
     ★ 2026-12-23 작업 여러 건 → 글 1편 (사용자 요청, multi_post.js)
     ═══════════════════════════════════════════════════════════ */
  /* ★ 2026-12-23 지침과 학습한 규칙의 순서 (blog_learn.js). 뒤에 오는 것이 이긴다.
       직접 쓴 지침이 있으면  학습한 규칙 → 직접 쓴 지침
       기본 지침이면          기본 지침 → 학습한 규칙
       ☠️ 기본 지침에 「합니다」체가 적혀 있어, 이 순서를 바꾸면 고친 말투가 반영되지 않는다. */
  /* 사용자가 직접 쓴 지침인가 — 저장했어도 기본 지침 그대로면 아니다 */
  function isWritten(chId, pf, guide) {
    var norm = function (x) { return String(x || '').replace(/\s+/g, ''); };
    return hasChGuide(chId, pf && pf.id) && !!norm(guide) && norm(guide) !== norm(indFill((CHANNELS[chId] || {}).defGuide, pf));
  }
  /* 학습한 규칙과 부딪힐 수 있는 지침 = 지금 업종·지금 채널의 직접 쓴 지침 하나 (blog_learn.js)
     다른 업종·채널까지 비교하면 요청이 커지고, 거기서 부딪혔다고 지금 업종에서도 못 배운다.
     다른 업종에서는 그 업종 글을 고칠 때 그 지침과 비교한다. */
  ClaudeAI.writtenGuides = function (chId, pfId) {
    var pf = null, own = '';
    try { pf = Profiles.get(pfId); own = (pf && ClaudeAI.teamGuideOwner(pf.id)) || ''; } catch (e) {}
    var t = getChGuide(chId, pf && pf.id);
    if (!isWritten(chId, pf, t)) return [];
    return [{ ch: chId, pf: (pf && pf.id) || '', label: CHANNELS[chId].label + (pf && pf.name ? ' · ' + pf.name : ''), text: t, locked: !!own }];
  };
  ClaudeAI.updateGuide = function (chId, pfId, text, why, op) {
    setChGuide(chId, text, pfId, why, op);
    try { if (pfId && window.CloudTeams && CloudTeams.refreshIndustryGuides) CloudTeams.refreshIndustryGuides(pfId); } catch (e) {}
  };
  function guideBlocks(chId, guide) {
    var learned = window.BlogLearn ? BlogLearn.blocks(chId) : [];
    if (!guide) return learned;
    var written = isWritten(chId, undefined, guide);
    var g = [userGuideHead([EX_MARKER, EX_PRIVACY]) + '\n\n' + guide];
    return written ? learned.concat(g) : g.concat(learned);
  }
  async function resolveDataUrl(p) {
    var r = null;
    try { r = await Gallery.resolvePhoto(p); } catch (e) {}
    if (!r) return '';
    if (r.dataUrl) return r.dataUrl;
    return new Promise(function (res) {
      var fr = new FileReader();
      fr.onload = function () { res(String(fr.result || '')); };
      fr.onerror = function () { res(''); };
      fr.readAsDataURL(r.blob);
    });
  }
  /* 우선순위대로 읽어 12장을 채운다. 못 읽은 사진은 건너뛰고 다음 것을 쓴다.
     → 마커를 매긴 사진은 전부 AI 가 실제로 본 사진이다. */
  async function collectMixImages(works) {
    var cand = MultiPost.candidates(works), got = [];
    for (var i = 0; i < cand.length && got.length < MultiPost.MAX_PHOTOS; i++) {
      var u = await resolveDataUrl(cand[i].p);
      var im = u ? await dataUrlToResizedBase64(u, 1024) : null;
      if (im) { cand[i].im = im; got.push(cand[i]); }
    }
    return MultiPost.number(got);
  }
  function mixMetaText(works) {
    var L = [];
    works.forEach(function (w, i) {
      var f = w.workType === 'facility' ? w.fac : null;
      L.push('[작업 ' + (i + 1) + ']', '현장/작업명: ' + (w.apt || '(미입력)'));
      if (w.date) L.push('작업일: ' + w.date + (w.endDate && w.endDate !== w.date ? ' ~ ' + w.endDate : ''));
      L.push('작업유형: ' + (w.workType === 'facility' ? '공용시설' : '가정용'));
      (w.units || []).forEach(function (u) {
        if (!u) return;
        var c = u.customer || {};
        L.push('- ' + (u.name || '') + (c.workTarget ? ' / 작업대상: ' + c.workTarget : '') +
          (c.price ? ' / 가격: ' + c.price : '') + (c.memo ? ' / 메모: ' + c.memo : ''));
        (u.specials || []).forEach(function (sp) {
          var d = String((sp && sp.desc) || '').trim();
          if (d) L.push('  · 특이사항: ' + d);
        });
      });
      if (f && f.workTarget) L.push('시설 작업대상: ' + f.workTarget);
      if (f && f.memo) L.push('시설 메모: ' + f.memo);
      if (w.memo) L.push('이 작업의 메모: ' + w.memo.replace(/\n+/g, ' / '));
      L.push('');
    });
    return L.join('\n').trim();
  }
  /* ★ 2026-12-24 합친 글 구조 3종 (사용자 요청: 기본 자동 + 직접 선택).
     ⚠️ id 를 바꾸면 사용자가 고른 값(localStorage)이 안 맞는다.
     ☠️ 어떤 구조든 작업마다 자기 문단이 따로 있어야 한다. 한 문단에 섞으면 사진이 갈 자리가 없다. */
  var MIX_STRUCTS = [
    { id: 'group', name: '작업별 모음형', desc: '작업마다 소제목', guide: [
      '- 첫 문단: {언제} 지역과 건수, 작업 종류를 한두 문장으로 적습니다.',
      '- 본문: 작업마다 소제목을 하나씩 두고 [작업 1]부터 순서대로 씁니다. 소제목은 지역이나 단지명과 작업 대상으로 짓습니다.',
      '- 작업마다 다른 점(기기, 상태, 처리 내용)을 중심으로 씁니다. 공통된 과정은 한 번만 설명하고 반복하지 않습니다.'] },
    { id: 'diff', name: '비교형', desc: '작업마다 다른 점을 중심으로', guide: [
      '- 첫 문단: 이번 작업들이 기기, 오염 상태, 처리 방법에서 어떻게 달랐는지 한두 문장으로 적습니다.',
      '- 본문: 작업마다 소제목을 하나씩 두고, 소제목은 그 작업에서 다른 점으로 짓습니다. 둘째 작업부터는 앞 작업과 다른 점을 먼저 적습니다.',
      '- 마지막 문단 앞에 작업별 차이를 정리한 문단을 하나 넣습니다. 이 문단에는 사진 마커를 넣지 않습니다.',
      '- 차이는 [작업 정보]와 사진에서 확인되는 것만 적습니다. 뚜렷한 차이가 없으면 지어내지 않고 각 작업의 내용을 적습니다.'] },
    { id: 'day', name: '하루 기록형', desc: '작업한 순서대로, 소제목 없이', guide: [
      '- 소제목을 쓰지 않습니다. [작업 1]부터 작업한 순서대로 문단을 이어서 씁니다.',
      '- 첫 문단: 첫 작업의 지역과 기기로 바로 시작합니다.',
      '- 작업이 바뀔 때는 새 문단으로 나누고, 그 문단의 첫 문장에 지역이나 단지명과 기기를 적습니다.',
      '- 이동 과정, 날씨, 시각처럼 [작업 정보]에 없는 내용은 쓰지 않습니다.'] }
  ];
  var MIX_PICK_LS = 'ai_blog_mix_struct_pick', MIX_NEXT_LS = 'ai_blog_mix_struct_next';
  function mixPick() { try { return localStorage.getItem(MIX_PICK_LS) || 'auto'; } catch (e) { return 'auto'; } }
  /* 자동이면 차례대로. 하루 기록형은 날짜가 모두 같을 때만 자동으로 고른다 */
  function mixStructOf(pick, oneDay) {
    var hit = MIX_STRUCTS.filter(function (x) { return x.id === pick; })[0];
    if (hit) return hit;
    var list = MIX_STRUCTS.filter(function (x) { return oneDay || x.id !== 'day'; }), n = 0;
    try { n = parseInt(localStorage.getItem(MIX_NEXT_LS) || '0', 10) || 0; localStorage.setItem(MIX_NEXT_LS, String(n + 1)); } catch (e) {}
    return list[Math.abs(n) % list.length];
  }
  function mixStructGuide(works, photos, pick) {
    var n = works.length;
    /* 사진 사이에 2~3문장을 쓰게 하므로 사진이 많으면 그만큼 길어야 한다(사진 1장에 약 90자) */
    var lo = Math.max(250 * n + 300, 90 * photos + 200);
    var oneDay = works.every(function (w) { return w.date === works[0].date; });
    var st = mixStructOf(pick, oneDay);
    return [
      '[이번 글의 구조 — 작업 ' + n + '건 · ' + st.name + ']',
      '- 서로 다른 작업 ' + n + '건을 글 1편으로 씁니다.',
      '- 분량: ' + lo.toLocaleString() + '~' + (lo + 400).toLocaleString() + '자.'
    ].concat(st.guide.map(function (x) { return x.replace('{언제}', oneDay ? '하루 동안 작업한' : '작업한'); }), [
      '- 「작업 1」 같은 번호는 글에 쓰지 않습니다.',
      '- 각 작업의 문단에는 그 작업의 정보와 사진만 씁니다. 다른 작업의 내용과 섞지 않습니다.',
      '- 마지막 문단: 문의 안내.'
    ]).join('\n');
  }
  function mixMarkGuide(works, items) {
    var L = ['[작업별 사진 자리 — 마커는 반드시 해당 작업을 쓴 문단 사이에만 넣는다]'];
    works.forEach(function (w, i) {
      var mk = items.filter(function (x) { return x.w === i; }).map(function (x) { return markerOf(x.kind, x.n); });
      L.push('- [작업 ' + (i + 1) + ']: ' + (mk.length ? mk.join(' ') : '사진 없음 (마커를 넣지 않음)'));
    });
    L.push('- 마커 번호를 바꾸지 마세요. 번호가 바뀌면 다른 작업의 사진이 들어갑니다.');
    return L.join('\n');
  }
  /* 돌려주는 값: { text, mix } */
  async function generateMixPost(works, memo, pick, items) {
    var ch = CHANNELS.naver;
    if (!items) items = await collectMixImages(works);
    var inv = { before: 0, after: 0, special: 0, total: items.length };
    items.forEach(function (x) { inv[x.kind]++; });
    var markGuide = photoMarkGuide(inv), guide = getChGuide('naver');
    var sys = [indFill(ch.sys), COMMON_WRITE_GUIDE, PRIVACY_RULE, TITLE_BLOCK_GUIDE];
    if (markGuide) sys.push(markGuide, mixMarkGuide(works, items));
    var sb = styleBlock(), rb = recentBlock();
    if (sb) sys.push(sb);
    if (rb) sys.push(rb);
    sys = sys.concat(guideBlocks('naver', guide));
    /* 한 작업 기준으로 적어 둔 분량·소제목 지침이 이기면 작업별로 나뉘지 않는다 → 사용자 지침 뒤 */
    sys.push('[이번 글은 여러 작업을 묶는 글입니다 — 분량·소제목·순서는 이 구조를 따르고, 나머지는 위 사용자 지침을 따릅니다]\n' + mixStructGuide(works, items.length, pick));
    var content = [];
    items.forEach(function (x, i) {
      content.push({ type: 'text', text: '[사진 ' + (i + 1) + '] 이 사진 = ' + markerOf(x.kind, x.n) + ' 자리 · [작업 ' + (x.w + 1) + '] ' + _KIND_TX[x.kind] });
      content.push({ type: 'image', source: { type: 'base64', media_type: x.im.media_type, data: x.im.data } });
    });
    content.push({ type: 'text', text: '아래 작업 ' + works.length + '건의 정보' + (items.length ? '와 사진' : '') + '을 바탕으로 ' + ch.label + ' 글 1편을 작성해줘.\n\n[작업 정보]\n' + mixMetaText(works) +
      (memo ? '\n\n[추가 메모/강조점 — 글 전체]\n' + memo : '') +
      '\n\n※ 글 맨 위에 [추천 제목] 세 개를 먼저 적고, 빈 줄 하나 뒤부터 본문을 써줘.' +
      (markGuide ? '\n\n※ 마커를 빠짐없이, 각 작업을 쓴 문단 사이에 넣어줘.' : '') });
    /* ⚠️ 4000 은 서버(vercel-proxy MAX_TOKENS_CAP)의 상한이다 */
    var out = await callClaude({ model: getBlogModel(), max_tokens: Math.min(4000, 2200 + 400 * works.length), timeout: POST_TIMEOUT_MS, system: sys.join('\n\n'), messages: [{ role: 'user', content: content }] });
    var cut = ClaudeAI.wasTruncated();
    out = MultiPost.fixMarkers(out, items, markerOf);
    try { rememberRecent(out); } catch (e) {}
    return { cut: cut, text: out, mix: MultiPost.toMix(works, items, function (x) { return out.indexOf(markerOf(x.kind, x.n)) >= 0; }) };
  }

  /* ═══════════════════════════════════════════════════════════
     ★ 2026-12-24 한번에 쓰기 (사용자 요청) — 정보를 한 번 넣고 고른 플랫폼 글을 모두 만든다
       블로그  = 요청 1번 (길고 사진 자리가 필요하다)
       나머지  = 묶어서 요청 1번 (사진을 플랫폼마다 다시 보내면 요금이 그만큼 는다)
       횟수도 똑같이 센다: 블로그 1회 + 나머지 묶음 1회
     ═══════════════════════════════════════════════════════════ */
  var SNS_KEYS = ['naver', 'daangn', 'insta', 'facebook'];
  var SNS_SHORT = { naver: '블로그', daangn: '당근', insta: '인스타', facebook: '페이스북' };
  var SNS_PICK_LS = 'ai_sns_pick';
  function snsPick() {
    var a = lsGetArr(SNS_PICK_LS).filter(function (k) { return SNS_KEYS.indexOf(k) >= 0; });
    return a.length ? a : ['naver'];
  }
  /* 짧은 글용 구조 설명. 분량·소제목은 각 플랫폼 지침이 정한다. 키 = BLOG_STRUCTS·MIX_STRUCTS 의 id */
  var SNS_STRUCT = {
    steps: '작업한 순서대로 씁니다.',
    compare: '작업 전 상태와 작업 후 상태를 비교해 씁니다.',
    request: '의뢰 내용, 현장 상태, 처리 순서로 씁니다. 의뢰 내용이 없으면 작업 종류와 기기로 시작하고 지어내지 않습니다.',
    parts: '작업한 부위별로 상태와 처리 내용을 짧게 씁니다.',
    short: '꼭 필요한 내용만 짧게 씁니다.',
    group: '작업마다 1~2문장씩 나누어 차례로 씁니다.',
    diff: '작업마다 달랐던 점(기기, 상태, 처리)을 중심으로 씁니다.',
    day: '작업한 순서대로 이어서 씁니다.'
  };
  /* 짧은 글과 업종 확인은 작은 사진으로 충분하다 — 올리는 시간과 AI 사용량을 줄인다. 이미 줄인 사진을 한 번 더 줄인 복사본이다 */
  var SNS_DIM = 640;
  async function smallImg(im, dim) {
    var s = await dataUrlToResizedBase64('data:' + im.media_type + ';base64,' + im.data, dim) || im;
    return { type: 'image', source: { type: 'base64', media_type: s.media_type, data: s.data } };
  }
  /* 다시 만들기 — 앞 글과 비슷하게 나오지 않게. 블로그는 최근 글 피하기(recentBlock)가 같은 일을 한다 */
  function prevGuide(t) { return '[다시 쓰는 글]\n- 아래 글이 마음에 들지 않아 새로 씁니다. 첫 문장과 문장 표현을 다르게 쓰고, 사실은 바꾸지 않습니다.\n<앞 글>\n' + String(t).slice(0, 2000) + '\n</앞 글>'; }
  /* job: { works, items, memo, checks, st, picked, prev } → { texts:{ch:글}, cut } */
  async function generateSnsPosts(chs, job) {
    var n = job.works ? job.works.length : 1, content = [];
    var sys = [indFill('당신은 오늘 이 {업종} 작업을 직접 한 업체입니다. 같은 작업을 서로 다른 플랫폼에 올릴 글을 플랫폼마다 1편씩 씁니다. 이 글은 {업종} 작업에 대한 글입니다 — 다른 업종의 내용을 끌어오지 마세요.'),
      COMMON_WRITE_GUIDE, PRIVACY_RULE];
    var st = job.st ? '[이번 글의 구조 — ' + job.st.name + ']\n- ' + (SNS_STRUCT[job.st.id] || '') + '\n- 분량과 형식은 각 플랫폼 지침을 따릅니다.' : '';
    if (st && !job.picked) sys.push(st);
    if (n > 1) sys.push('[여러 작업]\n- 서로 다른 작업 ' + n + '건을 글 1편에 담습니다. 작업끼리 내용을 섞지 않습니다.\n- 「작업 1」 같은 번호는 글에 쓰지 않습니다.');
    chs.forEach(function (k) {
      sys.push(['<' + CHANNELS[k].label + ' 글에만 적용하는 지침>', indFill(CHANNELS[k].sys)].concat(guideBlocks(k, getChGuide(k)), '</' + CHANNELS[k].label + ' 글에만 적용하는 지침>').join('\n\n'));
    });
    if (st && job.picked) sys.push(st + '\n- 사용자가 고른 구조이므로 글의 순서는 이 구조를 따릅니다.');
    sys.push('[출력 형식 — 반드시 지킨다]\n- 플랫폼마다 아래 구분 줄을 쓰고 다음 줄부터 그 글을 씁니다. 구분 줄과 글 외에는 아무것도 쓰지 않습니다.\n' +
      chs.map(function (k) { return '=== ' + k + ' ===\n(' + CHANNELS[k].label + ' 글)'; }).join('\n') +
      '\n- 플랫폼마다 문장을 새로 씁니다. 같은 문장을 옮겨 쓰지 않습니다.\n- 사진 자리 표시나 추천 제목은 넣지 않습니다.\n- 업종과 사진은 사용자가 이미 확인했습니다. 되묻거나 의견·안내를 적지 않고 글만 씁니다.');
    if (job.works) {
      /* 작업마다 고르게 8장까지 — 짧은 글이라 12장을 다 볼 필요가 없다 */
      var by = job.works.map(function (w, i) { return job.items.filter(function (x) { return x.w === i; }); }), pick = [];
      for (var q = 0; pick.length < Math.min(8, job.items.length); q++) by.forEach(function (l) { if (l[q] && pick.length < 8) pick.push(l[q]); });
      for (var y = 0; y < pick.length; y++) {
        content.push({ type: 'text', text: '[사진 ' + (y + 1) + '] [작업 ' + (pick[y].w + 1) + '] ' + _KIND_TX[pick[y].kind] });
        content.push(await smallImg(pick[y].im, SNS_DIM));
      }
    } else {
      (await collectWorkImages(8, null, SNS_DIM)).forEach(function (im, i) {
        if (im.label) content.push({ type: 'text', text: '[사진 ' + (i + 1) + '] ' + im.label });
        content.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } });
      });
    }
    content.push({ type: 'text', text: '아래 정보' + (content.length ? '와 사진' : '') + '을 바탕으로 ' + chs.map(function (k) { return CHANNELS[k].label; }).join(', ') + ' 글을 각각 1편씩 작성해줘.\n\n[작업 정보]\n' +
      (job.works ? mixMetaText(job.works) : currentWorkMeta().text) +
      (job.checks ? '\n\n[현장 체크]\n' + job.checks : '') + (job.memo ? '\n\n[추가 메모/강조점]\n' + job.memo : '') });
    if (job.prev) sys.push(prevGuide(job.prev));
    var out = await callClaude({ model: getBlogModel(), max_tokens: Math.min(4000, 1000 + 1200 * chs.length), timeout: POST_TIMEOUT_MS, system: sys.join('\n\n'), messages: [{ role: 'user', content: content }] });
    var cut = ClaudeAI.wasTruncated(), texts = splitSns(out, chs);
    if (!Object.keys(texts).length) console.warn('[SNS] 글을 나누지 못했습니다', out);
    return { texts: texts, cut: cut, raw: String(out || '').replace(/\s+/g, ' ').trim() };
  }
  /* ★ 2026-12-24 업종 확인 (사용자 신고: 에어컨 작업에 업종을 세탁기청소로 넣었더니 에어컨 사진을 보고 세탁기 글을 썼다)
       글을 만들기 전에 사진·작업 정보가 업종과 맞는지 묻는다. 다르면 업종을 수정할지, 업종은 두고 실제 작업에 맞춰 쓸지 고르게 한다.
       · 글쓰기 요청 안에서 함께 시키지 않는 이유: 블로그와 SNS 가 따로 판단해 한쪽만 통과할 수 있다
       · 확인에 실패하면(신호 없음 등) 막지 않는다. 한 번 맞다고 나온 작업은 다시 묻지 않는다 */
  var _indOk = {}, _indAs = {}, IND_WAIT_MS = 15000;
  function indKey(job) {
    var w = job.works ? job.works.map(function (x) { return x.folder || x.id || x.apt; }).join('+')
      : [typeof currentFolderName !== 'undefined' && currentFolderName, typeof currentWorkId !== 'undefined' && currentWorkId].join('|');
    return indTokens().ind + '|' + w + '|' + (job.works ? mixMetaText(job.works) : currentWorkMeta().text);
  }
  function parseInd(raw, n) {
    var m = String(raw || '').match(/\{[\s\S]*\}/), r = null;
    try { r = m && JSON.parse(m[0]); } catch (e) {}
    if (!r || r.match !== false || !String(r.seen || '').trim()) return null;      // 애매하면 막지 않는다
    var w = [].concat(r.works || []).map(Number).filter(function (x, i, a) { return x >= 1 && x <= n && x % 1 === 0 && a.indexOf(x) === i; });
    return { seen: String(r.seen).trim().slice(0, 30), works: w.length ? w : [1], fit: String(r.fit || '').trim() };
  }
  /* 「그대로 작성」 때 쓸 업종. 내 업종에 맞는 것이 있으면 그 지침까지 쓰고, 없으면 이름만 빌린다(지침은 기본값) */
  function asProfile(bad, ind, n) {
    var hit = null;
    try { hit = bad.fit && bad.works.length === n && Profiles.list().filter(function (p) { return p.name === bad.fit && p.name !== ind; })[0]; } catch (e) {}
    return hit || { id: '_as', name: bad.works.length === n ? bad.seen : ind + '·' + bad.seen, stageLabel: '' };
  }
  /* 돌려주는 값: null = 맞음, { seen, works, fit } = 다름 */
  async function checkIndustry(job) {
    var ind = indTokens().ind, n = job.works ? job.works.length : 1;
    if (/^(현장|기본|기타)$/.test(ind.trim())) { job.chk = 'skip'; return null; }   // 업종을 정하지 않은 작업
    var k = indKey(job), content = [], timer = 0;
    job.chk = 'done';
    job.as = _indAs[k] || null;
    if (_indOk[k]) return null;
    try {
      if (job.works) {
        if (!job.items) job.items = await collectMixImages(job.works);
        for (var i = 0; i < n; i++) {
          var two = job.items.filter(function (x) { return x.w === i; }).slice(0, 2);
          for (var j = 0; j < two.length; j++) content.push({ type: 'text', text: '[작업 ' + (i + 1) + ' 사진]' }, await smallImg(two[j].im, 512));
        }
      } else (await collectWorkImages(4, null, 512)).forEach(function (im) {
        content.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } });
      });
      content.push({ type: 'text', text: '[등록된 업종]\n' + ind + '\n\n[내 업종 목록]\n' + Profiles.list().map(function (p) { return p.name; }).filter(Boolean).join(', ') + '\n\n[작업 정보]\n' + (job.works ? mixMetaText(job.works) : currentWorkMeta().text) + '\n\n이 작업이 등록된 업종과 맞는지 판단해 JSON 하나만 답해줘.' });
      var late = new Promise(function (res, rej) { timer = setTimeout(function () { rej(new Error('시간 초과')); }, IND_WAIT_MS); });
      var bad = parseInd(await Promise.race([late, callClaude({ max_tokens: 200, system: [
        '작업 기록에 업종이 잘못 등록되었는지 확인합니다. 작업한 물건이나 장소가 등록된 업종과 분명히 다를 때만 다르다고 답합니다.',
        '- 예: 업종은 세탁기 청소인데 사진과 작업 정보가 에어컨이면 다릅니다.',
        '- 분해한 부품만 보여 무엇인지 확실하지 않거나, 업종이 여러 물건을 포함할 수 있으면(가전 청소, 입주 청소 등) 맞는 것으로 봅니다.',
        '- 같은 물건이면 청소·설치·수리의 차이는 따지지 않습니다.',
        '- 현장 이름이나 배경에 함께 찍힌 물건만으로 다르다고 하지 않습니다.',
        '맞으면 {"match":true}, 다르면 {"match":false,"seen":"실제로 작업한 물건이나 장소(짧은 명사)","works":[업종과 다른 작업의 번호],"fit":"[내 업종 목록]에서 실제 작업에 맞는 이름 그대로, 없으면 빈 값"} 만 출력합니다.'
      ].join('\n'), messages: [{ role: 'user', content: content }] })]), n);
      if (!bad) _indOk[k] = 1;
      return bad;
    } catch (e) { job.chk = 'skip'; console.warn('[업종 확인] 건너뜀', e && e.message); return null; }
    finally { clearTimeout(timer); }
  }
  /* 업종이 다를 때 고르는 창. 어느 쪽이든 고르면 바로 이어서 글을 만든다(onGo).
     AI 판단이 틀렸으면 「업종 수정」에서 지금 업종을 다시 고르면 된다. */
  function showIndWarn(bad, job, onGo) {
    var ind = indTokens().ind, n = job.works ? job.works.length : 1, as = asProfile(bad, ind, n);
    var names = job.works ? bad.works.map(function (i) { return job.works[i - 1].apt || '(작업명 미입력)'; }).join(', ') : '';
    var ov = overlayShell('<div style="font-size:16px;font-weight:800;margin-bottom:8px;">업종이 실제 작업과 다릅니다</div>' +
      '<div style="font-size:13px;line-height:1.7;margin-bottom:12px;">' + (names ? '작업: <b>' + esc(names) + '</b><br>' : '') +
        '등록된 업종: <b>' + esc(ind) + '</b><br>사진·작업 정보: <b>' + esc(bad.seen) + '</b></div>' +
      (n > 1 ? '' : '<button class="btn b-blue" id="indFix" style="width:100%;justify-content:center;">업종 수정</button>' +
        '<div style="font-size:12px;color:var(--mu);line-height:1.6;margin:4px 0 12px;">업종을 고르면 그 업종으로 글을 만듭니다.</div>') +
      '<button class="btn b-ghost" id="indGo" style="width:100%;justify-content:center;">그대로 작성</button>' +
      '<div style="font-size:12px;color:var(--mu);line-height:1.6;margin:4px 0 12px;">등록된 업종은 바꾸지 않고, 글은 <b>' + esc(as.name) + '</b> 작업으로 씁니다.</div>' +
      (n > 1 ? '<div style="font-size:12px;color:var(--mu);line-height:1.6;margin-bottom:12px;">업종을 수정하려면 해당 작업을 열어 작업 화면 오른쪽 위에서 바꿔 주세요.</div>' : '') +
      '<button class="btn b-ghost" id="indClose" style="width:100%;justify-content:center;">취소</button>', 862);
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#indClose').onclick = close;
    ov.querySelector('#indGo').onclick = function () { var k = indKey(job); close(); _indOk[k] = 1; _indAs[k] = as; onGo(); };
    var fix = ov.querySelector('#indFix');
    if (fix) fix.onclick = function () {
      ProfilesUI.openSwitcher(function () { var k = indKey(job); close(); _indOk[k] = 1; delete _indAs[k]; onGo(); });
    };
  }
  /* 구분 줄로 나눈다. 플랫폼이 하나인데 구분 줄이 없으면 전체가 그 글이다 */
  function splitSns(out, chs) {
    /* AI 가 구분 줄을 「**=== insta ===**」·「=== 인스타그램 ===」처럼 조금 다르게 쓸 때도 받는다 */
    var KO = { '당근': 'daangn', '인스타': 'insta', '페이스북': 'facebook' };
    var parts = String(out || '').split(/^[ \t*#`]*={2,}[ \t]*(daangn|insta|facebook|당근|인스타|페이스북)[^=\n]*={2,}[ \t*`]*$/mi), t = {};
    /* 구분 줄 대신 플랫폼 이름만 제목 줄로 쓴 경우 (「## 당근 소식」, 「**[인스타그램]**」) */
    if (parts.length === 1) parts = parts[0].split(/^[ \t]*(?:[#*<\[【][#*<\[【 \t]*)(daangn|insta|facebook|당근|인스타|페이스북)(?:그램)?(?: ?소식)?(?: ?글)?[ \t]*[\]】>*:]*[ \t]*$/mi);
    for (var i = 1; i < parts.length; i += 2) {
      var k = KO[parts[i]] || parts[i].toLowerCase(), v = (parts[i + 1] || '').trim();
      if (chs.indexOf(k) >= 0 && v && !t[k]) t[k] = v;
    }
    if (chs.length === 1 && parts.length === 1 && parts[0].trim()) t[chs[0]] = parts[0].trim();
    return t;
  }
  /* ★ 2026-12-24 대기 창에 플랫폼별 진행 상태를 보여 준다 (사용자 요청)
       실제 요청의 상태만 적는다 — 당근·인스타·페이스북은 요청 1개라 함께 완료된다. */
  var STEP_TX = { wait: '대기 중', run: '생성 중', check: '확인 중', again: '다시 시도 중', done: '완료', skip: '건너뜀', fail: '실패' };
  function openSteps(title, chs, withCheck) {
    showOverlay(title);
    var stop = startBusyProgress([' ']), box = document.createElement('div'), row = {};
    box.id = 'ovSteps';
    box.style.cssText = 'margin-top:10px;font-size:13px;line-height:2;';
    (withCheck ? ['check'] : []).concat(chs).forEach(function (k) {
      var d = document.createElement('div');
      d.style.cssText = 'display:flex;justify-content:space-between;gap:12px;';
      d.innerHTML = '<span></span><span></span>';
      d.firstChild.textContent = k === 'check' ? '업종 확인' : CHANNELS[k].label;
      row[k] = d.lastChild;
      box.appendChild(d);
    });
    var old = document.getElementById('ovSteps');
    if (old) old.remove();
    document.getElementById('progLb').insertAdjacentElement('afterend', box);
    var me = {
      set: function (k, st) {
        if (!row[k]) return;
        row[k].textContent = STEP_TX[st];
        row[k].style.color = st === 'done' ? 'var(--ac,#0f766e)' : st === 'fail' ? '#b91c1c' : st === 'wait' || st === 'skip' ? 'var(--mu)' : '#b45309';
        row[k].style.fontWeight = st === 'wait' || st === 'skip' ? '500' : '800';
      },
      close: function () { stop(); box.remove(); hideOverlay(); },
      /* 마지막 글이 완료되는 순간 창이 닫히면 「완료」를 볼 수 없다 */
      end: function () {
        stop(); setProg(100, '');
        document.getElementById('ovTitle').textContent = '글 작성이 완료되었습니다';
        return new Promise(function (r) { setTimeout(function () { me.close(); r(); }, 1800); });
      }
    };
    if (withCheck) me.set('check', 'check');
    chs.forEach(function (k) { me.set(k, withCheck ? 'wait' : 'run'); });
    return me;
  }
  /* 고른 플랫폼 글을 동시에 만든다. 한쪽이 실패해도 나머지는 남긴다.
     돌려주는 값: { ch: { text, mix, cut } | { err } }. 횟수는 묶음마다 처음 성공했을 때 한 번만 센다. */
  async function runSnsJob(job, chs) {
    var as = job.as && window.Profiles && Profiles.writeAs;
    if (as) Profiles.writeAs(job.as);
    try { return await runSnsParts(job, chs); }
    finally { if (as) Profiles.writeAs(null); }
  }
  async function runSnsParts(job, chs) {
    var res = {}, sns = chs.filter(function (k) { return k !== 'naver'; }), run = [];
    var show = function (ks, st) { if (job.on) ks.forEach(function (k) { job.on(k, st || (res[k].err ? 'fail' : 'done')); }); };
    show(chs, 'run');
    var pay = function (g) {
      if (job.paid[g]) return;
      job.paid[g] = 1;
      try { if (window.Subs) Subs.consumeAI('blog'); } catch (e) {}
    };
    /* 도착하는 대로 저장한다 — 다른 글을 기다리는 사이 앱이 꺼져도 차감된 글은 남는다 */
    var keep = function (k) { if (res[k].text) res[k].pid = savePostToWork(k, res[k].text, null, res[k].mix); };
    if (job.works && !job.items) job.items = await collectMixImages(job.works);
    if (chs.indexOf('naver') >= 0) run.push((async function () {
      try {
        if (job.works) res.naver = await withRetry(function () { return generateMixPost(job.works, job.memo, job.st.id, job.items); }, function () { show(['naver'], 'again'); });
        else {
          var o = { st: job.st, picked: job.picked, checks: job.checks };
          res.naver = { text: await withRetry(function () { return generatePost('naver', job.memo, o); }, function () { show(['naver'], 'again'); }), cut: o.cut };
        }
        if (!String(res.naver.text || '').trim()) throw new Error('빈 응답을 받았습니다');
        pay('naver');
        keep('naver');
      } catch (e) { res.naver = { err: (e && e.message) || '알 수 없는 오류' }; }
      show(['naver']);
    })());
    if (sns.length) run.push((async function () {
      try {
        var ask = function () { return generateSnsPosts(sns, job); }, again = function () { show(sns, 'again'); }, r = await withRetry(ask, again);
        if (!Object.keys(r.texts).length) { again(); r = await withRetry(ask); }      // 글 대신 다른 말을 보냈다 — 한 번 더
        var mix = job.works ? MultiPost.toMix(job.works, job.items) : null;
        sns.forEach(function (k, i) {
          res[k] = r.texts[k] ? { text: r.texts[k], mix: mix, cut: r.cut && i === sns.length - 1 } : { err: r.cut ? '글이 길어 끝까지 작성되지 않았습니다' : r.raw && !Object.keys(r.texts).length ? 'AI가 글 대신 다른 답을 보냈습니다: 「' + r.raw.slice(0, 120) + '」' : '이 글이 응답에 없습니다' };
        });
        if (Object.keys(r.texts).length) pay('sns');
        sns.forEach(keep);
      } catch (e) { sns.forEach(function (k) { res[k] = { err: (e && e.message) || '알 수 없는 오류' }; }); }
      show(sns);
    })());
    await Promise.all(run);
    return res;
  }

  async function generatePost(chId, memo, opts) {
    opts = opts || {};
    var ch = CHANNELS[chId] || CHANNELS.naver;
    var meta = currentWorkMeta();
    /* ★ 2026-12-13 블로그는 마커 자리 사진을 다 보여 주려고 최대 12장(마커 상한과 같음) */
    var _mcnt = (chId === 'naver') ? markCounts(photoInventory()) : null;
    var images = await collectWorkImages(_mcnt ? MARK_MAX : 8, _mcnt);
    var guide = getChGuide(chId);
    var checks = String(opts.checks || '').trim();
    var sys = indFill(ch.sys);   // ★ AI 역할 문구도 지금 업종으로 (안 하면 조명 글이 에어컨 쪽으로 끌려간다)
    sys += '\n\n' + COMMON_WRITE_GUIDE;   // ★ 전 채널 공통 지침(안전정책·문체·SEO)
    sys += '\n\n' + PRIVACY_RULE;         // ★ 2026-09-22 한 곳으로 모은 개인정보 규칙
    /* ★ 2026-09-01 사진 배치 규칙은 사용자 지침 **앞**에 둔다.
         사용자가 예전 지침("(사진: 작업 전) (사진: 작업 후) 로 표시")을 저장해 뒀을 수 있는데,
         마커 형식만은 새 규칙이 이겨야 한다 → USER_GUIDE_HEAD 에서 그 하나만 예외로 못 박는다. 마커가 사진으로 바뀌는 곳은 PC 링크(post.html)뿐이라
         네이버 블로그에서만 켠다 — 인스타/당근 캡션에 마커가 남으면 지저분하다. */
    var markGuide = (chId === 'naver') ? photoMarkGuide(photoInventory()) : '';
    /* 추천 제목 블록은 블로그 글에만 붙인다 — 인스타·당근 캡션에 제목 후보가 있으면 지저분하다 */
    if (chId === 'naver') sys += '\n\n' + TITLE_BLOCK_GUIDE;
    if (markGuide) sys += '\n\n' + markGuide;
    /* ★ 2026-12-12 글 구조 (네이버만)
         자동  → 차례대로 돌린다. 재료가 적으면 「짧은 기록형」으로 바꾼다(차례는 그대로 넘어간다).
                 사용자 지침 **앞**에 둔다 — 지침에 길이·소제목을 적어 둔 사람은 그쪽이 이긴다.
         직접 고름 → 사용자 지침 **뒤**에 둔다. 이번 글에서 분명히 고른 것이라 길이·소제목·순서는 이게 이긴다. */
    var struct = null, structPicked = false;
    if (chId === 'naver') {
      var pick = opts.struct || 'auto';
      if (opts.st) { struct = opts.st; structPicked = !!opts.picked; }      // 한번에 쓰기 — 모든 플랫폼이 같은 구조
      else if (pick !== 'auto' && structById(pick)) { struct = structById(pick); structPicked = true; }
      else { struct = nextAutoStruct(); if (thinMaterial(memo, checks)) struct = structById('short'); }
    }
    var structText = struct ? ['[이번 글의 구조 — ' + struct.name + ']'].concat(struct.guide).join('\n') : '';
    if (struct && !structPicked) sys += '\n\n' + structText;
    /* ★ 2026-12-12 말투 참고·최근 글 피하기 (네이버만) — 사용자 지침보다 앞. 사용자 지침이 이긴다. */
    if (chId === 'naver') {
      var _sb = styleBlock(); if (_sb) sys += '\n\n' + _sb;
      var _rb = recentBlock(); if (_rb) sys += '\n\n' + _rb;
    }
    /* ☠️ 사용자 지침은 **맨 마지막**이다. 앞에 붙는 규칙에 '최우선' 같은 말이 있으면
         뒤에 와도 밀린다 — 그래서 자리와 머리말을 같이 고쳤다(USER_GUIDE_HEAD 주석). */
    guideBlocks(chId, guide).forEach(function (g) { sys += '\n\n' + g; });
    if (struct && structPicked) {
      sys += '\n\n[이번 글은 사용자가 고른 구조로 씁니다 — 분량·소제목·순서는 이 구조를 따르고, 나머지는 위 사용자 지침을 따릅니다]\n' + structText;
    }
    var content = [];
    /* ★ 사진마다 이름표를 앞에 붙인다 — 어느 호실의 전/후인지 알아야 구체적으로 쓴다 */
    images.forEach(function (im, i) {
      if (im.label) content.push({ type: 'text', text: '[사진 ' + (i + 1) + '] ' +
        (markGuide ? (im.marker ? '이 사진 = ' + im.marker + ' 자리 · ' : '본문 마커 없음(참고용) · ') : '') + im.label });
      content.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } });
    });
    var ask = '아래 작업 정보' + (memo ? '와 추가 메모' : '') + (images.length ? '와 전/후 사진' : '') + '를 바탕으로 ' + ch.label + ' 글을 작성해줘.\n\n[작업 정보]\n' + meta.text;
    if (checks) ask += '\n\n[현장 체크]\n' + checks;
    if (memo) ask += '\n\n[추가 메모/강조점]\n' + memo;
    if (chId === 'naver') ask += '\n\n※ 글 맨 위에 [추천 제목] 세 개를 먼저 적고, 빈 줄 하나 뒤부터 본문을 써줘.';
    if (struct) ask += '\n\n※ 본문은 [' + struct.name + '] 구조로 써줘.';
    if (markGuide) ask += '\n\n※ 위 [사진 배치 규칙]의 마커를 빠짐없이, 본문 문단 사이사이에 흩어서 넣어줘.';
    if (markGuide && images.unseenMarkers && images.unseenMarkers.length) {
      ask += '\n\n[사진을 첨부하지 못한 마커 — 이 자리의 사진 내용은 추측해 설명하지 말 것]\n' + images.unseenMarkers.join('\n');
    }
    content.push({ type: 'text', text: ask });
    var _out = await callClaude({ model: getBlogModel(), max_tokens: 2200, timeout: POST_TIMEOUT_MS, system: sys, messages: [{ role: 'user', content: content }] });
    opts.cut = ClaudeAI.wasTruncated();   // 동시에 도는 요청이 덮기 전에 바로 읽는다
    /* ☠️ 받은 그대로 쓰지 않는다 — 마커를 우리 형식으로 바로잡는다(위 normalizeMarkers 주석).
         여기서 고쳐 두면 편집 상자·복사·PC 링크·참고 화면이 모두 같은 글자를 본다.
         마커를 안 쓰는 채널(인스타·당근 등)은 markGuide 가 비어 있으니 손대지 않는다. */
    if (markGuide) { try { _out = normalizeMarkers(_out); } catch (e) { console.warn('[마커] 정리 실패', e && e.message); } }
    if (chId === 'naver') { try { rememberRecent(_out); } catch (e) {} }
    return _out;
  }

  // ── 견적 교정 학습 (사용자가 견적서를 고치면 다음 생성에 반영 — 일정 분석과 동일 개념) ──
  var QCORR_LS = 'ai_quote_corrections';
  var QCORR_MAX = 10;   // 견적서는 텍스트가 길어 보관 수 제한
  var QCORR_SHOTS = 3;  // 프롬프트에 넣을 최근 예시 수
  /* ★ 2026-08-16: 견적 교정 학습도 업종별로 분리.
       에어컨 견적을 고친 예시가 조명 견적 생성에 끼어들면 안 된다. */
  function qcorrKey() {
    try {
      if (window.Profiles && Profiles.key) {
        var pf = Profiles.forCurrentWork();
        return Profiles.key(QCORR_LS, pf && pf.id);
      }
    } catch (e) {}
    return QCORR_LS;
  }
  function getQuoteCorrections() {
    try { var a = JSON.parse(localStorage.getItem(qcorrKey()) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function setQuoteCorrections(a) { try { localStorage.setItem(qcorrKey(), JSON.stringify(a || [])); } catch (e) {} }
  function saveQuoteCorrection(inText, outText) {
    if (learnOff('ai_quote_learn_off')) return;
    try {
      inText = String(inText || '').trim(); outText = String(outText || '').trim();
      if (!inText || !outText) return;
      var list = getQuoteCorrections().filter(function (c) { return c.in !== inText; });
      list.push({ in: inText, out: outText, at: Date.now() });
      if (list.length > QCORR_MAX) list = list.slice(list.length - QCORR_MAX);
      setQuoteCorrections(list);
    } catch (e) {}
  }
  function clearQuoteCorrections() { setQuoteCorrections([]); }
  function buildQuoteFewShot() {
    if (learnOff('ai_quote_learn_off')) return '';
    var list = getQuoteCorrections();
    if (!list.length) return '';
    var recent = list.slice(-QCORR_SHOTS);
    var lines = ['', '[과거 교정 예시 — 아래는 사용자가 최종 확정한 견적서다. 형식·말투·가격 산정 방식을 반드시 이 정답 패턴에 맞춰라]'];
    recent.forEach(function (c) {
      /* ☠️ 2026-09-08 — 견적서 전문을 자르지 않고 3건 통째로 싣고 있었다.
           견적서는 원래 긴 글이라 여기가 프롬프트에서 제일 무거웠다.
           형식·말투를 보여 주는 게 목적이므로 앞부분이면 충분하다. */
      lines.push('--- 고객 요청 ---');
      lines.push(String(c.in || '').slice(0, SHOT_MAX));
      lines.push('--- 확정 견적서 ---');
      lines.push(String(c.out || '').slice(0, SHOT_MAX));
    });
    return lines.join('\n');
  }

  async function generateQuote(request, useWork) {
    var guide = getChGuide('quote');
    var sys = indFill(CHANNELS.quote.sys);   // ★ 견적서도 지금 업종 기준
    sys += buildQuoteFewShot();
    /* ☠️ 사용자 지침은 과거 교정 예시 **뒤**에 온다. 예시 블록이 "반드시 이 정답 패턴에
         맞춰라" 라고 말하고 있어서, 앞에 두면 지침(가격표·업체 정보)이 거기에 밀린다. */
    if (guide) sys += '\n\n' + userGuideHead([EX_PRICE]) + '\n\n' + guide;
    var ask = '아래 고객 요청에 맞는 견적서를 작성해줘.\n\n[고객 요청]\n' + (request || '(요청 문자 없음 — 아래 작업 정보 기준)');
    if (useWork) {
      try { var meta = currentWorkMeta(); if (meta && meta.text) ask += '\n\n[참고: 열린 작업 정보]\n' + meta.text; } catch (e) {}
    }
    return await callClaude({ model: getBlogModel(), max_tokens: 1500, system: sys, messages: [{ role: 'user', content: [{ type: 'text', text: ask }] }] });
  }

  function copyText(t) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(t); return true; }
    } catch (e) {}
    try {
      var ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); return true;
    } catch (e) { return false; }
  }

  function overlayShell(innerHtml, z) {
    var ov = document.createElement('div');
    /* ★ 2026-08-27 뒷 화면이 같이 스크롤되던 문제 (사용자 지적)
         · `ov-lock` : state.js 의 body 스크롤 잠금이 이 클래스를 보고 잠근다.
                       고정 id 모달만 보던 잠금에 동적 오버레이를 태우는 표식이다. **빼지 말 것.**
         · `overscroll-behavior:contain` : 오버레이 안에서 끝까지 스크롤했을 때
                       그 힘이 뒷 화면으로 넘어가는 것(스크롤 체이닝)을 막는 두 번째 방어선.
         ⭐ 앞으로 body 에 직접 붙이는 오버레이를 새로 만들면 `ov-lock` 을 같이 붙일 것. */
    ov.className = 'ov-lock';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:' + (z || 850) + ';display:flex;align-items:flex-start;justify-content:center;padding:48px 16px 16px;-webkit-overflow-scrolling:touch;overflow-y:auto;overscroll-behavior:contain;';
    ov.innerHTML = '<div style="background:var(--sf);border-radius:14px;padding:18px;max-width:460px;width:100%;">' + innerHtml + '</div>';
    document.body.appendChild(ov);
    return ov;
  }

  ClaudeAI._overlay = overlayShell;

  // ── API 키 설정 다이얼로그 ──
  function openKeyDialog(cb) {
    var ov = overlayShell(
      '<div style="font-size:16px;font-weight:800;margin-bottom:6px;">⚙️ Claude API 키</div>' +
      '<div style="font-size:11px;color:var(--mu);margin-bottom:12px;line-height:1.5;">키는 이 기기에만 저장됩니다(localStorage). platform.claude.com 에서 발급. ⚠️ 공개 배포 전엔 서버 프록시 권장.</div>' +
      '<label style="font-size:12px;color:var(--mu);font-weight:700;">API 키</label>' +
      '<input class="cust-inp" id="aiKeyInp" type="password" placeholder="sk-ant-..." value="' + esc(getKey()) + '" style="width:100%;margin:4px 0 10px;" autocomplete="off">' +
      '<label style="font-size:12px;color:var(--mu);font-weight:700;">모델</label>' +
      '<input class="cust-inp" id="aiModelInp" type="text" value="' + esc(getModel()) + '" style="width:100%;margin:4px 0 14px;" autocomplete="off">' +
      '<div style="display:flex;gap:8px;">' +
        '<button class="btn b-blue" id="aiKeySave" style="flex:1;">저장</button>' +
        '<button class="btn b-ghost" id="aiKeyCancel">취소</button>' +
      '</div>', 860);
    var close = function () { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('aiKeyCancel').onclick = close;
    document.getElementById('aiKeySave').onclick = function () {
      setKey(document.getElementById('aiKeyInp').value.trim());
      var md = document.getElementById('aiModelInp').value.trim();
      setModel(md || DEFAULT_MODEL);
      toast('저장되었습니다', 'ok');
      close();
      if (cb) cb();
    };
  }
  ClaudeAI.openKeyDialog = openKeyDialog;

  // ── 문자/캡처 분석 → 일정 추가 ──
  function openSmsToSchedule(presetDate) {
    var imgs = [];  // {media_type, data, thumbUrl}
    var ov = overlayShell(
      '<div style="font-size:16px;font-weight:800;margin-bottom:4px;">문자·캡처로 자동 입력</div>' +
      '<div style="font-size:12px;color:var(--mu);margin-bottom:10px;">문자를 붙여넣거나, 대화 캡처 이미지를 첨부하면 날짜·현장·동호수·연락처 등을 자동 추출합니다. (둘 다 가능)</div>' +
      quotaBadge('sched', 'AI 일정등록') +
      '<textarea class="cust-memo" id="aiSmsText" rows="5" placeholder="예) 내일 오후 2시 행복아파트 101동 502호 벽걸이 2대 청소 010-1234-5678" style="width:100%;"></textarea>' +
      '<input type="file" id="aiImgInput" accept="image/*" multiple style="display:none;">' +
      '<div style="display:flex;align-items:center;gap:8px;margin-top:10px;">' +
        '<button class="btn b-ghost" id="aiImgPick" style="font-size:13px;">📷 캡처 이미지 첨부</button>' +
        '<span style="font-size:11px;color:var(--mu);" id="aiImgCnt"></span>' +
      '</div>' +
      '<div id="aiImgPreview" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;"></div>' +
      '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">' +
        '<button class="btn b-blue" id="aiSmsGo" style="flex:1;">분석</button>' +
        '<button class="btn b-ghost" id="aiSmsGuideBtn">지침 편집</button>' +
        '<button class="btn b-ghost" id="aiSmsCancel">취소</button>' +
      '</div>' +
      '<button class="btn b-ghost" id="aiSmsManual" style="width:100%;margin-top:8px;justify-content:center;">직접 입력</button>' +
      '<div style="font-size:11px;color:var(--mu);margin-top:12px;text-align:center;line-height:1.8;"><label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;margin-right:8px;"><input type="checkbox" id="aiCorrToggle"> 🧠 학습 사용</label>분석 학습 <b id="aiCorrCnt">' + getCorrections().length + '</b>건 <a href="#" id="aiCorrReset" style="color:var(--mu);margin-left:6px;">초기화</a><br><span style="font-size:10px;opacity:.8;">결과를 고쳐 저장할수록 다음 분석이 정확해집니다 (예약 등록 전용)</span></div>', 855);
    var close = function () { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('aiSmsCancel').onclick = close;
    document.getElementById('aiSmsGuideBtn').onclick = function () { openChannelGuideline('schedule'); };
    // 수동 입력: 분석 없이 빈 일정 추가 폼 열기
    document.getElementById('aiSmsManual').onclick = function () {
      close();
      if (typeof window.openQuickWorkAdd === 'function') window.openQuickWorkAdd(presetDate || '');
      else toast('예약 등록 화면을 열 수 없습니다', 'err');
    };
    var _rc = document.getElementById('aiCorrReset');
    if (_rc) _rc.onclick = function (e) {
      if (e && e.preventDefault) e.preventDefault();
      if (!getCorrections().length) { toast('학습된 교정이 없습니다', 'ok'); return; }
      if (confirm('학습된 교정 데이터를 모두 지울까요?')) {
        clearCorrections();
        var c = document.getElementById('aiCorrCnt'); if (c) c.textContent = '0';
        toast('학습 데이터를 초기화했습니다', 'ok');
      }
    };
    var _ct = document.getElementById('aiCorrToggle');
    if (_ct) { _ct.checked = !learnOff('ai_schedule_learn_off'); _ct.onchange = function () { setLearnOff('ai_schedule_learn_off', !_ct.checked); toast(_ct.checked ? '학습 사용 켜짐' : '학습 사용 꺼짐', 'ok'); }; }

    var fileInput = document.getElementById('aiImgInput');
    document.getElementById('aiImgPick').onclick = function () { fileInput.click(); };
    function renderPreview() {
      var box = document.getElementById('aiImgPreview');
      var cnt = document.getElementById('aiImgCnt');
      cnt.textContent = imgs.length ? (imgs.length + '장 첨부됨') : '';
      box.innerHTML = '';
      imgs.forEach(function (im, idx) {
        var wrap = document.createElement('div');
        wrap.style.cssText = 'position:relative;width:64px;height:64px;border-radius:8px;overflow:hidden;border:1px solid var(--bd,#444);';
        wrap.innerHTML = '<img src="' + im.thumbUrl + '" style="width:100%;height:100%;object-fit:cover;">' +
          '<button data-idx="' + idx + '" class="aiImgDel" style="position:absolute;top:0;right:0;background:rgba(0,0,0,.6);color:#fff;border:none;width:20px;height:20px;line-height:20px;cursor:pointer;font-size:13px;">×</button>';
        box.appendChild(wrap);
      });
      box.querySelectorAll('.aiImgDel').forEach(function (b) {
        b.onclick = function () { imgs.splice(parseInt(b.getAttribute('data-idx')), 1); renderPreview(); };
      });
    }
    fileInput.onchange = async function () {
      var files = Array.prototype.slice.call(fileInput.files || []);
      if (!files.length) return;
      if (typeof showOverlay === 'function') showOverlay('이미지 처리 중...');
      try {
        for (var i = 0; i < files.length; i++) {
          if (imgs.length >= 6) { toast('이미지는 최대 6장까지', 'err'); break; }
          var im = await fileToResizedBase64(files[i], 1568, 0.92);  // 문자·일정 캡처는 글자 판독이 중요 → 고해상도·고화질로 전송
          imgs.push(im);
        }
      } catch (e) { toast('이미지 오류: ' + (e && e.message), 'err'); }
      if (typeof hideOverlay === 'function') hideOverlay();
      fileInput.value = '';
      renderPreview();
    };

    document.getElementById('aiSmsGo').onclick = async function () {
      var txt = document.getElementById('aiSmsText').value.trim();
      if (!txt && !imgs.length) { toast('문자 내용을 입력하거나 이미지를 첨부해주세요', 'err'); return; }
      if (window.Subs && !Subs.gateAI('sched', 'aiSmsGo')) return;  // ★ 구독: 사용량 확인 (로그인 후엔 이 버튼을 다시 누른다)
      if (typeof showOverlay === 'function') showOverlay('분석 중...');
      try {
        var j = await extractSchedule({ text: txt, images: imgs });
        if (typeof hideOverlay === 'function') hideOverlay();
        close();
        if (typeof window.openQuickWorkAdd === 'function') {
          // 학습 소스: 텍스트 입력이 있으면 그 원문, 없으면(이미지만) AI가 캡처에서 읽어낸 _src 한 줄
          try { j.__aiSource = txt || j._src || ''; } catch (e) {}
          try { delete j._src; } catch (e) {}  // 일정 필드가 아니므로 폼에 넘기지 않음
          var _cut = !!j._ocrCut; try { delete j._ocrCut; } catch (e) {}
          window.openQuickWorkAdd(j.date || presetDate || '', j);
          if (_cut) toast('캡처 내용이 길어 일부를 읽지 못했습니다. 빠진 내용이 있는지 확인해 주세요.', 'err');
        } else {
          toast('예약 등록 화면을 열 수 없습니다', 'err');
        }
      } catch (e) {
        if (typeof hideOverlay === 'function') hideOverlay();
        toast('분석 실패: ' + (e && e.message), 'err');
      }
    };
  }
  ClaudeAI.openSmsToSchedule = openSmsToSchedule;

  /* ── 채널별 글작성 지침 편집 ──
     ★ 2026-08-17 재구성 — 두 번째 인자가 opts 로 바뀌었다.
         openChannelGuideline('naver', { profileId: 'pf_ab', onSave: fn })
       ⚠️ 옛 호출부는 콜백 함수를 그대로 넘긴다 → 함수면 { onSave } 로 감싸서 받는다.

       profileId 를 넘기면 **그 업종의 칸**을 연다(설정·업종 상세).
       생략하면 예전처럼 지금 열린 작업의 업종(글쓰기 화면). 여기서 축이 갈린다. */
  function openChannelGuideline(chId, opts) {
    var ch = CHANNELS[chId] || CHANNELS.naver;
    chId = CHANNELS[chId] ? chId : 'naver';
    if (typeof opts === 'function') opts = { onSave: opts };
    opts = opts || {};
    var pfId   = opts.profileId || '';
    var shared = !!SHARED_CH[chId];          // 업종 무관 채널은 업종 칩을 안 붙인다

    var pf = null;
    try {
      if (window.Profiles && !shared) pf = pfId ? Profiles.get(pfId) : Profiles.forCurrentWork();
    } catch (e) {}

    /* ⭐ 이 시트가 '어느 업종의 칸'인지 항상 보이게 한다 — 이게 없어서 헷갈렸다(2026-08-17 사용자 보고) */
    var indChip = '';
    try {
      if (pf) {
        indChip = '<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:800;' +
          'background:var(--sf2);color:var(--tx);padding:4px 10px;border-radius:999px;">' +
          Profiles.iconHtml(pf, 13) + '<span>' + esc(pf.name || '업종') + '</span></span>' +
          '<span style="color:var(--mu);font-size:12px;">›</span>';
      }
    } catch (e) {}

    /* ⭐ 2026-08-24 — 팀장이 관리하는 업종이면 팀원 쪽에서는 읽기 전용이다.
         고칠 수 있게 두면 고쳐놓고 다음 동기화 때 팀 값으로 돌아와 '저장이 안 된다'로 보인다.
         (팀장 폰에서는 자기가 원본이라 teamGuideOwner 가 비어 있어 평소대로 편집된다) */
    var _teamOwner = '';
    try { if (pf && !shared) _teamOwner = ClaudeAI.teamGuideOwner(pf.id) || ''; } catch (e) {}
    var _locked = !!_teamOwner;

    function stateHtml() {
      if (_locked) return '<span style="color:var(--ac);">🔒 ' + esc(_teamOwner) + ' 팀장이 관리하는 지침입니다</span>';
      var saved = hasChGuide(chId, pfId);
      if (saved) return '<span style="color:var(--ac);">● 저장된 지침을 쓰는 중</span>';
      return '<span style="color:var(--mu);">○ 아직 없음' + (ch.defGuide ? ' — 기본 지침을 쓰는 중' : '') + '</span>';
    }
    /* ★ 2026-12-23 글을 고쳐 가며 학습한 말투·작업 내용 (blog_learn.js) */
    var _learn = !!(window.BlogLearn && ['naver', 'daangn', 'insta', 'facebook'].indexOf(chId) >= 0);
    var _learnPf = pfId || (pf && pf.id) || '';
    /* ★ 2026-12-23 수정 기록 — 팀장이 관리하는 지침은 되돌릴 수 없으니 띄우지 않는다 */
    var _histKey = chGuideKey(chId, pfId);
    var _hasHist = !_locked && !!window.GuideHistory && GuideHistory.list(_histKey).length > 1;
    function learnTx() { return '학습한 내용 (' + BlogLearn.count(_learnPf) + ')'; }
    var scopeTxt = shared
      ? '이 지침은 <b>모든 업종에 공통</b>으로 적용됩니다.'
      : (pf ? '이 지침은 <b>' + esc(pf.name || '업종') + '</b> 업종에만 적용됩니다.' : '');

    var ov = overlayShell(
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;">' + indChip +
        '<span style="font-size:16px;font-weight:800;display:inline-flex;align-items:center;gap:6px;">' +
        chIcon(chId, 18) + '<span>' + ch.label + ' 작성 지침</span></span></div>' +
      '<div style="font-size:11px;color:var(--mu);margin-bottom:10px;line-height:1.5;">' +
        (scopeTxt ? scopeTxt + '<br>' : '') +
        (_locked
          ? '이 업종은 <b>팀 업종</b>이라 지침·가격표를 <b>팀장이 작성</b>합니다. 팀장이 고치면 자동으로 따라옵니다.'
          : '여기에 적은 지침이 ' + ch.label + ' 작성 때마다 반영됩니다. (말투, 길이, 가격표, 업체/연락처, 해시태그 등)') + '</div>' +
      '<textarea class="cust-memo" id="aiGuide" rows="8"' + (_locked ? ' readonly' : '') +
        ' placeholder="' + esc(indFill(ch.guidePh, pf)) + '" style="width:100%;' +
        (_locked ? 'opacity:.75;' : '') + '">' + esc(getChGuide(chId, pfId)) + '</textarea>' +
      '<div id="aiGuideState" style="font-size:11px;font-weight:700;margin-top:7px;">' + stateHtml() + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">' +
        (_learn ? '<button class="btn b-ghost b-xs" id="aiGuideLearn">' + learnTx() + '</button>' : '') +
        (_hasHist ? '<button class="btn b-ghost b-xs" id="aiGuideHist">수정 기록</button>' : '') +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;">' +
        (_locked ? '' : '<button class="btn b-blue" id="aiGuideSave" style="flex:1;">저장</button>') +
        (!_locked && ch.defGuide ? '<button class="btn b-ghost" id="aiGuideDefault">기본 지침</button>' : '') +
        '<button class="btn b-ghost" id="aiGuideCancel" style="flex:1;">' + (_locked ? '닫기' : '취소') + '</button>' +
      '</div>', opts.z || 862);
    /* ⚠️ z 를 받는 이유: 업종 상세 시트(Z_EDIT=1908) 위에서 열리면
         기본값 862 로는 **아래에 깔려** 화면에 안 보인다. */
    var close = function () { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('aiGuideCancel').onclick = close;
    var _hsBtn = document.getElementById('aiGuideHist');
    if (_hsBtn) _hsBtn.onclick = function () {
      GuideHistory.open({
        key: _histKey, z: (opts.z || 862) + 1, def: indFill(ch.defGuide || '', pf), now: getChGuide(chId, pfId),
        title: ch.label + (pf && pf.name ? ' · ' + pf.name : ''),
        onRestore: function (t, v, next, later) {
          /* 저장하지 않고 적던 글이 있으면 기록에 남긴다 — 그냥 덮으면 되살릴 수 없다 */
          var typed = document.getElementById('aiGuide').value;
          if (typed !== getChGuide(chId, pfId)) setChGuide(chId, typed, pfId, 'draft');
          ClaudeAI.updateGuide(chId, shared ? '' : _learnPf, t, 'restore');
          if (_learn) BlogLearn.undoLearn(later.map(function (x) { return x.o; }).filter(Boolean), _learnPf);
          if (_lnBtn) _lnBtn.textContent = learnTx();
          document.getElementById('aiGuide').value = t;
          document.getElementById('aiGuideState').innerHTML = stateHtml();
          toast('지침을 되돌렸습니다', 'ok');
          if (typeof opts.onSave === 'function') opts.onSave();
        }
      });
    };
    var _lnBtn = document.getElementById('aiGuideLearn');
    if (_lnBtn) _lnBtn.onclick = function () {
      BlogLearn.openManager(_learnPf, (opts.z || 862) + 1, function () { _lnBtn.textContent = learnTx(); });
    };
    var _defBtn = document.getElementById('aiGuideDefault');
    if (_defBtn) _defBtn.onclick = function () {
      if (!confirm('기본 지침으로 되돌릴까요? (현재 적힌 내용은 지워집니다)')) return;
      document.getElementById('aiGuide').value = indFill(ch.defGuide, pf);
      toast('기본 지침을 불러왔습니다 — 저장을 누르면 적용됩니다', 'ok');
    };
    var _saveBtn = document.getElementById('aiGuideSave');
    if (_saveBtn) _saveBtn.onclick = function () {
      setChGuide(chId, document.getElementById('aiGuide').value, pfId);
      toast('지침이 저장되었습니다', 'ok');
      /* ★ 2026-08-24 팀 업종이면 팀원에게도 바로 내려보낸다(내가 팀장일 때만 동작한다).
           await 하지 않는다 — 저장은 로컬에서 이미 끝났고, 네트워크 때문에 창이 붙잡히면 안 된다. */
      try {
        var _rp = pfId || (pf && pf.id);
        if (_rp && !shared && window.CloudTeams && CloudTeams.refreshIndustryGuides) {
          CloudTeams.refreshIndustryGuides(_rp);
        }
      } catch (e) {}
      close();
      if (typeof opts.onSave === 'function') opts.onSave();
    };
  }
  ClaudeAI.openChannelGuideline = openChannelGuideline;
  ClaudeAI.openBlogGuideline = function (cb) { openChannelGuideline('naver', cb); };

  /* ★ 2026-08-08 버그수정 — 저장한 글이 작업을 다시 열면 사라지던 문제
       원인: savePostToWork 가 sessionAutoSave() 만 불렀는데, 이건 IndexedDB의 '현재 세션 스냅샷'에만 쓴다.
             작업 폴더의 _session.json 에는 안 써서, 다른 작업을 열면 workPosts 가 그 작업 값으로 덮이고
             원래 작업으로 돌아오면 디스크에서 읽어오는데 거기엔 글이 없어 사라져 보였다.
             (스케줄 목록에는 클라우드로 올라간 글 정보가 남아 '있다고 표시'만 되던 것)
       수정: 글 저장/삭제 때마다 작업 폴더의 _session.json 에 posts/postMemo 를 즉시 반영한다.
             사진은 건드리지 않고 JSON만 다시 쓰므로 가볍다. */
  /* ☠️ 2026-12-24 한 줄로 세워 차례대로 쓴다. 한번에 쓰기는 글 4개를 연달아 저장하는데,
       같은 _session.json 을 동시에 쓰면 먼저 부른 쪽이 늦게 끝나면서 나중 글을 지우거나 파일이 깨진다. */
  var _postsQ = Promise.resolve();
  function persistPostsToFolder() {
    // ★ 쓰기 시점이 아니라 '호출 시점'의 값을 찍어둔다.
    //   이 함수는 await 로 잠깐 멈추는데, 그 사이 사용자가 다른 작업을 열면
    //   전역 workPosts/currentFolderName 이 바뀌어 엉뚱한 폴더에 엉뚱한 글(또는 빈 배열)을 쓸 수 있다.
    var folder = (typeof currentFolderName !== 'undefined') ? currentFolderName : '';
    var postsSnapshot = (typeof workPosts !== 'undefined' && Array.isArray(workPosts))
      ? JSON.parse(JSON.stringify(workPosts)) : [];
    var memoSnapshot = (typeof workPostMemo !== 'undefined') ? String(workPostMemo || '') : '';
    var job = _postsQ.then(function () { return writePostsToFolder(folder, postsSnapshot, memoSnapshot); });
    _postsQ = job.catch(function () {});
    return job;
  }
  async function writePostsToFolder(folder, postsSnapshot, memoSnapshot) {
    try {
      if (typeof photoFolderHandle === 'undefined' || !photoFolderHandle) return false;
      if (!folder) { console.log('[글작성] 아직 저장 전 작업 → 폴더 반영 보류(작업 저장 시 함께 기록됨)'); return false; }
      if (typeof requestFolderPermissionSafe === 'function') { try { await requestFolderPermissionSafe('readwrite'); } catch (e) {} }
      var dir = await photoFolderHandle.getDirectoryHandle(folder);
      var sess;
      try {
        var fh = await dir.getFileHandle('_session.json');
        sess = JSON.parse(await (await fh.getFile()).text()) || {};
      } catch (e) { console.warn('[글작성] _session.json 없음 → 폴더 반영 건너뜀:', folder); return false; }
      sess.posts = postsSnapshot;
      sess.postMemo = memoSnapshot;
      var wh = await dir.getFileHandle('_session.json', { create: true });
      var wr = await wh.createWritable();
      await wr.write(new Blob([JSON.stringify(sess, null, 2)], { type: 'application/json' }));
      await wr.close();
      console.log('[글작성] 작업 폴더에 글 반영:', folder, postsSnapshot.length + '건');
      return true;
    } catch (e) {
      console.warn('[글작성] 작업 폴더 반영 실패:', folder, e && (e.message || e));
      return false;
    }
  }
  ClaudeAI.persistPostsToFolder = persistPostsToFolder;

  /* ★ 2026-12-24 합친 글을 함께 쓴 작업에도 저장한다 (사용자 결정)
       예전에는 글을 만들 때 열려 있던 작업에만 남아, 나머지 작업은 글에 쓰였는지 알 수 없었다.
       · 글 번호(id)가 같다 → 고치면 모두 바뀌고, 지우면 모두에서 지워진다
       · 다른 작업의 기록은 글 목록만 바꾼다. 읽지 못하면 쓰지 않는다
       · _postsQ 한 줄에 세우고, 같은 작업에 쓸 글은 모아서 한 번에 쓴다 */
  var _shareWait = {};
  function sharePost(post, gone) {
    if (!post || !post.mix || !Array.isArray(post.mix.works) || window._borrowedShare) return;
    var me = (typeof currentFolderName !== 'undefined' && currentFolderName) || '', id = (typeof currentWorkId !== 'undefined' && currentWorkId) || '';
    var px = JSON.parse(JSON.stringify(post));
    px.mix.works.forEach(function (w) { if (!w.f && (!w.id || w.id === id)) { w.f = me; w.id = id; } });
    px.mix.works.forEach(function (w) {
      if ((w.id && w.id === id) || (w.f && w.f === me) || (!w.f && !w.id)) return;      // 열린 작업은 이미 저장했다
      var k = w.f + '|' + w.id;
      if (_shareWait[k]) { _shareWait[k].push({ px: px, gone: gone }); return; }
      _shareWait[k] = [{ px: px, gone: gone }];
      _postsQ = _postsQ.then(function () {
        var list = _shareWait[k];
        delete _shareWait[k];
        return writeSharedPosts(w, list);
      }).catch(function (e) { console.warn('[글작성] 함께 쓴 작업 반영 실패', e && e.message); });
    });
  }
  /* posts 에 반영하고, 바뀐 글만 돌려준다 */
  function applyShared(posts, list) {
    var done = [];
    list.forEach(function (x) {
      var i = posts.findIndex(function (p) { return p && p.id === x.px.id; });
      if (x.gone) { if (i >= 0) { posts.splice(i, 1); done.push(x); } return; }
      if (i < 0) posts.push(x.px);
      else if (posts[i].text === x.px.text) return;
      else { posts[i].text = x.px.text; posts[i].at = x.px.at; }
      done.push(x);
    });
    if (posts.length > 50) posts.splice(0, posts.length - 50);
    return done;
  }
  async function writeSharedPosts(ref, list) {
    if (typeof photoFolderHandle === 'undefined' || !photoFolderHandle || !window.MultiPost) return;
    var folder = await MultiPost.findFolder(ref);
    if (!folder) return;
    if (typeof currentFolderName !== 'undefined' && folder === currentFolderName) {      // 그 사이 사용자가 그 작업을 열었다
      if (applyShared(workPosts, list).length) { if (typeof sessionAutoSave === 'function') sessionAutoSave(); persistPostsToFolder(); }
      return;
    }
    var dir = await photoFolderHandle.getDirectoryHandle(folder), fh = await dir.getFileHandle('_session.json');
    var sess = JSON.parse(await (await fh.getFile()).text());
    if (!sess || !Array.isArray(sess.units)) return;                                      // 온전한 작업 기록일 때만 쓴다
    if (!Array.isArray(sess.posts)) sess.posts = [];
    var done = applyShared(sess.posts, list);
    if (!done.length) return;
    var wr = await fh.createWritable();
    await wr.write(new Blob([JSON.stringify(sess, null, 2)], { type: 'application/json' }));
    await wr.close();
    done.forEach(function (x) {
      try {
        if (!window.CloudPhotoSync) return;
        if (x.gone) CloudPhotoSync.deleteCloudPost(x.px.id, folder); else CloudPhotoSync.pushPost(x.px, folder);
      } catch (e) {}
    });
  }

  // ── 생성된 글을 현재 작업에 저장 (세션 + 폴더 _session.json에 posts로 보존) ──
  function savePostToWork(chId, text, postId, mix) {
    if (typeof workPosts === 'undefined') return null;
    text = String(text || '');
    if (!text.trim()) return null;
    try {
      var now = Date.now();
      if (postId) {
        for (var i = 0; i < workPosts.length; i++) {
          if (workPosts[i] && workPosts[i].id === postId) { workPosts[i].text = text; workPosts[i].at = now; break; }
        }
      } else {
        postId = 'p' + now + Math.random().toString(36).slice(2, 6);
        var _np = { id: postId, ch: chId || 'naver', text: text, at: now };
        if (mix) _np.mix = mix;   // 여러 작업 글이 쓴 사진 목록 (multi_post.js)
        workPosts.push(_np);
        if (workPosts.length > 50) workPosts = workPosts.slice(workPosts.length - 50);
      }
      if (typeof sessionAutoSave === 'function') sessionAutoSave();
      persistPostsToFolder();   // ★ 디스크에도 즉시 반영 (작업 다시 열어도 남아있게)
      /* ★ 2026-08-16 버그수정 — 공유작업자가 쓴 글이 통째로 사라지던 문제
           공유작업(빌려보기)은 currentFolderName 이 null 이라 위의 persistPostsToFolder 가
           "아직 저장 전 작업"으로 보고 그냥 빠져나간다. 즉 남는 곳이 임시 세션뿐이라
           다른 작업을 열면 resetWorkGlobals() 로 글이 사라졌다.
           → 클라우드 posts 서브컬렉션에 즉시 올린다. 이게 공유작업자 글의 유일한 보관처이며,
             동시에 내 작업 글을 상대에게 전달하는 통로이기도 하다. */
      try {
        var _p = null;
        for (var k = 0; k < workPosts.length; k++) { if (workPosts[k] && workPosts[k].id === postId) { _p = workPosts[k]; break; } }
        if (_p && window.CloudPhotoSync && CloudPhotoSync.pushPost) CloudPhotoSync.pushPost(_p);
        sharePost(_p);
      } catch (e2) {}
      return postId;
    } catch (e) { return null; }
  }
  // 현재 작업에 전/후 사진이 있는지 (저장된 글은 실제 작업 기반 글만 보관)
  function hasPhotosInWork() {
    try {
      if (typeof units === 'undefined' || !units || !units.length) return false;
      return units.some(function (u) {
        if (((u.before || []).length + (u.after || []).length) > 0) return true;
        return (u.specials || []).some(function (sp) { return (sp.photos || []).length > 0; });
      });
    } catch (e) { return false; }
  }
  function deletePostFromWork(postId) {
    if (typeof workPosts === 'undefined') return;
    try {
      var _gone = workPosts.filter(function (x) { return x && x.id === postId; })[0];
      workPosts = workPosts.filter(function (x) { return x && x.id !== postId; });
      if (typeof sessionAutoSave === 'function') sessionAutoSave();
      persistPostsToFolder();   // ★ 삭제도 디스크에 반영(안 하면 다시 열 때 되살아남)
      /* ★ 2026-08-16: 클라우드에도 '묘비'를 남긴다(하드삭제 아님).
           하드삭제하면 상대 폰 로컬에 남아 있던 같은 글이 다음 동기화 때
           "클라우드에 없는 글"로 판정돼 되살아난다.
           권한(소유자 또는 작성자 본인)은 Firestore 규칙이 판정 — 거부되면 조용히 넘어간다. */
      try {
        if (window.CloudPhotoSync && CloudPhotoSync.deleteCloudPost) CloudPhotoSync.deleteCloudPost(postId);
        sharePost(_gone, true);
      } catch (e2) {}
    } catch (e) {}
  }

  // ── 마크다운 기호 제거 (네이버 등 일반 에디터 붙여넣기용) ──
  function stripMarkdown(t) {
    return String(t || '')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/\*(.*?)\*/g, '$1')
      .replace(/`{1,3}([^`]*)`{1,3}/g, '$1')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '• ')
      .replace(/\[(.*?)\]\((.*?)\)/g, '$1')
      /* ☠️ 2026-09-08 ***, ___ 도 같이 지운다 — --- 만 지우고 있어서 다른 모양의
           구분선이 블로그 본문에 글자로 남았다(사용자 실제 피해). */
      .replace(/^\s*([-*_])\1{2,}\s*$/gm, '');
  }

  // ── 블로그 결과 뷰어 ──
  /* ═══════════════════════════════════════════════════════════
     ★ 2026-12-13 지적한 부분만 고치기 (사용자 요청)
       "글을 다시 생성하지 않고 지적한 부분만 수정할 수 있게 해 줘
        — 예를 들어 사진을 잘못 설명한 것 같은 경우"
     방식: AI 에게 글 전체 + 지적 내용을 주고, 글 전체를 다시 받지 않는다.
           **바꿀 구절과 바꿀 내용의 짝(JSON)만** 받아 앱이 그 자리만 바꾼다.
           → 나머지 문장은 한 글자도 안 바뀐다. 받는 글자 수가 적어 빠르고 싸다.
     ⚠️ find 는 원문에 그대로 있는 구절이어야 한다. 못 찾은 짝은 적용하지 않고 알린다.
     ⚠️ 사진을 골랐으면 그 사진을 같이 보낸다 — 사진 설명이 틀린 경우가 이 기능의 첫 용도다.
     ⚠️ AI 사용 횟수는 차감하지 않는다(새 글이 아니라 고치기). 로그인·요금제 확인만 한다.
     ═══════════════════════════════════════════════════════════ */
  var FIX_SYS = [
    '당신은 이미 작성된 글의 일부만 고치는 편집자입니다.',
    '사용자가 지적한 부분만 고치고, 지적과 관계없는 문장은 한 글자도 바꾸지 않습니다.',
    '',
    '[출력 형식 — 반드시 이 JSON 배열만 출력합니다. 설명, 머리말, 코드블록 표시 없이]',
    '[{"find":"원문에 그대로 있는 구절","replace":"고친 구절"}]',
    '- find 는 원문에 **글자 그대로**(띄어쓰기·문장부호 포함) 있는 연속된 구절이어야 하고, 원문에서 한 번만 나와야 합니다. 겹치지 않게 충분히 길게(보통 한 문장) 잡습니다.',
    '- 고칠 곳이 여러 군데면 짝을 여러 개 씁니다. 고칠 곳이 없으면 [] 를 출력합니다.',
    '- (사진: …) 마커는 지우거나 바꾸거나 옮기지 않습니다. find 와 replace 에 마커를 넣지 않습니다.',
    '',
    '[고칠 때 지킬 것]',
    '- 원문의 말투와 문장 길이를 그대로 따릅니다.',
    '- 사용자 지적과 첨부한 사진에 있는 사실만 씁니다. 새로운 가격, 시간, 고객 반응을 만들어 넣지 않습니다.',
    '- 사진을 첨부했다면, 그 사진에 실제로 보이는 것만 설명합니다.',
    '- 개인정보(동·호수, 고객 이름, 전화번호)는 쓰지 않습니다.'
  ].join('\n');

  /* 글 속 마커 목록 (중복 없이, 나온 순서대로) */
  function markersInText(text) {
    var out = [], seen = {};
    String(text || '').replace(/[\(（]\s*사진\s*:[^)）]*[\)）]/g, function (m) {
      var k = m.replace(/\s+/g, ' ');
      if (!seen[k]) { seen[k] = 1; out.push(m); }
      return m;
    });
    return out;
  }
  /* 마커 → 그 자리에 들어가는 사진(dataURL). 번호 규칙은 preview.js 와 같다. */
  function photoForMarker(marker) {
    var kind = /후/.test(marker) ? 'after' : /전/.test(marker) ? 'before' : /특이|추가|기타/.test(marker) ? 'special' : '';
    var m = String(marker).match(/(\d+)/);
    var n = m ? parseInt(m[1], 10) : 0;
    if (!kind || !n) return null;
    var mixItems = window.MultiPost && MultiPost.active();
    if (mixItems) {
      var mi = mixItems.filter(function (x) { return x.kind === kind && x.n === n; })[0];
      return (mi && mi.p) ? { p: mi.p, url: '', kind: kind, label: _KIND_TX[kind] } : null;
    }
    var all = photoListWithMarkers({ before: 9999, after: 9999, special: 9999 });
    var c = 0;
    for (var i = 0; i < all.length; i++) {
      if (all[i].kind !== kind) continue;
      c++;
      if (c === n) return all[i];
    }
    return null;
  }
  function parseFixJson(raw) {
    var t = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    var a = t.indexOf('['), b = t.lastIndexOf(']');
    if (a < 0 || b < a) throw new Error('AI 응답을 읽지 못했습니다. 다시 시도해 주세요.');
    var arr = JSON.parse(t.slice(a, b + 1));
    if (!Array.isArray(arr)) throw new Error('AI 응답을 읽지 못했습니다. 다시 시도해 주세요.');
    return arr.filter(function (x) { return x && typeof x.find === 'string' && typeof x.replace === 'string' && x.find; });
  }
  /* 짝을 글에 적용. 못 찾은 짝·마커를 건드리는 짝은 건너뛴다. */
  function applyFixes(text, fixes) {
    var out = String(text || ''), done = [], miss = [];
    var MK = /[\(（]\s*사진\s*:/;
    fixes.forEach(function (f) {
      if (MK.test(f.find) || MK.test(f.replace)) { miss.push(f); return; }
      var i = out.indexOf(f.find);
      if (i < 0 || f.find === f.replace) { miss.push(f); return; }
      out = out.slice(0, i) + f.replace + out.slice(i + f.find.length);
      done.push(f);
    });
    return { text: out, done: done, miss: miss };
  }
  ClaudeAI._applyFixes = applyFixes;   // 검사용
  ClaudeAI._parseFixJson = parseFixJson;
  async function requestFix(text, instruction, opts) {
    opts = opts || {};
    var content = [];
    if (opts.marker) {
      var ph = photoForMarker(opts.marker);
      if (ph && ph.p && !ph.url) ph.url = await resolveDataUrl(ph.p);
      if (ph && ph.url) {
        var im = await dataUrlToResizedBase64(ph.url, 1024);
        if (im) {
          content.push({ type: 'text', text: '[첨부 사진] ' + opts.marker + ' 자리에 들어가는 사진입니다 (' + ph.label + ').' });
          content.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } });
        }
      }
    }
    var ask = '[원문]\n' + text + '\n\n';
    if (opts.selected) ask += '[사용자가 고르고 지적한 부분]\n' + opts.selected + '\n\n';
    if (opts.marker) ask += '[지적과 관련된 사진 자리]\n' + opts.marker + ' — 이 마커 바로 앞뒤 문장 중 사진 설명을 고칩니다.\n\n';
    ask += '[고칠 내용]\n' + instruction;
    content.push({ type: 'text', text: ask });
    var raw = await callClaude({ model: getBlogModel(), max_tokens: 1500, system: FIX_SYS, messages: [{ role: 'user', content: content }] });
    return parseFixJson(raw);
  }

  /* 결과 화면에서 여는 '일부만 고치기' 창 */
  function openPartialFix(ta, onApplied) {
    var cur = ta.value || '';
    var sel = '';
    try { if (ta.selectionEnd > ta.selectionStart) sel = cur.slice(ta.selectionStart, ta.selectionEnd).trim(); } catch (e) {}
    var mks = markersInText(cur);
    var fv = overlayShell(
      '<div style="font-size:16px;font-weight:800;margin-bottom:6px;">AI로 고치기</div>' +
      '<div style="font-size:12px;color:var(--mu);margin-bottom:10px;">글 전체를 다시 만들지 않고, 적어 주신 부분만 고칩니다. 고칠 내용을 확인한 뒤 적용합니다. AI 사용 횟수는 차감되지 않습니다.</div>' +
      (sel ? '<div style="font-size:12px;color:var(--mu);font-weight:700;">고른 부분</div>' +
             '<div style="font-size:12px;background:var(--bg,#f3f4f6);border-radius:8px;padding:8px;margin:4px 0 10px;max-height:80px;overflow:auto;">' + esc(sel) + '</div>' : '') +
      (mks.length ? '<label style="font-size:12px;color:var(--mu);font-weight:700;">관련 사진 (사진 설명을 고칠 때)</label>' +
        '<select id="aiFixMk" class="cust-memo" style="width:100%;margin:4px 0 10px;padding:8px;">' +
          '<option value="">선택 안 함</option>' +
          mks.map(function (m, i) { return '<option value="' + i + '">' + esc(m.replace(/^[\(（]\s*사진\s*:\s*/, '').replace(/[\)）]$/, '')) + '</option>'; }).join('') +
        '</select>' : '') +
      '<label style="font-size:12px;color:var(--mu);font-weight:700;">무엇을 어떻게 고칠까요?</label>' +
      '<textarea id="aiFixAsk" class="cust-memo" rows="3" style="width:100%;margin-top:4px;" placeholder="예) 작업 후 1 사진은 외관 전경이 아니라 세척한 열교환기 사진입니다"></textarea>' +
      '<div style="display:flex;gap:8px;margin-top:12px;">' +
        '<button class="btn b-blue" id="aiFixGo" style="flex:2;">고칠 내용 만들기</button>' +
        '<button class="btn b-ghost" id="aiFixCancel" style="flex:1;">취소</button>' +
      '</div>', 860);
    var closeF = function () { if (fv && fv.parentNode) fv.parentNode.removeChild(fv); };
    fv.addEventListener('click', function (e) { if (e.target === fv) closeF(); });
    fv.querySelector('#aiFixCancel').onclick = closeF;
    fv.querySelector('#aiFixGo').onclick = async function () {
      var ask = (fv.querySelector('#aiFixAsk').value || '').trim();
      if (!ask) { toast('무엇을 어떻게 고칠지 적어 주세요', 'err'); return; }
      if (window.Subs && Subs.gateAI && !Subs.gateAI('blog', 'aiFixGo')) return;
      var mkSel = fv.querySelector('#aiFixMk');
      var marker = (mkSel && mkSel.value !== '') ? mks[parseInt(mkSel.value, 10)] : '';
      if (typeof showOverlay === 'function') showOverlay('고칠 부분 찾는 중...');
      try {
        var fixes = await requestFix(cur, ask, { selected: sel, marker: marker });
        if (typeof hideOverlay === 'function') hideOverlay();
        var r = applyFixes(cur, fixes);
        if (!r.done.length) { toast('고칠 부분을 찾지 못했습니다. 고칠 내용을 조금 더 구체적으로 적어 주세요', 'err'); return; }
        closeF();
        confirmFix(cur, r, function (t, done) { onApplied(t, done, ask); });
      } catch (e) {
        if (typeof hideOverlay === 'function') hideOverlay();
        toast('고치기 실패: ' + (e && e.message), 'err');
      }
    };
    setTimeout(function () { try { fv.querySelector('#aiFixAsk').focus(); } catch (e) {} }, 50);
  }
  /* 바뀌는 곳을 보여 주고 적용 여부를 묻는다 */
  function confirmFix(before, r, onApplied) {
    var rows = r.done.map(function (f) {
      return '<div style="margin-bottom:10px;">' +
        '<div style="font-size:12px;color:#b91c1c;text-decoration:line-through;background:#fef2f2;border-radius:6px;padding:6px 8px;">' + esc(f.find) + '</div>' +
        '<div style="font-size:12px;color:#166534;background:#f0fdf4;border-radius:6px;padding:6px 8px;margin-top:4px;">' + esc(f.replace) + '</div>' +
      '</div>';
    }).join('');
    var cv = overlayShell(
      '<div style="font-size:16px;font-weight:800;margin-bottom:6px;">이렇게 고칩니다</div>' +
      '<div style="font-size:12px;color:var(--mu);margin-bottom:10px;">' + r.done.length + '곳이 바뀝니다. 나머지 글은 그대로입니다.' +
        (r.miss.length ? ' (찾지 못한 ' + r.miss.length + '곳은 제외했습니다)' : '') + '</div>' +
      '<div style="max-height:55vh;overflow:auto;">' + rows + '</div>' +
      '<div style="display:flex;gap:8px;margin-top:12px;">' +
        '<button class="btn b-blue" id="aiFixApply" style="flex:2;">적용</button>' +
        '<button class="btn b-ghost" id="aiFixNo" style="flex:1;">취소</button>' +
      '</div>', 861);
    var closeC = function () { if (cv && cv.parentNode) cv.parentNode.removeChild(cv); };
    cv.querySelector('#aiFixNo').onclick = closeC;
    cv.querySelector('#aiFixApply').onclick = function () {
      closeC();
      onApplied(r.text, r.done);
      toast(r.done.length + '곳을 고쳤습니다', 'ok');
    };
  }

  /* mix: 여러 작업 글이면 그 사진 목록. 부르기 전에 MultiPost.begin(mix) 를 끝내 둘 것 */
  /* 저장된 글 열기 — 목록과 채널 아이콘이 함께 쓴다 */
  async function openPost(px) {
    if (px.mix && window.MultiPost) {
      var miss = 0;
      if (typeof showOverlay === 'function') showOverlay('사진 불러오는 중...');
      try { miss = await MultiPost.begin(px.mix); } catch (e) {}
      if (typeof hideOverlay === 'function') hideOverlay();
      if (miss) toast('사진 ' + miss + '장을 찾지 못했습니다', 'err');
    }
    showBlogResult(px.text, px.ch, px.id, { blogAi: px.text }, px.mix);
  }
  function tabName(it) { return (it.done ? '✓ ' : '') + SNS_SHORT[it.ch] + (it.err ? ' 실패' : ''); }
  /* ★ 2026-12-24 글쓰기 화면 정리 (사용자 결정 — 사용법이 어렵다는 의견) — 꼭 필요한 것만 먼저 보인다 */
  function xBtn(id) {
    return '<button type="button" id="' + id + '" aria-label="닫기" style="flex:none;width:40px;height:40px;margin:-8px -10px -8px 0;background:none;border:none;color:var(--mu);font-size:22px;line-height:1;cursor:pointer;">×</button>';
  }
  /* 고를 것 몇 개를 띄운다. list: [{ t:이름, d:설명, on:함수 }] */
  function openChoice(title, list) {
    var ov = overlayShell('<div style="font-size:16px;font-weight:800;margin-bottom:12px;">' + title + '</div>' +
      list.map(function (x, i) {
        return '<button type="button" class="btn b-ghost chGo" data-i="' + i + '" style="width:100%;margin-bottom:8px;display:block;text-align:left;white-space:normal;">' + x.t +
          (x.d ? '<span style="display:block;font-size:12px;font-weight:500;color:var(--mu);margin-top:2px;">' + x.d + '</span>' : '') + '</button>';
      }).join('') + '<button type="button" class="btn b-ghost" id="chCancel" style="width:100%;justify-content:center;">취소</button>', 860);
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#chCancel').onclick = close;
    ov.querySelectorAll('.chGo').forEach(function (b) { b.onclick = function () { close(); list[+b.getAttribute('data-i')].on(); }; });
  }
  function tabRow(tabs) {
    if (!tabs || tabs.items.length < 2) return '';
    return '<div style="display:flex;gap:4px;flex:1;min-width:0;border-bottom:1px solid var(--bd,#d0d7de);">' + tabs.items.map(function (it, i) {
      var on = i === tabs.cur;
      return '<button type="button" class="aiTab" data-i="' + i + '" style="flex:1;min-width:0;padding:9px 0;border:none;background:transparent;white-space:nowrap;font-size:' + (it.err ? 12 : 13) + 'px;' +
        'color:' + (it.err ? '#b91c1c' : on ? 'var(--ac,#0f766e)' : 'var(--mu)') + ';font-weight:' + (on ? '800' : '500') + ';border-bottom:2px solid ' + (on ? 'var(--ac,#0f766e)' : 'transparent') + ';">' +
        tabName(it) + '</button>';
    }).join('') + '</div>';
  }
  /* 한번에 쓰기 결과 (2026-12-24). tabs: { job, cur, items:[{ ch, text, pid, ctx, mix, cut, err, done }], old:[다시 만들기 전에 고친 글] }
       하나만 만들어도 같은 길을 탄다(탭 줄만 안 보인다). done = 복사하거나 올린 글 (✓ 표시)
     플랫폼마다 기존 결과 화면을 그대로 쓰고, 위에 탭만 얹는다. */
  async function openTab(tabs, i) {
    var it = tabs.items[i];
    tabs.cur = i;
    if (it.err) return showFailTab(tabs);
    if (it.mix) await MultiPost.begin(it.mix, tabs.job.works);
    showBlogResult(it.text, it.ch, it.pid, it.ctx, it.mix, tabs);
    if (it.cut) { it.cut = false; toast('글이 길어 뒷부분이 잘렸습니다 — 마지막 문단을 확인해 주세요', 'err'); }
  }
  function takeResult(it, r) {
    it.err = r.err || '';
    if (it.err) return;
    it.text = r.text; it.mix = r.mix || null; it.cut = r.cut;
    it.ctx = { blogAi: r.text, check: styleCheck(r.text) };
    it.pid = r.pid; it.done = false;
  }
  function learnPart(it) { return { base: it.ctx.base, text: it.text, chId: it.ch, asks: it.ctx.asks }; }
  /* 이 글만 새로 만든다 (2026-12-24 사용자 요청). 성공했을 때만 1회 차감하고, 지금 글은 저장된 글에 남는다.
     실패하면 false — 보던 글을 그대로 둔다. */
  async function redoTab(tabs) {
    var it = tabs.items[tabs.cur], j = tabs.job, job = Object.assign({}, j, { paid: {}, prev: it.text }), r;
    /* 자동이면 다음 구조로 — 같은 구조로 다시 쓰면 비슷한 글이 나온다. 재료가 적어 고른 짧은 기록형은 유지 */
    if (!j.picked && j.works) job.st = mixStructOf('auto', j.works.every(function (w) { return w.date === j.works[0].date; }));
    else if (!j.picked && j.st.id !== 'short') job.st = nextAutoStruct();
    var steps = openSteps('글을 다시 만드는 중입니다', [it.ch]);
    job.on = steps.set;
    try { r = (await runSnsJob(job, [it.ch]))[it.ch]; } catch (e) { r = { err: (e && e.message) || '알 수 없는 오류' }; }
    if (r.err) steps.close(); else await steps.end();
    if (r.err) { toast('다시 만들지 못했습니다: ' + r.err, 'err'); return false; }
    (tabs.old = tabs.old || []).push(learnPart(it));
    takeResult(it, r);
    return true;
  }
  function showFailTab(tabs) {
    var it = tabs.items[tabs.cur];
    var ov = overlayShell('<div style="display:flex;margin-bottom:12px;">' + tabRow(tabs) + '</div>' +
      '<div style="font-size:16px;font-weight:800;margin-bottom:6px;">' + CHANNELS[it.ch].label + ' 글을 만들지 못했습니다</div>' +
      '<div style="font-size:13px;color:var(--mu);line-height:1.6;margin-bottom:14px;">' + esc(it.err) + '<br>다른 글은 저장되었습니다.</div>' +
      '<div style="display:flex;gap:8px;"><button class="btn b-blue" id="aiTabRetry" style="flex:2;justify-content:center;">다시 만들기</button>' +
      '<button class="btn b-ghost" id="aiBlogClose" style="flex:1;justify-content:center;">닫기</button></div>', 858);
    var gone = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    var close = function () { gone(); endTabs(tabs); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#aiBlogClose').onclick = close;
    ov.querySelectorAll('.aiTab').forEach(function (b) { b.onclick = function () { gone(); openTab(tabs, +b.getAttribute('data-i')); }; });
    ov.querySelector('#aiTabRetry').onclick = async function () {
      /* 같은 요청으로 묶인 실패 글을 함께 다시 만든다. 이미 센 묶음은 다시 세지 않는다 */
      var g = it.ch === 'naver', again = tabs.items.filter(function (x) { return x.err && (x.ch === 'naver') === g; });
      if (!tabs.job.paid[g ? 'naver' : 'sns'] && window.Subs && !Subs.gateAI('blog', 'aiTabRetry')) return;
      var steps = openSteps('글을 다시 만드는 중입니다', again.map(function (x) { return x.ch; }));
      tabs.job.on = steps.set;
      var res = {};
      try { res = await runSnsJob(tabs.job, again.map(function (x) { return x.ch; })); }
      catch (e) { again.forEach(function (x) { res[x.ch] = { err: (e && e.message) || '알 수 없는 오류' }; }); }
      if (again.some(function (x) { return !res[x.ch].err; })) await steps.end(); else steps.close();
      again.forEach(function (x) { takeResult(x, res[x.ch]); });
      gone();
      openTab(tabs, tabs.cur);
    };
  }
  /* 창을 닫을 때 고친 글을 모아 한 번만 확인한다 */
  function endTabs(tabs) {
    if (tabs.job.as) return;      // 등록된 업종과 다르게 쓴 글 — 그 업종의 규칙으로 배우면 안 된다
    var parts = tabs.items.filter(function (it) { return it.ctx && it.ctx.base && String(it.text || '').trim(); })
      .map(learnPart).concat(tabs.old || []);
    try { if (parts.length && window.BlogLearn) BlogLearn.offer({ parts: parts, mix: !!tabs.job.works }); } catch (e) { console.warn('[BlogLearn]', e && e.message); }
  }

  function showBlogResult(text, chId, postId, learnCtx, mix, tabs) {
    if (!mix && window.MultiPost) MultiPost.end();
    if (learnCtx && learnCtx.blogAi && !learnCtx.base) learnCtx.base = learnCtx.blogAi;   // 닫을 때 비교할 처음 글 (blog_learn.js)
    var ch = CHANNELS[chId] || CHANNELS.naver;
    var isQuote = (chId === 'quote');
    /* ★ 2026-08-08 개선
         · 글이 잘 안 보여 스크롤해야 했던 문제 → 본문 높이를 화면 크기에 맞춰 최대한 키운다.
         · 버튼 정리: 저장/공유 제거. 저장은 '닫으면 자동 저장'으로 대체(무조건 작업에 귀속),
           공유는 복사와 사실상 같은 기능이라 뺀다. → 전체복사 / 서식없이 복사 / 닫기 3개만.
           버튼 줄이 하나 줄어든 만큼도 본문 높이로 돌아간다. */
    /* ★ 2026-08-26 글+사진을 한 번에 올리는 버튼. 문자·견적서는 사진 보낼 곳이 없어 제외.
         · 📱 모바일 = 글은 클립보드, 사진은 OS 공유 시트 → 폰의 해당 앱 글쓰기 화면이 열린다 (앱 전용)
         · 💻 PC     = 글+사진을 한 페이지로 올려 주소 발급 → PC 에서 통째로 붙여넣기
       ⭐ 문구는 '무엇을 하는지 + 어디에 쓰는지'가 다 들어가야 한다 —
          '사진과 함께 / PC 링크'로는 뭔지 모르겠다는 지적을 받았다(2026-08-26 사용자).
       ⭐ PC 버튼은 네이버 블로그에서만 띄운다. PC 링크의 가치는 스마트에디터에 사진까지
          한 번에 붙여넣는 것이라, 인스타·당근에는 있어도 안 쓰게 된다.
       ⚠️ 버튼 줄을 넣으면 본문 textarea 높이를 그만큼 줄여야 한다 — 안 그러면 팝업이 화면을 넘어
          아래 복사·닫기 버튼이 안 보인다(2026-08-26 실제로 겪음). 아래 _snsOff 가 그 보정값. */
    /* ☠️ 2026-08-27 여기 채널 이름은 위 CHANNELS 의 **키와 정확히 같아야 한다.**
         페이스북을 'fb' 로 적어 둬서 실제 키 'facebook' 과 안 맞았고, 그 결과
         페이스북에서만 올리기 버튼이 조용히 안 떴다(사용자 지적). 줄임말을 쓰지 말 것. */
    /* ☠️ 2026-12-12 여기 'carrot' 으로 적혀 있었는데 실제 채널 키는 'daangn' 이라
         당근 글에서만 📱 올리기 버튼이 조용히 안 떴다(위 'fb' 사고와 같은 모양).
         sns_share.js 쪽 표는 키가 'carrot' 이라 거기에 'daangn' 별칭을 달았다. */
    var _snsCh = (['naver', 'daangn', 'insta', 'facebook'].indexOf(chId) >= 0);
    var _snsMo = !!(_snsCh && window.SnsShare && SnsShare.available());
    var _snsPc = !!(chId === 'naver' && window.SnsShare && SnsShare.openPc);
    var _snsUpLabel = { naver: '블로그에 올리기', daangn: '당근에 올리기', insta: '인스타그램에 올리기', facebook: '페이스북에 올리기' }[chId];
    /* ★ 2026-08-26 버튼 아래 작은 안내줄은 제거했다 —
         "잘 보이지도 않고 의미도 부정확하다"(사용자). 설명은 버튼 문구로 끝낸다. */
    var _chkLine = (!isQuote && learnCtx && learnCtx.check) ? styleCheckLine(learnCtx.check, chId) : '';
    var _snsOff = (_snsCh ? 158 + (_snsMo || _snsPc ? 54 : 0) : 230) + (_chkLine ? 26 : 0);
    /* ★ 2026-12-24 네이버가 아닌 글은 본문에 사진 자리가 없어 사진이 하나도 안 보였다(사용자 지적) → 작업 사진을 한 줄로 */
    var _stripOn = _snsCh && chId !== 'naver' && !!(window.Preview && Preview.strip) && (mix || hasPhotosInWork());
    if (_stripOn) _snsOff += 92;
    /* 사진으로 볼 수 있는 글인가 — 마커가 있고, 이 작업에 사진이 있어야 뜻이 있다.
       ⚠️ 견적서·문자에는 마커가 없으니 자연히 안 뜬다(버튼을 억지로 숨길 필요 없음). */
    var _pvOn = false;
    try { _pvOn = !!(window.Preview && Preview.hasMarker(text) && (mix || hasPhotosInWork())); } catch (e) {}
    /* ★ 2026-12-24 올리기 버튼은 하나. 네이버는 누른 뒤 휴대폰·PC 를 고른다(한쪽만 되면 바로 간다) */
    var snsRow = (_snsMo || _snsPc)
      ? '<button class="btn b-blue" id="aiBlogSns" style="width:100%;justify-content:center;margin-top:10px;">' + _snsUpLabel + '</button>' : '';
    var ov = overlayShell((_snsCh
      ? '<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">' +
          (tabRow(tabs) || '<div style="flex:1;font-size:16px;font-weight:800;display:flex;align-items:center;gap:6px;">' + chIcon(chId, 18) + '<span>' + ch.label + '</span></div>') +
          xBtn('aiBlogClose') + '</div>'
      :
      '<div style="font-size:16px;font-weight:800;margin-bottom:6px;display:flex;align-items:center;gap:6px;">' + chIcon(chId, 18) + '<span>' + ch.label + ' 초안</span></div>' +
      '<div style="font-size:11px;color:var(--mu);margin-bottom:6px;">' + ch.copyHint +
        (isQuote && learnCtx ? ' 내용을 고쳐서 복사하면 다음 견적서에 그 방식이 반영됩니다. 🧠' : '') + '</div>') +
      /* ★ 2026-12-12 생성 후 문체 검사 — 표시만 한다(글은 고치지 않는다) */
      (_chkLine ? '<div id="aiBlogChk" style="font-size:12px;color:#b45309;margin-bottom:6px;">' + esc(_chkLine) + '</div>' : '') +
      /* ⭐ 2026-09-07 (사용자 요청) — "찍고쓰다는 글 사이사이에 사진이 들어가는데
           현장매니저는 마커만 들어간다". 마커가 사진으로 바뀌는 곳이 PC 링크뿐이라
           앱에서는 (사진: 작업 전 2) 가 글자로만 보였다. 이제 여기서 바로 보여준다.
         ☠️ 화면만 바꾼다 — 복사·공유되는 글은 아래 textarea 의 값(마커 포함) 그대로다.
            마커는 모바일에서 손으로 사진을 끼울 때 자리를 알려주는 유일한 표시다. */
      (_snsCh ? '' : '<button class="btn b-ghost" id="aiBlogFix" style="width:100%;margin-bottom:8px;justify-content:center;">AI로 고치기</button>') +
      (_stripOn ? '<div id="aiBlogStrip" style="height:84px;margin-bottom:8px;overflow:hidden;"></div>' : '') +
      '<div id="aiBlogPv" class="post-pv" style="display:none;height:calc(100vh - ' + (_snsOff + 46) + 'px);min-height:180px;"></div>' +
      '<textarea class="cust-memo" id="aiBlogOut" rows="14" style="width:100%;font-size:13px;line-height:1.6;' +
        'height:calc(100vh - ' + (_snsOff + 46) + 'px);min-height:180px;box-sizing:border-box;resize:none;">' + esc(text) + '</textarea>' +
      snsRow +
      (_snsCh
        ? '<div style="display:flex;gap:8px;margin-top:10px;">' +
            '<button class="btn b-ghost" id="aiBlogCopy" style="flex:1;justify-content:center;">복사</button>' +
            '<button class="btn b-ghost" id="aiBlogEdit" style="flex:1;justify-content:center;">고치기</button>'
        :
      '<div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">' +
        '<button class="btn b-blue" id="aiBlogCopy" style="flex:2 1 auto;min-width:0;padding-left:4px;padding-right:4px;white-space:nowrap;justify-content:center;">📋 전체 복사</button>' +
        '<button class="btn b-ghost" id="aiBlogCopyPlain" style="flex:2 1 auto;min-width:0;padding-left:4px;padding-right:4px;white-space:nowrap;justify-content:center;">서식 없이 복사</button>' +
        '<button class="btn b-ghost" id="aiBlogClose" style="flex:1 1 auto;min-width:0;padding-left:4px;padding-right:4px;white-space:nowrap;justify-content:center;">닫기</button>') +
      '</div>', 858);
    // 결과 화면은 본문이 주인공 → 오버레이 위쪽 여백을 줄여 그만큼 글에 준다
    try { ov.style.paddingTop = '14px'; ov.style.paddingBottom = '14px'; } catch (e) {}
    /* ── 사진으로 보기 ↔ 글 고치기 (2026-09-07) ────────────────────────────
       ☠️ 미리보기는 **화면일 뿐**이다. 복사·공유·저장은 전부 textarea 값을 읽으므로
          마커가 그대로 남는다 — 그게 모바일에서 사진 자리를 알려주는 유일한 표시다.
       ⚠️ 편집으로 돌아올 때마다 다시 그린다. 글을 고치고 나면 사진 자리도 달라진다. */
    if (_stripOn) Preview.strip().then(function (html) { var b = ov.querySelector('#aiBlogStrip'); if (b) b.innerHTML = html; }).catch(function () {});
    var _pvBox = ov.querySelector('#aiBlogPv');
    var _pvShown = false;
    function paintPreview() {
      if (!_pvShown || !_pvBox) return;
      _pvBox.innerHTML = '<div class="pv-empty">사진 불러오는 중…</div>';
      var src = (document.getElementById('aiBlogOut') || {}).value || '';
      Preview.render(src).then(function (html) { _pvBox.innerHTML = html; })
        .catch(function () { _pvBox.innerHTML = '<div class="pv-empty">미리보기를 만들지 못했습니다.</div>'; });
    }
    function showPreview(on) {
      _pvShown = !!on;
      var ta = document.getElementById('aiBlogOut');
      if (ta) ta.style.display = _pvShown ? 'none' : '';
      if (_pvBox) _pvBox.style.display = _pvShown ? '' : 'none';
      paintPreview();
    }
    /* 사진이 들어간 모습을 **먼저** 보여준다 — 사장님이 원한 게 그 화면이다.
       고치려면 버튼 한 번이면 된다. */
    if (_pvOn) showPreview(true);
    /* ★ 2026-12-13 일부만 고치기 — 글 고치기 화면에서 글자를 길게 눌러 골라 두면 그 부분을 같이 보낸다 */
    function aiFix() {
      var ta = document.getElementById('aiBlogOut');
      if (!ta) return;
      openPartialFix(ta, function (newText, done, ask) {
        ta.value = newText;
        /* AI 가 고친 것은 사장님 말투가 아니다 — 말투 학습의 기준 글을 함께 옮긴다 */
        if (learnCtx && learnCtx.blogAi) learnCtx.blogAi = newText;
        /* 기준 글에는 AI 가 고친 곳만 옮긴다 — 통째로 바꾸면 그 전에 손으로 고친 것을 못 찾는다 */
        if (learnCtx && learnCtx.base) {
          learnCtx.base = applyFixes(learnCtx.base, done || []).text;
          (learnCtx.asks = learnCtx.asks || []).push(ask);
        }
        if (learnCtx && learnCtx.aiText) learnCtx.aiText = newText;
        paintPreview();
      });
    }
    var _fixBtn = ov.querySelector('#aiBlogFix'), _editBtn = ov.querySelector('#aiBlogEdit');
    if (_fixBtn) _fixBtn.onclick = aiFix;
    if (_editBtn) _editBtn.onclick = function () {
      var list = [];
      if (_pvOn && !_pvShown) list.push({ t: '사진과 함께 보기', d: '고친 글에 사진을 넣은 모습을 확인합니다', on: function () { showPreview(true); } });
      else list.push({ t: '직접 고치기', d: '글을 눌러 바로 수정합니다', on: function () { showPreview(false); var ta = document.getElementById('aiBlogOut'); if (ta) ta.focus(); } });
      list.push({ t: 'AI로 고치기', d: '고칠 내용을 적으면 AI가 그 부분만 수정합니다', on: aiFix });
      if (tabs) list.push({ t: '다시 만들기', d: '이 글을 새로 만듭니다. AI 글작성 1회가 차감됩니다', on: redo });
      openChoice('글 고치기', list);
    };

    // 견적 교정 학습: 사용자가 고친 견적서를 복사/공유/닫기 시점에 정답으로 저장
    function maybeLearnQuote() {
      if (!isQuote || !learnCtx || !learnCtx.request) return;
      try {
        var cur = document.getElementById('aiBlogOut').value;
        if (cur.trim() && cur !== learnCtx.aiText) {
          saveQuoteCorrection(learnCtx.request, cur);
          learnCtx.aiText = cur;  // 같은 내용 중복 저장 방지
          toast('🧠 수정 내용을 학습했습니다 — 다음 견적서에 반영됩니다', 'ok');
        }
      } catch (e) {}
    }
    /* 블로그 말투 예시 저장은 blog_learn.js 가 한다 — 사용자가 「반영」을 고른 뒤에만(2026-12-23) */
    // ★ 닫기 = 현재 작업에 자동 저장 (견적서는 일회성이라 제외)
    /* 복사했거나 올리기를 실제로 마친 글은 탭에 ✓ 를 붙인다. 올리기 창을 열었다 닫기만 한 것은 아니다 (2026-12-24) */
    function markDone() {
      if (!tabs) return;
      tabs.items[tabs.cur].done = true;
      var b = ov.querySelector('.aiTab[data-i="' + tabs.cur + '"]');
      if (b) b.textContent = tabName(tabs.items[tabs.cur]);
    }
    async function redo() {
      if (window.Subs && !Subs.gateAI('blog', 'aiBlogEdit')) return;
      if (!confirm('이 글을 새로 만들까요?\n지금 글은 저장된 글에 남습니다.')) return;
      var it = tabs.items[tabs.cur];
      it.text = document.getElementById('aiBlogOut').value;
      it.pid = postId = savePostToWork(chId, it.text, postId, mix) || postId;   // 고치던 내용까지 남긴다
      if (!await redoTab(tabs)) return;
      try { if (window.Preview && Preview.release) Preview.release(); } catch (e) {}
      if (mix && window.MultiPost) MultiPost.end();
      if (ov.parentNode) ov.parentNode.removeChild(ov);
      openTab(tabs, tabs.cur);
    }
    var close = function (next) {      // next: 옮겨 갈 탭 번호. 그 밖에는 닫기
      maybeLearnQuote();
      var _last = (document.getElementById('aiBlogOut') || {}).value || '';
      if (!isQuote) {
        try {
          var v = (document.getElementById('aiBlogOut') || {}).value || '';
          if (v.trim()) {
            var pid = savePostToWork(chId || 'naver', v, postId, mix);
            if (pid) {
              postId = pid;
              // 아직 폴더에 저장된 적 없는 새 작업이면 디스크에 못 넣으므로 그 사실을 알려준다
              var noFolder = (typeof currentFolderName === 'undefined' || !currentFolderName);
              if (typeof next !== 'number') toast(noFolder ? '글을 임시 보관했습니다 — 작업을 저장하면 함께 보관됩니다' : '📂 저장된 글에 보관했습니다', 'ok');
            }
          }
        } catch (e) {}
      }
      /* ☠️ 미리보기가 만든 blob URL 을 놓아 준다 — 안 놓으면 글을 열 때마다 사진이 메모리에 쌓인다 */
      try { if (window.Preview && Preview.release) Preview.release(); } catch (e) {}
      if (mix && window.MultiPost) MultiPost.end();
      if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
      if (tabs) {
        var _it = tabs.items[tabs.cur];
        _it.text = _last; _it.pid = postId;
        if (typeof next === 'number') openTab(tabs, next); else endTabs(tabs);
        return;
      }
      /* ★ 2026-12-23 고친 말투·내용을 다음 글에 반영할지 묻는다 */
      try {
        if (learnCtx && learnCtx.base && _last.trim() && window.BlogLearn) {
          BlogLearn.offer({ base: learnCtx.base, text: _last, chId: chId, asks: learnCtx.asks, mix: !!mix });
        }
      } catch (e) { console.warn('[BlogLearn]', e && e.message); }
    };
    document.getElementById('aiBlogClose').onclick = function () { close(); };
    ov.querySelectorAll('.aiTab').forEach(function (b) {
      b.onclick = function () { var i = +b.getAttribute('data-i'); if (i !== tabs.cur) close(i); };
    });
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });   // 바깥 탭해서 닫아도 저장되게
    /* ☠️ 2026-09-01 여기서 사진 마커를 지우지 말 것 (사용자 결정).
         한때 클립보드로 나갈 때 (사진: 작업 전 1) 을 지우게 했었다. 그런데
         **모바일 앱에서는 본문 중간에 사진을 자동으로 못 넣는다** — 사용자가 붙여넣은 글을 보며
         손으로 사진을 끼워 넣어야 하고, 그때 마커가 '여기에 어느 사진' 인지 알려주는 유일한 표시다.
         마커가 사진으로 자동 치환되는 곳은 PC 링크(site/post.html) 하나뿐이고,
         거기서는 마커가 사진으로 바뀌어 사라지므로 본문에 남지 않는다.
         → 붙여넣기를 끝낸 사용자가 마커 줄만 지우면 된다. 자동 삭제는 하지 않는다. */
    function doCopy(v) {
      var ta = document.getElementById('aiBlogOut');
      try { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); } catch (e) {}
      var ok = copyText(v);
      if (ok) markDone();
      toast(ok ? '복사되었습니다' : '복사 실패(텍스트를 길게 눌러 복사)', ok ? 'ok' : 'err');
    }
    /* 블로그·SNS 는 ＃·＊＊ 같은 기호를 빼고 복사한다 — 붙여넣으면 글자로 보인다. 화면의 글과 사진 자리 표시는 그대로 둔다 */
    document.getElementById('aiBlogCopy').onclick = function () {
      maybeLearnQuote();
      var v = document.getElementById('aiBlogOut').value;
      doCopy(_snsCh ? stripMarkdown(v) : v);
    };
    var _sns = document.getElementById('aiBlogSns');
    if (_sns) _sns.onclick = function () {
      /* 화면에서 고친 내용을 그대로 보낸다 — 원본 text 가 아니라 textarea 값 */
      var go = function (fn) { return function () { SnsShare[fn](chId, document.getElementById('aiBlogOut').value, markDone); }; };
      if (!_snsPc) { go('open')(); return; }
      if (!_snsMo) { go('openPc')(); return; }
      openChoice('어디에서 올릴까요?', [
        { t: 'PC에서 올리기', d: '글과 사진이 함께 들어갑니다. PC에서 열 링크를 만듭니다', on: go('openPc') },
        { t: '이 휴대폰에서 올리기', d: '사진을 갤러리에 저장하고 글을 붙여넣습니다', on: go('open') }
      ]);
    };
    var _plain = document.getElementById('aiBlogCopyPlain');
    if (_plain) _plain.onclick = function () {
      maybeLearnQuote();  // 서식 제거 전, 사용자가 고친 상태를 먼저 학습
      var plain = stripMarkdown(document.getElementById('aiBlogOut').value);
      document.getElementById('aiBlogOut').value = plain;
      if (learnCtx) learnCtx.aiText = plain;  // 서식 제거는 사용자 교정이 아님
      if (learnCtx && learnCtx.blogAi) learnCtx.blogAi = plain;
      if (learnCtx && learnCtx.base) learnCtx.base = stripMarkdown(learnCtx.base);
      doCopy(plain);
    };
  }

  /* ── 글에 넣을 작업 고르기 (2026-12-23) ──
     2건 이상이면 한 작업용 칸(글 구조·현장 체크)을 숨긴다. 메모는 아래 「추가 메모」 하나만 쓴다.
     돌려주는 함수를 부르면 [{folder, apt}] — 첫 줄은 항상 열린 작업(folder:''). */
  function mountMixPicker(box, oneOnly, apt, onMode) {
    var was = false;
    var rows = [{ folder: '', apt: apt, on: true, photos: photoInventory().total }];
    var base = (document.getElementById('workDate') || {}).value || today();
    var note = '', loading = false, adding = false, seen = {}, open = false;   // open: 「다른 작업도 넣기」를 눌렀는가
    function sel() { return rows.filter(function (r) { return r.on; }); }
    function paint() {
      var many = sel().length > 1;
      if (many !== was) { was = many; onMode(many); }
      if (oneOnly) oneOnly.style.display = many ? 'none' : '';
      if (!open) {
        box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding:10px 0;margin-bottom:12px;border-top:1px solid rgba(128,128,128,.18);border-bottom:1px solid rgba(128,128,128,.18);font-size:13px;">' +
          '<span style="flex:1;min-width:0;"><b>' + esc(apt || '(작업명 미입력)') + '</b> · ' + (rows[0].photos ? '사진 ' + rows[0].photos + '장' : '사진 없음') + '</span>' +
          '<button type="button" class="btn b-ghost b-xs" id="mixOpen">다른 작업도 넣기</button></div>';
        box.querySelector('#mixOpen').onclick = function () { open = true; load(base); };
        return;
      }
      box.innerHTML = '<label style="font-size:12px;color:var(--mu);font-weight:700;">글에 넣을 작업 (최대 ' + MultiPost.MAX_WORKS + '건)</label>' +
        '<div style="border:1px solid var(--bd,#d0d7de);border-radius:10px;padding:2px 10px;margin:4px 0 6px;">' +
        rows.map(function (r, i) {
          var sub = [i ? r.unit : '열린 작업', r.date && r.date !== base ? r.date.slice(5).replace('-', '/') : '', r.target,
            r.photos ? '사진 ' + r.photos + '장' : '사진 없음'].filter(Boolean).join(' · ');
          return '<div style="padding:8px 0;' + (i ? 'border-top:1px solid rgba(128,128,128,.18);' : '') + '">' +
            '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;">' +
              '<input type="checkbox" class="mixChk" data-i="' + i + '"' + (r.on ? ' checked' : '') + (i ? '' : ' disabled') + '>' +
              '<span style="flex:1;min-width:0;"><span style="display:block;font-size:13px;font-weight:700;">' + esc(r.apt || '(작업명 미입력)') + '</span>' +
              '<span style="display:block;font-size:11px;color:var(--mu);">' + esc(sub) + '</span></span></label>' +
          '</div>';
        }).join('') + '</div>' +
        (loading ? '<div style="font-size:11px;color:var(--mu);margin-bottom:6px;">작업 목록을 불러오는 중...</div>' : '') +
        (note ? '<div style="font-size:11px;color:var(--mu);margin-bottom:6px;">' + esc(note) + '</div>' : '') +
        (many ? '<div style="font-size:11px;color:var(--mu);margin-bottom:6px;line-height:1.6;">선택한 작업을 묶어 글 1편을 만듭니다. 사진은 합쳐서 최대 ' + MultiPost.MAX_PHOTOS + '장까지 작업별로 나누어 넣습니다. 글은 선택한 작업에 모두 저장됩니다.</div>' : '') +
        (adding ? '<input type="date" id="mixDate" class="cust-memo" style="width:100%;padding:8px;margin-bottom:10px;box-sizing:border-box;min-height:0;">'
                : '<button type="button" class="btn b-ghost b-xs" id="mixAdd" style="margin-bottom:10px;">다른 날짜 작업 추가</button>');
      box.querySelectorAll('.mixChk').forEach(function (c) {
        c.onchange = function () {
          if (c.checked && sel().length >= MultiPost.MAX_WORKS) {
            c.checked = false;
            toast('작업은 최대 ' + MultiPost.MAX_WORKS + '건까지 선택할 수 있습니다', 'err');
            return;
          }
          rows[+c.getAttribute('data-i')].on = c.checked;
          paint();
        };
      });
      var add = box.querySelector('#mixAdd'), dt = box.querySelector('#mixDate');
      if (add) add.onclick = function () { adding = true; paint(); };
      if (dt) dt.onchange = function () { if (dt.value) { adding = false; load(dt.value); } };
    }
    async function load(date) {
      if (seen[date]) { note = '이미 불러온 날짜입니다'; paint(); return; }
      seen[date] = 1; loading = true; note = ''; paint();
      try {
        var r = await MultiPost.listWorks(date), have = {};
        rows.forEach(function (x) { have[x.folder] = 1; });
        var fresh = r.rows.filter(function (x) { return !have[x.folder]; });
        rows = rows.concat(fresh);
        note = (fresh.length ? '' : date.slice(5).replace('-', '/') + '에 추가할 수 있는 작업이 없습니다. ') +
          (r.other ? '업종이 다른 작업 ' + r.other + '건은 표시하지 않았습니다.' : '');
      } catch (e) { seen[date] = 0; note = '작업 목록을 불러오지 못했습니다'; console.warn('[MultiPost]', e && e.message); }
      loading = false; paint();
    }
    paint();
    return sel;
  }

  // ── 채널별 글 작성 다이얼로그 ──
  /* ★ 2026-12-24 플랫폼별 창 4개를 하나로 합쳤다. chId 를 주면 그 플랫폼만 고른 채로 열고,
       안 주면 마지막에 고른 플랫폼으로 연다. */
  var QC_USED_LS = 'ai_qc_used';      // 현장 체크를 써 본 사람
  function openChannelWriter(chId) {
    if (window.QuickShoot && QuickShoot.askName(function () { openChannelWriter(chId); })) return;   // 자동 이름이면 작업명을 한 번 묻는다
    var picks = SNS_KEYS.indexOf(chId) >= 0 ? [chId] : snsPick();
    var hasWork = false;
    try { hasWork = (typeof units !== 'undefined' && units && units.length > 0); } catch (e) {}
    var apt = (document.getElementById('aptName') && document.getElementById('aptName').value) || '';
    /* 여러 작업 합치기 — 내 작업을 열었을 때만 */
    var _mixOn = !!(hasWork && window.MultiPost && MultiPost.available());
    var ov = overlayShell(
      '<div style="font-size:16px;font-weight:800;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;"><span>블로그·SNS 글쓰기</span>' + xBtn('aiBlogCancel') + '</div>' +
      (_mixOn ? ''   /* 아래 「글에 넣을 작업」 목록이 대신한다 */
        : hasWork
        ? '<div style="font-size:12px;color:var(--mu);margin-bottom:10px;">대상 작업: <b>' + (esc(apt) || '(작업명 미입력)') + '</b> · 작업탭에 열린 작업의 내용·사진으로 작성합니다.</div>'
        : '<div style="font-size:12px;color:#e06;margin-bottom:10px;">작업탭에 열린 작업이 없습니다. 달력에서 작업을 <b>열기</b>한 뒤 다시 시도하세요.</div>') +
      '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:0 0 12px;">' +
        SNS_KEYS.map(function (k) {
          return '<button type="button" class="snsPf" data-k="' + k + '" style="display:flex;align-items:center;justify-content:center;gap:6px;min-height:42px;border-radius:10px;font-size:13px;background:transparent;color:inherit;border:1px solid var(--bd,#d0d7de);">' +
            chIcon(k, 18) + '<span>' + CHANNELS[k].label + '</span></button>';
        }).join('') +
      '</div>' +
      (_mixOn ? '<div id="aiMixBox"></div>' : '') +
      '<textarea class="cust-memo" id="aiBlogMemo" rows="3" aria-label="강조할 내용" placeholder="강조할 내용 (선택)  예) 곰팡이 심했던 점" style="width:100%;">' + esc((typeof workPostMemo !== 'undefined' && workPostMemo) ? workPostMemo : '') + '</textarea>' +
      ((typeof workPostMemo !== 'undefined' && workPostMemo) ? '<div id="aiMemoHint" style="font-size:11px;color:var(--mu);margin-top:4px;">이전에 입력한 참고사항이 자동으로 채워졌습니다. 필요하면 수정하세요.</div>' : '') +
      '<button class="btn b-blue" id="aiBlogGo" style="width:100%;justify-content:center;margin-top:12px;min-height:46px;"' + (hasWork ? '' : ' disabled') + '>글 만들기</button>' +
      '<div style="text-align:center;margin-top:8px;"><div id="aiSnsCost" style="font-size:12px;color:var(--mu);margin-bottom:8px;"></div>' + quotaBadge('blog', 'AI 글작성') + '</div>' +
      /* 글 구조·현장 체크·지침은 여기 접어 둔다. 쓰던 사람에게는 펼쳐서 보여 준다 */
      '<button type="button" id="aiMoreBtn" style="width:100%;background:none;border:none;color:var(--mu);font-size:13px;padding:10px 0;cursor:pointer;"></button>' +
      '<div id="aiMore" style="padding-top:6px;">' +
      /* 여러 작업일 때만 보인다 (2026-12-24) */
      (_mixOn
        ? '<div id="aiMixOnly" style="display:none;"><label style="font-size:12px;color:var(--mu);font-weight:700;">글 구조</label>' +
          '<select id="aiMixStruct" class="cust-memo" style="width:100%;margin:4px 0 10px;padding:8px;">' +
            '<option value="auto">자동 (매번 다른 구조)</option>' +
            MIX_STRUCTS.map(function (st) { return '<option value="' + st.id + '">' + st.name + ' — ' + st.desc + '</option>'; }).join('') +
          '</select></div>'
        : '') +
      '<div id="aiOneOnly">' +
      /* ★ 2026-12-12 글 구조 고르기 (사용자 요청) — 기본은 자동(매번 다른 구조). 2026-12-24 모든 플랫폼으로 넓힘 */
      ('<label style="font-size:12px;color:var(--mu);font-weight:700;">글 구조</label>' +
          '<select id="aiBlogStruct" class="cust-memo" style="width:100%;margin:4px 0 10px;padding:8px;">' +
            '<option value="auto">자동 (매번 다른 구조)</option>' +
            BLOG_STRUCTS.map(function (st) { return '<option value="' + st.id + '">' + st.name + ' — ' + st.desc + '</option>'; }).join('') +
          '</select>') +
      /* ★ 2026-12-12 현장 체크 — 누르면 켜지고 다시 누르면 꺼진다. 묶음마다 하나만. */
      '<label style="font-size:12px;color:var(--mu);font-weight:700;">현장 체크 (선택)</label>' +
      '<div id="aiQuickChecks" style="margin:4px 0 10px;">' +
        QUICK_CHECKS.map(function (g, gi) {
          return '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px;">' +
            '<span style="font-size:12px;color:var(--mu);min-width:62px;">' + g.k + '</span>' +
            g.opts.map(function (o) {
              return '<button type="button" class="qc-chip" data-g="' + gi + '" data-v="' + o + '" ' +
                'style="font-size:12px;padding:5px 10px;border-radius:14px;border:1px solid var(--bd,#d0d7de);background:transparent;color:inherit;">' + o + '</button>';
            }).join('') +
            /* ★ 2026-12-12 직접 입력 (사용자 요청) — 버튼에 없는 값은 이 칸에 적는다.
                 칸에 글자가 있으면 그 묶음의 버튼 선택은 꺼진다(묶음마다 값은 하나). */
            '<input type="text" class="qc-text" data-g="' + gi + '" maxlength="40" placeholder="직접 입력" ' +
              'style="font-size:12px;padding:5px 10px;border-radius:14px;border:1px solid var(--bd,#d0d7de);background:transparent;color:inherit;width:92px;">' +
            '</div>';
        }).join('') +
      '</div>' +
      '</div>' +
      '<button class="btn b-ghost" id="aiBlogGuide" style="width:100%;justify-content:center;">지침 편집</button>' +
      '</div>', 856);
    var close = function () { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('aiBlogCancel').onclick = close;
    var _more = ov.querySelector('#aiMore'), _moreBtn = ov.querySelector('#aiMoreBtn');
    function showMore(on) {
      _more.style.display = on ? '' : 'none';
      _moreBtn.textContent = '자세히 설정 ' + (on ? '▴' : '▾');
      _moreBtn.setAttribute('aria-expanded', on);
    }
    _moreBtn.onclick = function () { showMore(_more.style.display === 'none'); };
    document.getElementById('aiBlogGuide').onclick = function () {
      if (picks.length === 1) openChannelGuideline(picks[0]); else openGuidePicker(picks.length ? picks : SNS_KEYS);
    };
    function needCount() { return (picks.indexOf('naver') >= 0 ? 1 : 0) + (picks.some(function (k) { return k !== 'naver'; }) ? 1 : 0); }
    function paintPf() {
      ov.querySelectorAll('.snsPf').forEach(function (b) {
        var on = picks.indexOf(b.getAttribute('data-k')) >= 0;
        b.setAttribute('aria-pressed', on);
        b.style.borderColor = on ? 'var(--ac,#0f766e)' : 'var(--bd,#d0d7de)';
        b.style.boxShadow = on ? 'inset 0 0 0 1px var(--ac,#0f766e)' : 'none';
        b.style.fontWeight = on ? '800' : '500';
        b.style.opacity = on ? '1' : '.55';
      });
      document.getElementById('aiBlogGo').textContent = picks.length > 1 ? '글 ' + picks.length + '개 만들기' : '글 만들기';
      document.getElementById('aiSnsCost').textContent = picks.length ? 'AI 글작성 ' + needCount() + '회가 차감됩니다' + (picks.length > 1 && needCount() === 2 ? ' (블로그 1회, 나머지 1회)' : '') : '플랫폼을 1개 이상 선택해 주세요';
    }
    ov.querySelectorAll('.snsPf').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-k');
        picks = SNS_KEYS.filter(function (x) { return x === k ? picks.indexOf(x) < 0 : picks.indexOf(x) >= 0; });
        paintPf();
      };
    });
    paintPf();
    var _stSel = document.getElementById('aiBlogStruct');
    if (_stSel) { _stSel.value = getStructPick(); if (!_stSel.value) _stSel.value = 'auto'; }
    var _mixSt = document.getElementById('aiMixStruct');
    if (_mixSt) {
      _mixSt.value = mixPick(); if (!_mixSt.value) _mixSt.value = 'auto';
      _mixSt.onchange = function () { try { localStorage.setItem(MIX_PICK_LS, _mixSt.value); } catch (e) {} };
    }
    /* 접힌 설정에 자동이 아닌 값이 들어 있으면 모르고 쓰게 된다 → 펼쳐 둔다 */
    var _used = false;
    try { _used = !!localStorage.getItem(QC_USED_LS); } catch (e) {}
    showMore(_used || _stSel.value !== 'auto' || !!(_mixSt && _mixSt.value !== 'auto'));
    /* 펼치면 아래쪽이 하단 탭에 가려진다 — 끝까지 올릴 수 있게 여백을 준다 */
    ov.style.paddingBottom = 'calc(96px + var(--sa-bottom,0px))';
    var _mixSel = _mixOn ? mountMixPicker(ov.querySelector('#aiMixBox'), ov.querySelector('#aiOneOnly'), apt, function (many) {
      /* 추가 메모 칸에는 열린 작업의 메모가 채워져 있다. 여러 작업이면 그 메모는 작업별로 따로
         전달하므로(multi_post.js) 칸에서 빼고, 1건으로 돌아오면 다시 채운다. 직접 적은 글은 지키지 않으면 안 된다. */
      ov.querySelector('#aiMixOnly').style.display = many ? '' : 'none';
      var ta = ov.querySelector('#aiBlogMemo'), hint = ov.querySelector('#aiMemoHint'), saved = String(workPostMemo || '');
      if (many && saved && ta.value.indexOf(saved) === 0) ta.value = ta.value.slice(saved.length).replace(/^\n+/, '');
      else if (!many && saved && ta.value.indexOf(saved) < 0) ta.value = [saved, ta.value].filter(Boolean).join('\n');
      if (hint) hint.textContent = many ? '작업마다 저장된 메모는 자동으로 함께 사용합니다.' : '이전에 입력한 참고사항이 자동으로 채워졌습니다. 필요하면 수정하세요.';
    }) : null;
    var _qc = {};   // 묶음 번호 → 고른 값 (버튼 또는 직접 입력)
    function paintQc(g) {
      ov.querySelectorAll('.qc-chip[data-g="' + g + '"]').forEach(function (x) {
        var on = (_qc[g] === x.getAttribute('data-v'));
        x.style.background = on ? 'var(--ac,#0f766e)' : 'transparent';
        x.style.color = on ? '#fff' : 'inherit';
        x.style.borderColor = on ? 'var(--ac,#0f766e)' : 'var(--bd,#d0d7de)';
      });
      var inp = ov.querySelector('.qc-text[data-g="' + g + '"]');
      if (inp) inp.style.borderColor = (inp.value.trim() && _qc[g] === inp.value.trim()) ? 'var(--ac,#0f766e)' : 'var(--bd,#d0d7de)';
    }
    ov.querySelectorAll('.qc-chip').forEach(function (b) {
      b.onclick = function () {
        var g = b.getAttribute('data-g'), v = b.getAttribute('data-v');
        _qc[g] = (_qc[g] === v) ? '' : v;
        var inp = ov.querySelector('.qc-text[data-g="' + g + '"]');
        if (inp && _qc[g]) inp.value = '';   // 버튼을 고르면 직접 입력은 비운다
        paintQc(g);
      };
    });
    ov.querySelectorAll('.qc-text').forEach(function (inp) {
      inp.oninput = function () {
        var g = inp.getAttribute('data-g');
        _qc[g] = inp.value.trim();
        paintQc(g);
      };
    });
    function quickChecksText() {
      return QUICK_CHECKS.map(function (g, gi) { return _qc[gi] ? (g.k + ': ' + _qc[gi]) : ''; }).filter(Boolean).join('\n');
    }
    document.getElementById('aiBlogGo').onclick = async function () {
      if (!hasWork) { toast('작업탭에서 작업을 먼저 열어주세요', 'err'); return; }
      if (window.Subs && !Subs.gateAI('blog', 'aiBlogGo')) return;  // ★ 구독: 사용량 확인 (로그인 후엔 이 버튼을 다시 누른다)
      if (!picks.length) { toast('작성할 플랫폼을 선택해 주세요', 'err'); return; }
      try {
        var _qi = window.Subs && Subs.quotaInfo ? Subs.quotaInfo('blog') : null;
        var _left = _qi && !_qi.admin ? (_qi.left || 0) + (_qi.coupon || 0) + (_qi.freeLeft || 0) : 99;
        if (_left < needCount()) { toast('AI 글작성이 ' + _left + '회 남았습니다. 블로그 또는 나머지 플랫폼 중 한쪽만 선택해 주세요', 'err'); return; }
      } catch (e) {}
      lsSetArr(SNS_PICK_LS, picks);
      var memo = document.getElementById('aiBlogMemo').value.trim(), sel = _mixSel ? _mixSel() : [], many = sel.length > 1;
      // ★ 참고메모 기억: 다음 글작성에서 자동으로 다시 채워짐
      /* 여러 작업 글의 메모는 글 전체에 대한 것이라 열린 작업에 남기지 않는다 */
      if (!many) try { workPostMemo = memo; if (typeof sessionAutoSave === 'function') sessionAutoSave(); } catch (e) {}
      var steps = openSteps('글을 만드는 중입니다', picks, true);
      var job = { on: steps.set, memo: memo, checks: many ? '' : quickChecksText(), paid: {} };
      if (job.checks) { try { localStorage.setItem(QC_USED_LS, '1'); } catch (e) {} }
      var chs = picks.slice(), res = null, bad = null;
      try {
        if (many) job.works = await MultiPost.loadWorks(sel);
        bad = await checkIndustry(job);
        steps.set('check', job.chk);
        if (bad) {
          steps.close();
          showIndWarn(bad, job, function () { var b = document.getElementById('aiBlogGo'); if (b) b.click(); });
          return;
        }
        if (many) {
          job.st = mixStructOf(_mixSt ? _mixSt.value : 'auto', job.works.every(function (w) { return w.date === job.works[0].date; }));
          job.picked = !!(_mixSt && _mixSt.value !== 'auto');
        } else {
          var pk = (_stSel && _stSel.value) || 'auto';
          setStructPick(pk);
          job.picked = !!structById(pk);
          job.st = structById(pk) || nextAutoStruct();
          /* 재료가 적은데 길게 시키면 일반론으로 채운다 → 짧은 기록형 */
          if (!job.picked && thinMaterial(memo, job.checks)) job.st = structById('short');
        }
        res = await runSnsJob(job, chs);
      } catch (e) { res = null; toast('생성 실패: ' + (e && e.message), 'err'); }
      if (res && chs.some(function (k) { return !res[k].err; })) await steps.end(); else steps.close();
      if (!res) return;
      /* 모두 실패하면 입력한 내용을 잃지 않게 창을 그대로 둔다 */
      if (chs.every(function (k) { return res[k].err; })) { toast('생성 실패: ' + res[chs[0]].err, 'err'); return; }
      close();
      var tabs = { job: job, cur: 0, items: chs.map(function (k) { var it = { ch: k }; takeResult(it, res[k]); return it; }) };
      openTab(tabs, 0);
    };
  }
  /* 여러 플랫폼을 골랐을 때 어느 지침을 고칠지 */
  function openGuidePicker(list) {
    var ov = overlayShell('<div style="font-size:16px;font-weight:800;margin-bottom:10px;">어느 지침을 편집할까요?</div>' +
      list.map(function (k) {
        return '<button class="btn b-ghost gpGo" data-k="' + k + '" style="width:100%;margin-bottom:8px;display:flex;align-items:center;gap:8px;">' + chIcon(k, 18) + '<span>' + CHANNELS[k].label + '</span></button>';
      }).join('') + '<button class="btn b-ghost" id="gpCancel" style="width:100%;justify-content:center;">취소</button>', 860);
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#gpCancel').onclick = close;
    ov.querySelectorAll('.gpGo').forEach(function (b) { b.onclick = function () { close(); openChannelGuideline(b.getAttribute('data-k')); }; });
  }
  ClaudeAI.openChannelWriter = openChannelWriter;
  function openBlogWriter() { openChannelWriter('naver'); }
  ClaudeAI.openBlogWriter = openBlogWriter;
  window.openBlogWriter = openBlogWriter;

  // ── 견적서 작성 다이얼로그 (문자 붙여넣기 + 캡처 이미지 첨부) ──
  function openQuoteWriter() {
    var hasWork = false;
    try { hasWork = (typeof units !== 'undefined' && units && units.length > 0); } catch (e) {}
    var imgs = [];  // {media_type, data, thumbUrl}
    var ov = overlayShell(
      '<div style="font-size:16px;font-weight:800;margin-bottom:4px;">🧾 문자/캡처 → 견적서 작성</div>' +
      '<div style="font-size:12px;color:var(--mu);margin-bottom:10px;">고객 요청 문자를 붙여넣거나 대화 캡처를 첨부하면, 지침에 적어둔 가격표·업체정보를 참고해 견적서를 만듭니다.</div>' +
      (getChGuide('quote') ? '' : '<div style="font-size:12px;color:#e06;margin:-4px 0 10px;line-height:1.5;">⚠️ 견적 지침(가격표)이 아직 없습니다. 가격을 알아야 견적서를 만들 수 있습니다 — 아래 <b>지침 편집</b>에서 가격표·업체명·연락처를 먼저 입력하세요.</div>') +
      quotaBadge('sched', 'AI 견적서(일정등록 횟수 사용)') +
      '<label style="font-size:12px;color:var(--mu);font-weight:700;">고객 요청 / 작업 내용</label>' +
      '<textarea class="cust-memo" id="aiQuoteReq" rows="4" placeholder="예) 행복아파트 101동 벽걸이 2대, 스탠드 1대 분해청소 견적 부탁드려요" style="width:100%;margin-top:4px;"></textarea>' +
      '<input type="file" id="aiQtImgInput" accept="image/*" multiple style="display:none;">' +
      '<div style="display:flex;align-items:center;gap:8px;margin-top:8px;">' +
        '<button class="btn b-ghost" id="aiQtImgPick" style="font-size:13px;">📷 캡처 이미지 첨부</button>' +
        '<span style="font-size:11px;color:var(--mu);" id="aiQtImgCnt"></span>' +
      '</div>' +
      '<div id="aiQtImgPreview" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;"></div>' +
      (hasWork ? '<label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--mu);margin-top:8px;cursor:pointer;"><input type="checkbox" id="aiQuoteUseWork" checked> 작업탭에 열린 작업 정보도 함께 반영</label>' : '') +
      '<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">' +
        '<button class="btn b-blue" id="aiQuoteGo" style="flex:1;">견적서 생성</button>' +
        '<button class="btn b-ghost" id="aiQuoteGuide">지침 편집</button>' +
        '<button class="btn b-ghost" id="aiQuoteCancel">취소</button>' +
      '</div>' +
      '<div style="font-size:11px;color:var(--mu);margin-top:12px;text-align:center;line-height:1.8;"><label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;margin-right:8px;"><input type="checkbox" id="aiQCorrToggle"> 🧠 학습 사용</label>견적 교정 학습 <b id="aiQCorrCnt">' + getQuoteCorrections().length + '</b>건 <a href="#" id="aiQCorrReset" style="color:var(--mu);margin-left:6px;">초기화</a><br><span style="font-size:10px;opacity:.8;">생성된 견적서를 고쳐서 복사·공유하면 다음 견적서에 반영됩니다</span></div>', 856);
    var close = function () { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('aiQuoteCancel').onclick = close;
    document.getElementById('aiQuoteGuide').onclick = function () { openChannelGuideline('quote'); };
    var _qrc = document.getElementById('aiQCorrReset');
    if (_qrc) _qrc.onclick = function (e) {
      if (e && e.preventDefault) e.preventDefault();
      if (!getQuoteCorrections().length) { toast('학습된 교정이 없습니다', 'ok'); return; }
      if (confirm('학습된 견적 교정을 모두 지울까요?')) {
        clearQuoteCorrections();
        var c = document.getElementById('aiQCorrCnt'); if (c) c.textContent = '0';
        toast('견적 학습 데이터를 초기화했습니다', 'ok');
      }
    };
    var _qt = document.getElementById('aiQCorrToggle');
    if (_qt) { _qt.checked = !learnOff('ai_quote_learn_off'); _qt.onchange = function () { setLearnOff('ai_quote_learn_off', !_qt.checked); toast(_qt.checked ? '학습 사용 켜짐' : '학습 사용 꺼짐', 'ok'); }; }
    // 캡처 이미지 첨부 (문자/캡처 분석과 동일 패턴)
    var qtFileInput = document.getElementById('aiQtImgInput');
    document.getElementById('aiQtImgPick').onclick = function () { qtFileInput.click(); };
    function renderQtPreview() {
      var box = document.getElementById('aiQtImgPreview');
      var cnt = document.getElementById('aiQtImgCnt');
      cnt.textContent = imgs.length ? (imgs.length + '장 첨부됨') : '';
      box.innerHTML = '';
      imgs.forEach(function (im, idx) {
        var wrap = document.createElement('div');
        wrap.style.cssText = 'position:relative;width:64px;height:64px;border-radius:8px;overflow:hidden;border:1px solid var(--bd,#444);';
        wrap.innerHTML = '<img src="' + im.thumbUrl + '" style="width:100%;height:100%;object-fit:cover;">' +
          '<button data-idx="' + idx + '" class="aiQtImgDel" style="position:absolute;top:0;right:0;background:rgba(0,0,0,.6);color:#fff;border:none;width:20px;height:20px;line-height:20px;cursor:pointer;font-size:13px;">×</button>';
        box.appendChild(wrap);
      });
      box.querySelectorAll('.aiQtImgDel').forEach(function (b) {
        b.onclick = function () { imgs.splice(parseInt(b.getAttribute('data-idx')), 1); renderQtPreview(); };
      });
    }
    qtFileInput.onchange = async function () {
      var files = Array.prototype.slice.call(qtFileInput.files || []);
      if (!files.length) return;
      if (typeof showOverlay === 'function') showOverlay('이미지 처리 중...');
      try {
        for (var i = 0; i < files.length; i++) {
          if (imgs.length >= 6) { toast('이미지는 최대 6장까지', 'err'); break; }
          var im = await fileToResizedBase64(files[i], 1568, 0.92);
          imgs.push(im);
        }
      } catch (e) { toast('이미지 오류: ' + (e && e.message), 'err'); }
      if (typeof hideOverlay === 'function') hideOverlay();
      qtFileInput.value = '';
      renderQtPreview();
    };
    document.getElementById('aiQuoteGo').onclick = async function () {
      var req = document.getElementById('aiQuoteReq').value.trim();
      var useEl = document.getElementById('aiQuoteUseWork');
      var useWork = !!(useEl && useEl.checked);
      if (!req && !imgs.length && !useWork) { toast('고객 요청 내용을 입력하거나 캡처를 첨부해주세요', 'err'); return; }
      if (window.Subs && !Subs.gateAI('sched', 'aiQuoteGo')) return;  // ★ 구독: 견적서(문자용)은 일정등록 횟수 차감 (로그인 후엔 이 버튼을 다시 누른다)
      if (typeof showOverlay === 'function') showOverlay('견적서 생성 중...');
      var _stopBusy2 = (typeof startBusyProgress === 'function') ? startBusyProgress([
        '요청 내용 확인하는 중...',
        '견적 항목 정리하는 중...',
        '금액 계산하는 중...',
        '거의 다 됐습니다...'
      ]) : null;
      try {
        // 캡처가 있으면 먼저 글자만 정확히 전사(OCR) 후 요청 텍스트에 합침
        if (imgs.length) {
          var ocr = '';
          try { ocr = await transcribeImages(imgs); } catch (e) { ocr = ''; }
          if (ocr) req = [req, '[캡처에서 읽은 내용]', ocr].filter(Boolean).join('\n');
          else if (!req && !useWork) throw new Error('캡처에서 글자를 읽지 못했습니다');
        }
        var t = await generateQuote(req, useWork);
        try { if (window.Subs) Subs.consumeAI('sched'); } catch (e) {}  // ★ 구독: 일정등록 1회 차감
        if (_stopBusy2) _stopBusy2();
        if (typeof hideOverlay === 'function') hideOverlay();
        close();
        // 견적서는 작업에 저장하지 않음(의뢰 전 일회성) — 대신 사용자가 고치면 교정 학습
        showBlogResult(t, 'quote', null, { request: req || '(열린 작업 정보 기준)', aiText: t });
      } catch (e) {
        if (_stopBusy2) _stopBusy2();
        if (typeof hideOverlay === 'function') hideOverlay();
        toast('생성 실패: ' + (e && e.message), 'err');
      }
    };
  }
  ClaudeAI.openQuoteWriter = openQuoteWriter;
  window.openQuoteWriter = openQuoteWriter;

  /* ── 사업자등록증 이미지 분석 + 학습 (견적서/거래명세서 공급받는자 자동입력) ── */
  var BIZCORR_LS = 'ac_bizcert_corrections';
  function getBizCorr() { try { var a = JSON.parse(localStorage.getItem(BIZCORR_LS) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function saveBizCorr(rawText, fixedObj) {
    if (learnOff('ac_docs_learn_off')) return;
    try {
      rawText = String(rawText || '').trim();
      if (!rawText) return;
      var list = getBizCorr().filter(function (c) { return c.in !== rawText; });
      list.push({ in: rawText, out: fixedObj, at: Date.now() });
      if (list.length > 8) list = list.slice(list.length - 8);
      localStorage.setItem(BIZCORR_LS, JSON.stringify(list));
    } catch (e) {}
  }
  function clearBizCorr() { try { localStorage.setItem(BIZCORR_LS, '[]'); } catch (e) {} }
  function bizFewShot() {
    if (learnOff('ac_docs_learn_off')) return '';
    var list = getBizCorr(); if (!list.length) return '';
    var lines = ['', '[과거 교정 예시 — 사용자가 최종 확정한 정답이다. 같은 방식으로 정확히 추출하라]'];
    list.slice(-3).forEach(function (c) { lines.push('확정 결과: ' + JSON.stringify(c.out)); });
    return lines.join('\n');
  }
  async function analyzeBizCert(images) {
    var sys = '너는 한국 사업자등록증(사업자등록 이미지)에서 정보를 정확히 읽어 JSON 하나만 출력하는 도우미다. 설명·마크다운 금지, JSON만 출력. '
      + '키: {"bizNo":"등록번호 000-00-00000","name":"상호(법인명)","ceo":"대표자 성명","addr":"사업장 소재지 주소","bizType":"업태","bizItem":"종목","tel":"전화(있으면)"}. 읽을 수 없는 값은 빈 문자열로.'
      + bizFewShot();
    var content = [{ type: 'text', text: '이 사업자등록증에서 정보를 위 JSON 형식으로 추출해줘.' }];
    images.forEach(function (im) { content.push({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } }); });
    var t = await callClaude({ model: getModel(), max_tokens: 700, system: sys, messages: [{ role: 'user', content: content }] });
    try { var m = String(t || '').match(/\{[\s\S]*\}/); if (m) return JSON.parse(m[0]); } catch (e) {}
    return null;
  }
  ClaudeAI.analyzeBizCert = analyzeBizCert;
  ClaudeAI.fileToResizedBase64 = fileToResizedBase64;
  ClaudeAI.saveBizCorr = saveBizCorr;
  ClaudeAI.getBizCorr = getBizCorr;
  ClaudeAI.clearBizCorr = clearBizCorr;

  // ── 📂 저장된 글 목록 (현재 작업에 저장된 글) ──
  function openSavedPosts() {
    // 견적서는 작업 귀속 대상이 아님 — 과거 버전에서 저장된 견적서는 정리
    try {
      if (typeof workPosts !== 'undefined' && Array.isArray(workPosts) && workPosts.some(function (x) { return x && x.ch === 'quote'; })) {
        workPosts = workPosts.filter(function (x) { return x && x.ch !== 'quote'; });
        if (typeof sessionAutoSave === 'function') sessionAutoSave();
      }
    } catch (e) {}
    var posts = (typeof workPosts !== 'undefined' && Array.isArray(workPosts)) ? workPosts.slice().reverse() : [];
    var apt = (document.getElementById('aptName') && document.getElementById('aptName').value) || '';
    function fmtDate(t) {
      try {
        var d = new Date(t || 0);
        return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      } catch (e) { return ''; }
    }
    var rows = posts.map(function (px) {
      var ch = CHANNELS[px.ch] || CHANNELS.naver;
      var first = String(px.text || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean)[0] || '';
      if (first.length > 34) first = first.slice(0, 34) + '…';
      return '<div class="aiPostRow" data-id="' + px.id + '" style="display:flex;align-items:center;gap:8px;padding:10px 6px;border-bottom:1px solid rgba(128,128,128,.18);cursor:pointer;">' +
        '<span style="display:inline-flex;">' + chIcon(px.ch || 'naver', 20) + '</span>' +
        '<div style="flex:1;min-width:0;">' +
          '<div style="font-size:13px;font-weight:700;">' + ch.label + (px.mix && px.mix.works ? ' · 작업 ' + px.mix.works.length + '건' : '') + ' <span style="font-weight:400;color:var(--mu);font-size:11px;">' + fmtDate(px.at) + '</span></div>' +
          '<div style="font-size:12px;color:var(--mu);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(first) + '</div>' +
        '</div>' +
        '<button class="aiPostDel" data-id="' + px.id + '" style="background:none;border:none;color:var(--mu);font-size:15px;cursor:pointer;padding:6px;">🗑️</button>' +
      '</div>';
    }).join('');
    var ov = overlayShell(
      '<div style="font-size:16px;font-weight:800;margin-bottom:4px;">📂 저장된 글</div>' +
      '<div style="font-size:12px;color:var(--mu);margin-bottom:8px;">현재 작업' + (apt ? ' <b>' + esc(apt) + '</b>' : '') + '에 저장된 글입니다. 눌러서 다시 열어보세요.</div>' +
      (rows || '<div style="font-size:13px;color:var(--mu);padding:20px 0;text-align:center;line-height:1.6;">저장된 글이 없습니다.<br>글을 생성하면 자동으로 여기에 저장됩니다.</div>') +
      '<button class="btn b-ghost" id="aiPostsClose" style="width:100%;margin-top:12px;justify-content:center;">닫기</button>', 855);
    var close = function () { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('aiPostsClose').onclick = close;
    ov.querySelectorAll('.aiPostDel').forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation();
        var _mx = (workPosts || []).filter(function (x) { return x && x.id === b.getAttribute('data-id') && x.mix && x.mix.works; })[0];
        if (!confirm('이 글을 삭제할까요?' + (_mx ? '\n함께 쓴 작업 ' + _mx.mix.works.length + '건에서 모두 삭제됩니다.' : ''))) return;
        deletePostFromWork(b.getAttribute('data-id'));
        close();
        openSavedPosts();
      };
    });
    ov.querySelectorAll('.aiPostRow').forEach(function (r) {
      r.onclick = async function () {
        var id = r.getAttribute('data-id');
        var px = null;
        try { px = (workPosts || []).filter(function (x) { return x && x.id === id; })[0]; } catch (e) {}
        if (!px) return;
        close();
        openPost(px);
      };
    });
  }
  ClaudeAI.openSavedPosts = openSavedPosts;
  window.openSavedPosts = openSavedPosts;

  /* ── 작업탭 호수 헤더용: 저장된 글 채널 요약 (2026-08-09) ──
     글이 있는데도 ＋ 버튼을 눌러 들어가야만 보여서 지나치기 쉬웠다.
     호수 헤더에 채널 아이콘을 띄워 바로 알아보고 열 수 있게 한다.
     ※ 글은 '작업' 단위로 저장되므로 첫 호수 헤더에만 표시한다. */
  ClaudeAI.postChannels = function () {
    var out = [];
    try {
      var posts = (typeof workPosts !== 'undefined' && Array.isArray(workPosts)) ? workPosts : [];
      var by = {};
      posts.forEach(function (p2) {
        if (!p2 || !p2.text) return;
        var c = p2.ch || 'naver';
        if (c === 'quote') return;                 // 견적서는 작업 귀속 대상이 아님
        if (!by[c]) by[c] = { ch: c, count: 0, latest: null, at: 0 };
        by[c].count++;
        if ((p2.at || 0) >= by[c].at) { by[c].at = p2.at || 0; by[c].latest = p2.id; }
      });
      Object.keys(by).forEach(function (c) {
        var meta = CHANNELS[c] || CHANNELS.naver;
        out.push({ ch: c, icon: meta.icon, iconHtml: chIcon(c, 16), label: meta.label, count: by[c].count, latest: by[c].latest });
      });
      out.sort(function (a, b) { return a.ch < b.ch ? -1 : 1; });
    } catch (e) {}
    return out;
  };

  // 해당 채널의 가장 최근 글을 바로 연다
  ClaudeAI.openPostByChannel = function (chId) {
    var posts = [];
    try { posts = (typeof workPosts !== 'undefined' && Array.isArray(workPosts)) ? workPosts : []; } catch (e) {}
    var mine = posts.filter(function (p2) { return p2 && p2.text && (p2.ch || 'naver') === chId; });
    if (!mine.length) { if (typeof showToast === 'function') showToast('저장된 글이 없습니다', 'err'); return; }
    mine.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    var px = mine[0];
    openPost(px);
  };
  window.openPostByChannel = ClaudeAI.openPostByChannel;

  // ── ✍️ 글작성 하위 메뉴 (달력 ＋ 메뉴와 동일한 스피드다이얼) ──
  // ── AI 잔여횟수 표시 (구독) ──
  function quotaBadge(kind, label) {
    try {
      if (!window.Subs || !Subs.quotaInfo) return '';
      var i = Subs.quotaInfo(kind);
      var ok = i.admin || (i.left + i.coupon + (i.freeLeft || 0)) > 0;   // ★ 2026-08-23 무료 지급분 합산
      var col = ok ? 'var(--ac)' : 'var(--dn,#e05252)';
      return '<div style="font-size:12px;font-weight:700;color:' + col + ';margin:-4px 0 10px;">🧮 ' + label + ' — ' + Subs.quotaText(kind) +
        (ok ? '' : ' · 요금제를 확인해주세요') + '</div>';
    } catch (e) { return ''; }
  }
  function quotaShort(kind) {
    try {
      if (!window.Subs || !Subs.quotaInfo) return '';
      var i = Subs.quotaInfo(kind);
      if (i.admin) return '무제한';
      var t = i.left + '/' + i.base + '회';
      var extra = (i.coupon || 0) + (i.freeLeft || 0);   // ★ 2026-08-23 쿠폰 + 무료 지급분
      if (extra > 0) t += '+' + extra;
      return t;
    } catch (e) { return ''; }
  }

  function openWriteMenu() {
    var exist = document.getElementById('writeMenu');
    if (exist) { exist.remove(); return; }
    var ov = document.createElement('div');
    ov.id = 'writeMenu';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.32);z-index:1530;';
    function item(id, bottom, label, icon, bg) {
      return '<div id="' + id + '" style="position:fixed;right:18px;bottom:' + bottom + 'px;display:flex;align-items:center;gap:10px;cursor:pointer;opacity:0;transform:translateY(10px);transition:opacity .16s ease,transform .16s ease;">' +
        '<span style="background:var(--sf);color:var(--tx);font-size:13px;font-weight:700;padding:8px 13px;border-radius:9px;box-shadow:0 2px 10px rgba(0,0,0,.3);white-space:nowrap;">' + label + '</span>' +
        '<span style="width:46px;height:46px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:20px;color:#fff;background:' + bg + ';box-shadow:0 4px 14px rgba(0,0,0,.35);">' + icon + '</span>' +
      '</div>';
    }
    var savedCnt = 0;
    try { savedCnt = (typeof workPosts !== 'undefined' && Array.isArray(workPosts)) ? workPosts.length : 0; } catch (e) {}
    ov.innerHTML =
      /* 2026-12-24 플랫폼 4개를 하나로 — 플랫폼은 창 안에서 고른다 */
      item('wmSns', 358, '블로그·SNS 글쓰기', '✏️', 'linear-gradient(135deg,#0f766e,#0b5a54)') +
      item('wmStmtXlsx', 302, '거래명세서(엑셀)', '📋', 'linear-gradient(135deg,#3b82f6,#2563eb)') +
      item('wmQuoteSms', 190, '견적서(문자용)', '📱', 'linear-gradient(135deg,#f59e0b,#d97706)') +
      item('wmQuoteXlsx', 246, '견적서(엑셀)', '🧾', 'linear-gradient(135deg,#10b981,#059669)') +
      item('wmSaved', 134, '저장된 글' + (savedCnt ? ' (' + savedCnt + ')' : ''), '📂', 'var(--sf2,#6b7280)');
    var _qs = quotaShort('sched'), _qb = quotaShort('blog');
    if (_qs || _qb) {
      ov.innerHTML += '<div id="wmQuota" style="position:fixed;right:18px;bottom:414px;background:var(--sf);color:var(--tx);font-size:12px;font-weight:700;padding:8px 13px;border-radius:9px;box-shadow:0 2px 10px rgba(0,0,0,.3);white-space:nowrap;opacity:0;transform:translateY(10px);transition:opacity .16s ease,transform .16s ease;">🧮 남은횟수 — 글작성 ' + (_qb || '-') + ' · 일정 ' + (_qs || '-') + '</div>';
    }
    document.body.appendChild(ov);
    requestAnimationFrame(function () {
      ov.querySelectorAll('#wmSaved,#wmSns,#wmQuoteXlsx,#wmStmtXlsx,#wmQuoteSms,#wmQuota').forEach(function (el) {
        el.style.opacity = '1'; el.style.transform = 'none';
      });
    });
    var close = function () { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('wmSaved').onclick = function () { close(); openSavedPosts(); };
    document.getElementById('wmSns').onclick = function () { close(); openChannelWriter(); };
    document.getElementById('wmQuoteXlsx').onclick = function () { close(); if (window.DocsExcel) DocsExcel.openQuoteExcel(); else toast('문서 모듈 로드 안됨', 'err'); };
    document.getElementById('wmStmtXlsx').onclick = function () { close(); if (window.DocsExcel) DocsExcel.openStatementExcel(); else toast('문서 모듈 로드 안됨', 'err'); };
    document.getElementById('wmQuoteSms').onclick = function () { close(); openQuoteWriter(); };
  }
  ClaudeAI.openWriteMenu = openWriteMenu;
  window.openWriteMenu = openWriteMenu;

  // ── Claude AI 메인 시트 ──
  function open() {
    var ov = overlayShell(
      '<div style="font-size:17px;font-weight:800;margin-bottom:4px;">✨ Claude AI</div>' +
      '<div style="font-size:12px;color:var(--mu);margin-bottom:14px;">무엇을 도와드릴까요?</div>' +
      '<button class="btn b-blue" id="aiMenuSms" style="width:100%;justify-content:center;margin-bottom:8px;">문자·캡처로 예약 등록</button>' +
      '<button class="btn b-ghost" id="aiMenuQuote" style="width:100%;justify-content:center;margin-bottom:8px;">📱 문자 전송용 견적서 (AI 텍스트)</button>' +
      '<button class="btn b-ghost" id="aiMenuCancel" style="width:100%;justify-content:center;">닫기</button>', 850);
    var close = function () { if (ov && ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    document.getElementById('aiMenuCancel').onclick = close;
    document.getElementById('aiMenuSms').onclick = function () { close(); openSmsToSchedule(); };
    document.getElementById('aiMenuQuote').onclick = function () { close(); openQuoteWriter(); };
  }
  ClaudeAI.open = open;
  window.openClaudeAI = open;
})();
