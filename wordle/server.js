// server.js
// Node 18+
// Serves static files and hosts a WebSocket game server.
// Validates chosen words against solutions.txt and guesses.txt.
// Run: npm i express ws && node server.js

import fs from "fs";
import path from "path";
import http from "http";
import express from "express";
import { WebSocketServer } from "ws";
import crypto from "crypto";
import { handleConnection as handleDotsConnection } from "../dots/game.mjs";

const __dirname = path.resolve();

const WORD_LENGTH = 5;
const MAX_GUESSES = 6;
const GREEN = "G";
const YELLOW = "Y";
const GRAY = "X";

const SOLUTIONS_PATH = path.join(__dirname, "solutions.txt");
const GUESSES_PATH = path.join(__dirname, "guesses.txt");

function loadWordList(p) {
  const raw = fs.readFileSync(p, "utf8").split(/\r?\n/);
  const words = raw
    .map(w => w.trim().toUpperCase())
    .filter(w => /^[A-Z]{5}$/.test(w));
  if (!words.length) throw new Error(`No valid 5-letter words in ${p}`);
  return new Set(words);
}

const SOLUTIONS = loadWordList(SOLUTIONS_PATH);     // valid answer picks
const GUESSES = loadWordList(GUESSES_PATH);         // extra allowed guesses
const ALLOWED_GUESSES = new Set([...GUESSES, ...SOLUTIONS]);

// --- Wordle evaluation matching CLI logic ---
function evalGuess(guess, secret) {
  // returns array of [G,Y,X] markers
  const fb = Array(WORD_LENGTH).fill(GRAY);
  const s = secret.split("");
  const g = guess.split("");

  // pass 1 greens
  for (let i = 0; i < WORD_LENGTH; i++) {
    if (g[i] === s[i]) {
      fb[i] = GREEN;
      g[i] = "_";
      s[i] = "_";
    }
  }
  // pass 2 yellows
  for (let i = 0; i < WORD_LENGTH; i++) {
    if (g[i] !== "_") {
      const j = s.indexOf(g[i]);
      if (j !== -1) {
        fb[i] = YELLOW;
        s[j] = "_";
      }
    }
  }
  return fb;
}

