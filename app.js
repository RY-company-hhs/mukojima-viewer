// Web viewer for an archviz building: the building from outside (外観), its floors opened into a stack of sheets
// (間取り), each floor cut open, the floor's drawing laid over it, and the delivery cameras as 360° panoramas.
// Reads data/site.json (written by build.py) and the GLBs it lists; nothing project-specific lives here.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { makeWalk } from 'walk';
import { EASE, DOWN, FADED, still, isUp, come, goes, endMoves, appear, slideInk, leave, easeWheel, wheelPart, onDemand } from 'motion';

// Every material is two-sided (Blender renders both sides) and models have faces turned away from where they are seen.
// The lighting turns such a face round, the sun's shadow lookup does not: its offset along the normal (normalBias)
// would sink into the face and darken it in patches and stripes. The offset goes towards the light whichever way the
// face points (row z of the shadow matrix is the depth gradient, pointing away from the light)
const SHADOW_OFFSET = 'shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * directionalLightShadows[ i ].shadowNormalBias, 0 );';
if (!THREE.ShaderChunk.shadowmap_vertex.includes(SHADOW_OFFSET)) console.warn('three.js shadowmap_vertex changed: shadow offset not turned to the light');
THREE.ShaderChunk.shadowmap_vertex = THREE.ShaderChunk.shadowmap_vertex.replace(SHADOW_OFFSET,
  'shadowWorldPosition = worldPosition + vec4( shadowWorldNormal * directionalLightShadows[ i ].shadowNormalBias * sign( - dot( ' +
  'shadowWorldNormal, vec3( directionalShadowMatrix[ i ][ 0 ][ 2 ], directionalShadowMatrix[ i ][ 1 ][ 2 ], directionalShadowMatrix[ i ][ 2 ][ 2 ] ) ) ), 0 );');

const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';
const V = (a) => new THREE.Vector3(...a);
const V3 = THREE.Vector3;
const UP = new V3(0, 1, 0);
const EXTERIOR = 'exterior';
const STACK = 'stack';  // the floors opened into a stack of sheets
const FOV = 35;
const TOP_FOV = 6;  // Top is a plan: seen from far with a long lens, so the drawing at the cut and the floor below it meet
const PLAN_DIR = new V3(0.55, 1.05, 0.8).normalize();  // the plugin's oblique plan view (render_plan.py)
const EXT_DIR = new V3(-0.62, 0.45, -0.64).normalize();  // the whole building: from the drawing's upper left, above the street
const TOP_DIR = new V3(0, 1, 0.0001).normalize();  // plan-up at the top of the screen
const STACK_DIR = new V3(0.55, 0.6, 0.8).normalize();  // the stack: as the floor's oblique view, lower, to see the gaps
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer: coarse)').matches;
const stage = $('app');
const lerp = THREE.MathUtils.lerp;
const rad = THREE.MathUtils.degToRad;
const easeIO = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const easeOut = (k) => 1 - (1 - k) ** 4;
const easeIn = (k) => k * k * k;

function fail(msg) {
  $('boot').classList.add('failed');
  $('boot-text').textContent = msg;
}

let data;
try {
  data = JSON.parse(await (await early.data.whole).text());  // early, take: index.html
} catch (e) {
  fail(`読み込めませんでした：${e.message}。ページを再読み込みしてください。`);
  throw e;
}
// the map's tiles (kept with the site by build.py) are on their way while the model comes; drawn once it is in
const mapTiles = data.geo && data.map ? Promise.allSettled(data.map.tiles.map(([x, y]) =>
  fetch(`map/${data.map.z}_${x}_${y}.pbf?v=${data.map.v}`).then(async (r) => {
    if (!r.ok) throw new Error(`${r.status}`);
    const body = data.map.gzip ? r.body.pipeThrough(new DecompressionStream('gzip')) : r.body;
    return { x, y, layers: readTile(new Uint8Array(await new Response(body).arrayBuffer())) };
  }))) : null;
document.title = data.title;
// the day the site last changed (build.py)
const [upY, upM, upD] = data.updated.split('-').map(Number);
const UPDATED = `${upY}年${upM}月${upD}日`;
$('boot-date').textContent = `最終更新　${UPDATED}`;
// m above a floor: a floor seen from above is cut there, like the plugin's plan renders. A floor's own model comes cut
// and closed (build.py); the rest (the skin, the white models) is clipped just above that, so the two never meet
const PLAN_CUT = data.cut;
const CLIP_AT = PLAN_CUT + 0.01;
// a floor whose model came with its walls and doors whole (build.py "cutaway") is cut just under its ceiling instead
const cutOf = (f) => f.cutaway?.cut ?? PLAN_CUT;
$('boot-name').textContent = $('name').textContent = data.title;

// the screen's insets (a phone's notch and home bar) and what the dock takes of it (style.css :root)
const insets = { t: 0, b: 0, gap: 12, off: 0, dock: 164, one: 62, wide: 0 };
const wide = () => !!insets.wide;
function measure() {
  const p = getComputedStyle($('probe'));
  const root = getComputedStyle(document.documentElement);
  insets.t = parseFloat(p.paddingTop) || 0;
  insets.b = parseFloat(p.paddingBottom) || 0;
  for (const k of ['gap', 'off', 'dock', 'one', 'wide']) insets[k] = parseFloat(root.getPropertyValue(`--${k}`)) || 0;
}
measure();
const floors = new Map(data.floors.map((f) => [f.name, f]));
// Proposals (案): other layouts of a storey. One is a floor of its own in everything but the storey it stands on: its
// model, plan, drawing, rooms and cameras go by its name ("2F@A"), so it is opened, looked at and left like a floor.
// data.proposals: {id, floor, label} and what a floor has (elev, plan, rooms, drawing, ...).
// Every layout of a storey that has proposals comes with its plan (build.py)
for (const p of data.proposals || []) {
  const name = `${p.floor}@${p.id}`;
  floors.set(name, { ...p, name, storey: p.floor });
}
const AS_PLANNED = data.as_planned || '現計画';
const storeyOf = (mode) => floors.get(mode)?.storey ?? mode;
const editable = (storey) => (data.edit || []).some((n) => storeyOf(n) === storey);  // build.py: site.json "edit"
const layoutsOf = (storey) => [...floors.values()].filter((f) => storeyOf(f.name) === storey);  // as planned, then the proposals
const layoutName = (f) => (f.storey ? f.label : AS_PLANNED);
const hasProposals = !!data.proposals?.length;
let picked = null;  // the proposal looked at last: another storey opens in it too when it has one
const keepLayout = (name) => {  // on a floor, however one came to it
  if (layoutsOf(storeyOf(name)).length > 1) picked = floors.get(name).storey ? name.slice(storeyOf(name).length + 1) : null;
};
const layoutFor = (storey) => (floors.has(`${storey}@${picked}`) ? `${storey}@${picked}` : storey);
// the first download, one line on the waiting sheet (p: 0..1)
function loadDraw(p, got, total) {
  $('boot-bar').style.transform = `scaleX(${p})`;
  $('boot-text').textContent = `モデルを読み込んでいます　${Math.round(p * 100)}%（${(got / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB）`;
}

// ---- renderer, scene, light
const size = () => [Math.max(1, stage.clientWidth), Math.max(1, stage.clientHeight)];
let [W, H] = size();
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, alpha: true, stencil: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(W, H, false);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;  // the sun and the building stand still: show() asks for a new map when what is shown changes
renderer.setClearColor(0x000000, 0);
renderer.localClippingEnabled = true;
// asking the driver whether each shader came out right makes the page wait for it: only when checking
renderer.debug.checkShaderErrors = new URLSearchParams(location.search).has('debug');

const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(W, H);
labelRenderer.domElement.className = 'labels';
stage.insertBefore(labelRenderer.domElement, $('view').nextSibling);
const labelsEl = labelRenderer.domElement;
const labelScene = new THREE.Scene();  // the labels alone: their renderer walks its whole scene at every frame

const css = getComputedStyle(document.documentElement);
const scene = new THREE.Scene();
scene.matrixAutoUpdate = false;  // it stands still; updating itself, it would work out every matrix under it at every frame
const sunDir = V(data.sun).normalize();

// sky: not drawn, only its light, through PMREM, for every view
const sky = new Sky();
sky.scale.setScalar(5000);
const su = sky.material.uniforms;
su.turbidity.value = 3;
su.rayleigh.value = 1.2;
su.mieCoefficient.value = 0.004;
su.mieDirectionalG.value = 0.8;
su.sunPosition.value.copy(sunDir);
const pmrem = new THREE.PMREMGenerator(renderer);
const skyScene = new THREE.Scene();
skyScene.add(sky);
const skyLight = () => pmrem.fromScene(skyScene, 0, 1, 6000).texture;
const roomLight = () => pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

scene.environment = skyLight();
scene.environmentIntensity = 0.55;

const sun = new THREE.DirectionalLight(0xfff1df, 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(touch ? 2048 : 4096, touch ? 2048 : 4096);
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.025;
sun.shadow.radius = 3;
scene.add(sun, sun.target);

// the building stands on the table: the ground only catches its shadow, warm like the page
const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 96).rotateX(-Math.PI / 2),
  new THREE.ShadowMaterial({ color: 0x1b1f3a, opacity: 0.18 }));
ground.receiveShadow = true;
const grid = new THREE.GridHelper(60, 60, 0xd3d6e2, 0xdfe1ea);  // 1 m squares under a floor view
// drawn first and behind everything: only a backdrop
grid.renderOrder = -1;
grid.material.depthWrite = false;
scene.add(ground, grid);

const camera = new THREE.PerspectiveCamera(FOV, W / H, 0.05, 6000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.1;
controls.screenSpacePanning = true;
controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;  // as in CAD; the wheel zooms already

// post: ambient occlusion where it pays (not on phones, not over the cut plan: its caps would hide the floor)
// the depth and stencil stay in the multisampled buffer: no pass after the scene reads them, and copying them out at
// every pass costs more than the scene (resolving stencil is slow on Direct3D, three.js #27799)
const target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4, stencilBuffer: true,
  resolveDepthBuffer: false, resolveStencilBuffer: false });
const composer = new EffectComposer(renderer, target);
composer.setPixelRatio(Math.min(devicePixelRatio, 2));
composer.setSize(W, H);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, W, H);
gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.2, thickness: 1.5, scale: 1.1 });
// the materials are two-sided (Blender renders both sides): a face turned inward missing from the occlusion's depth
// and normals would let it see through to what is behind, as dark streaks
gtao.normalMaterial.side = THREE.DoubleSide;
// it only works the occlusion out; the output pass lays it over the picture. Laid on by itself it would take a second
// multisampled buffer and two more passes over the whole screen
gtao.output = GTAOPass.OUTPUT.Off;
gtao.needsSwap = false;
composer.addPass(gtao);
const AO = 0.85;  // how much of it
const outputPass = new OutputPass();
outputPass.needsSwap = false;  // it draws onto the screen. So no pass swaps, and of the composer's two buffers only readBuffer is ever made
// over what is already on the screen (the map): the picture comes premultiplied (its background cleared to nothing)
Object.assign(outputPass.material, { transparent: true, premultipliedAlpha: true });
// white balance in scene-linear light, before the tone mapping, as Blender's view settings do: in the output pass
// itself (a pass of its own would cost a whole picture more)
const wb = { uniforms: { gain: { value: new V3(1, 1, 1) } } };
{
  const read = 'gl_FragColor = texture2D( tDiffuse, vUv );';
  const m = outputPass.material;
  if (!m.fragmentShader.includes(read)) console.warn('three.js OutputShader changed: no white balance, no ambient occlusion');
  m.fragmentShader = m.fragmentShader.replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse, tShade; uniform vec3 gain; uniform float shade;')
    .replace(read, `${read} gl_FragColor.rgb *= gain;
      if (shade > 0.0) gl_FragColor.rgb *= mix(vec3(1.0), texture2D(tShade, vUv).rgb, shade);`);
  Object.assign(outputPass.uniforms, { gain: wb.uniforms.gain, tShade: { value: gtao.gtaoMap }, shade: { value: 0 } });
}
composer.addPass(outputPass);
function kelvin(t) {  // a black body's colour, linear RGB (Tanner Helland's fit)
  const k = t / 100;
  const r = k <= 66 ? 255 : 329.698727446 * (k - 60) ** -0.1332047592;
  const g = k <= 66 ? 99.4708025861 * Math.log(k) - 161.1195681661 : 288.1221695283 * (k - 60) ** -0.0755148492;
  const b = k >= 66 ? 255 : k <= 19 ? 0 : 138.5177312231 * Math.log(k - 10) - 305.0447927307;
  return [r, g, b].map((v) => (Math.min(255, Math.max(1, v)) / 255) ** 2.2);
}
function setWhiteBalance(t) {
  // Blender: the temperature is that of the light to neutralise (higher reads warmer); gains keep the luminance
  if (!t) { wb.uniforms.gain.value.set(1, 1, 1); return; }
  const d = kelvin(6500), s = kelvin(t);
  const g = d.map((v, i) => v / s[i]);
  const y = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
  wb.uniforms.gain.value.set(g[0] / y, g[1] / y, g[2] / y);
}

// A floor is shown alone: the exterior part (the skin, the white models) is clipped above the floor's cut and below
// its slab; the floor's own model comes cut from the export and is left as it is. The planes are shared by every
// material they apply to (their constants move, their number never does, so no shader is rebuilt); clipShadows so
// what is cut away casts no shadow into the floor either
const clipTop = new THREE.Plane(new V3(0, -1, 0), 1e5);
const clipBottom = new THREE.Plane(new V3(0, 1, 0), 1e5);
const CLIP = [clipTop, clipBottom];
gtao.normalMaterial.clippingPlanes = CLIP;  // what is cut away occludes nothing
// What lies under a floor and belongs to its view (the stair coming up to the top floor: export_part.py "below") is
// seen through the opening in that floor only, never hanging under the slab: below the floor, a point counts when the
// line from the camera to it passes the opening (floors[].well, in plan). One copy per material
function throughWell(mat, f, wells) {
  if (!wells.has(mat)) {
    const m = mat.clone();
    m.onBeforeCompile = (s) => {
      s.uniforms.well = { value: new THREE.Vector4(...f.well) };
      s.uniforms.wellAt = { value: f.elev };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWell;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWell = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWell;\nuniform vec4 well;\nuniform float wellAt;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          if (vWell.y < wellAt) {
            vec2 p = mix(cameraPosition.xz, vWell.xz, (cameraPosition.y - wellAt) / (cameraPosition.y - vWell.y));
            if (cameraPosition.y < wellAt || p.x < well.x || p.y < well.y || p.x > well.z || p.y > well.w) discard;
          }`);
    };
    m.customProgramCacheKey = () => 'well';
    wells.set(mat, m);
  }
  return wells.get(mat);
}
const skins = new Set();  // show(): where the skin and a floor's own model have a face in one plane, the floor's is seen
function clipMaterial(m) {
  for (const x of Array.isArray(m) ? m : [m]) {
    skins.add(x);
    x.polygonOffsetFactor = 0.5;
    x.polygonOffsetUnits = 4 + [...skins].indexOf(x) / 2;  // and where two of the skin's own lie in one plane, always the same
    x.clippingPlanes = CLIP;
    x.clipShadows = true;
    lowered(x, null);
  }
}

// The outer walls between the camera and the rooms are lowered (floors[].cutaway): each side of the building has a height
// (near.h: N, E, S, W on the plan's sheet), low while the camera stands on that side. The floor's own model carries on
// every face the sides its wall looks out on (cutaway.py: SIDES, + 16 goes with the wall altogether, + 32 closes the
// wall at the lowered height); the skin, which knows of no walls, looks them up in a small plan (near.plan: the sides of
// the nearest outer wall within SKIN, + 16 from LEDGE on: an eave, a pipe on its stays). What stands out that far is cut
// at the plan's height at most, as the skin was before
const WHOLE = 9;  // m: not lowered
const SKIN = 0.6, LEDGE = 0.2, PLAN_PX = 0.05;  // m
const near = { h: { value: new THREE.Vector4(WHOLE, WHOLE, WHOLE, WHOLE) }, k: { value: 1 }, on: { value: 0 }, elev: { value: 0 },
  low: { value: 0 }, plan: { value: null }, at: { value: new THREE.Vector4(0, 0, 1, 1) }, down: [false, false, false, false], moving: false };
const OUT = [[0, -1], [1, 0], [0, 1], [-1, 0]];  // the way each side looks (x, z)
const LOWERED = `uniform vec4 nearH; uniform float nearK, nearElev, nearLow;
  varying vec3 vNear;
  float topOf(int m) {
    float h = 9.0;
    if ((m & 1) != 0) h = min(h, nearH.x);
    if ((m & 2) != 0) h = min(h, nearH.y);
    if ((m & 4) != 0) h = min(h, nearH.z);
    if ((m & 8) != 0) h = min(h, nearH.w);
    return h;
  }`;
const LOWERED_OWN = `int side = int(vSide + 0.5);
  if (side > 0) {
    float h = topOf(side & 15);
    if ((side & 32) != 0 ? h > nearLow + 0.001 : (side & 16) != 0 ? h < 9.0 : vNear.y - nearElev > h * nearK) discard;
  }`;
const LOWERED_SKIN = `if (nearOn > 0.5) {
    vec2 p = (vNear.xz - nearAt.xy) / nearAt.zw;
    int side = p == clamp(p, 0.0, 1.0) ? int(texture2D(nearPlan, p).r * 255.0 + 0.5) : 16;
    float h = topOf(side & 15);
    if (vNear.y - nearElev > ((side & 16) != 0 ? min(h, ${CLIP_AT.toFixed(3)}) : h) * nearK) discard;
  }`;
const isLowered = new WeakSet();
function lowered(mat, f) {  // f: the floor whose own model it belongs to; null: the skin
  if (isLowered.has(mat)) return mat;
  isLowered.add(mat);
  const was = mat.onBeforeCompile, key = mat.customProgramCacheKey();
  const elev = f ? { value: f.elev } : near.elev, low = f ? { value: f.cutaway.low } : near.low;
  mat.onBeforeCompile = (s, r) => {
    was.call(mat, s, r);
    Object.assign(s.uniforms, { nearH: near.h, nearK: near.k, nearElev: elev, nearLow: low, nearOn: near.on, nearPlan: near.plan, nearAt: near.at });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vNear;${f ? '\nattribute float side;\nvarying float vSide;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 nearWorld = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          nearWorld = instanceMatrix * nearWorld;
        #endif
        vNear = (modelMatrix * nearWorld).xyz;${f ? '\nvSide = side;' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${LOWERED}\n${f ? 'varying float vSide;' : 'uniform float nearOn; uniform sampler2D nearPlan; uniform vec4 nearAt;'}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${f ? LOWERED_OWN : LOWERED_SKIN}`);
  };
  mat.customProgramCacheKey = () => `${key} lowered ${f ? 'own' : 'skin'}`;
  return mat;
}
const nearPlans = new Map();  // floor -> {map, at}
function nearPlan(f) {
  if (!nearPlans.has(f.name)) {
    const w = f.cutaway.walls, m = 2 * SKIN;
    const x0 = Math.min(...w.map((b) => b[1])) - m, z0 = Math.min(...w.map((b) => b[2])) - m;
    const nx = Math.ceil((Math.max(...w.map((b) => b[3])) + m - x0) / PLAN_PX), nz = Math.ceil((Math.max(...w.map((b) => b[4])) + m - z0) / PLAN_PX);
    const px = new Uint8Array(nx * nz), least = new Float32Array(nx * nz).fill(Infinity), reach = SKIN + 2 * PLAN_PX;
    const each = (fn) => {  // fn(sides, cell, m to the wall), for the cells close to each
      for (const [sides, a, b, c, e] of w) {
        for (let j = Math.max(0, Math.floor((b - reach - z0) / PLAN_PX)), z; (z = z0 + (j + 0.5) * PLAN_PX) < e + reach && j < nz; j++) {
          for (let i = Math.max(0, Math.floor((a - reach - x0) / PLAN_PX)), x; (x = x0 + (i + 0.5) * PLAN_PX) < c + reach && i < nx; i++) fn(sides, j * nx + i, Math.fround(Math.max(a - x, 0, x - c, b - z, z - e)));
        }
      }
    };
    each((_, n, d) => { least[n] = Math.min(least[n], d); });
    each((sides, n, d) => { if (least[n] <= SKIN && d <= least[n] + PLAN_PX) px[n] |= sides; });
    least.forEach((d, n) => { if (d > LEDGE) px[n] |= 16; });
    const map = new THREE.DataTexture(px, nx, nz, THREE.RedFormat);
    map.unpackAlignment = 1;
    map.needsUpdate = true;
    nearPlans.set(f.name, { map, at: [x0, z0, nx * PLAN_PX, nz * PLAN_PX] });
  }
  return nearPlans.get(f.name);
}
const ahead = new V3();
function lowerNear(dt) {  // the sides the camera stands on go down, the others up; -> whether one is on its way
  const f = floors.get(state.mode);
  if (!f?.cutaway || pano.view || way.to) return false;
  ahead.subVectors(camera.position, controls.target).normalize();
  const level = Math.hypot(ahead.x, ahead.z), { cut, low } = f.cutaway, step = reduceMotion ? WHOLE : dt * 7;
  let moving = false;
  OUT.forEach(([x, z], i) => {
    const facing = level < 0.12 ? -1 : (ahead.x * x + ahead.z * z) / level;  // from straight above none is in the way
    near.down[i] = facing > (near.down[i] ? 0.16 : 0.28);  // apart, or a side would go up and down at one angle
    const now = near.h.value.getComponent(i), from = Math.min(now, cut), to = near.down[i] ? low : cut;
    const h = Math.abs(to - from) <= step ? to : from + Math.sign(to - from) * step;
    const next = h >= cut ? WHOLE : h;
    if (next === now) return;
    near.h.value.setComponent(i, next);
    moving = true;
  });
  return moving;
}

// ---- the models. The page waits only for the exterior part: the building's skin and every floor as a white model.
// A floor's own model (furnished) is fetched when that floor is opened (or pointed at in the stack); until it is
// ready its plan lies there flat (rise; a floor without a plan or a model of its own is shown white). The model is only seen from outside and from above: a delivery camera shows its
// panorama, never the model from where it stands. A phone keeps one floor's own model, the floor last picked, and
// fetches one at a time: furnished floors held or decoded side by side take more memory than a phone's browser lets
// a page have, and it reloads the page
const ONE_FLOOR = touch;
const unpacker = () => new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
const loader = new GLTFLoader().setDRACOLoader(unpacker().preload());  // on its way with the first model, not after it
let unpacking = 0;
async function unpack(file) {  // its workers keep the most a model ever took of them, 150 to 300 MB: they go once nothing is left to unpack
  const bytes = await (await file.whole).arrayBuffer();
  unpacking++;
  if (!loader.dracoLoader) loader.setDRACOLoader(unpacker());
  try { return (await loader.parseAsync(bytes, '')).scene; } finally {
    if (!--unpacking) {
      loader.dracoLoader.dispose();
      loader.setDRACOLoader(null);
    }
  }
}
// a part of the group "landmark" (a far-off tower to tell the way by) is seen in the exterior only, out beyond the
// map: fetched after the first frame, left out of the building's box, casting no shadow
const LANDMARK = 'landmark';
const ROOMS = 'rooms';  // what is seen of the furnished floors from outside (few.py)
const models = data.models.map((m) => ({ ...m, base: m.modes.includes(EXTERIOR), root: null, rooms: null, ready: false, job: null, got: 0, failed: false }));
const own = (mode) => models.find((m) => !m.base && m.modes.includes(mode));  // a floor's own model
const ready = (mode) => !!own(mode)?.ready;
const fetchModel = async (m, onBytes) => {
  const file = m === models.find((x) => x.base) ? early.model : take(`${m.file}?v=${m.v}`);
  file.on = onBytes;
  onBytes(file.got);
  return unpack(file);
};

