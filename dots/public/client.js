// dots/public/client.js
// 1v1 Dots client: lobby, canvas board, end-of-game controls.
// The server decides everything; this just renders the state it sends.

const $ = sel => document.querySelector(sel);
const COLORS = { 1: "#d4343b", 2: "#2f5fd0" };
const FILLS = { 1: "rgba(212,52,59,.16)", 2: "rgba(47,95,208,.16)" };
const ERRORS = {
  room_not_found: "no room with that id",
  room_full: "that room is full",
  spot_taken: "that spot is taken",
  not_your_turn: "wait for your turn",
  waiting_for_opponent: "waiting for your opponent to join",
  too_far: "that's too far out"
};
const REASONS = {
  agreed: "both players agreed to stop",
  resigned: "resignation",
  left: "opponent left"
};

const lobby = $("#lobby");
const game = $("#game");
const nameInput = $("#name");
const roomCodeInp = $("#roomCode");
const canvas = $("#board");
const ctx = canvas.getContext("2d");

let ws = null;
let state = null;   // last state from server, plus D (dots) and A (area) maps "x,y" -> player
let cam = { x: 0, y: 0, s: 28 }; // grid point at the canvas centre, pixels per grid step
let view = null;    // { w, h } canvas size in CSS pixels
let hover = null;   // mouse hover spot [x, y]
let pending = null; // touch: first tap selects, second tap on the same spot places

// ---------- Lobby ----------
try { nameInput.value = localStorage.getItem("dotsName") || ""; } catch {}
const urlRoom = new URLSearchParams(location.search).get("room");
if (urlRoom) roomCodeInp.value = urlRoom.toUpperCase().slice(0, 3);

function start(msg) {
  const name = nameInput.value.trim();
  try { localStorage.setItem("dotsName", name); } catch {}
  if (ws) ws.close();
  connect({ ...msg, name });
}

$("#create").onclick = () => start({ type: "create" });
$("#join").onclick = () => {
  const code = roomCodeInp.value.trim().toUpperCase();
  if (code.length !== 3) return ($("#lobbyMsg").textContent = "enter a 3-character room id");
  start({ type: "join", code });
};
roomCodeInp.onkeydown = ev => { if (ev.key === "Enter") $("#join").click(); };

$("#copy").onclick = () => {
  const link = $("#shareLink");
  link.select();
  navigator.clipboard?.writeText(link.value).then(() => ($("#copy").textContent = "copied"));
};
$("#offerEnd").onclick = () => send({ type: "offerEnd" });
$("#resign").onclick = () => { if (confirm("Resign this game?")) send({ type: "resign" }); };
$("#rematch").onclick = () => send({ type: "rematch" });
$("#zoomIn").onclick = () => zoomAt(view.w / 2, view.h / 2, cam.s * 1.25);
$("#zoomOut").onclick = () => zoomAt(view.w / 2, view.h / 2, cam.s / 1.25);
$("#toLast").onclick = () => {
  if (!state.last) return;
  [cam.x, cam.y] = state.last;
  draw();
};

// ---------- WS ----------
function connect(first) {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}/dots/ws`);
  ws.onopen = () => ws.send(JSON.stringify(first));
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.type === "error") return showError(m.error);
    if (m.type === "state") {
      m.D = toMap(m.dots);
      m.A = toMap(m.area);
      if (!state && m.last) [cam.x, cam.y] = m.last;
      state = m;
      pending = null;
      $("#gameMsg").textContent = "";
      render();
    }
  };
  ws.onclose = () => {
    if (state) $("#gameMsg").textContent = "disconnected - refresh to rejoin";
  };
}

// [x, y, player, x, y, player, ...] -> Map "x,y" -> player
function toMap(flat) {
  const map = new Map();
  for (let i = 0; i < flat.length; i += 3) map.set(`${flat[i]},${flat[i + 1]}`, flat[i + 2]);
  return map;
}

function send(m) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
}

function showError(code) {
  const text = ERRORS[code] || code.replace(/_/g, " ");
  if (state) {
    $("#gameMsg").textContent = text;
  } else {
    $("#lobbyMsg").textContent = text;
    ws.close();
  }
}

// ---------- Render ----------
const seated = () => state.players.every(Boolean);
const myTurn = () => state && !state.over && seated() && state.turn === state.you;
const at = (map, x, y) => map.get(`${x},${y}`) || 0;
const playable = ([x, y]) => !at(state.D, x, y) && !at(state.A, x, y);

function render() {
  lobby.classList.add("hidden");
  game.classList.remove("hidden");
  history.replaceState(null, "", `?room=${state.code}`);

  const { you, players, scores, over, winner, endOffer, rematch } = state;
  const them = 3 - you;
  for (const p of [1, 2]) {
    const name = players[p - 1] || "waiting…";
    $(`#name${p}`).textContent = p === you ? `${name} (you)` : name;
    $(`#score${p}`).textContent = scores[p - 1];
  }

  const status = $("#status");
  if (over) {
    const result = winner === 0 ? "draw" : winner === you ? "you win!" : "you lose";
    status.textContent = `${result} - ${REASONS[state.reason] || ""}`;
    status.style.color = winner ? COLORS[winner] : "";
  } else if (!seated()) {
    status.textContent = "waiting for an opponent";
    status.style.color = "";
  } else {
    status.textContent = myTurn() ? "your move" : "their move";
    status.style.color = COLORS[state.turn];
  }
  document.title = myTurn() ? "● your move - 1v1 Dots" : "1v1 Dots";

  const invite = !over && !seated();
  $("#invite").classList.toggle("hidden", !invite);
  if (invite) {
    $("#codeLbl").textContent = state.code;
    $("#shareLink").value = `${location.origin}/dots/?room=${state.code}`;
  }

  const playing = !over && seated();
  const offerBtn = $("#offerEnd");
  offerBtn.classList.toggle("hidden", !playing);
  offerBtn.disabled = endOffer === you;
  offerBtn.textContent =
    endOffer === you ? "end offered…" : endOffer === them ? "accept: end game" : "offer to end";
  $("#resign").classList.toggle("hidden", !playing);
  $("#toLast").disabled = !state.last;
  if (playing && endOffer === them) $("#gameMsg").textContent = "your opponent offered to end the game";

  const rematchBtn = $("#rematch");
  rematchBtn.classList.toggle("hidden", !(over && seated()));
  rematchBtn.disabled = rematch[you - 1];
  rematchBtn.textContent =
    rematch[you - 1] ? "waiting for rematch…" : rematch[them - 1] ? "accept rematch" : "rematch";

  draw();
}

