// What to write down for each kind of equipment, so the surveyor is not left to remember it.
// shortcut: a draft list by the app's author, not taken from a standard; the owner's engineers should review it.
// shortcut: the answers are stored as "label: value" lines in the record's detail text, not as columns; give them their own fields when reports need to sort or sum them.
// The quick survey: one reading at each main panel, for a first estimate of transformer and feeder sizes.
export const MAIN = 'วัดโหลดตู้เมน';
export const TEMPLATES = {
  [MAIN]: ['อาคารที่ตู้นี้จ่าย', 'แรงดันเฟสกับนิวทรัล (V)', 'กระแส L1 (A)', 'กระแส L2 (A)', 'กระแส L3 (A)', 'พิกัดเบรกเกอร์เมน (A)', 'เวลาและสภาพโหลดขณะวัด'],
  'หม้อแปลง': ['ขนาด (kVA)', 'แรงดันด้านแรงสูง (kV)', 'แรงดันด้านแรงต่ำ (V)', 'จำนวนเฟส', 'อิมพีแดนซ์ (%Z)', 'เวกเตอร์กรุ๊ป', 'ตำแหน่งแทป', 'ชนิด (น้ำมัน/แห้ง)', 'การติดตั้ง (นั่งร้าน/แขวน/ลาน/ห้อง)', 'ยี่ห้อและปีที่ผลิต', 'สภาพที่เห็น'],
  'ระบบจำหน่ายแรงสูง': ['แรงดัน (kV)', 'ชนิดและขนาดสาย', 'ความยาวจากจุดรับไฟถึงหม้อแปลง (ม.)', 'ชนิดและพิกัดอุปกรณ์ป้องกัน', 'พิกัดกับดักฟ้าผ่า', 'ชนิดและความสูงเสา', 'จำนวนเสา', 'สภาพที่เห็น'],
  'ระบบจำหน่ายแรงต่ำ': ['ระบบ (เฟสและจำนวนสาย)', 'แรงดัน (V)', 'ชนิดและขนาดสาย', 'วิธีเดินสาย', 'ความยาว (ม.)', 'จากไหนถึงไหน', 'สภาพที่เห็น'],
  'ตัวนำประธาน': ['ชนิดสาย', 'ขนาดสายเฟส (ตร.มม.)', 'ขนาดสายนิวทรัล (ตร.มม.)', 'จำนวนเส้นต่อเฟส', 'วิธีเดินสาย', 'ความยาว (ม.)', 'จากไหนถึงไหน', 'สภาพที่เห็น'],
  'บริภัณฑ์ประธาน': ['ชนิด (เบรกเกอร์/สวิตช์ฟิวส์)', 'พิกัดกระแส AT (A)', 'ขนาดโครง AF (A)', 'พิกัดตัดกระแสลัดวงจร IC (kA)', 'จำนวนขั้ว', 'ยี่ห้อและรุ่น', 'ตำแหน่งติดตั้ง', 'การต่อฝากนิวทรัลกับดิน (มี/ไม่มี/ไม่เห็น)', 'สภาพที่เห็น'],
  'มิเตอร์': ['ขนาดมิเตอร์ (A)', 'จำนวนเฟส', 'อัตราส่วน CT', 'เลขอ่านมิเตอร์ (kWh)', 'ประเภทผู้ใช้ไฟ'],
  'ระบบสายดิน': ['ขนาดสายต่อหลักดิน (ตร.มม.)', 'ชนิดและขนาดหลักดิน', 'ความต้านทานดินที่วัด (Ω)', 'สายดินบริภัณฑ์ (มี/ไม่มี)', 'สภาพที่เห็น'],
  'เครื่องกำเนิดไฟฟ้า': ['ขนาด (kVA)', 'แรงดัน (V)', 'พิกัดสวิตช์สับเปลี่ยน (A)', 'โหลดที่จ่าย', 'สภาพที่เห็น'],
};