// section caps of what is clipped in the browser (the exterior part's solids marked cap: the white models' walls and
// columns): back faces count up and front faces down in the stencil, without the depth test, so the count is odd
// inside a solid; a sheet at the cut is drawn there. They are clipped at the top only: the solid below the cut counts
// whole. A floor's own model is cut in the export: its section faces come with the material "site section" and are
// painted the same colour
const stencilBack = new THREE.MeshBasicMaterial({
  side: THREE.BackSide, colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true,
  stencilFunc: THREE.AlwaysStencilFunc, stencilFail: THREE.IncrementWrapStencilOp,
  stencilZFail: THREE.IncrementWrapStencilOp, stencilZPass: THREE.IncrementWrapStencilOp,
});
stencilBack.clippingPlanes = [clipTop];
const stencilFront = stencilBack.clone();
stencilFront.side = THREE.FrontSide;
stencilFront.stencilFail = stencilFront.stencilZFail = stencilFront.stencilZPass = THREE.DecrementWrapStencilOp;
stencilFront.clippingPlanes = [clipTop];
const sectionFill = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const sectionsLowered = new Map();  // floor -> the same, on a floor whose outer walls are lowered
const stencils = [];

const groups = new Map();  // group -> [nodes]; a node's userData.base marks it as the exterior part's
const boxes = new Map();   // group -> Box3

// the walls round such an opening, down to the floor the stair starts from: the storey below is not shown, and one
// would look past the stair at the empty page
function wellWalls(root) {
  const under = [];
  root.traverse((o) => { if (o.userData.site_below) under.push(o); });
  if (!under.length) return null;
  const g = under[0].userData.site_group, f = floors.get(g), [x0, z0, x1, z1] = f.well;
  const box = new THREE.Box3();
  root.updateMatrixWorld(true);
  under.forEach((o) => box.expandByObject(o));
  const top = f.elev - data.slab, h = top - box.min.y;
  const walls = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, h, z1 - z0),
    new THREE.MeshStandardMaterial({ color: 0xb9bab4, roughness: 1, side: THREE.BackSide }));
  walls.position.set((x0 + x1) / 2, top - h / 2, (z0 + z1) / 2);
  Object.assign(walls.userData, { site_group: g, site_below: 1 });
  root.add(walls);
  return walls;
}

// A floor with its light worked out in Blender (bake_light.py): the opaque faces show colour (picture x corners) times
// light (a picture on the second UV map, sent in the emission slot) and take none of the page's; its metal mirrors a room
let roomTex = null;
function litMaterial(m, made) {
  if (m.name === 'site baked') {
    if (!made.has(m)) {
      for (const t of [m.map, m.emissiveMap]) if (t) t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      made.set(m, new THREE.MeshBasicMaterial({ name: m.name, map: m.map, vertexColors: true, lightMap: m.emissiveMap,
        lightMapIntensity: Math.PI * (m.userData.gain ?? 1) }));
      m.dispose();
    }
    return made.get(m);
  }
  if (!/^site (metal|mirror)/.test(m.name)) return null;
  m.envMap = roomTex ??= roomLight();
  m.envMapIntensity = m.name === 'site mirror' ? 0.9 : 0.75;
  m.envMapRotation.set(0, 0.6, 0);
  // and nothing of the page's sun: its light is in the bake already, and on a flat lid its highlight is a white sheet
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('reflectedLight.directSpecular + reflectedLight.indirectSpecular',
      'reflectedLight.indirectSpecular');
  };
  m.customProgramCacheKey = () => 'site metal';
  return m;
}

async function addModel(m, root) {
  const walls = wellWalls(root);
  root.visible = m.base;  // a floor's own model waits out of sight until it is ready (prepare)
  scene.add(root);
  root.updateMatrixWorld(true);
  const mine = new Map();  // this model's nodes per group
  const wells = new Map(), made = new Map(), clear = new Map();
  const raised = !m.base && m.modes.map((x) => floors.get(x)).find((f) => f?.cutaway);  // the floor, when its walls are whole
  root.traverse((o) => {
    const g = o.userData.site_group;
    if (o.isMesh && raised) {
      const a = o.geometry.getAttribute('_side');
      if (a) o.geometry.deleteAttribute('_side');
      o.geometry.setAttribute('side', a ?? new THREE.BufferAttribute(new Float32Array(o.geometry.attributes.position.count), 1));
    }
    if (g) {
      o.userData.base = m.base;
      for (const map of [groups, mine]) {
        if (!map.has(g)) map.set(g, []);
        map.get(g).push(o);
      }
    }
    const lit = o.isMesh && litMaterial(o.material, made);
    if (lit) {
      if (lit !== o.material) o.geometry.deleteAttribute('normal');  // nothing reads it
      let n = o;
      while (n && !n.userData.site_group) n = n.parent;
      o.material = n?.userData.site_below ? throughWell(lit, floors.get(n.userData.site_group), wells) : lit;
      o.castShadow = o.receiveShadow = true;
      return;
    }
    if (o.isMesh && o.material.name === 'site section') {
      o.material = sectionFill;
      o.castShadow = o.receiveShadow = true;
    } else if (o.isMesh) {
      const mat = o.material;
      if (mat.transmission > 0) {  // three.js' refraction greys glass out; clear glass reads better as thin and see-through
        if (!clear.has(mat)) {
          clear.set(mat, Object.assign(mat.clone(), { transmission: 0, transparent: true, opacity: 0.16, depthWrite: false, metalness: 0,
            roughness: Math.min(mat.roughness, 0.08) }));
        }
        o.material = clear.get(mat);
      }
      // a mirror has nothing but an even sky to reflect and reads as a white board: tinted, it reads as glass
      else if (!mat.map && mat.metalness > 0.98 && mat.roughness <= 0.02) mat.color.set(0x8fa9b8);
      // two-sided and see-through, three.js draws a mesh twice and looks its shader up again each time; so thin and clear,
      // once looks the same
      if (o.material.transparent) o.material.forceSinglePass = true;
      if (m.base) clipMaterial(o.material);  // a floor's own model comes cut
      let n = o;
      while (n && !n.userData.site_group) n = n.parent;
      if (n?.userData.site_below) o.material = throughWell(o.material, floors.get(n.userData.site_group), wells);
      o.castShadow = !(mat.transmission > 0 || mat.transparent || m.modes.includes(LANDMARK));
      o.receiveShadow = true;
    }
  });
  if (walls) walls.castShadow = false;
  // see-through things are drawn in the order of their distance, told by their middles: the windows' panes and screens,
  // each one mesh for the whole building, share theirs and keep the order the file has them in (few.py outermost_last)
  root.traverse((o) => {
    if (o.userData.site_group !== ROOMS) return;
    const round = new THREE.Box3().setFromObject(o).getBoundingSphere(new THREE.Sphere());
    o.traverse((x) => { if (x.isMesh && x.material.transparent) x.geometry.boundingSphere = round; });
  });
  if (raised) {
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry.getAttribute('side')) return;
      if (o.material === sectionFill) {
        if (!sectionsLowered.has(raised.name)) sectionsLowered.set(raised.name, sectionFill.clone());
        o.material = sectionsLowered.get(raised.name);
      }
      lowered(o.material, raised);
    });
  }
  for (const n of mine.get(EXTERIOR) || []) n.userData.box = new THREE.Box3().setFromObject(n);  // see show()
  for (const [g, nodes] of mine) {
    const b = boxes.get(g) || new THREE.Box3();
    for (const n of nodes) {
      if (!n.userData.site_below) b.expandByObject(n);
      // the furnished floors as they were before what nobody sees of them from outside was left out (export_part.py)
      for (const [f, [x0, y0, z0, x1, y1, z1]] of Object.entries(n.userData.site_boxes || {})) boxes.set(f, new THREE.Box3(V([x0, y0, z0]), V([x1, y1, z1])));
    }
    boxes.set(g, b);
  }

  if (m.base) {
    root.traverse((o) => {
      if (!o.userData.cap) return;
      o.traverse((c) => {
        if (!c.isMesh || c.userData.stencil) return;
        for (const mat of [stencilBack, stencilFront]) {
          const s = new THREE.Mesh(c.geometry, mat);
          s.userData.stencil = true;
          s.userData.group = o.userData.site_group;  // only the floor that is cut takes part
          s.renderOrder = 1;
          s.visible = false;
          c.add(s);
          stencils.push(s);
        }
      });
    });
  }
  // nothing in a model moves but the whole of it (setRise): its matrices are worked out once, not at every frame
  root.updateMatrixWorld(true);
  root.traverse((o) => { o.matrixAutoUpdate = false; });
  m.root = root;
  m.ready = m.base || m.modes.includes(LANDMARK);
  if (m.ready) root.visible = true;
}

// A floor's model is made ready while the page goes on moving, a few milliseconds of every frame: its shaders are
// built by the driver on the side (asked for at the first draw, they stop the page for seconds), its pictures go to
// the graphics card one after the other
const nextFrame = () => new Promise((ok) => (document.hidden ? setTimeout(ok) : requestAnimationFrame(ok)));  // a page opened in the background has no frames
async function prepare(root) {
  const one = new Map(), pictures = new Set();  // one mesh for each material: its shader is the same on the others
  root.traverse((o) => {
    for (const x of o.material ? [].concat(o.material) : []) {
      if (!one.has(x)) one.set(x, o);
      for (const v of Object.values(x)) if (v?.isTexture) pictures.add(v);
    }
  });
  const list = [...one.values()], few = new THREE.Group(), built = [];
  while (list.length) {
    few.children = list.splice(0, 10);  // only listed, not moved: they stay the model's
    const into = renderer.getRenderTarget();
    renderer.setRenderTarget(composer.readBuffer);  // where the scene is drawn: a shader is built for its target
    built.push(renderer.compileAsync(few, camera, scene));
    renderer.setRenderTarget(into);
    await nextFrame();
  }
  let t0 = performance.now();
  for (const t of pictures) {
    if (performance.now() - t0 > 5) {
      await nextFrame();
      t0 = performance.now();
    }
    renderer.initTexture(t);
  }
  await Promise.all(built);
  return pictures;
}

{
  const first = models.filter((m) => m.base);
  const total = first.reduce((s, m) => s + m.bytes, 0);
  const progress = () => {
    const sum = first.reduce((s, m) => s + m.got, 0);
    loadDraw(Math.min(1, sum / total), sum, total);
  };
  progress();
  try {
    const roots = await Promise.all(first.map((m) => fetchModel(m, (b) => { m.got = b; progress(); })));
    for (const [i, m] of first.entries()) await addModel(m, roots[i]);
    // three.js builds a shader for as many clipping planes as what it drew last had: something empty with this part's
    renderer.render(Object.assign(new THREE.Scene(), { children: [Object.assign(new THREE.Mesh(new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ clippingPlanes: CLIP })), { frustumCulled: false })] }), camera);
    await Promise.all(roots.map(prepare));
  } catch (e) {
    fail(`モデルを読み込めませんでした：${e.message}。通信状況を確かめて、ページを再読み込みしてください。`);
    throw e;
  }
}
const all = new THREE.Box3();
for (const b of boxes.values()) all.union(b);
const sectionColor = new THREE.Color(css.getPropertyValue('--section').trim());
const capSheet = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
  color: sectionColor.clone(), stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
  stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
}));
capSheet.renderOrder = 2;
capSheet.visible = false;
capSheet.onAfterRender = (r) => r.clearStencil();
scene.add(capSheet);

const groundY = all.min.y - 0.01;
const center = all.getCenter(new V3());
const extent = all.getSize(new V3());
sun.position.copy(center).addScaledVector(sunDir, extent.length() * 1.5);
sun.target.position.copy(center);
const sc = sun.shadow.camera;
const span = extent.length() * 0.62;
Object.assign(sc, { left: -span, right: span, top: span, bottom: -span, near: 0.5, far: extent.length() * 4 });
sc.updateProjectionMatrix();

