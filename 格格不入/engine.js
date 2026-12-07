/**
 * 格格不入 (Blokus) — 核心規則引擎
 * 支援：
 *  - 4p: 4人標準局 (20×20，每人1色)
 *  - 3p: 3人標準局 (20×20，每人1色 + 第4色由3人輪流擺放，第4色不計分)
 *  - 2p-classic: 2人雙色局 (20×20，每人控2色，總剩餘格數相加)
 *  - 2p-duo: 2人快速局 (14×14，每人1色，從兩個★起點開局)
 */

const COLOR_DEFS = {
  blue:   { id: 'blue',   name: '藍色', short: '藍', hex: '#2e7dd1', light: '#d8ebff', dark: '#1d5696' },
  yellow: { id: 'yellow', name: '黃色', short: '黃', hex: '#e5a918', light: '#fff3cc', dark: '#a67408' },
  red:    { id: 'red',    name: '紅色', short: '紅', hex: '#dc4a4a', light: '#ffe0e0', dark: '#9e2b2b' },
  green:  { id: 'green',  name: '綠色', short: '綠', hex: '#2f9e66', light: '#daf5e6', dark: '#1d6e45' }
};

const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG_DIRS  = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

const MODE_CONFIGS = {
  '4p': {
    id: '4p',
    label: '4 人標準局',
    shortLabel: '4人 · 20×20',
    boardSize: 20,
    colors: ['blue', 'yellow', 'red', 'green'],
    playerCount: 4,
    startType: 'corners',
    description: '20×20 棋盤，4 位玩家各控 1 色，經典完整玩法。'
  },
  '3p': {
    id: '3p',
    label: '3 人標準局',
    shortLabel: '3人 · 20×20',
    boardSize: 20,
    colors: ['blue', 'yellow', 'red', 'green'],
    neutralColor: 'yellow',
    playerCount: 3,
    startType: 'corners',
    description: '20×20 棋盤，3 位玩家各控 1 色，黃色為中立色由 3 人輪流擺放（不計分）。'
  },
  '2p-classic': {
    id: '2p-classic',
    label: '2 人雙色局',
    shortLabel: '2人雙色 · 20×20',
    boardSize: 20,
    colors: ['blue', 'yellow', 'red', 'green'],
    playerCount: 2,
    startType: 'corners',
    description: '20×20 棋盤，每人控制 2 種顏色（藍+紅 vs 黃+綠）輪流擺放。'
  },
  '2p-duo': {
    id: '2p-duo',
    label: '2 人快速局',
    shortLabel: '2人快速 · 14×14',
    boardSize: 14,
    colors: ['blue', 'red'],
    playerCount: 2,
    startType: 'duo-stars',
    description: '14×14 小棋盤，每人 1 色，從棋盤上兩個 ★ 起點開局，節奏明快！'
  }
};

class BlokusEngine {
  constructor() {
    this.reset('4p', [
      { name: '玩家 1', type: 'human' },
      { name: '電腦小黃', type: 'ai-normal' },
      { name: '電腦小紅', type: 'ai-normal' },
      { name: '電腦小綠', type: 'ai-normal' }
    ]);
  }

