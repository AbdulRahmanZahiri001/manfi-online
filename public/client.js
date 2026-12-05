/* Manfi Online: browser client */
const socket = io();
const $ = (id) => document.getElementById(id);

const SUIT_SYMBOL = { S: '♠', H: '♥', D: '♦', C: '♣' };
const TEAM = (seat) => (seat % 2 === 0 ? 'A' : 'B');
const currentMode = () => state?.game?.mode || state?.mode || 'teams';
const sideOf = (seat) => (currentMode() === 'teams' ? seat % 2 : seat);
const sideClass = (seat) => `side${sideOf(seat)}`;
// Name of a side (a team or a single player) for scores.
function sideLabel(side) {
  if (currentMode() === 'individual') return escapeHtml(state.players[side]?.name || `Player ${side + 1}`);
  const names = [side, side + 2].map((s) => escapeHtml(state.players[s]?.name || '?')).join(' & ');
  return `Team ${side ? 'B' : 'A'} (${names})`;
}
let state = null;
let mySeat = null;

// ---------- Join screen ----------
$('nameInput').value = localStorage.getItem('manfiName') || '';
const urlCode = new URLSearchParams(location.search).get('room');
if (urlCode) $('codeInput').value = urlCode;

function getName() {
  const n = $('nameInput').value.trim();
  if (!n) { $('joinError').textContent = 'Please enter your name.'; return null; }
  localStorage.setItem('manfiName', n);
  return n;
}
$('createBtn').onclick = () => { const name = getName(); if (name) socket.emit('createRoom', { name }); };
$('joinBtn').onclick = () => {
  const name = getName(); if (!name) return;
  socket.emit('joinRoom', { name, code: $('codeInput').value });
};
$('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('joinBtn').click(); });

socket.on('errorMsg', (msg) => {
  if (!$('gameScreen').classList.contains('hidden')) toast(msg);
  else $('joinError').textContent = msg;
});

socket.on('joined', ({ code, seat, chat }) => {
  mySeat = seat;
  $('joinScreen').classList.add('hidden');
  $('gameScreen').classList.remove('hidden');
  $('roomCode').textContent = code;
  history.replaceState(null, '', `?room=${code}`);
  $('messages').innerHTML = '';
  chat.forEach(addMessage);
});

$('copyBtn').onclick = async () => {
  const link = `${location.origin}${location.pathname}?room=${state.code}`;
  try { await navigator.clipboard.writeText(link); toast('Invite link copied!', true); }
  catch { prompt('Copy this link:', link); }
};

// ---------- Rendering ----------
socket.on('state', (s) => { state = s; mySeat = s.mySeat; render(); });

function cardEl(card, extra = '') {
  const suit = card.slice(-1), rank = card.slice(0, -1);
  const el = document.createElement('div');
  el.className = `card ${suit === 'H' || suit === 'D' ? 'red' : ''} ${extra}`;
  el.innerHTML = `<div class="tl">${rank}<br>${SUIT_SYMBOL[suit]}</div><div class="big">${SUIT_SYMBOL[suit]}</div>`;
  return el;
}

function trickResult({ cards, winner }) {
  const winningCard = cards.find(play => play.seat === winner).card;
  const card = winningCard.slice(0, -1) + SUIT_SYMBOL[winningCard.slice(-1)];
  const name = state.players[winner].name;
  return winner === mySeat ? `You won with ${card}` : `${name} won with ${card}`;
}

function showCapturedCards(seat, player, cards) {
  $('capturedTitle').textContent = seat === mySeat ? 'Your captured cards' : `${player.name}’s captured cards`;
  $('capturedCards').replaceChildren(...cards.map(card => cardEl(card, 'mini')));
  $('capturedDialog').showModal();
}

function saidText(g, seat) {
  if (g.blind[sideOf(seat)]) return '<b>BLIND 7</b>';
  const b = g.bids[seat];
  return b === null ? '-' : b === 0 ? 'nothing' : b;
}

const posOf = (seat) => (seat - mySeat + 4) % 4; // 0 = me (bottom), 1 left, 2 partner (top), 3 right

function render() {
  const g = state.game;

  // Scoreboard
  $('scoreboard').innerHTML = g
    ? g.scores.map((sc, i) => `<span class="team side${i}">${sideLabel(i)}: <b>${sc}</b></span>`).join('') +
      `<span class="team">${g.roundNumber ? `Round ${g.roundNumber}` : 'Zoor bighi'} · first to ${g.targetScore}</span>`
    : `<span class="team">${currentMode() === 'teams' ? 'Teams (2 vs 2)' : 'Individual'} · waiting…</span>`;

  // Seats
  for (let seat = 0; seat < 4; seat++) {
    const box = $(`pos${posOf(seat)}`);
    const p = state.players[seat];
    box.innerHTML = '';
    const canPickSeat = !g || g.phase === 'gameOver';
    if (!p || (canPickSeat && (p.bot || !p.connected))) {
      box.className = `seat pos${posOf(seat)} seat-empty`;
      box.innerHTML = `<div class="player-tag">Empty seat${currentMode() === 'teams' ? ` · Team ${TEAM(seat)}` : ''}</div>`;
      if (canPickSeat) {
        const b = document.createElement('button');
        b.textContent = 'Sit here';
        b.onclick = () => socket.emit('changeSeat', seat);
        box.appendChild(b);
      }
      continue;
    }
    box.className = `seat pos${posOf(seat)}`;
    const isTurn = g && g.turn === seat && ['blind', 'bidding', 'playing'].includes(g.phase);
    const inVoice = state.voice.includes(seat) ? ' 🎤' : '';
    const dealer = g && g.dealer === seat ? ' (D)' : '';
    box.innerHTML = `
      <div class="player-tag ${sideClass(seat)} ${isTurn ? 'turn' : ''} ${p.connected ? '' : 'offline'}">
        ${escapeHtml(p.name)}${seat === mySeat ? ' (you)' : ''}${dealer}${inVoice}
      </div>
      <div class="player-info">${currentMode() === 'teams' ? `Team ${TEAM(seat)}` : 'Playing alone'}${p.connected ? '' : ' · disconnected'}</div>
      ${g && g.phase !== 'draw' ? `<div class="player-info">Said: ${saidText(g, seat)} · Hands: ${g.tricksWon[seat]}</div>` : ''}
      ${g && seat !== mySeat ? `<div class="mini-cards">🂠 ${g.handCounts[seat]} cards</div>` : ''}`;
    const captured = g?.capturedCards?.[seat];
    if (captured?.length) {
      const pile = document.createElement('button');
      pile.type = 'button';
      pile.className = 'captured-pile';
      pile.setAttribute('aria-label', `See ${p.name}’s ${captured.length} captured cards`);
      pile.innerHTML = '<span class="captured-icon" aria-hidden="true"></span>';
      pile.append(`${captured.length}`);
      pile.onclick = () => showCapturedCards(seat, p, captured);
      box.appendChild(pile);
    }
  }

  // Center of table
  const center = $('center');
  center.innerHTML = '';
  if (!g) {
    const filled = state.players.filter(p => p?.connected && !p.bot).length;
    center.innerHTML = `<div class="msg">${filled}/4 players in the room.<br>
      Share the room code <b>${state.code}</b> with your friends.<br>
      ${currentMode() === 'teams' ? 'Team A sits top and bottom, Team B left and right.' : 'Everyone plays alone.'}</div>`;
  } else if (g.phase === 'draw') {
    const mine = g.draws[sideOf(mySeat)];
    const wrap = document.createElement('div');
    wrap.className = 'msg draw-wrap';
    wrap.innerHTML = `<b>Zoor bighi</b><br>${mine ? 'Waiting for the others to open a card…' : `Open one card${currentMode() === 'teams' ? ' for your team' : ''}. Highest card deals first.`}
      ${g.drawResult && g.drawResult.tie ? '<br><i>Same rank last time, open again!</i>' : ''}`;
    const grid = document.createElement('div');
    grid.className = 'draw-grid';
    for (let i = 0; i < 52; i++) {
      const d = g.draws.find((x) => x && x.index === i);
      let el;
      if (d) {
        el = cardEl(d.card, 'mini');
        el.title = state.players[d.seat]?.name || '';
        el.classList.add(`ring-${sideOf(d.seat)}`);
      } else {
        el = document.createElement('div');
        el.className = 'card-back' + (mine ? '' : ' pick');
        if (!mine) el.onclick = () => socket.emit('draw', i);
      }
      grid.appendChild(el);
    }
    wrap.appendChild(grid);
    const opened = g.draws.filter(Boolean).map((d) => `<span class="${sideClass(d.seat)}">${escapeHtml(state.players[d.seat]?.name)}: ${d.card.slice(0, -1)}${SUIT_SYMBOL[d.card.slice(-1)]}</span>`);
    if (opened.length) wrap.insertAdjacentHTML('beforeend', `<div>${opened.join(' · ')}</div>`);
    center.appendChild(wrap);
  } else if (g.phase === 'roundEnd' || g.phase === 'gameOver') {
    const r = g.roundResult;
    const fmt = (d) => (d >= 0 ? '+' : '') + d;
    center.innerHTML = `<div class="msg">
      <b>Round ${g.roundNumber} finished</b><br>
      ${r.teamTricks.map((t, i) => `<span class="side${i}">${sideLabel(i)} said ${r.blind[i] ? 'BLIND 7' : r.teamBids[i]}, took ${t} ${r.made[i] ? '✔' : '✘'} → <b>${fmt(r.delta[i])}</b> · total ${g.scores[i]}</span>`).join('<br>')}
      ${g.phase === 'roundEnd' ? `<br><span>${escapeHtml(state.players[g.dealer]?.name)} deals next (fewest points)</span>` : ''}
      ${r.extended ? `<br><b>More than one side is close! The game now goes to ${g.targetScore}.</b>` : ''}
      ${g.phase === 'gameOver' ? `<h2>🏆 ${sideLabel(g.winnerTeam)} wins!</h2>` : `<br><span>First to ${g.targetScore}</span>`}
    </div>`;
  } else {
    for (const { seat, card } of g.trick) {
      const el = cardEl(card, `c${posOf(seat)} ${g.trickWinnerSeat === seat ? 'win' : ''}`);
      center.appendChild(el);
    }
  }

  // Action bar
  const bar = $('actionBar');
  bar.innerHTML = '';
  if (!g || g.phase === 'gameOver') {
    const humans = state.players.flatMap((p, seat) => p?.connected && !p.bot ? [seat] : []);
    const botCount = 4 - humans.length;
    const needsPartners = state.mode === 'teams' && humans.length === 2 && humans[1] - humans[0] !== 2;
    const controls = document.createElement('div');
    controls.className = 'lobby-controls';
    const modeSel = document.createElement('select');
    modeSel.id = 'modeSelect';
    modeSel.innerHTML = `<option value="teams">Teams (2 vs 2)</option><option value="individual">Individual (everyone alone)</option>`;
    modeSel.value = state.mode;
    modeSel.onchange = () => socket.emit('setMode', modeSel.value);
    controls.appendChild(modeSel);
    const b = document.createElement('button');
    b.className = 'primary';
    b.textContent = (g ? 'Play again' : 'Start game') + (botCount ? ` with ${botCount} Pro ${botCount === 1 ? 'bot' : 'bots'}` : '');
    b.disabled = needsPartners;
    b.onclick = () => socket.emit('startGame');
    controls.appendChild(b);
    if (needsPartners) {
      const hint = document.createElement('div');
      hint.textContent = 'Choose seats on the same team to play against two bots.';
      controls.appendChild(hint);
    }
    center.querySelector('.msg').appendChild(controls);
  } else if (g.phase === 'draw') {
    bar.textContent = 'Zoor bighi: click a face-down card to open it.';
  } else if (g.phase === 'blind') {
    if (g.turn === mySeat) {
      bar.innerHTML = `<span>Before the cards are dealt: say <b>blind 7</b>? Get at least 7 hands = +14, miss = −7.</span>`;
      const yes = document.createElement('button');
      yes.className = 'primary'; yes.textContent = 'Say 7!';
      yes.onclick = () => socket.emit('blind', true);
      const no = document.createElement('button');
      no.textContent = 'No';
      no.onclick = () => socket.emit('blind', false);
      bar.append(yes, no);
    } else {
      bar.textContent = `Before the deal: waiting for ${state.players[g.turn]?.name} to choose blind 7 or not…`;
    }
  } else if (g.phase === 'bidding') {
    if (g.turn === mySeat) {
      bar.innerHTML = `
        <form id="callForm" class="call-form">
          <label for="callInput">Look at your cards. How many hands can you get?</label>
          <input id="callInput" type="number" min="0" max="13" placeholder="0 to 13" />
          <button type="submit" class="primary">Say it</button>
          <button type="button" id="nothingBtn">Nothing</button>
        </form>`;
      const input = $('callInput');
      input.focus();
      $('callForm').onsubmit = (e) => {
        e.preventDefault();
        const v = input.value.trim() === '' ? 0 : Number(input.value);
        if (!Number.isInteger(v) || v < 0 || v > 13) return toast('Type a number from 0 to 13');
        socket.emit('bid', v);
      };
      $('nothingBtn').onclick = () => socket.emit('bid', 0);
    } else {
      bar.textContent = `Waiting for ${state.players[g.turn]?.name} to say how many hands…`;
    }
  } else if (g.phase === 'playing') {
    if (g.trickWinnerSeat !== null) bar.textContent = trickResult({ cards: g.trick, winner: g.trickWinnerSeat });
    else if (g.turn === mySeat) bar.innerHTML = '<b>Your turn: play a card</b>';
    else bar.textContent = `Waiting for ${state.players[g.turn]?.name}…`;
  } else if (g.phase === 'roundEnd') {
    const b = document.createElement('button');
    b.className = 'primary';
    b.textContent = 'Next round';
    b.onclick = () => socket.emit('nextRound');
    bar.appendChild(b);
  }

  if (g?.lastTrick && g.trickWinnerSeat === null) {
    const result = document.createElement('div');
    result.className = 'last-trick';
    result.textContent = `Last hand: ${trickResult(g.lastTrick)}`;
    bar.appendChild(result);
  }

  // My hand
  const hand = $('hand');
  hand.innerHTML = '';
  if (g) {
    const myTurnToPlay = g.phase === 'playing' && g.turn === mySeat;
    for (const card of g.hand) {
      const legal = myTurnToPlay && g.legal.includes(card);
      const el = cardEl(card, legal ? 'legal' : myTurnToPlay ? 'dim' : '');
      if (legal) el.onclick = () => socket.emit('playCard', card);
      hand.appendChild(el);
    }
  }

  // Voice list
  $('voiceList').innerHTML = state.voice.length
    ? state.voice.map((s) => `<span class="${sideClass(s)}">🎤 ${escapeHtml(state.players[s]?.name || '?')}</span>`).join('')
    : '<span>Nobody in voice yet</span>';
}

// ---------- Chat ----------
socket.on('chat', addMessage);
function addMessage(m) {
  const div = document.createElement('div');
  if (m.system) { div.className = 'sys'; div.textContent = m.text; }
  else {
    div.innerHTML = `<span class="name ${sideClass(m.seat)}">${escapeHtml(m.name)}:</span>${escapeHtml(m.text)}`;
  }
  const box = $('messages');
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}
$('chatForm').onsubmit = (e) => {
  e.preventDefault();
  const t = $('chatInput').value.trim();
  if (t) socket.emit('chat', t);
  $('chatInput').value = '';
};

// ---------- Voice chat (WebRTC, peer to peer) ----------
const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
let localStream = null;
const peers = new Map(); // socketId -> RTCPeerConnection

$('voiceBtn').onclick = async () => {
  if (localStream) return leaveVoice();
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    return toast('Microphone blocked. Allow mic access (and use https or localhost).');
  }
  socket.emit('voiceJoin');
  $('voiceBtn').textContent = 'Leave voice';
  $('voiceBtn').classList.remove('primary');
  $('muteBtn').classList.remove('hidden');
};

