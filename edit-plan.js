// The floor as numbers, without a picture: what was changed (S) laid over the floor as it is (D), the rooms that come of it, what
// is wrong with it, and how the hand's movements are taken (what they catch on). Lengths in mm, plan axes (x right, y down the plan);
// angles in degrees, clockwise as seen from above (0: to the right, 90: down the plan).
//   wall   {id, a: [x, y], b: [x, y], t, lock?}: from a to b along its middle line, t thick, in any direction
//   door   {id, wall, s: [s0, s1]}: how far from its wall's a it begins and ends (a window in an inner wall is one of these too)
//   thing  {x, y, r}: its middle, and how far it was turned from where it stood
// What catches does so within a distance given by the caller: a few pixels on the screen, however far one has zoomed.
export const CELL = 50, CLEAR = 600, DOOR_H = 2000, T_NEW = 70, GRID = 10, LEAST = 200;
export const DOORS = { door: ['開き戸', 760], door_sliding: ['引き戸', 800], passage: ['開口', 900], window: ['室内窓', 1200, 900, 2000] };  // name, width; of a window also from and to what height
export const RAD = Math.PI / 180;
export const clone = (o) => JSON.parse(JSON.stringify(o));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const deg = (r) => ((r % 360) + 360) % 360;
const near = (v, a, b, by) => v >= a - by && v <= b + by;
const dot = (p, q) => p[0] * q[0] + p[1] * q[1], sub = (p, q) => [p[0] - q[0], p[1] - q[1]], add = (p, q, k = 1) => [p[0] + q[0] * k, p[1] + q[1] * k];
const round = (p) => p.map((v) => Math.round(v * 10) / 10);
const byId = (l) => new Map(l.map((x) => [x.id, x]));

// ---- a wall's own axes: s along it from a, o across it
export const span = (w) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
export const along = (w) => { const l = span(w) || 1; return [(w.b[0] - w.a[0]) / l, (w.b[1] - w.a[1]) / l]; };
export const beside = (w) => { const u = along(w); return [-u[1], u[0]]; };
export const at = (w, s, o = 0) => { const u = along(w); return [w.a[0] + u[0] * s - u[1] * o, w.a[1] + u[1] * s + u[0] * o]; };
export const angle = (w) => deg(Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) / RAD);
export const middle = (w) => [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
export const quad = (w, grow = 0, s0 = -grow, s1 = span(w) + grow) => { const o = w.t / 2 + grow; return [at(w, s0, -o), at(w, s1, -o), at(w, s1, o), at(w, s0, o)]; };
const apart = (p, q) => { const d = Math.abs(deg(p - q + 90) - 90) % 180; return Math.min(d, 180 - d); };  // between two lines, 0 to 90

export const inPoly = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; };
export const bounds = (p) => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
export const four = (r) => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
export const corners = (t, grow = 0) => { const c = Math.cos(t.r * RAD), s = Math.sin(t.r * RAD), w = t.w / 2 + grow, d = t.d / 2 + grow; return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => [t.x + a * c - b * s, t.y + a * s + b * c]); };
export function overlap(P, R) {  // how far two rectangles run into each other (0: not at all)
  let least = Infinity;
  for (const [A, B] of [[P, R], [R, P]]) for (let i = 0; i < 2; i++) {
    let nx = A[i + 1][1] - A[i][1], ny = A[i][0] - A[i + 1][0]; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
    const a = A.map((p) => p[0] * nx + p[1] * ny), b = B.map((p) => p[0] * nx + p[1] * ny), d = Math.min(Math.max(...a), Math.max(...b)) - Math.max(Math.min(...a), Math.min(...b));
    if (d <= 0) return 0;
    least = Math.min(least, d);
  }
  return least;
}
const isDoor = (d) => /^door|^passage/.test(d.kind);
const seat = (t) => /chair|stool/.test(t.cat || ''), table = (t) => /table/.test(t.cat || '');
export const flat = (t) => t.z[1] < 40;
export { isDoor };

// a plain piece of the kit (edit-kit.json) as a thing: its middle at 0, its front down the plan
export const KIT = 'kit:';
export const kitThings = (kit) => kit.items.map((k) => ({ id: KIT + k.id, label: k.label, kind: k.kind || 'furniture', cat: k.cat, front: k.shape === 'cylinder' || k.shape === 'rug' ? undefined : 90, ...(k.mount ? { mount: 1 } : {}), r: [-k.w / 2, -k.d / 2, k.w / 2, k.d / 2], z: [k.z || 0, (k.z || 0) + k.h], group: k.group, kit: k }));

