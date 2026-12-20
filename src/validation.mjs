// Field logic checks that run BEFORE a survey record is saved.
//
// Goal: catch missing or inconsistent information while the surveyor is still
// standing at the point being inspected, so the same place does not have to be
// visited a second time. Everything here is derived only from fields this
// project already records: category, location, observation, measurement, unit,
// source, status, time, photo.
//
// Deliberate boundaries (read before extending):
//   * No engineering thresholds or electrical limits are invented. Nothing here
//     says a reading is "too high", "out of range" or unsafe. It only reports
//     that information is missing or internally inconsistent.
//   * Measurements may be signed. A negative reading and a reading of 0 are
//     valid recorded values and are preserved exactly as entered. Zero is never
//     treated as "empty", and no check requires a non-negative value.
//   * Raw readings that are not plain numbers ("OL", "<0.5", "ประมาณ 5",
//     "3.2/3.1") are kept as recorded. They raise an acknowledgeable warning, not
//     a refusal, unless the caller opts into strict numeric mode.
//   * Missing information is a WARNING the surveyor can acknowledge and save
//     past. Only intrinsically invalid input is a blocking ERROR: a record with
//     no description at all, or a photo that cannot be stored.
//
// Integration interface (the caller owns the form and the storage):
//   const result = checkRecord(formValues, { now: new Date(), history: records });
//   if (result.errors.length) {
//     // mark result.errors[i].field with aria-invalid, show the blocking list,
//     // do NOT save. Errors cannot be acknowledged away.
//   } else {
//     // saving is allowed with or without warnings. Show result.warnings and let
//     // the surveyor tick "รับทราบ" on each one. After ticking, re-run with:
//     //   checkRecord(formValues, { ..., acknowledged: ['W_LOCATION_MISSING'] })
//     // acknowledged codes move to result.acknowledgedWarnings and are dropped
//     // from result.warnings, but the underlying data is never changed.
//   }
//   checkRecord never mutates its input.

import { STATUSES, isInlineImageUrl } from './record.mjs';

const STATUS_SET = new Set(STATUSES);

export const SEVERITY = Object.freeze({ ERROR: 'error', WARNING: 'warning' });

// Blocking codes. Intrinsically invalid only.
export const ERROR_CODES = Object.freeze({
  NOT_A_RECORD: 'E_NOT_A_RECORD',
  CATEGORY_REQUIRED: 'E_CATEGORY_REQUIRED',
  OBSERVATION_REQUIRED: 'E_OBSERVATION_REQUIRED',
  PHOTO_INVALID: 'E_PHOTO_INVALID',
  MEASUREMENT_NOT_NUMERIC: 'E_MEASUREMENT_NOT_NUMERIC',
});

// Acknowledgeable codes. None of these ever blocks saving.
export const WARNING_CODES = Object.freeze({
  LOCATION_MISSING: 'W_LOCATION_MISSING',
  SOURCE_MISSING: 'W_SOURCE_MISSING',
  MEASUREMENT_MISSING: 'W_MEASUREMENT_MISSING',
  UNIT_MISSING: 'W_UNIT_MISSING',
  UNIT_WITHOUT_MEASUREMENT: 'W_UNIT_WITHOUT_MEASUREMENT',
  MEASUREMENT_RAW: 'W_MEASUREMENT_RAW',
  STATUS_INVALID: 'W_STATUS_INVALID',
  VERIFIED_WITHOUT_MEASUREMENT: 'W_VERIFIED_WITHOUT_MEASUREMENT',
  TIME_INVALID: 'W_TIME_INVALID',
  TIME_IN_FUTURE: 'W_TIME_IN_FUTURE',
  DUPLICATE_CONTENT: 'W_DUPLICATE_CONTENT',
  UNIT_CONFLICT: 'W_UNIT_CONFLICT',
});

const text = value => (value === undefined || value === null ? '' : String(value));
const norm = value => text(value).trim().toLowerCase();

// A clock-sanity bound, not an engineering rule: a timestamp more than this far
// ahead of "now" is almost certainly a wrong clock or a mistyped time.
const DEFAULT_FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;

// Classify a recorded measurement without rewriting it.
//   missing -> blank (never measured, allowed)
//   number  -> a finite number (0 and negatives included)
//   raw     -> any other non-blank text, kept exactly as recorded
export function measurementKind(value) {
  const trimmed = text(value).trim();
  if (trimmed === '') return { kind: 'missing', value: '' };
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) return { kind: 'number', value: trimmed, number: numeric };
  return { kind: 'raw', value: trimmed };
}