// ---- the map under the whole building, drawn here from GSI's vector tiles (国土地理院最適化ベクトルタイル, the tiles
// round the building kept with the site, credited on the page): the land a light tint, the roads white at their
// width, water blue, the railways, the buildings' footprints and the road edges in ink; sharp however near. Laid by
// where the scene's origin lies
// (data.geo), turned to north, fading out round the building. It is drawn first, straight to the screen, so it keeps
// its own colours (no tone mapping); the scene goes over it, the building's shadow on it. The place names are labels
// over it (placeNames)
const MAP = {
  // m from the building where a layer starts fading and where it is gone: the buildings and road edges close round,
  // the land, roads and water further, so a river or a main road nearby still shows
  near: [200, 450], wide: [260, 620],
  credit: '国土地理院​最適化ベクトルタイル', link: 'https://github.com/gsi-cyberjapan/optimal_bvmap',
  // the road centre lines' width class -> m drawn
  roadWidth: { '3m未満': 2.5, '3m-5.5m未満': 4.2, '5.5m-13m未満': 8, '13m-19.5m未満': 16, '19.5m以上': 24 },
  rail: [2.4, 7],  // m drawn: a railway above ground, its stations
  // the place names (GSI's 注記 by vt_code), in the order they keep their place where two would overlap; the rest of
  // GSI's names (police boxes, post offices, ...) are left out
  names: [
    ['water', [321, 322, 341, 345, 820, 840]],  // rivers, lakes, the sea
    ['station', [422]],
    ['place', [511, 532, 681]],  // towers, monuments, landmark buildings
    ['place', [534, 870]],  // parks
    ['place', [413]],  // bridges, tunnels
    ['town', [800]],  // 町・丁目
    ['poi', [631, 661, 662, 885, 886, 887, 889]],  // universities, shrines, temples, schools, hospitals, post, museums
  ],
  nameFade: [420, 600],  // m from the building where the names start fading and where they are left out
};
const INK_HEX = css.getPropertyValue('--ink').trim();
const mapScene = new THREE.Scene();
const places = [];  // the place names' labels, the ones that keep their place first
let mapReady = false;
const mapFade = { value: 0 };  // comes in
function mapMaterial(color, alpha, [r0, r1], ref) {  // a flat colour, faded out from r0 to r1 round the building
  return new THREE.ShaderMaterial({
    uniforms: { col: { value: new THREE.Color(color) }, k: { value: alpha }, fade: mapFade,
      c: { value: new THREE.Vector2(center.x, center.z) }, r: { value: new THREE.Vector2(r0, r1) } },
    vertexShader: 'varying vec2 vW; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vW = p.xz;' +
      ' gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: `uniform vec3 col; uniform float k; uniform float fade; uniform vec2 c; uniform vec2 r; varying vec2 vW;
      void main() {
        gl_FragColor = vec4(col, k * fade * (1.0 - smoothstep(r.x, r.y, distance(vW, c))));
        #include <colorspace_fragment>
      }`,
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    // a layer's shapes lie over each other (a tile's run on past its edge, the roads' joints): the first one drawn
    // keeps the pixel, so the overlaps never show darker
    ...(ref && { stencilWrite: true, stencilRef: ref, stencilFunc: THREE.NotEqualStencilFunc,
      stencilZPass: THREE.ReplaceStencilOp }),
  });
}
async function loadMap() {
  const { lat, lon, m_lat, m_lon } = data.geo;
  const n = 2 ** data.map.z;
  const lonOf = (x) => (x / n) * 360 - 180;
  const latOf = (y) => THREE.MathUtils.radToDeg(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))));
  const east = new V3(-north.z, 0, north.x);
  const cE = center.dot(east), cN = center.dot(north);  // the building's middle, m east and north of the origin
  const got = await mapTiles;
  const missing = got.filter((r) => r.status === 'rejected').length;
  if (missing === got.length) throw new Error('no tile came');
  if (missing) console.warn(`map: ${missing} of ${got.length} tiles missing`);

  const buildings = [], water = [], roads = [], edges = [], streams = [], rails = [], platforms = [], names = [];
  const far = (pts, [, r]) => pts.every((p) => Math.hypot(p.x - cE, p.y - cN) > r + 30);
  for (const { value: t } of got.filter((g) => g.status === 'fulfilled')) {
    await nextFrame();  // one is turning the building already: a tile, a layer at a time
    for (const l of t.layers) {
      const at = ([px, py]) => new THREE.Vector2(
        (lonOf(t.x + px / l.extent) - lon) * m_lon, (latOf(t.y + py / l.extent) - lat) * m_lat);
      for (const f of l.features) {
        if (l.name === 'Anno') {
          const tier = MAP.names.findIndex(([, codes]) => codes.includes(f.props.vt_code));
          if (tier >= 0 && f.props.vt_text) {
            names.push({ text: f.props.vt_text, tier, pts: f.rings[0].map(at), down: f.props.vt_arrng === 2 });
          }
        } else if (l.name === 'RailCL') {  // above ground, the stations wider; every station's platforms for its name
          const station = f.props.vt_sngldbl === '駅部分';
          for (const line of f.rings) {
            const pts = line.map(at);
            if (station) platforms.push(...pts);
            if (f.props.vt_railstate !== '地下' && f.props.vt_rtcode !== '側線' && !far(pts, MAP.wide)) {
              rails.push({ pts, w: MAP.rail[station ? 1 : 0] });
            }
          }
        } else if (f.type === 3 && (l.name === 'BldA' || l.name === 'WA')) {
          // rings: an outer one (clockwise in the tile) and its holes after it
          let shape = null;
          for (const ring of f.rings) {
            const pts = ring.map(at);
            if (ringArea(ring) > 0) {
              shape = far(pts, l.name === 'BldA' ? MAP.near : MAP.wide) ? null : new THREE.Shape(pts);
              if (shape) (l.name === 'BldA' ? buildings : water).push(shape);
            } else if (shape) shape.holes.push(new THREE.Path(pts));
          }
        } else if (f.type === 2) {
          const into = { RdCL: roads, RdEdg: edges, WL: streams }[l.name];
          if (!into) continue;
          for (const line of f.rings) {
            const pts = line.map(at);
            if (!far(pts, into === edges ? MAP.near : MAP.wide)) into.push({ pts, w: MAP.roadWidth[f.props.vt_rnkwidth] });
          }
        }
      }
    }
  }
  // metres east and north of the scene's origin -> the scene, on the ground
  const toScene = new THREE.Matrix4().set(east.x, north.x, 0, 0, 0, 0, 1, groundY, east.z, north.z, 0, 0, 0, 0, 0, 1);
  const add = (geo, mat, order, Kind = THREE.Mesh) => {
    const o = new Kind(geo.applyMatrix4(toScene), mat);
    o.renderOrder = order;
    mapScene.add(o);
    return nextFrame();
  };
  const lines = (list) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(
    list.flatMap(({ pts }) => pts.slice(1).flatMap((p, i) => [pts[i].x, pts[i].y, 0, p.x, p.y, 0])), 3));
  await add(new THREE.CircleGeometry(MAP.wide[1], 96).translate(cE, cN, 0), mapMaterial(INK_HEX, 0.06, MAP.wide), 0);  // the land
  if (water.length) await add(new THREE.ShapeGeometry(water, 1), mapMaterial('#5b8fc4', 0.55, MAP.wide, 3), 1);
  if (streams.length) await add(lines(streams), mapMaterial('#5b8fc4', 0.75, MAP.wide), 1, THREE.LineSegments);
  if (roads.length) await add(ribbons(roads.filter((r) => r.w)), mapMaterial('#ffffff', 0.95, MAP.wide, 2), 2);
  if (rails.length) await add(ribbons(rails), mapMaterial(INK_HEX, 0.4, MAP.wide, 5), 3);
  if (buildings.length) await add(new THREE.ShapeGeometry(buildings, 1), mapMaterial(INK_HEX, 0.26, MAP.near, 1), 4);
  if (edges.length) await add(lines(edges), mapMaterial(INK_HEX, 0.22, MAP.near), 5, THREE.LineSegments);
  placeNames(names, platforms, new THREE.Vector2(cE, cN), toScene);
  mapReady = true;
  Object.assign($('credit-link'), { textContent: MAP.credit, href: MAP.link });
  show();
  animate(500, (k) => { mapFade.value = easeIO(k); });
}
const ringArea = (r) => r.reduce((s, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return s + x * v - u * y; }, 0);
function ribbons(list) {  // lines as bands of their width, round at the joints and ends
  const pos = [];
  const tri = (a, b, c) => pos.push(a.x, a.y, 0, b.x, b.y, 0, c.x, c.y, 0);
  const dot = (p, h) => {
    for (let i = 0; i < 12; i++) {
      const a0 = (i / 12) * 2 * Math.PI, a1 = ((i + 1) / 12) * 2 * Math.PI;
      tri(p, { x: p.x + h * Math.cos(a0), y: p.y + h * Math.sin(a0) }, { x: p.x + h * Math.cos(a1), y: p.y + h * Math.sin(a1) });
    }
  };
  for (const { pts, w } of list) {
    const h = w / 2;
    pts.forEach((p) => dot(p, h));
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const d = b.clone().sub(a);
      if (d.lengthSq() < 1e-6) continue;
      d.normalize().multiplyScalar(h);
      const s = { x: -d.y, y: d.x };
      const a1 = { x: a.x + s.x, y: a.y + s.y }, a2 = { x: a.x - s.x, y: a.y - s.y };
      const b1 = { x: b.x + s.x, y: b.y + s.y }, b2 = { x: b.x - s.x, y: b.y - s.y };
      tri(a1, a2, b2);
      tri(a1, b2, b1);
    }
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
}
// the names as labels on the ground (m east and north; c the building). A name is where GSI puts it, a line's (a river,
// a bridge) at its middle and along it; GSI starts a station's name well off along the line, so a station's name goes
// on its platforms: the station nearest where the name starts, the way it is written (down or across). A name once,
// where it is nearest the building
function placeNames(names, platforms, c, toScene) {
  const hubs = clusters(platforms, 120).map((g) => g.reduce((s, p) => s.add(p), new THREE.Vector2()).divideScalar(g.length));
  const best = new Map();
  for (const n of names) {
    let at = n.pts.reduce((s, p) => s.clone().add(p)).divideScalar(n.pts.length);
    if (MAP.names[n.tier][0] === 'station') {
      const s = n.pts[0], way = new THREE.Vector2(...(n.down ? [0, -1] : [1, 0]));
      const on = (h) => { const d = h.clone().sub(s), a = d.dot(way); return a > -100 && a < n.text.length * 80 && Math.abs(d.cross(way)) < 100; };
      at = hubs.filter(on).sort((a, b) => a.distanceTo(s) - b.distanceTo(s))[0];
      if (!at) continue;
    }
    const r = at.distanceTo(c);
    const o = 1 - THREE.MathUtils.smoothstep(r, ...MAP.nameFade);
    if (o < 0.3) continue;
    if (!(best.get(n.text)?.r < r)) best.set(n.text, { ...n, at, r, o });
  }
  for (const n of [...best.values()].sort((a, b) => a.tier - b.tier || a.r - b.r)) {
    const el = Object.assign(document.createElement('div'), { className: `place ${MAP.names[n.tier][0]}` });
    html('span', { textContent: n.text }, el);
    el.style.setProperty('--o', n.o.toFixed(2));
    const o = new CSS2DObject(el);
    o.position.set(n.at.x, n.at.y, 0).applyMatrix4(toScene);
    const d = n.pts.at(-1).clone().sub(n.pts[0]);
    if (d.lengthSq() > 1) o.userData.along = new V3(d.x, d.y, 0).transformDirection(toScene);
    o.visible = false;
    labelScene.add(o);
    places.push(o);
  }
}
function clusters(pts, gap) {  // the points in groups, each within gap of another in its group
  const groups = [];
  for (const p of pts) {
    const near = groups.filter((g) => g.some((q) => q.distanceTo(p) < gap));
    const g = near[0] || [];
    if (!near.length) groups.push(g);
    for (const o of near.slice(1)) { g.push(...o); groups.splice(groups.indexOf(o), 1); }
    g.push(p);
  }
  return groups;
}
// a Mapbox vector tile (protocol buffers): each layer's name, extent and features (type 2 lines, 3 polygons; the
// geometry as lists of points in the tile's own units; the attributes as props)
function readTile(buf) {
  let i = 0;
  const varint = () => { let v = 0, s = 0, c; do { c = buf[i++]; v += (c & 0x7f) * 2 ** s; s += 7; } while (c & 0x80); return v; };
  const fields = (end, on) => {
    while (i < end) {
      const key = varint(), f = Math.floor(key / 8), t = key & 7;
      if (t === 2) { const len = varint(), stop = i + len; on(f, t, stop); i = stop; }
      else if (t === 0) on(f, t, varint());
      else { on(f, t, i); i += t === 5 ? 4 : 8; }
    }
  };
  const text = (stop) => new TextDecoder().decode(buf.subarray(i, stop));
  const zz = (v) => (v % 2 ? -(v + 1) / 2 : v / 2);
  const layers = [];
  fields(buf.length, (f, t, stop) => {
    if (f !== 3) return;
    const l = { name: '', extent: 4096, features: [] };
    const keys = [], vals = [], tags = [];
    fields(stop, (lf, lt, v) => {
      if (lf === 1) l.name = text(v);
      else if (lf === 5) l.extent = v;
      else if (lf === 3) keys.push(text(v));
      else if (lf === 4) {  // a value: only strings and whole numbers are read
        let val = null;
        fields(v, (vf, vt, w) => { val = vf === 1 ? text(w) : vt === 0 ? w : val; });
        vals.push(val);
      } else if (lf === 2) {
        const feat = { type: 0, rings: [], props: {} };
        const tg = [];
        fields(v, (ff, ft, w) => {
          if (ff === 3) feat.type = w;
          else if (ff === 2) while (i < w) tg.push(varint());
          else if (ff === 4) {
            let x = 0, y = 0, cur = null;
            while (i < w) {
              const c = varint(), cmd = c & 7, cnt = c >> 3;
              if (cmd === 7) continue;  // close: a ring's last point is its first
              for (let k = 0; k < cnt; k++) {
                x += zz(varint());
                y += zz(varint());
                if (cmd === 1) { cur = []; feat.rings.push(cur); }
                cur.push([x, y]);
              }
            }
          }
        });
        tags.push([feat, tg]);
        l.features.push(feat);
      }
    });
    for (const [feat, tg] of tags) for (let k = 0; k < tg.length; k += 2) feat.props[keys[tg[k]]] = vals[tg[k + 1]];
    layers.push(l);
  });
  return layers;
}
const mapOn = () => mapReady && state.mode === EXTERIOR && !pano.view;

// on a floor's cut, the ways into its panoramas and the rooms' names (the plan's rooms where there is a plan, the
// drawing's labels otherwise). With a mouse every delivery camera has its mark where it stands, as on the whole plan
// over a panorama, and shows what it sees when pointed at; the names lie in the middle of their rooms. A finger points
// at nothing before it presses: there a room has one mark, in its middle with its name under it, and leads to the
// room's first camera (the others are on the whole plan), the rooms without a camera go unnamed (the drawing names
// them). Marks and names are fixed to the floor: nothing steps aside while the view turns (declutter). They lie at
// the cut, where the eye reads the rooms' outlines. A press on a mark or a name: markAt
const marks = new Map();  // mode -> [{ o, v: the camera it leads to, el: its mark, name: its words }]; a mark has el, v
for (const f of floors.values()) {
  const list = [];
  const put = (el, at) => {
    const o = new CSS2DObject(el);
    o.position.set(at[0], f.elev + PLAN_CUT, at[2]);
    o.visible = false;
    labelScene.add(o);
    return o;
  };
  const mark = (v, at, text) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `pin${v.pano ? '' : ' img-only'}`;
    el.setAttribute('aria-label', `${v.label}（${v.pano ? '360°' : 'CG画像'}）`);
    html('i', {}, el);
    const k = { o: put(el, at), el, v, name: text ? html('span', { className: 'name', textContent: text }, el) : null };
    el.addEventListener('click', () => enterMark(k));  // the keyboard's way: a press comes by the canvas
    list.push(k);
    return k;
  };
  const cams = planCams(f);
  const names = f.rooms ? f.rooms.map((r) => ({ text: r.name, at: r.mid, v: cams.find((v) => v.id === r.view) }))
    : data.labels.filter((l) => l.floor === f.name).map((l) => ({ text: l.text, at: l.pos }));
  names.sort((x, y) => !x.v - !y.v);  // where two names meet, the room one can go into keeps its
  if (touch && names.some((n) => n.v)) {
    for (const n of names) if (n.v) mark(n.v, n.at, n.text);
    for (const v of cams) if (!names.some((n) => n.v?.room === v.room)) mark(v, v.pos);  // a camera in no room of the plan
  } else {
    const own = new Map(cams.map((v) => [v, mark(v, v.pos)]));
    for (const n of names) {
      const el = Object.assign(document.createElement('div'), { className: `label${n.v ? ' go' : ''}` });
      list.push({ o: put(el, n.at), el: null, v: null, to: own.get(n.v), name: html('span', { className: 'name', textContent: n.text }, el) });
    }
  }
  marks.set(f.name, list);
}
// round the building from outside, where each photograph of it was taken (photos.py)
if (data.photos?.length) {
  marks.set(EXTERIOR, data.photos.map((v) => {
    const el = Object.assign(document.createElement('button'), { type: 'button', className: 'pin' });
    el.setAttribute('aria-label', `${v.label}（現地写真）`);
    html('i', {}, el);
    const o = new CSS2DObject(el);
    o.position.set(...v.pos);
    labelScene.add(o);
    const k = { o, el, v: { ...v, photo: true }, name: null };
    el.addEventListener('click', () => enterMark(k));
    return k;
  }));
}

const north = data.north ? V(data.north).setY(0).normalize() : null;
if (!north) $('compass').hidden = true;

// ---- the drawing: each floor's drawing (build.py: ink coverage in a grey image, laid in the plan's own frame) over
// the model at the cut, or over its sheet in the stack. t = how much of it lies on top: the ink comes first (a third
// of the way it is all there), the paper slowly after, so halfway the lines sit clearly over the model and at the end
// only the drawing is left
const drawT = { value: 0 };
const INK = new THREE.Color('#232a5c');
const PAPER = new THREE.Color('#f8f8f5');
function drawingMaterial(tex, off = [0, 0], scl = [1, 1]) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: tex }, t: drawT, fade: { value: 1 }, ink: { value: INK }, paper: { value: PAPER },
      off: { value: new THREE.Vector2(...off) }, scl: { value: new THREE.Vector2(...scl) } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D map; uniform float t; uniform float fade; uniform vec3 ink; uniform vec3 paper;
      uniform vec2 off; uniform vec2 scl; varying vec2 vUv;
      void main() {
        vec2 uv = off + vUv * scl;
        float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
        float cov = texture2D(map, clamp(uv, 0.0, 1.0)).r * inside;
        float ai = clamp(t * 3.0, 0.0, 1.0) * cov;
        float ap = t * t;
        float a = (ai + ap * (1.0 - ai)) * fade;
        if (a < 0.002) discard;
        gl_FragColor = vec4((ink * ai + paper * ap * (1.0 - ai)) / max(ai + ap * (1.0 - ai), 1e-4), a);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  });
}
async function bitmapOf(url, more) {  // decoded beside the page: a picture element is only decoded when it is first drawn, and the page stands still for it
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.split('?')[0]}（${r.status}）`);
  return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', ...more });
}
const sheetPictures = new Map();  // texture -> what fetches its picture: it is on the graphics card only, once it is there
async function sheetTex(url, more) {  // a plan, a drawing
  const t = Object.assign(new THREE.Texture(), { flipY: false, anisotropy: renderer.capabilities.getMaxAnisotropy(), onUpdate: () => t.image.close() }, more);
  const get = async () => {
    const image = await bitmapOf(url, { imageOrientation: 'flipY', premultiplyAlpha: 'none' });
    if (!sheetPictures.has(t)) { image.close(); return; }  // let go meanwhile
    t.image = image;
    t.needsUpdate = true;
    renderer.initTexture(t);
  };
  sheetPictures.set(t, get);
  t.addEventListener('dispose', () => sheetPictures.delete(t));
  await get();
  return t;
}
const drawTex = new Map();  // `${floor}_${size}` -> Promise<Texture>
function drawingTex(f, n) {
  const key = `${f.name}_${n}`;
  if (!drawTex.has(key)) drawTex.set(key, sheetTex(`${f.drawing.base}_${n}.webp?v=${f.drawing.v}`, { format: THREE.RedFormat }));  // one channel: a quarter of the memory
  return drawTex.get(key);
}
// the floor's drawing over the model: drawn after the picture (not tone mapped, so the paper stays paper)
const overlayScene = new THREE.Scene();
const planTex = new Map();  // floor -> Promise<Texture>: its plan render, for its sheet in the stack and lying flat
function planTexture(f) {
  if (!planTex.has(f.name)) planTex.set(f.name, sheetTex(f.plan.img, { colorSpace: THREE.SRGBColorSpace }));
  return planTex.get(f.name);
}
// A floor lies flat as its plan render until its model is there, and while one floor gives way to another: rise.k is
// how far it stands, 0 its plan on the floor, 1 the model up to the cut, the plan and the drawing going up with the cut
const rise = { k: 1, job: null, closing: false };  // closing: the floor lies down to go into the stack
const flats = new Map();  // mode -> { mesh, a: how much of it is there, y: m off its place }
const white = (f) => !!groups.get(f.name)?.some((n) => n.userData.base);  // the exterior part has the floor whole, not only what shows outside
const stands = (f) => !!f?.plan && !!own(f.name) && (!own(f.name).failed || !white(f));  // the others show the white model
function flatOf(f) {
  if (!flats.has(f.name)) {
    const p = f.plan, w = p.size[0] / p.ppmm / 1000, d = p.size[1] / p.ppmm / 1000;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
      toneMapped: false, transparent: true, depthTest: false, depthWrite: false, opacity: 0 }));
    mesh.position.set(p.origin[0] / 1000 + w / 2, f.elev, p.origin[1] / 1000 + d / 2);
    mesh.visible = false;
    overlayScene.add(mesh);
    const flat = { f, mesh, a: 0, y: 0, there: false };
    flats.set(f.name, flat);
    planTexture(f).then((t) => {
      mesh.material.map = t;
      mesh.material.needsUpdate = true;
      flat.there = true;
      layFlats();
    }).catch((e) => console.warn('plan', e));
  }
  return flats.get(f.name);
}
function layFlats() {
  const on = floors.get(state.mode);
  for (const { f, mesh, a, y, there } of flats.values()) {
    const o = there && on && !pano.view ? a * (f === on ? 1 - THREE.MathUtils.smoothstep(rise.k, 0.05, 0.6) : 1) : 0;
    mesh.visible = o > 0.002;
    mesh.material.opacity = o;
    mesh.position.y = (on ?? f).elev + rise.k * CLIP_AT + y;
  }
  state.dirty = true;
}
function band(mode) {  // a floor's heights: from its slab up to the cut
  const f = floors.get(mode);
  return [((boxes.get(mode) ?? boxes.get(storeyOf(mode)))?.min.y ?? f.elev - 0.3) - 0.005, f.elev + cutOf(f) + 0.01];
}
function setRise(k) {
  const up = rise.k > 0;
  rise.k = k;
  near.k.value = Math.max(k, 0.001);
  const f = floors.get(state.mode);
  sun.shadow.intensity = f ? THREE.MathUtils.smoothstep(k, 0.6, 1) : 1;  // the shadows are those of the standing floor
  if (f) {
    const root = own(f.name)?.root, s = Math.max(k, 0.001);
    if (root) {
      root.scale.y = s;
      root.position.y = f.elev * (1 - s);
      root.updateMatrix();
    }
    const [lo, hi] = band(f.name);
    // under a lit floor's own section, or the skin's edge draws lines on it
    clipTop.constant = lerp(lo, hi - (models.find((x) => x.root === root && root)?.lit ? 0.008 : 0), k);
    clipBottom.constant = -lo;
    capSheet.position.y = clipTop.constant - 0.001;
    overlay.position.y = f.elev + k * CLIP_AT + 0.002;
    for (const { o } of marks.get(f.name)) o.position.y = f.elev + k * PLAN_CUT;
  } else clipTop.constant = clipBottom.constant = 1e5;
  layFlats();
  if (up !== k > 0) show();  // what a floor shows depends on whether it stands at all
}
const overlay = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), drawingMaterial(null));
overlay.visible = false;
overlay.renderOrder = 10;  // over the plan lying flat
overlayScene.add(overlay);
const BIG = touch ? 2048 : 4096;
function setOverlay(f) {  // the floor whose drawing the overlay shows; fetched once the drawing is asked for
  overlay.userData.floor = f?.name;
  overlay.material.uniforms.map.value = null;
  overlay.visible = false;
  for (const [key, p] of drawTex) {  // only one large drawing kept
    if (key.endsWith(`_${BIG}`) && key !== `${f?.name}_${BIG}`) { p.then((t) => t.dispose()); drawTex.delete(key); }
  }
  if (f && f.drawing) {
    const [x0, z0, w, h] = f.drawing.rect;
    overlay.scale.set(w, 1, h);
    overlay.position.set(x0 + w / 2, f.elev + rise.k * CLIP_AT + 0.002, z0 + h / 2);
  }
  loadOverlay();
}
function loadOverlay() {
  const f = floors.get(overlay.userData.floor);
  if (!f || !f.drawing || state.blend <= 0 || overlay.material.uniforms.map.value) return;
  const mine = drawingTex(f, BIG);
  mine.then((tex) => {
    if (overlay.userData.floor !== f.name || drawTex.get(`${f.name}_${BIG}`) !== mine) return;  // let go meanwhile, and asked for again
    overlay.material.uniforms.map.value = tex;
    overlay.visible = overlayOn();
    const u = overlay.material.uniforms.fade;  // it comes in, not on
    u.value = 0;
    animate(320, (k) => { u.value = easeIO(k); });
  }).catch((e) => console.warn('drawing', e));
}
function overlayOn() {  // over a cut floor seen from above, not in a panorama
  return floors.has(state.mode) && overlay.userData.floor === state.mode && !!overlay.material.uniforms.map.value &&
    !pano.view && !!state.view?.kind;
}

// ---- 間取り: the floors as sheets in a stack, each the plugin's plan render of the floor on a card, in the floor's
// own place, the storeys spread apart. A sheet opens its floor: it rises to where the floor's cut lies in the floor's
// view and the model takes over from it
const stackScene = new THREE.Scene();
const SHEET_T = 0.12;  // m, the card's thickness
const GAP = 4.8;       // m between the spread sheets
const sheets = new Map();
const stackCenter = new V3();
const stackCorners = [];
const stackTags = [];  // where each sheet's name hangs off its left corner
const stackLight = new THREE.DirectionalLight(0xffffff, 1);
stackLight.castShadow = true;
stackLight.shadow.mapSize.set(2048, 2048);
stackLight.shadow.bias = -0.0006;
stackScene.add(stackLight, stackLight.target);
const stackGround = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
  new THREE.ShadowMaterial({ color: 0x1b1f3a, opacity: 0.07, toneMapped: false, depthWrite: false }));
stackGround.receiveShadow = true;
stackGround.renderOrder = -1;
stackScene.add(stackGround);
const raycaster = new THREE.Raycaster();
{
  const planned = data.floors.filter((f) => f.plan);
  const box = new THREE.Box2();
  for (const f of planned) {
    const p = f.plan;
    const x0 = p.origin[0] / 1000, z0 = p.origin[1] / 1000;
    box.expandByPoint(new THREE.Vector2(x0, z0)).expandByPoint(new THREE.Vector2(x0 + p.size[0] / p.ppmm / 1000, z0 + p.size[1] / p.ppmm / 1000));
  }
  box.expandByScalar(0.6);
  const pw = box.max.x - box.min.x, pd = box.max.y - box.min.y;
  const cx = (box.min.x + box.max.x) / 2, cz = (box.min.y + box.max.y) / 2;
  const ymid = planned.reduce((s, f) => s + f.elev + CLIP_AT, 0) / Math.max(1, planned.length);
  stackCenter.set(cx, ymid, cz);
  const shape = new THREE.Shape();
  const r = 0.35, hx = pw / 2, hz = pd / 2;
  shape.moveTo(-hx + r, -hz);
  shape.lineTo(hx - r, -hz);
  shape.quadraticCurveTo(hx, -hz, hx, -hz + r);
  shape.lineTo(hx, hz - r);
  shape.quadraticCurveTo(hx, hz, hx - r, hz);
  shape.lineTo(-hx + r, hz);
  shape.quadraticCurveTo(-hx, hz, -hx, hz - r);
  shape.lineTo(-hx, -hz + r);
  shape.quadraticCurveTo(-hx, -hz, -hx + r, -hz);
  const card = new THREE.ExtrudeGeometry(shape, { depth: SHEET_T, bevelEnabled: false, curveSegments: 6 })
    .rotateX(-Math.PI / 2).translate(0, -SHEET_T, 0);
  const rim = new THREE.BufferGeometry().setFromPoints(shape.getPoints(6).map((q) => new V3(q.x, 0.001, -q.y)));
  const catcherGeo = new THREE.PlaneGeometry(pw, pd).rotateX(-Math.PI / 2);
  planned.forEach((f, i) => {
    const g = new THREE.Group();
    const top = new THREE.MeshBasicMaterial({ color: '#fbfbf9', toneMapped: false, transparent: true });
    const edge = new THREE.MeshBasicMaterial({ color: '#d3d6e1', toneMapped: false, transparent: true });
    const slab = new THREE.Mesh(card, [top, edge]);
    slab.castShadow = true;
    slab.userData.floor = f.name;
    const line = new THREE.LineLoop(rim, new THREE.LineBasicMaterial({ color: '#c6cad9', toneMapped: false, transparent: true }));
    const p = f.plan;
    const iw = p.size[0] / p.ppmm / 1000, id = p.size[1] / p.ppmm / 1000;
    const ix = p.origin[0] / 1000 + iw / 2 - cx, iz = p.origin[1] / 1000 + id / 2 - cz;
    const img = new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, depthTest: false, depthWrite: false, opacity: 0 });
    const plan = new THREE.Mesh(new THREE.PlaneGeometry(iw, id).rotateX(-Math.PI / 2), img);
    plan.position.set(ix, 0.002, iz);
    const catcher = new THREE.Mesh(catcherGeo, new THREE.ShadowMaterial({ color: 0x1b1f3a, opacity: 0.12, toneMapped: false,
      transparent: true, depthTest: false, depthWrite: false }));
    catcher.receiveShadow = true;
    catcher.position.y = 0.004;
    let draw = null;
    if (f.drawing) {
      const [dx, dz, dw, dh] = f.drawing.rect;
      const px0 = cx - pw / 2, pz0 = cz - pd / 2;
      draw = new THREE.Mesh(catcherGeo, drawingMaterial(null, [(px0 - dx) / dw, (dh - (pz0 - dz) - pd) / dh], [pw / dw, pd / dh]));
      draw.position.y = 0.006;
      draw.visible = false;
    }
    g.add(slab, line, plan, catcher, ...(draw ? [draw] : []));
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'sheet-tag';
    el.innerHTML = `<span><b></b><small></small></span>`;
    el.querySelector('b').textContent = f.name;
    const alts = layoutsOf(f.name).length - 1;
    el.querySelector('small').textContent = !f.staged ? '躯体のみ' : alts ? `提案 ${alts}案` : '';
    el.setAttribute('aria-label', `${f.name}を開く`);
    el.addEventListener('click', () => enterFloor(f.name));
    el.addEventListener('pointerenter', () => setHover(f.name));
    el.addEventListener('pointerleave', () => setHover(null));
    el.addEventListener('focus', () => setHover(f.name));
    el.addEventListener('blur', () => setHover(null));
    const tag = new CSS2DObject(el);
    tag.center.set(1, 0.5);
    tag.position.set(-hx - 0.2, 0, hz - 0.6);
    g.add(tag);
    const home = new V3(cx, ymid + (i - (planned.length - 1) / 2) * GAP, cz);
    g.position.copy(home);
    stackScene.add(g);
    const s = { f, i, g, slab, line, plan, catcher, draw, tag, home, low: f.elev + CLIP_AT, mats: [top, edge, line.material],
      img, fade: 1, lift: 0, liftJob: null };
    setOrder(s, i * 10);
    sheets.set(f.name, s);
    for (const [ax, az] of [[-hx, -hz], [hx, -hz], [hx, hz]]) stackCorners.push(new V3(cx + ax, home.y, cz + az));
    stackTags.push(new V3(cx - hx, home.y, cz + hz));
  });
  stackGround.position.set(cx, ymid - (planned.length / 2) * GAP - 1.5, cz);
  const lightDir = new V3(0.22, 1, -0.3).normalize();  // from above, a little from the back right: shadows fall forward
  stackLight.position.copy(stackCenter).addScaledVector(lightDir, 60);
  stackLight.target.position.copy(stackCenter);
  const reach = Math.max(pw, pd, planned.length * GAP) * 1.1;
  Object.assign(stackLight.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 140 });
  stackLight.shadow.camera.updateProjectionMatrix();
}
function setOrder(s, base) {
  [s.slab, s.line, s.plan, s.catcher, s.draw].forEach((o, k) => { if (o) o.renderOrder = base + k; });
}
function setSheetFade(s, a) {
  s.fade = a;
  for (const m of s.mats) m.opacity = a;
  s.img.opacity = s.img.userData.ready ? a : 0;
  s.catcher.material.opacity = 0.12 * a;
  if (s.draw) s.draw.material.uniforms.fade.value = a;
  s.g.visible = a > 0.001;
  s.tag.element.style.opacity = a;
}
function stackPlans() {  // the plans on the sheets, once
  return Promise.all([...sheets.values()].map((s) => (s.asked ??= planTexture(s.f).then((t) => {
    s.img.map = t;
    s.img.needsUpdate = true;
    s.img.userData.ready = true;
    setSheetFade(s, s.fade);
    state.dirty = true;
  }).catch((e) => console.warn('plan', e)))));
}
function stackDrawings() {  // the small drawings of every sheet, once
  for (const s of sheets.values()) {
    if (!s.draw || s.draw.material.uniforms.map.value || s.draw.userData.asked) continue;
    s.draw.userData.asked = true;
    drawingTex(s.f, 1024).then((t) => {
      s.draw.material.uniforms.map.value = t;
      s.draw.visible = true;
      state.dirty = true;
    }).catch((e) => console.warn('drawing', e));
  }
}
// the camera along dir (towards the camera) that fits the points into the free part of the screen and centres them
// on it; air: the margin
function fitPoints(pts, dir, fov, mode, air, tgt = pts.reduce((a, p) => a.add(p), new V3()).divideScalar(pts.length)) {
  const fwd = dir.clone().negate();
  const right = new V3().crossVectors(fwd, UP).normalize();
  const up = new V3().crossVectors(right, fwd).normalize();
  const s = safe(mode);
  const tanY = Math.tan(rad(fov / 2)) * (H - s.t - s.b) / H, tanX = Math.tan(rad(fov / 2)) * (W - s.l - s.r) / H;
  for (const axis of [right, up]) {  // centred both ways
    let lo = Infinity, hi = -Infinity;
    for (const p of pts) { const x = p.clone().sub(tgt).dot(axis); lo = Math.min(lo, x); hi = Math.max(hi, x); }
    tgt.addScaledVector(axis, (lo + hi) / 2);
  }
  let d = 0;
  for (const p of pts) {
    const q = p.clone().sub(tgt);
    const z = q.dot(dir);
    d = Math.max(d, z + Math.abs(q.dot(right)) / tanX * air, z + Math.abs(q.dot(up)) / tanY * air);
  }
  return { pos: tgt.clone().addScaledVector(dir, d), target: tgt, fov };
}
const cornersOf = (b) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new V3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));