  /** 初始化新局 */
  reset(modeId, playerConfigs, options = {}) {
    const cfg = MODE_CONFIGS[modeId] || MODE_CONFIGS['4p'];
    this.modeId = cfg.id;
    this.boardSize = cfg.boardSize;
    this.colors = [...cfg.colors];
    this.neutralColor = cfg.neutralColor || null;
    this.startType = cfg.startType;

    // 教師提示規則設定（預設：每人 3 次、思考滿 60 秒解鎖）
    this.hintLimit = typeof options.hintLimit === 'number' ? options.hintLimit : 3;
    this.hintDelaySec = typeof options.hintDelaySec === 'number' ? options.hintDelaySec : 60;

    // 建立棋盤 (null 表示空，否則存 colorId)
    this.board = Array.from({ length: this.boardSize }, () =>
      Array(this.boardSize).fill(null)
    );

    // 起點座標
    if (this.startType === 'duo-stars') {
      this.startPoints = [[4, 4], [9, 9]];
    } else {
      const last = this.boardSize - 1;
      this.startPoints = [[0, 0], [0, last], [last, last], [last, 0]];
    }

    // 建立玩家資料與顏色歸屬
    this.players = [];
    for (let i = 0; i < cfg.playerCount; i++) {
      const pc = playerConfigs[i] || { name: `玩家 ${i + 1}`, type: 'human' };
      this.players.push({
        id: i,
        name: pc.name || `玩家 ${i + 1}`,
        type: pc.type || 'human', // 'human' | 'ai-easy' | 'ai-normal'
        colors: [],
        hintsLeft: this.hintLimit
      });
    }

    if (this.modeId === '4p') {
      this.players[0].colors = ['blue'];
      this.players[1].colors = ['yellow'];
      this.players[2].colors = ['red'];
      this.players[3].colors = ['green'];
    } else if (this.modeId === '3p') {
      // 玩家 1=藍, 玩家 2=紅, 玩家 3=綠；黃色為中立色輪流操作
      this.players[0].colors = ['blue'];
      this.players[1].colors = ['red'];
      this.players[2].colors = ['green'];
    } else if (this.modeId === '2p-classic') {
      // 玩家 1=藍+紅, 玩家 2=黃+綠（出牌順序 藍→黃→紅→綠，剛好兩人交替）
      this.players[0].colors = ['blue', 'red'];
      this.players[1].colors = ['yellow', 'green'];
    } else if (this.modeId === '2p-duo') {
      this.players[0].colors = ['blue'];
      this.players[1].colors = ['red'];
    }

    // 每色狀態
    this.colorState = {};
    for (const c of this.colors) {
      this.colorState[c] = {
        remaining: BLOKUS_PIECES.map(p => p.id),
        hasPlacedFirst: false,
        passed: false,
        placedCount: 0
      };
    }

    this.turnIndex = 0;         // 指向 this.colors 的索引
    this.neutralTurnPlayer = 0; // 3人局中立色輪到哪位玩家操作 (0,1,2)
    this.moveCount = 0;
    this.lastMove = null;       // { color, pieceId, cells: [[r,c],...], playerId }
    this.gameOver = false;
    this.history = [];          // 用於復原 (Undo)
  }

  /** 目前輪到的顏色 */
  getCurrentColor() {
    return this.colors[this.turnIndex];
  }

  /** 取得指定顏色目前由哪位玩家操作 */
  getControllerPlayer(color) {
    if (this.modeId === '3p' && color === this.neutralColor) {
      return this.players[this.neutralTurnPlayer];
    }
    return this.players.find(p => p.colors.includes(color)) || this.players[0];
  }

  /** 取得目前回合的控制玩家 */
  getCurrentPlayer() {
    return this.getControllerPlayer(this.getCurrentColor());
  }

  /** 檢查座標是否在棋盤內 */
  inBounds(r, c) {
    return r >= 0 && r < this.boardSize && c >= 0 && c < this.boardSize;
  }

  /** 取得目前尚未被佔用的起點 */
  getAvailableStartPoints() {
    return this.startPoints.filter(([r, c]) => this.board[r][c] === null);
  }

  /** 計算指定顏色目前所有可延伸的「合法角點」空位（與同色角相連且不與同色邊相連） */
  getValidAnchorCells(color) {
    const cs = this.colorState[color];
    if (!cs) return [];
    if (!cs.hasPlacedFirst) {
      return this.getAvailableStartPoints();
    }

    const anchors = [];
    const seen = new Set();

    for (let r = 0; r < this.boardSize; r++) {
      for (let c = 0; c < this.boardSize; c++) {
        if (this.board[r][c] !== color) continue;
        for (const [dr, dc] of DIAG_DIRS) {
          const nr = r + dr;
          const nc = c + dc;
          const key = nr * 32 + nc;
          if (seen.has(key)) continue;
          if (!this.inBounds(nr, nc) || this.board[nr][nc] !== null) continue;

          // 不可與同色正交相鄰
          let touchesOrtho = false;
          for (const [or, oc] of ORTHO_DIRS) {
            const ar = nr + or;
            const ac = nc + oc;
            if (this.inBounds(ar, ac) && this.board[ar][ac] === color) {
              touchesOrtho = true;
              break;
            }
          }
          if (!touchesOrtho) {
            seen.add(key);
            anchors.push([nr, nc]);
          }
        }
      }
    }
    return anchors;
  }

