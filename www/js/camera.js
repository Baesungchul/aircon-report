/* ═══════════════════════════════
   앱 내장 카메라 (가로 4:3 고정)
   - 시스템 카메라 대신 getUserMedia 사용
   - 미리보기부터 가로 4:3 프레임 고정 (보고서 사진 칸과 동일 비율)
   - 출력 해상도는 설정(⚙️ 설정 → 📷 사진 해상도)에서 3단계로 선택 가능
     (표준 1000×750 / 고화질 1600×1200 / 최고화질 2000×1500) - localStorage 'ac_cam_res_v1'
   - 셔터를 누르면 즉시 카메라 종료 + 안내 메시지, 첨부는 재압축 없이 빠르게
   - 두 손가락으로 확대·축소. 기기가 광학/센서 줌을 지원하면 그것을 쓰고(화질 유지),
     지원하지 않으면 화면 가운데를 잘라 키우는 디지털 줌으로 동작한다
   - 미리보기와 저장 사진 왼쪽 아래에 촬영 날짜·시간을 표시한다
     왼쪽 「날짜 표시」 버튼으로 넣거나 뺀다. 고른 값은 다음 촬영에도 유지 - localStorage 'ac_cam_stamp_v1'
   - 닫기 버튼 아래 「세로 고정」 버튼을 누르면 회전 고정이 풀려 가로로 돌려 찍을 수 있다.
     카메라를 닫으면 항상 세로 고정으로 돌아간다 (나머지 화면은 세로 레이아웃만 있음).
     네이티브 플러그인 ScreenRotation 이 없는 옛 빌드에서는 버튼을 숨긴다.
═══════════════════════════════ */
(function () {
  let stream = null;
  let videoEl = null;
  let overlayEl = null;
  let ctx = null;          // { uid, type, sid }
  let facing = 'environment';
  let capturing = false;   // 중복 촬영 방지

  const TARGET = 4 / 3;    // 가로/세로 = 4:3 (가로)

  // ★ 확대·축소 상태
  //   hwZoom: 기기 줌 지원 시 { min, max } — 프레임 자체가 확대돼 들어오므로 촬영 크롭은 그대로
  //   지원하지 않으면 null — 미리보기는 CSS 로 키우고 촬영 때 가운데를 1/zoom 만큼 잘라낸다
  const DIGITAL_MAX = 4;
  let zoom = 1;
  let hwZoom = null;
  let zoomApplyPending = false;
  let pinch = null;        // { d0, z0 } 두 손가락 시작 거리·시작 배율
  let clockTimer = null;
  let rotUnlocked = false; // 화면 회전 고정 해제 상태

  // ★ 화면 회전 고정/해제 — 매니페스트의 세로 고정은 웹에서 못 풀어서 네이티브 플러그인을 쓴다
  function rotPlugin() {
    try { return (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ScreenRotation) || null; }
    catch (e) { return null; }
  }
  function updateRotBtn() {
    var b = overlayEl && overlayEl.querySelector('#camRot');
    if (!b) return;
    b.style.display = rotPlugin() ? 'flex' : 'none';
    var ic = b.querySelector('#camRotIc'), tx = b.querySelector('#camRotTx');
    if (ic) { ic.textContent = rotUnlocked ? '🔓' : '🔒'; ic.style.background = rotUnlocked ? 'rgba(15,118,110,.85)' : 'rgba(0,0,0,.5)'; }
    if (tx) tx.textContent = rotUnlocked ? '회전 허용' : '세로 고정';
  }
  function setRotation(unlock) {
    var p = rotPlugin();
    rotUnlocked = !!unlock && !!p;
    updateRotBtn();
    if (!p) return;
    try { p.setLocked({ locked: !rotUnlocked }).catch(function () {}); } catch (e) {}
    if (!rotUnlocked && typeof lockPortrait === 'function') lockPortrait();
  }
  function toggleRotation() {
    setRotation(!rotUnlocked);
    if (typeof showToast === 'function') {
      showToast(rotUnlocked ? '화면 회전이 허용되었습니다. 카메라를 닫으면 세로 고정으로 돌아갑니다.' : '세로 화면으로 고정되었습니다.');
    }
  }

  // ★ 날짜·시간 넣기/빼기 (2026-12-24 사용자 요청) — 저장값이 없으면 넣는다(기존 동작)
  const CAM_STAMP_KEY = 'ac_cam_stamp_v1';
  let stampOn = true;
  function readStampOn() {
    try { return localStorage.getItem(CAM_STAMP_KEY) !== '0'; } catch (e) { return true; }
  }
  function updateStampBtn() {
    var ic = overlayEl && overlayEl.querySelector('#camDateIc'), tx = overlayEl && overlayEl.querySelector('#camDateTx');
    var el = overlayEl && overlayEl.querySelector('#camStamp');
    if (ic) { ic.style.background = stampOn ? 'rgba(15,118,110,.85)' : 'rgba(0,0,0,.5)'; ic.style.opacity = stampOn ? '1' : '.6'; }
    if (tx) tx.textContent = stampOn ? '날짜 표시' : '날짜 없음';
    if (el) el.style.display = stampOn ? '' : 'none';   // 미리보기도 저장 사진과 같게
  }
  function toggleStamp() {
    stampOn = !stampOn;
    try { localStorage.setItem(CAM_STAMP_KEY, stampOn ? '1' : '0'); } catch (e) {}
    updateStampBtn();
  }

  // ★ 촬영 날짜·시간 문자열 — 삼성 기본 카메라 워터마크와 같은 형식
  //   예: 2026년 12월 17일 오전 12:19  (12시간제, 초 없음, 자정·정오는 12시)
  function stampText(d) {
    var h = d.getHours(), m = d.getMinutes();
    var ap = h < 12 ? '오전' : '오후';
    var h12 = h % 12 || 12;
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' +
      ap + ' ' + h12 + ':' + (m < 10 ? '0' : '') + m;
  }
  // 글자 크기·여백은 사진의 짧은 변 기준 비율 (삼성 워터마크 실측: 글자 2.9%, 옆 6.4%, 아래 7.3%)
  var STAMP_FS = 0.029, STAMP_SIDE = 0.064, STAMP_BOTTOM = 0.073;
  // 저장 사진 왼쪽 아래에 날짜·시간을 그린다 (반전 변환을 풀고 그림)
  function drawStamp(c, w, h, d) {
    var text = stampText(d);
    var base = Math.min(w, h);
    var fs = Math.max(12, Math.round(base * STAMP_FS));
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.font = '500 ' + fs + 'px sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.shadowColor = 'rgba(0,0,0,.35)';
    c.shadowBlur = Math.max(2, Math.round(fs * 0.15));
    c.fillStyle = '#fff';
    c.fillText(text, Math.round(base * STAMP_SIDE), h - Math.round(base * STAMP_BOTTOM));
    c.restore();
  }
  function startClock() {
    stopClock();
    var el = overlayEl && overlayEl.querySelector('#camStamp');
    if (!el) return;
    var stage = overlayEl.querySelector('#camStage');
    stampOn = readStampOn();
    updateStampBtn();
    var tick = function () {
      // 미리보기도 저장 사진과 같은 비율로 (미리보기 칸의 짧은 변 = 높이)
      var base = stage ? stage.clientHeight : 0;
      if (base) {
        el.style.fontSize = Math.max(10, base * STAMP_FS) + 'px';
        el.style.left = Math.round(base * STAMP_SIDE) + 'px';
        el.style.bottom = Math.round(base * STAMP_BOTTOM - base * STAMP_FS * 0.25) + 'px';
      }
      el.textContent = stampText(new Date());
    };
    tick();
    clockTimer = setInterval(tick, 1000);
  }
  function stopClock() {
    if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
  }

  function zoomMin() { return hwZoom ? hwZoom.min : 1; }
  function zoomMax() { return hwZoom ? hwZoom.max : DIGITAL_MAX; }
  function videoTransform() {
    var t = (facing === 'user') ? 'scaleX(-1)' : '';
    if (!hwZoom && zoom > 1) t += ' scale(' + zoom + ')';
    return t || 'none';
  }
  function updateZoomLabel() {
    var el = overlayEl && overlayEl.querySelector('#camZoom');
    if (!el) return;
    var shown = hwZoom ? zoom / (hwZoom.min || 1) : zoom;
    el.textContent = shown.toFixed(1) + 'x';
  }
  function setZoom(z) {
    z = Math.min(zoomMax(), Math.max(zoomMin(), z));
    zoom = z;
    updateZoomLabel();
    if (!hwZoom) {
      if (videoEl) videoEl.style.transform = videoTransform();
      return;
    }
    // 기기 줌: 손가락 움직임마다 호출되므로 한 번에 하나씩만 적용
    if (zoomApplyPending) return;
    zoomApplyPending = true;
    requestAnimationFrame(function () {
      var track = stream && stream.getVideoTracks()[0];
      if (!track) { zoomApplyPending = false; return; }
      track.applyConstraints({ advanced: [{ zoom: zoom }] })
        .catch(function () {})
        .then(function () { zoomApplyPending = false; });
    });
  }
  // 스트림이 새로 열릴 때마다 기기 줌 지원 여부를 다시 확인하고 1배로 되돌린다
  function initZoom() {
    hwZoom = null;
    try {
      var track = stream && stream.getVideoTracks()[0];
      var cap = track && track.getCapabilities ? track.getCapabilities() : null;
      if (cap && cap.zoom && cap.zoom.max > cap.zoom.min) {
        hwZoom = { min: cap.zoom.min, max: Math.min(cap.zoom.max, cap.zoom.min * 10) };
      }
    } catch (e) { hwZoom = null; }
    zoom = zoomMin();
    if (hwZoom) {
      try { stream.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: zoom }] }).catch(function () {}); } catch (e) {}
    }
    if (videoEl) videoEl.style.transform = videoTransform();
    updateZoomLabel();
  }
  function touchDist(t) {
    var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }
  function onTouchStart(e) {
    if (e.touches.length === 2) {
      pinch = { d0: touchDist(e.touches), z0: zoom };
      e.preventDefault();
    }
  }
  function onTouchMove(e) {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    var d = touchDist(e.touches);
    if (pinch.d0 > 0) setZoom(pinch.z0 * (d / pinch.d0));
  }
  function onTouchEnd(e) {
    if (e.touches.length < 2) pinch = null;
  }

  // ★ 사진 해상도 설정 (설정 화면에서 선택, 기본값 '표준' = 기존 동작과 동일)
  const CAM_RES_KEY = 'ac_cam_res_v1';
  const CAM_RES_PRESETS = {
    std:   { w: 1000, h: 750,  idealW: 1920, idealH: 1440, label: '표준 (1000×750)',     short: '표준' },
    high:  { w: 1600, h: 1200, idealW: 2560, idealH: 1920, label: '고화질 (1600×1200)',  short: '고화질' },
    ultra: { w: 2000, h: 1500, idealW: 3200, idealH: 2400, label: '최고화질 (2000×1500)', short: '최고' }
  };
  const CAM_RES_ORDER = ['std', 'high', 'ultra'];
  window.CAM_RES_PRESETS = CAM_RES_PRESETS;
  window.CAM_RES_KEY = CAM_RES_KEY;

  function getCamResKey() {
    var key = 'std';
    try { key = localStorage.getItem(CAM_RES_KEY) || 'std'; } catch (e) {}
    return CAM_RES_PRESETS[key] ? key : 'std';
  }
  function getCamResPreset() { return CAM_RES_PRESETS[getCamResKey()]; }
  // ★ 카메라 화면 안 해상도 선택 메뉴 (설정 화면과 같은 키 공유 - 서로 즉시 반영)
  function closeResMenu() {
    var m = overlayEl && overlayEl.querySelector('#camResMenu');
    if (m) m.remove();
  }
  function openResMenu() {
    if (!overlayEl) return;
    var exist = overlayEl.querySelector('#camResMenu');
    if (exist) { exist.remove(); return; }  // 다시 누르면 닫기
    var cur = getCamResKey();
    var menu = document.createElement('div');
    menu.id = 'camResMenu';
    menu.style.cssText = 'position:absolute;top:58px;left:50%;transform:translateX(-50%);' +
      'background:rgba(18,18,18,.96);border:1px solid rgba(255,255,255,.18);border-radius:14px;' +
      'overflow:hidden;z-index:6;min-width:240px;box-shadow:0 8px 24px rgba(0,0,0,.5);';
    menu.innerHTML = CAM_RES_ORDER.map(function (k, i) {
      var p = CAM_RES_PRESETS[k];
      var on = (k === cur);
      return '<div class="camResOpt" data-k="' + k + '" style="display:flex;align-items:center;justify-content:space-between;gap:12px;' +
        'padding:14px 16px;color:#fff;font-size:14px;cursor:pointer;' +
        (on ? 'background:rgba(124,92,255,.35);font-weight:700;' : '') +
        (i < CAM_RES_ORDER.length - 1 ? 'border-bottom:1px solid rgba(255,255,255,.08);' : '') + '">' +
        '<span>' + p.short + '</span>' +
        '<span style="font-size:13px;opacity:.9;">' + p.w + '×' + p.h + (on ? ' ✓' : '') + '</span>' +
      '</div>';
    }).join('');
    overlayEl.appendChild(menu);
    menu.querySelectorAll('.camResOpt').forEach(function (o) {
      o.onclick = function () {
        var k = o.getAttribute('data-k');
        try { localStorage.setItem(CAM_RES_KEY, k); } catch (e) {}
        var preset = CAM_RES_PRESETS[k];
        OUT_W = preset.w; OUT_H = preset.h;
        updateResBtn();
        // 설정 화면의 셀렉트도 동기화 (열려 있을 수 있음)
        try { var sel = document.getElementById('camResSelect'); if (sel) sel.value = k; } catch (e) {}
        closeResMenu();
        startStream();  // 캡처 스트림도 새 해상도로 재시작
      };
    });
  }
  function updateResBtn() {
    var b = overlayEl && overlayEl.querySelector('#camRes');
    if (b) { var p = getCamResPreset(); b.textContent = '📐 ' + p.w + '×' + p.h; }
  }

  // 현재 선택된 해상도 (카메라를 열 때마다 다시 읽음 - 설정 변경이 다음 촬영부터 바로 반영됨)
  let OUT_W = CAM_RES_PRESETS.std.w;
  let OUT_H = CAM_RES_PRESETS.std.h;

  function ensureDom() {
    if (overlayEl) return;
    overlayEl = document.createElement('div');
    overlayEl.id = 'camOverlay';
    overlayEl.style.cssText =
      'position:fixed;inset:0;z-index:99999;background:#000;display:none;' +
      'flex-direction:column;align-items:center;justify-content:center;';
    overlayEl.innerHTML =
      /* 가로로 돌렸을 때: 미리보기는 화면 높이에 맞추고, 셔터는 오른쪽 세로 막대로 */
      '<style>' +
        '@media (orientation: landscape) {' +
          '#camOverlay #camStage{width:min(calc(100vw - 130px), calc(100vh * 4 / 3)) !important;max-width:none !important;margin-right:120px;}' +
          '#camOverlay #camBar{left:auto !important;top:0 !important;width:120px !important;height:auto !important;}' +
          '#camOverlay #camRatio,#camOverlay #camTitle{display:none;}' +
          '#camOverlay #camMulti{left:auto !important;right:8px !important;bottom:12px !important;width:104px;}' +
          '#camOverlay #camSides{flex-direction:column;}' +
          '#camOverlay #camSides button{flex:none !important;height:36px !important;font-size:12px !important;}' +
          '#camOverlay #camDone{top:88px !important;right:28px !important;height:36px !important;padding:0 14px !important;}' +
        '}' +
      '</style>' +
      '<div id="camStage" style="position:relative;width:100%;max-width:560px;aspect-ratio:4/3;' +
        'background:#000;overflow:hidden;display:flex;align-items:center;justify-content:center;touch-action:none;">' +
        '<video id="camVideo" playsinline autoplay muted ' +
          'style="width:100%;height:100%;object-fit:cover;"></video>' +
        '<div id="camRatio" style="position:absolute;top:10px;left:0;right:0;text-align:center;color:#fff;' +
          'font-size:13px;text-shadow:0 1px 3px #000;pointer-events:none;">가로 4:3 고정</div>' +
        '<div id="camZoom" style="position:absolute;right:10px;bottom:8px;color:#fff;font-size:13px;font-weight:700;' +
          'background:rgba(0,0,0,.45);border-radius:10px;padding:2px 8px;pointer-events:none;">1.0x</div>' +
        '<div id="camStamp" style="position:absolute;left:10px;bottom:8px;color:#fff;font-size:14px;font-weight:500;' +
          'font-family:sans-serif;line-height:1;white-space:nowrap;text-shadow:0 0 3px rgba(0,0,0,.35);pointer-events:none;"></div>' +
      '</div>' +
      '<div style="position:absolute;top:14px;left:14px;">' +
        '<button id="camClose" type="button" style="width:44px;height:44px;border:none;border-radius:50%;' +
          'background:rgba(0,0,0,.5);color:#fff;font-size:20px;">✕</button>' +
      '</div>' +
      /* 회전 고정/해제 — 닫기 버튼 바로 아래 검은 여백. 미리보기·셔터 막대 배치는 건드리지 않는다.
         가로일 때 왼쪽 여백(약 80px)에도 들어가게 폭 56px 이하로 */
      '<button id="camRot" type="button" style="position:absolute;top:70px;left:8px;width:56px;padding:0;' +
        'border:none;background:transparent;color:#fff;display:flex;flex-direction:column;align-items:center;gap:3px;">' +
        '<span id="camRotIc" style="width:44px;height:44px;border-radius:50%;background:rgba(0,0,0,.5);' +
          'display:flex;align-items:center;justify-content:center;font-size:20px;">🔒</span>' +
        '<span id="camRotTx" style="font-size:11px;font-weight:700;white-space:nowrap;">세로 고정</span>' +
      '</button>' +
      /* 날짜·시간 넣기/빼기 — 회전 버튼 아래. 오른쪽에 두면 가로일 때 셔터와 겹친다 */
      '<button id="camDate" type="button" style="position:absolute;top:142px;left:8px;width:56px;padding:0;' +
        'border:none;background:transparent;color:#fff;display:flex;flex-direction:column;align-items:center;gap:3px;">' +
        '<span id="camDateIc" style="width:44px;height:44px;border-radius:50%;' +
          'display:flex;align-items:center;justify-content:center;font-size:20px;">🕒</span>' +
        '<span id="camDateTx" style="font-size:11px;font-weight:700;white-space:nowrap;text-shadow:0 1px 3px #000;">날짜 표시</span>' +
      '</button>' +
      '<div style="position:absolute;top:14px;right:14px;">' +
        '<button id="camFlip" type="button" style="width:44px;height:44px;border:none;border-radius:50%;' +
          'background:rgba(0,0,0,.5);color:#fff;font-size:20px;">🔄</button>' +
      '</div>' +
      '<div style="position:absolute;top:14px;left:0;right:0;display:flex;justify-content:center;pointer-events:none;">' +
        '<button id="camRes" type="button" style="pointer-events:auto;height:34px;padding:0 16px;border:none;border-radius:17px;' +
          'background:rgba(0,0,0,.5);color:#fff;font-size:13px;font-weight:700;">📐 표준</button>' +
      '</div>' +
      '<div id="camBar" style="position:absolute;bottom:0;left:0;right:0;height:120px;display:flex;' +
        'align-items:center;justify-content:center;background:rgba(0,0,0,.35);">' +
        '<button id="camShot" type="button" style="width:72px;height:72px;border-radius:50%;' +
          'border:5px solid #fff;background:#fff;box-shadow:0 0 0 3px rgba(255,255,255,.3);"></button>' +
        '<button id="camDone" type="button" style="display:none;position:absolute;right:18px;top:38px;height:44px;padding:0 18px;border:none;' +
          'border-radius:22px;background:#fff;color:#111;font-size:15px;font-weight:800;">완료</button>' +
      '</div>' +
      '<div id="camMulti" style="display:none;position:absolute;left:14px;right:14px;bottom:130px;">' +
        '<div id="camTitle" style="color:#fff;font-size:14px;font-weight:700;text-align:center;margin-bottom:8px;text-shadow:0 1px 3px #000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div>' +
        '<div id="camSides" style="display:flex;gap:8px;">' +
          ['before', 'after'].map(function (k) {
            return '<button type="button" id="camSide_' + k + '" style="flex:1;height:46px;border:1px solid;border-radius:10px;color:#fff;font-size:15px;"></button>';
          }).join('') +
        '</div></div>';
    document.body.appendChild(overlayEl);

    videoEl = overlayEl.querySelector('#camVideo');
    overlayEl.querySelector('#camShot').addEventListener('click', capture);
    overlayEl.querySelector('#camClose').addEventListener('click', close);
    overlayEl.querySelector('#camFlip').addEventListener('click', flip);
    overlayEl.querySelector('#camRes').addEventListener('click', openResMenu);
    overlayEl.querySelector('#camRot').addEventListener('click', toggleRotation);
    overlayEl.querySelector('#camDate').addEventListener('click', toggleStamp);
    overlayEl.querySelector('#camDone').addEventListener('click', close);
    ['before', 'after'].forEach(function (k) {
      overlayEl.querySelector('#camSide_' + k).addEventListener('click', function () { if (ctx) { ctx.type = k; updateMulti(); } });
    });
    // 두 손가락 확대·축소 (화면 전체에서 받음 — 미리보기 밖에서 벌려도 동작)
    overlayEl.addEventListener('touchstart', onTouchStart, { passive: false });
    overlayEl.addEventListener('touchmove', onTouchMove, { passive: false });
    overlayEl.addEventListener('touchend', onTouchEnd);
    overlayEl.addEventListener('touchcancel', onTouchEnd);
  }

  async function startStream() {
    stopStream();
    var preset = getCamResPreset();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facing },
          width:  { ideal: preset.idealW },
          height: { ideal: preset.idealH }
        }
      });
      videoEl.srcObject = stream;
      initZoom();
      await videoEl.play().catch(() => {});
    } catch (e) {
      if (typeof showToast === 'function') showToast('카메라를 열 수 없습니다. 권한을 확인해주세요.', 'err');
      close();
    }
  }

  function stopStream() {
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
  }

  function flip() {
    facing = (facing === 'environment') ? 'user' : 'environment';
    startStream();
  }

  /* ── 이어 찍기 (2026-12-24 「사진 찍기」) ──
     카메라를 닫지 않고 여러 장 찍고, 작업 전/후를 바꾼다. 호수 안의 「카메라」 버튼은 예전처럼 1장 찍고 닫힌다. */
  function curUnit() { return ctx && typeof findU === 'function' ? findU(ctx.uid) : null; }
  function updateMulti() {
    var on = !!(ctx && ctx.multi), box = overlayEl.querySelector('#camMulti');
    box.style.display = overlayEl.querySelector('#camDone').style.display = on ? '' : 'none';
    if (!on) return;
    overlayEl.querySelector('#camTitle').textContent = ctx.title || '';
    var u = curUnit();
    ['before', 'after'].forEach(function (k) {
      var b = overlayEl.querySelector('#camSide_' + k), sel = ctx.type === k;
      b.textContent = (k === 'before' ? '작업 전 ' : '작업 후 ') + (u ? u[k].length : 0) + '장';
      b.setAttribute('aria-pressed', sel);
      b.style.background = sel ? '#0f766e' : 'rgba(0,0,0,.5)';
      b.style.borderColor = sel ? '#fff' : 'rgba(255,255,255,.4)';
      b.style.fontWeight = sel ? '800' : '500';
    });
  }

  function capture() {
    if (capturing) return;
    const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
    if (!vw || !vh) {
      if (typeof showToast === 'function') showToast('카메라 준비 중입니다. 잠시 후 다시 눌러주세요.');
      return;
    }
    capturing = true;

    // 가로 4:3로 중앙 크롭
    let sw = vw, sh = vh, sx = 0, sy = 0;
    const cur = vw / vh;
    if (cur > TARGET) { sw = Math.round(vh * TARGET); sx = Math.round((vw - sw) / 2); }
    else if (cur < TARGET) { sh = Math.round(vw / TARGET); sy = Math.round((vh - sh) / 2); }
    // 디지털 줌이면 가운데를 1/zoom 만큼 더 잘라낸다 (기기 줌은 프레임이 이미 확대돼 있음)
    if (!hwZoom && zoom > 1) {
      const zw = Math.round(sw / zoom), zh = Math.round(sh / zoom);
      sx += Math.round((sw - zw) / 2); sy += Math.round((sh - zh) / 2);
      sw = zw; sh = zh;
    }

    // 출력 해상도는 설정에서 고른 프리셋 그대로 (표준/고화질/최고화질)
    const canvas = document.createElement('canvas');
    canvas.width  = OUT_W;
    canvas.height = OUT_H;
    const c = canvas.getContext('2d');
    if (facing === 'user') { c.translate(OUT_W, 0); c.scale(-1, 1); }  // 전면은 좌우 반전 보정
    c.drawImage(videoEl, sx, sy, sw, sh, 0, 0, OUT_W, OUT_H);  // 동기 — 이 시점에 프레임 확보됨
    if (stampOn) drawStamp(c, OUT_W, OUT_H, new Date());  // 왼쪽 아래 촬영 날짜·시간

    // dataUrl 동기 추출 (재압축 단계 생략 → 지연 최소화)
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);

    if (ctx.multi) {
      /* ☠️ 찍는 사이 다른 작업이 열렸으면 넣지 않는다 — 번호(uid)가 같은 남의 호수에 들어갈 수 있다 */
      if (!ctx.unit || curUnit() !== ctx.unit) {
        ctx.shots = 0;          // 다른 작업이 열려 있다 — 그 작업을 저장하면 안 된다
        close();
        if (typeof showToast === 'function') showToast('작업이 바뀌어 촬영을 중단했습니다', 'err');
        return;
      }
      videoEl.style.opacity = '.25';
      const _m = ctx;
      setTimeout(() => {
        videoEl.style.opacity = '1';
        if (typeof addCapturedPhotoDataUrl === 'function' && typeof findU === 'function' && findU(_m.uid) === _m.unit) addCapturedPhotoDataUrl(dataUrl, _m.uid, _m.side, null);
        capturing = false;
        if (ctx) updateMulti();
      }, 60);
      _m.side = _m.type;
      _m.shots = (_m.shots || 0) + 1;
      return;
    }

    // ctx 값은 close() 전에 미리 복사 (close가 ctx=null로 만듦)
    const _uid = ctx.uid, _type = ctx.type, _sid = ctx.sid;

    // ★ 프레임을 이미 잡았으니 카메라를 즉시 닫고 바로 안내 표시
    close();
    if (typeof showToast === 'function') showToast('📸 사진 추가 중…');

    // 카메라 닫힘이 먼저 그려진 뒤 첨부 처리 → 끊김 없이 즉각 반응
    setTimeout(() => {
      if (typeof addCapturedPhotoDataUrl === 'function') {
        addCapturedPhotoDataUrl(dataUrl, _uid, _type, _sid);
      }
    }, 0);
  }

  function close() {
    const _shots = ctx && ctx.multi ? (ctx.shots || 0) : 0, _unit = ctx && ctx.unit;
    stopStream();
    stopClock();
    if (rotUnlocked) setRotation(false);  // ★ 카메라를 닫으면 항상 세로 고정으로
    pinch = null;
    closeResMenu();
    if (overlayEl) overlayEl.style.display = 'none';
    ctx = null;
    capturing = false;
    /* 이어 찍기를 마치면(완료·×·뒤로가기 모두) 바로 저장한다 */
    if (_shots && window.QuickShoot) QuickShoot.saveShots(_unit);
  }

  // 카메라가 열려있는지 (뒤로가기 처리에서 사용)
  window.isInAppCameraOpen = function () {
    return !!(overlayEl && overlayEl.style.display === 'flex');
  };
  // 외부에서 카메라 닫기 (뒤로가기 처리에서 사용)
  window.closeInAppCamera = close;

  // 외부 진입점: render.js 버튼에서 호출
  // opts.multi: 닫지 않고 이어 찍기 (quick_shoot.js) · opts.title: 작업명
  window.openInAppCamera = function (uid, type, sid, opts) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (typeof showToast === 'function') showToast('이 기기에서는 카메라를 사용할 수 없습니다.', 'err');
      return;
    }
    // ★ 해상도 설정을 매번 다시 읽음 - 설정 화면에서 바꾸면 다음 촬영부터 바로 반영
    var preset = getCamResPreset();
    OUT_W = preset.w;
    OUT_H = preset.h;
    ctx = { uid: +uid, type: type, sid: (sid != null && sid !== '') ? +sid : null, multi: !!(opts && opts.multi), title: (opts && opts.title) || '' };
    ctx.unit = curUnit();
    facing = 'environment';
    capturing = false;
    ensureDom();
    updateMulti();
    updateResBtn();  // 현재 해상도 라벨 표시
    rotUnlocked = false;
    updateRotBtn();  // 열 때는 항상 세로 고정 상태
    overlayEl.style.display = 'flex';
    startClock();
    startStream();
  };
})();