// --- Game state ---
const rooms = new Map(); // roomCode -> { players: Map<id, Player>, createdAt, finished: boolean }
function makeRoomCode() {
  // produce 3 alphanumeric uppercase characters, easy to type
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 3; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

function nowMs() { return Date.now(); }

function packRoomState(room, forId) {
  const you = room.players.get(forId);
  const opp = [...room.players.values()].find(p => p.id !== forId);
  return {
    type: "state",
    roomCode: room.code,
    you: you ? {
      id: you.id,
      name: you.name,
      hasPicked: !!you.secret,
      guesses: you.guesses.map(x => ({ guess: x.guess, fb: x.fb })),
      solvedAt: you.solvedAt ?? null
    } : null,
    opponent: opp ? {
      id: opp.id,
      name: opp.name,
      hasPicked: !!opp.secret,
      // only expose opponent guesses and feedback for spectating
      guesses: opp.guesses.map(x => ({ guess: x.guess, fb: x.fb })),
      solvedAt: opp.solvedAt ?? null
    } : null,
    bothPicked: [...room.players.values()].every(p => !!p.secret),
    finished: !!room.finished
  };
}

function maybeFinish(room) {
  const ps = [...room.players.values()];
  if (!ps.length || ps.length < 2) return;

  const allDone = ps.every(p =>
    p.solvedAt !== null || p.guesses.length >= MAX_GUESSES
  );
  if (!allDone) return;

  // Scoring
  const [A, B] = ps;
  const aSolved = A.solvedAt !== null;
  const bSolved = B.solvedAt !== null;

  let winner = null;
  if (aSolved && !bSolved) winner = A.id;
  else if (!aSolved && bSolved) winner = B.id;
  else if (aSolved && bSolved) {
    const aCount = A.guesses.length;
    const bCount = B.guesses.length;
    if (aCount < bCount) winner = A.id;
    else if (bCount < aCount) winner = B.id;
    else {
      // tiebreaker: earlier solve time
      winner = (A.solvedAt <= B.solvedAt) ? A.id : B.id;
    }
  } else {
    // neither solved: no winner
    winner = null;
  }

  room.finished = true;
  broadcast(room, {
    type: "gameOver",
    winnerId: winner,
    results: ps.map(p => ({
      id: p.id,
      name: p.name,
      solved: p.solvedAt !== null,
      guesses: p.guesses.map(x => ({ guess: x.guess, fb: x.fb })),
      guessCount: p.guesses.length,
      solvedAt: p.solvedAt
    }))
  });
}

function broadcast(room, msg) {
  for (const p of room.players.values()) {
    try { p.ws.send(JSON.stringify(msg)); } catch {}
  }
}

const app = express();
// Landing page at "/", each game under its own path.
app.use("/wordle", express.static(path.join(__dirname, "public")));
app.use("/dots", express.static(path.join(__dirname, "..", "dots", "public")));
app.use("/pong", express.static(path.join(__dirname, "..", "pong", "public")));
app.use(express.static(path.join(__dirname, "..", "home")));
const server = http.createServer(app);
// Sockets on /dots go to the dots game; everything else is wordle.
const wss = new WebSocketServer({ noServer: true });
const dotsWss = new WebSocketServer({ noServer: true });
dotsWss.on("connection", handleDotsConnection);
server.on("upgrade", (req, socket, head) => {
  const target = req.url.startsWith("/dots") ? dotsWss : wss;
  target.handleUpgrade(req, socket, head, ws => target.emit("connection", ws, req));
});

wss.on("connection", (ws) => {
  const playerId = crypto.randomUUID();
  let currentRoom = null;

  function send(msg) { try { ws.send(JSON.stringify(msg)); } catch {} }
  function err(message) { send({ type: "error", message }); }

  ws.on("message", (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return err("bad_json"); }

    // createRoom {name}
    if (m.type === "createRoom") {
      const room = { code: makeRoomCode(), createdAt: nowMs(), finished: false, players: new Map() };
      rooms.set(room.code, room);
      currentRoom = room;
      const player = {
        id: playerId,
        name: (m.name || "Player").slice(0, 20),
        ws,
        secret: null,
        guesses: [],
        solvedAt: null,
        joinedAt: nowMs()
      };
      room.players.set(playerId, player);
      send({ type: "roomCreated", roomCode: room.code });
      send(packRoomState(room, playerId));
      return;
    }

    // joinRoom {roomCode, name}
    if (m.type === "joinRoom") {
      const room = rooms.get((m.roomCode || "").toUpperCase());
      if (!room) return err("room_not_found");
      if (room.players.size >= 2) return err("room_full");
      if (room.finished) return err("room_finished");
      currentRoom = room;
      const player = {
        id: playerId,
        name: (m.name || "Player").slice(0, 20),
        ws,
        secret: null,
        guesses: [],
        solvedAt: null,
        joinedAt: nowMs()
      };
      room.players.set(playerId, player);
      // sync both
      for (const p of room.players.values()) {
        p.ws.send(JSON.stringify(packRoomState(room, p.id)));
      }
      return;
    }

    if (!currentRoom) return err("not_in_room");

    // pickWord {word}
    if (m.type === "pickWord") {
      const w = String(m.word || "").toUpperCase();
      if (!/^[A-Z]{5}$/.test(w)) return err("word_must_be_5_letters");
      if (!SOLUTIONS.has(w)) return err("word_not_in_solutions"); // enforce answer list
      const me = currentRoom.players.get(playerId);
      if (!me) return err("no_player");
      if (me.secret) return err("word_already_picked");
      me.secret = w;
      // notify both
      for (const p of currentRoom.players.values()) {
        p.ws.send(JSON.stringify(packRoomState(currentRoom, p.id)));
      }
      return;
    }

    // makeGuess {guess}
    if (m.type === "makeGuess") {
      const me = currentRoom.players.get(playerId);
      if (!me) return err("no_player");
      if (!me.secret) return err("pick_word_first");
      if (me.guesses.length >= MAX_GUESSES) return err("no_guesses_left");

      // Need opponent’s secret to evaluate my guesses.
      const opp = [...currentRoom.players.values()].find(p => p.id !== playerId);
      if (!opp || !opp.secret) return err("opponent_not_ready");

      const g = String(m.guess || "").toUpperCase();
      if (!/^[A-Z]{5}$/.test(g)) return err("guess_must_be_5_letters");
      if (!ALLOWED_GUESSES.has(g)) return err("guess_not_allowed");

      const fb = evalGuess(g, opp.secret);
      me.guesses.push({ guess: g, fb });

      if (g === opp.secret && me.solvedAt === null) {
        me.solvedAt = nowMs();
      }

      // send state to both, and an explicit opponentGuess event
      for (const p of currentRoom.players.values()) {
        p.ws.send(JSON.stringify({
          type: "guessUpdate",
          playerId,
          guess: g,
          fb
        }));
        p.ws.send(JSON.stringify(packRoomState(currentRoom, p.id)));
      }

      maybeFinish(currentRoom);
      return;
    }

    // typing {text}  -- relay partial guess to opponent
    if (m.type === "typing") {
        if (!currentRoom || currentRoom.finished) return;
        const me = currentRoom.players.get(playerId);
        if (!me) return;
        // only when both have picked and guessing is allowed
        const bothPicked = [...currentRoom.players.values()].every(p => !!p.secret);
        if (!bothPicked) return;

        let t = String(m.text || "").toUpperCase().replace(/[^A-Z]/g, "");
        if (t.length > 5) t = t.slice(0, 5);

        const opp = [...currentRoom.players.values()].find(p => p.id !== playerId);
        if (!opp) return;
        try {
            opp.ws.send(JSON.stringify({ type: "opponentTyping", text: t }));
        } catch {}
        return;
    }

    if (m.type === "leave") {
      ws.close();
      return;
    }

    else if (msg.type === "rematch") {
        const p = getPlayer(ws);
        if (!p || !p.room) return;
        const room = p.room;

        // Reset each player's state
        for (const pl of room.players) {
            pl.word = null;
            pl.hasPicked = false;
            pl.guesses = [];
            pl.solved = false;
        }

        room.finished = false;
        sendState(room);
        }

    err("unknown_command");
  });

  ws.on("close", () => {
    if (!currentRoom) return;
    const room = currentRoom;
    room.players.delete(playerId);
    // if empty, drop the room
    if (room.players.size === 0) rooms.delete(room.code);
    else {
      // notify remaining player
      for (const p of room.players.values()) {
        p.ws.send(JSON.stringify({ type: "opponentLeft" }));
        p.ws.send(JSON.stringify(packRoomState(room, p.id)));
      }
    }
  });
});

const PORT = 80;
server.listen(PORT, '0.0.0.0');