function stackPose() {
  // the whole spread stack in view, the sheets' names at their left included; the names need about the same width in
  // pixels on any screen: more metres where the stack is drawn smaller
  const reserve = wide() ? 3.4 : 7.5;
  const corners = [...stackCorners, ...stackTags.map((p) => p.clone().setX(p.x - reserve))];
  return fitPoints(corners, STACK_DIR, FOV, STACK, 1.03, stackCenter.clone());
}

// ---- views
// how much of the drawing lies over the model whenever a floor is opened, and over the sheets when 間取り opens from
// the outside; within a floor, and back from a floor to 間取り, it stays as the visitor set it
const BLEND = 0.6;  // a floor opens with its drawing over the model: whoever comes sees at once that there are both
const ask = onDemand(controls, onFrame);
const state = { mode: EXTERIOR, view: null, frame: null, fov: FOV, labels: true, ready: false, busy: false,
  hover: null, blend: 0, blendLast: BLEND,
  free: null,  // the free part of the screen on the way down into a room, whose picture has all of it
  set dirty(v) { if (v) ask(); } };  // the picture is no longer what it should be: a new one comes (onFrame)
const between = (a, b, e) => ({ l: lerp(a.l, b.l, e), r: lerp(a.r, b.r, e), t: lerp(a.t, b.t, e), b: lerp(a.b, b.b, e) });

function viewsFor(mode) {
  if (mode === STACK) return [{ id: STACK, label: '間取り', kind: STACK }];
  const list = [
    { id: 'ov', label: mode === EXTERIOR ? '全体' : '3D', kind: 'oblique' },
    { id: 'top', label: 'Top', kind: 'top' },
  ];
  const cams = data.views.filter((v) => v.mode === mode);
  const count = {};
  cams.forEach((v) => { count[v.label] = (count[v.label] || 0) + 1; });
  const seen = {};
  for (const v of cams) {
    let label = v.label;
    const tag = data.camera_tags?.[v.tag];
    if (tag) label += ` ${tag}`;
    else if (count[v.label] > 1) { seen[v.label] = (seen[v.label] || 0) + 1; label += ` ${seen[v.label]}`; }
    list.push({ ...v, id: v.name, label });
  }
  return list;
}

function modeBox(mode) {
  if (mode === EXTERIOR) return all.clone();
  const f = floors.get(mode);
  const b = (boxes.get(mode) ?? boxes.get(storeyOf(mode)) ?? all).clone();
  b.min.y = Math.max(b.min.y, f.elev - 0.3);
  b.max.y = Math.min(b.max.y, f.elev + cutOf(f));
  return b;
}

// the part of the screen the dock leaves free: a view is fitted into it and centred on it. The dock is as high on every
// screen with a model one turns, so none moves when another is opened
// (outside the line that says what the marks on the street are for lies over the lowest of them: it is left free too)
const HINT_LINE = 32;
function safe(mode = state.mode) {
  const { t, b, gap, off, dock } = insets;
  return { l: gap, r: gap, t: t + gap, b: b + off + dock + gap + (mode === EXTERIOR ? HINT_LINE : 0) };
}
function fitAngle(fov) {  // the half angle that fits into the free part
  const s = safe();
  return Math.atan(Math.tan(rad(fov / 2)) * Math.min(H - s.t - s.b, W - s.l - s.r) / H);
}

function overview(view, mode = state.mode) {
  if (view.kind === STACK) return stackPose();
  // the box of what is shown fills the free part (a floor like the plugin's oblique plan)
  const ext = mode === EXTERIOR, top = view.kind === 'top';
  const pts = cornersOf(modeBox(mode));
  if (ext) pts.push(...(marks.get(EXTERIOR) ?? []).map((k) => k.o.position));  // its photographs' marks in the picture too
  return fitPoints(pts, top ? TOP_DIR : ext ? EXT_DIR : PLAN_DIR, top ? TOP_FOV : FOV, mode, ext ? 1.03 : 1.02);
}

const farSpan = new V3();
function applyProjection() {
  camera.aspect = W / H;
  if (photo.on) { photoProjection(); return; }
  if (pano.view) {
    camera.near = 0.01;  // on foot one passes close by a door
    camera.far = 100;  // walk.js FAR
  } else {  // near and far follow the distance: Top looks from far away and needs the depth's precision there; out
    // to the landmarks' far side in the exterior
    const d = camera.position.distanceTo(controls.target);
    const lm = state.mode === EXTERIOR && boxes.get(LANDMARK);
    camera.near = THREE.MathUtils.clamp(d * 0.02, 0.05, 20);
    camera.far = Math.max(d * 3 + 300, lm ? lm.distanceToPoint(camera.position) + lm.getSize(farSpan).length() : 0);
  }
  const f = state.frame;
  if (!f) {
    camera.fov = state.fov;
    if (pano.view) camera.clearViewOffset();
    else {  // the view's centre in the middle of the free part
      const s = state.free ?? safe();
      camera.setViewOffset(W, H, (s.r - s.l) / 2, (s.b - s.t) / 2, W, H);
    }
    camera.updateProjectionMatrix();
    return;
  }
  camera.clearViewOffset();
  // the delivery frame, shifted like the Blender camera, fitted inside the view
  const h = Math.max(f.th, f.tw / camera.aspect);
  const w = h * camera.aspect;
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(h));
  camera.updateProjectionMatrix();
  const n = camera.near;
  camera.projectionMatrix.makePerspective((f.ox - w) * n, (f.ox + w) * n, (f.oy + h) * n, (f.oy - h) * n, n, camera.far);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

function limits(mode) {  // where the camera may go: never under a cut floor, the stack only round about
  const st = mode === STACK;
  controls.minPolarAngle = st ? 0.45 : 0;
  controls.maxPolarAngle = st ? 1.3 : mode === EXTERIOR ? 1.54 : 1.45;
  const d = st ? stackPose().pos.distanceTo(stackCenter) : 0;
  controls.minDistance = st ? d * 0.45 : 0;
  controls.maxDistance = st ? d * 1.7 : Infinity;
}

// the building from outside is a shell, with only what shows of its rooms (export_part.py "outside"): the camera stops AWAY
// from its box (seen.py), however far one zooms in
const AWAY = 0.3;  // m
const shell = all.clone().expandByScalar(AWAY);
function keepOut() {
  const p = controls.target, d = ahead.subVectors(camera.position, p).normalize();
  let from = 0, to = Infinity;  // m from the target: the part of the line of sight that lies in the box
  for (const k of ['x', 'y', 'z']) {
    const [a, b] = [(shell.min[k] - p[k]) / d[k], (shell.max[k] - p[k]) / d[k]].sort((x, y) => x - y);
    from = Math.max(from, a);
    to = Math.min(to, b);
  }
  controls.minDistance = to > from && camera.position.distanceTo(p) > from ? to : 0;
}

let shadowFor = null;  // what the sun's shadow map was last drawn for
function show() {
  const m = state.mode;
  const eye = state.view && !state.view.kind;
  const f = floors.get(m);
  const cut = !!f && !eye;
  // the whole building: the exterior part alone, its floors white (as the exterior renders show them); a floor: only
  // that floor, its own model with the building's skin from its slab up to the cut (its plan lying flat until the model
  // is there; a floor without one is shown white); the landmarks with the whole building only
  const mine = ready(m), standing = !stands(f) || rise.k > 0;
  // a floor's band, between the clipping planes: a piece of the skin wholly outside it would be clipped away whole
  const [lo, hi] = f ? band(m) : [0, 0];
  const inBand = (n) => !n.userData.box || (n.userData.box.max.y > lo && n.userData.box.min.y < hi);
  for (const [g, nodes] of groups) {
    for (const n of nodes) {
      n.visible = g === LANDMARK ? m === EXTERIOR
        : m === EXTERIOR ? n.userData.base
        : g === EXTERIOR ? !!f && standing && inBand(n)
        : g === m ? standing && (n.userData.base ? !stands(f) && !mine : mine)
        : false;
    }
  }
  // a new sun shadow only when what the scene shows changed: going back to what was shown last costs no new map (the
  // stack has its own light; its map is drawn while it moves; a floor lying down or getting up throws none: standUp()
  // asks for the one it will have)
  const key = `${m}${mine ? '+' : ''}`;
  if (m === STACK) renderer.shadowMap.needsUpdate = true;
  else if (key !== shadowFor && (rise.k === 1 || !f)) {
    renderer.shadowMap.needsUpdate = true;
    shadowFor = key;
  }
  near.on.value = f?.cutaway && !eye ? 1 : 0;
  if (f?.cutaway) {
    const { map, at } = nearPlan(f);
    near.plan.value = map;
    near.at.value.set(...at);
    near.elev.value = f.elev;
    near.low.value = f.cutaway.low;
  }
  for (const x of skins) x.polygonOffset = !!f;
  setRise(rise.k);
  stencils.forEach((s) => { s.visible = cut && s.userData.group === m; });
  capSheet.visible = cut;
  for (const [mode, list] of marks) {
    for (const { o, v, name } of list) {  // a label of a scene that is not drawn stays where it was: hide the element too
      o.visible = mode === m && (mode === EXTERIOR ? !photo.on : cut) && (!!v || state.labels);
      o.element.style.visibility = o.visible ? '' : 'hidden';
      if (v && name) name.hidden = !state.labels;
    }
  }
  places.forEach((p) => {
    p.visible = mapReady && m === EXTERIOR && !eye && !photo.on;
    p.element.style.visibility = p.visible ? '' : 'hidden';
  });
  for (const s of sheets.values()) if (m !== STACK) s.tag.element.style.display = 'none';
  setWhiteBalance(f ? 7500 : null);  // the cut floors as the plugin's plan renders: daylight, white balance 7500 K
  // the cut stays the same dark grey whatever the exposure and white balance of the view
  const g = wb.uniforms.gain.value;
  capSheet.material.color.copy(sectionColor).multiplyScalar(1 / renderer.toneMappingExposure)
    .multiply(new THREE.Color(1 / g.x, 1 / g.y, 1 / g.z));
  sectionFill.color.copy(capSheet.material.color);
  sectionsLowered.forEach((x) => x.color.copy(sectionFill.color));
  ground.visible = m === EXTERIOR;
  ground.position.y = groundY;
  $('credit').hidden = !(mapReady && m === EXTERIOR);
  grid.visible = cut;
  if (f) grid.position.y = f.elev - 0.32;
  gtao.enabled = !touch && m === EXTERIOR;
  outputPass.uniforms.shade.value = gtao.enabled ? AO : 0;
  overlay.visible = overlayOn();
  state.dirty = true;
}

// ---- 360° panoramas: a delivery camera shows its Cycles panorama (views[].pano: a preview and tiles, build.py), so the
// picture is Blender's own; dragging turns the view on the spot, the wheel or two fingers zoom. A phone takes the
// lighter set of tiles (pano.phone), about as sharp as its screen and a quarter of the memory
const panoScene = new THREE.Scene();
const panoRoot = new THREE.Group();
panoRoot.matrixAutoUpdate = false;
panoScene.add(panoRoot);
const pano = { view: null, set: null, ready: false, yaw: 0, pitch: 0, ahead: new V3() };  // set: its pictures (picturesOf)
const HINT = touch ? '1本指で回転　2本指で移動・拡大' : 'ドラッグで回転　右ドラッグ／Shift＋ドラッグで移動　ホイールで拡大・縮小';
const HINT_FLOOR = touch ? '●か部屋名をタップして室内へ　1本指で回転' : `●か部屋名をクリックして室内へ　${HINT}`;  // a phone has no room for more
const floorHint = () => (marks.get(state.mode).some((k) => k.v) ? HINT_FLOOR : HINT);  // a proposal may have no camera yet
const HINT_PHOTO = touch ? '●をタップして現地の写真へ　1本指で回転' : `●をクリックして現地の写真へ　${HINT}`;
const HINT_STACK = touch ? '階をタップして開く　1本指で回転' : '階をクリックして開く　ドラッグで回転';
const HINT_PANO = touch ? '指でなぞって見回す　2本指で拡大・縮小' : 'ドラッグで見回す　ホイールで拡大・縮小';
const HINT_WALK = touch ? '床の○か矢印をタップして移動　指でなぞって見回す' : `床の○か矢印をクリックして移動　${HINT_PANO}`;

async function panoTex(url, small) {
  const t = new THREE.Texture(await bitmapOf(url));
  t.flipY = false;  // a bitmap comes top down
  t.colorSpace = THREE.SRGBColorSpace;
  if (touch && !small) Object.assign(t, { generateMipmaps: false, minFilter: THREE.LinearFilter });  // a phone shows it larger than it is
  else t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.onUpdate = () => t.image.close();  // the graphics card has it now
  t.needsUpdate = true;
  renderer.initTexture(t);
  return t;
}
// a panorama's pictures, told to on as they come: the whole of it, small; its two halves, what a phone shows and what
// lies on the rooms while one walks (walk.js); a computer's fine tiles
function picturesOf(view) {
  const p = view.pano, all = { cols: p.cols, rows: p.rows, tile: 't' };
  const set = { view, parts: [], on: null, gone: false, failed: false };
  const come = (tile, order, x, y, w, h) => panoTex(`${p.dir}/${tile}.webp?v=${p.v}`, !order).then((t) => {
    if (set.gone) { t.dispose(); return; }
    const part = { t, order, x, y, w, h };  // x, y, w, h: shares of the whole, from its upper left corner
    set.parts.push(part);
    set.on?.(part);
  });
  const level = (lv, order) => Promise.all(Array.from({ length: lv.cols * lv.rows }, (_, i) => {
    const col = i % lv.cols, row = Math.floor(i / lv.cols);
    return come(`${lv.tile}${row}${col}`, order, col / lv.cols, row / lv.rows, 1 / lv.cols, 1 / lv.rows).catch((e) => console.warn('pano tile', e));
  }));
  let halves = null, fine = null;
  set.halves = () => (halves ??= level(p.phone ?? all, 1));
  set.fine = () => (fine ??= touch || !p.phone ? set.halves() : level(all, 2));  // as sharp as it gets here
  set.first = come('p', 0, 0, 0, 1, 1);
  set.first.catch(() => { set.failed = true; });
  set.drop = () => {
    set.gone = true;
    set.parts.forEach(({ t }) => t.dispose());
  };
  return set;
}
function panoPiece({ t, order, x, y, w, h }) {
  // seen from inside and mirrored, so the picture reads as Blender rendered it (the middle column looks ahead)
  const g = new THREE.SphereGeometry(order ? 10 : 11, Math.max(8, Math.round(96 * w)), Math.max(6, Math.round(48 * h)),
    x * 2 * Math.PI, w * 2 * Math.PI, y * Math.PI, h * Math.PI).scale(-1, 1, 1);
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));  // the picture lies top down (panoTex)
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: t, toneMapped: false, depthTest: false, depthWrite: false }));
  m.renderOrder = order;
  panoRoot.add(m);
  return m;
}

function aimPano() {
  const d = pano.ahead.clone().applyAxisAngle(UP, pano.yaw)
    .multiplyScalar(Math.cos(pano.pitch)).setY(Math.sin(pano.pitch));
  camera.up.set(0, 1, 0);
  camera.lookAt(camera.position.clone().add(d));
  state.dirty = true;
}

function openPano(view, kind, set = picturesOf(view)) {  // set: its pictures, when one comes on foot and has them already
  pano.view = view;
  pano.set = set;
  controls.enabled = false;
  overlay.visible = false;
  // the panorama's middle column is the camera's view direction, its top the camera's up
  const f = V(view.fwd).normalize(), u = V(view.up).normalize();
  panoRoot.matrix.makeBasis(f.clone().negate(), u, f.clone().cross(u).normalize().negate()).setPosition(V(view.pos));
  panoRoot.matrixWorldNeedsUpdate = true;
  pano.ahead.copy(f).setY(0).normalize();
  pano.yaw = 0;
  pano.pitch = Math.asin(THREE.MathUtils.clamp(f.y, -1, 1));
  camera.position.copy(V(view.pos));
  aimPano();
  hint(HINT_PANO);
  set.parts.forEach(panoPiece);
  pano.ready = set.parts.some((x) => !x.order);
  set.on = (part) => {
    const piece = panoPiece(part);
    if (!part.order) return;
    piece.material.transparent = true;  // the sharp picture comes up out of the preview
    piece.material.opacity = 0;
    animate(280, (k) => { piece.material.opacity = k; });
  };
  set.first.then(() => {
    if (pano.set !== set) return;
    pano.ready = true;
    draw();
    release(kind, kind === 'dive' ? pressedAt : null);  // the view held since the camera was picked gives way to the panorama
    set.fine().then(() => { if (pano.set === set) needModel(state.mode); });  // picked on another floor's plan: to walk on, and for the way back
    animate(1, () => {}, () => { if (pano.set === set) lookRound(); }, kind === 'cut' ? 0 : 350);
  }).catch((e) => {
    console.warn('pano', e);
    if (pano.set !== set) return;
    release();
    panoBack();  // no panorama to show: back to the view it was opened from
  });
}

function closePano() {
  if (!pano.view) return;
  pano.view = null;
  pano.ready = false;
  controls.enabled = true;
  clearRings();
  for (const m of [...panoRoot.children]) {
    m.material.dispose();
    m.geometry.dispose();
    panoRoot.remove(m);
  }
  pano.set.drop();
  pano.set = null;
}

// ---- on foot (walk.js). A mark on the opened floor leads down into its room; from a panorama one walks on to the
// others in sight, whose places lie on the floor as rings, and turns to their view on the way: a delivery camera stands
// in a corner and looks into the room. It takes a floor's own model with its walls whole (cutaway) and the shapes of its
// rooms (on_foot.py); without them a panorama opens as a picture does
const way = { walk: null, warm: null,
  to: null, job: null, lay: null, undo: null,  // while on the way: the pictures of the place one goes to, the motion, what draws it, what ends it early
  small: [],  // and the small panoramas from the way, on their way
  rings: [], hot: null, told: false, aside: { left: null, right: null } };  // aside: the nearest place out of the picture on either side