// ---------- Board ----------
// The board has no edges: the canvas is a window onto it that you drag,
// scroll or pinch. cam is the grid point at the centre of that window.
function layout() {
  const w = $("#boardWrap").clientWidth;
  const h = Math.round(Math.max(320, Math.min(window.innerHeight * 0.7, 900)));
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  view = { w, h };
}

const SX = x => view.w / 2 + (x - cam.x) * cam.s;
const SY = y => view.h / 2 + (y - cam.y) * cam.s;

// Shade p's captured territory over the visible grid squares. Each square is
// filled with the polygon of its corners that are inside p's area or are p's
// fence dots around it, which follows diagonal fences as triangles. Fence
// edges get outlined.
function drawArea(p, x0, x1, y0, y1) {
  const { D, A } = state;
  const inArea = ([x, y]) => at(A, x, y) === p;
  const fence = ([x, y]) => at(D, x, y) === p && !at(A, x, y);
  const memo = new Map();
  const isIn = c => {
    const k = `${c[0]},${c[1]}`;
    if (!memo.has(k)) {
      let v = inArea(c);
      if (!v && fence(c)) {
        for (let dy = -1; dy <= 1 && !v; dy++) {
          for (let dx = -1; dx <= 1 && !v; dx++) v = inArea([c[0] + dx, c[1] + dy]);
        }
      }
      memo.set(k, v);
    }
    return memo.get(k);
  };

  const fill = new Path2D();
  const outline = new Path2D();
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const corners = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]; // clockwise
      if (!corners.some(inArea)) continue;
      const poly = corners.filter(isIn);
      if (poly.length < 3) continue;
      poly.forEach(([cx, cy], k) => (k ? fill.lineTo(SX(cx), SY(cy)) : fill.moveTo(SX(cx), SY(cy))));
      fill.closePath();
      poly.forEach((a, k) => {
        const b = poly[(k + 1) % poly.length];
        if (fence(a) && fence(b)) {
          outline.moveTo(SX(a[0]), SY(a[1]));
          outline.lineTo(SX(b[0]), SY(b[1]));
        }
      });
    }
  }
  ctx.fillStyle = FILLS[p];
  ctx.fill(fill);
  ctx.strokeStyle = COLORS[p];
  ctx.lineWidth = Math.max(2, cam.s * 0.09);
  ctx.lineCap = "round";
  ctx.stroke(outline);
}

