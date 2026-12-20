import { HAS_JOB, JOB_ID, jobs, addJob, jobName } from './job.mjs';
import * as db from './db.mjs';
import { TEMPLATES, MAIN, FIELD_HINT, SAFETY_HINT, compose, coverage, coverageText, mainsSummary, CABLES, DEFAULT_CABLE } from './templates.mjs';

const $ = id => document.getElementById(id);
const MODES = { basic: 'คนทั่วไป', full: 'ช่าง', quick: 'วัดที่ตู้เมน' };
let mode = MODES[localStorage.getItem('mode')] ? localStorage.getItem('mode') : 'basic';
// the quick mode lists main panels where the others list buildings
const placesKey = () => `${mode === 'quick' ? 'mains' : 'places'}:${JOB_ID}`;
const where = () => [building, room].filter(Boolean).join(' · ');
const TITLES = { note: 'จดสิ่งที่พบ', measure: 'วัดค่า' };
let places = {}; // { building: [room, ...] }
let building = '';
let room = '';

function show(next) {
  view = next;
  for (const el of document.querySelectorAll('[data-show]')) el.classList.toggle('on', el.dataset.show.split(' ').includes(view));
  if (TITLES[view]) {
    $('form-heading').textContent = mode === 'quick' ? 'วัดโหลดที่ตู้เมน' : TITLES[view];
    $('location').value = where();
  }
  renderTemplate();
  if (view === 'summary') renderCoverage();
  $('where').textContent = where();
  scrollTo(0, 0);
}

function chips(box, names, current, pick) {
  box.replaceChildren(...names.map(name => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.textContent = name;
    chip.setAttribute('aria-pressed', String(name === current));
    chip.addEventListener('click', () => pick(name));
    return chip;
  }));
}

function renderPlace() {
  chips($('buildings'), Object.keys(places), building, name => { building = name; room = ''; renderPlace(); });
  $('room-step').hidden = !building || mode === 'quick';
  chips($('rooms'), places[building] || [], room, name => { room = name; renderPlace(); });
  $('actions').hidden = mode === 'quick' ? !building : !room;
}

// One text box adds a building or a room and selects it at once.
function adder(formId, inputId, add) {
  $(formId).addEventListener('submit', event => {
    event.preventDefault();
    const name = $(inputId).value.trim();
    if (!name) return;
    add(name);
    localStorage.setItem(placesKey(), JSON.stringify(places));
    $(inputId).value = '';
    renderPlace();
  });
}

// Quick entry for load rows: names and watts come only from rows already saved in this job, never from built-in guesses.
let wattsOf = {};
let last = null; // panel and circuit of the row just saved
async function known() {
  try {
    const database = await db.open(db.LOADS_DB);
    const rows = await db.list(database);
    database.close();
    wattsOf = {};
    for (const row of rows) if (row.description && !(row.description in wattsOf)) wattsOf[row.description] = row.watts || '';
    const options = names => [...new Set(names.filter(Boolean))].map(name => new Option(name));
    $('known-panels').replaceChildren(...options(rows.map(row => row.panel)));
    $('known-loads').replaceChildren(...options(Object.keys(wattsOf)));
  } catch { /* suggestions are optional */ }
}
const set = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('input', { bubbles: true })); };
function quickLoads() {
  for (const button of document.querySelectorAll('[data-step]')) {
    button.addEventListener('click', () => set('load-quantity', String(Math.max(1, (parseInt($('load-quantity').value, 10) || 0) + Number(button.dataset.step)))));
  }
  $('load-description').addEventListener('change', () => {
    const watts = wattsOf[$('load-description').value.trim()];
    if (watts && !$('load-watts').value) set('load-watts', watts);
  });
  $('load-form').addEventListener('submit', () => { last = { panel: $('load-panel').value, circuit: $('load-circuit').value }; }, true);
  addEventListener('survey-saved', () => setTimeout(() => {
    known();
    // the next row is usually on the same panel and circuit
    if (!last || !$('load-cancel').hidden) return;
    if (!$('load-panel').value) set('load-panel', last.panel);
    if (!$('load-circuit').value && $('load-panel').value === last.panel) set('load-circuit', last.circuit);
  }));
  known();
}

async function renderCoverage() {
  try {
    const database = await db.open();
    const records = await db.list(database);
    database.close();
    const mains = mainsSummary(records, CABLES[$('mains-cable').value] || CABLES[DEFAULT_CABLE]);
    $('mains-cable').closest('.field').hidden = !mains.note;
    $('mains-list').replaceChildren(...mains.lines.map(text => { const line = document.createElement('li'); line.textContent = text; return line; }));
    $('mains-total').textContent = mains.total;
    $('mains-transformer').textContent = mains.transformer;
    $('mains-note').textContent = mains.note;
    $('coverage-list').replaceChildren(...coverage(records).map(item => {
      const line = document.createElement('li');
      line.textContent = coverageText(item);
      return line;
    }));
  } catch { /* the record list below still shows what is saved */ }
}

