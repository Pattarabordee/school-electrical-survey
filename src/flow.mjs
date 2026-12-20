import { HAS_JOB, JOB_ID, jobs, addJob, jobName } from './job.mjs';

const $ = id => document.getElementById(id);
const PLACES_KEY = `places:${JOB_ID}`;
const TITLES = { note: 'จดสิ่งที่พบ', measure: 'วัดค่า' };
let places = {}; // { building: [room, ...] }
try { places = JSON.parse(localStorage.getItem(PLACES_KEY)) || {}; } catch { /* starts empty */ }
let building = '';
let room = '';

function show(view) {
  for (const el of document.querySelectorAll('[data-show]')) el.classList.toggle('on', el.dataset.show.split(' ').includes(view));
  if (TITLES[view]) {
    $('form-heading').textContent = TITLES[view];
    $('location').value = `${building} · ${room}`;
  }
  $('where').textContent = building && room ? `${building} · ${room}` : '';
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
  $('room-step').hidden = !building;
  chips($('rooms'), places[building] || [], room, name => { room = name; renderPlace(); });
  $('actions').hidden = !room;
}

// One text box adds a building or a room and selects it at once.
function adder(formId, inputId, add) {
  $(formId).addEventListener('submit', event => {
    event.preventDefault();
    const name = $(inputId).value.trim();
    if (!name) return;
    add(name);
    localStorage.setItem(PLACES_KEY, JSON.stringify(places));
    $(inputId).value = '';
    renderPlace();
  });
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
  $('form').addEventListener('submit', () => { $('location').value = `${building} · ${room}`; }, true);
  // "แก้ไข" in the summary fills the load form, which lives in another step: go there
  new MutationObserver(() => { if (!$('load-cancel').hidden) show('load'); }).observe($('load-cancel'), { attributes: true, attributeFilter: ['hidden'] });
  renderPlace();
  show('place');
}
