import { FIELDS, OBSERVATION_NOTE } from './fields.mjs';
import { csv, html as htmlExport, markdown } from './export.mjs';
import { makeBackup, mergeBackup, newId, normalizeRecord, validateRecord, isInlineImageUrl, BACKUP_VERSION } from './record.mjs';
import * as db from './db.mjs';
import { checkRecord } from './validation.mjs';
import { initLoads } from './load-ui.mjs';
import { startCloud } from './cloud.mjs';
import { startFlow } from './flow.mjs';

const $ = id => document.getElementById(id);
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1600;

let database = null;
let records = [];
let pendingPhoto = null;
let photoGeneration = 0;
let photoProcessing = false;
let warnedValues = null;
let loadsApi = null;

/* ---------- status and error reporting ---------- */

function notice(message, kind = '') {
  const box = $('storage-status');
  box.className = 'notice' + (kind ? ' ' + kind : '');
  box.textContent = message;
  box.hidden = kind !== 'err'; // shown only when storage cannot be used
}

function alertBox(kind, title, lines = []) {
  const wrap = document.createElement('div');
  wrap.className = 'alert' + (kind === 'ok' ? ' ok' : '');
  const strong = document.createElement('strong');
  strong.textContent = title;
  wrap.append(strong);
  if (lines.length) {
    const ul = document.createElement('ul');
    for (const line of lines) {
      const li = document.createElement('li');
      li.textContent = line;
      ul.append(li);
    }
    wrap.append(ul);
  }
  $('alerts').prepend(wrap);
  // Move focus to the alert container itself (it is the focusable element); a
  // <strong> is not focusable, so focusing it would leave the alert unannounced
  // to keyboard and screen-reader users.
  wrap.tabIndex = -1;
  wrap.focus();
  return wrap;
}

function clearAlerts() {
  $('alerts').replaceChildren();
}

/* ---------- photo handling (local only) ---------- */

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('อ่านไฟล์ภาพไม่สำเร็จ'));
    reader.readAsDataURL(file);
  });
}

function shrinkImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(image.width, image.height));
      if (scale === 1 && dataUrl.length <= 900 * 1024) return resolve(dataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) return reject(new Error('ย่อขนาดภาพไม่สำเร็จ (เบราว์เซอร์ไม่รองรับ)'));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/jpeg', 0.82);
      resolve(out);
    };
    image.onerror = () => reject(new Error('ไฟล์นี้ไม่ใช่ภาพที่เบราว์เซอร์อ่านได้'));
    image.src = dataUrl;
  });
}

async function handlePhotoChange() {
  const generation = ++photoGeneration;
  photoProcessing = false;
  pendingPhoto = null;
  const input = $('photo');
  const file = input.files && input.files[0];
  if (!file) {
    pendingPhoto = null;
    $('photo-preview').hidden = true;
    return;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    pendingPhoto = null;
    input.value = '';
    $('photo-preview').hidden = true;
    alertBox('err', 'ภาพใหญ่เกินไป', [`เลือกภาพที่มีขนาดไม่เกิน ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB แล้วระบบจะย่อขนาดให้เอง`]);
    return;
  }
  photoProcessing = true;
  try {
    const raw = await fileToDataUrl(file);
    if (!raw.startsWith('data:image/')) throw new Error('ไฟล์ที่เลือกไม่ใช่ภาพ');
    const image = await shrinkImage(raw);
    if (generation !== photoGeneration) return;
    if (!isInlineImageUrl(image)) throw new Error('ภาพที่ประมวลผลแล้วไม่ถูกต้อง');
    pendingPhoto = image;
    $('photo-img').src = pendingPhoto;
    $('photo-preview').hidden = false;
  } catch (error) {
    if (generation !== photoGeneration) return;
    pendingPhoto = null;
    input.value = '';
    $('photo-preview').hidden = true;
    alertBox('err', 'ใช้ภาพนี้ไม่ได้', [error.message]);
  } finally {
    if (generation === photoGeneration) photoProcessing = false;
  }
}

/* ---------- list rendering ---------- */

