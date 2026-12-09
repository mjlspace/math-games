/**
 * 格格不入 (Blokus) — 主應用程式與互動介面控制器
 */

const SAVE_KEY = 'blokus_math_game_save_v1';
const TEACHER_HINT_CFG_KEY = 'blokus_teacher_hint_cfg_v1';

/* ===================== Web Audio 簡易音效合成器 ===================== */
const SoundFX = {
  enabled: true,
  ctx: null,
  _getCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  },
  _tone(freq, duration, type = 'sine', vol = 0.12, delay = 0) {
    const ctx = this._getCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  },
  place() {
    this._tone(420, 0.09, 'triangle', 0.16, 0);
    this._tone(630, 0.11, 'sine', 0.12, 0.035);
  },
  click() {
    this._tone(520, 0.045, 'sine', 0.08, 0);
  },
  error() {
    this._tone(200, 0.14, 'sawtooth', 0.07, 0);
    this._tone(165, 0.16, 'sawtooth', 0.06, 0.07);
  },
  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this._tone(f, 0.25, 'triangle', 0.12, i * 0.09);
    });
  }
};

/* ===================== 主控制器 ===================== */
const App = {
  engine: new BlokusEngine(),
  cellEls: [],
  builtBoardSize: 0,

  // 介面狀態
  turnHintActive: false,     // 本回合是否已開啟角點提示
  turnStartTime: 0,          // 本回合人類開始思考的時間戳
  hintTimer: null,           // 倒數計時器
  teacherHintLimit: 3,       // 教師設定：每人每場可用提示次數（-1=無限, 0=停用）
  teacherHintDelaySec: 60,   // 教師設定：未落子幾秒才解鎖提示
  teacherPin: 'thjh1234',    // 教師專區密碼（預設 thjh1234，可於專區修改）
  viewingColor: 'blue',
  selectedPieceId: null,
  selectedCells: null,

  // 滑鼠即時預覽座標（以方塊中心對齊）
  hoverPos: null,   // { baseR, baseC }
  // 觸控 / 暫存預覽座標（顯示確認列）
  stagedPos: null,  // { baseR, baseC }
  activeTouchPointerId: null,
  touchStartClient: null,
  touchDragged: false,

  // AI 排程控制
  aiTimer: null,
  aiToken: 0,

  // 新局設定暫存
  setupMode: '4p',
  setupPlayers: [],

  toastTimer: null,

  init() {
    this._loadTeacherHintCfg();
    this._cacheDom();
    this._bindEvents();
    this._registerServiceWorker();

    // 嘗試載入存檔；若無則建立預設對局並顯示快速開局視窗
    const saved = localStorage.getItem(SAVE_KEY);
    let restored = false;
    if (saved) {
      restored = this.engine.deserialize(saved);
    }

    if (restored && !this.engine.gameOver) {
      this._onGameStateChanged({ autoSelect: true });
      this.showToast('已還原上次未完成的對局', 'success');
    } else {
      this._applyPreset('solo-4p', false);
      this.openSetupModal();
    }

    this._setupResizeObserver();
  },

  _cacheDom() {
    this.dom = {
      modeBadge: document.getElementById('modeBadge'),
      btnHints: document.getElementById('btnHints'),
      btnSound: document.getElementById('btnSound'),
      btnRules: document.getElementById('btnRules'),
      btnTeacher: document.getElementById('btnTeacher'),
      btnNewGame: document.getElementById('btnNewGame'),

      scoreboardStrip: document.getElementById('scoreboardStrip'),
      gameoverBanner: document.getElementById('gameoverBanner'),
      gameoverBannerText: document.getElementById('gameoverBannerText'),
      btnShowResultAgain: document.getElementById('btnShowResultAgain'),
      btnBannerNewGame: document.getElementById('btnBannerNewGame'),

      boardStage: document.getElementById('boardStage'),
      boardFrame: document.getElementById('boardFrame'),
      boardGrid: document.getElementById('boardGrid'),

      stageBar: document.getElementById('stageBar'),
      stageStatus: document.getElementById('stageStatus'),
      btnStageCCW: document.getElementById('btnStageCCW'),
      btnStageCW: document.getElementById('btnStageCW'),
      btnStageFlip: document.getElementById('btnStageFlip'),
      btnStageConfirm: document.getElementById('btnStageConfirm'),
      btnStageCancel: document.getElementById('btnStageCancel'),
      boardFooter: document.getElementById('boardFooter'),

      turnDot: document.getElementById('turnDot'),
      statusText: document.getElementById('statusText'),
      btnUndo: document.getElementById('btnUndo'),
      btnPass: document.getElementById('btnPass'),

      trayColorTabs: document.getElementById('trayColorTabs'),
      selectedPieceName: document.getElementById('selectedPieceName'),
      selectedPieceMeta: document.getElementById('selectedPieceMeta'),
      btnRotateCCW: document.getElementById('btnRotateCCW'),
      btnRotateCW: document.getElementById('btnRotateCW'),
      btnFlip: document.getElementById('btnFlip'),
      pieceGrid: document.getElementById('pieceGrid'),

      toast: document.getElementById('toast'),

      // Modals
      setupModal: document.getElementById('setupModal'),
      btnCloseSetup: document.getElementById('btnCloseSetup'),
      btnCancelSetup: document.getElementById('btnCancelSetup'),
      btnStartGame: document.getElementById('btnStartGame'),
      modeSelector: document.getElementById('modeSelector'),
      setupModeDesc: document.getElementById('setupModeDesc'),
      playerConfigList: document.getElementById('playerConfigList'),
      setupHintSummaryText: document.getElementById('setupHintSummaryText'),
      btnOpenTeacherFromSetup: document.getElementById('btnOpenTeacherFromSetup'),

      teacherModal: document.getElementById('teacherModal'),
      btnCloseTeacher: document.getElementById('btnCloseTeacher'),
      btnDoneTeacher: document.getElementById('btnDoneTeacher'),
      teacherLockedView: document.getElementById('teacherLockedView'),
      teacherUnlockedView: document.getElementById('teacherUnlockedView'),
      teacherPinInput: document.getElementById('teacherPinInput'),
      btnUnlockTeacher: document.getElementById('btnUnlockTeacher'),
      teacherPinError: document.getElementById('teacherPinError'),
      selectHintLimit: document.getElementById('selectHintLimit'),
      selectHintDelay: document.getElementById('selectHintDelay'),
      btnSaveTeacherRules: document.getElementById('btnSaveTeacherRules'),
      newTeacherPinInput: document.getElementById('newTeacherPinInput'),
      btnSaveNewPin: document.getElementById('btnSaveNewPin'),
      teacherPinSavedMsg: document.getElementById('teacherPinSavedMsg'),

      rulesModal: document.getElementById('rulesModal'),
      btnCloseRules: document.getElementById('btnCloseRules'),
      btnOkRules: document.getElementById('btnOkRules'),

      resultModal: document.getElementById('resultModal'),
      btnCloseResult: document.getElementById('btnCloseResult'),
      winnerBanner: document.getElementById('winnerBanner'),
      rankingList: document.getElementById('rankingList'),
      btnInspectBoard: document.getElementById('btnInspectBoard'),
      btnPlayAgain: document.getElementById('btnPlayAgain')
    };
  },

  _bindEvents() {
    // Top bar
    this.dom.btnHints.addEventListener('click', () => this.handleHintClick());

    this.dom.btnSound.addEventListener('click', () => {
      SoundFX.enabled = !SoundFX.enabled;
      this.dom.btnSound.textContent = SoundFX.enabled ? '🔊 音效' : '🔇 靜音';
      if (SoundFX.enabled) SoundFX.click();
    });

    this.dom.btnRules.addEventListener('click', () => {
      SoundFX.click();
      this.dom.rulesModal.classList.remove('hidden');
    });
    this.dom.btnCloseRules.addEventListener('click', () => this.dom.rulesModal.classList.add('hidden'));
    this.dom.btnOkRules.addEventListener('click', () => this.dom.rulesModal.classList.add('hidden'));

    this.dom.btnTeacher.addEventListener('click', () => {
      SoundFX.click();
      this.openTeacherModal();
    });
    this.dom.btnOpenTeacherFromSetup.addEventListener('click', () => {
      SoundFX.click();
      this.openTeacherModal();
    });
    this.dom.btnCloseTeacher.addEventListener('click', () => this.closeTeacherModal());
    this.dom.btnDoneTeacher.addEventListener('click', () => this.closeTeacherModal());
    this.dom.btnUnlockTeacher.addEventListener('click', () => this.unlockTeacherModal());
    this.dom.teacherPinInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') this.unlockTeacherModal();
    });
    this.dom.btnSaveTeacherRules.addEventListener('click', () => this.saveTeacherRules());
    this.dom.btnSaveNewPin.addEventListener('click', () => this.saveNewTeacherPin());

    this.dom.btnNewGame.addEventListener('click', () => {
      SoundFX.click();
      this.openSetupModal();
    });
    this.dom.btnBannerNewGame.addEventListener('click', () => this.openSetupModal());
    this.dom.btnShowResultAgain.addEventListener('click', () => this._showResultModal());

    // Transform buttons
    this.dom.btnRotateCCW.addEventListener('click', () => this.transformSelected('ccw'));
    this.dom.btnRotateCW.addEventListener('click', () => this.transformSelected('cw'));
    this.dom.btnFlip.addEventListener('click', () => this.transformSelected('flip'));

    // Stage bar buttons (touch / preview)
    this.dom.btnStageCCW.addEventListener('click', () => this.transformSelected('ccw'));
    this.dom.btnStageCW.addEventListener('click', () => this.transformSelected('cw'));
    this.dom.btnStageFlip.addEventListener('click', () => this.transformSelected('flip'));
    this.dom.btnStageConfirm.addEventListener('click', () => this._confirmStagedPlacement());
    this.dom.btnStageCancel.addEventListener('click', () => {
      this.stagedPos = null;
      this._updatePreviewOverlay();
    });

    // Footer buttons
    this.dom.btnUndo.addEventListener('click', () => this.handleUndo());
    this.dom.btnPass.addEventListener('click', () => this.handleManualPass());

    // Board pointer events (desktop mouse + iPad touch)
    const grid = this.dom.boardGrid;
    grid.addEventListener('pointermove', e => this._onBoardPointerMove(e));
    grid.addEventListener('pointerdown', e => this._onBoardPointerDown(e));
    grid.addEventListener('pointerup', e => this._onBoardPointerUp(e));
    grid.addEventListener('pointercancel', () => { this.activeTouchPointerId = null; });
    grid.addEventListener('pointerleave', () => {
      if (this.hoverPos) {
        this.hoverPos = null;
        this._updatePreviewOverlay();
      }
    });
    grid.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (this.selectedPieceId) this.transformSelected('cw');
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', e => {
      if (!this.dom.setupModal.classList.contains('hidden') ||
          !this.dom.rulesModal.classList.contains('hidden') ||
          !this.dom.teacherModal.classList.contains('hidden') ||
          !this.dom.resultModal.classList.contains('hidden')) {
        if (e.key === 'Escape') {
          this.dom.setupModal.classList.add('hidden');
          this.dom.rulesModal.classList.add('hidden');
          this.closeTeacherModal();
          this.dom.resultModal.classList.add('hidden');
        }
        return;
      }
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;

      const key = e.key.toLowerCase();
      if (key === 'r' || e.code === 'Space') {
        e.preventDefault();
        this.transformSelected('cw');
      } else if (key === 'e') {
        e.preventDefault();
        this.transformSelected('ccw');
      } else if (key === 'f') {
        e.preventDefault();
        this.transformSelected('flip');
      } else if (key === 'z' && !e.ctrlKey && !e.metaKey) {
        this.handleUndo();
      } else if (key === 'escape') {
        this.stagedPos = null;
        this.hoverPos = null;
        this._updatePreviewOverlay();
      } else if (key === 'enter' && this.stagedPos) {
        this._confirmStagedPlacement();
      }
    });

    // Setup Modal events
    this.dom.btnCloseSetup.addEventListener('click', () => this.dom.setupModal.classList.add('hidden'));
    this.dom.btnCancelSetup.addEventListener('click', () => this.dom.setupModal.classList.add('hidden'));
    this.dom.btnStartGame.addEventListener('click', () => this._startFromSetup());

    this.dom.modeSelector.addEventListener('click', e => {
      const btn = e.target.closest('.mode-opt');
      if (!btn) return;
      SoundFX.click();
      this._setSetupMode(btn.dataset.mode);
    });

    document.querySelectorAll('.preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        SoundFX.click();
        this._applyPreset(btn.dataset.preset, true);
        this.dom.setupModal.classList.add('hidden');
      });
    });

    // Result Modal events
    this.dom.btnCloseResult.addEventListener('click', () => this.dom.resultModal.classList.add('hidden'));
    this.dom.btnInspectBoard.addEventListener('click', () => this.dom.resultModal.classList.add('hidden'));
    this.dom.btnPlayAgain.addEventListener('click', () => {
      this.dom.resultModal.classList.add('hidden');
      this.openSetupModal();
    });
  },

  _setupResizeObserver() {
    const resizeBoard = () => {
      const rect = this.dom.boardStage.getBoundingClientRect();
      const maxDim = Math.floor(Math.min(rect.width, rect.height) - 4);
      const size = Math.max(220, maxDim);
      this.dom.boardFrame.style.width = `${size}px`;
      this.dom.boardFrame.style.height = `${size}px`;
    };
    const ro = new ResizeObserver(resizeBoard);
    ro.observe(this.dom.boardStage);
    window.addEventListener('resize', resizeBoard);
    resizeBoard();
  },

  _registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  },

  /* ===================== 教師專區（密碼鎖）與新局設定 ===================== */
  _loadTeacherHintCfg() {
    try {
      const raw = localStorage.getItem(TEACHER_HINT_CFG_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (typeof d.hintLimit === 'number') this.teacherHintLimit = d.hintLimit;
      if (typeof d.hintDelaySec === 'number') this.teacherHintDelaySec = d.hintDelaySec;
      if (typeof d.teacherPin === 'string' && d.teacherPin.length >= 4) this.teacherPin = d.teacherPin;
    } catch {}
  },

  _saveTeacherHintCfg() {
    try {
      localStorage.setItem(TEACHER_HINT_CFG_KEY, JSON.stringify({
        hintLimit: this.teacherHintLimit,
        hintDelaySec: this.teacherHintDelaySec,
        teacherPin: this.teacherPin
      }));
    } catch {}
  },

  _getHintOptions() {
    return {
      hintLimit: this.teacherHintLimit,
      hintDelaySec: this.teacherHintDelaySec
    };
  },

  _formatHintSummary() {
    if (this.teacherHintLimit === 0) return '已停用角點提示';
    const limText = this.teacherHintLimit < 0 ? '無限次' : `每人 ${this.teacherHintLimit} 次`;
    const delayText = this.teacherHintDelaySec <= 0 ? '隨時可點' : `思考 ${this.teacherHintDelaySec} 秒解鎖`;
    return `${limText} · ${delayText}`;
  },

  openTeacherModal() {
    this.dom.teacherLockedView.classList.remove('hidden');
    this.dom.teacherUnlockedView.classList.add('hidden');
    this.dom.teacherPinInput.value = '';
    this.dom.teacherPinError.classList.add('hidden');
    this.dom.teacherPinSavedMsg.classList.add('hidden');
    this.dom.newTeacherPinInput.value = '';
    this.dom.teacherModal.classList.remove('hidden');
    setTimeout(() => this.dom.teacherPinInput.focus(), 60);
  },

  closeTeacherModal() {
    this.dom.teacherModal.classList.add('hidden');
    this.dom.teacherLockedView.classList.remove('hidden');
    this.dom.teacherUnlockedView.classList.add('hidden');
    this.dom.teacherPinInput.value = '';
  },

  unlockTeacherModal() {
    const entered = (this.dom.teacherPinInput.value || '').trim();
    if (entered !== this.teacherPin) {
      SoundFX.error();
      this.dom.teacherPinError.textContent = '密碼錯誤，請再試一次。';
      this.dom.teacherPinError.classList.remove('hidden');
      this.dom.teacherPinInput.select();
      return;
    }
    SoundFX.click();
    this.dom.teacherPinError.classList.add('hidden');
    this.dom.teacherLockedView.classList.add('hidden');
    this.dom.teacherUnlockedView.classList.remove('hidden');
    this.dom.selectHintLimit.value = String(this.teacherHintLimit);
    this.dom.selectHintDelay.value = String(this.teacherHintDelaySec);
  },

  saveTeacherRules() {
    this.teacherHintLimit = parseInt(this.dom.selectHintLimit.value, 10);
    this.teacherHintDelaySec = parseInt(this.dom.selectHintDelay.value, 10);
    this._saveTeacherHintCfg();

    // 立即套用到目前進行中的對局
    this.engine.hintLimit = this.teacherHintLimit;
    this.engine.hintDelaySec = this.teacherHintDelaySec;
    for (const p of this.engine.players) {
      p.hintsLeft = this.teacherHintLimit;
    }
    this.turnHintActive = false;
    this._resetTurnHintTimer();
    this._saveState();
    this._renderBoardCells();
    if (this.dom.setupHintSummaryText) {
      this.dom.setupHintSummaryText.textContent = this._formatHintSummary();
    }

    SoundFX.click();
    this.showToast(`已套用教師設定：${this._formatHintSummary()}`, 'success');
  },

  saveNewTeacherPin() {
    const newPin = (this.dom.newTeacherPinInput.value || '').trim();
    if (newPin.length < 4) {
      SoundFX.error();
      this.dom.teacherPinSavedMsg.textContent = '新密碼至少需要 4 碼！';
      this.dom.teacherPinSavedMsg.className = 'pin-error';
      return;
    }
    this.teacherPin = newPin;
    this._saveTeacherHintCfg();
    this.dom.newTeacherPinInput.value = '';
    this.dom.teacherPinSavedMsg.textContent = '✅ 教師密碼已更新！';
    this.dom.teacherPinSavedMsg.className = 'pin-ok';
    SoundFX.click();
  },

  openSetupModal() {
    this.setupMode = this.engine.modeId;
    this.setupPlayers = this.engine.players.map(p => ({ name: p.name, type: p.type }));
    this.dom.setupHintSummaryText.textContent = this._formatHintSummary();
    this._renderSetupModal();
    this.dom.setupModal.classList.remove('hidden');
  },

  _setSetupMode(modeId) {
    this.setupMode = modeId;
    const cfg = MODE_CONFIGS[modeId];
    const defaults = [
      { name: '玩家 1', type: 'human' },
      { name: '電腦小黃', type: 'ai-normal' },
      { name: '電腦小紅', type: 'ai-normal' },
      { name: '電腦小綠', type: 'ai-normal' }
    ];
    if (modeId === '2p-duo') {
      defaults[1] = { name: '電腦小紅', type: 'ai-normal' };
    }
    const nextPlayers = [];
    for (let i = 0; i < cfg.playerCount; i++) {
      nextPlayers.push(this.setupPlayers[i] ? { ...this.setupPlayers[i] } : { ...defaults[i] });
    }
    this.setupPlayers = nextPlayers;
    this._renderSetupModal();
  },

  _renderSetupModal() {
    const cfg = MODE_CONFIGS[this.setupMode];
    this.dom.modeSelector.querySelectorAll('.mode-opt').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === this.setupMode);
    });
    this.dom.setupModeDesc.textContent = cfg.description;

    // 決定每位玩家對應的顏色標籤
    const colorSets = {
      '4p': [['blue'], ['yellow'], ['red'], ['green']],
      '3p': [['blue'], ['red'], ['green']],
      '2p-classic': [['blue', 'red'], ['yellow', 'green']],
      '2p-duo': [['blue'], ['red']]
    }[this.setupMode];

    this.dom.playerConfigList.innerHTML = '';
    this.setupPlayers.forEach((p, idx) => {
      const row = document.createElement('div');
      row.className = 'player-config-row';

      const dotsHtml = colorSets[idx].map(c => `<span class="color-dot ${c}" title="${COLOR_DEFS[c].name}"></span>`).join('');
      row.innerHTML = `
        <div class="cfg-colors">${dotsHtml}</div>
        <input class="cfg-name-input" type="text" maxlength="10" value="${this._escapeHtml(p.name)}" data-idx="${idx}" />
        <select class="cfg-type-select" data-idx="${idx}">
          <option value="human" ${p.type === 'human' ? 'selected' : ''}>👤 人類玩家</option>
          <option value="ai-easy" ${p.type === 'ai-easy' ? 'selected' : ''}>🤖 AI 簡單</option>
          <option value="ai-normal" ${p.type === 'ai-normal' ? 'selected' : ''}>🧠 AI 標準</option>
        </select>
      `;

      row.querySelector('.cfg-name-input').addEventListener('input', e => {
        this.setupPlayers[idx].name = e.target.value;
      });
      row.querySelector('.cfg-type-select').addEventListener('change', e => {
        this.setupPlayers[idx].type = e.target.value;
      });

      this.dom.playerConfigList.appendChild(row);
    });
  },

  _applyPreset(presetId, notify = true) {
    this._cancelAI();
    const hintOpts = this._getHintOptions();
    if (presetId === 'solo-4p') {
      this.engine.reset('4p', [
        { name: '玩家 1', type: 'human' },
        { name: '電腦小黃', type: 'ai-normal' },
        { name: '電腦小紅', type: 'ai-normal' },
        { name: '電腦小綠', type: 'ai-normal' }
      ], hintOpts);
    } else if (presetId === 'duo-ai') {
      this.engine.reset('2p-duo', [
        { name: '玩家 1', type: 'human' },
        { name: '電腦小紅', type: 'ai-normal' }
      ], hintOpts);
    } else if (presetId === 'local-4p') {
      this.engine.reset('4p', [
        { name: '藍隊', type: 'human' },
        { name: '黃隊', type: 'human' },
        { name: '紅隊', type: 'human' },
        { name: '綠隊', type: 'human' }
      ], hintOpts);
    } else if (presetId === 'local-2p-duo') {
      this.engine.reset('2p-duo', [
        { name: '玩家 1', type: 'human' },
        { name: '玩家 2', type: 'human' }
      ], hintOpts);
    }
    this._saveState();
    this._onGameStateChanged({ autoSelect: true });
    if (notify) this.showToast('新局開始！', 'success');
  },

  _startFromSetup() {
    this._cancelAI();
    const cleaned = this.setupPlayers.map((p, i) => ({
      name: (p.name || '').trim() || `玩家 ${i + 1}`,
      type: p.type
    }));
    this.engine.reset(this.setupMode, cleaned, this._getHintOptions());
    this.dom.setupModal.classList.add('hidden');
    this._saveState();
    SoundFX.click();
    this._onGameStateChanged({ autoSelect: true });
    this.showToast(`開始 ${MODE_CONFIGS[this.setupMode].label}！`, 'success');
  },

  /* ===================== 畫面更新核心 ===================== */
  _onGameStateChanged({ autoSelect = false } = {}) {
    this.hoverPos = null;
    this.stagedPos = null;
    this.turnHintActive = false;
    this._resetTurnHintTimer();
    this.dom.resultModal.classList.add('hidden');

    const cfg = MODE_CONFIGS[this.engine.modeId];
    this.dom.modeBadge.textContent = cfg.shortLabel;

    // 重建棋盤格子（若尺寸改變）
    if (this.builtBoardSize !== this.engine.boardSize) {
      this._buildBoardGrid(this.engine.boardSize);
    }

    const curColor = this.engine.getCurrentColor();
    this.viewingColor = curColor;

    if (autoSelect && !this.engine.gameOver && this._isHumanTurn()) {
      const rem = this.engine.colorState[curColor].remaining;
      if (rem.length > 0) {
        this.selectPiece(rem[0], false);
      } else {
        this.selectedPieceId = null;
        this.selectedCells = null;
      }
    } else if (!this._isHumanTurn() || this.engine.gameOver) {
      this.selectedPieceId = null;
      this.selectedCells = null;
    }

    this._renderScoreboard();
    this._renderBoardCells();
    this._renderTrayTabs();
    this._renderTrayPieces();
    this._renderFooterStatus();
    this._updatePreviewOverlay();

    if (this.engine.gameOver) {
      this.dom.gameoverBanner.classList.remove('hidden');
      const top = this.engine.getRankings()[0];
      this.dom.gameoverBannerText.textContent = `🏆 遊戲結束！${top.player.name} 勝出（剩 ${top.remainingSquares} 格）`;
      SoundFX.win();
      setTimeout(() => this._showResultModal(), 350);
    } else {
      this.dom.gameoverBanner.classList.add('hidden');
      this._maybeTriggerAI();
    }
  },

  _buildBoardGrid(size) {
    this.builtBoardSize = size;
    this.cellEls = [];
    const grid = this.dom.boardGrid;
    grid.innerHTML = '';
    grid.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
    grid.style.gridTemplateRows = `repeat(${size}, 1fr)`;

    for (let r = 0; r < size; r++) {
      const rowEls = [];
      for (let c = 0; c < size; c++) {
        const el = document.createElement('div');
        el.className = 'board-cell';
        el.dataset.r = r;
        el.dataset.c = c;
        grid.appendChild(el);
        rowEls.push(el);
      }
      this.cellEls.push(rowEls);
    }
  },

  _renderScoreboard() {
    const strip = this.dom.scoreboardStrip;
    strip.innerHTML = '';
    const curColor = this.engine.getCurrentColor();
    const curPlayer = this.engine.getCurrentPlayer();

    for (const p of this.engine.players) {
      const isActive = !this.engine.gameOver && curPlayer.id === p.id;
      const allPassed = p.colors.every(c => this.engine.colorState[c].passed);
      const remSquares = this.engine.getPlayerRemainingSquares(p);

      const pill = document.createElement('div');
      pill.className = 'player-pill';
      if (isActive) {
        pill.classList.add('active-turn', `active-${curColor}`);
      }
      if (allPassed) pill.classList.add('passed');

      const dotsHtml = p.colors.map(c => `<span class="color-dot ${c}"></span>`).join('');
      const aiTag = p.type === 'human' ? '' : `<span class="pill-ai-tag">${p.type === 'ai-easy' ? 'AI簡' : 'AI'}</span>`;
      const passTag = allPassed ? `<span class="pill-pass-tag">已結束</span>` : '';

      pill.innerHTML = `
        <div class="pill-dots">${dotsHtml}</div>
        <span class="pill-name">${this._escapeHtml(p.name)}</span>
        ${aiTag}
        <span class="pill-score">剩 ${remSquares} 格</span>
        ${passTag}
      `;
      strip.appendChild(pill);
    }

    // 3 人局額外顯示中立黃色狀態
    if (this.engine.modeId === '3p') {
      const nc = this.engine.neutralColor;
      const ncs = this.engine.colorState[nc];
      const isNeutralTurn = !this.engine.gameOver && curColor === nc;
      const pill = document.createElement('div');
      pill.className = 'player-pill';
      if (isNeutralTurn) pill.classList.add('active-turn', 'active-yellow');
      if (ncs.passed) pill.classList.add('passed');
      pill.innerHTML = `
        <div class="pill-dots"><span class="color-dot yellow"></span></div>
        <span class="pill-name">中立黃色</span>
        <span class="pill-score">${isNeutralTurn ? `由 ${this._escapeHtml(curPlayer.name)} 擺放` : `剩 ${this.engine.getColorRemainingSquares(nc)} 格`}</span>
      `;
      strip.appendChild(pill);
    }
  },

  _renderBoardCells() {
    const size = this.engine.boardSize;
    const curColor = this.engine.getCurrentColor();
    const hintSet = new Set();

    if (this.turnHintActive && !this.engine.gameOver && this._isHumanTurn()) {
      for (const [r, c] of this.engine.getValidAnchorCells(curColor)) {
        hintSet.add(r * 32 + c);
      }
    }

    const lastMoveSet = new Set();
    if (this.engine.lastMove) {
      for (const [r, c] of this.engine.lastMove.cells) {
        lastMoveSet.add(r * 32 + c);
      }
    }

    const startSet = new Set(this.engine.startPoints.map(([r, c]) => r * 32 + c));
    const startClass = this.engine.startType === 'duo-stars' ? 'start-duo' : 'start-corner';
    const hintColorHex = COLOR_DEFS[curColor].hex;

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const el = this.cellEls[r][c];
        const val = this.engine.board[r][c];
        const key = r * 32 + c;

        let cls = 'board-cell';
        if (val) {
          cls += ` filled-${val}`;
          if (lastMoveSet.has(key)) cls += ' last-move';
        } else {
          if (startSet.has(key)) cls += ` ${startClass}`;
          if (hintSet.has(key)) cls += ' hint-anchor';
        }
        el.className = cls;
        if (hintSet.has(key)) {
          el.style.setProperty('--hint-color', hintColorHex);
        }
      }
    }
  },

  _renderTrayTabs() {
    const container = this.dom.trayColorTabs;
    container.innerHTML = '';
    const curColor = this.engine.getCurrentColor();

    for (const c of this.engine.colors) {
      const btn = document.createElement('button');
      btn.className = 'tray-tab';
      if (this.viewingColor === c) btn.classList.add('active');
      if (!this.engine.gameOver && curColor === c) btn.classList.add('is-turn');
      const remCount = this.engine.colorState[c].remaining.length;
      btn.innerHTML = `<span class="color-dot ${c}"></span>${COLOR_DEFS[c].short}(${remCount})`;
      btn.addEventListener('click', () => {
        this.viewingColor = c;
        SoundFX.click();
        this._renderTrayTabs();
        this._renderTrayPieces();
      });
      container.appendChild(btn);
    }
  },

  _renderTrayPieces() {
    const grid = this.dom.pieceGrid;
    grid.innerHTML = '';

    const color = this.viewingColor;
    const cs = this.engine.colorState[color];
    const isInteractive = !this.engine.gameOver && color === this.engine.getCurrentColor() && this._isHumanTurn();

    const remSquares = this.engine.getColorRemainingSquares(color);
    this.dom.selectedPieceMeta.textContent = `剩 ${cs.remaining.length} 枚 · ${remSquares} 格`;

    if (isInteractive && this.selectedPieceId) {
      const p = PIECE_MAP[this.selectedPieceId];
      this.dom.selectedPieceName.textContent = `已選：${p.name}（${p.size}格）`;
    } else if (!isInteractive) {
      this.dom.selectedPieceName.textContent = `檢視 ${COLOR_DEFS[color].name} 手牌`;
    } else {
      this.dom.selectedPieceName.textContent = '請點選下方方塊';
    }

    const canTransform = isInteractive && !!this.selectedPieceId;
    this.dom.btnRotateCCW.disabled = !canTransform;
    this.dom.btnRotateCW.disabled = !canTransform;
    this.dom.btnFlip.disabled = !canTransform;

    if (cs.remaining.length === 0) {
      grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:24px 8px;color:var(--text-muted);font-weight:700;">🎉 此顏色已全部放完！</div>`;
      return;
    }

    for (const pieceId of cs.remaining) {
      const piece = PIECE_MAP[pieceId];
      const isSelected = isInteractive && this.selectedPieceId === pieceId;
      const cellsToDraw = isSelected && this.selectedCells ? this.selectedCells : piece.cells;
      const bounds = getCellsBounds(cellsToDraw);

      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'piece-card';
      if (isSelected) card.classList.add('selected');
      if (!isInteractive) card.classList.add('readonly');

      const mini = document.createElement('div');
      mini.className = 'mini-piece';
      mini.style.gridTemplateColumns = `repeat(${bounds.cols}, 11px)`;
      mini.style.gridTemplateRows = `repeat(${bounds.rows}, 11px)`;

      const set = new Set(cellsToDraw.map(([r, c]) => `${r},${c}`));
      for (let r = 0; r < bounds.rows; r++) {
        for (let c = 0; c < bounds.cols; c++) {
          const cell = document.createElement('span');
          cell.className = set.has(`${r},${c}`) ? `mini-cell ${color}` : 'mini-cell empty';
          mini.appendChild(cell);
        }
      }

      const label = document.createElement('span');
      label.className = 'piece-label';
      label.textContent = `${piece.size}格 · ${piece.name}`;

      card.appendChild(mini);
      card.appendChild(label);

      if (isInteractive) {
        card.addEventListener('click', () => {
          this.selectPiece(pieceId, true);
        });
      }

      grid.appendChild(card);
    }
  },

  _renderFooterStatus() {
    const curColor = this.engine.getCurrentColor();
    const curPlayer = this.engine.getCurrentPlayer();
    const colorDef = COLOR_DEFS[curColor];

    this.dom.turnDot.style.background = colorDef.hex;

    if (this.engine.gameOver) {
      const top = this.engine.getRankings()[0];
      this.dom.statusText.textContent = `遊戲結束！冠軍：${top.player.name}（剩 ${top.remainingSquares} 格）`;
    } else if (!this._isHumanTurn()) {
      const neutralNote = (this.engine.modeId === '3p' && curColor === this.engine.neutralColor) ? '（中立黃色）' : `（${colorDef.name}）`;
      this.dom.statusText.textContent = `🤖 ${curPlayer.name}${neutralNote} 正在思考…`;
    } else {
      const cs = this.engine.colorState[curColor];
      const neutralNote = (this.engine.modeId === '3p' && curColor === this.engine.neutralColor) ? '操作中立黃色' : colorDef.name;
      const firstTip = !cs.hasPlacedFirst
        ? (this.engine.startType === 'duo-stars' ? '，首枚須覆蓋 ★ 起點' : '，首枚須覆蓋棋盤角落')
        : '';
      this.dom.statusText.textContent = `輪到 ${curPlayer.name}（${neutralNote}）${firstTip}`;
    }

    this.dom.btnUndo.disabled = this.engine.history.length === 0;
    this.dom.btnPass.disabled = this.engine.gameOver || !this._isHumanTurn();
  },

  /* ===================== 角點提示倒數與額度控制 ===================== */
  _resetTurnHintTimer() {
    if (this.hintTimer) {
      clearInterval(this.hintTimer);
      this.hintTimer = null;
    }
    this.turnStartTime = Date.now();
    this._updateHintButtonUI();

    if (!this.engine.gameOver && this._isHumanTurn() && this.engine.hintLimit !== 0) {
      this.hintTimer = setInterval(() => {
        this._updateHintButtonUI();
      }, 500);
    }
  },

  _getHintWaitRemainSec() {
    const delay = this.engine.hintDelaySec || 0;
    if (delay <= 0) return 0;
    const elapsed = Math.floor((Date.now() - this.turnStartTime) / 1000);
    return Math.max(0, delay - elapsed);
  },

  _updateHintButtonUI() {
    const btn = this.dom.btnHints;
    btn.classList.remove('active', 'hint-locked', 'hint-ready', 'hint-active', 'hint-disabled');

    if (this.engine.hintLimit === 0) {
      btn.classList.add('hint-disabled');
      btn.textContent = '🚫 提示關閉';
      btn.title = '教師設定：本場比賽停用角點提示';
      return;
    }

    if (this.engine.gameOver || !this._isHumanTurn()) {
      btn.classList.add('hint-disabled');
      btn.textContent = '💡 角點提示';
      return;
    }

    const player = this.engine.getCurrentPlayer();
    const isUnlimited = this.engine.hintLimit < 0;
    const left = player.hintsLeft;
    const quotaText = isUnlimited ? '無限' : `剩${left}次`;

    if (this.turnHintActive) {
      btn.classList.add('hint-active');
      btn.textContent = `💡 提示中 (${quotaText})`;
      btn.title = '本回合已顯示所有合法角點';
      return;
    }

    if (!isUnlimited && left <= 0) {
      btn.classList.add('hint-disabled');
      btn.textContent = '💡 提示已用完';
      btn.title = '你的本場提示次數已用完';
      return;
    }

    const remainSec = this._getHintWaitRemainSec();
    if (remainSec > 0) {
      btn.classList.add('hint-locked');
      btn.textContent = `🔒 提示 ${remainSec}s (${quotaText})`;
      btn.title = `先自己找找看！再等 ${remainSec} 秒解鎖本回合提示`;
    } else {
      btn.classList.add('hint-ready');
      btn.textContent = `💡 顯示提示 (${quotaText})`;
      btn.title = '點擊顯示本回合合法角點（消耗 1 次提示）';
    }
  },

  handleHintClick() {
    if (this.engine.gameOver) return;
    if (this.engine.hintLimit === 0) {
      SoundFX.error();
      this.showToast('本場比賽已由老師設定停用角點提示', 'error');
      return;
    }
    if (!this._isHumanTurn()) {
      this.showToast('目前為電腦思考回合');
      return;
    }
    if (this.turnHintActive) {
      this.showToast('本回合角點提示已開啟囉！');
      return;
    }

    const player = this.engine.getCurrentPlayer();
    const isUnlimited = this.engine.hintLimit < 0;
    if (!isUnlimited && player.hintsLeft <= 0) {
      SoundFX.error();
      this.showToast(`${player.name} 的角點提示次數已用完！`, 'error');
      return;
    }

    const remainSec = this._getHintWaitRemainSec();
    if (remainSec > 0) {
      SoundFX.error();
      this.showToast(`先自己觀察看看！再等 ${remainSec} 秒即可解鎖角點提示`);
      return;
    }

    // 合法使用提示：扣減額度並開啟本回合提示
    if (!isUnlimited) {
      player.hintsLeft = Math.max(0, player.hintsLeft - 1);
    }
    this.turnHintActive = true;
    SoundFX.click();
    this._saveState();
    this._updateHintButtonUI();
    this._renderBoardCells();

    const msg = isUnlimited
      ? '已開啟本回合角點提示！'
      : `已開啟本回合角點提示！（${player.name} 剩餘 ${player.hintsLeft} 次）`;
    this.showToast(msg, 'success');
  },

  /* ===================== 選牌與旋轉翻轉 ===================== */
  _isHumanTurn() {
    const p = this.engine.getCurrentPlayer();
    return p && p.type === 'human';
  },

  selectPiece(pieceId, playSound = true) {
    if (!this._isHumanTurn() || this.engine.gameOver) return;
    const curColor = this.engine.getCurrentColor();
    if (!this.engine.colorState[curColor].remaining.includes(pieceId)) return;

    this.viewingColor = curColor;
    this.selectedPieceId = pieceId;
    this.selectedCells = normalizeCells(PIECE_MAP[pieceId].cells);
    this.stagedPos = null;

    if (playSound) SoundFX.click();
    this._renderTrayTabs();
    this._renderTrayPieces();
    this._updatePreviewOverlay();
  },

  transformSelected(action) {
    if (!this.selectedPieceId || !this.selectedCells) return;
    const oldBounds = getCellsBounds(this.selectedCells);

    if (action === 'cw') this.selectedCells = rotateCellsCW(this.selectedCells);
    else if (action === 'ccw') this.selectedCells = rotateCellsCCW(this.selectedCells);
    else if (action === 'flip') this.selectedCells = flipCellsH(this.selectedCells);

    // 保持中心點大致不漂移，並自動貼齊棋盤邊界不超出
    const newBounds = getCellsBounds(this.selectedCells);
    const size = this.engine.boardSize;
    const dR = Math.round((oldBounds.rows - newBounds.rows) / 2);
    const dC = Math.round((oldBounds.cols - newBounds.cols) / 2);
    if (this.stagedPos) {
      this.stagedPos.baseR = Math.max(0, Math.min(size - newBounds.rows, this.stagedPos.baseR + dR));
      this.stagedPos.baseC = Math.max(0, Math.min(size - newBounds.cols, this.stagedPos.baseC + dC));
    }
    if (this.hoverPos) {
      this.hoverPos.baseR = Math.max(0, Math.min(size - newBounds.rows, this.hoverPos.baseR + dR));
      this.hoverPos.baseC = Math.max(0, Math.min(size - newBounds.cols, this.hoverPos.baseC + dC));
    }

    SoundFX.click();
    this._renderTrayPieces();
    this._updatePreviewOverlay();
  },

  /* ===================== 棋盤指標互動（桌機滑鼠 + iPad 觸控） ===================== */
  _getCellFromPoint(clientX, clientY, { allowClampOutside = false, touchDrag = false } = {}) {
    const rect = this.dom.boardGrid.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (!allowClampOutside && (x < 0 || y < 0 || x >= rect.width || y >= rect.height)) return null;

    const size = this.engine.boardSize;
    const rawC = (x / rect.width) * size;
    const rawR = (y / rect.height) * size;

    let effectiveR = rawR;
    if (touchDrag) {
      // 拖曳時預設往上偏移 1 格防手指遮擋；接近最底 3 列時平滑歸零，確保 iPad 橫向也能順暢滑到最底排
      const fadeStart = size - 3;
      if (rawR <= fadeStart) {
        effectiveR = rawR - 1;
      } else {
        const t = Math.min(1, (rawR - fadeStart) / 2.2);
        effectiveR = rawR - (1 - t);
      }
    }

    return {
      r: Math.max(0, Math.min(size - 1, Math.floor(effectiveR))),
      c: Math.max(0, Math.min(size - 1, Math.floor(rawC)))
    };
  },

  _centerToBase(r, c, cells) {
    const b = getCellsBounds(cells);
    const size = this.engine.boardSize;
    // 自動貼齊棋盤邊界，避免點擊或拖曳到角落與邊緣時超出棋盤外
    const rawBaseR = r - Math.floor(b.rows / 2);
    const rawBaseC = c - Math.floor(b.cols / 2);
    return {
      baseR: Math.max(0, Math.min(size - b.rows, rawBaseR)),
      baseC: Math.max(0, Math.min(size - b.cols, rawBaseC))
    };
  },

  _onBoardPointerMove(e) {
    if (!this._isHumanTurn() || this.engine.gameOver || !this.selectedCells) return;

    if (e.pointerType === 'mouse') {
      if (this.stagedPos) return; // 若手動開啟了暫存列則不干擾
      const cell = this._getCellFromPoint(e.clientX, e.clientY);
      if (!cell) {
        this.hoverPos = null;
      } else {
        this.hoverPos = this._centerToBase(cell.r, cell.c, this.selectedCells);
      }
      this._updatePreviewOverlay();
    } else if (this.activeTouchPointerId === e.pointerId) {
      e.preventDefault();
      if (!this.touchDragged && this.touchStartClient) {
        const dist = Math.hypot(e.clientX - this.touchStartClient.x, e.clientY - this.touchStartClient.y);
        if (dist > 10) this.touchDragged = true;
      }
      const cell = this._getCellFromPoint(e.clientX, e.clientY, {
        allowClampOutside: true,
        touchDrag: this.touchDragged
      });
      if (cell) {
        this.stagedPos = this._centerToBase(cell.r, cell.c, this.selectedCells);
        this._updatePreviewOverlay();
      }
    }
  },

  _onBoardPointerDown(e) {
    if (!this._isHumanTurn() || this.engine.gameOver) return;
    if (e.button === 2) return; // 右鍵留給 contextmenu 旋轉

    if (!this.selectedCells) {
      this.showToast('請先從右側選擇一枚方塊', 'error');
      return;
    }

    const cell = this._getCellFromPoint(e.clientX, e.clientY);
    if (!cell) return;

    if (e.pointerType === 'mouse') {
      // 桌機滑鼠：直接嘗試落子
      const pos = this._centerToBase(cell.r, cell.c, this.selectedCells);
      this._attemptPlace(pos.baseR, pos.baseC);
    } else {
      // 平板/手機觸控：單點直接對準點擊格（不強制上移，方便點擊最底排與角落）；拖曳時才啟動上移防遮擋
      e.preventDefault();
      this.activeTouchPointerId = e.pointerId;
      this.touchStartClient = { x: e.clientX, y: e.clientY };
      this.touchDragged = false;
      this.dom.boardGrid.setPointerCapture(e.pointerId);
      this.stagedPos = this._centerToBase(cell.r, cell.c, this.selectedCells);
      this._updatePreviewOverlay();
    }
  },

  _onBoardPointerUp(e) {
    if (this.activeTouchPointerId === e.pointerId) {
      this.activeTouchPointerId = null;
      this.touchStartClient = null;
      this.touchDragged = false;
    }
  },

  _updatePreviewOverlay() {
    // 清除舊預覽樣式
    const size = this.engine.boardSize;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        this.cellEls[r][c].classList.remove(
          'preview-valid', 'preview-invalid',
          'p-blue', 'p-yellow', 'p-red', 'p-green'
        );
      }
    }

    const pos = this.stagedPos || this.hoverPos;
    if (!pos || !this.selectedCells || this.engine.gameOver || !this._isHumanTurn()) {
      this.dom.stageBar.classList.add('hidden');
      if (this.dom.boardFooter) this.dom.boardFooter.classList.remove('hidden');
      return;
    }

    const curColor = this.engine.getCurrentColor();
    const check = this.engine.validatePlacement(curColor, this.selectedCells, pos.baseR, pos.baseC);

    for (const [dr, dc] of this.selectedCells) {
      const r = pos.baseR + dr;
      const c = pos.baseC + dc;
      if (!this.engine.inBounds(r, c)) continue;
      const el = this.cellEls[r][c];
      if (check.valid) {
        el.classList.add('preview-valid', `p-${curColor}`);
      } else {
        el.classList.add('preview-invalid');
      }
    }

    // 觸控暫存模式：橫向（平板/桌機）直列顯示在棋盤右側；直向（手機）橫列顯示在棋盤正下方取代狀態列
    const isPortrait = window.innerWidth <= 900;
    if (this.stagedPos) {
      this.dom.stageBar.classList.remove('hidden');
      if (this.dom.boardFooter) this.dom.boardFooter.classList.toggle('hidden', isPortrait);
      this.dom.btnStageConfirm.disabled = !check.valid;
      if (check.valid) {
        this.dom.stageStatus.textContent = '✓ 位置合法';
        this.dom.stageStatus.classList.remove('invalid');
      } else {
        this.dom.stageStatus.textContent = check.reason;
        this.dom.stageStatus.classList.add('invalid');
      }
    } else {
      this.dom.stageBar.classList.add('hidden');
      if (this.dom.boardFooter) this.dom.boardFooter.classList.remove('hidden');
    }
  },

  _confirmStagedPlacement() {
    if (!this.stagedPos || !this.selectedCells) return;
    this._attemptPlace(this.stagedPos.baseR, this.stagedPos.baseC);
  },

  _attemptPlace(baseR, baseC) {
    const curColor = this.engine.getCurrentColor();
    const res = this.engine.placePiece(curColor, this.selectedPieceId, this.selectedCells, baseR, baseC);

    if (!res.ok) {
      SoundFX.error();
      this.showToast(res.reason, 'error');
      return;
    }

    SoundFX.place();
    this._saveState();

    if (res.skippedColors && res.skippedColors.length > 0) {
      const names = res.skippedColors.map(c => COLOR_DEFS[c].name).join('、');
      this.showToast(`${names}已無處可放，自動跳過！`);
    }

    this._onGameStateChanged({ autoSelect: true });
  },

  /* ===================== AI 回合排程 ===================== */
  _cancelAI() {
    this.aiToken++;
    if (this.aiTimer) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
  },

  _maybeTriggerAI() {
    if (this.engine.gameOver) return;
    const player = this.engine.getCurrentPlayer();
    if (!player || player.type === 'human') return;

    const token = ++this.aiToken;
    const curColor = this.engine.getCurrentColor();

    this.aiTimer = setTimeout(() => {
      if (token !== this.aiToken || this.engine.gameOver) return;

      const move = BlokusAI.chooseMove(this.engine, curColor, player.type);
      if (!move) {
        this.engine.passCurrentColor();
      } else {
        const res = this.engine.placePiece(curColor, move.pieceId, move.cells, move.baseR, move.baseC);
        if (res.ok) {
          SoundFX.place();
          if (res.skippedColors && res.skippedColors.length > 0) {
            const names = res.skippedColors.map(c => COLOR_DEFS[c].name).join('、');
            this.showToast(`${names}已無處可放，自動跳過！`);
          }
        }
      }

      this._saveState();
      this._onGameStateChanged({ autoSelect: true });
    }, 420);
  },

  /* ===================== 復原與手動跳過 ===================== */
  handleUndo() {
    if (this.engine.history.length === 0) return;
    this._cancelAI();

    const hasHuman = this.engine.players.some(p => p.type === 'human');
    let undone = this.engine.undo();

    // 若場上有人類玩家，連續復原直到回到人類回合，避免復原後立刻被 AI 蓋掉
    while (undone && hasHuman && !this._isHumanTurn() && this.engine.history.length > 0) {
      undone = this.engine.undo();
    }

    SoundFX.click();
    this._saveState();
    this._onGameStateChanged({ autoSelect: true });
    this.showToast('已復原上一手');
  },

  handleManualPass() {
    if (this.engine.gameOver || !this._isHumanTurn()) return;
    const curColor = this.engine.getCurrentColor();
    const ok = confirm(`確定要讓「${COLOR_DEFS[curColor].name}」跳過本局後續所有回合嗎？`);
    if (!ok) return;

    SoundFX.click();
    this.engine.passCurrentColor();
    this._saveState();
    this._onGameStateChanged({ autoSelect: true });
  },

  /* ===================== 結算彈窗 ===================== */
  _showResultModal() {
    const rankings = this.engine.getRankings();
    const winners = rankings.filter(r => r.rank === 1);
    const winnerNames = winners.map(w => w.player.name).join(' & ');

    this.dom.winnerBanner.innerHTML = `
      🎉 恭喜 <strong>${this._escapeHtml(winnerNames)}</strong> 獲勝！
      <small>剩餘格數最少：僅剩 ${winners[0].remainingSquares} 格（共放了 ${winners[0].placedSquares} 格）</small>
    `;

    const medals = ['🥇', '🥈', '🥉', '4️⃣'];
    this.dom.rankingList.innerHTML = '';
    rankings.forEach((row, idx) => {
      const el = document.createElement('div');
      el.className = `rank-row ${row.rank === 1 ? 'first' : ''}`;
      const dots = row.player.colors.map(c => `<span class="color-dot ${c}"></span>`).join('');
      el.innerHTML = `
        <div class="rank-left">
          <div class="rank-medal">${medals[row.rank - 1] || `#${row.rank}`}</div>
          <div>
            <div class="rank-name">${dots} ${this._escapeHtml(row.player.name)}</div>
            <div class="rank-sub">已擺放 ${row.placedSquares} / ${row.totalSquares} 格 · 剩 ${row.remainingPieces} 枚方塊</div>
          </div>
        </div>
        <div class="rank-score">
          <strong>剩 ${row.remainingSquares} 格</strong>
          <span>第 ${row.rank} 名</span>
        </div>
      `;
      this.dom.rankingList.appendChild(el);
    });

    this.dom.resultModal.classList.remove('hidden');
  },

  /* ===================== 工具函式 ===================== */
  _saveState() {
    try {
      localStorage.setItem(SAVE_KEY, this.engine.serialize());
    } catch {
      // 忽略私密瀏覽限制
    }
  },

  showToast(message, type = '') {
    const el = this.dom.toast;
    el.textContent = message;
    el.className = `toast ${type}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2400);
  },

  _escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, s => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[s]));
  }
};

document.addEventListener('DOMContentLoaded', () => App.init());
