// On foot. While the camera goes down into a room from the opened floor, or on from one panorama to the next, the
// panoramas lie on the shapes of what they show (on_foot.py: the room, what hangs in it, what one sees through its doors and
// windows; every face turned to where it is seen from), so everything shifts as it does for someone walking. A panorama is
// given as its pictures: the whole of it, small, and its two halves (build.py: the tiles a phone gets)
import * as THREE from 'three';

const NOTHING = 999, FAR = 100;  // m: where nothing stands, or further off than FAR (app.js: the camera's far plane), one sees that far
const VERT = `varying vec3 at; invariant gl_Position;
  void main() { vec4 p = modelMatrix * vec4(position, 1.0); at = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }`;
// what a place n knows: how far it sees each way (far.r; .g: to the first pane of glass), its pictures, its tone (below: both, fill)
const placeOf = (n, halves) => `uniform samplerCube far${n}, tone${n}; uniform sampler2D all${n}${halves ? `, left${n}, right${n}` : ''}; uniform vec3 eye${n}, got${n}; uniform mat3 turn${n};
  vec2 at${n}(vec3 d) {  // where in its panorama that way lies
    d = normalize(d) * turn${n};
    return vec2(fract(atan(d.z, d.x) / 6.2831853), acos(clamp(d.y, -1.0, 1.0)) / 3.1415927);
  }
  vec3 look${n}(vec3 d) {  // what it shows there
    vec2 p = at${n}(d);
    vec3 c = textureLod(all${n}, p, 0.0).rgb;${halves ? `
    vec2 h = vec2(fract(p.x * 2.0), p.y);
    c = p.x < 0.5 ? mix(c, textureLod(left${n}, h, 0.0).rgb, got${n}.y) : mix(c, textureLod(right${n}, h, 0.0).rgb, got${n}.z);` : ''}
    return c;
  }${halves ? `
  vec3 fine${n}(vec3 d, vec3 c) {  // what of that (c) a picture half as fine would not show, by its lightness
    vec2 p = at${n}(d), h = vec2(fract(p.x * 2.0), p.y), t = 1.5 / vec2(textureSize(left${n}, 0)), u = vec2(t.x, -t.y);
    vec3 even = p.x < 0.5 ? textureLod(left${n}, h + t, 0.0).rgb + textureLod(left${n}, h - t, 0.0).rgb + textureLod(left${n}, h + u, 0.0).rgb + textureLod(left${n}, h - u, 0.0).rgb
      : textureLod(right${n}, h + t, 0.0).rgb + textureLod(right${n}, h - t, 0.0).rgb + textureLod(right${n}, h + u, 0.0).rgb + textureLod(right${n}, h - u, 0.0).rgb;
    return (p.x < 0.5 ? got${n}.y : got${n}.z) * clamp((c - 0.25 * even) / (c + 0.05), -0.5, 0.5);
  }` : ''}
  vec2 reach${n}(vec3 d) { return textureLod(far${n}, d, 0.0).rg; }
  float split${n}() { return split * smoothstep(0.0, 1.5, distance(cameraPosition, eye${n})); }  // close to it one looks through the pane as it does
  float free${n}(vec3 d, vec3 no, float h, float slack) { return step(upto(d, no, h) - slack, reach${n}(d).r); }  // whether nothing stands before the plane that way
  // how it sees the surface there, which lies as no says and which one looks at along v from as far as r. x: how well: not
  // where it is hidden, badly by the outline of what stands before it, whose colour runs over (not clean), and where it sees it
  // much more aslant or from much further off; y: whether at all, next to nothing through glass that one does not look through
  // oneself: what the glass mirrors lies over it; z: whether it is clean there, less so through a pane between the two ends
  // (split).${halves ? ' From where it stands it sees all one sees' : ''}
  // Far off, what a wire hides is taken from beside it (d moves)
  vec3 sees${n}(inout vec3 d, vec3 no, vec3 v, float r) {
    float l = length(d), h = dot(no, d), c = abs(h) / l, slack = 0.02 + l * 0.02;
    vec2 f = reach${n}(d);
    vec3 u = normalize(cross(d, vec3(0.31, 0.9, 0.2))) * l * RIM, w = cross(d / l, u) * 0.87, q1 = d + u, q2 = d - 0.5 * u + w, q3 = d - 0.5 * u - w;
    vec3 rim = vec3(reach${n}(q1).r, reach${n}(q2).r, reach${n}(q3).r), plane = vec3(upto(q1, no, h), upto(q2, no, h), upto(q3, no, h));
    // where what lies beside it is nearer, a wall in a corner, half a dot of how far it looked belongs to that
    float next = min(rim.x, min(rim.y, rim.z)), it = step(l - close(l, c, PX${n}) - max(0.0, l - next) / (PX${n} * RIM), f.r), pane = step(f.g, l - 0.02);
    vec3 free = vec3(greaterThan(rim, min(plane, l) - slack));
    float clean = it * free.x * free.y * free.z, some = free.x + free.y + free.z;
    // how it lies there on the whole: a towel is not flat, and each of its creases must not take another picture. What lies behind
    // its own outline does not tell that, and a flat one lies as it is
    vec3 face = clean > 0.0 && max(rim.x, max(rim.y, rim.z)) < 1.1 * l + 0.05 ? normalize(cross(q2 * rim.y - q1 * rim.x, q3 * rim.z - q1 * rim.x)) : no;
    if (abs(dot(face, no)) > 0.9) face = no;
    float dots = abs(dot(face, d)) * r * r / (l * l * l * max(abs(dot(face, v)), 0.02));  // of its picture to one of the screen's, on the surface
    if (l > 8.0 && clean < 0.5 && it + some > 0.5 && min(min(f.r, rim.x), min(rim.y, rim.z)) > 5.0) {
      if (some > 0.5) d = some > 2.5 ? q1 : (free.x * q1 + free.y * q2 + free.z * q3) / some;
      it = clean = 1.0;
    }
    it *= mix(1.0, 0.000001, pane * apart${n});
    clean *= it * (1.0 - 0.8 * pane * split${n}());
    return ${halves ? `mix(vec3(1.0), vec3(clean * smoothstep(0.05, 0.5, dots), it, clean), smoothstep(0.0, 0.01 * min(l, min(f.r, next)), distance(cameraPosition, eye${n})))` : 'vec3(clean * smoothstep(0.05, 0.5, dots), it, clean)'};
  }
  // t: its tone that way. rim: how much the outline of what stands before the place there shows from here; bare: how much its
  // picture counts there. Close to where it was taken an outline has hardly moved; the glow of a lamp shows at once
  float rim${n}(vec4 t) { return match * t.g * smoothstep(0.0, 0.15, distance(cameraPosition, eye${n})); }
  float bare${n}(vec4 t) { return 1.0 - max(match * t.a * smoothstep(0.0, 0.06, distance(cameraPosition, eye${n})), 0.7 * rim${n}(t)); }
  float beyond${n}(vec3 d) {  // whether the place is on the other side of a pane than where one is, told by an eye that is where one is
    vec2 f = reach${n}(d);
    return step(f.g, min(f.r, length(d) - 0.02)) * (1.0 - apart${n});
  }
  // what it sees when it looks beside the place d, by w. a: what that counts: the closer to the place the more; little where it
  // is not clean, not of the same surface, on the other side of a pane than the place (there), where it is the face of something
  // the place lies behind, and through a pane between the two ends
  vec4 beside${n}(vec3 d, vec3 no, vec3 w, float there) {
    vec3 p = d + w, q = normalize(p), u = normalize(cross(q, vec3(0.31, 0.9, 0.2))) * RIM, v = cross(q, u) * 0.87, q1 = q + u, q2 = q - 0.5 * u + v, q3 = q - 0.5 * u - v;
    vec2 f = reach${n}(p);
    float l = f.r, pane = step(f.g, l - 0.02);
    vec3 rim = vec3(reach${n}(q1).r, reach${n}(q2).r, reach${n}(q3).r), even = step(abs(rim - l), vec3(0.02 + 0.06 * l)), off = q * l - d;
    vec3 face = cross(q2 * rim.y - q1 * rim.x, q3 * rim.z - q1 * rim.x);
    float by = 0.0004 + dot(off, off), behind = max(0.0, dot(off, face) * -sign(dot(face, q))) / max(length(face), 1e-20);
    float level = step(abs(dot(off, no)), 0.02 + 0.01 * l), good = max(even.x * even.y * even.z, 0.05 * split * level);  // rather the same floor through the leaves than through the pane
    good *= (1.0 - split${n}() * pane) * step(abs(abs(pane - apart${n}) - there), 0.5) * mix(0.03, 1.0, level);
    return vec4(textureLod(all${n}, at${n}(p), 0.0).rgb, 1.0) * max(0.001, good) / (by * by * (1.0 + min(1000000.0, pow(behind * 25.0, 6.0))));
  }`;

