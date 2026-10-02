// dots/game.mjs
// 1v1 Dots (точки / kropki) game server.
// Players take turns placing dots on grid intersections. A closed chain of
// your dots (joined horizontally, vertically or diagonally) around enemy dots
// captures them. Most captured dots wins.
// Rules: https://en.wikipedia.org/wiki/Dots_(paper-and-pencil_game)
//
// No dependencies: wordle/server.js owns the HTTP + WebSocket servers and
// hands every /dots socket to handleConnection().

// The board has no edges. Each point is packed into one integer key; LIMIT
// only stops a runaway game from making capture floods arbitrarily large.
const LIMIT = 1000;
const S = 4096;
const OFF = 2048;
const key = (x, y) => (y + OFF) * S + (x + OFF);
const kx = k => (k % S) - OFF;
const ky = k => Math.floor(k / S) - OFF;

const rooms = new Map(); // code -> { code, players: [p1|null, p2|null], game, first, rematch }

function makeRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = "";
    for (let i = 0; i < 3; i++) {
      code += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
  } while (rooms.has(code));
  return code;
}

// dots: key -> 1/2, the player's dot.
// area: key -> 1/2, inside that player's enclosure. A dot is captured when it
// sits in the other player's area. Nothing can be placed inside any area.
// box: bounding box of each player's dots; nothing outside it can be enclosed.
function newGame(first) {
  return {
    dots: new Map(),
    area: new Map(),
    box: { 1: null, 2: null },
    turn: first,
    last: null,
    over: false,
    winner: 0,     // 0 = draw / none
    reason: null,  // "agreed" | "resigned" | "left"
    endOffer: 0    // player who offered to end the game
  };
}

// After a dot lands at q, close any chain of p's active dots that now
// surrounds active enemy dots. Only pockets touching q can have changed, so
// flood (4-connected) from q and its neighbours without crossing p's dots.
// A flood that gets outside p's bounding box is open; chains join diagonally,
// so a 4-connected flood can't slip between two diagonal dots. A closed pocket
// holding an active enemy dot becomes p's area: enemy dots inside are
// captured and p's own previously captured dots are freed.
function capture(g, p, q) {
  const o = 3 - p;
  const box = g.box[p];
  if (!box) return;
  const isWall = k => g.dots.get(k) === p && g.area.get(k) !== o;
  const outside = k => {
    const x = kx(k);
    const y = ky(k);
    return x <= box.x0 || x >= box.x1 || y <= box.y0 || y >= box.y1;
  };

  const done = new Set();
  for (const start of [q, q - 1, q + 1, q - S, q + S]) {
    if (done.has(start) || isWall(start)) continue;
    const pocket = [start];
    const seen = new Set(pocket);
    let open = false;
    for (let i = 0; i < pocket.length && !open; i++) {
      const k = pocket[i];
      if (outside(k)) {
        open = true;
        break;
      }
      for (const n of [k - 1, k + 1, k - S, k + S]) {
        if (!seen.has(n) && !isWall(n)) {
          seen.add(n);
          pocket.push(n);
        }
      }
    }
    for (const k of seen) done.add(k);
    if (open) continue;
    if (pocket.some(k => g.dots.get(k) === o && g.area.get(k) !== p)) {
      for (const k of pocket) g.area.set(k, p);
    }
  }
}

function scores(g) {
  const s = [0, 0];
  for (const [k, a] of g.area) {
    if (g.dots.get(k) === 3 - a) s[a - 1]++;
  }
  return s;
}

function finish(g, reason, winner) {
  g.over = true;
  g.reason = reason;
  g.endOffer = 0;
  if (winner !== undefined) {
    g.winner = winner;
  } else {
    const [s1, s2] = scores(g);
    g.winner = s1 > s2 ? 1 : s2 > s1 ? 2 : 0;
  }
}

