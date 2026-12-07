/* =========================================================
   數字急轉彎 7 ATE 9 — UI 互動、Web Audio 音效、儲存與教師專區
   ========================================================= */

(() => {
  const E = window.SevenAteNineEngine;

  const STORAGE_PROGRESS_KEY = 'mathgames_7ate9_progress_v1';
  const STORAGE_TEACHER_PIN_KEY = 'mathgames_7ate9_teacher_pin_v2';
  const DEFAULT_TEACHER_PIN = 'thjh1234';

  // -------------------- 狀態 --------------------
  let progress = loadProgress();
  let soundEnabled = true;
  let demoMode = false; // 教師示範模式（關閉教師視窗或重整後可維持，也可隨時關閉）
  let currentGame = null;
  let soloTimerHandle = null;
  let soloShowHint = true;
  let vsCountdownHandle = null;
  let vsAcceptInput = false;

  // 雙人開局設定
  const vsConfig = {
    difficulty: 'standard', // 'easy' | 'standard'
    cardsPerPlayer: 15,     // 10 | 15 | 20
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
  const viewVersus = $('view-versus');

  const btnHome = $('btn-home');
  const btnSound = $('btn-sound');
  const btnVsSound = $('btn-vs-sound');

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
    viewVersus.classList.toggle('hidden', name !== 'versus');

    // 雙人對戰採滿版上下對坐，隱藏頂部工具列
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

    // 玩家手牌
    const handEl = $('solo-hand');
    handEl.innerHTML = '';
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
      if (res.reason === 'mismatch') {
        SFX.wrong();
        el.classList.remove('shake');
        void el.offsetWidth;
        el.classList.add('shake');
        const c = currentGame.centerCard;
        $('solo-toast').textContent = `這張不對喔！試試看把 ${c.num} 加或減 ${c.mod}（記得 1～10 會循環）。`;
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
    btnVsSound.textContent = icon;
  }

  function initEvents() {
    bindSegmentedGroup('vs-difficulty-group', val => { vsConfig.difficulty = val; });
    bindSegmentedGroup('vs-cards-group', val => { vsConfig.cardsPerPlayer = Number(val); });
    bindSegmentedGroup('vs-wheel-group', val => { vsConfig.showWheel = val === 'true'; });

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
