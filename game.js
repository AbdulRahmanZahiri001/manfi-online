// Manfi game rules engine (no networking here, so it is easy to test).
//
// Rules used:
// - 4 players. Two modes:
//     'teams'      : 2 teams, seats 0 & 2 (Team A) vs seats 1 & 3 (Team B). Partners sit opposite.
//     'individual' : every player plays alone (4 sides).
// - 52 cards, 13 cards each.
// - Before playing, each player looks at their cards and says how many hands (tricks)
//   they think they can get (0 = "nothing"). Team call = both partners added together.
// - You must follow the suit that was led if you can.
// - Spades are the "hand taker" (trump): any spade beats any card of another suit.
// - Hearts, diamonds and clubs are equal to each other.
// - Ace is the best card, then King (pacha), Queen, Jack, 10 ... 2 (lowest).
// - Zoor bighi (start of game): one person from each side opens a face-down card.
//   Highest card (same order as play) deals first. Same rank = open again.
// - Blind 7: before the cards are dealt, a side can say 7 without seeing its cards.
//   Get 7 or more -> +14. Miss -> -7.
// - Scoring: say your hands and make it -> + the hands you took.
//            miss it -> minus the number you said (manfi).
// - Dealer: the side with the fewest points overall deals the next round.
// - Cards are shuffled every round.
// - First side to reach 52 wins. BUT if another side is also in the 50s (50 or more)
//   at that moment, the game continues to 102 (then 152, and so on).
//
// Change RANK_ORDER or TARGET_SCORE below if your house rules are different.

const SUITS = ['S', 'H', 'D', 'C'];
// Highest first.
const RANK_ORDER = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'];
const TRUMP = 'S';
const TARGET_SCORE = 52;   // first target
const TARGET_STEP = 50;    // 52 -> 102 -> 152 ...
const CLOSE_MARGIN = 2;    // "in the 50s" = within 2 of the target (50 for 52, 100 for 102)
const BLIND_CALL = 7;      // "say 7" before the cards are dealt
const BLIND_WIN = 14;      // get 7 or more after a blind 7 -> +14
const BLIND_LOSS = -7;     // miss a blind 7

const rankValue = (r) => RANK_ORDER.length - RANK_ORDER.indexOf(r); // bigger = stronger
const suitOf = (card) => card.slice(-1);
const rankOf = (card) => card.slice(0, -1);

function newDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANK_ORDER) deck.push(r + s);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function sortHand(hand) {
  const suitOrder = { S: 0, H: 1, C: 2, D: 3 };
  return hand.sort((a, b) =>
    suitOrder[suitOf(a)] - suitOrder[suitOf(b)] || rankValue(rankOf(b)) - rankValue(rankOf(a)));
}

// Returns the seat that wins a finished trick. trick = [{seat, card}, ...] in play order.
function trickWinner(trick) {
  let best = trick[0];
  for (const p of trick.slice(1)) {
    const s = suitOf(p.card), bs = suitOf(best.card);
    if (s === bs) {
      if (rankValue(rankOf(p.card)) > rankValue(rankOf(best.card))) best = p;
    } else if (s === TRUMP) {
      best = p; // first spade on a non-spade lead
    }
    // other suits that are not trump and not the led suit can never win
  }
  return best.seat;
}

class ManfiGame {
  constructor(mode = 'teams') {
    this.mode = mode === 'individual' ? 'individual' : 'teams';
    this.numSides = this.mode === 'teams' ? 2 : 4;
    this.target = TARGET_SCORE;
    this.scores = new Array(this.numSides).fill(0);
    this.dealer = null;
    this.roundNumber = 0;
    this.history = []; // per-round summaries
    this.hands = [[], [], [], []];
    this.bids = [null, null, null, null];
    this.blind = new Array(this.numSides).fill(false);
    this.tricksWon = [0, 0, 0, 0];
    this.capturedCards = [[], [], [], []];
    this.trick = [];
    this.lastTrick = null;
    this.trickWinnerSeat = null;
    this.roundResult = null;
    this.winnerTeam = null;
    this.turn = null;
    this.startDraw();
  }

  sideOf(seat) {
    return this.mode === 'teams' ? seat % 2 : seat;
  }

  seatsOfSide(side) {
    return [0, 1, 2, 3].filter((s) => this.sideOf(s) === side);
  }

  // ---------- Zoor bighi: each side opens one face-down card, highest card deals first ----------
  startDraw() {
    this.phase = 'draw';
    this.drawDeck = newDeck();
    this.draws = new Array(this.numSides).fill(null); // { seat, card, index }
    this.drawResult = null;
  }

