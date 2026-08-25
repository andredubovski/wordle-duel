// public/client.js
// 1v1 Wordle client with:
// - On-board typing (no textbox)
// - Live opponent typing as ghost row
// - On-screen keyboard with coloring
// - Mobile IME support to pop up native keyboard
// - 3-character room codes

// ---------- DOM ----------
const $ = sel => document.querySelector(sel);
const lobby     = $("#lobby");
const game      = $("#game");
const youName   = $("#youName");
const oppName   = $("#oppName");
const codeLbl   = $("#codeLbl");
const lobbyMsg  = $("#lobbyMsg");
const pickInput = $("#pickInput");
const pickBtn   = $("#pickBtn");
const pickStatus= $("#pickStatus");
const yourGrid  = $("#yourGrid");
const oppGrid   = $("#oppGrid");
const gameOver  = $("#gameOver");
const keyboard  = $("#keyboard");
const mobileIme = $("#mobileIme"); // hidden input (see index.html)

// Lobby controls assumed present:
//   #name, #create, #roomCode, #join
const nameInput   = $("#name");
const createBtn   = $("#create");
const roomCodeInp = $("#roomCode");
const joinBtn     = $("#join");

const rematchBtn = $("#rematchBtn");
rematchBtn.onclick = () => {
  rematchBtn.classList.add("hidden");
  ws.send(JSON.stringify({ type: "rematch" }));
};

// ---------- State ----------
const ROWS = ["QWERTYUIOP","ASDFGHJKL","ZXCVBNM"];
const STATUS_ORDER = { X:0, Y:1, G:2 }; // gray<yellow<green
let keyEls = new Map();

let ws;
let myId = null;
let roomCode = null;
let state = null;

let currentGuess = "";     // local active row text
let oppTypingText = "";    // opponent live typing preview
let imeReady = false;      // sentinel primed

// ---------- WS ----------
function connect() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${proto}//${location.host}`);

  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === "roomCreated") {
      roomCode = m.roomCode;
      codeLbl.textContent = roomCode;
      lobby.classList.add("hidden");
      game.classList.remove("hidden");
    } else if (m.type === "state") {
      state = m;
      codeLbl.textContent = m.roomCode || roomCode || "";
      if (!myId && m.you) myId = m.you.id;
      if (m.finished) { currentGuess = ""; oppTypingText = ""; }
      renderState();
    } else if (m.type === "opponentTyping") {
      oppTypingText = (m.text || "").toUpperCase();
      renderBoardsOnly();
    } else if (m.type === "gameOver") {
      renderGameOver(m);
    } else if (m.type === "error") {
      lobbyMsg.textContent = m.message;
    } else if (m.type === "opponentLeft") {
      lobbyMsg.textContent = "opponent_left";
    }
  };
}
connect();

// ---------- Lobby actions ----------
createBtn.onclick = () => {
  const name = (nameInput.value || "Player").trim();
  ws.send(JSON.stringify({ type: "createRoom", name }));
};

joinBtn.onclick = () => {
  const name = (nameInput.value || "Player").trim();
  const code = (roomCodeInp.value || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{3}$/.test(code)) {
    lobbyMsg.textContent = "Enter 3-character room code.";
    return;
  }
  ws.send(JSON.stringify({ type: "joinRoom", name, roomCode: code }));
  roomCode = code;
  lobby.classList.add("hidden");
  game.classList.remove("hidden");
  codeLbl.textContent = code;
};

// ---------- Picking opponent's secret ----------
pickBtn.onclick = () => {
  const w = pickInput.value.trim().toUpperCase();
  if (!/^[A-Z]{5}$/.test(w)) { pickStatus.textContent = "5 letters."; return; }
  ws.send(JSON.stringify({ type: "pickWord", word: w }));
};

// ---------- Render ----------
function renderState() {
  youName.textContent = state?.you?.name || "—";
  oppName.textContent = state?.opponent?.name || "—";

  if (state?.you?.hasPicked) {
    pickStatus.textContent = "Word locked.";
    pickInput.disabled = true; pickBtn.disabled = true;
  } else {
    pickStatus.textContent = "Pick a valid answer from solutions.txt.";
  }

  const canType = !!state?.bothPicked && !state?.finished;
  if (!canType) { currentGuess = ""; oppTypingText = ""; }

  if (!keyboard.hasChildNodes()) buildKeyboard();
  updateKeyboard();
  renderBoardsOnly();
  ensureImeIfTypingAllowed();
}

