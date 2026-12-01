// Tarik tempahan dari Tally (6 form) -> data.json. Hanya model + tarikh disimpan (tiada nama/telefon/IC).
import fs from 'node:fs';
const KEY = process.env.TALLY_API_KEY;
if (!KEY) { console.error('TALLY_API_KEY tiada'); process.exit(1); }
const FORMS = { R10: 'woP78M', R50B: 'wbQ8M0', R50BR: 'wLA412', M50: 'w4yka5', P3: 'nrxPEo', NANO: 'ODvLMa' };
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // waktu Malaysia
const FILE = 'data.json';
let prev; try { prev = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { prev = { booked: [], selfb: [], blocked: [] }; console.error('data.json rosak, dibina semula'); }

async function get(url) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + KEY } });
    if (r.ok) return r.json();
    if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 3000 * (i + 1))); continue; }
    throw new Error('HTTP ' + r.status + ' ' + url.split('?')[0]);
  }
  throw new Error('gagal selepas cuba semula');
}

async function pull(id) {
  const rows = []; let page = 1;
  for (;;) {
    const r = await get(`https://api.tally.so/forms/${id}/submissions?page=${page}&limit=500&filter=completed`);
    const p = r.data || r;
    const dq = (p.questions || []).filter(q => q.type === 'INPUT_DATE').map(q => q.id);
    for (const s of p.submissions || []) {
      const a = Object.fromEntries((s.responses || []).map(x => [x.questionId, x.answer]));
      const start = a[dq[0]], end = a[dq[1]] || start;
      if (start && end && end >= today) rows.push([start, end]);
    }
    if (!p.hasMore) break;
    page++;
  }
  return rows;
}

const booked = [];
let failed = 0;
for (const [model, id] of Object.entries(FORMS)) {
  try { for (const [a, b] of await pull(id)) booked.push([model, a, b]); }
  catch (e) { failed++; console.error(model, e.message); for (const r of prev.booked) if (r[0] === model && r[2] >= today) booked.push(r); } // gagal -> kekalkan data lama model tu
}
const sort = rs => rs.filter(r => r[2] >= today).sort((x, y) => (x[0] + x[1] + x[2]).localeCompare(y[0] + y[1] + y[2]));
// Self Book: baca Google Sheet jambatan (diterbit sebagai CSV; URL dalam secret SELFBOOK_CSV_URL).
// Satu baris JSON setiap perubahan, id=model|start|end, "del" untuk batal, baris terakhir menang. Reason TIDAK disalin.
function csvCells(text) { // ambil kolum A setiap baris (sokong petikan "" dan baris baru dalam petikan)
  const out = []; let i = 0, cell = '', q = false, col = 0;
  for (; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { if (col === 0) out.push(cell); col++; cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; if (col === 0) out.push(cell); cell = ''; col = 0; }
    else cell += c;
  }
  if (cell || col) { if (col === 0) out.push(cell); }
  return out;
}
let selfb = prev.selfb || [];
if (process.env.SELFBOOK_CSV_URL) {
  try {
    const r = await fetch(process.env.SELFBOOK_CSV_URL);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const m = new Map();
    for (const c of csvCells(await r.text())) { try { const o = JSON.parse(c); if (o && o.id) m.set(o.id, o); } catch (_) {} }
    selfb = [...m.values()].filter(o => !o.del && o.model && o.start && o.end).map(o => [o.model, o.start, o.end]);
  } catch (e) { console.error('Self Book:', e.message, '(kekalkan data lama)'); }
}
const next = { booked: sort(booked), selfb: sort(selfb), blocked: sort(prev.blocked || []) };
const same = JSON.stringify([next.booked, next.selfb, next.blocked]) === JSON.stringify([prev.booked, prev.selfb, prev.blocked]);
if (!same) {
  next.updated = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 16);
  fs.writeFileSync(FILE, JSON.stringify({ updated: next.updated, booked: next.booked, selfb: next.selfb, blocked: next.blocked }, null, 1) + '\n');
  console.log('data.json dikemas kini:', next.booked.length, 'tempahan');
} else console.log('tiada perubahan');
if (failed === Object.keys(FORMS).length) process.exit(1);
