/**
 * ia.lensa Camera Availability: backend automatik (Google Apps Script web app).
 * Terikat pada Sheet "ia.lensa Self Book sync". Pulangkan JSON: {updated, booked, selfb}.
 * Hanya model + tarikh. Tiada nama/telefon/IC. Tally API key disimpan dalam Script Properties (TALLY_API_KEY).
 */
const FORMS = { R10: 'woP78M', R50B: 'wbQ8M0', R50BR: 'wLA412', M50: 'w4yka5', P3: 'nrxPEo', NANO: 'ODvLMa' };
const TALLY_CACHE_SEC = 120;  // sandaran jika webhook Tally terlepas (padam/ubah submission tak hantar webhook). 6 form x 720 = ~4,300 panggilan/hari
const RESP_CACHE_SEC = 3;     // gabung banyak client dalam 3 saat jadi satu pengiraan

// Tally webhook (Form submitted) memanggil URL ini dengan POST: kosongkan cache supaya tempahan baharu muncul serta-merta
function doPost() {
  const cache = CacheService.getScriptCache();
  cache.remove('booked'); cache.remove('resp');
  return ContentService.createTextOutput('ok');
}

function doGet() {
  const cache = CacheService.getScriptCache(), hit = cache.get('resp');
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
  const today = Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'yyyy-MM-dd');
  const sb = selfBook_(today);
  const out = {
    updated: Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', "yyyy-MM-dd'T'HH:mm:ss"),
    booked: tallyBooked_(today),
    selfb: sb.live,
    selfbDel: sb.del, // Self Book yang dibatalkan (untuk HQ buang)
  };
  const txt = JSON.stringify(out);
  cache.put('resp', txt, RESP_CACHE_SEC);
  return ContentService.createTextOutput(txt).setMimeType(ContentService.MimeType.JSON);
}

// Tempahan Tally (di-cache 45 saat; kalau Tally gagal, guna data baik terakhir)
function tallyBooked_(today) {
  const cache = CacheService.getScriptCache(), props = PropertiesService.getScriptProperties();
  const hit = cache.get('booked');
  if (hit) return JSON.parse(hit).filter(function (r) { return r[2] >= today; });
  const key = props.getProperty('TALLY_API_KEY');
  const booked = [];
  Object.keys(FORMS).forEach(function (model) {
    let rows = null;
    try { rows = pullForm_(FORMS[model], key, today); } catch (e) {}
    if (rows === null) { // gagal -> data lama model tu
      const old = props.getProperty('last_' + model);
      rows = old ? JSON.parse(old) : [];
    } else props.setProperty('last_' + model, JSON.stringify(rows));
    rows.forEach(function (r) { booked.push([model, r[0], r[1]]); });
  });
  booked.sort(function (a, b) { return (a[0] + a[1] + a[2]).localeCompare(b[0] + b[1] + b[2]); });
  cache.put('booked', JSON.stringify(booked), TALLY_CACHE_SEC);
  return booked.filter(function (r) { return r[2] >= today; });
}

function pullForm_(formId, key, today) {
  const rows = [];
  for (let page = 1; page <= 20; page++) {
    const res = UrlFetchApp.fetch('https://api.tally.so/forms/' + formId + '/submissions?page=' + page + '&limit=500&filter=completed',
      { headers: { Authorization: 'Bearer ' + key }, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error('HTTP ' + res.getResponseCode());
    const j = JSON.parse(res.getContentText()), p = j.data || j;
    const dq = (p.questions || []).filter(function (q) { return q.type === 'INPUT_DATE'; }).map(function (q) { return q.id; });
    (p.submissions || []).forEach(function (s) {
      const a = {};
      (s.responses || []).forEach(function (x) { a[x.questionId] = x.answer; });
      const start = a[dq[0]], end = a[dq[1]] || start;
      if (start && end && end >= today) rows.push([start, end]);
    });
    if (!p.hasMore) break;
  }
  return rows;
}

// Self Book: baca terus Sheet (tiada cache), baris terakhir bagi id yang sama menang, "del" = batal
// Pulangkan {live: [[model,start,end]...], del: [[model,start,end]...]} (hanya yang belum tamat)
function selfBook_(today) {
  const vals = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0].getRange('A:A').getValues();
  const m = {};
  vals.forEach(function (row) {
    try { const o = JSON.parse(row[0]); if (o && o.id) m[o.id] = o; } catch (e) {}
  });
  const all = Object.keys(m).map(function (k) { return m[k]; })
    .filter(function (o) { return o.model && o.start && o.end && o.end >= today; });
  const cmp = function (a, b) { return (a[0] + a[1] + a[2]).localeCompare(b[0] + b[1] + b[2]); };
  const tri = function (o) { return [o.model, o.start, o.end]; };
  return {
    live: all.filter(function (o) { return !o.del; }).map(tri).sort(cmp),
    del: all.filter(function (o) { return o.del; }).map(tri).sort(cmp),
  };
}