function renderBoardsOnly() {
  drawGridSelf(yourGrid, state?.you?.guesses || [], currentGuess);
  drawGridOpponent(oppGrid, state?.opponent?.guesses || [], oppTypingText);
  updateKeyboard();
}

// Your board: filled rows from feedback + active typing row with caret
function drawGridSelf(container, rows, cur) {
  container.innerHTML = "";
  const total = 6;
  for (let i = 0; i < total; i++) {
    const row = document.createElement("div");
    row.className = "rowTiles";

    let letters = Array(5).fill("");
    let fb = [];
    let decorateCursor = false;

    if (rows[i]) {
      letters = rows[i].guess.split("");
      fb = rows[i].fb;
    } else if (i === rows.length && state?.bothPicked && !state?.finished) {
      const s = (cur || "").toUpperCase();
      letters = s.split("");
      while (letters.length < 5) letters.push("");
      decorateCursor = true;
    }

    for (let j = 0; j < 5; j++) {
      const cell = document.createElement("div");
      cell.className = "tile";
      cell.textContent = letters[j] || "";
      if (fb[j] === "G") cell.classList.add("g");
      else if (fb[j] === "Y") cell.classList.add("y");
      else if (fb[j] === "X") cell.classList.add("x");
      if (decorateCursor && letters[j] === "" && j === (cur||"").length) {
        cell.classList.add("cursor");
      }
      row.appendChild(cell);
    }
    container.appendChild(row);
  }
}

// Opponent board: their feedback + live ghost row for typing
function drawGridOpponent(container, rows, ghost) {
  container.innerHTML = "";
  const total = 6;
  const nextIdx = rows.length;
  for (let i = 0; i < total; i++) {
    const row = document.createElement("div");
    row.className = "rowTiles";

    let letters = Array(5).fill("");
    let fb = [];

    if (rows[i]) {
      letters = rows[i].guess.split("");
      fb = rows[i].fb;
    } else if (i === nextIdx && state?.bothPicked && !state?.finished && ghost) {
      const g = ghost.toUpperCase().slice(0,5).split("");
      letters = [...g, ...Array(5-g.length).fill("")];
    }

    for (let j = 0; j < 5; j++) {
      const cell = document.createElement("div");
      cell.className = "tile";
      if (rows[i]) {
        if (fb[j] === "G") cell.classList.add("g");
        else if (fb[j] === "Y") cell.classList.add("y");
        else if (fb[j] === "X") cell.classList.add("x");
        cell.textContent = letters[j] || "";
      } else if (i === nextIdx && ghost) {
        cell.classList.add("ghost");
        cell.textContent = letters[j] || "";
      } else {
        cell.textContent = "";
      }
      row.appendChild(cell);
    }
    container.appendChild(row);
  }
}

// ---------- On-screen keyboard ----------
function buildKeyboard() {
  keyEls.clear();
  keyboard.innerHTML = "";
  for (let r = 0; r < ROWS.length; r++) {
    const rowEl = document.createElement("div");
    rowEl.className = "kbrow";
    const letters = ROWS[r].split("");

    if (r === 2) rowEl.appendChild(makeKey("ENTER", true));
    for (const ch of letters) {
      const el = makeKey(ch, false);
      keyEls.set(ch, el);
      rowEl.appendChild(el);
    }
    if (r === 2) rowEl.appendChild(makeKey("⌫", true));
    keyboard.appendChild(rowEl);
  }

  // focus IME when interacting with boards/keyboard
  [yourGrid, oppGrid, keyboard].forEach(el => {
    el.addEventListener("pointerdown", ensureImeIfTypingAllowed);
    el.addEventListener("click", ensureImeIfTypingAllowed);
  });
}

function makeKey(label, wide) {
  const el = document.createElement("div");
  el.className = "key" + (wide ? " wide" : "");
  el.textContent = label;
  el.onclick = () => onKeyPress(label);
  return el;
}

function onKeyPress(label) {
  if (!state?.bothPicked || state?.finished) return;
  ensureImeIfTypingAllowed();
  if (label === "ENTER") { submitGuess(); return; }
  if (label === "⌫") { backspace(); return; }
  if (/^[A-Z]$/.test(label)) typeChar(label);
}

