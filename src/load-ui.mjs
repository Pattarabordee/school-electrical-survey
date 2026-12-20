// Load schedule section: load-row form, panel (feed) form, per-panel tables,
// worked calculations, draft single-line diagram and exports. Loads and panels
// each live in their own IndexedDB database.

import * as db from './db.mjs';
import {
  CHECK_FIELDS, CHECK_NOTE, KINDS, LOAD_FIELDS, LOAD_NOTE, MAX_SOURCE, PANEL_FIELDS, SOURCED, calcLines, checkLines, feederLines, mergeLoads, mergePanels,
  normalizeLoad, normalizePanel, reviseLoad, revisePanel, summarize, validateLoad, validatePanel,
} from './loads.mjs';
import { HEAD, ORPHAN_TITLE, SLD_NOTE, cellsOf, detailLines, feedText, orphanPanels, orphanText, loadsCsv, loadsHtml, loadsMarkdown, sldSvg, totalText } from './load-export.mjs';

import { STATUSES } from './record.mjs';
import { AMP_CHOICES, VD_CHOICES, ampAdjusted, vdLookup } from './vd-tables.mjs';

const $ = id => document.getElementById(id);

// form control id -> row field
const INPUTS = {
  'load-panel': 'panel', 'load-circuit': 'circuit', 'load-description': 'description',
  'load-quantity': 'quantity', 'load-watts': 'watts', 'load-measured': 'measuredAmps', 'load-phase': 'phase',
  'load-voltage': 'voltage', 'load-pf': 'powerFactor', 'load-df': 'demandFactor', 'load-breaker': 'breaker',
  'load-cable': 'cable', 'load-origin': 'origin', 'load-status': 'status',
  'load-source': 'source', 'load-note-text': 'note',
  'load-breaker-amps': 'breakerAmps', 'load-cable-size': 'cableSize', 'load-cable-amps': 'cableAmps',
  'load-length': 'length', 'load-vd': 'vdPerAm', 'load-kind': 'kind',
};
// Cleared after a save so no reading is carried onto a load it was not taken
// for. Panel, phase and origin stay: they describe where the next circuit is.
const PER_ROW = ['load-measured', 'load-circuit', 'load-description', 'load-quantity', 'load-watts', 'load-voltage', 'load-pf', 'load-df', 'load-breaker', 'load-cable', 'load-source', 'load-note-text',
  'load-breaker-amps', 'load-cable-size', 'load-cable-amps', 'load-length', 'load-vd', 'load-kind'];
const PANEL_INPUTS = {
  'panel-fed': 'fedFrom', 'panel-main': 'mainBreaker', 'panel-feeder': 'feederCable',
  'panel-source': 'source', 'panel-status': 'status', 'panel-note': 'note',
  'panel-measured': 'measuredAmps', 'panel-main-amps': 'mainAmps', 'panel-feeder-size': 'feederSize', 'panel-feeder-amps': 'feederAmps',
  'panel-feeder-length': 'feederLength', 'panel-feeder-vd': 'feederVd', 'panel-feeder-voltage': 'feederVoltage',
};
const sourceId = key => `load-src-${key}`;
const statusId = key => `load-st-${key}`;
const REPLACE = 'มีข้อความที่พิมพ์ไว้ในฟอร์มและยังไม่ได้บันทึก ต้องการทิ้งแล้วเปิดรายการที่เลือกหรือไม่';

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

const STALE = 'รายการนี้ถูกแก้จากแท็บอื่นหลังจากเปิดแก้ไข จึงไม่บันทึกทับ กรุณากดยกเลิกแล้วเปิดแก้ไขใหม่จากตารางล่าสุด';

