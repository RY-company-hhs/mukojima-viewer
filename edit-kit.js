// The plain white pieces any project has: a kind and a size give a shape (edit-kit.json lists them). They stand for a piece the
// project has no model of, so they are made as large as one says. mm; x to the right, y to the front (the back at -d/2), z up from
// the piece's own foot. B: a block with its edges rounded, C: a round one (lower and upper radius).
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const GAP = 6, times = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const legs = (B, a, b, h, t, inset = 20) => { for (const x of [-1, 1]) for (const y of [-1, 1]) { const u = x * (a - inset - t / 2), v = y * (b - inset - t / 2); B(u - t / 2, v - t / 2, 0, u + t / 2, v + t / 2, h); } };
const fronts = (B, a, y, z0, z1, n, rows = 1) => { const w = 2 * a / n, h = (z1 - z0) / rows; for (let i = 0; i < n; i++) for (let k = 0; k < rows; k++) B(-a + i * w + GAP / 2, y - 22, z0 + k * h + GAP / 2, -a + (i + 1) * w - GAP / 2, y, z0 + (k + 1) * h - GAP / 2); };
const SHAPES = {
  box: ({ B, a, b, h }) => B(-a, -b, 0, a, b, h),
  cylinder: ({ C, a, b, h }) => C(0, 0, 0, h, a, a, b / a),
  bed: ({ B, a, b, h }) => { const m = h * .52, p = Math.min(620, a * 1.6 - 80); B(-a, -b, 0, a, -b + 50, h * 1.65); B(-a, -b + 50, 60, a, b, m); B(-a + 15, -b + 55, m, a - 15, b - 15, h); for (const x of a > 650 ? [-a / 2, a / 2] : [0]) B(x - p / 2, -b + 90, h, x + p / 2, -b + 470, h + 95); B(-a + 5, -b + 620, h - 40, a - 5, b - 5, h + 30); },
  bunk: ({ B, a, b, h }) => { legs(B, a, b, h, 60, 0); for (const z of [h * .2, h * .68]) { B(-a + 10, -b + 10, z, a - 10, b - 10, z + 60); B(-a + 40, -b + 40, z + 60, a - 40, b - 40, z + 190); B(-a / 2, -b + 70, z + 190, a / 2, -b + 370, z + 260); } for (const x of [-a + 10, a - 40]) B(x, -b + 30, h - 120, x + 30, b - 30, h - 70); times(4, (i) => B(a - 400, b - 40, h * (.28 + i * .13), a - 50, b, h * (.28 + i * .13) + 35)); },
  futon: ({ B, a, b, h }) => { B(-a, -b, 0, a, b, h * .5); B(-a + 20, -b + 480, h * .5, a - 20, b - 10, h); B(-a * .55, -b + 60, h * .5, a * .55, -b + 390, h * 1.2); },
  crib: ({ B, a, b, h }) => { legs(B, a, b, h, 45, 0); B(-a + 30, -b + 30, h * .4, a - 30, b - 30, h * .52); for (const y of [-b, b - 30]) { B(-a, y, h - 50, a, y + 30, h); times(9, (i) => B(-a + (i + 1) * a / 5 - 9, y + 6, h * .4, -a + (i + 1) * a / 5 + 9, y + 24, h - 50)); } },
  drawers: ({ B, a, b, h, n }) => { B(-a, -b, 30, a, b - 24, h - 25); B(-a - 0, -b, h - 25, a, b, h); fronts(B, a, b, 40, h - 30, 1, n); B(-a + 30, -b + 30, 0, a - 30, b - 60, 40); },
  dresser: ({ B, a, b, h }) => { legs(B, a, b, h * .42, 45); B(-a, -b, h * .42, a, b, h * .52); B(-a * .62, -b, h * .55, a * .62, -b + 30, h); B(-190, 0, 0, 190, b - 10, h * .3); },
  sofa: ({ B, a, b, h, n }) => { const arm = Math.min(150, a * .22), s = h * .54; B(-a, -b, 70, a, b, h * .36); B(-a, -b, h * .3, a, -b + 190, h); for (const x of [-a, a - arm]) B(x, -b, h * .3, x + arm, b, h * .74); const w = 2 * (a - arm) / n; times(n, (i) => { const x = -a + arm + i * w; B(x + 5, -b + 180, h * .34, x + w - 5, b + 0, s); B(x + 8, -b + 150, s, x + w - 8, -b + 300, h * .97); }); },
  table: ({ B, a, b, h }) => { B(-a, -b, h - 35, a, b, h); legs(B, a, b, h - 30, Math.min(60, b * .2)); },
  round: ({ C, a, b, h }) => { C(0, 0, h - 35, h, a, a, b / a); C(0, 0, 25, h - 30, 45, 45); C(0, 0, 0, 30, a * .55, a * .5); },
  cushion: ({ B, a, b, h }) => B(-a, -b, 0, a, b, h),
  rug: ({ B, a, b, h }) => B(-a, -b, 0, a, b, h),
  chair: ({ B, a, b, h }) => { const s = Math.min(h * .56, h - 330); legs(B, a, b, s, 35, 5); B(-a, -b, s - 20, a, b, s + 30); for (const x of [-a + 5, a - 40]) B(x, -b, s, x + 35, -b + 35, h); B(-a + 10, -b, h - 210, a - 10, -b + 32, h); },
  stool: ({ B, C, a, b, h }) => { C(0, 0, h - 45, h, a, a, b / a); legs(B, a * .8, b * .8, h - 40, 32, 0); },
  desk: ({ B, a, b, h }) => { B(-a, -b, h - 35, a, b, h); B(-a, -b, 0, -a + 30, b - 30, h - 30); B(-a + 30, -b, h * .4, a - 340, -b + 20, h - 30); B(a - 350, -b, 0, a, b - 40, h - 30); times(3, (i) => B(a - 345, b - 60, 20 + i * (h - 70) / 3 + GAP, a - 5, b - 32, 20 + (i + 1) * (h - 70) / 3)); },
  swivel: ({ B, C, a, b, h }) => { const s = h * .5; C(0, 0, 40, s, 30, 30); for (const r of [0, 1]) r ? B(-a * .85, -30, 30, a * .85, 30, 70) : B(-30, -b * .85, 30, 30, b * .85, 70); B(-a * .8, -b * .75, s, a * .8, b * .8, s + 80); B(-a * .7, -b, s + 130, a * .7, -b + 70, h); B(-30, -b + 20, s, 30, -b + 60, s + 160); },
  cabinet: ({ B, a, b, h, n }) => { const f = h > 600 ? 60 : 30; B(-a, -b, f, a, b - 24, h); B(-a + 20, -b + 20, 0, a - 20, b - 70, f + 5); fronts(B, a, b, f, h, n); const w = 2 * a / n; if (h > 700) times(n, (i) => { const x = -a + (i + (i % 2 ? .12 : .88)) * w; B(x - 7, b - 4, h * .48, x + 7, b + 16, h * .48 + 180); }); },
  shelf: ({ B, a, b, h, n }) => { for (const x of [-a, a - 25]) B(x, -b, 0, x + 25, b, h); times(n + 1, (i) => { const z = i * (h - 25) / n; B(-a + 20, -b, z, a - 20, b, z + 25); }); B(-a + 10, -b, 0, a - 10, -b + 10, h); },
  cupboard: ({ B, a, b, h }) => { B(-a, -b, 40, a, b - 24, h * .45); fronts(B, a, b, 40, h * .45, 2, 2); B(-a, -b, h * .45, -a + 25, b - 90, h); B(a - 25, -b, h * .45, a, b - 90, h); B(-a, -b, h * .45, a, -b + 15, h); for (const z of [.62, .8]) B(-a + 20, -b, h * z, a - 20, b - 130, h * z + 20); B(-a, -b, h - 30, a, b - 60, h); fronts(B, a, b - 66, h * .6, h - 30, 2); },
  hanger: ({ B, C, a, b, h }) => { for (const x of [-a, a - 30]) { B(x, -b, 0, x + 30, b, 40); B(x, -15, 30, x + 30, 15, h); } B(-a, -15, h - 30, a, 15, h); B(-a + 15, -b + 40, 130, a - 15, b - 40, 155); times(5, (i) => B(-a * .6 + i * a * .28 - 22, -b * .8, h * .42, -a * .6 + i * a * .28 + 22, b * .8, h - 90)); },
  tv: ({ B, a, h }) => { B(-a, -20, 90, a, 20, h); B(-40, -20, 20, 40, 15, 110); B(-a * .35, -110, 0, a * .35, 110, 22); },
  panel: ({ B, a, b, h }) => B(-a, -b, 0, a, b, h),
  stack: ({ B, a, b, h, at }) => { B(-a, -b, 25, a, b - 34, h); const z = [25, ...at.map((k) => k * h), h]; z.slice(1).forEach((t, i) => { B(-a, b - 30, z[i] + (i ? GAP : 0), a, b, t); B(-a + 30, b - 4, t - Math.min(260, (t - z[i]) * .6), -a + 48, b + 18, t - 40); }); },
  range: ({ B, a, b, h }) => { B(-a, -b, 30, a, b - 24, h * .5); fronts(B, a, b, 30, h * .5, 1, 2); B(-a, -b, h * .5, -a + 25, b, h); B(a - 25, -b, h * .5, a, b, h); B(-a, -b, h - 25, a, b, h); B(-a + 45, -b + 30, h * .5, a - 45, b - 50, h * .5 + 290); },
  washer: ({ B, C, a, b, h }) => { B(-a, -b, 25, a, b, h - 35); B(-a + 10, -b, h - 40, a - 10, -b + 110, h + 0); C(0, 45, h - 40, h - 8, a * .74, a * .74); },
  drum: ({ B, C, a, b, h }) => { B(-a, -b, 25, a, b - 45, h); C(0, b - 60, h * .5, h * .5 + 60, a * .72, a * .66, 1, 'y'); B(-a + 20, b - 50, h - 170, a - 20, b - 28, h - 25); },
  lamp: ({ C, a, h }) => { C(0, 0, 0, 25, a * .8, a * .8); C(0, 0, 20, h - 260, 12, 12); C(0, 0, h - 300, h, a, a * .72); },
  kitchen: ({ B, C, a, b, h }) => { B(-a, -b, 80, a, b - 30, h - 40); B(-a + 20, -b, 0, a - 20, b - 90, 90); fronts(B, a, b - 6, 85, h - 45, Math.max(2, Math.round(a / 300))); const s = Math.min(330, a * .36), x = -a + s + 90; for (const [p, q, r, t] of [[-a, -b, a, -b + 110], [-a, b - 90, a, b], [-a, -b + 100, x - s, b - 80], [x + s, -b + 100, a, b - 80]]) B(p, q, h - 40, r, t, h); B(x - 16, -b + 40, h, x + 16, -b + 72, h + 230); B(x - 16, -b + 40, h + 205, x + 16, -b + 230, h + 230); for (const y of a > 700 ? [-b * .3, b * .4] : [0]) for (const u of [a - 170, ...(a > 700 ? [a - 430] : [])]) C(u, y, h, h + 18, 95, 95); },
  basin: ({ B, a, b, h }) => { B(-a, -b, 60, a, b - 24, h - 130); B(-a + 20, -b + 20, 0, a - 20, b - 70, 70); fronts(B, a, b, 60, h - 130, 2); const r = 60; for (const [p, q, u, t] of [[-a, -b, a, -b + 110], [-a, b - r, a, b], [-a, -b + 100, -a + r, b - r + 5], [a - r, -b + 100, a, b - r + 5]]) B(p, q, h - 130, u, t, h); B(-14, -b + 30, h, 14, -b + 58, h + 150); B(-14, -b + 30, h + 125, 14, -b + 170, h + 150); },
  toilet: ({ B, C, a, b, h }) => { const s = h * .53, r = a * .92; B(-a * .92, -b, h * .45, a * .92, -b + 190, h); B(-a * .55, -b + 120, 0, a * .55, b - 190, s - 60); C(0, b - r * 1.18, s - 150, s, r * .72, r, 1.18); B(-r, -b + 180, s - 90, r, b - r * 1.18, s); C(0, b - r * 1.18, s, s + 32, r, r * .97, 1.18); B(-r, -b + 185, s, r, b - r * 1.18, s + 32); },
  bath: ({ B, a, b, h }) => { const t = 85; B(-a, -b, 0, a, b, 130); B(-a, -b, 100, a, -b + t, h); B(-a, b - t, 100, a, b, h); B(-a, -b + 40, 100, -a + t, b - 40, h); B(a - t, -b + 40, 100, a, b - 40, h); },
  cell: ({ B, C, a, b, h, tub }) => { const t = 40, o = Math.min(350, a - 90), x = tub ? a - o - 60 : 0; B(-a, -b, 0, a, b, 60); B(-a, -b, 50, a, -b + t, h); for (const u of [-a, a - t]) B(u, -b, 50, u + t, b, h); B(-a, b - t, 50, x - o, b, h); B(x + o, b - t, 50, a, b, h); B(x - o - 10, b - t, h - 200, x + o + 10, b, h); if (tub) { const w = 750, z = 520; B(-a + t, -b + t, 50, -a + w, b - t, 130); for (const [p, q, u, v] of [[-a + t, -b + t, -a + w, -b + 110], [-a + t, b - 110, -a + w, b - t], [-a + t, -b + t, -a + 110, b - t], [-a + w - 70, -b + t, -a + w, b - t]]) B(p, q, 100, u, v, z); } B(a - t - 40, -b * .3, h * .45, a - t, -b * .3 + 30, h * .95); C(a - t - 110, -b * .3 + 15, h * .93, h * .95, 90, 90); },
  reception: ({ B, a, b, h }) => { B(-a, b - 60, 0, a, b, h - 30); for (const x of [-a, a - 40]) B(x, -b, 0, x + 40, b - 30, h - 300); B(-a, -b, h - 330, a, b - 40, h - 295); B(-a - 0, b - 330, h - 40, a, b, h); B(-a + 45, -b + 40, 20, -a + 480, b - 90, h - 330); },
  luggage: ({ B, a, b, h }) => { legs(B, a, b, h - 20, 35, 0); times(5, (i) => B(-a + i * (2 * a - 70) / 4, -b, h - 30, -a + i * (2 * a - 70) / 4 + 70, b, h)); B(-a, -b, h, a, -b + 30, h + 130); },
  vending: ({ B, a, b, h }) => { B(-a, -b, 60, a, b - 60, h); B(-a, b - 55, 60, a, b, h * .42); B(-a, b - 55, h * .43, a, b - 5, h); times(3, (k) => times(6, (i) => B(-a + 60 + i * (2 * a - 120) / 6, b - 12, h * (.5 + k * .155), -a + 30 + (i + 1) * (2 * a - 120) / 6, b, h * (.5 + k * .155) + 190))); B(-a + 90, b - 8, 230, a - 90, b + 6, 400); },
  locker: ({ B, a, b, h }) => { B(-a, -b, 0, a, b - 24, h); fronts(B, a, b, 20, h, Math.max(2, Math.round(a / 150)), 3); },
  wagon: ({ B, a, b, h }) => { legs(B, a, b, h, 28, 0); for (const z of [.08, .5, .92]) B(-a, -b, h * z, a, b, h * z + 25); },
  screen: ({ B, a, b, h }) => { const n = 3, w = 2 * a / n; times(n, (i) => times(6, (k) => { const s = i % 2 ? 1 - k / 6 : k / 6, e = i % 2 ? 1 - (k + 1) / 6 : (k + 1) / 6, y0 = -b + 15 + Math.min(s, e) * (2 * b - 30), y1 = -b + 15 + Math.max(s, e) * (2 * b - 30); B(-a + i * w + k * w / 6, y0, 30, -a + i * w + (k + 1) * w / 6, Math.min(b, y1 + 8), h); })); },
  plant: ({ B, C, a, h }) => { C(0, 0, 0, h * .3, a * .5, a * .66); for (const [x, y, z, r] of [[0, 0, .72, .9], [-.35, .2, .56, .62], [.4, -.15, .6, .6], [.1, .4, .5, .5], [-.1, -.4, .62, .55]]) C(x * a, y * a, h * z - r * a * .55, h * z + r * a * .6, r * a * .55, r * a * .3, 1, 'ball'); C(0, 0, h * .28, h * .6, 14, 12); },
  bin: ({ C, a, b, h }) => { C(0, 0, 0, h, a * .8, a, b / a); C(0, 0, h - 14, h + 6, a * 1.0, a * 1.0, b / a); },
  mirror: ({ B, a, b, h }) => B(-a, -b, 0, a, b, h),
};
export function kitGeometry(item, w, d, h) {  // -> one mesh's worth, standing on 0, its middle at the origin; y up
  const parts = [], a = w / 2, b = d / 2;
  const add = (g) => { g = g.index ? g.toNonIndexed() : g; g.clearGroups(); parts.push(g); };
  const B = (x0, y0, z0, x1, y1, z1) => {
    const s = [x1 - x0, z1 - z0, y1 - y0]; if (s.some((v) => v < 1)) return;
    const r = Math.min(14, Math.min(...s) * .32), g = new RoundedBoxGeometry(s[0] / 1000, s[1] / 1000, s[2] / 1000, 2, r / 1000); g.translate((x0 + x1) / 2000, (z0 + z1) / 2000, (y0 + y1) / 2000); add(g);
  };
  const C = (x, y, z0, z1, r0, r1, flat = 1, way = '') => {
    if (z1 - z0 < 1 || r0 <= 0) return;
    if (way === 'ball') { const g = new T.IcosahedronGeometry(r0 * 1.5 / 1000, 2); g.translate(x / 1000, (z0 + z1) / 2000, y / 1000); return add(g); }
    const g = new T.CylinderGeometry(r1 / 1000, r0 / 1000, (z1 - z0) / 1000, 40, 1); if (way === 'y') g.rotateX(Math.PI / 2); g.scale(1, 1, flat); g.translate(x / 1000, (way === 'y' ? z0 : (z0 + z1) / 2) / 1000, (way === 'y' ? y + (z1 - z0) / 2 : y) / 1000); add(g);
  };
  (SHAPES[item.shape] || SHAPES.box)({ ...item, B, C, a, b, h });
  const g = mergeGeometries(parts); parts.forEach((p) => p.dispose()); g.deleteAttribute('uv'); return g;
}
export const SHAPE_NAMES = Object.keys(SHAPES);