function play(room, p, x, y) {
  const g = room.game;
  if (g.over) return "game_over";
  if (room.players.some(pl => !pl)) return "waiting_for_opponent";
  if (g.turn !== p) return "not_your_turn";
  if (!Number.isInteger(x) || !Number.isInteger(y)) return "bad_move";
  if (Math.abs(x) > LIMIT || Math.abs(y) > LIMIT) return "too_far";
  const q = key(x, y);
  if (g.dots.has(q) || g.area.has(q)) return "spot_taken";

  g.dots.set(q, p);
  const b = g.box[p];
  g.box[p] = b
    ? { x0: Math.min(b.x0, x), x1: Math.max(b.x1, x), y0: Math.min(b.y0, y), y1: Math.max(b.y1, y) }
    : { x0: x, x1: x, y0: y, y1: y };
  g.last = [x, y];
  g.endOffer = 0;
  // The mover's captures resolve first; then a dot dropped inside an
  // enemy enclosure gets captured by that enemy.
  capture(g, p, q);
  capture(g, 3 - p, q);
  g.turn = 3 - p;
  return null;
}

// Flatten a key -> player map into [x, y, player, x, y, player, ...].
function flat(map) {
  const out = [];
  for (const [k, v] of map) out.push(kx(k), ky(k), v);
  return out;
}

function stateFor(room, slot) {
  const g = room.game;
  return {
    type: "state",
    code: room.code,
    you: slot,
    players: room.players.map(pl => (pl ? pl.name : null)),
    dots: flat(g.dots),
    area: flat(g.area),
    turn: g.turn,
    last: g.last,
    scores: scores(g),
    over: g.over,
    winner: g.winner,
    reason: g.reason,
    endOffer: g.endOffer,
    rematch: room.rematch
  };
}

function broadcast(room) {
  room.players.forEach((pl, k) => {
    if (!pl) return;
    try { pl.ws.send(JSON.stringify(stateFor(room, k + 1))); } catch {}
  });
}

export function handleConnection(ws) {
  let room = null;
  let slot = 0; // 1 or 2 once seated

  const err = error => {
    try { ws.send(JSON.stringify({ type: "error", error })); } catch {}
  };

  ws.on("message", buf => {
    let m;
    try { m = JSON.parse(buf); } catch { return err("bad_json"); }
    const name = String(m.name || "").trim().slice(0, 20) || "Player";

    if (m.type === "create") {
      if (room) return err("already_in_room");
      room = {
        code: makeRoomCode(),
        players: [{ ws, name }, null],
        game: newGame(1),
        first: 1,
        rematch: [false, false]
      };
      slot = 1;
      rooms.set(room.code, room);
      return broadcast(room);
    }

    if (m.type === "join") {
      if (room) return err("already_in_room");
      const r = rooms.get(String(m.code || "").trim().toUpperCase());
      if (!r) return err("room_not_found");
      const k = r.players.indexOf(null);
      if (k === -1) return err("room_full");
      r.players[k] = { ws, name };
      room = r;
      slot = k + 1;
      return broadcast(room);
    }

    if (!room) return err("not_in_room");
    const g = room.game;

    if (m.type === "move") {
      const e = play(room, slot, m.x, m.y);
      if (e) return err(e);
      return broadcast(room);
    }

    if (m.type === "offerEnd") {
      if (g.over) return err("game_over");
      if (g.endOffer && g.endOffer !== slot) finish(g, "agreed");
      else g.endOffer = slot;
      return broadcast(room);
    }

    if (m.type === "resign") {
      if (g.over) return err("game_over");
      finish(g, "resigned", 3 - slot);
      return broadcast(room);
    }

    if (m.type === "rematch") {
      if (!g.over) return err("game_not_over");
      room.rematch[slot - 1] = true;
      if (room.rematch.every(Boolean)) {
        room.first = 3 - room.first;
        room.game = newGame(room.first);
        room.rematch = [false, false];
      }
      return broadcast(room);
    }

    err("unknown_command");
  });

  ws.on("close", () => {
    if (!room) return;
    room.players[slot - 1] = null;
    room.rematch = [false, false];
    if (room.players.every(pl => !pl)) {
      rooms.delete(room.code);
      return;
    }
    // Leaving mid-game forfeits; leaving before the first move just reopens the seat.
    if (!room.game.over && room.game.last) finish(room.game, "left", 3 - slot);
    broadcast(room);
  });
}
