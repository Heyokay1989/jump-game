document.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const overlayTitle = document.getElementById('overlayTitle');
  const overlayText = document.getElementById('overlayText');
  const startButton = document.getElementById('startButton');
  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best');
  const levelEl = document.getElementById('level');
  const levelSelectPanel = document.getElementById('levelSelect');
  const levelGrid = document.getElementById('levelGrid');
  const levelSelectBtn = document.getElementById('levelSelectBtn');
  const closeLevelBtn = document.getElementById('closeLevelBtn');
  const skinButtons = Array.from(document.querySelectorAll('.skin-btn'));

  const gravity = 0.42;
  let score = 0;
  let best = Number(localStorage.getItem('jumpBest') || 0);
  let gameRunning = false;
  let gameOver = false;
  let cameraY = 0;
  let player;
  let currentPlatform;
  let nextPlatform;
  let platforms = [];
  let lastTime = 0;
  let audioContext;
  let moveInput = 0;
  let failThresholdY = 0;
  let lastJumpTime = 0;
  let canJump = true;
  let jumpCharge = 0;
  let selectedSkin = 'block';
  let currentLevel = 1;
  let levelScore = 0;
  let levelStartScore = 0;
  let nextAction = 'restart';
  let completedLevels = new Set(JSON.parse(localStorage.getItem('jumpCompleted') || '[]'));

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function getLevelTarget() {
    return Math.round(8 + Math.sqrt(currentLevel - 1) * 2.4);
  }

  function getMaxUnlocked() {
    if (completedLevels.size === 0) return 1;
    return Math.min(50, Math.max(...completedLevels) + 1);
  }

  function saveCompletedLevel(n) {
    completedLevels.add(n);
    localStorage.setItem('jumpCompleted', JSON.stringify([...completedLevels]));
  }

  function renderLevelGrid() {
    const maxUnlocked = getMaxUnlocked();
    levelGrid.innerHTML = '';
    for (let i = 1; i <= 50; i++) {
      const done = completedLevels.has(i);
      const avail = i <= maxUnlocked;
      const btn = document.createElement('button');
      btn.className = 'level-cell ' + (done ? 'done' : avail ? 'available' : 'locked');
      btn.innerHTML = `<span class="cell-num">${i}</span><span class="cell-mark">${done ? '✓' : avail ? '▶' : '—'}</span>`;
      btn.disabled = !avail;
      if (avail) btn.addEventListener('click', () => startLevel(i));
      levelGrid.appendChild(btn);
    }
  }

  function openLevelSelect() {
    renderLevelGrid();
    levelSelectPanel.classList.remove('hidden');
  }

  function closeLevelSelect() {
    levelSelectPanel.classList.add('hidden');
  }

  function startLevel(n) {
    score = 0;
    levelStartScore = 0;
    currentLevel = n;
    nextAction = 'restart';
    gameOver = false;
    gameRunning = false;
    closeLevelSelect();
    setupLevel();
    updateHud();
    startGame();
  }

  function ensureAudio() {
    if (!audioContext) {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioContext.state === 'suspended') {
      audioContext.resume();
    }
  }

  function playTone(frequency, duration, type = 'sine', volume = 0.04) {
    ensureAudio();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    gain.gain.value = volume;
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + duration);
    oscillator.stop(audioContext.currentTime + duration);
  }

  function playVictory() {
    ensureAudio();
    [523, 659, 784, 1047, 784, 1047].forEach((freq, i) => {
      setTimeout(() => playTone(freq, 0.2, 'triangle', 0.06), i * 110);
    });
  }

  function showOverlay(title, text, buttonText = '开始游戏') {
    overlayTitle.textContent = title;
    overlayText.textContent = text;
    startButton.textContent = buttonText;
    overlay.classList.remove('hidden');
  }

  function hideOverlay() {
    overlay.classList.add('hidden');
  }

  function updateHud() {
    scoreEl.textContent = score;
    bestEl.textContent = best;
    levelEl.textContent = currentLevel;
  }

  function createPlatform(x, y, width = 100, hazard = false) {
    return {
      x,
      y,
      width,
      height: 14,
      hazard,
      goal: false,
      moveDirection: 0,
      moveSpeed: 0
    };
  }

  function tryPlaceHazard(mainX, mainY, mainWidth) {
    const hWidth = 40 + Math.floor(Math.random() * 25);
    const minGap = 16;
    const hy = mainY + (Math.random() * 44 - 16);
    const startRight = Math.random() > 0.5;
    for (let flip = 0; flip < 2; flip++) {
      const goRight = startRight !== (flip === 1);
      const rawHx = goRight
        ? mainX + mainWidth + minGap + Math.random() * 32
        : mainX - hWidth - minGap - Math.random() * 32;
      const hx = clamp(rawHx, 12, canvas.width - hWidth - 12);
      if (hx + hWidth + minGap <= mainX || hx >= mainX + mainWidth + minGap) {
        platforms.push(createPlatform(hx, hy, hWidth, true));
        return;
      }
    }
  }

  function createNextPlatform(previousPlatform) {
    const t = Math.min(1, (currentLevel - 1) / 49);

    const baseWidth = Math.round(80 - t * 42);
    const width = clamp(baseWidth + Math.floor(Math.random() * 24 - 12), 36, 90);

    const baseGap = 100 + t * 68;
    const gap = baseGap + (Math.random() * 26 - 13);

    const baseScatter = 68 + t * 60;
    const sideOffset = (Math.random() > 0.5 ? 1 : -1) * (baseScatter + Math.random() * 40);

    const x = clamp(previousPlatform.x + sideOffset, 12, canvas.width - width - 12);
    const y = previousPlatform.y - gap;
    const isGoal = levelScore === getLevelTarget() - 1;
    const platform = createPlatform(x, y, width, false);
    platform.goal = isGoal;

    if (!isGoal) {
      const moveProb = Math.min(0.75, 0.12 + t * 0.63);
      if (Math.random() < moveProb) {
        platform.moveDirection = Math.random() > 0.5 ? 1 : -1;
        platform.moveSpeed = 36 + t * 104;
      }
      const hazardProb = Math.min(0.58, 0.10 + t * 0.48);
      if (Math.random() < hazardProb) {
        tryPlaceHazard(x, y, width);
      }
    }
    return platform;
  }

  function setupLevel() {
    levelScore = 0;
    cameraY = 0;
    moveInput = 0;
    lastJumpTime = 0;
    canJump = true;
    jumpCharge = 0;
    lastTime = 0;
    platforms = [];
    const startPlatform = createPlatform(150, canvas.height - 88, 120, false);
    failThresholdY = startPlatform.y + 280;
    const secondPlatform = createNextPlatform(startPlatform);
    platforms.push(startPlatform, secondPlatform);
    currentPlatform = startPlatform;
    nextPlatform = secondPlatform;
    player = {
      x: startPlatform.x + 18,
      y: startPlatform.y - 32,
      width: 24,
      height: 32,
      vx: 0,
      vy: 0,
      grounded: true
    };
  }

  function resetGame() {
    score = 0;
    levelStartScore = 0;
    currentLevel = 1;
    gameOver = false;
    gameRunning = false;
    setupLevel();
    updateHud();
    showOverlay('准备开始', '点击开始游戏，按左右键移动，按空格跳跃。');
  }

  function startNextLevel() {
    levelStartScore = score;
    currentLevel += 1;
    gameOver = false;
    gameRunning = false;
    setupLevel();
    updateHud();
  }

  function completeLevel() {
    gameRunning = false;
    nextAction = 'nextlevel';
    saveCompletedLevel(currentLevel);
    playVictory();
    const nextTarget = getLevelTarget() + 3;
    showOverlay(
      `第 ${currentLevel} 关通过！`,
      `累计得分 ${score}，第 ${currentLevel + 1} 关需跳 ${nextTarget} 个平台`,
      '下一关'
    );
  }

  function startGame() {
    gameRunning = true;
    gameOver = false;
    hideOverlay();
    lastTime = performance.now();
    playTone(620, 0.12, 'triangle', 0.03);
  }

  function restartGame() {
    resetGame();
    startGame();
  }

  function retryLevel() {
    score = levelStartScore;
    gameOver = false;
    gameRunning = false;
    setupLevel();
    updateHud();
  }

  function landOnPlatform(platform) {
    if (platform === nextPlatform) {
      if (platform.goal) {
        completeLevel();
        return true;
      }
      levelScore += 1;
      currentPlatform = platform;
      failThresholdY = currentPlatform.y + 280;
      score += 1;
      best = Math.max(best, score);
      localStorage.setItem('jumpBest', best);
      updateHud();
      nextPlatform = createNextPlatform(currentPlatform);
      platforms.push(nextPlatform);
      return true;
    }
    return false;
  }

  function jump() {
    ensureAudio();
    if (!gameRunning) {
      startGame();
    }
    if (!gameRunning || !player || !player.grounded || !canJump) {
      return;
    }

    const now = performance.now();
    const interval = now - lastJumpTime;
    const rhythmBonus = interval < 220 ? 1.25 : 1;
    lastJumpTime = now;
    canJump = false;
    jumpCharge = Math.min(1.6, 0.7 + rhythmBonus * 0.35);
    player.grounded = false;
    player.vy = -11.2 * jumpCharge;
    player.vx = moveInput * 1.6;
    playTone(760, 0.1, 'sine', 0.03);
  }

  function endGame(message) {
    gameRunning = false;
    gameOver = true;
    nextAction = 'retry';
    showOverlay('游戏结束', message, '重试');
    playTone(180, 0.4, 'sawtooth', 0.05);
  }

  function isStandingOnPlatform(platform) {
    const bottom = player.y + player.height;
    const platformTop = platform.y;
    const overlapsX = player.x + player.width > platform.x && player.x < platform.x + platform.width;
    return overlapsX && bottom >= platformTop - 4 && bottom <= platformTop + 8;
  }

  function update(delta) {
    if (!gameRunning) {
      return;
    }

    updateHud();

    if (player.grounded) {
      const stillOnPlatform = platforms.some((platform) => isStandingOnPlatform(platform));
      if (!stillOnPlatform) {
        player.grounded = false;
        player.vy = 0;
      } else {
        player.vy = 0;
        player.vx = moveInput * 2.4;
        canJump = true;
      }
    }

    if (!player.grounded) {
      player.vy += gravity;
      if (moveInput !== 0) {
        player.vx = moveInput * 2.4;
      } else {
        player.vx = 0;
      }
    }
    const previousBottom = player.y + player.height;
    player.x += player.vx;
    player.y += player.vy;
    const currentBottom = player.y + player.height;
    cameraY = player.y - canvas.height * 0.35;

    for (const platform of platforms) {
      if (platform.moveDirection) {
        platform.x += platform.moveDirection * platform.moveSpeed * delta;
        if (platform.x < 8) {
          platform.x = 8;
          platform.moveDirection = 1;
        } else if (platform.x + platform.width > canvas.width - 8) {
          platform.x = canvas.width - platform.width - 8;
          platform.moveDirection = -1;
        }
      }
    }

    if (player.x < 0) {
      player.x = 0;
      player.vx = 0;
    }

    if (player.x + player.width > canvas.width) {
      player.x = canvas.width - player.width;
      player.vx = 0;
    }

    if (player.y > failThresholdY) {
      endGame(`本次得分：${score}`);
      return;
    }

    for (const platform of platforms) {
      const bottom = player.y + player.height;
      const platformTop = platform.y;
      const platformBottom = platform.y + platform.height;
      const overlapsX = player.x + player.width > platform.x && player.x < platform.x + platform.width;

      if (!player.grounded && player.vy >= 0 && previousBottom <= platformTop && currentBottom >= platformTop && currentBottom <= platformBottom + 8 && overlapsX) {
        player.y = platform.y - player.height;
        player.vy = 0;
        player.grounded = true;
        player.vx = 0;
        if (platform.hazard) {
          endGame(`踩到危险平台了，得分：${score}`);
          return;
        }
        const scored = landOnPlatform(platform);
        playTone(scored ? 520 + score * 6 : 440, scored ? 0.08 : 0.07, 'square', 0.03);
        break;
      }
    }
  }

  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, canvas.height);
    g.addColorStop(0, '#9be7ff');
    g.addColorStop(1, '#fef3c7');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = 'rgba(255,255,255,.55)';
    for (let i = 0; i < 4; i += 1) {
      const x = 40 + i * 90;
      const y = 80 + (i % 2) * 40;
      ctx.beginPath();
      ctx.arc(x, y, 18, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPlatforms() {
    for (const platform of platforms) {
      const screenY = platform.y - cameraY;
      ctx.fillStyle = platform.goal ? '#facc15'
        : platform.hazard ? '#ef4444'
        : platform === nextPlatform ? '#fb923c'
        : '#3b82f6';
      ctx.fillRect(platform.x, screenY, platform.width, platform.height);
      ctx.fillStyle = 'rgba(255,255,255,.25)';
      ctx.fillRect(platform.x, screenY, platform.width, 5);
      if (platform.goal) {
        const midX = platform.x + platform.width / 2;
        ctx.fillStyle = '#15803d';
        ctx.fillRect(midX - 1, screenY - 30, 2, 30);
        ctx.fillStyle = '#4ade80';
        ctx.beginPath();
        ctx.moveTo(midX + 1, screenY - 30);
        ctx.lineTo(midX + 20, screenY - 22);
        ctx.lineTo(midX + 1, screenY - 14);
        ctx.fill();
      }
    }
  }

  function drawPlayer() {
    const screenY = player.y - cameraY;
    ctx.save();
    if (selectedSkin === 'dog') {
      ctx.fillStyle = '#c97a3a';
      ctx.beginPath();
      ctx.ellipse(player.x + player.width / 2, screenY + 12, 12, 12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5c38b';
      ctx.beginPath();
      ctx.ellipse(player.x + player.width / 2, screenY + 12, 9.5, 9.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.fillRect(player.x + 10, screenY + 10, 2, 2);
      ctx.fillRect(player.x + 14, screenY + 10, 2, 2);
      ctx.fillRect(player.x + 8, screenY + 16, 8, 2);
      ctx.fillRect(player.x + 7, screenY + 18, 10, 2);
      ctx.fillStyle = '#fff';
      ctx.fillRect(player.x + 10, screenY + 6, 2, 2);
      ctx.fillRect(player.x + 14, screenY + 6, 2, 2);
    } else if (selectedSkin === 'cat') {
      ctx.fillStyle = '#f5b041';
      ctx.beginPath();
      ctx.ellipse(player.x + player.width / 2, screenY + 12, 13, 12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f8c471';
      ctx.beginPath();
      ctx.ellipse(player.x + player.width / 2, screenY + 12, 10.5, 9.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.fillRect(player.x + 10, screenY + 10, 2, 2);
      ctx.fillRect(player.x + 14, screenY + 10, 2, 2);
      ctx.fillRect(player.x + 8, screenY + 16, 8, 2);
      ctx.fillStyle = '#f5b041';
      ctx.beginPath();
      ctx.moveTo(player.x + 8, screenY + 6);
      ctx.lineTo(player.x + 2, screenY + 0);
      ctx.lineTo(player.x + 10, screenY + 4);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(player.x + 16, screenY + 6);
      ctx.lineTo(player.x + 22, screenY + 0);
      ctx.lineTo(player.x + 14, screenY + 4);
      ctx.fill();
    } else if (selectedSkin === 'egg') {
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath();
      ctx.ellipse(player.x + player.width / 2, screenY + 12, 11, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(player.x + 9, screenY + 10, 2, 2);
      ctx.fillRect(player.x + 13, screenY + 10, 2, 2);
      ctx.fillRect(player.x + 10, screenY + 16, 4, 2);
      ctx.fillStyle = '#fde68a';
      ctx.fillRect(player.x + 8, screenY + 4, 8, 3);
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(player.x, screenY, player.width, player.height);
      ctx.fillStyle = '#fbbf24';
      ctx.fillRect(player.x + 4, screenY + 6, 6, 8);
      ctx.fillRect(player.x + 14, screenY + 6, 6, 8);
    }
    ctx.restore();
  }

  function draw() {
    drawBackground();
    drawPlatforms();
    drawPlayer();
  }

  function loop(timestamp) {
    if (!lastTime) {
      lastTime = timestamp;
    }
    const delta = (timestamp - lastTime) / 1000;
    lastTime = timestamp;
    update(delta);
    draw();
    requestAnimationFrame(loop);
  }

  skinButtons.forEach((button) => {
    button.addEventListener('click', () => {
      selectedSkin = button.dataset.skin;
      skinButtons.forEach((btn) => btn.classList.toggle('active', btn === button));
    });
  });

  startButton.addEventListener('click', () => {
    if (nextAction === 'nextlevel') {
      nextAction = 'restart';
      startNextLevel();
      startGame();
    } else if (nextAction === 'retry') {
      nextAction = 'restart';
      retryLevel();
      startGame();
    } else {
      restartGame();
    }
  });
  levelSelectBtn.addEventListener('click', openLevelSelect);
  closeLevelBtn.addEventListener('click', closeLevelSelect);
  canvas.addEventListener('pointerdown', () => {
    jump();
  });
  window.addEventListener('keydown', (event) => {
    if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
      event.preventDefault();
      moveInput = -1;
    } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
      event.preventDefault();
      moveInput = 1;
    } else if (event.code === 'Space') {
      event.preventDefault();
      jump();
    }
  });
  window.addEventListener('keyup', (event) => {
    if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
      if (moveInput < 0) {
        moveInput = 0;
      }
    } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
      if (moveInput > 0) {
        moveInput = 0;
      }
    }
  });

  resetGame();
  draw();
  requestAnimationFrame(loop);
});
