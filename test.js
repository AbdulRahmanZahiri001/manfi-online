// Run: npm test
// 1) Checks the trick rules. 2) Starts the server and lets 4 bots play a full game with chat.
process.env.TRICK_SHOW_MS = '5';
const MODE = process.argv[2] || 'teams';
const assert = require('assert');
const { io: Client } = require('socket.io-client');
const { trickWinner, ManfiGame } = require('./game');
const { server } = require('./server');

// ---- Rule checks ----
const t = (cards) => cards.map((card, seat) => ({ seat, card }));
assert.strictEqual(trickWinner(t(['5H', 'KH', 'AH', 'QH'])), 2, 'Ace is highest');
assert.strictEqual(trickWinner(t(['3H', '2H', 'AD', 'AC'])), 0, '2 is lowest, off-suit Aces cannot win');
assert.strictEqual(trickWinner(t(['KH', '2S', 'QH', 'JH'])), 1, 'Any spade beats other suits');
assert.strictEqual(trickWinner(t(['KH', '2S', '5S', 'JH'])), 2, 'Higher spade wins');
assert.strictEqual(trickWinner(t(['3D', 'KC', 'KH', '4D'])), 3, 'Off-suit non-spade cannot win');
assert.strictEqual(trickWinner(t(['AH', 'QH', 'JH', '2S'])), 3, 'Small spade beats Ace of hearts');
assert.strictEqual(trickWinner(t(['QH', 'AH', 'KH', '10H'])), 1, 'Ace > King (pacha) > Queen');
const g = new ManfiGame();
g.dealer = 0; g.newRound(); g.deal();
assert.strictEqual(g.hands.flat().length, 52);
assert.strictEqual(new Set(g.hands.flat()).size, 52, 'No duplicate cards');
// 50s rule
function finish(mode, scores, tricks) {
  const x = new ManfiGame(mode);
  x.dealer = 0; x.bids = [0, 0, 0, 0]; x.scores = scores; x.tricksWon = tricks; x.endRound();
  return x;
}
let x = finish('teams', [40, 45], [7, 3, 5, 0]);           // A 52, B 48
assert.strictEqual(x.phase, 'gameOver'); assert.strictEqual(x.winnerTeam, 0);
x = finish('teams', [40, 49], [7, 1, 5, 0]);               // A 52, B 50 -> both in 50s
assert.strictEqual(x.phase, 'roundEnd'); assert.strictEqual(x.target, 102);
x = finish('teams', [95, 99], [4, 1, 3, 5]);               // A 102, B 105 at 102 -> both close -> 152
assert.strictEqual(x.target, 152);
x = finish('individual', [48, 30, 49, 10], [4, 0, 1, 8]);  // P0 52, P2 50 -> continue
assert.strictEqual(x.phase, 'roundEnd'); assert.strictEqual(x.target, 102);
x = finish('individual', [48, 30, 40, 10], [5, 0, 1, 7]);  // P0 53, others below 50 -> P0 wins
assert.strictEqual(x.phase, 'gameOver'); assert.strictEqual(x.winnerTeam, 0);
assert.strictEqual(new ManfiGame('individual').scores.length, 4);

// Missed call -> minus what you said; blind 7 -> +14 / -7
function round(mode, { bids, blind, tricks, scores, dealer = 0 }) {
  const y = new ManfiGame(mode);
  y.dealer = dealer; y.bids = bids; y.blind = blind || new Array(y.numSides).fill(false);
  y.scores = scores || new Array(y.numSides).fill(0); y.tricksWon = tricks; y.endRound();
  return y;
}
let y = round('teams', { bids: [4, 2, 3, 2], tricks: [3, 3, 2, 5] });      // A said 7 got 5, B said 4 got 8
assert.deepStrictEqual(y.roundResult.delta, [-7, 8]);
y = round('teams', { bids: [null, 3, null, 1], blind: [true, false], tricks: [4, 2, 4, 3] }); // A blind 7, got 8
assert.deepStrictEqual(y.roundResult.delta, [14, 5]);
y = round('teams', { bids: [null, 3, null, 4], blind: [true, false], tricks: [3, 4, 3, 3] }); // A blind 7, got 6
assert.deepStrictEqual(y.roundResult.delta, [-7, 7]);
y = round('individual', { bids: [3, 0, 5, 2], tricks: [4, 1, 4, 4] });     // P2 said 5 got 4
assert.deepStrictEqual(y.roundResult.delta, [4, 1, -5, 4]);
// Dealer: side with fewest points deals. Team B lowest, dealer was seat 0 -> seat 1 deals.
y = round('teams', { bids: [0, 0, 0, 0], tricks: [7, 1, 3, 2], scores: [0, 0], dealer: 0 });
assert.strictEqual(y.dealer, 1);
// Same team lowest again -> partner deals (seat 1 -> seat 3)
y = round('teams', { bids: [0, 0, 0, 0], tricks: [7, 1, 3, 2], scores: [0, 0], dealer: 1 });
assert.strictEqual(y.dealer, 3);
// Individual: lowest player deals
y = round('individual', { bids: [0, 0, 0, 0], tricks: [5, 3, 0, 5], scores: [0, 0, 0, 0], dealer: 0 });
assert.strictEqual(y.dealer, 2);

