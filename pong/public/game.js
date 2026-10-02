// pong/public/game.js
// ponG: pong with gravity. The ball flies in parabolas and bounces off the
// floor and ceiling. Each paddle sits on a spring the ball has to compress:
// a soft spring holds the ball for longer, so more of the paddle's motion
// rubs off on it; a stiff one sends it straight back.
// Runs entirely in the browser - vs the computer or two players on one device.

const $ = sel => document.querySelector(sel);

// Field and pieces, in game units. The canvas is scaled to fit.
const W = 800, H = 500;
const R = 8;                    // ball radius
const PH = 90, PT = 10;         // paddle height and thickness
const HOME = 44;                // rest distance from the goal line to the paddle face
const MAX_PEN = HOME - PT - 4;  // spring bottoms out here and acts like a wall
const PSPEED = 560;             // paddle speed
const AI_SPEED = 420;
const DT = 1 / 1000;            // physics substep; keeps stiff springs stable
const GRIP = 9;                 // rate (1/s) the ball picks up paddle vy while in contact
const MAX_TILT = 0.45;          // face tilt (rad) at the paddle ends
const BOOST = 1.03, MIN_VX = 220, MAX_SPEED = 1300;
const WIN = 7;
const SERVE_DELAY = 0.9;
const COLORS = ["#ff5d73", "#4fc3f7"];

// Spring k (per unit ball mass) lives on a log slider: 0..100 -> K_MIN..K_MAX.
const K_MIN = 150, K_MAX = 50000;
const DEFAULTS = { g: 600, k: 2500 };
const sliderToK = v => Math.round(K_MIN * Math.pow(K_MAX / K_MIN, v / 100));
const kToSlider = k => Math.round(100 * Math.log(k / K_MIN) / Math.log(K_MAX / K_MIN));

const canvas = $("#field");
const ctx = canvas.getContext("2d");
const gInput = $("#g"), kInput = $("#k");

let settings = { ...DEFAULTS };
try { Object.assign(settings, JSON.parse(localStorage.getItem("pongSettings")) || {}); } catch {}

let mode = "ai";       // "ai" | "2p"
let phase = "ready";   // "ready" | "serve" | "play" | "paused" | "over"
let serveTimer = 0, serveDir = 1;
let paddles, ball, contact, trail, flash;
const keys = new Set();
const touches = new Map(); // touch id -> { side, y }
const ai = { target: H / 2, aim: 0, rethink: 0 };

// side: -1 = left, +1 = right. face() is the paddle face's rest x.
function newPaddle(side) { return { side, y: H / 2, vy: 0, pen: 0, score: 0 }; }
const face = p => p.side < 0 ? HOME : W - HOME;

function newMatch() {
  paddles = [newPaddle(-1), newPaddle(1)];
  serveDir = Math.random() < .5 ? -1 : 1;
  resetBall();
  phase = "ready";
}

function resetBall() {
  ball = { x: W / 2, y: H * .3, vx: 0, vy: 0 };
  contact = null;
  trail = [];
  flash = 0;
}

function serve() {
  resetBall();
  ball.vx = serveDir * 340;
  ball.vy = -(120 + Math.random() * 200);
  ai.aim = (Math.random() - .5) * PH * .6;
  phase = "play";
}

// ---------- Physics ----------

// How far the ball has pushed into paddle p's face (negative = not touching).
function penetration(b, p) {
  return p.side < 0 ? face(p) - (b.x - R) : (b.x + R) - face(p);
}

function stepBall(b, dt, withPaddles) {
  b.vy += settings.g * dt;

  if (withPaddles) {
    if (contact === null) {
      // Contact starts only when the ball crosses a face from the field side.
      for (let i = 0; i < 2; i++) {
        const p = paddles[i];
        if (b.vx * p.side > 0 && Math.abs(b.y - p.y) <= PH / 2 + R / 2) {
          const before = penetration(b, p);
          const after = before + b.vx * p.side * dt;
          if (before <= 0 && after > 0) contact = i;
        }
      }
    }
    if (contact !== null) {
      const p = paddles[contact];
      const pen = penetration(b, p);
      const off = (b.y - p.y) / (PH / 2);
      if ((pen <= 0 && b.vx * p.side <= 0) || Math.abs(off) > 1 + R / PH) {
        release(b, p);
      } else {
        // Spring pushes along the face normal, tilted toward whichever end was hit.
        const tilt = Math.max(-1, Math.min(1, off)) * MAX_TILT;
        const f = settings.k * Math.max(0, pen);
        b.vx += -p.side * Math.cos(tilt) * f * dt;
        b.vy += Math.sin(tilt) * f * dt;
        b.vy += (p.vy - b.vy) * Math.min(1, GRIP * dt);
        p.pen = Math.max(0, pen);
        if (pen > MAX_PEN) {
          // Bottomed out: the spring is fully squashed and the ball hits the stop.
          b.x = p.side < 0 ? face(p) + R - MAX_PEN : face(p) - R + MAX_PEN;
          if (b.vx * p.side > 0) b.vx = -b.vx;
          flash = 1;
        }
      }
    }
  }

  b.x += b.vx * dt;
  b.y += b.vy * dt;
  if (b.y > H - R) { b.y = H - R; b.vy = -Math.abs(b.vy); }
  if (b.y < R) { b.y = R; b.vy = Math.abs(b.vy); }
}

