/**
 * Trivia Blitz - Real-time Multiplayer Trivia Game Server
 * Built with Node.js, Express, and Socket.io
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

// Load trivia questions
const allQuestions = require('./questions.js');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  pingTimeout: 60000,
  pingInterval: 25000
});

// Serve static files from public directory
app.use(express.static(path.join(__dirname, 'public')));

// ============================================
// GAME CONFIGURATION
// ============================================
const CONFIG = {
  QUESTIONS_PER_GAME: 10,
  ROUND_TIME_MS: 15000,        // 15 seconds per question
  ROUND_END_DELAY_MS: 5000,    // 5 seconds to show results
  MAX_PLAYERS_PER_ROOM: 8,
  MIN_PLAYERS_TO_START: 1,     // Allow solo play for testing
  POINTS_BASE: 1000,
  POINTS_TIME_MULTIPLIER: 50   // Points per second remaining
};

// ============================================
// STATE MANAGEMENT
// ============================================
const rooms = new Map();       // roomCode -> Room
const players = new Map();     // socketId -> { socket, roomCode, name }

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function selectQuestions(count) {
  const shuffled = shuffleArray(allQuestions);
  return shuffled.slice(0, count).map(q => ({
    id: q.id,
    question: q.question,
    options: shuffleArray(q.options),
    answer: q.answer,
    category: q.category
  }));
}

function createRoom(hostSocket, hostName) {
  const code = generateRoomCode();
  const room = {
    code,
    hostId: hostSocket.id,
    players: new Map(),
    state: 'LOBBY',
    questions: [],
    currentQuestionIndex: 0,
    scores: {},
    answers: {},        // socketId -> { answer, timeMs }
    roundTimer: null,
    roundEndTimeout: null,
    createdAt: Date.now()
  };
  rooms.set(code, room);
  return room;
}

function destroyRoom(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;

  // Clear all timers
  if (room.roundTimer) clearInterval(room.roundTimer);
  if (room.roundEndTimeout) clearTimeout(room.roundEndTimeout);

  // Disconnect all players
  room.players.forEach((player, socketId) => {
    const p = players.get(socketId);
    if (p) {
      p.roomCode = null;
      p.socket.leave(roomCode);
    }
  });

  rooms.delete(roomCode);
}

function getRoomState(room) {
  const playerList = [];
  room.players.forEach((player, id) => {
    playerList.push({
      id,
      name: player.name,
      isHost: id === room.hostId,
      score: room.scores[id] || 0,
      hasAnswered: room.answers.hasOwnProperty(id)
    });
  });

  return {
    code: room.code,
    state: room.state,
    players: playerList,
    currentQuestion: room.currentQuestionIndex,
    totalQuestions: room.questions.length,
    hostId: room.hostId
  };
}

function getCurrentQuestion(room) {
  if (room.currentQuestionIndex >= room.questions.length) return null;
  const q = room.questions[room.currentQuestionIndex];
  return {
    id: q.id,
    question: q.question,
    options: q.options,
    category: q.category,
    index: room.currentQuestionIndex,
    total: room.questions.length
  };
}

function calculatePoints(timeRemainingMs, isCorrect) {
  if (!isCorrect) return 0;
  const secondsRemaining = Math.max(0, timeRemainingMs) / 1000;
  const timeBonus = Math.floor(secondsRemaining * CONFIG.POINTS_TIME_MULTIPLIER);
  return CONFIG.POINTS_BASE + timeBonus;
}

function broadcastRoomState(room) {
  io.to(room.code).emit('room-state', getRoomState(room));
}

function broadcastQuestion(room) {
  const question = getCurrentQuestion(room);
  if (!question) return;

  room.answers = {};
  room.state = 'PLAYING';
  room.roundStartTime = Date.now();

  io.to(room.code).emit('question', {
    ...question,
    timeLimit: CONFIG.ROUND_TIME_MS
  });

  broadcastRoomState(room);

  // Round timer
  let timeLeft = CONFIG.ROUND_TIME_MS;

  room.roundTimer = setInterval(() => {
    timeLeft -= 1000;
    io.to(room.code).emit('timer-tick', { timeLeft, total: CONFIG.ROUND_TIME_MS });

    if (timeLeft <= 0) {
      clearInterval(room.roundTimer);
      room.roundTimer = null;
      endRound(room);
    }
  }, 1000);

  // Safety timeout
  room.roundEndTimeout = setTimeout(() => {
    if (room.roundTimer) {
      clearInterval(room.roundTimer);
      room.roundTimer = null;
      endRound(room);
    }
  }, CONFIG.ROUND_TIME_MS + 2000);
}

function endRound(room) {
  if (room.state === 'ROUND_END' || room.state === 'GAME_OVER') return;

  room.state = 'ROUND_END';

  const currentQ = room.questions[room.currentQuestionIndex];
  const results = [];

  // Calculate scores for this round
  room.players.forEach((player, socketId) => {
    const answerData = room.answers[socketId];
    const isCorrect = answerData && answerData.answer === currentQ.answer;
    const timeRemaining = answerData ? answerData.timeRemaining : 0;
    const points = calculatePoints(timeRemaining, isCorrect);

    if (isCorrect) {
      room.scores[socketId] = (room.scores[socketId] || 0) + points;
    }

    results.push({
      playerId: socketId,
      name: player.name,
      answer: answerData ? answerData.answer : null,
      isCorrect,
      points,
      totalScore: room.scores[socketId] || 0
    });
  });

  // Sort by points this round (descending)
  results.sort((a, b) => b.points - a.points);

  io.to(room.code).emit('round-end', {
    correctAnswer: currentQ.answer,
    results,
    leaderboard: getLeaderboard(room)
  });

  broadcastRoomState(room);

  // Check if game is over
  if (room.currentQuestionIndex >= room.questions.length - 1) {
    setTimeout(() => endGame(room), CONFIG.ROUND_END_DELAY_MS);
  } else {
    setTimeout(() => {
      room.currentQuestionIndex++;
      broadcastQuestion(room);
    }, CONFIG.ROUND_END_DELAY_MS);
  }
}

function getLeaderboard(room) {
  const leaderboard = [];
  room.players.forEach((player, id) => {
    leaderboard.push({
      id,
      name: player.name,
      score: room.scores[id] || 0
    });
  });
  leaderboard.sort((a, b) => b.score - a.score);
  return leaderboard;
}

function endGame(room) {
  room.state = 'GAME_OVER';
  const leaderboard = getLeaderboard(room);

  io.to(room.code).emit('game-over', {
    leaderboard,
    totalQuestions: room.questions.length
  });

  broadcastRoomState(room);

  // Keep room alive for a bit then clean up
  setTimeout(() => {
    destroyRoom(room.code);
  }, 300000); // 5 minutes
}

// ============================================
// SOCKET.IO EVENT HANDLERS
// ============================================
io.on('connection', (socket) => {
  console.log(`Player connected: ${socket.id}`);

  // Store player reference
  players.set(socket.id, { socket, roomCode: null, name: null });

  // ============================================
  // CREATE ROOM
  // ============================================
  socket.on('create-room', ({ playerName }, callback) => {
    try {
      if (!playerName || playerName.trim().length < 2) {
        return callback({ success: false, error: 'Name must be at least 2 characters' });
      }

      const name = playerName.trim().slice(0, 20);
      const room = createRoom(socket, name);

      room.players.set(socket.id, { name, socket });
      room.scores[socket.id] = 0;

      socket.join(room.code);

      const playerData = players.get(socket.id);
      playerData.roomCode = room.code;
      playerData.name = name;

      callback({ success: true, roomCode: room.code });
      broadcastRoomState(room);

      console.log(`Room created: ${room.code} by ${name}`);
    } catch (err) {
      console.error('Create room error:', err);
      callback({ success: false, error: 'Server error' });
    }
  });

  // ============================================
  // JOIN ROOM
  // ============================================
  socket.on('join-room', ({ roomCode, playerName }, callback) => {
    try {
      if (!playerName || playerName.trim().length < 2) {
        return callback({ success: false, error: 'Name must be at least 2 characters' });
      }

      const code = roomCode.toUpperCase().trim();
      const room = rooms.get(code);

      if (!room) {
        return callback({ success: false, error: 'Room not found' });
      }

      if (room.state !== 'LOBBY') {
        return callback({ success: false, error: 'Game already in progress' });
      }

      if (room.players.size >= CONFIG.MAX_PLAYERS_PER_ROOM) {
        return callback({ success: false, error: 'Room is full' });
      }

      // Check for duplicate names
      for (const [, p] of room.players) {
        if (p.name.toLowerCase() === playerName.trim().toLowerCase()) {
          return callback({ success: false, error: 'Name already taken in this room' });
        }
      }

      const name = playerName.trim().slice(0, 20);
      room.players.set(socket.id, { name, socket });
      room.scores[socket.id] = 0;

      socket.join(code);

      const playerData = players.get(socket.id);
      playerData.roomCode = code;
      playerData.name = name;

      callback({ success: true });
      broadcastRoomState(room);

      console.log(`${name} joined room ${code}`);
    } catch (err) {
      console.error('Join room error:', err);
      callback({ success: false, error: 'Server error' });
    }
  });

  // ============================================
  // START GAME
  // ============================================
  socket.on('start-game', (callback) => {
    try {
      const playerData = players.get(socket.id);
      if (!playerData || !playerData.roomCode) {
        return callback({ success: false, error: 'Not in a room' });
      }

      const room = rooms.get(playerData.roomCode);
      if (!room) {
        return callback({ success: false, error: 'Room not found' });
      }

      if (room.hostId !== socket.id) {
        return callback({ success: false, error: 'Only the host can start the game' });
      }

      if (room.players.size < CONFIG.MIN_PLAYERS_TO_START) {
        return callback({ success: false, error: `Need at least ${CONFIG.MIN_PLAYERS_TO_START} player(s)` });
      }

      if (room.state !== 'LOBBY') {
        return callback({ success: false, error: 'Game already started' });
      }

      room.questions = selectQuestions(CONFIG.QUESTIONS_PER_GAME);
      room.currentQuestionIndex = 0;
      room.scores = {};
      room.players.forEach((_, id) => { room.scores[id] = 0; });

      callback({ success: true });
      broadcastQuestion(room);

      console.log(`Game started in room ${room.code} with ${room.players.size} players`);
    } catch (err) {
      console.error('Start game error:', err);
      callback({ success: false, error: 'Server error' });
    }
  });

  // ============================================
  // SUBMIT ANSWER
  // ============================================
  socket.on('submit-answer', ({ answer }, callback) => {
    try {
      const playerData = players.get(socket.id);
      if (!playerData || !playerData.roomCode) return;

      const room = rooms.get(playerData.roomCode);
      if (!room || room.state !== 'PLAYING') return;

      if (room.answers.hasOwnProperty(socket.id)) {
        return callback({ success: false, error: 'Already answered' });
      }

      const timeElapsed = Date.now() - (room.roundStartTime || Date.now());
      const timeRemaining = Math.max(0, CONFIG.ROUND_TIME_MS - timeElapsed);

      room.answers[socket.id] = {
        answer: answer,
        timeRemaining: timeRemaining
      };

      callback({ success: true });

      // Notify others that this player has answered
      io.to(room.code).emit('player-answered', { playerId: socket.id });
      broadcastRoomState(room);

      // If all players answered, end round early
      if (Object.keys(room.answers).length === room.players.size) {
        if (room.roundTimer) {
          clearInterval(room.roundTimer);
          room.roundTimer = null;
        }
        if (room.roundEndTimeout) {
          clearTimeout(room.roundEndTimeout);
          room.roundEndTimeout = null;
        }
        endRound(room);
      }
    } catch (err) {
      console.error('Submit answer error:', err);
    }
  });

  // ============================================
  // LEAVE ROOM
  // ============================================
  socket.on('leave-room', () => {
    handleDisconnect(socket);
  });

  // ============================================
  // DISCONNECT
  // ============================================
  socket.on('disconnect', () => {
    console.log(`Player disconnected: ${socket.id}`);
    handleDisconnect(socket);
    players.delete(socket.id);
  });
});

function handleDisconnect(socket) {
  const playerData = players.get(socket.id);
  if (!playerData || !playerData.roomCode) return;

  const room = rooms.get(playerData.roomCode);
  if (!room) return;

  room.players.delete(socket.id);
  socket.leave(room.code);

  // If room is empty, destroy it
  if (room.players.size === 0) {
    destroyRoom(room.code);
    console.log(`Room ${room.code} destroyed (empty)`);
    return;
  }

  // If host left, assign new host
  if (room.hostId === socket.id) {
    const newHost = room.players.keys().next().value;
    room.hostId = newHost;
    console.log(`New host assigned in room ${room.code}: ${newHost}`);
  }

  // If game is in progress and too few players, end game
  if (room.state === 'PLAYING' && room.players.size < CONFIG.MIN_PLAYERS_TO_START) {
    if (room.roundTimer) {
      clearInterval(room.roundTimer);
      room.roundTimer = null;
    }
    if (room.roundEndTimeout) {
      clearTimeout(room.roundEndTimeout);
      room.roundEndTimeout = null;
    }
    endGame(room);
    return;
  }

  broadcastRoomState(room);
}

// ============================================
// START SERVER
// ============================================
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`╔══════════════════════════════════════════╗`);
  console.log(`║     TRIVIA BLITZ SERVER RUNNING          ║`);
  console.log(`║     Port: ${PORT}                            ║`);
  console.log(`║     Questions loaded: ${allQuestions.length}              ║`);
  console.log(`╚══════════════════════════════════════════╝`);
});
