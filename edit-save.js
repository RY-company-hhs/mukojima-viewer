// The layouts one can open: the building's own (edit/index.json) and those visitors saved (C案, D案 ...).
import { plan, kitThings, corners, quad, bounds, flat } from 'edit-plan';

// Where 保存 goes, for every project: the web app (scripts/site/drive/Code.gs) published by the company's Google account. Whoever published
// it owns the Drive the layouts lie in; no password is needed here or kept. account is a note for people: build.py leaves it out of the site.
// Another account: publish Code.gs there, put its address here, update the plugin, build and publish every site again (each carries
// the address it was built with). Layouts saved before stay in the old account: the new script sees only files it made itself.
// The script takes only sites of the company's GitHub (SITE in Code.gs): whoever else uses the plugin publishes a script of his own.
// No address: what is saved stays in the visitor's browser and goes to others by the link.
const DRIVE = { url: 'https://script.google.com/macros/s/AKfycbxQMq4p2O3y8_-EuuxfwOWMaavS3bxOp9IV2EWSO2ZNz_6Gdll_x0-SCHyh_ZZ2iDNR/exec' };

// A page that is not on https is one looked at on somebody's own computer: what is saved there stays in that browser and takes none of a storey's places
const TO = DRIVE.url.startsWith('https:') && location.protocol !== 'https:' ? '' : DRIVE.url;

export const SITE = location.pathname.replace(/[^/]*$/, '');  // one browser store serves every site of a github.io account
const HERE = `edit:plans:${SITE}`, KEY = `edit:key:${SITE}`, LAST = `edit:last:${SITE}`, LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];  // in this browser: layouts saved in it, the keys to those in the Drive, the list seen last
const read = (k, none, from = localStorage) => { try { return JSON.parse(from.getItem(k)) ?? none; } catch { return none; } };
const write = (k, v, to = localStorage) => to.setItem(k, JSON.stringify(v));
// the keys to the layouts saved from here, each kept by itself: two windows, or a slow answer, must not write over each other's
const held = new Map(), keyOf = (id) => held.get(id) || read(KEY + id, null), keyIs = (id, k) => { held.set(id, k); try { if (k) write(KEY + id, k); else localStorage.removeItem(KEY + id); } catch { /* no room: it is told */ } return read(KEY + id, null) === k; };
export const newKey = () => [...crypto.getRandomValues(new Uint8Array(30))].map((b) => b.toString(16).padStart(2, '0')).join('');
const json = async (f, how) => { const r = await fetch(f, how); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); };
const once = new Map(), keep = (k, f) => { if (!once.has(k)) once.set(k, f()); return once.get(k); };

const index = () => keep('index', () => json('edit/index.json', { cache: 'no-cache' }));  // build.py: {project, kit, floors: [{floor, storey, layout, v}]}
export const shared = !!TO;  // what is saved can be opened elsewhere
export const kit = () => keep('kit', async () => json(`edit-kit.json?v=${(await index()).kit}`));
export const file = async (floor, end) => `edit/${encodeURIComponent(floor)}${end}?v=${(await index()).floors.find((b) => b.floor === floor).v}`;
export const floorOf = (f) => keep(f, async () => { const [D, k] = await Promise.all([file(f, '.json').then(json), kit()]); return { D, P: plan(D, kitThings(k)) }; });
export const bases = async (storey) => (await index()).floors.filter((b) => b.storey === storey);
export const someStorey = async () => (await index()).floors[0]?.storey || '';
const letters = async (storey) => (await index()).letters?.[storey] || [];  // of the building's own layouts, whether they can be changed or not

async function ask(what) {  // as plain text: with any other type the browser asks first, which a Google script does not answer
  let j; const { project } = await index(); if (!project) throw new Error('公開前のため、まだ保存先がありません');
  try { j = await (await fetch(TO, { method: 'POST', body: JSON.stringify({ project, ...what }), signal: AbortSignal.timeout(30000) })).json(); } catch { throw new Error('保存先につながりませんでした。変更はこの端末に残っています'); }
  if (j.error) throw new Error(j.error); return j;
}
async function sorted(storey, got) {  // both kinds in one list; one kept in this browser only gives way when its letter is taken. label: the building may have got a layout of that letter since
  const own = new Set(await letters(storey));
  const out = got.map((p) => ({ ...p, mine: !!keyOf(p.id), label: `${p.letter}案${own.has(p.letter) ? '（お客様）' : ''}` })), taken = new Set([...out.map((p) => p.letter), ...own]);
  for (const p of read(HERE, []).filter((x) => x.storey === storey)) { const letter = taken.has(p.letter) ? LETTERS.find((c) => !taken.has(c)) : p.letter; taken.add(letter); out.push({ ...p, letter, label: `${letter}案`, mine: true, here: true }); }
  return out.sort((a, b) => (a.letter < b.letter ? -1 : 1));
}
const seen = (storey, got) => { try { write(LAST + storey, got, sessionStorage); } catch { /* it is asked for again */ } return got; };
export const last = (storey) => sorted(storey, read(LAST + storey, [], sessionStorage));  // at once, as it was seen last
export const list = async (storey) => sorted(storey, shared ? seen(storey, (await ask({ do: 'list', storey })).plans) : []);