function release(b, p) {
  contact = null;
  b.vx *= BOOST;
  b.vy *= BOOST;
  if (Math.abs(b.vx) < MIN_VX) b.vx = -p.side * MIN_VX;
  const s = Math.hypot(b.vx, b.vy);
  if (s > MAX_SPEED) { b.vx *= MAX_SPEED / s; b.vy *= MAX_SPEED / s; }
  if (p.side < 0) ai.aim = (Math.random() - .5) * PH * .6;
}

function movePaddles(dt) {
  for (let i = 0; i < 2; i++) {
    const p = paddles[i];
    let vy = 0;
    const touch = [...touches.values()].find(t => t.side === p.side);
    if (mode === "ai" && i === 1) {
      const d = ai.target - p.y;
      vy = Math.abs(d) < 4 ? 0 : Math.sign(d) * AI_SPEED;
    } else if (touch) {
      const d = touch.y - p.y;
      vy = Math.max(-PSPEED * 1.5, Math.min(PSPEED * 1.5, d * 20));
    } else {
      let dir = 0;
      const up = mode === "ai" ? ["KeyW", "ArrowUp"] : i === 0 ? ["KeyW"] : ["ArrowUp"];
      const down = mode === "ai" ? ["KeyS", "ArrowDown"] : i === 0 ? ["KeyS"] : ["ArrowDown"];
      if (up.some(k => keys.has(k))) dir -= 1;
      if (down.some(k => keys.has(k))) dir += 1;
      vy = dir * PSPEED;
    }
    const y = Math.max(PH / 2, Math.min(H - PH / 2, p.y + vy * dt));
    p.vy = (y - p.y) / dt;
    p.y = y;
    if (contact !== i) p.pen *= Math.exp(-dt * 25);
  }
}

// The computer simulates the ball's flight (gravity, bounces) to see where it
// will meet its paddle, then aims a little off-centre to angle the return.
function thinkAi(dt) {
  ai.rethink -= dt;
  if (ai.rethink > 0) return;
  ai.rethink = .12;
  const p = paddles[1];
  if (phase !== "play" || ball.vx <= 0 || contact !== null) {
    ai.target = H / 2 + 40;
    return;
  }
  const b = { ...ball };
  for (let t = 0; t < 3 && penetration(b, p) < 0; t += 1 / 240) stepBall(b, 1 / 240, false);
  // Faster balls are harder to read, so the computer can be beaten.
  const miss = 24 + Math.hypot(ball.vx, ball.vy) * .1;
  ai.target = b.y - ai.aim + (Math.random() - .5) * miss;
}

function scorePoint(side) {
  const winner = paddles[side < 0 ? 0 : 1];
  winner.score++;
  serveDir = -side;
  resetBall();
  if (winner.score >= WIN) { phase = "over"; return; }
  phase = "serve";
  serveTimer = SERVE_DELAY;
}

function update(dt) {
  if (phase === "paused" || phase === "over") return;
  if (mode === "ai") thinkAi(dt);
  const n = Math.round(dt / DT);
  for (let s = 0; s < n; s++) {
    movePaddles(DT);
    if (phase !== "play") continue;
    stepBall(ball, DT, true);
    if (ball.x < -R) { scorePoint(1); break; }
    if (ball.x > W + R) { scorePoint(-1); break; }
  }
  if (phase === "serve" && (serveTimer -= dt) <= 0) serve();
  if (phase === "play") {
    trail.push([ball.x, ball.y]);
    if (trail.length > 45) trail.shift();
  }
  flash = Math.max(0, flash - dt * 4);
}

// ---------- Drawing ----------

let scale = 1;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const maxW = Math.min($("#fieldWrap").clientWidth, (window.innerHeight - 40) * W / H);
  scale = maxW / W;
  canvas.style.width = maxW + "px";
  canvas.style.height = maxW * H / W + "px";
  canvas.width = Math.round(maxW * dpr);
  canvas.height = Math.round(maxW * H / W * dpr);
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
}

function drawSpring(x1, x2, y, coils, width) {
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  const n = coils * 2;
  for (let i = 1; i < n; i++) {
    ctx.lineTo(x1 + (x2 - x1) * i / n, y + (i % 2 ? -7 : 7));
  }
  ctx.lineTo(x2, y);
  ctx.stroke();
}

