// A floor the visitor changes himself: walls moved, turned, taken down, put up; furniture moved, turned, taken away, added.
// edit-plan.js has the floor as numbers and the rules of the hand; here is the picture, the hand and the controls.
// edit/<floor>.json (edit_floor.py) says where everything is, edit/<floor>_*.glb hold each piece apart. The floor is never
// written to: S holds only what was changed. Lengths in mm, plan axes (x to the right, y down the plan = the scene's z).
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { kitGeometry } from 'edit-kit';
import * as store from 'edit-save';
import { DOWN, still, isUp, come, goes, appear, slideInk, leave, plainClick, easeWheel, wheelPart, onDemand } from 'motion';
import { clone, clamp, deg, RAD, CLEAR, T_NEW, DOORS, span, along, at, angle, middle, quad, inPoly, bounds, four, corners, overlap, flat, isDoor } from 'edit-plan';

const $ = (id) => document.getElementById(id);
const Q = new URLSearchParams(location.search);
const STOREY = (Q.get('floor') || await store.someStorey()).split('@')[0];
const NS = 'http://www.w3.org/2000/svg';
const html = (tag, props = {}, to) => { const e = Object.assign(document.createElement(tag), props); to?.append(e); return e; };
const touch = matchMedia('(pointer: coarse)').matches;
const wide = () => innerWidth >= 900;
const CATCH = 14;  // px: so near the hand things catch

// what is open: one of the building's own layouts (cur: null) or a saved one, which began as one of those (FLOOR)
const [KIT, BASES, before] = await Promise.all([store.kit(), store.bases(STOREY), store.last(STOREY)]), named = (p) => p.id === Q.get('plan');
// The models are on their way before anything else is waited for, and what unpacks them: the list of saved layouts can take seconds
const coming = new Map(), loader = new GLTFLoader();
function modelsOf(floor) {
  loader.dracoLoader ||= new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/').preload();
  if (!coming.has(floor)) coming.set(floor, store.floorOf(floor).then(({ D }) => {
    const got = D.files.map(() => 0), all = D.files.map(() => 0);
    const bar = () => { if (!$('boot-bar')) return; const t = all.reduce((a, b) => a + b, 0), g = got.reduce((a, b) => a + b, 0); $('boot-bar').style.transform = `scaleX(${Math.min(1, g / t)})`; $('boot-text').textContent = `モデルを読み込んでいます　${(g / 1e6).toFixed(1)} MB`; };
    return Promise.all(D.files.map((f, i) => store.file(floor, `_${f}.glb`).then((u) => loader.loadAsync(u, (e) => { got[i] = e.loaded; all[i] = e.total || e.loaded; bar(); }))));
  }));
  return coming.get(floor);
}
const soon = before.find(named)?.floor || Q.get('floor'); if (BASES.some((b) => b.floor === soon)) modelsOf(soon).catch(() => {});  // told where they are needed
let ready = false;  // the page is no longer covered
let trouble = '';  // the saved ones could not be read: said where they are listed
let plans = Q.get('plan') && !before.some(named) ? await store.list(STOREY).catch((e) => { trouble = e.message; return before; }) : before, cur = plans.find(named) || null;  // the list is waited for only when the layout asked for is not known yet
const asked = cur?.floor || Q.get('floor') || BASES[0]?.floor, FLOOR = BASES.find((b) => b.floor === asked)?.floor;
if (!FLOOR) {  // never another layout in its place
  $('boot-text').textContent = 'このプランは、ここでは編集できません'; $('boot-bar').parentElement.remove(); $('boot').append(html('a', { href: './index.html', textContent: 'ビューアーに戻る', className: 'line' }));
  throw new Error(`not a floor to be changed: ${asked}`);
}
modelsOf(FLOOR).catch(() => {});
const { D, P } = await store.floorOf(FLOOR), { W0, T0, BOX, len } = P, H = D.h, LOW = D.low;  // mm: a wall that would hide the rooms is shown LOW