function renderRecords() {
  const list = $('records');
  list.replaceChildren();
  $('count').textContent = String(records.length);
  $('empty').hidden = records.length > 0;
  if (database) notice(`พร้อมใช้งาน · บันทึกในเบราว์เซอร์นี้เท่านั้น (${records.length} รายการ)`, 'ok');

  const entries = records.slice(0, 200);
  for (const record of entries) {
    const li = document.createElement('li');
    const heading = document.createElement('h3');
    heading.textContent = record.category || '(ไม่ระบุประเภท)';
    li.append(heading);

    const dl = document.createElement('dl');
    for (const [key, label] of FIELDS) {
      if (key === 'photo' || key === 'category') continue;
      const value = key === 'measurement'
        ? (record.measurement === '' ? '(เว้นว่าง — ยังไม่ได้วัด)' : record.measurement)
        : String(record[key] ?? '');
      if (!value) continue;
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      dl.append(dt, dd);
    }
    li.append(dl);

    if (isInlineImageUrl(record.photo)) {
      const img = document.createElement('img');
      img.src = record.photo;
      img.alt = `ภาพประกอบ: ${record.category || 'รายการสำรวจ'}`;
      img.loading = 'lazy';
      li.append(img);
    }
    list.append(li);
  }
  if (records.length > entries.length) {
    const more = document.createElement('li');
    more.textContent = `แสดง 200 รายการแรกจาก ${records.length} รายการ ใช้การส่งออกเพื่อดูทั้งหมด`;
    list.append(more);
  }
}

/* ---------- save ---------- */

function formValues() {
  const time = $('time').value;
  return {
    category: $('category').value,
    location: $('location').value,
    observation: $('observation').value,
    measurement: $('measurement').value,
    unit: $('unit').value,
    source: $('source').value,
    status: $('status').value,
    time,
    photo: pendingPhoto,
  };
}

function setInvalid(keys, invalid) {
  for (const key of keys) {
    const element = $(key);
    if (!element) continue;
    if (invalid) element.setAttribute('aria-invalid', 'true');
    else element.removeAttribute('aria-invalid');
  }
}

async function onSave(event) {
  event.preventDefault();
  clearAlerts();
  if (photoProcessing) {
    alertBox('err', 'กำลังเตรียมภาพ', ['กรุณารอจนภาพตัวอย่างแสดงก่อนบันทึก']);
    return;
  }
  const values = formValues();
  const check = checkRecord(values, { history: records });
  setInvalid(['category', 'observation', 'measurement', 'unit', 'location', 'source', 'time', 'photo'], false);
  if (!check.ok) {
    warnedValues = null;
    $('save-warnings').hidden = true;
    $('save').textContent = 'บันทึกรายการ';
    setInvalid(check.errors.map(item => item.field), true);
    const alert = alertBox('err', 'ยังบันทึกไม่ได้ กรุณาตรวจแก้ช่องต่อไปนี้', check.errors.map(item => item.message));
    alert.focus();
    return;
  }
  const boundaryCheck = validateRecord(values);
  if (!boundaryCheck.ok) {
    alertBox('err', 'ยังบันทึกไม่ได้ กรุณาตรวจแก้ข้อมูล', boundaryCheck.errors).focus();
    return;
  }

  if (!database) {
    alertBox('err', 'ยังบันทึกไม่ได้', ['ที่เก็บข้อมูลในเครื่องยังไม่พร้อม', 'กรุณาอ่านข้อความสถานะด้านบนและลองบันทึกใหม่']);
    return;
  }

  const signature = JSON.stringify(values);
  if (check.warnings.length && warnedValues !== signature && document.body.classList.contains('all')) {
    warnedValues = signature;
    const panel = $('save-warnings');
    const heading = document.createElement('strong');
    heading.textContent = 'ข้อควรตรวจสอบก่อนบันทึก';
    const list = document.createElement('ul');
    for (const warning of check.warnings) {
      const item = document.createElement('li');
      item.textContent = warning.message;
      list.append(item);
    }
    panel.replaceChildren(heading, list);
    panel.hidden = false;
    $('save').textContent = 'รับทราบและบันทึก';
    panel.focus();
    return;
  }

  const button = $('save');
  button.disabled = true;
  button.textContent = 'กำลังบันทึก…';
  try {
    // Every new record gets a unique id. The content fingerprint is only used
    // for duplicate detection during restore, never as a key here: two people
    // (or one person twice) may legitimately record the same observation at the
    // same minute, and an identical fingerprint would make the second save fail
    // with a duplicate-key error.
    const record = normalizeRecord({ ...values, id: newId() });
    await db.add(database, record);
    warnedValues = null;
    $('save-warnings').hidden = true;
    records = [record, ...records];
    renderRecords();
    // Keep the shared context (what/where) and clear the unique observation,
    // so a repeated press cannot silently write the same observation twice.
    for (const key of ['observation', 'measurement', 'unit', 'source']) $(key).value = '';
    $('photo').value = '';
    pendingPhoto = null;
    $('photo-preview').hidden = true;
    $('time').value = toLocalInput(new Date());
    $('status').selectedIndex = 0; // a status belongs to one record, never carried to the next
    alertBox('ok', 'บันทึกแล้ว (อยู่ในเครื่องนี้เท่านั้น)');
  } catch (error) {
    alertBox('err', 'บันทึกไม่สำเร็จ', [error.message, 'ข้อมูลในช่องยังอยู่ครบ ลองบันทึกอีกครั้ง หรือส่งออกไฟล์สำรองก่อน']);
  } finally {
    button.disabled = false;
    button.textContent = 'บันทึกรายการ';
  }
}

