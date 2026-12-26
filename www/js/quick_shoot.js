/* ═══════════════════════════════════════════════════════════
   사진부터 찍기 (2026-12-24 사용자 결정)
   ----------------------------------------------------------------
   「사진 찍기」 하나로 카메라까지 간다. 입력할 것은 없고, 이름은 나중에 고친다.
     오늘 작업이 있으면  → 어느 작업인지 고른다
     없으면             → 「12월 24일 작업」 으로 새로 만들고 바로 카메라
   ☠️ 사진이 다른 작업에 섞이지 않게 지키는 것
     · 이전 작업을 뒤에서 저장하는 동안(_isSavingInBackground)은 전역 units 가 잠깐 이전 작업으로
       바뀐다. 그때 찍으면 사진이 이전 작업에 들어간다 → 저장이 끝날 때까지 기다린다.
     · 고른 작업이 정말 열렸는지 폴더 이름으로 확인한 뒤에만 카메라를 연다.
   작업 기록의 모양은 바꾸지 않는다. 자동 이름인지는 이름의 모양으로만 판단한다.
   ═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var Q = window.QuickShoot = {};
  var AUTO = /^\d{1,2}월 \d{1,2}일 작업( \d+)?$/, OK_LS = 'ac_autoname_ok', busy = false, saving = false;

  function toast(m, k) { if (typeof showToast === 'function') showToast(m, k); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function aptEl() { return document.getElementById('aptName'); }
  function today() { return (typeof kstDateStr === 'function') ? kstDateStr() : new Date().toISOString().slice(0, 10); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  Q.isAuto = function (s) { return AUTO.test(String(s || '').trim()); };
  /* used: 오늘 작업 이름들 — 같은 이름이 있으면 뒤에 번호를 붙인다 */
  Q.autoName = function (ymd, used) {
    var p = String(ymd).split('-'), base = (+p[1]) + '월 ' + (+p[2]) + '일 작업', n = 1, name = base;
    while ((used || []).indexOf(name) >= 0) name = base + ' ' + (++n);
    return name;
  };

  /* list: [{ t, d, on }] */
  function choose(title, list) {
    var ov = document.createElement('div');
    ov.className = 'ov-lock';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:1700;display:flex;align-items:center;justify-content:center;padding:16px;';
    ov.innerHTML = '<div style="background:var(--sf);border-radius:14px;padding:18px;max-width:460px;width:100%;max-height:calc(100vh - 60px);overflow-y:auto;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;font-size:16px;font-weight:800;margin-bottom:12px;"><span>' + title + '</span>' +
        '<button type="button" id="qsClose" aria-label="닫기" style="width:40px;height:40px;margin:-8px -10px -8px 0;background:none;border:none;color:var(--mu);font-size:22px;">×</button></div>' +
      list.map(function (x, i) {
        return '<button type="button" class="btn b-ghost qsGo" data-i="' + i + '" style="width:100%;min-height:52px;margin-bottom:8px;display:block;text-align:left;white-space:normal;' + (x.main ? 'color:var(--ac);' : '') + '">' + esc(x.t) +
          (x.d ? '<span style="display:block;font-size:12px;font-weight:500;color:var(--mu);margin-top:2px;">' + esc(x.d) + '</span>' : '') + '</button>';
      }).join('') + '</div>';
    document.body.appendChild(ov);
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#qsClose').onclick = close;
    ov.querySelectorAll('.qsGo').forEach(function (b) { b.onclick = function () { close(); list[+b.getAttribute('data-i')].on(); }; });
  }

  /* 뒤에서 도는 저장이 끝날 때까지 기다린다. 끝나지 않으면 false
     (events.js 가 12초 뒤 표시를 강제로 끄므로 그 전에 포기한다 — 그때는 아직 이전 작업이 들어 있다) */
  async function waitSaved() {
    if (!window._isSavingInBackground && !window._workLoading) return true;
    if (typeof showOverlay === 'function') showOverlay('이전 작업을 저장하는 중입니다');
    for (var i = 0; i < 110 && (window._isSavingInBackground || window._workLoading); i++) await sleep(100);
    if (typeof hideOverlay === 'function') hideOverlay();
    if (window._isSavingInBackground || window._workLoading) { toast('저장이 끝나지 않았습니다. 잠시 후 다시 눌러 주세요', 'err'); return false; }
    return true;
  }

  function openedIs(x) {
    return units.length > 0 && (x.shared
      ? (typeof currentWorkId !== 'undefined' && String(currentWorkId) === String(x.it.data.workId))
      : (typeof currentFolderName !== 'undefined' && currentFolderName === x.folder));
  }

  /* 저장이 다 될 때까지 화면을 막고 기다린다(그 사이 다른 작업이 열리면 저장 내용이 섞인다). 성공하면 true
     limit: 이 시간(ms)을 넘으면 기다리지 않는다. 0 이면 끝까지 기다린다 */
  async function saveNow(msg, limit) {
    if (typeof showOverlay === 'function') showOverlay(msg);
    var r = null;
    try {
      var job = saveToFolder({ auto: true, force: true, silent: true });
      r = limit ? await Promise.race([job, sleep(limit).then(function () { return { skipped: true, slow: true }; })]) : await job;
    } catch (e) { console.warn('[사진 찍기] 저장 실패', e); r = { skipped: true }; }
    if (typeof hideOverlay === 'function') hideOverlay();
    if (r && (r.skipped || r.failed)) return r;
    return quickSnapshot() === _lastSaveSnapshot ? true : { skipped: true };
  }

  /* 촬영을 마치고 저장하는 중에 다시 누르면 무시하지 않고, 저장이 된 뒤에 이어서 연다 */
  async function savedShots() { while (saving) await sleep(50); }

  /* 「사진 찍기」 카메라를 닫으면 바로 저장한다 (2026-12-25 사용자 승인). 찍은 사진이 없으면 부르지 않는다 */
  Q.saveShots = async function (u) {
    if (saving) return;
    saving = true;
    try {
      await sleep(120);                                    // 마지막 사진이 작업에 들어갈 때까지
      if (!await waitSaved()) return;
      if (!u || units.indexOf(u) < 0) return;              // 그 사이 다른 작업이 열렸다
      if (!photoFolderHandle) return;                      // 저장 폴더가 없으면 예전처럼 「저장」을 눌러 이름을 정한다
      var w = document.getElementById('workerName');
      if (w && !w.value.trim() && window.WorkerCombo) w.value = WorkerCombo.defaultName() || '';
      var r = await saveNow('사진을 저장하는 중입니다', window._borrowedShare ? 15000 : 0);
      if (r === true) toast('사진을 저장했습니다', 'ok');
      else if (r.slow) toast('통신이 느려 사진을 계속 올리는 중입니다. 잠시 후 저장을 눌러 확인해 주세요', 'err');
      else if (!r.left && !r.failed) toast('사진을 저장하지 못했습니다. 저장을 눌러 주세요', 'err');
    } finally { saving = false; }
  };

  /* 다른 작업으로 넘어가기 전에, 열려 있는 작업의 저장하지 않은 내용을 먼저 저장한다. 넘어가면 안 되면 false.
     ☠️ 공유 작업은 열리는 순간 화면을 통째로 바꾸고 아무것도 묻지 않는다 → 여기서 막지 않으면 찍은 사진이 사라진다.
     ☠️ 뒤에서 저장하지 않고 다 저장한 뒤에 넘어간다 — 그래야 공유 작업 사진이 원래 작업으로 올라간다. */
  async function settle() {
    if (!await waitSaved()) return false;
    if (!units.length || !photoFolderHandle) return true;
    var changed = quickSnapshot() !== _lastSaveSnapshot, bs = !!window._borrowedShare;
    if (!changed && !_dataDirty) return true;
    var n = units.reduce(function (s, u) { return s + u.before.length + u.after.length + (u.specials || []).reduce(function (a, p) { return a + (p.photos || []).length; }, 0); }, 0);
    var u0 = units[0], c = u0.customer || {};
    /* 「사진 찍기」로 만들고 아무것도 넣지 않은 작업은 남기지 않는다 */
    if (!currentFolderName && !bs && !n && units.length === 1 && Q.isAuto(aptEl().value) && !(u0.specials || []).length &&
        !Object.keys(c).some(function (k) { return c[k]; })) {
      _lastSaveSnapshot = quickSnapshot(); _dataDirty = false;
      return true;
    }
    if (changed && !confirm('저장하지 않은 작업이 있습니다.\n\n' + (aptEl().value || u0.name) + ' (사진 ' + n + '장)\n\n[확인] 저장하고 진행\n[취소] 돌아가기')) return false;
    /* 공유 작업은 통신이 끊기면 올리기가 돌아오지 않는다 → 시간을 정해 두고, 넘으면 이동하지 않는다 */
    var r = await saveNow('저장하는 중입니다', bs ? 20000 + n * 5000 : 0);
    if (r !== true) {
      if (!r.left && !r.failed) toast('저장하지 못해 이동하지 않았습니다. 저장을 눌러 확인해 주세요', 'err');
      return false;
    }
    return true;
  }

  function shootUnit(u) {
    if (typeof switchTab === 'function') switchTab('work');
    if (typeof openInAppCamera !== 'function') return;
    openInAppCamera(u.id, (u.before || []).length ? 'after' : 'before', null, { multi: true, title: (aptEl() || {}).value || u.name });
  }
  function shootCurrent() {
    if (!units.length) return;
    if (units.length === 1) { shootUnit(units[0]); return; }
    choose('어느 장소인가요?', units.map(function (u) {
      return { t: u.name, d: '작업 전 ' + u.before.length + '장 · 작업 후 ' + u.after.length + '장', on: function () { shootUnit(u); } };
    }));
  }

  async function fresh(used) {
    if (!await settle()) return;
    if (typeof switchTab === 'function') switchTab('work');
    await newWork(today(), { quick: true });
    /* 이전 작업을 뒤에서 저장하는 동안은 units 에 이전 작업이 들어 있다 → 끝난 뒤에 판단한다.
       저장이 돌지 않는데 units 가 남아 있으면 사용자가 취소한 것이다. */
    if (units.length && !window._isSavingInBackground) return;
    if (!await waitSaved()) return;
    if (units.length) { toast('이전 작업을 정리하는 중입니다. 잠시 후 다시 눌러 주세요', 'err'); return; }
    var name = Q.autoName(today(), used);
    aptEl().value = name;
    try { if (window.WorkerCombo) { WorkerCombo.autofillIfEmpty(); WorkerCombo.refresh(); } } catch (e) {}
    try { var w = document.getElementById('workerName'); if (w && !w.value.trim() && window.WorkerCombo) w.value = WorkerCombo.defaultName() || ''; } catch (e) {}
    addUnit(name);
    shootCurrent();
  }

  async function openThen(x) {
    if (!await waitSaved()) return;
    if (openedIs(x)) { shootCurrent(); return; }      // 이미 열려 있으면 다시 열지 않는다(저장 안 한 사진이 사라진다)
    if (!await settle()) return;
    await window.__calOpenItem(x.it);
    if (!await waitSaved()) return;
    if (openedIs(x)) shootCurrent();
  }

  /* 스케줄 카드의 「촬영」 — 고르는 창 없이 그 작업을 바로 찍는다 */
  Q.shoot = function (x) { return run(function () { return openThen(x); }); };

  Q.start = async function () {
    if (busy) return;
    busy = true;
    await savedShots();
    var wait = setTimeout(function () { wait = 0; if (typeof showOverlay === 'function') showOverlay('오늘 작업을 확인하는 중입니다'); }, 300);
    var ready = function () { if (wait) clearTimeout(wait); else if (typeof hideOverlay === 'function') hideOverlay(); wait = 1; };
    try {
      for (var i = 0; i < 30 && !photoFolderHandle; i++) await sleep(100);      // 앱을 켠 직후에는 폴더 연결을 잠깐 기다린다
      var act = document.querySelector('.tab-item.active'), onWork = !!(act && act.dataset.tab === 'work');
      var list = [];
      try { list = await window.__calTodayWorks(); } catch (e) { console.warn('[사진 찍기] 오늘 작업 읽기 실패', e && e.message); }
      ready();
      var folder = (typeof currentFolderName !== 'undefined' && currentFolderName) || '';
      var used = list.map(function (x) { return x.title; });
      var opts = list.map(function (x) {
        return { t: x.title, d: [x.time, x.sub, x.photos ? '사진 ' + x.photos + '장' : '사진 없음'].filter(Boolean).join(' · '), on: function () { run(function () { return openThen(x); }); } };
      });
      /* 아직 저장하지 않은 작업이나, 작업 화면에서 보고 있던 작업도 고를 수 있게 한다 */
      if (units.length && !list.some(openedIs) && (onWork || !folder)) {
        used.push(aptEl().value);
        opts.unshift({ t: aptEl().value || units[0].name, d: '지금 열려 있는 작업', on: function () { run(async function () { if (await waitSaved()) shootCurrent(); }); } });
      }
      if (!opts.length) { await fresh(used); return; }
      opts.push({ t: list.length ? '예약에 없는 작업' : '새 작업', d: '새로 만들고 바로 촬영합니다', main: true, on: function () { run(function () { return fresh(used); }); } });
      choose('어느 작업인가요?', opts);
    } finally { if (wait !== 1) ready(); busy = false; }
  };
  async function run(fn) {
    if (busy) return;
    busy = true;
    try { await savedShots(); await fn(); } catch (e) { console.warn('[사진 찍기]', e); toast('카메라를 열지 못했습니다: ' + ((e && e.message) || ''), 'err'); }
    finally { busy = false; }
  }

  /* ── 작업명 ── 자동 이름을 고치면, 같은 이름으로 만든 호수도 함께 바꾼다(보고서에 호수 이름이 나온다) */
  function syncUnitName() {
    var v = (aptEl().value || '').trim();
    if (!v || units.length !== 1 || !Q.isAuto(units[0].name) || units[0].name === v) return;
    var u = units[0];
    if (typeof getWorkNumberForUnit === 'function') getWorkNumberForUnit(u);      // 사진 폴더 번호를 먼저 고정한다(events.js startEdit 과 같은 순서)
    u.name = v;
    if (typeof rebuildWorkNumbers === 'function') rebuildWorkNumbers();
    if (typeof renderAll === 'function') renderAll();
    if (typeof sessionAutoSave === 'function') sessionAutoSave();
  }
  document.addEventListener('change', function (e) { if (e.target && e.target.id === 'aptName') { try { syncUnitName(); } catch (x) {} } });

  function okList() { try { return JSON.parse(localStorage.getItem(OK_LS) || '[]'); } catch (e) { return []; } }
  /* 보고서·글을 만들기 전에 부른다. 자동 이름이면 한 번 묻고 true 를 돌려준다(답한 뒤 next 를 부른다) */
  Q.askName = function (next) {
    if (!units.length || !Q.isAuto(aptEl().value) || window._borrowedShare) return false;
    if (typeof ensureWorkId === 'function') ensureWorkId();
    /* 작업 번호(currentWorkId)는 달력에서 다시 열면 바뀐다 → 폴더 이름도 함께 기억한다 */
    var ids = [currentWorkId, (typeof currentFolderName !== 'undefined' && currentFolderName) || ''].filter(Boolean);
    if (okList().some(function (x) { return ids.indexOf(x) >= 0; })) return false;
    var ov = document.createElement('div');
    ov.className = 'ov-lock';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:1700;display:flex;align-items:flex-start;justify-content:center;padding:80px 16px 16px;';
    ov.innerHTML = '<div style="background:var(--sf);border-radius:14px;padding:18px;max-width:460px;width:100%;">' +
      '<div style="font-size:16px;font-weight:800;margin-bottom:12px;">작업명을 입력해 주세요</div>' +
      '<input class="cust-inp" id="qnName" type="text" placeholder="예: 행복아파트 101동" style="width:100%;margin-bottom:12px;">' +
      '<div style="display:flex;gap:8px;"><button type="button" class="btn b-ghost" id="qnCancel" style="flex:1;justify-content:center;">그대로 사용</button>' +
      '<button type="button" class="btn b-blue" id="qnOk" style="flex:1;justify-content:center;">확인</button></div></div>';
    document.body.appendChild(ov);
    var close = function () { if (ov.parentNode) ov.parentNode.removeChild(ov); };
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.querySelector('#qnCancel').onclick = function () {
      try { localStorage.setItem(OK_LS, JSON.stringify(okList().concat(ids).slice(-200))); } catch (e) {}
      close(); next();
    };
    ov.querySelector('#qnOk').onclick = function () {
      var v = ov.querySelector('#qnName').value.trim();
      if (!v) { toast('작업명을 입력해 주세요', 'err'); return; }
      aptEl().value = v;
      aptEl().dispatchEvent(new Event('input', { bubbles: true }));
      aptEl().dispatchEvent(new Event('change', { bubbles: true }));
      close(); next();
    };
    return true;
  };
})();
