const { RANK_ORDER, trickWinner } = require('./game');

const suit = card => card.slice(-1);
const rank = card => RANK_ORDER.length - RANK_ORDER.indexOf(card.slice(0, -1));
const value = card => rank(card) + (suit(card) === 'S' ? 20 : 0);

function chooseBotBid({ hand }) {
  const trump = hand.filter(card => suit(card) === 'S');
  const aces = hand.filter(card => suit(card) !== 'S' && rank(card) === 13); // top card of a side suit
  return Math.floor(aces.length * 0.8 + trump.length * 0.4 +
    trump.filter(card => rank(card) >= 11).length * 0.55);
}

function chooseBotCard({ hand, legal, trick, mode }, seat, played) {
  const lowFirst = [...legal].sort((a, b) => value(a) - value(b));
  const unbeatableInSuit = card => RANK_ORDER.every(r => {
    const higher = r + suit(card);
    return rank(higher) <= rank(card) || played.has(higher) || hand.includes(higher);
  });
  if (!trick.length) {
    return lowFirst.find(card => suit(card) !== 'S' && unbeatableInSuit(card)) ||
      lowFirst.find(unbeatableInSuit) || lowFirst[0];
  }
  const winner = trickWinner(trick);
  if (mode === 'teams' && (winner + 2) % 4 === seat) {
    return lowFirst[0];
  }
  const winners = lowFirst.filter(card => trickWinner([...trick, { seat, card }]) === seat);
  if (trick.length === 3) return winners[0] || lowFirst[0];
  return winners.find(unbeatableInSuit) || winners.at(-1) || lowFirst[0];
}

module.exports = { chooseBotBid, chooseBotCard };
