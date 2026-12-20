// Load schedule exports: CSV, a worked calculation sheet (Markdown/HTML) and a
// draft single-line diagram (SVG). Everything is escaped as plain text.

import { csvCell, escapeHtml, mdEscape } from './export.mjs';
import { CHECK_NOTE, LOAD_FIELDS, LOAD_NOTE, PANEL_CHECK_FIELDS, PANEL_FIELDS, PENDING, PROPOSED, calcLines, checkLines, computeLoad, feederLines, historyLines, provenanceLines, round2, summarize } from './loads.mjs';

// What feeds a panel is drawn only as the surveyor recorded it for that panel.
export const SLD_NOTE =
  'ร่าง single-line diagram จากตารางโหลด รอวิศวกรตรวจ: แสดงวงจรย่อยของแต่ละตู้ตามที่บันทึก ' +
  'ต้นทางของตู้แสดงตามข้อมูลตู้ที่บันทึกไว้ ส่วนที่ยังไม่ได้บันทึกแสดงเป็นกรอบประสั้น "รอตรวจสอบ" ' +
  'ตู้ที่บันทึกว่ารับไฟจากตู้อื่นในตารางนี้ (ชื่อตรงกันทุกตัวอักษร) วาดเยื้องเข้าและมีเส้นเชื่อมจากบัสของตู้ต้นทาง ตู้ที่บันทึกว่าป้อนวนกันเองไม่วาดเส้นเชื่อมและระบุว่าควรตรวจ ' +
  'วงจรเส้นประยาวคือข้อเสนอปรับปรุง ขีดเฉียง 3 ขีดคือวงจร 3 เฟส ขีดเดียวคือ 1 เฟส ไม่มีขีดคือยังไม่ทราบเฟส ' +
  'สัญลักษณ์เบรกเกอร์และบัสวาดเป็นแบบแผนทุกวงจร ไม่ได้ยืนยันว่ามีอุปกรณ์นั้นจริง';

const wattsText = calc => (calc.watts === null ? PENDING : String(round2(calc.watts)));
const ampsText = calc => (calc.amps === null ? PENDING : String(round2(calc.amps)));
// A blank demand factor is not "pending": nobody has to supply one.
const demandText = calc => (calc.demandWatts === null ? '' : String(round2(calc.demandWatts)));

export function totalText(group) {
  const parts = Object.entries(group.byOrigin).map(([origin, total]) => {
    const phases = Object.entries(total.byPhase).map(([phase, watts]) => `${phase} ${round2(watts)} W`).join(', ');
    const demand = total.demandRows
      ? ` · ตาม DF ที่กรอก ${round2(total.demandWatts)} W จาก ${total.demandRows} ใน ${total.rows} แถว${total.demandRows < total.rows ? ' (แถวที่ไม่มี DF ไม่รวม)' : ''}`
      : '';
    return `${origin}: ${round2(total.watts)} W (${phases})${demand}`;
  });
  if (!parts.length) parts.push('ยังไม่มีแถวที่คำนวณกำลังได้');
  if (group.pendingWatts) parts.push(`ยังไม่รวม ${group.pendingWatts} แถวที่${PENDING}`);
  if (group.excluded) parts.push(`ไม่นับ ${group.excluded} แถวที่ตั้งเป็นไม่นับรวม`);
  if (group.warnings) parts.push(`ผลเทียบเบื้องต้นที่ควรตรวจ ${group.warnings} ข้อ (ดูรายการคำนวณ)`);
  return `กำลังติดตั้งที่คำนวณได้ แยกตามประเภทรายการ (ไม่รวมข้ามประเภท) · ${parts.join(' · ')}`;
}

