# Mafia — Night & Day

A browser-based Mafia game for 11 players (you + 10 bots): 2 mafia, 1 angel, 1 detective, 7 villagers.

## Run locally

```bash
cd "/Users/grace/Desktop/Vibe Code/Project"
python3 -m http.server 8080
```

Open [http://localhost:8080](http://localhost:8080).

Or open `index.html` directly in a browser (music may need a click to start due to autoplay policies).

## How to play

1. Enter your name and start.
2. See your secret role.
3. **Night** — Act if you are mafia (kill), angel (save), or detective (investigate); villagers sleep.
4. **Day** — Read the generated morning story.
5. **Vote** — Banish a suspect; ties mean no elimination.
6. Win as town (eliminate all mafia) or as mafia (equal or outnumber the town).

## Music

- **♪** — Among Us–style loop (synthesized in the browser, no downloads).
- **🔇** — Silence.
- Volume slider adjusts level when music is on.
