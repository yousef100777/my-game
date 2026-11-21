# Trivia Blitz (تحدي المليون)

A real-time multiplayer football trivia game with an Arabic, right-to-left interface. Players create or join a room with a short code and compete on the same questions, with faster answers scoring more points.

## Features

- Create a room and share a 6-character room code, or join a friend's room
- Up to 8 players per room
- 15-second rounds, with a time bonus for quick answers
- Lobby chat and adjustable game settings
- Arabic football questions in categories such as World Cup history and records
- Live updates over WebSockets (Socket.io)
- Animated, mobile-friendly UI
- `/health` endpoint for hosting platforms

## Tech stack

- Node.js and Express
- Socket.io
- Plain HTML, CSS and JavaScript on the front end

## Run locally

```bash
git clone https://github.com/yousef100777/my-game.git
cd my-game
npm install
npm start
```

Open http://localhost:3000. Use `npm run dev` for auto-restart with nodemon. Set the `PORT` environment variable to change the port.

## Project structure

```
server.js      Game server, rooms and scoring
questions.js   Question bank
public/        Front end (index.html, style.css, client script)
```

## Deploy

The server is ready for Railway or Render: it reads `PORT` from the environment and exposes `/health`.

## License

MIT