// How a panel is fed, from its panel record. No record means nothing is known.
export function feedText(panel) {
  if (!panel) return `ต้นทางของตู้: ${PENDING} (ยังไม่ได้บันทึกข้อมูลตู้)`;
  const typed = PANEL_FIELDS.filter(([key]) => PANEL_CHECK_FIELDS.includes(key) && panel[key]).map(([key, label]) => ` · ${label}: ${panel[key]}`).join('');
  return `รับไฟจาก: ${panel.fedFrom || PENDING} · เบรกเกอร์เมน: ${panel.mainBreaker || PENDING} · สายป้อน: ${panel.feederCable || PENDING} · ที่มา: ${panel.source || PENDING} · ${panel.status}${typed}${panel.note ? ` · หมายเหตุ: ${panel.note}` : ''}`;
}

const panelOf = (panels, name) => panels.find(panel => panel.name === name);

// Panel records no load row points at, e.g. after the rows' panel name was
// corrected. They are listed so recorded feed data never drops out of sight.
export const orphanPanels = (loads, panels) => panels.filter(panel => !loads.some(row => row.panel === panel.name));
export const ORPHAN_TITLE = 'ข้อมูลตู้ที่ไม่มีแถวโหลดของตัวเอง (ตู้ที่จ่ายไฟให้ตู้อื่นอย่างเดียว หรือชื่อตู้ในแถวโหลดถูกเปลี่ยน)';
// One text per such panel: its feed, then its feeder comparisons.
export const orphanText = (panel, loads, panels) =>
  [`${panel.name} — ${feedText(panel)}`, ...feederLines(panel, loads, panels).map(line => `เทียบสายป้อน ${line}`)];

const sourceList = row => Object.entries(row.sources || {})
  .map(([key, value]) => `${LOAD_FIELDS.find(([field]) => field === key)[1]}: ${value}`).join(' · ');

const statusList = row => Object.entries(row.statuses || {})
  .map(([key, value]) => `${LOAD_FIELDS.find(([field]) => field === key)[1]}: ${value}`).join(' · ');

export function loadsCsv(loads, panels = []) {
  const header = [...LOAD_FIELDS.map(([, label]) => label), 'กำลังติดตั้ง (W)', 'กระแสคำนวณ (A)', 'โหลดตาม DF ที่กรอก (W)', 'ผลเทียบเบื้องต้น', 'ผลเทียบสายป้อนของตู้', 'ที่มารายค่า', 'สถานะรายค่า',
    'ตู้รับไฟจาก', 'เบรกเกอร์เมนที่พบ', 'สายป้อนที่พบ', 'หมายเหตุของตู้', 'นับรวม', 'จำนวนครั้งที่แก้ไข', 'รหัส'];
  const rows = loads.map(row => {
    const calc = computeLoad(row);
    const panel = panelOf(panels, row.panel) || {};
    return [...LOAD_FIELDS.map(([key]) => row[key] ?? ''), wattsText(calc), ampsText(calc), demandText(calc), checkLines(row, loads, panels).join(' | '), feederLines(panelOf(panels, row.panel), loads, panels).join(' | '), sourceList(row), statusList(row),
      panel.fedFrom || '', panel.mainBreaker || '', panel.feederCable || '', panel.note || '', row.excluded ? 'ไม่นับรวม' : 'นับรวม', (row.history || []).length, row.id];
  });
  const lines = [header, ...rows].map(cells => cells.map(csvCell).join(','));
  const orphans = orphanPanels(loads, panels).map(panel => csvCell(`${ORPHAN_TITLE}: ${orphanText(panel, loads, panels).join(' | ')}`));
  return '\ufeff' + [...lines, ...orphans, csvCell(`หมายเหตุ: ${LOAD_NOTE}`), csvCell(`หมายเหตุ: ${CHECK_NOTE}`)].join('\r\n');
}

const mdSafe = text => mdEscape(text).replace(/\r?\n/g, ' ');

const rowTitle = row => `วงจร ${row.circuit || PENDING}: ${row.description}${row.excluded ? ' (ไม่นับรวม)' : ''}`;

