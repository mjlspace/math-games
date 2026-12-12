(() => {
  'use strict';

  const STORAGE_KEY = 'polyomino_game_v1';

  // ---------- State ----------
  const state = {
    levelIdx: 0,
    puzzleIdx: 0,
    filter: 'all', // 'all' | '1-3' | '4' | '5'
    soundEnabled: true,
    rotations: {}, // pieceId -> 0|1|2|3 (in tray)
    placed: {},    // pieceId -> { r, c, rot }
    undoStack: [],
    selectedBoardPiece: null,
    selectedTrayPiece: null,
    cellSize: 48,
    gap: 2,
    cleared: {},   // puzzleId -> { placed, timestamp }
    drafts: {},    // puzzleId -> placed
    teacherPin: typeof DEFAULT_TEACHER_PIN !== 'undefined' ? DEFAULT_TEACHER_PIN : 'thjh1234',
    teacherUnlockAll: false,
    teacherUnlockedSession: false,
    teacherSolFilter: 'all',
  };

  // Drag state
  let drag = null;
  let audioCtx = null;
  let toastTimer = null;

  // ---------- DOM Refs ----------
  const $ = (id) => document.getElementById(id);
  const elLevelTabs = $('levelTabs');
  const elPuzzleTitle = $('puzzleTitle');
  const elPuzzleSubtitle = $('puzzleSubtitle');
  const elPuzzleClearedBadge = $('puzzleClearedBadge');
  const elPuzzleDots = $('puzzleDots');
  const elBoardStage = $('boardStage');
  const elBoardFrame = $('boardFrame');
  const elBoardGrid = $('boardGrid');
  const elPlacedLayer = $('placedLayer');
  const elBoardQuickBar = $('boardQuickBar');
  const elSelectedPieceLabel = $('selectedPieceLabel');
  const elFillCount = $('fillCount');
  const elPlacedCount = $('placedCount');
  const elTrayFilters = $('trayFilters');
  const elTrayGrid = $('trayGrid');
  const elDragGhost = $('dragGhost');
  const elTotalStampCount = $('totalStampCount');
  const elBtnSound = $('btnSound');
  const elBtnNextPuzzle = $('btnNextPuzzle');
  const elBtnUndo = $('btnUndo');

  // Modals
  const elWinModal = $('winModal');
  const elStampBookModal = $('stampBookModal');
  const elGuideModal = $('guideModal');
  const elTeacherModal = $('teacherModal');
  const elToast = $('toast');

  function showToast(msg) {
    elToast.textContent = msg;
    elToast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => elToast.classList.remove('show'), 2600);
  }

  function isLevelCleared(levelIdx) {
    const lv = LEVELS[levelIdx];
    return lv.puzzles.every(p => Boolean(state.cleared[p.id]));
  }

  function isLevelUnlocked(levelIdx) {
    if (levelIdx === 0) return true;
    if (state.teacherUnlockAll) return true;
    return isLevelCleared(levelIdx - 1);
  }

  // ---------- Audio (Web Audio API Wooden Marimba) ----------
  function playTone(freq, duration = 0.09, type = 'triangle', gainVal = 0.14, delay = 0) {
    if (!state.soundEnabled) return;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    } catch (_) {}
  }

  function sfxClick() { playTone(520, 0.06, 'triangle', 0.1); }
  function sfxPlace() { playTone(360, 0.08, 'sine', 0.16); playTone(540, 0.08, 'triangle', 0.1, 0.03); }
  function sfxRemove() { playTone(310, 0.07, 'sine', 0.1); }
  function sfxInvalid() { playTone(190, 0.12, 'sawtooth', 0.07); }
  function sfxWin() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => playTone(f, 0.22, 'triangle', 0.16, i * 0.09));
  }

  // ---------- Geometry Helpers ----------
  function getRotatedCells(pieceId, rot) {
    let pts = PIECE_MAP[pieceId].cells.map(([r, c]) => [r, c]);
    const times = ((rot % 4) + 4) % 4;
    for (let i = 0; i < times; i++) {
      pts = pts.map(([r, c]) => [c, -r]);
    }
    const minR = Math.min(...pts.map(p => p[0]));
    const minC = Math.min(...pts.map(p => p[1]));
    return pts.map(([r, c]) => [r - minR, c - minC]);
  }

  function getPieceBounds(cells) {
    const maxR = Math.max(...cells.map(p => p[0]));
    const maxC = Math.max(...cells.map(p => p[1]));
    return { rows: maxR + 1, cols: maxC + 1 };
  }

  function getCurrentLevel() {
    return LEVELS[state.levelIdx];
  }

  function getCurrentPuzzle() {
    return LEVELS[state.levelIdx].puzzles[state.puzzleIdx];
  }

  function getActiveCellSet(puzzle) {
    const set = new Set();
    puzzle.grid.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '#') set.add(`${r},${c}`);
      }
    });
    return set;
  }

  function getOccupiedMap(excludePieceId = null) {
    const map = new Map(); // "r,c" -> pieceId
    for (const [pid, info] of Object.entries(state.placed)) {
      if (pid === excludePieceId) continue;
      const cells = getRotatedCells(pid, info.rot);
      for (const [dr, dc] of cells) {
        map.set(`${info.r + dr},${info.c + dc}`, pid);
      }
    }
    return map;
  }

  function canPlace(pieceId, r, c, rot, excludePieceId = null) {
    const puzzle = getCurrentPuzzle();
    const activeSet = getActiveCellSet(puzzle);
    const occupied = getOccupiedMap(excludePieceId);
    const cells = getRotatedCells(pieceId, rot);
    for (const [dr, dc] of cells) {
      const key = `${r + dr},${c + dc}`;
      if (!activeSet.has(key) || occupied.has(key)) return false;
    }
    return true;
  }

  // ---------- Storage ----------
  function loadStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data.cleared) state.cleared = data.cleared;
      if (data.drafts) state.drafts = data.drafts;
      if (typeof data.soundEnabled === 'boolean') state.soundEnabled = data.soundEnabled;
      if (typeof data.teacherPin === 'string' && data.teacherPin.length >= 4) {
        state.teacherPin = data.teacherPin;
      }
      if (typeof data.teacherUnlockAll === 'boolean') {
        state.teacherUnlockAll = data.teacherUnlockAll;
      }
    } catch (_) {}
  }

  function saveStorage() {
    try {
      const puzzle = getCurrentPuzzle();
      state.drafts[puzzle.id] = JSON.parse(JSON.stringify(state.placed));
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        cleared: state.cleared,
        drafts: state.drafts,
        soundEnabled: state.soundEnabled,
        teacherPin: state.teacherPin,
        teacherUnlockAll: state.teacherUnlockAll,
      }));
    } catch (_) {}
  }

  // ---------- Undo ----------
  function pushUndo() {
    state.undoStack.push(JSON.parse(JSON.stringify(state.placed)));
    if (state.undoStack.length > 40) state.undoStack.shift();
    updateUndoBtn();
  }

  function updateUndoBtn() {
    elBtnUndo.disabled = state.undoStack.length === 0;
  }

  function isHorizontalTray() {
    return window.innerWidth <= 860;
  }

  function updateTrayTip() {
    const tip = $('trayTip');
    if (!tip) return;
    tip.textContent = isHorizontalTray()
      ? '左右滑找方塊，往上拖（或長按）放棋盤；點「↻」旋轉'
      : '上下滑動找方塊，往左拖（或長按）放入棋盤；點「↻」旋轉。';
  }

  // ---------- Sizing ----------
  function computeCellSize() {
    const puzzle = getCurrentPuzzle();
    const rows = puzzle.grid.length;
    const cols = puzzle.grid[0].length;
    const rect = elBoardStage.getBoundingClientRect();
    const compact = window.innerWidth <= 860;
    const padX = compact ? 24 : 76;
    const padY = compact ? 28 : 96;
    const availW = Math.max(180, rect.width - padX);
    const availH = Math.max(160, rect.height - padY);
    const maxW = Math.floor((availW - (cols - 1) * state.gap) / cols);
    const maxH = Math.floor((availH - (rows - 1) * state.gap) / rows);
    state.cellSize = Math.max(24, Math.min(64, maxW, maxH));
  }

  // ---------- Rendering ----------
  function renderTopBar() {
    const totalPuzzles = LEVELS.reduce((s, lv) => s + lv.puzzles.length, 0);
    const totalCleared = Object.keys(state.cleared).length;
    elTotalStampCount.textContent = `${totalCleared}/${totalPuzzles}`;
    elBtnSound.innerHTML = state.soundEnabled
      ? '<span class="btn-ico">🔊</span><span class="btn-txt"> 音效</span>'
      : '<span class="btn-ico">🔇</span><span class="btn-txt"> 靜音</span>';

    elLevelTabs.innerHTML = '';
    LEVELS.forEach((lv, idx) => {
      const lvCleared = lv.puzzles.filter(p => state.cleared[p.id]).length;
      const unlocked = isLevelUnlocked(idx);
      const btn = document.createElement('button');
      btn.className = 'level-tab' +
        (idx === state.levelIdx ? ' active' : '') +
        (lvCleared === lv.puzzles.length ? ' cleared' : '') +
        (!unlocked ? ' locked' : '');
      const prefix = unlocked ? '' : '🔒 ';
      btn.innerHTML = `<span>${prefix}${lv.name}</span><span class="tab-count">${lvCleared}/${lv.puzzles.length}</span>`;
      btn.addEventListener('click', () => {
        if (!unlocked) {
          sfxInvalid();
          const prevLv = LEVELS[idx - 1];
          showToast(`請先完成「${prevLv.name}」全部 ${prevLv.puzzles.length} 題，即可解鎖${lv.name}！`);
          return;
        }
        if (state.levelIdx !== idx) {
          sfxClick();
          selectPuzzle(idx, 0);
        }
      });
      elLevelTabs.appendChild(btn);
    });
  }

  function renderPuzzleHeader() {
    const lv = getCurrentLevel();
    const pz = getCurrentPuzzle();
    const labelExtra = pz.label ? `（${pz.label}）` : '';
    elPuzzleTitle.textContent = `${lv.name} · 認證 ${pz.num}${labelExtra}`;
    elPuzzleSubtitle.textContent = lv.subtitle;
    elPuzzleClearedBadge.style.display = state.cleared[pz.id] ? 'inline-flex' : 'none';

    elPuzzleDots.innerHTML = '';
    lv.puzzles.forEach((p, idx) => {
      const dot = document.createElement('button');
      dot.className = 'puzzle-dot' +
        (idx === state.puzzleIdx ? ' active' : '') +
        (state.cleared[p.id] ? ' cleared' : '');
      dot.textContent = p.num;
      dot.title = `認證 ${p.num}`;
      dot.addEventListener('click', () => {
        if (state.puzzleIdx !== idx) {
          sfxClick();
          selectPuzzle(state.levelIdx, idx);
        }
      });
      elPuzzleDots.appendChild(dot);
    });

    // Next puzzle button visibility
    const hasNext = getNextPuzzleRef() !== null;
    elBtnNextPuzzle.disabled = !hasNext;
  }

  function renderBoard() {
    computeCellSize();
    const puzzle = getCurrentPuzzle();
    const rows = puzzle.grid.length;
    const cols = puzzle.grid[0].length;
    const cs = state.cellSize;
    const gap = state.gap;

    elBoardGrid.style.gridTemplateColumns = `repeat(${cols}, ${cs}px)`;
    elBoardGrid.style.gridTemplateRows = `repeat(${rows}, ${cs}px)`;
    elBoardGrid.style.gap = `${gap}px`;
    elBoardGrid.innerHTML = '';

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement('div');
        const active = puzzle.grid[r][c] === '#';
        cell.className = 'board-cell ' + (active ? 'active' : 'void');
        cell.dataset.r = r;
        cell.dataset.c = c;
        elBoardGrid.appendChild(cell);
      }
    }

    renderPlacedPieces();
    updateProgress();
  }

  function renderPlacedPieces() {
    const cs = state.cellSize;
    const gap = state.gap;
    const step = cs + gap;

    // Position placedLayer exactly over boardGrid
    elPlacedLayer.style.top = `${elBoardGrid.offsetTop}px`;
    elPlacedLayer.style.left = `${elBoardGrid.offsetLeft}px`;
    elPlacedLayer.style.width = `${elBoardGrid.offsetWidth}px`;
    elPlacedLayer.style.height = `${elBoardGrid.offsetHeight}px`;
    elPlacedLayer.innerHTML = '';

    for (const [pid, info] of Object.entries(state.placed)) {
      // Hide while dragging this board piece
      if (drag && drag.source === 'board' && drag.pieceId === pid && drag.started) continue;

      const def = PIECE_MAP[pid];
      const cells = getRotatedCells(pid, info.rot);
      const wrap = document.createElement('div');
      wrap.className = 'placed-piece' + (state.selectedBoardPiece === pid ? ' selected' : '');
      wrap.dataset.pieceId = pid;

      cells.forEach(([dr, dc]) => {
        const blk = document.createElement('div');
        blk.className = 'placed-block';
        blk.style.width = `${cs}px`;
        blk.style.height = `${cs}px`;
        blk.style.left = `${(info.c + dc) * step}px`;
        blk.style.top = `${(info.r + dr) * step}px`;
        blk.style.backgroundColor = def.color;
        blk.addEventListener('pointerdown', (e) => onBoardPiecePointerDown(e, pid));
        wrap.appendChild(blk);
      });

      elPlacedLayer.appendChild(wrap);
    }

    updateBoardQuickBar();
  }

  function updateBoardQuickBar() {
    if (state.selectedBoardPiece && state.placed[state.selectedBoardPiece]) {
      const def = PIECE_MAP[state.selectedBoardPiece];
      elSelectedPieceLabel.textContent = `${def.size} 連方塊`;
      elBoardQuickBar.classList.remove('hidden');
    } else {
      elBoardQuickBar.classList.add('hidden');
    }
  }

  function updateProgress() {
    const puzzle = getCurrentPuzzle();
    const total = getActiveCellSet(puzzle).size;
    const filled = getOccupiedMap().size;
    const piecesCount = Object.keys(state.placed).length;
    elFillCount.textContent = `${filled} / ${total}`;
    elPlacedCount.textContent = `${piecesCount}`;
    updateUndoBtn();
  }

  function renderTrayFilters() {
    const lv = getCurrentLevel();
    elTrayFilters.innerHTML = '';
    if (lv.allowedSizes.length <= 1) {
      elTrayFilters.style.display = 'none';
      return;
    }
    elTrayFilters.style.display = 'flex';

    const options = lv.id === 2
      ? [
          { key: 'all', label: '全部' },
          { key: '4', label: '四連方塊' },
          { key: '5', label: '五連方塊' },
        ]
      : [
          { key: 'all', label: '全部' },
          { key: '1-3', label: '1～3 連' },
          { key: '4', label: '四連' },
          { key: '5', label: '五連' },
        ];

    options.forEach(opt => {
      const btn = document.createElement('button');
      btn.className = 'filter-chip' + (state.filter === opt.key ? ' active' : '');
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        state.filter = opt.key;
        sfxClick();
        renderTrayFilters();
        renderTray();
      });
      elTrayFilters.appendChild(btn);
    });
  }

  function getFilteredPieces() {
    const allowed = new Set(getCurrentLevel().allowedSizes);
    return PIECE_DEFS.filter(p => {
      if (!allowed.has(p.size)) return false;
      if (state.filter === 'all') return true;
      if (state.filter === '1-3') return p.size <= 3;
      return String(p.size) === state.filter;
    });
  }

  function buildMiniPieceEl(pieceId, rot, blockSize = 16) {
    const def = PIECE_MAP[pieceId];
    const cells = getRotatedCells(pieceId, rot);
    const { rows, cols } = getPieceBounds(cells);
    const set = new Set(cells.map(([r, c]) => `${r},${c}`));
    const grid = document.createElement('div');
    grid.className = 'mini-piece';
    grid.style.gridTemplateColumns = `repeat(${cols}, ${blockSize}px)`;
    grid.style.gridTemplateRows = `repeat(${rows}, ${blockSize}px)`;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const b = document.createElement('div');
        b.style.width = `${blockSize}px`;
        b.style.height = `${blockSize}px`;
        if (set.has(`${r},${c}`)) {
          b.className = 'mini-block';
          b.style.backgroundColor = def.color;
        }
        grid.appendChild(b);
      }
    }
    return grid;
  }

  function renderTray() {
    const list = getFilteredPieces();
    elTrayGrid.innerHTML = '';

    list.forEach(def => {
      const pid = def.id;
      const isUsed = Boolean(state.placed[pid]);
      const rot = state.rotations[pid] || 0;
      const card = document.createElement('div');
      card.className = 'piece-card' +
        (isUsed ? ' used' : '') +
        (state.selectedTrayPiece === pid && !isUsed ? ' selected' : '');

      const previewWrap = document.createElement('div');
      previewWrap.className = 'piece-preview-wrap';
      const miniSize = def.size === 5 ? 14 : 16;
      previewWrap.appendChild(buildMiniPieceEl(pid, rot, miniSize));
      card.appendChild(previewWrap);

      const foot = document.createElement('div');
      foot.className = 'piece-card-foot';
      const nameSpan = document.createElement('span');
      nameSpan.textContent = `${def.size} 連`;
      foot.appendChild(nameSpan);

      if (isUsed) {
        const usedSpan = document.createElement('span');
        usedSpan.className = 'used-label';
        usedSpan.textContent = '✓ 已放置';
        foot.appendChild(usedSpan);
      } else {
        const rotBtn = document.createElement('button');
        rotBtn.className = 'card-rotate-btn';
        rotBtn.textContent = '↻ 旋轉';
        rotBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        rotBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          state.rotations[pid] = ((state.rotations[pid] || 0) + 1) % 4;
          state.selectedTrayPiece = pid;
          sfxClick();
          renderTray();
        });
        foot.appendChild(rotBtn);

        card.addEventListener('pointerdown', (e) => onTrayPiecePointerDown(e, pid));
      }

      card.appendChild(foot);
      elTrayGrid.appendChild(card);
    });
  }

  // ---------- Drag & Drop ----------
  function buildGhost(pieceId, rot) {
    const def = PIECE_MAP[pieceId];
    const cells = getRotatedCells(pieceId, rot);
    const { rows, cols } = getPieceBounds(cells);
    const cs = state.cellSize;
    const step = cs + state.gap;

    elDragGhost.innerHTML = '';
    elDragGhost.style.width = `${cols * step - state.gap}px`;
    elDragGhost.style.height = `${rows * step - state.gap}px`;

    cells.forEach(([r, c]) => {
      const blk = document.createElement('div');
      blk.className = 'ghost-block';
      blk.style.width = `${cs}px`;
      blk.style.height = `${cs}px`;
      blk.style.left = `${c * step}px`;
      blk.style.top = `${r * step}px`;
      blk.style.backgroundColor = def.color;
      elDragGhost.appendChild(blk);
    });
  }

  function onTrayPiecePointerDown(e, pieceId) {
    if (e.button !== undefined && e.button !== 0) return;
    if (state.placed[pieceId]) return;

    const isTouch = e.pointerType === 'touch';
    if (!isTouch) {
      e.preventDefault();
    }

    state.selectedBoardPiece = null;
    state.selectedTrayPiece = pieceId;
    updateBoardQuickBar();

    const rot = state.rotations[pieceId] || 0;
    const cardEl = e.currentTarget;
    drag = {
      source: 'tray',
      pieceId,
      rot,
      cardEl,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      isTouch,
      horizTray: isHorizontalTray(),
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY,
      started: false,
      holdTimer: null,
      snap: null,
    };

    if (isTouch) {
      // Allow long-press (190ms) to pick up a piece even without sideways/upward swipe
      drag.holdTimer = setTimeout(() => {
        if (!drag || drag.started || drag.source !== 'tray') return;
        startDrag(drag.curX, drag.curY);
      }, 190);
    }

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  }

  function startDrag(clientX, clientY) {
    if (!drag || drag.started) return;
    if (drag.holdTimer) {
      clearTimeout(drag.holdTimer);
      drag.holdTimer = null;
    }
    drag.started = true;
    if (drag.cardEl) drag.cardEl.classList.add('lifting');
    buildGhost(drag.pieceId, drag.rot);
    elDragGhost.classList.add('visible');
    if (drag.source === 'board') {
      renderPlacedPieces();
    } else if (drag.isTouch) {
      sfxClick();
    }
    updateDragVisual(clientX, clientY);
  }

  function cleanupDragListeners() {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
  }

  function onPointerCancel(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (drag.holdTimer) clearTimeout(drag.holdTimer);
    if (drag.cardEl) drag.cardEl.classList.remove('lifting');
    cleanupDragListeners();
    elDragGhost.classList.remove('visible');
    clearPreviewCells();
    const wasBoard = drag.source === 'board' && drag.started;
    drag = null;
    if (wasBoard) renderPlacedPieces();
  }

  function onBoardPiecePointerDown(e, pieceId) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const info = state.placed[pieceId];
    if (!info) return;

    drag = {
      source: 'board',
      pieceId,
      rot: info.rot,
      origR: info.r,
      origC: info.c,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      isTouch: e.pointerType === 'touch',
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY,
      started: false,
      holdTimer: null,
      snap: null,
    };

    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  }

  function getGhostTopLeft(clientX, clientY, pieceId, rot, pointerType) {
    const cells = getRotatedCells(pieceId, rot);
    const { rows, cols } = getPieceBounds(cells);
    const step = state.cellSize + state.gap;
    const w = cols * step - state.gap;
    const h = rows * step - state.gap;
    // Lift piece slightly above finger on touchscreens
    const touchOffsetY = pointerType === 'touch' ? Math.max(46, state.cellSize * 1.15) : 0;
    return {
      left: clientX - w / 2,
      top: clientY - h / 2 - touchOffsetY,
      w,
      h,
    };
  }

  function clearPreviewCells() {
    elBoardGrid.querySelectorAll('.preview-valid, .preview-invalid').forEach(el => {
      el.classList.remove('preview-valid', 'preview-invalid');
    });
  }

  function updateDragVisual(clientX, clientY) {
    const pos = getGhostTopLeft(clientX, clientY, drag.pieceId, drag.rot, drag.pointerType);
    elDragGhost.style.transform = `translate3d(${Math.round(pos.left)}px, ${Math.round(pos.top)}px, 0)`;

    clearPreviewCells();
    const gridRect = elBoardGrid.getBoundingClientRect();
    const step = state.cellSize + state.gap;

    // Check if ghost overlaps board region at all
    const margin = state.cellSize * 0.75;
    const overBoard =
      pos.left + pos.w > gridRect.left - margin &&
      pos.left < gridRect.right + margin &&
      pos.top + pos.h > gridRect.top - margin &&
      pos.top < gridRect.bottom + margin;

    if (!overBoard) {
      drag.snap = null;
      return;
    }

    const r = Math.round((pos.top - gridRect.top) / step);
    const c = Math.round((pos.left - gridRect.left) / step);
    const exclude = drag.source === 'board' ? drag.pieceId : null;
    const valid = canPlace(drag.pieceId, r, c, drag.rot, exclude);
    drag.snap = { r, c, valid };

    const cells = getRotatedCells(drag.pieceId, drag.rot);
    const puzzle = getCurrentPuzzle();
    const maxR = puzzle.grid.length;
    const maxC = puzzle.grid[0].length;

    cells.forEach(([dr, dc]) => {
      const rr = r + dr;
      const cc = c + dc;
      if (rr >= 0 && rr < maxR && cc >= 0 && cc < maxC) {
        const cellEl = elBoardGrid.children[rr * maxC + cc];
        if (cellEl && cellEl.classList.contains('active')) {
          cellEl.classList.add(valid ? 'preview-valid' : 'preview-invalid');
        }
      }
    });
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.curX = e.clientX;
    drag.curY = e.clientY;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const dist = Math.hypot(dx, dy);

    if (!drag.started) {
      if (drag.source === 'tray' && drag.isTouch) {
        if (dist < 8) return;
        // Decide scroll vs drag by swipe direction
        const isScrollIntent = drag.horizTray
          ? Math.abs(dx) >= Math.abs(dy)
          : Math.abs(dy) >= Math.abs(dx);
        if (isScrollIntent) {
          // User is scrolling the piece tray -> abort drag immediately
          if (drag.holdTimer) clearTimeout(drag.holdTimer);
          cleanupDragListeners();
          drag = null;
          return;
        }
        // User is dragging toward the board -> lift piece!
        e.preventDefault();
        startDrag(e.clientX, e.clientY);
        return;
      }

      if (dist > 6) {
        e.preventDefault();
        startDrag(e.clientX, e.clientY);
        return;
      }
      return;
    }

    e.preventDefault();
    updateDragVisual(e.clientX, e.clientY);
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;

    if (drag.holdTimer) clearTimeout(drag.holdTimer);
    if (drag.cardEl) drag.cardEl.classList.remove('lifting');
    cleanupDragListeners();

    elDragGhost.classList.remove('visible');
    clearPreviewCells();

    const cur = drag;
    drag = null;

    if (!cur.started) {
      // Short tap without dragging
      if (cur.source === 'tray') {
        // Only select (do NOT auto-rotate on card tap so touch scrolling never accidentally rotates pieces)
        state.selectedTrayPiece = cur.pieceId;
        renderTray();
      } else if (cur.source === 'board') {
        state.selectedBoardPiece =
          state.selectedBoardPiece === cur.pieceId ? null : cur.pieceId;
        sfxClick();
        renderPlacedPieces();
      }
      return;
    }

    // Finish drag
    if (cur.snap && cur.snap.valid) {
      const moved =
        cur.source === 'tray' ||
        cur.snap.r !== cur.origR ||
        cur.snap.c !== cur.origC;
      if (moved) pushUndo();
      state.placed[cur.pieceId] = { r: cur.snap.r, c: cur.snap.c, rot: cur.rot };
      state.rotations[cur.pieceId] = cur.rot;
      state.selectedBoardPiece = null;
      sfxPlace();
      saveStorage();
      renderPlacedPieces();
      renderTray();
      updateProgress();
      checkWin();
    } else if (cur.source === 'board') {
      if (!cur.snap) {
        // Dragged outside board -> return to tray!
        pushUndo();
        delete state.placed[cur.pieceId];
        state.selectedBoardPiece = null;
        sfxRemove();
        saveStorage();
        renderPlacedPieces();
        renderTray();
        updateProgress();
      } else {
        // Invalid drop inside board -> snap back
        sfxInvalid();
        renderPlacedPieces();
      }
    } else {
      // Tray piece dropped on invalid spot
      if (cur.snap) sfxInvalid();
    }
  }

  // ---------- Board Piece Quick Actions ----------
  function rotateSelectedBoardPiece() {
    const pid = state.selectedBoardPiece;
    if (!pid || !state.placed[pid]) return;
    const info = state.placed[pid];
    const nextRot = (info.rot + 1) % 4;

    // Try in-place and small nearby offsets so rotation feels forgiving
    const offsets = [
      [0, 0], [0, -1], [-1, 0], [0, 1], [1, 0],
      [-1, -1], [-1, 1], [1, -1], [1, 1],
    ];
    for (const [dr, dc] of offsets) {
      if (canPlace(pid, info.r + dr, info.c + dc, nextRot, pid)) {
        pushUndo();
        state.placed[pid] = { r: info.r + dr, c: info.c + dc, rot: nextRot };
        state.rotations[pid] = nextRot;
        sfxClick();
        saveStorage();
        renderPlacedPieces();
        updateProgress();
        checkWin();
        return;
      }
    }
    sfxInvalid();
  }

  function removeSelectedBoardPiece() {
    const pid = state.selectedBoardPiece;
    if (!pid || !state.placed[pid]) return;
    pushUndo();
    delete state.placed[pid];
    state.selectedBoardPiece = null;
    sfxRemove();
    saveStorage();
    renderPlacedPieces();
    renderTray();
    updateProgress();
  }

  // ---------- Win Check ----------
  function checkWin() {
    const puzzle = getCurrentPuzzle();
    const total = getActiveCellSet(puzzle).size;
    const filled = getOccupiedMap().size;
    if (filled === total && total > 0) {
      const lv = getCurrentLevel();
      const wasNextUnlocked = state.levelIdx + 1 < LEVELS.length && isLevelUnlocked(state.levelIdx + 1);
      state.cleared[puzzle.id] = {
        placed: JSON.parse(JSON.stringify(state.placed)),
        timestamp: Date.now(),
      };
      const justUnlockedNext =
        state.levelIdx + 1 < LEVELS.length &&
        !wasNextUnlocked &&
        isLevelUnlocked(state.levelIdx + 1);

      saveStorage();
      renderTopBar();
      renderPuzzleHeader();
      sfxWin();

      $('sealLevel').textContent = lv.name;
      $('sealMain').textContent = `蓋章認證 ${puzzle.num}`;
      const nextRef = getNextPuzzleRef();
      $('btnWinNext').style.display = nextRef ? 'inline-block' : 'none';

      if (justUnlockedNext) {
        const nextLv = LEVELS[state.levelIdx + 1];
        $('winSummary').textContent = `🎉 恭喜全破${lv.name}！已成功解鎖【${nextLv.name}】，認證章已收入集章冊！`;
      } else if (nextRef) {
        $('winSummary').textContent = `太棒了！共用了 ${Object.keys(state.placed).length} 個連方塊拼滿圖形，認證章已收入集章冊！`;
      } else if (state.levelIdx + 1 < LEVELS.length && !isLevelUnlocked(state.levelIdx + 1)) {
        const remaining = lv.puzzles.filter(p => !state.cleared[p.id]).length;
        $('winSummary').textContent = `太棒了！本關還差 ${remaining} 題就能解鎖【${LEVELS[state.levelIdx + 1].name}】囉！`;
      } else {
        $('winSummary').textContent = `恭喜你完成所有 16 道關卡挑戰！可以打開「集章冊」給老師看滿滿的認證章囉！`;
      }

      // Retrigger stamp animation
      const seal = elWinModal.querySelector('.stamp-seal');
      seal.style.animation = 'none';
      void seal.offsetWidth;
      seal.style.animation = '';

      elWinModal.classList.add('open');
    }
  }

  // ---------- Navigation ----------
  function getNextPuzzleRef() {
    const lv = LEVELS[state.levelIdx];
    if (state.puzzleIdx + 1 < lv.puzzles.length) {
      return { levelIdx: state.levelIdx, puzzleIdx: state.puzzleIdx + 1 };
    }
    // Check if there is an uncleared puzzle earlier in the same level
    const firstUncleared = lv.puzzles.findIndex(p => !state.cleared[p.id]);
    if (firstUncleared !== -1 && firstUncleared !== state.puzzleIdx) {
      return { levelIdx: state.levelIdx, puzzleIdx: firstUncleared };
    }
    // Only advance to next level if unlocked
    if (state.levelIdx + 1 < LEVELS.length && isLevelUnlocked(state.levelIdx + 1)) {
      return { levelIdx: state.levelIdx + 1, puzzleIdx: 0 };
    }
    return null;
  }

  function selectPuzzle(levelIdx, puzzleIdx) {
    state.levelIdx = levelIdx;
    state.puzzleIdx = puzzleIdx;
    state.filter = 'all';
    state.selectedBoardPiece = null;
    state.selectedTrayPiece = null;
    state.undoStack = [];

    const pz = getCurrentPuzzle();
    if (state.drafts[pz.id]) {
      state.placed = JSON.parse(JSON.stringify(state.drafts[pz.id]));
    } else if (state.cleared[pz.id]) {
      state.placed = JSON.parse(JSON.stringify(state.cleared[pz.id].placed));
    } else {
      state.placed = {};
    }

    renderTopBar();
    renderPuzzleHeader();
    renderTrayFilters();
    renderBoard();
    renderTray();
  }

  // ---------- Stamp Book & Piece Guide Modals ----------
  function openStampBook() {
    const container = $('stampBookContent');
    container.innerHTML = '';

    LEVELS.forEach((lv, lIdx) => {
      const sec = document.createElement('div');
      sec.className = 'stamp-book-section';
      const unlocked = isLevelUnlocked(lIdx);
      const clearedCount = lv.puzzles.filter(p => state.cleared[p.id]).length;
      const lockLabel = unlocked ? '' : ' 🔒（需先完成上一關）';
      sec.innerHTML = `<h3><span>${lv.name}${lockLabel}</span><span style="color:var(--stamp-red)">${clearedCount} / ${lv.puzzles.length}</span></h3>`;

      const grid = document.createElement('div');
      grid.className = 'stamp-grid';

      lv.puzzles.forEach((pz, pIdx) => {
        const isCleared = Boolean(state.cleared[pz.id]);
        const slot = document.createElement('div');
        slot.className = 'stamp-slot' +
          (isCleared ? ' cleared' : '') +
          (!unlocked ? ' locked' : '');
        slot.innerHTML = `
          <div class="slot-circle">${!unlocked ? '🔒' : (isCleared ? '★' : pz.num)}</div>
          <div class="slot-name">認證 ${pz.num}${pz.label ? ' (' + pz.label + ')' : ''}</div>
        `;
        slot.addEventListener('click', () => {
          if (!unlocked) {
            sfxInvalid();
            showToast(`請先完成「${LEVELS[lIdx - 1].name}」全部題目，即可解鎖${lv.name}！`);
            return;
          }
          sfxClick();
          elStampBookModal.classList.remove('open');
          selectPuzzle(lIdx, pIdx);
        });
        grid.appendChild(slot);
      });

      sec.appendChild(grid);
      container.appendChild(sec);
    });

    elStampBookModal.classList.add('open');
  }

  function openGuide() {
    const container = $('guideContent');
    container.innerHTML = '';
    const groups = [
      { size: 1, title: '一連方塊（1 種）' },
      { size: 2, title: '二連方塊（1 種）' },
      { size: 3, title: '三連方塊（2 種）' },
      { size: 4, title: '四連方塊（5 種）' },
      { size: 5, title: '五連方塊（12 種）' },
    ];

    groups.forEach(g => {
      const sec = document.createElement('div');
      sec.className = 'guide-group';
      sec.innerHTML = `<h4>${g.title}</h4>`;
      const row = document.createElement('div');
      row.className = 'guide-row';
      PIECE_DEFS.filter(p => p.size === g.size).forEach(p => {
        const item = document.createElement('div');
        item.className = 'guide-item';
        item.appendChild(buildMiniPieceEl(p.id, 0, 15));
        row.appendChild(item);
      });
      sec.appendChild(row);
      container.appendChild(sec);
    });

    elGuideModal.classList.add('open');
  }

  // ---------- Event Wiring ----------
  $('btnRotatePlaced').addEventListener('click', rotateSelectedBoardPiece);
  $('btnRemovePlaced').addEventListener('click', removeSelectedBoardPiece);

  elBoardStage.addEventListener('pointerdown', (e) => {
    if (e.target === elBoardStage || e.target === elBoardFrame || e.target === elBoardGrid || e.target.classList.contains('board-cell')) {
      if (state.selectedBoardPiece) {
        state.selectedBoardPiece = null;
        renderPlacedPieces();
      }
    }
  });

  elBtnUndo.addEventListener('click', () => {
    if (state.undoStack.length === 0) return;
    state.placed = state.undoStack.pop();
    state.selectedBoardPiece = null;
    sfxRemove();
    saveStorage();
    renderPlacedPieces();
    renderTray();
    updateProgress();
  });

  $('btnClearBoard').addEventListener('click', () => {
    if (Object.keys(state.placed).length === 0) return;
    pushUndo();
    state.placed = {};
    state.selectedBoardPiece = null;
    sfxRemove();
    saveStorage();
    renderPlacedPieces();
    renderTray();
    updateProgress();
  });

  elBtnNextPuzzle.addEventListener('click', () => {
    const next = getNextPuzzleRef();
    if (next) {
      sfxClick();
      selectPuzzle(next.levelIdx, next.puzzleIdx);
    }
  });

  elBtnSound.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    if (state.soundEnabled) sfxClick();
    saveStorage();
    renderTopBar();
  });

  $('btnStampBook').addEventListener('click', () => { sfxClick(); openStampBook(); });
  $('btnCloseStampBook').addEventListener('click', () => elStampBookModal.classList.remove('open'));
  $('btnGuide').addEventListener('click', () => { sfxClick(); openGuide(); });
  $('btnCloseGuide').addEventListener('click', () => elGuideModal.classList.remove('open'));

  $('btnWinStay').addEventListener('click', () => elWinModal.classList.remove('open'));
  $('btnWinNext').addEventListener('click', () => {
    elWinModal.classList.remove('open');
    const next = getNextPuzzleRef();
    if (next) selectPuzzle(next.levelIdx, next.puzzleIdx);
  });

  $('btnResetAll').addEventListener('click', () => {
    if (!confirm('確定要清除所有關卡的集章與作答紀錄嗎？（適合換班級使用，教師密碼會保留）')) return;
    state.cleared = {};
    state.drafts = {};
    state.placed = {};
    state.undoStack = [];
    state.teacherUnlockAll = false;
    saveStorage();
    elStampBookModal.classList.remove('open');
    selectPuzzle(0, 0);
  });

  // Close modals on backdrop click
  [elWinModal, elStampBookModal, elGuideModal, elTeacherModal].forEach(modal => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        if (modal === elTeacherModal) closeAndLockTeacher();
        else modal.classList.remove('open');
      }
    });
  });

  // ---------- Teacher Portal ----------
  function openTeacherModal() {
    state.teacherUnlockedSession = false;
    $('teacherLockedView').style.display = 'block';
    $('teacherUnlockedView').style.display = 'none';
    $('teacherPinInput').value = '';
    $('teacherPinError').textContent = '';
    elTeacherModal.classList.add('open');
    setTimeout(() => $('teacherPinInput').focus(), 80);
  }

  function closeAndLockTeacher() {
    state.teacherUnlockedSession = false;
    $('teacherPinInput').value = '';
    $('teacherLockedView').style.display = 'block';
    $('teacherUnlockedView').style.display = 'none';
    elTeacherModal.classList.remove('open');
  }

  function showTeacherTab(tab) {
    const isSol = tab === 'solutions';
    $('tabTeacherSolutions').classList.toggle('active', isSol);
    $('tabTeacherSettings').classList.toggle('active', !isSol);
    $('teacherSolutionsPane').style.display = isSol ? 'block' : 'none';
    $('teacherSettingsPane').style.display = isSol ? 'none' : 'block';
    if (isSol) renderTeacherSolutions();
    else {
      $('chkTeacherUnlockAll').checked = state.teacherUnlockAll;
      $('newPinInput').value = '';
      $('confirmPinInput').value = '';
      $('changePinMsg').textContent = '';
    }
  }

  function renderSolutionBoard(puzzle, solItems) {
    const rows = puzzle.grid.length;
    const cols = puzzle.grid[0].length;
    const cellPx = cols >= 8 ? 20 : (cols >= 7 ? 22 : 26);

    // Map each cell to its pieceId
    const owner = {};
    solItems.forEach(item => {
      item.cells.forEach(([r, c]) => {
        owner[`${r},${c}`] = item.id;
      });
    });

    const board = document.createElement('div');
    board.className = 'solution-board';
    board.style.gridTemplateColumns = `repeat(${cols}, ${cellPx}px)`;
    board.style.gridTemplateRows = `repeat(${rows}, ${cellPx}px)`;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement('div');
        cell.className = 'solution-cell';
        cell.style.width = `${cellPx}px`;
        cell.style.height = `${cellPx}px`;

        const pid = owner[`${r},${c}`];
        if (!pid) {
          cell.style.background = 'transparent';
        } else {
          cell.style.background = PIECE_MAP[pid].color;
          const borderColor = 'rgba(59, 49, 40, 0.72)';
          const innerLine = 'rgba(255, 255, 255, 0.25)';
          const bTop = owner[`${r - 1},${c}`] === pid ? `1px solid ${innerLine}` : `2px solid ${borderColor}`;
          const bBot = owner[`${r + 1},${c}`] === pid ? `1px solid ${innerLine}` : `2px solid ${borderColor}`;
          const bLeft = owner[`${r},${c - 1}`] === pid ? `1px solid ${innerLine}` : `2px solid ${borderColor}`;
          const bRight = owner[`${r},${c + 1}`] === pid ? `1px solid ${innerLine}` : `2px solid ${borderColor}`;
          cell.style.borderTop = bTop;
          cell.style.borderBottom = bBot;
          cell.style.borderLeft = bLeft;
          cell.style.borderRight = bRight;
        }
        board.appendChild(cell);
      }
    }
    return board;
  }

  function renderTeacherSolutions() {
    const filterBar = $('solutionLevelFilter');
    filterBar.innerHTML = '';
    const filters = [
      { key: 'all', label: '全部（16 題）' },
      { key: '1', label: '第一關（4 題）' },
      { key: '2', label: '第二關（8 題）' },
      { key: '3', label: '第三關（4 題）' },
    ];
    filters.forEach(f => {
      const btn = document.createElement('button');
      btn.className = 'filter-chip' + (state.teacherSolFilter === f.key ? ' active' : '');
      btn.textContent = f.label;
      btn.addEventListener('click', () => {
        state.teacherSolFilter = f.key;
        sfxClick();
        renderTeacherSolutions();
      });
      filterBar.appendChild(btn);
    });

    const container = $('solutionsContainer');
    container.innerHTML = '';

    LEVELS.forEach(lv => {
      if (state.teacherSolFilter !== 'all' && String(lv.id) !== state.teacherSolFilter) return;
      const sec = document.createElement('div');
      sec.className = 'solutions-section';
      sec.innerHTML = `<h3>${lv.name}（${lv.puzzles.length} 題）</h3>`;

      const grid = document.createElement('div');
      grid.className = 'solutions-grid';

      lv.puzzles.forEach(pz => {
        const sol = (typeof REFERENCE_SOLUTIONS !== 'undefined' && REFERENCE_SOLUTIONS[pz.id]) || [];
        const card = document.createElement('div');
        card.className = 'solution-card';

        const title = document.createElement('div');
        title.className = 'solution-card-title';
        const extra = pz.label ? ` (${pz.label})` : '';
        title.innerHTML = `<span>認證 ${pz.num}${extra}</span><span style="color:var(--text-muted);font-size:12px;">共 ${sol.length} 塊</span>`;
        card.appendChild(title);

        card.appendChild(renderSolutionBoard(pz, sol));

        const chips = document.createElement('div');
        chips.className = 'solution-pieces-list';
        sol.forEach(item => {
          const chip = document.createElement('span');
          chip.className = 'solution-piece-chip';
          chip.style.backgroundColor = PIECE_MAP[item.id].color;
          chip.textContent = item.id;
          chips.appendChild(chip);
        });
        card.appendChild(chips);
        grid.appendChild(card);
      });

      sec.appendChild(grid);
      container.appendChild(sec);
    });
  }

  $('btnTeacher').addEventListener('click', () => { sfxClick(); openTeacherModal(); });
  $('btnCloseTeacher').addEventListener('click', closeAndLockTeacher);
  $('btnLockTeacher').addEventListener('click', closeAndLockTeacher);

  $('teacherPinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const entered = $('teacherPinInput').value.trim();
    if (entered === state.teacherPin) {
      sfxPlace();
      state.teacherUnlockedSession = true;
      $('teacherPinError').textContent = '';
      $('teacherLockedView').style.display = 'none';
      $('teacherUnlockedView').style.display = 'block';
      showTeacherTab('solutions');
    } else {
      sfxInvalid();
      $('teacherPinError').textContent = '密碼錯誤，請重新輸入。';
      $('teacherPinInput').select();
    }
  });

  $('tabTeacherSolutions').addEventListener('click', () => { sfxClick(); showTeacherTab('solutions'); });
  $('tabTeacherSettings').addEventListener('click', () => { sfxClick(); showTeacherTab('settings'); });

  $('chkTeacherUnlockAll').addEventListener('change', (e) => {
    state.teacherUnlockAll = e.target.checked;
    saveStorage();
    if (!state.teacherUnlockAll && !isLevelUnlocked(state.levelIdx)) {
      selectPuzzle(0, 0);
    } else {
      renderTopBar();
      renderPuzzleHeader();
    }
    showToast(state.teacherUnlockAll ? '已開啟課堂示範模式：全部關卡暫時解鎖' : '已恢復學生模式：需全破本關才解鎖下一關');
  });

  $('changePinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const p1 = $('newPinInput').value.trim();
    const p2 = $('confirmPinInput').value.trim();
    const msg = $('changePinMsg');
    if (p1.length < 4) {
      msg.className = 'pin-msg error';
      msg.textContent = '新密碼至少需要 4 個字元。';
      return;
    }
    if (p1 !== p2) {
      msg.className = 'pin-msg error';
      msg.textContent = '兩次輸入的密碼不一致，請重新確認。';
      return;
    }
    state.teacherPin = p1;
    saveStorage();
    $('newPinInput').value = '';
    $('confirmPinInput').value = '';
    msg.className = 'pin-msg';
    msg.textContent = '✓ 新密碼已儲存！下次開啟教師專區將使用新密碼。';
    sfxPlace();
  });

  $('btnResetPin').addEventListener('click', () => {
    state.teacherPin = typeof DEFAULT_TEACHER_PIN !== 'undefined' ? DEFAULT_TEACHER_PIN : 'thjh1234';
    saveStorage();
    const msg = $('changePinMsg');
    msg.className = 'pin-msg';
    msg.textContent = '✓ 已重設為預設密碼。';
    sfxClick();
  });

  // Keyboard shortcuts (for desktop/laptop teachers)
  window.addEventListener('keydown', (e) => {
    if (e.key === 'r' || e.key === 'R') {
      if (state.selectedBoardPiece) {
        rotateSelectedBoardPiece();
      } else if (state.selectedTrayPiece && !state.placed[state.selectedTrayPiece]) {
        state.rotations[state.selectedTrayPiece] = ((state.rotations[state.selectedTrayPiece] || 0) + 1) % 4;
        sfxClick();
        renderTray();
      }
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      if (state.selectedBoardPiece) removeSelectedBoardPiece();
    }
  });

  // Prevent iOS Safari accidental pinch-zoom & lock scroll while actively dragging a piece
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((evt) => {
    document.addEventListener(evt, (e) => e.preventDefault(), { passive: false });
  });
  document.addEventListener('touchmove', (e) => {
    if ((e.touches && e.touches.length > 1) || (drag && drag.started)) {
      e.preventDefault();
    }
  }, { passive: false });

  // Resize / Orientation change
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      updateTrayTip();
      renderBoard();
    }, 80);
  });

  // ---------- PWA Service Worker ----------
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // ---------- Init ----------
  loadStorage();
  updateTrayTip();
  selectPuzzle(0, 0);
})();