document.addEventListener("keydown", (e) => {
  if (!state?.bothPicked || state?.finished) return;
  const k = e.key;
  if (k === "Enter") { e.preventDefault(); submitGuess(); }
  else if (k === "Backspace") { e.preventDefault(); backspace(); }
  else if (/^[a-zA-Z]$/.test(k)) { e.preventDefault(); typeChar(k.toUpperCase()); }
});

// ---------- Typing + IME ----------
function focusIme() {
  if (!mobileIme) return;
  if (!imeReady) {
    mobileIme.value = "#"; // sentinel
    imeReady = true;
  }
  try { mobileIme.focus(); } catch {}
}

function ensureImeIfTypingAllowed() {
  if (state?.bothPicked && !state?.finished) focusIme();
}

// Soft keyboard -> chars/backspace/enter
if (mobileIme) {
  mobileIme.addEventListener("input", () => {
    const v = mobileIme.value;
    if (v.length === 0) {
      backspace();
      mobileIme.value = "#";
    } else if (v.length > 1) {
      const ch = v[v.length - 1].toUpperCase();
      if (/^[A-Z]$/.test(ch)) typeChar(ch);
      mobileIme.value = "#";
    }
  });
  mobileIme.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); submitGuess(); }
  });
}

function typeChar(ch) {
  if (currentGuess.length >= 5) return;
  currentGuess += ch;
  sendTyping(currentGuess);
  renderBoardsOnly();
  ensureImeIfTypingAllowed();
}

function backspace() {
  if (!currentGuess) return;
  currentGuess = currentGuess.slice(0, -1);
  sendTyping(currentGuess);
  renderBoardsOnly();
  ensureImeIfTypingAllowed();
}

function submitGuess() {
  if (!/^[A-Z]{5}$/.test(currentGuess)) return;
  ws.send(JSON.stringify({ type: "makeGuess", guess: currentGuess }));
  ws.send(JSON.stringify({ type: "typing", text: "" })); // clear on opponent
  currentGuess = "";
  renderBoardsOnly();
  ensureImeIfTypingAllowed();
}

function sendTyping(text) {
  if (!sendTyping._t) sendTyping._t = 0;
  const now = performance.now();
  if (now - sendTyping._t < 70) return; // simple rate limit
  sendTyping._t = now;
  ws.send(JSON.stringify({
    type: "typing",
    text: (text || "").toUpperCase().replace(/[^A-Z]/g,"").slice(0,5)
  }));
}

// ---------- Keyboard coloring from feedback ----------
function updateKeyboard() {
  for (const el of keyEls.values()) el.classList.remove("kg","ky","kx");
  const best = new Map();
  const rows = state?.you?.guesses || [];
  for (const row of rows) {
    const word = row.guess.toUpperCase();
    const fb = row.fb;
    for (let i = 0; i < word.length; i++) {
      const ch = word[i], s = fb[i];
      const prev = best.get(ch);
      if (!prev || STATUS_ORDER[s] > STATUS_ORDER[prev]) best.set(ch, s);
    }
  }
  for (const [ch, s] of best.entries()) {
    const el = keyEls.get(ch); if (!el) continue;
    if (s === "G") el.classList.add("kg");
    else if (s === "Y") el.classList.add("ky");
    else if (s === "X") el.classList.add("kx");
  }
}

// ---------- Game over ----------
function renderGameOver(m) {
  gameOver.classList.remove("hidden");
  const me = m.results.find(r => r.id === (state.you?.id));
  const opp = m.results.find(r => r.id !== (state.you?.id));
  const win = m.winnerId === (state.you?.id);
  const draw = m.winnerId == null;

  gameOver.innerHTML = `
    <h2>${draw ? "Draw" : (win ? "You win" : "You lose")}</h2>
    <div class="result">
      <div>
        <h3>${state.you?.name || "You"}</h3>
        <p>Solved: ${me.solved ? "Yes" : "No"}</p>
        <p>Guesses: ${me.guessCount}</p>
      </div>
      <div>
        <h3>${state.opponent?.name || "Opponent"}</h3>
        <p>Solved: ${opp.solved ? "Yes" : "No"}</p>
        <p>Guesses: ${opp.guessCount}</p>
      </div>
    </div>
  `;

  rematchBtn.classList.remove("hidden");
}