$('muteBtn').onclick = () => {
  const track = localStream?.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  $('muteBtn').textContent = track.enabled ? 'Mute' : 'Unmute';
};

function leaveVoice() {
  socket.emit('voiceLeave');
  peers.forEach((pc, id) => closePeer(id));
  localStream.getTracks().forEach((t) => t.stop());
  localStream = null;
  $('voiceBtn').textContent = '🎤 Join voice';
  $('voiceBtn').classList.add('primary');
  $('muteBtn').classList.add('hidden');
  $('muteBtn').textContent = 'Mute';
}

function createPeer(id) {
  const pc = new RTCPeerConnection(ICE);
  peers.set(id, pc);
  localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
  pc.onicecandidate = (e) => { if (e.candidate) socket.emit('signal', { to: id, data: { candidate: e.candidate } }); };
  pc.ontrack = (e) => {
    let audio = document.getElementById(`audio-${id}`);
    if (!audio) {
      audio = document.createElement('audio');
      audio.id = `audio-${id}`;
      audio.autoplay = true;
      $('audioContainer').appendChild(audio);
    }
    audio.srcObject = e.streams[0];
  };
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') closePeer(id); };
  return pc;
}

function closePeer(id) {
  peers.get(id)?.close();
  peers.delete(id);
  document.getElementById(`audio-${id}`)?.remove();
}

