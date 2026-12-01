/**
 * ia.lensa Camera Availability: backend automatik (Google Apps Script).
 * Terikat pada Sheet "ia.lensa Self Book sync". Satu-satunya "otak" yang menggabungkan:
 *   - tempahan Tally (6 form), tolak yang dibatalkan dalam HQ (tab "cancels")
 *   - Self Book (Sheet1 lajur A, satu baris JSON setiap perubahan, baris terakhir menang, "del" = batal)
 * Keluaran:
 *   1) doGet  -> JSON awam untuk page client (GitHub Pages): {updated, booked, selfb, selfbDel}. Hanya model + tarikh.
 *   2) tab "snapshot" sel A1 -> JSON persendirian untuk artifact claude.ai (HQ dan CA owner; mereka tak boleh fetch ke luar,
 *      jadi baca melalui connector Google Sheets): termasuk id Tally, sebab Self Book dan senarai pembatalan.
 * Tally API key: Script Property TALLY_API_KEY. Tiada nama/telefon/IC disimpan atau dihantar keluar.
 * Pasang pencetus sekali sahaja: jalankan fungsi setupTriggers().
 */
const FORMS = { R10: 'woP78M', R50B: 'wbQ8M0', R50BR: 'wLA412', M50: 'w4yka5', P3: 'nrxPEo', NANO: 'ODvLMa' };
const TALLY_CACHE_SEC = 120;   // cache Tally (pencetus tiap minit + webhook memanaskannya)
const RESP_CACHE_SEC = 1;      // gabung banyak client dalam 1 saat jadi satu pengiraan
const TAB_SNAP = 'snapshot';   // sel A1 = snapshot JSON
const TAB_CX = 'cancels';      // lajur A = {"id":"<tallyId>","del":false} (ditulis oleh HQ bila tempahan dibatalkan)

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function today_() { return Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'yyyy-MM-dd'); }
function cmp_(a, b) { return a.join('|').localeCompare(b.join('|')); }

// ---------- titik masuk ----------
function doGet() {
  const cache = CacheService.getScriptCache();
  let txt = cache.get('resp');
  if (!txt) {
    const o = compute_(false);
    txt = JSON.stringify({
      updated: Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', "yyyy-MM-dd'T'HH:mm:ss"),
      booked: o.booked,
      selfb: o.selfb.map(function (x) { return [x[0], x[1], x[2]]; }), // tanpa sebab
      selfbDel: o.selfbDel,
    });
    cache.put('resp', txt, RESP_CACHE_SEC);
  }
  return ContentService.createTextOutput(txt).setMimeType(ContentService.MimeType.JSON);
}

// Webhook Tally (Form submitted): segarkan Tally serta-merta dan tulis snapshot
function doPost() {
  CacheService.getScriptCache().remove('resp');
  refresh_(true);
  return ContentService.createTextOutput('ok');
}

// Pencetus (dipasang oleh setupTriggers): tiap minit (tangkap padam dalam Tally) dan bila Sheet berubah (Self Book / pembatalan HQ)
function minuteTick() { refresh_(true); }
function sheetChanged() { refresh_(false); }

// Jalankan SEKALI daripada editor: cipta tab, pasang pencetus
function setupTriggers() {
  ensureTabs_();
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('minuteTick').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('sheetChanged').forSpreadsheet(ss_()).onChange().create();
  refresh_(true);
}

// ---------- pengiraan ----------
function compute_(force) {
  const today = today_();
  const raw = tallyRows_(force, today);          // [[id, model, start, end]]
  const cx = cancels_();                          // [tallyId]
  const cxs = {};
  cx.forEach(function (k) { cxs[k] = 1; });
  const sb = selfBook_(today);
  return {
    booked: raw.filter(function (r) { return !cxs[r[0]]; }).map(function (r) { return [r[1], r[2], r[3]]; }),
    selfb: sb.live,         // [[model, start, end, reason]]
    selfbDel: sb.del,       // [[model, start, end]]
    tally: raw,
    cancels: cx,
  };
}

// Tulis snapshot ke Sheet hanya jika berubah (elak gelung dengan pencetus onChange)
function refresh_(force) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(8000)) return;
  try {
    const o = compute_(force);
    const txt = JSON.stringify({ booked: o.booked, selfb: o.selfb, selfbDel: o.selfbDel, tally: o.tally, cancels: o.cancels });
    const cell = ensureTabs_().snap.getRange('A1');
    if (String(cell.getValue()) !== txt) cell.setValue(txt);
  } finally { lock.releaseLock(); }
}

