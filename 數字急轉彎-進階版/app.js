/* =========================================================
   數字急轉彎・乘除進階版 — UI 互動、Web Audio 音效、儲存與教師專區
   ========================================================= */

(() => {
  const E = window.SevenDateNineEngine;

  const STORAGE_PROGRESS_KEY = 'mathgames_7date9_adv_progress_v1';
  const STORAGE_TEACHER_PIN_KEY = 'mathgames_7date9_adv_teacher_pin_v1';
  const DEFAULT_TEACHER_PIN = 'thjh1234';

  // -------------------- 狀態 --------------------
  let progress = loadProgress();
  let soundEnabled = true;
  let demoMode = false;
  let currentGame = null;
  let soloTimerHandle = null;
  let soloShowHint = true;
  let vsCountdownHandle = null;
  let vsAcceptInput = false;

  // 雙人開局設定
  const vsConfig = {
    opMode: 'all',       // 'mul' | 'mul_div' | 'all'
    cardsPerPlayer: 15,  // 10 | 15 | 20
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
  const viewVersus = $('view-versus');

  const btnHome = $('btn-home');
  const btnSound = $('btn-sound');
  const btnVsSound = $('btn-vs-sound');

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
    viewVersus.classList.toggle('hidden', name !== 'versus');

    topBar.classList.toggle('hidden', name === 'versus');
    btnHome.classList.toggle('hidden', name === 'lobby');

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
    if (vsCountdownHandle) {
      clearInterval(vsCountdownHandle);
      vsCountdownHandle = null;
    }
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
    $('lobby-vs-stats').textContent = `累計對戰：下方橘隊 ${progress.vsWins.p1} 勝 ｜ 上方藍隊 ${progress.vsWins.p2} 勝`;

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

    // 玩家手牌
    const handEl = $('solo-hand');
    handEl.innerHTML = '';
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
      if (res.reason === 'mismatch') {
        SFX.wrong();
        el.classList.remove('shake');
        void el.offsetWidth;
        el.classList.add('shake');
        const c = currentGame.centerCard;
        const info = E.evaluateCard(c);
        const hintTip = c.type === 'mul'
          ? `再算算看 ${info.exprText} 的十位數或個位數喔（個位 0 不計）！`
          : (c.type === 'div'
            ? `再算算看 ${info.exprText} 的商是多少喔！`
            : `再算算看 ${info.exprText} 的商或餘數是多少喔！`);
        $('solo-toast').textContent = `這張不對喔！${hintTip}`;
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
        $('solo-toast').textContent = '手牌已達 7 張上限，而且手上已經有可以出的牌囉！仔細找找看～';
      }
      return;
    }
    SFX.draw();
    $('solo-toast').textContent = res.action === 'swap'
      ? '手牌已滿 7 張且無牌可接，已幫你換一張新牌！'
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
        : { label: '⚡ 進入雙人對戰', cls: 'primary-btn', onClick: () => { closeModal('modal-victory'); startVersusGame(); } }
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
      `單人認證進度：${cleared} / ${E.SOLO_LEVELS.length} 章 ｜ 雙人對戰累計：橘隊 ${progress.vsWins.p1} 勝、藍隊 ${progress.vsWins.p2} 勝`;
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
    btnVsSound.textContent = icon;
  }

  function initEvents() {
    bindSegmentedGroup('vs-opmode-group', val => { vsConfig.opMode = val; });
    bindSegmentedGroup('vs-cards-group', val => { vsConfig.cardsPerPlayer = Number(val); });
    bindSegmentedGroup('vs-hint-group', val => { vsConfig.showHint = val === 'true'; });

    $('btn-start-versus').addEventListener('click', startVersusGame);
    btnHome.addEventListener('click', () => showView('lobby'));
    $('btn-vs-exit').addEventListener('click', () => showView('lobby'));
    $('btn-vs-restart').addEventListener('click', startVersusGame);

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

    $('vs-p1-draw').addEventListener('pointerdown', ev => {
      ev.preventDefault();
      handleVersusDraw(0);
    });

    $('vs-p2-draw').addEventListener('pointerdown', ev => {
      ev.preventDefault();
      handleVersusDraw(1);
    });

    const toggleSound = () => {
      soundEnabled = !soundEnabled;
      updateSoundIcons();
    };
    btnSound.addEventListener('click', toggleSound);
    btnVsSound.addEventListener('click', toggleSound);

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
})();
