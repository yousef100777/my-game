/**
 * Trivia Blitz - Client-side Game Controller
 * Handles UI state, Socket.io communication, and game logic
 */

// ============================================
// GLOBAL STATE
// ============================================
const App = {
  socket: null,
  currentScreen: 'home',
  playerName: '',
  roomCode: '',
  isHost: false,
  currentQuestion: null,
  selectedAnswer: null,
  hasAnswered: false,
  timerInterval: null,
  countdownInterval: null,
  players: new Map()
};

// ============================================
// DOM REFERENCES
// ============================================
const Screens = {
  home: document.getElementById('screen-home'),
  lobby: document.getElementById('screen-lobby'),
  game: document.getElementById('screen-game'),
  roundResult: document.getElementById('screen-round-result'),
  gameOver: document.getElementById('screen-gameover')
};

const Elements = {
  playerName: document.getElementById('player-name'),
  roomCode: document.getElementById('room-code'),
  btnCreate: document.getElementById('btn-create-room'),
  btnJoin: document.getElementById('btn-join-room'),
  btnLeaveLobby: document.getElementById('btn-leave-lobby'),
  btnStart: document.getElementById('btn-start-game'),
  btnCopyCode: document.getElementById('btn-copy-code'),
  btnPlayAgain: document.getElementById('btn-play-again'),
  btnBackHome: document.getElementById('btn-back-home'),
  lobbyRoomCode: document.getElementById('lobby-room-code'),
  playerCount: document.getElementById('player-count'),
  playersList: document.getElementById('players-list'),
  startHint: document.getElementById('start-hint'),
  loadingOverlay: document.getElementById('loading-overlay'),
  loadingText: document.getElementById('loading-text'),
  qCurrent: document.getElementById('q-current'),
  qTotal: document.getElementById('q-total'),
  qCategory: document.getElementById('q-category'),
  questionText: document.getElementById('question-text'),
  optionsGrid: document.getElementById('options-grid'),
  timerBar: document.getElementById('timer-bar'),
  timerText: document.getElementById('timer-text'),
  playersStatus: document.getElementById('players-status'),
  correctAnswerDisplay: document.getElementById('correct-answer-display'),
  roundResultsList: document.getElementById('round-results-list'),
  roundLeaderboard: document.getElementById('round-leaderboard'),
  nextRoundCountdown: document.getElementById('next-round-countdown'),
  finalLeaderboard: document.getElementById('final-leaderboard'),
  toastContainer: document.getElementById('toast-container')
};

// ============================================
// SCREEN MANAGEMENT
// ============================================
function showScreen(screenName) {
  Object.values(Screens).forEach(s => s.classList.remove('active'));
  Screens[screenName].classList.add('active');
  App.currentScreen = screenName;
  window.scrollTo(0, 0);
}

function showLoading(text = 'جاري التحميل...') {
  Elements.loadingText.textContent = text;
  Elements.loadingOverlay.classList.remove('hidden');
}

function hideLoading() {
  Elements.loadingOverlay.classList.add('hidden');
}

// ============================================
// TOAST NOTIFICATIONS
// ============================================
function showToast(message, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  Elements.toastContainer.appendChild(toast);

  setTimeout(() => {
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  }, 3000);
}

// ============================================
// SOCKET.IO CONNECTION
// ============================================
function initSocket() {
  showLoading('جاري الاتصال بالخادم...');

  App.socket = io({
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000
  });

  App.socket.on('connect', () => {
    console.log('Connected to server');
    hideLoading();
    showToast('متصل بالخادم', 'success');
  });

  App.socket.on('connect_error', (err) => {
    console.error('Connection error:', err);
    hideLoading();
    showToast('فشل الاتصال بالخادم', 'error');
  });

  App.socket.on('disconnect', () => {
    showToast('انقطع الاتصال', 'error');
  });

  // Room state update
  App.socket.on('room-state', (state) => {
    handleRoomState(state);
  });

  // Question received
  App.socket.on('question', (question) => {
    handleQuestion(question);
  });

  // Timer tick
  App.socket.on('timer-tick', (data) => {
    updateTimer(data.timeLeft, data.total);
  });

  // Player answered
  App.socket.on('player-answered', (data) => {
    markPlayerAnswered(data.playerId);
  });

  // Round end
  App.socket.on('round-end', (data) => {
    handleRoundEnd(data);
  });

  // Game over
  App.socket.on('game-over', (data) => {
    handleGameOver(data);
  });
}

