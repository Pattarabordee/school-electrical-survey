import { DB_SUFFIX } from './job.mjs';
// IndexedDB persistence for one browser on one device.
// Storage is best-effort: it is not a reliable backup and can be cleared by the
// browser, private mode or an OS reset. Every failure surfaces to the UI.

const DB_NAME = 'school-electrical-survey' + DB_SUFFIX;
const DB_VERSION = 1;
const STORE = 'records';

export class StorageError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'StorageError';
    this.cause = cause;
  }
}

const wrap = (message, error) => {
  if (error instanceof StorageError) return error;
  return new StorageError(message, error);
};

// IndexedDB reports every write failure through tx.error, but the reasons are
// very different. Telling someone "the disk is full" when the real cause is a
// duplicate id (or a closed database) sends them to fix the wrong thing, so the
// message is chosen from the error name. Pure and exported so Node can test it.
export function storageErrorMessage(error) {
  const name = error && error.name;
  if (name === 'ConstraintError') return 'มีรายการรหัสเดียวกันอยู่แล้ว จึงไม่บันทึกซ้ำ (ข้อมูลเดิมไม่ถูกแก้ไข)';
  if (name === 'QuotaExceededError') return 'พื้นที่เก็บข้อมูลในเบราว์เซอร์เต็ม กรุณาส่งออกไฟล์สำรองก่อน แล้วลบข้อมูลเก่าในเบราว์เซอร์';
  if (name === 'InvalidStateError') return 'ฐานข้อมูลถูกปิดไปแล้ว กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง';
  return 'บันทึกไม่สำเร็จ';
}

// Each database holds exactly one object store. The load schedule and the
// panel records live in their own databases so the survey database is never
// upgraded or touched by them.
export const LOADS_DB = 'school-electrical-loads' + DB_SUFFIX;
export const PANELS_DB = 'school-electrical-panels' + DB_SUFFIX;
const STORES = { [DB_NAME]: STORE, [LOADS_DB]: 'loads', [PANELS_DB]: 'panels' };
const storeOf = db => STORES[db.name];

export function open(name = DB_NAME) {
  const storeName = STORES[name];
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new StorageError('เบราว์เซอร์นี้ไม่รองรับ IndexedDB จึงบันทึกในเครื่องไม่ได้ (ยังส่งออกได้)'));
    let request;
    try {
      request = indexedDB.open(name, DB_VERSION);
    } catch (error) {
      return reject(wrap('เปิดฐานข้อมูลในเบราว์เซอร์ไม่สำเร็จ', error));
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) {
        const store = db.createObjectStore(storeName, { keyPath: 'id' });
        if (storeName === STORE) store.createIndex('time', 'time');
      }
    };
    request.onerror = () => reject(wrap('เปิดฐานข้อมูลในเบราว์เซอร์ไม่สำเร็จ', request.error));
    request.onblocked = () => reject(new StorageError('ฐานข้อมูลถูกเปิดในแท็บอื่นค้างอยู่ กรุณาปิดแท็บอื่นแล้วลองใหม่'));
    request.onsuccess = () => resolve(request.result);
  });
}

function run(db, mode, work) {
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(storeOf(db), mode);
    } catch (error) {
      return reject(wrap('เริ่มบันทึกไม่สำเร็จ', error));
    }
    const store = tx.objectStore(storeOf(db));
    let result;
    try {
      result = work(store);
    } catch (error) {
      return reject(wrap('คำสั่งบันทึกผิดพลาด', error));
    }
    tx.oncomplete = () => resolve(result);
    // The failing request's error bubbles here before the transaction has an
    // error of its own, so read it from the event: tx.error is still null.
    tx.onerror = event => {
      const error = (event && event.target && event.target.error) || tx.error;
      reject(wrap(storageErrorMessage(error), error));
    };
    // A quota failure can abort at commit with no failing request.
    tx.onabort = () => reject(wrap(tx.error && tx.error.name === 'QuotaExceededError' ? storageErrorMessage(tx.error) : 'การบันทึกถูกยกเลิกก่อนสำเร็จ', tx.error));
  });
}

const requestValue = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(wrap('อ่านข้อมูลไม่สำเร็จ', request.error));
});

export async function list(db) {
  const store = db.transaction(storeOf(db), 'readonly').objectStore(storeOf(db));
  const all = await requestValue(store.getAll());
  return all.sort((a, b) => String(b.time).localeCompare(String(a.time)));
}

// Whole-record puts inside one transaction: the record row is only replaced
// when the transaction commits, so a crash mid-save cannot half-write a record.
// Tells the cloud sender that something new is stored. Node has no global dispatchEvent, hence the ?.
const saved = () => globalThis.dispatchEvent?.(new Event('survey-saved'));

export async function add(db, record) {
  await run(db, 'readwrite', store => store.add(record));
  saved();
  return record;
}

export async function put(db, record) {
  await run(db, 'readwrite', store => store.put(record));
  saved();
  return record;
}

export async function addMany(db, records) {
  await run(db, 'readwrite', store => {
    for (const record of records) store.add(record);
  });
  saved();
  return records;
}

export async function get(db, id) {
  const store = db.transaction(storeOf(db), 'readonly').objectStore(storeOf(db));
  return requestValue(store.get(id));
}

// Non-destructive: records are never removed here, only the whole local copy
// can be exported first. Deletion is intentionally not implemented.
