/* ═══════════════════════════════════════════════════════════════
   multi_post.js — 작업 여러 건을 블로그 글 1편으로 (2026-12-23 사용자 요청)
   ----------------------------------------------------------------
   "그날 한 작업이 3건이면 3건을 전부 합쳐서 만들 수 있었으면 해"

   방식
     · 글 작성 창에서 고른 작업들을 읽어, 사진을 모두 합쳐 최대 12장 고른다(작업마다 고르게).
     · 글은 **지금 열린 작업**의 「저장된 글」에 남고, 어떤 사진을 썼는지(mix)를 함께 적어 둔다.
     · 결과 화면이 떠 있는 동안만 active() 가 그 사진 목록을 돌려준다.
       preview.js · sns_share.js · ai.js 가 열린 작업(units) 대신 이 목록을 쓴다.

   ☠️ 다른 작업을 '열지' 않는다. 폴더를 **읽기만** 한다.
      작업을 바꿔 열면 저장하지 않은 사진이 사라진다(2026-09-09 사고).
      이 파일에는 쓰기·삭제·units 변경 코드를 넣지 말 것.
   ⚠️ 마커 번호 = mix.photos 안에서 그 종류의 n 번째. 순서를 바꾸면 사진 자리가 어긋난다.
   ⚠️ mix 는 공유 상대에게도 올라간다(글과 함께). 다른 고객의 작업명·호수를 넣지 말 것.
      Firestore 는 배열 안의 배열을 못 받는다 — photos 는 객체 배열로 유지한다.
═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var M = window.MultiPost = { MAX_WORKS: 5, MAX_PHOTOS: 12 };
  var _active = null;

  function curFolder() { return (typeof currentFolderName !== 'undefined' && currentFolderName) || ''; }
  function curId() { return (typeof currentWorkId !== 'undefined' && currentWorkId) || ''; }
  function root() { return (typeof photoFolderHandle !== 'undefined' && photoFolderHandle) || null; }
  function val(id) { var e = document.getElementById(id); return (e && e.value) || ''; }

  async function readSession(folder) {
    var dir = await root().getDirectoryHandle(folder);
    var fh = await dir.getFileHandle('_session.json');
    return { dir: dir, sess: JSON.parse(await (await fh.getFile()).text()) };
  }

  /* 공유받은 작업을 열어 둔 상태이거나 저장 폴더가 없으면 쓸 수 없다 */
  M.available = function () { return !!root() && !window._borrowedShare; };

  /* 업종이 같은 작업만 합친다(사용자 결정) — 글쓰기 지침·말투 학습이 업종별로 나뉘어 있다 */
  function sameIndustry(sess) {
    try {
      if (!window.Profiles || !Profiles.ownOf) return true;
      var cur = Profiles.forCurrentWork();
      if (!cur) return true;
      if (!sess.profileId && !sess.profileSnap) return true;   // 업종 기록이 없는 옛 작업
      var own = Profiles.ownOf(sess);
      return !!own && own.id === cur.id;
    } catch (e) { return true; }
  }

  function countPhotos(sess) {
    return (sess.units || []).reduce(function (s, u) {
      return s + (u.beforeCount || 0) + (u.afterCount || 0) +
        (u.specials || []).reduce(function (a, sp) { return a + (sp.photoCount || 0); }, 0);
    }, 0);
  }

  /* 그 날짜의 내 작업 목록(열린 작업 제외). { rows, other } — other 는 업종이 달라 뺀 건수 */
  M.listWorks = async function (date) {
    var names = {}, rows = [], other = 0;
    for await (var ent of root().entries()) {
      if (ent[1].kind === 'directory' && String(ent[0]).slice(0, 10) === date) names[ent[0]] = 1;
    }
    /* 폴더 이름은 옛 날짜인데 작업일을 바꾼 것·여러 날 작업은 인덱스에서 보탠다 */
    try {
      var idx = (typeof loadWorkIndex === 'function') ? await loadWorkIndex() : null;
      ((idx && idx.works) || []).forEach(function (w) {
        if (w && w.folderName && (w.date === date || (w.endDate && w.date <= date && w.endDate >= date))) names[w.folderName] = 1;
      });
    } catch (e) {}
    for (var f in names) {
      if (f === curFolder()) continue;
      var s;
      try { s = (await readSession(f)).sess; } catch (e) { continue; }
      if (!s || !Array.isArray(s.units) || !s.units.length) continue;
      if (curId() && s.workId === curId()) continue;
      var d0 = s.date || f.slice(0, 10);
      if (d0 !== date && !(s.endDate && d0 <= date && s.endDate >= date)) continue;
      if (!sameIndustry(s)) { other++; continue; }
      var c0 = (s.workType === 'facility' ? s.facilityCustomer : s.units[0].customer) || {};
      rows.push({
        folder: f, workId: s.workId || '', apt: s.apt || '', date: d0, start: c0.startTime || '',
        unit: String(s.units[0].name || '') + (s.units.length > 1 ? ' 외 ' + (s.units.length - 1) : ''),
        target: c0.workTarget || '', photos: countPhotos(s)
      });
    }
    rows.sort(function (a, b) { return (a.start || a.folder.slice(11)) < (b.start || b.folder.slice(11)) ? -1 : 1; });
    return { rows: rows, other: other };
  };

  /* 폴더의 작업을 units 와 같은 모양으로 읽는다. 사진은 파일 위치만 담는다(펼치지 않는다). */
  async function loadFolder(folder) {
    var r = await readSession(folder), s = r.sess, out = [];
    for (var i = 0; i < (s.units || []).length; i++) {
      var u = s.units[i], wn = parseInt(u.workNum || (i + 1), 10), wd = null, scan = null;
      try { wd = await r.dir.getDirectoryHandle('work' + String(wn).padStart(2, '0')); } catch (e) {}
      var conv = function (list) {
        return (list || []).filter(function (m) { return wd && m && m.fname; }).map(function (m) {
          return { id: m.pid || '', fileName: m.fname, _workDir: wd, lazy: true };
        });
      };
      var hasMeta = u.beforeMeta || u.afterMeta || (u.specials || []).some(function (x) { return x.photosMeta; });
      if (!hasMeta && wd) {          // 사진 목록이 없는 옛 작업 — 파일 이름으로 나눈다(dialogs.js 와 같은 규칙)
        scan = { A: [], B: [], S: {} };
        for await (var en of wd.entries()) {
          var m = /^(A|B|S(\d+))_image(\d+)\.jpg$/i.exec(en[0]);
          if (!m) continue;
          var arr = m[2] ? (scan.S[+m[2]] = scan.S[+m[2]] || []) : scan[m[1].toUpperCase()];
          arr.push({ fname: en[0], ix: +m[3] });
        }
        var by = function (a, b) { return a.ix - b.ix; };
        scan.A.sort(by); scan.B.sort(by); Object.keys(scan.S).forEach(function (k) { scan.S[k].sort(by); });
      }
      out.push({
        name: u.name || '', _workNum: wn, customer: u.customer || {},
        before: conv(scan ? scan.A : u.beforeMeta), after: conv(scan ? scan.B : u.afterMeta),
        specials: (u.specials || []).map(function (sp, si) {
          return { desc: sp.desc || '', photos: conv(scan ? scan.S[si + 1] : sp.photosMeta) };
        })
      });
    }
    return { folder: folder, workId: s.workId || '', apt: s.apt || '', date: s.date || folder.slice(0, 10),
      endDate: s.endDate || '', workType: s.workType || 'household', memo: String(s.postMemo || '').trim(), fac: s.facilityCustomer || null, units: out };
  }
  /* 지금 열린 작업 — 저장하지 않은 사진도 쓰도록 화면(메모리)에서 바로 가져온다 */
  function openWork() {
    var isFac = (typeof currentWorkType !== 'undefined' && currentWorkType === 'facility');
    return { folder: '', workId: curId(), apt: val('aptName'), date: val('workDate'),
      endDate: (typeof currentWorkEndDate !== 'undefined' && currentWorkEndDate) || '',
      workType: isFac ? 'facility' : 'household',
      memo: (typeof workPostMemo !== 'undefined') ? String(workPostMemo || '').trim() : '',
      fac: (isFac && typeof facilityCustomer !== 'undefined') ? facilityCustomer : null,
      units: (typeof units !== 'undefined' && units) || [] };
  }
  /* sel: [{folder:'' (열린 작업) | 폴더명, apt}] */
  M.loadWorks = async function (sel) {
    var out = [];
    for (var i = 0; i < sel.length; i++) {
      var w;
      if (!sel[i].folder) w = openWork();
      else {
        try { w = await loadFolder(sel[i].folder); }
        catch (e) { throw new Error('「' + (sel[i].apt || '선택한 작업') + '」 작업을 읽지 못했습니다'); }
      }
      out.push(w);
    }
    /* 날짜 → 시작 시간 순. 시간이 없으면 고른 순서 */
    var st = function (w) {
      var c = (w.workType === 'facility' ? w.fac : (w.units[0] || {}).customer) || {};
      return c.startTime || '';
    };
    return out.map(function (w, i) { return { w: w, i: i, s: st(w) }; }).sort(function (a, b) {
      if (a.w.date !== b.w.date) return a.w.date < b.w.date ? -1 : 1;
      if (a.s && b.s && a.s !== b.s) return a.s < b.s ? -1 : 1;
      return a.i - b.i;
    }).map(function (x) { return x.w; });
  };

  /* 작업 하나의 사진을 보이는 순서대로 */
  function flat(w, wi) {
    var out = [];
    (w.units || []).forEach(function (u, ui) {
      if (!u) return;
      var add = function (p, kind, role) {
        if (!p) return;
        out.push({ p: p, kind: kind, role: role, unit: u.name || '', ui: ui, wn: parseInt(u._workNum, 10) || 0,
          w: wi, folder: w.folder, seq: out.length });
      };
      (u.before || []).forEach(function (p) { add(p, 'before', 'before'); });
      (u.after || []).forEach(function (p) { add(p, 'after', 'after'); });
      (u.specials || []).forEach(function (sp, si) {
        ((sp && sp.photos) || []).forEach(function (p) { add(p, 'special', 'special' + (si + 1)); });
      });
    });
    return out;
  }
  /* 돌아가며 하나씩 뽑아 한 줄로 */
  function interleave(lanes) {
    var out = [], more = true;
    for (var r = 0; more; r++) {
      more = false;
      lanes.forEach(function (l) { if (r < l.length) { out.push(l[r]); more = true; } });
    }
    return out;
  }
  /* 작업마다 고르게, 작업 안에서는 호수·종류별로 고르게(처음 것 → 마지막 것 → 가운데).
     돌려주는 줄은 '우선순위 순' 이다 — 읽지 못한 사진이 있으면 뒤의 것으로 채운다. */
  M.candidates = function (works) {
    return interleave(works.map(function (w, wi) {
      var map = {}, keys = [];
      flat(w, wi).forEach(function (x) {
        var k = x.ui + '|' + x.kind;
        if (!map[k]) { map[k] = []; keys.push(k); }
        map[k].push(x);
      });
      return interleave(keys.map(function (k) {
        var a = map[k];
        return a.length < 3 ? a : [a[0], a[a.length - 1]].concat(a.slice(1, -1));
      }));
    }));
  };
  /* 고른 사진을 글 순서로 세우고 종류별 번호(n)를 매긴다 */
  M.number = function (items) {
    var c = {};
    return items.slice().sort(function (a, b) { return (a.w - b.w) || (a.seq - b.seq); })
      .map(function (x) { c[x.kind] = (c[x.kind] || 0) + 1; x.n = c[x.kind]; return x; });
  };

  /* 글과 함께 저장할 값. ⚠️ 이름·호수는 넣지 않는다(머리말) */
  /* s:1 = AI 가 자리를 만들지 않은 사진. 번호만 지키고 쓰지 않는다(다른 작업 아래로 흩어지지 않게) */
  M.toMix = function (works, items, placed) {
    return {
      v: 1,
      works: works.map(function (w) { return { f: w.folder || '', id: w.workId || '' }; }),
      photos: items.map(function (x) {
        var o = { w: x.w, k: x.kind, r: x.role, n: x.wn || 0, f: x.p.fileName || '', i: String(x.p.id || '') };
        if (placed && !placed(x)) o.s = 1;
        return o;
      })
    };
  };

  /* 폴더 이름이 바뀐 작업(작업일 변경 등)을 workId 로 다시 찾는다 */
  async function findFolder(ref) {
    if (ref.f) try {
      var s = (await readSession(ref.f)).sess;
      if (!ref.id || !s.workId || s.workId === ref.id) return ref.f;
    } catch (e) {}
    if (!ref.id) return '';
    try {
      var idx = await loadWorkIndex();
      var hit = ((idx && idx.works) || []).filter(function (w) { return w && w.workId === ref.id; })[0];
      return hit ? hit.folderName : '';
    } catch (e) { return ''; }
  }
  M.findFolder = findFolder;
  /* 합친 글은 함께 쓴 작업에도 저장된다(ai.js sharePost). 어느 작업에서 열든 '지금 열린 작업' 만 화면의 사진을 쓰고
     나머지는 폴더에서 읽는다. 폴더 이름이 빈 칸인 것은 글을 만들 때 열려 있던 작업이다. */
  function isOpenRef(ref) {
    if (ref.id && curId()) return ref.id === curId();
    return !ref.f || ref.f === (typeof currentFolderName !== 'undefined' && currentFolderName);
  }
  /* 결과 화면을 열기 전에 부른다. 못 찾은 사진은 p:null 로 자리를 남긴다(번호가 밀리지 않게).
     돌려주는 값 = 못 찾은 사진 수 */
  M.begin = async function (mix, loaded) {      // loaded: 방금 읽은 작업들 — 다시 읽지 않는다
    _active = null;
    if (!mix || !Array.isArray(mix.works) || !Array.isArray(mix.photos)) return 0;
    var pools = [], miss = 0;
    for (var i = 0; i < mix.works.length; i++) {
      var pool = [];
      try {
        if (loaded) pool = flat(loaded[i], i);
        else if (isOpenRef(mix.works[i])) pool = flat(openWork(), i);
        else if (root()) {
          var f = await findFolder(mix.works[i]);
          if (f) pool = flat(await loadFolder(f), i);
        }
      } catch (e) { console.warn('[MultiPost] 작업 읽기 실패', e && e.message); }
      pools.push(pool);
    }
    var c = {};
    var items = mix.photos.map(function (r) {
      var pool = pools[r.w] || [];
      var hit = (r.i && pool.filter(function (x) { return String(x.p.id || '') === r.i; })[0]) ||
        (r.f && pool.filter(function (x) {
          /* 고유번호가 있는데 다르면 같은 파일 이름의 다른 사진이다(순서 변경·삭제 뒤) — 쓰지 않는다 */
          if (r.i && x.folder && x.p.id) return false;
          return x.p.fileName === r.f && x.role === r.r && (!r.n || !x.wn || x.wn === r.n);
        })[0]) || null;
      if (r.s) hit = null;
      else if (!hit) miss++;
      c[r.k] = (c[r.k] || 0) + 1;
      return { p: hit && hit.p, kind: r.k, role: hit ? hit.role : r.r, unit: hit ? hit.unit : '',
        folder: hit ? hit.folder : '', w: r.w, n: c[r.k] };
    });
    _active = { items: items, works: mix.works.length };
    return miss;
  };
  M.end = function () { _active = null; };
  /* 지금 결과 화면이 쓰는 사진 목록. 여러 작업 글이 아니면 null */
  M.active = function () { return _active ? _active.items : null; };

  /* 마커 바로잡기 — 한 작업 글(ai.js normalizeMarkers)과 다르게 **번호를 지킨다.**
     ☠️ 나온 순서대로 다시 매기면, AI 가 하나를 빠뜨린 순간 뒤 사진이 전부 다른 작업으로 밀린다. */
  M.fixMarkers = function (text, items, markerOf) {
    var RE = /[\(（]\s*(?:사진|이미지)\s*[:：\-]?\s*([^)）]*)[\)）]/g;
    var cap = {}, used = {};
    items.forEach(function (x) { cap[x.kind] = (cap[x.kind] || 0) + 1; });
    var parse = function (lb) {
      var k = /후/.test(lb) ? 'after' : /전/.test(lb) ? 'before' : /특이|추가|기타/.test(lb) ? 'special' : '';
      var m = /(\d+)/.exec(lb);
      return { k: k, n: m ? +m[1] : 0 };
    };
    var ok = [];
    String(text || '').replace(RE, function (all, lb) {
      var r = parse(lb), key = r.k + r.n;
      var good = !!(r.k && r.n >= 1 && r.n <= (cap[r.k] || 0) && !used[key]);
      if (good) used[key] = 1;
      ok.push(good);
      return all;
    });
    var i = 0;
    var out = String(text || '').replace(RE, function (all, lb) {
      var r = parse(lb), good = ok[i++];
      if (!r.k) return all;
      if (good) return markerOf(r.k, r.n);
      if (r.n) return '';                       // 없는 번호이거나 같은 번호가 또 나왔다
      for (var n = 1; n <= (cap[r.k] || 0); n++) {
        if (!used[r.k + n]) { used[r.k + n] = 1; return markerOf(r.k, n); }
      }
      return '';
    });
    /* AI 가 빠뜨린 표시는 **같은 작업의** 가까운 표시 옆에 넣는다. 그냥 두면 결과 화면과
       post.html 이 남은 사진을 글 전체에 흩어, 다른 작업의 소제목 아래로 들어간다. */
    items.forEach(function (x, xi) {
      var mk = markerOf(x.kind, x.n);
      if (out.indexOf(mk) >= 0) return;
      var j, at;
      for (j = xi - 1; j >= 0 && items[j].w === x.w; j--) {
        at = markerOf(items[j].kind, items[j].n);
        if (out.indexOf(at) >= 0) { out = out.replace(at, function () { return at + '\n\n' + mk; }); return; }
      }
      for (j = xi + 1; j < items.length && items[j].w === x.w; j++) {
        at = markerOf(items[j].kind, items[j].n);
        if (out.indexOf(at) >= 0) { out = out.replace(at, function () { return mk + '\n\n' + at; }); return; }
      }
    });
    return out.replace(/\n{3,}/g, '\n\n');
  };
  /* PC 링크용 — 사진을 못 찾은 마커를 빼고 번호를 당긴다.
     post.html 은 받은 사진만으로 번호를 세므로, 그대로 보내면 뒤 사진이 밀린다. */
  M.alignText = function (text) {
    if (!_active || !_active.items.some(function (x) { return !x.p; })) return text;
    var map = {}, c = {};
    _active.items.forEach(function (x) { map[x.kind + x.n] = x.p ? (c[x.kind] = (c[x.kind] || 0) + 1) : 0; });
    return String(text || '').replace(/([\(（]\s*사진\s*[:：]\s*[^)）\d]*)(\d+)(\s*[\)）])/g, function (all, a, n, z) {
      var k = /후/.test(a) ? 'after' : /전/.test(a) ? 'before' : 'special';
      var to = map[k + n];
      return to == null ? all : (to ? a + to + z : '');
    });
  };

  console.log('[MultiPost] 로드됨');
})();