function drawDot(x, y, color, r, alpha = 1) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(SX(x), SY(y), r, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

// When the last move is off screen, point at it from the edge.
function drawLastPointer(x, y, color) {
  const dx = SX(x) - view.w / 2;
  const dy = SY(y) - view.h / 2;
  const t = Math.min((view.w / 2 - 16) / Math.abs(dx || 1e-9), (view.h / 2 - 16) / Math.abs(dy || 1e-9));
  ctx.save();
  ctx.translate(view.w / 2 + dx * t, view.h / 2 + dy * t);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(-6, -8);
  ctx.lineTo(-6, 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function draw() {
  layout();
  const { D, A, last, you } = state;
  const { w, h } = view;
  const s = cam.s;
  const x0 = Math.floor(cam.x - w / 2 / s) - 1;
  const x1 = Math.ceil(cam.x + w / 2 / s) + 1;
  const y0 = Math.floor(cam.y - h / 2 / s) - 1;
  const y1 = Math.ceil(cam.y + h / 2 / s) + 1;

  ctx.fillStyle = "#fbfaf4";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#c4d7ee";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = x0; x <= x1; x++) {
    ctx.moveTo(SX(x), 0);
    ctx.lineTo(SX(x), h);
  }
  for (let y = y0; y <= y1; y++) {
    ctx.moveTo(0, SY(y));
    ctx.lineTo(w, SY(y));
  }
  ctx.stroke();

  drawArea(1, x0, x1, y0, y1);
  drawArea(2, x0, x1, y0, y1);

  const r = s * 0.2;
  for (const [k, d] of D) {
    const [x, y] = k.split(",").map(Number);
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    const a = at(A, x, y);
    drawDot(x, y, COLORS[d], r, a && a !== d ? 0.35 : 1);
  }

  if (last) {
    const [lx, ly] = last;
    const color = COLORS[at(D, lx, ly)];
    const sx = SX(lx);
    const sy = SY(ly);
    if (sx < 0 || sy < 0 || sx > w || sy > h) {
      drawLastPointer(lx, ly, color);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sx, sy, r * 1.8, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const ghost = pending || hover;
  if (myTurn() && ghost && playable(ghost)) drawDot(ghost[0], ghost[1], COLORS[you], r, 0.45);
}

function zoomAt(px, py, s) {
  s = Math.max(10, Math.min(64, s));
  // keep the grid point under (px, py) where it is
  const gx = cam.x + (px - view.w / 2) / cam.s;
  const gy = cam.y + (py - view.h / 2) / cam.s;
  cam = { x: gx - (px - view.w / 2) / s, y: gy - (py - view.h / 2) / s, s };
  draw();
}

function local(ev) {
  const rect = canvas.getBoundingClientRect();
  return [ev.clientX - rect.left, ev.clientY - rect.top];
}

function spotAt(ev) {
  const [px, py] = local(ev);
  const spot = [
    Math.round(cam.x + (px - view.w / 2) / cam.s),
    Math.round(cam.y + (py - view.h / 2) / cam.s)
  ];
  return playable(spot) ? spot : null;
}

const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];

function tap(ev) {
  if (!myTurn()) return;
  const spot = spotAt(ev);
  if (!spot) return;
  if (ev.pointerType === "mouse" || same(spot, pending)) {
    send({ type: "move", x: spot[0], y: spot[1] });
    pending = hover = null;
  } else {
    pending = spot;
    $("#gameMsg").textContent = "tap again to place";
  }
  draw();
}

// One pointer drags the board, two pinch-zoom it, a press that barely moves is a tap.
const pointers = new Map(); // pointerId -> [clientX, clientY]
let drag = null;            // { moved }
let pinch = null;           // { dist, s }
const pinchDist = () => {
  const [a, b] = [...pointers.values()];
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
};

canvas.addEventListener("pointerdown", ev => {
  if (!state) return;
  canvas.setPointerCapture(ev.pointerId);
  pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
  if (pointers.size === 1) {
    drag = { startX: ev.clientX, startY: ev.clientY, moved: false };
  } else if (pointers.size === 2) {
    pinch = { dist: pinchDist(), s: cam.s };
    if (drag) drag.moved = true;
  }
});

canvas.addEventListener("pointermove", ev => {
  if (!state) return;
  const prev = pointers.get(ev.pointerId);
  if (!prev) {
    if (ev.pointerType === "mouse" && myTurn()) {
      const spot = spotAt(ev);
      if (!same(spot, hover)) {
        hover = spot;
        draw();
      }
    }
    return;
  }
  pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const rect = canvas.getBoundingClientRect();
    zoomAt((a[0] + b[0]) / 2 - rect.left, (a[1] + b[1]) / 2 - rect.top, pinch.s * pinchDist() / pinch.dist);
    return;
  }
  if (!drag) return;
  if (!drag.moved && Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) > 6) {
    drag.moved = true;
    canvas.classList.add("dragging");
  }
  if (drag.moved) {
    cam.x -= (ev.clientX - prev[0]) / cam.s;
    cam.y -= (ev.clientY - prev[1]) / cam.s;
    hover = null;
    draw();
  }
});

function release(ev) {
  if (!pointers.delete(ev.pointerId)) return;
  if (pointers.size === 0) {
    if (ev.type === "pointerup" && drag && !drag.moved) tap(ev);
    drag = pinch = null;
    canvas.classList.remove("dragging");
  } else if (pointers.size === 1) {
    pinch = null;
  }
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", ev => {
  if (ev.pointerType === "mouse" && hover) {
    hover = null;
    draw();
  }
});

canvas.addEventListener("wheel", ev => {
  if (!state) return;
  ev.preventDefault();
  const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? view.h : 1;
  if (ev.ctrlKey) {
    // trackpad pinch, or ctrl + wheel
    const [px, py] = local(ev);
    zoomAt(px, py, cam.s * Math.exp(-ev.deltaY * unit * 0.01));
    return;
  }
  let dx = ev.deltaX * unit;
  let dy = ev.deltaY * unit;
  if (ev.shiftKey && !dx) [dx, dy] = [dy, 0];
  cam.x += dx / cam.s;
  cam.y += dy / cam.s;
  hover = null;
  draw();
}, { passive: false });

window.addEventListener("resize", () => { if (state) draw(); });
