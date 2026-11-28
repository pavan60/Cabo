const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣' };
const state = { mode: 'create', game: null, session: localStorage.getItem('cabo-session') || crypto.randomUUID(), poller: null, opponentMatchMode: false, replaceMode: false, discardMatchMode: false, drawnCardId: null, swapFirst: null };
localStorage.setItem('cabo-session', state.session);
const $ = id => document.getElementById(id);
const api = () => $('backend').value.trim().replace(/\/$/, '');
const rank = item => item.rank === 'JOKER' ? 'JOKER' : `${item.rank}${SUITS[item.suit]}`;
const isRed = item => ['H', 'D', 'RED'].includes(item.suit);
const inlineCard = item => `<span class="inline-card ${isRed(item) ? 'red' : ''} ${item.rank === 'JOKER' ? 'joker' : ''}">${rank(item)}</span>`;
const mine = () => state.game?.players.find(player => player.id === state.session);
const sendBody = extra => ({ room: $('room').value.trim(), name: $('name').value.trim(), session: state.session, ...extra });

$('backend').value = 'https://cabo-2k7w.onrender.com';
function setMode(mode) {
  state.mode = mode; $('createTab').classList.toggle('active', mode === 'create'); $('joinTab').classList.toggle('active', mode === 'join');
  $('hostFields').hidden = mode !== 'create'; $('enter').textContent = mode === 'create' ? 'Create room' : 'Join room';
  $('lobbyError').textContent = mode === 'create' ? 'Choose a unique room name, then invite your friends to join it.' : 'Enter the room name and choose the name you want to play with.';
}
$('createTab').onclick = () => setMode('create'); $('joinTab').onclick = () => setMode('join');
$('leave').onclick = () => { clearInterval(state.poller); state.game = null; $('board').hidden = true; $('lobby').hidden = false; };
async function call(body, quiet = false) {
  if (!api()) throw new Error('Enter your deployed backend URL.');
  const response = await fetch(`${api()}/api/room`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The server could not complete that request.');
  state.game = data.game; render();
  if (data.reveal) window.alert(`Private look: ${rank(data.reveal)}. Memorize it before continuing.`);
  return data;
}
$('enter').onclick = async () => {
  const button = $('enter'); const originalText = state.mode === 'create' ? 'Create room' : 'Join room';
  try {
    button.disabled = true; button.textContent = state.mode === 'create' ? 'Creating room...' : 'Joining room...';
    const body = state.mode === 'create' ? sendBody({ type: 'create', seats: $('seats').value }) : sendBody({ type: 'join' });
    await call(body); $('lobbyError').textContent = ''; $('roomLabel').textContent = `Room: ${$('room').value}`; $('lobby').hidden = true; $('board').hidden = false;
    clearInterval(state.poller); state.poller = setInterval(() => call(sendBody({ type: 'state' }), true).catch(() => {}), 2000);
  } catch (error) { $('lobbyError').textContent = error.message; button.disabled = false; button.textContent = originalText; }
};
function move(payload) { call(sendBody({ type: 'move', ...payload })).catch(error => { $('prompt').textContent = error.message; }); }
function addButton(text, handler) { const button = document.createElement('button'); button.textContent = text; button.onclick = handler; $('actions').append(button); }
function pendingType() { return state.game?.pending?.card?.rank; }
function selectable(player) {
  const game = state.game; const pending = game?.pending;
  if (state.discardMatchMode && game?.started && !pending && !game.finished) return true;
  if (!pending || game.turn !== state.session) return false;
  const drawn = pending.card.rank;
  if (state.opponentMatchMode) return player.id !== state.session;
  if (state.replaceMode) return player.id === state.session;
  if (['7', '8'].includes(drawn)) return player.id === state.session;
  if (['9', '10'].includes(drawn)) return player.id !== state.session;
  if (['J', 'Q'].includes(drawn)) return true;
  return player.id === state.session;
}
function clickCard(player, index) {
  const pending = state.game.pending;
  if (state.discardMatchMode) {
    state.discardMatchMode = false;
    return move({ action: 'discard-match', target: player.id, index });
  }
  if (!pending) return;
  const drawn = pending.card.rank;
  if (state.replaceMode) { state.replaceMode = false; return move({ action: 'replace', index }); }
  if (state.opponentMatchMode) { state.opponentMatchMode = false; return move({ action: 'match', target: player.id, index }); }
  if (['7', '8', '9', '10'].includes(drawn)) return move({ action: 'power-peek', target: player.id, index });
  if (['J', 'Q'].includes(drawn)) {
    if (!state.swapFirst) { state.swapFirst = { player: player.id, index }; $('prompt').textContent = 'Choose a second card to swap.'; return; }
    if (state.swapFirst.player === player.id) { $('prompt').textContent = 'Choose one of your cards and one opponent card to swap.'; return; }
    const first = state.swapFirst; state.swapFirst = null;
    return move({ action: 'power-swap', firstPlayer: first.player, firstIndex: first.index, secondPlayer: player.id, secondIndex: index });
  }
  if (player.id === state.session) move({ action: 'replace', index });
}
function cardMarkup(item, player, index) {
  const pick = selectable(player);
  if (!item.rank) return `<button class="card-back ${pick ? 'selectable' : ''}" data-player="${player.id}" data-index="${index}">◆</button>`;
  const red = isRed(item) ? 'red' : '';
  return `<button class="card ${red} ${item.rank === 'JOKER' ? 'joker' : ''} ${pick ? 'selectable' : ''}" data-player="${player.id}" data-index="${index}">${rank(item)}</button>`;
}
function drawnCardMarkup(item, animate) {
  const red = isRed(item) ? 'red' : '';
  return `<div class="drawn-card ${red} ${item.rank === 'JOKER' ? 'joker' : ''} ${animate ? 'deal-in' : ''}" aria-label="Your drawn card: ${rank(item)}">${rank(item)}</div>`;
}
function render() {
  const game = state.game; if (!game) return;
  const myTurn = game.turn === state.session; const player = mine();
  $('turnLabel').textContent = game.finished ? 'Round complete' : (myTurn ? 'Your turn' : `${game.players.find(item => item.id === game.turn)?.name || 'Waiting'}'s turn`);
  $('deckLabel').textContent = `Deck: ${game.deckCount}`; $('message').textContent = game.message;
  $('discardCard').textContent = game.discard ? rank(game.discard) : '-';
  $('discardCard').classList.toggle('red', Boolean(game.discard && isRed(game.discard)));
  $('discardCard').classList.toggle('joker', Boolean(game.discard && game.discard.rank === 'JOKER'));
  const tray = $('drawnCardTray');
  if (game.pending) {
    const animate = state.drawnCardId !== game.pending.card.id;
    tray.hidden = false;
    tray.innerHTML = `<span>Your draw</span>${drawnCardMarkup(game.pending.card, animate)}`;
    state.drawnCardId = game.pending.card.id;
  } else {
    tray.replaceChildren();
    tray.hidden = true;
    state.drawnCardId = null;
  }
  $('players').innerHTML = game.players.map(item => `<article class="player"><h3>${item.name}${item.id === state.session ? ' (you)' : ''}${item.score === null ? ` (${item.cardCount})` : ''}${game.turn === item.id && !game.finished ? '<span class="turn-badge">Turn</span>' : ''}</h3><div class="hand">${item.cards.map((card, index) => cardMarkup(card, item, index)).join('')}</div></article>`).join('');
  const scoreboard = $('scoreboard');
  if (game.finished) {
    const lowScore = Math.min(...game.players.map(item => item.score));
    scoreboard.hidden = false;
    scoreboard.innerHTML = `<h2>Scores</h2><ol>${game.players.slice().sort((a, b) => a.score - b.score).map(item => `<li class="${item.score === lowScore ? 'winner' : ''}">${item.name}: <strong>${item.score}</strong></li>`).join('')}</ol>`;
  } else { scoreboard.hidden = true; scoreboard.replaceChildren(); }
  document.querySelectorAll('[data-player]').forEach(node => node.onclick = () => clickCard(game.players.find(item => item.id === node.dataset.player), Number(node.dataset.index)));
  const canDraw = myTurn && game.started && !game.pending && !game.finished;
  $('deckPile').disabled = !canDraw; $('discardPile').disabled = !canDraw || !game.discard;
  $('deckPile').classList.toggle('draw-ready', canDraw);
  $('deckPile').onclick = () => move({ action: 'draw', source: 'deck' }); $('discardPile').onclick = () => move({ action: 'draw', source: 'discard' });
  $('actions').innerHTML = '';
  if (game.preview) {
    if (!game.started && game.players.length === game.seats) {
      $('prompt').textContent = game.ready ? (game.readyCount === game.seats ? 'Everyone is ready. Memorize your lower cards during the final 7 seconds.' : `Waiting for ${game.seats - game.readyCount} other player(s) to start.`) : 'Memorize your two lower cards, then press Start game when you are ready.';
      if (!game.ready) addButton('Start game', () => move({ action: 'start-game' }));
    } else $('prompt').textContent = `Waiting for ${game.seats - game.players.length} more player(s) before the starting check.`;
  }
  else if (!game.started) $('prompt').textContent = `Waiting for ${game.seats - game.players.length} more player(s).`;
  else if (game.finished) $('prompt').textContent = `Scores are shown. ${player.score === Math.min(...game.players.map(item => item.score)) ? 'You have the lowest total.' : 'Start a new room to play again.'}`;
  else if (state.discardMatchMode) { $('prompt').textContent = 'Tap any remembered card to match it against the discard card. A wrong call gives you two penalty cards.'; addButton('Cancel', () => { state.discardMatchMode = false; render(); }); }
  else if (!myTurn) { $('prompt').textContent = 'Watch the table, or call a discard match from any remembered card.'; addButton('Match discard', () => { state.discardMatchMode = true; render(); }); }
  else if (!game.pending) { $('prompt').textContent = 'Draw from the deck, take the discard card, or match the discard from memory.'; addButton('Call Cabo', () => move({ action: 'cabo' })); addButton('Match discard', () => { state.discardMatchMode = true; render(); }); }
  else {
    const drawn = pendingType(); $('prompt').textContent = 'Choose what to do with your drawn card.'; addButton('Discard', () => move({ action: 'discard' }));
    if (state.opponentMatchMode) {
      $('prompt').textContent = 'Tap one opponent card you believe matches the drawn card. A correct call gives that opponent two cards; a wrong call gives you two cards.';
      addButton('Cancel', () => { state.opponentMatchMode = false; render(); });
    }
    else {
      addButton('Replace a card', () => { state.replaceMode = true; render(); });
      addButton('Match opponent card', () => { state.opponentMatchMode = true; render(); });
      if (pending.source !== 'deck' || !['7', '8', '9', '10', 'J', 'Q'].includes(drawn)) $('prompt').textContent = 'Replace one of your cards, discard, or match cards you remember.';
      else if (['7', '8'].includes(drawn)) $('prompt').textContent = 'Click one of your cards to look at it privately, or choose another action.';
      else if (['9', '10'].includes(drawn)) $('prompt').textContent = 'Click one opponent card to look at it privately, or choose another action.';
      else $('prompt').textContent = 'Click one of your cards and one opponent card to swap them, or choose another action.';
    }
  }
}