const walkable = () => { const f = floors.get(state.mode); return f?.cutaway && ready(f.name) && own(f.name).rooms ? f : null; };
function walker(f) {
  way.walk ??= makeWalk({ renderer, camera, touch });
  way.walk.on(own(f.name).root, own(f.name).rooms, f.elev + cutOf(f));
  way.warm ??= way.walk.ready();
  return way.walk;
}
const lensOf = (v) => THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(v.th, v.tw / (W / H))));  // applyProjection's, of a delivery frame
const around = (a) => Math.atan2(Math.sin(a), Math.cos(a));  // the short way round
function give(i, part, set = null) {  // a picture for eye i of the walk; set: it comes up while one is on the way to it
  const name = !part.order ? 'all' : part.order > 1 ? null : part.x < 0.5 ? 'left' : 'right';
  if (!name) return;
  if (!set) way.walk.picture(i, name, part.t, 1);
  else animate(200, (k) => { if (way.to === set) way.walk.picture(i, name, part.t, k); });
}
// The small panoramas from the ways (on_foot.py): they show what the panoramas themselves do not see
function along(a, b) {  // from the way between two places, in the light and turned as the first of them. share: of the way from a
  const w = data.ways.find((x) => x.mode === a.mode && x.between.includes(a.name) && x.between.includes(b.name)), [p, q] = w.between[0] === a.name ? [a, b] : [b, a];
  return w.small.map((s) => ({ ...p, pos: p.pos.map((x, i) => x + (q.pos[i] - x) * s.at), share: p === a ? s.at : 1 - s.at, url: smallUrl(s) }));
}
const smallUrl = (s) => `${s.img}?v=${s.v}`;
const overIt = (v) => ({ ...v, pos: v.over.pos, share: 0, url: smallUrl(v.over) });
function takeAlong(places, room, to) {  // to: the pictures of the place one goes to
  way.small = places.map((place, i) => {
    way.walk.stand(2 + i, place, room);
    const got = panoTex(place.url, true);
    got.then((t) => { if (way.to === to) way.walk.picture(2 + i, 'all', t, 1); }).catch((e) => console.warn('small panorama', e));  // without it what they do not see is guessed
    return got;
  });
}
function leaveBehind() {
  for (const got of way.small.splice(0)) got.then((t) => t.dispose()).catch(() => {});
}
function lookRound() {  // the places one can walk on to
  clearRings();
  if (touch) composer.readBuffer.dispose();  // 75 MB nothing is drawn through in here; made again when it is next drawn to
  const f = pano.ready && !way.to && walkable();
  if (!f) return;
  const others = viewsFor(f.name).filter((v) => pano.view.next?.includes(v.name));  // build.py
  if (!others.length) return;
  const w = walker(f);
  w.stand(0, pano.view);
  way.rings = others.map((v) => Object.assign(w.ring(new V3(v.pos[0], v.floor + 0.01, v.pos[2])), { userData: { view: v } }));
  panoScene.add(...way.rings);
  pano.set.halves();
  for (const v of others) for (const { url } of along(pano.view, v)) fetch(url).catch(() => {});  // at hand when one sets off
  hint(HINT_WALK, !way.told);  // said once
  way.told = true;
  const list = way.rings;
  animate(300, (k) => { for (const r of list) r.material.uniforms.on.value = k; });
}
function clearRings() {
  setRing(null);
  for (const r of way.rings) {
    panoScene.remove(r);
    r.material.dispose();
  }
  way.rings = [];
  pointOut();
}
function setRing(r) {  // the ring under the pointer
  if (way.hot === r) return;
  if (way.hot) way.hot.material.uniforms.hot.value = 0;
  if (r) r.material.uniforms.hot.value = 1;
  way.hot = r;
  canvas.style.cursor = r ? 'pointer' : '';
  state.dirty = true;
}
function ringAt(e) {
  const box = stage.getBoundingClientRect(), list = way.rings.filter((r) => at3.copy(r.position).project(camera).z < 1);
  return nearest(list.map((r) => [onScreen(r), r]), e.clientX - box.left, e.clientY - box.top, touch ? 48 : 36);
}
let dockAt = { left: 0, right: 0, top: Infinity };  // where the dock lies on the stage
function placeDock() {
  const d = $('dock').getBoundingClientRect(), s = stage.getBoundingClientRect();
  dockAt = { left: d.left - s.left, right: d.right - s.left, top: d.top - s.top };
  inks(true);
  state.dirty = true;
}
const underDock = (x, y) => y > dockAt.top - 8 && x > dockAt.left - 8 && x < dockAt.right + 8;
function pointOut() {  // a ring out of the picture or under the dock: the arrow of that side leads there
  const best = { left: Infinity, right: Infinity }, aside = { left: null, right: null };
  for (const r of way.to ? [] : way.rings) {
    const { x, z } = at3.copy(r.position).applyMatrix4(camera.matrixWorldInverse), yaw = Math.abs(Math.atan2(x, -z)), side = x < 0 ? 'left' : 'right';
    at3.applyMatrix4(camera.projectionMatrix);
    if ((z < 0 && Math.max(Math.abs(at3.x), Math.abs(at3.y)) < 0.95 && !underDock(((at3.x + 1) / 2) * W, ((1 - at3.y) / 2) * H)) || yaw > best[side]) continue;
    best[side] = yaw;
    aside[side] = r.userData.view;
  }
  for (const side of ['left', 'right']) {
    if (way.aside[side] === aside[side]) continue;
    way.aside[side] = aside[side];
    $(`go-${side}`).disabled = !aside[side];
    $(`go-${side}`).title = aside[side] ? `${aside[side].label}へ移動` : '';
  }
}
for (const side of ['left', 'right']) $(`go-${side}`).addEventListener('click', () => walkTo(way.aside[side]));
async function walkTo(view) {
  const f = walkable(), from = pano.set;
  if (!f || way.to) return;
  if (reduceMotion) { goTo(view); return; }
  const to = way.to = picturesOf(view), w = walker(f);
  to.halves();
  way.undo = () => {};
  await Promise.race([from.halves(), new Promise((ok) => setTimeout(ok, 500))]);  // without them it would set off blurred
  if (way.to !== to) return;
  freeFrame();
  w.blind();
  takeAlong(along(from.view, view), view.name, to);
  from.parts.forEach((x) => give(0, x));
  w.stand(1, view);
  to.parts.forEach((x) => give(1, x, to));
  to.on = (x) => give(1, x, to);
  const a = camera.position.clone(), b = V(view.pos), d = camera.getWorldDirection(new V3()), e1 = V(view.fwd).normalize();
  const y0 = Math.atan2(d.x, d.z), turn = around(Math.atan2(e1.x, e1.z) - y0), p0 = Math.asin(d.y), p1 = Math.asin(e1.y);
  const f0 = state.fov, f1 = lensOf(view);
  let k = 0;
  way.lay = () => w.draw(k);
  way.undo = () => {
    camera.position.copy(a);
    state.fov = f0;
    aimPano();
  };
  way.job = animate(560 + 170 * a.distanceTo(b) + 260 * Math.abs(turn), (t) => {
    k = easeIO(t);
    const e = THREE.MathUtils.smootherstep(t, 0.12, 0.98), y = y0 + turn * e, p = lerp(p0, p1, e);
    camera.position.lerpVectors(a, b, k);
    camera.lookAt(d.set(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)).add(camera.position));
    state.fov = lerp(f0, f1, e);
  }, () => arrive(to, f1));
}
function diveTo(view) {  // from the opened floor over the room, turning to its view, and straight down through the open ceiling
  const f = walkable(), w = walker(f), to = way.to = picturesOf(view);
  to.halves();
  w.blind();
  takeAlong([overIt(view)], view.name, to);
  w.stand(0, view);
  to.on = (x) => give(0, x, to);
  stop(camAnim);
  controls.enabled = false;
  labelsEl.classList.add('quiet');
  $('hint').classList.add('gone');
  // it goes round what it looks at, which moves from the middle of the floor into the room: that stays in the picture
  const b = V(view.pos), at1 = b.clone().addScaledVector(V(view.fwd).normalize(), THREE.MathUtils.clamp(view.ahead - 0.2, 0.5, 1.7));
  const at = controls.target, at0 = at.clone(), eye0 = camera.position.clone();
  const s0 = new THREE.Spherical().setFromVector3(eye0.clone().sub(at0)), s1 = new THREE.Spherical().setFromVector3(b.clone().addScaledVector(UP, 3.8).sub(at1)), s = new THREE.Spherical();
  const f0 = state.fov, f1 = lensOf(view), wide0 = s0.radius * Math.tan(rad(f0 / 2)), wide1 = s1.radius * Math.tan(rad(f1 / 2));
  const turn = around(s1.theta - s0.theta), free = safe(), fade = overlay.material.uniforms.fade, u0 = fade.value, soft = THREE.MathUtils.smoothstep;
  let t = 0;
  way.lay = () => w.draw(0, soft(t, 0.42, 0.78));
  way.undo = () => {
    camera.position.copy(eye0);
    at.copy(at0);
    camera.lookAt(at);
    Object.assign(state, { fov: f0, free: null });
    fade.value = u0;
    camAnim = null;
    controls.enabled = true;
    labelsEl.classList.remove('quiet');
  };
  camAnim = way.job = animate(1600, (x) => {
    t = x;
    const over = easeIO(Math.min(1, t / 0.62)), down = easeIO(Math.max(0, (t - 0.42) / 0.58));
    state.fov = Math.exp(lerp(Math.log(f0), Math.log(f1), soft(t, 0.25, 1)));
    at.lerpVectors(at0, at1, easeIO(Math.min(1, t / 0.45)));
    s.set(wide0 * (wide1 / wide0) ** over / Math.tan(rad(state.fov / 2)), lerp(s0.phi, s1.phi, over), s0.theta + turn * over);
    camera.position.setFromSpherical(s).add(at).lerp(b, down);
    camera.lookAt(at);
    state.free = between(free, { l: 0, r: 0, t: 0, b: 0 }, soft(t, 0.3, 0.9));
    fade.value = u0 * Math.max(0, 1 - 3 * t);
  }, () => arrive(to, f1));
}
function arrive(to, fov) {  // the panorama takes over from its picture on the walls
  const walked = !!pano.view;
  if (!to.failed && way.walk.got(walked ? 1 : 0) < 1) {  // it is still on its way
    way.job = animate(40, () => {}, () => arrive(to, fov));
    if (!walked) camAnim = way.job;
    return;
  }
  if (to.failed) { goTo(to.view); return; }  // which says so
  Object.assign(way, { to: null, job: null, lay: null, undo: null });
  leaveBehind();
  way.walk.arrive(walked);
  if (!walked) {
    state.free = null;
    overlay.material.uniforms.fade.value = 1;
  }
  goTo(to.view, 'cut', null, to);
  freeFrame();
  state.fov = fov;
  applyProjection();
}
function endWay() {  // something else was asked for on the way: back to where it began, the picture of now held over it; -> whether
  if (!way.to) return false;
  const { to, job, undo } = way;
  if (!reduceMotion) hold();
  Object.assign(way, { to: null, job: null, lay: null, undo: null });
  leaveBehind();
  stop(job);
  to.drop();
  undo();
  return !reduceMotion;
}

function freeFrame() {  // turning or zooming leaves the delivery frame (and its lens shift), keeping its height
  if (!state.frame) return;
  state.frame = null;
  state.fov = camera.fov;
  applyProjection();
}
function zoomPano(fov) {
  state.fov = THREE.MathUtils.clamp(fov, 20, 95);
  applyProjection();
  state.dirty = true;
}
const canvas = renderer.domElement;
const pointers = new Map();
let pinch = null;
let press0 = null;  // where a press started; several: more than one finger took part
const spread = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
canvas.addEventListener('pointerdown', (e) => {
  press0 = { x: e.clientX, y: e.clientY, several: !!press0 };
  $('hint').classList.add('gone');
  if (marksOn()) setHot(press0.several ? null : markAt(e));
  if (!pano.view) return;
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  freeFrame();
  pinch = pointers.size === 2 ? { d: spread(), fov: state.fov } : null;
});
canvas.addEventListener('pointermove', (e) => {
  if (state.mode === STACK && !state.busy && e.pointerType === 'mouse' && !e.buttons) {
    const s = pickSheet(e);
    setHover(s ? s.f.name : null);
    canvas.style.cursor = s ? 'pointer' : '';
  } else if (marksOn()) {
    if (press0 ? Math.hypot(e.clientX - press0.x, e.clientY - press0.y) >= 6 : e.pointerType === 'mouse') {
      const k = press0 ? null : markAt(e);  // a drag turns the view and means no mark
      setHot(k, !press0);
      canvas.style.cursor = k ? 'pointer' : '';
    }
  } else if (pano.view && e.pointerType === 'mouse' && !press0) setRing(way.to ? null : ringAt(e));
  const p = pano.view && pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX;
  p.y = e.clientY;
  if (pinch) { zoomPano(pinch.fov * pinch.d / Math.max(1, spread())); return; }
  const k = rad(camera.fov) / H;  // the picture follows the pointer
  pano.yaw += dx * k;
  pano.pitch = THREE.MathUtils.clamp(pano.pitch + dy * k, -1.45, 1.45);
  aimPano();
});
const lift = (e) => { pointers.delete(e.pointerId); pinch = null; };
const isPress = (e) => press0 && !press0.several && Math.hypot(e.clientX - press0.x, e.clientY - press0.y) < 6;
canvas.addEventListener('pointerup', (e) => {
  lift(e);
  if (state.mode === STACK && !state.busy && isPress(e)) {
    const s = pickSheet(e);
    if (s) enterFloor(s.f.name);
  } else if (marksOn() && isPress(e)) {
    const k = markAt(e);
    if (k) enterMark(k);
  } else if (pano.view && !way.to && isPress(e)) {
    const r = ringAt(e);
    if (r) walkTo(r.userData.view);
  }
  setHot(null);
  if (e.isPrimary) press0 = null;
});
canvas.addEventListener('pointercancel', (e) => { lift(e); setHot(null); press0 = null; });
canvas.addEventListener('pointerleave', () => {
  if (state.mode === STACK) setHover(null);
  else setHot(null);
  setRing(null);
});
easeWheel(canvas, () => pano.view || controls.enabled, (px, e) => {
  if (!pano.view) { wheelPart(canvas, px, e); return; }
  freeFrame();
  zoomPano(state.fov * Math.exp(px * 0.0012));
});
// the graphics card's memory was taken away (a phone's page in the background) and is given back
canvas.addEventListener('webglcontextrestored', () => {
  if (models.some((m) => m.root?.visible === false)) { location.reload(); return; }  // one is being made ready (prepare): three.js may never end what it was compiling
  const held = endWay(), room = roomTex;
  finishSwap();
  scene.environment = skyLight();
  roomTex &&= roomLight();
  scene.traverse((o) => { if (room && o.material?.envMap === room) o.material.envMap = roomTex; });
  renderer.shadowMap.needsUpdate = true;
  shadowFor = null;
  way.walk?.rest();
  // what was on the card only is fetched again: the sheets, the floors' own models, a panorama
  for (const [t, get] of sheetPictures) {
    t.image = null;
    get().then(() => { state.dirty = true; }).catch((e) => console.warn('sheet', e));
  }
  for (const m of models) if (m.root && !m.job && !m.base && !m.modes.includes(LANDMARK)) dropModel(m);
  if (floors.has(state.mode)) {
    settleRise();
    show();
    needModel(state.mode);
  }
  if (pano.view) goTo(pano.view, 'cut');
  if (held) release();
  state.dirty = true;
});
// iOS Safari zooms the whole page on a pinch over the controls; the view's own pinch comes by pointers and stays
for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (e) => e.preventDefault());

function pickSheet(e) {
  const r = canvas.getBoundingClientRect();
  raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hit = raycaster.intersectObjects([...sheets.values()].filter((s) => s.g.visible).map((s) => s.slab), false)[0];
  return hit ? sheets.get(hit.object.userData.floor) : null;
}

// ---- the marks on a floor: what a press means, what is pointed at, the way in
const marksOn = () => marks.has(state.mode) && !pano.view && !photo.on && !swap.to && !way.to;
const NAME_UNDER = 9;  // px from a mark's middle down to its name (style.css .pin .name)
const at3 = new V3();
function onScreen(o) {  // where a label stands, px from the stage's corner
  at3.copy(o.position).project(camera);
  return [((at3.x + 1) / 2) * W, ((1 - at3.y) / 2) * H];
}
function nearest(list, x, y, reach) {  // a thumb is wider than a mark: the nearest one within reach; list: [[x, y], it]
  let best = null, d0 = reach;
  for (const [[px, py], it] of list) {
    const d = Math.hypot(x - px, y - py);
    if (d < d0) { d0 = d; best = it; }
  }
  return best;
}
const REACH = touch ? 42 : 22;  // a finger finds one mark to a room, further apart
function markAt(e) {
  const box = stage.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
  const list = marks.get(state.mode);
  const cams = list.filter((k) => k.v && k.o.visible).map((k) => [onScreen(k.o), k]);
  const named = () => list.find((k) => {
    if (!(k.v || k.to) || !k.name || k.name.hidden || !k.o.visible || k.off) return false;
    const r = k.name.getBoundingClientRect();
    return e.clientX > r.left - 8 && e.clientX < r.right + 8 && e.clientY > r.top - 6 && e.clientY < r.bottom + 6;
  });
  const near = nearest(cams, x, y, 13);  // right on a mark, on a room's name, near a mark
  if (near) return near;
  const k = named();
  return k ? k.to ?? k : nearest(cams, x, y, REACH);
}
let hot = null;
function setHot(k, peek = false) {  // the mark under the pointer or the thumb; a mouse is shown what it sees
  if (hot !== k) {
    hot?.el.classList.remove('hot');
    k?.el.classList.add('hot');
    hot = k;
  }
  const on = !!k && peek && !!k.v.thumb;
  const el = $('peek');
  el.classList.toggle('on', on);
  if (!on) return;
  if (el.dataset.view !== `${state.mode} ${k.v.id}`) {
    el.dataset.view = `${state.mode} ${k.v.id}`;
    $('peek-img').src = k.v.thumb;
    $('peek-cap').textContent = k.v.label;
  }
  const [x, y] = onScreen(k.o), w = el.offsetWidth, h = el.offsetHeight;
  const above = y - h - 18 > insets.gap;
  el.style.left = `${THREE.MathUtils.clamp(x - w / 2, insets.gap, W - w - insets.gap)}px`;
  el.style.top = `${above ? y - h - 18 : y + 18}px`;
}
let pressedAt = null;  // where the mark that was picked lies on the screen: its panorama opens from there
function enterMark(k) {
  if (!marksOn()) return;  // its floor is giving way to another
  setHot(null);
  if (k.v.photo) { openPhoto(k.v); return; }
  if (!k.v.pano) { openRender(k.v); return; }
  if (walkable() && rise.k === 1 && !reduceMotion) { diveTo(k.v); return; }
  pressedAt = onScreen(k.o);
  const ring = $('ring');  // stays at the mark until its panorama is there
  ring.style.left = `${pressedAt[0]}px`;
  ring.style.top = `${pressedAt[1]}px`;
  ring.classList.add('on');
  goTo(k.v, 'dive');
}

// ---- a photograph of the building: the camera goes from the mark that was pressed to where it was taken, the model is
// seen as the photograph sees it, and the photograph comes up over it in its own frame, so the building runs on from the
// one into the other. It can be taken off and put back, to hold the two against each other
const photo = { on: null, k: 0, from: null, job: 0 };  // k: how far the way there is gone; from: the view one goes back to
const turned = new THREE.Matrix4();
function photoRect() {  // where the photograph lies on the screen: the whole of it, above the dock
  const { t, b, gap, off, one } = insets, top = t + gap, v = photo.on;
  const w0 = W - 2 * gap, h0 = H - top - b - off - one - gap;
  const h = Math.min(h0, w0 * v.th / v.tw), w = h * v.tw / v.th;
  return { x: (W - w) / 2, y: top + (h0 - h) / 2, w, h };
}
function photoProjection() {  // from the free view's lens and middle to the photograph's
  const r = photoRect(), s = safe(), e = photo.k;
  const lm = boxes.get(LANDMARK);
  camera.near = 0.1;
  camera.far = Math.max(1000, lm ? lm.distanceToPoint(camera.position) + lm.getSize(farSpan).length() : 0);
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.exp(lerp(Math.log(Math.tan(rad(photo.from.fov / 2))), Math.log(photo.on.th * H / r.h), e))));
  camera.setViewOffset(W, H, lerp((s.r - s.l) / 2, W / 2 - (r.x + r.w / 2), e), lerp((s.b - s.t) / 2, H / 2 - (r.y + r.h / 2), e), W, H);
  camera.updateProjectionMatrix();
}
function layPhoto() {
  const r = photoRect(), el = $('photo-img').style;
  [el.left, el.top, el.width, el.height] = [r.x, r.y, r.w, r.h].map((x) => `${x}px`);
}
function showPhoto(on) {
  $('photo-ui').classList.toggle('shown', on);
  $('photo-show').setAttribute('aria-pressed', on);
  $('photo-model').setAttribute('aria-pressed', !on);
  inks();
}
function goPhoto(to, done) {
  const { on: v, from, k } = photo, eye = V(v.pos);
  turned.lookAt(eye, eye.clone().add(V(v.fwd)), UP);
  const q = new THREE.Quaternion().setFromRotationMatrix(turned).multiply(new THREE.Quaternion().setFromAxisAngle(new V3(0, 0, 1), v.roll));
  stop(camAnim);
  camAnim = animate(1500, (x) => {
    photo.k = lerp(k, to, easeIO(x));
    camera.position.lerpVectors(from.pos, eye, photo.k);
    camera.quaternion.slerpQuaternions(from.q, q, photo.k);
  }, () => { camAnim = null; done(); });
}
function openPhoto(v) {
  if (camAnim) { const c = camAnim; stop(c); c.step(1); c.done?.(); }
  Object.assign(photo, { on: v, k: 0, from: { pos: camera.position.clone(), q: camera.quaternion.clone(), fov: state.fov } });
  controls.enabled = false;
  const img = $('photo-img'), job = ++photo.job;
  img.src = v.img;
  img.alt = `${v.label}の写真`;
  const here = img.decode().catch((e) => console.warn('photo', e));
  $('photo-title').textContent = v.label;
  $('hint').classList.add('gone');
  show();
  renderUi();
  layPhoto();
  showPhoto(false);
  goPhoto(1, () => here.then(() => { if (photo.job === job) showPhoto(true); }));
}
function closePhoto() {
  if (!photo.on) return;
  photo.job++;
  showPhoto(false);
  goPhoto(0, leavePhoto);
}
function leavePhoto() {  // back in the free view, at once
  if (!photo.on) return;
  photo.job++;
  stop(camAnim);
  camAnim = null;
  camera.position.copy(photo.from.pos);
  camera.quaternion.copy(photo.from.q);
  photo.on = null;
  controls.enabled = true;
  controls.update();
  applyProjection();
  show();
  renderUi();
}
const sight = new THREE.Ray(), struck = new V3();
function hideBehind() {  // a mark the building stands before is not shown: it would seem to lie on the wall
  if (photo.on) return;
  for (const { o } of marks.get(EXTERIOR) ?? []) {
    sight.origin.copy(camera.position);
    sight.direction.subVectors(o.position, camera.position).normalize();
    const hit = sight.intersectBox(all, struck);
    o.visible = !(hit && struck.distanceTo(camera.position) < o.position.distanceTo(camera.position));
    o.element.style.visibility = o.visible ? '' : 'hidden';
  }
}

function draw() {
  if (pano.ready && !way.lay) renderer.render(panoScene, camera);
  else if (pano.view) renderer.clear();  // the panorama is on its way (the last view is held over it), or one walks
  else if (state.mode === STACK) renderer.render(stackScene, camera);
  else {
    if (mapOn()) {  // the map first, the scene over it
      renderer.render(mapScene, camera);
      renderer.autoClear = false;
    }
    composer.render();
    renderer.autoClear = true;
    if (floors.has(state.mode)) {  // the plan lying flat and the drawing on top, after the tone mapping
      renderer.autoClear = false;
      renderer.render(overlayScene, camera);
      renderer.autoClear = true;
    }
  }
  way.lay?.();
}

// ---- motion. Views of one place turn about it (3D / Top: the plan tilts up into the floor and back); from floor to
// floor the building moves, not the camera (goFloor); the stack moves its sheets; into a room, from room to room and to
// where a photograph of the outside was taken one goes oneself (diveTo, walkTo, goPhoto). Nothing else flies through the
// building: other changes dissolve, the old frame leaving the way the new place lies (in, out, up a storey, down a storey)
const anims = new Set();
function animate(ms, step, done, delay = 0) {
  const a = { t0: performance.now() + delay, ms: reduceMotion ? 0 : ms, step, done };
  anims.add(a);
  state.dirty = true;
  return a;
}
function stop(a) { if (a) anims.delete(a); }
function tick(now) {
  for (const a of [...anims]) {
    const k = a.ms ? THREE.MathUtils.clamp((now - a.t0) / a.ms, 0, 1) : 1;
    a.step(k);
    if (k >= 1 && anims.has(a)) {
      anims.delete(a);
      a.done?.();
    }
  }
}