// ---- what was changed. It is kept in this browser as one goes; 保存 makes a layout of it (edit-save.js)
let place = null, spot = null, peek = false;  // a door or window in the hand, not in a wall yet: {kind, before, M, at}; where on a wall one pressed last; the floor as it was is shown
let S = P.EMPTY(), past = [], next = [], arrived = '', other = '';  // other: why 保存 makes a new layout though this one is one's own: 'link' it came by a link, 'old' it was begun on a version that has been saved over since
// What is not saved yet is kept for the window it is done in: two windows on one layout do not write over each other's. A window that is open
// holds a lock of its name; what a closed one left is taken up by the next that opens the same layout
const alive = async () => new Set(navigator.locks ? (await navigator.locks.query()).held.map((l) => l.name) : []), lockOf = (w) => `edit:win:${w}`;
const WIN = await (async () => {
  const fresh = () => Math.random().toString(36).slice(2, 9), hold = (n) => new Promise((ok) => { navigator.locks.request(lockOf(n), { ifAvailable: true }, (l) => { ok(!!l); return l ? new Promise(() => {}) : null; }); });
  let w = sessionStorage.getItem('edit:win') || fresh(); if (navigator.locks) while (!await hold(w)) w = fresh();  // a tab copied from another begins with that one's name
  sessionStorage.setItem('edit:win', w); return w;
})();
const linked = () => new URLSearchParams(location.search).get('link'), DRAFT = `edit:draft:${store.SITE}`, WHAT = () => `${DRAFT}${other === 'link' ? `link:${linked()}:` : ''}${cur ? cur.id : FLOOR}|`, KEY = () => WHAT() + WIN;
let making = null;  // {key, times} of the new layout being saved from this draft: kept with it until the answer is there
// the key names what 保存 will write: one's own saved layout, or else a new one; and what that began as
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), some = () => Math.random().toString(36).slice(2, 9);
const baseName = (f) => BASES.find((b) => b.floor === f)?.layout || '', own = () => !!cur?.mine && !other, target = () => (own() ? cur.label : '新しい案');
const BARE = () => ({ ...P.EMPTY(), walls: Object.fromEntries([...W0.values()].filter((w) => !w.lock).map((w) => [w.id, 0])), things: Object.fromEntries(D.things.map((t) => [t.id, 0])), flat: [...P.STEPS] });  // nothing but what must stay
const bareNow = () => [...W0.values()].every((w) => w.lock || S.walls[w.id] === 0) && D.things.every((t) => S.things[t.id] === 0);
const from = () => (own() && cur.name) || `${bareNow() ? 'ゼロ' : cur && !own() ? cur.label : baseName(FLOOR)}から`;
const url = (p, f = FLOOR) => (p ? store.link(p) : `edit.html?floor=${encodeURIComponent(f)}`);
const pack = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unpack = (t) => JSON.parse(decodeURIComponent(escape(atob(t.replace(/-/g, '+').replace(/_/g, '/')))));
const bare = (o) => JSON.stringify({ ...o, n: 0, note: '' }), saved = () => (cur ? P.fit(cur.changes) : P.EMPTY()), laid = () => (place ? place.before : S), dirty = () => bare(laid()) !== bare(saved());  // laid: without what is only in the hand
const keep = () => { try { if (dirty() && bare(laid()) !== bare(BARE())) localStorage.setItem(KEY(), JSON.stringify({ rev: basis, t: Date.now(), making, from: from(), S: laid() })); else localStorage.removeItem(KEY()); } catch { /* private window: the plan lives as long as the page */ } };
let basis = 0, open_ = await alive();  // the version one's changes were begun on; the windows that were open when this one looked last
function load() {
  past = []; next = []; S = saved(); other = !cur && linked() ? 'link' : ''; basis = cur?.rev || 0; making = null;
  try {
    const at_ = (k) => JSON.parse(localStorage.getItem(k) || 'null'), left = Object.keys(localStorage).filter((k) => k.startsWith(WHAT()) && k !== KEY() && !open_.has(lockOf(k.slice(WHAT().length)))).sort((a, b) => at_(b).t - at_(a).t)[0];
    if (!localStorage.getItem(KEY()) && left && (cur || other)) {  // a new one that was left is offered where one begins (lefts)
      localStorage.setItem(KEY(), localStorage.getItem(left)); localStorage.removeItem(left); }
    const got = at_(KEY()); if (got) { S = P.fit(got.S); making = got.making; if (cur && got.rev !== cur.rev) { basis = got.rev; other = 'old'; arrived = `${cur.label}は別の画面で保存し直されています。前の続きを開きました。保存すると新しい案になります`; } }
  } catch { /* unreadable: as it was saved */ }
}
// New ones not saved yet that no other open window holds, the last touched first: {k: where it is kept, floor, from, S}
const lefts = () => Object.keys(localStorage).filter((k) => k.startsWith(DRAFT) && k !== KEY()).map((k) => {
  const [what, w] = k.slice(DRAFT.length).split('|'), floor = what.replace(/^link:\d+:/, ''); if (!BASES.some((b) => b.floor === floor) || (w !== WIN && open_.has(lockOf(w)))) return null;
  try { const d = JSON.parse(localStorage.getItem(k)); return { k, floor, t: d.t, from: d.from || `${baseName(floor)}から`, S: d.S }; } catch { return null; }
}).filter(Boolean).sort((a, b) => b.t - a.t);
const BEGIN = `edit:begin:${store.SITE}`;
function putAway() { const v = localStorage.getItem(KEY()); if (v) { localStorage.setItem(`${DRAFT}${FLOOR}|${some()}`, v); localStorage.removeItem(KEY()); } return !!v; }
function beginAs(how, k) {  // how: 'as it is', 'bare', or 'left' (k: where it was kept). What was under way stays and can be taken up again; where the browser keeps nothing it is one step back
  const was = dirty() && clone(laid()); let kept = false, d = null;
  try { if (how === 'left') { d = JSON.parse(localStorage.getItem(k)); if (d) localStorage.removeItem(k); } kept = own() ? !!localStorage.getItem(KEY()) : putAway(); cur = null; other = ''; putAway(); } catch { cur = null; other = ''; }
  history.replaceState(null, '', url(null)); S = d ? P.fit(d.S) : how === 'bare' ? BARE() : P.EMPTY(); making = d?.making || null; basis = 0; past = was && !kept ? [was] : []; next = []; keep();
}
load();
const start = (() => { try { const b = JSON.parse(sessionStorage.getItem(BEGIN)); sessionStorage.removeItem(BEGIN); return b?.floor === FLOOR && !cur ? b : null; } catch { return null; } })();  // chosen on the page before this one
if (start) beginAs(start.how, start.k);
{ const m = location.hash.match(/^#p=(.+)/); if (m) { try { S = P.fit(unpack(m[1])); cur = null; other = 'link'; arrived = 'リンクの案を開きました。保存すると新しい案になります'; const id = [...m[1]].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7) >>> 0; history.replaceState(null, '', `edit.html?floor=${encodeURIComponent(FLOOR)}&link=${id}`); making = null; keep(); } catch { arrived = 'リンクを読み取れませんでした'; history.replaceState(null, '', location.pathname + location.search); } } }
if (Q.get('plan') && !cur && !other) arrived = trouble || 'この案は見つかりませんでした。削除されたか、別の端末に保存されています';
const done = (before) => { if (!same(before, S)) { past.push(before); next = []; keep(); } };
function edit(fn) { const before = clone(S); fn(); done(before); refresh(); }
const off = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
function put(was, r) {  // a movement's result into S, told from the model it began in
  for (const [id, v] of Object.entries(r.walls || {})) { P.keepDoors(S, was, was.wall.get(id), v); P.setWall(S, id, v); }
  for (const [id, v] of Object.entries(r.things || {})) P.setThing(S, id, v);
}

// ==== the picture
const renderer = new T.WebGLRenderer({ canvas: $('view'), antialias: true, preserveDrawingBuffer: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.debug.checkShaderErrors = Q.has('debug');  // asking the driver for each makes the page wait for it
renderer.toneMapping = T.NeutralToneMapping; renderer.toneMappingExposure = .92;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
const scene = new T.Scene(); scene.background = new T.Color('#f2f2ee');
const light = () => { const g = new T.PMREMGenerator(renderer); scene.environment = g.fromScene(new RoomEnvironment(), .04).texture; g.dispose(); }; light(); scene.environmentIntensity = .86;
const camera = new T.PerspectiveCamera(35, 1, .5, 400), controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = .16; controls.maxPolarAngle = 1.35; controls.minDistance = 3; controls.zoomToCursor = true;
easeWheel(renderer.domElement, () => controls.enabled, (px, e) => wheelPart(renderer.domElement, px, e));
const need = onDemand(controls, frame);
const MID = new T.Vector3((BOX[0] + BOX[2]) / 2000, 0, (BOX[1] + BOX[3]) / 2000), WIDE = Math.hypot(BOX[2] - BOX[0], BOX[3] - BOX[1]) / 2000 + 3.2;  // m: the building's middle; as far as the sun has to light, the place beside it (TRAY) too
const sun = new T.DirectionalLight('#fff1de', 2.25); sun.position.copy(MID).add(new T.Vector3(-5.2, 11, -4.6).setLength(8 + WIDE)); sun.target.position.copy(MID); sun.castShadow = true;
sun.shadow.mapSize.setScalar(touch ? 2048 : 4096); Object.assign(sun.shadow.camera, { left: -WIDE, right: WIDE, top: WIDE, bottom: -WIDE, near: 1, far: 16 + 2 * WIDE }); sun.shadow.normalBias = .02; sun.shadow.radius = 4;
scene.add(sun, sun.target);

const std = (color, roughness = .85, more = {}) => new T.MeshStandardMaterial({ color, roughness, ...more });
const tex = async (url, size) => { const t = await new T.TextureLoader().loadAsync(url); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.setScalar(1 / size); t.anisotropy = 8; return t; };
function tiles(color, w, d, px = 128) {  // the joints of a tiled floor
  const c = Object.assign(document.createElement('canvas'), { width: px * w / d, height: px }), g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, c.width, c.height); g.strokeStyle = 'rgb(0 0 0/.13)'; g.lineWidth = 1.5; g.strokeRect(0, 0, c.width, c.height);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(100 / w, 100 / d); t.anisotropy = 8; return t;
}
const picture = new Map(await Promise.all(Object.entries(D.mats || {}).filter(([, v]) => v.img).map(async ([k, v]) => [k, await tex(v.img, v.m)])));
function mats(color, px = 256) {  // borderless half mats, laid with the weave turned from one to the next
  const c = Object.assign(document.createElement('canvas'), { width: 2 * px, height: 2 * px }), g = c.getContext('2d'), k = new T.Color(color), f = (v) => `#${k.clone().multiplyScalar(v).getHexString()}`;
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { g.save(); g.translate((x + .5) * px, (y + .5) * px); if ((x + y) % 2) g.rotate(Math.PI / 2); for (let i = 0; i < px; i += 2) { g.fillStyle = f(.93 + .1 * ((i * 7919) % 13) / 13 + ((x + y) % 2 ? .03 : 0)); g.fillRect(-px / 2, i - px / 2, px, 2); } g.restore(); g.strokeStyle = f(.72); g.lineWidth = 2; g.strokeRect(x * px, y * px, px, px); }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.setScalar(1 / 1.76); t.anisotropy = 8; return t;
}
// where two surfaces lie in one plane they would flicker as the view turns: a piece is before a wall, a wall before a step, the
// dark top of a wall before all (the glass blocks by a stair end at its height too)
const FRONT = { polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -16 }, MID_ = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }, BACK = { polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 6 };
const MAT = { plaster: std('#f0ece4', .85, MID_), cap: new T.MeshBasicMaterial({ color: '#2b2e31', toneMapped: false, ...FRONT }), added: std('#dfe8f5', .85, MID_),
  sel: std('#6f9bdb', .85, { transparent: true, opacity: .62, ...MID_ }), selCap: new T.MeshBasicMaterial({ color: '#2f6fc4', toneMapped: false, ...FRONT }),
  can: std('#cfe0f8', .85, MID_), glass: std('#a9cbea', .15, { transparent: true, opacity: .42, depthWrite: false }),
  oak: std('#c39d70', .6), kerb: std('#c39d70', .6, BACK), slab: std('#cfcac0'), stepSide: std('#cfcac0', .85, BACK), tray: std('#b9c2d6', .95), kit: std('#ececea', .8) };
// ---- the outer walls that hide the rooms sink and rise again (the viewer's own way: lowerNear in app.js). A wall is built once, whole;
// each of its materials knows how high the sides of the building it stands on are just now: what is above is not drawn
const cuts = new Map(), cutOf = (mask) => { if (!cuts.has(mask)) cuts.set(mask, { wall: { value: 9 }, item: { value: 9 } }); return cuts.get(mask); };
const made = new Map(), plainOf = new WeakMap();
const variant = (mat, key, patch) => { cutOf(+key.split('|')[1]); const o = plainOf.get(mat) || mat, k = `${o.uuid}|${key}`; if (!made.has(k)) { const n = o.clone(); n.onBeforeCompile = patch; n.customProgramCacheKey = () => key.split('|')[0]; plainOf.set(n, o); made.set(k, n); } return made.get(k); };
const DEPTH = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking });
const cutWall = (mat, mask, cap = '#2b2e31') => variant(mat, `wall|${mask}`, (s) => {  // its top comes down with it and keeps the dark face of a cut
  Object.assign(s.uniforms, { uCut: cutOf(mask).wall, uCap: { value: new T.Color().setStyle(cap, T.LinearSRGBColorSpace) } });
  s.vertexShader = `attribute float foot; uniform float uCut; varying float vTop;\n${s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vTop = step(uCut + .0005, position.y) * step(.5, normal.y);
    transformed.y = min(transformed.y, uCut); if (foot >= uCut) transformed = vec3(0., -60., 0.);`)}`;
  s.fragmentShader = `uniform vec3 uCap; varying float vTop;\n${s.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n  if (vTop > .5) gl_FragColor.rgb = uCap;')}`;
});
const cutItem = (mat, mask) => (mask === null ? plainOf.get(mat) || mat : variant(mat, `item|${mask}`, (s) => {  // a door, a window, a mirror: gone from the top down
  s.uniforms.uCut = cutOf(mask).item;
  s.vertexShader = `varying float vHigh;\n${s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vHigh = (modelMatrix * vec4(transformed, 1.)).y;')}`;
  s.fragmentShader = `uniform float uCut; varying float vHigh;\n${s.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n  if (vHigh > uCut) discard;')}`;
}));
function cutTo(obj, mask) {  // what stands in a wall goes with that wall; mask null: with none
  if (obj.userData.cut === mask) return; obj.userData.cut = mask;
  obj.traverse((m) => { if (m.isMesh) { m.material = Array.isArray(m.material) ? m.material.map((x) => cutItem(x, mask)) : cutItem(m.material, mask); m.customDepthMaterial = mask === null ? undefined : cutItem(DEPTH, mask); } });
}
const OUT = [[0, -1], [1, 0], [0, 1], [-1, 0]], calm = matchMedia('(prefers-reduced-motion: reduce)').matches;  // N, E, S, W: bits 1, 2, 4, 8 of a wall's side
const tall = [H, H, H, H], sunk = [false, false, false, false];
let all = H, tick = 0, begun = false;
const isLow = (mask) => (down3 && mode !== 'top') || sunk.some((v, i) => v && mask & (1 << i));
function settle() {  // a step on the way; -> whether anything moved
  const p = camera.position, t = controls.target, dx = p.x - t.x, dz = p.z - t.z, far = p.distanceTo(t), l = Math.hypot(dx, dz), now = performance.now(), step = calm || !begun ? H : Math.min(.05, (now - tick) / 1000) * 7000;
  let moved = !begun; tick = now; begun = true;
  const go = (v, to) => { const n = Math.abs(to - v) <= step ? to : v + Math.sign(to - v) * step; if (n !== v) moved = true; return n; };
  OUT.forEach(([x, z], i) => { const f = mode === 'top' || l / far < .12 ? -1 : (dx * x + dz * z) / l; sunk[i] = f > (sunk[i] ? .16 : .28); tall[i] = go(tall[i], sunk[i] ? LOW : H); });  // apart, or a side would go up and down at one angle
  all = go(all, down3 && mode !== 'top' ? LOW : H);
  if (moved) heights();
  return moved;
}
function heights() { for (const [mask, c] of cuts) { const h = tall.reduce((a, v, i) => (mask & (1 << i) ? Math.min(a, v) : a), all); c.wall.value = h >= H ? 9 : h / 1000; c.item.value = h >= H ? 9 : (h - LOW) / (H - LOW) * H / 1000; } }
const floorMats = new Map();
function floorMat(zone, h) {
  const m = zone?.mat || '', key = `${m}|${/和室|畳/.test(zone?.name || '')}|${h > 0}`, more = h > 0 ? BACK : {};
  const mat = /和室|畳/.test(zone?.name || ''), under = h === 0 && !!zone?.p && D.solids.some((s) => s.step && /和室|押入|小上/.test(zone.name + s.name) && inPoly(zone.p, (s.p[0][0] + s.p[2][0]) / 2, (s.p[0][1] + s.p[2][1]) / 2));  // the floor under a raised one shows when that is taken away
  if (under) return picture.size ? floorMat({ mat: [...picture.keys()][0] }, 0) : std('#cfcac0');
  if (!floorMats.has(key)) {
    const s = m.match(/^(?:stone|tiles) (#\w+) (\d+)x(\d+)/), c = m.match(/#[0-9a-f]{6}/i)?.[0] || D.mats?.[m]?.color || '#d9d6cf';
    floorMats.set(key, picture.has(m) ? std('#ffffff', .62, { map: picture.get(m), ...more }) : s ? std('#ffffff', .7, { map: tiles(s[1], +s[2], +s[3]), ...more }) : mat ? std('#ffffff', .95, { map: mats(c), ...more }) : std(c, .8, more));
  }
  return floorMats.get(key);
}
const shape = (p) => new T.Shape(p.map(([x, y]) => new T.Vector2(x / 1000, -y / 1000)));
function slab(p, y0, y1, top, sideMat = top) {  // a floor or a step: its picture lies in the plan's axes
  const g = new T.ExtrudeGeometry(shape(p), { depth: (y1 - y0) / 1000, bevelEnabled: false }), m = new T.Mesh(g, [top, sideMat]);
  m.rotation.x = -Math.PI / 2; m.position.y = y0 / 1000; m.receiveShadow = true; m.castShadow = y1 > 50; return m;
}
function post(p, h) {  // a column, a pipe space: built upright, for it is cut like a wall
  const g = new T.ExtrudeGeometry(shape(p), { depth: h / 1000, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.setAttribute('foot', new T.BufferAttribute(new Float32Array(g.attributes.position.count), 1)); return g;
}
function boxes(list) {  // boxes [x0, y0, x1, y1, z0, z1] in one mesh: group 0 the sides, 1 the tops
  const pos = [], nor = [], foot = [], sides = [], tops = []; let z = 0;
  const quad = (a, b, c, d, n, to) => { const k = pos.length / 3; for (const p of [a, b, c, d]) { pos.push(p[0] / 1000, p[1] / 1000, p[2] / 1000); nor.push(...n); foot.push(z / 1000); } to.push(k, k + 1, k + 2, k, k + 2, k + 3); };
  for (const [x0, y0, x1, y1, z0, z1, cap = true] of list) {
    z = z0;
    quad([x0, z0, y1], [x1, z0, y1], [x1, z1, y1], [x0, z1, y1], [0, 0, 1], sides); quad([x1, z0, y0], [x0, z0, y0], [x0, z1, y0], [x1, z1, y0], [0, 0, -1], sides);
    quad([x1, z0, y1], [x1, z0, y0], [x1, z1, y0], [x1, z1, y1], [1, 0, 0], sides); quad([x0, z0, y0], [x0, z0, y1], [x0, z1, y1], [x0, z1, y0], [-1, 0, 0], sides);
    quad([x0, z1, y1], [x1, z1, y1], [x1, z1, y0], [x0, z1, y0], [0, 1, 0], cap ? tops : sides);
    if (z0 > 0) quad([x0, z0, y0], [x1, z0, y0], [x1, z0, y1], [x0, z0, y1], [0, -1, 0], sides);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setAttribute('foot', new T.Float32BufferAttribute(foot, 1)); g.setIndex([...sides, ...tops]);
  g.addGroup(0, sides.length, 0); g.addGroup(sides.length, tops.length, 1); return g;
}
const mesh = (geo, mats) => { const m = new T.Mesh(geo, mats); m.castShadow = m.receiveShadow = true; return m; };
// ---- the pieces: each a group of its own, turned about its middle
const pieces = new Map(), statics = new T.Group(), doorObjs = new Map();
{
  const glbs = await modelsOf(FLOOR);
  const pictures = (list) => [...new Set(list.flatMap((g) => { const all = []; g.scene.traverse((o) => { if (o.isMesh) all.push(...Object.values(o.material).filter((t) => t?.isTexture)); }); return all; }))], shut = (list) => { for (const t of list) t.source.data.close?.(); };
  const unpacked = () => Promise.allSettled([...coming].map(([f, g]) => (f === FLOOR ? g : g.then((l) => shut(pictures(l)))))).then(() => { coming.clear(); loader.dracoLoader?.dispose(); loader.dracoLoader = null; });  // what was asked for too soon, and the workers, which hold a lot of memory
  unpacked();
  const found = new Map();
  for (const g of glbs) { g.scene.updateMatrixWorld(true); for (const o of g.scene.children) found.set(o.userData.name ?? o.name, o); }
  const seen = new Map();
  const plain = (m) => {  // what a phone can draw cheaply: no light bent through glass, no second skins
    if (!seen.has(m)) {
      const clear = m.transmission > .3 || m.transparent;
      const n = new T.MeshStandardMaterial({ name: m.name, color: m.color, map: m.map, roughness: m.roughness, metalness: m.metalness, emissive: m.emissive, emissiveIntensity: Math.min(m.emissiveIntensity ?? 1, 1.5), emissiveMap: m.emissiveMap, vertexColors: m.vertexColors, side: T.DoubleSide,
        ...(clear ? { transparent: true, forceSinglePass: true, opacity: m.transmission > .3 ? .28 : m.opacity, depthWrite: false } : m.alphaTest ? { alphaTest: m.alphaTest } : {}) });
      seen.set(m, n);
    }
    return seen.get(m);
  };
  const flats = { soft: std('#fff', .75, { vertexColors: true, side: T.DoubleSide }), metal: std('#fff', .3, { vertexColors: true, metalness: .85, side: T.DoubleSide }), shiny: std('#fff', .25, { vertexColors: true, side: T.DoubleSide }) };
  const gather = (names) => {  // the parts of a piece without a picture become one mesh with coloured corners: fewer things to draw
    const g = new T.Group(), lots = { soft: [], metal: [], shiny: [] };
    for (const n of names) {
      const o = found.get(n);
      if (!o) { console.warn('no object', n); continue; }
      o.traverse((c) => {
        if (!c.isMesh) return;
        const m = plain(c.material);
        if (m.map || m.transparent || m.alphaTest || m.emissive.getHex() || m.vertexColors) { const k = new T.Mesh(c.geometry, m); k.applyMatrix4(c.matrixWorld); k.castShadow = !m.transparent; k.receiveShadow = true; g.add(k); return; }
        const { index, attributes: { position, normal } } = c.geometry, C = new Float32Array(position.count * 3), b = new T.BufferGeometry().setIndex(index);
        for (let i = 0; i < C.length; i += 3) { C[i] = m.color.r; C[i + 1] = m.color.g; C[i + 2] = m.color.b; }
        b.setAttribute('position', position.clone()); b.setAttribute('normal', normal.clone()); b.setAttribute('color', new T.BufferAttribute(C, 3)); b.applyMatrix4(c.matrixWorld);
        lots[m.metalness > .5 ? 'metal' : m.roughness < .35 ? 'shiny' : 'soft'].push(b);
      });
    }
    for (const [k, l] of Object.entries(lots)) if (l.length) g.add(mesh(mergeGeometries(l), flats[k]));
    return g;
  };
  const up = -D.elev / 1000;
  for (const t of D.things) { const put_ = (names) => { const g = gather(names); g.position.set(-(t.r[0] + t.r[2]) / 2000, up, -(t.r[1] + t.r[3]) / 2000); return g; }; pieces.set(t.id, { g: put_(t.objs), back: t.back && put_(t.back) }); }
  for (const d of P.D0.values()) if (d.objs.length) { const w = W0.get(d.wall), c = at(w, (d.s[0] + d.s[1]) / 2), g = gather(d.objs), k = new T.Group(), h = new T.Group(); g.position.set(-c[0] / 1000, up, -c[1] / 1000); k.add(g); h.add(k); doorObjs.set(d.id, { h, k, a: angle(w), l: d.s[1] - d.s[0] }); }
  const g = gather(D.static); g.position.y = up; statics.add(g);
  const mine = pictures(glbs), load = () => { for (const m of seen.values()) for (const t of [m.map, m.emissiveMap]) if (t) renderer.initTexture(t); shut(mine); };  // the graphics card has them then: 70 to 100 MB
  load();
  // its memory was taken away (a phone's page in the background) and is given back: what was there only is fetched again. The page is not loaded anew: what was changed and not saved lives in it
  renderer.domElement.addEventListener('webglcontextrestored', async () => {
    ready = false; roll++; light();
    try { pictures(await modelsOf(FLOOR)).forEach((t, i) => { mine[i].source.data = t.source.data; mine[i].needsUpdate = true; }); load(); await unpacked(); } catch { hint('画像を読み込めませんでした。保存してから、ページを再読み込みしてください', 9000); }
    ready = true; renderer.shadowMap.needsUpdate = true; need();
  });
}
scene.add(statics);
const world = new T.Group(), nodes = new Map();
scene.add(world);
for (const [id, d] of doorObjs) { d.h.name = id; scene.add(d.h); }
statics.name = 'static';
const inWall = (w, m) => { m.position.set(w.a[0] / 1000, 0, w.a[1] / 1000); m.rotation.y = -angle(w) * RAD; return m; };  // what is built in a wall's own axes, put where it stands

function wallBoxes(w, doors, top, covered) {  // s along the wall, across it from -t/2 to t/2
  const out = [], o = w.t / 2, part = (a, b, z0, z1) => { if (b - a > .5 && z1 - z0 > .5) out.push([a, -o, b, o, z0, z1, z1 === top]); };
  let s = 0;
  for (const d of [...doors].sort((a, b) => a.s[0] - b.s[0])) {
    part(s, d.s[0], 0, top);
    if (!isDoor(d) && d.kind !== 'ev_door') part(d.s[0], d.s[1], 0, Math.min(d.z[0], top)); else if (d.z[0] > 0 && !covered(d)) part(d.s[0], d.s[1], 0, Math.min(d.z[0], top));
    part(d.s[0], d.s[1], d.z[1], top);
    s = d.s[1];
  }
  part(s, span(w), 0, top);
  return out;
}
function newDoor(d, w) {  // a door the visitor put in: frame, leaf, and the way it swings; in its wall's axes
  const [a, b] = d.s, t = w.t / 2 + 8, [z0, z1] = d.z, list = [], add = (s0, s1, o0, o1, y0, y1) => list.push([s0, Math.min(o0, o1), s1, Math.max(o0, o1), y0, y1]);
  add(a, a + 30, -t, t, z0, z1); add(b - 30, b, -t, t, z0, z1); add(a, b, -t, t, z1 - 30, z1);
  const side = d.flip & 1 ? -1 : 1, far = d.flip & 2;
  if (d.kind === 'door') { const h = far ? b - 30 : a + 30, l = b - a - 60; add(far ? h - 36 : h, far ? h : h + 36, side * t, side * (t + l), z0 + 8, z1 - 34); }
  if (d.kind === 'door_sliding') { const l = b - a, s = far ? b - 60 : a - l + 60; add(s, s + l, side * (t + 4), side * (t + 38), z0 + 8, z1 - 10); }
  if (d.kind !== 'window') return mesh(boxes(list), [MAT.oak, MAT.oak]);
  add(a, b, -t, t, z0, z0 + 30); add((a + b) / 2 - 12, (a + b) / 2 + 12, -14, 14, z0, z1);
  const g = new T.Group(), pane = mesh(boxes([[a, -4, b, 4, z0, z1]]), [MAT.glass, MAT.glass]); pane.castShadow = false; g.add(mesh(boxes(list), [MAT.oak, MAT.oak]), pane); return g;
}

// ---- the place beside the building where new pieces are put down, always the same: from there they are carried in
const TRAY = () => { const r = wide() ? [BOX[2] + 700, BOX[1] + 2200, BOX[2] + 3500, BOX[1] + 8800] : [BOX[0] + 300, BOX[3] + 450, BOX[2], BOX[3] + 3300]; for (const t of M?.things || []) if (t.out) { const b = bounds(corners(t, 150)); if (b[0] > r[0] - 1500 && b[1] > r[1] - 1500) r[3] = Math.max(r[3], b[3]); } return r; };
const HEAD = 620;  // mm: its name stands above what lies in it
const trayOn = () => opened === 'things' || M.things.some((t) => t.out);
const piece = (t, [w, d, h] = [t.kit.w, t.kit.d, t.kit.h]) => { const g = new T.Group(), m = mesh(kitGeometry(t.kit, w, d, h), MAT.kit); m.position.y = t.z[0] / 1000; g.add(m); return g; };  // a plain one, made to size
function slot(src, not, size) {  // the first free place in it, lengthwise when it is too wide
  const t = T0.get(src), r0 = wide() ? [BOX[2] + 700, BOX[1] + 2200, BOX[2] + 3500, BOX[1] + 14000] : [BOX[0] + 300, BOX[3] + 450, BOX[2], BOX[3] + 9000], [w, d] = size || [t.r[2] - t.r[0], t.r[3] - t.r[1]], turn = w > r0[2] - r0[0] - 200 && w > d, hw = (turn ? d : w) / 2, hd = (turn ? w : d) / 2;
  const there = M.things.filter((u) => u.out && u.id !== not).map((u) => corners(u, 110));
  for (let y = r0[1] + HEAD + hd; y < r0[3]; y += 100) for (let x = r0[0] + 150 + hw; x <= Math.max(r0[0] + 150 + hw, r0[2] - 150 - hw); x += 100) if (!there.some((q) => overlap(four([x - hw, y - hd, x + hw, y + hd]), q) > 0)) return { x, y, r: turn ? 90 : 0 };
  return { x: r0[0] + 150 + hw, y: r0[1] + HEAD + hd, r: turn ? 90 : 0 };
}

// ---- the scene follows the model: only what differs from the last time is made anew
let M = null, MESS = [], ROOMS = [], BASE = null;
const drop = (o) => o.traverse((m) => { if (m.isMesh) m.geometry.dispose(); });
const drawn = new Map(), hides = [];  // key -> {sign, obj}; the walls, with what goes when one is low
function sync(key, sign, make) {
  const old = drawn.get(key);
  if (old && old.sign === sign) { old.live = true; return old.obj; }
  if (old) { world.remove(old.obj); drop(old.obj); }
  const obj = make(); obj.name = key; world.add(obj); drawn.set(key, { sign, obj, live: true }); return obj;
}
const sg = (o) => JSON.stringify(o);
function build() {
  M = P.model(peek ? P.EMPTY() : S);
  for (const v of drawn.values()) v.live = false;
  hides.length = 0;
  const of = new Map();
  for (const w of M.walls) {
    const ds = M.doors.filter((d) => d.wall === w.id), on = sel?.type === 'wall' && sel.id === w.id, can = !!place && !w.lock, mats = on ? [MAT.sel, MAT.selCap] : can ? [MAT.can, MAT.selCap] : w.changed ? [MAT.added, MAT.cap] : [MAT.plaster, MAT.cap];
    const covered = (d) => M.level(...at(w, (d.s[0] + d.s[1]) / 2)) >= d.z[0] - 1, cs = ds.map((d) => d.z[0] > 0 && isDoor(d) && covered(d));
    const mask = w.side || 0, g = sync(`w${w.id}`, sg([Math.round(span(w) * 10), w.t, ds.map((d, i) => [d.s, d.z, d.kind, cs[i]])]), () => mesh(boxes(wallBoxes(w, ds, H, covered)), mats));
    inWall(w, g); g.material = mats.map((m) => cutWall(m, mask, on || can ? '#2f6fc4' : undefined)); g.customDepthMaterial = cutWall(DEPTH, mask); g.castShadow = !on;
    const e = { mask, extra: ds.filter((d) => doorObjs.has(d.id)).map((d) => doorObjs.get(d.id).h) };
    hides.push(e); of.set(w.id, e);
  }
  for (const s of M.high) sync(`s${s.id}`, sg(s.p), () => { const m = mesh(post(s.p, Math.min(s.h, H)), [MAT.cap, MAT.plaster].map((x) => cutWall(x, s.side || 0))); m.customDepthMaterial = cutWall(DEPTH, s.side || 0); return m; });
  const zoneAt = (x, y) => M.zones.find((z) => inPoly(z.p, x, y));
  for (const z of M.zones) sync(`z${z.id}`, sg(z.p), () => slab(z.p, -150, 0, floorMat(z, 0), MAT.slab));
  for (const s of M.low) { const on = sel?.type === 'step' && sel.id === s.id; sync(`l${s.id}`, sg([s.p, on]), () => { const b = bounds(s.p), z = zoneAt((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) || zoneAt(s.p[0][0] + 60, s.p[0][1] + 60); return slab(s.p, 0, s.h, floorMat(z, s.h), on ? MAT.sel : /小上|押入|和室/.test(s.name) ? MAT.kerb : MAT.stepSide); }); }
  // where a wall stood the floor is closed: as high as the lower of its two sides
  for (const o of W0.values()) if (!o.lock && S.walls[o.id] !== undefined) sync(`f${o.id}`, sg([S.flat, S.walls]), () => {
    const g = new T.Group(), n = Math.max(1, Math.round(span(o) / 100)), step = span(o) / n; let run = null;
    const flush = () => { if (run) g.add(slab(quad({ ...o, t: o.t + 4 }, 0, run.s0, run.s1), -150, run.h - .5, run.mat, MAT.slab)); };
    for (let i = 0; i < n; i++) {
      const s = (i + .5) * step, low = [-1, 1].map((k) => at(o, s, k * (o.t / 2 + 90))).map(([x, y]) => ({ h: M.level(x, y), z: zoneAt(x, y) })).filter((v) => v.z).sort((a, b) => a.h - b.h)[0] || { h: 0, z: null }, mat = floorMat(low.z, low.h);
      if (!run || run.h !== low.h || run.mat !== mat) { flush(); run = { s0: i * step, h: low.h, mat }; }
      run.s1 = (i + 1) * step;
    }
    flush(); return g; });
  for (const d of M.doors) if (d.isNew) { const w = M.wall.get(d.wall), g = inWall(w, sync(`d${d.id}`, sg([d.s, d.z, d.kind, d.flip, w.t]), () => newDoor(d, w))); of.get(w.id).extra.push(g); }
  if (trayOn()) { const r = TRAY(); sync('tray', sg(r), () => { const m = slab(four(r), -40, -6, MAT.tray); m.castShadow = false; return m; }); }
  for (const [k, v] of drawn) if (!v.live) { world.remove(v.obj); drop(v.obj); drawn.delete(k); }
  const live = new Map(M.doors.map((d) => [d.id, d]));
  for (const [id, o] of doorObjs) {  // one of the drawn doors: carried from where it was drawn to where it is
    const d = live.get(id); o.h.visible = !!d;
    if (!d) continue;
    const w = M.wall.get(d.wall), c = at(w, (d.s[0] + d.s[1]) / 2), k = (d.s[1] - d.s[0]) / o.l;
    o.h.position.set(c[0] / 1000, d.up / 1000, c[1] / 1000); o.h.rotation.y = -(angle(w) - o.a) * RAD; o.k.scale.set(o.a ? 1 : k, 1, o.a ? k : 1);
  }
  const there = new Set();
  for (const t of M.things) {
    there.add(t.id);
    let n = nodes.get(t.id); const sign = t.kit ? sg([t.src, t.w, t.d, t.z]) : '';
    if (n && n.userData.sign !== sign) { scene.remove(n); if (n.userData.sign) drop(n); n = null; }
    if (!n) { n = new T.Group(); if (t.kit) n.add(piece(T0.get(t.src), [t.w, t.d, t.z[1] - t.z[0]])); else { const first = T0.has(t.id), p = pieces.get(t.src); n.add(first ? p.g : p.g.clone()); if (p.back) n.add(first ? p.back : p.back.clone()); } n.name = t.id; n.userData.sign = sign; nodes.set(t.id, n); scene.add(n); }
    n.visible = true; n.position.set(t.x / 1000, t.up / 1000, t.y / 1000); n.rotation.y = -t.r * RAD;
    if (t.mount || n.children[1]) { const w = t.out ? null : of.get(P.wallBehind(M, t, 140)), x = t.mount ? n : n.children[1]; x.visible = true; cutTo(x, w ? w.mask : null); w?.extra.push(x); }
  }
  for (const [id, n] of nodes) if (!there.has(id)) { if (n.userData.sign) { scene.remove(n); drop(n); nodes.delete(id); } else n.visible = false; }  // sign: a plain piece, its shape is its own
  for (const e of hides) for (const x of e.extra) if (x.userData.cut !== e.mask) cutTo(x, e.mask);
  heights();
  renderer.shadowMap.needsUpdate = true;
}
const judge = () => P.clashes(M).filter((c) => !BASE?.has(c.key));
const lost = () => ROOMS.filter((r) => !r.reached && r.area > .9).map((r) => `${r.name}（${r.area.toFixed(1)}㎡）：出入口がありません`);
function refresh(quick = false) { build(); MESS = judge(); if (!quick) { ROOMS = P.rooms(M); if (!peek) panel(); } tools(); need(); }

// ---- pictures on demand
const ASIDE = ['things', 'changes'];  // panels the picture makes room for
let mode = '3d', down3 = false, opened = null;  // opened: which of the dock's panels
const v3 = new T.Vector3(), top = () => mode === 'top', wallTop = () => (top() ? H : all);
function frame() {
  if (!ready) return;  // its shaders are being built, its pictures are on their way
  if (way ? onTheWay() : controls.update()) need();  // it still glides
  const far = camera.position.distanceTo(controls.target); camera.near = Math.max(.3, far - 22); camera.far = far + 40; camera.updateProjectionMatrix();
  if (settle()) { need(); renderer.shadowMap.needsUpdate = true; }
  for (const w of hides) { const gone = cutOf(w.mask).item.value <= 0; for (const e of w.extra) e.visible = !gone; }
  renderer.render(scene, camera); overlay();
}
const at2 = (x, y, z = 0) => { v3.set(x / 1000, z / 1000, y / 1000).project(camera); return [(v3.x + 1) / 2 * innerWidth, (1 - v3.y) / 2 * innerHeight]; };
const perPx = (x, y, z = 0) => { const p = at2(x, y, z), a = at2(x + 200, y, z), b = at2(x, y + 200, z); return 400 / (off(p, a) + off(p, b) || 1); };  // mm to a pixel there
const free = () => { const b = $('bar').offsetHeight + (ASIDE.includes(opened) ? $(`p-${opened}`).offsetHeight - 16 : 0); return wide() ? { l: 28, r: 28, t: 34, b: b + 88 } : { l: 8, r: 8, t: 22, b: b + 86 }; };  // the row for what is chosen is left room for too
let shift = [0, 0];  // how far the picture is moved over, to stand in the middle of what the controls leave free
function lens() {
  const f = free(), W = innerWidth, h = innerHeight; camera.fov = top() ? 8 : 34; camera.aspect = W / h;
  shift = [Math.round((f.r - f.l) / 2), Math.round((f.b - f.t) / 2)]; camera.setViewOffset(W, h, ...shift, W, h); camera.updateProjectionMatrix();
}
// ---- from one view to the next: fn() sets the new one as if at once, and the picture is led over to it from where it is
let way = null;
const pose = () => ({ p: camera.position.clone(), t: controls.target.clone(), fov: camera.fov, shift });
function stand(o) {
  camera.position.copy(o.p); controls.target.copy(o.t); camera.fov = o.fov; shift = o.shift;
  camera.setViewOffset(innerWidth, innerHeight, ...shift, innerWidth, innerHeight); camera.lookAt(o.t); camera.updateMatrixWorld();
}
function arrive() { if (way) { const { to } = way; way = null; stand(to); controls.update(); } }
function glide(fn) {
  const from = pose(); arrive(); fn(); const to = pose();
  if (still() || (from.p.distanceTo(to.p) < .01 && from.t.distanceTo(to.t) < .01 && Math.hypot(from.shift[0] - to.shift[0], from.shift[1] - to.shift[1]) < 1)) return;
  const s = (o) => { const q = new T.Spherical().setFromVector3(o.p.clone().sub(o.t)); return { turn: q.theta, tilt: q.phi, size: Math.log(q.radius * Math.tan(o.fov * RAD / 2)), lens: Math.log(Math.tan(o.fov * RAD / 2)) }; }, a = s(from), b = s(to);
  b.turn = a.turn + ((b.turn - a.turn + Math.PI * 3) % (Math.PI * 2)) - Math.PI;  // the short way round
  way = { from, to, a, b, t0: performance.now() }; stand(from); need();
}
function onTheWay() {  // -> whether it still is
  const k = Math.min(1, (performance.now() - way.t0) / 420), e = k < .5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2, { from, to, a, b } = way, mix = (x, y) => x + (y - x) * e;
  if (k >= 1) { arrive(); return false; }
  const f = Math.exp(mix(a.lens, b.lens)), t = from.t.clone().lerp(to.t, e);
  stand({ t, p: new T.Vector3().setFromSphericalCoords(Math.exp(mix(a.size, b.size)) / f, Math.max(1e-4, mix(a.tilt, b.tilt)), mix(a.turn, b.turn)).add(t), fov: Math.atan(f) * 2 / RAD, shift: [0, 1].map((i) => mix(from.shift[i], to.shift[i])) });
  return true;
}
// the picture as it was goes out over the new one, where much changes in it at once: another layout, everything taken out, a step back
function soft(fn) {
  if (still()) return fn();
  renderer.render(scene, camera); document.querySelector('.was')?.remove();
  const c = html('canvas', { className: 'was', width: Math.round(cv.width / renderer.getPixelRatio()), height: Math.round(cv.height / renderer.getPixelRatio()) }); c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height); cv.after(c);
  c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-out', fill: 'forwards' }).onfinish = () => c.remove();
  return fn();
}
function fit(box, dir) {  // the box as near as it still fits in what the controls leave free, seen from dir
  const f = free(), w = innerWidth - f.l - f.r, h = innerHeight - f.t - f.b; lens();
  controls.target.set((box[0] + box[2]) / 2000, 0, (box[1] + box[3]) / 2000);
  let far = top() ? 60 : 14;
  camera.near = .3; camera.far = 600; camera.updateProjectionMatrix();
  for (let k = 0; k < 40; k++) {
    camera.position.copy(controls.target).addScaledVector(dir, far); camera.lookAt(controls.target); camera.updateMatrixWorld();
    const b = bounds(four(box).flatMap(([x, y]) => [at2(x, y, 0), at2(x, y, top() ? 0 : 1200)])), k2 = Math.max((b[2] - b[0]) / w, (b[3] - b[1]) / h);
    if (k2 < 1 && k2 > .97) break;
    far *= clamp(k2 / .985, .6, 1.6);
  }
  controls.update(); need();
}
const whole = () => { if (!trayOn()) return BOX; const r = TRAY(); return [Math.min(BOX[0], r[0]), Math.min(BOX[1], r[1]), Math.max(BOX[2], r[2]), Math.max(BOX[3], r[3])]; };
const FROM = () => (top() ? new T.Vector3(0, 1, .0001) : new T.Vector3(.5, 1.12, .78).normalize());
function look(m) {
  mode = m; way = null;
  for (const b of document.querySelectorAll('[data-m]')) b.classList.toggle('on', b.dataset.m === m);
  slideInk($('bar'), $('bar').querySelector('[data-m].on'));
  $('low').disabled = top();
  controls.enableRotate = !top(); controls.maxDistance = top() ? 260 : 60;
  controls.mouseButtons = { LEFT: top() ? T.MOUSE.PAN : T.MOUSE.ROTATE, MIDDLE: T.MOUSE.DOLLY, RIGHT: top() ? T.MOUSE.PAN : T.MOUSE.PAN };
  controls.touches = { ONE: top() ? T.TOUCH.PAN : T.TOUCH.ROTATE, TWO: T.TOUCH.DOLLY_PAN };
  fit(whole(), FROM());
}
function showTray() {  // seen where one stands, or one steps back until it is
  const f = free(), p = four(TRAY()).map((q) => at2(...q));
  if (p.every(([x, y]) => x > f.l - 10 && x < innerWidth - f.r + 10 && y > f.t - 10 && y < innerHeight - f.b + 10)) return need();
  fit(whole(), top() ? FROM() : camera.position.clone().sub(controls.target).normalize());
}
function size() { way = null; renderer.setSize(innerWidth, innerHeight, false); look(mode); slideInk($('bar'), $('bar').querySelector('[data-m].on'), true); }
addEventListener('resize', size);

// ---- over the picture: names, outlines, handles, clear widths
const labels = $('labels'), over = $('over'), pool = [];
let dims = [], lines = [], used = 0;
function label(x, y, z, text, small, cls = '') {
  const e = pool[used] || (pool[used] = html('span', {}, labels)); used++;
  const key = `${text}|${small || ''}|${cls}`;
  if (e.dataset.key !== key) { e.dataset.key = key; e.className = cls; e.textContent = text; if (small) html('small', { textContent: small }, e); }
  const [a, b] = at2(x, y, z); e.hidden = false; e.style.transform = `translate(-50%,-50%) translate(${a.toFixed(1)}px,${b.toFixed(1)}px)`;
}
const under = document.createElementNS(NS, 'g'), hold = document.createElementNS(NS, 'g');  // drawn anew at every frame; the handles, which stay: one taken out of the page and put back drops the hand that holds it
over.append(under, hold);
const svg = (tag, props, to = under) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); to.append(e); return e; };
const poly = (pts, cls) => svg('polygon', { points: pts.map((p) => p.map((v) => v.toFixed(1)).join()).join(' '), class: cls });
const line2 = (p, q, z, cls) => { const a = at2(p[0], p[1], z), b = at2(q[0], q[1], z); svg('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: cls }); };
const grips = {};
function grip(id, x, y, z, path, turn = 0) {  // kept while it is being dragged: a handle made anew would drop the pointer
  let g = grips[id];
  if (!g) { g = grips[id] = svg('g', { class: `grip ${id === 'turn' || id === 'move' ? 'turn' : 'end'}` }, hold); svg('circle', { r: 26, class: 'hit' }, g); svg('circle', { r: 13, class: 'dot' }, g); svg('path', { d: path }, g); g.addEventListener('pointerdown', (e) => startGrip(id, e)); }
  const [a, b] = at2(x, y, z); g.setAttribute('transform', `translate(${a.toFixed(1)} ${b.toFixed(1)}) rotate(${turn.toFixed(0)})`); g.dataset.on = 1;
}
const SLIDE = 'M-7 0H7M-4 -3L-7 0L-4 3M4 -3L7 0L4 3', TURN = 'M-4.5 1.5A4.8 4.8 0 1 0 -1.6 -4.5M-4.6 -5.4L-1.4 -4.6L-2.4 -1.4', PULL = 'M-6.5 0H6.5M-3.8 -2.8L-6.5 0L-3.8 2.8M3.8 -2.8L6.5 0L3.8 2.8';
function overlay() {
  used = 0;
  for (const g of Object.values(grips)) g.dataset.on = '';
  under.replaceChildren();
  if (trayOn()) { const r = TRAY(); poly(four(r).map((p) => at2(...p)), 'tray'); label((r[0] + r[2]) / 2, wide() ? r[1] - (top() ? 260 : 160) : r[1] + HEAD / 2, 0, '置き場', 'ここから部屋へドラッグ', 'quiet'); }
  if (!peek) for (const w of W0.values()) { const v = S.walls[w.id]; if (v === 0 || (v && off(middle({ ...w, ...v }), middle(w)) > 40)) poly(quad(w).map((p) => at2(p[0], p[1], 5)), 'ghost'); }
  if (drag?.type === 'thing' && drag.go) { const o = drag.was; if (!o.out) poly(corners(o).map((p) => at2(p[0], p[1], 5)), 'ghost'); }
  const bad = new Set(MESS.map((m) => m.id));
  for (const t of M.things) if (bad.has(t.id)) poly(corners(t).map((p) => at2(p[0], p[1], Math.max(0, t.z[0] + t.up))), 'bad');
  for (const [p, q] of lines) line2(p, q, top() ? H : 20, 'catch');
  const s = picked(), px = s && (s.a ? perPx(...middle(s), wallTop()) : s.x !== undefined ? perPx(s.x, s.y) : 1);
  if (sel?.type === 'thing' && s) {
    const z = Math.max(0, s.z[0] + s.up); poly(corners(s, s.mount ? 45 : 15).map((p) => at2(p[0], p[1], z)), bad.has(s.id) ? 'bad' : 'sel');
    const f = ((s.front ?? 90) + s.r) * RAD, half = Math.abs(Math.cos(((s.front ?? 90)) * RAD)) > .5 ? s.w / 2 : s.d / 2, l = half + 36 * px; if (!s.mount) grip('turn', s.x + Math.cos(f) * l, s.y + Math.sin(f) * l, z, TURN);
  }
  if (sel?.type === 'wall' && s && !s.lock) {
    const z = wallTop(), a = at2(...s.a, z), b = at2(...s.b, z), t = Math.atan2(b[1] - a[1], b[0] - a[0]) / RAD, L = span(s);
    grip('a', ...at(s, -10 * px), z, PULL, t); grip('b', ...at(s, L + 10 * px), z, PULL, t); grip('turn', ...at(s, L / 2, (top() ? 48 : 60) * px), z, TURN);
    line2(at(s, L / 2), at(s, L / 2, (top() ? 34 : 46) * px), z, 'stem');
    if (drag?.type !== 'wall' || !drag.go) { const g = angle(s) % 90, sl = Math.min(g, 90 - g) > .4 ? `・${Math.round(angle(s) % 180)}°` : ''; label(...at(s, L / 2, -(top() ? 22 : 20) * px), z, len(L) + sl, '', 'dim'); }
  }
  const held = place?.at ? M.doors.find((d) => d.id === 'd0') : sel?.type === 'door' && s;
  if (held) outlined(held, !place);
  if (opened === 'changes' && !peek) { for (const t of M.things) if ((t.changed || t.isNew) && !t.out) poly(corners(t, 15).map((p) => at2(p[0], p[1], Math.max(0, t.z[0] + t.up))), 'sel'); for (const d of M.doors) if (d.isNew) outlined(d, false, true); }
  if (sel?.type === 'step' && s) poly(s.p.map((p) => at2(p[0], p[1], s.h)), 'sel');
  if (draft?.to) { poly(quad(draft.to).map((p) => at2(p[0], p[1], 0)), 'sel'); label(...at(draft.to, span(draft.to) / 2, -24 * perPx(...middle(draft.to))), 0, len(span(draft.to)), '', 'dim'); }
  if (tool === 'wall' && dot3) { const [a, b] = at2(...dot3.p, 0); svg('circle', { cx: a, cy: b, r: dot3.on ? 7 : 5, class: dot3.on ? 'start on' : 'start' }); }
  for (const d of dims) { line2(d.a, d.b, d.z, 'dimline'); label((d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2, d.z, len(d.len), '', d.walk && d.len > 100 && d.len < CLEAR ? 'dim red' : 'dim'); }
  if (!drag?.go && !draft && !place) for (const r of ROOMS) if (r.area > (wide() ? 1.4 : 2)) label(r.spot[0], r.spot[1], top() ? 30 : wallTop(), r.name, `${r.area.toFixed(1)}㎡`);
  for (let i = used; i < pool.length; i++) pool[i].hidden = true;
  for (const [k, g] of Object.entries(grips)) if (!g.dataset.on) { g.remove(); delete grips[k]; }
}

function hull(p) {  // round all of them
  const q = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (l) => { const o = []; for (const c of l) { while (o.length > 1 && (o.at(-1)[0] - o.at(-2)[0]) * (c[1] - o.at(-2)[1]) - (o.at(-1)[1] - o.at(-2)[1]) * (c[0] - o.at(-2)[0]) <= 0) o.pop(); o.push(c); } return o.slice(0, -1); };
  return [...half(q), ...half(q.reverse())];
}
function outlined(d, grips_, bare_) {  // an opening from the floor to its head, both faces of the wall; how it swings; how far to either side
  const w = M.wall.get(d.wall), [a, b] = d.s, [z0, z1] = d.z, g = w.t / 2 + 14, face = (o) => [[a, z0], [b, z0], [b, z1], [a, z1]].map(([s, z]) => at2(...at(w, s, o), z)), F = face(-g), B = face(g);
  if (d.isNew && d.kind === 'door') { const far = d.flip & 2, side = d.flip & 1 ? -1 : 1, h = far ? b - 30 : a + 30, l = b - a - 60, arc = [[h, side * g]]; for (let k = 0; k <= 12; k++) { const t = k / 12 * Math.PI / 2; arc.push([h + (far ? -1 : 1) * Math.cos(t) * l, side * (g + Math.sin(t) * l)]); } poly(arc.map(([s, o]) => at2(...at(w, s, o), z0 + 5)), 'swing'); }
  poly(hull([...F, ...B]), 'body'); poly(F, 'edge'); poly(B, 'edge');
  if (bare_) return;
  const [lo, hi] = P.roomBeside(M, d), z = top() ? H : z1, px = perPx(...at(w, (a + b) / 2), z);
  for (const [p, q] of [[lo, a], [b, hi]]) if (q - p > 60) { line2(at(w, p), at(w, q), z, 'dimline'); if (q - p > 34 * px) label(...at(w, (p + q) / 2), z, len(q - p), '', 'dim'); }
  if (grips_ && !d.lock) { const m = top() ? H : (z0 + z1) / 2, A = at2(...at(w, a), m), C = at2(...at(w, b), m), t = Math.atan2(C[1] - A[1], C[0] - A[0]) / RAD; if (d.isNew && off(A, C) > 96) { grip('a', ...at(w, a), m, PULL, t); grip('b', ...at(w, b), m, PULL, t); } grip('move', ...at(w, (a + b) / 2), m, SLIDE, t); }  // its sides only where they leave the middle free to be taken hold of
}

// ==== the hand
let sel = null, drag = null, draft = null, tool = null, dot3 = null;
const ray = new T.Raycaster();
const aim = (e) => { ray.setFromCamera(new T.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), camera); return ray.ray; };
const onPlane = (e, z = 0) => { const r = aim(e), k = (z / 1000 - r.origin.y) / r.direction.y; return [(r.origin.x + r.direction.x * k) * 1000, (r.origin.z + r.direction.z * k) * 1000]; };
function through(r, x, y, w, d, z0, z1, a = 0) {  // where a ray meets a box turned by a; m from the eye
  const c = Math.cos(a), s = Math.sin(a), ox = r.origin.x * 1000 - x, oy = r.origin.z * 1000 - y, o = [ox * c + oy * s, -ox * s + oy * c, r.origin.y * 1000], v = [r.direction.x * c + r.direction.z * s, -r.direction.x * s + r.direction.z * c, r.direction.y];
  const A = [-w / 2, -d / 2, z0], B = [w / 2, d / 2, z1]; let t0 = 0, t1 = Infinity;
  for (let i = 0; i < 3; i++) { if (Math.abs(v[i]) < 1e-9) { if (o[i] < A[i] || o[i] > B[i]) return Infinity; continue; } let p = (A[i] - o[i]) / v[i], q = (B[i] - o[i]) / v[i]; if (p > q) [p, q] = [q, p]; t0 = Math.max(t0, p); t1 = Math.min(t1, q); }
  return t0 <= t1 ? t0 : Infinity;
}
function pick(e) {  // what is under the pointer, and how high it was met
  const r = aim(e), slack = (e.pointerType === 'touch' ? 14 : 5) * perPx(...onPlane(e)), least = (e.pointerType === 'touch' ? 40 : 22) * perPx(...onPlane(e)); let best = [Infinity, null];
  const take = (t, v, more = 0) => { if (t + more < best[0]) best = [t + more, v, t]; }, lowNow = (w) => isLow(w.side || 0);
  for (const t of M.things) if (nodes.get(t.id).visible) take(through(r, t.x, t.y, Math.max(t.w, least), Math.max(t.d, least), t.z[0] + t.up, Math.max(t.z[1] + t.up, 60), t.r * RAD), { type: 'thing', id: t.id }, flat(t) ? 40 : t.mount ? -80 : 0);
  for (const w of M.walls) take(through(r, ...middle(w), span(w), w.t + (w.lock ? 0 : 2 * slack), 0, lowNow(w) ? LOW : H, angle(w) * RAD), { type: 'wall', id: w.id });
  for (const d of M.doors) if (d.kind !== 'ev_door' && !d.lock) { const w = M.wall.get(d.wall); take(through(r, ...at(w, (d.s[0] + d.s[1]) / 2), d.s[1] - d.s[0], w.t + 2 * slack + 90, d.z[0], top() || lowNow(w) ? H + 5 : d.z[1], angle(w) * RAD), { type: 'door', id: d.id }, lowNow(w) && !top() ? 1e3 : 0); }
  for (const s of M.high) { const q = bounds(s.p); take(through(r, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2, q[2] - q[0], q[3] - q[1], 0, Math.min(s.h, H)), { type: 'fixed', why: '柱型・配管スペースは動かせません' }); }
  if (!best[1]) for (const s of M.low) if (inPoly(s.p, ...onPlane(e, s.h))) return { type: 'step', id: s.id };
  return best[1] && { ...best[1], z: clamp(r.origin.y * 1000 + r.direction.y * best[2], 0, H) };
}
function wallAt(e) {  // the wall under the hand, and how far along it
  const r = aim(e), slack = (e.pointerType === 'touch' ? 16 : 7) * perPx(...onPlane(e)); let best = [Infinity, null];
  for (const w of M.walls) {
    const t = through(r, ...middle(w), span(w), w.t + 2 * slack, 0, isLow(w.side || 0) ? LOW : H, angle(w) * RAD); if (t === Infinity) continue;
    const u = along(w), x = r.origin.x * 1000 + r.direction.x * t - w.a[0], y = r.origin.z * 1000 + r.direction.z * t - w.a[1], far = t + 3 * Math.max(0, Math.abs(y * u[0] - x * u[1]) - w.t / 2) + (w.lock ? slack : 0);  // of two that meet, the one the hand is nearer to
    if (far < best[0]) best = [far, { w, s: x * u[0] + y * u[1] }];
  }
  return best[1];
}
function picked() {
  if (!sel || !M) return null;
  return sel.type === 'wall' ? M.wall.get(sel.id) : sel.type === 'door' ? M.doors.find((d) => d.id === sel.id) : sel.type === 'step' ? M.low.find((s) => s.id === sel.id) : M.things.find((t) => t.id === sel.id);
}
const DRAW = '始点と終点をクリック、またはドラッグで壁を引けます', PLACE = touch ? '青い壁をタップ' : '青い壁をクリック';
let hintTimer = 0;
function say(t) {  // the words come in where there were none, and go out as gently
  const e = $('hint'), was = e.textContent; if (was === t) return;
  if (was && !t && !still()) { const o = e.cloneNode(true); o.removeAttribute('id'); o.className = 'old hint'; o.setAttribute('aria-hidden', 'true'); e.after(o); o.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-out', fill: 'forwards' }).onfinish = () => o.remove(); }
  e.textContent = t; if (t && !was) { document.querySelector('.old.hint')?.remove(); appear(e, 240); }
}
function hint(t, ms = 0) { clearTimeout(hintTimer); const rest = () => (tool === 'wall' ? DRAW : place ? PLACE : ''); say(t || rest()); if (ms) hintTimer = setTimeout(() => say(rest()), ms); }
const choose = (s) => { sel = s && { type: s.type, id: s.id }; dims = []; lines = []; refresh(true); };

const cv = renderer.domElement;
for (const e of [cv, over]) e.addEventListener('touchstart', (t) => { if (t.cancelable) t.preventDefault(); }, { passive: false });  // a finger that leaves the picture in a sweep is no swipe: else the browser may keep the next tap, on a key, to itself
let down = null, lead = null, giving = false;  // lead: the first finger on the picture, as it was seen last
cv.addEventListener('pointerdown', (e) => {
  if (giving) return;
  if (!e.isPrimary) {  // a second finger: the two move the view, whatever the first had begun. The controls did not hear of that one: they are told now
    if (drag?.type === 'grip') return;
    const untold = !controls.enabled; if (drag) cancel(); draft = null; down = null; lines = []; if (place) { place.down = false; offer(null); }
    if (untold && lead) { controls.enabled = giving = true; cv.dispatchEvent(new PointerEvent('pointerdown', lead)); giving = false; }
    return need();
  }
  lead = e.pointerType === 'touch' ? e : null; if (document.activeElement?.matches('input')) document.activeElement.blur();  // what was typed is for what is chosen still
  if (opened && !ASIDE.includes(opened)) open(null);
  if (e.button || opened === 'changes') return;
  if (place) { bringTo(e); place.down = !!place.at; if (place.down) { controls.enabled = false; cv.setPointerCapture(e.pointerId); } return; }
  if (tool === 'wall') {
    controls.enabled = false; cv.setPointerCapture(e.pointerId);
    if (draft) { draft.last = true; stretch(e); } else { const p = onPlane(e), s = P.startWall(M, p, CATCH * perPx(...p)); draft = { o: s.p, x: e.clientX, y: e.clientY }; }
    return need();
  }
  const h = pick(e), on_ = wallAt(e); spot = h?.type === 'wall' && on_?.w.id === h.id ? { id: h.id, s: on_.s } : null; const mine = h && sel && h.type === sel.type && h.id === sel.id; down = { x: e.clientX, y: e.clientY, h };
  if (!h || h.type === 'fixed' || h.type === 'step' || (h.type === 'wall' && M.wall.get(h.id).lock)) return;
  if (e.pointerType === 'touch' && !mine) return;  // a finger turns the view until something is chosen
  controls.enabled = false; cv.setPointerCapture(e.pointerId);
  if (!mine) choose(h);
  begin(h, e);
}, true);
function begin(h, e, extra = {}) { const z = h.z ?? 0; drag = { type: h.type, id: h.id, was: clone(picked()), M, z, p: onPlane(e, z), before: clone(S), go: false, x: e.clientX, y: e.clientY, ...extra }; }
cv.addEventListener('pointermove', (e) => {
  if (lead && e.isPrimary) lead = e;
  if (opened === 'changes') return;
  if (place) { if (place.down || (e.pointerType !== 'touch' && !e.buttons)) bringTo(e); return; }
  if (tool === 'wall') { if (draft) stretch(e); else if (e.pointerType !== 'touch') { const p = onPlane(e); const s = P.startWall(M, p, CATCH * perPx(...p)); dot3 = s; } cv.style.cursor = 'crosshair'; return need(); }
  if (drag?.type === 'grip') return;
  if (!drag) { if (e.pointerType !== 'touch' && !e.buttons) { const h = pick(e); cv.style.cursor = !h || h.type === 'fixed' ? '' : h.type === 'wall' && M.wall.get(h.id).lock ? '' : h.type === 'step' ? 'pointer' : 'move'; } return; }
  if (!drag.go && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < (e.pointerType === 'touch' ? 8 : 4)) return;
  if (!drag.go) hint(''); drag.go = true; carry(e);
});
function carry(e) {
  const p = onPlane(e, drag.z), by = [p[0] - drag.p[0], p[1] - drag.p[1]], w = drag.was, tol = CATCH * perPx(...p, drag.z), loose = e.altKey;
  S = clone(drag.before); lines = []; dims = [];
  if (drag.type === 'thing') {
    const to = { ...w, x: w.x + by[0], y: w.y + by[1] }, r = P.inside(to.x, to.y) ? P.snapThing(drag.M, to, tol, loose) : { ...to, lines: [] };
    P.setThing(S, w.id, r); lines = r.lines; build(); const t = picked(); if (!t.out && !t.mount) dims = P.clearWays(M, t).map((d) => ({ ...d, z: Math.max(0, t.z[0] + t.up) + 20, walk: true }));
  } else if (drag.type === 'wall') { const r = P.moveWall(drag.M, w.id, by, tol, loose); put(drag.M, r); lines = r.lines; build(); dims = P.wallWays(M, picked()).map((d) => ({ ...d, z: top() ? H : 20 })); }
  else { const v = P.slideDoor(drag.M, w, p, drag.grab ??= (() => { const x = drag.M.wall.get(w.wall), u = along(x); return (drag.p[0] - x.a[0]) * u[0] + (drag.p[1] - x.a[1]) * u[1] - w.s[0]; })(), tol); if (v) { P.setDoor(S, w.id, v); drag.last = v; } else if (drag.last) P.setDoor(S, w.id, drag.last); build(); }
  MESS = judge(); need();
}
function stretch(e) { const p = onPlane(e), r = P.drawWall(M, draft.o, p, CATCH * perPx(...p), e.altKey); draft.to = off(p, draft.o) > 150 ? r : null; lines = r.lines; dot3 = null; }
function cancel() { S = drag.start || drag.before; drag = null; dims = []; lines = []; controls.enabled = true; refresh(); }
function finish(e) {
  controls.enabled = true;
  if (place) { if (place.down && place.at) { const p = place; setTool(null); putIn(p.kind, p.at); } else place.down = false; return; }
  if (draft) {
    if (!draft.last && Math.hypot(e.clientX - draft.x, e.clientY - draft.y) < 8) return need();  // a click: the wall goes on to the next one
    const d = draft.to; draft = null; lines = [];
    if (d && span(d) >= 250) { edit(() => { const id = `n${++S.n}`; S.nw.push({ id, a: d.a, b: d.b, t: T_NEW }); sel = { type: 'wall', id }; }); setTool(null); hint('両端のハンドルで伸ばす・向きを変える、丸いハンドルで回転', 5000); } else { hint('短すぎます', 1500); need(); }
    return;
  }
  if (drag) {
    const d = drag; drag = null; dims = []; lines = []; down = null;
    if (d.type === 'thing' && d.go) { const t = picked(), r = TRAY(); if (t?.out) { const inTray = t.x > r[0] && t.x < r[2] && t.y > r[1] && t.y < r[3]; if (!inTray) { P.setThing(S, t.id, slot(t.src, t.id, [t.w, t.d])); hint('建物の外なので、置き場に戻しました', 2600); } } }
    done(d.start || d.before); return refresh();
  }
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 7) {
    const h = down.h, w = h?.type === 'wall' && M.wall.get(h.id);
    if (w?.lock) hint(w.lock, 2200); if (h?.type === 'fixed') hint(h.why, 2200);
    choose(!h || h.type === 'fixed' || w?.lock ? null : h);
    if (h && e.pointerType === 'touch' && sel && !localStorage.getItem('edit:told')) { hint('選んだものは、指でドラッグして動かせます', 3500); localStorage.setItem('edit:told', 1); }
  }
  down = null;
}
cv.addEventListener('pointerup', finish);
cv.addEventListener('pointercancel', () => { if (place) { place.down = false; offer(null); } if (draft) { draft = null; lines = []; need(); } controls.enabled = true; if (drag) cancel(); down = null; });
cv.addEventListener('pointerleave', () => { if (place && !place.down) offer(null); if (dot3) { dot3 = null; need(); } });

function pullSide(k, e) {  // one side of a door or window: the other stays
  if (k === 'move') { lead = e.pointerType === 'touch' ? e : null; const z = top() ? H : (picked().z[0] + picked().z[1]) / 2; cv.setPointerCapture(e.pointerId); controls.enabled = false; down = null; return begin({ type: 'door', id: sel.id, z }, e); }
  const g = grips[k], d = clone(picked()), before = clone(S), w = M.wall.get(d.wall), u = along(w), [lo, hi] = P.roomBeside(M, d), z = top() ? H : (d.z[0] + d.z[1]) / 2, p0 = onPlane(e, z), i = k === 'a' ? 0 : 1;
  drag = { type: 'grip', was: d, before, go: true }; controls.enabled = false; g.classList.add('held');
  const move = (v) => { if (v.pointerId !== e.pointerId) return; const p = onPlane(v, z), by = Math.round(((p[0] - p0[0]) * u[0] + (p[1] - p0[1]) * u[1]) / 10) * 10, s = [...d.s]; s[i] = i ? clamp(s[1] + by, s[0] + 500, hi - 25) : clamp(s[0] + by, lo + 25, s[1] - 500); S = clone(before); S.nd.find((x) => x.id === d.id).s = s; build(); MESS = judge(); tools(); need(); };
  const up = (v) => { if (v.pointerId !== e.pointerId) return; for (const [n, f] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]]) removeEventListener(n, f); drag = null; controls.enabled = true; g.classList.remove('held'); done(before); refresh(); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}
function startGrip(id, e) {
  e.preventDefault(); e.stopPropagation();
  if (sel.type === 'door') return pullSide(id, e);
  const g = grips[id], was = clone(picked()), before = clone(S), M0 = M, wall = sel.type === 'wall', z = wall ? wallTop() : Math.max(0, was.z[0] + was.up), p0 = onPlane(e, z), c = wall ? middle(was) : [was.x, was.y];
  const end = wall && id !== 'turn' ? was[id] : null, a0 = Math.atan2(p0[1] - c[1], p0[0] - c[0]) / RAD, r0 = wall ? angle(was) : was.r;
  drag = { type: 'grip', was, before, go: true }; controls.enabled = false; g.classList.add('held');
  const move = (v) => {
    if (v.pointerId !== e.pointerId) return;
    const p = onPlane(v, z); S = clone(before); lines = []; dims = [];
    if (end) { const r = P.pullEnd(M0, was, id, [end[0] + p[0] - p0[0], end[1] + p[1] - p0[1]], CATCH * perPx(...p, z), v.altKey); put(M0, { walls: { [was.id]: { a: was.a, b: was.b, [id]: r.point } } }); lines = r.lines; build(); }
    else {
      let r = deg(r0 + Math.atan2(p[1] - c[1], p[0] - c[0]) / RAD - a0); if (!v.altKey) { const q = Math.round(r / 45) * 45; r = Math.abs(r - q) < 5 ? deg(q) : Math.round(r); }
      if (wall) put(M0, P.turnWall(M0, was, r)); else P.setThing(S, was.id, { x: was.x, y: was.y, r });
      build(); hint(`${Math.round(wall ? r % 180 : r)}°`);
    }
    MESS = judge(); tools(); need();
  };
  const up = (v) => { if (v.pointerId !== e.pointerId) return; for (const [n, f] of [['pointermove', move], ['pointerup', up], ['pointercancel', up]]) removeEventListener(n, f); drag = null; controls.enabled = true; g.classList.remove('held'); dims = []; lines = []; done(before); hint(''); refresh(); };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}

// ==== the controls: one place (#dock). The keys; above them what is chosen; above that the one thing that was opened
const ICON = { compare: 'M2.500 4h6v12h-6zM11.500 4h6v12h-6zM5.500 7.500v5M13 9.500h3', back: 'M12.5 4 6.5 10l6 6', wall: 'M2.5 5h15v10h-15zM2.5 10h15M7.5 5v5M12.5 10v5', item: 'M4.5 9.5V6.5A1.8 1.8 0 0 1 6.3 4.7h7.4a1.8 1.8 0 0 1 1.8 1.8v3M2.5 11a1.6 1.6 0 0 1 3.2 0v1.2h8.6V11a1.6 1.6 0 0 1 3.2 0v4.3h-15zM4.5 15.3v1.5M15.5 15.3v1.5', undo: 'M7 4 3.5 7.5 7 11M4 7.5h8a4.2 4.2 0 0 1 0 8.4H7', redo: 'M13 4l3.500 3.500L13 11M16 7.500H8a4.200 4.200 0 0 0 0 8.400h5', low: 'M2.5 16.500h15M2.500 12.500h15M2.500 12.500v4M17.500 12.500v4M10 2.500v6.500M7 6.300l3 3 3-3', cube: 'M10 2.500l6.500 3.700v7.600L10 17.500l-6.500-3.700V6.200zM3.500 6.200 10 9.900l6.500-3.700M10 9.900v7.600', top: 'M3 3h14v14H3zM3 11h5.500M8.500 3v4.500M8.500 14v3M13 11h4', save: 'M3 4.500A1.500 1.500 0 0 1 4.500 3h9L17 6.500v9a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 3 15.500zM6.500 3v4h6V3M6 17v-5.500h8V17',
  turn: 'M15.800 11.500a6 6 0 1 1-1.700-5.700L16.500 8M16.500 4v4h-4', copy: 'M7 7h10v10H7zM13 7V3H3v10h4', del: 'M3.500 5.500h13M8 5.500V3.500h4v2M5 5.500l.8 11h8.400l.8-11M8.500 8.500v5M11.500 8.500v5', reach: 'M3 4v12M17 4v12M5.500 10h9M8 7.500 5.500 10 8 12.500M12 7.500l2.500 2.500-2.500 2.500', door: 'M5 17V3h7.500v14M3 17h11M10 10v.6M15 5h4M17 3v4', flip: 'M10 3v14M7 6 3 14h4zM13 6l4 8h-4z', flat: 'M2.500 15.500h15M10 3.500v8M7 8.700l3 3 3-3', none: 'M5 5l10 10M15 5 5 15' };
const icon = (n) => { const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); s.setAttribute('viewBox', '0 0 20 20'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[n]); s.append(p); return s; };
for (const b of document.querySelectorAll('[data-i]')) b.prepend(icon(b.dataset.i));
for (const b of document.querySelectorAll('.x')) { b.append(icon('none')); b.onclick = () => open(null); }
let back = null;
function open(name) {  // one at a time; opened again it closes
  const was = opened, here = () => [...camera.position.toArray(), ...controls.target.toArray()].map((v) => v.toFixed(3)).join(); opened = name && name !== was ? name : null;
  if (opened === 'things') { if (tool) setTool(null); sel = null; fillPieces(); }
  for (const p of $('panel').children) if (p.id === `p-${opened}`) come(p, DOWN); else goes(p, DOWN);
  for (const b of document.querySelectorAll('[data-p]')) b.setAttribute('aria-expanded', b.dataset.p === opened);
  if (was === 'changes') { setPeek(false); need(); }
  if (opened === 'doors') fillKinds();
  if (opened === 'changes') { sel = null; refresh(); hint(''); glide(() => { const p = camera.position.clone(), t = controls.target.clone(); fit(BOX, top() ? FROM() : p.clone().sub(t).normalize()); back = { p, t, at: here() }; }); }
  else if (was === 'changes') glide(() => { lens(); if (back?.at === here()) { camera.position.copy(back.p); controls.target.copy(back.t); } controls.update(); });
  if (opened === 'plans') { fillPlans(); renew(); }
  if (opened === 'things') glide(() => { const p = camera.position.clone(), t = controls.target.clone(); lens(); refresh(true); showTray(); back = { p, t, at: here() }; });
  else if (was === 'things') glide(() => { lens(); if (back?.at === here()) { camera.position.copy(back.p); controls.target.copy(back.t); } controls.update(); refresh(true); if (trayOn()) showTray(); });  // seen as before, unless one has looked elsewhere since
}
for (const b of document.querySelectorAll('[data-p]')) b.onclick = () => open(b.dataset.p);
function setTool(t) { if (place) { S = place.before; place = null; } tool = t; draft = null; dot3 = null; if (t) { sel = null; if (opened) open(null); } cv.style.cursor = ''; $('b-wall').classList.toggle('on', t === 'wall'); hint(''); refresh(true); }
// ---- a door or window: taken from its card, it goes along whatever wall the hand is on, and is put in where one lets go
function inHand(kind) { setTool('door'); place = { kind, before: clone(S), M, at: null }; refresh(true); hint(''); }
function offer(to) {  // shown in the wall as it would be
  if (same(to, place.at)) return;
  place.at = to; S = clone(place.before); if (to) S.nd.push({ id: 'd0', kind: place.kind, flip: 0, ...to });
  build(); need();
}
function bringTo(e) {
  const h = wallAt(e), to = h && !h.w.lock ? P.openingAt(place.M, place.kind, h.w, h.s) : null;
  cv.style.cursor = to ? 'pointer' : h ? 'not-allowed' : ''; clearTimeout(hintTimer); say(h?.w.lock?.replace('は動かせません', 'には付けられません') || (h && !to ? 'この壁には入りません' : PLACE)); offer(to);
}
function putIn(kind, to) { if (opened) open(null); edit(() => { const id = `d${++S.n}`; S.nd.push({ id, kind, flip: 0, ...to }); sel = { type: 'door', id }; }); }
function addDoor(w, kind) { const to = P.openingAt(M, kind, w, spot?.id === w.id ? spot.s : span(w) / 2); if (!to) return hint('この壁には入りません', 2500); putIn(kind, to); }  // where the wall was pressed
const FACE = { door: '<path class="w" d="M4 6h84v68H4z"/><path class="o" d="M30 18h32v56H30z"/><path class="l" d="M55 47v5"/><path class="s" d="M30 74a32 10 0 0 0 26 9"/>', door_sliding: '<path class="w" d="M4 6h84v68H4z"/><path class="n" d="M46 18h30v56H46z"/><path class="o" d="M22 18h30v56H22z"/><path class="l" d="M47 45v7M58 47h12M66 43l4 4-4 4"/>', passage: '<path class="w" d="M4 6h84v68H4z"/><path class="n" d="M28 18h36v56H28z"/>', window: '<path class="w" d="M4 6h84v68H4z"/><path class="g" d="M20 20h52v32H20z"/><path class="l" d="M46 20v32"/>' };
function fillKinds() {
  const el = $('kinds'); if (el.children.length) return;
  for (const [kind, [name]] of Object.entries(DOORS)) {
    const b = html('button', { type: 'button' }, el), s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 92 86'); s.innerHTML = `<style>.w{fill:#e3e6ef;stroke:none}.o{fill:#c39d70;stroke:#8a6a44}.n{fill:#fbfbf9;stroke:#8a6a44}.g{fill:#c5dcf2;stroke:#8a6a44;stroke-width:2.500}.l{stroke:#4a3a26;fill:none}.s{stroke:#2f6fc4;fill:none;stroke-dasharray:3 2}</style>${FACE[kind]}`; b.append(s, name);
    let from = null, pulled = false;
    b.addEventListener('pointerdown', (e) => { pulled = false; if (e.pointerType !== 'touch' && !e.button) { from = [e.clientX, e.clientY]; b.setPointerCapture(e.pointerId); } });
    b.addEventListener('pointermove', (e) => { if (!from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 10) return; from = null; pulled = true; b.releasePointerCapture?.(e.pointerId); inHand(kind); cv.setPointerCapture(e.pointerId); place.down = true; bringTo(e); place.down = true; });
    b.addEventListener('pointerup', () => { from = null; });
    b.addEventListener('click', () => { if (pulled) return; const w = sel?.type === 'wall' && picked(); if (w && !w.lock) addDoor(w, kind); else inHand(kind); });
  }
}
function removeWall(w) { edit(() => { if (w.isNew) S.nw = S.nw.filter((v) => v.id !== w.id); else S.walls[w.id] = 0; S.nd = S.nd.filter((d) => d.wall !== w.id); for (const [id, d] of Object.entries(S.doors)) if (d && d.wall === w.id && P.D0.get(id).wall !== w.id) S.doors[id] = 0; sel = null; }); }
function removeThing(t) { edit(() => { if (t.isNew) S.nt = S.nt.filter((n) => n.id !== t.id); else S.things[t.id] = 0; sel = null; }); }
function removeDoor(d) { edit(() => { if (d.isNew) S.nd = S.nd.filter((n) => n.id !== d.id); else S.doors[d.id] = 0; sel = null; }); }
function setLength(w, l) { const h = P.held(M, w), k = h.b && !h.a ? 'a' : 'b', o = k === 'b' ? w.a : w.b, u = along(w), d = k === 'b' ? 1 : -1; edit(() => put(M, { walls: { [w.id]: { a: w.a, b: w.b, [k]: [o[0] + u[0] * d * l, o[1] + u[1] * d * l] } } })); }
function reach(w) { const h = P.held(M, w), v = { a: w.a, b: w.b }; let any = false; for (const k of ['a', 'b']) if (!h[k]) { const e = P.stretch(M, w, k); if (e) { v[k] = e; any = true; } } if (!any) return hint('もう両側の壁に届いています', 2200); edit(() => put(M, { walls: { [w.id]: v } })); }
function copyThing(t) { const w = Math.max(t.w, t.d) + 100, r = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([a, b]) => ({ ...t, x: t.x + a * w, y: t.y + b * w })).find((q) => P.inside(q.x, q.y) && !M.walls.some((v) => overlap(corners(q), quad(v)) > 5) && !M.things.some((u) => !flat(u) && u.id !== t.id && !u.mount && overlap(corners(q), corners(u)) > 5)); edit(() => { const id = `t${++S.n}`; S.nt.push({ id, src: t.src, ...(t.kit ? { size: [t.w, t.d, t.z[1] - t.z[0]] } : {}), ...(r ? { x: r.x, y: r.y, r: t.r } : slot(t.src, null, [t.w, t.d])) }); sel = { type: 'thing', id }; }); if (!r) { glide(showTray); hint('となりに空きがないので、置き場に出しました', 3000); } }
function tools() {  // what can be done with what is chosen
  const el = $('tools'), s = picked(), key = JSON.stringify([sel, s && [s.isNew, s.flip, s.out]]);
  $('undo').disabled = !past.length; $('redo').disabled = !next.length;
  if (el.dataset.key === key) { for (const i of el.querySelectorAll('input')) if (document.activeElement !== i) i.value = i.now(); return; }  // only while it is the same one: a wall's keys cannot read a door
  el.dataset.key = key;
  if (!s) { sel = null; goes(el, DOWN); return; }
  el.replaceChildren(); come(el, DOWN);
  const b = (i, t, fn, cls = '', title = '') => { const x = html('button', { type: 'button', className: `k ${cls}`, title }, el); x.append(icon(i), t); x.addEventListener('click', fn); };
  const num = (t, unit, now, set) => { const l = html('label', { className: 'k num' }, el), i = html('input', { type: 'number', inputMode: 'decimal', now }, l), c = html('span', { textContent: t }, l); c.append(html('small', { textContent: unit })); i.value = now(); i.addEventListener('change', () => { const v = parseFloat(i.value); if (Number.isFinite(v)) set(v); i.value = now(); }); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') i.blur(); }); i.addEventListener('focus', () => i.select()); };
  const who = (t, more) => { const w = html('div', { className: 'who' }, el); html('b', { textContent: t }, w); if (more) html('small', { textContent: more }, w); };
  const cm = (v) => Math.round(v / 10), it = () => picked() || s;
  if (sel.type === 'thing') {
    who(s.label.replace(/(\D)\d$/, '$1'), s.kit ? '基本モデル' : `${cm(s.w)}×${cm(s.d)}cm`);
    if (s.kit) [['幅', 0], ['奥行', 1], ['高さ', 2]].forEach(([t, k]) => num(t, 'cm', () => cm([it().w, it().d, it().z[1] - it().z[0]][k]), (v) => edit(() => { const p = picked(), z = [p.w, p.d, p.z[1] - p.z[0]]; z[k] = clamp(v * 10, k === 2 ? 10 : 20, k === 2 ? H : 6000); P.setSize(S, p, z); })));
    if (!s.mount) { num('角度', '°', () => Math.round(deg(it().r)), (v) => edit(() => P.setThing(S, s.id, { ...picked(), r: deg(v) }))); b('turn', '90°', () => edit(() => P.setThing(S, s.id, { ...picked(), r: deg(picked().r + 90) })), '', '90°まわす（R）'); }
    b('copy', '複製', () => copyThing(picked()), '', '複製（Ctrl+D）'); b('del', 'なくす', () => removeThing(s), 'red', 'なくす（Delete）');
  }
  if (sel.type === 'wall') {
    who(P.wallName(s)); num('長さ', 'cm', () => cm(span(it())), (v) => setLength(picked(), clamp(v * 10, 200, 14000))); b('reach', '壁まで延長', () => reach(picked()), '', '両端をとなりの壁まで伸ばす'); b('turn', '90°', () => edit(() => put(M, P.turnWall(M, picked(), deg(angle(picked()) + 90)))), '', '90°まわす（R）');
    b('door', 'ドア・窓', () => open('doors'), '', 'この壁にドアや窓を付ける');
    b('del', 'なくす', () => removeWall(s), 'red', 'なくす（Delete）');
  }
  if (sel.type === 'door') {
    who(DOORS[s.kind]?.[0] || 'ドア', !s.isNew && `幅${cm(s.s[1] - s.s[0])}cm`);
    if (s.isNew) num('幅', 'cm', () => cm(it().s[1] - it().s[0]), (v) => edit(() => { const n = S.nd.find((d) => d.id === s.id), [lo, hi] = P.roomBeside(M, picked()), l = clamp(v * 10, 500, hi - lo - 50), m = clamp((n.s[0] + n.s[1]) / 2, lo + 25 + l / 2, hi - 25 - l / 2); n.s = [m - l / 2, m + l / 2]; }));
    if (s.isNew && /^door/.test(s.kind)) b('flip', '向き', () => edit(() => { const n = S.nd.find((d) => d.id === s.id); n.flip = (n.flip + 1) % 4; }), '', '開く向きを変える');
    b('del', 'なくす', () => removeDoor(s), 'red', 'ドアをなくす（Delete）'); if (!M.wall.get(s.wall).lock) b('del', '壁ごと', () => removeWall(M.wall.get(picked().wall)), 'red', 'この壁ごとなくす');
  }
  if (sel.type === 'step') { who(s.name.replace(/\(.*/, ''), `床より${s.h / 10}cm高い`); b('flat', '平らに', () => edit(() => { S.flat.push(s.id); sel = null; }), '', '段差をなくす'); }
}
const list = (ul, items) => { ul.replaceChildren(); for (const t of items) html('li', { textContent: t }, ul); };
const once = (l) => [...l.reduce((m, t) => m.set(t, (m.get(t) || 0) + 1), new Map())].map(([t, n]) => (n > 1 ? t.replace('：', `（${n}点）：`) : t));
const waits = (c) => (c.pending.length ? [`置き場に${c.pending.length}点あります（まだ配置していません）`] : []);
const sides = () => { for (const [id, c] of [['cmp-was', null], ['cmp-now', S]]) store.drawing(FLOOR, c).then((s) => $(id).querySelector('.pic').replaceChildren(s)); $('cmp-was').classList.toggle('on', peek); $('cmp-now').classList.toggle('on', !peek); };
function setPeek(v) { if (peek === v) return; soft(() => { peek = v; sel = null; refresh(); }); $('cmp-was').classList.toggle('on', peek); $('cmp-now').classList.toggle('on', !peek); }
$('cmp-was').onclick = () => setPeek(true); $('cmp-now').onclick = () => setPeek(false);
function panel() {
  const c = P.changes(S, M), w = [...lost(), ...once(MESS.map((m) => m.text)), ...waits(c)], wet = P.wet(S, M), n = c.list.length, open_ = dirty();
  list($('changes'), c.list); list($('warns'), w); list($('wets'), wet); $('sec-warn').hidden = !w.length; $('sec-wet').hidden = !wet.length;
  $('reset').hidden = !open_; $('reset').textContent = cur ? '保存した状態に戻す' : 'すべて元に戻す'; $('save').disabled = !open_; $('save').title = own() ? `${cur.label}に上書き保存（Ctrl+S）` : '新しい案として保存（Ctrl+S）'; $('save-as').hidden = !cur?.mine;
  $('plan-name').textContent = `${D.title} ${target()}`; $('plan-sub').textContent = from();
  $('cmp-was').querySelector('b').textContent = baseName(FLOOR); $('cmp-now').querySelector('b').textContent = target(); $('cmp-n').textContent = n ? `ちがい ${n}` : 'おなじ'; if (opened === 'changes') sides();
  const was_ = $('b-changes').querySelector('.n')?.textContent; $('b-changes').querySelector('.n')?.remove(); const bad = w.length - waits(c).length; if (n || bad) { const m = html('i', { className: `n${bad ? ' red' : ''}`, textContent: n || '!', title: bad ? `注意 ${bad}` : '' }, $('b-changes')); if (m.textContent !== was_) appear(m, 260, { transform: 'scale(.6)' }); }
}
const undo = () => { if (past.length) { next.push(clone(S)); S = past.pop(); sel = null; dims = []; refresh(); keep(); } }, redo = () => { if (next.length) { past.push(clone(S)); S = next.pop(); sel = null; refresh(); keep(); } };
$('undo').onclick = () => soft(undo); $('redo').onclick = () => soft(redo); $('b-wall').onclick = () => setTool(tool === 'wall' ? null : 'wall');
$('reset').onclick = () => soft(() => edit(() => { S = { ...saved(), n: S.n }; sel = null; }));
$('dock').addEventListener('click', (e) => { if (e.target.closest('[data-m],#low,#b-changes,.side')) return; if (place) setTool(null); if (peek) setPeek(false); }, true);  // whatever else is pressed is done on one's own layout
for (const b of document.querySelectorAll('[data-m]')) b.onclick = () => glide(() => look(b.dataset.m));
for (const n of ['pointerdown', 'wheel']) cv.addEventListener(n, () => { if (way && Math.abs(way.from.fov - way.to.fov) < .01) { way = null; need(); } else arrive(); }, { capture: true, passive: true });  // a hand on the picture stops it where it is; not between 3D and Top, where it is there at once
$('back').addEventListener('click', (e) => { if (plainClick(e)) { e.preventDefault(); leave($('back').href); } });
{  // how high what is open over the keys stands: the panel lies over what is chosen, the words over both
  const high = () => { const on = (e) => (e && isUp(e) ? e.offsetHeight - 16 : 0), t = on($('tools')); $('dock').style.setProperty('--tools', `${t}px`); $('dock').style.setProperty('--up', `${t + on([...$('panel').children].find(isUp))}px`); }, seen = new ResizeObserver(high);
  for (const e of [$('tools'), ...$('panel').children]) seen.observe(e);
  new MutationObserver(high).observe($('dock'), { attributes: true, attributeFilter: ['hidden', 'inert'], subtree: true });
}
$('low').onclick = () => { down3 = !down3; $('low').classList.toggle('on', down3); need(); };
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty()) doSave(); return; }
  if (e.target.closest('input')) return;
  if (place && e.key !== 'Escape') setTool(null); if (peek && e.key !== 'Escape') setPeek(false);
  const k = e.key.toLowerCase(), s = picked();
  if (e.ctrlKey || e.metaKey) { if (k === 'z') { e.preventDefault(); soft(e.shiftKey ? redo : undo); } if (k === 'y') { e.preventDefault(); soft(redo); } if (k === 'd' && sel?.type === 'thing') { e.preventDefault(); copyThing(s); } return; }
  if ((k === 'delete' || k === 'backspace') && s) ({ thing: removeThing, wall: removeWall, door: removeDoor })[sel.type]?.(s);
  if (k === 'escape') { if (draft) { draft = null; lines = []; need(); } else if (tool || place) setTool(null); else if (opened) open(null); else choose(null); }
  if (k === 'r' && s && sel.type === 'thing' && !s.mount) edit(() => P.setThing(S, s.id, { ...s, r: deg(s.r + (e.shiftKey ? 15 : 90)) }));
  if (k === 'r' && s && sel.type === 'wall') edit(() => put(M, P.turnWall(M, s, deg(angle(s) + (e.shiftKey ? 15 : 90)))));
  const go = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
  if (go && s && sel.type !== 'step') { e.preventDefault(); const by = go.map((v) => v * (e.shiftKey ? 100 : 10)); edit(() => { if (sel.type === 'thing') P.setThing(S, s.id, { ...s, x: s.x + by[0], y: s.y + by[1] }); if (sel.type === 'wall') put(M, P.moveWall(M, s.id, by, 0, true)); if (sel.type === 'door') { const u = along(M.wall.get(s.wall)), d = by[0] * u[0] + by[1] * u[1], [lo, hi] = P.roomBeside(M, s); if (s.s[0] + d >= lo + 20 && s.s[1] + d <= hi - 20) P.setDoor(S, s.id, { wall: s.wall, s: s.s.map((v) => v + d) }); } }); }
});