  /** 驗證將 cells（相對於 (0,0) 的形狀）放在 (anchorR, anchorC) 是否合法 */
  validatePlacement(color, cells, baseR, baseC) {
    const cs = this.colorState[color];
    if (!cs) return { valid: false, reason: '無效的顏色' };

    const absCells = [];
    for (const [dr, dc] of cells) {
      const r = baseR + dr;
      const c = baseC + dc;
      if (!this.inBounds(r, c)) {
        return { valid: false, reason: '超出棋盤範圍' };
      }
      if (this.board[r][c] !== null) {
        return { valid: false, reason: '不能與已放置的方塊重疊' };
      }
      absCells.push([r, c]);
    }

    if (!cs.hasPlacedFirst) {
      // 第一枚必須覆蓋任一可用起點
      const coversStart = absCells.some(([r, c]) =>
        this.startPoints.some(([sr, sc]) => sr === r && sc === c)
      );
      if (!coversStart) {
        const msg = this.startType === 'duo-stars'
          ? '第一枚方塊必須覆蓋其中一個 ★ 起點'
          : '第一枚方塊必須覆蓋棋盤的其中一個角落';
        return { valid: false, reason: msg };
      }
      return { valid: true, reason: '', absCells };
    }

    // 後續方塊：檢查是否觸碰同色邊線 & 是否至少觸碰一個同色角
    let touchesOwnCorner = false;
    for (const [r, c] of absCells) {
      for (const [dr, dc] of ORTHO_DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (this.inBounds(nr, nc) && this.board[nr][nc] === color) {
          return { valid: false, reason: '不可與自己顏色的方塊邊線相連' };
        }
      }
      if (!touchesOwnCorner) {
        for (const [dr, dc] of DIAG_DIRS) {
          const nr = r + dr;
          const nc = c + dc;
          if (this.inBounds(nr, nc) && this.board[nr][nc] === color) {
            touchesOwnCorner = true;
            break;
          }
        }
      }
    }

    if (!touchesOwnCorner) {
      return { valid: false, reason: '必須至少與自己顏色的方塊角對角相連' };
    }

    return { valid: true, reason: '', absCells };
  }