export function plan(D, kit = []) {
  // the floor as it is, its walls all told from the end with the smaller number
  const W = D.walls.map((w) => { const i = Math.abs(w.a[1] - w.b[1]) < 1 ? 0 : 1; return w.a[i] <= w.b[i] ? { ...w } : { ...w, a: w.b, b: w.a }; });
  const W0 = byId(W), from = (d) => { const w = W0.get(d.wall), i = Math.abs(w.a[1] - w.b[1]) < 1 ? 0 : 1; return d.span.map((v) => v - w.a[i]); };
  const doors0 = D.doors.map((d) => ({ ...d, s: from(d) })), D0 = byId(doors0), T0 = byId([...D.things, ...kit]), Z0 = byId(D.zones);
  const steps0 = D.solids.filter((x) => x.step);  // step: a raised floor one walks on (edit_floor.py)
  const BOX = bounds(W.flatMap((w) => quad(w)));
  const levelOf = (steps) => (x, y) => steps.reduce((h, z) => (z.h > h && inPoly(z.p, x, y) ? z.h : h), 0);
  const level0 = levelOf(steps0), zoneAt = (x, y) => D.zones.find((z) => inPoly(z.p, x, y));
  const inside = (x, y) => D.zones.some((z) => inPoly(z.p, x, y)) || W.some((w) => inPoly(quad(w, 20), x, y));
  const EMPTY = () => ({ v: 2, walls: {}, nw: [], doors: {}, nd: [], things: {}, nt: [], flat: [], n: 0, note: '' });
  const base = (w, s, level) => Math.max(...[-1, 1].map((k) => level(...at(w, (s[0] + s[1]) / 2, k * (w.t / 2 + 60)))));

  function model(S) {
    const walls = W.filter((w) => S.walls[w.id] !== 0).map((w) => (S.walls[w.id] ? { ...w, ...S.walls[w.id], changed: true } : w)).concat(S.nw.map((w) => ({ ...w, isNew: true, changed: true })));
    const wall = byId(walls), zones = clone(D.zones), solids = clone(D.solids).filter((x) => !S.flat.includes(x.id));
    for (const w of walls) {  // a floor ends at the wall beside it and goes along when that is moved sideways
      const o = W0.get(w.id);
      if (!o || !w.changed || apart(angle(w), angle(o)) > .1) continue;
      const n = beside(o), by = dot(sub(w.a, o.a), n);
      if (Math.abs(by) < 1 || Math.abs(dot(sub(middle(w), middle(o)), along(o))) > span(o) * .6) continue;
      const i = Math.abs(n[0]) > .5 ? 0 : 1, c = o.a[i], sh = by * n[i], lo = Math.min(o.a[1 - i], o.b[1 - i]), hi = Math.max(o.a[1 - i], o.b[1 - i]);
      for (const [now, was] of [[zones, D.zones], [solids, D.solids]]) for (const z of now) {
        if (now === solids && !z.step) continue;
        was.find((x) => x.id === z.id).p.forEach((p, k) => { if (near(p[i], c - o.t / 2, c + o.t / 2, 40) && near(p[1 - i], lo, hi, 150)) z.p[k][i] = p[i] + sh; });
      }
    }
    const low = solids.filter((x) => x.step), level = levelOf(low), doors = [];
    const put = (d, v) => {  // kept inside its wall; one too wide for it gets narrower
      const w = wall.get(v.wall);
      if (!w) return;
      const L = span(w), len = Math.min(v.s[1] - v.s[0], L - 40);
      if (len < Math.min(450, v.s[1] - v.s[0])) return;  // a small window that is there stays
      const o = W0.get(v.wall), same = o && !w.changed && v === d, s0 = same ? v.s[0] : clamp(v.s[0], 20, L - 20 - len), s = [s0, s0 + len];
      const up = isDoor(d) || d.isNew ? base(w, s, level) - (d.isNew ? 0 : d.b0) : 0, [, , z0 = 0, z1 = DOOR_H] = (d.isNew && DOORS[d.kind]) || [];
      doors.push({ ...d, wall: v.wall, s, up, z: d.isNew ? [up + z0, up + z1] : [d.z[0] + up, d.z[1] + up] });
    };
    for (const d of doors0) if (S.doors[d.id] !== 0) put(d, S.doors[d.id] || d);
    for (const d of S.nd) put({ ...d, isNew: true, objs: [] }, d);
    const M = { walls, wall, zones, solids, doors, low, high: solids.filter((x) => !x.step), level };
    M.things = D.things.filter((t) => S.things[t.id] !== 0).map((t) => place(t, t.id, S.things[t.id], M)).concat(S.nt.map((n) => ({ ...place(T0.get(n.src), n.id, n, M), isNew: true })));
    return M;
  }
  function place(t, id, p, M) {
    const [x0, y0, x1, y1] = t.r, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, size = t.kit && p?.size, o = { src: t.id, id, label: t.label, kind: t.kind, cat: t.cat, mount: t.mount, front: t.front, kit: t.kit, x: p?.x ?? cx, y: p?.y ?? cy, r: p?.r ?? 0, w: size ? size[0] : x1 - x0, d: size ? size[1] : y1 - y0, z: size ? [t.z[0], t.z[0] + size[2]] : t.z, changed: !!p };
    const foot = (q, r) => (t.mount && t.front !== undefined ? add(q, [Math.cos((t.front + r) * RAD), Math.sin((t.front + r) * RAD)], 250) : q);
    o.out = !!p && !inside(o.x, o.y);
    o.up = o.out && t.mount ? -t.z[0] : M.level(...foot([o.x, o.y], o.r)) - (t.kit ? 0 : level0(...foot([cx, cy], 0)));
    return o;
  }
  for (const d of doors0) d.b0 = isDoor(d) ? base(W0.get(d.wall), d.s, level0) : 0;
  for (const d of doors0) d.lock = !!W0.get(d.wall).lock || !!d.own;

  // ---- what things catch on: the sides of walls, columns and other pieces
  const edges = (p, more) => { let a = 0; p.forEach((q, i) => { const r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; }); const k = a > 0 ? 1 : -1; return p.map((q, i) => { const r = p[(i + 1) % p.length], l = Math.hypot(r[0] - q[0], r[1] - q[1]) || 1; return { p: q, q: r, l, u: [(r[0] - q[0]) / l, (r[1] - q[1]) / l], n: [k * (r[1] - q[1]) / l, -k * (r[0] - q[0]) / l], ...more }; }); };
  const wallFaces = (M, not = new Set()) => [...M.walls.filter((w) => !not.has(w.id)).flatMap((w) => edges(quad(w), { wall: w.id })), ...M.high.flatMap((s) => edges(s.p, {}))].filter((f) => f.l > 5);
  const depth = (t, a) => { const c = Math.abs(Math.cos((a - t.r) * RAD)), s = Math.abs(Math.sin((a - t.r) * RAD)); return (t.w * c + t.d * s) / 2; };  // from its middle to its edge, the way a
  const cast = (o, dir, faces, max = 1e5) => {  // what a line meets first
    let best = null;
    for (const f of faces) { const k = dir[0] * f.u[1] - dir[1] * f.u[0]; if (Math.abs(k) < 1e-6) continue; const e = sub(f.p, o), t = (e[0] * f.u[1] - e[1] * f.u[0]) / k, s = (e[0] * dir[1] - e[1] * dir[0]) / k; if (t > -1 && t < max && s > -1 && s < f.l + 1 && (!best || t < best.t)) best = { t, f }; }
    return best;
  };
  const wallBehind = (M, t, reach = 90) => {  // the wall a piece hangs on
    if (t.front === undefined) return null;
    const a = (t.front + t.r + 180) * RAD, dir = [Math.cos(a), Math.sin(a)], h = cast([t.x, t.y], dir, wallFaces(M), depth(t, a / RAD) + reach);
    return h ? h.f.wall || 'column' : null;
  };

  // a piece carried to (t.x, t.y): it lies against what it comes near, its back to the wall
  function snapThing(M, t, tol, free) {
    if (free) return { ...t, x: Math.round(t.x), y: Math.round(t.y), lines: [] };
    let x = Math.round(t.x / GRID) * GRID, y = Math.round(t.y / GRID) * GRID, r = t.r;
    const faces = wallFaces(M), lines = [], c = () => [x, y];
    const off = (f, p) => dot(sub(p, f.p), f.n), on = (f, p, by) => { const s = dot(sub(p, f.p), f.u); return s > -by && s < f.l + by; };
    if (t.front !== undefined && (t.mount || t.kind === 'wet' || faces.some((f) => f.l > 400 && apart(deg(Math.atan2(f.u[1], f.u[0]) / RAD), deg(t.r)) % 90 < .6))) {
      const deep = depth({ ...t, r: 0 }, t.front), reach = t.mount ? Math.max(tol * 4, 700) : tol * 1.8;
      let best = null;
      for (const f of faces) { if (f.l < Math.min(400, t.w)) continue; const d = off(f, c()); if (d > -tol && d < deep + reach && on(f, c(), 0) && (!best || d < best.d)) best = { f, d }; }
      if (best) { const f = best.f, a = Math.atan2(f.n[1], f.n[0]) / RAD; r = deg(Math.round((a - t.front) * 10) / 10); const go = deep - off(f, c()); x += f.n[0] * go; y += f.n[1] * go; lines.push([f.p, f.q]); }
    }
    const q = { ...t, x, y, r }, others = M.things.filter((u) => u.id !== t.id && !flat(u) && !u.out && !(t.mount || u.mount) && !(seat(t) && table(u)) && !(seat(u) && table(t)) && Math.min(u.z[1], t.z[1]) - Math.max(u.z[0], t.z[0]) > 20).flatMap((u) => edges(corners(u), { soft: true }));
    const took = [];
    for (let k = 0; k < 2; k++) {  // at most two sides, not two the same way
      let best = null;
      for (const f of [...faces, ...(flat(t) ? [] : others)]) {
        const a = Math.atan2(f.n[1], f.n[0]) / RAD, sq = deg(a - q.r) % 90;
        if (Math.min(sq, 90 - sq) > .6 || took.some((n) => Math.abs(dot(n, f.n)) > .9)) continue;
        const p = [q.x, q.y], half = depth(q, a), gap = off(f, p) - half, s = dot(sub(p, f.p), f.u), wide = depth(q, a + 90);
        if (s + wide < 20 || s - wide > f.l - 20 || gap < -Math.min(half, tol * 1.5) || gap > tol * (f.soft ? .7 : 1)) continue;
        if (!best || Math.abs(gap) < Math.abs(best.gap)) best = { f, gap };
      }
      if (!best) break;
      q.x -= best.f.n[0] * best.gap; q.y -= best.f.n[1] * best.gap; took.push(best.f.n); lines.push([best.f.p, best.f.q]);
    }
    return { ...q, x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10, lines };
  }

  // ---- a wall carried, pulled at an end, turned, drawn
  const faceNear = (M, p, not, by) => { let best = null; for (const f of wallFaces(M, not)) { const s = clamp(dot(sub(p, f.p), f.u), 0, f.l), q = add(f.p, f.u, s), d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < by && (!best || d < best.d)) best = { d, q, f }; } return best; };
  const held = (M, w) => { const no = new Set([w.id, ...joined(M, w).map((j) => j.id)]); return { a: !!faceNear(M, w.a, no, 26), b: !!faceNear(M, w.b, no, 26) }; };
  function joined(M, w) {  // the ends of other walls that stand against its sides
    const L = span(w), u = along(w), n = beside(w), out = [];
    for (const v of M.walls) if (!v.lock && v.id !== w.id && apart(angle(v), angle(w)) > 30) for (const k of ['a', 'b']) { const e = sub(v[k], w.a), s = dot(e, u), o = dot(e, n); if (s > -30 - v.t / 2 && s < L + 30 + v.t / 2 && Math.abs(Math.abs(o) - w.t / 2) < 26) out.push({ id: v.id, k, side: Math.sign(o), v: clone(v) }); }
    return out;
  }
  const hung = (M, w) => M.things.filter((t) => t.mount && !t.out && wallBehind(M, t) === w.id);
  const stretch = (M, w, k, far = 9000) => {  // the end k reaches the next wall
    const no = new Set([w.id, ...joined(M, w).map((j) => j.id)]), u = along(w), dir = k === 'b' ? u : [-u[0], -u[1]], h = cast(middle(w), dir, wallFaces(M, no), far);
    return h ? round(add(middle(w), dir, h.t)) : null;
  };
  // the parts of S a wall's new place sets: its own ends, those that stand against it, what hangs on it
  function moveWall(M, id, by, tol, free) {
    const w = M.wall.get(id), u = along(w), n = beside(w), h = held(M, w), lines = [];
    let s = dot(by, u), o = dot(by, n);
    if (!free) {
      if (Math.abs(s) < tol * (h.a || h.b ? 2 : 1)) s = 0; else s = Math.round(s / GRID) * GRID;  // it stays on its track until one means it
      let best = tol * .8, to = Math.round(o / GRID) * GRID;
      for (const v of M.walls) if (v.id !== id && apart(angle(v), angle(w)) < .3) { const c = dot(sub(v.a, w.a), n); for (const e of [c, c + (v.t - w.t) / 2, c - (v.t - w.t) / 2]) if (Math.abs(e) > 1 && Math.abs(e - o) < best) { best = Math.abs(e - o); to = e; lines[0] = [v.a, v.b]; } }
      if (Math.abs(o) < tol * .5) { to = 0; lines.length = 0; }
      o = to;
    }
    const d = [u[0] * s + n[0] * o, u[1] * s + n[1] * o], now = { ...w, a: round(add(w.a, d)), b: round(add(w.b, d)) }, walls = {}, js = joined(M, w);
    if (!s && !free) { const M2 = { ...M, walls: M.walls.map((v) => (v.id === id ? now : v)) }; for (const k of ['a', 'b']) if (h[k]) { const e = stretch(M2, now, k, span(w) / 2 + 1200); if (e && Math.hypot(e[0] - now[k][0], e[1] - now[k][1]) < 1000) now[k] = e; } }
    walls[id] = { a: now.a, b: now.b };
    const L = span(now), nu = along(now), nn = beside(now);
    for (const j of js) {  // up to its side again, as long as they still meet
      const far = j.v[j.k === 'a' ? 'b' : 'a'], v = sub(j.v[j.k], far), l = Math.hypot(...v), dir = [v[0] / l, v[1] / l], k = dot(dir, nn), e = sub(far, now.a);
      if (Math.abs(k) < .3) continue;
      const t = (j.side * now.t / 2 - dot(e, nn)) / k, q = add(far, dir, t), at_ = dot(sub(q, now.a), nu);
      if (t > 150 && at_ > -60 && at_ < L + 60) walls[j.id] = { ...(walls[j.id] || { a: j.v.a, b: j.v.b }), [j.k]: round(q) };
    }
    return { walls, lines, things: Object.fromEntries(hung(M, w).map((t) => [t.id, { x: t.x + d[0], y: t.y + d[1], r: t.r }])) };
  }
  function pullEnd(M, w, k, p, tol, free) {  // the end k to p, the other end stays; -> {point, lines}
    const o = k === 'b' ? w.a : w.b, no = new Set([w.id, ...joined(M, w).map((j) => j.id)]), lines = [];
    let q = [...p];
    if (!free) {
      const v = sub(p, o), was = sub(w[k], o), dirs = []; for (let a = 0; a < 360; a += 45) dirs.push([Math.cos(a * RAD), Math.sin(a * RAD), 1]);
      const wl = Math.hypot(...was); if (wl > 1) dirs.push([was[0] / wl, was[1] / wl, 1.4]);
      let best = tol, dir = null;
      for (const d of dirs) { const s = dot(v, d), e = Math.abs(v[0] * d[1] - v[1] * d[0]) / d[2]; if (s > 0 && e < best) { best = e; dir = d; } }
      const l0 = Math.hypot(...v) || 1; dir = dir || [v[0] / l0, v[1] / l0]; let l = dot(v, dir), got = false;
      const inWall = M.walls.some((x) => !no.has(x.id) && inPoly(quad(x), ...p)) || M.high.some((x) => inPoly(x.p, ...p));
      for (const f of wallFaces(M, no)) { const h = cast(o, dir, [f]); if (h && dot(dir, f.n) < 0 && h.t > LEAST && (Math.abs(h.t - l) < tol * 1.2 || (inWall && h.t < l && l - h.t < 700 && inPoly(quad({ a: f.p, b: f.q, t: 1400 }), ...p))) && (!got || Math.abs(h.t - l) < Math.abs(got - l))) got = h.t; }
      if (got) l = got; else {
        let near_ = tol * .6, to = Math.round(l / GRID) * GRID;
        if (Math.min(Math.abs(dir[0]), Math.abs(dir[1])) < .02) for (const x of M.walls) if (x.id !== w.id) for (const e of [x.a, x.b]) { const s = dot(sub(e, o), dir); if (s > LEAST && Math.abs(s - l) < near_) { near_ = Math.abs(s - l); to = s; lines[0] = [e, add(o, dir, s)]; } }
        l = to;
      }
      q = add(o, dir, Math.max(LEAST, l));
    } else if (Math.hypot(...sub(p, o)) < LEAST) return { point: w[k], lines };
    return { point: round(q), lines };
  }
  function turnWall(M, w, a) {  // about its middle; what hangs on it turns along
    const m = middle(w), l = span(w) / 2, by = a - angle(w), c = Math.cos(by * RAD), s = Math.sin(by * RAD), u = [Math.cos(a * RAD), Math.sin(a * RAD)];
    return { walls: { [w.id]: { a: round(add(m, u, -l)), b: round(add(m, u, l)) } }, things: Object.fromEntries(hung(M, w).map((t) => { const e = sub([t.x, t.y], m); return [t.id, { x: m[0] + e[0] * c - e[1] * s, y: m[1] + e[0] * s + e[1] * c, r: deg(t.r + by) }]; })) };
  }
  const startWall = (M, p, tol) => { const f = faceNear(M, p, new Set(), tol); const w = M.walls.find((x) => inPoly(quad(x), ...p)); return { p: f && !w ? round(f.q) : p.map((v) => Math.round(v / GRID) * GRID), on: !!(f || w) }; };
  function drawWall(M, o, p, tol, free) {  // from o to p; begun inside a wall it starts at that wall's side
    const w = { id: 'draft', a: o, b: o, t: T_NEW }, r = pullEnd(M, w, 'b', p, tol, free); let a = o;
    const q = M.walls.find((x) => inPoly(quad(x, 1), ...o));
    if (q) { const v = sub(r.point, o), l = Math.hypot(...v) || 1, h = edges(quad(q)).map((f) => cast(o, [v[0] / l, v[1] / l], [f])).filter(Boolean).sort((x, y) => y.t - x.t)[0]; if (h) a = round(add(o, [v[0] / l, v[1] / l], h.t)); }
    return { ...w, a, b: r.point, lines: r.lines };
  }
  function slideDoor(M, d, p, grab, tol) {  // along its wall, or over to another one it is brought to
    const l = d.s[1] - d.s[0], dist = (w) => { const e = sub(p, w.a), s = dot(e, along(w)), o = Math.abs(dot(e, beside(w))); return s < -200 || s > span(w) + 200 ? Infinity : o; };
    let w = M.wall.get(d.wall), g = grab;
    for (const v of M.walls) if (!v.lock && v.id !== w.id && span(v) > l + 40 && dist(v) < 350 && dist(v) + 180 < dist(w)) { w = v; g = l / 2; }
    const L = span(w), free = L - l; let s = clamp(Math.round((dot(sub(p, w.a), along(w)) - g) / GRID) * GRID, 20, free - 20);
    for (const e of [free / 2, 60, free - 60]) if (Math.abs(e - s) < tol * .7 && e > 20 && e < free - 20) { s = e; break; }
    for (const x of M.doors) if (x.id !== d.id && x.wall === w.id && s < x.s[1] + 30 && s + l > x.s[0] - 30) s = s + l / 2 < (x.s[0] + x.s[1]) / 2 ? x.s[0] - 30 - l : x.s[1] + 30;
    return s < 19 || s > free - 19 ? null : { wall: w.id, s: [s, s + l] };
  }

  function openingAt(M, kind, w, s) {  // where in this wall one of that kind can be, its middle as near to s as the others there let it; null: nowhere
    const L = span(w), want = Math.min(DOORS[kind][1], L - 60); let from = 30, best = null;
    for (const d of [...M.doors.filter((x) => x.wall === w.id).sort((a, b) => a.s[0] - b.s[0]), null]) {
      const to = d ? d.s[0] - 40 : L - 30, l = Math.min(want, to - from);
      if (l >= 500) { const m = clamp(Math.round(s / GRID) * GRID, from + l / 2, to - l / 2), off = Math.abs(m - s) + want - l; if (!best || off < best.off) best = { off, s: [m - l / 2, m + l / 2] }; }
      if (d) from = d.s[1] + 40;
    }
    return best && { wall: w.id, s: best.s };
  }
  const roomBeside = (M, d) => {  // how far an opening can get wider or go, either way: to the next one or the wall's end
    const on = M.doors.filter((x) => x.wall === d.wall && x.id !== d.id);
    return [Math.max(0, ...on.filter((x) => x.s[1] <= d.s[0] + 1).map((x) => x.s[1])), Math.min(span(M.wall.get(d.wall)), ...on.filter((x) => x.s[0] >= d.s[1] - 1).map((x) => x.s[0]))];
  };

  // ---- how far it is from a piece to what stands next, its own four ways
  function clearWays(M, t) {
    const out = [], stops = [...wallFaces(M), ...M.things.filter((u) => u.id !== t.id && !flat(u) && !u.mount && !u.out && !(seat(t) || seat(u))).flatMap((u) => edges(corners(u)))];
    for (const k of [0, 90, 180, 270]) { const a = t.r + k, dir = [Math.cos(a * RAD), Math.sin(a * RAD)], h = depth(t, a), o = add([t.x, t.y], dir, h - 5), c = cast(o, dir, stops.filter((f) => dot(f.n, dir) < 0), 6000); if (c && c.t > 25) out.push({ a: add(o, dir, 5), b: add(o, dir, c.t), len: c.t - 5 }); }
    return out;
  }
  function wallWays(M, w) {  // from a wall to the next one either side of its middle
    const m = span(w) / 2, n = beside(w), faces = wallFaces(M, new Set([w.id])).filter((f) => f.l > 300), out = [];
    for (const k of [-1, 1]) { const o = at(w, m, k * w.t / 2), dir = [n[0] * k, n[1] * k], c = cast(o, dir, faces, 9000); if (c && c.t > 25) out.push({ a: o, b: add(o, dir, c.t), len: c.t }); }
    return out;
  }

  // ---- what is wrong with it
  const doorQuad = (M, d, deep, more = 0) => { const w = M.wall.get(d.wall); return quad({ ...w, t: w.t + 2 * deep }, 0, d.s[0] - more, d.s[1] + more); };
  function clashes(M) {
    const out = [], th = M.things.filter((t) => !flat(t) && !t.out), Q = new Map(th.map((t) => [t.id, corners(t)])), solid = M.high.filter((x) => x.p.length === 4);
    const boxed = (o, q) => [o, q, bounds(q)], W_ = M.walls.map((w) => boxed(w, quad(w))), D_ = M.doors.filter(isDoor).map((d) => boxed(d, doorQuad(M, d, CLEAR)));  // once for all: this runs at every move of the hand
    for (const t of th) {
      const q = Q.get(t.id), say = (text, w) => out.push({ id: t.id, text: `${name(t)}：${text}`, key: `${t.id}|${w}` });
      if (t.mount) { if (!wallBehind(M, t)) say('取り付ける壁がありません', 'hang'); continue; }
      const b = bounds(q), meets = ([, r, c], by) => b[0] < c[2] && b[2] > c[0] && b[1] < c[3] && b[3] > c[1] && overlap(q, r) > by;
      for (const x of W_) if (meets(x, 25)) { const [w] = x; say('壁に当たっています', `w${w.id}`); break; }
      for (const s of solid) if (overlap(q, s.p) > 25) { say('柱型・PSに当たっています', `s${s.id}`); break; }
      for (const x of D_) if (!(x[0].own && t.cat === 'shower-unit') && meets(x, 80)) { const [d] = x; say('ドアの前60cmがふさがります', `d${d.id}`); break; }
      for (const u of th) if (u.id > t.id && !u.mount && Math.min(t.z[1] + t.up, u.z[1] + u.up) - Math.max(t.z[0] + t.up, u.z[0] + u.up) > 20 && !(seat(t) && table(u)) && !(seat(u) && table(t)) && overlap(q, Q.get(u.id)) > 40) say(`${name(u)}と重なっています`, `t${u.id}`);
    }
    for (const w of M.walls) if (w.changed && !w.lock && !inside(...middle(w))) out.push({ id: w.id, wall: true, text: `${wallName(w)}：建物の外にあります`, key: `${w.id}|out` });
    return out;
  }

  // ---- the rooms, found again after every change: what the walls enclose, on a grid. Reached: one gets there from the entry (D.entry)
  // through doors; a room that could not be entered as the floor is (a shaft) is no fault of the visitor's
  let shut = null;
  const rooms = (M) => { if (!shut) { shut = new Set(); shut = new Set(found(model(EMPTY())).filter((r) => !r.reached).map((r) => r.main)); } return found(M); };
  const GX = BOX[0] - 100, GY = BOX[1] - 100, GW = Math.ceil((BOX[2] - GX + 100) / CELL), GH = Math.ceil((BOX[3] - GY + 100) / CELL);
  const X = (c) => GX + (c % GW + .5) * CELL, Y = (c) => GY + (((c / GW) | 0) + .5) * CELL;
  const cellsOf = (p, f) => { const b = bounds(p); for (let j = Math.max(0, Math.floor((b[1] - GY) / CELL)); j <= Math.min(GH - 1, Math.floor((b[3] - GY) / CELL)); j++) for (let i = Math.max(0, Math.floor((b[0] - GX) / CELL)); i <= Math.min(GW - 1, Math.floor((b[2] - GX) / CELL)); i++) { const c = j * GW + i; if (inPoly(p, X(c), Y(c))) f(c); } };
  let zoneIn = null;  // the zone of each square: they never change
  const areaOf = (z) => { if (!z.cells) { let a = 0; z.p.forEach((p, i) => { const q = z.p[(i + 1) % z.p.length]; a += p[0] * q[1] - q[0] * p[1]; }); z.cells = Math.abs(a) / 2 / CELL / CELL; } return z.cells; };
  function found(M) {
    const g = new Int16Array(GW * GH);
    for (const w of M.walls) cellsOf(quad({ ...w, t: Math.max(w.t, apart(angle(w), 0) % 90 < 1 || apart(angle(w), 0) > 89 ? 100 : 130) }, 0, -30, span(w) + 30), (c) => { g[c] = -1; });  // a thin wall must not fall between two squares
    for (const s of M.high) cellsOf(s.p, (c) => { g[c] = -1; });
    const list = [], stack = [];
    for (let k = 0; k < g.length; k++) {
      if (g[k]) continue;
      const n = list.length + 1, cells = []; let out = false; g[k] = n; stack.push(k);
      while (stack.length) { const c = stack.pop(), x = c % GW, y = (c / GW) | 0; cells.push(c); if (!x || !y || x === GW - 1 || y === GH - 1) out = true;
        for (const [ok, e] of [[x, c - 1], [x < GW - 1, c + 1], [y, c - GW], [y < GH - 1, c + GW]]) if (ok && !g[e]) { g[e] = n; stack.push(e); } }
      list.push({ n, cells, out });
    }
    const of = (x, y) => { const i = Math.floor((x - GX) / CELL), j = Math.floor((y - GY) / CELL); return i < 0 || j < 0 || i >= GW || j >= GH ? 0 : g[j * GW + i]; };
    const link = new Map(list.map((r) => [r.n, new Set()]));
    for (const d of M.doors) { if (!isDoor(d) && d.kind !== 'ev_door') continue; const w = M.wall.get(d.wall), m = (d.s[0] + d.s[1]) / 2, o = w.t / 2 + 120, a = of(...at(w, m, -o)), b = of(...at(w, m, o)); if (a > 0 && b > 0 && a !== b) { link.get(a).add(b); link.get(b).add(a); } }
    const in_ = list.filter((r) => !r.out && r.cells.length >= 160);
    zoneIn ??= Array.from(g, (_, c) => zoneAt(X(c), Y(c)));
    for (const r of in_) {
      const count = new Map(); for (const c of r.cells) { const z = zoneIn[c]; if (z) count.set(z.id, (count.get(z.id) || 0) + 1); }
      const most = [...count].sort((a, b) => b[1] - a[1]); r.zones = most.filter(([id, n]) => n > .4 * areaOf(Z0.get(id))).map(([id]) => id); r.main = most[0]?.[0]; r.area = r.cells.length * CELL * CELL / 1e6;
    }
    const hall = in_.find((r) => r.zones.includes(D.entry)), seen = new Set(hall ? [hall.n] : []), todo = [...seen];  // the way in: from the hall, through every door that is there
    while (todo.length) for (const n of link.get(todo.pop())) if (!seen.has(n)) { seen.add(n); todo.push(n); }
    for (const r of in_) { r.reached = seen.has(r.n) || shut.has(r.main); r.spot = widest(r, g, M); r.name = r.zones.length > 3 ? `${unitOf(r.zones[0])} 一室` : r.zones.length ? [...new Set(r.zones.map((id) => short(Z0.get(id).name)))].join('＋') : D.well && inPoly(D.well, ...r.spot) ? '階段' : '新しい部屋'; }
    return in_;
  }
  function widest(r, g, M) {  // where the name goes: as far as can be from the walls, off the furniture if there is room
    const dist = new Float32Array(g.length), taken = M.things.filter((t) => !flat(t) && !t.out).map((t) => { const b = bounds(corners(t)); return [b[0] - 350, b[1] - 120, b[2] + 350, b[3] + 120]; }), l = Int32Array.from(r.cells).sort(), v = (c) => (g[c] === r.n ? dist[c] : 0);
    for (const c of l) dist[c] = Math.min(v(c - 1), v(c - GW)) + 1;
    for (let k = l.length - 1; k >= 0; k--) { const c = l[k]; dist[c] = Math.min(dist[c], v(c + 1) + 1, v(c + GW) + 1); }
    let best = [-99, 0, 0];
    for (const c of l) { const x = X(c), y = Y(c), s = Math.min(dist[c], 14) - (taken.some((b) => x > b[0] && x < b[2] && y > b[1] && y < b[3]) ? 9 : 0); if (s > best[0]) best = [s, x, y]; }
    return [best[1], best[2]];
  }

  // ---- how things are called, and what was changed in words
  const plainName = (t) => (t.kit ? t.label : t.label.replace(/\d+$/, '')), cm = (v) => Math.round(v / 10);
  const unitOf = (id) => (id.match(/-(\d{2,4})$/) || [])[1] || '', short = (n) => n.replace(/\s*[\d.]+帖$/, '');
  function name(t) { const o = T0.get(t.src), z = o && zoneAt((o.r[0] + o.r[2]) / 2, (o.r[1] + o.r[3]) / 2), u = z && unitOf(z.id); return (u && !t.isNew ? `${u} ` : '') + t.label; }
  function wallName(w) {
    if (!W0.has(w.id)) return '追加した壁';
    const o = W0.get(w.id), m = span(o) / 2, [a, b] = [-1, 1].map((k) => at(o, m, k * (o.t / 2 + 150))).sort((p, q) => p[0] + p[1] - q[0] - q[1]).map((p) => zoneAt(...p)), u = unitOf((a || b)?.id || ''), n = [...new Set([a?.name, b?.name].filter(Boolean).map(short))];
    return `${u ? u + ' ' : ''}${n.length === 2 ? `${n[0]}と${n[1]}の間の壁` : `${n[0] || ''}の壁`}`;
  }
  const opening = (d) => (/^window/.test(d.kind) ? '窓' : 'ドア');
  const len = (v) => (Math.abs(v) >= 1000 ? `${(Math.abs(v) / 1000).toFixed(2)}m` : `${Math.round(Math.abs(v) / 10)}cm`);
  const went = (dx, dy) => [Math.abs(dx) >= 5 && `${dx > 0 ? '右' : '左'}へ${len(dx)}`, Math.abs(dy) >= 5 && `${dy > 0 ? '下' : '上'}へ${len(dy)}`].filter(Boolean).join('・');
  function changes(S, M) {
    const out = [], gone = [], away = [], pend = [], shifts = [];
    for (const [id, v] of Object.entries(S.walls)) if (v) { const o = W0.get(id), m = sub(middle({ ...o, ...v }), middle(o)); shifts.push(Math.abs(dot(m, beside(o)))); }
    for (const [id, v] of Object.entries(S.walls)) {
      const o = W0.get(id);
      if (!v) { gone.push(wallName(o)); continue; }
      const w = { ...o, ...v }, m = sub(middle(w), middle(o)), l = span(w) - span(o), turn = apart(angle(w), angle(o)), side = Math.abs(dot(m, beside(o))) > 5, slid = Math.abs(dot(m, along(o))) > Math.abs(l) / 2 + 5;
      const t = [(side || slid) && went(...(slid || turn > .5 ? m : beside(o).map((n) => n * dot(m, beside(o))))), turn > .5 && `${Math.round(turn)}°回転`, Math.abs(l) >= 10 && !(shifts.some((x) => x > 5 && Math.abs(x - Math.abs(l)) < 2) && !side) && `長さ${l > 0 ? '＋' : '−'}${len(l)}`].filter(Boolean).join('、');
      if (t) out.push(`${wallName(o)}：${t}`);
    }
    if (gone.length) out.unshift(gone.length > 4 ? `間仕切り壁 ${gone.length}枚をなくす` : `なくす壁：${gone.join('、')}`);
    for (const w of S.nw) out.push(`壁を追加：長さ${len(span(w))}`);
    for (const d of M.doors) { if (d.isNew) { out.push(`${DOORS[d.kind][0]}を追加：幅${Math.round((d.s[1] - d.s[0]) / 10)}cm`); continue; } const v = S.doors[d.id], o = D0.get(d.id); if (v) { const p = at(M.wall.get(d.wall), (d.s[0] + d.s[1]) / 2), q = at(W0.get(o.wall), (o.s[0] + o.s[1]) / 2); if (v.wall !== o.wall || Math.hypot(...sub(p, q)) > 30) out.push(`${opening(o)}を移動：${wallName(W0.get(o.wall))}`); } }
    for (const [id, v] of Object.entries(S.doors)) if (!v && S.walls[D0.get(id).wall] !== 0) out.push(`${opening(D0.get(id))}をなくす：${wallName(W0.get(D0.get(id).wall))}`);
    for (const t of M.things) if (t.out) pend.push(plainName(t));
    for (const [id, v] of Object.entries(S.things)) { const o = T0.get(id), t = v && M.things.find((x) => x.id === id); if (!v) { away.push(name(place(o, id, null, M))); continue; } if (!t.out) out.push(`${name(t)}：${[went(v.x - (o.r[0] + o.r[2]) / 2, v.y - (o.r[1] + o.r[3]) / 2), Math.round(deg(v.r)) % 360 && `${Math.round(deg(v.r))}°回転`].filter(Boolean).join('・') || '移動'}`); }
    if (away.length) out.push(away.length > 6 ? `設備 ${away.length}点をなくす` : `なくす：${away.join('、')}`);
    for (const t of M.things) if (t.isNew && !t.out) out.push(`${plainName(t)}を追加${t.kit ? `：幅${cm(t.w)}×奥行${cm(t.d)}×高さ${cm(t.z[1] - t.z[0])}cm` : ''}`);
    if (S.flat.length) out.push(`段差のある床 ${S.flat.length}か所を平らにする`);
    return { list: out, pending: pend };
  }
  function wet(S, M) {
    const l = Object.entries(S.things).filter(([id]) => T0.get(id).kind === 'wet').map(([id, v]) => `${name({ src: id, label: T0.get(id).label })}${v ? 'の移動' : 'の撤去'}：給排水の位置`).concat(M.things.filter((t) => t.isNew && !t.out && t.kind === 'wet').map((t) => `${t.label}の追加：給排水の位置`));
    return l.length > 4 ? [`水まわりの設備 ${l.length}点：給排水の位置`] : l;
  }
  // the changes put into S: only what differs from the floor as it is stays there
  const setWall = (S, id, v) => { const n = S.nw.find((w) => w.id === id), o = W0.get(id); if (n) { n.a = v.a; n.b = v.b; } else if (['a', 'b'].every((k) => Math.hypot(...sub(v[k], o[k])) < .6)) delete S.walls[id]; else S.walls[id] = { a: v.a, b: v.b }; };
  const setThing = (S, id, p) => { const n = S.nt.find((t) => t.id === id), v = { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, r: Math.round(deg(p.r) * 10) / 10 % 360 }; if (n) { Object.assign(n, v); return; } const o = T0.get(id); if (Math.hypot(v.x - (o.r[0] + o.r[2]) / 2, v.y - (o.r[1] + o.r[3]) / 2) < 5 && !v.r) delete S.things[id]; else S.things[id] = v; };
  function setSize(S, t, size) {  // a piece of the kit made larger or smaller: its back stays where it is
    const n = S.nt.find((x) => x.id === t.id), a = ((t.front ?? 90) + t.r) * RAD, by = t.front === undefined ? 0 : (size[1] - t.d) / 2;
    n.size = size.map(Math.round); n.x = Math.round((t.x + Math.cos(a) * by) * 10) / 10; n.y = Math.round((t.y + Math.sin(a) * by) * 10) / 10;
  }
  // what comes from a link, the Drive or this browser: taken over piece by piece. What tells of something that is no longer there, of a
  // wall, a door or a column that must stay, or makes no sense is left out; what is no layout at all throws
  const STEPS = steps0.map((s) => s.id);
  function fit(S) {
    if (S?.v !== 2) throw new Error('no layout');
    const ok = (...n) => n.every((v) => typeof v === 'number' && Math.abs(v) < 1e5), two = (p) => Array.isArray(p) && p.length === 2 && ok(...p), obj = (m) => (m && typeof m === 'object' && !Array.isArray(m) ? Object.entries(m) : []);
    const pick = (m, may, good) => Object.fromEntries(obj(m).filter(([id, v]) => may(id) && (v === 0 || (v && good(v))))), seen = new Set(), list = (l, mark, good) => (Array.isArray(l) ? l : []).filter((x) => x && new RegExp(`^${mark}\\d+$`).test(x.id) && !seen.has(x.id) && good(x) && seen.add(x.id));
    const ends = (w) => two(w.a) && two(w.b) && span(w) >= 1, spot = (t) => ok(t.x, t.y, t.r), o = EMPTY();
    o.walls = pick(S.walls, (id) => W0.has(id) && !W0.get(id).lock, ends);
    o.nw = list(S.nw, 'n', (w) => ends(w) && ok(w.t) && w.t > 0);
    const free = new Set([...W.filter((w) => !w.lock).map((w) => w.id), ...o.nw.map((w) => w.id)]), on = (d) => free.has(d.wall) && two(d.s) && d.s[1] > d.s[0];
    // the door of a unit shower stays with it, but where it is on its wall is told anew when the wall gets longer or shorter (keepDoors)
    o.doors = Object.fromEntries(Object.entries(pick(S.doors, (id) => D0.has(id) && !W0.get(D0.get(id).wall).lock, on)).filter(([id, v]) => !D0.get(id).own || (v && v.wall === D0.get(id).wall)));
    o.nd = list(S.nd, 'd', (d) => on(d) && DOORS[d.kind] && ok(d.flip));
    o.things = pick(S.things, (id) => T0.has(id) && !T0.get(id).kit, spot);
    o.nt = list(S.nt, 't', (t) => T0.has(t.src) && spot(t) && (!T0.get(t.src).kit || (Array.isArray(t.size) && t.size.length === 3 && ok(...t.size) && t.size.every((v) => v > 0))));
    o.flat = (Array.isArray(S.flat) ? S.flat : []).filter((id) => STEPS.includes(id));
    o.n = Math.max(0, ok(S.n) ? S.n : 0, ...[...seen].map((id) => +id.slice(1)));
    return clone(o);
  }
  const setDoor = (S, id, v) => { const n = S.nd.find((d) => d.id === id); if (n) Object.assign(n, v); else S.doors[id] = { wall: v.wall, s: v.s }; };
  function keepDoors(S, M, w, now) {  // a wall made longer or shorter: its doors stay where they are, though the end a they are counted from moves
    const more = span({ ...w, ...now }) - span(w), by = Math.abs(more) < .5 ? 0 : Math.hypot(...sub(now.b, w.b)) < .5 ? more : -dot(sub(now.a, w.a), along(w));
    if (Math.abs(by) < .5) return;
    for (const d of M.doors) if (d.wall === w.id) setDoor(S, d.id, { wall: w.id, s: [d.s[0] + by, d.s[1] + by] });
  }
  return { W0, D0, T0, BOX, EMPTY, model, rooms, clashes, changes, wet, name, wallName, len, zoneAt, inside, wallBehind, joined, held, stretch, snapThing, moveWall, pullEnd, turnWall, startWall, drawWall, slideDoor, openingAt, roomBeside, clearWays, wallWays, setWall, setThing, setSize, setDoor, fit, keepDoors, STEPS };
}
