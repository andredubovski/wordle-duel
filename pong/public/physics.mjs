// pong/public/physics.mjs
// ponG physics and match flow. The ball flies in parabolas and bounces off the
// floor and ceiling. Each paddle sits on a spring the ball has to compress:
// a soft spring holds the ball for longer, so more of the paddle's motion
// rubs off on it; a stiff one sends it straight back.
//
// Shared by the browser (local games, game.js) and the server (online rooms,
// ../game.mjs) so both run exactly the same game. No DOM, no globals: all
// state lives in a "world" object.

// Field and pieces, in game units. The canvas is scaled to fit.
export const W = 800, H = 500;
export const R = 8;                    // ball radius
export const PH = 90, PT = 10;         // paddle height and thickness
export const HOME = 44;                // rest distance from the goal line to the paddle face
export const MAX_PEN = HOME - PT - 4;  // spring bottoms out here and acts like a wall
export const PSPEED = 560;             // paddle speed
export const DT = 1 / 1000;            // physics substep; keeps stiff springs stable
const GRIP = 9;                        // rate (1/s) the ball picks up paddle vy while in contact
const MAX_TILT = 0.45;                 // face tilt (rad) at the paddle ends
const BOOST = 1.03, MIN_VX = 220, MAX_SPEED = 1300;
export const WIN = 7;
const SERVE_DELAY = 0.9;

// Spring k (per unit ball mass) lives on a log slider: 0..100 -> K_MIN..K_MAX.
export const G_MAX = 1500;
export const K_MIN = 150, K_MAX = 50000;
export const DEFAULTS = { g: 600, k: 2500 };
export const sliderToK = v => Math.round(K_MIN * Math.pow(K_MAX / K_MIN, v / 100));
export const kToSlider = k => Math.round(100 * Math.log(k / K_MIN) / Math.log(K_MAX / K_MIN));

// Settings can come from localStorage or the network: clamp them to the sliders.
export function cleanSettings(s) {
  const g = Number(s?.g), k = Number(s?.k);
  return {
    g: Number.isFinite(g) ? Math.round(Math.min(G_MAX, Math.max(0, g)) / 50) * 50 : DEFAULTS.g,
    k: Number.isFinite(k) ? Math.round(Math.min(K_MAX, Math.max(K_MIN, k))) : DEFAULTS.k
  };
}

// phase: "ready" | "serve" | "play" | "paused" | "over"
// (online rooms add "waiting" while a seat is empty).
export function newWorld(settings) {
  const w = { settings: cleanSettings(settings) };
  newMatch(w);
  return w;
}

// side: -1 = left, +1 = right. face() is the paddle face's rest x.
function newPaddle(side) { return { side, y: H / 2, vy: 0, pen: 0, score: 0 }; }
export const face = p => p.side < 0 ? HOME : W - HOME;

export function newMatch(w) {
  w.paddles = [newPaddle(-1), newPaddle(1)];
  w.serveDir = Math.random() < .5 ? -1 : 1;
  w.serveTimer = 0;
  resetBall(w);
  w.phase = "ready";
}

function resetBall(w) {
  w.ball = { x: W / 2, y: H * .3, vx: 0, vy: 0 };
  w.contact = null;
  w.flash = 0;
}

function serve(w) {
  resetBall(w);
  w.ball.vx = w.serveDir * 340;
  w.ball.vy = -(120 + Math.random() * 200);
  w.phase = "play";
}

// Space / tap: start, resume, or start the next match.
export function go(w) {
  if (w.phase === "ready") { w.phase = "serve"; w.serveTimer = .3; }
  else if (w.phase === "paused") w.phase = w.contact === null && w.ball.vx === 0 ? "serve" : "play";
  else if (w.phase === "over") { newMatch(w); go(w); }
}

export function pause(w) {
  if (w.phase === "play" || w.phase === "serve") w.phase = "paused";
}

// ---------- Physics ----------

// How far the ball has pushed into paddle p's face (negative = not touching).
export function penetration(b, p) {
  return p.side < 0 ? face(p) - (b.x - R) : (b.x + R) - face(p);
}