let camAnim = null;
function morphTo(pose, ms) {
  // about the target, the frame's size kept while the lens changes: from the oblique view to the plan the camera
  // rises over the floor and the perspective flattens out
  const t0 = controls.target.clone(), t1 = pose.target.clone();
  const s0 = new THREE.Spherical().setFromVector3(camera.position.clone().sub(t0));
  const s1 = new THREE.Spherical().setFromVector3(pose.pos.clone().sub(t1));
  const f0 = state.fov, f1 = pose.fov;
  const r0 = s0.radius * Math.sin(fitAngle(f0)), r1 = s1.radius * Math.sin(fitAngle(f1));
  let dth = s1.theta - s0.theta;
  dth = ((dth + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  stop(camAnim);
  controls.enabled = false;
  const sph = new THREE.Spherical();
  camAnim = animate(ms, (k) => {
    const e = easeIO(k);
    const fov = Math.exp(lerp(Math.log(f0), Math.log(f1), e));
    const tg = t0.clone().lerp(t1, e);
    sph.set(lerp(r0, r1, e) / Math.sin(fitAngle(fov)), lerp(s0.phi, s1.phi, e), s0.theta + dth * e);
    camera.position.copy(tg).add(new V3().setFromSpherical(sph));
    controls.target.copy(tg);
    camera.up.set(0, 1, 0);
    camera.lookAt(tg);
    state.fov = fov;
  }, () => {
    camAnim = null;
    controls.enabled = !pano.view;
    controls.update();
  });
}

const fade = $('fade');
// how the old frame leaves: in, out, up or down a storey; into the mark a panorama is opened from, back into it
const FADES = { plain: 'none', in: 'scale(1.04)', out: 'scale(0.97)', dive: 'scale(1.3)', leave: 'scale(0.9)',
  up: 'translateY(5%)', down: 'translateY(-5%)' };
let quietTimer = 0;
let fadeJob = 0;
function snap() {  // what the canvas shows now, onto the fade canvas, which takes no transition yet
  draw();  // read back before the browser presents it
  const src = renderer.domElement;
  fade.width = src.width;
  fade.height = src.height;
  const ctx = fade.getContext('2d');
  ctx.clearRect(0, 0, fade.width, fade.height);
  ctx.drawImage(src, 0, 0);
  fadeJob++;
  fade.style.transition = 'none';
  fade.style.transform = 'none';
}
function hold() {  // the frame as it is now stays over the view until release()
  snap();
  fade.style.opacity = '1';
  clearTimeout(quietTimer);
  labelsEl.classList.add('quiet');
}
function release(kind = 'plain', from = null) {  // from: the point of the screen it grows out of or goes into
  // the new frame is drawn first (it can be a heavy one: a new shadow map, a model's first draw) while the old one
  // still covers it; only then does the old one give way, so the motion never stalls halfway
  const job = fadeJob;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (job !== fadeJob) return;
    fade.style.transition = '';
    fade.style.transformOrigin = from ? `${from[0]}px ${from[1]}px` : '';
    fade.style.opacity = '0';
    fade.style.transform = FADES[kind] || 'none';
    $('ring').classList.remove('on');
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => labelsEl.classList.remove('quiet'), 260);
  }));
}

function goTo(view, kind = 'plain', mode = null, set = undefined) {
  leavePhoto();
  const held = endWay();
  finishSwap();
  mode ??= state.mode;
  const was = state.view;
  const morph = kind === 'morph' && !held && mode === state.mode && !pano.view && was && was.kind && view.kind && !reduceMotion;
  const fadeOn = state.ready && !reduceMotion && !morph && kind !== 'cut';
  if (fadeOn && !held) hold();  // the frame as it is, before anything changes
  setHot(null);
  state.mode = mode;
  state.view = view;
  state.moved = false;
  keepLayout(mode);
  if (view.kind === 'oblique' || view.kind === 'top') state.backId = view.id;  // where a panorama goes back to
  goes($('render-view'), { opacity: 0 });
  closePano();
  if (!view.pano) way.walk?.rest();
  if (!morph) settleRise();
  if (view.kind) {
    state.frame = null;
    const pose = overview(view);
    if (morph) morphTo(pose, 850);
    else {
      stop(camAnim);
      camAnim = null;
      controls.enabled = true;
      state.fov = pose.fov;
      camera.position.copy(pose.pos);
      camera.up.set(0, 1, 0);
      controls.target.copy(pose.target);
      controls.update();
    }
  } else {
    stop(camAnim);
    camAnim = null;
    const pos = V(view.pos);
    camera.position.copy(pos);
    controls.target.copy(pos.clone().add(V(view.fwd).normalize()));
    state.frame = { tw: view.tw, th: view.th, ox: view.ox, oy: view.oy };
    controls.update();
  }
  applyProjection();
  show();
  if (view.pano) openPano(view, kind, set);  // released when its preview is in
  else if (fadeOn) {
    const from = kind === 'leave' && (marks.get(mode)?.find((k) => k.v?.id === was.id)
      ?? marks.get(mode)?.find((k) => k.v && k.v.room === was.room));
    camera.updateMatrixWorld();
    release(kind === 'morph' ? 'plain' : kind, from ? onScreen(from.o) : null);
  }
  hint(pano.view ? HINT_PANO : state.mode === STACK ? HINT_STACK : floors.has(state.mode) ? floorHint() : marks.has(EXTERIOR) ? HINT_PHOTO : HINT,
    view.kind === 'oblique' || view.kind === STACK);
  renderUi();
}

controls.addEventListener('start', () => {
  $('hint').classList.add('gone');
  state.moved = true;  // the visitor's own view from now on: a new screen shape leaves it as it is
});

// ---- from one floor to another, or to another layout of the same storey. The camera keeps where it stands over the
// floor; the building moves: the model lies down into its plan, the plans change places (the floor above comes from
// above; a proposal comes up in the same place, so its walls are seen to differ), and the new floor stands up out of
// its plan as soon as its model is ready. Only the model lying down and getting up costs more than two pictures, and
// nothing is waited for before the first movement. A floor without a plan or a model of its own dissolves
const swap = { to: null, jobs: [] };  // to: the floor on its way; state.mode becomes it once the old model lies flat
const DRIFT = 2.4;  // m a plan moves while it comes or goes

function settleRise() {  // the floor shown as it stands when nothing moves
  stop(rise.job);
  rise.job = null;
  rise.closing = false;
  const f = floors.get(state.mode);
  for (const x of flats.values()) Object.assign(x, { a: 0, y: 0 });
  if (stands(f)) flatOf(f).a = 1;
  setRise(stands(f) && !ready(f.name) ? 0 : 1);
}
function finishSwap() {  // something else was asked for meanwhile: the floor on its way is there at once
  if (!swap.to) return;
  stop(rise.job);
  swap.jobs.forEach(stop);
  if (state.mode !== swap.to) land();
  swap.to = null;
  labelsEl.classList.remove('quiet');
  settleRise();
  show();
  dropOthers();
}

function goFloor(name, at = {}) {  // at.once: no motion between the floors (the checks)
  if (name === (swap.to ?? state.mode) && !pano.view) return;
  const f = floors.get(name), was = floors.get(state.mode);
  keepLayout(name);
  if (storeyOf(name) !== storeyOf(state.mode)) openPart(null);  // from one layout to the next they stay on hand
  setHot(null);
  if (at.once || reduceMotion || pano.view || !stands(was) || !stands(f) || !flatOf(was).there) {
    needModel(name);
    limits(name);
    goTo(viewsFor(name)[0], at.once ? 'cut' : was ? (f.elev > was.elev ? 'up' : 'down') : 'in', name);
    setBlend(BLEND);
    setOverlay(f);
    standUp();
    return;
  }
  if (endWay()) release();
  if (camAnim) { const c = camAnim; stop(c); c.step(1); c.done?.(); }  // it turns to a place on the floor being left
  flatOf(f);
  swap.jobs.forEach(stop);
  swap.to = name;
  clearTimeout(quietTimer);
  labelsEl.classList.add('quiet');
  needModel(name);
  markPlace();
  lieDown(() => {
    land();
    dropOthers();
    const leaving = [...flats.values()].filter((x) => x.f !== f && x.a > 0);
    const comes = flatOf(f), same = f.elev === was.elev, way = Math.sign(f.elev - was.elev);
    const from = leaving.map((x) => [x, x.a, x.y]), a0 = comes.a, y0 = comes.a ? comes.y : way * DRIFT;
    swap.jobs = [animate(same ? 380 : 340, (k) => {
      const e = same ? easeIO(k) : easeOut(k);
      comes.a = lerp(a0, 1, Math.min(1, e * 1.2));
      comes.y = lerp(y0, 0, e);
      for (const [x, a, y] of from) Object.assign(x, { a: a * (1 - e), y: lerp(y, -way * DRIFT, e) });
      layFlats();
    }, () => {
      swap.to = null;
      swap.jobs = [];
      labelRenderer.render(labelScene, camera);
      declutter(true);
      labelsEl.classList.remove('quiet');
      standUp();
    })];
  });
}
function land() {  // the place shown becomes the floor on its way, seen from the same side
  const was = floors.get(state.mode), f = floors.get(swap.to);
  const up = f.elev - was.elev;
  camera.position.y += up;
  controls.target.y += up;
  const id = state.view.id;
  state.mode = f.name;
  state.view = viewsFor(f.name).find((v) => v.id === id) ?? viewsFor(f.name)[0];
  limits(f.name);
  if (up) setBlend(BLEND);  // another layout of the storey keeps the drawing as it is
  setOverlay(f);
  setRise(0);
  show();
  hint(floorHint(), true);
  renderUi();
}
function lieDown(done) {
  stop(rise.job);
  rise.closing = false;
  const k0 = rise.k, u = overlay.material.uniforms.fade, u0 = u.value;
  if (stands(floors.get(state.mode)) && !flatOf(floors.get(state.mode)).a) flatOf(floors.get(state.mode)).a = 1;
  rise.job = animate(240 * k0, (k) => {
    setRise(k0 * (1 - easeIO(k)));
    u.value = u0 * (1 - k);  // its drawing goes with it
  }, () => {
    rise.job = null;
    show();
    done();
  });
}
let rising = 0;
function standUp() {  // out of its plan, once its model is ready
  const f = floors.get(state.mode);
  if (!stands(f) || !ready(f.name) || swap.to || state.busy || pano.view || rise.k === 1 || rise.job) return;
  stackLight.shadow.map?.dispose();  // 32 MB, made again when the stack is next drawn
  // drawn once as it will stand, with its shadows, and at once again as it lies: the first drawing is the heavy one,
  // and it falls before anything moves
  const k0 = rise.k, job = ++rising, name = f.name;
  setRise(1);
  show();
  applyProjection();
  draw();
  setRise(k0);
  draw();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (job !== rising || state.mode !== name || swap.to || pano.view || rise.job || rise.k !== k0) return;
    rise.job = animate(680, (k) => setRise(lerp(k0, 1, easeOut(k))), () => { rise.job = null; });
  }));
}

function toExterior() {
  if (state.busy || state.mode === EXTERIOR) return;
  finishSwap();
  setHover(null);
  openPart(null);
  const ext = viewsFor(EXTERIOR)[0];
  const done = (kind) => {
    limits(EXTERIOR);
    goTo(ext, kind, EXTERIOR);
    setOverlay(null);
    stackLight.shadow.map?.dispose();  // as in standUp()
  };
  if (state.mode !== STACK || reduceMotion) { done('out'); return; }
  // from the stack, the way in run backwards: the floors close back into the building's height and fade while the
  // building comes up over them. The building is drawn once first, into the fade canvas (its first frame is the
  // heavy one: it costs a moment before anything moves, not a stall halfway), then shown over the closing stack;
  // at the end the live view takes over from that same picture
  state.busy = true;
  const keep = { pos: camera.position.clone(), tgt: controls.target.clone(), fov: state.fov, view: state.view };
  const pose = overview(ext, EXTERIOR);
  state.mode = EXTERIOR;
  state.view = ext;
  state.fov = pose.fov;
  camera.position.copy(pose.pos);
  controls.target.copy(pose.target);
  camera.lookAt(pose.target);
  applyProjection();
  show();
  snap();
  fade.style.opacity = '0';
  state.mode = STACK;
  state.view = keep.view;
  state.fov = keep.fov;
  camera.position.copy(keep.pos);
  controls.target.copy(keep.tgt);
  camera.lookAt(keep.tgt);
  applyProjection();
  show();
  $('go-exterior').setAttribute('aria-pressed', true);
  $('go-stack').setAttribute('aria-pressed', false);
  inks();
  for (const s of sheets.values()) {
    const y0 = s.g.position.y;
    animate(640, (k) => {
      const e = easeIO(k);
      s.g.position.y = lerp(y0, s.low, e);
      setSheetFade(s, 1 - easeIn(k));  // gone by the time the live view takes over: nothing pops away
    }, null, (sheets.size - 1 - s.i) * 35);
  }
  animate(760, (k) => { fade.style.opacity = easeIO(k); }, () => {
    state.busy = false;
    done('cut');  // the same picture as the one over it
    fade.style.opacity = '0';
    resetSheets(1);
  }, 120);
}

function resetSheets(fade = 1) {
  for (const s of sheets.values()) {
    s.g.position.copy(s.home);
    s.g.quaternion.identity();
    s.lift = 0;
    setOrder(s, s.i * 10);
    setSheetFade(s, fade);
  }
}

function toStack() {
  if (state.busy || rise.closing || state.mode === STACK) return;
  const held = endWay();
  finishSwap();
  openPart(null);
  setHot(null);
  const from = state.mode;
  const f = floors.get(from);
  if (stands(f) && !pano.view && rise.k > 0 && !reduceMotion) {  // its model lies down into the plan first
    if (held) release();
    lieDown(() => { rise.closing = false; toStack(); });
    rise.closing = true;  // another place picked meanwhile takes over (settleRise, lieDown)
    return;
  }
  const s = f && !pano.view ? sheets.get(storeyOf(from)) : null;
  const camF = camera.clone();
  camF.updateMatrixWorld();
  if (!held) hold();
  closePano();
  way.walk?.rest();
  goes($('render-view'), { opacity: 0 });
  state.mode = STACK;
  state.view = viewsFor(STACK)[0];
  state.moved = false;
  state.frame = null;
  limits(STACK);
  setOverlay(null);
  stop(camAnim);
  camAnim = null;
  const pose = stackPose();
  state.fov = pose.fov;
  camera.position.copy(pose.pos);
  camera.up.set(0, 1, 0);
  controls.target.copy(pose.target);
  controls.enabled = true;
  controls.update();
  applyProjection();
  camera.updateMatrixWorld();
  if (from === EXTERIOR) setBlend(BLEND);
  stackPlans();
  stackDrawings();
  resetSheets(0);
  state.busy = !reduceMotion;
  if (s) {
    // from a floor: its sheet starts where the floor's plan lay on the screen and settles into the stack
    const R = new THREE.Matrix4().makeTranslation(s.home.x, f.elev + rise.k * CLIP_AT, s.home.z);
    const M = camera.matrixWorld.clone().multiply(camF.matrixWorldInverse).multiply(R);
    const p0 = new V3(), q0 = new THREE.Quaternion();
    M.decompose(p0, q0, new V3());
    setOrder(s, 100);
    s.g.position.copy(p0);
    s.g.quaternion.copy(q0);
    setSheetFade(s, 1);
    s.tag.element.style.opacity = 0;
    animate(780, (k) => {
      const e = easeIO(k);
      s.g.position.lerpVectors(p0, s.home, e);
      s.g.quaternion.slerpQuaternions(q0, new THREE.Quaternion(), e);
      s.tag.element.style.opacity = Math.max(0, k * 2 - 1);
    }, () => setOrder(s, s.i * 10), 120);
    for (const o of sheets.values()) {
      if (o === s) continue;
      const dir = Math.sign(o.i - s.i);
      animate(620, (k) => {
        const e = easeOut(k);
        o.g.position.y = o.home.y + dir * 6 * (1 - e);
        setSheetFade(o, e);
      }, null, 260 + Math.abs(o.i - s.i) * 60);
    }
  } else {
    // from the building: the floors open out of it
    for (const o of sheets.values()) {
      animate(900, (k) => {
        const e = easeOut(k);
        o.g.position.y = lerp(o.low, o.home.y, e);
        setSheetFade(o, Math.min(1, k * 2.2));
      }, null, 80 + o.i * 55);
    }
  }
  animate(1300, () => {}, () => { state.busy = false; resetSheets(1); });
  show();
  release(s ? 'plain' : 'out');
  hint(HINT_STACK, true);
  renderUi();
}

function enterFloor(storey) {
  if (state.busy) return;
  const name = layoutFor(storey);
  const s = sheets.get(storey), f = floors.get(name);
  if (!s || reduceMotion || state.mode !== STACK) { goFloor(name); return; }
  openPart(null);
  state.busy = true;
  needModel(name);
  setHover(null);
  canvas.style.cursor = '';
  // the floor's view, and where its plan lies in it: the sheet goes there, seen from here
  const pose = overview(viewsFor(name)[0], name);
  const camF = new THREE.PerspectiveCamera(pose.fov, W / H, 0.1, 1000);
  camF.position.copy(pose.pos);
  camF.lookAt(pose.target);
  camF.updateMatrixWorld();
  camera.updateMatrixWorld();
  const R = new THREE.Matrix4().makeTranslation(s.home.x, f.elev + (stands(f) ? 0 : CLIP_AT), s.home.z);
  const M = camera.matrixWorld.clone().multiply(camF.matrixWorldInverse).multiply(R);
  const p1 = new V3(), q1 = new THREE.Quaternion();
  M.decompose(p1, q1, new V3());
  const p0 = s.g.position.clone(), q0 = s.g.quaternion.clone();
  setOrder(s, 100);
  s.tag.element.style.opacity = 0;
  for (const o of sheets.values()) {
    if (o === s) continue;
    const dir = Math.sign(o.i - s.i), y0 = o.g.position.y;
    animate(520, (k) => {
      const e = easeIn(k);
      o.g.position.y = y0 + dir * 7 * e;
      setSheetFade(o, 1 - e);
    }, null, Math.abs(o.i - s.i) * 40);
  }
  animate(820, (k) => {
    const e = easeIO(k);
    s.g.position.lerpVectors(p0, p1, e);
    s.g.quaternion.slerpQuaternions(q0, q1, e);
  }, () => {
    // the sheet lies where the floor's plan will be: the floor takes over
    state.busy = false;
    goFloorFromSheet(name);
  }, 60);
}

function goFloorFromSheet(name) {
  hold();
  state.mode = name;
  settleRise();
  if (stands(floors.get(name))) setRise(0);  // from the stack a floor always stands up out of its sheet
  limits(name);
  setBlend(BLEND);
  setOverlay(floors.get(name));
  const v = viewsFor(name)[0];
  state.view = v;
  state.moved = false;
  state.frame = null;
  const pose = overview(v);
  state.fov = pose.fov;
  camera.position.copy(pose.pos);
  camera.up.set(0, 1, 0);
  controls.target.copy(pose.target);
  controls.update();
  applyProjection();
  show();
  resetSheets(1);
  release('plain');
  hint(floorHint(), true);
  renderUi();
  setTimeout(standUp, 320);  // once the sheet's card has gone
}

// hovering a floor anywhere (a sheet, its name, the dock's list) shows it everywhere; in the stack
// its sheet rises a little, and its model starts on its way
let prefetch = 0;
function setHover(name) {
  if (state.hover === name) return;
  state.hover = name;
  for (const el of document.querySelectorAll('[data-floor]')) el.classList.toggle('hot', el.dataset.floor === name);
  for (const s of sheets.values()) {
    s.tag.element.classList.toggle('hot', s.f.name === name);
    if (state.mode !== STACK || state.busy) continue;
    const to = s.f.name === name ? 1 : 0;
    if (s.lift === to) continue;
    stop(s.liftJob);
    const l0 = s.lift;
    s.liftJob = animate(380, (k) => {
      s.lift = lerp(l0, to, easeOut(k));
      s.g.position.y = s.home.y + s.lift * 0.7;
    });
  }
  clearTimeout(prefetch);
  if (name && state.mode === STACK) {
    prefetch = setTimeout(() => {  // the floor opens with its drawing over it: both on their way
      const to = layoutFor(name);
      if (!ONE_FLOOR) needModel(to);  // a phone keeps only the floor picked
      if (floors.get(to).drawing) drawingTex(floors.get(to), BIG);
    }, 250);
  }
}

// ---- UI
function svg(tag, attrs, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent.appendChild(e);
  return e;
}
function html(tag, props, parent) {
  const e = Object.assign(document.createElement(tag), props);
  parent.appendChild(e);
  return e;
}
function hint(text, again = false) {
  if ($('hint').textContent !== text) appear($('hint'), 260);
  $('hint').textContent = text;
  if (again) $('hint').classList.remove('gone');
}
function thumbImg(src, parent) {  // a picture that comes in rather than pops
  const img = html('img', { src, alt: '', loading: 'lazy', decoding: 'async' }, parent);
  if (!img.complete) {
    img.dataset.wait = '';
    img.addEventListener('load', () => delete img.dataset.wait, { once: true });
  }
  return img;
}
function setMode(mode) {  // for the checks (?debug) and any caller: no waiting on the stack's motion
  if (mode === STACK) toStack();
  else if (mode === EXTERIOR) toExterior();
  else goFloor(mode, { once: true });
}

function pickFloor(storey) {
  if (state.mode === STACK) enterFloor(storey);
  else if (storey !== storeyOf(swap.to ?? state.mode)) goFloor(layoutFor(storey));
  else if (own(state.mode)?.failed) needModel(state.mode);  // its model failed: picking the floor again fetches it again
}

