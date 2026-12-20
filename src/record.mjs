import { PHOTO_PRIVACY_NOTE } from './fields.mjs';

// Controlled vocabulary: the survey must never invent an engineering conclusion.
export const STATUSES = ['ยังไม่ยืนยัน', 'ตรวจแล้ว', 'ต้องตรวจซ้ำ'];
const STATUS_SET = new Set(STATUSES);

// Version 2 added the optional `loads` array (load schedule rows) and version
// 3 the optional `panels` array (how each panel is fed). Older files simply
// lack them and still restore.
export const BACKUP_VERSION = 3;
export const BACKUP_KIND = 'school-electrical-survey';

export const MAX_TEXT = 2000;
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_ID = 80;

// Per-field bounds, in one place so normalisation and validation cannot drift.
// Normalisation shortens anything longer, which would silently drop the tail of
// the surveyor's text, so validateRecord reports an overlong value as invalid
// instead of letting the truncation happen. Keep these in step with the
// maxlength attributes on the form in index.html.
export const LIMITS = Object.freeze({
  id: MAX_ID,
  category: 80,
  location: 200,
  observation: MAX_TEXT,
  measurement: 200,
  unit: 40,
  source: 200,
  time: 40,
  createdAt: 40,
  updatedAt: 40,
});

const FIELD_LABELS = Object.freeze({
  id: 'รหัส',
  category: 'ประเภท',
  location: 'ตำแหน่ง',
  observation: 'รายละเอียด',
  measurement: 'ค่าที่วัด',
  unit: 'หน่วย',
  source: 'แหล่งที่มา',
  time: 'เวลาบันทึก',
  createdAt: 'เวลาสร้างรายการ',
  updatedAt: 'เวลาแก้ไขรายการ',
});

const isInlineImage = value => typeof value === 'string' && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\r\n]+$/i.test(value);

const cleanText = (value, max = MAX_TEXT) => {
  if (value === undefined || value === null) return '';
  let text = String(value).replace(/\u0000/g, '');
  if (text.length > max) text = text.slice(0, max);
  return text;
};

// measurement keeps its recorded form: "0" stays "0", "" (empty) stays "".
// Only obviously hostile text is trimmed, never rewritten into a number.
const cleanMeasurement = value => cleanText(value, LIMITS.measurement).trim();

export function cleanId(value) {
  const id = cleanText(value, LIMITS.id).replace(/[^\w.-]/g, '');
  return /^[a-z0-9][\w.-]*$/i.test(id) ? id : '';
}

// Deterministic content fingerprint so the same observation keeps the same id
// across exports, and duplicates can be detected without overwriting anything.
export function fingerprint(record) {
  const parts = ['category', 'location', 'observation', 'measurement', 'unit', 'source', 'status', 'time']
    .map(key => `${key}=${cleanText(record[key])}`).join('\u0001');
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  for (let i = 0; i < parts.length; i += 1) {
    const code = parts.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + code, 0x85ebca6b) >>> 0;
  }
  return (h1.toString(36) + h2.toString(36)).slice(0, 20);
}

export function newId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return 'r-' + globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 24);
  }
  return 'r-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
}

export function isInlineImageUrl(value) {
  return isInlineImage(value) && value.length <= MAX_PHOTO_BYTES * 1.4;
}

// Normalize any incoming object (form, backup file, IndexedDB row) into a safe
// record. Unknown fields are dropped; nothing is silently invented.
export function normalizeRecord(input, { now = new Date() } = {}) {
  const data = input && typeof input === 'object' ? input : {};
  const time = cleanText(data.time, LIMITS.time) || new Date(now).toISOString();
  const base = {
    id: cleanId(data.id) || ('f-' + fingerprint({ ...data, time })),
    category: cleanText(data.category, LIMITS.category),
    location: cleanText(data.location, LIMITS.location),
    observation: cleanText(data.observation, LIMITS.observation),
    measurement: cleanMeasurement(data.measurement),
    unit: cleanText(data.unit, LIMITS.unit),
    source: cleanText(data.source, LIMITS.source),
    status: STATUS_SET.has(data.status) ? data.status : STATUSES[0],
    time,
    photo: isInlineImage(data.photo) ? data.photo : null,
  };
  base.createdAt = cleanText(data.createdAt, LIMITS.time) || base.time;
  base.updatedAt = cleanText(data.updatedAt, LIMITS.time) || base.time;
  return base;
}

const REQUIRED = ['category', 'observation'];