export async function initLoads({ alertBox, clearAlerts, download, stamp }) {
  // Copies one tabulated mV/A/m into the form. The user still picks table and column.
  const TABLE_SOURCE = 'วสท. 022001-22 ตารางที่ ';
  // store: where the table source of this one value is kept ({ get, set }); set returns false when it cannot hold it.
  const syncs = {};
  const tablePick = (prefix, choices, unit, sizeId, targetId, phaseOf, store) => {
    const select = $(`${prefix}-table`);
    select.append(new Option('เลือกตารางและคอลัมน์', ''));
    choices.forEach((choice, i) => select.append(new Option(choice.label, i)));
    // only the ampacity pickers have these three
    const temp = $(`${prefix}-temp`);
    const group = $(`${prefix}-group`);
    const rows = $(`${prefix}-rows`);
    // All factor lists belong to the chosen column: its insulation (table 5-43, or 5-44 when buried), its wiring method (table 5-8 column; none when buried directly) and, when buried, circuits side by side (table 5-45 or 5-46).
    const sync = () => {
      const choice = choices[select.value];
      temp.replaceChildren(new Option('ยังไม่ปรับ', ''), ...(choice ? choice.temps.map(([range, factor], i) => new Option(`${range}°C (× ${factor})`, i)) : []));
      group.replaceChildren(new Option(choice && !choice.groups.length ? 'ไม่ใช้กับคอลัมน์นี้ (ไม่มีท่อ)' : 'ยังไม่ปรับ', ''), ...(choice ? choice.groups.map(([count, factor], i) => new Option(factor === 1 ? '1 กลุ่มวงจร (ไม่ต้องคูณ)' : `${count} กลุ่มวงจร (× ${factor})`, i)) : []));
      rows.replaceChildren(new Option(choice && !choice.rows.length ? 'ไม่ใช้กับคอลัมน์นี้ (ไม่ได้ฝังดิน)' : 'ยังไม่ปรับ', ''), ...(choice ? choice.rows.map(([label, factor], i) => new Option(factor === 1 && !i ? '1 วงจร (ไม่ต้องคูณ)' : `${label} (× ${factor})`, i)) : []));
    };
    if (temp) {
      select.addEventListener('change', sync);
      syncs[prefix] = sync;
      sync();
    }
    $(`${prefix}-fill`).addEventListener('click', () => {
      const choice = choices[select.value];
      const size = $(sizeId).value.trim();
      const base = vdLookup(choice, size);
      const picked = !base ? null : temp ? ampAdjusted(choice, size, temp.value, group.value, rows.value) : { value: base, source: choice.source };
      const value = picked && picked.value;
      const phase = phaseOf();
      const problem = !choice ? 'เลือกตารางและคอลัมน์ก่อน'
        : !size ? 'กรอกขนาดสาย (ตร.มม.) ก่อน'
        : !value ? `ไม่มีค่าของสาย ${size} ตร.มม. ในคอลัมน์ที่เลือก (ต้องเป็นขนาดที่ตารางมี แอปไม่ประมาณค่าระหว่างขนาด)`
        : phase && (phase === '3P') !== choice.three && (choice.strict || phase === '3P') ? `แถวนี้ระบุเฟส ${phase} แต่คอลัมน์ที่เลือกเป็น ${choice.side}`
        : '';
      clearAlerts();
      if (problem) { alertBox('err', 'ยังใส่ค่าจากตารางไม่ได้', [problem]); return; }
      const old = $(targetId).value.trim();
      if (old && old !== String(value) && !window.confirm(`แทนค่า ${old} ${unit} ที่กรอกไว้ด้วย ${value} ที่ได้จากตาราง (รวมตัวคูณที่เลือก) และเปลี่ยนที่มาของค่านี้ตามตาราง?`)) return;
      const source = `${picked.source} สาย ${Number(size)} ตร.มม.`;
      if (store.set(source) === false) { alertBox('err', 'ยังใส่ค่าจากตารางไม่ได้', ['หมายเหตุยาวเกินกว่าจะบันทึกที่มาของค่านี้ได้ ย่อหมายเหตุก่อน']); return; }
      $(targetId).value = value;
      $(targetId).dispatchEvent(new Event('input', { bubbles: true }));
      alertBox('ok', `ใส่ค่า ${value} ${unit} สำหรับสาย ${size} ตร.มม. แล้ว`, [source]);
    });
    // A copied value belongs to one cable size, column and set of factors: when any of them changes it is removed, never left to look current.
    const drop = why => {
      if (!store.get().startsWith(TABLE_SOURCE) || !$(targetId).value) return;
      const gone = $(targetId).value;
      $(targetId).value = '';
      store.set('');
      $(targetId).dispatchEvent(new Event('input', { bubbles: true }));
      clearAlerts();
      alertBox('err', `${why} จึงลบค่า ${gone} ${unit} ที่คัดลอกจากตารางออก`, ['กดปุ่มใส่ค่าจากตารางใหม่ หรือกรอกค่าเอง']);
    };
    $(sizeId).addEventListener('input', () => {
      if (!store.get().endsWith(` สาย ${Number($(sizeId).value.trim())} ตร.มม.`)) drop('ขนาดสายเปลี่ยน');
    });
    for (const picker of [select, temp, group, rows]) if (picker) picker.addEventListener('change', () => drop('ตัวเลือกของตารางเปลี่ยน'));
    // a copied value was read from a 1-phase or 3-phase column: a new phase makes it stale
    $(targetId).form?.addEventListener('change', event => { if (/phase$/.test(event.target.id)) drop('เฟสเปลี่ยน'); });
  };
  // Table choices are per row and per panel: never carried to the next one.
  const resetPicks = (...prefixes) => {
    for (const prefix of prefixes) for (const part of ['table', 'temp', 'group', 'rows']) if ($(`${prefix}-${part}`)) $(`${prefix}-${part}`).value = '';
    for (const prefix of prefixes) if (syncs[prefix]) syncs[prefix]();
  };
  const fieldStore = key => ({ get: () => $(sourceId(key)).value, set: text => { $(sourceId(key)).value = text; } });
  // A panel record has one source for the whole record, so a table source goes in its note.
  const noteStore = what => {
    const parts = () => $('panel-note').value.split(' · ').filter(Boolean);
    const mine = part => part.startsWith(`${what}จาก ${TABLE_SOURCE}`);
    return {
      get: () => (parts().find(mine) || '').slice(`${what}จาก `.length),
      set: text => {
        const next = [...parts().filter(part => !mine(part)), ...(text ? [`${what}จาก ${text}`] : [])].join(' · ');
        if (next.length > 1000) return false;
        $('panel-note').value = next;
        return true;
      },
    };
  };
  $('load-note').textContent = LOAD_NOTE;
  $('sld-note').textContent = SLD_NOTE;
  $('check-note').textContent = CHECK_NOTE;
  for (const kind of KINDS) $('load-kind').append(new Option(kind || 'ตามที่ติดตั้งจริง (ไม่ระบุชนิด)', kind));
  const rowPhase = () => $('load-phase').value;
  tablePick('load-vd', VD_CHOICES, 'mV/A/m', 'load-cable-size', 'load-vd', rowPhase, fieldStore('vdPerAm'));
  tablePick('load-amp', AMP_CHOICES, 'A', 'load-cable-size', 'load-cable-amps', rowPhase, fieldStore('cableAmps'));
  tablePick('panel-vd', VD_CHOICES, 'mV/A/m', 'panel-feeder-size', 'panel-feeder-vd', () => '', noteStore('mV/A/m ของสายป้อน'));
  tablePick('panel-amp', AMP_CHOICES, 'A', 'panel-feeder-size', 'panel-feeder-amps', () => '', noteStore('ขนาดกระแสของสายป้อน'));

  // One optional source input and status per value, built from the same list the model validates.
  for (const key of SOURCED) {
    const field = el('div', undefined, 'field');
    const label = el('label', `ที่มาของ${LOAD_FIELDS.find(([name]) => name === key)[1]}`);
    label.htmlFor = sourceId(key);
    const input = el('input');
    input.id = sourceId(key);
    input.type = 'text';
    input.maxLength = MAX_SOURCE;
    const statusLabel = el('label', `สถานะของ${LOAD_FIELDS.find(([name]) => name === key)[1]}`);
    statusLabel.htmlFor = statusId(key);
    const select = el('select');
    select.id = statusId(key);
    for (const [value, title] of [['', 'ตามสถานะของแถว'], ...STATUSES.map(status => [status, status])]) {
      const option = el('option', title);
      option.value = value;
      select.append(option);
    }
    field.append(label, input, statusLabel, select);
    $('load-source-fields').append(field);
  }

  let database;
  let panelDatabase;
  let loads = [];
  let panels = [];
  let editingId = null;
  let editingStamp = null;
  let panelName = null;
  let panelStamp = null;
  // Typed but not saved: opening another row or panel asks before replacing it.
  let dirty = false;
  let panelDirty = false;
  // The panel store failing must not hide the load rows, which are readable.
  let panelProblem = '';
  try {
    panelDatabase = await db.open(db.PANELS_DB);
  } catch (error) {
    panelProblem = `ใช้ที่เก็บข้อมูลตู้ไม่ได้: ${error.message}`;
    $('sld-note').hidden = false; // a storage failure is the one note the page still shows
    $('sld-note').textContent = `${panelProblem} แผนภาพด้านล่างจึงไม่มีข้อมูลต้นทางของตู้ · ${SLD_NOTE}`;
  }
  try {
    database = await db.open(db.LOADS_DB);
  } catch (error) {
    $('load-empty').textContent = `ใช้ที่เก็บตารางโหลดไม่ได้: ${error.message}`;
    $('load-save').disabled = true;
    return null;
  }

  const byCreated = rows => rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const reload = async () => {
    loads = byCreated(await db.list(database));
    if (!panelDatabase) return;
    try {
      panels = byCreated(await db.list(panelDatabase));
      panelProblem = '';
    } catch (error) {
      // Same isolation as a failed open: the load rows stay usable.
      panels = [];
      panelProblem = `อ่านที่เก็บข้อมูลตู้ไม่ได้: ${error.message}`;
    }
  };

  const formValues = () => {
    const values = { excluded: $('load-excluded').checked, sources: {}, statuses: {} };
    for (const [id, key] of Object.entries(INPUTS)) values[key] = $(id).value;
    for (const key of SOURCED) {
      values.sources[key] = $(sourceId(key)).value;
      values.statuses[key] = $(statusId(key)).value;
    }
    return values;
  };

  const showCalc = () => {
    const values = formValues();
    $('load-result').replaceChildren(...[...calcLines(values), ...checkLines({ ...values, id: editingId }, loads, panels)].map(line => el('p', line)));
  };

  const stopEditing = () => {
    editingId = null;
    resetPicks('load-vd', 'load-amp');
    $('load-save').textContent = 'บันทึกแถวโหลด';
    $('load-cancel').hidden = true;
    for (const id of PER_ROW) $(id).value = '';
    for (const key of SOURCED) {
      $(sourceId(key)).value = '';
      $(statusId(key)).value = '';
    }
    dirty = false;
    $('load-status').selectedIndex = 0;
    $('load-sources').open = false;
    $('load-check-fields').open = false;
    $('load-excluded').checked = false;
    showCalc();
  };

  const startEditing = row => {
    if (dirty && !window.confirm(REPLACE)) return;
    dirty = false;
    editingId = row.id;
    editingStamp = row.updatedAt;
    resetPicks('load-vd', 'load-amp');
    for (const [id, key] of Object.entries(INPUTS)) $(id).value = row[key] ?? '';
    const sources = row.sources || {};
    const statuses = row.statuses || {};
    for (const key of SOURCED) {
      $(sourceId(key)).value = sources[key] || '';
      $(statusId(key)).value = statuses[key] || '';
    }
    $('load-sources').open = Object.keys(sources).length + Object.keys(statuses).length > 0;
    $('load-check-fields').open = [...CHECK_FIELDS, 'kind'].some(key => row[key]);
    $('load-excluded').checked = row.excluded;
    $('load-save').textContent = 'บันทึกการแก้ไข';
    $('load-cancel').hidden = false;
    showCalc();
    $('load-panel').focus();
  };

  const closePanelForm = () => {
    panelName = null;
    panelDirty = false;
    $('panel-form').hidden = true;
  };

  const openPanelForm = name => {
    if (panelDirty && !window.confirm(REPLACE)) return;
    panelDirty = false;
    resetPicks('panel-vd', 'panel-amp');
    const record = panels.find(panel => panel.name === name);
    panelName = name;
    panelStamp = record ? record.updatedAt : null;
    $('panel-form-name').textContent = name;
    for (const [id, key] of Object.entries(PANEL_INPUTS)) $(id).value = (record && record[key]) || '';
    if (!record) $('panel-status').selectedIndex = 0;
    $('panel-form').hidden = false;
    $('panel-fed').focus();
  };

  const render = () => {
    $('load-count').textContent = String(loads.length);
    $('load-empty').hidden = loads.length > 0;
    const blocks = summarize(loads, panels).map(group => {
      const table = el('table', undefined, 'loads');
      const head = el('tr');
      for (const title of [...HEAD, '']) {
        const th = el('th', title);
        th.scope = 'col';
        head.append(th);
      }
      const thead = el('thead');
      thead.append(head);
      const tbody = el('tbody');
      const details = el('details', undefined, 'calc');
      details.append(el('summary', 'รายการคำนวณ ที่มา และประวัติการแก้ไขทีละแถว'));
      const list = el('ul');
      for (const { row, calc } of group.rows) {
        const tr = el('tr', undefined, row.excluded ? 'excluded' : '');
        cellsOf(row, calc).forEach((value, i) => tr.append(el('td', String(value), i === 1 || i === 11 ? 'wrap' : '')));
        const edit = el('button', 'แก้ไข', 'secondary');
        edit.type = 'button';
        edit.setAttribute('aria-label', `แก้ไขวงจร ${row.circuit || 'รอตรวจสอบ'} ${row.description}`);
        edit.addEventListener('click', () => startEditing(row));
        const action = el('td');
        action.append(edit);
        tr.append(action);
        tbody.append(tr);

        const item = el('li');
        item.append(el('strong', `วงจร ${row.circuit || 'รอตรวจสอบ'}: ${row.description}${row.excluded ? ' (ไม่นับรวม)' : ''}`));
        const lines = el('ul');
        for (const line of detailLines(row, loads, panels)) lines.append(el('li', line));
        item.append(lines);
        list.append(item);
      }
      details.append(list);
      table.append(thead, tbody);
      const scroll = el('div', undefined, 'scroll');
      scroll.tabIndex = 0;
      scroll.setAttribute('role', 'region');
      scroll.setAttribute('aria-label', `ตารางโหลดของ ${group.panel}`);
      scroll.append(table);

      const record = panels.find(panel => panel.name === group.panel);
      const edits = record && record.history.length ? ` · แก้ไขแล้ว ${record.history.length} ครั้ง (รุ่นเดิมอยู่ในไฟล์สำรอง)` : '';
      const feed = el('p', panelProblem || feedText(record) + edits, 'feed');
      const feedButton = el('button', record ? 'แก้ไขข้อมูลตู้' : 'บันทึกข้อมูลตู้', 'secondary');
      feedButton.type = 'button';
      feedButton.setAttribute('aria-label', `${record ? 'แก้ไข' : 'บันทึก'}ข้อมูลตู้ ${group.panel}`);
      feedButton.addEventListener('click', () => openPanelForm(group.panel));
      feedButton.disabled = Boolean(panelProblem);

      const block = el('div');
      const feederList = el('ul', undefined, 'calc');
      for (const line of feederLines(record, loads, panels)) feederList.append(el('li', `เทียบสายป้อน ${line}`));
      // closed by default: the page shows fields first, the long comparison text on request
      const feederBox = el('details', undefined, 'calc');
      feederBox.append(el('summary', `ผลเทียบสายป้อน (${feederList.children.length})`), feederList);
      feederBox.hidden = !feederList.children.length;
      block.append(el('h3', `ตู้/แผง: ${group.panel}`), feed, feedButton, feederBox, scroll, el('p', totalText(group), 'total'), details);
      return block;
    });
    const orphans = orphanPanels(loads, panels);
    if (orphans.length) {
      const block = el('div');
      block.append(el('h3', ORPHAN_TITLE));
      for (const panel of orphans) {
        const edits = panel.history.length ? ` · แก้ไขแล้ว ${panel.history.length} ครั้ง` : '';
        const button = el('button', 'แก้ไขข้อมูลตู้', 'secondary');
        button.type = 'button';
        button.setAttribute('aria-label', `แก้ไขข้อมูลตู้ ${panel.name}`);
        button.addEventListener('click', () => openPanelForm(panel.name));
        const [feed, ...checks] = orphanText(panel, loads, panels);
        const list = el('ul', undefined, 'calc');
        for (const line of checks) list.append(el('li', line));
        block.append(el('p', feed + edits, 'feed'), button, list);
      }
      blocks.push(block);
    }
    $('load-panels').replaceChildren(...blocks);
    // sldSvg escapes every user value; the markup is generated, never typed.
    $('load-sld').innerHTML = sldSvg(loads, panels) || '<p class="empty">ยังไม่มีแถวโหลดที่นับรวมให้วาด</p>';
  };

  for (const type of ['input', 'change']) {
    $('load-form').addEventListener(type, () => { dirty = true; showCalc(); });
    $('panel-form').addEventListener(type, () => { panelDirty = true; });
  }
  $('load-cancel').addEventListener('click', stopEditing);
  $('panel-cancel').addEventListener('click', closePanelForm);

  $('load-form').addEventListener('submit', async event => {
    event.preventDefault();
    clearAlerts();
    const values = formValues();
    const check = validateLoad(values);
    if (!check.ok) {
      alertBox('err', 'ยังบันทึกแถวโหลดไม่ได้', check.errors);
      return;
    }
    // Captured once: the edit target must not change while a write is pending.
    const id = editingId;
    const button = $('load-save');
    button.disabled = true;
    try {
      if (id) {
        const current = await db.get(database, id);
        if (!current) throw new Error('ไม่พบแถวที่กำลังแก้ไข กรุณาโหลดหน้าใหม่');
        // Another tab saved this row after it was opened here: refuse rather
        // than write this tab's older values over the newer ones.
        if (current.updatedAt !== editingStamp) {
          await reload();
          render();
          throw new Error(STALE);
        }
        const revised = reviseLoad(current, values);
        if (!revised) {
          button.disabled = false;
          stopEditing();
          alertBox('ok', 'ไม่มีค่าใดเปลี่ยน จึงไม่ได้บันทึกซ้ำ');
          return;
        }
        await db.put(database, revised);
      } else {
        await db.add(database, normalizeLoad(values));
      }
    } catch (error) {
      button.disabled = false;
      alertBox('err', 'บันทึกแถวโหลดไม่สำเร็จ', [error.message, 'ข้อมูลในช่องยังอยู่ครบ']);
      return;
    }
    // The row is stored. A failure from here on must not invite a second save.
    stopEditing();
    button.disabled = false;
    try {
      await reload();
      render();
      alertBox('ok', id ? 'แก้ไขแถวโหลดแล้ว (รุ่นเดิมเก็บไว้ในประวัติ)' : 'บันทึกแถวโหลดแล้ว (อยู่ในเครื่องนี้เท่านั้น)');
    } catch (error) {
      alertBox('err', 'บันทึกแล้ว แต่โหลดตารางใหม่ไม่สำเร็จ', [error.message, 'อย่าบันทึกซ้ำ กรุณาโหลดหน้าใหม่']);
    }
  });

  $('panel-form').addEventListener('submit', async event => {
    event.preventDefault();
    clearAlerts();
    const name = panelName;
    const values = { name };
    for (const [id, key] of Object.entries(PANEL_INPUTS)) values[key] = $(id).value;
    const check = validatePanel(values);
    if (!check.ok) {
      alertBox('err', 'ยังบันทึกข้อมูลตู้ไม่ได้', check.errors);
      return;
    }
    const button = $('panel-save');
    button.disabled = true;
    try {
      const current = (await db.list(panelDatabase)).find(panel => panel.name === name);
      if ((current ? current.updatedAt : null) !== panelStamp) {
        await reload();
        render();
        throw new Error(STALE);
      }
      if (current) {
        const revised = revisePanel(current, values);
        if (revised) await db.put(panelDatabase, revised);
      } else {
        await db.add(panelDatabase, normalizePanel(values));
      }
    } catch (error) {
      button.disabled = false;
      alertBox('err', 'บันทึกข้อมูลตู้ไม่สำเร็จ', [error.message]);
      return;
    }
    // Stored. A failure from here on must not read as a failed save.
    button.disabled = false;
    closePanelForm();
    try {
      await reload();
      render();
      alertBox('ok', `บันทึกข้อมูลตู้ ${name} แล้ว`);
    } catch (error) {
      alertBox('err', 'บันทึกแล้ว แต่โหลดตารางใหม่ไม่สำเร็จ', [error.message, 'อย่าบันทึกซ้ำ กรุณาโหลดหน้าใหม่']);
    }
  });

  const exporter = (id, extension, mime, build) => $(id).addEventListener('click', async () => {
    clearAlerts();
    try {
      await reload();
      render();
      if (!loads.length) {
        alertBox('err', 'ยังไม่มีแถวโหลดให้ส่งออก');
        return;
      }
      download(`load-schedule-${stamp()}.${extension}`, mime, build(loads, panels));
      if (panelProblem) {
        alertBox('err', 'ส่งออกตารางโหลดแล้ว แต่ข้อมูลตู้ไม่อยู่ในไฟล์นี้', [panelProblem, 'ไฟล์จะแสดงต้นทางของทุกตู้เป็น "รอตรวจสอบ" ทั้งที่อาจเคยบันทึกไว้ โหลดหน้าใหม่แล้วส่งออกอีกครั้ง']);
        return;
      }
      alertBox('ok', 'ส่งออกตารางโหลดแล้ว', ['เป็นร่างรอวิศวกรตรวจ ไม่ใช่ผลออกแบบ']);
    } catch (error) {
      alertBox('err', 'ส่งออกตารางโหลดไม่สำเร็จ', [error.message]);
    }
  });
  exporter('export-load-csv', 'csv', 'text/csv;charset=utf-8', loadsCsv);
  exporter('export-load-md', 'md', 'text/markdown;charset=utf-8', loadsMarkdown);
  exporter('export-load-html', 'html', 'text/html;charset=utf-8', loadsHtml);

  await reload();
  render();
  showCalc();

  return {
    // Latest stored loads and panels, for the backup file.
    async snapshot() {
      await reload();
      render();
      return { loads, panels, panelProblem };
    },
    async merge(incomingLoads, incomingPanels) {
      await reload();
      const result = mergeLoads(loads, incomingLoads);
      const panelResult = panelDatabase ? mergePanels(panels, incomingPanels) : { added: [], duplicates: [], invalid: [] };
      if (result.added.length) await db.addMany(database, result.added);
      // Loads are stored by now: a panel failure is reported, not thrown, so
      // the caller can say exactly what was and was not added.
      let panelError = !panelDatabase && incomingPanels.length ? `${panelProblem} ข้อมูลตู้ ${incomingPanels.length} ตู้ในไฟล์ยังไม่ได้รวม` : '';
      try {
        if (panelResult.added.length) await db.addMany(panelDatabase, panelResult.added);
      } catch (error) {
        panelError = error.message;
        panelResult.added = [];
      }
      await reload();
      render();
      return { ...result, panels: panelResult, panelError };
    },
  };
}