// ============================================
// HOME SCREEN HANDLERS
// ============================================
Elements.btnCreate.addEventListener('click', () => {
  const name = Elements.playerName.value.trim();
  if (!name || name.length < 2) {
    showToast('الرجاء إدخال اسم صالح (حرفان على الأقل)', 'error');
    Elements.playerName.focus();
    return;
  }

  App.playerName = name;
  showLoading('جاري إنشاء الغرفة...');

  App.socket.emit('create-room', { playerName: name }, (response) => {
    hideLoading();
    if (response.success) {
      App.roomCode = response.roomCode;
      App.isHost = true;
      showScreen('lobby');
      Elements.lobbyRoomCode.textContent = response.roomCode;
      showToast(`تم إنشاء الغرفة: ${response.roomCode}`, 'success');
    } else {
      showToast(response.error || 'فشل إنشاء الغرفة', 'error');
    }
  });
});

Elements.btnJoin.addEventListener('click', () => {
  const name = Elements.playerName.value.trim();
  const code = Elements.roomCode.value.trim();

  if (!name || name.length < 2) {
    showToast('الرجاء إدخال اسم صالح', 'error');
    Elements.playerName.focus();
    return;
  }

  if (!code || code.length < 6) {
    showToast('الرجاء إدخال كود الغرفة (6 أحرف)', 'error');
    Elements.roomCode.focus();
    return;
  }

  App.playerName = name;
  showLoading('جاري الانضمام...');

  App.socket.emit('join-room', { roomCode: code, playerName: name }, (response) => {
    hideLoading();
    if (response.success) {
      App.roomCode = code.toUpperCase();
      App.isHost = false;
      showScreen('lobby');
      Elements.lobbyRoomCode.textContent = App.roomCode;
      showToast('تم الانضمام للغرفة', 'success');
    } else {
      showToast(response.error || 'فشل الانضمام', 'error');
    }
  });
});

// Enter key support
Elements.playerName.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') Elements.btnCreate.click();
});

Elements.roomCode.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') Elements.btnJoin.click();
});

// ============================================
// LOBBY SCREEN HANDLERS
// ============================================
Elements.btnLeaveLobby.addEventListener('click', () => {
  App.socket.emit('leave-room');
  resetGame();
  showScreen('home');
});

Elements.btnStart.addEventListener('click', () => {
  showLoading('جاري بدء اللعبة...');
  App.socket.emit('start-game', (response) => {
    hideLoading();
    if (!response.success) {
      showToast(response.error || 'فشل بدء اللعبة', 'error');
    }
  });
});

Elements.btnCopyCode.addEventListener('click', () => {
  const code = Elements.lobbyRoomCode.textContent;
  navigator.clipboard.writeText(code).then(() => {
    showToast('تم نسخ الكود!', 'success');
  }).catch(() => {
    // Fallback
    const textarea = document.createElement('textarea');
    textarea.value = code;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
    showToast('تم نسخ الكود!', 'success');
  });
});

