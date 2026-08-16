/**
 * Trivia Blitz - Real-time Multiplayer Trivia Game Server
 * Built with Node.js, Express, and Socket.io
 * Features: Chat, Room Settings, Sound Events
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

// Load trivia questions
const allQuestions = require('./questions.js');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  pingTimeout: 60000,
  pingInterval: 25000
});

// ============================================
// STATIC FILES - ROBUST PATH HANDLING
// ============================================
const publicPath = path.join(__dirname, 'public');

// Check if public folder exists
if (!fs.existsSync(publicPath)) {
  console.error('ERROR: public folder not found at:', publicPath);
  console.error('Current directory:', __dirname);
  console.error('Files in current dir:', fs.readdirSync(__dirname));
  console.error('Please make sure the "public" folder exists next to server.js');
  // Don't exit - let Railway show the error in logs
} else {
  console.log('Public folder found at:', publicPath);
}

// Serve static files
app.use(express.static(publicPath));

// Explicit root route
app.get('/', (req, res) => {
  const indexPath = path.join(publicPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send('index.html not found in public folder');
  }
});

// Fallback for SPA routes
app.get('*', (req, res) => {
  const indexPath = path.join(publicPath, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send('index.html not found');
  }
});

// Health check endpoint for Railway
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', uptime: process.uptime() });
});

// ============================================
// GAME CONFIGURATION
// ============================================
const CONFIG = {
  QUESTIONS_PER_GAME: 10,
  ROUND_TIME_MS: 15000,
  ROUND_END_DELAY_MS: 5000,
  MAX_PLAYERS_PER_ROOM: 8,
  MIN_PLAYERS_TO_START: 1,
  POINTS_BASE: 1000,
  POINTS_TIME_MULTIPLIER: 50
};

const CATEGORIES = [...new Set(allQuestions.map(q => q.category))].sort();

// ============================================
// STATE MANAGEMENT
// ============================================
const rooms = new Map();
const players = new Map();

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

function selectQuestions(count, categoryFilter) {
  let pool = allQuestions;
  if (categoryFilter && categoryFilter !== 'الكل') {
    pool = allQuestions.filter(q => q.category === categoryFilter);
  }
  if (pool.length < count) {
    pool = allQuestions;
  }
  const shuffled = shuffleArray(pool);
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
    answers: {},
    roundTimer: null,
    roundEndTimeout: null,
    createdAt: Date.now(),
    chatHistory: [],
    settings: {
      questionCount: CONFIG.QUESTIONS_PER_GAME,
      roundTimeMs: CONFIG.ROUND_TIME_MS,
      categoryFilter: 'الكل'
    }
  };
  rooms.set(code, room);
  return room;
}

function destroyRoom(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;
  if (room.roundTimer) clearInterval(room.roundTimer);
  if (room.roundEndTimeout) clearTimeout(room.roundEndTimeout);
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
    hostId: room.hostId,
    settings: room.settings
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

function broadcastChat(room) {
  io.to(room.code).emit('chat-history', room.chatHistory);
}

function broadcastSettings(room) {
  io.to(room.code).emit('room-settings', room.settings);
}

function broadcastQuestion(room) {
  const question = getCurrentQuestion(room);
  if (!question) return;
  room.answers = {};
  room.state = 'PLAYING';
  room.roundStartTime = Date.now();

  const roundTime = room.settings.roundTimeMs || CONFIG.ROUND_TIME_MS;

  io.to(room.code).emit('question', {
    ...question,
    timeLimit: roundTime
  });

  broadcastRoomState(room);

  let timeLeft = roundTime;

  room.roundTimer = setInterval(() => {
    timeLeft -= 1000;
    io.to(room.code).emit('timer-tick', { timeLeft, total: roundTime });
    if (timeLeft <= 0) {
      clearInterval(room.roundTimer);
      room.roundTimer = null;
      endRound(room);
    }
  }, 1000);

  room.roundEndTimeout = setTimeout(() => {
    if (room.roundTimer) {
      clearInterval(room.roundTimer);
      room.roundTimer = null;
      endRound(room);
    }
  }, roundTime + 2000);
}

function endRound(room) {
  if (room.state === 'ROUND_END' || room.state === 'GAME_OVER') return;
  room.state = 'ROUND_END';

  const currentQ = room.questions[room.currentQuestionIndex];
  const results = [];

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

  results.sort((a, b) => b.points - a.points);

  io.to(room.code).emit('round-end', {
    correctAnswer: currentQ.answer,
    results,
    leaderboard: getLeaderboard(room)
  });

  broadcastRoomState(room);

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
  setTimeout(() => {
    destroyRoom(room.code);
  }, 300000);
}

// ============================================
// SOCKET.IO EVENT HANDLERS
// ============================================
io.on('connection', (socket) => {
  console.log(`Player connected: ${socket.id}`);
  players.set(socket.id, { socket, roomCode: null, name: null });

  socket.emit('categories-list', CATEGORIES);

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
      broadcastSettings(room);
      broadcastChat(room);
      console.log(`${name} joined room ${code}`);
    } catch (err) {
      console.error('Join room error:', err);
      callback({ success: false, error: 'Server error' });
    }
  });

  socket.on('update-settings', ({ settings }, callback) => {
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
        return callback({ success: false, error: 'Only host can change settings' });
      }
      if (room.state !== 'LOBBY') {
        return callback({ success: false, error: 'Cannot change settings during game' });
      }

      if (settings.questionCount) {
        const qc = parseInt(settings.questionCount);
        if (qc >= 5 && qc <= 30) room.settings.questionCount = qc;
      }
      if (settings.roundTimeMs) {
        const rt = parseInt(settings.roundTimeMs);
        if (rt >= 5000 && rt <= 60000) room.settings.roundTimeMs = rt;
      }
      if (settings.categoryFilter !== undefined) {
        if (settings.categoryFilter === 'الكل' || CATEGORIES.includes(settings.categoryFilter)) {
          room.settings.categoryFilter = settings.categoryFilter;
        }
      }

      broadcastSettings(room);
      callback({ success: true, settings: room.settings });
      console.log(`Settings updated in room ${room.code}:`, room.settings);
    } catch (err) {
      console.error('Update settings error:', err);
      callback({ success: false, error: 'Server error' });
    }
  });

  socket.on('lobby-chat', ({ message }, callback) => {
    try {
      const playerData = players.get(socket.id);
      if (!playerData || !playerData.roomCode) return;
      const room = rooms.get(playerData.roomCode);
      if (!room) return;

      const text = message.trim().slice(0, 200);
      if (!text) return callback({ success: false });

      const chatMsg = {
        id: Date.now() + Math.random().toString(36).substr(2, 9),
        playerId: socket.id,
        name: playerData.name,
        text,
        timestamp: Date.now()
      };

      room.chatHistory.push(chatMsg);
      if (room.chatHistory.length > 100) {
        room.chatHistory = room.chatHistory.slice(-100);
      }

      broadcastChat(room);
      if (callback) callback({ success: true });
    } catch (err) {
      console.error('Chat error:', err);
      if (callback) callback({ success: false });
    }
  });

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

      room.questions = selectQuestions(room.settings.questionCount, room.settings.categoryFilter);
      room.currentQuestionIndex = 0;
      room.scores = {};
      room.players.forEach((_, id) => { room.scores[id] = 0; });

      callback({ success: true });
      broadcastQuestion(room);
      console.log(`Game started in room ${room.code} with ${room.players.size} players, ${room.settings.questionCount} questions, ${room.settings.roundTimeMs}ms`);
    } catch (err) {
      console.error('Start game error:', err);
      callback({ success: false, error: 'Server error' });
    }
  });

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
      const roundTime = room.settings.roundTimeMs || CONFIG.ROUND_TIME_MS;
      const timeRemaining = Math.max(0, roundTime - timeElapsed);

      room.answers[socket.id] = {
        answer: answer,
        timeRemaining: timeRemaining
      };

      callback({ success: true });
      io.to(room.code).emit('player-answered', { playerId: socket.id });
      broadcastRoomState(room);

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

  socket.on('leave-room', () => {
    handleDisconnect(socket);
  });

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

  if (room.players.size === 0) {
    destroyRoom(room.code);
    console.log(`Room ${room.code} destroyed (empty)`);
    return;
  }

  if (room.hostId === socket.id) {
    const newHost = room.players.keys().next().value;
    room.hostId = newHost;
    console.log(`New host assigned in room ${room.code}: ${newHost}`);
  }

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
const HOST = '0.0.0.0';
server.listen(PORT, HOST, () => {
  console.log(`╔══════════════════════════════════════════╗`);
  console.log(`║     TRIVIA BLITZ SERVER RUNNING          ║`);
  console.log(`║     Port: ${PORT}                            ║`);
  console.log(`║     Host: ${HOST}                          ║`);
  console.log(`║     Public folder: ${publicPath}   ║`);
  console.log(`║     Questions loaded: ${allQuestions.length}              ║`);
  console.log(`║     Categories: ${CATEGORIES.length}                     ║`);
  console.log(`╚══════════════════════════════════════════╝`);
  console.log(`\nOpen: http://${HOST}:${PORT}`);
});