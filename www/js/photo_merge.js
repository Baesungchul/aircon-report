/* ═══════════════════════════════════════════════════════════
   photo_merge.js — 사진 여러 장을 정사각형 한 장으로 합치기 (2026-12-17 사용자 요청)
   ----------------------------------------------------------------
   · 동호수마다 [갤러리 저장] 옆 [사진 합치기] → 그 동호수만 고르기 모드
     (가정용·공용 모두 동호수 단위). 그 동호수의 사진(전·후·특이사항)을 누르면
     뷰어 대신 선택되고, 고른 순서 번호가 사진 위에 뜬다. 다시 누르면 해제.
     접혀 있으면 펼친 뒤 시작한다. 다른 동호수 사진은 고르는 동안 눌러도 반응하지 않는다.
   · [합치기] → 고른 순서대로 1080×1080 정사각형 한 장에 바둑판 배치
     (모서리 둥근 사진 + 간격). 당근·블로그에 그대로 올릴 수 있는 크기.
     예: 4장 = 2×2, 2장 = 좌우, 3장 = 위 2장·아래 1장
   · 결과는 팝업으로 보여 주고 [갤러리에 저장] → 사진/작업보고서 앨범.
   ⚠️ 작업 데이터(사진 목록·폴더)는 건드리지 않는다. 고른 사진을 읽기만 한다.
   ⚠️ 선택은 (동호수 id, 종류, 특이사항 id, 순번)으로 기억한다 — 화면이 다시 그려져도
      MutationObserver 가 번호 표시를 다시 붙인다. 고르기 중에는 순서 변경·삭제 버튼을 숨긴다(CSS).
═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var OUT = 1080;          // 결과 한 변(px)
  var PAD = 0.012;         // 바깥 여백 (한 변 대비)
  var GAP = 0.016;         // 사진 사이 간격
  var RAD = 0.035;         // 모서리 둥글기 (칸 짧은 변 대비)
  var BG = '#ffffff';

  var sel = [];            // [{key, uid, kind, sid, idx}]
  var bar = null, mo = null;
  var curUid = null;       // 고르는 중인 동호수 id

  function toast(m, t) { if (typeof showToast === 'function') showToast(m, t || ''); }

  /* ── DOM 썸네일 → 선택 정보 ── */
  function refOf(wrap) {
    var card = wrap.closest('.u-card');
    var uid = card && card.id ? +card.id.replace('card-', '') : NaN;
    if (!uid && uid !== 0) return null;
    var sp = wrap.closest('.sp-item');
    var kind, sid = '', list;
    if (sp) { kind = 'special'; sid = sp.getAttribute('data-sid') || ''; list = wrap.closest('.sp-photos'); }
    else if (wrap.closest('.pane-b')) { kind = 'before'; list = wrap.closest('.thumbs'); }
    else if (wrap.closest('.pane-a')) { kind = 'after'; list = wrap.closest('.thumbs'); }
    else return null;
    var idx = Array.prototype.indexOf.call(list.querySelectorAll(':scope > .th-wrap'), wrap);
    if (idx < 0) return null;
    return { key: uid + '|' + kind + '|' + sid + '|' + idx, uid: uid, kind: kind, sid: sid, idx: idx };
  }
  function photoOf(r) {
    var u = (typeof findU === 'function') ? findU(r.uid) : null;
    if (!u) return null;
    if (r.kind === 'special') {
      var s = (u.specials || []).filter(function (x) { return String(x.id) === String(r.sid); })[0];
      return s && s.photos ? s.photos[r.idx] : null;
    }
    return (u[r.kind] || [])[r.idx] || null;
  }

  /* ── 번호 표시 ── */
  function paint() {
    document.querySelectorAll('.th-wrap.pm-sel').forEach(function (w) { w.classList.remove('pm-sel'); });
    document.querySelectorAll('.pm-no').forEach(function (n) { n.remove(); });
    document.querySelectorAll('.u-card.pm-card').forEach(function (c) { c.classList.remove('pm-card'); });
    var cc = cardEl();
    if (cc) { cc.classList.add('pm-card'); ensureBar(cc); }
    if (!sel.length) { updateBar(); return; }
    var map = {};
    sel.forEach(function (r, i) { map[r.key] = i + 1; });
    (cc ? cc.querySelectorAll('.th-wrap') : []).forEach(function (w) {
      var r = refOf(w);
      if (r && map[r.key]) {
        w.classList.add('pm-sel');
        var n = document.createElement('span');
        n.className = 'pm-no'; n.textContent = map[r.key];
        w.appendChild(n);
      }
    });
    updateBar();
  }
  /* 안내·버튼 줄 — 팝업이 아니라 그 동호수 카드 안(버튼 줄 바로 아래)에 둔다.
     renderAll 로 카드가 다시 그려지면 paint() 가 다시 붙인다. */
  function ensureBar(cc) {
    var b = cc.querySelector(':scope > .pm-bar');
    if (!b) {
      b = document.createElement('div');
      b.className = 'pm-bar';
      b.innerHTML =
        '<div class="pm-bar-tx"><span id="pmCount"></span>' +
          '<div class="pm-bar-sub">아래 사진을 합칠 순서대로 눌러 주세요. 다시 누르면 선택이 해제됩니다.</div></div>' +
        '<div class="pm-bar-btns">' +
          '<button class="btn b-ghost" id="pmCancel" type="button">취소</button>' +
          '<button class="btn b-blue" id="pmGo" type="button">합치기</button>' +
        '</div>';
      var top = cc.querySelector(':scope > .u-top');
      if (top && top.nextSibling) cc.insertBefore(b, top.nextSibling); else cc.appendChild(b);
      b.querySelector('#pmCancel').onclick = function (e) { e.stopPropagation(); stop(); };
      b.querySelector('#pmGo').onclick = function (e) { e.stopPropagation(); merge(); };
    }
    bar = b;
  }
  function updateBar() {
    if (!bar) return;
    bar.querySelector('#pmCount').textContent = '사진 합치기 · ' + (sel.length ? (sel.length + '장 선택') : '선택한 사진 없음');
    var go = bar.querySelector('#pmGo');
    go.disabled = sel.length < 2;
    go.textContent = sel.length >= 2 ? (sel.length + '장 합치기') : '합치기';
  }

  /* ── 고르기 모드 ── */
  function cardEl() { return document.getElementById('card-' + curUid); }
  function start(uid) {
    if (isOn()) stop();
    var u = (typeof findU === 'function') ? findU(uid) : null;
    if (!u) return;
    var n = (u.before || []).length + (u.after || []).length;
    (u.specials || []).forEach(function (s0) { n += ((s0 && s0.photos) || []).length; });
    if (n < 2) { toast('이 동호수에 사진이 2장 이상 있어야 합칠 수 있습니다', 'err'); return; }
    /* 접혀 있으면 펼친다 — 썸네일이 그려져야 고를 수 있다 */
    if (!u.open && typeof renderAll === 'function') { u.open = true; renderAll(); }
    curUid = uid;
    sel = [];
    document.body.classList.add('pm-on');
    var ul = document.getElementById('uList');
    if (ul && window.MutationObserver) {
      var t = null;
      mo = new MutationObserver(function (muts) {
        /* 내가 붙인 번호 표시로 생긴 변화는 무시 */
        var mine = muts.every(function (m) {
          var ours = function (n) { return n.classList && (n.classList.contains('pm-no') || n.classList.contains('pm-bar')); };
          if (m.target && m.target.closest && m.target.closest('.pm-bar')) return true;
          return Array.prototype.every.call(m.addedNodes, ours) && Array.prototype.every.call(m.removedNodes, ours);
        });
        if (mine) return;
        clearTimeout(t); t = setTimeout(paint, 30);
      });
      mo.observe(ul, { childList: true, subtree: true });
    }
    paint();
    var c = cardEl();
    if (c && c.scrollIntoView) { try { c.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) {} }
  }
  function stop() {
    curUid = null;
    document.querySelectorAll('.u-card.pm-card').forEach(function (c) { c.classList.remove('pm-card'); });
    if (mo) { mo.disconnect(); mo = null; }
    sel = [];
    document.body.classList.remove('pm-on');
    document.querySelectorAll('.th-wrap.pm-sel').forEach(function (w) { w.classList.remove('pm-sel'); });
    document.querySelectorAll('.pm-no').forEach(function (n) { n.remove(); });
    document.querySelectorAll('.pm-bar').forEach(function (b) { if (b.parentNode) b.parentNode.removeChild(b); });
    bar = null;
  }
  function isOn() { return document.body.classList.contains('pm-on'); }

  /* 고르기 중 사진을 누르면 뷰어 대신 선택 (뷰어 핸들러보다 먼저 — 캡처 단계) */
  document.addEventListener('click', function (e) {
    if (!isOn()) return;
    var w = e.target && e.target.closest && e.target.closest('#uList .th-wrap');
    if (!w) return;
    e.preventDefault(); e.stopPropagation();
    var r = refOf(w);
    if (!r || r.uid !== curUid) return;   // 다른 동호수 사진은 반응하지 않는다
    var at = -1;
    sel.forEach(function (x, i) { if (x.key === r.key) at = i; });
    if (at >= 0) sel.splice(at, 1); else sel.push(r);
    paint();
  }, true);

  /* 다른 탭으로 가거나 새작업·저장을 누르면 고르기를 끝낸다 (선택 번호가 다른 화면에 남지 않게) */
  document.addEventListener('click', function (e) {
    if (!isOn()) return;
    var t = e.target && e.target.closest && e.target.closest('#tabbar .tab-item, #btnNew, #btnSave');
    if (t) stop();
  }, true);

  /* ── 이미지 읽기 ── */
  async function loadFull(p) {
    var src = '';
    try {
      if (window.Gallery && Gallery.resolvePhoto) {
        var r = await Gallery.resolvePhoto(p);
        if (r && r.blob) src = URL.createObjectURL(r.blob);
        else if (r && r.dataUrl) src = r.dataUrl;
      }
    } catch (e) {}
    if (!src && typeof photoUrlFull === 'function') src = photoUrlFull(p);
    if (!src) throw new Error('사진을 불러오지 못했습니다');
    return await new Promise(function (res, rej) {
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { rej(new Error('사진을 불러오지 못했습니다')); };
      im.src = src;
    });
  }

  /* ── 배치: 열 = ceil(√n), 행 = ceil(n/열). 마지막 줄이 모자라면 그 줄 칸을 넓힌다 ── */
  function cells(n, W, H) {
    var pad = Math.round(W * PAD), gap = Math.round(W * GAP);
    var cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
    var ch = (H - pad * 2 - gap * (rows - 1)) / rows;
    var out = [], k = 0;
    for (var r = 0; r < rows; r++) {
      var inRow = Math.min(cols, n - k);
      var cw = (W - pad * 2 - gap * (inRow - 1)) / inRow;
      for (var c = 0; c < inRow; c++, k++) {
        out.push({ x: pad + c * (cw + gap), y: pad + r * (ch + gap), w: cw, h: ch });
      }
    }
    return out;
  }
  function roundPath(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y); c.arcTo(x + w, y, x + w, y + r, r);
    c.lineTo(x + w, y + h - r); c.arcTo(x + w, y + h, x + w - r, y + h, r);
    c.lineTo(x + r, y + h); c.arcTo(x, y + h, x, y + h - r, r);
    c.lineTo(x, y + r); c.arcTo(x, y, x + r, y, r);
    c.closePath();
  }
  function compose(ims) {
    var W = OUT, H = OUT;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.fillStyle = BG; c.fillRect(0, 0, W, H);
    cells(ims.length, W, H).forEach(function (b, i) {
      var im = ims[i];
      /* 칸을 꽉 채우도록 가운데를 잘라 쓴다 (cover) */
      var s = Math.max(b.w / im.naturalWidth, b.h / im.naturalHeight);
      var sw = b.w / s, sh = b.h / s;
      var sx = (im.naturalWidth - sw) / 2, sy = (im.naturalHeight - sh) / 2;
      c.save();
      roundPath(c, b.x, b.y, b.w, b.h, Math.min(b.w, b.h) * RAD);
      c.clip();
      c.drawImage(im, sx, sy, sw, sh, b.x, b.y, b.w, b.h);
      c.restore();
    });
    return cv.toDataURL('image/jpeg', 0.92);
  }

  function fileName(n) {
    var d = new Date();
    function p2(x) { return (x < 10 ? '0' : '') + x; }
    return 'merge_' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '_' +
      p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds()) + '_' + n + '.jpg';
  }
  async function save(dataUrl, name) {
    if (window.Gallery && Gallery.available && Gallery.available()) {
      await Gallery.saveImageToGallery(dataUrl, name);
      toast('갤러리에 저장했습니다', 'ok');
      return;
    }
    var a = document.createElement('a');
    a.href = dataUrl; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  }

  /* 결과 팝업 — ov-lock + z≥1000 + id 에 Close: 하드웨어 뒤로가기(state.js closeTopPopup)로 닫힌다 */
  function showPopup(dataUrl, name) {
    var ov = document.createElement('div');
    ov.className = 'ov-lock';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.9);z-index:1500;display:flex;' +
      'flex-direction:column;align-items:center;justify-content:center;padding:16px;overscroll-behavior:contain;';
    ov.innerHTML =
      '<img alt="" style="max-width:100%;max-height:calc(100% - 90px);object-fit:contain;">' +
      '<div style="font-size:11px;color:#cbd5e1;margin-top:8px;">1080×1080 · 당근·블로그용 정사각형</div>' +
      '<div style="display:flex;gap:8px;margin-top:10px;width:100%;max-width:460px;">' +
        '<button class="btn b-blue" id="pmSave" style="flex:2;justify-content:center;">갤러리에 저장</button>' +
        '<button class="btn b-ghost" id="pmClose" style="flex:1;justify-content:center;">닫기</button>' +
      '</div>';
    ov.querySelector('img').src = dataUrl;
    document.body.appendChild(ov);
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#pmClose').onclick = close;
    ov.querySelector('#pmSave').onclick = async function () {
      var b = this;
      if (b.disabled) return;
      b.disabled = true;
      try { await save(dataUrl, name); }
      catch (e) { toast('저장 실패: ' + (e && e.message), 'err'); }
      b.disabled = false;
    };
  }

  async function merge() {
    var photos = sel.map(photoOf).filter(Boolean);
    if (photos.length < 2) { toast('사진을 2장 이상 선택해 주세요', 'err'); return; }
    if (typeof showOverlay === 'function') showOverlay('사진 합치는 중...');
    try {
      var ims = [];
      for (var i = 0; i < photos.length; i++) ims.push(await loadFull(photos[i]));
      var out = compose(ims);
      ims.forEach(function (im) { if (im.src.indexOf('blob:') === 0) { try { URL.revokeObjectURL(im.src); } catch (e) {} } });
      if (typeof hideOverlay === 'function') hideOverlay();
      var n = photos.length;
      stop();
      showPopup(out, fileName(n));
    } catch (e) {
      if (typeof hideOverlay === 'function') hideOverlay();
      toast('사진 합치기 실패: ' + (e && e.message), 'err');
    }
  }

  window.PhotoMerge = { start: start, stop: stop, isOn: isOn, _compose: compose, _cells: cells };

  /* 동호수 [사진 합치기] — 헤더 접기/펼치기보다 먼저 잡는다(캡처 단계) */
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('.u-pm-btn');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    var uid = +b.dataset.uid;
    if (isOn() && curUid === uid) stop(); else start(uid);
  }, true);
})();