// ---- 設備: what one can put down. The plain white pieces every project has (edit-kit.json), and what this one uses
const GROUPS = KIT.groups, SORT = [/ベッド|布団|ナイト/, /ソファ|テーブル|ダイニング|椅子|スツール|ラグ/, /棚|ラック/, /テレビ|照明|冷蔵庫/], groupOf = (t) => t.group ?? (t.kind === 'wet' || /鏡|タオル|背面/.test(t.label) ? 4 : SORT.findIndex((x) => x.test(t.label)) < 0 ? 6 : SORT.findIndex((x) => x.test(t.label)));
const kinds = (() => { const seen = new Map(); for (const t of D.things) { const l = [t.r[2] - t.r[0], t.r[3] - t.r[1]].sort((a, b) => a - b), k = `${t.label.replace(/\d+$/, '')}|${Math.round(l[0] / 200)}|${Math.round(l[1] / 300)}`; if (!seen.has(k)) seen.set(k, []); seen.get(k).push(t); } return [...seen.values()]; })();
const SOURCES = [['基本', KIT.items.map((k) => [T0.get(`kit:${k.id}`)])], ['この物件', kinds]], shots = new Map();
let source = 0, group = 0;
let roll = 0;  // the cards that were filled last: what was still to be taken for others is let be
async function shoot(ts, done) {  // each piece alone, from the front above; one a picture of the page, or it stands still for them all
  const mine = ++roll; if (!ts.length) return;
  const s = new T.Scene(), c = new T.PerspectiveCamera(24, 92 / 74, .1, 100), target = new T.WebGLRenderTarget(184, 148, { samples: 4, colorSpace: T.SRGBColorSpace }), px = new Uint8Array(184 * 148 * 4);
  s.environment = scene.environment; const light = new T.DirectionalLight('#fff', 2.2); s.add(light, light.target);
  const cvs = Object.assign(document.createElement('canvas'), { width: 184, height: 148 }), g = cvs.getContext('2d');
  for (const t of ts) {
    await new Promise(requestAnimationFrame); if (mine !== roll) break;
    light.intensity = t.kit ? 1.5 : 2.2; s.environmentIntensity = t.kit ? .42 : 1;
    const o = t.kit ? piece(t) : pieces.get(t.id).g.clone(); if (!t.kit) cutTo(o, null);
    const b = new T.Box3().setFromObject(o), m = b.getCenter(new T.Vector3()), r = b.getSize(new T.Vector3()).length() / 2, f = ((t.front ?? 90) + 28) * RAD; s.add(o);
    c.position.copy(m).add(new T.Vector3(Math.cos(f), t.mount ? .25 : .62, Math.sin(f)).normalize().multiplyScalar(r / Math.sin(12 * RAD) * .92)); c.lookAt(m); light.position.copy(c.position).add(new T.Vector3(-3, 5, 0)); light.target.position.copy(m); light.target.updateMatrixWorld();
    renderer.setRenderTarget(target); renderer.setClearColor(0, 0); renderer.clear(); renderer.render(s, c); renderer.readRenderTargetPixels(target, 0, 0, 184, 148, px); s.remove(o); if (t.kit) o.children[0].geometry.dispose();
    const im = g.createImageData(184, 148); for (let y = 0; y < 148; y++) im.data.set(px.subarray((147 - y) * 736, (148 - y) * 736), y * 736);
    g.putImageData(im, 0, 0); shots.set(t.id, cvs.toDataURL()); renderer.setRenderTarget(null); done(t);
  }
  target.dispose();
}
const bring = (ts, p) => { const away = ts.find((x) => S.things[x.id] === 0); if (away) { P.setThing(S, away.id, p); return away.id; } const id = `t${++S.n}`, k = ts[0].kit; S.nt.push({ id, src: ts[0].id, ...(k ? { size: [k.w, k.d, k.h] } : {}), ...p }); return id; };
let tapped = -1e4;  // when a finger last put a piece down. Kept for all cards: they are made anew by it, and the browser's own click then falls on the new one
function fillPieces() {
  const el = $('pieces'), has = (i) => SOURCES[source][1].filter(([t]) => groupOf(t) === i); if (!has(group).length) group = GROUPS.findIndex((_, i) => has(i).length);
  const keys = (to, names, now, set) => { const has_ = names.join('|'); if (to.dataset.has !== has_) { to.dataset.has = has_; to.replaceChildren(); names.forEach((t, i) => { if (t) { const b = html('button', { type: 'button', textContent: t }, to); b.dataset.n = i; b.onclick = () => { set(i); fillPieces(); el.scrollLeft = 0; appear(el, 200); }; } }); } for (const b of to.children) b.className = +b.dataset.n === now ? 'on' : ''; };
  keys($('sources'), SOURCES.map(([t]) => t), source, (i) => { source = i; }); keys($('groups'), GROUPS.map((t, i) => has(i).length && t), group, (i) => { group = i; });
  const pics = new Map(); shoot(has(group).map(([t]) => t).filter((t) => !shots.has(t.id)), (t) => { const i = pics.get(t.id); i.src = shots.get(t.id); i.style.visibility = ''; appear(i, 160); }); el.replaceChildren();
  for (const ts of has(group)) {
    const t = ts[0], away = ts.filter((x) => S.things[x.id] === 0).length, b = html('button', { type: 'button', title: 'クリックで置き場へ、ドラッグで好きな場所へ' }, el), l = [t.r[2] - t.r[0], t.r[3] - t.r[1]];
    const pic = html('img', { alt: '', draggable: false }, b); pics.set(t.id, pic); if (shots.has(t.id)) pic.src = shots.get(t.id); else pic.style.visibility = 'hidden'; html('span', { textContent: t.kit ? t.label : t.label.replace(/\d+$/, '') }, b); html('small', { textContent: away ? `外した${away}点を戻す` : `${Math.round(l[0] / 10)}×${Math.round(l[1] / 10)}cm` }, b);
    let from = null, tap = null;
    const add = () => { edit(() => { sel = { type: 'thing', id: bring(ts, slot(t.id)) }; }); fillPieces(); glide(showTray); hint('置き場に出しました。部屋へドラッグしてください', 3500); };
    b.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') tap = [e.clientX, e.clientY]; else if (!e.button) { from = [e.clientX, e.clientY]; b.setPointerCapture(e.pointerId); } });  // held, or one quick pull is out of the card before it is noticed
    b.addEventListener('pointercancel', () => { tap = from = null; });
    b.addEventListener('pointerup', (e) => { if (tap && Math.hypot(e.clientX - tap[0], e.clientY - tap[1]) < 10) { tapped = performance.now(); add(); } tap = from = null; });  // a finger lifted: the browser's own click may stay out after a swipe
    b.addEventListener('pointermove', (e) => {  // pulled out of the list: it comes along under the pointer
      if (!from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 10) return;
      from = null; b.releasePointerCapture?.(e.pointerId); const before = clone(S), p = onPlane(e), id = bring(ts, { x: p[0], y: p[1], r: 0 }); sel = { type: 'thing', id }; build();
      controls.enabled = false; cv.setPointerCapture(e.pointerId); begin({ type: 'thing', id, z: 0 }, e, { fresh: true }); drag.before = clone(S); drag.start = before; drag.go = true; b.dataset.pulled = 1;
    });
    b.addEventListener('click', () => { if (b.dataset.pulled) { delete b.dataset.pulled; return; } if (performance.now() - tapped > 700) add(); });
  }
}
for (const id of ['pieces', 'plans', 'groups', 'kinds']) $(id).addEventListener('wheel', (e) => { if (!e.deltaX && $(id).scrollWidth > $(id).clientWidth) { $(id).scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

// ---- プラン: the building's own layouts and the saved ones, each to look at and go on from
async function go(floor, p) {  // what was changed and not saved stays where it was, for when one comes back
  if (floor !== FLOOR) { leave(url(p, floor)); return; }
  open_ = await alive(); cur = p; arrived = ''; history.replaceState(null, '', url(p)); soft(() => { load(); sel = null; if (opened) open(null); refresh(); }); if (arrived) hint(arrived, 6000);
}
async function renew() {  // the list as it is now: others save too. What is shown stays until it is there
  const was = JSON.stringify(plans), said_ = trouble, n = lefts().length; $('plans-state').textContent = store.shared ? '最新の案を確認中…' : '';
  open_ = await alive(); try { plans = await store.list(STOREY); trouble = ''; } catch (e) { trouble = '保存した案の一覧を読み込めませんでした'; }
  $('plans-state').textContent = trouble; const now = cur && plans.find((p) => p.id === cur.id);
  if (!busy && !trouble && !now && own() && store.shared && !cur.here) {  // taken away from another window: what is here can only become a new one
    const { label } = cur; localStorage.removeItem(KEY()); cur = null; other = ''; try { putAway(); } catch { /* it stays where it is */ } basis = 0; making = null; history.replaceState(null, '', url(null)); keep(); refresh(); hint(`${label}は削除されています。保存すると新しい案になります`, 6000);
  }
  if (!busy && now && now.rev > cur.rev) { if (dirty()) { cur = { ...now }; other = 'old'; hint(`${now.label}は別の画面で保存し直されました。保存すると新しい案になります`, 6000); } else { cur = now; load(); } refresh(); }
  if (opened === 'plans' && (was !== JSON.stringify(plans) || said_ !== trouble || n !== lefts().length)) fillPlans();
}
async function anew(floor, how, k) {  // a new one: from a layout as it is, from nothing, or one that was left
  if (floor !== FLOOR) { sessionStorage.setItem(BEGIN, JSON.stringify({ floor, how, k })); leave(url(null, floor)); return; }
  soft(() => { beginAs(how, k); sel = null; if (opened) open(null); refresh(); });
}
function fillPlans() {  // where one goes on: what 保存 writes over, or has not written yet. And what a new one can begin as: nothing, the building's own, what others saved
  const all = $('plans'); let el = all; all.replaceChildren();
  const group = (t, cls = '') => { const g = html('section', { className: `group ${cls}` }, all); html('h3', { textContent: t }, g); el = html('div', { className: 'cards' }, g); };
  const card = (floor, changes, title, small, on, press, gone) => {
    const c = html('div', { className: `card${on ? ' on' : ''}` }, el), b = html('button', { type: 'button' }, c); html('b', { textContent: title }, b); for (const t of small) if (t) html('small', { textContent: t }, b);
    store.drawing(floor, changes).then((s) => b.prepend(s)); b.onclick = () => (on ? open(null) : press(c));
    if (!gone) return;
    const x = html('button', { type: 'button', className: 'del', textContent: '削除' }, c);
    x.onclick = async () => { if (!x.classList.contains('sure')) { x.classList.add('sure'); x.textContent = '削除する'; setTimeout(() => { if (x.disabled) return; x.classList.remove('sure'); x.textContent = '削除'; }, 3000); return; } x.disabled = true; x.textContent = '削除中…'; try { await gone(); } catch (e) { hint(e.message, 4000); fillPlans(); } };
  };
  const mine = plans.filter((p) => p.mine), left = lefts(), going = dirty() && !own(), day = (p) => `${store.day(p.t)}${p.here ? '・この端末' : ''}`, begunOn = (p) => Object.keys(localStorage).some((k) => k.startsWith(`${DRAFT}${p.id}|`));
  if (mine.length || going || left.length) {
    group('つづける');
    if (going) card(FLOOR, S, '新しい案', [from(), '未保存'], true);
    for (const l of left) card(l.floor, l.S, '新しい案', [l.from, '未保存'], false, () => anew(l.floor, 'left', l.k), () => { localStorage.removeItem(l.k); fillPlans(); });
    for (const p of mine) card(p.floor, p.changes, p.label, [p.name || `${baseName(p.floor)}から`, begunOn(p) ? '未保存の変更あり' : day(p)], cur?.id === p.id && own(), () => go(p.floor, p), async () => {
      await store.remove(p); localStorage.removeItem(`${DRAFT}${p.id}|${WIN}`); plans = plans.filter((q) => q.id !== p.id); if (cur?.id === p.id) anew(FLOOR, 'as it is'); else if (opened === 'plans') fillPlans(); hint(`${p.label}を削除しました`, 2500);
    });
  }
  group('新しく作る', 'new');
  const off_ = (fn) => (c) => { lift(c); if (still()) fn(); else setTimeout(fn, 180); };
  card(FLOOR, BARE(), 'ゼロから', [], false, off_(() => anew(BASES[0].floor, 'bare')));
  for (const b of BASES) card(b.floor, null, `${b.layout}から`, [], false, off_(() => anew(b.floor, 'as it is')));
  for (const p of plans.filter((q) => !q.mine)) card(p.floor, p.changes, `${p.label}から`, [p.name, day(p)], cur?.id === p.id && !going, off_(() => go(p.floor, p)));
}
function lift(c) {  // a copy of the card comes off it and goes to the key that names what one works on; the card stays where it is
  if (still()) return;
  const a = c.getBoundingClientRect(), b = $('b-plans').getBoundingClientRect(), f = c.cloneNode(true); f.classList.add('fly'); Object.assign(f.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px` }); document.body.append(f);
  f.animate([{ transform: 'none', opacity: 1 }, { transform: 'translate(8px,-26px) scale(1.05)', opacity: 1, offset: .36, easing: 'cubic-bezier(.5,0,.3,1)' }, { transform: `translate(${b.left + b.width / 2 - a.left - a.width / 2}px,${b.top + b.height / 2 - a.top - a.height / 2}px) scale(.3)`, opacity: .15 }], { duration: 620, easing: 'ease-out', fill: 'forwards' }).onfinish = () => { f.remove(); appear($('plan-name').parentNode, 320, { transform: 'scale(.92)' }); };
}

// ---- 保存: a new layout (C案, D案 ...) the first time and for whoever did not save it; after that the same one again
let busy = false;
async function doSave(asNew = false, more = {}) {
  if (busy) return false; busy = true; const over_ = own() && !asNew, key = KEY(), draft = making, sent = { ...clone(laid()), note: '' };  // one can go on changing it meanwhile: only what was sent counts as saved
  if (!over_) { making = { key: draft?.key && !asNew ? draft.key : store.newKey(), times: asNew ? 1 : (draft?.times || 0) + 1 }; keep(); }
  const mark = making?.key;
  $('save').classList.add('busy'); $('save').lastChild.textContent = '保存中…';
  try {
    const p = await store.save({ ...(over_ ? { id: cur.id, rev: basis, here: cur.here } : making), storey: STOREY, floor: FLOOR, name: over_ ? cur.name : '', note: over_ ? cur.note : '', changes: sent, ...more });
    plans = await store.last(STOREY);
    if (over_ ? cur?.id !== p.id || other : making?.key !== mark) {  // another layout was taken up meanwhile: what was kept of this one is saved now, or is a change of it
      for (const k of Object.keys(localStorage).filter((x) => x.startsWith(DRAFT))) try { const d = JSON.parse(localStorage.getItem(k)); if (over_ ? k !== key : d.making?.key !== mark) continue; localStorage.removeItem(k); if (bare(d.S) !== bare(sent)) localStorage.setItem(`${DRAFT}${p.id}|${WIN}`, JSON.stringify({ ...d, rev: p.rev, making: null })); } catch { /* not one of these */ }
      if (opened === 'plans') fillPlans(); hint(`${p.label}を保存しました`, 2500); return true;
    }
    localStorage.removeItem(key); cur = { ...p, changes: sent }; other = ''; basis = p.rev; making = null; keep(); history.replaceState(null, '', url(p)); refresh();
    if (over_) hint(`${p.label}を保存しました`, 2500);
    else { const row = $('save-row'); row.replaceChildren(); for (const [f, c, t] of [...BASES.map((b) => [b.floor, null, b.layout]), [FLOOR, sent, p.label]]) { const k = html('div', { className: `card${c ? ' on' : ''}` }, row); html('b', { textContent: t }, k); store.drawing(f, c).then((s) => k.prepend(s)); if (c) appear(k, 520, { transform: 'translateY(-26px) scale(1.12)' }); }
      $('save-title').textContent = `${p.label}として保存しました`; $('save-where').textContent = p.unsure ? 'このブラウザの空き容量が足りず、上書き用の鍵を残せませんでした。このページを閉じると、この案は上書きも削除もできなくなります。' : p.here ? 'このブラウザに保存しました。ほかの人に見せるときは「リンクをコピー」を使ってください。' : 'リンクを開いた人はだれでも見られます。上書きと削除ができるのは、保存したこのブラウザだけです。'; $('save-name').value = p.name; $('save-note').value = p.note; if (opened !== 'save') open('save'); }
    return true;
  } catch (e) { hint(e.message, 6000); if (store.shared) setTimeout(renew); return false; } finally { busy = false; $('save').classList.remove('busy'); $('save').lastChild.textContent = '保存'; }
}
$('save').onclick = () => { choose(null); doSave(); };
$('save-as').onclick = () => doSave(true);
$('save-done').onclick = async () => { const name = $('save-name').value.trim(), note = $('save-note').value.trim(); if (name === cur.name && note === cur.note) return open(null); open(null); if (!await doSave(false, { name, note }) && !opened) open('save'); };  // it is kept while one goes on; not kept, what was typed is still there
for (const id of ['save-name', 'save-note']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) $('save-done').click(); });
const link = () => (cur && !cur.here ? new URL(url(cur), location.href).href : `${new URL(url(null), location.href).href}#p=${pack(S)}`);  // one kept in this browser only is carried by the link itself
const said = (b, t) => { const was = b.dataset.t || (b.dataset.t = b.textContent); b.textContent = t; setTimeout(() => { b.textContent = was; }, 1600); };
$('do-link').onclick = async () => { try { await navigator.clipboard.writeText(link()); said($('do-link'), 'コピーしました'); } catch { said($('do-link'), 'コピーできませんでした'); } };
$('do-image').onclick = () => { const m = mode; look('top'); frame(); cv.toBlob((b) => { const a = html('a', { href: URL.createObjectURL(b), download: `${STOREY}_${target()}.png` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); look(m); }); };

// ==== off
document.title = `${D.title} レイアウトを試す`;
{ const s = S; S = P.EMPTY(); M = P.model(S); BASE = new Set(P.clashes(M).map((c) => c.key)); S = s; }
mode = wide() ? '3d' : 'top';
refresh(); size();
{  // what a wall looks like when it is chosen, or can take a door, and a window's glass: drawn once while the page is still covered, for the first time costs a pause
  const g = new T.Group(), at_ = boxes([[0, 0, 1, 1, 0, 1]]); for (const [a, b] of [[MAT.sel, MAT.selCap], [MAT.can, MAT.selCap], [MAT.added, MAT.cap]]) g.add(mesh(at_, [cutWall(a, 0), cutWall(b, 0)])); g.add(mesh(at_, [MAT.glass, MAT.oak]));
  for (const m of g.children) m.frustumCulled = false; scene.add(g); await renderer.compileAsync(scene, camera); ready = true; renderer.render(scene, camera); scene.remove(g); at_.dispose(); need();  // all shaders at once, beside the page
}
{ const b = $('boot'); b.removeAttribute('id'); b.className = 'boot'; if (still()) b.remove(); else b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: 'ease-out', fill: 'forwards' }).onfinish = () => b.remove(); appear($('dock'), 450); }
if (!cur && !other && !start && !dirty()) { open('plans'); if (arrived) hint(arrived, 6000); } else hint(arrived || '設備や壁をつかんで動かせます', arrived ? 6000 : 4500);
if (store.shared) renew();
const report = () => { const c = P.changes(S, M); return { floor: FLOOR, changes: S, warnings: [...lost(), ...MESS.map((m) => m.text), ...waits(c)], check: P.wet(S, M), text: c.list }; };
window.editor = { scene, camera, controls, T, renderer, need, P, get S() { return S; }, get M() { return M; }, get rooms() { return ROOMS; }, get sel() { return sel; }, get drag() { return drag; }, get cur() { return cur; }, get place() { return place; }, get peek() { return peek; }, get heights() { return [...tall, all]; }, report, link, info: () => ({ ...renderer.info.render, geo: renderer.info.memory.geometries, tex: renderer.info.memory.textures, programs: renderer.info.programs.length }), at2, look, choose, TRAY };