function handleRoomState(state) {
  App.players.clear();
  state.players.forEach(p => App.players.set(p.id, p));

  // Update player count
  Elements.playerCount.textContent = state.players.length;

  // Update players list
  Elements.playersList.innerHTML = '';
  state.players.forEach(player => {
    const item = document.createElement('div');
    item.className = 'player-item';

    const avatar = document.createElement('div');
    avatar.className = 'player-avatar';
    avatar.textContent = player.name.charAt(0).toUpperCase();

    const info = document.createElement('div');
    info.className = 'player-info';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'player-name';
    nameSpan.textContent = player.name;

    if (player.isHost) {
      const badge = document.createElement('span');
      badge.className = 'player-badge';
      badge.textContent = 'المضيف';
      nameSpan.appendChild(badge);
    }

    info.appendChild(nameSpan);

    item.appendChild(avatar);
    item.appendChild(info);
    Elements.playersList.appendChild(item);
  });

  // Update start button
  const isHost = state.hostId === App.socket.id;
  Elements.btnStart.disabled = !isHost || state.players.length < 1;
  Elements.startHint.textContent = isHost 
    ? (state.players.length < 1 ? 'يجب أن يكون هناك لاعب واحد على الأقل' : 'اضغط لبدء اللعبة')
    : 'في انتظار المضيف لبدء اللعبة...';

  // If game started while in lobby, switch to game
  if (state.state === 'PLAYING' && App.currentScreen === 'lobby') {
    showScreen('game');
  }
}

// ============================================
// GAME SCREEN HANDLERS
// ============================================
function handleQuestion(question) {
  App.currentQuestion = question;
  App.selectedAnswer = null;
  App.hasAnswered = false;

  showScreen('game');

  // Update counters
  Elements.qCurrent.textContent = question.index + 1;
  Elements.qTotal.textContent = question.total;
  Elements.qCategory.textContent = question.category || 'عام';

  // Update question text
  Elements.questionText.textContent = question.question;

  // Build options
  Elements.optionsGrid.innerHTML = '';
  question.options.forEach((option, index) => {
    const btn = document.createElement('button');
    btn.className = 'option-btn';
    btn.textContent = option;
    btn.dataset.index = index;
    btn.dataset.value = option;
    btn.addEventListener('click', () => selectAnswer(option, btn));
    Elements.optionsGrid.appendChild(btn);
  });

  // Reset timer
  Elements.timerBar.style.width = '100%';
  Elements.timerBar.classList.remove('warning');
  Elements.timerText.textContent = '15';
  Elements.timerText.classList.remove('warning');

  // Build player status
  renderPlayersStatus();
}

function selectAnswer(answer, btnElement) {
  if (App.hasAnswered) return;

  App.selectedAnswer = answer;
  App.hasAnswered = true;

  // Visual feedback
  document.querySelectorAll('.option-btn').forEach(b => b.disabled = true);
  btnElement.classList.add('selected');

  // Send to server
  App.socket.emit('submit-answer', { answer }, (response) => {
    if (!response || !response.success) {
      // Re-enable if failed
      App.hasAnswered = false;
      document.querySelectorAll('.option-btn').forEach(b => b.disabled = false);
      btnElement.classList.remove('selected');
      showToast('فشل إرسال الإجابة', 'error');
    }
  });
}

function updateTimer(timeLeft, total) {
  const percentage = (timeLeft / total) * 100;
  Elements.timerBar.style.width = percentage + '%';
  Elements.timerText.textContent = Math.ceil(timeLeft / 1000);

  if (percentage <= 30) {
    Elements.timerBar.classList.add('warning');
    Elements.timerText.classList.add('warning');
  }
}

function renderPlayersStatus() {
  Elements.playersStatus.innerHTML = '';
  App.players.forEach(player => {
    const avatar = document.createElement('div');
    avatar.className = 'status-avatar';
    avatar.dataset.initial = player.name.charAt(0).toUpperCase();
    avatar.dataset.playerId = player.id;
    avatar.title = player.name;
    Elements.playersStatus.appendChild(avatar);
  });
}

function markPlayerAnswered(playerId) {
  const avatar = document.querySelector(`.status-avatar[data-player-id="${playerId}"]`);
  if (avatar) avatar.classList.add('answered');
}

