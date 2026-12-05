// Manfi online: game server, text chat and voice-chat signaling.
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { ManfiGame, BLIND_WIN, BLIND_LOSS } = require('./game');
const { chooseBotBid, chooseBotCard } = require('./bot');

const PORT = process.env.PORT || 3000;
const TRICK_SHOW_MS = Number(process.env.TRICK_SHOW_MS || 1500);

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const io = new Server(server);

// rooms: code -> { code, seats: [player|null x4], game, chat: [], voice: Set<socketId> }
// player: { socketId, name, connected }
const rooms = new Map();

const cleanName = (s) => String(s || '').trim().slice(0, 20);
const cleanCode = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function seatOfSocket(room, socketId) {
  return room.seats.findIndex((p) => p && p.socketId === socketId);
}

function broadcastState(room) {
  const players = room.seats.map((p) => (p ? { name: p.name, connected: p.connected, bot: !!p.bot } : null));
  for (let seat = 0; seat < 4; seat++) {
    const p = room.seats[seat];
    if (!p || !p.connected || p.bot) continue;
    io.to(p.socketId).emit('state', {
      code: room.code,
      mode: room.mode,
      mySeat: seat,
      players,
      game: room.game ? room.game.viewFor(seat) : null,
      voice: [...room.voice].map((id) => seatOfSocket(room, id)).filter((s) => s >= 0),
    });
  }
  scheduleBot(room);
}

function playCard(r, seat, card) {
  const { trickComplete } = r.game.play(seat, card);
  r.played.add(card);
  broadcastState(r);
  if (trickComplete) {
    setTimeout(() => { try {
      r.game.collectTrick();
      if (r.game.phase === 'roundEnd' || r.game.phase === 'gameOver') {
        const g = r.game;
        const { teamBids, teamTricks, extended, target } = g.roundResult;
        const { delta, blind } = g.roundResult;
        const parts = teamTricks.map((t, i) =>
          `${sideName(r, i)} took ${t} (said ${blind[i] ? 'blind 7' : teamBids[i]}) ${delta[i] >= 0 ? '+' : ''}${delta[i]}, total ${g.scores[i]}`);
        systemMessage(r, `Round ${g.roundNumber}: ${parts.join(' · ')}`);
        if (g.phase === 'roundEnd') systemMessage(r, `${r.seats[g.dealer].name} deals next (fewest points).`);
        if (extended) systemMessage(r, `More than one side is in the ${target - 52}s! The game continues to ${target}.`);
        if (g.phase === 'gameOver') systemMessage(r, `${sideName(r, g.winnerTeam)} wins the game!`);
      }
      broadcastState(r);
    } catch (e) { console.error('collect trick failed', e); } }, TRICK_SHOW_MS);
  }
}

function botSeat(room) {
  const g = room.game;
  if (g?.phase === 'draw') {
    return room.seats.findIndex((p, seat) => p?.bot && !g.draws[g.sideOf(seat)]);
  }
  if (!['blind', 'bidding', 'playing'].includes(g?.phase)) return -1;
  return room.seats[g?.turn]?.bot ? g.turn : -1;
}

function scheduleBot(room) {
  if (room.botTimer || botSeat(room) < 0) return;
  room.botTimer = setTimeout(() => {
    room.botTimer = null;
    if (!room.seats.some((p) => p?.connected && !p.bot)) return;
    const seat = botSeat(room);
    if (seat < 0) return;
    const g = room.game;
    if (g.phase === 'playing') {
      playCard(room, seat, chooseBotCard(g.viewFor(seat), seat, room.played));
      return;
    }
    const name = room.seats[seat].name;
    if (g.phase === 'draw') {
      const available = Array.from({ length: 52 }, (_, i) => i).filter(i => !g.draws.some(d => d?.index === i));
      const index = available[Math.floor(Math.random() * available.length)];
      const result = g.draw(seat, index);
      const opened = (result?.draws || g.draws).find(d => d?.seat === seat);
      systemMessage(room, `${name} opened ${opened.card}`);
    } else if (g.phase === 'blind') {
      g.blindChoice(seat, false);
    } else if (g.phase === 'bidding') {
      const bid = chooseBotBid(g.viewFor(seat));
      g.bid(seat, bid);
      systemMessage(room, `${name} says ${bid || 'nothing'}`);
    }
    broadcastState(room);
  }, 450);
}

function sideName(room, side) {
  if (room.game && room.game.mode === 'individual') return room.seats[side]?.name || `Player ${side + 1}`;
  return side === 0 ? 'Team A' : 'Team B';
}

