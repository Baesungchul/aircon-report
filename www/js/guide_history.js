/* ═══════════════════════════════════════════════════════════════
   guide_history.js — AI 글쓰기 지침·학습한 규칙의 수정 기록과 되돌리기 (2026-12-23 사용자 요청)
   ----------------------------------------------------------------
   "지침을 수정했는데 이상해서 다시 이전으로 돌리고 싶을 수도 있잖아"

   지침이 바뀔 때마다(직접 수정·고친 글 반영·팀 지침 수신·되돌리기) 그 시점의 전문을 남긴다.
   되돌리기도 새 기록으로 남으므로, 잘못 되돌려도 다시 고를 수 있다.

   ⚠️ 이 폰에만 둔다(appdata_backup.js SKIP_KEYS). 서버 백업은 설정 전체가 문서 하나(1MB 상한)라,
      여기서 용량을 넘기면 업체정보까지 백업이 통째로 실패한다.
═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var H = window.GuideHistory = { MAX: 10, MAX_CHARS: 200000 };
  var LS = 'ai_guide_history';
  var WHY = { base: '수정 전', edit: '직접 수정', learn: '고친 글 반영', draft: '저장하지 않은 수정', team: '팀 지침 받음', restore: '되돌림' };

  function esc(s) { return String(s || '').replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function all() { try { var a = JSON.parse(localStorage.getItem(LS) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  /* k 의 기록, 오래된 것부터. v:null = 저장한 지침이 없던 때(기본 지침) */
  H.list = function (k) { return all().filter(function (x) { return x && x.k === k; }); };

  /* 지침이 before → after 로 바뀔 때 부른다. 실패해도 지침 저장을 막지 않는다. */
  /* op: 지침과 규칙이 한 번에 바뀌었을 때 둘을 묶는 번호 (blog_learn.js undoLearn) */
  H.note = function (k, before, after, why, op) {
    if (before === after) return;
    try {
      var a = all(), mine = a.filter(function (x) { return x.k === k; }), last = mine[mine.length - 1], now = Date.now();
      /* 첫 기록이거나, 복원처럼 여기를 거치지 않고 바뀐 값이면 바뀌기 전 것도 남긴다 */
      if (!last || last.v !== before) a.push({ k: k, v: before, at: last ? now - 1 : 0, w: 'base' });
      var e = { k: k, v: after, at: now, w: why || 'edit' };
      if (op) e.o = op;
      a.push(e);
      var n = a.filter(function (x) { return x.k === k; }).length;
      a = a.filter(function (x) { return x.k !== k || n-- <= H.MAX; });
      var size = a.reduce(function (s, x) { return s + (x.v || '').length; }, 0);
      while (a.length > 2 && size > H.MAX_CHARS) size -= (a.shift().v || '').length;
      localStorage.setItem(LS, JSON.stringify(a));
    } catch (e) { console.warn('[GuideHistory]', e && e.message); }
  };

  /* 앞 기록과 달라진 줄 */
  H.changes = function (prev, cur) {
    var ln = function (t) { return String(t || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); };
    var a = ln(prev), b = ln(cur);
    return { del: a.filter(function (x) { return b.indexOf(x) < 0; }), add: b.filter(function (x) { return a.indexOf(x) < 0; }) };
  };
  function when(t) {
    if (!t) return '처음';
    var d = new Date(t), p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* 학습한 규칙(blog_learn.js)도 이 화면을 쓴다: word '규칙', fmt(저장값) → 보여 줄 글자
     o: { key, title, def(기본 지침 글자), now(지금 지침), z, onRestore(text, 저장값, 다음 기록, 그 뒤 기록들) } */
  H.open = function (o) {
    var ov = ClaudeAI._overlay('<div id="ghBox"></div>', o.z), box = ov.querySelector('#ghBox');
    var rows = H.list(o.key), show = -1;
    var W = o.word || '지침';
    var text = function (r) { return o.fmt ? o.fmt(r.v) : r.v === null ? (o.def || '') : r.v; };
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    var clip = function (s) { return s.length > 60 ? s.slice(0, 60) + '…' : s; };
    function paint() {
      box.innerHTML = '<div style="font-size:16px;font-weight:800;margin-bottom:4px;">' + W + ' 수정 기록</div>' +
        '<div style="font-size:11px;color:var(--mu);line-height:1.6;margin-bottom:8px;">' + esc(o.title) + ' · 최근 기록 ' + H.MAX + '개까지 이 폰에 보관합니다. 항목을 누르면 그때의 ' + W + '을 볼 수 있습니다.</div>' +
        rows.map(function (r, i) {
          var c = i ? H.changes(text(rows[i - 1]), text(r)) : { del: [], add: [] }, cur = i === rows.length - 1 && text(r) === o.now;
          var ln = c.del.map(function (x) { return '<div style="color:#b91c1c;text-decoration:line-through;">' + esc(clip(x)) + '</div>'; })
            .concat(c.add.map(function (x) { return '<div style="color:#15803d;">' + esc(clip(x)) + '</div>'; }));
          return '<div style="border-top:1px solid rgba(128,128,128,.18);padding:10px 0;">' +
            '<div class="ghRow" data-i="' + i + '" style="cursor:pointer;"><div style="font-size:13px;font-weight:700;">' + when(r.at) +
              ' <span style="font-weight:400;font-size:11px;color:var(--mu);">' + (WHY[r.w] || '') + (r.v === null && !o.fmt ? ' · 기본 지침' : '') + '</span>' +
              (cur ? ' <span style="font-size:11px;color:var(--ac);">현재 ' + W + '</span>' : '') + '</div>' +
            '<div style="font-size:11px;line-height:1.6;">' + ln.slice(0, 4).join('') +
              (ln.length > 4 ? '<div style="color:var(--mu);">외 ' + (ln.length - 4) + '줄</div>' : '') + '</div></div>' +
            (show === i ? '<div style="white-space:pre-wrap;word-break:break-word;font-size:12px;line-height:1.6;background:var(--sf2);border-radius:8px;padding:10px;margin-top:8px;max-height:40vh;overflow:auto;">' +
              (esc(text(r)) || '(비어 있음)') + '</div>' +
              (cur ? '' : '<button class="btn b-blue ghGo" data-i="' + i + '" style="width:100%;justify-content:center;margin-top:8px;">이 ' + W + '으로 되돌리기</button>') : '') +
          '</div>';
        }).reverse().join('') +
        '<button class="btn b-ghost" id="ghClose" style="width:100%;justify-content:center;margin-top:10px;">닫기</button>';
      box.querySelector('#ghClose').onclick = close;
      box.querySelectorAll('.ghRow').forEach(function (e) {
        e.onclick = function () { var i = +e.getAttribute('data-i'); show = show === i ? -1 : i; paint(); };
      });
      var go = box.querySelector('.ghGo');
      if (go) go.onclick = function () {
        var gi = +go.getAttribute('data-i'), r = rows[gi];
        close();
        o.onRestore(text(r), r.v, rows[gi + 1], rows.slice(gi + 1));   // 기록이 남아 다시 되돌릴 수 있으므로 확인 창을 띄우지 않는다
      };
    }
    paint();
  };
  console.log('[GuideHistory] 로드됨');
})();