export async function save(p) {  // {id?, rev? | key, times (of a new one: Code.gs save), here?, storey, floor, name, note, changes} -> the layout as it is kept; unsure: this browser could not keep its key
  const { id, rev, times, storey, floor, name, note, changes } = p, was = read(LAST + storey, [], sessionStorage);
  if (shared && !p.here) {
    const key = id ? keyOf(id) : p.key, j = await ask({ do: 'save', ...(id ? { id, rev } : { times }), key, storey, floor, name, note, changes }), unsure = !id && !keyIs(j.plan.id, key);
    seen(storey, [...was.filter((x) => x.id !== j.plan.id), j.plan]); return { label: `${j.plan.letter}案`, ...(await last(storey)).find((x) => x.id === j.plan.id), ...j.plan, mine: true, unsure };
  }
  const all = read(HERE, []), old = all.find((x) => x.id === id), taken = [...(await last(storey)).map((x) => x.letter), ...await letters(storey)];
  const n = { ...(old || { id: `here-${Date.now().toString(36)}`, letter: LETTERS.find((c) => !taken.includes(c)), storey, rev: 0 }), floor, name: name.slice(0, 20), note: note.slice(0, 200), changes, t: Math.round(Date.now() / 1000) }; n.rev++;
  try { write(HERE, [...all.filter((x) => x.id !== n.id), n]); } catch { throw new Error('このブラウザには保存できませんでした'); }
  return { ...n, label: `${n.letter}案`, mine: true, here: true };
}
export async function remove(p) {
  if (p.here) return write(HERE, read(HERE, []).filter((x) => x.id !== p.id));
  await ask({ do: 'remove', storey: p.storey, id: p.id, key: keyOf(p.id) }); keyIs(p.id, null); seen(p.storey, read(LAST + p.storey, [], sessionStorage).filter((x) => x.id !== p.id));
}
export const link = (storey, p) => `edit.html?floor=${encodeURIComponent(storey)}&plan=${encodeURIComponent(p.id)}`;
export const day = (t) => { const d = new Date(t * 1000); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

// a layout as a small plan: drawn from its numbers, no picture has to be sent or kept
export async function drawing(floor, changes) {
  const { D, P } = await floorOf(floor), M = P.model(changes ? P.fit(changes) : P.EMPTY()), NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), b = P.BOX;
  s.setAttribute('viewBox', `${b[0] - 100} ${b[1] - 100} ${b[2] - b[0] + 200} ${b[3] - b[1] + 200}`); s.setAttribute('aria-hidden', 'true');
  const add = (p, fill, line) => { const e = document.createElementNS(NS, 'polygon'); e.setAttribute('points', p.map((q) => q.map(Math.round).join()).join(' ')); e.setAttribute('fill', fill); e.setAttribute('stroke', line || 'none'); e.setAttribute('stroke-width', 30); s.append(e); };
  for (const z of D.zones) add(z.p, '#fff');
  for (const t of M.things) if (!t.out && !flat(t)) add(corners(t), t.isNew || t.changed ? '#cfdcf0' : '#e4e4e0', t.isNew || t.changed ? '#2f6fc4' : '#b9bac4');
  for (const w of M.walls) add(quad(w), w.changed ? '#2f6fc4' : '#2b2e31');
  for (const d of M.doors) if (/^door|^passage/.test(d.kind) && !d.isNew) add(quad(M.wall.get(d.wall), 0, ...d.s), '#fff');
  for (const d of M.doors) if (d.isNew) { const w = M.wall.get(d.wall); add(quad({ ...w, t: w.t + 150 }, 0, ...d.s), d.kind === 'window' ? '#a9cbea' : '#fff', '#2f6fc4'); }
  for (const x of M.high) add(x.p, '#2b2e31');
  return s;
}