// a floor's own model, fetched on the first visit; the floor stands up in it when it is ready. On a phone (ONE_FLOOR)
// the floor picked last is the one kept: the one before goes once the frame that still shows it has been held (goTo()
// holds it after this), and a floor picked while another is on its way waits for it
let wanted = null;  // ONE_FLOOR: the model of the floor picked last
function needModel(mode) {
  const m = own(mode);
  if (!m) return;
  if (ONE_FLOOR) {
    wanted = m;
    requestAnimationFrame(dropOthers);
  }
  if (!m.root && !m.job) {  // not yet, or picked again after a failure: fetched again
    m.failed = false;
    m.got = 0;
  }
  startModel(m);
}
function startModel(m) {
  if (m.root || m.job || (ONE_FLOOR && models.some((o) => o.job))) return;
  m.job = fetchModel(m, (b) => { m.got = b; fetchStatus(); })
    .then(async (root) => {
      if (ONE_FLOOR && m !== wanted) { free(root); return; }  // another floor was picked while it came
      await addModel(m, root);
      for (const t of await prepare(root)) t.source.data?.close?.();  // the graphics card has them: 90 MB a floor (webglcontextrestored)
      if (ONE_FLOOR && m !== wanted) { dropModel(m); return; }
      m.ready = true;
      root.visible = true;
      show();
      standUp();
      shapesOf(m);
    })
    .catch((e) => {
      m.failed = true;
      console.warn(e);
      if (m.modes.includes(state.mode) && !swap.to) { settleRise(); show(); }  // the white model in its place
    })
    .finally(() => {
      m.job = null;
      fetchStatus();
      if (ONE_FLOOR && !wanted.root && !wanted.failed) startModel(wanted);  // the floor waiting its turn
    });
  fetchStatus();
}
// the shapes of a floor's rooms, for walk.js: camera -> {solid, mirror, outside, panes: geometries}, one for the cameras of a
// room. Without them a panorama opens as a picture does
async function shapesOf(m) {
  const mine = m.root;
  if (m.shape) try {
    const root = await unpack(take(`${m.shape.file}?v=${m.shape.v}`)), rooms = new Map();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const { views, kind } = o.userData.views ? o.userData : o.parent.userData;
      const room = rooms.get(views[0]) ?? { solid: [], mirror: [], outside: [], panes: [] };
      room[kind].push(o.geometry);
      for (const v of views) rooms.set(v, room);
    });
    if (m.root === mine) m.rooms = rooms;
  } catch (e) { console.warn('shapes', e); }
  if (m.root !== mine || !m.modes.includes(state.mode)) return;  // one is on another floor by now
  if (walkable()) walker(walkable());  // its shaders, before the first step
  if (pano.view) lookRound();
}
function dropOthers() {
  if (!ONE_FLOOR || (swap.to && state.mode !== swap.to)) return;  // the one before is still lying down
  for (const m of models) {  // one still being made ready goes when that is done (startModel)
    if (m.root && !m.job && m !== wanted && !m.base && !m.modes.includes(LANDMARK)) dropModel(m);
  }
  state.dirty = true;
}
function dropModel(m) {
  const mine = new Set();
  m.root.traverse((o) => mine.add(o));
  for (const nodes of groups.values()) {
    for (let i = nodes.length - 1; i >= 0; i--) if (mine.has(nodes[i])) nodes.splice(i, 1);
  }
  scene.remove(m.root);
  way.walk?.off(m.root);
  for (const room of new Set(m.rooms?.values())) for (const g of Object.values(room).flat()) g.dispose();
  m.rooms = null;
  free(m.root);
  m.root = null;
  m.ready = false;
}
// everything a floor's own model holds: no other model shares it (each load makes its own textures) but the section
// fill; the pictures decoded for its textures are closed too
function free(root) {
  const geos = new Set(), mats = new Set(), texs = new Set();
  root.traverse((o) => {
    if (o.geometry) geos.add(o.geometry);
    for (const x of o.material ? [].concat(o.material) : []) if (x !== sectionFill) mats.add(x);
  });
  for (const x of mats) for (const v of Object.values(x)) if (v?.isTexture) texs.add(v);
  geos.forEach((g) => g.dispose());
  mats.forEach((x) => x.dispose());
  for (const t of texs) {
    t.dispose();
    t.source.data?.close?.();  // an ImageBitmap (GLTFLoader's on most browsers); a picture element is left to the browser
  }
}

function fetchStatus() {
  const m = own(state.mode);
  const on = !!m && !m.ready && (!!m.job || m.failed || m === wanted) && !pano.view;  // the wanted one may be waiting
  if (on) come($('fetch'), { opacity: 0 }, 300, 400);  // a model that is there at once says nothing
  else goes($('fetch'), { opacity: 0 });
  if (!on) return;
  $('fetch').classList.toggle('failed', m.failed);
  if (!m.failed) {
    $('fetch-bar').style.transform = `scaleX(${Math.min(1, m.got / m.bytes)})`;
    $('fetch-text').textContent = `内装・家具を読み込み中　${(m.got / 1e6).toFixed(1)} / ${(m.bytes / 1e6).toFixed(1)} MB`;
  } else {
    $('fetch-text').textContent = '内装・家具を読み込めませんでした。階をもう一度選ぶと読み込み直します';
  }
}

// ---- the dock (index.html, style.css): the one place for every key. What the data makes many (the floors, a floor's
// layouts) has one key there, of one size, that names what is shown and opens the list of them; only keys whose number is
// fixed stand in the dock themselves. A building of thirty floors has the same dock as one of five
const PARTS = ['floors', 'plans', 'info'];
let opened = null;  // the one of them that is open
function openPart(name) {
  opened = opened === name ? null : name;
  for (const b of document.querySelectorAll('[data-opens]')) b.setAttribute('aria-expanded', b.dataset.opens === opened);
  $('dock').classList.toggle('opened', !!opened);
  setParts();
}
// the screen one is on: its keys, and nothing left open from the one before
const planOpen = () => $('app').classList.contains('plan-open');
const screenNow = () => (isUp($('pair')) ? 'pair' : isUp($('render-view')) ? 'render' : planOpen() ? 'plan' : photo.on ? 'photo' : pano.view ? 'pano' : 'view');
function showKeys() {
  const dock = $('dock'), now = screenNow(), was = dock.dataset.keys;
  if (was === now) return;
  const skin = $('skin'), from = skin.getBoundingClientRect(), old = $(`keys-${was}`), { width: w, height: h } = old.getBoundingClientRect();
  dock.dataset.keys = now;
  opened = null;
  openPart(null);
  // the keys before go out, then the new ones come in: never one over the other. The paper under them grows at once, and
  // shrinks when nothing stands on it any more
  goes(old, { opacity: 0 }, 100);
  if (old.going) Object.assign(old.style, { width: `${w}px`, height: `${h}px`, left: `calc(50% - ${w / 2}px)` });
  come($(`keys-${now}`), { opacity: 0 }, 180, 80);
  inks(true);
  const to = dock.getBoundingClientRect();
  skin.motion?.cancel();
  if (still()) return;
  const lies = (r) => (wide() ? { top: `${r.top - to.top}px`, left: `${r.left - to.left}px`, right: `${to.right - r.right}px` } : { transform: `translateY(${r.top - to.top}px)` });
  skin.motion = skin.animate([lies(from), lies(to)], { duration: 260, delay: to.top > from.top ? 60 : 0, easing: EASE, fill: 'backwards' });
}

function setParts() {  // what is opened, in the drawer behind the keys; on a wide screen the floors are a slip over their key
  if (opened === 'plans') layoutCards();
  if (opened === 'floors') markFloors();
  for (const k of PARTS) {
    const e = $(`part-${k}`), away = wide() && k === 'floors' ? { opacity: 0, transform: 'translateY(10px) scale(0.97)' } : DOWN;
    if (k === opened) come(e, away); else goes(e, away);
  }
  if (opened === 'floors') {
    const list = $('part-floors'), on = list.querySelector('[aria-current="true"]')?.parentNode;
    list.scrollTop = on ? on.offsetTop - (list.clientHeight - on.offsetHeight) / 2 : 0;  // where one is, in the middle
  }
  $('above').style.translate = `0 ${opened && !(wide() && opened === 'floors') ? 18 - $(`part-${opened}`).offsetHeight : 0}px`;  // .drawer --tuck
}
function inks(at_once = false) {
  slideInk($('where'), $('where').querySelector('.w[aria-pressed="true"], .step:not(.none) .now'), at_once);
  slideInk($('how'), $('how').querySelector('#see-all[aria-pressed="true"]:not([hidden], .going), #see-top[aria-pressed="true"]:not([hidden], .going)'), at_once);
  slideInk($('keys-photo'), $('keys-photo').querySelector('[aria-pressed="true"]'), at_once);
}
// other words on a key. Between floors they roll like the marks on a rule: the new ones in from where the floor lies
// (-1 above, 1 below), the ones before out on the other side
function say(el, words, way = 0) {
  const was = el.textContent;
  if (was === words) return;
  el.textContent = words;
  for (const x of el.parentNode.querySelectorAll('.old')) x.remove();
  if (still() || !el.parentNode.offsetWidth) return;
  if (way && was) {
    const s = getComputedStyle(el), old = html('i', { className: 'old', textContent: was }, el.parentNode);
    Object.assign(old.style, { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight });
    el.after(old);
    old.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${way * -110}%)` }], { duration: 110, easing: 'ease-in', fill: 'forwards' }).onfinish = () => old.remove();
  }
  el.animate([{ opacity: 0, transform: `translateY(${way * 110}%)` }, { opacity: 1, transform: 'none' }], { duration: 210, delay: way ? 60 : 0, easing: EASE, fill: 'backwards' });
}

const ALL = data.floors.map((f) => f.name);  // from the bottom up
function setStep(el, names, now) {  // the key of the floor shown (now: null where none is), those next to it at its sides
  const [down, key, up] = el.children, i = names.indexOf(now), way = now && el.at !== undefined && el.at >= 0 ? Math.sign(el.at - i) : 0;
  el.at = i;
  el.classList.toggle('none', !now);
  key.querySelector('small').textContent = now || names.length < 2 ? '' : `${names[0]}〜${names.at(-1)}`;
  say(key.querySelector('b'), now ?? '階を選ぶ', way);
  for (const [b, to] of [[down, names[i - 1]], [up, now ? names[i + 1] : undefined]]) {
    b.disabled = !to;
    b.dataset.to = to ?? '';
    say(b.querySelector('span'), to ?? '', way);
  }
}
function toFloor(storey) {
  openPart(null);
  if (planOpen()) planTo(planNav.storeys.indexOf(storey));
  else pickFloor(storey);
}
function buildFloors() {  // the list of them, from the top down as on a section
  const ul = $('part-floors');
  for (const f of [...data.floors].reverse()) {
    const s = floorStats(f), alts = layoutsOf(f.name).length - 1;
    const b = html('button', { type: 'button', className: `floor-row ${f.staged ? 'staged' : 'white'}` }, html('li', {}, ul));
    b.dataset.floor = f.name;
    html('b', { textContent: f.name }, b);
    html('small', { textContent: `${f.staged ? '' : '躯体のみ（内装前）　'}部屋 ${s.rooms}　CG画像 ${s.shots}` }, b);
    if (alts) html('i', { textContent: `提案 ${alts}案` }, b);
    b.addEventListener('click', () => toFloor(f.name));
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') setHover(f.name); });
    b.addEventListener('pointerleave', () => setHover(null));
    b.addEventListener('focus', () => setHover(f.name));
    b.addEventListener('blur', () => setHover(null));
  }
  for (const el of [$('step'), $('ps-step')]) for (const b of [el.children[0], el.children[2]]) b.addEventListener('click', () => toFloor(b.dataset.to));
}
function markFloors() {  // on the plan over a panorama: the floor whose plan shows, and the one the panorama is on
  const plan = planOpen(), here = storeyOf(swap.to ?? state.mode), on = plan ? planNav.storeys[planNav.key] : here;
  for (const b of $('part-floors').querySelectorAll('button')) {
    const n = b.dataset.floor;
    b.setAttribute('aria-current', n === on);
    b.classList.toggle('here', plan && n === here);
    b.parentNode.hidden = plan && !planNav.storeys.includes(n);
  }
}
// what each layout of the floor looked at is about; pressed, it is shown. From a floor also what the visitor can do with them
function layoutCards() {
  const plan = planOpen(), storey = plan ? planNav.storeys[planNav.key] : storeyOf(state.mode), ul = $('p-cards'), key = `${plan} ${storey}`;
  const list = layoutsOf(storey);
  $('plans-title').textContent = `${storey} のプラン`;
  $('pair-open').hidden = plan || list.length < 2;
  $('try-open').hidden = plan || !(data.edit || []).includes(swap.to ?? state.mode);
  if (ul.dataset.for !== key) {
    ul.dataset.for = key;
    ul.replaceChildren();
    ul.scrollLeft = 0;
    appear(ul);
    for (const x of list) {
      const b = html('button', { type: 'button', className: 'card' }, html('li', { className: 'short' }, ul));
      b.dataset.layout = x.name;
      if (x.plan) thumbImg(x.plan.img, html('span', { className: 'card-plan' }, b));
      html('b', { textContent: layoutName(x) }, html('span', { className: 'card-text' }, b));  // its plan and its name, nothing to read
      b.addEventListener('click', () => { if (planOpen()) planLayout(x.name); else goFloor(x.name); });
    }
    if (!plan && editable(storey)) savedLayouts(storey, key).catch((e) => console.warn('saved layouts', e));
  }
  const now = plan ? planNav.shown.get(storey) : swap.to ?? state.mode;
  for (const b of ul.querySelectorAll('[data-layout]')) {
    b.setAttribute('aria-pressed', b.dataset.layout === now);
    b.parentNode.classList.toggle('on', b.dataset.layout === now);
  }
}
function markPlace() {  // the floor and the layout one is on, or on the way to: named the moment they are picked
  layShelf();
  const f = floors.get(swap.to ?? state.mode), storey = f && storeyOf(f.name), n = f ? layoutsOf(storey).length : 0;
  setStep($('step'), ALL, storey ?? null);
  const key = $('plans-key'), pick = n > 1 || (f && editable(storey));  // the visitor may change this storey himself (edit.html)
  const there = isUp($('place'));
  offer(key, pick);
  offer($('place'), !pick);
  if (pick) {
    say(key.querySelector('b'), layoutName(f));
    key.querySelector('small').textContent = !f.staged && !f.storey ? '躯体のみ' : n > 1 ? `全 ${n} 案` : '';
  } else {
    const s = f && floorStats(f);
    const words = $('place').textContent;
    $('place').children[0].textContent = f ? storey : state.mode === STACK ? '間取り' : data.title;
    $('place').children[1].textContent = f ? `${f.staged ? '' : '躯体のみ　'}部屋 ${s.rooms}　CG画像 ${s.shots}` : state.mode === STACK ? `全 ${ALL.length} 階` : '';
    if (there && words !== $('place').textContent) appear($('place'));
  }
  if (opened === 'floors') markFloors();
  if (opened === 'plans' && f) layoutCards();
}

// the key plan in a panorama: where the camera stands and where it looks; pressed, it opens the whole plan
const MINI = 98;  // px, its height (style.css .mm-frame img)
function buildMinimap() {
  const f = floors.get(state.mode);
  if (!(f && f.plan)) return;
  const p = f.plan;
  $('mm-img').src = p.img;
  const marks = $('mm-marks');
  marks.setAttribute('viewBox', `0 0 ${p.size[0]} ${p.size[1]}`);
  marks.replaceChildren();
  const k = MINI / p.size[1];
  svg('path', { id: 'mm-fov', class: 'mm-fov' }, marks);
  svg('circle', { id: 'mm-cam', r: 5 / k, class: 'mm-cam' }, marks);
}

// ---- plans on the page. Every floor's plan is laid in one frame, the building's, so from one floor to the next the
// stair and the outer walls stay where they are and only what differs changes
const frame = (() => {  // m: x, z, width, depth round every plan
  const box = new THREE.Box2();
  for (const { plan: p } of floors.values()) {
    if (!p) continue;
    const x = p.origin[0] / 1000, z = p.origin[1] / 1000;
    box.expandByPoint(new THREE.Vector2(x, z)).expandByPoint(new THREE.Vector2(x + p.size[0] / p.ppmm / 1000, z + p.size[1] / p.ppmm / 1000));
  }
  return { x: box.min.x, z: box.min.y, w: box.max.x - box.min.x, d: box.max.y - box.min.y };
})();
const inFrame = (at) => [(at[0] - frame.x) / frame.w, (at[2] - frame.z) / frame.d];
function planCams(f) { return viewsFor(f.name).filter((v) => v.pos && (v.pano || v.img)); }
function planLayer(f, parent, pins) {  // a floor's plan with its rooms' names and, with pins, its cameras
  const el = html('div', { className: 'plan-layer' }, parent), p = f.plan;
  const img = html('img', { src: p.img, alt: `${storeyOf(f.name)} ${layoutName(f)} 間取り`, decoding: 'async', draggable: false }, el);
  const [x, y] = inFrame([p.origin[0] / 1000, 0, p.origin[1] / 1000]);
  Object.assign(img.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${(p.size[0] / p.ppmm / 1000 / frame.w) * 100}%` });
  const over = html('div', { className: 'plan-marks' }, el);
  const names = (f.rooms || []).map((r) => [inFrame(r.at), html('span', { className: 'ps-name', textContent: r.name }, over)]);
  const cams = !pins ? [] : planCams(f).map((v) => {
    const at = inFrame(v.pos);
    const b = html('button', { type: 'button', className: `ps-pin${v.pano ? '' : ' img-only'}` }, over);
    b.style.left = `${at[0] * 100}%`;
    b.style.top = `${at[1] * 100}%`;
    b.setAttribute('aria-label', v.label);
    html('i', {}, b);
    b.addEventListener('click', () => pickCam(f, v));  // the keyboard's way: a press comes by the track
    return [at, { v, b }];
  });
  const place = () => {  // a room's name keeps clear of the cameras and of the names set before it, and inside the plan
    const w0 = el.clientWidth, h0 = el.clientHeight, set = [];
    for (const [[rx, ry], n] of names) {
      const w = n.offsetWidth / 2 + 4, cx = Math.min(Math.max(rx * w0, w), w0 - w);
      const hit = (cy) => cams.some(([[px, py]]) => Math.abs(px * w0 - cx) < w + 8 && Math.abs(py * h0 - cy) < 15)
        || set.some((b) => Math.abs(b.x - cx) < b.w + w && Math.abs(b.y - cy) < 15);
      const cy = [0, 17, -17, 32, -32].map((d) => ry * h0 + d).find((c) => !hit(c)) ?? ry * h0;
      set.push({ x: cx, y: cy, w });
      n.style.left = `${cx}px`;
      n.style.top = `${cy}px`;
    }
  };
  return { f, el, img, over, cams, place };
}

// the whole plan over a panorama: every floor's cameras where they stand, a press on one goes there. A finger drawn
// across the plan leads from floor to floor, the plans passing over into one another as it goes (a row of empty pages
// slides over them: the browser's own scrolling, with its run-on and its snap); the dock's floor key goes straight to a
// floor. The floor looked at here becomes the floor shown (state.mode) only when one of its cameras is picked:
// looking at a plan fetches no model
const planNav = { storeys: data.floors.filter((x) => x.plan && layoutsOf(x.name).some((l) => planCams(l).length)).map((f) => f.name),
  at: 0, shown: new Map(), layers: new Map(), glide: null };  // at: where in the row; shown: storey -> its layout shown
const planMode = (i) => planNav.shown.get(planNav.storeys[i]);
function planLayerOf(mode) {
  if (!planNav.layers.has(mode)) planNav.layers.set(mode, planLayer(floors.get(mode), $('ps-stage'), true));
  return planNav.layers.get(mode);
}
function passPlans(a, b, t, way) {  // from plan a to plan b, t of the way; way: 1 b lies above a, -1 below, 0 the same storey
  planLayerOf(a);
  planLayerOf(b);
  for (const [mode, l] of planNav.layers) {
    const u = a === b ? (mode === a ? 1 : 0) : mode === b ? t : mode === a ? 1 - t : 0;
    const off = mode === b ? (1 - t) * way : -t * way;  // storeys above the one shown
    l.el.classList.toggle('on', u > 0.01);
    l.el.inert = u < 0.99;
    if (u <= 0.01) continue;
    l.el.style.opacity = THREE.MathUtils.smoothstep(u, 0, 0.85);
    l.el.style.transform = a === b ? '' : `translateY(${(-off * 9).toFixed(1)}px)`;
    l.over.style.opacity = THREE.MathUtils.smoothstep(u, 0.55, 1);
  }
}
function planKeys(i, j = i, t = 0) {  // the plan nearer to the eye, between floor i and floor j, names the keys
  const on = t < 0.5 ? i : j;
  if (planNav.key === on) return;
  planNav.key = on;
  planPlace();
}
function planPlace() {
  const storey = planNav.storeys[planNav.key], key = $('ps-pick');
  setStep($('ps-step'), planNav.storeys, storey);
  key.hidden = !hasProposals;  // its place stays where a floor has one layout only
  key.disabled = layoutsOf(storey).length < 2;
  say(key.querySelector('b'), layoutName(floors.get(planNav.shown.get(storey))));
  if (opened === 'floors') markFloors();
  if (opened === 'plans') layoutCards();
}
function planLayout(name) {
  const storey = storeyOf(name), was = planNav.shown.get(storey);
  if (name === was) return;
  planNav.shown.set(storey, name);
  planPlace();
  glidePlans(was, name, 0);
}
function planTo(j) {
  if (j >= 0 && j !== planNav.at) glidePlans(planMode(planNav.at), planMode(j), Math.sign(j - planNav.at), planNav.at, j);
}
function glidePlans(a, b, way, i = planNav.at, j = i) {
  stop(planNav.glide);
  planNav.at = j;
  planNav.glide = animate(420, (k) => {
    const t = easeIO(k);
    passPlans(a, b, t, way);
    if (i !== j) planKeys(i, j, t);
  }, () => {
    planNav.glide = null;
    const tr = $('ps-track');
    tr.scrollLeft = j * tr.clientWidth;
    passPlans(b, b, 0, 0);
  });
}
function buildPlans() {  // once: the frame, the row of pages
  for (const n of planNav.storeys) html('div', {}, $('ps-track')).dataset.plan = n;
  $('ps-stage').style.setProperty('--ratio', frame.w / frame.d);
  const track = $('ps-track');
  let down = null;  // the camera under the thumb answers before it lifts
  const camNear = (e) => {
    const l = planNav.layers.get(planMode(planNav.at)), r = l.el.getBoundingClientRect();
    return nearest(l.cams.map(([[x, y], c]) => [[x * r.width, y * r.height], c]), e.clientX - r.left, e.clientY - r.top, 34);
  };
  const letGo = () => { down?.b.classList.remove('hot'); down = null; };
  track.addEventListener('pointerdown', (e) => {
    if (planNav.glide) return;
    down = camNear(e);
    down?.b.classList.add('hot');
  });
  for (const t of ['pointercancel', 'pointerleave', 'pointerup']) track.addEventListener(t, letGo);
  track.addEventListener('click', (e) => {
    const c = !planNav.glide && camNear(e);
    if (c) pickCam(floors.get(planMode(planNav.at)), c.v);
  });
  track.addEventListener('scroll', () => {
    if (planNav.glide || !track.clientWidth) return;
    letGo();
    const p = THREE.MathUtils.clamp(track.scrollLeft / track.clientWidth, 0, planNav.storeys.length - 1);
    const i = Math.min(Math.floor(p + 1e-3), planNav.storeys.length - 1), j = Math.min(i + 1, planNav.storeys.length - 1), t = Math.max(0, p - i);
    planNav.at = Math.round(p);
    if (t < 0.01 || i === j) { passPlans(planMode(i), planMode(i), 0, 0); planKeys(i); }
    else { passPlans(planMode(i), planMode(j), t, 1); planKeys(i, j, t); }
  }, { passive: true });
}
function openPlan() {
  if (!planNav.layers.size) buildPlans();
  const here = storeyOf(state.mode), track = $('ps-track');
  for (const n of planNav.storeys) planNav.shown.set(n, n === here ? state.mode : layoutFor(n));
  planNav.at = Math.max(0, planNav.storeys.indexOf(here));
  planNav.key = null;
  for (const n of planNav.storeys) for (const f of layoutsOf(n)) planLayerOf(f.name);  // all on hand before they are asked for
  for (const [mode, l] of planNav.layers) {
    l.place();
    for (const [, { v, b }] of l.cams) {
      const on = mode === state.mode && v.id === state.view?.id;
      b.setAttribute('aria-current', on);
      if (!on) continue;
      camera.getWorldDirection(look);
      b.style.setProperty('--a', `${Math.atan2(look.z, look.x)}rad`);
    }
  }
  track.scrollLeft = planNav.at * track.clientWidth;
  passPlans(state.mode, state.mode, 0, 0);
  $('app').classList.add('plan-open');
  planKeys(planNav.at);
  showKeys();
}
function closePlan() {
  $('app').classList.remove('plan-open');
  showKeys();
}
function pickCam(f, v) {
  closePlan();
  if (!v.pano) openRender(v);
  else if (v.id !== state.view?.id || f.name !== state.mode) goTo(v, 'plain', f.name);
}

