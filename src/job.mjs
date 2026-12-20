// A job keeps its own three databases. The first job ('main') uses the original unsuffixed names, so data saved before jobs existed stays where it is.
const DEFAULT = [{ id: 'main', name: 'โรงเรียนธรรมบวรวิทยา' }];
const param = new URLSearchParams(globalThis.location?.search || '').get('job') || '';
export const HAS_JOB = /^[a-z0-9]{1,20}$/.test(param);
export const JOB_ID = HAS_JOB ? param : 'main';
export const DB_SUFFIX = JOB_ID === 'main' ? '' : `::${JOB_ID}`;

export function jobs() {
  try {
    return JSON.parse(localStorage.getItem('jobs')) || DEFAULT;
  } catch {
    return DEFAULT; // also Node, which has no localStorage
  }
}
export function addJob(name) {
  const id = Date.now().toString(36);
  localStorage.setItem('jobs', JSON.stringify([...jobs(), { id, name }]));
  return id;
}
export const jobName = () => jobs().find(job => job.id === JOB_ID)?.name || JOB_ID;
