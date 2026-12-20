// What to write down for each kind of equipment, so the surveyor is not left to remember it.
// shortcut: a draft list by the app's author, not taken from a standard; the owner's engineers should review it.
// shortcut: the answers are stored as "label: value" lines in the record's detail text, not as columns; give them their own fields when reports need to sort or sum them.
export const TEMPLATES = {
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
