import { FIELDS, LOCAL_ONLY_NOTE, OBSERVATION_NOTE, PHOTO_PRIVACY_NOTE, UNTRUSTED_NOTE, valueOf } from './fields.mjs';

export const HTML_NOTE = `${OBSERVATION_NOTE} ${UNTRUSTED_NOTE} ${PHOTO_PRIVACY_NOTE} ${LOCAL_ONLY_NOTE}`;

// Only inline data: URLs of real image types are ever embedded; anything else
// (remote URLs, javascript:, data:text/html) is dropped.
const isInlineImage = value => typeof value === 'string' && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\r\n]+$/i.test(value);

export const escapeHtml = text => String(text)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

// Neutralize spreadsheet formulas (= + - @ , also =cmd|) while preserving
// the recorded text exactly for humans reading the file.
export const csvCell = text => {
  let safe = String(text);
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(safe)) safe = "'" + safe;
  return '"' + safe.replaceAll('"', '""') + '"';
};

export function csv(records) {
  const cell = csvCell;
  const header = FIELDS.map(([, label]) => cell(label)).join(',');
  const rows = records.map(record => FIELDS.map(([key]) => cell(valueOf(record, key))).join(','));
  // Append the limitation as a clearly-labelled trailing row so a forwarded
  // CSV cannot be mistaken for a verified, shared record set. The header stays
  // the first row, so the table above remains readable as tabular data.
  const note = cell(`หมายเหตุ: ${LOCAL_ONLY_NOTE} ${OBSERVATION_NOTE}`);
  return '\ufeff' + [header, ...rows, note].join('\r\n');
}

// User text must stay text in a Markdown viewer: no links, images (which would
// fetch a remote URL), emphasis or HTML.
export const mdEscape = text => String(text)
  .replace(/[\\|\[\]()*_`!#~]/g, '\\$&')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function markdown(records) {
  const safe = text => mdEscape(text).replace(/\r?\n/g, '<br>');
  // Photos are deliberately left out of Markdown: publishing them is a privacy risk.
  const lines = ['# ข้อมูลสำรวจระบบไฟฟ้า', '', OBSERVATION_NOTE, UNTRUSTED_NOTE, LOCAL_ONLY_NOTE, '', 'ภาพถ่ายไม่รวมในไฟล์นี้ (ใช้ไฟล์ HTML) เพราะอาจมีข้อมูลส่วนบุคคล', ''];
  if (!records.length) lines.push('ยังไม่มีรายการสำรวจ');
  records.forEach((record, i) => {
    lines.push(`## รายการ ${i + 1}`);
    for (const [key, label] of FIELDS) {
      if (key === 'photo' && !record.photo) continue;
      lines.push(`- **${label}:** ${safe(valueOf(record, key) || 'ไม่ระบุ')}`);
    }
    lines.push('');
  });
  return lines.join('\n');
}

export function html(records) {
  const entries = records.map((record, i) => {
    const rows = FIELDS.map(([key, label]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(valueOf(record, key) || 'ไม่ระบุ')}</dd>`).join('');
    const photo = isInlineImage(record.photo)
      ? `<img src="${escapeHtml(record.photo)}" alt="ภาพประกอบรายการ ${i + 1} (อาจมีข้อมูลส่วนบุคคล)">`
      : '';
    return `<section><h2>รายการ ${i + 1}</h2><dl>${rows}</dl>${photo}</section>`;
  }).join('');
  const body = entries || '<p>ยังไม่มีรายการสำรวจ</p>';
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ข้อมูลสำรวจระบบไฟฟ้า</title><style>body{font:16px/1.7 system-ui,sans-serif;max-width:850px;margin:2rem auto;padding:0 1rem;color:#182c32}h1{color:#0b4f6c}.warn{background:#fff4e5;border:1px solid #e0a458;border-radius:8px;padding:.75rem 1rem;margin:1rem 0}section{border-top:1px solid #ccc;padding:1rem 0}dt{font-weight:bold;margin-top:.5rem}dd{margin:.15rem 0 0;white-space:pre-wrap}img{max-width:100%;max-height:500px;border:1px solid #ccc;border-radius:6px}</style></head><body><h1>ข้อมูลสำรวจระบบไฟฟ้า</h1><p class="warn">${escapeHtml(HTML_NOTE)}</p>${body}</body></html>`;
}