// Content fingerprint that ignores time/status/source, so re-entering the same
// finding at a later moment is still recognised as the same observation.
// Used only for an acknowledgeable duplicate warning; a 32-bit hash can collide,
// so it is never used to delete or overwrite anything.
const CORE_FIELDS = ['category', 'location', 'observation', 'measurement', 'unit'];
// Unit is compared case-sensitively: SI prefixes are case-significant ("mA"
// milliamp vs "MA" megaamp), so folding case would merge two different readings
// into a false duplicate. The other fields stay case/space insensitive.
const corePart = (record, key) => (key === 'unit' ? text(record && record[key]).trim() : norm(record && record[key]));
export function contentKey(record) {
  const parts = CORE_FIELDS.map(key => corePart(record, key)).join('\u0001');
  let hash = 0x811c9dc5;
  for (let i = 0; i < parts.length; i += 1) {
    hash = Math.imul(hash ^ parts.charCodeAt(i), 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function assemble(errors, warnings, acknowledgedSet) {
  const acknowledgedWarnings = warnings.filter(item => acknowledgedSet.has(item.code));
  const active = warnings.filter(item => !acknowledgedSet.has(item.code));
  return {
    ok: errors.length === 0,
    canSave: errors.length === 0,
    errors,
    warnings: active,
    acknowledgedWarnings,
    counts: {
      errors: errors.length,
      warnings: active.length,
      acknowledged: acknowledgedWarnings.length,
    },
  };
}

// Main entry point. Returns structured diagnostics; never throws, never mutates.
export function checkRecord(input, options = {}) {
  const now = options.now === undefined || options.now === null ? new Date() : new Date(options.now);
  const history = Array.isArray(options.history) ? options.history : [];
  const acknowledgedSet = new Set(Array.isArray(options.acknowledged) ? options.acknowledged : []);
  const strictMeasurement = options.strictMeasurement === true;
  const futureToleranceMs = Number.isFinite(options.futureToleranceMs)
    ? options.futureToleranceMs
    : DEFAULT_FUTURE_TOLERANCE_MS;

  const errors = [];
  const warnings = [];
  const addError = (code, field, message) => errors.push({ code, field, severity: SEVERITY.ERROR, message });
  const addWarning = (code, field, message) => {
    if (!warnings.some(item => item.code === code)) warnings.push({ code, field, severity: SEVERITY.WARNING, message });
  };

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    addError(ERROR_CODES.NOT_A_RECORD, null, 'รายการไม่ใช่ข้อมูลที่ถูกต้อง');
    return assemble(errors, warnings, acknowledgedSet);
  }

  const category = text(input.category).trim();
  const location = text(input.location).trim();
  const observation = text(input.observation).trim();
  const source = text(input.source).trim();
  const unit = text(input.unit).trim();
  const status = text(input.status).trim();
  const rawTime = text(input.time).trim();
  const measurement = measurementKind(input.measurement);

  // Blocking: the two fields without which a record means nothing.
  if (!category) addError(ERROR_CODES.CATEGORY_REQUIRED, 'category', 'ต้องระบุประเภท');
  if (!observation) addError(ERROR_CODES.OBSERVATION_REQUIRED, 'observation', 'ต้องระบุรายละเอียด');

  // Blocking: a photo that is not an inline local image cannot be stored at all.
  if (input.photo && !isInlineImageUrl(input.photo)) {
    addError(ERROR_CODES.PHOTO_INVALID, 'photo', 'ภาพประกอบต้องเป็นไฟล์ภาพที่อ่านจากเครื่องเท่านั้น');
  }

  // Measurement: blank is allowed, raw text is kept, only strict mode blocks.
  if (measurement.kind === 'missing') {
    addWarning(
      WARNING_CODES.MEASUREMENT_MISSING,
      'measurement',
      'ยังไม่ได้บันทึกค่าที่วัด — ถ้าตรวจด้วยสายตาและไม่ต้องวัด ให้รับทราบแล้วบันทึกต่อ ถ้ามีค่าที่วัดได้ ควรวัดตอนนี้เพื่อไม่ต้องกลับมาอีก',
    );
  } else if (measurement.kind === 'raw') {
    if (strictMeasurement) {
      addError(ERROR_CODES.MEASUREMENT_NOT_NUMERIC, 'measurement', 'ค่าที่วัดต้องเป็นตัวเลข (โหมดเข้มงวด) หรือเว้นว่างไว้');
    } else {
      addWarning(
        WARNING_CODES.MEASUREMENT_RAW,
        'measurement',
        'ค่าที่วัดไม่ใช่ตัวเลขล้วน (เช่น OL, <0.5, ค่าประมาณ) — ระบบเก็บค่าไว้ตามที่บันทึก แต่จะนำไปเปรียบเทียบเป็นตัวเลขไม่ได้',
      );
    }
  }

  // Measurement and unit belong together; each alone is a warning, not an error.
  if (measurement.kind !== 'missing' && !unit) {
    addWarning(WARNING_CODES.UNIT_MISSING, 'unit', 'มีค่าที่วัดแต่ยังไม่ได้ระบุหน่วย — ตัวเลขจะตีความภายหลังไม่ได้');
  }
  if (measurement.kind === 'missing' && unit) {
    addWarning(WARNING_CODES.UNIT_WITHOUT_MEASUREMENT, 'unit', 'ระบุหน่วยแต่ไม่มีค่าที่วัด — ตรวจสอบว่าลืมกรอกค่าหรือไม่');
  }

  if (status && !STATUS_SET.has(status)) {
    addWarning(WARNING_CODES.STATUS_INVALID, 'status', `สถานะ "${status}" ไม่อยู่ในรายการที่ระบบรองรับ จะถูกบันทึกเป็น "${STATUSES[0]}"`);
  }
  if (status === 'ตรวจแล้ว' && measurement.kind === 'missing') {
    addWarning(WARNING_CODES.VERIFIED_WITHOUT_MEASUREMENT, 'measurement', 'สถานะ "ตรวจแล้ว" แต่ไม่มีค่าที่วัด — ตรวจสอบว่าตั้งสถานะถูกต้องหรือไม่');
  }

  if (!location) {
    addWarning(WARNING_CODES.LOCATION_MISSING, 'location', 'ยังไม่ได้ระบุตำแหน่ง — ภายหลังจะหาจุดเดิมไม่เจอ และอาจต้องกลับไปสำรวจซ้ำ');
  }
  if (!source) {
    addWarning(WARNING_CODES.SOURCE_MISSING, 'source', 'ยังไม่ได้ระบุแหล่งที่มา/วิธีได้มา — ผู้ตรวจสอบภายหลังจะไม่รู้ว่าข้อมูลนี้ได้มาอย่างไร');
  }

  // Time: blank is fine (the app fills it with "now"); only a value that was
  // actually typed is judged, and it is judged for readability and clock sanity.
  if (rawTime) {
    const parsed = Date.parse(rawTime);
    if (Number.isNaN(parsed)) {
      addWarning(WARNING_CODES.TIME_INVALID, 'time', 'อ่านเวลาบันทึกเป็นวันที่ไม่ได้ — รายการนี้อาจถูกเรียงลำดับผิด');
    } else if (parsed > now.getTime() + futureToleranceMs) {
      addWarning(WARNING_CODES.TIME_IN_FUTURE, 'time', 'เวลาบันทึกอยู่ในอนาคต — ตรวจสอบนาฬิกาของเครื่องหรือเวลาที่กรอก');
    }
  }

  // Cross-record checks need a real observation to compare against.
  if (category && observation && history.length) {
    const key = contentKey(input);
    if (history.some(record => record && contentKey(record) === key)) {
      addWarning(WARNING_CODES.DUPLICATE_CONTENT, null, 'เนื้อหาซ้ำกับรายการที่มีอยู่แล้ว — ตรวจสอบว่าได้บันทึกซ้ำหรือไม่ (ยังบันทึกต่อได้)');
    }

    if (unit && location) {
      const conflict = history.find(record => {
        if (!record) return false;
        if (norm(record.category) !== norm(category) || norm(record.location) !== norm(location)) return false;
        const existingUnit = text(record.unit).trim();
        // Case-sensitive on purpose: "mA" and "MA" are different SI magnitudes,
        // so a changed prefix must surface as a unit conflict, not pass silently.
        return existingUnit !== '' && existingUnit !== unit;
      });
      if (conflict) {
        addWarning(
          WARNING_CODES.UNIT_CONFLICT,
          'unit',
          `ประเภทและตำแหน่งเดียวกันเคยบันทึกหน่วย "${text(conflict.unit).trim()}" ไว้ แต่ครั้งนี้ใช้ "${unit}" — ตรวจสอบหน่วยให้ตรงกัน`,
        );
      }
    }
  }

  return assemble(errors, warnings, acknowledgedSet);
}

// One-line summary for a status area.
export function describeResult(result) {
  if (!result || !result.counts) return '';
  const { errors, warnings, acknowledged } = result.counts;
  if (errors) return `บันทึกไม่ได้ ${errors} ข้อ · ข้อเตือน ${warnings} ข้อ`;
  if (warnings) return `บันทึกได้ แต่มีข้อเตือน ${warnings} ข้อ`;
  if (acknowledged) return `บันทึกได้ (รับทราบข้อเตือนแล้ว ${acknowledged} ข้อ)`;
  return 'บันทึกได้ ไม่พบข้อควรตรวจสอบ';
}