// Advance ball b by dt. Without paddles it is a pure flight prediction (the AI
// uses that on a copy of the ball).
export function stepBall(w, b, dt, withPaddles) {
  b.vy += w.settings.g * dt;

  if (withPaddles) {
    if (w.contact === null) {
      // Contact starts only when the ball crosses a face from the field side.
      for (let i = 0; i < 2; i++) {
        const p = w.paddles[i];
        if (b.vx * p.side > 0 && Math.abs(b.y - p.y) <= PH / 2 + R / 2) {
          const before = penetration(b, p);
          const after = before + b.vx * p.side * dt;
          if (before <= 0 && after > 0) w.contact = i;
        }
      }
    }
    if (w.contact !== null) {
      const p = w.paddles[w.contact];
      const pen = penetration(b, p);
      const off = (b.y - p.y) / (PH / 2);
      if ((pen <= 0 && b.vx * p.side <= 0) || Math.abs(off) > 1 + R / PH) {
        release(w, b, p);
      } else {
        // Spring pushes along the face normal, tilted toward whichever end was hit.
        const tilt = Math.max(-1, Math.min(1, off)) * MAX_TILT;
        const f = w.settings.k * Math.max(0, pen);
        b.vx += -p.side * Math.cos(tilt) * f * dt;
        b.vy += Math.sin(tilt) * f * dt;
        b.vy += (p.vy - b.vy) * Math.min(1, GRIP * dt);
        p.pen = Math.max(0, pen);
        if (pen > MAX_PEN) {
          // Bottomed out: the spring is fully squashed and the ball hits the stop.
          b.x = p.side < 0 ? face(p) + R - MAX_PEN : face(p) - R + MAX_PEN;
          if (b.vx * p.side > 0) b.vx = -b.vx;
          w.flash = 1;
        }
      }
    }
  }

  b.x += b.vx * dt;
  b.y += b.vy * dt;
  if (b.y > H - R) { b.y = H - R; b.vy = -Math.abs(b.vy); }
  if (b.y < R) { b.y = R; b.vy = Math.abs(b.vy); }
}

function release(w, b, p) {
  w.contact = null;
  b.vx *= BOOST;
  b.vy *= BOOST;
  if (Math.abs(b.vx) < MIN_VX) b.vx = -p.side * MIN_VX;
  const s = Math.hypot(b.vx, b.vy);
  if (s > MAX_SPEED) { b.vx *= MAX_SPEED / s; b.vy *= MAX_SPEED / s; }
}

function movePaddle(w, i, vy, dt) {
  const p = w.paddles[i];
  const y = Math.max(PH / 2, Math.min(H - PH / 2, p.y + vy * dt));
  p.vy = (y - p.y) / dt;
  p.y = y;
  if (w.contact !== i) p.pen *= Math.exp(-dt * 25);
}

function scorePoint(w, side) {
  const winner = w.paddles[side < 0 ? 0 : 1];
  winner.score++;
  w.serveDir = -side;
  resetBall(w);
  if (winner.score >= WIN) { w.phase = "over"; return; }
  w.phase = "serve";
  w.serveTimer = SERVE_DELAY;
}

// Advance the match by dt seconds in DT substeps. paddleVy(i) gives the speed
// paddle i wants for the next substep.
export function step(w, dt, paddleVy) {
  if (w.phase === "paused" || w.phase === "over") return;
  const n = Math.round(dt / DT);
  for (let s = 0; s < n; s++) {
    movePaddle(w, 0, paddleVy(0), DT);
    movePaddle(w, 1, paddleVy(1), DT);
    if (w.phase !== "play") continue;
    stepBall(w, w.ball, DT, true);
    if (w.ball.x < -R) { scorePoint(w, 1); break; }
    if (w.ball.x > W + R) { scorePoint(w, -1); break; }
  }
  if (w.phase === "serve" && (w.serveTimer -= dt) <= 0) serve(w);
  w.flash = Math.max(0, w.flash - dt * 4);
}