  /** 檢查某色是否至少還有一種合法擺法（提前剪枝，速度極快） */
  hasAnyValidMove(color) {
    const cs = this.colorState[color];
    if (!cs || cs.passed || cs.remaining.length === 0) return false;

    const anchors = this.getValidAnchorCells(color);
    if (anchors.length === 0) return false;

    // 從小方塊先檢查通常最快找到合法步
    for (let i = cs.remaining.length - 1; i >= 0; i--) {
      const pieceId = cs.remaining[i];
      const orientations = PIECE_ORIENTATIONS[pieceId];
      for (const [ar, ac] of anchors) {
        for (const orient of orientations) {
          for (const [cr, cc] of orient) {
            const baseR = ar - cr;
            const baseC = ac - cc;
            if (this.validatePlacement(color, orient, baseR, baseC).valid) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  /** 列舉某色的所有合法擺法（供 AI 評估使用） */
  getAllValidMoves(color) {
    const cs = this.colorState[color];
    if (!cs || cs.passed || cs.remaining.length === 0) return [];

    const anchors = this.getValidAnchorCells(color);
    if (anchors.length === 0) return [];

    const moves = [];
    const seen = new Set();

    for (const pieceId of cs.remaining) {
      const orientations = PIECE_ORIENTATIONS[pieceId];
      for (let oi = 0; oi < orientations.length; oi++) {
        const orient = orientations[oi];
        for (const [ar, ac] of anchors) {
          for (const [cr, cc] of orient) {
            const baseR = ar - cr;
            const baseC = ac - cc;
            const key = `${pieceId}|${oi}|${baseR}|${baseC}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const check = this.validatePlacement(color, orient, baseR, baseC);
            if (check.valid) {
              moves.push({
                pieceId,
                cells: orient,
                baseR,
                baseC,
                absCells: check.absCells,
                size: PIECE_MAP[pieceId].size
              });
            }
          }
        }
      }
    }
    return moves;
  }

  /** 儲存目前狀態快照供 Undo 使用 */
  _pushSnapshot() {
    this.history.push({
      board: this.board.map(row => [...row]),
      colorState: JSON.parse(JSON.stringify(this.colorState)),
      turnIndex: this.turnIndex,
      neutralTurnPlayer: this.neutralTurnPlayer,
      moveCount: this.moveCount,
      lastMove: this.lastMove ? JSON.parse(JSON.stringify(this.lastMove)) : null,
      gameOver: this.gameOver
    });
    if (this.history.length > 100) {
      this.history.shift();
    }
  }

  /** 執行放子，並自動推進回合與判定跳過/結束 */
  placePiece(color, pieceId, cells, baseR, baseC) {
    if (this.gameOver) return { ok: false, reason: '遊戲已結束' };
    if (color !== this.getCurrentColor()) return { ok: false, reason: '還沒輪到此顏色' };

    const cs = this.colorState[color];
    const idx = cs.remaining.indexOf(pieceId);
    if (idx === -1) return { ok: false, reason: '手中沒有此方塊' };

    const check = this.validatePlacement(color, cells, baseR, baseC);
    if (!check.valid) return { ok: false, reason: check.reason };

    this._pushSnapshot();

    const controller = this.getControllerPlayer(color);
    for (const [r, c] of check.absCells) {
      this.board[r][c] = color;
    }
    cs.remaining.splice(idx, 1);
    cs.hasPlacedFirst = true;
    cs.placedCount++;
    if (cs.remaining.length === 0) {
      cs.passed = true;
    }

    this.moveCount++;
    this.lastMove = {
      color,
      pieceId,
      cells: check.absCells,
      playerId: controller.id,
      playerName: controller.name
    };

    // 3 人局：若剛才擺的是中立色，中立色控制權交給下一位玩家
    if (this.modeId === '3p' && color === this.neutralColor) {
      this.neutralTurnPlayer = (this.neutralTurnPlayer + 1) % this.players.length;
    }

    const skippedColors = this._advanceTurn();
    return { ok: true, skippedColors, gameOver: this.gameOver };
  }

  /** 手動跳過（若玩家想主動放棄該色本局後續行動） */
  passCurrentColor() {
    if (this.gameOver) return { ok: false };
    this._pushSnapshot();
    const color = this.getCurrentColor();
    this.colorState[color].passed = true;
    if (this.modeId === '3p' && color === this.neutralColor) {
      this.neutralTurnPlayer = (this.neutralTurnPlayer + 1) % this.players.length;
    }
    const skippedColors = this._advanceTurn();
    return { ok: true, skippedColors, gameOver: this.gameOver };
  }

  /** 推進回合，自動跳過所有已無合法步的顏色，直到找到可走顏色或全體結束 */
  _advanceTurn() {
    const skippedColors = [];
    const total = this.colors.length;

    for (let step = 1; step <= total; step++) {
      const nextIdx = (this.turnIndex + step) % total;
      const nextColor = this.colors[nextIdx];
      const cs = this.colorState[nextColor];

      if (cs.passed) continue;

      if (this.hasAnyValidMove(nextColor)) {
        this.turnIndex = nextIdx;
        return skippedColors;
      } else {
        cs.passed = true;
        skippedColors.push(nextColor);
      }
    }

    // 所有顏色皆已無法放置 → 遊戲結束
    this.gameOver = true;
    return skippedColors;
  }

  /** 復原一步（若模式含 AI，可由 UI 呼叫連續復原至上一位人類回合） */
  undo() {
    if (this.history.length === 0) return false;
    const snap = this.history.pop();
    this.board = snap.board;
    this.colorState = snap.colorState;
    this.turnIndex = snap.turnIndex;
    this.neutralTurnPlayer = snap.neutralTurnPlayer;
    this.moveCount = snap.moveCount;
    this.lastMove = snap.lastMove;
    this.gameOver = snap.gameOver;
    return true;
  }

  /** 計算指定顏色剩餘格數 */
  getColorRemainingSquares(color) {
    const cs = this.colorState[color];
    if (!cs) return 0;
    return cs.remaining.reduce((sum, id) => sum + PIECE_MAP[id].size, 0);
  }

  /** 計算指定玩家剩餘總格數（越少越贏） */
  getPlayerRemainingSquares(player) {
    return player.colors.reduce((sum, c) => sum + this.getColorRemainingSquares(c), 0);
  }

  /** 取得玩家排名（純比剩餘格數，越少越前面，同分同名次） */
  getRankings() {
    const rows = this.players.map(p => {
      const remainingSquares = this.getPlayerRemainingSquares(p);
      const totalSquares = p.colors.length * TOTAL_SQUARES_PER_COLOR;
      const placedSquares = totalSquares - remainingSquares;
      const remainingPieces = p.colors.reduce((s, c) => s + this.colorState[c].remaining.length, 0);
      return {
        player: p,
        remainingSquares,
        placedSquares,
        totalSquares,
        remainingPieces
      };
    });

    rows.sort((a, b) => a.remainingSquares - b.remainingSquares || a.remainingPieces - b.remainingPieces);

    let rank = 1;
    for (let i = 0; i < rows.length; i++) {
      if (i > 0 && rows[i].remainingSquares !== rows[i - 1].remainingSquares) {
        rank = i + 1;
      }
      rows[i].rank = rank;
    }
    return rows;
  }

  /** 序列化供 localStorage 自動存檔 */
  serialize() {
    return JSON.stringify({
      modeId: this.modeId,
      boardSize: this.boardSize,
      colors: this.colors,
      neutralColor: this.neutralColor,
      startType: this.startType,
      startPoints: this.startPoints,
      hintLimit: this.hintLimit,
      hintDelaySec: this.hintDelaySec,
      board: this.board,
      players: this.players,
      colorState: this.colorState,
      turnIndex: this.turnIndex,
      neutralTurnPlayer: this.neutralTurnPlayer,
      moveCount: this.moveCount,
      lastMove: this.lastMove,
      gameOver: this.gameOver
    });
  }

  /** 從 localStorage 還原對局 */
  deserialize(jsonStr) {
    try {
      const d = JSON.parse(jsonStr);
      if (!d || !d.board || !d.colorState || !d.players) return false;
      this.modeId = d.modeId;
      this.boardSize = d.boardSize;
      this.colors = d.colors;
      this.neutralColor = d.neutralColor;
      this.startType = d.startType;
      this.startPoints = d.startPoints;
      this.hintLimit = typeof d.hintLimit === 'number' ? d.hintLimit : 3;
      this.hintDelaySec = typeof d.hintDelaySec === 'number' ? d.hintDelaySec : 60;
      this.board = d.board;
      this.players = d.players.map(p => ({
        ...p,
        hintsLeft: typeof p.hintsLeft === 'number' ? p.hintsLeft : this.hintLimit
      }));
      this.colorState = d.colorState;
      this.turnIndex = d.turnIndex;
      this.neutralTurnPlayer = d.neutralTurnPlayer || 0;
      this.moveCount = d.moveCount || 0;
      this.lastMove = d.lastMove || null;
      this.gameOver = !!d.gameOver;
      this.history = [];
      return true;
    } catch {
      return false;
    }
  }
}