// Equipment templates in the note step: one input per item to collect, folded into the record's category and detail on save.
let view = '';
const templateInputs = () => [...$('template-fields').querySelectorAll('input')];
function renderTemplate() {
  if (mode === 'quick') $('template').value = MAIN;
  $('template').closest('.field').hidden = mode === 'quick';
  const name = view === 'note' ? $('template').value : '';
  const labels = TEMPLATES[name] || [];
  $('template-fields').replaceChildren(...labels.map((label, i) => {
    const field = document.createElement('div');
    field.className = 'field';
    const text = document.createElement('label');
    const input = document.createElement('input');
    input.id = `template-${i}`;
    input.type = 'text';
    input.maxLength = 120;
    input.autocomplete = 'off';
    if (name !== MAIN) input.placeholder = FIELD_HINT;
    text.htmlFor = input.id;
    text.textContent = label;
    field.append(text, input);
    return field;
  }));
  // a clamp reading at the mains is a technician's job: the read-from-outside hint would be wrong there
  if (name && name !== MAIN) {
    const safety = document.createElement('p');
    safety.className = 'hint';
    safety.textContent = SAFETY_HINT;
    $('template-fields').prepend(safety);
  }
  // the template stands in for the two free-text fields; the detail box stays as a note
  $('category').closest('.field').hidden = !!name;
  $('observation').previousElementSibling.firstChild.textContent = name ? 'หมายเหตุ ' : 'รายละเอียด ';
  for (const mark of $('observation').previousElementSibling.querySelectorAll('span')) mark.hidden = !!name;
  countTemplate();
}
function countTemplate() {
  const inputs = templateInputs();
  $('template-count').hidden = !inputs.length;
  $('template-count').textContent = `กรอกแล้ว ${inputs.filter(input => input.value.trim()).length}/${inputs.length}`;
}
function templates() {
  $('template').addEventListener('change', renderTemplate);
  $('template-fields').addEventListener('input', countTemplate);
  $('form').addEventListener('submit', () => {
    const name = view === 'note' ? $('template').value : '';
    if (!name) return;
    $('category').value = name;
    $('observation').value = compose(name, templateInputs().map(input => input.value), $('observation').value);
  }, true);
  // a saved record empties the app's own fields; the template's inputs follow
  addEventListener('survey-saved', () => setTimeout(() => { if (!$('observation').value) renderTemplate(); }));
}

function setMode(next) {
  mode = next;
  localStorage.setItem('mode', mode);
  document.body.dataset.mode = mode;
  chips($('modes'), Object.values(MODES), MODES[mode], label => setMode(Object.keys(MODES).find(key => MODES[key] === label)));
  try { places = JSON.parse(localStorage.getItem(placesKey())) || {}; } catch { places = {}; }
  building = '';
  room = '';
  const word = mode === 'quick' ? 'ตู้เมน' : 'อาคาร';
  $('place-name').textContent = word;
  $('building-form').querySelector('label').textContent = `เพิ่ม${word}`;
  $('building-new').placeholder = mode === 'quick' ? 'เช่น ตู้เมนอาคาร 1' : 'เช่น อาคาร 2';
  // reading currents is not offered to someone who is not a technician
  $('template').replaceChildren(new Option('ทั่วไป', ''), ...Object.keys(TEMPLATES).filter(name => mode !== 'basic' || name !== MAIN).map(name => new Option(name)));
  renderPlace();
}

export function startFlow() {
  if (new URLSearchParams(location.search).has('all')) {
    // every section at once, as the page was before the steps: used by the browser tests
    document.body.classList.add('all');
    for (const more of document.querySelectorAll('details.more')) more.open = true;
    return;
  }
  $('jobs').replaceChildren(...jobs().map(job => {
    const link = document.createElement('a');
    link.className = 'chip';
    link.href = `?job=${job.id}`;
    link.textContent = job.name;
    return link;
  }));
  $('job-form').addEventListener('submit', event => {
    event.preventDefault();
    const name = $('job-new').value.trim();
    if (name) location.href = `?job=${addJob(name)}`;
  });
  if (!HAS_JOB) { show('home'); return; }

  $('job-name').textContent = jobName();
  adder('building-form', 'building-new', name => { places[name] ??= []; building = name; room = ''; });
  adder('room-form', 'room-new', name => { if (!places[building].includes(name)) places[building].push(name); room = name; });
  for (const button of document.querySelectorAll('[data-go]')) button.addEventListener('click', () => show(button.dataset.go));
  $('nav-home').addEventListener('click', () => { location.href = location.pathname; });
  // the place is written into the record just before the app reads the form, and again after the app clears it
  $('form').addEventListener('submit', () => { $('location').value = where(); }, true);
  // "แก้ไข" in the summary fills the load form, which lives in another step: go there
  new MutationObserver(() => { if (!$('load-cancel').hidden) show('load'); }).observe($('load-cancel'), { attributes: true, attributeFilter: ['hidden'] });
  quickLoads();
  templates();
  $('mains-cable').append(...CABLES.map((cable, index) => new Option(cable.label, index)));
  $('mains-cable').value = CABLES[localStorage.getItem('mains-cable')] ? localStorage.getItem('mains-cable') : DEFAULT_CABLE;
  $('mains-cable').addEventListener('change', () => { localStorage.setItem('mains-cable', $('mains-cable').value); renderCoverage(); });
  setMode(mode);
  show('place');
}