// I just joined voice: call everyone already there.
socket.on('voicePeers', async (list) => {
  for (const { id } of list) {
    const pc = createPeer(id);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('signal', { to: id, data: { description: pc.localDescription } });
  }
});

// Handle signals one at a time so ICE candidates never arrive before the offer is applied.
let signalChain = Promise.resolve();
socket.on('signal', (msg) => {
  signalChain = signalChain.then(() => handleSignal(msg)).catch((e) => console.warn('signal error', e));
});

async function handleSignal({ from, data }) {
  if (!localStream) return;
  let pc = peers.get(from);
  if (data.description) {
    if (data.description.type === 'offer') {
      if (!pc) pc = createPeer(from);
      await pc.setRemoteDescription(data.description);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit('signal', { to: from, data: { description: pc.localDescription } });
    } else if (pc) {
      await pc.setRemoteDescription(data.description);
    }
  } else if (data.candidate && pc) {
    try { await pc.addIceCandidate(data.candidate); } catch (e) { console.warn('ICE error', e); }
  }
}

socket.on('voicePeerLeft', closePeer);

// ---------- Helpers ----------
let toastTimer;
function toast(msg, ok = false) {
  const t = $('toast');
  t.textContent = msg;
  t.style.background = ok ? '#2e7d32' : '#b3261e';
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2500);
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

socket.on('disconnect', () => {
  toast('Connection lost. Reconnecting…');
  // The server forgets our voice connection when we drop, so reset voice here too.
  if (localStream) leaveVoice();
});
socket.io.on('reconnect', () => {
  // Rejoin the same seat automatically with the same name.
  const name = localStorage.getItem('manfiName');
  if (state && name) socket.emit('joinRoom', { name, code: state.code });
});