// ---- two layouts of a storey over each other, a line between them to draw across: left of it the one, right the other
const pair = { storey: null, sides: [null, null], layers: new Map(), x: 0.5 };
// the layouts visitors saved (C案, D案 ...), after the building's own: each opens in the editor, to look at and go on from
async function savedLayouts(storey, key) {
  const ul = $('p-cards'), store = await import('edit-save'), got = await store.list(storey).catch(() => store.last(storey));
  if (ul.dataset.for !== key) return;  // another storey by now
  for (const p of got) {
    const b = html('button', { type: 'button', className: 'card' }, html('li', {}, ul));
    const pic = html('span', { className: 'card-plan' }, b), t = html('span', { className: 'card-text' }, b);
    html('b', { textContent: `${p.label}　${p.name || '保存した案'}` }, t);
    if (p.note) html('span', { textContent: p.note }, t);
    html('small', { textContent: `${store.day(p.t)} に保存・開いて編集できます` }, t);
    store.drawing(p.floor, p.changes).then((s) => pic.append(s)).catch(() => {});  // of a floor no longer shown: without its plan
    b.addEventListener('click', () => leave(store.link(p)));
    appear(b.parentNode);
  }
}

function openPair() {
  const storey = storeyOf(state.mode), list = layoutsOf(storey);
  if (pair.storey !== storey) {
    pair.layers.forEach((l) => l.el.remove());
    pair.layers.clear();
    pair.storey = storey;
    for (const [i, id] of ['pair-a', 'pair-b'].entries()) {
      const sel = $(id);
      sel.replaceChildren(...list.map((f) => Object.assign(document.createElement('option'), { value: f.name, textContent: layoutName(f) })));
      sel.onchange = () => { setPair(i, sel.value); };
    }
  }
  $('pair-back-text').textContent = storey;
  come($('pair'), { opacity: 0 });
  showKeys();
  $('pair-stage').style.setProperty('--ratio', frame.w / frame.d);
  const now = floors.get(state.mode);
  pair.sides = [storey, now.storey ? now.name : list[1].name];
  setPair(0, pair.sides[0]);
  for (const l of pair.layers.values()) l.place();
  // the line comes in from the right once: it is there to be moved
  animate(700, (k) => drawLine(lerp(0.94, 0.5, easeOut(k))));
  $('pair-line').focus({ preventScroll: true });
}
function setPair(i, name) {  // never the same on both sides: the other side takes what this one had
  if (pair.sides[1 - i] === name) pair.sides[1 - i] = pair.sides[i];
  pair.sides[i] = name;
  for (const n of pair.sides) if (!pair.layers.has(n)) {
    const l = planLayer(floors.get(n), $('pair-stage'), false);
    pair.layers.set(n, l);
    l.place();
  }
  $('pair-a').value = pair.sides[0];
  $('pair-b').value = pair.sides[1];
  drawLine(pair.x);
}
function drawLine(x) {
  pair.x = THREE.MathUtils.clamp(x, 0, 1);
  const p = `${(pair.x * 100).toFixed(2)}%`;
  for (const [name, l] of pair.layers) {
    const side = pair.sides.indexOf(name);
    l.el.classList.toggle('on', side >= 0);
    l.el.style.clipPath = side === 0 ? `inset(-20px calc(100% - ${p}) -20px -20px)` : `inset(-20px -20px -20px ${p})`;
  }
  $('pair-line').style.left = p;
  $('pair-line').setAttribute('aria-valuenow', Math.round(pair.x * 100));
}
function closePair() {
  goes($('pair'), { opacity: 0 });
  showKeys();
}
{
  const box = $('pair-stage');
  const to = (e) => { const r = box.getBoundingClientRect(); drawLine((e.clientX - r.left) / r.width); };
  box.addEventListener('pointerdown', (e) => { box.setPointerCapture(e.pointerId); to(e); });
  box.addEventListener('pointermove', (e) => { if (box.hasPointerCapture(e.pointerId)) to(e); });
  $('pair-line').addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -0.04, ArrowRight: 0.04 }[e.key];
    if (d) { e.preventDefault(); drawLine(pair.x + d); }
  });
}

function planPx(p, at) {
  return [(at[0] * 1000 - p.origin[0]) * p.ppmm, (at[2] * 1000 - p.origin[1]) * p.ppmm];
}

const look = new V3();
function updateMinimapCamera() {
  const f = floors.get(state.mode);
  if (!f || !f.plan || $('minimap').hidden) return;
  const eye = state.view && !state.view.kind;
  const cam = $('mm-cam');
  const fov = $('mm-fov');
  cam.style.display = fov.style.display = eye ? '' : 'none';
  if (!eye) return;
  const [x, y] = planPx(f.plan, camera.position.toArray());
  camera.getWorldDirection(look);
  const a = Math.atan2(look.z, look.x);
  const half = rad(camera.fov / 2) * camera.aspect;
  const len = 1.6 * 1000 * f.plan.ppmm;
  cam.setAttribute('cx', x);
  cam.setAttribute('cy', y);
  fov.setAttribute('d', `M${x},${y} L${x + len * Math.cos(a - half)},${y + len * Math.sin(a - half)} ` +
    `L${x + len * Math.cos(a + half)},${y + len * Math.sin(a + half)} Z`);
}

// a delivery image without a panorama opens as the image: the model is not looked at from a delivery camera
function openRender(v) {
  const img = $('render-img');
  img.dataset.wait = '';  // it comes in once it is all there
  img.src = v.img;
  img.decode().catch(() => {}).then(() => { if (img.getAttribute('src') === v.img) delete img.dataset.wait; });
  const f = floors.get(v.mode);
  $('render-caption').textContent = `${f?.storey ? `${f.label}　` : ''}${v.label}　CG画像`;
  $('render-back-text').textContent = pano.view ? '360°' : f ? storeyOf(v.mode) : '外観';
  come($('render-view'), { opacity: 0 });
  showKeys();
  $('render-close').focus({ preventScroll: true });
}
function closeRender() {
  goes($('render-view'), { opacity: 0 });
  showKeys();
}

function panoBack() {  // out of a panorama, to the view it was opened from, on the floor the panorama is on
  if (!pano.view) return;
  limits(state.mode);  // the plan may have led to another floor since: its model is asked for now
  needModel(state.mode);
  setOverlay(floors.get(state.mode));
  const list = viewsFor(state.mode);
  goTo(list.find((v) => v.id === state.backId) || list[0], 'leave');
}

function showBlend(v) {
  const p = Math.round(v * 100);
  $('blend-range').value = p;
  $('blend-range').style.setProperty('--p', `${p}%`);
  $('blend-out').textContent = p;
}
function setBlend(v, smooth = false, byHand = false) {
  v = THREE.MathUtils.clamp(v, 0, 1);
  const from = drawT.value;
  state.blend = v;
  if (v > 0) state.blendLast = v;
  stop(state.knobJob);
  if (byHand || !state.ready || Math.abs($('blend-range').value / 100 - v) < 0.005) showBlend(v);
  else {  // the knob goes there too
    const at = $('blend-range').value / 100;
    state.knobJob = animate(360, (k) => showBlend(lerp(at, v, easeIO(k))));
  }
  $('blend-toggle').setAttribute('aria-pressed', v > 0);
  $('row-drawing').classList.toggle('off', v <= 0);
  // with only the drawing left, it names the rooms itself
  labelsEl.style.setProperty('--rooms', 1 - THREE.MathUtils.smoothstep(v, 0.8, 0.95));
  if (v > 0) {  // the drawings are fetched once someone asks for them
    if (state.mode === STACK) stackDrawings();
    else loadOverlay();
  }
  stop(state.blendJob);
  if (smooth && !reduceMotion) state.blendJob = animate(360, (k) => { drawT.value = lerp(from, v, easeIO(k)); });
  else { drawT.value = v; state.dirty = true; }
}

function floorStats(f) {
  const shots = data.views.filter((v) => v.mode === f.name && v.thumb).length;
  return { rooms: (f.rooms || []).length, shots };
}

function offer(e, on) {  // a key or a word that one place has and another has not: out first, then in, nothing else moved by it
  if (on) { come(e, FADED, 200, 80); return; }
  if (!isUp(e)) return;
  goes(e, FADED, 90);
  if (e.going && e.lay) Object.assign(e.style, { position: 'absolute', margin: 0, left: `${e.lay[0]}px`, top: `${e.lay[1]}px`, width: `${e.lay[2]}px`, height: `${e.lay[3]}px` });
}
function layShelf() {  // where each thing on the upper row lies, before any of them gives way: it goes out there, not where the new ones push it
  for (const e of document.querySelectorAll('.shelf > *')) if (isUp(e) && e.offsetWidth) e.lay = [e.offsetLeft, e.offsetTop, e.offsetWidth + 1, e.offsetHeight];
}
function renderUi() {
  layShelf();
  const m = state.mode, f = floors.get(m), list = viewsFor(m);
  const inPano = !!pano.view, ext = m === EXTERIOR, st = m === STACK;
  $('app').dataset.mode = ext || st ? m : 'floor';
  $('photo-ui').hidden = !photo.on;
  $('pano-ui').hidden = !inPano;
  if (!inPano) closePlan();

  // where one is
  $('go-exterior').setAttribute('aria-pressed', ext);
  $('go-stack').setAttribute('aria-pressed', st);
  markPlace();
  offer($('totals'), ext);

  // how one looks: the view (the whole or 3D, and Top), the rooms' names on a floor, the drawing over it
  [$('see-all'), $('see-top')].forEach((b, i) => {
    offer(b, !st);
    if (st) return;
    b.lastElementChild.textContent = list[i].label;
    b.setAttribute('aria-pressed', state.view?.id === list[i].id);
  });
  offer($('labels-toggle'), !!f);
  $('labels-toggle').setAttribute('aria-pressed', state.labels);
  offer($('guide'), st);
  inks();
  offer($('row-drawing'), !!(st || f?.drawing));
  fetchStatus();

  // a panorama: the way back, its name, its render, the key plan
  if (inPano) {  // left as they are while they go out
    $('minimap').hidden = !f?.plan;
    $('pano-back-text').textContent = f ? storeyOf(m) : '戻る';
    $('pano-back').setAttribute('aria-label', f ? `${storeyOf(m)} の 3D に戻る` : '戻る');
    $('pano-title').textContent = `${f?.storey ? `${f.label}　` : ''}${state.view.label}`;
    $('render-toggle').disabled = !state.view.img;
  }
  if ($('minimap').dataset.mode !== m) {
    $('minimap').dataset.mode = m;
    buildMinimap();
  }
  showKeys();
}

{  // what stays the same: the building's size, the day of the site, what 間取り is for
  const all = data.floors.map(floorStats), sum = (k) => all.reduce((s, x) => s + x[k], 0);
  $('i-size').textContent = $('totals').firstElementChild.textContent = `階 ${ALL.length}　部屋 ${sum('rooms')}　CG画像 ${sum('shots')}`;
  $('i-date').lastElementChild.textContent = UPDATED;
  $('guide').textContent = data.floors.some((x) => x.cutaway) ? '階を選ぶと、天井を外した\n3D が開きます' : `階を選ぶと、床から ${PLAN_CUT} m で\n切った 3D が開きます`;
}
for (const b of document.querySelectorAll('[data-opens]')) b.addEventListener('click', () => openPart(b.dataset.opens));
for (const b of document.querySelectorAll('.panel .x')) b.addEventListener('click', () => openPart(null));
// the list of floors is there to pick one: a press anywhere else shuts it
document.addEventListener('pointerdown', (e) => { if (opened === 'floors' && !e.target.closest('#dock')) openPart(null); }, true);
[$('see-all'), $('see-top')].forEach((b, i) => b.addEventListener('click', () => {
  const v = viewsFor(state.mode)[i];
  if (state.view?.id !== v.id) goTo(v, 'morph');
}));
$('go-exterior').addEventListener('click', () => toExterior());
$('go-stack').addEventListener('click', () => toStack());
$('home').addEventListener('click', () => {  // back to where this place is seen from
  if (pano.view || state.busy || !state.view?.kind) return;
  if (!still()) $('home').firstElementChild.animate([{ transform: 'none' }, { transform: 'rotate(-360deg)' }], { duration: 480, easing: EASE });
  goTo(state.view, 'morph');
});
$('compass').addEventListener('click', () => {  // north to the top of the screen, the view's height and distance kept
  if (pano.view || state.busy || !state.view?.kind || !north) return;
  const t = controls.target.clone();
  const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(t));
  s.phi = Math.max(s.phi, 1e-4);  // straight down the turn still shows
  s.theta = Math.atan2(-north.x, -north.z);
  morphTo({ pos: t.clone().add(new V3().setFromSpherical(s)), target: t, fov: state.fov }, 600);
  state.moved = true;
});
let namesTimer = 0;
$('labels-toggle').addEventListener('click', () => {  // the names go out before they are gone, and are there before they come in
  state.labels = !state.labels;
  renderUi();
  clearTimeout(namesTimer);
  if (state.labels) show();
  else namesTimer = setTimeout(show, reduceMotion ? 0 : 360);
  requestAnimationFrame(() => requestAnimationFrame(() => labelsEl.classList.toggle('unnamed', !state.labels)));
});
$('render-toggle').addEventListener('click', () => { if (state.view && state.view.img) openRender(state.view); });
$('render-close').addEventListener('click', closeRender);
$('photo-back').addEventListener('click', closePhoto);
$('photo-show').addEventListener('click', () => showPhoto(true));
$('photo-model').addEventListener('click', () => showPhoto(false));
$('pano-back').addEventListener('click', panoBack);
$('minimap').addEventListener('click', openPlan);
$('pair-open').addEventListener('click', openPair);
$('try-open').addEventListener('click', () => leave(`edit.html?floor=${encodeURIComponent(state.mode)}`));

$('pair-close').addEventListener('click', closePair);
$('ps-close').addEventListener('click', closePlan);
$('plan-scrim').addEventListener('click', closePlan);
$('blend-range').addEventListener('input', (e) => setBlend(e.target.value / 100, false, true));
$('blend-toggle').addEventListener('click', () => setBlend(state.blend > 0 ? 0 : state.blendLast, true));
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (opened) openPart(null);
  else if (isUp($('render-view'))) closeRender();
  else if (isUp($('pair'))) closePair();
  else if ($('app').classList.contains('plan-open')) closePlan();
  else if (photo.on) closePhoto();
  else if (pano.view) panoBack();
});

new ResizeObserver(placeDock).observe($('dock'));
new ResizeObserver(() => {
  measure();
  const w0 = W;
  [W, H] = size();
  if (W !== w0) {
    endMoves();
    $('skin').motion?.cancel();
  }
  renderer.setSize(W, H, false);
  composer.setSize(W, H);
  gtao.setSize(W, H);
  labelRenderer.setSize(W, H);
  // a phone turned round (or a window made wider or narrower): the view is fitted again unless the visitor has
  // moved it; a change of height alone (a phone's address bar coming and going) leaves it
  if (W !== w0 && !state.moved && !state.busy && !camAnim && !pano.view && !photo.on && state.view?.kind) {
    const pose = overview(state.view);
    limits(state.mode);
    state.fov = pose.fov;
    camera.position.copy(pose.pos);
    controls.target.copy(pose.target);
    controls.update();
  }
  applyProjection();
  placeDock();
  if (photo.on) layPhoto();
  renderUi();
  state.dirty = true;
}).observe(stage);

buildFloors();
limits(EXTERIOR);
goTo(viewsFor(EXTERIOR)[0]);
setBlend(BLEND);
state.ready = true;
renderUi();
if (new URLSearchParams(location.search).has('debug')) {  // for checking against the renders, not used by the page
  window.viewer = { photo, openPhoto, closePhoto, way, walkTo, diveTo, lookRound, THREE, scene, stackScene, renderer, composer, camera, controls, state, wb, gtao, pano, models, sheets,
    setMode, goTo, viewsFor, draw, setBlend, toStack, enterFloor, goFloor, marks, rise,
    still: () => !anims.size && !swap.to && !near.moving && (!stands(floors.get(state.mode)) || rise.k === 1),
    capture: () => { draw(); return new Promise((ok) => renderer.domElement.toBlob(ok, 'image/png')); } };
}
// the model is in: it comes up out of the paper (a fade, nothing else to draw) and the controls come with it
$('app').classList.remove('booting');
if (mapTiles && north) loadMap().catch((e) => console.warn('map', e));
Promise.all(models.filter((m) => m.modes.includes(LANDMARK)).map((m) =>
  fetchModel(m, () => {}).then(async (root) => {
    await addModel(m, root);
    root.visible = false;
    await prepare(root);
    root.visible = true;
    show();
  }).catch((e) => console.warn('landmark', e)))).then(async () => {
  // and while nobody has asked for more yet, what 間取り and a floor would stop the page for when they are first drawn
  await stackPlans();
  await renderer.compileAsync(stackScene, camera);
  if (data.floors.some((f) => f.cutaway)) roomTex ??= roomLight();
  pmrem.dispose();  // what it works with, 6 MB; made again if it is asked once more
});

// names that would overlap: the later one fades out, a place name also where it would lie on the building, under the
// page's controls or across the screen's edge. No name ever moves from its place, and none blinks: one that shows goes
// only when another really lies on it, one that is gone comes back only with room to spare, and neither sooner than
// REST after it last changed. Judged while the view moves (every DECLUTTER_EVERY ms: the view glides on for a second or
// more after a drag) and once more when it has settled
const DECLUTTER_EVERY = 200;
const REST = 700;
let settle = 0;
let decluttered = 0;
let before = 0;  // when the picture before this one was made
const corner = new V3();
const CONTROLS = ['#dock', '#hint', '#part-floors'];  // the list floats over the dock on a wide screen
const boxAt = (x, y, w, h) => ({ left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 });
function declutter(at_once = false) {
  const now = performance.now(), kept = [];
  const over = (r, list, gap) => list.some((k) => r.left < k.right + gap && r.right > k.left - gap && r.top < k.bottom + gap && r.bottom > k.top - gap);
  const judge = (k, el, r, others, out = () => false) => {
    const hit = over(r, kept, k.off ? 7 : -2) || over(r, others, k.off ? 7 : -2) || out(k.off ? 8 : 0);
    if (hit !== !!k.off && (at_once || !(now - k.since < REST))) {
      k.off = hit;
      k.since = now;
      el.classList.toggle('off', hit);
    }
    if (!k.off) kept.push(r);
  };
  const list = (marks.get(state.mode) ?? []).filter((k) => k.o.visible);
  const dots = new Map(list.filter((k) => k.v).map((k) => [k, boxAt(...onScreen(k.o), 13, 13)]));
  for (const k of list) {
    if (!k.name || k.name.hidden) continue;
    if (!k.w) [k.w, k.h] = [k.name.offsetWidth, k.name.offsetHeight];
    const [x, y] = onScreen(k.o);
    judge(k, k.name, boxAt(x, k.v ? y + NAME_UNDER + k.h / 2 : y, k.w, k.h - 3), [...dots].filter(([d]) => d !== k).map(([, r]) => r));
  }
  if (state.mode !== EXTERIOR) return;
  const box = stage.getBoundingClientRect();
  const busy = CONTROLS.map((s) => document.querySelector(s)).filter((e) => e?.offsetParent).map((e) => e.getBoundingClientRect());
  const b = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };  // the building on the screen
  for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? all.max.x : all.min.x, i & 2 ? all.max.y : all.min.y, i & 4 ? all.max.z : all.min.z).project(camera);
    const x = box.left + ((corner.x + 1) / 2) * box.width, y = box.top + ((1 - corner.y) / 2) * box.height;
    Object.assign(b, { left: Math.min(b.left, x), right: Math.max(b.right, x), top: Math.min(b.top, y), bottom: Math.max(b.bottom, y) });
  }
  busy.push(b);
  for (const { o } of marks.get(EXTERIOR) ?? []) {
    if (o.visible) { const [x, y] = onScreen(o); busy.push(boxAt(box.left + x, box.top + y, 17, 17)); }
  }
  for (const t of places) {
    if (!t.visible) continue;
    const r = t.element.firstElementChild.getBoundingClientRect();
    judge(t.userData, t.element, r, busy,
      (m) => r.left < box.left + 4 + m || r.right > box.right - 4 - m || r.top < box.top + 4 + m || r.bottom > box.bottom - 4 - m);
  }
}
// the words are measured again once they are set in their own font
document.fonts?.ready.then(() => { for (const list of marks.values()) for (const k of list) k.w = 0; });

const nameEnds = [new V3(), new V3()];
function turnNames() {  // a river's or a bridge's name along it on the screen, never upside down
  const w = W, h = H;
  for (const p of places) {
    if (!p.visible || !p.userData.along) continue;
    const [a, b] = nameEnds;
    a.copy(p.position).project(camera);
    b.copy(p.position).addScaledVector(p.userData.along, 10).project(camera);
    let r = Math.atan2((a.y - b.y) * h, (b.x - a.x) * w);
    const d = p.userData;  // turned round when it would stand on its head, and not back and forth about the upright
    d.turned = Math.abs(r) > Math.PI / 2 + (d.turned ? -0.2 : 0.2);
    if (d.turned) r -= Math.sign(r) * Math.PI;
    p.element.firstElementChild.style.transform = `rotate(${r.toFixed(3)}rad)`;
  }
}

function onFrame(now) {
  const moving = anims.size > 0;
  if (moving) tick(now);
  near.moving = lowerNear(now - before < 100 ? Math.min(0.05, (now - before) / 1000) : 1 / 60);  // the first after a rest
  before = now;
  // in a panorama the controls rest: their update() would turn the camera back to their target; so they do while
  // the camera turns between two views
  if (state.mode === EXTERIOR && !photo.on) keepOut();
  if (!pano.view && !photo.on && !camAnim) controls.update();
  applyProjection();
  if (state.mode === STACK && moving) renderer.shadowMap.needsUpdate = true;
  draw();
  if (pano.view) pointOut();
  if (state.mode === EXTERIOR) hideBehind();
  labelRenderer.render(state.mode === STACK ? stackScene : labelScene, camera);
  turnNames();
  clearTimeout(settle);
  if (state.mode !== STACK) {
    settle = setTimeout(declutter, 120);
    if (now - decluttered > DECLUTTER_EVERY) {
      decluttered = now;
      declutter();
    }
  }
  if (north) {
    camera.getWorldDirection(look).setY(0);
    const a = Math.atan2(look.x, -look.z) - Math.atan2(north.x, -north.z);
    $('needle').style.transform = `rotate(${-a}rad)`;
  }
  $('home').classList.toggle('away', state.moved);  // there is a view to go back to
  updateMinimapCamera();
  if (anims.size || near.moving) ask();
}
ask();
