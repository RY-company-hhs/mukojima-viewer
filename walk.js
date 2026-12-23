// On foot. While the camera goes down into a room from the opened floor, or on from one panorama to the next, the
// panoramas lie on the floor's real walls and furniture, so everything shifts as it does for someone walking. The
// geometry is the floor's own model, in memory already. A panorama is given as its pictures: the whole of it, small, and
// its two halves (build.py: the tiles a phone gets)
import * as THREE from 'three';

const VERT = `varying vec3 at; varying float part; attribute float side; invariant gl_Position;
  void main() { vec4 p = modelMatrix * vec4(position, 1.0); at = p.xyz; part = side; gl_Position = projectionMatrix * viewMatrix * p; }`;
const WHOLE = 'if ((int(part + 0.5) & 32) != 0) discard;';  // the walls stand whole here: no lids (app.js LOWERED_OWN)
const eyeOf = (n) => `uniform samplerCube far${n}; uniform sampler2D all${n}, left${n}, right${n}; uniform vec3 eye${n}, got${n}; uniform mat3 turn${n};
  vec2 at${n}(vec3 d) {  // where in the panorama that way lies
    d = normalize(d) * turn${n};
    return vec2(fract(atan(d.z, d.x) / 6.2831853), acos(clamp(d.y, -1.0, 1.0)) / 3.1415927);
  }
  vec3 look${n}(vec3 d) {  // what it shows there
    vec2 p = at${n}(d), h = vec2(fract(p.x * 2.0), p.y);
    vec3 c = textureLod(all${n}, p, 0.0).rgb;
    return p.x < 0.5 ? mix(c, textureLod(left${n}, h, 0.0).rgb, got${n}.y) : mix(c, textureLod(right${n}, h, 0.0).rgb, got${n}.z);
  }
  float sees${n}(vec3 d) {  // whether it sees as far as that that way, its edges softened
    float l = length(d), s = 0.0;
    vec3 u = normalize(cross(d, vec3(0.31, 0.9, 0.2))) * l * 0.006, v = normalize(cross(d, u)) * l * 0.006;
    for (int i = 0; i < 4; i++) s += step(l, textureCube(far${n}, d + (i < 2 ? u : -u) + (i % 2 == 0 ? v : -v)).r * 1.015 + 0.03);
    return s * 0.25;
  }`;
const MOST = 32;  // places asked about at once