/* ---------- export and backup ---------- */

function toLocalInput(date) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function stamp() {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
}

function download(filename, mime, content) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function exportRecords(format) {
  clearAlerts();
  try {
    if (!database) throw new Error('ที่เก็บข้อมูลยังไม่พร้อม กรุณาโหลดหน้าใหม่');
    records = await db.list(database);
    renderRecords();
    if (!records.length) {
      alertBox('err', 'ยังไม่มีข้อมูลให้ส่งออก', ['กรุณาบันทึกผลสำรวจอย่างน้อย 1 รายการก่อน']);
      return;
    }
    if (format === 'csv') download(`survey-${stamp()}.csv`, 'text/csv;charset=utf-8', csv(records));
    if (format === 'md') download(`survey-${stamp()}.md`, 'text/markdown;charset=utf-8', markdown(records));
    if (format === 'html') {
      download(`survey-${stamp()}.html`, 'text/html;charset=utf-8', htmlExport(records));
      alertBox('ok', 'ส่งออก HTML แล้ว', ['ไฟล์ HTML นี้ฝังภาพถ่ายไว้ด้วย จึงอาจมีข้อมูลส่วนบุคคล', 'กรุณาตรวจเนื้อหาก่อนส่งต่อให้ผู้อื่น']);
    } else {
      alertBox('ok', `ส่งออก ${format === 'csv' ? 'CSV' : 'Markdown'} แล้ว`);
    }
  } catch (error) {
    alertBox('err', 'ส่งออกไม่สำเร็จ', [error.message]);
  }
}

async function backup() {
  clearAlerts();
  try {
    if (!database) throw new Error('ที่เก็บข้อมูลยังไม่พร้อม กรุณาโหลดหน้าใหม่');
    records = await db.list(database);
    renderRecords();
    // A loads failure must not block backing up the survey records, but the
    // backup must say plainly that the load schedule is not in the file.
    let loads = [];
    let panels = [];
    let loadsMissing = loadsApi ? '' : 'ที่เก็บตารางโหลดไม่พร้อม';
    let panelProblem = '';
    if (loadsApi) {
      try {
        ({ loads, panels, panelProblem } = await loadsApi.snapshot());
      } catch (error) {
        loadsMissing = error.message;
      }
    }
    if (!records.length && !loads.length && !panels.length) {
      if (loadsMissing) throw new Error(`อ่านตารางโหลดไม่ได้ (${loadsMissing}) และไม่มีผลสำรวจให้สำรอง`);
      alertBox('err', 'ยังไม่มีข้อมูลให้สำรอง', ['กรุณาบันทึกผลสำรวจหรือแถวโหลดอย่างน้อย 1 รายการก่อน']);
      return;
    }
    const payload = makeBackup(records, { loads, panels });
    // Marks the file itself: an empty panels list here is "could not be read", not "none recorded".
    if (panelProblem) payload.panelsUnavailable = panelProblem;
    download(`survey-backup-${stamp()}.json`, 'application/json', JSON.stringify(payload, null, 2));
    if (loadsMissing) {
      alertBox('err', `สำรองได้เฉพาะผลสำรวจ ${records.length} รายการ ตารางโหลดไม่อยู่ในไฟล์นี้`, [loadsMissing, 'โหลดหน้าใหม่แล้วสำรองอีกครั้งเพื่อให้ได้ตารางโหลด']);
      return;
    }
    if (panelProblem) {
      alertBox('err', `สำรองผลสำรวจ ${records.length} รายการและตารางโหลด ${loads.length} แถวแล้ว แต่ข้อมูลตู้ไม่อยู่ในไฟล์นี้`, [panelProblem, 'โหลดหน้าใหม่แล้วสำรองอีกครั้งเพื่อให้ได้ข้อมูลตู้']);
      return;
    }
    alertBox('ok', `สำรองข้อมูลแล้ว: ผลสำรวจ ${records.length} รายการ (รวมภาพถ่าย) ตารางโหลด ${loads.length} แถว และข้อมูลตู้ ${panels.length} ตู้`, [
      'ไฟล์นี้เป็นสำเนาในเครื่องของคุณ ไม่ใช่ที่เก็บถาวรบนเซิร์ฟเวอร์',
      'เก็บไฟล์ไว้ในที่ที่ปลอดภัย เพราะมีข้อมูลส่วนบุคคลและภาพถ่าย',
    ]);
  } catch (error) {
    alertBox('err', 'สำรองข้อมูลไม่สำเร็จ', [error.message]);
  }
}