// ============================================
// ROUND RESULT HANDLERS
// ============================================
function handleRoundEnd(data) {
  showScreen('roundResult');

  // Show correct answer
  Elements.correctAnswerDisplay.textContent = data.correctAnswer;

  // Highlight correct/wrong options on game screen (for reference)
  document.querySelectorAll('.option-btn').forEach(btn => {
    const val = btn.dataset.value;
    if (val === data.correctAnswer) {
      btn.classList.add('correct');
    } else if (App.selectedAnswer === val && val !== data.correctAnswer) {
      btn.classList.add('wrong');
    } else if (val === data.correctAnswer) {
      btn.classList.add('other-correct');
    }
  });

  // Render round results
  Elements.roundResultsList.innerHTML = '';
  data.results.forEach((result, index) => {
    const item = document.createElement('div');
    item.className = 'result-item';

    const rank = document.createElement('div');
    rank.className = 'result-rank ' + (index === 0 ? 'gold' : index === 1 ? 'silver' : index === 2 ? 'bronze' : 'normal');
    rank.textContent = index + 1;

    const name = document.createElement('span');
    name.className = 'result-name';
    name.textContent = result.name;

    const answer = document.createElement('span');
    answer.className = 'result-answer ' + (result.isCorrect ? 'correct' : 'wrong');
    answer.textContent = result.answer || '—';
    answer.title = result.answer || 'لم يجب';

    const points = document.createElement('span');
    points.className = 'result-points';
    points.textContent = '+' + result.points;

    item.appendChild(rank);
    item.appendChild(name);
    item.appendChild(answer);
    item.appendChild(points);
    Elements.roundResultsList.appendChild(item);
  });

  // Render leaderboard
  Elements.roundLeaderboard.innerHTML = '';
  data.leaderboard.forEach((entry, index) => {
    const item = document.createElement('div');
    item.className = 'result-item';

    const rank = document.createElement('div');
    rank.className = 'result-rank ' + (index === 0 ? 'gold' : index === 1 ? 'silver' : index === 2 ? 'bronze' : 'normal');
    rank.textContent = index + 1;

    const name = document.createElement('span');
    name.className = 'result-name';
    name.textContent = entry.name;

    const score = document.createElement('span');
    score.className = 'result-points';
    score.textContent = entry.score;

    item.appendChild(rank);
    item.appendChild(name);
    item.appendChild(score);
    Elements.roundLeaderboard.appendChild(item);
  });

  // Countdown
  let countdown = 5;
  Elements.nextRoundCountdown.textContent = countdown;

  if (App.countdownInterval) clearInterval(App.countdownInterval);
  App.countdownInterval = setInterval(() => {
    countdown--;
    Elements.nextRoundCountdown.textContent = countdown;
    if (countdown <= 0) {
      clearInterval(App.countdownInterval);
    }
  }, 1000);
}

// ============================================
// GAME OVER HANDLERS
// ============================================
function handleGameOver(data) {
  showScreen('gameOver');

  Elements.finalLeaderboard.innerHTML = '';
  data.leaderboard.forEach((entry, index) => {
    const item = document.createElement('div');
    item.className = 'final-item ' + (index === 0 ? 'winner' : '');

    const rank = document.createElement('div');
    rank.className = 'final-rank ' + (index === 0 ? 'first' : index === 1 ? 'second' : index === 2 ? 'third' : 'other');
    rank.textContent = index + 1;

    const name = document.createElement('span');
    name.className = 'final-name';
    name.textContent = entry.name;

    const score = document.createElement('span');
    score.className = 'final-score';
    score.textContent = entry.score;

    item.appendChild(rank);
    item.appendChild(name);
    item.appendChild(score);
    Elements.finalLeaderboard.appendChild(item);
  });

  // Confetti effect for winner
  if (data.leaderboard.length > 0 && data.leaderboard[0].id === App.socket.id) {
    showToast('🎉 مبروك! لقد فزت!', 'success');
  }
}