  // index = which face-down card (0..51) the player opened
  draw(seat, index) {
    if (this.phase !== 'draw') throw new Error('Not the time to open a card');
    const side = this.sideOf(seat);
    if (this.draws[side]) throw new Error(this.mode === 'teams' ? 'Your team already opened a card' : 'You already opened a card');
    index = Number(index);
    if (!Number.isInteger(index) || index < 0 || index > 51) throw new Error('Pick a card');
    if (this.draws.some((d) => d && d.index === index)) throw new Error('That card is already open');
    this.draws[side] = { seat, card: this.drawDeck[index], index };

    if (this.draws.every(Boolean)) {
      const best = Math.max(...this.draws.map((d) => rankValue(rankOf(d.card))));
      const top = this.draws.filter((d) => rankValue(rankOf(d.card)) === best);
      if (top.length > 1) {
        // Same rank: open again.
        this.drawResult = { tie: true, draws: this.draws };
        const prev = this.drawResult;
        this.startDraw();
        this.drawResult = prev;
        return { tie: true, draws: prev.draws };
      }
      this.drawResult = { tie: false, draws: this.draws, dealer: top[0].seat };
      this.dealer = top[0].seat;
      this.newRound();
      return { tie: false, dealer: this.dealer, draws: this.drawResult.draws };
    }
    return null;
  }

  // ---------- A new round: first the blind-7 choice, then the deal ----------
  newRound() {
    this.roundNumber++;
    this.hands = [[], [], [], []];
    this.bids = [null, null, null, null];
    this.blind = new Array(this.numSides).fill(false);
    this.tricksWon = [0, 0, 0, 0];
    this.capturedCards = [[], [], [], []];
    this.trick = [];
    this.lastTrick = null;
    this.trickWinnerSeat = null;
    this.roundResult = null;
    this.blindAsked = 0;
    this.phase = 'blind'; // draw | blind | bidding | playing | roundEnd | gameOver
    this.turn = (this.dealer + 1) % 4;
  }

  // Before the deal, each player in turn can say "7" without seeing cards.
  blindChoice(seat, yes) {
    if (this.phase !== 'blind') throw new Error('Not the time for blind 7');
    if (seat !== this.turn) throw new Error('Not your turn');
    if (yes) this.blind[this.sideOf(seat)] = true;
    this.blindAsked++;
    // next player whose side has not already said blind 7
    let next = (seat + 1) % 4;
    while (this.blindAsked < 4 && this.blind[this.sideOf(next)]) { next = (next + 1) % 4; this.blindAsked++; }
    if (this.blindAsked >= 4) this.deal();
    else this.turn = next;
  }

  deal() {
    const deck = newDeck();
    this.hands = [0, 1, 2, 3].map((i) => sortHand(deck.slice(i * 13, i * 13 + 13)));
    this.phase = 'bidding';
    this.turn = this.nextCaller((this.dealer + 1) % 4);
    if (this.turn === null) this.startPlay();
  }

  // First seat from `from` (clockwise) that still has to say their hands.
  nextCaller(from) {
    for (let k = 0; k < 4; k++) {
      const s = (from + k) % 4;
      if (this.bids[s] === null && !this.blind[this.sideOf(s)]) return s;
    }
    return null;
  }

  startPlay() {
    this.phase = 'playing';
    this.turn = (this.dealer + 1) % 4;
  }

