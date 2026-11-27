# Type Race Royale

A multiplayer typing race game for up to 30 players. You don't need to install anything except Node.js.

## Run it

```
node server.js
```

Open http://localhost:3000. The server also prints a `http://192.168.x.x:3000` address. Players on the same Wi-Fi can open that one.
## Play online with friends anywhere

### Option A: quick link from your computer (no account)
1. Install Cloudflare's tunnel tool once: `winget install --id Cloudflare.cloudflared`
2. Run the game: `node server.js`
3. In a second terminal, run: `cloudflared tunnel --url http://localhost:3000`
4. It prints a link like `https://something-random.trycloudflare.com`. Send that link to your friends.

The link only works while your computer and both terminals are running. You get a new link each time you start the tunnel.

### Option B: always-online website (free, Render.com)
1. Make a free GitHub account and upload this folder to a new repository:
   - `server.js`
   - `package.json`
   - the `public` folder
2. Make a free account at render.com. Click **New → Web Service** and pick that repository.
3. Use these settings:
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: **Free**
4. Render gives you a permanent link like `https://type-race-royale.onrender.com`.

On the free plan the server sleeps after about 15 minutes with nobody playing. The first visit after that takes about 30–60 seconds to wake it up. Rooms are kept in memory, so any game in progress is lost when the server restarts or sleeps.

## Rules

1. Everyone joins with a name and the same room code. The first person to join is the host.
2. The host presses **Start race**. A 3-2-1 countdown runs, then a word pops up.
3. Type the word exactly. Your time runs from the moment the word appears, and the fastest time wins.
4. If several players tie for the fastest time, everyone slower is eliminated. The tied players race again with a harder word, and this repeats until there is one winner.
5. If nobody types the word in time, the same players get a new word.

Host settings:
- **Tie if within** (0.01s / 0.1s / 0.5s) sets how close two times must be to count as a tie.
- **Time limit** sets how long players have to type each word.

## Solo mode

Press **Solo** on the start page to play a run of 10 words that get harder as you go. A missed word adds a 10s penalty.
Your records are saved in your browser and shown on the start page:
- best single-word time
- best run average
- number of runs
- total words typed
- recent runs

Multiplayer times count toward your best word too.

## Sound

The game makes its own sounds in the browser, so it needs no sound files. You'll hear countdown beeps, a "go" tone, key clicks, an error buzz, a whoosh when the screen changes, and sounds for a tie, being eliminated and winning. Use **[ SOUND ON ]** in the top bar to mute them.

Players can't paste into the typing box. Each time is measured on the player's own device, so a slow internet connection doesn't count against them.
