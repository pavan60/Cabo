const http = require('node:http');
const { randomUUID } = require('node:crypto');

const rooms = new Map();
const SUITS = ['S', 'H', 'D', 'C'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const card = (rank, suit) => ({ id: randomUUID(), rank, suit });
const makeDeck = () => [
  ...SUITS.flatMap(suit => RANKS.map(rank => card(rank, suit))),
  card('JOKER', 'RED'),
  card('JOKER', 'BLACK')
].sort(() => Math.random() - 0.5);
const deal = deck => [deck.pop(), deck.pop(), deck.pop(), deck.pop()];
const cleanRoomName = value => String(value || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 28);
const score = item => item.rank === 'JOKER' ? -1 : item.rank === 'A' ? 1 : item.rank === 'K' ? (item.suit === 'D' ? 0 : 13) : item.rank === 'J' ? 11 : item.rank === 'Q' ? 12 : Number(item.rank);
const playerById = (game, id) => game.players.find(player => player.id === id);

function replenishDeck(game) {
  if (game.deck.length || game.discard.length < 2) return;
  const top = game.discard.pop();
  game.deck = game.discard.sort(() => Math.random() - 0.5);
  game.discard = [top];
}
function drawPenalty(game, player, count) {
  for (let index = 0; index < count; index += 1) {
    replenishDeck(game);
    const penalty = game.deck.pop();
    if (penalty) player.cards.push(penalty);
  }
}
function expireRooms() {
  const now = Date.now();
  for (const [id, game] of rooms) {
    if (game.players.every(player => now - player.lastSeen > 90000)) rooms.delete(id);
  }
}
function expirePendingTurns() {
  const now = Date.now();
  for (const game of rooms.values()) {
    if (!game.pending?.expiresAt || game.pending.expiresAt > now || game.finished) continue;
    const player = playerById(game, game.pending.owner);
    game.discard.push(game.pending.card);
    game.message = `${player.name}'s 15 seconds ended. Their drawn card was discarded.`;
    nextTurn(game);
  }
}
function expireSwapMarkers() {
  const now = Date.now();
  for (const game of rooms.values()) {
    if (game.lastSwap?.expiresAt <= now) {
      game.lastSwap = null;
      game.swapCardIds = [];
    }
  }
}
function view(game, viewer, reveal) {
  const fullTable = game.players.length === game.seats;
  const everyoneReady = fullTable && game.ready.length === game.seats;
  const preview = !everyoneReady || Date.now() < game.previewUntil;
  const started = everyoneReady && !preview;
  const finished = game.finished;
  return {
    game: {
      room: game.room, seats: game.seats, started, preview, ready: game.ready.includes(viewer), readyCount: game.ready.length, finished, message: game.message,
      deckCount: game.deck.length, discard: game.discard.at(-1), turn: game.players[game.turn]?.id,
      pending: game.pending?.owner === viewer ? game.pending : null, swappedCardIds: game.swapCardIds || [], lastSwap: game.lastSwap || null, chat: finished ? [] : game.chat,
      players: game.players.map(player => ({
        id: player.id, name: player.name, cardCount: player.cards.length,
        cards: finished
          ? player.cards
          : player.cards.map((item, index) => (player.id === viewer && preview && index >= 2 ? item : { id: item.id })),
        score: finished ? player.cards.reduce((total, item) => total + score(item), 0) : null
      }))
    },
    reveal: reveal ? { rank: reveal.rank, suit: reveal.suit } : null
  };
}
function completeGame(game, message) {
  game.finished = true;
  game.chat = [];
  game.message = message;
}
function finishIfNeeded(game) {
  if (game.players.some(player => player.cards.length === 0)) {
    completeGame(game, 'A player ran out of cards. The round is complete.');
  }
}
function nextTurn(game) {
  game.pending = null;
  game.turn = (game.turn + 1) % game.players.length;
  if (game.finalTurns > 0) {
    game.finalTurns -= 1;
    if (game.finalTurns === 0) {
      completeGame(game, 'Final turns are complete. Scores are revealed.');
    }
  }
}
function respond(res, status, data) {
  res.writeHead(status, {
    'content-type': 'application/json', 'cache-control': 'no-store',
    'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type'
  });
  res.end(JSON.stringify(data));
}
function error(message, status = 400) { return [status, { error: message }]; }
function request(body) {
  expireRooms();
  expirePendingTurns();
  expireSwapMarkers();
  const room = cleanRoomName(body.room);
  const session = String(body.session || '');
  const name = String(body.name || '').trim().slice(0, 18);
  if (!room || !session || !name) return error('Room name, player name, and session are required.');
  let game = rooms.get(room);

  if (body.type === 'create') {
    if (game) return error('This room name is already in use.', 409);
    const seats = Math.max(3, Math.min(5, Number(body.seats) || 3));
    const deck = makeDeck();
    game = { room, seats, deck, discard: [deck.pop()], players: [{ id: session, name, cards: deal(deck), lastSeen: Date.now() }], turn: 0, pending: null, finalTurns: 0, ready: [], previewUntil: Number.POSITIVE_INFINITY, swapCardIds: [], lastSwap: null, chat: [], finished: false, message: `${name} created the room.` };
    rooms.set(room, game);
    return [200, view(game, session)];
  }
  if (!game) return error('Room not found. It may have expired.', 404);
  let player = playerById(game, session);
  if (body.type === 'join') {
    if (!player) {
      if (game.players.length >= game.seats) return error('This room is already full.', 409);
      if (game.players.some(item => item.name.toLowerCase() === name.toLowerCase())) return error('That player name is already in this room. Choose another one.', 409);
      player = { id: session, name, cards: deal(game.deck), lastSeen: Date.now() };
      game.players.push(player); game.message = `${name} joined the room.`;
      if (game.players.length === game.seats) {
        game.message = 'Memorize your two lower cards. Each player must press Start game when ready.';
      }
    }
    player.lastSeen = Date.now();
    return [200, view(game, session)];
  }
  if (!player) return error('Join the room before playing.', 403);
  player.lastSeen = Date.now();
  if (body.type === 'state') return [200, view(game, session)];
  if (body.type === 'chat') {
    if (game.finished) return error('Chat is cleared after the round ends.', 409);
    if (game.ready.length !== game.seats || Date.now() < game.previewUntil) return error('Chat opens when the round begins.', 409);
    const text = String(body.message || '').trim().slice(0, 240);
    if (!text) return error('Write a message before sending it.');
    game.chat.push({ id: randomUUID(), name: player.name, text });
    if (game.chat.length > 50) game.chat.shift();
    return [200, view(game, session)];
  }
  if (game.finished) return error('This round is already complete.', 409);
  if (game.players.length !== game.seats) return error('Waiting for all players to join.', 409);
  if (body.action === 'start-game') {
    if (!game.ready.includes(session)) game.ready.push(session);
    if (game.ready.length === game.seats) {
      game.previewUntil = Date.now() + 7000;
      game.message = 'Everyone is ready. Memorize your two lower cards for the final 7 seconds.';
    } else {
      game.message = `${player.name} is ready. Waiting for ${game.seats - game.ready.length} player(s) to start.`;
    }
    return [200, view(game, session)];
  }
  if (Date.now() < game.previewUntil) return error('Wait for the opening memory period to finish.', 409);

  const action = body.action;
  if (action === 'discard-match') {
    if (game.pending) return error('Finish the current turn before matching the discard card.', 409);
    const top = game.discard.at(-1);
    const selections = Array.isArray(body.selections) ? body.selections : [{ target: body.target, cardId: body.cardId }];
    if (!selections.length || !top) return error('Choose one or more cards to match against the discard pile.');
    const chosen = selections.map(selection => {
      const target = playerById(game, String(selection.target));
      const index = target?.cards.findIndex(card => card.id === selection.cardId);
      return { target, index, card: index >= 0 ? target.cards[index] : null };
    });
    if (chosen.some(item => !item.target || !item.card)) return error('One of the selected cards is no longer available. Select the cards again.', 409);
    if (new Set(chosen.map(item => item.card.id)).size !== chosen.length) return error('Choose each card only once.');
    if (chosen.some(item => item.card.rank !== top.rank)) {
      drawPenalty(game, player, 2);
      game.message = `${player.name} called a wrong discard match and drew two penalty cards. No selected cards were discarded.`;
    } else {
      const affectedOpponents = new Set();
      for (const item of chosen) {
        game.discard.push(item.card);
        item.target.cards.splice(item.target.cards.findIndex(card => card.id === item.card.id), 1);
        if (item.target.id !== session) affectedOpponents.add(item.target);
      }
      for (const opponent of affectedOpponents) drawPenalty(game, opponent, 2);
      const ownCount = chosen.filter(item => item.target.id === session).length;
      const opponentNames = [...affectedOpponents].map(opponent => opponent.name);
      game.message = `${player.name} discarded ${chosen.length} matching card${chosen.length === 1 ? '' : 's'}${ownCount && opponentNames.length ? ' and matched opponent cards' : ''}.${opponentNames.length ? ` ${opponentNames.join(', ')} drew two penalty cards.` : ''}`;
      finishIfNeeded(game);
    }
    return [200, view(game, session)];
  }
  if (!game.players.length || !game.players[game.turn] || game.players[game.turn].id !== session) return error('It is not your turn.', 409);
  let reveal;
  if (action === 'draw' && !game.pending) {
    if (body.source === 'discard') {
      if (!game.discard.length) return error('There is no discard card.');
      game.pending = { owner: session, card: game.discard.pop(), source: 'discard', expiresAt: Date.now() + 15000 };
    } else {
      replenishDeck(game);
      if (!game.deck.length) { completeGame(game, 'The deck ran out. Scores are revealed.'); return [200, view(game, session)]; }
      game.pending = { owner: session, card: game.deck.pop(), source: 'deck', expiresAt: Date.now() + 15000 };
    }
    game.message = `${player.name} drew a card.`;
  } else if ((action === 'discard' || action === 'next-turn') && game.pending?.owner === session) {
    game.discard.push(game.pending.card); nextTurn(game);
  } else if (action === 'replace' && game.pending?.owner === session) {
    const index = Number(body.index);
    if (!player.cards[index]) return error('Choose one of your cards.');
    game.discard.push(player.cards[index]); player.cards[index] = game.pending.card; nextTurn(game);
  } else if (action === 'power-peek' && game.pending?.owner === session && game.pending.source === 'deck' && ['7', '8', '9', '10'].includes(game.pending.card.rank)) {
    const target = playerById(game, String(body.target));
    const index = Number(body.index); const selfPeek = ['7', '8'].includes(game.pending.card.rank);
    if (!target?.cards[index] || (selfPeek && target.id !== session) || (!selfPeek && target.id === session)) return error('Choose an allowed card for that power.');
    reveal = target.cards[index]; game.discard.push(game.pending.card); nextTurn(game);
  } else if (action === 'power-swap' && game.pending?.owner === session && game.pending.source === 'deck' && ['J', 'Q'].includes(game.pending.card.rank)) {
    const first = playerById(game, String(body.firstPlayer)); const second = playerById(game, String(body.secondPlayer));
    const firstIndex = Number(body.firstIndex); const secondIndex = Number(body.secondIndex);
    if (!first?.cards[firstIndex] || !second?.cards[secondIndex] || [first.id, second.id].filter(id => id === session).length !== 1) return error('Choose one of your cards and one opponent card.');
    const firstCard = first.cards[firstIndex]; const secondCard = second.cards[secondIndex];
    [first.cards[firstIndex], second.cards[secondIndex]] = [secondCard, firstCard];
    game.swapCardIds = [firstCard.id, secondCard.id];
    game.lastSwap = { id: randomUUID(), expiresAt: Date.now() + 10000, moves: [
      { cardId: firstCard.id, from: { player: first.id, index: firstIndex }, to: { player: second.id, index: secondIndex } },
      { cardId: secondCard.id, from: { player: second.id, index: secondIndex }, to: { player: first.id, index: firstIndex } }
    ] };
    game.message = `${player.name} swapped one card with ${first.id === session ? second.name : first.name}.`;
    game.discard.push(game.pending.card); nextTurn(game);
  } else if (action === 'match' && game.pending?.owner === session) {
    const target = playerById(game, String(body.target));
    const index = Number(body.index);
    if (!target?.cards[index] || target.id === session) return error('Choose one opponent card to match.');
    game.discard.push(game.pending.card);
    if (target.cards[index].rank === game.pending.card.rank) {
      target.cards.splice(index, 1);
      drawPenalty(game, target, 2);
      game.message = `${player.name} correctly matched ${target.name}'s card. ${target.name} drew two penalty cards.`;
    } else {
      drawPenalty(game, player, 2);
      game.message = `${player.name} called a wrong opponent match and drew two penalty cards.`;
    }
    nextTurn(game);
  } else if (action === 'cabo' && !game.pending) {
    game.finalTurns = game.players.length - 1; game.message = `${player.name} called Cabo. Everyone else gets one final turn.`; nextTurn(game);
  } else return error('That move is not available now.');
  return [200, view(game, session, reveal)];
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') return respond(res, 204, {});
  if (req.method === 'GET' && req.url === '/health') return respond(res, 200, { ok: true, rooms: rooms.size });
  if (req.method !== 'POST' || req.url !== '/api/room') return respond(res, 404, { error: 'Not found.' });
  let raw = ''; req.on('data', chunk => raw += chunk); req.on('end', () => {
    try { const [status, data] = request(JSON.parse(raw || '{}')); respond(res, status, data); }
    catch { respond(res, 400, { error: 'Invalid request.' }); }
  });
});
server.listen(process.env.PORT || 3000, () => console.log('Cabo multiplayer server is running.'));
