# ♠ Manfi Online

A 4-player online version of the card game **Manfi**, with **live voice chat** and **text chat** while you play.

Built with Node.js, Express, Socket.io (real-time game and chat) and WebRTC (peer-to-peer voice).

## Game rules

Most rules are like Hokm, but in Manfi **spades are always the strongest suit**.

- 4 players. Choose the mode in the lobby before starting:
  - **Teams (2 vs 2):** partners sit opposite. **Team A** = seats 1 and 3, **Team B** = seats 2 and 4.
  - **Individual:** everyone plays alone.
- **Zoor bighi (start of the game):** all 52 cards are face down. One person from each team (or each player) opens one card. The highest card deals first. Same rank = open again.
- **Blind 7:** before the cards are dealt, each player in turn can say **7** without seeing their cards (for their team). Get 7 or more hands = **+14**, miss = **−7**.
- Each player gets 13 cards. Cards are shuffled every round.
- **Saying your hands:** after the deal, each player looks at their cards and types how many hands they think they can get (0 or "Nothing" is allowed). Partners' numbers are added for the team.
- **Playing:** you must follow the suit that was led if you can.
- **Spades are the hand taker** (trump): any spade beats any heart, diamond or club.
  Hearts, diamonds and clubs are equal.
- If you cannot follow the suit, any spade takes the hand, even a 2 of spades against an Ace of hearts.
- **Ace is the highest card**, then K (pacha), Q, J, 10 ... 2 (lowest).
- **Scoring:** get at least what you said → **+ the hands you took**. Miss it → **minus the number you said** (manfi).
- **Dealer:** the team or player with the fewest points overall deals the next round. If the same team deals again, the partner deals.
- First side (team or player) to **52** wins.
- **The 50s rule:** if a side reaches 52 but another side is also in the 50s (50 or more), the game continues to **102** (then 152, and so on).

To change the house rules, edit the top of `game.js` (`RANK_ORDER`, `TARGET_SCORE`, `TARGET_STEP`, `CLOSE_MARGIN`, `BLIND_WIN`, `BLIND_LOSS`).

## Run it on your computer

```bash
npm install
npm start
```

Open http://localhost:3000, type your name, click **Create new room**, then click **Copy invite** and send the link to 3 friends.

To test alone, open 4 browser windows (use different names).

## Run the tests

```bash
npm test
```

Checks the trick rules, scoring, blind 7, the dealer rule, zoor bighi and the 50s rule, then lets 4 bots play a full game in each mode through the real server.

## Play with friends over the internet

Voice chat needs **HTTPS** (browsers only allow the microphone on https or localhost). Easy free options:

- **Render.com (easiest):** this repo has a `render.yaml`. In Render click **New → Blueprint**, pick this repo, then **Apply**. You get an https link like `https://manfi-online.onrender.com`. (Free plan sleeps after ~15 min idle; the first visit then takes ~30-50 s.)
- **Railway.app:** create a service from this repo, build `npm install`, start `npm start`.
- **Quick test from your laptop:** `npx localtunnel --port 3000` or ngrok gives you a temporary https link.

### Voice note
Voice is peer-to-peer (audio goes straight between browsers) using a free Google STUN server. On most home and mobile networks this works. On strict networks (some university or office Wi-Fi) you may need a **TURN server** (for example a free Metered.ca or Twilio TURN account). Add it to `ICE` at the voice section in `public/client.js`.

## Features

- Private rooms with 5-letter codes and invite links
- Pick your seat (and team) in the lobby before starting
- Only legal cards are clickable (must follow suit)
- Winning card is highlighted before the trick is collected
- Rejoin after a disconnect: open the same link with the same name
- After a game ends, a new player can take the seat of someone who left (a game only starts with 4 connected players)
- Voice chat with mute, and text chat with game events
- Works on phones (layout switches to a single column)

## Project structure

```
server.js         rooms, game actions, chat, voice signaling (Socket.io)
game.js           Manfi rules engine (no networking, easy to test)
public/index.html page layout
public/style.css  table and card styling
public/client.js  UI rendering, chat, WebRTC voice
test.js           rule tests + 4-bot full game
```

## Ideas for next steps

- Accounts and a win/loss leaderboard (database)
- Computer players to fill empty seats
- Dari/Persian language toggle
- Speaking indicator next to each player in voice
- Server-side rate limiting and input validation tests (good security practice)