Elements.btnPlayAgain.addEventListener('click', () => {
  // Re-join same room as host or player
  if (App.isHost) {
    showLoading('جاري إعادة إنشاء الغرفة...');
    App.socket.emit('create-room', { playerName: App.playerName }, (response) => {
      hideLoading();
      if (response.success) {
        App.roomCode = response.roomCode;
        showScreen('lobby');
        Elements.lobbyRoomCode.textContent = response.roomCode;
      }
    });
  } else {
    showLoading('جاري الانضمام...');
    App.socket.emit('join-room', { roomCode: App.roomCode, playerName: App.playerName }, (response) => {
      hideLoading();
      if (response.success) {
        showScreen('lobby');
      } else {
        showToast('الغرفة لم تعد متوفرة', 'error');
        showScreen('home');
      }
    });
  }
});

Elements.btnBackHome.addEventListener('click', () => {
  App.socket.emit('leave-room');
  resetGame();
  showScreen('home');
});

// ============================================
// UTILITY FUNCTIONS
// ============================================
function resetGame() {
  App.roomCode = '';
  App.isHost = false;
  App.currentQuestion = null;
  App.selectedAnswer = null;
  App.hasAnswered = false;
  App.players.clear();

  if (App.timerInterval) clearInterval(App.timerInterval);
  if (App.countdownInterval) clearInterval(App.countdownInterval);

  Elements.playerName.value = '';
  Elements.roomCode.value = '';
  Elements.lobbyRoomCode.textContent = '----';
  Elements.playersList.innerHTML = '';
  Elements.playerCount.textContent = '0';
}

// ============================================
// BACKGROUND PARTICLES ANIMATION
// ============================================
function initParticles() {
  const canvas = document.getElementById('bg-canvas');
  const ctx = canvas.getContext('2d');
  let particles = [];
  let animationId;

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  window.addEventListener('resize', resize);
  resize();

  class Particle {
    constructor() {
      this.reset();
    }

    reset() {
      this.x = Math.random() * canvas.width;
      this.y = Math.random() * canvas.height;
      this.size = Math.random() * 3 + 1;
      this.speedX = (Math.random() - 0.5) * 0.5;
      this.speedY = (Math.random() - 0.5) * 0.5;
      this.opacity = Math.random() * 0.5 + 0.1;
      this.color = Math.random() > 0.5 
        ? `rgba(0, 212, 170, ${this.opacity})` 
        : `rgba(123, 44, 191, ${this.opacity})`;
    }

    update() {
      this.x += this.speedX;
      this.y += this.speedY;

      if (this.x < 0 || this.x > canvas.width || this.y < 0 || this.y > canvas.height) {
        this.reset();
      }
    }

    draw() {
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
      ctx.fillStyle = this.color;
      ctx.fill();
    }
  }

  // Create particles
  const particleCount = window.innerWidth < 768 ? 25 : 50;
  for (let i = 0; i < particleCount; i++) {
    particles.push(new Particle());
  }

  // Draw connections
  function drawConnections() {
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < 150) {
          ctx.beginPath();
          ctx.moveTo(particles[i].x, particles[i].y);
          ctx.lineTo(particles[j].x, particles[j].y);
          ctx.strokeStyle = `rgba(0, 212, 170, ${0.1 * (1 - dist / 150)})`;
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
      }
    }
  }

  function animate() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    particles.forEach(p => {
      p.update();
      p.draw();
    });

    drawConnections();
    animationId = requestAnimationFrame(animate);
  }

  animate();

  // Pause when tab is hidden
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(animationId);
    } else {
      animate();
    }
  });
}

// ============================================
// INITIALIZATION
// ============================================
document.addEventListener('DOMContentLoaded', () => {
  initParticles();
  initSocket();

  // Focus name input
  setTimeout(() => Elements.playerName.focus(), 500);

  console.log('Trivia Blitz client initialized');
});
