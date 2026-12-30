/* =========================================================
   數字急轉彎 7 ATE 9 — UI 互動、Web Audio 音效、儲存與教師專區
   ========================================================= */

(() => {
  const E = window.SevenAteNineEngine;
  const O = window.OnlineRoomClient;

  const STORAGE_PROGRESS_KEY = 'mathgames_7ate9_progress_v1';
  const STORAGE_TEACHER_PIN_KEY = 'mathgames_7ate9_teacher_pin_v2';
  const DEFAULT_TEACHER_PIN = 'thjh1234';

  // -------------------- 狀態 --------------------
  let progress = loadProgress();
  let soundEnabled = true;
  let demoMode = false; // 教師示範模式（關閉教師視窗或重整後可維持，也可隨時關閉）
  let currentGame = null;
  let soloTimerHandle = null;
  let soloPenaltyHandle = null;
  let soloShowHint = true;
  let vsCountdownHandle = null;
  let vsAcceptInput = false;

  // 多人連線預設開局設定
  const onlineDefaults = {
    difficulty: 'standard', // 'easy' | 'standard'
    cardsPerPlayer: 25,     // 25 | 35
    showWheel: false
  };

  // 教師演示器狀態
  const teacherDemo = { num: 9, mod: 3 };

  // -------------------- Web Audio 合成音效 --------------------
  let audioCtx = null;
  function getAudioCtx() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, duration = 0.09, type = 'triangle', gainVal = 0.14, delay = 0) {
    if (!soundEnabled) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  const SFX = {
    play() {
      playTone(520, 0.07, 'triangle', 0.16, 0);
      playTone(760, 0.09, 'sine', 0.14, 0.045);
    },
    draw() {
      playTone(340, 0.06, 'sine', 0.12, 0);
      playTone(430, 0.06, 'sine', 0.10, 0.04);
    },
    wrong() {
      playTone(210, 0.11, 'sawtooth', 0.09, 0);
      playTone(170, 0.14, 'sawtooth', 0.08, 0.07);
    },
    beep(high = false) {
      playTone(high ? 880 : 440, high ? 0.2 : 0.1, 'triangle', 0.15, 0);
    },
    win() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        playTone(f, 0.18, 'triangle', 0.16, i * 0.09);
      });
    },
    deadlock() {
      playTone(392, 0.1, 'sine', 0.12, 0);
      playTone(494, 0.12, 'sine', 0.12, 0.08);
    }
  };

  // -------------------- 本地儲存 --------------------
  function defaultProgress() {
    return {
      clearedLevels: {}, // { 1: { bestSec: 25, stamp: '...' } }
      vsWins: { p1: 0, p2: 0 }
    };
  }

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_PROGRESS_KEY);
      if (!raw) return defaultProgress();
      const parsed = JSON.parse(raw);
      return {
        clearedLevels: parsed.clearedLevels || {},
        vsWins: parsed.vsWins || { p1: 0, p2: 0 }
      };
    } catch {
      return defaultProgress();
    }
  }

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(progress));
    } catch { /* ignore quota error */ }
  }

  function getTeacherPin() {
    try {
      return localStorage.getItem(STORAGE_TEACHER_PIN_KEY) || DEFAULT_TEACHER_PIN;
    } catch {
      return DEFAULT_TEACHER_PIN;
    }
  }

  function setTeacherPin(pin) {
    try {
      localStorage.setItem(STORAGE_TEACHER_PIN_KEY, pin);
    } catch { /* ignore */ }
  }

  function clearStudentProgress() {
    progress = defaultProgress();
    saveProgress();
    updateLobbyUI();
    renderStampsModal();
  }

  // -------------------- DOM 參考 --------------------
  const $ = id => document.getElementById(id);

  const topBar = $('top-bar');
  const viewLobby = $('view-lobby');
  const viewSolo = $('view-solo');
  const viewOnlineLobby = $('view-online-lobby');
  const viewOnlineTable = $('view-online-table');

  const btnHome = $('btn-home');
  const btnSound = $('btn-sound');
  const btnOtSound = $('btn-ot-sound');

  // -------------------- 多人連線狀態 --------------------
  const onlineLocal = {
    active: false,
    roundNumLoaded: 0,
    hand: [],
    drawPile: [],
    cooldownUntil: 0,
    penaltyUntil: 0,
    consecutiveWrong: 0,
    penaltyHandle: null,
    busy: false,
    lastDeadlockSeq: 0,
    lastWinnerRoundShown: 0,
    countdownHandle: null,
    acceptInput: false,
    lastNeedsDeadlock: null,
    feedbackTimer: null
  };

  // -------------------- 牌面與循環數軸渲染 --------------------
  function createCardElement(card, { isCenter = false, isHand = false, highlight = false, onPress = null } = {}) {
    const el = document.createElement(isHand ? 'button' : 'div');
    if (isHand) el.type = 'button';
    el.className = `play-card mod-${card.mod}` +
      (isCenter ? ' center-card' : '') +
      (isHand ? ' hand-card' : '') +
      (highlight ? ' hint-glow' : '');
    el.dataset.uid = String(card.uid);

    const ambigCls = (card.num === 6 || card.num === 9) ? ' has-underline' : '';

    el.innerHTML = `
      <span class="card-corner-num tl${ambigCls}">${card.num}</span>
      <span class="card-mod-burst tr">±${card.mod}</span>
      <span class="card-center-num${ambigCls}">${card.num}</span>
      <span class="card-mod-burst bl">±${card.mod}</span>
      <span class="card-corner-num br${ambigCls}">${card.num}</span>
    `;

    if (onPress) {
      el.addEventListener('pointerdown', ev => {
        ev.preventDefault();
        onPress(el);
      });
    }
    return el;
  }

  function renderNumberWheel(container, centerCard, { compact = false } = {}) {
    if (!container || !centerCard) return;
    const targets = E.getValidTargets(centerCard);
    container.innerHTML = '';
    for (let n = 1; n <= 10; n++) {
      const node = document.createElement('span');
      node.className = 'wheel-node';
      if (n === centerCard.num) node.classList.add('is-current');
      if (targets.includes(n)) node.classList.add('is-target');
      node.textContent = String(n);
      container.appendChild(node);
    }
    if (!compact) {
      const note = document.createElement('div');
      note.className = 'wheel-loop-note';
      note.textContent = '10 的下一個是 1，1 的上一個是 10（首尾循環）';
      container.appendChild(note);
    }
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // -------------------- 視圖切換 --------------------
  function showView(name) {
    stopTimers();
    viewLobby.classList.toggle('hidden', name !== 'lobby');
    viewSolo.classList.toggle('hidden', name !== 'solo');
    viewOnlineLobby.classList.toggle('hidden', name !== 'online-lobby');
    viewOnlineTable.classList.toggle('hidden', name !== 'online-table');

    topBar.classList.toggle('hidden', name === 'online-table');
    btnHome.classList.toggle('hidden', name === 'lobby' || name === 'online-lobby');

    if (name === 'lobby') {
      currentGame = null;
      updateLobbyUI();
    }
  }

  function stopTimers() {
    if (soloTimerHandle) {
      clearInterval(soloTimerHandle);
      soloTimerHandle = null;
    }
    clearPenaltyOverlay('solo');
    clearPenaltyOverlay('online');
    if (vsCountdownHandle) {
      clearInterval(vsCountdownHandle);
      vsCountdownHandle = null;
    }
    if (onlineLocal.countdownHandle) {
      clearInterval(onlineLocal.countdownHandle);
      onlineLocal.countdownHandle = null;
    }
  }

  // -------------------- 防亂按 10 秒倒數鎖定遮罩 --------------------
  function clearPenaltyOverlay(mode) {
    if (mode === 'solo') {
      if (soloPenaltyHandle) {
        clearInterval(soloPenaltyHandle);
        soloPenaltyHandle = null;
      }
      const ov = $('solo-penalty-overlay');
      if (ov) ov.classList.add('hidden');
    } else {
      if (onlineLocal.penaltyHandle) {
        clearInterval(onlineLocal.penaltyHandle);
        onlineLocal.penaltyHandle = null;
      }
      onlineLocal.penaltyUntil = 0;
      const ov = $('ot-penalty-overlay');
      if (ov) ov.classList.add('hidden');
    }
  }

  function startPenaltyOverlay(mode, penaltyUntil, durationMs = E.MISPLAY_PENALTY_MS || 10000) {
    const isSolo = mode === 'solo';
    clearPenaltyOverlay(mode);
    if (!isSolo) onlineLocal.penaltyUntil = penaltyUntil;

    const overlay = $(isSolo ? 'solo-penalty-overlay' : 'ot-penalty-overlay');
    const secEl = $(isSolo ? 'solo-penalty-sec' : 'ot-penalty-sec');
    const barEl = $(isSolo ? 'solo-penalty-bar' : 'ot-penalty-bar');
    if (!overlay || !secEl || !barEl) return;

    const tick = () => {
      const rem = penaltyUntil - Date.now();
      if (rem <= 0) {
        clearPenaltyOverlay(mode);
        SFX.beep(true);
        if (isSolo) {
          if (currentGame && currentGame.mode === 'solo' && !currentGame.finished) {
            $('solo-toast').textContent = '✅ 鎖定解除！算清楚後再出牌喔～';
          }
        } else if (onlineLocal.active) {
          setOnlineFeedback('✅ 鎖定解除！現在可以繼續搶牌了');
        }
        return;
      }
      secEl.textContent = String(Math.ceil(rem / 1000));
      barEl.style.width = `${Math.max(0, Math.min(100, (rem / durationMs) * 100))}%`;
    };

    overlay.classList.remove('hidden');
    tick();

    const handle = setInterval(tick, 100);
    if (isSolo) soloPenaltyHandle = handle;
    else onlineLocal.penaltyHandle = handle;
  }

  // -------------------- 大廳渲染 --------------------
  function isLevelUnlocked(levelId) {
    if (demoMode) return true;
    if (levelId === 1) return true;
    return Boolean(progress.clearedLevels[levelId - 1]);
  }

  function updateLobbyUI() {
    const clearedCount = Object.keys(progress.clearedLevels).length;
    $('stamp-badge').textContent = `${clearedCount}/${E.SOLO_LEVELS.length}`;

    const listEl = $('solo-level-list');
    listEl.innerHTML = '';

    E.SOLO_LEVELS.forEach(lvl => {
      const unlocked = isLevelUnlocked(lvl.id);
      const record = progress.clearedLevels[lvl.id];

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'level-item' + (!unlocked ? ' locked' : '') + (record ? ' cleared' : '');

      let badgeHtml = '🔒 未解鎖';
      if (record) {
        badgeHtml = `💮 已過關 (${formatTime(record.bestSec)})`;
      } else if (unlocked) {
        badgeHtml = '▶ 開始';
      }

      btn.innerHTML = `
        <div class="level-info">
          <h4>${lvl.title}</h4>
          <p>${lvl.desc}</p>
        </div>
        <span class="level-status-badge">${badgeHtml}</span>
      `;

      btn.addEventListener('click', () => {
        if (!unlocked) {
          SFX.wrong();
          return;
        }
        startSoloLevel(lvl.id);
      });

      listEl.appendChild(btn);
    });
  }

  // -------------------- 單人暖身模式 --------------------
  function startSoloLevel(levelId) {
    currentGame = E.createSoloGame(levelId);
    soloShowHint = currentGame.config.showWheel || currentGame.config.showFormula;

    $('solo-level-tag').textContent = `第 ${currentGame.config.id} 關`;
    $('solo-level-title').textContent = currentGame.config.shortTitle;
    $('solo-toast').textContent = '點擊下方符合條件的手牌即可出牌！';

    showView('solo');
    renderSoloGame();

    soloTimerHandle = setInterval(() => {
      if (!currentGame || currentGame.finished) return;
      const elapsed = Math.floor((Date.now() - currentGame.startTime) / 1000);
      $('solo-timer').textContent = formatTime(elapsed);
    }, 250);
  }

  function renderSoloGame() {
    const state = currentGame;
    if (!state || state.mode !== 'solo') return;
    const player = state.players[0];

    $('solo-remaining').textContent = String(E.getRemainingCount(player));
    const elapsed = Math.floor((Date.now() - state.startTime) / 1000);
    $('solo-timer').textContent = formatTime(elapsed);
    $('btn-solo-hint-toggle').textContent = `💡 提示：${soloShowHint ? '開' : '關'}`;

    // 中央牌
    const centerSlot = $('solo-center-card');
    centerSlot.innerHTML = '';
    centerSlot.appendChild(createCardElement(state.centerCard, { isCenter: true }));

    // 算式提示 & 循環數軸
    const targets = E.getValidTargets(state.centerCard);
    const formulaEl = $('solo-formula-hint');
    if (soloShowHint && (state.config.showFormula || state.config.id <= 2)) {
      formulaEl.textContent = `${state.centerCard.num} ± ${state.centerCard.mod} → 可接 ${targets[0]} 或 ${targets[1]}`;
    } else {
      formulaEl.textContent = '';
    }

    const wheelWrap = $('solo-wheel-wrap');
    wheelWrap.classList.toggle('hidden', !soloShowHint);
    if (soloShowHint) {
      renderNumberWheel($('solo-wheel'), state.centerCard);
    }

    // 玩家手牌（預設 7 張、8/9 張自動微調寬度）
    const handEl = $('solo-hand');
    handEl.innerHTML = '';
    handEl.classList.remove('hand-8', 'hand-9');
    if (player.hand.length === 8) handEl.classList.add('hand-8');
    if (player.hand.length >= 9) handEl.classList.add('hand-9');
    const hasPlayable = E.hasPlayableCard(player.hand, state.centerCard);

    player.hand.forEach(card => {
      const highlight = soloShowHint && state.config.id === 1 && E.canPlayCard(card, state.centerCard);
      const cardEl = createCardElement(card, {
        isHand: true,
        highlight,
        onPress: el => handleSoloPlayCard(card.uid, el)
      });
      handEl.appendChild(cardEl);
    });

    // 個人牌堆按鈕
    const pileBtn = $('solo-draw-pile');
    $('solo-pile-count').textContent = String(player.drawPile.length);
    pileBtn.disabled = player.drawPile.length === 0;
    pileBtn.classList.toggle('pulse-suggest', !hasPlayable && player.drawPile.length > 0);
  }

  function handleSoloPlayCard(cardUid, el) {
    if (!currentGame || currentGame.mode !== 'solo' || currentGame.finished) return;
    const res = E.attemptPlayCard(currentGame, 0, cardUid);

    if (!res.ok) {
      if (res.reason === 'penalty_triggered') {
        SFX.wrong();
        el.classList.remove('shake');
        void el.offsetWidth;
        el.classList.add('shake');
        $('solo-toast').textContent = '⏸️ 連續出錯 3 次，暫停出牌 10 秒！先冷靜看中央牌再算喔。';
        startPenaltyOverlay('solo', res.penaltyUntil, res.durationMs);
      } else if (res.reason === 'mismatch') {
        SFX.wrong();
        el.classList.remove('shake');
        void el.offsetWidth;
        el.classList.add('shake');
        const c = currentGame.centerCard;
        const warn = res.remainingTries === 1
          ? '（⚠️ 再錯 1 次將暫停出牌 10 秒！）'
          : `（再連續錯 ${res.remainingTries} 次將暫停 10 秒）`;
        $('solo-toast').textContent = `這張不對喔！把 ${c.num} 加或減 ${c.mod} ${warn}`;
      }
      return;
    }

    SFX.play();
    if (res.won) {
      finishSoloLevel();
      return;
    }

    $('solo-toast').textContent = res.autoDrew
      ? `漂亮！已出 ${res.playedCard.num}，自動補上 1 張手牌。`
      : `漂亮！已出 ${res.playedCard.num}，快出完囉！`;

    checkAndResolveDeadlock('solo');
    renderSoloGame();
  }

  function handleSoloDraw() {
    if (!currentGame || currentGame.mode !== 'solo' || currentGame.finished) return;
    const res = E.drawExtraCard(currentGame, 0);
    if (!res.ok) {
      SFX.wrong();
      if (res.reason === 'max_hand_has_playable') {
        $('solo-toast').textContent = '手牌已達 9 張上限，而且手上已經有可以出的牌囉！仔細找找看～';
      }
      return;
    }
    SFX.draw();
    $('solo-toast').textContent = res.action === 'swap'
      ? '手牌已滿 9 張且無牌可接，已幫你換一張新牌！'
      : `多抽了一張牌（目前手牌 ${currentGame.players[0].hand.length} 張）。`;
    checkAndResolveDeadlock('solo');
    renderSoloGame();
  }

  function finishSoloLevel() {
    stopTimers();
    SFX.win();
    const state = currentGame;
    const elapsed = Math.max(1, Math.floor((Date.now() - state.startTime) / 1000));
    const lvl = state.config;

    const prev = progress.clearedLevels[lvl.id];
    const bestSec = prev ? Math.min(prev.bestSec, elapsed) : elapsed;
    progress.clearedLevels[lvl.id] = { bestSec, stamp: lvl.stampText };
    saveProgress();
    renderSoloGame();

    const hasNext = lvl.id < E.SOLO_LEVELS.length;
    const actions = [
      { label: '🔄 再練一次', cls: 'pill-btn', onClick: () => { closeModal('modal-victory'); startSoloLevel(lvl.id); } },
      hasNext
        ? { label: `➡ 挑戰第 ${lvl.id + 1} 關`, cls: 'primary-btn', onClick: () => { closeModal('modal-victory'); startSoloLevel(lvl.id + 1); } }
        : { label: '🌐 前往多人連線牌桌', cls: 'primary-btn', onClick: () => { closeModal('modal-victory'); showView('lobby'); } }
    ];

    openVictoryModal({
      stampText: lvl.stampText,
      title: `🎉 ${lvl.title} 過關！`,
      desc: `用時 ${formatTime(elapsed)}（最佳紀錄 ${formatTime(bestSec)}），已蓋上「${lvl.stampText}」認證章！`,
      actions
    });
  }

  // -------------------- 雙人面對面對戰模式 --------------------
  function startVersusGame() {
    currentGame = E.createVersusGame(vsConfig);
    vsAcceptInput = false;

    const diffLabel = vsConfig.difficulty === 'easy' ? '簡易 ±1~2' : '標準 ±1~3';
    $('vs-mode-chip').textContent = `${diffLabel}・${vsConfig.cardsPerPlayer}張`;
    $('vs-live-score').textContent = `橘 ${progress.vsWins.p1} : ${progress.vsWins.p2} 藍`;
    $('vs-p1-msg').textContent = '準備搶牌！';
    $('vs-p2-msg').textContent = '準備搶牌！';

    showView('versus');
    renderVersusGame();
    runVersusCountdown();
  }

  function runVersusCountdown() {
    const overlay = $('vs-countdown-overlay');
    const numEl = $('vs-countdown-num');
    overlay.classList.remove('hidden');

    let count = 3;
    numEl.textContent = String(count);
    SFX.beep(false);

    vsCountdownHandle = setInterval(() => {
      count -= 1;
      if (count > 0) {
        numEl.textContent = String(count);
        SFX.beep(false);
      } else if (count === 0) {
        numEl.textContent = 'GO!';
        SFX.beep(true);
      } else {
        clearInterval(vsCountdownHandle);
        vsCountdownHandle = null;
        overlay.classList.add('hidden');
        vsAcceptInput = true;
        if (currentGame) {
          currentGame.startTime = Date.now();
          checkAndResolveDeadlock('versus');
          renderVersusGame();
        }
      }
    }, 650);
  }

  function renderVersusGame() {
    const state = currentGame;
    if (!state || state.mode !== 'versus') return;

    // 雙向同步中央牌（上方藍隊旋轉 180° 正看、下方橘隊 0° 正看）
    const centerSlotP1 = $('vs-center-card-p1');
    const centerSlotP2 = $('vs-center-card-p2');
    centerSlotP1.innerHTML = '';
    centerSlotP2.innerHTML = '';
    centerSlotP1.appendChild(createCardElement(state.centerCard, { isCenter: true }));
    centerSlotP2.appendChild(createCardElement(state.centerCard, { isCenter: true }));

    // 選擇性 1～10 雙向數軸
    const showW = state.settings.showWheel;
    const wl = $('vs-wheel-left');
    const wr = $('vs-wheel-right');
    wl.classList.toggle('hidden', !showW);
    wr.classList.toggle('hidden', !showW);
    if (showW) {
      renderNumberWheel(wl, state.centerCard, { compact: true });
      renderNumberWheel(wr, state.centerCard, { compact: true });
    }

    // 渲染兩位玩家
    [0, 1].forEach(pIdx => {
      const player = state.players[pIdx];
      const prefix = pIdx === 0 ? 'vs-p1' : 'vs-p2';
      $(`${prefix}-remaining`).textContent = String(E.getRemainingCount(player));
      $(`${prefix}-pile-count`).textContent = String(player.drawPile.length);

      const handEl = $(`${prefix}-hand`);
      handEl.innerHTML = '';
      handEl.classList.remove('hand-6', 'hand-7');
      if (player.hand.length === 6) handEl.classList.add('hand-6');
      if (player.hand.length >= 7) handEl.classList.add('hand-7');

      player.hand.forEach(card => {
        const cardEl = createCardElement(card, {
          isHand: true,
          onPress: el => handleVersusPlayCard(pIdx, card.uid, el)
        });
        handEl.appendChild(cardEl);
      });

      const drawBtn = $(`${prefix}-draw`);
      const hasPlayable = E.hasPlayableCard(player.hand, state.centerCard);
      drawBtn.disabled = player.drawPile.length === 0;
      drawBtn.classList.toggle('pulse-suggest', vsAcceptInput && !hasPlayable && player.drawPile.length > 0);
    });
  }

  function handleVersusPlayCard(playerIdx, cardUid, el) {
    if (!currentGame || currentGame.mode !== 'versus' || !vsAcceptInput || currentGame.finished) return;
    const msgEl = $(playerIdx === 0 ? 'vs-p1-msg' : 'vs-p2-msg');
    const res = E.attemptPlayCard(currentGame, playerIdx, cardUid);

    if (!res.ok) {
      if (res.reason === 'mismatch') {
        SFX.wrong();
        el.classList.remove('shake');
        void el.offsetWidth;
        el.classList.add('shake');
        msgEl.textContent = '不合喔！再算一次';
      }
      return;
    }

    SFX.play();
    msgEl.textContent = `搶出 ${res.playedCard.num}！`;

    if (res.won) {
      finishVersusGame(playerIdx);
      return;
    }

    checkAndResolveDeadlock('versus');
    renderVersusGame();
  }

  function handleVersusDraw(playerIdx) {
    if (!currentGame || currentGame.mode !== 'versus' || !vsAcceptInput || currentGame.finished) return;
    const msgEl = $(playerIdx === 0 ? 'vs-p1-msg' : 'vs-p2-msg');
    const res = E.drawExtraCard(currentGame, playerIdx);

    if (!res.ok) {
      SFX.wrong();
      if (res.reason === 'max_hand_has_playable') {
        msgEl.textContent = '已滿 7 張，手上有牌可出！';
      }
      return;
    }

    SFX.draw();
    msgEl.textContent = res.action === 'swap' ? '換了 1 張新牌' : '多抽 1 張！';
    checkAndResolveDeadlock('versus');
    renderVersusGame();
  }

  function finishVersusGame(winnerIdx) {
    vsAcceptInput = false;
    SFX.win();

    if (winnerIdx === 0) progress.vsWins.p1 += 1;
    else progress.vsWins.p2 += 1;
    saveProgress();

    $('vs-live-score').textContent = `橘 ${progress.vsWins.p1} : ${progress.vsWins.p2} 藍`;
    renderVersusGame();

    const winnerName = winnerIdx === 0 ? '下方橘隊' : '上方藍隊';
    const elapsed = Math.max(1, Math.floor((Date.now() - currentGame.startTime) / 1000));

    openVictoryModal({
      stampText: `${winnerName}勝`,
      title: `🏆 ${winnerName} 率先出完獲勝！`,
      desc: `本局用時 ${formatTime(elapsed)}！目前累計比數：下方橘隊 ${progress.vsWins.p1} 勝 ｜ 上方藍隊 ${progress.vsWins.p2} 勝。`,
      actions: [
        { label: '↩ 回首頁', cls: 'pill-btn', onClick: () => { closeModal('modal-victory'); showView('lobby'); } },
        { label: '⚡ 再來一局', cls: 'primary-btn', onClick: () => { closeModal('modal-victory'); startVersusGame(); } }
      ]
    });
  }

  // -------------------- 死局自動偵測與解除 --------------------
  function checkAndResolveDeadlock(mode) {
    if (!currentGame || currentGame.finished) return;
    if (!E.isDeadlock(currentGame)) return;

    const newCard = E.resolveDeadlock(currentGame);
    SFX.deadlock();

    if (mode === 'solo') {
      $('solo-toast').textContent = `牌堆已空且手牌無解 → 系統自動翻新中央牌（${newCard.num} ±${newCard.mod}）！`;
    } else {
      const toast = $('vs-center-toast');
      toast.textContent = '雙方無牌可出 → 自動翻新中央牌！';
      toast.classList.add('show');
      setTimeout(() => toast.classList.remove('show'), 2200);
    }
  }

  // -------------------- 彈出視窗 --------------------
  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
    if (id === 'modal-teacher') {
      lockTeacherModal();
    }
  }

  function openVictoryModal({ stampText, title, desc, actions }) {
    $('victory-stamp-text').textContent = stampText;
    $('victory-title').textContent = title;
    $('victory-desc').textContent = desc;

    const actionsEl = $('victory-actions');
    actionsEl.innerHTML = '';
    actions.forEach(act => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = act.cls;
      b.textContent = act.label;
      b.addEventListener('click', act.onClick);
      actionsEl.appendChild(b);
    });

    openModal('modal-victory');
  }

  // -------------------- 集章冊 --------------------
  function renderStampsModal() {
    const grid = $('stamps-grid');
    grid.innerHTML = '';

    E.SOLO_LEVELS.forEach(lvl => {
      const rec = progress.clearedLevels[lvl.id];
      const card = document.createElement('div');
      card.className = 'stamp-card' + (rec ? ' earned' : '');
      card.innerHTML = `
        <div class="stamp-circle-sm">${rec ? lvl.stampText : '未蓋章'}</div>
        <div class="stamp-card-title">第 ${lvl.id} 關｜${lvl.shortTitle}</div>
        <div class="stamp-card-meta">${rec ? `最佳時間 ${formatTime(rec.bestSec)}` : '完成此關即可蓋章'}</div>
      `;
      grid.appendChild(card);
    });

    const cleared = Object.keys(progress.clearedLevels).length;
    $('stamps-summary').textContent =
      `單人認證進度：${cleared} / ${E.SOLO_LEVELS.length} 章（過關即可前往 2～4 人連線牌桌挑戰！）`;
  }

  // -------------------- 教師專區 --------------------
  function lockTeacherModal() {
    $('teacher-lock-view').classList.remove('hidden');
    $('teacher-unlocked-view').classList.add('hidden');
    $('teacher-pin-input').value = '';
    $('teacher-pin-error').classList.add('hidden');
    $('teacher-new-pin').value = '';
    $('teacher-pin-msg').textContent = '';
  }

  function renderTeacherDemo() {
    const numRow = $('teacher-demo-nums');
    const modRow = $('teacher-demo-mods');
    numRow.innerHTML = '';
    modRow.innerHTML = '';

    for (let n = 1; n <= 10; n++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'demo-btn' + (teacherDemo.num === n ? ' active' : '');
      b.textContent = String(n);
      b.addEventListener('click', () => {
        teacherDemo.num = n;
        renderTeacherDemo();
      });
      numRow.appendChild(b);
    }

    [1, 2, 3].forEach(m => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'demo-btn' + (teacherDemo.mod === m ? ' active' : '');
      b.textContent = `±${m}`;
      b.addEventListener('click', () => {
        teacherDemo.mod = m;
        renderTeacherDemo();
      });
      modRow.appendChild(b);
    });

    const sampleCard = { uid: 0, num: teacherDemo.num, mod: teacherDemo.mod };
    const cardSlot = $('teacher-demo-card');
    cardSlot.innerHTML = '';
    cardSlot.appendChild(createCardElement(sampleCard, { isCenter: true }));

    const rawMinus = sampleCard.num - sampleCard.mod;
    const rawPlus = sampleCard.num + sampleCard.mod;
    const [tMinus, tPlus] = E.getValidTargets(sampleCard);

    const minusNote = rawMinus < 1 ? `${sampleCard.num} - ${sampleCard.mod} = ${rawMinus}（小於 1 加 10 → 接 ${tMinus}）` : `${sampleCard.num} - ${sampleCard.mod} = ${tMinus}`;
    const plusNote = rawPlus > 10 ? `${sampleCard.num} + ${sampleCard.mod} = ${rawPlus}（大於 10 減 10 → 接 ${tPlus}）` : `${sampleCard.num} + ${sampleCard.mod} = ${tPlus}`;

    $('teacher-demo-formula').innerHTML = `
      <div>➖ 減法：<strong>${minusNote}</strong></div>
      <div>➕ 加法：<strong>${plusNote}</strong></div>
    `;

    renderNumberWheel($('teacher-demo-wheel'), sampleCard);
  }

  // -------------------- 事件綁定 --------------------
  function bindSegmentedGroup(groupId, onChange) {
    const group = $(groupId);
    group.querySelectorAll('.seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        group.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        onChange(btn.dataset.val);
      });
    });
  }

  function updateSoundIcons() {
    const icon = soundEnabled ? '🔊' : '🔇';
    btnSound.textContent = icon;
    if (btnOtSound) btnOtSound.textContent = icon;
  }

  // ==================== 多人連線牌桌（2～4 人・隱藏手牌） ====================
  function showOnlineEntryError(msg) {
    const el = $('online-entry-error');
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function buildRoomInviteUrl(code) {
    return `${location.origin}${location.pathname}?room=${encodeURIComponent(code)}`;
  }

  function setOnlineFeedback(msg) {
    const el = $('ot-my-feedback');
    if (!el) return;
    el.textContent = msg || '';
    if (onlineLocal.feedbackTimer) clearTimeout(onlineLocal.feedbackTimer);
    if (msg) {
      onlineLocal.feedbackTimer = setTimeout(() => { el.textContent = ''; }, 2200);
    }
  }

  function updateOnlineConnBadge(status) {
    const b1 = $('ol-conn-badge');
    const b2 = $('ot-conn-dot');
    const isOk = status === 'connected';
    const text = isOk ? '🟢 已連線' : (status === 'connecting' ? '🟡 連線中…' : '🟠 重連中…');
    if (b1) {
      b1.textContent = text;
      b1.classList.toggle('reconnecting', !isOk);
    }
    if (b2) {
      b2.textContent = isOk ? '🟢' : '🟠';
      b2.classList.toggle('reconnecting', !isOk);
    }
  }

  function resetOnlineLocalState() {
    onlineLocal.active = false;
    onlineLocal.roundNumLoaded = 0;
    onlineLocal.hand = [];
    onlineLocal.drawPile = [];
    onlineLocal.cooldownUntil = 0;
    onlineLocal.penaltyUntil = 0;
    onlineLocal.consecutiveWrong = 0;
    onlineLocal.busy = false;
    onlineLocal.lastDeadlockSeq = 0;
    onlineLocal.lastWinnerRoundShown = 0;
    onlineLocal.acceptInput = false;
    onlineLocal.lastNeedsDeadlock = null;
    clearPenaltyOverlay('online');
    if (onlineLocal.countdownHandle) {
      clearInterval(onlineLocal.countdownHandle);
      onlineLocal.countdownHandle = null;
    }
  }

  async function enterOnlineRoom(code, initialPublic) {
    resetOnlineLocalState();
    onlineLocal.active = true;
    showOnlineEntryError('');

    $('ol-room-code').textContent = code;
    $('ot-room-code').textContent = code;
    $('ol-copy-msg').textContent = '';

    const qrWrap = $('ol-qr-wrap');
    qrWrap.innerHTML = '';
    const inviteUrl = buildRoomInviteUrl(code);
    if (window.SimpleQR && typeof window.SimpleQR.toSVG === 'function') {
      qrWrap.innerHTML = window.SimpleQR.toSVG(inviteUrl, { pixelSize: 184 });
    }

    O.subscribeRoom(code, handleOnlinePublicUpdate, updateOnlineConnBadge);
    handleOnlinePublicUpdate(initialPublic);
  }

  async function handleOnlineCreate() {
    const btn = $('btn-online-create');
    btn.disabled = true;
    showOnlineEntryError('');
    try {
      const { code, publicState } = await O.createRoom({
        difficulty: onlineDefaults.difficulty,
        cardsPerPlayer: onlineDefaults.cardsPerPlayer,
        showWheel: onlineDefaults.showWheel
      });
      await enterOnlineRoom(code, publicState);
    } catch (err) {
      SFX.wrong();
      showOnlineEntryError(err.message || '建立牌桌失敗，請確認網路連線。');
    } finally {
      btn.disabled = false;
    }
  }

  async function handleOnlineJoin(explicitCode = null) {
    const code = explicitCode !== null ? String(explicitCode).trim() : $('input-room-code').value.trim();
    const btn = $('btn-online-join');
    btn.disabled = true;
    showOnlineEntryError('');
    try {
      const { code: joinedCode, publicState } = await O.joinRoom(code);
      $('input-room-code').value = '';
      await enterOnlineRoom(joinedCode, publicState);
    } catch (err) {
      SFX.wrong();
      showOnlineEntryError(err.message || '無法加入牌桌，請確認房號。');
    } finally {
      btn.disabled = false;
    }
  }

  async function handleOnlineLeave() {
    closeModal('modal-victory');
    resetOnlineLocalState();
    await O.leaveRoom();
    if (location.search.includes('room=')) {
      try { history.replaceState(null, '', location.pathname); } catch { /* ignore */ }
    }
    showView('lobby');
  }

  function handleOnlinePublicUpdate(pub) {
    if (!onlineLocal.active || !pub || !pub.meta) return;
    const meta = pub.meta;
    const seatsObj = pub.seats || {};
    const mySeat = seatsObj[O.myPlayerId];

    if (!mySeat) {
      resetOnlineLocalState();
      O.disconnect();
      showView('lobby');
      return;
    }

    if (meta.status === 'lobby') {
      closeModal('modal-victory');
      if (viewOnlineLobby.classList.contains('hidden')) showView('online-lobby');
      renderOnlineLobby(pub);
      return;
    }

    if (viewOnlineTable.classList.contains('hidden')) showView('online-table');

    if (meta.roundNum && onlineLocal.roundNumLoaded !== meta.roundNum) {
      onlineLocal.roundNumLoaded = meta.roundNum;
      onlineLocal.lastDeadlockSeq = 0;
      onlineLocal.lastNeedsDeadlock = null;
      onlineLocal.consecutiveWrong = 0;
      onlineLocal.cooldownUntil = 0;
      clearPenaltyOverlay('online');
      onlineLocal.acceptInput = false;
      closeModal('modal-victory');

      O.fetchMyDeck().then(deck => {
        if (!deck || !onlineLocal.active) return;
        onlineLocal.hand = deck.hand;
        onlineLocal.drawPile = deck.drawPile;
        renderOnlineTable(O.getPublicState() || pub);
        checkAndSyncMyDeadlock(O.getPublicState() || pub);
      }).catch(() => {});
    }

    if (meta.status === 'countdown') {
      onlineLocal.acceptInput = false;
      startOnlineCountdown(pub);
    } else if (meta.status === 'playing') {
      $('ot-countdown-overlay').classList.add('hidden');
      if (onlineLocal.countdownHandle) {
        clearInterval(onlineLocal.countdownHandle);
        onlineLocal.countdownHandle = null;
      }
      onlineLocal.acceptInput = true;
    } else if (meta.status === 'finished') {
      onlineLocal.acceptInput = false;
      clearPenaltyOverlay('online');
      $('ot-countdown-overlay').classList.add('hidden');
      if (onlineLocal.lastWinnerRoundShown !== meta.roundNum) {
        onlineLocal.lastWinnerRoundShown = meta.roundNum;
        showOnlineVictoryModal(pub);
      }
    }

    renderOnlineTable(pub);
    checkAndSyncMyDeadlock(pub);
    maybeHostResolveDeadlock(pub);
    maybeAutoWinOnDisconnect(pub);
  }

  function renderOnlineLobby(pub) {
    const meta = pub.meta;
    const isHost = meta.hostId === O.myPlayerId;
    const seats = Object.values(pub.seats || {}).sort((a, b) => a.seatIndex - b.seatIndex);

    $('ol-seat-count').textContent = String(seats.length);

    const grid = $('ol-seats-grid');
    grid.innerHTML = '';
    for (let i = 0; i < O.MAX_SEATS; i++) {
      const seat = seats.find(s => s.seatIndex === i);
      const item = document.createElement('div');
      item.className = 'ol-seat-item' + (seat ? ' occupied' : '');
      if (seat) {
        item.style.borderColor = seat.color;
        const isMe = seat.id === O.myPlayerId;
        const isSeatHost = seat.id === meta.hostId;
        item.innerHTML = `
          <span class="ol-seat-name">${seat.name}</span>
          <div class="ol-seat-tags">
            ${isSeatHost ? '<span class="seat-chip host">👑 房主</span>' : ''}
            ${isMe ? '<span class="seat-chip me">我</span>' : ''}
          </div>
        `;
      } else {
        item.innerHTML = `<span class="sub-hint">空位 ${i + 1}（等待同學掃碼加入）</span>`;
      }
      grid.appendChild(item);
    }

    const syncSeg = (groupId, activeVal) => {
      const g = $(groupId);
      g.querySelectorAll('.seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === String(activeVal));
        btn.disabled = !isHost;
      });
    };
    syncSeg('ol-difficulty-group', meta.difficulty);
    syncSeg('ol-cards-group', meta.cardsPerPlayer);
    syncSeg('ol-wheel-group', meta.showWheel);

    const startBtn = $('btn-ol-start');
    const statusText = $('ol-status-text');
    if (isHost) {
      startBtn.classList.remove('hidden');
      startBtn.disabled = seats.length < 2;
      statusText.textContent = seats.length < 2
        ? '等待至少 2 位玩家入座即可開局…'
        : `目前已有 ${seats.length} 位玩家就緒，房主可隨時發牌！`;
    } else {
      startBtn.classList.add('hidden');
      statusText.textContent = seats.length < 2
        ? '等待其他同學加入…'
        : `已入座（共 ${seats.length} 人），等待房主按「開始發牌」…`;
    }
  }

  function startOnlineCountdown(pub) {
    const overlay = $('ot-countdown-overlay');
    const numEl = $('ot-countdown-num');
    overlay.classList.remove('hidden');
    if (onlineLocal.countdownHandle) return;

    const isHost = pub.meta.hostId === O.myPlayerId;
    let step = 3;
    numEl.textContent = '3';
    SFX.beep(false);

    onlineLocal.countdownHandle = setInterval(() => {
      step -= 1;
      if (step > 0) {
        numEl.textContent = String(step);
        SFX.beep(false);
      } else if (step === 0) {
        numEl.textContent = 'GO!';
        SFX.beep(true);
      } else {
        clearInterval(onlineLocal.countdownHandle);
        onlineLocal.countdownHandle = null;
        overlay.classList.add('hidden');
        onlineLocal.acceptInput = true;
        if (isHost) O.markPlaying().catch(() => {});
        renderOnlineTable(O.getPublicState() || pub);
      }
    }, 650);
  }

  function createOpponentCardBox(seat, { isTop = false } = {}) {
    const presence = O.getSeatPresence(seat);
    const box = document.createElement('div');
    box.className = 'opp-card-box' +
      (isTop ? ' is-top' : '') +
      (presence === 'offline' ? ' is-offline' : '') +
      (presence === 'forfeited' ? ' is-forfeited' : '');
    box.style.borderColor = seat.color;

    const visibleBacks = presence === 'forfeited' ? 0 : Math.min(7, Math.max(0, seat.handCount || 0));
    let backsHtml = '';
    for (let i = 0; i < visibleBacks; i++) {
      backsHtml += '<span class="card-back-mini"></span>';
    }

    let statusBadge = '';
    if (presence === 'forfeited') statusBadge = '<span class="opp-status-badge forfeited">🏳️ 已棄權</span>';
    else if (presence === 'offline') statusBadge = '<span class="opp-status-badge offline">🔴 離線</span>';
    else if (seat.needsDeadlock) statusBadge = '<span class="opp-deadlock-tag">無牌可出</span>';

    box.innerHTML = `
      <div class="opp-head">
        <span>${seat.name}</span>
        ${statusBadge}
      </div>
      <div class="opp-backs" aria-label="對手隱藏手牌">${presence === 'forfeited' ? '<span class="sub-hint">已離桌</span>' : (backsHtml || '<span class="sub-hint">0 張</span>')}</div>
      <div class="opp-remain">${presence === 'forfeited' ? '已棄權' : `剩餘 <strong>${seat.totalRemaining || 0}</strong> 張`}</div>
    `;
    return box;
  }

  function renderOnlineRosterBar(pub) {
    const listEl = $('ot-roster-list');
    if (!listEl || !pub) return;
    const seats = Object.values(pub.seats || {}).sort((a, b) => a.seatIndex - b.seatIndex);
    listEl.innerHTML = '';

    seats.forEach(seat => {
      const presence = O.getSeatPresence(seat);
      const isMe = seat.id === O.myPlayerId;
      const pill = document.createElement('div');
      pill.className = 'roster-pill' +
        (isMe ? ' is-me' : '') +
        (presence === 'offline' ? ' is-offline' : '') +
        (presence === 'forfeited' ? ' is-forfeited' : '');
      pill.style.borderColor = seat.color;

      const statusText = presence === 'forfeited'
        ? '🏳️ 已棄權'
        : (presence === 'offline' ? '🔴 離線' : '🟢 在線');
      const countText = presence === 'forfeited'
        ? ''
        : `・${isMe ? (onlineLocal.hand.length + onlineLocal.drawPile.length) : (seat.totalRemaining || 0)}張`;

      pill.innerHTML = `
        <span>${seat.name}${isMe ? '（我）' : ''}${countText}</span>
        <span class="roster-status ${presence}">${statusText}</span>
      `;
      listEl.appendChild(pill);
    });
  }

  function renderOnlineTable(pub) {
    if (!pub || !pub.meta) return;
    const meta = pub.meta;
    const seats = Object.values(pub.seats || {}).sort((a, b) => a.seatIndex - b.seatIndex);
    const mySeat = seats.find(s => s.id === O.myPlayerId);
    if (!mySeat) return;

    const diffLabel = meta.difficulty === 'easy' ? '簡易 ±1~2' : '標準 ±1~3';
    $('ot-mode-chip').textContent = `${diffLabel}・${meta.cardsPerPlayer}張`;
    $('ot-event-banner').textContent = meta.lastEvent || '搶牌對戰中！';

    renderOnlineRosterBar(pub);

    const myOrderIdx = seats.findIndex(s => s.id === O.myPlayerId);
    const orderedOpps = [];
    for (let offset = 1; offset < seats.length; offset++) {
      orderedOpps.push(seats[(myOrderIdx + offset) % seats.length]);
    }

    const slotTop = $('ot-opp-top');
    const slotLeft = $('ot-opp-left');
    const slotRight = $('ot-opp-right');
    slotTop.innerHTML = '';
    slotLeft.innerHTML = '';
    slotRight.innerHTML = '';

    if (orderedOpps.length === 1) {
      slotTop.appendChild(createOpponentCardBox(orderedOpps[0], { isTop: true }));
    } else if (orderedOpps.length === 2) {
      slotLeft.appendChild(createOpponentCardBox(orderedOpps[0]));
      slotRight.appendChild(createOpponentCardBox(orderedOpps[1]));
    } else if (orderedOpps.length >= 3) {
      slotRight.appendChild(createOpponentCardBox(orderedOpps[0]));
      slotTop.appendChild(createOpponentCardBox(orderedOpps[1], { isTop: true }));
      slotLeft.appendChild(createOpponentCardBox(orderedOpps[2]));
    }

    const centerCard = pub.center && pub.center.card;
    const centerSlot = $('ot-center-card');
    centerSlot.innerHTML = '';
    if (centerCard) {
      centerSlot.appendChild(createCardElement(centerCard, { isCenter: true }));
    }

    const wheelWrap = $('ot-wheel-wrap');
    wheelWrap.classList.toggle('hidden', !meta.showWheel || !centerCard);
    if (meta.showWheel && centerCard) {
      renderNumberWheel(wheelWrap, centerCard, { compact: true });
    }

    $('ot-my-dot').style.background = mySeat.color;
    $('ot-my-name').textContent = `${mySeat.name}（我）`;
    const myRemain = onlineLocal.hand.length + onlineLocal.drawPile.length;
    $('ot-my-remaining').textContent = String(myRemain);
    $('ot-my-pile-count').textContent = String(onlineLocal.drawPile.length);

    const handEl = $('ot-my-hand');
    handEl.innerHTML = '';
    handEl.classList.remove('hand-8', 'hand-9');
    if (onlineLocal.hand.length === 8) handEl.classList.add('hand-8');
    if (onlineLocal.hand.length >= 9) handEl.classList.add('hand-9');

    onlineLocal.hand.forEach(card => {
      const cardEl = createCardElement(card, {
        isHand: true,
        onPress: el => handleOnlinePlayCard(card, el)
      });
      handEl.appendChild(cardEl);
    });

    const drawBtn = $('ot-my-draw');
    const hasPlayable = centerCard ? E.hasPlayableCard(onlineLocal.hand, centerCard) : false;
    drawBtn.disabled = onlineLocal.drawPile.length === 0;
    drawBtn.classList.toggle('pulse-suggest', onlineLocal.acceptInput && !hasPlayable && onlineLocal.drawPile.length > 0);
  }

  function computeMyNeedsDeadlock(centerCard) {
    if (!centerCard) return false;
    if (onlineLocal.hand.length === 0 && onlineLocal.drawPile.length === 0) return false;
    if (E.hasPlayableCard(onlineLocal.hand, centerCard)) return false;
    if (onlineLocal.drawPile.length === 0) return true;
    if (onlineLocal.hand.length >= E.MAX_HAND_SIZE && !E.hasPlayableCard(onlineLocal.drawPile, centerCard)) {
      return true;
    }
    return false;
  }

  function checkAndSyncMyDeadlock(pub) {
    if (!pub || !pub.meta || pub.meta.status !== 'playing') return;
    const centerCard = pub.center && pub.center.card;
    const needs = computeMyNeedsDeadlock(centerCard);
    if (needs !== onlineLocal.lastNeedsDeadlock) {
      onlineLocal.lastNeedsDeadlock = needs;
      O.syncMySeat({
        handCount: onlineLocal.hand.length,
        pileCount: onlineLocal.drawPile.length,
        needsDeadlock: needs
      });
    }
  }

  function maybeHostResolveDeadlock(pub) {
    if (!pub || !pub.meta || pub.meta.status !== 'playing') return;
    if (pub.meta.hostId !== O.myPlayerId) return;
    const seq = (pub.center && pub.center.seq) || 0;
    if (onlineLocal.lastDeadlockSeq === seq) return;

    const onlineSeats = Object.values(pub.seats || {}).filter(s => O.getSeatPresence(s) === 'online');
    if (onlineSeats.length < 2) return;
    if (!onlineSeats.every(s => s.needsDeadlock === true)) return;

    onlineLocal.lastDeadlockSeq = seq;
    setTimeout(() => {
      const latest = O.getPublicState();
      if (!latest || !latest.meta || latest.meta.status !== 'playing') return;
      const latestSeq = (latest.center && latest.center.seq) || 0;
      if (latestSeq !== seq) return;
      const latestOnline = Object.values(latest.seats || {}).filter(s => O.getSeatPresence(s) === 'online');
      if (latestOnline.length >= 2 && latestOnline.every(s => s.needsDeadlock === true)) {
        SFX.deadlock();
        O.hostResolveDeadlock(E).catch(() => {});
      }
    }, 450);
  }

  function maybeAutoWinOnDisconnect(pub) {
    if (!pub || !pub.meta || pub.meta.status !== 'playing') return;
    const allSeats = Object.values(pub.seats || {});
    if (allSeats.length < 2) return;

    const onlineSeats = allSeats.filter(s => O.getSeatPresence(s) === 'online');
    if (onlineSeats.length === 1 && onlineSeats[0].id === O.myPlayerId) {
      if (onlineLocal.lastWinnerRoundShown === pub.meta.roundNum) return;
      onlineLocal.acceptInput = false;
      O.declareWinner(onlineSeats[0], { reason: 'opponent_left' }).catch(() => {});
    }
  }

  async function handleOnlinePlayCard(card, el) {
    const pub = O.getPublicState();
    if (!onlineLocal.active || !onlineLocal.acceptInput || onlineLocal.busy) return;
    if (!pub || !pub.meta || pub.meta.status !== 'playing') return;
    const now = Date.now();
    if (now < onlineLocal.penaltyUntil || now < onlineLocal.cooldownUntil) return;

    const centerCard = pub.center && pub.center.card;
    if (!centerCard || !E.canPlayCard(card, centerCard)) {
      SFX.wrong();
      el.classList.remove('shake');
      void el.offsetWidth;
      el.classList.add('shake');

      const threshold = E.MISPLAY_PENALTY_THRESHOLD || 3;
      const durationMs = E.MISPLAY_PENALTY_MS || 10000;
      onlineLocal.consecutiveWrong += 1;

      if (onlineLocal.consecutiveWrong >= threshold) {
        onlineLocal.consecutiveWrong = 0;
        const until = now + durationMs;
        onlineLocal.cooldownUntil = until;
        setOnlineFeedback('⏸️ 連續出錯太多次，暫停出牌 10 秒！');
        startPenaltyOverlay('online', until, durationMs);
      } else {
        onlineLocal.cooldownUntil = now + 450;
        const left = threshold - onlineLocal.consecutiveWrong;
        const warn = left === 1 ? '（⚠️ 再錯 1 次將暫停 10 秒！）' : `（再連續錯 ${left} 次將暫停 10 秒）`;
        setOnlineFeedback(`不合喔！記得 1～10 首尾循環 ${warn}`);
      }
      return;
    }

    const mySeat = pub.seats && pub.seats[O.myPlayerId];
    if (!mySeat) return;

    onlineLocal.busy = true;
    try {
      const res = await O.attemptAtomicPlay(E, card, mySeat.name);
      if (!res.ok) {
        SFX.wrong();
        setOnlineFeedback(res.reason === 'raced' ? '⚡ 慢了一步！中央牌已被對手搶先換新' : '連線稍有延遲，請再點一次');
        return;
      }

      const idx = onlineLocal.hand.findIndex(c => c.uid === card.uid);
      if (idx !== -1) onlineLocal.hand.splice(idx, 1);
      if (onlineLocal.hand.length < E.BASE_HAND_SIZE && onlineLocal.drawPile.length > 0) {
        onlineLocal.hand.push(onlineLocal.drawPile.pop());
      }

      onlineLocal.consecutiveWrong = 0;
      SFX.play();
      setOnlineFeedback('');

      const remaining = onlineLocal.hand.length + onlineLocal.drawPile.length;
      if (remaining === 0) {
        onlineLocal.acceptInput = false;
        await O.declareWinner(mySeat);
      } else {
        const needs = computeMyNeedsDeadlock(card);
        onlineLocal.lastNeedsDeadlock = needs;
        await O.syncMySeat({
          handCount: onlineLocal.hand.length,
          pileCount: onlineLocal.drawPile.length,
          needsDeadlock: needs
        });
      }
      renderOnlineTable(O.getPublicState() || pub);
    } finally {
      onlineLocal.busy = false;
    }
  }

  function handleOnlineDraw() {
    const pub = O.getPublicState();
    if (!onlineLocal.active || !onlineLocal.acceptInput || onlineLocal.busy) return;
    if (Date.now() < onlineLocal.penaltyUntil) return;
    if (!pub || !pub.meta || pub.meta.status !== 'playing') return;
    if (onlineLocal.drawPile.length === 0) return;

    const centerCard = pub.center && pub.center.card;
    if (onlineLocal.hand.length < E.MAX_HAND_SIZE) {
      onlineLocal.hand.push(onlineLocal.drawPile.pop());
      SFX.draw();
      setOnlineFeedback(`多抽了 1 張（目前手牌 ${onlineLocal.hand.length} 張）`);
    } else if (centerCard && E.hasPlayableCard(onlineLocal.hand, centerCard)) {
      SFX.wrong();
      setOnlineFeedback('手牌已滿 9 張，手上已經有可出的牌囉！');
      return;
    } else {
      const cycled = onlineLocal.hand.shift();
      onlineLocal.drawPile.unshift(cycled);
      onlineLocal.hand.push(onlineLocal.drawPile.pop());
      SFX.draw();
      setOnlineFeedback('已滿 9 張且無牌可接，幫你換了 1 張新牌！');
    }

    const needs = computeMyNeedsDeadlock(centerCard);
    onlineLocal.lastNeedsDeadlock = needs;
    O.syncMySeat({
      handCount: onlineLocal.hand.length,
      pileCount: onlineLocal.drawPile.length,
      needsDeadlock: needs
    });
    renderOnlineTable(pub);
  }

  function showOnlineVictoryModal(pub) {
    SFX.win();
    const meta = pub.meta;
    const isHost = meta.hostId === O.myPlayerId;
    const isWinner = meta.winnerId === O.myPlayerId;
    const isForfeitWin = meta.winReason === 'opponent_left';

    const seats = Object.values(pub.seats || {}).sort((a, b) => (a.totalRemaining || 0) - (b.totalRemaining || 0));
    const onlineCount = seats.filter(s => O.getSeatPresence(s) === 'online').length;
    const standings = seats.map(s => {
      const p = O.getSeatPresence(s);
      const tag = p === 'forfeited' ? '🏳️已棄權' : (p === 'offline' ? '🔴離線' : `剩 ${s.totalRemaining || 0} 張`);
      return `${s.name}（${tag}・累計 ${s.wins || 0} 勝）`;
    }).join(' ｜ ');

    const actions = [
      { label: '↩ 離開牌桌', cls: 'pill-btn', onClick: () => handleOnlineLeave() }
    ];
    if (isHost && onlineCount >= 2) {
      actions.push({
        label: '⚡ 原桌再來一局',
        cls: 'primary-btn',
        onClick: async () => {
          try { await O.startRound(E); } catch (err) { alert(err.message || '開新局失敗'); }
        }
      });
    }

    const titleText = isForfeitWin
      ? `🏆 ${meta.winnerName} 獲勝！（對手已棄權／離線）`
      : `🏆 ${meta.winnerName} 率先出完獲勝！`;

    const suffix = isHost
      ? (onlineCount < 2 ? '（目前在線不足 2 人，請離開牌桌或重新邀人）' : '')
      : (onlineCount >= 2 ? '（等待房主開下一局，或按離開牌桌）' : '');

    openVictoryModal({
      stampText: isWinner ? '本桌冠軍' : `${meta.winnerName}勝`,
      title: titleText,
      desc: `${standings}${suffix}`,
      actions
    });
  }

  function initEvents() {
    btnHome.addEventListener('click', () => showView('lobby'));

    $('btn-solo-restart').addEventListener('click', () => {
      if (currentGame && currentGame.mode === 'solo') startSoloLevel(currentGame.levelId);
    });
    $('btn-solo-hint-toggle').addEventListener('click', () => {
      soloShowHint = !soloShowHint;
      renderSoloGame();
    });

    $('solo-draw-pile').addEventListener('pointerdown', ev => {
      ev.preventDefault();
      handleSoloDraw();
    });

    const toggleSound = () => {
      soundEnabled = !soundEnabled;
      updateSoundIcons();
    };
    btnSound.addEventListener('click', toggleSound);
    if (btnOtSound) btnOtSound.addEventListener('click', toggleSound);

    // 多人連線牌桌事件
    $('btn-online-create').addEventListener('click', handleOnlineCreate);
    $('btn-online-join').addEventListener('click', () => handleOnlineJoin());
    $('input-room-code').addEventListener('keydown', ev => {
      if (ev.key === 'Enter') handleOnlineJoin();
    });

    $('btn-ol-leave').addEventListener('click', handleOnlineLeave);
    $('btn-ot-leave').addEventListener('click', () => {
      if (confirm('確定要棄權並離開這張連線牌桌嗎？')) handleOnlineLeave();
    });

    window.addEventListener('pagehide', () => {
      if (onlineLocal.active) O.leaveRoom({ keepalive: true });
    });

    $('btn-ol-copy-link').addEventListener('click', async () => {
      const code = O.getActiveRoomCode();
      if (!code) return;
      const url = buildRoomInviteUrl(code);
      try {
        await navigator.clipboard.writeText(url);
        $('ol-copy-msg').textContent = '✅ 已複製邀請連結！貼給同學點開即可自動入座。';
      } catch {
        $('ol-copy-msg').textContent = `邀請連結：${url}`;
      }
    });

    const syncHostSetting = patch => {
      const pub = O.getPublicState();
      if (!pub || !pub.meta || pub.meta.hostId !== O.myPlayerId) return;
      const next = {
        difficulty: patch.difficulty !== undefined ? patch.difficulty : pub.meta.difficulty,
        cardsPerPlayer: patch.cardsPerPlayer !== undefined ? patch.cardsPerPlayer : pub.meta.cardsPerPlayer,
        showWheel: patch.showWheel !== undefined ? patch.showWheel : pub.meta.showWheel
      };
      O.updateRoomSettings(next).catch(() => {});
    };

    bindSegmentedGroup('ol-difficulty-group', val => syncHostSetting({ difficulty: val }));
    bindSegmentedGroup('ol-cards-group', val => syncHostSetting({ cardsPerPlayer: Number(val) }));
    bindSegmentedGroup('ol-wheel-group', val => syncHostSetting({ showWheel: val === 'true' }));

    $('btn-ol-start').addEventListener('click', async () => {
      const btn = $('btn-ol-start');
      btn.disabled = true;
      try {
        await O.startRound(E);
      } catch (err) {
        SFX.wrong();
        $('ol-status-text').textContent = err.message || '無法發牌，請稍後再試。';
        btn.disabled = false;
      }
    });

    $('ot-my-draw').addEventListener('pointerdown', ev => {
      ev.preventDefault();
      handleOnlineDraw();
    });

    $('btn-rules').addEventListener('click', () => openModal('modal-rules'));
    $('btn-stamps').addEventListener('click', () => {
      renderStampsModal();
      openModal('modal-stamps');
    });

    $('btn-clear-progress').addEventListener('click', () => {
      if (confirm('確定要清除全部學生的過關集章與雙人勝場紀錄嗎？（教師密碼會保留）')) {
        clearStudentProgress();
      }
    });

    // 教師專區
    $('btn-teacher').addEventListener('click', () => {
      lockTeacherModal();
      openModal('modal-teacher');
      setTimeout(() => $('teacher-pin-input').focus(), 80);
    });

    const tryUnlockTeacher = () => {
      const val = $('teacher-pin-input').value.trim();
      if (val === getTeacherPin()) {
        $('teacher-pin-error').classList.add('hidden');
        $('teacher-lock-view').classList.add('hidden');
        $('teacher-unlocked-view').classList.remove('hidden');
        $('toggle-demo-mode').checked = demoMode;
        renderTeacherDemo();
      } else {
        SFX.wrong();
        $('teacher-pin-error').classList.remove('hidden');
      }
    };

    $('btn-teacher-unlock').addEventListener('click', tryUnlockTeacher);
    $('teacher-pin-input').addEventListener('keydown', ev => {
      if (ev.key === 'Enter') tryUnlockTeacher();
    });

    $('toggle-demo-mode').addEventListener('change', ev => {
      demoMode = ev.target.checked;
      updateLobbyUI();
    });

    $('btn-change-pin').addEventListener('click', () => {
      const nextPin = $('teacher-new-pin').value.trim();
      const msg = $('teacher-pin-msg');
      if (nextPin.length < 4) {
        msg.textContent = '請輸入至少 4 碼的新密碼。';
        return;
      }
      setTeacherPin(nextPin);
      $('teacher-new-pin').value = '';
      msg.textContent = '✅ 教師密碼已更新！';
    });

    $('btn-teacher-clear').addEventListener('click', () => {
      if (confirm('確定清除全部學生紀錄？（教師密碼將保留）')) {
        clearStudentProgress();
        $('teacher-pin-msg').textContent = '已清除全部學生紀錄。';
      }
    });

    // 關閉彈窗按鈕與點擊背景關閉
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', ev => {
        if (ev.target === backdrop && backdrop.id !== 'modal-victory') {
          closeModal(backdrop.id);
        }
      });
    });
  }

  // -------------------- PWA Service Worker 註冊 --------------------
  function registerSW() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // -------------------- 啟動 --------------------
  initEvents();
  updateSoundIcons();
  updateLobbyUI();
  registerSW();

  const roomParam = new URLSearchParams(location.search).get('room');
  if (roomParam && /^\d{4}$/.test(roomParam.trim())) {
    handleOnlineJoin(roomParam.trim());
  }
})();
