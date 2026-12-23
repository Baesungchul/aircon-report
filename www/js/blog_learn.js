/* ═══════════════════════════════════════════════════════════════
   blog_learn.js — 고친 글에서 말투와 내용을 배워 다음 글에 반영 (2026-12-23 사용자 요청)
   ----------------------------------------------------------------
   "수정된 어투를 앞으로 반영하도록 학습하게 하고 싶어"
   "내용에서 잘못된 부분을 수정했을 때 그것도 반영되도록 했으면 해"

   결과 화면을 닫을 때, 처음 글과 달라진 문장만 AI 에게 보내 세 가지로 나눈다.
     · tone 말투        → 업종 공통으로 저장. 네이버 블로그 글에 적용
     · fact 작업 내용   → 업종별로 저장. 네이버·당근·인스타·페이스북 글에 적용
     · once 이 작업의 사실 → 규칙으로 저장하지 않는다. 이 작업의 「추가 메모」에 넣는다
   ⭐ 묻지 않고 자동으로 반영한다(2026-12-23 사용자: "선택이 너무 많아지면 불편할 수 있어").
      잘못 배운 것은 「학습한 내용」의 수정 기록에서 되돌린다. 확인 창을 다시 늘리지 말 것.
   직접 쓴 지침과 어긋날 때만 지침도 수정할지 묻는다(지침이 이기므로, 안 고치면 규칙이 효과가 없다).
   ⚠️ 지침은 AI 가 짚은 줄만 바꾼다. 지침 전체를 AI 가 다시 쓰게 하지 말 것 — 가격표·연락처가 들어 있다.

   ☠️ once 를 규칙으로 저장하지 말 것 — 한 현장의 기기·숫자가 다른 고객 글에 나온다.
   ⚠️ 저장 키는 localStorage 라 설정 백업(AppData.collect)에 저절로 담긴다.
═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var B = window.BlogLearn = { MAX: 10, WAIT_MS: 25000 };
  var TONE_LS = 'ai_blog_tone_rules', FACT_LS = 'ai_blog_fact_rules', OFF_LS = 'ai_blog_learn_off';
  var SNS = { naver: 1, daangn: 1, insta: 1, facebook: 1 };
  var TITLE = { tone: '말투', fact: '작업 내용', once: '이 작업' };

  function esc(s) { return String(s || '').replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(m, t) { if (typeof showToast === 'function') showToast(m, t || 'ok'); }
  B.off = function () { try { return localStorage.getItem(OFF_LS) === '1'; } catch (e) { return false; } };
  function curPf() { try { var p = Profiles.forCurrentWork(); return (p && p.id) || ''; } catch (e) { return ''; } }
  function keyOf(type, pfId) {
    if (type === 'tone') return TONE_LS;
    try { return Profiles.key(FACT_LS, pfId || curPf()); } catch (e) { return FACT_LS; }
  }
  B.list = function (type, pfId) {
    try { var a = JSON.parse(localStorage.getItem(keyOf(type, pfId)) || '[]'); return Array.isArray(a) ? a.filter(function (x) { return x && x.t; }) : []; }
    catch (e) { return []; }
  };
  /* why: 수정 기록에 남길 이유 (guide_history.js) */
  B.save = function (type, arr, pfId, why, op) {
    var k = keyOf(type, pfId), v = JSON.stringify(arr.slice(-B.MAX)), old = null;
    try { old = localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return false; }
    if (window.GuideHistory) GuideHistory.note(k, old || '[]', v, why, op);
    try { if (window.CloudBackup && CloudBackup.push) CloudBackup.push(true); } catch (e) {}
    return true;
  };

  function rulesText(v) {
    try { return JSON.parse(v || '[]').map(function (r) { return r.t; }).join('\n'); } catch (e) { return ''; }
  }
  /* 말투를 되돌리면, 그 뒤에 말투 예시로 저장한 글도 뺀다.
     ☠️ 예시 글이 남으면 규칙을 되돌려도 고친 말투가 계속 나온다. */
  B.dropSamplesSince = function (t) {
    sampleKeys().forEach(function (k) { keepSamples(k, function (x) { return (x.at || 0) < t; }); });
  };
  function sampleKeys() {
    var base = 'ai_blog_style_samples';
    try { return [base].concat(Profiles.allKeysFor(base)); } catch (e) { return [base]; }
  }
  function keepSamples(k, ok) {
    try {
      var a = JSON.parse(localStorage.getItem(k) || '[]'), b = a.filter(function (x) { return x && ok(x); });
      if (b.length !== a.length) localStorage.setItem(k, JSON.stringify(b));
    } catch (e) {}
  }

  /* 지침을 되돌릴 때, 그 지침과 한 번에 바뀐 규칙도 되돌린다(ops = 묶음 번호들).
     그때 배운 규칙은 빼고, 그때 교체된 옛 규칙은 되살린다. 다른 때 배운 규칙은 건드리지 않는다. */
  B.undoLearn = function (ops, pfId) {
    if (!ops.length || !window.GuideHistory) return;
    var arrOf = function (x) { try { return JSON.parse((x && x.v) || '[]'); } catch (e) { return []; } };
    var has = function (a, r) { return a.some(function (x) { return key(x.t) === key(r.t); }); };
    ['tone', 'fact'].forEach(function (ty) {
      var h = GuideHistory.list(keyOf(ty, pfId)), cur = B.list(ty, pfId), changed = false;
      for (var i = h.length - 1; i > 0; i--) {              // 나중 것부터 거꾸로
        if (!h[i].o || ops.indexOf(h[i].o) < 0) continue;
        var was = arrOf(h[i - 1]), now = arrOf(h[i]);
        cur = was.filter(function (r) { return !has(now, r) && !has(cur, r); })
          .concat(cur.filter(function (r) { return !has(now, r) || has(was, r); }));
        changed = true;
      }
      if (!changed) return;
      B.save(ty, cur, pfId, 'restore');
      if (ty === 'tone') sampleKeys().forEach(function (k) {
        keepSamples(k, function (x) { return !ops.some(function (o) { return x.at >= o && x.at < o + 3000; }); });
      });
    });
  };

  /* ── 바뀐 문장 찾기 ───────────────────────────────── */
  function key(s) { return s.replace(/[\s.,!?~·…'"「」“”‘’]/g, ''); }
  function sentences(text) {
    var t = String(text || '').replace(/\r/g, '');
    var titles = [];
    t = t.replace(/\[?추천 제목\]?\s*\n((?:\s*\d+\.\s*.+(?:\n|$)){1,3})/, function (all, b) {
      b.split('\n').forEach(function (l) { l = key(l.replace(/^\s*\d+\.\s*/, '')); if (l) titles.push(l); });
      return '\n';
    });
    t = t.replace(/[\(（]\s*(?:사진|이미지)\s*[:：]?[^)）]*[\)）]/g, '\n');
    var out = [];
    t.split('\n').forEach(function (l) {
      l = l.replace(/^\s*(?:#{1,6}\s+|[-*+•]\s+|>\s?)/, '').replace(/\*\*(.+?)\*\*/g, '$1').trim();
      if (!l || /^#\S/.test(l)) return;                       // 빈 줄·해시태그 줄
      l.split(/([.!?]+)\s+/).reduce(function (a, x, i) { if (i % 2) a[a.length - 1] += x; else a.push(x); return a; }, [])
        .forEach(function (s) { s = s.trim(); if (key(s)) out.push(s); });
    });
    return { s: out, titles: titles };
  }
  /* [{a: 처음 글, b: 고친 글}] — 한쪽이 비면 지운 문장 또는 새로 쓴 문장 */
  B.diff = function (before, after) {
    var X = sentences(before), Y = sentences(after), a = X.s, b = Y.s, i, j, L = [];
    b = b.filter(function (s) { return X.titles.indexOf(key(s)) < 0; });   // 추천 제목을 골라 남긴 것은 수정이 아니다
    for (i = a.length; i >= 0; i--) {
      L[i] = [];
      for (j = b.length; j >= 0; j--) {
        L[i][j] = (i === a.length || j === b.length) ? 0
          : key(a[i]) === key(b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      }
    }
    var out = [], ra = [], rb = [];
    var flush = function () { if (ra.length || rb.length) out.push({ a: ra.join(' '), b: rb.join(' ') }); ra = []; rb = []; };
    i = 0; j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && key(a[i]) === key(b[j])) { flush(); i++; j++; }
      else if (j >= b.length || (i < a.length && L[i + 1][j] >= L[i][j + 1])) ra.push(a[i++]);
      else rb.push(b[j++]);
    }
    flush();
    return out;
  };

  /* ── AI 에게 분류를 맡긴다 ─────────────────────────── */
  var SYS = [
    '당신은 사용자가 AI 초안을 고친 부분을 보고, 다음 글에 반영할 규칙을 뽑는 편집자입니다.',
    '고친 부분만 근거로 삼고, 근거가 약하면 뽑지 않습니다.',
    '',
    '[분류]',
    '- tone: 말투. 문장 끝맺음, 호칭, 자주 바꾸는 단어, 문장 길이처럼 사실은 그대로이고 표현만 바뀐 것.',
    '- tone 은 네이버 블로그에서 고친 부분만 근거로 삼습니다. 같은 내용을 여러 플랫폼에서 고쳤으면 규칙은 하나만 뽑습니다.',
    '- fact: 작업 내용이 틀려서 고친 것 중 다른 현장의 글에도 똑같이 적용되는 것. 작업 방법과 순서, 쓰는 장비·약품, 부품 이름, 하지 않는 작업, 서비스 지역, 업체 방침.',
    '- once: 이번 현장에만 해당하는 사실. 기기 종류, 대수, 날짜, 지역, 오염 상태, 가격, 소요 시간, 사진 설명.',
    '- fact 와 once 중 어느 쪽인지 분명하지 않으면 once 로 둡니다.',
    '- 규칙은 사용자 확인 없이 바로 적용됩니다. tone 은 같은 방향으로 2곳 이상 고쳤거나 사용자가 말로 요청한 것만 뽑습니다.',
    '- 한 번 바꾼 단어 하나를 넓은 규칙으로 부풀리지 않습니다. 오타와 띄어쓰기, 단순히 줄인 것은 뽑지 않습니다.',
    '- 문장을 지운 것은 내용이 틀렸다고 볼 근거가 있을 때만 뽑습니다.',
    '',
    '[작성]',
    '- rule 은 AI 에게 주는 지시문으로 80자 안에 씁니다. 「합니다」체로, 무엇을 어떻게 쓰는지 분명하게 적습니다. 예: 문장 끝을 「~했어요」로 씁니다.',
    '- once 의 rule 은 지시문이 아니라 맞는 사실만 적습니다. 예: 기기는 스탠드가 아니라 벽걸이 2대입니다.',
    '- before, after 에는 바뀐 부분만 40자 안으로 적습니다.',
    '- 동·호수, 고객 이름, 전화번호, 상세 주소, 고객 상호는 어디에도 적지 않습니다.',
    '- [이미 저장된 규칙]과 같은 뜻이면 뽑지 않습니다. 어긋나면 새 규칙을 뽑고 replaces 에 그 번호를 적습니다.',
    '- 모두 합쳐 6개까지만 뽑습니다.',
    '',
    '[사용자가 쓴 지침과 비교]',
    '- tone 과 fact 규칙이 [사용자가 쓴 지침]의 어떤 줄과 **동시에 지킬 수 없으면** conflicts 에 적습니다. 다르기만 하고 함께 지킬 수 있으면 적지 않습니다.',
    '- g 는 지침 번호, find 는 그 지침에 글자 그대로 있는 줄(또는 줄의 일부), replace 는 새 규칙에 맞게 고친 줄입니다. 그 줄의 나머지 내용은 그대로 살립니다. 줄 전체가 필요 없어지면 replace 를 빈 문자열로 둡니다.',
    '- tone 은 네이버 블로그 지침하고만 비교합니다.',
    '- 이미 저장된 규칙과 같은 뜻이라도 지침과 어긋나면 뽑고, replaces 에 그 번호를 적습니다.',
    '',
    '[출력 — 이 JSON 배열만. 설명이나 코드블록 표시 없이. 뽑을 것이 없으면 []]',
    '[{"type":"tone","rule":"...","before":"...","after":"...","replaces":"","conflicts":[{"g":"G1","find":"...","replace":"..."}]}]'
  ].join('\n');

  var PRIVATE = /01\d[-\s.]?\d{3,4}[-\s.]?\d{4}|\d+\s*동\s*\d+\s*호|\d{3,4}\s*호/;
  /* 지침에서 실제로 찾아지는 것만 남긴다 */
  function conflictsOf(x, guides) {
    if (x.type === 'once' || !Array.isArray(x.conflicts)) return [];
    return x.conflicts.map(function (c) {
      var i = parseInt(String((c && c.g) || '').replace(/\D/g, ''), 10) - 1, g = guides[i];
      var find = String((c && c.find) || '').trim(), rep = String((c && c.replace) || '').trim();
      if (!g || !find || find === rep || g.text.indexOf(find) < 0 || (x.type === 'tone' && g.ch !== 'naver')) return null;
      return { gi: i, find: find, replace: rep };
    }).filter(Boolean);
  }
  /* 짚은 곳만 바꾼다. 지운 자리에 남는 빈 글머리표 줄도 정리한다 */
  B.patchGuide = function (text, edits) {
    return edits.reduce(function (t, e) {
      var i = t.indexOf(e.find);
      if (i < 0) return t;
      var s = t.lastIndexOf('\n', i - 1) + 1, n = t.indexOf('\n', i + e.find.length);
      if (n < 0) n = t.length;
      var pre = t.slice(s, i), post = t.slice(i + e.find.length, n), rep = e.replace;
      if (/^\s*[-*•]\s*$/.test(pre)) rep = rep.replace(/^[-*•]\s*/, '');      // 글머리표가 두 번 붙지 않게
      var line = pre + rep + post;
      if (!line.replace(/[-*•\s]/g, '')) return t.slice(0, s) + t.slice(Math.min(n + 1, t.length));
      return t.slice(0, s) + line + t.slice(n);
    }, text);
  };
  B.parse = function (raw, chId, guides) {
    var t = String(raw || ''), a = t.indexOf('['), b = t.lastIndexOf(']');
    if (a < 0 || b < a) throw new Error('응답 형식 오류');
    return JSON.parse(t.slice(a, b + 1)).filter(function (x) {
      return x && TITLE[x.type] && typeof x.rule === 'string' && x.rule.trim() &&
        !(x.type === 'tone' && chId !== 'naver') &&
        !PRIVATE.test([x.rule, x.before, x.after].join(' '));
    }).slice(0, 6).map(function (x) {
      var cut = function (v, n) { return String(v || '').replace(/\s+/g, ' ').trim().slice(0, n); };
      return { type: x.type, rule: cut(x.rule, 120), before: cut(x.before, 60), after: cut(x.after, 60), replaces: String(x.replaces || '').toUpperCase().match(/[TF]\d+/g) || [], conflicts: conflictsOf(x, guides || []) };
    });
  };
  async function analyze(o, pairs) {
    var old = [], sent = {};
    B.list('tone').forEach(function (r, i) { sent['T' + (i + 1)] = r.t; old.push('T' + (i + 1) + ' (tone) ' + r.t); });
    B.list('fact', o.pfId).forEach(function (r, i) { sent['F' + (i + 1)] = r.t; old.push('F' + (i + 1) + ' (fact) ' + r.t); });
    var L = ['[고친 부분]'];
    pairs.slice(0, 25).forEach(function (p, i) {
      L.push((i + 1) + '. (' + ClaudeAI.channelLabel(p.ch) + ')', '처음: ' + (p.a.slice(0, 400) || '(없음 — 새로 쓴 문장)'), '고침: ' + (p.b.slice(0, 400) || '(지움)'));
    });
    if (o.asks && o.asks.length) L.push('', '[사용자가 AI 에게 고쳐 달라고 적은 말]', o.asks.map(function (x) { return '- ' + x.slice(0, 300); }).join('\n'));
    if (old.length) L.push('', '[이미 저장된 규칙]', old.join('\n'));
    if (o.guides.length) {
      L.push('', '[사용자가 쓴 지침]');
      o.guides.forEach(function (g, i) { L.push('<G' + (i + 1) + ' ' + g.label + '>', g.text.slice(0, 3000), '</G' + (i + 1) + '>'); });
    }
    var raw = await ClaudeAI.callClaude({ max_tokens: 1800, system: SYS, messages: [{ role: 'user', content: L.join('\n') }] });
    /* ☠️ 번호를 그대로 들고 있으면 안 된다. 규칙을 나누어 저장하는 사이 목록이 바뀌어
         엉뚱한 규칙이 지워진다. 보낸 순간의 규칙 글자로 바꿔 둔다. */
    return B.parse(raw, o.chId, o.guides).map(function (x) {
      x.drop = x.replaces.map(function (n) { return n.charAt(0) === (x.type === 'tone' ? 'T' : 'F') ? sent[n] : ''; }).filter(Boolean);
      return x;
    });
  }

  /* 고른 규칙 저장. 어긋나는 옛 규칙(replaces)은 지운다 */
  B.apply = function (items, pfId, op) {
    ['tone', 'fact'].forEach(function (type) {
      var add = items.filter(function (x) { return x.type === type; });
      if (!add.length) return;
      var arr = B.list(type, pfId).filter(function (r) {
        return !add.some(function (x) { return key(x.rule) === key(r.t) || (x.drop || []).some(function (d) { return key(d) === key(r.t); }); });
      });
      add.forEach(function (x) { arr.push({ t: x.rule, a: x.before, b: x.after, at: Date.now() }); });
      B.save(type, arr, pfId, 'learn', op);
    });
  };
  function addMemo(items) {
    var add = items.map(function (x) { return x.rule; }).filter(function (t) { return String(workPostMemo || '').indexOf(t) < 0; });
    if (!add.length) return;
    workPostMemo = [String(workPostMemo || '').trim()].concat(add).filter(Boolean).join('\n');
    try { if (typeof sessionAutoSave === 'function') sessionAutoSave(); } catch (e) {}
    try { ClaudeAI.persistPostsToFolder(); } catch (e) {}
  }

  /* 결과 화면을 닫은 뒤 부른다. o: {base, text, chId, asks, mix}
     한번에 쓰기는 {parts:[{base, text, chId, asks}], mix} — 고친 글을 모아 요청 한 번으로 확인한다 */
  B.offer = function (o) {
    if (B.off()) return false;
    var pairs = [], asks = [], ed = (o.parts || [o]).filter(function (p) {
      if (!SNS[p.chId]) return false;
      var d = B.diff(p.base, p.text);
      if (!d.length && !(p.asks && p.asks.length)) return false;
      d.forEach(function (x) { x.ch = p.chId; pairs.push(x); });
      asks = asks.concat(p.asks || []);
      return true;
    });
    if (!ed.length) return false;
    var nv = ed.filter(function (p) { return p.chId === 'naver'; })[0], mixed = !!o.mix;
    o = { mix: mixed, asks: asks, chId: nv ? 'naver' : ed[0].chId, base: (nv || ed[0]).base, text: (nv || ed[0]).text, pfId: curPf(), guides: [] };
    ed.forEach(function (p) { o.guides = o.guides.concat(ClaudeAI.writtenGuides(p.chId, o.pfId)); });
    o.at = where();
    /* 확인하는 몇 초 동안 화면을 막고 안내한다(2026-12-23 사용자 요청).
       뒤에서 돌리면 다른 창을 쓰는 도중에 「지침도 수정할까요?」가 떠서 무엇을 묻는지 알 수 없다. */
    if (navigator.onLine === false) { toast('글은 저장했습니다. 고친 내용은 확인하지 못했습니다', 'err'); return false; }
    showOverlay('고친 내용을 AI가 확인하고 있습니다');
    var stop = startBusyProgress(['다음 글에 반영할 내용을 찾는 중입니다...', '저장된 지침과 비교하는 중입니다...', '잠시만 기다려 주세요...'], { runSec: 12 });
    /* 글은 이미 저장됐다. 신호가 약한 현장에서 오래 붙잡지 않도록 WAIT_MS 가 지나면 건너뛴다 */
    var timer = 0;
    var late = new Promise(function (res, rej) {
      timer = setTimeout(function () { ClaudeAI.cancel(); rej(new Error('시간 초과')); }, B.WAIT_MS);
    });
    var done = function () { clearTimeout(timer); stop(); hideOverlay(); };
    Promise.race([analyze(o, pairs), late]).then(function (items) {
      done();
      if (o.mix) items = items.filter(function (x) { return x.type !== 'once'; });   // 어느 작업의 사실인지 알 수 없다
      /* 팀장이 관리하는 지침은 고칠 수 없다. 작업 내용은 다른 채널에도 쓰이므로 배우고, 말투는 이 채널에만 쓰여 배울 이유가 없다 */
      items = items.filter(function (x) {
        var open = x.conflicts.filter(function (c) { return !o.guides[c.gi].locked; }), hadLock = open.length < x.conflicts.length;
        x.conflicts = open;
        return !hadLock || x.type === 'fact';
      });
      var hit = items.filter(function (x) { return x.conflicts.length; });
      finish(o, items.filter(function (x) { return !x.conflicts.length; }));
      var asked = hit.length && askGuide(o, hit);
      if (!asked && items.length === hit.length) toast('글을 저장했습니다. 새로 반영할 내용은 없습니다');
    }).catch(function (e) {
      done();
      console.warn('[BlogLearn] 학습 건너뜀', e && e.message);
      toast('글은 저장했습니다. 고친 내용은 확인하지 못했습니다', 'err');
    });
    return true;
  };
  function where() {
    return [typeof currentFolderName !== 'undefined' && currentFolderName, typeof currentWorkId !== 'undefined' && currentWorkId].join('|');
  }
  /* 메모와 예시 글은 열린 작업에 붙는다 — 그 사이 작업이 바뀌었으면 넣지 않는다 */
  function finish(o, items, op) {
    var rules = items.filter(function (x) { return x.type !== 'once'; }), same = where() === o.at;
    if (same) addMemo(items.filter(function (x) { return x.type === 'once'; }));
    if (!rules.length) { if (items.length && same) toast('고친 내용을 이 작업의 추가 메모에 저장했습니다'); return; }
    B.apply(rules, o.pfId, op);
    if (rules.some(function (x) { return x.type === 'tone'; }) && curPf() === o.pfId) ClaudeAI.saveStyleSample(o.base, o.text);
    toast('고친 내용을 다음 글부터 반영합니다');
  }
  /* 「지침 유지」를 고른 줄 — 같은 줄로 다시 묻지 않는다. 그 줄을 고치면 글자가 달라져 다시 묻는다. */
  var KEEP_LS = 'ai_blog_guide_keep';
  B.kept = function (g, find) {
    try {
      return JSON.parse(localStorage.getItem(KEEP_LS) || '[]').some(function (x) {
        return x.k === g.ch + '|' + g.pf && (x.f.indexOf(find) >= 0 || find.indexOf(x.f) >= 0);
      });
    } catch (e) { return false; }
  };
  B.keep = function (g, find) {
    try {
      var a = JSON.parse(localStorage.getItem(KEEP_LS) || '[]');
      a.push({ k: g.ch + '|' + g.pf, f: find });
      localStorage.setItem(KEEP_LS, JSON.stringify(a.slice(-30)));
    } catch (e) {}
  };
  /* 직접 쓴 지침과 어긋날 때만 묻는다. 사용자에게 묻는 것은 이것 하나뿐이다. */
  function askGuide(o, items) {
    var by = {};
    items.forEach(function (x) {
      x.conflicts.forEach(function (c) {
        if (B.kept(o.guides[c.gi], c.find)) return;   // 유지하기로 한 줄
        var a = by[c.gi] = by[c.gi] || [];
        if (!a.some(function (e) { return e.find === c.find; })) a.push(c);
      });
    });
    var ids = Object.keys(by);
    if (!ids.length) return false;
    var ov = ClaudeAI._overlay('<div id="blBox"></div>', 870), box = ov.querySelector('#blBox');
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    box.innerHTML = '<div style="font-size:16px;font-weight:800;margin-bottom:6px;">지침도 수정할까요?</div>' +
      '<div style="font-size:12px;color:var(--mu);line-height:1.6;">글에서 고친 내용이 저장된 지침과 다릅니다.</div>' +
      ids.map(function (i) {
        return '<div style="font-size:12px;font-weight:800;margin:12px 0 4px;">' + esc(o.guides[i].label) + ' 지침</div>' +
          by[i].map(function (e) {
            return '<div style="font-size:12px;color:#b91c1c;text-decoration:line-through;background:#fef2f2;border-radius:6px;padding:6px 8px;">' + esc(e.find) + '</div>' +
              '<div style="font-size:12px;color:#166534;background:#f0fdf4;border-radius:6px;padding:6px 8px;margin:4px 0 8px;">' + (esc(e.replace) || '(이 내용을 지움)') + '</div>';
          }).join('');
      }).join('') +
      '<div style="display:flex;gap:8px;margin-top:14px;"><button class="btn b-blue" id="blGo" style="flex:2;justify-content:center;">지침 수정</button>' +
      '<button class="btn b-ghost" id="blKeep" style="flex:1;justify-content:center;">지침 유지</button></div>';
    box.querySelector('#blKeep').onclick = function () {
      close();
      ids.forEach(function (i) { by[i].forEach(function (e) { B.keep(o.guides[i], e.find); }); });
    };
    box.querySelector('#blGo').onclick = function () {
      var op = Date.now();
      close();
      ids.forEach(function (i) {
        var g = o.guides[i];
        ClaudeAI.updateGuide(g.ch, g.pf, B.patchGuide(g.text, by[i]), 'learn', op);
      });
      finish(o, items.filter(function (x) { return x.conflicts.some(function (c) { return by[c.gi]; }); }), op);
    };
    return true;
  }

  /* ── 글을 만들 때 붙이는 규칙 ───────────────────────── */
  B.blocks = function (chId) {
    if (B.off() || !SNS[chId]) return [];
    var line = function (r) { return '- ' + r.t + (r.a && r.b ? ' (예: ' + r.a + ' → ' + r.b + ')' : ''); };
    var out = [], tone = chId === 'naver' ? B.list('tone') : [], fact = B.list('fact');
    if (tone.length) out.push(['[내 말투 — 이 사용자가 글을 고쳐 가며 정한 규칙]',
      '[문체], [쓰지 않는 표현], 기본 지침, 말투 참고 글과 어긋나면 **아래를 따르세요.**',
      '개인정보 보호, 사진 배치 규칙, 없는 사실을 쓰지 않는 규칙은 그대로 지킵니다. 예문의 내용은 가져오지 않습니다.'].concat(tone.map(line)).join('\n'));
    if (fact.length) out.push(['[작업 내용 규칙 — 이 사용자가 틀린 내용을 고쳐 가며 정한 규칙]',
      '이 업체가 실제로 일하는 방식입니다. 관련된 내용을 쓸 때는 반드시 아래에 맞게 쓰고, 관련이 없으면 언급하지 않습니다.',
      '이번 [작업 정보]나 메모에 다르게 적혀 있으면 그쪽이 맞습니다.'].concat(fact.map(line)).join('\n'));
    return out;
  };
  /* 결과 화면 「확인할 표현」에서 뺄 것 — 사용자가 정한 말투를 틀렸다고 표시하지 않는다 */
  B.allows = function (w) {
    if (B.off()) return false;
    var t = B.list('tone').map(function (r) { return r.t + ' ' + (r.b || ''); }).join(' ');
    return w === '해요' ? /(해요|어요|아요|여요|워요|에요|예요)/.test(t) : t.indexOf(w) >= 0;
  };

  /* ── 학습한 내용 보기·고치기·지우기 (지침 편집 창에서 연다) ── */
  B.count = function (pfId) { return B.list('tone').length + B.list('fact', pfId).length; };
  B.openManager = function (pfId, z, onClose) {
    var ov = ClaudeAI._overlay('<div id="bmBox"></div>', z), box = ov.querySelector('#bmBox');
    pfId = pfId || curPf();
    var data = { tone: B.list('tone'), fact: B.list('fact', pfId) }, off = B.off(), name = '';
    try { name = (Profiles.get(pfId) || {}).name || ''; } catch (e) {}
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); if (onClose) onClose(); };
    function hasHist(ty) { return !!window.GuideHistory && GuideHistory.list(keyOf(ty, pfId)).length > 1; }
    function paint() {
      box.innerHTML = '<div style="font-size:16px;font-weight:800;margin-bottom:4px;">학습한 내용</div>' +
        '<div style="font-size:11px;color:var(--mu);line-height:1.6;margin-bottom:6px;">고친 글에서 배워 다음 글에 자동으로 반영하는 규칙입니다. 직접 쓴 지침과 다르면 직접 쓴 지침이 우선합니다.</div>' +
        '<label style="display:flex;gap:8px;align-items:center;font-size:13px;padding:6px 0;"><input type="checkbox" id="bmOn"' + (off ? '' : ' checked') + '>고친 내용 학습 사용</label>' +
        ['tone', 'fact'].map(function (ty) {
          return '<div style="font-size:13px;font-weight:800;margin:10px 0 4px;">' + TITLE[ty] + ' <span style="font-weight:400;font-size:11px;color:var(--mu);">' +
            (ty === 'tone' ? '모든 업종' : esc(name || '이 업종')) + ' · ' + data[ty].length + '/' + B.MAX + '</span>' +
            (hasHist(ty) ? ' <button class="btn b-ghost b-xs bmHist" data-t="' + ty + '" style="float:right;">수정 기록</button>' : '') + '<div style="clear:both;"></div></div>' +
            (data[ty].map(function (r, i) {
              return '<div style="display:flex;gap:6px;margin-bottom:6px;"><textarea class="cust-memo bmTx" data-t="' + ty + '" data-i="' + i + '" rows="2" maxlength="120" style="flex:1;min-width:0;font-size:12px;min-height:0;">' + esc(r.t) + '</textarea>' +
                '<button class="btn b-ghost b-xs bmDel" data-t="' + ty + '" data-i="' + i + '">삭제</button></div>';
            }).join('') || '<div style="font-size:12px;color:var(--mu);">저장된 규칙이 없습니다.</div>');
        }).join('') +
        '<div style="display:flex;gap:8px;margin-top:14px;"><button class="btn b-blue" id="bmSave" style="flex:2;justify-content:center;">저장</button>' +
        '<button class="btn b-ghost" id="bmNo" style="flex:1;justify-content:center;">취소</button></div>';
      box.querySelector('#bmOn').onchange = function () { off = !this.checked; };
      box.querySelectorAll('.bmTx').forEach(function (t) {
        t.oninput = function () {
          var r = data[t.getAttribute('data-t')][+t.getAttribute('data-i')];
          r.t = t.value; r.a = ''; r.b = '';      // 규칙을 고치면 옛 예문은 맞지 않는다
        };
      });
      box.querySelectorAll('.bmDel').forEach(function (b) {
        b.onclick = function () { data[b.getAttribute('data-t')].splice(+b.getAttribute('data-i'), 1); paint(); };
      });
      box.querySelectorAll('.bmHist').forEach(function (b) {
        var ty = b.getAttribute('data-t');
        b.onclick = function () {
          GuideHistory.open({
            key: keyOf(ty, pfId), z: z + 1, word: '규칙', fmt: rulesText, now: rulesText(JSON.stringify(B.list(ty, pfId))),
            title: TITLE[ty] + ' · ' + (ty === 'tone' ? '모든 업종' : name || '이 업종'),
            onRestore: function (t, v, next) {
              var arr = [];
              try { arr = JSON.parse(v || '[]'); } catch (e) {}
              B.save(ty, arr, pfId, 'restore');
              if (ty === 'tone' && next && next.at) B.dropSamplesSince(next.at);
              data[ty] = B.list(ty, pfId);
              paint();
              toast('규칙을 되돌렸습니다');
            }
          });
        };
      });
      box.querySelector('#bmNo').onclick = close;
      box.querySelector('#bmSave').onclick = function () {
        ['tone', 'fact'].forEach(function (ty) {
          B.save(ty, data[ty].filter(function (r) { r.t = r.t.trim(); return r.t; }), pfId);
        });
        try { if (off) localStorage.setItem(OFF_LS, '1'); else localStorage.removeItem(OFF_LS); } catch (e) {}
        close(); toast('저장했습니다');
      };
    }
    paint();
  };

  console.log('[BlogLearn] 로드됨');
})();