function draw() {
  ctx.fillStyle = "#12141c";
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = "#2a2f40";
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 12]);
  ctx.beginPath();
  ctx.moveTo(W / 2, 0);
  ctx.lineTo(W / 2, H);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = "#2a2f40";
  ctx.font = "bold 96px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(paddles[0].score, W / 4, 24);
  ctx.fillText(paddles[1].score, W * 3 / 4, 24);

  // Paddles on springs; a stiffer spring is drawn thicker.
  const springW = 1 + 2.5 * kToSlider(settings.k) / 100;
  paddles.forEach((p, i) => {
    const fx = face(p) + p.side * Math.min(p.pen, MAX_PEN);
    const back = fx + p.side * PT;
    const wall = p.side < 0 ? 0 : W;
    ctx.strokeStyle = COLORS[i] + "99";
    drawSpring(wall, back, p.y - PH / 4, 5, springW);
    drawSpring(wall, back, p.y + PH / 4, 5, springW);
    ctx.fillStyle = COLORS[i];
    ctx.fillRect(Math.min(fx, back), p.y - PH / 2, PT, PH);
  });

  trail.forEach(([x, y], i) => {
    ctx.fillStyle = `rgba(232,233,240,${(i / trail.length) * .35})`;
    ctx.beginPath();
    ctx.arc(x, y, R * (.3 + .5 * i / trail.length), 0, Math.PI * 2);
    ctx.fill();
  });

  if (phase === "play" || phase === "paused") {
    ctx.fillStyle = flash > 0 ? "#ffd54f" : "#e8e9f0";
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, R, 0, Math.PI * 2);
    ctx.fill();
  }

  let msg = null;
  const touchy = matchMedia("(pointer: coarse)").matches;
  const go = touchy ? "tap" : "press space";
  if (phase === "ready") msg = `${go} to start`;
  if (phase === "paused") msg = `paused — ${go} to resume`;
  if (phase === "over") {
    const left = paddles[0].score > paddles[1].score;
    const who = mode === "ai" ? (left ? "you win!" : "computer wins") : (left ? "left wins!" : "right wins!");
    msg = `${who} — ${go} to play again`;
  }
  if (msg) {
    ctx.fillStyle = "rgba(18,20,28,.75)";
    ctx.fillRect(0, H / 2 - 36, W, 72);
    ctx.fillStyle = "#e8e9f0";
    ctx.font = "600 28px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(msg, W / 2, H / 2);
  }
}

let last = performance.now();
function frame(now) {
  update(Math.min((now - last) / 1000, .05));
  last = now;
  draw();
  requestAnimationFrame(frame);
}

// ---------- Input ----------

function go() {
  if (phase === "ready") { phase = "serve"; serveTimer = .3; }
  else if (phase === "paused") phase = contact === null && ball.vx === 0 ? "serve" : "play";
  else if (phase === "over") { newMatch(); go(); }
}

function pause() {
  if (phase === "play" || phase === "serve") phase = "paused";
}

addEventListener("keydown", e => {
  if (["ArrowUp", "ArrowDown", "Space"].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.code === "Space") go();
  if (e.code === "KeyP" || e.code === "Escape") phase === "paused" ? go() : pause();
});
addEventListener("keyup", e => keys.delete(e.code));
addEventListener("blur", () => { keys.clear(); pause(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

function touchPos(t) {
  const r = canvas.getBoundingClientRect();
  return { x: (t.clientX - r.left) / scale, y: (t.clientY - r.top) / scale };
}
canvas.addEventListener("pointerdown", e => {
  if (phase !== "play" && phase !== "serve") go();
  const { x, y } = touchPos(e);
  const side = mode === "ai" || x < W / 2 ? -1 : 1;
  touches.set(e.pointerId, { side, y });
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointermove", e => {
  const t = touches.get(e.pointerId);
  if (t) t.y = touchPos(e).y;
});
const lift = e => touches.delete(e.pointerId);
canvas.addEventListener("pointerup", lift);
canvas.addEventListener("pointercancel", lift);

function setMode(m) {
  mode = m;
  $("#modeAi").classList.toggle("on", m === "ai");
  $("#mode2p").classList.toggle("on", m === "2p");
  newMatch();
}
$("#modeAi").addEventListener("click", e => { e.target.blur(); setMode("ai"); });
$("#mode2p").addEventListener("click", e => { e.target.blur(); setMode("2p"); });

// ---------- Tuning ----------

function showSettings() {
  gInput.value = settings.g;
  kInput.value = kToSlider(settings.k);
  $("#gVal").textContent = settings.g;
  const contactMs = Math.round(1000 * Math.PI / Math.sqrt(settings.k));
  $("#kVal").textContent = `${settings.k.toLocaleString()} · contact ${contactMs} ms`;
  try { localStorage.setItem("pongSettings", JSON.stringify(settings)); } catch {}
}
gInput.addEventListener("input", () => { settings.g = +gInput.value; showSettings(); });
kInput.addEventListener("input", () => { settings.k = sliderToK(+kInput.value); showSettings(); });
// Let go of the slider so arrow keys go back to the paddles.
for (const el of [gInput, kInput]) el.addEventListener("change", () => el.blur());
$("#reset").addEventListener("click", e => { e.target.blur(); settings = { ...DEFAULTS }; showSettings(); });

addEventListener("resize", resize);
showSettings();
newMatch();
resize();
requestAnimationFrame(frame);
