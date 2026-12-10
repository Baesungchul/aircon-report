/* ═══════════════════════════════════════════════
   CLOUD SYNC ─ 내 작업 기록 → Firestore 자동 동기화 (텍스트만)
   - schedules/{uid}/items/{workId} 에 가벼운 요약만 저장 (사진 제외)
   - 자동: 로그인 시 + 작업 저장/수정/삭제(invalidateRecordsCache) 시 자동 업로드
   - 삭제 반영: 로컬에 없는 항목은 Firestore에서도 삭제 (동기화 ID 목록 비교)
   - 변경분만 업서트(해시 비교)로 쓰기 최소화
═══════════════════════════════════════════════ */
(function () {
  'use strict';
  window.CloudSync = window.CloudSync || {};

  function loggedIn() { return window.Cloud && Cloud.ready && Cloud.user; }
  function itemsCol() { return Cloud.db.collection('schedules').doc(Cloud.user.uid).collection('items'); }

  // ── 가격/시간 헬퍼 (calendar.js와 동일 규칙) ──
  function digits(v){ return parseInt(String(v==null?'':v).replace(/[^0-9]/g,''),10) || 0; }
  function sessOf(d){ return d.session || d || {}; }
  function isFac(d){ var s=sessOf(d); return s.workType === 'facility' || d.workType === 'facility'; }
  function facOf(d){ var s=sessOf(d); return s.facilityCustomer || d.facilityCustomer || null; }
  function unitsOf(d){ var s=sessOf(d); return s.units || d.units || []; }
  function workPrice(d){
    if (isFac(d)) { var fc=facOf(d); return fc ? digits(fc.price) : 0; }
    return unitsOf(d).reduce(function(a,u){ return a + digits(u.customer && u.customer.price); }, 0);
  }
  function workStart(d){
    if (isFac(d)) { var fc=facOf(d); return (fc && fc.startTime) || ''; }
    var ts=unitsOf(d).map(function(u){return u.customer && u.customer.startTime;}).filter(Boolean).sort();
    return ts.length?ts[0]:'';
  }
  function workEnd(d){
    if (isFac(d)) { var fc=facOf(d); return (fc && fc.endTime) || ''; }
    var ts=unitsOf(d).map(function(u){return u.customer && u.customer.endTime;}).filter(Boolean).sort();
    return ts.length?ts[ts.length-1]:'';
  }
  function firstField(d, field){
    if (isFac(d)) { var fc=facOf(d); return (fc && fc[field]) || ''; }
    var us=unitsOf(d); for (var i=0;i<us.length;i++){ var c=us[i].customer; if (c && c[field]) return c[field]; }
    return '';
  }
  /* ★ 2026-08-30 고객명 — 공용시설은 'contact'(담당자) 필드를 그대로 재사용,
     가정용은 customer.name. 공유 카드 쪽에서는 둘 다 하나의 'name' 으로 합쳐 보낸다. */
  function nameField(d){
    if (isFac(d)) { var fc=facOf(d); return (fc && fc.contact) || ''; }
    return firstField(d, 'name');
  }
  function safeId(name){ return String(name||'').replace(/[\/\.\#\$\[\]]/g, '_').slice(0, 200); }

  /* ★ F4 (2026-09-18) — 날짜 형식 검증.
     ☠️ 팀원은 schedules/{uid}/items 를 `where('date','>=', 24개월전)` 로 구독한다.
        Firestore 는 그 필드가 **없거나 문자열이 아니면 문서를 쿼리에서 통째로 제외**한다.
        그런 문서는 소유자 본인에게만 보이고(로컬 폴더로 그리므로) 팀원에게는 존재하지 않는다 —
        올라갔는데도 안 보이는, 가장 알아채기 어려운 누락이다.
     → 형식이 어긋나면 아예 올리지 않고 로그에 남긴다. 올려 봐야 안 보이기 때문이다. */
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  function badDate(d){ return !DATE_RE.test(String(d || '')); }

  function toPayload(item){
    var d = item.data || {};
    /* ★ 업종은 '지금 값'으로 올린다. _session.json 의 사본은 저장 시점에 찍힌 것이라
         아이콘·제목을 바꿔도 상대 폰엔 옛 값이 계속 올라간다. */
    var _pfSnap = (d.session && d.session.profileSnap) || null;
    var _pfId   = (d.session && d.session.profileId) || '';
    try {
      if (window.Profiles && Profiles.ownOf) {
        var _own = Profiles.ownOf({ profileId: _pfId, profileSnap: _pfSnap });
        if (_own) { _pfId = _own.id; _pfSnap = Profiles.snapOf(_own.id) || _pfSnap; }
      }
    } catch (e) {}
    var unitNames = (unitsOf(d)||[]).map(function(u){ return u.name || ''; }).filter(Boolean).slice(0, 8);
    var _p = {
      workId:     d.folderName || d.workId || '',
      date:       d.date || (item.sortDate||'').slice(0,10) || '',
      endDate:    d.endDate || (d.session && d.session.endDate) || '',
      worker:     d.worker || (d.session && d.session.worker) || '',
      apt:        d.apt || '',
      workType:   isFac(d) ? 'facility' : 'home',
      price:      workPrice(d),
      startTime:  workStart(d),
      endTime:    workEnd(d),
      totalUnits: d.totalUnits || (unitsOf(d)||[]).length || 0,
      totalPhotos:d.totalPhotos || 0,
      unitNames:  unitNames,
      name:       nameField(d) || '',
      target:     firstField(d, 'workTarget') || '',
      memo:       firstField(d, 'memo') || '',
      phone:      firstField(d, 'phone') || '',
      address:    firstField(d, 'address') || '',
      // ★ 2026-08-13: 저장된 글 개수. 공유 카드에도 ✍️ 배지를 띄우려면 요약에 있어야 한다
      //   (전체 글 내용이 아니라 개수만 — 몇 바이트다)
      posts:      (d.session && Array.isArray(d.session.posts)) ? d.session.posts.length : 0,
      /* ★ 2026-08-16 업종. 아이콘·이름까지 넣는 이유는 상대 폰에 내 프로필 목록이 없어서다.
         id 만 보내면 상대는 아무것도 못 그린다. (몇 바이트라 비용은 무시할 수준)
         ⚠️ 여기에 필드를 더하면 모든 작업의 해시가 바뀌어 한 번은 전량 재업로드된다. */
      profileId:   _pfId || '',
      profileIcon: (_pfSnap && _pfSnap.icon) || '',
      profileName: (_pfSnap && _pfSnap.name) || '',
      /* 스냅샷 통째로 — 아이콘·이름만 보내면 상대 쪽 보고서 제목·호수/단계 호칭이 옛 업종 것으로 남는다 */
      profileSnap: _pfSnap || null,
      // ★ 2026-08-11 버그수정: 실제 사진폴더가 있는 진짜 작업은 항상 manual:false로 명시.
      //   (예전에 '간단한 일정추가'로 만들었다가 나중에 같은 workId로 실제 사진을 찍은 경우,
      //    이 필드가 없으면 merge:true 저장이 서버의 옛 manual:true를 못 지워 계속
      //    "공유" 병합목록의 수동일정으로 남아 openInWorkTab(빌려보기 취급) 경로를 타게 됨)
      manual: false
    };
    /* ⭐ 2026-08-21 — 상대 폰 업종 오염 차단.
       재설치 직후엔 profiles.js P.ensure() 가 이름이 '기본'인 빈 프로필을 먼저 만든다.
       그 상태로 동기화하면 '기본' 이 클라우드 요약에 실려 상대 폰까지 건너가고,
       상대는 그 이름을 자기 목록에서 못 찾아 모든 작업이 '(상대 업종)' 으로 바뀐다(실제 사고).
       → 아직 껍데기면 업종 4필드를 **payload 에서 통째로 뺀다.**
         set(..., {merge:true}) 이므로 서버에 이미 있는 올바른 값이 그대로 유지된다.
       업종을 하나라도 만들거나 고치면 seed 표시가 풀려 평소처럼 다시 실린다. */
    try {
      if (window.Profiles && Profiles.seeded && Profiles.seeded()) {
        delete _p.profileId; delete _p.profileIcon; delete _p.profileName; delete _p.profileSnap;
        if (!toPayload._seedWarned) { toPayload._seedWarned = 1; console.warn('[CloudSync] 업종이 아직 초기 상태 → 업종 정보는 올리지 않습니다(상대 폰 보호)'); }
      }
    } catch (e) {}
    return _p;
  }

  /* ★ 2026-09-01 (1단계) — 동기화 해시를 'payload JSON 통째'에서 짧은 지문으로
       예전 hashOf 는 JSON.stringify(p) 를 **그대로** localStorage 값으로 넣었다(작업당 300~800B).
       2,000건이면 이것만 1MB 를 넘겨 오리진 한도(≈5MB)를 밀어올렸고, 한도에 닿는 순간
       해시 저장이 조용히 실패해 **매 동기화마다 전량 재업로드**가 났다(요금·지연의 주범).
       → 길이 + FNV-1a 32bit 로 8~16B. 약 50~100배 절감.
       길이를 같이 보는 건 cloudFullHash_ 가 이미 쓰던 검증된 패턴이다(충돌 확률 사실상 0). */
  function fnv1a(str){
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h.toString(36);
  }
  function hashOf(p){ try { var j = JSON.stringify(p); return j.length + ':' + fnv1a(j); } catch(e){ return String(Math.random()); } }
  function hkey(uid, id){ return 'cloudSyncHash_' + uid + '_' + id; }

  /* ★★ R4 (2026-09-18) — '서버가 지금 무슨 내용을 들고 있는지'를 서버 문서 자신이 말하게 한다.
     ☠️ 왜 필요한가
        올릴지 말지는 **로컬 해시**(cloudSyncHash_)로만 판단한다. 그런데 그 해시가 기록하는 것은
        "서버에 이게 있다"가 아니라 **"내가 이걸 올리려고 했다"** 다. 그래서 어떤 이유로든
        서버 내용이 내 로컬과 달라지면(충돌 가드가 건너뛰면서 해시를 써 버린 경우가 대표적이다)
        아무도 그 사실을 모른 채 영원히 '동기화됨'으로 남는다.
        R1 은 **없는 것**만 찾는다. 있는데 **다른 것**은 못 본다.
     → 올릴 때 내용 지문을 같이 실어 두면, 전체 대조에서 문서를 읽는 김에
       `d.syncHash !== hashOf(지금 로컬)` 한 줄로 불일치를 알 수 있다. 읽기는 늘지 않는다.
     ⚠️ 지문은 **휘발 필드(updatedAt·savedAt·deviceId·editedBy·syncHash)를 붙이기 전**의
        payload 로 계산한다. 그래서 이 필드를 더해도 지문 자체는 안 바뀌고,
        도입 첫 실행에 전량 재업로드가 나지 않는다. */
  var HASH_FIELD = 'syncHash';

  /* ★ 2026-09-18 — 기기 시계를 믿지 않는다.
     ☠️ 충돌 가드는 숫자 하나로 돈다: 서버 savedAt > 내 로컬 savedAt 이면 내 업로드를 건너뛴다.
        그런데 그 서버 값은 **수정한 팀원 폰이 Date.now() 로 찍어 보낸 것**이다(cloud_share.editItem).
        팀원 폰 시계가 하루 빠르면, 그 한 번의 수정으로 원작업자의 이후 수정이
        **하루 동안 통째로 안 올라간다.** 조용히, 경고도 없이.
     → 지금보다 뚜렷하게 미래인 저장시각은 가드로 치지 않는다(= 내 업로드를 막지 못한다).

     ⚠️ 진짜 방어는 규칙(firestore.rules)에 있다 — 거기서는 **서버 시각** 기준으로
        savedAt 이 +5분을 넘으면 쓰기 자체를 거부한다. 기기 시계와 무관하니 그게 정확하다.
        여기(받는 쪽)는 **규칙이 게시되기 전에 이미 잘못 찍힌 문서**를 풀어 주는 뒷문이다.
     ⚠️ 그래서 여기 여유는 **일부러 넉넉히(1시간) 잡는다.** 이 판정은 내 폰 시계로 하는데,
        내 시계가 몇 분 느리면 멀쩡한 상대 수정이 '미래'로 보여 내 옛 값으로 덮어써 버린다.
        규칙이 지키는 한 정상 문서는 실제 시각 +5분을 절대 못 넘으므로,
        1시간을 넘는 값은 '규칙 이전에 오염된 문서'로 봐도 된다.
        반대로 이보다 더 넉넉하게 잡으면, 문제의 시작이었던 '하루 빠른 시계'를 못 푼다. */
  var CLOCK_SKEW_MS = 60 * 60 * 1000;
  function serverNewer(sv, lsaved){
    if (!sv || !lsaved) return false;
    if (sv <= lsaved) return false;
    if (sv > Date.now() + CLOCK_SKEW_MS) {
      console.warn('[CloudSync] 서버 저장시각이 미래입니다 → 충돌 가드에서 제외', sv);
      return false;
    }
    return true;
  }
  /* 로컬 _session.json 의 저장시각(ms). 없으면 0 — 가드가 안 걸린다(옛 데이터) */
  function localSavedOf(it){
    try {
      var s = it && it.data && it.data.session;
      if (s && s.savedAt) { var t = Date.parse(s.savedAt); if (!isNaN(t)) return t; }
    } catch (e) {}
    return 0;
  }
  CloudSync._internals = { serverNewer: serverNewer, localSavedOf: localSavedOf,
                           hashOf: hashOf, CLOCK_SKEW_MS: CLOCK_SKEW_MS, HASH_FIELD: HASH_FIELD };

  /* ★ R3 (2026-09-18) — 기기 식별자.
     ☠️ 왜 필요한가: 같은 계정을 기기 둘에서 쓰면 각 기기의 '권위적 정리'가 **서로의 작업**을
        휴지통으로 보낸다. 기기 B 가 작업 X 를 치울 때 지우는 건 B 의 해시라, A 는 자기 해시가
        멀쩡해서 X 를 다시 안 올리고 B 는 X 가 로컬에 없어 올릴 일이 없다 → X 는 영영 휴지통.
        폰을 바꿨는데 예전 폴더가 일부만 넘어온 경우도 같은 모양이다.
     → 올릴 때 어느 기기가 올렸는지 찍어 두고, 정리는 **내 기기가 올린 문서만** 건드린다.
     ⚠️ 계정이 아니라 기기 단위다. 앱을 지웠다 깔면 새 값이 된다(그게 맞다 — 폴더도 새로 잡으므로). */
  var DEVICE_KEY = 'ac_device_id_v1';
  var _devId = null;
  function deviceId(){
    if (_devId) return _devId;
    try {
      _devId = localStorage.getItem(DEVICE_KEY);
      if (!_devId) {
        _devId = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        localStorage.setItem(DEVICE_KEY, _devId);
      }
    } catch (e) { _devId = 'd_unknown'; }
    return _devId;
  }
  CloudSync.deviceId = deviceId;

  /* ★ 마이그레이션 패스 — 이게 없으면 형식이 바뀌는 첫 실행에 전 작업이 한꺼번에 재업로드된다
       (2,000건이면 get 2,000 + set 2,000 이 동시에 발사). 옛 값은 payload JSON 통째라
       '{' 로 시작한다 → 지금 payload 와 문자열이 같으면 **업로드 없이 짧은 해시로 갈아끼우고**
       '변경 없음'으로 처리한다. 결과적으로 전환 비용 0건. */
  function hashUnchanged(uid, id, p, h){
    var prev = null;
    try { prev = localStorage.getItem(hkey(uid, id)); } catch (e) {}
    if (prev == null) return false;
    if (prev === h) return true;
    if (prev.charAt(0) === '{') {
      var same = false;
      try { same = (prev === JSON.stringify(p)); } catch (e) {}
      if (same) {
        try { localStorage.setItem(hkey(uid, id), h); } catch (e) {}
        try { if (window.Diag) Diag.noteHashMigrated(); } catch (e) {}
        return true;
      }
    }
    return false;
  }

  /* ★ 동시 실행 제한 — 예전엔 items.forEach 안에서 get/set 이 제한 없이 한꺼번에 발사됐다.
       평소엔 변경분이 0~1건이라 티가 안 나지만, 전량 재업로드가 도는 순간(위 상황) 수천 개가
       동시에 나가 실패·지연을 만든다. 한 번에 6건까지만 흐르게 한다. 총량은 그대로다. */
  var _gateRun = 0, _gateQ = [];
  function _gatePump(){ while (_gateRun < 6 && _gateQ.length) { (_gateQ.shift())(); } }
  function gate(fn){
    _gateQ.push(function(){
      _gateRun++;
      Promise.resolve().then(fn).catch(function(){}).then(function(){ _gateRun--; _gatePump(); });
    });
    _gatePump();
  }
  function idsKey(uid){ return 'cloudSyncedIds_' + uid; }
  function getSyncedIds(uid){ try { return JSON.parse(localStorage.getItem(idsKey(uid)) || '[]'); } catch(e){ return []; } }
  function setSyncedIds(uid, arr){ try { localStorage.setItem(idsKey(uid), JSON.stringify(arr)); } catch(e){} }

  // ── 전체본(full) 업로드: 재설치 복구용 _session.json 전체 ──
  /* ★ 2026-08-24 구독자 전용 → **로그인만으로** 개방.
       왜: 로그인해도 무료 사용자가 얻는 게 없어 로그인할 이유가 없었다. 그런데 이 앱에서 가장 아픈
           사고가 재설치로 기록을 잃는 것이고(저장소 구조상 아직 미해결), 자동 폴더백업은 기본이 꺼져 있다.
           = 미로그인 사용자는 폰을 바꾸면 그동안 쌓은 게 사라지는데 본인은 그걸 모른다.
       비용: 여기서 올리는 건 _session.json **텍스트뿐**이다(사진은 Storage 로 따로 가고 그건 구독 유지).
             사진 메타는 파일명·pid 뿐이고 썸네일은 THUMBNAILS_ENABLED=false 라 실제로 안 담긴다.
       경계: 무료=내 기록이 지켜진다 / 구독=사진까지 지켜지고 남과 함께 일한다. */
  //  ⚠️ items 해시(hkey)와 반드시 분리 추적할 것!
  //     pushWorkItems가 먼저 items를 올려 해시를 기록하면 syncAll이 조기 return 되어
  //     전체본이 영영 업로드되지 않는 경합이 있었음 (2026-07-22 재설치 복구 4건 누락의 원인)
  function fkey(uid, id){ return 'cloudFullHash_' + uid + '_' + id; }
  function pushFull(uid, it, p, id){
    try {
      if (!(window.Cloud && Cloud.ready && Cloud.user)) return;   // 로그인만 확인(구독 무관)
      var d = it && it.data;
      var sess = d && d.session;
      if (!sess || d._slim) return;                                  // 달력 슬림캐시 항목은 전체본이 아님 → 스킵
      if (!Array.isArray(sess.units) || !sess.units.length) return;  // 완전한 세션만 업로드
      var j = JSON.stringify(sess);
      try { if (window.Diag) Diag.noteFull(id, j.length); } catch (e) {}   // ★ 2026-09-01 계측(탐지만, 동작 변화 없음)
      var tag = j.length + ':' + (sess.savedAt || '');
      var prev = null; try { prev = localStorage.getItem(fkey(uid, id)); } catch (e) {}
      if (prev === tag) return;   // 변경 없음
      gate(function () { return Cloud.db.collection('schedules').doc(uid).collection('full').doc(id).set({
        workId: p.workId, date: p.date, json: j,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: true })
      .then(function(){ try { localStorage.setItem(fkey(uid, id), tag); } catch (e) {} })
      .catch(function(e){ console.warn('[CloudSync] 전체본 업로드 실패', id, e && e.code); }); });
    } catch (e) {}
  }

  // ── 로컬 폴더 직접 스캔 (모든 날짜 폴더) ──
  /* ★ R2 (2026-09-18) — 스캔이 온전했는지 같이 돌려준다.
     ☠️ 예전엔 폴더 하나를 못 읽어도 catch(e){} 로 **조용히 건너뛰었다.** 스캔은 '성공'한 걸로
        보이고 건수만 줄어든다. 그 줄어든 목록이 그대로 cloudSyncedIds 에 저장돼(기준선 하락),
        다음번 '절반 미만이면 정리 건너뜀' 안전장치는 이미 깎인 숫자와 비교하게 된다.
        부분 스캔이 반복될수록 안전장치가 헐거워지는 톱니였다.
     → 실패 건수를 세어 돌려주고, 하나라도 실패하면 호출자가 파괴적 정리를 건너뛰고
        기준선도 낮추지 않는다. */
  async function scanLocalItems(){
    if (typeof photoFolderHandle === 'undefined' || !photoFolderHandle) throw new Error('NO_FOLDER');
    if (typeof requestFolderPermissionSafe === 'function') { try { await requestFolderPermissionSafe('readwrite'); } catch(e){} }
    var items = [];
    var failed = 0;
    for await (var entry of photoFolderHandle.values()) {
      if (entry.kind !== 'directory') continue;
      if (!/^\d{4}-\d{2}-\d{2}/.test(entry.name)) continue;
      /* ☠️ 2026-09-22 — 여기서 '세션 파일이 없는 폴더'를 **못 읽은 폴더로 세고 있었다.**
           날짜 폴더에 _session.json 이 없는 경우는 아주 흔하다(사진만 넣어 둔 폴더,
           만들다 만 폴더, 다른 기능이 만든 폴더). 그런데 getFileHandle 이 그때 throw 하니
           한 덩어리 try 안에서 failed++ 가 돌았고, 그래서 scanOk 가 **영영 false** 였다.
           그 결과가 화면 위 빨간 띠였다 — "저장 폴더를 다 읽지 못해 일부 일정이
           올라가지 않았습니다". 실제로는 다 올라가고 있었다(사용자 신고 2026-09-22).
         → 두 가지를 가른다.
             · 파일이 없다      = 올릴 것이 없는 폴더다. 실패가 아니다. 그냥 넘어간다.
             · 파일은 있는데 못 읽는다 = 진짜 실패다. 이것만 센다.
           ⚠️ 오류 이름(NotFoundError)으로 가르지 않는다. 네이티브 폴더(native-fs)는
              Capacitor 오류를 그대로 던져서 이름이 다르다. **구조로** 가른다. */
      var sf = null;
      try { sf = await entry.getFileHandle('_session.json'); }
      catch (e) { continue; }                    // 세션 파일 없음 — 올릴 것이 없다
      try {
        var file = await sf.getFile();
        var data = JSON.parse(await file.text());
        if (!data.units || !data.units.length) continue;
        items.push({ type:'work', sortDate: entry.name.slice(0,10), data: {
          folderName: entry.name, apt: data.apt||'', date: data.date||entry.name.slice(0,10),
          units: data.units, totalUnits: data.units.length,
          totalPhotos: data.units.reduce(function(s,u){return s+(u.beforeCount||0)+(u.afterCount||0);},0),
          session: data
        }});
      } catch(e) { failed++; }                   // 파일은 있는데 못 읽거나 깨졌다 — 진짜 실패
    }
    items.scanFailed = failed;   // 배열에 얹는다 — 호출부를 바꾸지 않으면서 사실을 같이 넘긴다
    return items;
  }

  /* 한 작업을 올린다. 올리기를 큐에 넣었으면 true.
     force=true 면 ① 해시가 같아도 올리고 ② '서버가 더 최신' 가드도 건너뛴다.
       └ R1 복구 전용이다. 서버에 문서가 아예 없거나 정리로 휴지통에 간 경우라
         savedAt 비교로 막으면 복구가 그대로 막힌다. */
  function pushOne(uid, it, p, id, force){
    var h = hashOf(p);
    if (!force && hashUnchanged(uid, id, p, h)) return false;   // 변경 없음(옛 형식이면 조용히 갈아끼운다)
    var lsaved = localSavedOf(it);
    p.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
    p.editedBy = uid;
    p.savedAt = lsaved;
    p.deviceId = deviceId();      // ★ R3 — 어느 기기가 올렸는지. 정리가 이걸 본다
    p[HASH_FIELD] = h;            // ★ R4 — 서버가 들고 있는 내용의 지문(위 HASH_FIELD 주석 참고)
    gate(function () { return itemsCol().doc(id).get().then(function (snap) {
      var sd = (snap.exists && snap.data()) || null;
      var sv = (sd && sd.savedAt) || 0;
      if (serverNewer(sv, lsaved)) {
        /* 서버가 더 최신 = 그 사이 공유 상대가 고쳤다. 내 옛 값으로 덮지 않는다. */
        if (!force) {
          console.warn('[CloudSync] 서버가 최신 → 업로드 건너뜀(충돌 방지)', id);
          try { localStorage.setItem(hkey(uid, id), h); } catch (e) {}   // 매번 재확인하지 않도록
          return;
        }
        /* ☠️ 복구(force)인데 서버가 더 최신인 경우 — 되살리기만 하고 내용은 건드리지 않는다.
             여기서 p 를 통째로 올리면 상대가 고친 값이 내 옛 값으로 되돌아간다.
             복구가 해야 할 일은 '안 보이던 것을 다시 보이게' 지 '내 값으로 맞추기'가 아니다. */
        if (sd && (sd.cleanupTrashed || sd.trashed)) {
          return itemsCol().doc(id).update({
            trashed: false, cleanupTrashed: false,
            restoredAt: firebase.firestore.FieldValue.serverTimestamp()
          })
            .then(function () { try { localStorage.setItem(hkey(uid, id), h); } catch (e) {} })
            .catch(function (e) { console.warn('[CloudSync] 되살리기 실패', id, e && e.code); });
        }
        try { localStorage.setItem(hkey(uid, id), h); } catch (e) {}
        return;   // 서버가 멀쩡하고 더 최신이면 복구가 할 일이 없다
      }
      // ★ 자동정리로 휴지통에 갔던 작업이 로컬에 다시 있으면 = 오삭제 → 자동 복원
      if (sd && sd.cleanupTrashed) { p.trashed = false; p.cleanupTrashed = false; p.restoredAt = firebase.firestore.FieldValue.serverTimestamp(); }
      /* ★★ 2026-12-11 — 날짜를 원래 날짜로 되돌린 일정이 상대 폰에 안 보이던 문제 (사용자 신고)
         ☠️ 금 → 토 → 금 처럼 예전 날짜로 되돌리면 새 폴더 이름이 **옛 문서 이름과 똑같다.**
            그 옛 문서는 첫 번째 변경 때 trashed + movedTo 로 표시돼 있다. 여기서 merge 로 올리면
            내용만 바뀌고 trashed 는 그대로 남아 상대 달력에서 걸러진다. 그 사이 토요일 문서는
            '새 문서가 휴지통 상태'라 정리도 안 돼, 상대 폰에는 토요일만 남았다.
         → 로컬에 폴더가 있어 올리는 것이므로 '옮겨 감' 표시를 걷어 낸다.
         ⚠️ movedTo 가 있는 것만 — 사람이 직접 버린 일정(trashed 만 있음)은 건드리지 않는다. */
      if (sd && sd.trashed && sd.movedTo) {
        p.trashed = false; p.trashedAt = null;
        p.movedTo = firebase.firestore.FieldValue.delete();
        p.restoredAt = firebase.firestore.FieldValue.serverTimestamp();
      }
      return itemsCol().doc(id).set(p, { merge: true })
        .then(function () { try { localStorage.setItem(hkey(uid, id), h); } catch (e) {} })
        .catch(function (e) { console.warn('[CloudSync] 업로드 실패', id, e && e.code); });
      // (전체본 업로드는 pushFull로 일원화 — 해시 경합으로 인한 누락 방지)
    }).catch(function (e) { console.warn('[CloudSync] savedAt 확인 실패', id, e && e.code); }); });
    return true;
  }

  /* ★ G1 (2026-09-18) — 동기화가 '조용히' 멈추는 것을 막는다.
     ☠️ 여기가 한 달치 일정이 통째로 안 올라갈 수 있었던 자리다.
        자동 동기화는 언제나 silent 라, 저장 폴더가 안 잡혀 있으면 **아무 말 없이 그냥 돌아간다.**
        폴더 권한이 풀린 경우엔 배너가 뜨지만(state.js folderReconnectBanner), 폴더 핸들
        자체가 없으면 그 배너도 못 돈다. 사용자는 몇 달이고 모른 채 지낸다.
     → 성공 시각과 막힌 이유를 남기고, sync_watch.js 가 그걸 읽어 화면에 띄운다.
     ⚠️ 값 이름을 바꾸면 sync_watch.js 도 같이 고칠 것. */
  var OK_KEY = 'cloudSyncOkAt';        // 마지막으로 '실제로 스캔해서' 끝난 시각(ms)
  var WHY_KEY = 'cloudSyncBlocked';    // 막혀 있으면 그 이유, 되면 지운다
  function noteOk(){ try { localStorage.setItem(OK_KEY, String(Date.now())); localStorage.removeItem(WHY_KEY); } catch(e){} }
  function noteBlocked(why){ try { localStorage.setItem(WHY_KEY, why); } catch(e){} }

  /* ★ R4 (2026-09-18) — 자동으로 못 푼 불일치가 **며칠째** 남아 있으면 사람에게 말해야 한다.
     ☠️ R4 는 대부분을 스스로 고치지만, 로컬 폴더가 아예 없는 작업(기기를 바꿨거나 폴더가
        덜 넘어온 경우)은 아무리 다시 시도해도 반영되지 않는다. 그걸 조용히 두면
        '팀원과 다른 일정'이 그대로 굳는다. 처음 본 시각을 남겨 며칠째인지 셀 수 있게 한다.
     ⚠️ 0 이 되면 시각까지 지운다 — 안 그러면 한 번 났던 경고가 영영 안 꺼진다. */
  var STUCK_N_KEY = 'cloudSyncStuckN';
  var STUCK_AT_KEY = 'cloudSyncStuckSince';
  function noteStuck(n){
    try {
      if (!n) { localStorage.removeItem(STUCK_N_KEY); localStorage.removeItem(STUCK_AT_KEY); return; }
      localStorage.setItem(STUCK_N_KEY, String(n));
      if (!localStorage.getItem(STUCK_AT_KEY)) localStorage.setItem(STUCK_AT_KEY, String(Date.now()));
    } catch (e) {}
  }
  CloudSync.status = function(){
    var okAt = 0, why = '', sn = 0, sat = 0;
    try { okAt = parseInt(localStorage.getItem(OK_KEY) || '0', 10) || 0; } catch(e){}
    try { why = localStorage.getItem(WHY_KEY) || ''; } catch(e){}
    try { sn = parseInt(localStorage.getItem(STUCK_N_KEY) || '0', 10) || 0; } catch(e){}
    try { sat = parseInt(localStorage.getItem(STUCK_AT_KEY) || '0', 10) || 0; } catch(e){}
    return { okAt: okAt, blocked: why, days: okAt ? Math.floor((Date.now() - okAt) / 86400000) : -1,
             stuck: sn, stuckDays: sat ? Math.floor((Date.now() - sat) / 86400000) : -1 };
  };

  // ── 핵심 동기화: 업로드(변경분) + 삭제 반영 ──
  var _syncing = false;
  var _lastRun = null;      // 마지막 동기화 결과 { scanned, changed, repaired, ghosts, ... } — resync 가 읽는다
  /* opts.fullCompare — 12시간을 기다리지 않고 지금 당장 서버와 전체 대조한다('다시 맞추기') */
  async function syncAll(silent, opts){
    opts = opts || {};
    if (!loggedIn()) { noteBlocked('login'); if (!silent && typeof showToast==='function') showToast('먼저 로그인해주세요','err'); return; }
    if (_syncing) return;
    if (typeof photoFolderHandle === 'undefined' || !photoFolderHandle) {
      noteBlocked('folder');   // ★ G1 — 조용히 돌아가되, 돌아갔다는 사실은 남긴다
      if (!silent && typeof showToast==='function') showToast('저장 폴더를 먼저 연결해주세요','err'); return;
    }
    _syncing = true;
    var uid = Cloud.user.uid;
    try {
      var items = await scanLocalItems();   // 실패 시 throw → 아래 catch (삭제 반영 안 함)
      /* ★ R2 — 폴더 하나라도 못 읽었으면 '부분 스캔'이다. 지우는 일도, 기준선 갱신도 하지 않는다 */
      var scanFailed = items.scanFailed || 0;
      var scanOk = (scanFailed === 0);
      if (!scanOk) console.warn('[CloudSync] 폴더 ' + scanFailed + '개를 못 읽었습니다 → 정리·기준선 갱신 건너뜀');
      var currentIds = [];
      var byId = {};            // id -> item (R1 복구에서 다시 올릴 때 쓴다)
      var pushedNow = {};       // ★ R4 — 이번 실행에서 이미 올리기로 한 id (중복 업로드 방지)
      var writes = 0, badDates = 0;
      items.forEach(function(it){
        var p = toPayload(it);
        if (!p.workId || !p.date) return;
        if (badDate(p.date)) {
          badDates++;
          console.warn('[CloudSync] 날짜 형식이 달라 올리지 않습니다 — 팀원에게 안 보입니다', p.workId, p.date);
          return;
        }
        var id = safeId(p.workId);
        currentIds.push(id);
        byId[id] = it;
        pushFull(uid, it, p, id);   // ★ 전체본은 items 해시와 무관하게 항상 검사
        // 가져오기(claim) 예약이 있고 이 작업이 그 일정과 일치하면 → 원본을 가져감 표시
        try {
          var _pc = window._pendingTakeClaim;
          if (_pc && p.date === _pc.date && (p.apt||'') === (_pc.apt||'') && p.workId !== _pc.workId) {
            if (window.CloudShare && CloudShare.markClaimed) CloudShare.markClaimed(_pc.ownerUid, _pc.workId);
            window._pendingTakeClaim = null;
          }
        } catch(e){}
        /* ★ R4 — 이번 실행에서 이미 올리기로 한 것은 내용 대조에서 다시 보지 않는다.
           안 보면 '다시 맞추기'(해시를 전부 비운다)에서 전 작업이 두 번씩 올라간다. */
        if (pushOne(uid, it, p, id, false)) { writes++; pushedNow[id] = 1; }
      });
      // ★ "클라우드 실제 문서 ↔ 로컬 폴더" 대조 (2026-07-24)
      //    ⚠️ 2026-09-18 부터 이 대조는 **지우지 않는다.** 두 가지에만 쓴다:
      //       ① R1 자가복구 — 로컬엔 있는데 서버엔 없는 작업을 찾아 다시 올린다
      //       ② 유령 문서 개수 세기(로그·진단용)
      //    지우는 일은 사용자가 작업을 삭제할 때 trashWorkItem 이 한다 — 사람이 시킨 것만.
      /* ★ 2026-09-22 R2 보강 — '못 읽은 폴더 수'만 믿지 않는다.
         ☠️ 폴더 권한이 도중에 풀리면 폴더가 **전부 비어 보인다.** 그러면 실패 수는 0 인데
            건수만 뚝 떨어진다. 실패 수로만 판정하면 그 빈 목록이 기준선으로 굳어
            다음번 안전장치가 그 깎인 숫자와 비교하게 된다(스스로 헐거워지는 톱니).
         → 지난번 기준선보다 절반 아래로 떨어졌으면 그것도 부분 스캔으로 본다.
         ⚠️ 4건 미만에서는 보지 않는다 — 실제로 지우고 줄어든 경우와 구분이 안 된다. */
      try {
        var _prev = getSyncedIds(uid);
        if (_prev.length >= 4 && currentIds.length < _prev.length * 0.5) {
          console.warn('[CloudSync] 부분 스캔 의심(로컬 ' + currentIds.length +
                       ' < 지난번 ' + _prev.length + ') → 정리·기준선 갱신 건너뜀');
          scanOk = false;
        }
      } catch (e) {}

      var curSet = {}; currentIds.forEach(function(i){ curSet[i]=1; });
      var repaired = 0, ghosts = 0;
      var diverged = 0, stuck = 0;   // ★ R4 — 내용이 다른 것 / 상대 수정을 못 받은 것
      var moved = 0;                 // ★ 2026-11-16 — 날짜를 옮기고 남은 옛 문서를 정리한 수
      /* ⚠️ 이 블록은 이제 '지우는 곳'이 아니라 **'빠진 것을 찾아 메우는 곳'(R1)** 이다.
           자동 삭제는 2026-09-18 에 껐다 — 아래 긴 주석 참고. */
      if (currentIds.length > 0 && scanOk) {
        try {
          /* ★ 2026-08-13 읽기량 절감
             기존엔 동기화할 때마다 itemsCol().get() 으로 내 작업 문서를 '전부' 읽었다.
             작업 100개면 1회 100읽기이고, 저장할 때마다(2.5초 디바운스)·앱 복귀할 때마다 돌아
             Firestore 읽기 할당량을 가장 많이 먹는 지점이었다.

             바꾼 방식:
               · 평소(자동 동기화) = 변경분 대조. 지난번 목록(cloudSyncedIds)에 있었는데
                 지금 로컬에 없는 것만 후보로 삼고, 그 후보만 1건씩 읽어 확인한다.
                 삭제된 작업이 없으면 읽기 0.
               · 전체 대조 = 사용자가 직접 '동기화'를 누르거나(!silent), 마지막 전체 대조가
                 12시간 지났을 때만. 다른 기기에서 생긴 유령 문서는 여기서 걸러진다.
             → 평소 읽기는 0에 수렴하고, 권위적 정리 능력은 그대로 유지된다. */
          var FULL_EVERY_MS = 12 * 60 * 60 * 1000;
          var _lastFullKey = 'cloudSyncLastFull_' + uid;
          var _lastFull = 0;
          try { _lastFull = parseInt(localStorage.getItem(_lastFullKey) || '0', 10) || 0; } catch (e) {}
          /* opts.fullCompare — '다시 맞추기' 는 12시간을 기다릴 수 없다. R1 복구가 이 갈래에만
             있으므로 지금 당장 전체 대조를 돌린다. */
          var doFull = (!silent) || opts.fullCompare || ((Date.now() - _lastFull) > FULL_EVERY_MS);

          var delIds = [];
          if (doFull) {
            var cloudSnap = await itemsCol().get();
            var cloudWork = 0;   // 클라우드의 정상 '작업' 문서 수(수동/휴지통/claim 제외)
            var cloudHas = {};   // ★ R1 — 서버에 '멀쩡히' 있는 문서 id
            var cloudHash = {};  // ★ R4 — 그 문서가 들고 있다고 말하는 내용 지문
            var cloudSaved = {}; // ★ R4 — 그 문서의 저장시각(내가 못 받은 상대 수정 찾기)
            var legacy = [];     // 기기 식별자가 없는 옛 문서(조건부로만 정리한다)
            var orphans = [];    // ★ 2026-11-16 — 서버에만 있는 내 문서(날짜 옮긴 흔적인지 아래에서 본다)
            cloudSnap.forEach(function (doc) {
              var id = doc.id;
              var d = doc.data() || {};
              var isWork = !(d.manual || String(d.workId || id).indexOf('m_') === 0);
              if (isWork && !d.trashed && !d.claimedBy) cloudWork++;
              /* ★ R1 — 정리로 휴지통에 간 것(cleanupTrashed)은 '있다'로 치지 않는다.
                 사람이 손으로 버린 것(trashed 만 있고 cleanupTrashed 없음)은 그대로 존중한다. */
              /* ★ 2026-12-11 — '옮겨 감' 표시된 문서인데 로컬에 같은 이름 폴더가 있다
                   = 원래 날짜로 되돌린 일정. 있다로 치면 영영 다시 안 올라간다. */
              if (!d.cleanupTrashed && !(d.trashed && d.movedTo && curSet[id])) cloudHas[id] = 1;
              cloudHash[id] = d[HASH_FIELD] || '';
              cloudSaved[id] = d.savedAt || 0;
              if (curSet[id]) return;                                              // 로컬에 있음 → 유지
              if (d.manual || String(d.workId || id).indexOf('m_') === 0) return;  // 수동 일정 보존
              if (d.trashed) return;                                               // 휴지통 보존
              if (d.claimedBy) return;                                             // 가져가기 처리중 보존
              if (!d.deviceId || d.deviceId === deviceId()) orphans.push(id);
              /* ★ R3 — 다른 기기가 올린 문서는 건드리지 않는다.
                 기기 A·B 가 서로의 작업을 치워 버리고, 치운 쪽만 해시를 지우는 바람에
                 어느 쪽도 다시 안 올리는 상태(영구 누락)가 여기서 만들어졌다. */
              if (d.deviceId && d.deviceId !== deviceId()) return;
              if (!d.deviceId) { legacy.push(id); return; }                        // 옛 문서 → 아래에서 조건부
              delIds.push(id);                                                     // 내 기기가 올린 찌꺼기
            });
            /* ★ 옛 문서(기기 식별자 없음) — 스캔이 온전하고 로컬이 서버 작업수의 90% 이상일 때만 정리.
               유령 문서를 없애는 능력은 남기되, 폴더가 덜 잡힌 상태에서 지우는 사고를 막는다.
               한 번 다시 올라간 문서부터는 식별자가 박히므로 이 갈래는 저절로 줄어든다. */
            if (legacy.length) {
              if (cloudWork >= 4 && currentIds.length < cloudWork * 0.9) {
                console.warn('[CloudSync] 옛 문서 ' + legacy.length + '건 — 로컬이 ' +
                             currentIds.length + '/' + cloudWork + ' 라 정리 보류');
              } else {
                legacy.forEach(function (id) { delIds.push(id); });
              }
            }
            // ★★ 안전장치(2026-07-28): 로컬 스캔이 클라우드 작업수의 절반도 안 되면 = 폴더가 덜 읽힌 '부분 스캔' 의심
            //    → 파괴적 정리를 통째로 건너뜀. (앱 복귀/콜드스타트 순간 부분 스캔이 멀쩡한 작업을 휴지통으로 보내는 사고 방지)
            if (cloudWork >= 4 && currentIds.length < cloudWork * 0.5) {
              console.warn('[CloudSync] 부분 스캔 의심(로컬 ' + currentIds.length + ' < 클라우드작업 ' + cloudWork + ') → 정리 건너뜀');
              delIds = [];
            }

            /* ★★ R1 (2026-09-18) — 근본 대책: 빠진 것을 찾아 스스로 메운다.
               ☠️ 업로드 여부를 로컬 해시로만 판단하는 한, 서버 문서가 어떤 이유로든 없어지면
                  그 일정은 영영 다시 안 올라간다. 여기가 그 고리를 끊는 자리다.
               ⭐ 비용 0 — 바로 위에서 서버 문서를 이미 전부 읽었다. 그 목록을 '지울 것 찾기'에만
                  쓰고 있었는데, 같은 목록으로 반대쪽(로컬엔 있는데 서버엔 없는 것)도 알 수 있다.
               → 해시를 지우고 그 자리에서 다시 올린다. 12시간마다 도는 이 대조가 곧 자가복구다. */
            /* ★★ 2026-11-16 — 날짜를 옮긴 일정의 옛 문서 정리 (정리 대기 목록이 생기기 전에 남은 것)
               날짜를 바꾸면 폴더 이름의 날짜만 바뀌고 꼬리(_1731…)는 그대로다(calendar.js 날짜 변경).
               그래서 「서버에만 있는 문서」의 꼬리가 지금 로컬의 **한 작업과만** 정확히 같고,
               그 작업의 새 문서가 서버에 멀쩡히 있으면 = 옮겨 간 일정의 옛 문서다.
               ⚠️ 이건 꺼 둔 자동 정리(없어 보이니 지운다)와 다르다. '없어서'가 아니라
                  '옮겨 간 곳이 로컬과 서버 양쪽에 있어서' 정리한다. 부분 스캔이어도 잘못 지울 수 없다 —
                  못 읽은 폴더는 짝이 안 생길 뿐이다.
               ⚠️ 꼬리 일치는 그대로이거나, 같은 날 이름이 겹쳐 '-2' 같은 번호가 붙은 경우만 인정한다.
               ⚠️ 짝이 둘 이상이면 손대지 않는다. */
            try {
              var _tail = function (x) { var m = /^\d{4}-\d{2}-\d{2}(_.+)$/.exec(String(x)); return m ? m[1] : ''; };
              var _byTail = {};
              currentIds.forEach(function (cid) {
                var t = _tail(cid); if (!t) return;
                var base = t.replace(/-\d+$/, '');
                [t, base].forEach(function (k) { (_byTail[k] = _byTail[k] || []).indexOf(cid) < 0 && _byTail[k].push(cid); });
              });
              for (var oi = 0; oi < orphans.length; oi++) {
                var oid = orphans[oi], ot = _tail(oid);
                if (!ot || ot.length < 6) continue;
                var cands = (_byTail[ot] || []).filter(function (cid) {
                  if (cid === oid || cid.slice(0, 10) === oid.slice(0, 10)) return false;
                  var ct = _tail(cid);
                  return ct === ot || new RegExp('^' + ot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-\\d+$').test(ct);
                });
                if (cands.length !== 1 || !cloudHas[cands[0]]) continue;
                if (await markMoved(uid, oid, cands[0])) moved++;
              }
              if (moved) console.warn('[CloudSync] 날짜를 옮기고 남은 옛 문서 ' + moved + '건을 정리했습니다');
            } catch (e) { console.warn('[CloudSync] 옮긴 일정 정리 실패(스킵)', e); }

            var missing = currentIds.filter(function (id) { return !cloudHas[id]; });
            missing.forEach(function (id) {
              var it = byId[id]; if (!it) return;
              try { localStorage.removeItem(hkey(uid, id)); } catch (e) {}
              try { localStorage.removeItem(fkey(uid, id)); } catch (e) {}
              var p2 = toPayload(it);
              pushFull(uid, it, p2, id);
              if (pushOne(uid, it, p2, id, true)) repaired++;
            });
            if (repaired) console.warn('[CloudSync] 서버에 없던 일정 ' + repaired + '건을 다시 올렸습니다');

            /* ★★ R4 (2026-09-18) — 있는데 '다른' 것. R1 이 못 보던 절반이다.
               R1 은 문서가 **있는지**만 본다. 있는데 내용이 어긋난 문서는 영원히 그대로다.
               여기서 두 가지를 따로 본다 — 원인이 반대라 처방도 반대이기 때문이다.

                 (a) 내 올리기가 반영되지 않았다   → 서버 지문 ≠ 지금 로컬 지문
                     대표 사례: 충돌 가드가 '서버가 최신'이라 건너뛰면서 **해시를 써 버린** 경우.
                     그 순간부터 로컬 ≠ 서버인데 시스템은 '동기화됨'으로 표시한다.
                     처방: 로컬 해시만 지운다. **강제로 올리지 않는다** — 평소 경로(pushOne)가
                           savedAt 가드를 그대로 지나며 올려야 상대 수정을 덮지 않는다.

                 (b) 상대 수정을 내가 못 받았다     → 서버 savedAt 이 내 로컬보다 뚜렷이 최신
                     대표 사례: applyCloudEditToLocal 이 3회 실패해 포기된 작업.
                     이건 올려서 해결되는 게 아니라 **받아와야** 풀린다. 그대로 올리면
                     상대 수정이 되돌아간다.
                     처방: 반영을 다시 시도하게 한다(CloudShare.retryApply).
                           그게 성공하면 로컬 savedAt 이 올라가 다음 업로드로 저절로 수렴한다.

               ⚠️ (b) 는 '방금 상대가 고쳤고 아직 반영 중'일 수도 있다. 그건 정상이다.
                  그래서 어느 정도 묵은 것만 센다(SETTLE_MS). */
            var SETTLE_MS = 10 * 60 * 1000;
            var RETRY_MAX = 5, retryN = 0;
            currentIds.forEach(function (id) {
              if (!cloudHas[id]) return;              // 없는 것은 위(R1)에서 이미 처리했다
              var it = byId[id]; if (!it) return;
              var lsv = localSavedOf(it);
              /* (b) 먼저 본다 — 서버가 더 최신이면 올리기가 아니라 받아오기가 답이다 */
              if (serverNewer(cloudSaved[id], lsv) && (Date.now() - cloudSaved[id]) > SETTLE_MS) {
                stuck++;
                /* ⚠️ 한 번에 몇 건만 시도한다. applyCloudEditToLocal 은 성공하면 그 달의
                   캐시를 버리고 달력을 다시 그린다 — 수십 건을 한꺼번에 부르면 앱이 멎는다.
                   12시간마다 도는 대조라 남은 것은 다음 차례에 이어서 풀린다. */
                if (retryN < RETRY_MAX) {
                  retryN++;
                  try {
                    var wid = (it.data && it.data.folderName) || id;
                    if (window.CloudShare && CloudShare.retryApply) CloudShare.retryApply(wid);
                  } catch (e) {}
                }
                return;
              }
              /* (a) 지문 비교. 지문이 아직 없는 옛 문서는 건너뛴다 —
                 다음 업로드에서 자연히 붙으므로 여기서 헛쓰기를 만들 이유가 없다. */
              if (pushedNow[id]) return;              // 이번 실행에서 이미 올리는 중
              var have = cloudHash[id];
              if (!have) return;
              var p2 = toPayload(it);
              if (hashOf(p2) === have) return;        // 같다
              diverged++;
              try { localStorage.removeItem(hkey(uid, id)); } catch (e) {}
              pushFull(uid, it, p2, id);
              pushOne(uid, it, p2, id, false);
            });
            if (diverged) console.warn('[CloudSync] 서버 내용이 다른 일정 ' + diverged + '건 → 다시 올립니다');
            if (stuck) console.warn('[CloudSync] 상대 수정을 아직 못 받은 일정 ' + stuck + '건 → 반영을 다시 시도합니다');
            noteStuck(stuck);

            try { localStorage.setItem(_lastFullKey, String(Date.now())); } catch (e) {}
            console.log('[CloudSync] 전체 대조 수행(클라우드 ' + cloudSnap.size + '건 읽음)');
          } else {
            // ── 변경분 대조: 지난번엔 있었는데 지금 로컬에 없는 것만 후보 ──
            var prevIds = getSyncedIds(uid);
            var cand = prevIds.filter(function (id) { return !curSet[id]; });
            // 같은 취지의 부분 스캔 가드(클라우드 수 대신 '지난번 로컬 수'와 비교 → 읽기 0)
            if (prevIds.length >= 4 && currentIds.length < prevIds.length * 0.5) {
              console.warn('[CloudSync] 부분 스캔 의심(로컬 ' + currentIds.length + ' < 지난번 ' + prevIds.length + ') → 정리 건너뜀');
              cand = [];
            }
            for (var ci = 0; ci < cand.length; ci++) {
              var cid = cand[ci];
              if (String(cid).indexOf('m_') === 0) continue;    // 수동 일정은 로컬 폴더가 없으므로 대상 아님
              var dsnap = await itemsCol().doc(cid).get();      // 후보만 1건씩 확인
              if (!dsnap.exists) continue;
              var dd = dsnap.data() || {};
              if (dd.manual || String(dd.workId || cid).indexOf('m_') === 0) continue;
              if (dd.trashed) continue;
              if (dd.claimedBy) continue;
              if (dd.deviceId && dd.deviceId !== deviceId()) continue;   // ★ R3 — 다른 기기 것은 안 건드린다
              delIds.push(cid);
            }
            if (cand.length) console.log('[CloudSync] 변경분 대조: 후보 ' + cand.length + '건만 읽음');
          }
          /* ☠️☠️ 2026-09-18 — 자동 삭제를 끈다. 이 앱에서 일정이 사라지는 유일한 자동 경로였다.
             실제로 일어난 일: 팀원 폰에서 **한 달치 일정이 통째로** 이 정리에 쓸려 휴지통으로
             갔고(공유 휴지통에서 확인됨), 팀 달력에서 그만큼이 비어 보였다.

             왜 껐나 — 손익이 맞지 않는다.
               · 이 정리가 막는 것은 **유령 문서**다. 로컬에서 지운 작업의 서버 문서가 남아
                 팀원 달력에 계속 보이는 것 — 보기 싫을 뿐 잃는 것은 없다.
               · 이 정리가 잘못 돌면 **멀쩡한 일정이 사라진다.** 그건 되돌리기 전까지 일이 막힌다.
               · 게다가 유령은 원래 사용자가 작업을 지울 때 trashWorkItem 이 처리한다.
                 이 정리는 그게 실패한 드문 경우를 위한 그물이었는데, 그물이 물고기보다 컸다.

             ⚠️ 판정은 그대로 돌린다 — 로그와 진단에 쓰고, R1 자가복구가 같은 대조를 쓴다.
                쓰기만 하지 않는다.
             ⚠️ 유령이 실제로 문제가 되면, 목록을 보여주고 사람이 누르는 방식으로 되살릴 것.
                자동으로는 다시 켜지 말 것. */
          if (delIds.length) {
            ghosts = delIds.length;
            console.warn('[CloudSync] 서버에만 있는 작업 ' + ghosts + '건 — 자동으로 지우지 않습니다');
          }
          delIds = [];
        } catch (e) { console.warn('[CloudSync] 서버 대조 실패(스킵)', e && e.code); }
      }
      /* ★ R2 — 부분 스캔일 때 기준선을 낮추면, 다음번 '절반 미만' 안전장치가 이미 깎인 숫자와
         비교하게 된다(안전장치가 스스로 헐거워지는 톱니). 온전할 때만 갱신한다. */
      if (scanOk) setSyncedIds(uid, currentIds);
      if (badDates) console.warn('[CloudSync] 날짜 형식이 어긋난 작업 ' + badDates + '건 — 팀원에게 안 보입니다');
      /* ⚠️ 2026-09-22 — 부분 스캔이어도 **올림 자체는 된 것**으로 친다.
           못 읽은 폴더가 하나 있다고 해서 올라간 것까지 없던 일이 되지는 않는다.
           예전에는 여기서 blocked 로 남겨 두는 바람에 '며칠째 안 올라갔습니다' 경고까지
           뒤따라 떴다(okAt 이 갱신되지 않으니 날짜가 계속 쌓였다).
         ⚠️ 다만 기준선 갱신과 파괴적 정리는 그대로 건너뛴다(위 R2). 그게 원래 목적이었다.
         ⚠️ 못 읽은 폴더 수는 _lastRun.scanFailed 로 남아 '다시 맞추기' 결과에 나온다.
            화면 위에 띠를 띄우지는 않는다 — 사용자가 할 수 있는 일이 없는 경고다. */
      noteOk();
      _lastRun = { scanned: items.length, changed: writes, repaired: repaired,
                   scanFailed: scanFailed, badDates: badDates, ghosts: ghosts,
                   diverged: diverged, stuck: stuck, moved: moved };
      /* ⚠️ '휴지통정리' 항목은 뺐다 — 자동 삭제를 끈 뒤로 언제나 0 이라 읽는 사람을 헷갈리게 한다.
           대신 repaired(다시 올린 것)·ghosts(서버에만 있는 것)를 남긴다. */
      console.log('[CloudSync] 동기화: 총 ' + items.length + '건, 변경 ' + writes +
                  ', 복구 ' + repaired + ', 내용불일치 ' + diverged + ', 못받음 ' + stuck +
                  ', 서버에만 ' + ghosts);
      try { if (window.Diag) Diag.noteSync({ scanned: items.length, changed: writes, removed: 0 }); } catch (e) {}
      /* ★ 2026-11-16 — 날짜 옮긴 일정의 정리 대기 목록. 이번 실행에서 올린 새 문서가 큐에서
           빠진 뒤에 본다(안 기다리면 '아직 안 보임'으로 한 바퀴를 헛돈다). 화면은 붙잡지 않는다. */
      try { gateIdle(60000).then(function () { CloudSync.processPendingRetires(); }); } catch (e) {}
      /* 2026-09-07 — 동기화는 사용자가 시킨 일이 아니고 건수도 쓸모가 없다. 로그만 남긴다 */
    } catch (e) {
      console.warn('[CloudSync] 동기화 오류', e);
      noteBlocked((e && e.message === 'NO_FOLDER') ? 'folder' : 'error');
      if (!silent && typeof showToast==='function') showToast('동기화 오류: ' + (e && e.message), 'err');
    } finally {
      _syncing = false;
    }
  }

  /* 올리기 큐(gate)가 다 빠질 때까지 기다린다.
     ⚠️ syncAll 은 업로드를 큐에 넣기만 하고 끝난다 — 거기서 바로 '끝났다'고 알리면 거짓말이 된다.
        다시 맞추기는 사용자가 결과를 기다리는 일이라 실제로 끝날 때까지 본다.
     ⚠️ 상한을 둔다. 통신이 막히면 영영 안 끝나는데, 화면을 영영 붙잡아 둘 수는 없다. */
  function gateIdle(maxMs){
    var t0 = Date.now();
    return new Promise(function (res) {
      (function tick(){
        if (_gateRun === 0 && _gateQ.length === 0) { res(true); return; }
        if (Date.now() - t0 > (maxMs || 120000)) { res(false); return; }
        setTimeout(tick, 200);
      })();
    });
  }

  /* ★ 2026-09-18 — 서버와 다시 맞추기 (스케줄 탭 머리줄 버튼)
     ☠️ 왜 'fullSync' 로는 안 되는가
        업로드 여부를 로컬 해시(cloudSyncHash_)로만 판단하고 **서버에 그 문서가 실제로
        있는지는 보지 않는다**(위 hashUnchanged). 그래서 어떤 이유로든 서버 문서가
        사라지면(권위적 정리, 기기 교체, 폴더 연결이 덜 잡힌 채로 돈 동기화 …)
        그 일정은 해시 때문에 **영영 다시 안 올라간다**.
        팀원이 나갔다 들어왔는데 일정이 일부만 보이는 증상의 뿌리가 이것이다 —
        팀 가입/탈퇴는 구독만 건드릴 뿐, 없는 문서를 만들어 주지는 않는다.
     → 해시를 통째로 버리고 전 작업을 다시 대조·업로드한다. 이미 서버에 있고 내용이 같으면
        savedAt 비교에서 걸러지므로 헛쓰기는 크지 않다.
     ⚠️ 지우는 일은 일어나지 않는다 — 자동 삭제 자체를 껐다(2026-09-18). */
  CloudSync.resync = async function () {
    if (!loggedIn()) return { ok: false, why: '로그인이 필요합니다' };
    if (typeof photoFolderHandle === 'undefined' || !photoFolderHandle) {
      return { ok: false, why: '저장 폴더를 먼저 연결해주세요' };
    }
    var uid = Cloud.user.uid;
    var cleared = 0;
    try {
      var pre = ['cloudSyncHash_' + uid + '_', 'cloudFullHash_' + uid + '_'];
      var kill = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k) continue;
        for (var j = 0; j < pre.length; j++) if (k.indexOf(pre[j]) === 0) { kill.push(k); break; }
      }
      kill.forEach(function (k) { try { localStorage.removeItem(k); cleared++; } catch (e) {} });
      /* 지난번 목록도 비운다 — 안 비우면 다음 자동 동기화가 '로컬이 줄었다'고 오해할 수 있다 */
      try { localStorage.removeItem(idsKey(uid)); } catch (e) {}
    } catch (e) { console.warn('[CloudSync] 해시 비우기 실패', e); }

    _lastRun = null;
    await syncAll(true, { fullCompare: true });
    var done = await gateIdle(180000);
    var r = _lastRun || { scanned: 0, changed: 0 };
    return { ok: true, cleared: cleared, scanned: r.scanned, changed: r.changed,
             repaired: r.repaired || 0, diverged: r.diverged || 0, stuck: r.stuck || 0,
             scanFailed: r.scanFailed || 0, finished: done };
  };

  // ── 디바운스 자동 동기화 ──
  var _debTimer = null;
  CloudSync.autoSync = function(){
    if (!loggedIn()) return;
    clearTimeout(_debTimer);
    _debTimer = setTimeout(function(){ syncAll(true); }, 2500);
  };
  CloudSync.fullSync = function(){ return syncAll(false); };

  /* 달력 월 로드 피기백(즉시 반영용, 변경분만)
     ★★ 2026-09-18 — 여기 있던 업로드 코드를 **통째로 지우고 pushOne 을 부른다.**
     ☠️ 왜: 같은 문서를 쓰는 코드가 둘이었고, 이미 갈라져 있었다.
          · pushOne 은 deviceId 를 찍는데 여기는 안 찍었다 → 달력을 먼저 연 작업은
            '기기 식별자 없는 옛 문서'로 만들어져 자가복구·정리 판정이 어긋났다.
          · pushOne 은 자동정리로 휴지통에 간 문서를 되살리는데 여기는 안 했다.
          · 내용 지문(syncHash)·시계 방어도 여기에는 없었다 — 새로 넣으면 또 두 벌이 된다.
        업로드 경로가 둘이면 **언제 어느 쪽을 탔는지에 따라 서버 문서가 달라진다.**
        사용자가 잡으라고 한 바로 그 문제의 한 원인이라 하나로 합친다.
     ⚠️ 동작은 그대로다 — pushOne 이 예전 이 자리의 가드를 이미 전부 갖고 있다
        (해시 비교 → 1건 읽기 → savedAt 비교 → merge 저장). */
  CloudSync.pushWorkItems = function (calItems) {
    if (!loggedIn() || !Array.isArray(calItems)) return;
    var uid = Cloud.user.uid;
    calItems.filter(function(it){ return it && it.type === 'work' && it.data; }).forEach(function(it){
      try {
        var p = toPayload(it);
        if (!p.workId || !p.date || badDate(p.date)) return;   // ★ F4 — 형식이 어긋나면 올려도 안 보인다
        var id = safeId(p.workId);
        // 가져오기(claim) 예약이 있고 이 작업이 그 일정과 일치하면 → 원본을 가져감 표시
        try {
          var _pc = window._pendingTakeClaim;
          if (_pc && p.date === _pc.date && (p.apt||'') === (_pc.apt||'') && p.workId !== _pc.workId) {
            if (window.CloudShare && CloudShare.markClaimed) CloudShare.markClaimed(_pc.ownerUid, _pc.workId);
            window._pendingTakeClaim = null;
          }
        } catch(e){}
        pushFull(uid, it, p, id);   // ★ 전체본 업로드 (items 해시와 별개 - 경합 누락 방지)
        pushOne(uid, it, p, id, false);
      } catch(e){}
    });
  };

  // ── 단일 작업 즉시 삭제(휴지통) ──
  //   삭제 시 syncAll의 자동정리(부분스캔/빈스캔 가드로 건너뛸 수 있음)에 의존하지 않고
  //   해당 작업 문서 하나만 곧바로 휴지통 처리 → 작업 수가 적은 공유작업자도 즉시 반영됨.
  /* ★ 2026-09-18 — 날짜를 바꿔 폴더 이름이 바뀐 뒤, 옛 문서를 치운다.
     ☠️ 왜 필요한가
        날짜 변경은 사실상 '새 폴더 생성 + 옛 폴더 삭제'다. 그런데 클라우드 쪽은
        calendar.js 가 일부러 cloud:false 로 남겨 둔다(옛 문서를 먼저 지우면 새 문서가
        올라가기 전까지 상대 화면에서 그 일정이 잠깐 사라지기 때문).
        그 뒷정리를 **자동 정리(스캔 대조)에 맡기고 있었는데**, 2026-09-18 에 그걸 껐다.
        그대로 두면 상대 화면에 옛 날짜·새 날짜 두 곳에 뜬 채로 영영 남는다.
     ⭐ 이건 자동 정리와 다르다. 스캔 결과로 '없는 것 같으니 지운다'고 추측하는 게 아니라,
        사용자가 **날짜를 바꿨다고 분명히 시킨 일**의 뒷정리다. 대상도 문서 하나로 특정된다.
     ⚠️ 순서를 지킨다 — **새 문서가 서버에 보인 뒤에** 옛 것을 치운다. 반대로 하면
        상대 화면에서 그 일정이 잠깐 사라졌다 나타난다(원래 cloud:false 로 둔 이유).
     ⚠️ 새 문서가 끝내 안 보이면 아무것도 지우지 않는다. 두 개가 보이는 건 고칠 수 있지만
        둘 다 없어지는 건 못 고친다. */
  /* ★★ 2026-11-16 — 날짜를 옮긴 일정이 상대 폰 옛 날짜에 계속 남던 문제 (사용자 신고)
     ☠️ 원인: 위 방식은 '새 문서가 보일 때까지' 2.5초 × 12번(30초)만 기다리고 포기했다.
        그런데 새 문서를 올리는 syncAll 은 모든 폴더의 _session.json(썸네일 포함)을 다 읽고 나서야
        올린다 — 작업이 많으면 그것만 30초를 넘는다. 이미 동기화가 돌고 있으면 그 요청은
        건너뛰고(_syncing), 앱이 백그라운드로 가면 타이머도 멈춘다.
        포기한 옛 문서는 자동 정리가 꺼져 있어(2026-09-18) **영원히** 남았다.
     → 세 겹으로 막는다.
        ① 호출부(calendar.js)가 새 문서를 그 자리에서 바로 올린다(CloudSync.pushSession) — 스캔을 기다리지 않는다
        ② 할 일을 localStorage 「정리 대기 목록」에 먼저 적는다. 30초 안에 못 끝내도 목록은 남고,
           다음 syncAll 이 끝날 때마다 다시 시도한다. 끝난 것만 목록에서 지운다
        ③ 이 장치가 없던 시절에 이미 남은 옛 문서는 전체 대조(syncAll)에서 폴더 이름 꼬리로 찾아 정리한다
     ⚠️ 순서는 그대로 — 새 문서가 서버에 보인 뒤에만 옛 것을 치운다.
     ⚠️ 옛 문서는 지우지 않고 trashed + movedTo 로 표시한다. movedTo 가 있으면 공유 휴지통에도 안 나온다
        (지운 게 아니라 옮긴 것이므로). */
  function rkey(uid){ return 'cloudRetirePending_' + uid; }
  function getRetires(uid){
    try { var a = JSON.parse(localStorage.getItem(rkey(uid)) || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function setRetires(uid, a){
    try {
      if (a.length) localStorage.setItem(rkey(uid), JSON.stringify(a.slice(-50)));
      else localStorage.removeItem(rkey(uid));
    } catch (e) {}
  }
  function addRetire(uid, o, n){
    var a = getRetires(uid).filter(function (x) { return x && x.o !== o; });
    a.push({ o: o, n: n, at: Date.now() });
    setRetires(uid, a);
  }
  function dropRetire(uid, o){
    setRetires(uid, getRetires(uid).filter(function (x) { return x && x.o !== o; }));
  }
  /* 옛 문서를 '옮겨 감'으로 표시. 끝났으면(표시했거나 문서가 이미 없으면) true */
  function markMoved(uid, oldWorkId, newWorkId){
    var id = safeId(oldWorkId);
    return itemsCol().doc(id).update({
      trashed: true,
      trashedAt: firebase.firestore.FieldValue.serverTimestamp(),
      trashedBy: uid,
      movedTo: String(newWorkId || '')
    }).then(function () {
      try { localStorage.removeItem(hkey(uid, id)); } catch (e) {}
      console.log('[CloudSync] 날짜 옮긴 옛 문서 정리', oldWorkId, '→', newWorkId);
      return true;
    }, function (e) {
      if (e && e.code === 'not-found') return true;   // 애초에 서버에 없었다 — 할 일 없음
      console.warn('[CloudSync] 옛 문서 정리 실패(다음에 다시)', oldWorkId, e && e.code);
      return false;
    });
  }
  /* 대기 하나를 한 번 시도. 새 문서가 아직 안 보이면 false(목록에 남긴다) */
  function retireOnce(uid, o, n){
    return itemsCol().doc(safeId(n)).get().then(function (snap) {
      var nd = snap.exists ? (snap.data() || {}) : null;
      /* ★ 2026-12-11 — 원래 날짜로 되돌린 경우, 새 문서가 예전의 '옮겨 감' 표시를 단 채로 있다.
           해시를 지워 두면 다음 동기화의 pushOne 이 표시를 걷어 내며 다시 올린다(위 pushOne 주석). */
      if (nd && nd.trashed && nd.movedTo) { try { localStorage.removeItem(hkey(uid, safeId(n))); } catch (e) {} }
      if (!nd || nd.trashed) return false;
      return markMoved(uid, o, n).then(function (ok) { if (ok) dropRetire(uid, o); return ok; });
    }, function () { return false; });
  }
  /* 정리 대기 목록 전체를 한 번 훑는다 — syncAll 이 끝날 때마다 부른다.
     30일 넘게 못 끝낸 것은 버린다(새 폴더를 그 뒤에 지웠다면 영영 안 끝난다). */
  var _retireBusy = false;
  CloudSync.processPendingRetires = function () {
    if (!loggedIn() || _retireBusy) return Promise.resolve(0);
    var uid = Cloud.user.uid;
    var list = getRetires(uid);
    if (!list.length) return Promise.resolve(0);
    var LIMIT = 30 * 24 * 60 * 60 * 1000;
    _retireBusy = true;
    var done = 0;
    return list.reduce(function (pr, x) {
      return pr.then(function () {
        if (!x || !x.o || !x.n) return;
        if (Date.now() - (x.at || 0) > LIMIT) { dropRetire(uid, x.o); return; }
        return retireOnce(uid, x.o, x.n).then(function (ok) { if (ok) done++; });
      });
    }, Promise.resolve()).then(function () {
      _retireBusy = false;
      if (done) console.log('[CloudSync] 정리 대기 ' + done + '건 처리');
      return done;
    }, function () { _retireBusy = false; return done; });
  };

  CloudSync.retireRenamedItem = function (oldWorkId, newWorkId, opts) {
    if (!loggedIn() || !oldWorkId || !newWorkId || oldWorkId === newWorkId) return Promise.resolve(false);
    opts = opts || {};
    var uid = Cloud.user.uid;
    addRetire(uid, oldWorkId, newWorkId);          // ★ 먼저 적는다 — 아래가 끝나기 전에 앱이 꺼져도 남는다
    var tries = 0;
    var MAX = opts.max || 12, GAP = opts.gap || 2500;   // 기본 최대 30초쯤 기다린다(검사에서만 줄인다)
    CloudSync.autoSync();                          // 새 문서를 얼른 올려 달라고 재촉(호출부가 이미 바로 올렸다면 해시로 건너뛴다)
    return new Promise(function (res) {
      (function look() {
        retireOnce(uid, oldWorkId, newWorkId).then(function (ok) {
          if (ok) { res(true); return; }
          if (++tries >= MAX) {
            console.warn('[CloudSync] 새 문서가 아직 안 보여 정리 대기 목록에 남깁니다', oldWorkId, '→', newWorkId);
            res(false); return;
          }
          setTimeout(look, GAP);
        });
      })();
    });
  };

  /* ★ 2026-11-16 — 한 작업을 스캔 없이 바로 올린다 (날짜 변경 직후 전용).
     scanLocalItems 가 만드는 것과 **같은 모양**으로 감싸서 평소 경로(pushFull·pushOne)를 그대로 탄다.
     해시·savedAt 가드가 모두 그대로라 나중에 syncAll 이 다시 봐도 중복 업로드가 없다. */
  CloudSync.pushSession = function (folderName, sess) {
    if (!loggedIn() || !folderName || !sess || !sess.units || !sess.units.length) return false;
    var uid = Cloud.user.uid;
    var it = { type: 'work', sortDate: String(folderName).slice(0, 10), data: {
      folderName: folderName, apt: sess.apt || '', date: sess.date || String(folderName).slice(0, 10),
      units: sess.units, totalUnits: sess.units.length,
      totalPhotos: sess.units.reduce(function (s, u) { return s + (u.beforeCount || 0) + (u.afterCount || 0); }, 0),
      session: sess
    }};
    try {
      var p = toPayload(it);
      if (!p.workId || !p.date || badDate(p.date)) return false;
      var id = safeId(p.workId);
      pushFull(uid, it, p, id);
      return pushOne(uid, it, p, id, false);
    } catch (e) { console.warn('[CloudSync] 바로 올리기 실패(다음 동기화에서)', e); return false; }
  };

  CloudSync.trashWorkItem = function (workId) {
    if (!loggedIn() || !workId) return Promise.resolve();
    var uid = Cloud.user.uid;
    var id = safeId(workId);
    // update: 내 컬렉션에 실제로 있는 작업만 휴지통 처리(빌려온 남의 작업은 문서가 없어 무시됨)
    return itemsCol().doc(id).update({
      trashed: true,
      trashedAt: firebase.firestore.FieldValue.serverTimestamp(),
      trashedBy: uid
    })
      .then(function () { try { localStorage.removeItem(hkey(uid, id)); } catch (e) {} })
      .catch(function (e) { console.warn('[CloudSync] 단일 삭제(휴지통) 스킵/실패', id, e && e.code); });
  };

  /* ★ 2026-08-08 버그수정 — 삭제한 작업을 복구했는데 상대 폰에 안 보이던 문제
       원인: 작업을 지우면 schedules/{uid}/items/{id} 에 trashed:true 가 찍힌다(trashWorkItem).
             그런데 복구(restoreTrashWork)는 로컬 파일과 backups/full 의 trashedAt 만 되돌리고
             정작 상대가 보는 schedules 항목의 trashed 는 그대로 뒀다.
             상대 달력은 trashed 항목을 걸러내므로(getItemsForMonth) 복구해도 상대에겐 계속 안 보였다.
             (내 폰은 로컬 폴더를 직접 읽어 보이니 나만 정상으로 보였던 것)
       수정: 복구 시 trashed 를 명시적으로 해제한다.
             폴더명과 workId 가 어긋난 예전 데이터가 있어 후보 id 를 모두 시도한다.
             해시도 지워 다음 동기화에서 내용이 확실히 다시 올라가게 한다. */
  CloudSync.untrashWorkItem = function (workIdOrIds) {
    if (!loggedIn()) return Promise.resolve();
    var uid = Cloud.user.uid;
    var list = Array.isArray(workIdOrIds) ? workIdOrIds : [workIdOrIds];
    var ids = [];
    list.forEach(function (w) {
      if (!w) return;
      var id = safeId(w);
      if (id && ids.indexOf(id) < 0) ids.push(id);
    });
    if (!ids.length) return Promise.resolve();
    return Promise.all(ids.map(function (id) {
      return itemsCol().doc(id).update({
        trashed: false,
        trashedAt: null,
        cleanupTrashed: false,
        restoredAt: firebase.firestore.FieldValue.serverTimestamp()
      })
        .then(function () {
          try { localStorage.removeItem(hkey(uid, id)); } catch (e) {}
          console.log('[CloudSync] 복구 → 공유 항목 되살림:', id);
        })
        .catch(function (e) {
          // 문서가 없으면(완전삭제 후 복구 등) 무시 — 곧 이어지는 동기화가 새로 만든다
          if (e && e.code !== 'not-found') console.warn('[CloudSync] 복구 해제 실패', id, e && e.code);
        });
    })).then(function () {
      try { CloudSync.autoSync(); } catch (e) {}   // 내용까지 확실히 다시 올림
    });
  };

  // ── 저장/수정/삭제 훅: invalidateRecordsCache 가로채기 ──
  (function hookInvalidate(){
    var orig = window.invalidateRecordsCache;
    window.invalidateRecordsCache = function(){
      if (typeof orig === 'function') { try { orig.apply(this, arguments); } catch(e){} }
      CloudSync.autoSync();
    };
  })();

  // ── 저장폴더가 늦게 연결돼도(네이티브 콜드스타트) 확실히 동기화되도록: 폴더 준비될 때까지 재시도 후 1회 동기화 ──
  //   (앱 복귀 트리거는 파괴적 정리를 자주 돌려 위험하므로 넣지 않음. 로그인 시 1회만. 정리에는 별도 부분스캔 안전장치 있음)
  CloudSync.syncWhenReady = function(){
    if (!loggedIn()) return;
    if (typeof photoFolderHandle !== 'undefined' && photoFolderHandle) { CloudSync._waitTries = 0; syncAll(true); return; }
    if ((CloudSync._waitTries = (CloudSync._waitTries || 0) + 1) > 30) return;   // 최대 ~45초까지 폴더 대기
    setTimeout(function(){ CloudSync.syncWhenReady(); }, 1500);
  };
  // ── 로그인 시 자동 동기화(폴더 준비 대기 포함) ──
  document.addEventListener('cloud-auth-changed', function(e){
    if (e && e.detail && e.detail.user && !e.detail.skipAutoSync) { CloudSync._waitTries = 0; setTimeout(function(){ CloudSync.syncWhenReady(); }, 1500); }
  });
})();