// Zoor bighi + blind flow
const z = new ManfiGame('teams');
z.drawDeck = ['KH', '5S', ...z.drawDeck.filter((c) => c !== 'KH' && c !== '5S')];
assert.strictEqual(z.draw(1, 1), null);           // Team B opens 5S
const res = z.draw(2, 0);                          // Team A opens KH -> highest, seat 2 deals
assert.strictEqual(res.dealer, 2);
assert.strictEqual(z.phase, 'blind'); assert.strictEqual(z.turn, 3);
assert.strictEqual(z.hands[0].length, 0, 'no cards before blind choice');
z.blindChoice(3, true);                            // Team B says blind 7 -> seat 1 is skipped
assert.strictEqual(z.turn, 0);
z.blindChoice(0, false);
assert.strictEqual(z.turn, 2);
z.blindChoice(2, false);
assert.strictEqual(z.phase, 'bidding'); assert.strictEqual(z.hands[0].length, 13);
assert.strictEqual(z.turn, 0, 'only Team A says hands');
z.bid(0, 3); z.bid(2, 4);
assert.strictEqual(z.phase, 'playing'); assert.deepStrictEqual(z.sideCalls(), [7, 7]);
console.log('✔ rule checks passed (50s rule, minus for missing, blind 7, dealer rule, zoor bighi)');

// ---- Full game with 4 bots ----
server.listen(0, async () => {
  const url = `http://localhost:${server.address().port}`;
  const bots = [0, 1, 2, 3].map(() => Client(url, { forceNew: true }));
  const last = new Array(4).fill(null);
  let chatCount = 0, done = false, blindCount = 0;

  const timeout = setTimeout(() => { console.error('✘ timed out'); process.exit(1); }, 60000);

  bots.forEach((b, i) => {
    b.on('errorMsg', (m) => {
      if (/open a card|already opened|already open/.test(m)) return; // harmless double click
      console.error(`bot ${i} error:`, m); process.exit(1);
    });
    b.on('chat', (m) => { if (!m.system) chatCount++; });
    b.on('state', (s) => {
      last[i] = s;
      const gm = s.game;
      if (!gm || done) return;
      if (gm.phase === 'gameOver') {
        if (i === 0) {
          done = true;
          clearTimeout(timeout);
          assert.strictEqual(gm.mode, MODE);
          assert.strictEqual(gm.scores.length, MODE === 'teams' ? 2 : 4);
          assert.strictEqual(Math.max(...gm.scores) >= 52, true);
          assert.strictEqual(gm.history.reduce((a, h) => a + h.teamTricks.reduce((p, q) => p + q, 0), 0), gm.roundNumber * 13, '13 hands per round');
          console.log(`✔ ${MODE} game finished after ${gm.roundNumber} rounds. Scores ${gm.scores.join(' / ')}, target ${gm.targetScore}, winner side ${gm.winnerTeam}`);
          assert(chatCount >= 4, 'chat messages delivered to all players');
          console.log('✔ chat delivered to all 4 players');
          assert(gm.history.some((h) => h.delta.some((d) => d < 0)), 'some negative rounds happened');
          console.log(`✔ negative scores and ${gm.history.filter((h) => h.blind.some(Boolean)).length} blind-7 rounds seen`);
          bots.forEach((x) => x.close());
          server.close();
          process.exit(0);
        }
        return;
      }
      if (gm.phase === 'roundEnd' && i === 0) b.emit('nextRound');
      if (gm.phase === 'draw') {
        const side = MODE === 'teams' ? s.mySeat % 2 : s.mySeat;
        const opener = MODE === 'teams' ? s.mySeat < 2 : true; // one person per team opens
        if (opener && !gm.draws[side]) b.emit('draw', s.mySeat);
      }
      if (gm.phase === 'blind' && gm.turn === s.mySeat) { blindCount++; b.emit('blind', Math.random() < 0.15); }
      if (gm.turn !== s.mySeat) return;
      if (gm.phase === 'bidding') b.emit('bid', Math.floor(Math.random() * 5)); // 0 = nothing
      if (gm.phase === 'playing' && gm.trickWinnerSeat === null) {
        assert(gm.legal.length > 0);
        b.emit('playCard', gm.legal[Math.floor(Math.random() * gm.legal.length)]);
      }
    });
  });

  bots[0].emit('createRoom', { name: 'Rahman' });
  bots[0].once('joined', ({ code }) => {
    ['Ali', 'Sara', 'Omid'].forEach((name, k) => bots[k + 1].emit('joinRoom', { name, code }));
    setTimeout(() => {
      bots[1].emit('chat', 'salam! ready?');
      bots[0].emit('setMode', MODE);
      setTimeout(() => bots[0].emit('startGame'), 100);
    }, 300);
  });
});
