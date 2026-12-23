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
  gameStarted: false,        // 是否已由使用者選定模式並開始對局（未選前不啟動倒數）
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

  // 單人設定暫存
  soloMode: '4p',
  soloAiDiff: 'ai-normal',

  // 連線模式狀態
  isOnlineMode: false,
  onlineCreateCount: 4,
  onlineCreate2pMode: '2p-duo',
  onlineState: null,
  onlineMySeatIndex: -1,
  onlineLastMoveSeq: -1,
  onlineOfflineMap: {},
  onlineOfflineCheckTimer: null,
  onlineAiTakeoverTimer: null,
  onlineSubmitting: false,

  toastTimer: null,

  init() {
    this._loadTeacherHintCfg();
    this._cacheDom();
    this._bindEvents();
    this._registerServiceWorker();

    // 檢查網址是否帶有 ?room=XXXX（掃 QR Code 自動加入房間）
    const urlRoom = new URLSearchParams(location.search).get('room');
    if (urlRoom && /^\d{4}$/.test(urlRoom.trim())) {
      this._prepareIdleBoard();
      this._setupResizeObserver();
      this._joinOnlineRoom(urlRoom.trim());
      return;
    }

    // 每次進入一律先讓使用者選擇「多人連線」或「單人練習」，不自動直接開局
    this._prepareIdleBoard();
    this._setupResizeObserver();
    this.openSetupModal('online');
  },

  /** 初始化背景預覽棋盤（尚未開始對局，不啟動倒數與自動存檔） */
  _prepareIdleBoard() {
    this._cancelAI();
    this.gameStarted = false;
    this.isOnlineMode = false;
    this.engine.reset('4p', [
      { name: '玩家 1', type: 'human' },
      { name: '電腦小黃', type: 'ai-normal' },
      { name: '電腦小紅', type: 'ai-normal' },
      { name: '電腦小綠', type: 'ai-normal' }
    ], this._getHintOptions());
    this._onGameStateChanged({ autoSelect: false });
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
      btnLeaveOnline: document.getElementById('btnLeaveOnline'),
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
      setupMainTabs: document.getElementById('setupMainTabs'),
      setupTabOnline: document.getElementById('setupTabOnline'),
      setupTabSolo: document.getElementById('setupTabSolo'),
      inputOnlineNickname: document.getElementById('inputOnlineNickname'),
      onlineCountSelector: document.getElementById('onlineCountSelector'),
      online2pModeRow: document.getElementById('online2pModeRow'),
      onlineModeDesc: document.getElementById('onlineModeDesc'),
      btnCreateRoom: document.getElementById('btnCreateRoom'),
      inputRoomCode: document.getElementById('inputRoomCode'),
      btnJoinRoom: document.getElementById('btnJoinRoom'),
      onlineEntryError: document.getElementById('onlineEntryError'),
      soloModeSelector: document.getElementById('soloModeSelector'),
      soloAiDiffSelector: document.getElementById('soloAiDiffSelector'),
      inputSoloName: document.getElementById('inputSoloName'),
      btnResumeSolo: document.getElementById('btnResumeSolo'),
      btnStartSolo: document.getElementById('btnStartSolo'),
      setupHintSummaryText: document.getElementById('setupHintSummaryText'),
      btnOpenTeacherFromSetup: document.getElementById('btnOpenTeacherFromSetup'),

      lobbyModal: document.getElementById('lobbyModal'),
      lobbyConnBadge: document.getElementById('lobbyConnBadge'),
      btnLobbyLeave: document.getElementById('btnLobbyLeave'),
      lobbyQrWrap: document.getElementById('lobbyQrWrap'),
      lobbyRoomCode: document.getElementById('lobbyRoomCode'),
      lobbyModeSummary: document.getElementById('lobbyModeSummary'),
      btnCopyRoomLink: document.getElementById('btnCopyRoomLink'),
      lobbyHostControls: document.getElementById('lobbyHostControls'),
      lobbyCountSelector: document.getElementById('lobbyCountSelector'),
      lobby2pModeRow: document.getElementById('lobby2pModeRow'),
      lobbySeatHeader: document.getElementById('lobbySeatHeader'),
      lobbySeatList: document.getElementById('lobbySeatList'),
      lobbyWaitTip: document.getElementById('lobbyWaitTip'),
      btnLobbyStart: document.getElementById('btnLobbyStart'),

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
    this.dom.btnLeaveOnline.addEventListener('click', () => this.handleLeaveOnlineRoom());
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

    // Setup Modal events (Online 2~4P + Solo vs AI)
    this.dom.btnCloseSetup.addEventListener('click', () => this.dom.setupModal.classList.add('hidden'));

    this.dom.setupMainTabs.addEventListener('click', e => {
      const btn = e.target.closest('.setup-main-tab');
      if (!btn) return;
      SoundFX.click();
      this._switchSetupTab(btn.dataset.tab);
    });

    this.dom.onlineCountSelector.addEventListener('click', e => {
      const btn = e.target.closest('.mode-opt');
      if (!btn) return;
      SoundFX.click();
      this.onlineCreateCount = parseInt(btn.dataset.count, 10);
      this._renderOnlineSetupOptions();
    });

    this.dom.online2pModeRow.addEventListener('click', e => {
      const btn = e.target.closest('.sub-mode-opt');
      if (!btn) return;
      SoundFX.click();
      this.onlineCreate2pMode = btn.dataset['2pmode'];
      this._renderOnlineSetupOptions();
    });

    this.dom.btnCreateRoom.addEventListener('click', () => this._createOnlineRoom());
    this.dom.btnJoinRoom.addEventListener('click', () => this._joinOnlineRoom(this.dom.inputRoomCode.value));
    this.dom.inputRoomCode.addEventListener('keydown', e => {
      if (e.key === 'Enter') this._joinOnlineRoom(this.dom.inputRoomCode.value);
    });

    this.dom.soloModeSelector.addEventListener('click', e => {
      const btn = e.target.closest('.preset-btn');
      if (!btn) return;
      SoundFX.click();
      this.soloMode = btn.dataset.solomode;
      this.dom.soloModeSelector.querySelectorAll('.preset-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.solomode === this.soloMode);
      });
    });

    this.dom.soloAiDiffSelector.addEventListener('click', e => {
      const btn = e.target.closest('.mode-opt');
      if (!btn) return;
      SoundFX.click();
      this.soloAiDiff = btn.dataset.diff;
      this.dom.soloAiDiffSelector.querySelectorAll('.mode-opt').forEach(b => {
        b.classList.toggle('active', b.dataset.diff === this.soloAiDiff);
      });
    });

    this.dom.btnResumeSolo.addEventListener('click', () => {
      const saved = localStorage.getItem(SAVE_KEY);
      if (!saved) return;
      if (this.isOnlineMode) this._exitOnlineCleanly();
      if (this.engine.deserialize(saved) && !this.engine.gameOver) {
        this.gameStarted = true;
        this.isOnlineMode = false;
        this.dom.setupModal.classList.add('hidden');
        SoundFX.click();
        this._onGameStateChanged({ autoSelect: true });
        this.showToast('已還原上次未完成的單人對局！', 'success');
      }
    });

    this.dom.btnStartSolo.addEventListener('click', () => {
      if (this.isOnlineMode) this._exitOnlineCleanly();
      const name = (this.dom.inputSoloName.value || '').trim() || '玩家 1';
      this.dom.setupModal.classList.add('hidden');
      SoundFX.click();
      this._startSoloGame(this.soloMode, this.soloAiDiff, name, true);
    });

    // Online Lobby Modal events
    this.dom.btnLobbyLeave.addEventListener('click', () => this.handleLeaveOnlineRoom());
    this.dom.btnCopyRoomLink.addEventListener('click', () => this._copyRoomInviteLink());
    this.dom.btnLobbyStart.addEventListener('click', () => this._hostStartOnlineGame());

    this.dom.lobbyCountSelector.addEventListener('click', e => {
      const btn = e.target.closest('.mode-opt');
      if (!btn) return;
      SoundFX.click();
      this._hostChangeLobbyConfig(parseInt(btn.dataset.count, 10), null);
    });

    this.dom.lobby2pModeRow.addEventListener('click', e => {
      const btn = e.target.closest('.sub-mode-opt');
      if (!btn) return;
      SoundFX.click();
      this._hostChangeLobbyConfig(null, btn.dataset['2pmode']);
    });

    // Result Modal events
    this.dom.btnCloseResult.addEventListener('click', () => this.dom.resultModal.classList.add('hidden'));
    this.dom.btnInspectBoard.addEventListener('click', () => this.dom.resultModal.classList.add('hidden'));
    this.dom.btnPlayAgain.addEventListener('click', () => {
      this.dom.resultModal.classList.add('hidden');
      if (this.isOnlineMode && this.onlineState && this.onlineState.meta) {
        if (this.onlineState.meta.hostId === BlokusOnline.getMyPlayerId()) {
          BlokusOnline.returnToLobby();
        } else {
          this.handleLeaveOnlineRoom();
        }
      } else {
        this.openSetupModal('solo');
      }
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

  openSetupModal(defaultTab = null) {
    this.dom.setupHintSummaryText.textContent = this._formatHintSummary();
    this.dom.onlineEntryError.classList.add('hidden');
    this._renderOnlineSetupOptions();
    this._updateResumeSoloButton();
    const tab = defaultTab || (this.isOnlineMode ? 'online' : 'online');
    this._switchSetupTab(tab);
    this.dom.setupModal.classList.remove('hidden');
  },

  _updateResumeSoloButton() {
    if (!this.dom.btnResumeSolo) return;
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && !d.gameOver && (d.moveCount || 0) > 0) {
          const cfg = MODE_CONFIGS[d.modeId] || MODE_CONFIGS['4p'];
          this.dom.btnResumeSolo.textContent = `▶️ 繼續上次未完成的單人對局（${cfg.shortLabel}・已下 ${d.moveCount} 手）`;
          this.dom.btnResumeSolo.classList.remove('hidden');
          return;
        }
      }
    } catch {}
    this.dom.btnResumeSolo.classList.add('hidden');
  },

  _switchSetupTab(tab) {
    this.dom.setupMainTabs.querySelectorAll('.setup-main-tab').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    this.dom.setupTabOnline.classList.toggle('hidden', tab !== 'online');
    this.dom.setupTabSolo.classList.toggle('hidden', tab !== 'solo');
  },

  _getOnlineModeId(count, twoPMode) {
    if (count === 2) return twoPMode === '2p-classic' ? '2p-classic' : '2p-duo';
    if (count === 3) return '3p';
    return '4p';
  },

  _renderOnlineSetupOptions() {
    this.dom.onlineCountSelector.querySelectorAll('.mode-opt').forEach(b => {
      b.classList.toggle('active', parseInt(b.dataset.count, 10) === this.onlineCreateCount);
    });
    this.dom.online2pModeRow.classList.toggle('hidden', this.onlineCreateCount !== 2);
    this.dom.online2pModeRow.querySelectorAll('.sub-mode-opt').forEach(b => {
      b.classList.toggle('active', b.dataset['2pmode'] === this.onlineCreate2pMode);
    });
    const modeId = this._getOnlineModeId(this.onlineCreateCount, this.onlineCreate2pMode);
    this.dom.onlineModeDesc.textContent = MODE_CONFIGS[modeId].description;
  },

  _startSoloGame(modeId, aiDiff, playerName, notify = true) {
    this._cancelAI();
    this.gameStarted = true;
    this.isOnlineMode = false;
    const hintOpts = this._getHintOptions();
    const name = (playerName || '').trim() || '玩家 1';

    if (modeId === '2p-duo') {
      this.engine.reset('2p-duo', [
        { name, type: 'human' },
        { name: '電腦小紅', type: aiDiff }
      ], hintOpts);
    } else {
      this.engine.reset('4p', [
        { name, type: 'human' },
        { name: '電腦小黃', type: aiDiff },
        { name: '電腦小紅', type: aiDiff },
        { name: '電腦小綠', type: aiDiff }
      ], hintOpts);
    }
    this._saveState();
    this._onGameStateChanged({ autoSelect: true });
    if (notify) this.showToast(`開始單人練習（${MODE_CONFIGS[this.engine.modeId].label}）！`, 'success');
  },

  /* ===================== 2～4 人連線對戰與離線 AI 代打 ===================== */
  _showOnlineError(msg) {
    this.dom.onlineEntryError.textContent = msg;
    this.dom.onlineEntryError.classList.remove('hidden');
  },

  async _createOnlineRoom() {
    this.dom.onlineEntryError.classList.add('hidden');
    this.dom.btnCreateRoom.disabled = true;
    const oldText = this.dom.btnCreateRoom.textContent;
    this.dom.btnCreateRoom.textContent = '建立中…';

    try {
      if (this.isOnlineMode) await this._exitOnlineCleanly();
      const targetPlayers = this.onlineCreateCount;
      const modeId = this._getOnlineModeId(targetPlayers, this.onlineCreate2pMode);
      const nick = (this.dom.inputOnlineNickname.value || '').trim() || '玩家 1';

      const { code, publicState } = await BlokusOnline.createRoom({
        targetPlayers,
        modeId,
        playerName: nick,
        hintLimit: this.teacherHintLimit,
        hintDelaySec: this.teacherHintDelaySec
      });

      this.dom.setupModal.classList.add('hidden');
      this._enterOnlineSession(code, publicState);
      SoundFX.click();
    } catch (err) {
      this._showOnlineError(err.message || '建立房間失敗，請檢查網路連線。');
    } finally {
      this.dom.btnCreateRoom.disabled = false;
      this.dom.btnCreateRoom.textContent = oldText;
    }
  },

  async _joinOnlineRoom(rawCode) {
    this.dom.onlineEntryError.classList.add('hidden');
    this.dom.btnJoinRoom.disabled = true;
    try {
      if (this.isOnlineMode) await this._exitOnlineCleanly();
      const nick = (this.dom.inputOnlineNickname.value || '').trim();
      const { code, publicState } = await BlokusOnline.joinRoom(rawCode, nick);
      this.dom.setupModal.classList.add('hidden');
      this._enterOnlineSession(code, publicState);
      SoundFX.click();
    } catch (err) {
      this.openSetupModal('online');
      this._showOnlineError(err.message || '加入房間失敗，請確認房號。');
    } finally {
      this.dom.btnJoinRoom.disabled = false;
    }
  },

  _enterOnlineSession(code, initialState) {
    this._cancelAI();
    this.isOnlineMode = true;
    this.onlineState = initialState;
    this.onlineLastMoveSeq = -1;
    this.onlineOfflineMap = {};
    this.onlineSubmitting = false;

    // 清除網址列 ?room= 參數避免重整重複觸發
    try {
      const cleanUrl = location.origin + location.pathname;
      history.replaceState(null, '', cleanUrl);
    } catch {}

    BlokusOnline.startSync(
      code,
      state => this._onOnlineStateUpdate(state),
      conn => {
        if (!this.dom.lobbyConnBadge) return;
        if (conn === 'connected') {
          this.dom.lobbyConnBadge.textContent = '🟢 已連線';
          this.dom.lobbyConnBadge.classList.remove('reconnecting');
        } else {
          this.dom.lobbyConnBadge.textContent = '🟡 重新連線中…';
          this.dom.lobbyConnBadge.classList.add('reconnecting');
        }
      }
    );

    if (this.onlineOfflineCheckTimer) clearInterval(this.onlineOfflineCheckTimer);
    this.onlineOfflineCheckTimer = setInterval(() => {
      if (this.isOnlineMode && this.onlineState) {
        this._checkOnlineOfflineAndFailover();
      }
    }, 2000);

    this._onOnlineStateUpdate(initialState);
  },

  async _exitOnlineCleanly() {
    this._cancelAI();
    if (this.onlineOfflineCheckTimer) {
      clearInterval(this.onlineOfflineCheckTimer);
      this.onlineOfflineCheckTimer = null;
    }
    if (this.onlineAiTakeoverTimer) {
      clearTimeout(this.onlineAiTakeoverTimer);
      this.onlineAiTakeoverTimer = null;
    }
    this.isOnlineMode = false;
    this.onlineState = null;
    this.onlineMySeatIndex = -1;
    this.onlineLastMoveSeq = -1;
    this.onlineOfflineMap = {};
    this.onlineSubmitting = false;
    this.dom.lobbyModal.classList.add('hidden');
    await BlokusOnline.leaveRoom();
  },

  async handleLeaveOnlineRoom() {
    if (!this.isOnlineMode) return;
    const inGame = this.onlineState && this.onlineState.meta && this.onlineState.meta.status === 'playing';
    if (inGame) {
      const ok = confirm('確定要離開這場連線對戰嗎？（離開後將自動改由 AI 替你代打）');
      if (!ok) return;
    }
    await this._exitOnlineCleanly();
    this._startSoloGame('4p', 'ai-normal', '玩家 1', false);
    this.openSetupModal('online');
    this.showToast('已離開連線房間');
  },

  _copyRoomInviteLink() {
    const code = BlokusOnline.getActiveRoomCode();
    if (!code) return;
    const url = `${location.origin}${location.pathname}?room=${code}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        SoundFX.click();
        this.showToast('已複製房間邀請連結！', 'success');
      }).catch(() => this.showToast(`房號：${code}`));
    } else {
      this.showToast(`房號：${code}`);
    }
  },

  async _hostChangeLobbyConfig(newCount, new2pMode) {
    if (!this.onlineState || !this.onlineState.meta) return;
    const meta = this.onlineState.meta;
    if (meta.hostId !== BlokusOnline.getMyPlayerId()) return;

    const seats = BlokusOnline.getSortedSeats(this.onlineState);
    const targetPlayers = newCount || meta.targetPlayers || 4;
    if (targetPlayers < seats.length) {
      this.showToast(`目前已有 ${seats.length} 人入座，人數不可小於已入座人數`, 'error');
      return;
    }
    const twoPMode = new2pMode || (meta.modeId === '2p-classic' ? '2p-classic' : '2p-duo');
    const modeId = this._getOnlineModeId(targetPlayers, twoPMode);

    await BlokusOnline.updateLobbyConfig({
      targetPlayers,
      modeId,
      hintLimit: this.teacherHintLimit,
      hintDelaySec: this.teacherHintDelaySec
    });
  },

  async _hostStartOnlineGame() {
    if (!this.onlineState || !this.onlineState.meta) return;
    const meta = this.onlineState.meta;
    if (meta.hostId !== BlokusOnline.getMyPlayerId()) return;

    const seats = BlokusOnline.getSortedSeats(this.onlineState);
    if (seats.length !== meta.targetPlayers) {
      this.showToast(`需要 ${meta.targetPlayers} 位真人入座才可開始（目前 ${seats.length} 人）`, 'error');
      return;
    }

    this.dom.btnLobbyStart.disabled = true;
    try {
      const tempEngine = new BlokusEngine();
      const playerConfigs = seats.map((s, idx) => ({
        name: s.name || `玩家 ${idx + 1}`,
        type: 'human'
      }));
      tempEngine.reset(meta.modeId, playerConfigs, {
        hintLimit: typeof meta.hintLimit === 'number' ? meta.hintLimit : this.teacherHintLimit,
        hintDelaySec: typeof meta.hintDelaySec === 'number' ? meta.hintDelaySec : this.teacherHintDelaySec
      });
      await BlokusOnline.startGame(tempEngine.serialize());
      SoundFX.click();
    } catch (err) {
      this.showToast(err.message || '無法開始對戰', 'error');
      this.dom.btnLobbyStart.disabled = false;
    }
  },

  _onOnlineStateUpdate(state) {
    if (!this.isOnlineMode) return;
    if (!state || !state.meta) {
      // 房主已關閉房間
      this._exitOnlineCleanly();
      this._startSoloGame('4p', 'ai-normal', '玩家 1', false);
      this.openSetupModal('online');
      this.showToast('房主已關閉房間', 'error');
      return;
    }

    this.onlineState = state;
    const myId = BlokusOnline.getMyPlayerId();
    const mySeat = state.seats && state.seats[myId];
    this.onlineMySeatIndex = mySeat ? mySeat.seatIndex : -1;

    if (state.meta.status === 'lobby') {
      this.onlineLastMoveSeq = -1;
      this.onlineOfflineMap = {};
      if (this.onlineAiTakeoverTimer) {
        clearTimeout(this.onlineAiTakeoverTimer);
        this.onlineAiTakeoverTimer = null;
      }
      this.dom.resultModal.classList.add('hidden');
      this._renderLobbyModal(state);
      this.dom.lobbyModal.classList.remove('hidden');
      return;
    }

    // 對局進行中或已結束
    this.gameStarted = true;
    this.dom.lobbyModal.classList.add('hidden');
    if (state.game && state.game.engineJson) {
      const seq = state.game.moveSeq || 0;
      if (seq !== this.onlineLastMoveSeq) {
        const prevSeq = this.onlineLastMoveSeq;
        this.onlineLastMoveSeq = seq;
        this.onlineSubmitting = false;
        if (this.onlineAiTakeoverTimer) {
          clearTimeout(this.onlineAiTakeoverTimer);
          this.onlineAiTakeoverTimer = null;
        }
        this.engine.deserialize(state.game.engineJson);
        if (prevSeq >= 0) {
          SoundFX.place();
          if (state.game.lastActionByAI && state.meta.lastEvent) {
            this.showToast(state.meta.lastEvent);
          }
        }
        this._onGameStateChanged({ autoSelect: true });
      }
    }

    this._checkOnlineOfflineAndFailover();
  },

  _renderLobbyModal(state) {
    const meta = state.meta;
    const isHost = meta.hostId === BlokusOnline.getMyPlayerId();
    const seats = BlokusOnline.getSortedSeats(state);
    const target = meta.targetPlayers || 4;
    const cfg = MODE_CONFIGS[meta.modeId] || MODE_CONFIGS['4p'];

    this.dom.lobbyRoomCode.textContent = meta.roomCode;
    this.dom.lobbyModeSummary.textContent = `${cfg.label} · ${cfg.boardSize}×${cfg.boardSize}`;

    // 生成離線 QR Code（僅當房號變動時重繪）
    if (this.dom.lobbyQrWrap.dataset.code !== meta.roomCode) {
      this.dom.lobbyQrWrap.dataset.code = meta.roomCode;
      const inviteUrl = `${location.origin}${location.pathname}?room=${meta.roomCode}`;
      if (window.SimpleQR && typeof window.SimpleQR.toSVG === 'function') {
        this.dom.lobbyQrWrap.innerHTML = window.SimpleQR.toSVG(inviteUrl, { pixelSize: 136 });
      }
    }

    // 房主設定區
    this.dom.lobbyHostControls.classList.toggle('hidden', !isHost);
    if (isHost) {
      this.dom.lobbyCountSelector.querySelectorAll('.mode-opt').forEach(b => {
        b.classList.toggle('active', parseInt(b.dataset.count, 10) === target);
      });
      this.dom.lobby2pModeRow.classList.toggle('hidden', target !== 2);
      this.dom.lobby2pModeRow.querySelectorAll('.sub-mode-opt').forEach(b => {
        b.classList.toggle('active', b.dataset['2pmode'] === meta.modeId);
      });
    }

    // 座位列表
    this.dom.lobbySeatHeader.textContent = `入座名單（${seats.length} / ${target} 人）`;
    const colorSets = {
      '4p': [['blue'], ['yellow'], ['red'], ['green']],
      '3p': [['blue'], ['red'], ['green']],
      '2p-classic': [['blue', 'red'], ['yellow', 'green']],
      '2p-duo': [['blue'], ['red']]
    }[meta.modeId] || [['blue'], ['yellow'], ['red'], ['green']];

    this.dom.lobbySeatList.innerHTML = '';
    for (let i = 0; i < target; i++) {
      const seat = seats.find(s => s.seatIndex === i);
      const dots = (colorSets[i] || ['blue']).map(c => `<span class="color-dot ${c}"></span>`).join('');
      const row = document.createElement('div');
      row.className = `lobby-seat-row ${seat ? '' : 'empty'}`;

      if (seat) {
        const isMe = seat.id === BlokusOnline.getMyPlayerId();
        const isSeatHost = seat.id === meta.hostId;
        const offline = BlokusOnline.isSeatOffline(seat);
        const tags = [
          isSeatHost ? '<span class="pill-ai-tag">房主</span>' : '',
          isMe ? '<span class="pill-me-tag">你</span>' : ''
        ].join(' ');
        row.innerHTML = `
          <div class="lobby-seat-left">${dots} <span>${this._escapeHtml(seat.name)}</span> ${tags}</div>
          <span>${offline ? '🟡 離線' : '🟢 已就緒'}</span>
        `;
      } else {
        row.innerHTML = `
          <div class="lobby-seat-left">${dots} <span>等待同學掃碼入座…</span></div>
          <span>空位</span>
        `;
      }
      this.dom.lobbySeatList.appendChild(row);
    }

    // 底部按鈕
    const ready = seats.length === target;
    if (isHost) {
      this.dom.btnLobbyStart.classList.remove('hidden');
      this.dom.btnLobbyStart.disabled = !ready;
      this.dom.btnLobbyStart.textContent = ready
        ? `🚀 開始對戰（${seats.length}/${target}）`
        : `等待入座（${seats.length}/${target}）`;
      this.dom.lobbyWaitTip.textContent = ready
        ? '全員到齊！房主可按下開始對戰'
        : `還差 ${target - seats.length} 位同學，請掃 QR Code 或輸入房號 ${meta.roomCode}`;
    } else {
      this.dom.btnLobbyStart.classList.add('hidden');
      this.dom.lobbyWaitTip.textContent = ready
        ? '全員到齊，等待房主按下開始對戰…'
        : `等待其他同學入座（${seats.length}/${target}）…`;
    }
  },

  _getSeatByIndex(seatIndex) {
    if (!this.onlineState || !this.onlineState.seats) return null;
    return Object.values(this.onlineState.seats).find(s => s && s.seatIndex === seatIndex) || null;
  },

  _isSeatCurrentlyOffline(seatIndex) {
    if (!this.isOnlineMode) return false;
    const seat = this._getSeatByIndex(seatIndex);
    return BlokusOnline.isSeatOffline(seat);
  },

  _checkOnlineOfflineAndFailover() {
    if (!this.isOnlineMode || !this.onlineState || !this.onlineState.meta) return;
    if (this.onlineState.meta.status !== 'playing') return;

    const now = Date.now();
    const seats = BlokusOnline.getSortedSeats(this.onlineState);
    let statusChanged = false;

    for (const s of seats) {
      const offline = BlokusOnline.isSeatOffline(s, now);
      const prev = !!this.onlineOfflineMap[s.seatIndex];
      if (offline !== prev) {
        this.onlineOfflineMap[s.seatIndex] = offline;
        statusChanged = true;
        if (offline) {
          this.showToast(`⚠️ ${s.name} 已離線／休眠，將改由 AI 代打！`, 'error');
        } else {
          this.showToast(`✅ ${s.name} 已重新連線，恢復手動操作！`, 'success');
        }
      }
    }

    if (statusChanged) {
      this._renderScoreboard();
      this._renderFooterStatus();
    }

    // 檢查目前輪到的玩家是否離線，若是則由指定在線端觸發 AI 代打
    if (this.engine.gameOver) return;
    const curPlayer = this.engine.getCurrentPlayer();
    const curSeat = this._getSeatByIndex(curPlayer.id);
    if (!curSeat || !BlokusOnline.isSeatOffline(curSeat, now)) {
      if (this.onlineAiTakeoverTimer) {
        clearTimeout(this.onlineAiTakeoverTimer);
        this.onlineAiTakeoverTimer = null;
      }
      return;
    }

    const designatedId = BlokusOnline.getDesignatedAIFailoverPlayerId(this.onlineState, now);
    if (designatedId !== BlokusOnline.getMyPlayerId()) return;
    if (this.onlineSubmitting || this.onlineAiTakeoverTimer) return;

    const expectedSeq = this.onlineLastMoveSeq;
    const curColor = this.engine.getCurrentColor();
    this.onlineAiTakeoverTimer = setTimeout(async () => {
      this.onlineAiTakeoverTimer = null;
      if (!this.isOnlineMode || this.engine.gameOver || this.onlineSubmitting) return;
      if (this.onlineLastMoveSeq !== expectedSeq) return;

      // 再次確認仍處於離線狀態
      const latestSeat = this._getSeatByIndex(curPlayer.id);
      if (!latestSeat || !BlokusOnline.isSeatOffline(latestSeat)) return;

      this.onlineSubmitting = true;
      try {
        const tempEngine = new BlokusEngine();
        tempEngine.deserialize(this.engine.serialize());
        const move = BlokusAI.chooseMove(tempEngine, curColor, 'ai-normal');
        if (!move) {
          tempEngine.passCurrentColor();
        } else {
          tempEngine.placePiece(curColor, move.pieceId, move.cells, move.baseR, move.baseC);
        }
        await BlokusOnline.commitGameState({
          engineJson: tempEngine.serialize(),
          expectedMoveSeq: expectedSeq,
          lastEvent: `🤖 ${latestSeat.name} 離線中，已由 AI 代打落子`,
          isFinished: tempEngine.gameOver,
          byAI: true,
          actionSeat: latestSeat.seatIndex
        });
      } finally {
        this.onlineSubmitting = false;
      }
    }, 950);
  },

  /* ===================== 畫面更新核心 ===================== */
  _onGameStateChanged({ autoSelect = false } = {}) {
    this.hoverPos = null;
    this.stagedPos = null;
    this.turnHintActive = false;
    this._resetTurnHintTimer();
    this.dom.resultModal.classList.add('hidden');

    const cfg = MODE_CONFIGS[this.engine.modeId];
    if (this.isOnlineMode && this.onlineState && this.onlineState.meta) {
      this.dom.modeBadge.textContent = `🌐 房號 ${this.onlineState.meta.roomCode} · ${cfg.shortLabel}`;
    } else {
      this.dom.modeBadge.textContent = `單人 · ${cfg.shortLabel}`;
    }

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

    if (!this.gameStarted) {
      this.dom.statusText.textContent = '請點選右上角「🎮 新局」選擇多人連線或單人練習';
    } else if (this.engine.gameOver) {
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
      const isMe = this.isOnlineMode && p.id === this.onlineMySeatIndex;
      const isOfflineAI = this.isOnlineMode && this._isSeatCurrentlyOffline(p.id);
      let roleTag = '';
      if (this.isOnlineMode) {
        if (isOfflineAI) roleTag = `<span class="pill-offline-ai">🤖 離線AI代打</span>`;
        else if (isMe) roleTag = `<span class="pill-me-tag">你</span>`;
      } else if (p.type !== 'human') {
        roleTag = `<span class="pill-ai-tag">${p.type === 'ai-easy' ? 'AI簡' : 'AI'}</span>`;
      }
      const passTag = allPassed ? `<span class="pill-pass-tag">已結束</span>` : '';

      pill.innerHTML = `
        <div class="pill-dots">${dotsHtml}</div>
        <span class="pill-name">${this._escapeHtml(p.name)}</span>
        ${roleTag}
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

    if (!this.gameStarted) {
      this.dom.statusText.textContent = '請點選右上角「🎮 新局」選擇多人連線或單人練習';
    } else if (this.engine.gameOver) {
      const top = this.engine.getRankings()[0];
      this.dom.statusText.textContent = `遊戲結束！冠軍：${top.player.name}（剩 ${top.remainingSquares} 格）`;
    } else if (!this._isHumanTurn()) {
      const neutralNote = (this.engine.modeId === '3p' && curColor === this.engine.neutralColor) ? '（中立黃色）' : `（${colorDef.name}）`;
      if (this.isOnlineMode) {
        if (this._isSeatCurrentlyOffline(curPlayer.id)) {
          this.dom.statusText.textContent = `🤖 ${curPlayer.name} 已離線，目前改由 AI 代打${neutralNote}…`;
        } else {
          this.dom.statusText.textContent = `⏳ 等待 ${curPlayer.name}${neutralNote} 落子…`;
        }
      } else {
        this.dom.statusText.textContent = `🤖 ${curPlayer.name}${neutralNote} 正在思考…`;
      }
    } else {
      const cs = this.engine.colorState[curColor];
      const neutralNote = (this.engine.modeId === '3p' && curColor === this.engine.neutralColor) ? '操作中立黃色' : colorDef.name;
      const firstTip = !cs.hasPlacedFirst
        ? (this.engine.startType === 'duo-stars' ? '，首枚須覆蓋 ★ 起點' : '，首枚須覆蓋棋盤角落')
        : '';
      this.dom.statusText.textContent = `輪到 ${curPlayer.name}（${neutralNote}）${firstTip}`;
    }

    this.dom.btnUndo.classList.toggle('hidden', this.isOnlineMode);
    this.dom.btnLeaveOnline.classList.toggle('hidden', !this.isOnlineMode);
    this.dom.btnUndo.disabled = this.isOnlineMode || this.engine.history.length === 0;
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

    if (this.gameStarted && !this.engine.gameOver && this._isHumanTurn() && this.engine.hintLimit !== 0) {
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

    if (!this.gameStarted || this.engine.gameOver || !this._isHumanTurn()) {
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
    if (!this.gameStarted || this.engine.gameOver) return false;
    const p = this.engine.getCurrentPlayer();
    if (!p) return false;
    if (this.isOnlineMode) {
      return !this.onlineSubmitting && p.id === this.onlineMySeatIndex;
    }
    return p.type === 'human';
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

  async _attemptPlace(baseR, baseC) {
    const curColor = this.engine.getCurrentColor();
    const curPlayer = this.engine.getCurrentPlayer();

    if (this.isOnlineMode) {
      if (!this._isHumanTurn()) return;
      const tempEngine = new BlokusEngine();
      tempEngine.deserialize(this.engine.serialize());
      const res = tempEngine.placePiece(curColor, this.selectedPieceId, this.selectedCells, baseR, baseC);
      if (!res.ok) {
        SoundFX.error();
        this.showToast(res.reason, 'error');
        return;
      }

      this.onlineSubmitting = true;
      this.stagedPos = null;
      this._updatePreviewOverlay();

      const expectedSeq = this.onlineLastMoveSeq;
      const skipMsg = (res.skippedColors && res.skippedColors.length > 0)
        ? `（${res.skippedColors.map(c => COLOR_DEFS[c].name).join('、')}已無處可放）`
        : '';
      const commitRes = await BlokusOnline.commitGameState({
        engineJson: tempEngine.serialize(),
        expectedMoveSeq: expectedSeq,
        lastEvent: `${curPlayer.name} 放下了方塊${skipMsg}`,
        isFinished: tempEngine.gameOver,
        byAI: false,
        actionSeat: this.onlineMySeatIndex
      });

      this.onlineSubmitting = false;
      if (commitRes.ok && commitRes.state) {
        this._onOnlineStateUpdate(commitRes.state);
      } else if (commitRes.conflict && commitRes.latestState) {
        this._onOnlineStateUpdate(commitRes.latestState);
      } else {
        this.showToast('網路同步失敗，請重試', 'error');
      }
      return;
    }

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
    if (this.isOnlineMode) return;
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
    if (this.isOnlineMode) return;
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

  async handleManualPass() {
    if (this.engine.gameOver || !this._isHumanTurn()) return;
    const curColor = this.engine.getCurrentColor();
    const curPlayer = this.engine.getCurrentPlayer();
    const ok = confirm(`確定要讓「${COLOR_DEFS[curColor].name}」跳過本局後續所有回合嗎？`);
    if (!ok) return;

    SoundFX.click();
    if (this.isOnlineMode) {
      this.onlineSubmitting = true;
      const tempEngine = new BlokusEngine();
      tempEngine.deserialize(this.engine.serialize());
      tempEngine.passCurrentColor();
      const res = await BlokusOnline.commitGameState({
        engineJson: tempEngine.serialize(),
        expectedMoveSeq: this.onlineLastMoveSeq,
        lastEvent: `${curPlayer.name} 跳過了 ${COLOR_DEFS[curColor].name}`,
        isFinished: tempEngine.gameOver,
        byAI: false,
        actionSeat: this.onlineMySeatIndex
      });
      this.onlineSubmitting = false;
      if (res.ok && res.state) this._onOnlineStateUpdate(res.state);
      return;
    }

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

    if (this.isOnlineMode && this.onlineState && this.onlineState.meta) {
      const isHost = this.onlineState.meta.hostId === BlokusOnline.getMyPlayerId();
      this.dom.btnPlayAgain.textContent = isHost ? '🔄 回等候室再來一局' : '🚪 離開房間';
    } else {
      this.dom.btnPlayAgain.textContent = '🔄 再玩一局';
    }

    this.dom.resultModal.classList.remove('hidden');
  },

  /* ===================== 工具函式 ===================== */
  _saveState() {
    if (this.isOnlineMode) return;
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