async function restore() {
  clearAlerts();
  const input = $('restore-file');
  const file = input.files && input.files[0];
  if (!file) {
    alertBox('err', 'ยังไม่ได้เลือกไฟล์', ['กรุณาเลือกไฟล์สำรอง JSON ก่อน']);
    return;
  }
  if (!database) {
    alertBox('err', 'ยังกู้คืนไม่ได้', ['ที่เก็บข้อมูลในเครื่องยังไม่พร้อม']);
    return;
  }
  let text;
  try {
    text = await file.text();
  } catch (error) {
    alertBox('err', 'อ่านไฟล์ไม่สำเร็จ', [error.message]);
    return;
  }

  try {
    records = await db.list(database);
    renderRecords();
  } catch (error) {
    alertBox('err', 'อ่านข้อมูลเดิมก่อนกู้คืนไม่สำเร็จ', [error.message]);
    return;
  }
  let result;
  try {
    result = mergeBackup(records, text);
  } catch (error) {
    // a field that is not plain text can throw inside validation: refuse the file instead of failing silently
    result = { ok: false, error: `ไฟล์สำรองมีข้อมูลผิดรูปแบบ (${error.message})` };
  }
  if (!result.ok) {
    alertBox('err', 'กู้คืนไม่ได้ ข้อมูลเดิมไม่ถูกแก้ไข', [result.error]);
    return;
  }

  const lines = [
    `เพิ่มใหม่ ${result.added.length} รายการ`,
    `ข้ามรายการซ้ำ ${result.duplicates.length} รายการ (ข้อมูลเดิมไม่ถูกเขียนทับ)`,
    `รูปแบบไม่ถูกต้อง ${result.invalid.length} รายการ (ข้ามไป)`,
  ];
  if (result.duplicates.length) {
    lines.push('ตัวอย่างที่ซ้ำ: ' + result.duplicates.slice(0, 3).map(item => item.reason).join(' · '));
  }
  if (result.invalid.length) {
    lines.push('ตัวอย่างที่ไม่ถูกต้อง: ' + result.invalid.slice(0, 3).map(item => item.reason).join(' · '));
  }

  if (result.panelsUnavailable) lines.push(`ไฟล์นี้ถูกสำรองขณะอ่านข้อมูลตู้ไม่ได้ จึงไม่มีข้อมูลตู้อยู่ในไฟล์ (${result.panelsUnavailable})`);

  // Load rows merge first and independently: a file may hold only loads.
  let loadsAdded = 0;
  let loadsTitle = '';
  let loadsProblem = false;
  if (result.loads.length || result.panels.length) {
    if (!loadsApi) {
      loadsProblem = true;
      lines.push(`ตารางโหลด ${result.loads.length} แถวและข้อมูลตู้ ${result.panels.length} ตู้ในไฟล์ยังไม่ได้รวม เพราะที่เก็บตารางโหลดไม่พร้อม`);
    } else {
      try {
        const merged = await loadsApi.merge(result.loads, result.panels);
        loadsAdded = merged.added.length + merged.panels.added.length;
        loadsTitle = `ตารางโหลด ${merged.added.length} แถว และข้อมูลตู้ ${merged.panels.added.length} ตู้`;
        if (merged.panelError) {
          loadsProblem = true;
          lines.push(`บันทึกข้อมูลตู้ไม่สำเร็จ: ${merged.panelError}`);
        }
        lines.push(`ข้อมูลตู้: เพิ่ม ${merged.panels.added.length} ตู้ ข้ามตู้ที่มีอยู่แล้ว ${merged.panels.duplicates.length} ตู้ ไม่ถูกต้อง ${merged.panels.invalid.length} ตู้`);
        lines.push(`ตารางโหลด: เพิ่ม ${merged.added.length} แถว ข้ามแถวซ้ำ ${merged.duplicates.length} แถว ไม่ถูกต้อง ${merged.invalid.length} แถว`);
        if (merged.invalid.length) lines.push('ตัวอย่างแถวโหลดที่ไม่ถูกต้อง: ' + merged.invalid.slice(0, 3).map(item => item.reason).join(' · '));
      } catch (error) {
        loadsProblem = true;
        lines.push(`รวมตารางโหลดไม่สำเร็จ: ${error.message}`);
      }
    }
  }

  if (!result.added.length) {
    if (loadsProblem) {
      alertBox('err', 'กู้คืนตารางโหลดไม่ครบ ไม่มีรายการเดิมถูกเขียนทับ ดูจำนวนที่เพิ่มได้ด้านล่าง', lines);
      return;
    }
    if (loadsAdded) input.value = '';
    alertBox('ok', loadsAdded ? `กู้คืนสำเร็จ เพิ่ม${loadsTitle}` : 'ไม่มีรายการใหม่ให้เพิ่ม', lines);
    return;
  }

  try {
    await db.addMany(database, result.added);
    records = [...result.added, ...records].sort((a, b) => String(b.time).localeCompare(String(a.time)));
    renderRecords();
    if (loadsProblem) {
      alertBox('err', `กู้คืนไม่ครบ: เพิ่มผลสำรวจ ${result.added.length} รายการ แต่ตารางโหลดไม่สำเร็จ`, lines);
      return;
    }
    input.value = '';
    alertBox('ok', `กู้คืนสำเร็จ เพิ่ม ${result.added.length} รายการ`, lines);
  } catch (error) {
    alertBox('err', 'บันทึกรายการที่กู้คืนไม่สำเร็จ', [error.message, 'ข้อมูลเดิมยังอยู่ครบ ไม่มีอะไรถูกลบ', ...lines]);
  }
}

