// How what is on the page comes and goes, for the viewer (app.js) and the editor (edit.js) alike. Everything lies where it
// belongs at once, so a press never waits and never misses; what is seen is only moved or faded, which a phone does without
// laying out or painting anything anew. Pressed again on the way, a thing turns round from where it is by then.
// away: how it looks when it is not there
export const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)', EASE_OFF = 'cubic-bezier(0.4, 0, 0.6, 1)';  // style.css, edit.css --ease
export const DOWN = { transform: 'translateY(100%)' }, FADED = { opacity: 0 };  // behind the keys, in a .drawer; clear
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const still = () => calm || document.hidden || !!document.querySelector('.booting');
export const isUp = (e) => !e.hidden && !e.going;
const seenAs = (e) => { const s = getComputedStyle(e); return { transform: s.transform, opacity: s.opacity }; };
const onTheWay = new Set();
function halt(e) {
  e.motion?.cancel();
  e.motion = null;
  onTheWay.delete(e);
}
export function come(e, away = FADED, ms = 300, delay = 0) {
  if (isUp(e)) return;
  const from = e.going ? seenAs(e) : { transform: 'none', opacity: 1, ...away };
  if (e.going) gone(e);
  e.hidden = false;
  if (still()) return;
  e.motion = e.animate([from, { transform: 'none', opacity: 1 }], { duration: ms, delay, easing: EASE, fill: 'backwards' });
  onTheWay.add(e);
  e.motion.onfinish = () => halt(e);
}
export function goes(e, away = FADED, ms = 220) {
  if (!isUp(e)) return;
  const from = seenAs(e);
  halt(e);
  if (still() || from.opacity < 0.02) { e.hidden = true; return; }
  e.going = e.inert = true;
  e.classList.add('going');
  e.motion = e.animate([from, { transform: 'none', opacity: 1, ...away }], { duration: ms, easing: EASE_OFF, fill: 'forwards' });
  onTheWay.add(e);
  e.motion.onfinish = () => gone(e);
}
function gone(e) {
  halt(e);
  e.going = e.inert = false;
  e.classList.remove('going');
  e.removeAttribute('style');
  e.hidden = true;
}
export function endMoves() {  // the screen has another shape: whatever is on its way is there
  for (const e of [...onTheWay]) if (e.going) gone(e); else halt(e);
}
export const appear = (e, ms = 220, from = {}) => { if (!still()) e.animate([{ opacity: 0, ...from }, { opacity: 1, ...(from.transform && { transform: 'none' }) }], { duration: ms, easing: EASE }); };

export function slideInk(box, on, at_once) {  // the ink (.ink) under the key that is on slides to it; where none is, it goes out where it lies
  const ink = box.querySelector('.ink');
  if (!box.offsetWidth) return;
  if (!on?.offsetWidth) { ink.style.opacity = '0'; return; }
  const jump = at_once || ink.style.opacity !== '1' || still();
  let x = 0, y = 0;
  for (let e = on; e !== box; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
  if (jump) ink.style.transition = 'none';
  Object.assign(ink.style, { transform: `translate(${x}px, ${y}px)`, width: `${on.offsetWidth}px`, height: `${on.offsetHeight}px`, opacity: '1' });
  if (jump) { void ink.offsetWidth; ink.style.transition = ''; }
}

// The wheel turns by notches, and a view that jumps at each looks as if it stuck, however many pictures there are a second: it goes
// there by and by. on(): whether the view takes the wheel just now; turn(px, e): a part of the way, e the hand's last event
export function easeWheel(el, on, turn) {
  let left = 0, at = null, last = 0, runs = false;
  const step = (now) => {
    if (!on()) left = 0;
    runs = !!left;
    if (!runs) return;
    const part = Math.abs(left) < 0.1 ? left : left * (1 - Math.exp(-Math.min(50, last ? now - last : 16.7) / 70));
    last = now;
    left -= part;
    turn(part, at);
    requestAnimationFrame(step);
  };
  el.addEventListener('wheel', (e) => {
    if (e.part || !on()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const px = e.deltaY * [1, 16, 100][e.deltaMode];
    at = e;
    if (still()) { turn(px, e); return; }
    left = Math.max(-900, Math.min(900, left * px < 0 ? px : left + px));
    if (!runs) { runs = true; last = 0; requestAnimationFrame(step); }
  }, { capture: true, passive: false });
  for (const n of ['pointerdown', 'keydown']) addEventListener(n, () => { left = 0; }, true);  // whatever is pressed, the view stops there
}
// the same handed on to three's OrbitControls, as if the wheel turned that little
export const wheelPart = (el, px, e) => el.dispatchEvent(Object.assign(new WheelEvent('wheel', { deltaY: px, clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, cancelable: true }), { part: true }));

// A picture only when something in it changed (three.js manual, "Rendering on Demand"): ask() for one and frame(now) makes it with the
// screen's next. The camera asks for itself: OrbitControls moves it within the hand's own events, where a loop that asks it only
// once a picture finds nothing moved
export function onDemand(controls, frame) {
  let asked = false;
  const ask = () => { if (!asked) { asked = true; requestAnimationFrame((now) => { asked = false; frame(now); }); } };
  controls.addEventListener('change', ask);
  return ask;
}

// from one page to the other: this one goes out into the paper the next one begins on
export function leave(url) {
  if (still()) { location.href = url; return; }
  const veil = Object.assign(document.createElement('div'), { className: 'veil' });
  document.body.append(veil);
  veil.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out', fill: 'forwards' }).onfinish = () => { location.href = url; };
  addEventListener('pageshow', () => veil.remove(), { once: true });  // the browser's own way back shows this page as it was left
}
export const plainClick = (e) => !(e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey);  // the others are the browser's: another tab, a window
document.addEventListener('touchstart', () => {}, { passive: true });  // without one Safari shows no :active on a phone