function systemMessage(room, text) {
  const msg = { system: true, text, time: Date.now() };
  room.chat.push(msg);
  if (room.chat.length > 100) room.chat.shift();
  io.to(room.code).emit('chat', msg);
}

io.on('connection', (socket) => {
  let room = null;

  const fail = (msg) => socket.emit('errorMsg', msg);

  function enter(code, name) {
    const r = rooms.get(code);
    if (!r) return fail('Room not found. Check the code.');

    // Rejoin: same name, seat currently disconnected
    let seat = r.seats.findIndex((p) => p && !p.connected && p.name.toLowerCase() === name.toLowerCase());
    if (seat === -1) {
      if (r.seats.some((p) => p && !p.bot && p.connected && p.name.toLowerCase() === name.toLowerCase())) {
        return fail('That name is already used in this room.');
      }
      const running = r.game && r.game.phase !== 'gameOver';
      if (running) return fail('Game already started. Only disconnected players can rejoin (use the same name).');
      seat = r.seats.findIndex((p) => p === null);
      // After a game ends, a new player can take the seat of someone who left.
      if (seat === -1 && r.game) seat = r.seats.findIndex((p) => p && (!p.connected || p.bot));
      if (seat === -1) return fail('Room is full (4 players).');
    }
    const rejoin = !!r.seats[seat] && !r.seats[seat].bot;
    r.seats[seat] = { socketId: socket.id, name, connected: true };
    room = r;
    socket.join(r.code);
    socket.emit('joined', { code: r.code, seat, chat: r.chat });
    systemMessage(r, `${name} ${rejoin ? 'reconnected' : 'joined'} (seat ${seat + 1})`);
    broadcastState(r);
  }

  socket.on('createRoom', (payload) => {
    const name = cleanName(payload?.name);
    if (!name) return fail('Please enter your name.');
    if (room) return fail('You are already in a room.');
    const code = makeCode();
    rooms.set(code, { code, seats: [null, null, null, null], game: null, chat: [], voice: new Set(), mode: 'teams' });
    enter(code, name);
  });

  socket.on('joinRoom', (payload) => {
    const name = cleanName(payload?.name);
    const code = cleanCode(payload?.code);
    if (!name) return fail('Please enter your name.');
    if (room) return fail('You are already in a room.');
    enter(code, name);
  });

  // Before the game starts, players can swap to an empty seat to pick teams.
  socket.on('changeSeat', (target) => {
    if (!room || (room.game && room.game.phase !== 'gameOver')) return;
    const from = seatOfSocket(room, socket.id);
    target = Number(target);
    if (from < 0 || !Number.isInteger(target) || target < 0 || target > 3) return;
    if (room.seats[target]?.connected && !room.seats[target].bot) return;
    room.seats[target] = room.seats[from];
    room.seats[from] = null;
    broadcastState(room);
  });

  // Teams (2 vs 2) or individual (everyone alone). Can only change before/after a game.
  socket.on('setMode', (mode) => {
    if (!room || (room.game && room.game.phase !== 'gameOver')) return;
    room.mode = mode === 'individual' ? 'individual' : 'teams';
    systemMessage(room, `Mode: ${room.mode === 'teams' ? 'Teams (2 vs 2)' : 'Individual (everyone alone)'}`);
    broadcastState(room);
  });

  socket.on('startGame', () => {
    if (!room) return;
    if (room.game && room.game.phase !== 'gameOver') return fail('Game already running.');
    const humans = room.seats.flatMap((p, seat) => p?.connected && !p.bot ? [seat] : []);
    if (room.mode === 'teams' && humans.length === 2 && (humans[0] + 2) % 4 !== humans[1]) {
      return fail('Sit opposite each other to play as partners against two bots.');
    }
    room.seats = room.seats.map((p, seat) => humans.includes(seat) ? p : {
      name: `Pro Bot ${seat + 1}`, connected: true, bot: true,
    });
    room.played = new Set();
    room.game = new ManfiGame(room.mode);
    systemMessage(room, `Game started! Zoor bighi: one person from each ${room.mode === 'teams' ? 'team' : 'player'} opens a face-down card. Highest card deals first.`);
    broadcastState(room);
  });

  const cardName = (c) => c.slice(0, -1) + { S: '♠', H: '♥', D: '♦', C: '♣' }[c.slice(-1)];

  socket.on('draw', (index) => {
    if (!room || !room.game) return;
    try {
      const seat = seatOfSocket(room, socket.id);
      if (seat < 0) return;
      const g = room.game;
      const res = g.draw(seat, index);
      const opened = (res ? res.draws : g.draws).find((d) => d && d.seat === seat);
      systemMessage(room, `${room.seats[seat].name} opened ${cardName(opened.card)}`);
      if (res && res.tie) systemMessage(room, 'Same rank! Open again.');
      if (res && !res.tie) systemMessage(room, `${room.seats[res.dealer].name} deals first. Before the deal: anyone want to say blind 7?`);
      broadcastState(room);
    } catch (e) { fail(e.message); }
  });

  socket.on('blind', (yes) => {
    if (!room || !room.game) return;
    try {
      const seat = seatOfSocket(room, socket.id);
      if (seat < 0) return;
      room.game.blindChoice(seat, !!yes);
      systemMessage(room, yes ? `${room.seats[seat].name} says BLIND 7! (get 7 = +${BLIND_WIN}, miss = ${BLIND_LOSS})` : `${room.seats[seat].name}: no blind 7`);
      if (room.game.phase !== 'blind') systemMessage(room, 'Cards dealt. Look at your cards and say how many hands you can get.');
      broadcastState(room);
    } catch (e) { fail(e.message); }
  });

  socket.on('bid', (amount) => {
    if (!room || !room.game) return;
    try {
      const seat = seatOfSocket(room, socket.id);
      if (seat < 0) return;
      room.game.bid(seat, amount);
      systemMessage(room, `${room.seats[seat].name} says ${Number(amount) === 0 ? 'nothing' : amount + ' hands'}`);
      broadcastState(room);
    } catch (e) { fail(e.message); }
  });

  socket.on('playCard', (card) => {
    if (!room || !room.game) return;
    try {
      const seat = seatOfSocket(room, socket.id);
      if (seat < 0) return;
      playCard(room, seat, String(card));
    } catch (e) { fail(e.message); }
  });

  socket.on('nextRound', () => {
    if (!room || !room.game || room.game.phase !== 'roundEnd') return;
    room.game.newRound();
    room.played.clear();
    broadcastState(room);
  });

  // ---- Text chat ----
  socket.on('chat', (text) => {
    if (!room) return;
    text = String(text || '').trim().slice(0, 300);
    if (!text) return;
    const seat = seatOfSocket(room, socket.id);
    if (seat < 0) return;
    const msg = { seat, name: room.seats[seat].name, text, time: Date.now() };
    room.chat.push(msg);
    if (room.chat.length > 100) room.chat.shift();
    io.to(room.code).emit('chat', msg);
  });

  // ---- Voice chat (WebRTC signaling only; audio goes directly between browsers) ----
  socket.on('voiceJoin', () => {
    if (!room) return;
    const others = [...room.voice].filter((id) => id !== socket.id);
    room.voice.add(socket.id);
    // The newcomer calls everyone already in voice.
    socket.emit('voicePeers', others.map((id) => ({ id, seat: seatOfSocket(room, id) })));
    broadcastState(room);
  });

  socket.on('voiceLeave', () => leaveVoice());

  socket.on('signal', (msg) => {
    const { to, data } = msg || {};
    if (!room || !room.voice.has(socket.id) || !room.voice.has(to)) return;
    io.to(to).emit('signal', { from: socket.id, seat: seatOfSocket(room, socket.id), data });
  });

  function leaveVoice() {
    if (!room || !room.voice.has(socket.id)) return;
    room.voice.delete(socket.id);
    io.to(room.code).emit('voicePeerLeft', socket.id);
    broadcastState(room);
  }

  socket.on('disconnect', () => {
    if (!room) return;
    leaveVoice();
    const seat = seatOfSocket(room, socket.id);
    if (seat >= 0) {
      const name = room.seats[seat].name;
      if (room.game) room.seats[seat].connected = false; // keep seat so they can rejoin
      else room.seats[seat] = null;
      systemMessage(room, `${name} left`);
    }
    if (room.seats.every((p) => !p || !p.connected || p.bot)) {
      const code = room.code;
      // Keep an empty room for 10 minutes so people can come back.
      setTimeout(() => {
        const r = rooms.get(code);
        if (r && r.seats.every((p) => !p || !p.connected || p.bot)) rooms.delete(code);
      }, 10 * 60 * 1000);
    }
    broadcastState(room);
  });
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`Manfi server running at http://localhost:${PORT}`));
}

module.exports = { server, io, rooms };
