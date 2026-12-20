import * as db from './db.mjs';
import { CLOUD_URL } from './cloud-config.mjs';
import { JOB_ID, jobName } from './job.mjs';

const STORES = { records: undefined, loads: db.LOADS_DB, panels: db.PANELS_DB };
const SENT_KEY = `cloud-sent:${JOB_ID}`;
const keyOf = (sheet, item) => `${sheet}:${item.id}:${item.updatedAt || ''}`;

// Sends every item not yet marked sent, one request each, and returns how many are still waiting.
// It stops at the first failure: the rest goes with the next run, and a resent item overwrites its own row.
export async function push(groups, sent, send) {
  const waiting = Object.entries(groups).flatMap(([sheet, items]) => items.map(item => [sheet, item])).filter(([sheet, item]) => !sent.has(keyOf(sheet, item)));
  let left = waiting.length;
  for (const [sheet, item] of waiting) {
    if (!(await send(sheet, item))) break;
    sent.add(keyOf(sheet, item));
    left -= 1;
  }
  return left;
}

async function send(sheet, item) {
  try {
    // a plain string body goes as text/plain, which needs no CORS preflight (Apps Script answers none)
    const response = await fetch(CLOUD_URL, { method: 'POST', body: JSON.stringify({ sheet, item: { ...item, job: jobName() } }) });
    return response.ok && (await response.json()).ok === true;
  } catch {
    return false;
  }
}

let running = false;
let again = false;
async function sync() {
  if (running) { again = true; return; }
  running = true;
  const status = document.getElementById('cloud-status');
  const sent = new Set(JSON.parse(localStorage.getItem(SENT_KEY) || '[]'));
  try {
    const groups = {};
    for (const [sheet, name] of Object.entries(STORES)) {
      const database = await db.open(name);
      groups[sheet] = await db.list(database);
      database.close();
    }
    const left = await push(groups, sent, send);
    status.textContent = left ? `รอส่งขึ้น Cloud ${left} รายการ` : 'ส่งขึ้น Cloud ครบแล้ว';
  } catch {
    status.textContent = 'ยังส่งขึ้น Cloud ไม่ได้';
  } finally {
    localStorage.setItem(SENT_KEY, JSON.stringify([...sent]));
    status.hidden = false;
    running = false;
    if (again) { again = false; sync(); }
  }
}

export function startCloud() {
  // a page on this computer never sends: the test runs and the owner's local copy stay off the shared sheet
  if (!CLOUD_URL || ['127.0.0.1', 'localhost'].includes(location.hostname)) return;
  document.getElementById('photo-hint').textContent = 'ภาพส่งขึ้น Google Drive ของเจ้าของงานด้วย';
  for (const event of ['survey-saved', 'online']) addEventListener(event, sync);
  sync();
}