export function makeWalk({ renderer, camera, touch }) {
  const SMALL = 5, sizes = [touch ? 512 : 1024, 512];  // pieces.py PICTURES; px: how finely the ends look round, and the places on the way
  const PLACES = `
    const float PXA = ${sizes[0]}.0, PXB = PXA, PXM = ${sizes[1]}.0, PXN = PXM, RIM = 0.004;  // rad: how far the colour of a thing runs over beside its outline
    float upto(vec3 d, vec3 no, float h) { float w = h / dot(no, d); return length(d) * (w > 0.0 ? min(w, 1.5) : 1.5); }  // m: that way to the plane (no, h)
    float close(float l, float c, float px) { return 0.004 + l * (0.0012 + 0.5 / px * sqrt(max(0.0, 1.0 - c * c)) / max(c, 0.05)); }  // m: how far off its place a surface l away may seem, looked at under the cosine c
    uniform float k, alpha, match, down, mid, lean, lid, split, over, told, apartA, apartB, apartM, apartN;  // split: a pane lies between the two ends, apart: between that place and where one is; mid: which of the two ends (0, 1) the pictures from the way are exposed as; lean: how much closer M is than N (1: there is no N); told: what none of them sees is painted magenta (check_walks.py)
    ${placeOf('A', true)} ${placeOf('B', true)} ${placeOf('M', false)} ${placeOf('N', false)}
    const float LEAST = 0.004;
    float near(vec3 d, vec3 v) { float x = 1.0 / (1.002 - dot(normalize(d), v)); return x * x; }  // how close to v that way is
    // a picture's tone (t) as its exposure moves it: what is light comes close to white and never past it
    vec3 odds(vec3 c) { return (c + LEAST) / (1.0 + LEAST - c); }
    vec3 toned(vec3 c, vec4 t, float by) { vec3 o = odds(c) * exp(vec3(t.r, 0.5 * (t.r + t.b), t.b) * by * match); return o * (1.0 + 2.0 * LEAST) / (1.0 + o) - LEAST; }`;
  // the places a picture is taken from: 0 where one is, or comes down to, 1 where one goes, from 2 on the way (view.share: of the
  // way), of which the closest two count. due: it has not looked round yet. tone: how much lighter the first shows what lies that
  // way than the second does (log), in red and blue; g, a: as edges.g and .r (below). air: the same for the sky, where the light
  // lies differently; sky: whose air counts for it
  const TONE = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter };
  const eyes = Array.from({ length: 2 + SMALL }, (_, i) => ({ view: null, due: false, eye: new THREE.Vector3(), turn: new THREE.Matrix3(), got: new THREE.Vector3(), all: null, left: null, right: null,
    far: new THREE.WebGLCubeRenderTarget(sizes[+(i > 1)], { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false }),  // smooth between its dots: a thin bar beside a way counts too
    edges: new THREE.WebGLCubeRenderTarget(64, { depthBuffer: false }), both: new THREE.WebGLCubeRenderTarget(64, TONE), tone: new THREE.WebGLCubeRenderTarget(64, TONE), air: new THREE.WebGLCubeRenderTarget(4, TONE) }));
  const uni = { k: { value: 0 }, alpha: { value: 1 }, match: { value: 0 }, down: { value: 1 }, mid: { value: 0 }, lean: { value: 1 }, lid: { value: 0 }, split: { value: 0 }, over: { value: 0 }, told: { value: 0 } };
  for (const n of 'ABMN') uni['apart' + n] = { value: 0 };
  for (const n of 'ABMN') for (const u of ['far', 'tone', 'all', 'left', 'right', 'eye', 'turn', 'got']) uni[u + n] = { value: null };
  const aloft = { ...uni, ...Object.fromEntries(['A', 'B', 'M', 'N'].map((n) => ['tone' + n, { value: null }])) };  // for the sky
  const none = new THREE.Vector3();
  function bind(m = eyes[2], n = null) {
    [eyes[0], eyes[1], m, n ?? eyes[2]].forEach((e, i) => {
      const x = 'ABMN'[i];
      for (const u of ['all', 'left', 'right', 'eye', 'turn']) uni[u + x].value = e[u];
      for (const u of ['far', 'tone']) uni[u + x].value = e[u].texture;
      aloft['tone' + x].value = (e.sky ?? e.air).texture;
      uni['got' + x].value = e.due || x === 'N' && !n ? none : e.got;
    });
  }
  bind();

  const made = (o) => new THREE.ShaderMaterial({ vertexShader: VERT, ...o });
  // the nearest counts, whatever the order: solid things in red, panes in green
  const eye = { value: new THREE.Vector3() }, NEAREST = { depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MinEquation };
  const far = made({ uniforms: { eye }, ...NEAREST, fragmentShader: `uniform vec3 eye; varying vec3 at; void main() { gl_FragColor = vec4(distance(at, eye), ${NOTHING}.0, 1.0, 1.0); }` });
  const pane = made({ uniforms: { eye }, ...NEAREST, side: THREE.DoubleSide, fragmentShader: `uniform vec3 eye; varying vec3 at; void main() { gl_FragColor = vec4(${NOTHING}.0, distance(at, eye), 1.0, 1.0); }` });
  // what is over the height the opened floor is cut at (lid) comes as one gets close to that (below); what faces up there, a roof,
  // the treads of the stairs above, only when one is below it: it would hide the room
  const LID = `vec3 no = normalize(cross(dFdx(at), dFdy(at)));
      float below = at.y > lid ? clamp((lid + 0.3 - cameraPosition.y) / 0.3, 0.0, 1.0) : 1.0;
      if (below == 0.0 || at.y > lid && at.y < cameraPosition.y && no.y > 0.3) discard;`;
  const depth = made({ uniforms: uni, colorWrite: false, fragmentShader: `uniform float lid; varying vec3 at; void main() { ${LID} gl_FragColor = vec4(1.0); }` });
  // the opened floor's own model on the way down: a little further off, so that what lies on it is not lost
  const behind = made({ colorWrite: false, side: THREE.DoubleSide, vertexShader: `varying float part; attribute float side;
    void main() { part = side; vec4 p = viewMatrix * modelMatrix * vec4(position, 1.0); p.xyz += normalize(p.xyz) * 0.06; gl_Position = projectionMatrix * p; }`,
  fragmentShader: 'varying float part; void main() { if ((int(part + 0.5) & 32) != 0) discard; gl_FragColor = vec4(1.0); }' });  // the walls stand whole here: no lids (app.js LOWERED_OWN)
  // k: how much of the way lies behind, once there is something to see at its end. All pictures are brought to one tone,
  // which goes over from the one's to the other's. Each counts the more, the better it saw a place and the closer to the way one
  // looks at it now: less of it shows double. What none saw well comes from whichever sees it at all; what none sees looks as the
  // surface does close by, and from above stays the opened floor's own, as does what lies behind a pane for one who stands down
  // there (ABOVE)
  const drawn = { uniforms: uni, transparent: true, depthWrite: false }, ABOVE = `known = down < 1.0 ? max(down, known * step(length(a) - 0.02, reachA(a).g) * step(distance(at, eyeM) - 0.02, reachM(at - eyeM).g)) * below : 1.0;`;
  const layer = (defines) => made({ ...drawn, defines, fragmentShader: `${PLACES} varying vec3 at;
    void main() {
      ${LID}
      vec3 a = at - eyeA, b = at - eyeB, o = at - eyeM, n = at - eyeN, v = at - cameraPosition;
      float r = length(v), m = clamp(k * gotB.x, 0.001, 0.999), off = smoothstep(0.0, 0.3, min(distance(cameraPosition, eyeA), gotB.x > 0.0 ? distance(cameraPosition, eyeB) : 9.0));
      v /= r;
      vec3 sa = seesA(a, no, v, r), sb = vec3(0.0), sm = sb, sn = sb, la = lookA(a), lb = sb, cm = sb, cn = sb;
      vec4 ta = textureLod(toneA, a, 0.0), tb = vec4(0.0), tm = tb, tn = tb;
      if (gotB.x > 0.0) {
        sb = seesB(b, no, v, r) * gotB.x;
        tb = textureLod(toneB, b, 0.0);
        lb = lookB(b);
      }
      if (gotM.x > 0.0) {
        sm = seesM(o, no, v, r);
        tm = textureLod(toneM, o, 0.0);
        cm = toned(lookM(o), tm, mid - m);
      }
      if (gotN.x > 0.0) {
        sn = seesN(n, no, v, r);
        tn = textureLod(toneN, n, 0.0);
        cn = toned(lookN(n), tn, mid - m);
      }
      // part: what each of the four counts. Those from the way are coarser, and close to an end this shows all one sees (off)
      vec4 well = vec4(sa.x, sb.x, sm.x, sn.x), part = vec4((1.0 - m) * (1.0 - m) * near(a, v), m * m * near(b, v), 0.25 * max(off, 0.001) * max(vec2(lean, 1.0 - lean), 0.001) * vec2(near(o, v), near(n, v)));
      float one = part.x * sa.x / max(part.x * sa.x + part.y * sb.x, 1e-20);
      part *= well + 0.01 * vec4(sa.z, sb.z, sm.z, sn.z) + 0.0001 * vec4(sa.y, sb.y, sm.y, sn.y);
      part /= max(dot(part, vec4(1.0)), 1e-20);
      // towards the outline of what stands before the place one gives way to the others that see it: they never match so well that
      // the outline would not show, and the glow of a lamp goes with the lamp, not with the wall behind it
      vec4 bare = vec4(bareA(ta), bareB(tb), bareM(tm), bareN(tn)), spare = bare * well * pow(part, vec4(0.25)), given = part * (1.0 - bare) / (dot(spare, vec4(1.0)) - spare + 0.01);
      part = part * (bare + 0.01) + spare * (dot(given, vec4(1.0)) - given);
      part /= max(dot(part, vec4(1.0)), 1e-20);
      // those from the way are half as fine as those of the ends: what is finer in these goes with them, but not beside an
      // outline, on the other side of which there is nothing as fine
      vec3 c = part.z * cm + part.w * cn, fa = fineA(a, la), fb = fineB(b, lb);
      float ra = rimA(ta), rb = rimB(tb);
      c = c * (1.0 + one * sa.x * (1.0 - ra) * fa + (1.0 - one) * sb.x * (1.0 - rb) * fb) + part.x * toned(la * (1.0 - ra * fa), ta, -m) + part.y * toned(lb * (1.0 - rb * fb), tb, 1.0 - m);
      float known = 1.0, pure = max(max(sa.z, sb.z), max(sm.z, sn.z)), seen = max(max(sa.y, sb.y), max(sm.y, sn.y));
      if (pure < 0.5) {
        known = step(1e-20, seen);
        if (down > 0.0 || r < 12.0) {  // none sees it, or only by an outline or through a glass: as what they see close to it. From above only the room matters
          vec3 t = normalize(cross(no, abs(no.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0))), u = cross(no, t);
          vec4 na = vec4(0.0), nb = na, nm = na;
          // looked for in rings; no further once something is found close enough
          float there = step(0.001, gotB.x), wide = max(1.0, r / 4.0), much = 0.0, close_by = pow(0.2 * wide, 4.0), near_by = pow(0.7 * wide, 4.0), yonder = max(beyondA(a), max(there * beyondB(b), gotM.x * beyondM(o)));
          for (int i = 0; i < 16; i++) {
            if (i % 4 == 0 && much * (i < 12 ? close_by : near_by) > 1.0) break;
            vec3 w = (i % 4 < 2 ? t : u) * (i % 2 == 0 ? 1.0 : -1.0) * (i < 4 ? 0.03 : i < 8 ? 0.09 : i < 12 ? 0.25 : 0.8) * wide;
            vec4 ba = besideA(a, no, w, yonder), bb = there > 0.0 ? besideB(b, no, w, yonder) : vec4(0.0), bm = gotM.x > 0.0 ? besideM(o, no, w, yonder) : vec4(0.0);
            much = max(much, max(ba.a, max(bb.a, bm.a)));
            na += ba;
            nb += bb;
            nm += bm;
          }
          near_by = step(1.0, much * near_by);
          if (seen < 0.5 || much * close_by > 1.0 || pure > 0.1 && near_by > 0.5) {
            vec3 by = vec3(na.a * (1.0 - m) * (1.0 - m), nb.a * m * m, nm.a);
            c = (toned(na.rgb / na.a, ta, -m) * by.x + toned(nb.rgb / max(nb.a, 1e-20), tb, 1.0 - m) * by.y + toned(nm.rgb / max(nm.a, 1e-20), tm, mid - m) * by.z) / (by.x + by.y + by.z);
          }
          if (told > 0.5 && seen < 0.5) c = vec3(1.0, 0.0, 1.0);
          known = max(known, near_by);
          #ifdef OUTSIDE
            known = max(known, step(r, 3.0));  // a sill close by has no pane before it to show what is there
          #endif
        }
      }
      #ifdef OUTSIDE
        known *= down;
      #else
        ${ABOVE}
      #endif
      gl_FragColor = vec4(c, alpha * gotA.x * known);
      #include <colorspace_fragment>
    }` });
  // A mirror or a pane shows something else from every place: each picture counts by how nearly it looks the way one looks
  // oneself, and where something stands before it there, a lamp, it is mended by what it shows of it close by. PANE: what lies
  // beyond a pane stays on it: each picture saw another part of that, through another sash or screen, and put together by its
  // shape it would show the joins. Not so close to the pane, nor what lies right behind it, a print under glass; and a pane one
  // walks through only keeps the sky, from further off. Drawn three times (over): 0 under what lies beyond, for what none of
  // them sees of that, 1 the panes one walks through, under what stands behind them, 2 the others, over all of it
  const turns = (o) => made({ ...drawn, ...o, fragmentShader: `${PLACES} varying vec3 at;
    ${['A', 'B', 'M', 'N'].map((n) => `vec4 shows${n}(vec3 d, vec3 no, vec3 v, float r, bool mended, out float deep) {  // a: what it counts: 1, less where it is mended; the colour times that. deep: whether what it sees through the pane lies far behind it, times that
      float wide = max(1.0, r / 4.0);
      vec3 t = normalize(cross(no, abs(no.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0))) * wide, u = cross(no, t), q = d;
      vec4 sum = vec4(0.0);
      deep = 0.0;
      for (int i = 0; i < (mended ? 17 : 1) && (i % 4 != 1 || sum.a < 0.001); i++) {  // the place itself, then rings round it
        if (i > 0) q = d + (i % 4 < 2 ? t : u) * (i % 2 == 0 ? 1.0 : -1.0) * (i < 5 ? 0.03 : i < 9 ? 0.09 : i < 13 ? 0.25 : 0.8);
        vec3 s = sees${n}(q, no, v, r);
        float w = i == 0 ? 1.0 : i < 5 ? 0.2 : i < 9 ? 0.15 : i < 13 ? 0.05 : 0.01;
        if (s.z < 0.5) {
          if (i > 0) continue;
          w = 0.0001 * s.y + 1e-12;  // something for where none of them sees more
        }
        sum += vec4(look${n}(q), 1.0) * w;
        deep += smoothstep(0.05, 0.1, reach${n}(q).r - length(q)) * w;
        if (s.z > 0.5 && i == 0) break;
      }
      return sum;
    }`).join('')}
    void main() {
      ${LID}
      vec3 a = at - eyeA, b = at - eyeB, o = at - eyeM, n = at - eyeN, v = at - cameraPosition;
      float r = length(v), m = clamp(k * gotB.x, 0.001, 0.999), shown = 1.0, itself = 0.0, far_off = 0.0, deep;
      v /= r;
      #ifdef PANE
        bool through = gotB.x > 0.0 && dot(no, a) * dot(no, b) < 0.0;
        shown = through ? smoothstep(1.6, 2.2, r) : smoothstep(0.5, 1.0, r);
        if (over > 0.5 && (shown == 0.0 || through != over < 1.5)) discard;
      #endif
      vec4 by = vec4((1.0 - m) * (1.0 - m) * near(a, v), m * m * near(b, v) * step(0.001, gotB.x), lean * near(o, v) * gotM.x, (1.0 - lean) * near(n, v) * gotN.x), sum = vec4(0.0), c;
      bvec4 mended = greaterThan(by, vec4(0.01 * max(max(by.x, by.y), max(by.z, by.w))));
      ${[['A', 'a', 'x', '-m'], ['B', 'b', 'y', '1.0 - m'], ['M', 'o', 'z', 'mid - m'], ['N', 'n', 'w', 'mid - m']].map(([e, d, w, toward]) => `if (by.${w} > 0.0) {
        c = shows${e}(${d}, no, v, r, mended.${w}, deep);
        sum += vec4(toned(c.rgb / max(c.a, 1e-20), textureLod(tone${e}, ${d}, 5.0), ${toward}), 1.0) * c.a * by.${w};
        far_off += deep * by.${w};
        itself = max(itself, c.a);
      }
      `).join('')}
      float known = step(1e-20, sum.a);
      sum.rgb /= max(sum.a, 1e-20);
      if (told > 0.5 && itself < 1.0) sum.rgb = vec3(1.0, 0.0, 1.0);
      #ifdef PANE
        shown *= far_off / max(sum.a, 1e-20);
        if (over > 0.5 ? shown == 0.0 : shown == 1.0) discard;
        shown = max(shown, 1.0 - over);
      #endif
      ${ABOVE}
      gl_FragColor = vec4(sum.rgb, alpha * gotA.x * known * shown);
      #include <colorspace_fragment>
    }` });
  const lay = layer({}), outside = layer({ OUTSIDE: '' }), mirror = turns({}), glazed = turns({ side: THREE.DoubleSide, defines: { PANE: '' } });
  // where nothing stands: the sky, by the way one looks; behind a railing it is as it is beside it. Under all of it whatever
  // they show that way, for the hairlines between two things
  const heaven = (main) => new THREE.Mesh(new THREE.SphereGeometry(80, 32, 16), made({ side: THREE.BackSide, uniforms: aloft, transparent: true, depthWrite: false, fragmentShader: `${PLACES} varying vec3 at;
    float open(samplerCube far, vec3 d) { return step(${NOTHING - 1}.0, textureLod(far, d, 0.0).r); }
    float clean(samplerCube far, vec3 d, vec3 u, vec3 w, float split) {  // how well it is seen there: less by an outline, for some way beside that, and through a pane between the two ends
      if (open(far, d) < 0.5) return 0.0;
      vec3 a = u, b = 0.87 * w - 0.5 * u, c = -0.87 * w - 0.5 * u;
      if (open(far, d + RIM * a) * open(far, d + RIM * b) * open(far, d + RIM * c) < 0.5) return 0.0001;
      float share = open(far, d - 0.05 * a) + open(far, d - 0.05 * b) + open(far, d - 0.05 * c) + open(far, d + 0.03 * a) + open(far, d + 0.03 * b) + open(far, d + 0.03 * c);
      return max(0.02, smoothstep(0.5, 1.0, share / 6.0)) * (1.0 - 0.95 * split * step(textureLod(far, d, 0.0).g, ${NOTHING - 1}.0));
    }
    void main() {
      vec3 d = normalize(at - cameraPosition), u = normalize(cross(d, vec3(0.31, 0.9, 0.2))), w = cross(d, u);
      float m = clamp(k * gotB.x, 0.001, 0.999), there = step(0.001, gotB.x);
      vec4 sum = vec4(0.0);
      ${main}
      gl_FragColor = vec4(sum.rgb / max(sum.a, 0.0000001), alpha * gotA.x * down * step(0.0000001, sum.a));
      #include <colorspace_fragment>
    }` }));
  const under = heaven('sum = vec4(lookA(d), 1.0) * (1.0 - m) + vec4(lookB(d), 1.0) * m * there;'), sky = heaven(`float found = 0.0;
      for (int i = 0; i < 9 && (i % 4 != 1 || found < 0.0005); i++) {
        vec3 o = i == 0 ? d : d + (i % 4 < 2 ? u : w) * (i % 2 == 0 ? 1.0 : -1.0) * (i < 5 ? 0.015 : 0.05);
        vec4 by = vec4(clean(farA, o, u, w, splitA()), there > 0.0 ? clean(farB, o, u, w, splitB()) : 0.0, gotM.x > 0.0 ? clean(farM, o, u, w, splitM()) : 0.0, gotN.x > 0.0 ? clean(farN, o, u, w, splitN()) : 0.0);
        found = max(max(found, max(by.x, by.y)), max(by.z, by.w));
        by *= vec4(1.0 - m, m, 0.01 * lean, 0.01 * (1.0 - lean));
        if (by.x > 0.0) sum += vec4(toned(lookA(o), textureLod(toneA, d, 0.0), -m), 1.0) * by.x;
        if (by.y > 0.0) sum += vec4(toned(lookB(o), textureLod(toneB, d, 0.0), 1.0 - m), 1.0) * by.y;
        if (by.z > 0.0) sum += vec4(toned(lookM(o), textureLod(toneM, d, 0.0), mid - m), 1.0) * by.z;
        if (by.w > 0.0) sum += vec4(toned(lookN(o), textureLod(toneN, d, 0.0), mid - m), 1.0) * by.w;
      }`);
  const room = new THREE.Scene(), mirrors = new THREE.Scene(), beyond = new THREE.Scene(), panes = new THREE.Scene(), floor = new THREE.Scene();
  const underScene = new THREE.Scene().add(under), skyScene = new THREE.Scene().add(sky);
  let root = null, rooms = null, top = 0;
  const wear = (scene, m) => scene.children.forEach((x) => { x.material = m; });

  // For each way a place looks:
  // edges: how close what lies there is to the glow of a burning lamp that stands before it (r), and to the outline of anything
  // that does (g)
  // both: the tones of two pictures differ by the exposure each was taken with: how much lighter the first shows what lies there
  // than the second, where both see it, on an even surface with no outline near, no lamp and none of its glow
  // airs: the same where both see the sky, clear of all that stands before it
  // fill: the mean of that (from; less: where there is none of it), for all ways one: place by place they differ by what mirrors in a
  // surface too; and its edges
  const plane = new THREE.PlaneGeometry(2, 2), over = 'varying vec2 p; void main() { p = uv * 2.0 - 1.0; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const WAY = `uniform int face; varying vec2 p;
    vec3 way() { return face == 0 ? vec3(1.0, -p.y, -p.x) : face == 1 ? vec3(-1.0, -p.y, p.x) : face == 2 ? vec3(p.x, 1.0, p.y) : face == 3 ? vec3(p.x, -1.0, -p.y) : face == 4 ? vec3(p.x, -p.y, 1.0) : vec3(-p.x, -p.y, -1.0); }`;
  const ask = { face: { value: 0 }, mine: { value: 0 }, from: { value: null }, less: { value: null } };  // mine: which of the two it is worked out for
  const asked = (fragmentShader) => {
    const m = new THREE.Mesh(plane, new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { ...uni, ...ask }, vertexShader: over, fragmentShader: `${PLACES} ${WAY} ${fragmentShader}` }));
    m.frustumCulled = false;
    return new THREE.Scene().add(m);
  };
  const edges = asked(`vec3 meets(vec3 d) { return normalize(d) * textureLod(farA, d, 0.0).r; }
    float burns(vec3 d) { vec3 c = textureLod(allA, atA(d), 1.0).rgb; return step(0.95, max(c.r, c.g)); }
    void main() {
      vec3 d = normalize(way()), u = normalize(cross(d, vec3(0.31, 0.9, 0.2))), v = cross(d, u), at = meets(d);
      vec3 a = meets(d + u * 0.02) - at, b = meets(d + v * 0.02) - at, c = at - meets(d - u * 0.02), e = at - meets(d - v * 0.02);
      vec3 no = normalize(cross(dot(a, a) < dot(c, c) ? a : c, dot(b, b) < dot(e, e) ? b : e));  // of its surface: beside an outline one of the two sides is still on it
      float glow = 0.0, before = 0.0, behind = 0.0, l = length(at), lamp = burns(d) * step(l, 8.0);
      for (float i = 0.5; i < 48.0; i += 1.0) {
        float r = 0.12 * sqrt(i / 48.0);
        vec3 w = d + (u * cos(i * 2.4) + v * sin(i * 2.4)) * r, q = meets(w), face = cross(meets(w + u * 0.005) - q, meets(w + v * 0.005) - q);
        float far = length(q), lit = burns(q);
        if (abs(dot(q - at, no)) < 0.03) continue;  // of the same surface: the sun on a floor
        behind = max(behind, step(1.05 * l + 0.05, far));
        if (far > 8.0) continue;  // what is far off, a white house in the sun, looks alike from all of them
        lamp = max(lamp, lit * step(abs(far - l), 0.15));
        // by its distance, or by its face, which the place lies behind: a bottle close to a wall, not the floor before it
        if (1.05 * far + 0.05 > l && dot(at - q, face) * -sign(dot(face, q)) > -(0.02 + 0.005 * l) * length(face)) continue;
        glow = max(glow, lit * (1.0 - smoothstep(0.05, 0.12, r)));
        before = max(before, 1.0 - smoothstep(0.02, 0.12, r));
      }
      glow = max(glow, lamp * behind);
      gl_FragColor = vec4(glow, before, 0.0, 1.0);
    }`);
  const both = asked(`uniform int mine;
    vec3 meets(vec3 d) { return normalize(d) * (mine == 0 ? textureLod(farA, d, 0.0).r : textureLod(farB, d, 0.0).r); }
    float wide(int who, vec3 d, vec3 no) {  // whether that one sees it, and as far as a hand's breadth round
      float l = length(d), h = dot(no, d), slack = 0.02 + 0.012 * l, n = 0.0;
      vec3 u = normalize(cross(d, vec3(0.31, 0.9, 0.2))) * l * (who == mine ? 0.025 : 0.01), v = cross(d, u) / l;
      for (int i = 0; i < 5; i++) {
        vec3 t = d + (i == 0 ? vec3(0.0) : i < 3 ? u * float(i * 2 - 3) : v * float(i * 2 - 7));
        n += who == 0 ? freeA(t, no, h, slack) : who == 1 ? freeB(t, no, h, slack) : freeM(t, no, h, slack);
      }
      return step(4.5, n);
    }
    void main() {
      vec3 d = normalize(way()), u = normalize(cross(d, vec3(0.31, 0.9, 0.2))) * 0.02, v = normalize(cross(d, u)) * 0.02;
      vec3 at = meets(d), no = normalize(cross(meets(d + u) - at, meets(d + v) - at));
      float l = length(at), even = step(l, ${NOTHING - 1}.0) * step(max(abs(dot(meets(d - u) - at, no)), abs(dot(meets(d - v) - at, no))), 0.01 + 0.004 * l);
      at += mine == 0 ? eyeA : eyeB;
      vec3 a = at - eyeA, b = at - eyeB, o = at - eyeM, ca = textureLod(allA, atA(a), 1.0).rgb, cb = textureLod(allB, atB(b), 1.0).rgb, end = mid < 0.5 ? eyeB : eyeA;
      float w = even * wide(0, a, no) * wide(1, b, no);
      bool through = split > 0.5;
      // with a pane between the two, what it mirrors lies over what one of them sees: only how light that is counts, over a wide
      // field. The picture from the way closest to the end it is not exposed as tells it better, on the same side of the pane
      if (through && gotM.x > 0.0 && reachM(end - eyeM).g > distance(end, eyeM) && even * wide(2, o, no) * (mid < 0.5 ? wide(1, b, no) : wide(0, a, no)) > 0.5) {
        vec3 cm = textureLod(allM, atM(o), 1.0).rgb;
        if (mid < 0.5) ca = cm; else cb = cm;
        w = 1.0;
        through = false;
      }
      vec3 most = max(ca, cb), lighter = clamp(log(odds(ca) / odds(cb)), -3.0, 3.0);
      w *= (1.0 - smoothstep(0.9, 0.99, max(most.r, most.g))) * step(textureLod(toneA, a, 0.0).r + textureLod(toneB, b, 0.0).r, 0.02);  // edges
      if (through && (reachA(a).g < length(a) - 0.02 || reachB(b).g < length(b) - 0.02)) {
        lighter = vec3(dot(lighter, vec3(1.0 / 3.0)));
        w *= 0.003;
      }
      gl_FragColor = vec4(lighter, 1.0) * w;
    }`);
  const skies = new THREE.WebGLCubeRenderTarget(64, TONE), airs = asked(`float open(vec3 d) { return step(${NOTHING - 1}.0, min(reachA(d).r, reachB(d).r)); }
    void main() {
      vec3 d = normalize(way()), u = normalize(cross(d, vec3(0.31, 0.9, 0.2))) * 0.03, v = cross(d, u);
      vec3 ca = textureLod(allA, atA(d), 1.0).rgb, cb = textureLod(allB, atB(d), 1.0).rgb, most = max(ca, cb);
      float w = open(d) * open(d + u) * open(d - u) * open(d + v) * open(d - v) * (1.0 - smoothstep(0.9, 0.97, max(most.r, most.b)));
      gl_FragColor = vec4(clamp(log(odds(ca) / odds(cb)), -3.0, 3.0), 1.0) * w;
    }`);
  const fill = asked(`uniform samplerCube from, less;
    void main() {
      vec4 mean = vec4(0.0);
      for (int i = 0; i < 6; i++) {
        vec3 side = vec3(0.0);
        side[i / 2] = i % 2 == 0 ? 1.0 : -1.0;
        mean += textureLod(from, side, 6.0) + 0.0001 * textureLod(less, side, 6.0);
      }
      vec2 by = textureLod(toneA, way(), 0.0).rg;  // edges
      mean /= max(mean.a, 0.0000001);
      gl_FragColor = vec4(mean.r, by.g, mean.b, by.r);
    }`);
  function work(scene, target) {  // out for all ways
    for (ask.face.value = 0; ask.face.value < 6; ask.face.value++) {
      target.texture.generateMipmaps = target.texture.type === THREE.HalfFloatType && ask.face.value === 5;
      renderer.setRenderTarget(target, ask.face.value);
      renderer.render(scene, camera);
    }
  }
  const goal = () => +(eyes[2].view?.name === eyes[1].view?.name);  // whether the places on the way are exposed as the one where one goes
  const farthest = (small) => [...small].sort((a, b) => (b.view.share - a.view.share) * (goal() ? -1 : 1))[0];  // closest to the end they are not exposed as: it tells best how the tone differs there
  function match(small) {  // small: the places on the way that have looked round and have their pictures
    const ends = eyes.slice(0, 2), ready = (e) => e.all && !e.due, mid = goal(), split = uni.split.value, into = renderer.getRenderTarget();
    const last = farthest(small), other = split && last;
    uni.mid.value = mid;
    uni.match.value = +ends.every((e) => !e.view || ready(e));
    for (const e of uni.match.value ? [...ends.filter((x) => x.view), ...(last ? [last] : []), ...small] : []) {
      const end = ends.includes(e), as = !end && ends[1].view && last !== e && last, pair = !ends[1].view || as ? [e] : end ? ends : mid ? [ends[0], e] : [e, ends[1]], key = [...pair.map((x) => x.all.uuid), end ? other && other.all.uuid : as && as.key].join();
      if (e.key === key) continue;
      e.key = key;
      bind(end && other || eyes[2]);
      if (!end || !other) uni.gotM.value = none;
      for (const x of pair.filter((q) => q.seen !== q.all)) {
        x.seen = x.all;
        [uni.farA.value, uni.allA.value, uni.turnA.value] = [x.far.texture, x.all, x.turn];
        work(edges, x.edges);
      }
      pair.forEach((x, i) => {
        for (const u of ['all', 'eye', 'turn']) uni[u + 'AB'[i]].value = x[u];
        uni['far' + 'AB'[i]].value = x.far.texture;
        uni['tone' + 'AB'[i]].value = x.edges.texture;
      });
      if (pair[1]) {
        uni.split.value = between(pair[0].eye, pair[1].eye);
        ask.mine.value = pair.indexOf(e);
        work(both, e.both);
        work(airs, skies);
      }
      uni.toneA.value = e.edges.texture;
      ask.from.value = as ? as.both.texture : pair[1] ? e.both.texture : null;  // as: those from the way are exposed alike
      work(fill, e.tone);
      e.sky = as ? as.air : e.air;
      if (as) continue;
      if (pair[1]) [ask.from.value, ask.less.value] = [skies.texture, e.both.texture];
      work(fill, e.air);
      ask.less.value = null;
    }
    uni.split.value = split;
    renderer.setRenderTarget(into);
  }

  // a place one can walk to: a ring on the floor, fainter where something stands before it
  const wide = touch ? 0.6 : 0.44, disc = new THREE.PlaneGeometry(wide, wide).rotateX(-Math.PI / 2);
  function ring(place) {
    const m = new THREE.Mesh(disc, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { ...uni, on: { value: 0 }, hot: { value: 0 } },
      vertexShader: 'varying vec3 at; varying vec2 p; void main() { vec4 w = modelMatrix * vec4(position, 1.0); at = w.xyz; p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `${PLACES} uniform float on, hot; varying vec3 at; varying vec2 p;
      void main() {
        float r = length(p), e = fwidth(r), edge = mix(0.8, 0.96, hot), line = smoothstep(edge, edge - e, r) * smoothstep(edge - 0.2 - e, edge - 0.2, r);
        float whole = smoothstep(edge, edge - e, r);
        gl_FragColor = vec4(mix(vec3(0.0144, 0.0194, 0.0782), vec3(1.0), line), on * whole * mix(mix(0.32, 0.6, hot), 0.95, line) * mix(0.4, 1.0, freeA(at - eyeA, vec3(0.0, 1.0, 0.0), at.y - eyeA.y, 0.05)));
        #include <colorspace_fragment>
      }` }));
    m.position.copy(place);
    m.renderOrder = 5;
    return m;
  }

  function on(model, shapes, height) {  // the floor walked on: its own model, open at that height, and its rooms' shapes
    if (root === model) return;
    off(root);
    root = model;
    rooms = shapes;
    top = height;
    const standing = root.matrixWorld.clone().invert();  // it may lie flat yet (app.js setRise)
    root.traverse((o) => {
      if (!o.isMesh || o.material.transparent) return;
      const m = new THREE.Mesh(o.geometry, behind);
      m.matrixAutoUpdate = false;
      m.matrix.multiplyMatrices(standing, o.matrixWorld);
      floor.add(m);
    });
  }
  function off(model) {  // its model goes: nothing here may hold on to it
    if (!root || root !== model) return;
    root = rooms = null;
    for (const s of [floor, room, mirrors, beyond, panes]) s.clear();
    for (const e of eyes) e.view = null;
  }
  function stand(i, view, name = view.name) {  // eye i goes to a place in the room of the camera name
    const e = eyes[i], shape = rooms.get(name);
    if (e.view === view) return;
    Object.assign(e, { view, due: true, key: '' });
    if (room.userData.shape !== shape) {
      room.userData.shape = shape;
      for (const [scene, list, m] of [[room, shape.solid, depth], [mirrors, shape.mirror, depth], [beyond, shape.outside, depth], [panes, shape.panes, pane]]) {
        scene.clear();
        for (const g of list) scene.add(new THREE.Mesh(g, m));
      }
    }
    e.eye.set(...view.pos);
    const f = new THREE.Vector3(...view.fwd).normalize(), u = new THREE.Vector3(...view.up).normalize();
    e.turn.setFromMatrix4(new THREE.Matrix4().makeBasis(f.clone().negate(), u, f.clone().cross(u).normalize().negate()));  // app.js openPano
    if (i === 1) uni.split.value = between(eyes[0].eye, e.eye);
    if (i) return;
    survey(e);
    bind();
  }
  function between(from, to) {  // whether a pane lies between two places
    const way = to.clone().sub(from), l = way.length();
    return +(new THREE.Raycaster(from, way.normalize(), 0, l - 0.02).intersectObject(panes).length > 0);
  }
  function survey(e) {  // how far it sees from there
    e.due = false;
    eye.value = e.eye;
    for (const s of [room, mirrors, beyond]) wear(s, far);
    wear(panes, pane);
    const cam = new THREE.CubeCamera(0.005, FAR, e.far), was = renderer.getClearColor(new THREE.Color()), a = renderer.getClearAlpha(), auto = renderer.autoClear;
    cam.position.copy(e.eye);
    renderer.setClearColor(new THREE.Color(NOTHING, NOTHING, NOTHING), 1);
    cam.update(renderer, room);
    renderer.autoClear = false;
    for (const s of [mirrors, beyond, panes]) if (s.children.length) cam.update(renderer, s);
    renderer.autoClear = auto;
    renderer.setClearColor(was, a);
  }
  // a picture of eye i: 'all', 'left' or 'right', k: how much of it shows
  function picture(i, name, texture, k) {
    eyes[i][name] = texture;
    eyes[i].got.setComponent({ all: 0, left: 1, right: 2 }[name], k);
  }
  function blind() {  // the pictures go
    for (const e of eyes) Object.assign(e, { all: null, left: null, right: null, seen: null }).got.set(0, 0, 0);
  }
  function arrive(walked) {  // where one went is where one is; one that came down is there already
    if (walked) [eyes[0], eyes[1]] = [eyes[1], eyes[0]];
    blind();
    uni.split.value = 0;
    for (const e of eyes.slice(1)) {
      if (touch) e.far.dispose();  // asked for again when it is needed
      e.view = null;
    }
    bind();
  }
  // over what is on the screen. alpha: on the way down into a room, how much of it shows over the opened floor
  function draw(k, alpha = null) {
    const small = eyes.slice(2).filter((e) => e.view).sort((a, b) => Math.abs(a.view.share - k) - Math.abs(b.view.share - k));
    // one with each picture on the screen, it takes a moment: the two that count, and the one that tells the tones
    const due = [small[0], eyes[1], farthest(small), small[1]].find((e) => e?.view && e.due);
    if (due) survey(due);
    const there = small.filter((e) => e.got.x && !e.due), [m, n] = there, off = (e) => Math.abs(e.view.share - k);
    match(there);
    bind(m, n);
    [eyes[0], eyes[1], m, n].forEach((e, i) => { uni['apart' + 'ABMN'[i]].value = e?.view ? between(e.eye, camera.position) : 0; });
    uni.lean.value = n ? off(n) / (off(m) + off(n)) : 1;
    const show = (scene, m) => { if (scene.children.length) { wear(scene, m); renderer.render(scene, camera); } };
    // on the way down: the cut, or the ceiling where that is lower, told by the picture from under it (on_foot.py DOWN); a landing may be higher than the cut
    const eye_y = eyes[0].eye.y, ceiling = eyes[2].view ? eye_y + (eyes[2].eye.y - eye_y) / 0.9 - 0.05 : Infinity;
    const lid = alpha === null ? NOTHING : Math.min(ceiling, Math.max(top, eye_y + 0.7)), down = uni.down.value = THREE.MathUtils.clamp((lid - camera.position.y) * 2, 0, 1);
    uni.lid.value = lid + 0.02;
    uni.k.value = k;
    uni.alpha.value = alpha ?? 1;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    if (down < 1) renderer.render(floor, camera);  // what the opened floor hides stays hidden
    show(room, depth);
    show(mirrors, depth);
    for (const m of [under, sky]) m.position.copy(camera.position);
    if (down > 0) renderer.render(underScene, camera);
    const pane = (over) => { uni.over.value = over; show(panes, glazed); };
    pane(0);
    if (down > 0) {
      show(beyond, depth);
      renderer.render(skyScene, camera);
      show(beyond, outside);
    }
    pane(1);
    show(room, lay);
    show(mirrors, mirror);
    pane(2);
    renderer.autoClear = auto;
  }
  function rest() {  // out of the rooms: the memory goes back
    blind();
    for (const e of eyes) {
      for (const t of ['far', 'edges', 'both', 'tone', 'air']) e[t].dispose();
      e.view = null;
    }
    skies.dispose();
  }
  function ready() {  // its shaders are built beside the page, before the first step, each for where it draws to
    const into = renderer.getRenderTarget(), built = [];
    for (const [target, ...list] of [[eyes[0].tone, far, pane, ...[edges, both, airs, fill].map((x) => x.children[0].material)], [null, depth, behind, lay, mirror, outside, glazed, under.material, sky.material, ring(new THREE.Vector3()).material]]) {
      renderer.setRenderTarget(target);
      built.push(renderer.compileAsync(new THREE.Scene().add(...list.map((m) => new THREE.Mesh(disc, m))), camera));
    }
    renderer.setRenderTarget(into);
    return Promise.all(built);
  }
  const got = (i) => eyes[i].got.x;
  return { on, off, stand, picture, blind, arrive, draw, rest, ready, ring, got, tell: (yes) => { uni.told.value = +yes; } };
}