export const HEAD = ['วงจร', 'โหลด', 'จำนวน', 'W ต่อเครื่อง', 'กำลังติดตั้ง (W)', 'เฟส', 'กระแส (A)', 'DF', 'โหลดตาม DF (W)', 'เบรกเกอร์ที่พบ', 'สายที่พบ', 'สถานะ'];
export const cellsOf = (row, calc) => [row.circuit || PENDING, row.description + (row.excluded ? ' (ไม่นับรวม)' : ''), row.quantity || PENDING, row.watts || PENDING,
  wattsText(calc), row.phase || PENDING, ampsText(calc), row.demandFactor || '', demandText(calc), row.breaker || PENDING, row.cable || PENDING, `${row.status} · ${row.origin}`];

// Arithmetic, provenance, note and edit history of one row, in that order.
export const detailLines = (row, loads = [row], panels = []) => [
  ...calcLines(row),
  ...checkLines(row, loads, panels).map(line => `เทียบเบื้องต้น ${line}`),
  ...provenanceLines(row),
  ...(row.note ? [`หมายเหตุ: ${row.note}`] : []),
  ...historyLines(row).map(line => `ก่อนแก้ไข: ${line}`),
];

export function loadsMarkdown(loads, panels = []) {
  const lines = ['# ร่างตารางโหลดและรายการคำนวณ', '', mdSafe(LOAD_NOTE), '', mdSafe(CHECK_NOTE), '', 'Single-line diagram อยู่ในไฟล์ HTML', ''];
  if (!loads.length) lines.push('ยังไม่มีแถวโหลด');
  for (const group of summarize(loads, panels)) {
    lines.push(`## ตู้/แผง: ${mdSafe(group.panel)}`, '', mdSafe(feedText(panelOf(panels, group.panel))), '');
    const feeder = feederLines(panelOf(panels, group.panel), loads, panels);
    if (feeder.length) lines.push(...feeder.map(line => `- เทียบสายป้อน ${mdSafe(line)}`), '');
    lines.push(`| ${HEAD.join(' | ')} |`, `|${HEAD.map(() => '---').join('|')}|`);
    for (const { row, calc } of group.rows) lines.push(`| ${cellsOf(row, calc).map(mdSafe).join(' | ')} |`);
    lines.push('', mdSafe(totalText(group)), '', '### รายการคำนวณ', '');
    for (const { row } of group.rows) {
      lines.push(`- **${mdSafe(rowTitle(row))}**`);
      for (const line of detailLines(row, loads, panels)) lines.push(`  - ${mdSafe(line)}`);
    }
    lines.push('');
  }
  const orphans = orphanPanels(loads, panels);
  if (orphans.length) lines.push(`## ${mdSafe(ORPHAN_TITLE)}`, '', ...orphans.flatMap(panel => orphanText(panel, loads, panels).map((line, i) => `${i ? '  ' : ''}- ${mdSafe(line)}`)), '');
  return lines.join('\n');
}

const clip = (text, max = 18) => {
  const chars = [...String(text)];
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('');
};

// Drawing order of the panels: a panel whose recorded feed is the exact name
// of another drawn panel goes under it, one level deeper. Panels that feed
// each other in a loop are drawn as unconnected roots and marked, because no
// member of a loop can be shown as the source of the others.
export function feedTree(names, panels) {
  const parent = name => {
    const record = panelOf(panels, name);
    return record && record.fedFrom !== name && names.includes(record.fedFrom) ? record.fedFrom : null;
  };
  const looped = name => {
    let up = parent(name);
    for (let step = 0; up && step < names.length; step += 1) {
      if (up === name) return true;
      up = parent(up);
    }
    return false;
  };
  const order = [];
  const seen = new Set();
  const visit = (name, depth, from) => {
    if (seen.has(name)) return;
    seen.add(name);
    order.push({ name, depth, from, loop: looped(name) });
    for (const child of names) if (parent(child) === name && !looped(child)) visit(child, depth + 1, name);
  };
  for (const name of names) if (!parent(name) || looped(name)) visit(name, 0, null);
  return order;
}

