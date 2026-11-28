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
      pending: game.pending?.owner === viewer ? game.pending : null,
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
function finishIfNeeded(game) {
  if (game.players.some(player => player.cards.length === 0)) {
    game.finished = true;
    game.message = 'A player ran out of cards. The round is complete.';
  }
}
function nextTurn(game) {
  game.pending = null;
  game.turn = (game.turn + 1) % game.players.length;
  if (game.finalTurns > 0) {
    game.finalTurns -= 1;
    if (game.finalTurns === 0) {
      game.finished = true;
      game.message = 'Final turns are complete. Scores are revealed.';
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
  const room = cleanRoomName(body.room);
  const session = String(body.session || '');
  const name = String(body.name || '').trim().slice(0, 18);
  if (!room || !session || !name) return error('Room name, player name, and session are required.');
  let game = rooms.get(room);

  if (body.type === 'create') {
    if (game) return error('This room name is already in use.', 409);
    const seats = Math.max(3, Math.min(5, Number(body.seats) || 3));
    const deck = makeDeck();
    game = { room, seats, deck, discard: [deck.pop()], players: [{ id: session, name, cards: deal(deck), lastSeen: Date.now() }], turn: 0, pending: null, finalTurns: 0, ready: [], previewUntil: Number.POSITIVE_INFINITY, finished: false, message: `${name} created the room.` };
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
    const target = playerById(game, String(body.target));
    const index = Number(body.index);
    const top = game.discard.at(-1);
    if (!target?.cards[index] || !top) return error('Choose a card to match against the discard pile.');
    if (target.cards[index].rank !== top.rank) {
      drawPenalty(game, player, 2);
      game.message = `${player.name} called a wrong discard match and drew two penalty cards.`;
    } else if (target.id === session) {
      game.discard.push(target.cards[index]);
      target.cards.splice(index, 1);
      game.message = `${player.name} correctly discarded a matching card.`;
      finishIfNeeded(game);
    } else {
      game.discard.push(target.cards[index]);
      target.cards.splice(index, 1);
      drawPenalty(game, target, 2);
      game.message = `${player.name} correctly discarded ${target.name}'s matching card. ${target.name} drew two penalty cards.`;
    }
    return [200, view(game, session)];
  }
  if (!game.players.length || !game.players[game.turn] || game.players[game.turn].id !== session) return error('It is not your turn.', 409);
  let reveal;
  if (action === 'draw' && !game.pending) {
    if (body.source === 'discard') {
      if (!game.discard.length) return error('There is no discard card.');
      game.pending = { owner: session, card: game.discard.pop(), source: 'discard' };
    } else {
      replenishDeck(game);
      if (!game.deck.length) { game.finished = true; game.message = 'The deck ran out. Scores are revealed.'; return [200, view(game, session)]; }
      game.pending = { owner: session, card: game.deck.pop(), source: 'deck' };
    }
    game.message = `${player.name} drew a card.`;
  } else if (action === 'discard' && game.pending?.owner === session) {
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
    if (!first?.cards[firstIndex] || !second?.cards[secondIndex] || (first.id === second.id && firstIndex === secondIndex)) return error('Choose two different table cards.');
    [first.cards[firstIndex], second.cards[secondIndex]] = [second.cards[secondIndex], first.cards[firstIndex]];
    game.discard.push(game.pending.card); nextTurn(game);
  } else if (action === 'match' && game.pending?.owner === session) {
    const targets = Array.isArray(body.targets) ? body.targets : [];
    const replacements = Array.isArray(body.replacements) ? body.replacements.map(Number) : [];
    if (!targets.length) return error('Select at least one matching card.');
    const hits = targets.map(target => ({ player: playerById(game, String(target.player)), index: Number(target.index) }));
    const uniqueTargets = new Set(hits.map(hit => `${hit.player?.id}:${hit.index}`));
    if (uniqueTargets.size !== hits.length || hits.some(hit => !hit.player?.cards[hit.index] || hit.player.cards[hit.index].rank !== game.pending.card.rank)) {
      const penalty = game.deck.pop(); if (penalty) player.cards.push(penalty); game.discard.push(game.pending.card); nextTurn(game);
      return [200, view(game, session)];
    }
    const ownHits = hits.filter(hit => hit.player.id === session).sort((a, b) => b.index - a.index);
    const foreignHits = hits.filter(hit => hit.player.id !== session);
    const ownTargetIndexes = new Set(ownHits.map(hit => hit.index));
    const uniqueReplacements = new Set(replacements);
    if (replacements.length !== foreignHits.length || uniqueReplacements.size !== replacements.length || replacements.some(index => !player.cards[index] || ownTargetIndexes.has(index))) return error('Choose one different card from your hand to replace each opponent card.');
    foreignHits.forEach((hit, position) => { hit.player.cards[hit.index] = player.cards[replacements[position]]; });
    [...new Set([...ownTargetIndexes, ...replacements])].sort((a, b) => b - a).forEach(index => player.cards.splice(index, 1));
    game.discard.push(game.pending.card); finishIfNeeded(game); if (!game.finished) nextTurn(game);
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