  bid(seat, amount) {
    if (this.phase !== 'bidding') throw new Error('Not the time to say your hands');
    if (seat !== this.turn) throw new Error('Not your turn');
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 0 || n > 13) throw new Error('Type a number from 0 to 13');
    this.bids[seat] = n;
    this.turn = this.nextCaller((seat + 1) % 4);
    if (this.turn === null) this.startPlay();
  }

  legalCards(seat) {
    const hand = this.hands[seat];
    if (this.trick.length === 0) return [...hand];
    const lead = suitOf(this.trick[0].card);
    const follow = hand.filter((c) => suitOf(c) === lead);
    return follow.length ? follow : [...hand];
  }

  // Returns { trickComplete: boolean }
  play(seat, card) {
    if (this.phase !== 'playing') throw new Error('Not playing time');
    if (this.trickWinnerSeat !== null) throw new Error('Wait for the hand to be collected');
    if (seat !== this.turn) throw new Error('Not your turn');
    if (!this.hands[seat].includes(card)) throw new Error('You do not have that card');
    if (!this.legalCards(seat).includes(card)) throw new Error('You must follow the suit that was led');

    this.hands[seat] = this.hands[seat].filter((c) => c !== card);
    this.trick.push({ seat, card });

    if (this.trick.length === 4) {
      this.trickWinnerSeat = trickWinner(this.trick);
      this.turn = null;
      return { trickComplete: true };
    }
    this.turn = (seat + 1) % 4;
    return { trickComplete: false };
  }

  // Called after the finished trick has been shown for a moment.
  collectTrick() {
    if (this.trickWinnerSeat === null) return;
    const w = this.trickWinnerSeat;
    this.tricksWon[w]++;
    this.capturedCards[w].push(...this.trick.map(({ card }) => card));
    this.lastTrick = { cards: this.trick, winner: w };
    this.trick = [];
    this.trickWinnerSeat = null;
    this.turn = w;
    if (this.hands.every((h) => h.length === 0)) this.endRound();
  }

  // What each side called this round (blind 7 counts as 7).
  sideCalls() {
    const calls = new Array(this.numSides).fill(0);
    for (let s = 0; s < 4; s++) if (!this.blind[this.sideOf(s)]) calls[this.sideOf(s)] += this.bids[s] || 0;
    return calls.map((c, side) => (this.blind[side] ? BLIND_CALL : c));
  }

  endRound() {
    const teamBids = this.sideCalls();
    const teamTricks = new Array(this.numSides).fill(0);
    for (let seat = 0; seat < 4; seat++) teamTricks[this.sideOf(seat)] += this.tricksWon[seat];

    const made = teamTricks.map((t, i) => t >= teamBids[i]);
    const delta = teamTricks.map((t, i) => {
      if (this.blind[i]) return made[i] ? BLIND_WIN : BLIND_LOSS;
      return made[i] ? t : -teamBids[i]; // made it: +hands taken. missed: minus what you said
    });
    this.scores = this.scores.map((sc, i) => sc + delta[i]);

    // Win check, with the "both in the 50s -> play to 102" rule.
    let extended = false;
    while (true) {
      const reached = this.scores.some((sc) => sc >= this.target);
      if (!reached) break;
      const close = this.scores.filter((sc) => sc >= this.target - CLOSE_MARGIN).length;
      if (close >= 2) { this.target += TARGET_STEP; extended = true; continue; }
      this.phase = 'gameOver';
      this.winnerTeam = this.scores.indexOf(Math.max(...this.scores));
      break;
    }
    if (this.phase !== 'gameOver') this.phase = 'roundEnd';

    const prevDealer = this.dealer;
    if (this.phase === 'roundEnd') this.dealer = this.chooseNextDealer(delta);
    this.roundResult = {
      teamBids, teamTricks, delta, made, blind: [...this.blind], extended, target: this.target,
      nextDealer: this.phase === 'roundEnd' ? this.dealer : null, dealerChanged: this.dealer !== prevDealer,
    };
    this.history.push({ round: this.roundNumber, ...this.roundResult, scores: [...this.scores] });
  }

  // The side with the fewest points overall deals. Tie: the side that did worse this round.
  // Still tied: the next of them clockwise from the current dealer.
  // In teams, if the same team deals again, the deal passes to the partner.
  chooseNextDealer(delta) {
    const low = Math.min(...this.scores);
    let sides = [...Array(this.numSides).keys()].filter((i) => this.scores[i] === low);
    const worst = Math.min(...sides.map((i) => delta[i]));
    sides = sides.filter((i) => delta[i] === worst);
    const dealerSide = this.sideOf(this.dealer);
    if (sides.includes(dealerSide)) {
      if (this.mode === 'teams') return (this.dealer + 2) % 4; // partner deals
      return this.dealer;
    }
    for (let k = 1; k <= 4; k++) {
      const s = (this.dealer + k) % 4;
      if (sides.includes(this.sideOf(s))) return s;
    }
    return this.dealer;
  }

  // What one player is allowed to see (never other players' hands).
  viewFor(seat) {
    return {
      phase: this.phase,
      roundNumber: this.roundNumber,
      dealer: this.dealer,
      turn: this.turn,
      bids: this.bids,
      blind: this.blind,
      sideCalls: this.sideCalls(),
      tricksWon: this.tricksWon,
      capturedCards: this.capturedCards,
      trick: this.trick,
      trickWinnerSeat: this.trickWinnerSeat,
      lastTrick: this.lastTrick,
      handCounts: this.hands.map((h) => h.length),
      hand: seat === null ? [] : this.hands[seat],
      legal: seat !== null && this.turn === seat && this.phase === 'playing' ? this.legalCards(seat) : [],
      scores: this.scores,
      roundResult: this.roundResult,
      winnerTeam: this.winnerTeam,
      history: this.history,
      targetScore: this.target,
      mode: this.mode,
      // zoor bighi: only the opened cards are visible, never the rest of the deck
      draws: this.phase === 'draw' ? this.draws : null,
      drawResult: this.drawResult,
    };
  }
}

module.exports = { ManfiGame, trickWinner, RANK_ORDER, TARGET_SCORE, BLIND_WIN, BLIND_LOSS };