// One block per panel: its recorded feed -> bus -> one branch per circuit.
export function sldSvg(loads, panels = []) {
  const groups = summarize(loads)
    .map(group => ({ ...group, rows: group.rows.filter(({ row }) => !row.excluded) }))
    .filter(group => group.rows.length);
  if (!groups.length) return '';
  const COL = 150;
  const BLOCK = 370;
  const INDENT = 40;
  const order = feedTree(groups.map(group => group.panel), panels);
  const width = Math.max(560, ...order.map(({ name, depth }) => 40 + depth * INDENT + COL * groups.find(group => group.panel === name).rows.length));
  const height = BLOCK * groups.length + 30;
  const out = [];
  const label = (x, y, text, max, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor="${anchor}">${escapeHtml(clip(text, max))}<title>${escapeHtml(text)}</title></text>`;
  order.forEach(({ name, depth, from, loop }, index) => {
    const group = groups.find(item => item.panel === name);
    const top = index * BLOCK + 20;
    const bus = top + 130;
    const dx = depth * INDENT;
    const panel = panelOf(panels, group.panel);
    if (from !== null) {
      const feeder = order.findIndex(item => item.name === from);
      const x = 24 + order[feeder].depth * INDENT;
      out.push(`<path data-feed-link="" d="M ${x} ${feeder * BLOCK + 150} V ${top + 37} H ${20 + dx}" fill="none" stroke="currentColor"/>`);
    }
    out.push(`<g transform="translate(${dx} 0)">`);
    // Solid only when a feed was actually recorded for this panel.
    const unknown = panel && panel.fedFrom ? '' : ' stroke-dasharray="4 3"';
    out.push(`<text x="20" y="${top + 6}" font-weight="bold">${escapeHtml(`ตู้/แผง: ${group.panel}${loop ? ' (บันทึกว่าป้อนวนกัน ควรตรวจ)' : ''}`)}</text>`);
    out.push(`<rect x="20" y="${top + 20}" width="250" height="34" fill="none" stroke="currentColor"${unknown}/>`);
    out.push(label(145, top + 42, panel && panel.fedFrom ? `รับไฟจาก: ${panel.fedFrom}` : `แหล่งจ่าย/สายป้อน: ${PENDING}`, 34));
    out.push(`<line x1="145" y1="${top + 54}" x2="145" y2="${bus}" stroke="currentColor"${unknown}/>`);
    out.push(label(160, top + 78, `CB เมน ${(panel && panel.mainBreaker) || PENDING}`, 44, 'start'));
    out.push(label(160, top + 96, `สายป้อน ${(panel && panel.feederCable) || PENDING}`, 44, 'start'));
    out.push(`<line x1="20" y1="${bus}" x2="${width - 20 - dx}" y2="${bus}" stroke="currentColor" stroke-width="4"/>`);
    group.rows.forEach(({ row, calc }, i) => {
      const x = 20 + COL * i + COL / 2;
      const dash = row.origin === PROPOSED ? ' stroke-dasharray="6 4"' : '';
      out.push(`<g${dash}>`);
      out.push(`<line x1="${x}" y1="${bus}" x2="${x}" y2="${bus + 26}" stroke="currentColor"/>`);
      out.push(`<rect x="${x - 11}" y="${bus + 26}" width="22" height="22" fill="none" stroke="currentColor"/>`);
      out.push(`<line x1="${x - 11}" y1="${bus + 48}" x2="${x + 11}" y2="${bus + 26}" stroke="currentColor"/>`);
      out.push(`<line x1="${x}" y1="${bus + 48}" x2="${x}" y2="${bus + 76}" stroke="currentColor"/>`);
      out.push(`<circle cx="${x}" cy="${bus + 86}" r="10" fill="none" stroke="currentColor"/>`);
      out.push('</g>');
      const ticks = row.phase === '3P' ? 3 : row.phase ? 1 : 0;
      for (let tick = 0; tick < ticks; tick += 1) {
        const y = bus + 55 + tick * 6;
        out.push(`<line data-phase-tick="" x1="${x - 6}" y1="${y + 4}" x2="${x + 6}" y2="${y - 4}" stroke="currentColor"/>`);
      }
      const texts = [
        `วงจร ${row.circuit || PENDING}`,
        `CB ${row.breaker || PENDING}`,
        `สาย ${row.cable || PENDING}`,
        row.description,
        `${wattsText(calc)}${calc.watts === null ? '' : ' W'} · ${row.phase || 'เฟส ' + PENDING}`,
        `I ${ampsText(calc)}${calc.amps === null ? '' : ' A'}`,
        row.origin,
      ];
      texts.forEach((value, line) => out.push(label(x, bus + 116 + line * 17, value)));
    });
    out.push('</g>');
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeHtml(SLD_NOTE)}" font-family="inherit" font-size="12" fill="currentColor">${out.join('')}</svg>`;
}

export function loadsHtml(loads, panels = []) {
  const sections = summarize(loads, panels).map(group => {
    const feeder = feederLines(panelOf(panels, group.panel), loads, panels).map(line => `<li>${escapeHtml(`เทียบสายป้อน ${line}`)}</li>`).join('');
    const body = group.rows.map(({ row, calc }) => `<tr>${cellsOf(row, calc).map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('');
    const calcs = group.rows.map(({ row }) =>
      `<li><strong>${escapeHtml(rowTitle(row))}</strong><ul>${detailLines(row, loads, panels).map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul></li>`).join('');
    return `<section><h2>${escapeHtml(`ตู้/แผง: ${group.panel}`)}</h2><p>${escapeHtml(feedText(panelOf(panels, group.panel)))}</p>${feeder ? `<ul>${feeder}</ul>` : ''}<div class="scroll"><table><thead><tr>${HEAD.map(cell => `<th>${escapeHtml(cell)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div><p><strong>${escapeHtml(totalText(group))}</strong></p><h3>รายการคำนวณ</h3><ul>${calcs}</ul></section>`;
  }).join('');
  const orphans = orphanPanels(loads, panels);
  const orphanSection = orphans.length
    ? `<section><h2>${escapeHtml(ORPHAN_TITLE)}</h2><ul>${orphans.map(panel => `<li>${orphanText(panel, loads, panels).map(escapeHtml).join('<br>')}</li>`).join('')}</ul></section>`
    : '';
  const svg = sldSvg(loads, panels);
  const diagram = svg ? `<section><h2>ร่าง single-line diagram</h2><p class="warn">${escapeHtml(SLD_NOTE)}</p><div class="scroll">${svg}</div></section>` : '';
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ร่างตารางโหลดและรายการคำนวณ</title><style>body{font:16px/1.7 system-ui,sans-serif;max-width:1000px;margin:2rem auto;padding:0 1rem;color:#182c32}h1{color:#0b4f6c}.warn{background:#fff4e5;border:1px solid #e0a458;border-radius:8px;padding:.75rem 1rem;margin:1rem 0}section{border-top:1px solid #ccc;padding:1rem 0}.scroll{overflow-x:auto}table{border-collapse:collapse;font-size:.9rem}th,td{border:1px solid #bbb;padding:.3rem .5rem;text-align:left;vertical-align:top}</style></head><body><h1>ร่างตารางโหลดและรายการคำนวณ</h1><p class="warn">${escapeHtml(LOAD_NOTE)}</p><p class="warn">${escapeHtml(CHECK_NOTE)}</p>${sections || '<p>ยังไม่มีแถวโหลด</p>'}${orphanSection}${diagram}</body></html>`;
}