// Boundary check that runs on raw incoming data (form, backup file) BEFORE
// normalisation. Normalisation shortens overlong text and replaces an
// out-of-vocabulary status with the default, which changes what was recorded —
// so this function refuses those records up front and says why, instead of
// letting the caller believe the original value was stored.
export function validateRecord(input) {
  const errors = [];
  if (!input || typeof input !== 'object') return { ok: false, errors: ['รายการไม่ใช่ข้อมูลที่ถูกต้อง'] };

  // Overlong is judged on the null-stripped length, the same basis normalisation
  // caps on: a value that is longer than the cap loses its tail when stored, so
  // it is refused up front rather than truncated behind the surveyor's back.
  for (const [key, limit] of Object.entries(LIMITS)) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (String(value).replace(/\u0000/g, '').length > limit) {
      errors.push(`${FIELD_LABELS[key]}ยาวเกินกำหนด (สูงสุด ${limit} ตัวอักษร) กรุณาตัดให้สั้นลงก่อนนำเข้า`);
    }
  }

  if (input.status !== undefined && input.status !== null && String(input.status).trim() !== '' && !STATUS_SET.has(input.status)) {
    errors.push(`สถานะ "${String(input.status)}" ไม่อยู่ในรายการที่ระบบรองรับ`);
  }
  if (input.photo && !isInlineImageUrl(input.photo)) errors.push('ภาพประกอบต้องเป็นไฟล์ภาพที่อ่านจากเครื่องเท่านั้น');
  for (const key of REQUIRED) {
    if (!cleanText(input[key]).trim()) errors.push(`ต้องระบุ${FIELD_LABELS[key]}`);
  }
  return { ok: errors.length === 0, errors };
}

export function makeBackup(records, { now = new Date(), loads = [], panels = [] } = {}) {
  return {
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date(now).toISOString(),
    count: records.length,
    warnings: [
      'ไฟล์สำรองนี้เก็บในเครื่องนี้เท่านั้น ไม่ใช่ที่เก็บถาวรที่เชื่อถือได้',
      PHOTO_PRIVACY_NOTE,
    ],
    records,
    loads,
    panels,
  };
}

function readBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: 'ไฟล์ไม่ใช่ JSON ที่ถูกต้อง อ่านไม่ได้' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'โครงสร้างไฟล์สำรองไม่ถูกต้อง' };
  if (parsed.kind !== BACKUP_KIND) return { error: 'ไฟล์นี้ไม่ใช่ไฟล์สำรองของโปรเจกต์นี้' };
  if (!Number.isInteger(parsed.version) || parsed.version < 1) return { error: 'ไม่พบเลขรุ่นของไฟล์สำรอง' };
  if (parsed.version > BACKUP_VERSION) return { error: `ไฟล์สำรองรุ่น ${parsed.version} ใหม่กว่าที่โปรแกรมนี้รองรับ (รุ่น ${BACKUP_VERSION})` };
  if (!Array.isArray(parsed.records)) return { error: 'ไม่พบรายการสำรวจในไฟล์สำรอง' };
  if (parsed.loads !== undefined && !Array.isArray(parsed.loads)) return { error: 'ตารางโหลดในไฟล์สำรองไม่ถูกต้อง' };
  if (parsed.panels !== undefined && !Array.isArray(parsed.panels)) return { error: 'ข้อมูลตู้ในไฟล์สำรองไม่ถูกต้อง' };
  return { parsed };
}

// Merge policy: existing records are never overwritten or deleted. Incoming
// records whose id already exists are reported without overwriting them.
export function mergeBackup(existing, text, { now = new Date() } = {}) {
  const read = readBackup(text);
  if (read.error) return { ok: false, error: read.error, added: [], duplicates: [], invalid: [], total: existing.length };

  const byId = new Map();
  for (const record of existing) {
    byId.set(record.id, record);
  }

  const added = [];
  const duplicates = [];
  const invalid = [];

  for (const raw of read.parsed.records) {
    const check = validateRecord(raw);
    if (!check.ok) {
      invalid.push({ reason: check.errors.join(' / '), record: raw });
      continue;
    }
    const record = normalizeRecord(raw, { now });
    if (byId.has(record.id)) {
      duplicates.push({ id: record.id, reason: 'มีรหัสนี้อยู่แล้ว (คงข้อมูลเดิมไว้)' });
      continue;
    }
    byId.set(record.id, record);
    added.push(record);
  }

  return {
    ok: true,
    added,
    duplicates,
    invalid,
    total: existing.length + added.length,
    version: read.parsed.version,
    // Raw load rows; src/loads.mjs validates and merges them.
    loads: read.parsed.loads || [],
    panels: read.parsed.panels || [],
    // Set by a backup made while the panel store could not be read.
    panelsUnavailable: typeof read.parsed.panelsUnavailable === 'string' ? read.parsed.panelsUnavailable.slice(0, 300) : '',
  };
}