// The record's detail text: what was filled, then what is still missing, so a gap is never silent.
export function compose(name, values, note = '') {
  const labels = TEMPLATES[name];
  const clean = labels.map((label, i) => String(values[i] ?? '').trim());
  const missing = labels.filter((label, i) => !clean[i]);
  return [
    ...labels.map((label, i) => clean[i] && `${label}: ${clean[i]}`).filter(Boolean),
    note.trim() && `หมายเหตุ: ${note.trim()}`,
    missing.length ? `ยังไม่ได้ข้อมูล (${missing.length}/${labels.length}): ${missing.join(', ')}` : `ข้อมูลครบ ${labels.length} รายการ`,
  ].filter(Boolean).join('\n');
}

// For someone who is not an engineer: nothing here asks them to open or touch equipment.
export const FIELD_HINT = 'ไม่ทราบให้เว้นว่าง แล้วถ่ายรูปป้าย';
export const SAFETY_HINT = 'อ่านจากป้ายและถ่ายรูปจากด้านนอก ไม่ต้องเปิดฝาหรือแตะอุปกรณ์';

// What the job has for each kind of equipment, from its saved records (newest first): how many, and how many items the newest still lacks.
export function coverage(records) {
  return Object.keys(TEMPLATES).map(name => {
    const found = records.filter(record => record.category === name);
    const gap = /ยังไม่ได้ข้อมูล \((\d+)\//.exec(found[0]?.observation || '');
    return { name, count: found.length, missing: gap ? Number(gap[1]) : 0 };
  });
}
export const coverageText = ({ name, count, missing }) => `${name}: ${count ? `${count} รายการ${missing ? ` ขาด ${missing} ข้อ` : ''}` : 'ยังไม่มี'}`;

// Apparent power at the moment of the reading: phase-to-neutral voltage times the sum of the phase currents.
// A blank phase counts as 0 (a single-phase panel); without a voltage or any current there is no figure.
export function mainLoad(record) {
  const value = label => (new RegExp(`^${label.replace(/[()]/g, '\\$&')}: (.*)$`, 'm').exec(record.observation || '') || [])[1] || '';
  const number = label => (/^\d+(\.\d+)?$/.test(value(label).trim()) ? Number(value(label)) : null);
  const [volts, ...amps] = [TEMPLATES[MAIN][1], ...TEMPLATES[MAIN].slice(2, 5)].map(number);
  const kva = volts > 0 && amps.some(amp => amp !== null) ? Math.round(volts * amps.reduce((sum, amp) => sum + (amp || 0), 0) / 10) / 100 : null;
  return { panel: record.location || '', serves: value(TEMPLATES[MAIN][0]), kva, amps, volts, breaker: number(TEMPLATES[MAIN][5]) };
}
// The newest reading of each panel, then the total. A snapshot, not a peak: sizing from it is the engineer's call.
export function mainsSummary(records) {
  const seen = new Set();
  const rows = records.filter(record => record.category === MAIN && !seen.has(record.location) && seen.add(record.location)).map(mainLoad);
  const lines = rows.map(row => `${row.panel}${row.serves ? ` จ่าย ${row.serves}` : ''}: ` + (row.kva === null ? 'ยังคำนวณไม่ได้'
    : `${row.kva} kVA ขณะวัด (L1 ${row.amps[0] ?? '-'}, L2 ${row.amps[1] ?? '-'}, L3 ${row.amps[2] ?? '-'} A ที่ ${row.volts} V)`) +
    (row.breaker ? ` เมน ${row.breaker} A` : ''));
  const known = rows.filter(row => row.kva !== null);
  const total = Math.round(known.reduce((sum, row) => sum + row.kva, 0) * 100) / 100;
  return { lines, total: rows.length ? `รวมขณะวัด ${total} kVA จาก ${known.length} ตู้${rows.length > known.length ? ` (อีก ${rows.length - known.length} ตู้ยังคำนวณไม่ได้)` : ''}` : 'ยังไม่มี' };
}
