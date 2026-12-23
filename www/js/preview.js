/* ═══════════════════════════════════════════════════════════════
   preview.js — 글 안의 사진 마커를 실제 사진으로 바꿔 보여준다 (2026-09-07)
   ----------------------------------------------------------------
   왜 필요한가 (사용자 요청):
     "찍고쓰다는 블로그 글을 작성하면 글 사이사이에 사진이 들어가는데
      현장매니저는 사진이 안 들어가고 마커만 들어간다"

     맞는 지적이었다. 지금까지 마커가 사진으로 바뀌는 곳은 **PC 링크(site/post.html)
     하나뿐**이었다. 앱 안 결과 화면은 그냥 textarea 라 (사진: 작업 전 2) 가 글자로 보였다.
     찍고쓰다는 2026-09-05 에 같은 요청을 받아 preview.js 를 만들었고, 이 파일은 그
     짝이다.

   ☠️ 그렇다고 **글에서 마커를 빼면 안 된다.**
      모바일 블로그에 붙여넣은 뒤 손으로 사진을 끼울 때, 마커가 '여기에 어느 사진'
      인지 알려주는 유일한 표시다(사용자 결정 2026-09-01, ai.js 주석 참고).
      → 여기서는 **화면만** 바꾼다. 복사되는 글은 마커를 그대로 유지한다.

   ⚠️ 마커 해석 규칙은 site/post.html 의 render() 와 **글자 그대로 같아야 한다.**
      한쪽만 고치면 앱에서 본 자리와 PC 링크의 자리가 달라져, 사장님이 화면에서
      확인한 배치와 실제 결과물이 어긋난다. post.html 은 배포된 별도 페이지라
      이 파일을 못 읽는다 — 고칠 때는 **두 곳 다** 고칠 것.

   사진 출처·순서는 sns_share.js 의 collect() 와 같다(호수 순 → 전 → 후 → 특이).
   공유·PC 링크가 쓰는 것과 같은 축이라야 화면과 결과가 맞는다.
═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var P = window.Preview = {};

  /* ⚠️ site/post.html 의 MARK 와 같은 식 */
  var MARK_SRC = '[\\(（]\\s*(?:사진|이미지)\\s*[:：\\-]?\\s*([^)）]*)[\\)）]' +
                 '|\\[\\s*(?:PHOTO_|사진\\s*)(\\d+)\\s*\\]';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 글에 사진 마커가 하나라도 있나 — 버튼을 띄울지 정할 때 쓴다 */
  P.hasMarker = function (text) {
    return new RegExp(MARK_SRC, 'i').test(String(text || ''));
  };

  /* ── 현재 작업의 사진을 '보이는 순서대로' ──
     ☠️ sns_share.js 의 collect() 와 같은 순서·같은 kind 여야 한다.
        여기서만 순서를 바꾸면 화면에서 본 배치와 PC 링크 결과가 어긋난다. */
  function collect() {
    /* ★ 2026-12-23 여러 작업을 합친 글이면 그 글이 고른 사진만 쓴다 (multi_post.js) */
    var mix = window.MultiPost && MultiPost.active();
    if (mix) return mix;
    var out = [];
    if (typeof units === 'undefined' || !Array.isArray(units)) return out;
    units.forEach(function (u) {
      if (!u) return;
      (u.before || []).forEach(function (p) { out.push({ p: p, kind: 'before' }); });
      (u.after  || []).forEach(function (p) { out.push({ p: p, kind: 'after' }); });
      (u.specials || []).forEach(function (sp) {
        ((sp && sp.photos) || []).forEach(function (p) { out.push({ p: p, kind: 'special' }); });
      });
    });
    return out;
  }

  /* 만들어 둔 blob URL — 화면을 닫을 때 반드시 놓아 준다.
     ⚠️ 안 놓으면 글을 여러 번 열 때마다 사진 몇 MB 씩 메모리에 쌓인다. */
  var _made = [];
  P.release = function () {
    _made.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} });
    _made = [];
  };

  function toUrl(p) {
    /* Gallery.resolvePhoto 가 dataUrl / blob 중 하나를 준다(폴더 핸들·지연 로딩까지 처리) */
    var r = null;
    try {
      if (window.Gallery && Gallery.resolvePhoto) r = Gallery.resolvePhoto(p);
    } catch (e) {}
    var pr = (r && r.then) ? r : Promise.resolve(r);
    return pr.then(function (x) {
      if (!x) return '';
      if (x.dataUrl) return x.dataUrl;
      if (x.blob) { var u = URL.createObjectURL(x.blob); _made.push(u); return u; }
      return '';
    }).catch(function () { return ''; });
  }

  /* 사진 종류 이름 — 참고 화면에서 **마커에 안 걸린 사진**을 설명할 때만 쓴다.
     ☠️ 2026-09-08 (사용자 신고) 여기서 만든 이름을 캡션으로 쓰면 안 된다.
        AI 가 (사진: 작업 전) 처럼 줄여 쓰면 화면과 붙여넣은 글의 글자가 달라진다.
        캡션은 build() 가 **글에서 실제로 만난 마커 원문**을 쓴다.
        (마커 자체는 ai.js normalizeMarkers 가 (사진: 🔴 작업 전 1) 형태로 바로잡는다)
     ☠️ 번호는 종류별 통산이고 collect() 순서를 따른다 — 바꾸면 설명이 거짓말이 된다. */
  var KIND_LB = { before: '🔴 작업 전', after: '🟢 작업 후', special: '⚠️ 특이사항' };
  function captionsOf(kinds) {
    var ord = {}, out = [];
    (kinds || []).forEach(function (k) {
      k = k || 'etc';
      ord[k] = (ord[k] || 0) + 1;
      out.push((KIND_LB[k] || '사진') + ' ' + ord[k]);
    });
    return out;
  }

  /* ═══ 아래 build() 는 site/post.html 의 render() 를 그대로 옮긴 것이다.
         ☠️ 고칠 일이 생기면 두 곳을 같이 고칠 것 (위 머리말 참고).
         ⚠️ 딱 하나 다른 점: opts.captions 를 주면 사진 밑에 마커 이름을 적는다.
            참고 화면 전용이라 post.html 에는 없어도 된다(PC 는 [교체] 로 자리가 이미 맞다). ═══ */
  function build(text, photos, kinds, opts) {
    kinds = kinds || [];
    opts = opts || {};
    var caps = opts.captions ? captionsOf(kinds) : null;
    var capByUrl = {};
    if (caps) photos.forEach(function (u, i) { if (u && capByUrl[u] == null) capByUrl[u] = caps[i]; });
    var used = photos.map(function () { return false; });

    function poolOf(k) {
      var a = [];
      photos.forEach(function (u, i) { if (kinds[i] === k) a.push(i); });
      return a;
    }
    var POOL = { before: poolOf('before'), after: poolOf('after'), special: poolOf('special') };

    function markUse(i) { used[i] = true; return photos[i] ? [photos[i]] : []; }   // 빈 칸 = 못 찾은 사진(번호만 지킨다)
    function takeKindNth(k, nth) {
      var arr = POOL[k] || [];
      if (nth > 0) {
        var i = arr[nth - 1];
        if (i != null && !used[i]) return markUse(i);
      }
      for (var j = 0; j < arr.length; j++) { if (!used[arr[j]]) return markUse(arr[j]); }
      return [];   // 그 종류가 동났으면 비워 둔다 — 다른 종류를 억지로 끼우지 않는다
    }
    function takeOne(i) { return (photos[i] && !used[i]) ? markUse(i) : []; }
    function takeAny() {
      for (var i = 0; i < photos.length; i++) { if (!used[i]) return markUse(i); }
      return [];
    }
    function resolve(label) {
      label = String(label || '');
      var m = label.match(/(\d+)/);
      var nth = m ? parseInt(m[1], 10) : 0;
      if (/후/.test(label)) return takeKindNth('after', nth);
      if (/전/.test(label)) return takeKindNth('before', nth);
      if (/특이|추가|기타/.test(label)) return takeKindNth('special', nth);
      if (nth > 0) return takeOne(nth - 1);
      return takeAny();
    }
    function para(t) {
      t = t.trim();
      if (!t) return '';
      /* ☠️ 2026-09-08 마크다운 구분선(---, ***, ___)은 버린다.
           AI 가 문단 사이에 넣는데, 예전엔 그대로 <p>---</p> 가 되어 블로그 본문에
           "---" 라는 글자로 발행됐다(사용자 실제 피해). 네이버 에디터는 이걸 선으로
           바꿔 주지 않는다.
         ⚠️ www/js/preview.js 와 site/post.html 두 곳에 같은 코드가 있다 — 같이 고칠 것. */
      if (/^([-*_])\1{2,}$/.test(t.replace(/\s/g, ''))) return '';
      return '<p>' + esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>') + '</p>';
    }

    var MARK = new RegExp(MARK_SRC, 'gi');
    var blocks = [];
    function pushPara(t) { var h = para(t); if (h) blocks.push({ t: 'p', html: h }); }
    /* ☠️ 2026-09-08 — 사진 밑에 적을 글자는 '글에 실제로 박힌 마커 그대로' 여야 한다.
         계산해서 만든 이름을 적었더니, AI 가 (사진: 작업 전) 처럼 줄여 쓴 글에서는
         화면과 붙여넣은 글의 글자가 서로 달랐다(사용자 신고).
         → 마커를 만난 자리에서 그 마커 원문을 사진에 붙여 둔다. */
    function pushImgs(list, markTx) {
      list.forEach(function (u) { blocks.push({ t: 'img', url: u, mark: markTx || '' }); });
    }

    var lines = String(text || '').replace(/\r/g, '').split('\n');
    lines.forEach(function (ln) {
      var t = ln.replace(/^#{1,6}\s+/, '').replace(/^\s*[-*+]\s+/, '• ').replace(/^\s{0,3}>\s?/, '');
      MARK.lastIndex = 0;
      var last = 0, m, hit = false;
      while ((m = MARK.exec(t)) !== null) {
        hit = true;
        pushPara(t.slice(last, m.index));
        pushImgs(m[2] != null ? takeOne(parseInt(m[2], 10) - 1) : resolve(m[1] || ''), m[0]);
        last = m.index + m[0].length;
      }
      if (hit) { pushPara(t.slice(last)); return; }
      pushPara(t);
    });

    /* 남은 사진을 문단 사이에 고르게 흩는다 — 제목(첫 문단) 앞에는 넣지 않는다 */
    var left = [];
    photos.forEach(function (u, i) { if (!used[i] && u) left.push(u); });
    if (left.length) {
      var pPos = [], firstImg = -1;
      blocks.forEach(function (b, i) {
        if (b.t === 'p') pPos.push(i);
        else if (firstImg < 0) firstImg = i;
      });
      var slots = pPos.slice(1);
      if (firstImg >= 0) {
        var after = slots.filter(function (i) { return i > firstImg; });
        if (after.length) slots = after;
      }
      if (!slots.length) {
        left.forEach(function (u) { blocks.push({ t: 'img', url: u }); });
      } else {
        var bySlot = {};
        var step = slots.length / left.length;
        left.forEach(function (u, i) {
          var s = slots[Math.min(slots.length - 1, Math.floor(i * step))];
          (bySlot[s] = bySlot[s] || []).push(u);
        });
        var out = [];
        blocks.forEach(function (b, i) {
          (bySlot[i] || []).forEach(function (u) { out.push({ t: 'img', url: u }); });
          out.push(b);
        });
        blocks = out;
      }
    }

    /* 같은 마커가 두 번 이상이면 몇 번째인지 덧붙인다 — 글자가 같으면 짝을 못 맞춘다 */
    var markCnt = {};
    blocks.forEach(function (b) {
      if (b.t !== 'img' || !b.mark) return;
      var key = String(b.mark).replace(/\s+/g, ' ').trim();
      markCnt[key] = (markCnt[key] || 0) + 1;
    });
    var markSeen = {};
    var html = blocks.map(function (b) {
      if (b.t !== 'img') return b.html;
      var img = '<img src="' + esc(b.url) + '" alt="" loading="lazy">';
      if (!caps) return img;
      var cap = '';
      var sub = '';
      if (b.mark) {
        cap = String(b.mark).replace(/\s+/g, ' ').trim();
        if (markCnt[cap] > 1) { markSeen[cap] = (markSeen[cap] || 0) + 1; sub = markSeen[cap] + '번째'; }
      } else {
        /* 어느 마커에도 안 걸린 사진 — 글에는 찾을 표시가 없고 문단 사이에 그냥 들어간다.
           있지도 않은 표시를 적어 주면 사장님이 글에서 그걸 찾다 시간을 버린다. */
        cap = '글에 표시 없음';
        sub = capByUrl[b.url] || '';
      }
      return '<figure class="pv-fig">' + img +
             '<figcaption><span class="pv-mk">' + esc(cap) + '</span>' +
             (sub ? '<span class="pv-no">' + esc(sub) + '</span>' : '') +
             '</figcaption></figure>';
    }).join('');
    return html || '<div class="pv-empty">아직 글이 없습니다.</div>';
  }

  /* 글 → 사진이 박힌 HTML.
     ⚠️ 이 화면은 **결과 미리보기**다. 복사되는 글은 여전히 마커 그대로다. */
  P.render = function (text, opts) {
    var list = collect();
    if (!list.length) {
      return Promise.resolve(
        '<div class="pv-empty">이 작업에 담긴 사진이 없어 글만 보여줍니다.</div>' +
        build(text, [], [], opts)
      );
    }
    return Promise.all(list.map(function (x) { return toUrl(x.p); })).then(function (urls) {
      var photos = [], kinds = [];
      /* 여러 작업 글은 못 읽은 사진도 빈 칸으로 남긴다 — 빼면 뒤 사진이 다른 작업 자리로 밀린다 */
      var keep = !!(window.MultiPost && MultiPost.active());
      urls.forEach(function (u, i) { if (u || keep) { photos.push(u); kinds.push(list[i].kind); } });
      return build(text, photos, kinds, opts);
    });
  };
  /* SNS 글 결과 화면의 작업 사진 한 줄 (2026-12-24). 사진 원본을 그대로 그리므로 앞의 10장만 보여 준다 */
  P.strip = function () {
    var list = collect().filter(function (x) { return x.p; }), show = list.slice(0, 10);
    return Promise.all(show.map(function (x) { return toUrl(x.p); })).then(function (urls) {
      return '<div style="font-size:11px;color:var(--mu);margin-bottom:4px;">작업 사진 ' + list.length + '장 — 글과 사진은 따로 올라갑니다</div>' +
        '<div style="display:flex;gap:6px;overflow-x:auto;height:64px;">' + urls.map(function (u) {
          return u ? '<img src="' + u + '" alt="" style="flex:none;width:64px;height:64px;object-fit:cover;border-radius:8px;">' : '';
        }).join('') + (list.length > 10 ? '<div style="flex:none;align-self:center;font-size:12px;color:var(--mu);padding:0 8px;">외 ' + (list.length - 10) + '장</div>' : '') + '</div>';
    });
  };
  /* 참고 화면용 — 사진 밑에 글에 적힌 마커 원문((사진: 🔴 작업 전 1) …)을 그대로 적어 준다 */
  P.renderRef = function (text) { return P.render(text, { captions: true }); };

  console.log('[Preview] 로드됨');
})();