function ensureTabs_() {
  const ss = ss_();
  let snap = ss.getSheetByName(TAB_SNAP), cx = ss.getSheetByName(TAB_CX);
  if (!snap) snap = ss.insertSheet(TAB_SNAP);
  if (!cx) cx = ss.insertSheet(TAB_CX);
  return { snap: snap, cx: cx };
}

// ---------- Tally ----------
// Tempahan Tally yang belum tamat. Cache 120s. Jika satu form gagal, guna data baik terakhir form tu.
function tallyRows_(force, today) {
  const cache = CacheService.getScriptCache(), props = PropertiesService.getScriptProperties();
  if (!force) {
    const hit = cache.get('tally');
    if (hit) return JSON.parse(hit).filter(function (r) { return r[3] >= today; });
  }
  const key = props.getProperty('TALLY_API_KEY');
  const models = Object.keys(FORMS);
  const reqs = models.map(function (m) {
    return { url: 'https://api.tally.so/forms/' + FORMS[m] + '/submissions?page=1&limit=500&filter=completed',
             headers: { Authorization: 'Bearer ' + key }, muteHttpExceptions: true };
  });
  let resps = null;
  try { resps = UrlFetchApp.fetchAll(reqs); } catch (e) {}
  const out = [];
  models.forEach(function (m, i) {
    let rows = null;
    try { rows = parseForm_(m, resps && resps[i], key, today); } catch (e) {}
    if (rows === null) {
      const old = props.getProperty('last2_' + m);
      rows = old ? JSON.parse(old) : [];
    } else props.setProperty('last2_' + m, JSON.stringify(rows));
    rows.forEach(function (r) { out.push(r); });
  });
  out.sort(cmp_);
  cache.put('tally', JSON.stringify(out), TALLY_CACHE_SEC);
  return out;
}

function parseForm_(model, firstResp, key, today) {
  const rows = [];
  let resp = firstResp, page = 1;
  for (;;) {
    if (!resp || resp.getResponseCode() !== 200) throw new Error('HTTP ' + (resp ? resp.getResponseCode() : 'tiada'));
    const j = JSON.parse(resp.getContentText()), p = j.data || j;
    const dq = (p.questions || []).filter(function (q) { return q.type === 'INPUT_DATE'; }).map(function (q) { return q.id; });
    (p.submissions || []).forEach(function (s) {
      const a = {};
      (s.responses || []).forEach(function (x) { a[x.questionId] = x.answer; });
      const start = a[dq[0]], end = a[dq[1]] || start;
      if (s.id && start && end && end >= today) rows.push([s.id, model, start, end]);
    });
    if (!p.hasMore || page >= 20) break;
    page++;
    resp = UrlFetchApp.fetch('https://api.tally.so/forms/' + FORMS[model] + '/submissions?page=' + page + '&limit=500&filter=completed',
      { headers: { Authorization: 'Bearer ' + key }, muteHttpExceptions: true });
  }
  return rows;
}

// ---------- Sheet ----------
// Pembatalan dari HQ: tab "cancels", baris terakhir bagi id yang sama menang
function cancels_() {
  const sh = ss_().getSheetByName(TAB_CX);
  if (!sh) return [];
  const m = {};
  sh.getRange('A:A').getValues().forEach(function (row) {
    try { const o = JSON.parse(row[0]); if (o && o.id) m[o.id] = o; } catch (e) {}
  });
  return Object.keys(m).filter(function (k) { return !m[k].del; }).sort();
}

// Self Book: Sheet pertama, lajur A. Pulangkan {live: [[model,start,end,reason]], del: [[model,start,end]]} (belum tamat sahaja)
function selfBook_(today) {
  const vals = ss_().getSheets()[0].getRange('A:A').getValues();
  const m = {};
  vals.forEach(function (row) {
    try { const o = JSON.parse(row[0]); if (o && o.id) m[o.id] = o; } catch (e) {}
  });
  const all = Object.keys(m).map(function (k) { return m[k]; })
    .filter(function (o) { return o.model && o.start && o.end && o.end >= today; });
  return {
    live: all.filter(function (o) { return !o.del; }).map(function (o) { return [o.model, o.start, o.end, o.reason || '']; }).sort(cmp_),
    del: all.filter(function (o) { return o.del; }).map(function (o) { return [o.model, o.start, o.end]; }).sort(cmp_),
  };
}