/* ---------- start ---------- */

function showCapabilities() {
  if (!globalThis.indexedDB) {
    notice('เบราว์เซอร์นี้ไม่รองรับ IndexedDB จึงบันทึกในเครื่องไม่ได้ แต่ยังส่งออกไฟล์ได้หลังเปิดหน้าเดิม', 'err');
    return false;
  }
  if (!globalThis.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    notice('หน้าที่เปิดไม่ใช่ที่อยู่ที่ปลอดภัย ที่เก็บข้อมูลอาจถูกจำกัด กรุณาเปิดผ่าน http://127.0.0.1', 'err');
  }
  return true;
}

async function start() {
  $('time').value = toLocalInput(new Date());
  if (!showCapabilities()) return;

  $('form').addEventListener('submit', onSave);
  const clearWarnings = () => {
    warnedValues = null;
    $('save-warnings').hidden = true;
    $('save').textContent = 'บันทึกรายการ';
  };
  $('form').addEventListener('input', clearWarnings);
  $('form').addEventListener('change', clearWarnings);
  $('photo').addEventListener('change', handlePhotoChange);
  $('photo-clear').addEventListener('click', () => {
    clearWarnings();
    photoGeneration += 1;
    photoProcessing = false;
    pendingPhoto = null;
    $('photo').value = '';
    $('photo-preview').hidden = true;
  });
  $('export-csv').addEventListener('click', () => exportRecords('csv'));
  $('export-md').addEventListener('click', () => exportRecords('md'));
  $('export-html').addEventListener('click', () => exportRecords('html'));
  $('backup-json').addEventListener('click', backup);
  $('restore').addEventListener('click', restore);
  // The load schedule is optional: its failure must never stop the survey
  // section below from opening.
  try {
    loadsApi = await initLoads({ alertBox, clearAlerts, download, stamp });
  } catch (error) {
    loadsApi = null;
    $('load-empty').textContent = `ใช้ตารางโหลดไม่ได้: ${error.message}`;
  }

  try {
    database = await db.open();
    records = await db.list(database);
    renderRecords();
  } catch (error) {
    database = null;
    notice(`ใช้ที่เก็บข้อมูลในเครื่องไม่ได้: ${error.message}`, 'err');
    alertBox('err', 'ใช้ที่เก็บข้อมูลในเครื่องไม่ได้', [
      error.message,
      OBSERVATION_NOTE,
      'ยังดูและส่งออกได้เฉพาะรายการที่โหลดมาแล้ว แต่รายการใหม่จะไม่ถูกบันทึก',
    ]);
    renderRecords();
  }
}

start();
startFlow();
startCloud();