export function makeWalk({ renderer, camera, touch }) {
  const size = touch ? 512 : 1024, none = new THREE.Vector3();
  // the two places a picture can be taken from: 0 where one is, 1 where one goes. far: how far it sees each way
  const eyes = [0, 1].map(() => ({ far: new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, format: THREE.RedFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), view: null, eye: new THREE.Vector3(), turn: new THREE.Matrix3(),
  got: new THREE.Vector3(), all: null, left: null, right: null }));
  const uni = { k: { value: 0 }, alpha: { value: 1 }, tone: { value: 0 } };
  for (const n of 'AB') for (const u of ['far', 'all', 'left', 'right', 'eye', 'turn', 'got']) uni[u + n] = { value: null };
  function bind() {
    [...'AB'].forEach((n, i) => {
      for (const u of ['all', 'left', 'right', 'eye', 'turn', 'got']) uni[u + n].value = eyes[i][u];
      uni[`far${n}`].value = eyes[i].far.texture;
    });
  }
  bind();

  const made = (o) => new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: VERT, ...o });
  const eye = { value: none };
  const far = made({ uniforms: { eye }, fragmentShader: `uniform vec3 eye; varying vec3 at; varying float part; void main() { ${WHOLE} gl_FragColor = vec4(distance(at, eye)); }` });
  const depth = made({ colorWrite: false, fragmentShader: `varying float part; void main() { ${WHOLE} gl_FragColor = vec4(1.0); }` });
  // m: how much of the way lies behind, once there is something to see at its end. Where both see a point, the one
  // counts more that saw it from closer to the way one looks at it now: less of it shows double. What neither sees
  // takes the colour the room has thereabouts (tone: how much of it)
  const lay = made({ uniforms: uni, transparent: true, depthWrite: false, fragmentShader: `${eyeOf('A')} ${eyeOf('B')}
    uniform float k, alpha, tone; varying vec3 at; varying float part;
    void main() { ${WHOLE}
      vec3 a = at - eyeA, b = at - eyeB, v = normalize(at - cameraPosition);
      float m = clamp(k * gotB.x, 0.001, 0.999), sa = seesA(a), sb = gotB.x * seesB(b), s = smoothstep(0.5, 1.0, max(sa, sb));
      float x = (1.0 - m) * sa / (1.002 - dot(normalize(a), v)), y = m * sb / (1.002 - dot(normalize(b), v));
      x *= x;
      y *= y;
      vec3 seen = (x * lookA(a) + y * lookB(b)) / max(x + y, 0.0000001);
      vec3 about = mix(textureLod(allA, atA(a), 3.0), textureLod(allB, atB(b), 3.0), k * gotB.x).rgb;
      gl_FragColor = vec4(mix(about, seen, s), alpha * gotA.x * mix(tone, 1.0, s));
      #include <colorspace_fragment>
    }` });
  // beyond the windows: the panoramas by the way one looks
  const sky = new THREE.Mesh(new THREE.SphereGeometry(80, 32, 16), made({ uniforms: uni, transparent: true, depthWrite: false,
    fragmentShader: `${eyeOf('A')} ${eyeOf('B')} uniform float k, alpha; varying vec3 at; varying float part;
    void main() {
      vec3 d = at - cameraPosition;
      gl_FragColor = vec4(mix(lookA(d), lookB(d), k * gotB.x), alpha * gotA.x);
      #include <colorspace_fragment>
    }` }));
  const skyScene = new THREE.Scene().add(sky), floor = new THREE.Scene();
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2), depth);  // the opened floor has none
  let root = null, top = 0;
  const wear = (m) => floor.children.forEach((x) => { x.material = m; });

  // a question to the first eye: which of these places it sees
  const places = Array.from({ length: MOST }, () => new THREE.Vector3());
  const answer = new THREE.WebGLRenderTarget(MOST, 1, { depthBuffer: false });
  const ask = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { ...uni, places: { value: places } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `${eyeOf('A')} uniform vec3 places[${MOST}]; void main() { gl_FragColor = vec4(seesA(places[int(gl_FragCoord.x)] - eyeA)); }` }));
  ask.frustumCulled = false;
  const askScene = new THREE.Scene().add(ask);

  // a place one can walk to: a ring on the floor, fainter where something stands before it
  const wide = touch ? 0.6 : 0.44, disc = new THREE.PlaneGeometry(wide, wide).rotateX(-Math.PI / 2);
  function ring(place) {
    const m = new THREE.Mesh(disc, new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, uniforms: { ...uni, on: { value: 0 }, hot: { value: 0 } },
      vertexShader: 'varying vec3 at; varying vec2 p; void main() { vec4 w = modelMatrix * vec4(position, 1.0); at = w.xyz; p = uv * 2.0 - 1.0; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `${eyeOf('A')} uniform float on, hot; varying vec3 at; varying vec2 p;
      void main() {
        float r = length(p), e = fwidth(r), edge = mix(0.8, 0.96, hot), line = smoothstep(edge, edge - e, r) * smoothstep(edge - 0.2 - e, edge - 0.2, r);
        float whole = smoothstep(edge, edge - e, r);
        gl_FragColor = vec4(mix(vec3(0.0144, 0.0194, 0.0782), vec3(1.0), line), on * whole * mix(mix(0.32, 0.6, hot), 0.95, line) * mix(0.4, 1.0, seesA(at - eyeA)));
        #include <colorspace_fragment>
      }` }));
    m.position.copy(place);
    m.renderOrder = 5;
    return m;
  }

  function on(model, height) {  // the floor walked on: its opaque meshes, under a ceiling at that height
    if (root === model) return;
    off(root);
    root = model;
    top = height - 0.002;
    const box = new THREE.Box3().setFromObject(root), standing = root.matrixWorld.clone().invert();  // it may lie flat yet (app.js setRise)
    root.traverse((o) => {
      if (!o.isMesh || o.material.transparent) return;
      const m = new THREE.Mesh(o.geometry, depth);
      m.matrixAutoUpdate = false;
      m.matrix.multiplyMatrices(standing, o.matrixWorld);
      floor.add(m);
    });
    ceiling.scale.set(box.max.x - box.min.x, 1, box.max.z - box.min.z);
    ceiling.position.set((box.min.x + box.max.x) / 2, top, (box.min.z + box.max.z) / 2);
    floor.add(ceiling);
  }
  function off(model) {  // its model goes: nothing here may hold on to it
    if (!root || root !== model) return;
    root = null;
    floor.clear();
    for (const e of eyes) e.view = null;
  }
  function stand(i, view) {  // eye i goes to a camera's place and looks how far it sees
    const e = eyes[i];
    if (e.view === view) return;
    e.view = view;
    e.eye.set(...view.pos);
    const f = new THREE.Vector3(...view.fwd).normalize(), u = new THREE.Vector3(...view.up).normalize();
    e.turn.setFromMatrix4(new THREE.Matrix4().makeBasis(f.clone().negate(), u, f.clone().cross(u).normalize().negate()));  // app.js openPano
    eye.value = e.eye;
    wear(far);
    ceiling.visible = false;  // the walls end at it
    const cam = new THREE.CubeCamera(0.03, 60, e.far), was = renderer.getClearColor(new THREE.Color()), a = renderer.getClearAlpha();
    cam.position.copy(e.eye);
    renderer.setClearColor(new THREE.Color(99, 99, 99), 1);  // where nothing stands one sees far
    cam.update(renderer, floor);
    renderer.setClearColor(was, a);
  }
  function sees(points) {
    points = points.slice(0, MOST);
    points.forEach((p, i) => places[i].copy(p));
    const into = renderer.getRenderTarget(), px = new Uint8Array(4 * MOST);
    renderer.setRenderTarget(answer);
    renderer.render(askScene, camera);
    renderer.setRenderTarget(into);
    renderer.readRenderTargetPixels(answer, 0, 0, MOST, 1, px);
    return points.map((_, i) => px[4 * i] > 100);  // half of it: past the edge of a door
  }
  // a picture of eye i: 'all', 'left' or 'right', k: how much of it shows
  function picture(i, name, texture, k) {
    eyes[i][name] = texture;
    eyes[i].got.setComponent({ all: 0, left: 1, right: 2 }[name], k);
    bind();
  }
  function blind(i) {
    Object.assign(eyes[i], { all: null, left: null, right: null }).got.set(0, 0, 0);
    bind();
  }
  function arrive() {  // where one went is where one is
    eyes.reverse();
    blind(1);
    if (touch) eyes[1].far.dispose();  // asked for again when it is needed
    eyes[1].view = null;
  }
  function draw(k, alpha = 1) {  // over what is on the screen
    uni.k.value = k;
    uni.alpha.value = alpha;
    ceiling.position.y = Math.max(top, ...eyes.map((e) => (e.view ? e.eye.y + 0.5 : top)));  // a stair's landing lies higher than the rooms' ceilings
    const under = ceiling.visible = camera.position.y < ceiling.position.y - 0.02;  // from above one looks in
    uni.tone.value = THREE.MathUtils.clamp((ceiling.position.y - camera.position.y) * 2, 0, 1);
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    wear(depth);
    renderer.render(floor, camera);
    if (under) {
      sky.position.copy(camera.position);
      renderer.render(skyScene, camera);
    }
    wear(lay);
    renderer.render(floor, camera);
    renderer.autoClear = auto;
  }
  function rest() {  // out of the rooms: the memory goes back
    for (const [i, e] of eyes.entries()) {
      blind(i);
      e.far.dispose();
      e.view = null;
    }
  }
  function ready() {  // its shaders are built beside the page, before the first step, each for where it draws to
    const into = renderer.getRenderTarget(), built = [];
    for (const [target, ...list] of [[answer, far, ask.material], [null, depth, lay, sky.material, ring(none).material]]) {
      renderer.setRenderTarget(target);
      built.push(renderer.compileAsync(new THREE.Scene().add(...list.map((m) => new THREE.Mesh(disc, m))), camera));
    }
    renderer.setRenderTarget(into);
    return Promise.all(built);
  }
  const got = (i) => eyes[i].got.x;
  return { on, off, stand, sees, picture, blind, arrive, draw, rest, ready, ring, got };
}
