# Cabo multiplayer

This is a clean implementation of the rules described in [Trey Hunner's Cabo article](https://treyhunner.com/2015/06/cabo-card-game/), using a standard 52-card deck.

## Included rules

- 3 to 5 players, unique room names, and player-selected unique names
- Four hidden cards per player and a private first look at the lower two cards
- Draw from deck or discard, replace, discard, and matching
- Opponent-only draw-card matching: a correct call discards the opponent card and gives that opponent two cards; a wrong call gives the caller two cards
- 7/8 private self-peek, 9/10 private opponent-peek, and J/Q table-card swap
- Two Jokers worth -1 point each; discard-top matching where a wrong caller draws two cards and a correctly targeted opponent discards their match then draws two cards; Cabo final turns, score reveal, deck recycling, and inactivity room expiry

## Run locally

```powershell
cd cabo-multiplayer-fresh
npm start
```

Open `index.html` with a static-file server, or deploy the frontend separately. Enter the backend address such as `http://localhost:3000` in the lobby.

## Deploy

The project uses no external npm packages.

1. Put all files in a GitHub repository. GitHub Pages can host `index.html`, `app.js`, and `styles.css`.
2. Create a Node Web Service on Render from the same repository.
3. Use build command: leave blank. Use start command: `npm start`.
4. Copy the Render `https://...onrender.com` URL into the game lobby's **Backend URL** field.

Rooms exist only in the running server's memory. They expire after roughly 90 seconds when every player is inactive, and they clear if the service restarts.
