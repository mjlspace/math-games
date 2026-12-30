/* =========================================================
   數字急轉彎・乘除進階版 — UI 互動、Web Audio 音效、儲存與教師專區
   ========================================================= */

(() => {
  const E = window.SevenDateNineEngine;
  const O = window.OnlineRoomClient;

  const STORAGE_PROGRESS_KEY = 'mathgames_7date9_adv_progress_v1';
  const STORAGE_TEACHER_PIN_KEY = 'mathgames_7date9_adv_teacher_pin_v1';
  const DEFAULT_TEACHER_PIN = 'thjh1234';

  // -------------------- 狀態 --------------------
  let progress = loadProgress();
  let soundEnabled = true;
  let demoMode = false;
  let currentGame = null;
  let soloTimerHandle = null;
  let soloPenaltyHandle = null;
  let soloShowHint = true;
  let vsCountdownHandle = null;
  let vsAcceptInput = false;

  // 多人連線預設開局設定
  const onlineDefaults = {
    opMode: 'all',       // 'mul' | 'mul_div' | 'all'
    cardsPerPlayer: 25,  // 25 | 35
    showHint: false
  };

  // 教師演示器範例清單
  const TEACHER_DEMO_PRESETS = {
    mul: [
      { type: 'mul', a: 6, b: 7, num: 4 },
      { type: 'mul', a: 4, b: 5, num: 2 },
      { type: 'mul', a: 2, b: 4, num: 8 },
      { type: 'mul', a: 8, b: 9, num: 7 },
      { type: 'mul', a: 7, b: 7, num: 9 }
    ],
    div: [
      { type: 'div', a: 56, b: 7, num: 8 },
      { type: 'div', a: 36, b: 4, num: 9 },
      { type: 'div', a: 42, b: 6, num: 7 },
      { type: 'div', a: 18, b: 3, num: 6 },
      { type: 'div', a: 8, b: 8, num: 1 }
    ],
    rem: [
      { type: 'rem', a: 29, b: 4, num: 7 },
      { type: 'rem', a: 38, b: 5, num: 3 },
      { type: 'rem', a: 50, b: 6, num: 8 },
      { type: 'rem', a: 25, b: 3, num: 1 },
      { type: 'rem', a: 47, b: 8, num: 5 }
    ]
  };

  const teacherDemo = {
    type: 'mul',
    presetIndex: 0
  };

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
      clearedLevels: {},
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

  // -------------------- 牌面與 1～9 目標條渲染 --------------------
  function getRuleCue(type) {
    if (type === 'mul') return '積的十/個位';
    if (type === 'div') return '整除求商';
    return '求商或餘數';
  }

  function createCardElement(card, { isCenter = false, isHand = false, highlight = false, onPress = null } = {}) {
    const el = document.createElement(isHand ? 'button' : 'div');
    if (isHand) el.type = 'button';
    el.className = `play-card type-${card.type}` +
      (isCenter ? ' center-card' : '') +
      (isHand ? ' hand-card' : '') +
      (highlight ? ' hint-glow' : '');
    el.dataset.uid = String(card.uid);

    const ambigCls = (card.num === 6 || card.num === 9) ? ' has-underline' : '';
    const evalInfo = E.evaluateCard(card);
    const typeLabel = E.getCardTypeLabel(card.type);

    if (isCenter) {
      // 中央目標牌：突出大算式，角落保留剛打出的數字與題型
      el.innerHTML = `
        <div class="card-top-row">
          <span class="card-corner-num${ambigCls}">${card.num}</span>
          <span class="card-type-pill">${typeLabel}</span>
        </div>
        <div class="card-expr-plaque">${evalInfo.exprText}</div>
        <div class="card-rule-cue">${getRuleCue(card.type)}</div>
      `;
    } else {
      // 手牌：突出黃色大數字 1～9 方便秒掃配對，下方顯示此牌的算式
      el.innerHTML = `
        <div class="card-top-row">
          <span></span>
          <span class="card-type-pill">${typeLabel}</span>
        </div>
        <span class="card-big-num${ambigCls}">${card.num}</span>
        <div class="card-expr-plaque">${evalInfo.exprText}</div>
      `;
    }

    if (onPress) {
      el.addEventListener('pointerdown', ev => {
        ev.preventDefault();
        onPress(el);
      });
    }
    return el;
  }

  function renderTargetStrip(container, centerCard) {
    if (!container || !centerCard) return;
    const targets = E.getValidTargets(centerCard);
    container.innerHTML = '';
    for (let n = 1; n <= 9; n++) {
      const node = document.createElement('span');
      node.className = 'wheel-node';
      if (targets.includes(n)) node.classList.add('is-target');
      node.textContent = String(n);
      container.appendChild(node);
    }
    const note = document.createElement('div');
    note.className = 'wheel-loop-note';
    note.textContent = '手牌大數字為 1～9（若乘積個位為 0，如 20 只接 2）';
    container.appendChild(note);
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
    soloShowHint = currentGame.config.defaultHint;

    $('solo-level-tag').textContent = `第 ${currentGame.config.id} 關`;
    $('solo-level-title').textContent = currentGame.config.shortTitle;
    $('solo-toast').textContent = '看中央牌的算式，點擊下方符合大數字的手牌即可出牌！';

    showView('solo');
    checkAndResolveDeadlock('solo');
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

    // 算式拆解提示 & 1～9 目標條
    const evalInfo = E.evaluateCard(state.centerCard);
    const formulaEl = $('solo-formula-hint');
    formulaEl.textContent = soloShowHint ? evalInfo.explainText : '';

    const wheelWrap = $('solo-wheel-wrap');
    wheelWrap.classList.toggle('hidden', !soloShowHint);
    if (soloShowHint) {
      renderTargetStrip($('solo-wheel'), state.centerCard);
    }

    // 玩家手牌（預設 7 張、8/9 張自動微調寬度）
    const handEl = $('solo-hand');
    handEl.innerHTML = '';
    handEl.classList.remove('hand-8', 'hand-9');
    if (player.hand.length === 8) handEl.classList.add('hand-8');
    if (player.hand.length >= 9) handEl.classList.add('hand-9');
    const hasPlayable = E.hasPlayableCard(player.hand, state.centerCard);

    player.hand.forEach(card => {
      const highlight = soloShowHint && state.config.highlightPlayable && E.canPlayCard(card, state.centerCard);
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
        $('solo-toast').textContent = '⏸️ 連續出錯 3 次，暫停出牌 10 秒！先冷靜算清楚中央算式喔。';
        startPenaltyOverlay('solo', res.penaltyUntil, res.durationMs);
      } else if (res.reason === 'mismatch') {
        SFX.wrong();
        el.classList.remove('shake');
        void el.offsetWidth;
        el.classList.add('shake');
        const c = currentGame.centerCard;
        const info = E.evaluateCard(c);
        const hintTip = c.type === 'mul'
          ? `再算算看 ${info.exprText} 的十位數或個位數（個位 0 不計）`
          : (c.type === 'div'
            ? `再算算看 ${info.exprText} 的商`
            : `再算算看 ${info.exprText} 的商或餘數`);
        const warn = res.remainingTries === 1
          ? '（⚠️ 再錯 1 次將暫停出牌 10 秒！）'
          : `（再連續錯 ${res.remainingTries} 次將暫停 10 秒）`;
        $('solo-toast').textContent = `這張不對喔！${hintTip} ${warn}`;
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

    const modeMeta = E.VERSUS_MODES[vsConfig.opMode] || E.VERSUS_MODES.all;
    $('vs-mode-chip').textContent = `${modeMeta.chip}・${vsConfig.cardsPerPlayer}張`;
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

    // 雙向同步中央牌（藍隊旋轉 180° 正看、橘隊 0° 正看）
    const centerSlotP1 = $('vs-center-card-p1');
    const centerSlotP2 = $('vs-center-card-p2');
    centerSlotP1.innerHTML = '';
    centerSlotP2.innerHTML = '';
    centerSlotP1.appendChild(createCardElement(state.centerCard, { isCenter: true }));
    centerSlotP2.appendChild(createCardElement(state.centerCard, { isCenter: true }));

    // 選擇性算式拆解提示
    const showH = state.settings.showHint;
    const hl = $('vs-hint-left');
    const hr = $('vs-hint-right');
    hl.classList.toggle('hidden', !showH);
    hr.classList.toggle('hidden', !showH);
    if (showH) {
      const info = E.evaluateCard(state.centerCard);
      const shortHint = `${info.exprText} = ${info.resultText}\n可接：${info.targets.join(' 或 ')}`;
      hl.textContent = shortHint;
      hr.textContent = shortHint;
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
    const info = E.evaluateCard(newCard);
    SFX.deadlock();

    if (mode === 'solo') {
      $('solo-toast').textContent = `目前無牌可接 → 系統自動翻新中央算式（${info.exprText}）！`;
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
    const typeRow = $('teacher-demo-types');
    const presetRow = $('teacher-demo-presets');
    typeRow.innerHTML = '';
    presetRow.innerHTML = '';

    const typeItems = [
      { key: 'mul', label: '🟦 乘法牌' },
      { key: 'div', label: '🟩 整除牌' },
      { key: 'rem', label: '🟥 餘數除法牌' }
    ];

    typeItems.forEach(item => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'demo-btn' + (teacherDemo.type === item.key ? ' active' : '');
      b.textContent = item.label;
      b.addEventListener('click', () => {
        teacherDemo.type = item.key;
        teacherDemo.presetIndex = 0;
        renderTeacherDemo();
      });
      typeRow.appendChild(b);
    });

    const list = TEACHER_DEMO_PRESETS[teacherDemo.type];
    list.forEach((sample, idx) => {
      const info = E.evaluateCard(sample);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'demo-btn' + (teacherDemo.presetIndex === idx ? ' active' : '');
      b.textContent = info.exprText;
      b.addEventListener('click', () => {
        teacherDemo.presetIndex = idx;
        renderTeacherDemo();
      });
      presetRow.appendChild(b);
    });

    const sampleCard = Object.assign({ uid: 0 }, list[teacherDemo.presetIndex]);
    const cardSlot = $('teacher-demo-card');
    cardSlot.innerHTML = '';
    cardSlot.appendChild(createCardElement(sampleCard, { isCenter: true }));

    const evalInfo = E.evaluateCard(sampleCard);
    $('teacher-demo-formula').innerHTML = `
      <div>算式結果：<strong>${evalInfo.exprText} = ${evalInfo.resultText}</strong></div>
      <div>可接手牌大數字：<strong>${evalInfo.targets.join(' 或 ')}</strong></div>
      <div style="font-size:13px;color:var(--text-muted);margin-top:4px;">${evalInfo.explainText}</div>
    `;

    renderTargetStrip($('teacher-demo-wheel'), sampleCard);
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
    const base = `${location.origin}${location.pathname}`;
    return `${base}?room=${encodeURIComponent(code)}`;
  }

  function setOnlineFeedback(msg) {
    const el = $('ot-my-feedback');
    if (!el) return;
    el.textContent = msg || '';
    if (onlineLocal.feedbackTimer) clearTimeout(onlineLocal.feedbackTimer);
    if (msg) {
      onlineLocal.feedbackTimer = setTimeout(() => {
        el.textContent = '';
      }, 2200);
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

    // 渲染離線 QR Code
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
        opMode: onlineDefaults.opMode,
        cardsPerPlayer: onlineDefaults.cardsPerPlayer,
        showHint: onlineDefaults.showHint
      });
      await enterOnlineRoom(code, publicState);
    } catch (err) {
      SFX.wrong();
      showOnlineEntryError(err.message || '建立牌桌失敗，請檢查網路連線。');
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
    // 清除網址列 ?room= 參數避免重整又自動加入
    if (location.search.includes('room=')) {
      try {
        history.replaceState(null, '', location.pathname);
      } catch { /* ignore */ }
    }
    showView('lobby');
  }

  function handleOnlinePublicUpdate(pub) {
    if (!onlineLocal.active || !pub || !pub.meta) return;
    const meta = pub.meta;
    const seatsObj = pub.seats || {};
    const mySeat = seatsObj[O.myPlayerId];

    // 若已不在座位上，回到大廳
    if (!mySeat) {
      resetOnlineLocalState();
      O.disconnect();
      showView('lobby');
      return;
    }

    if (meta.status === 'lobby') {
      closeModal('modal-victory');
      if (viewOnlineLobby.classList.contains('hidden')) {
        showView('online-lobby');
      }
      renderOnlineLobby(pub);
      return;
    }

    // countdown / playing / finished 皆顯示麻將牌桌
    if (viewOnlineTable.classList.contains('hidden')) {
      showView('online-table');
    }

    // 若新局開始且尚未載入自己的私密牌組 → 立刻領取只屬於自己的牌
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

    // 同步設定區顯示（僅房主可點擊修改）
    const syncSeg = (groupId, activeVal) => {
      const g = $(groupId);
      g.querySelectorAll('.seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.val === String(activeVal));
        btn.disabled = !isHost;
      });
    };
    syncSeg('ol-opmode-group', meta.opMode);
    syncSeg('ol-cards-group', meta.cardsPerPlayer);
    syncSeg('ol-hint-group', meta.showHint);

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
    const roundNum = pub.meta.roundNum;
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
        if (isHost) {
          O.markPlaying(roundNum).catch(() => {});
        }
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
    if (presence === 'forfeited') {
      statusBadge = '<span class="opp-status-badge forfeited">🏳️ 已棄權</span>';
    } else if (presence === 'offline') {
      statusBadge = '<span class="opp-status-badge offline">🔴 離線</span>';
    } else if (seat.needsDeadlock) {
      statusBadge = '<span class="opp-deadlock-tag">無牌可出</span>';
    }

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

    const modeMeta = E.VERSUS_MODES[meta.opMode] || E.VERSUS_MODES.all;
    $('ot-mode-chip').textContent = `${modeMeta.chip}・${meta.cardsPerPlayer}張`;
    $('ot-event-banner').textContent = meta.lastEvent || '搶牌對戰中！';

    // 顯目本桌成員狀態列
    renderOnlineRosterBar(pub);

    // 依自己座位順時針排列對手（麻將視角：對家在上、上家在左、下家在右）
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

    // 中央海底公牌
    const centerCard = pub.center && pub.center.card;
    const centerSlot = $('ot-center-card');
    centerSlot.innerHTML = '';
    if (centerCard) {
      centerSlot.appendChild(createCardElement(centerCard, { isCenter: true }));
    }

    const hintEl = $('ot-formula-hint');
    if (meta.showHint && centerCard) {
      hintEl.textContent = E.evaluateCard(centerCard).explainText;
    } else {
      hintEl.textContent = '';
    }

    // 下方：只有自己看得到的手牌與牌堆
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
    const allStuck = onlineSeats.every(s => s.needsDeadlock === true);
    if (!allStuck) return;

    onlineLocal.lastDeadlockSeq = seq;
    setTimeout(() => {
      const latest = O.getPublicState();
      if (!latest || !latest.meta || latest.meta.status !== 'playing') return;
      const latestSeq = (latest.center && latest.center.seq) || 0;
      if (latestSeq !== seq) return;
      const latestOnline = Object.values(latest.seats || {}).filter(s => O.getSeatPresence(s) === 'online');
      const stillStuck = latestOnline.length >= 2 && latestOnline.every(s => s.needsDeadlock === true);
      if (stillStuck) {
        SFX.deadlock();
        O.hostResolveDeadlock(E).catch(() => {});
      }
    }, 450);
  }

  // 若對局進行中，其他對手皆已棄權或斷線超過 16 秒，僅剩 1 位在線玩家 → 自動終止遊戲並判勝！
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
        setOnlineFeedback(`不合喔！再算一下中央算式 ${warn}`);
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
        if (res.reason === 'raced') {
          setOnlineFeedback('⚡ 慢了一步！中央牌已被對手搶先換新');
        } else {
          setOnlineFeedback('連線稍有延遲，請再點一次');
        }
        return;
      }

      // 搶牌成功！更新自己手牌並自動補滿至 5 張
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
          try {
            await O.startRound(E);
          } catch (err) {
            alert(err.message || '開新局失敗');
          }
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

    // 若玩家直接關掉分頁或切換離開網頁，發送 keepalive 請求標記棄權
    window.addEventListener('pagehide', () => {
      if (onlineLocal.active) {
        O.leaveRoom({ keepalive: true });
      }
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
        opMode: patch.opMode !== undefined ? patch.opMode : pub.meta.opMode,
        cardsPerPlayer: patch.cardsPerPlayer !== undefined ? patch.cardsPerPlayer : pub.meta.cardsPerPlayer,
        showHint: patch.showHint !== undefined ? patch.showHint : pub.meta.showHint
      };
      O.updateRoomSettings(next).catch(() => {});
    };

    bindSegmentedGroup('ol-opmode-group', val => syncHostSetting({ opMode: val }));
    bindSegmentedGroup('ol-cards-group', val => syncHostSetting({ cardsPerPlayer: Number(val) }));
    bindSegmentedGroup('ol-hint-group', val => syncHostSetting({ showHint: val === 'true' }));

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

  // 若網址帶有 ?room=XXXX（掃 QR Code 進入），自動加入該牌桌
  const roomParam = new URLSearchParams(location.search).get('room');
  if (roomParam && /^\d{4}$/.test(roomParam.trim())) {
    handleOnlineJoin(roomParam.trim());
  }
})();
