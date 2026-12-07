/**
 * 格格不入 (Blokus) — 21 枚標準多連方塊資料與幾何運算
 * 1 格 (1) + 2 格 (1) + 3 格 (2) + 4 格 (5) + 5 格 (12) = 21 枚，共 89 格
 */

const BLOKUS_PIECES = [
  // 5 格 (12 枚 Pentominoes)
  { id: 'F5', name: 'F型', size: 5, cells: [[0,1],[0,2],[1,0],[1,1],[2,1]] },
  { id: 'I5', name: '長條5', size: 5, cells: [[0,0],[0,1],[0,2],[0,3],[0,4]] },
  { id: 'L5', name: 'L型5', size: 5, cells: [[0,0],[1,0],[2,0],[3,0],[3,1]] },
  { id: 'N5', name: 'N型', size: 5, cells: [[0,1],[1,1],[2,0],[2,1],[3,0]] },
  { id: 'P5', name: 'P型', size: 5, cells: [[0,0],[0,1],[1,0],[1,1],[2,0]] },
  { id: 'T5', name: 'T型5', size: 5, cells: [[0,0],[0,1],[0,2],[1,1],[2,1]] },
  { id: 'U5', name: 'U型', size: 5, cells: [[0,0],[0,2],[1,0],[1,1],[1,2]] },
  { id: 'V5', name: 'V型', size: 5, cells: [[0,0],[1,0],[2,0],[2,1],[2,2]] },
  { id: 'W5', name: 'W型', size: 5, cells: [[0,0],[1,0],[1,1],[2,1],[2,2]] },
  { id: 'X5', name: '十字', size: 5, cells: [[0,1],[1,0],[1,1],[1,2],[2,1]] },
  { id: 'Y5', name: 'Y型', size: 5, cells: [[0,1],[1,0],[1,1],[2,1],[3,1]] },
  { id: 'Z5', name: 'Z型5', size: 5, cells: [[0,0],[0,1],[1,1],[2,1],[2,2]] },

  // 4 格 (5 枚 Tetrominoes)
  { id: 'I4', name: '長條4', size: 4, cells: [[0,0],[0,1],[0,2],[0,3]] },
  { id: 'L4', name: 'L型4', size: 4, cells: [[0,0],[1,0],[2,0],[2,1]] },
  { id: 'O4', name: '方塊4', size: 4, cells: [[0,0],[0,1],[1,0],[1,1]] },
  { id: 'T4', name: 'T型4', size: 4, cells: [[0,0],[0,1],[0,2],[1,1]] },
  { id: 'Z4', name: 'Z型4', size: 4, cells: [[0,0],[0,1],[1,1],[1,2]] },

  // 3 格 (2 枚 Trominoes)
  { id: 'I3', name: '長條3', size: 3, cells: [[0,0],[0,1],[0,2]] },
  { id: 'V3', name: '轉角3', size: 3, cells: [[0,0],[1,0],[1,1]] },

  // 2 格 (1 枚 Domino)
  { id: 'I2', name: '兩格', size: 2, cells: [[0,0],[0,1]] },

  // 1 格 (1 枚 Monomino)
  { id: 'O1', name: '單格', size: 1, cells: [[0,0]] }
];

const PIECE_MAP = Object.fromEntries(BLOKUS_PIECES.map(p => [p.id, p]));

/** 將座標群正規化，使最小 row 與 col 皆為 0，並排序以便去重 */
function normalizeCells(cells) {
  let minR = Infinity, minC = Infinity;
  for (const [r, c] of cells) {
    if (r < minR) minR = r;
    if (c < minC) minC = c;
  }
  const shifted = cells.map(([r, c]) => [r - minR, c - minC]);
  shifted.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return shifted;
}

/** 順時針旋轉 90 度 */
function rotateCellsCW(cells) {
  return normalizeCells(cells.map(([r, c]) => [c, -r]));
}

/** 逆時針旋轉 90 度 */
function rotateCellsCCW(cells) {
  return normalizeCells(cells.map(([r, c]) => [-c, r]));
}

/** 水平翻轉 */
function flipCellsH(cells) {
  return normalizeCells(cells.map(([r, c]) => [r, -c]));
}

/** 計算方塊外框尺寸 */
function getCellsBounds(cells) {
  let maxR = 0, maxC = 0;
  for (const [r, c] of cells) {
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  return { rows: maxR + 1, cols: maxC + 1 };
}

/** 產生座標字串鍵（用於去除對稱重複姿態） */
function cellsKey(cells) {
  return cells.map(([r, c]) => `${r},${c}`).join(';');
}

/** 預先計算每個方塊的所有不重複姿態（最多 8 種），加速規則檢查與 AI 搜尋 */
const PIECE_ORIENTATIONS = {};
for (const piece of BLOKUS_PIECES) {
  const seen = new Set();
  const list = [];
  let cur = normalizeCells(piece.cells);
  for (let flip = 0; flip < 2; flip++) {
    for (let rot = 0; rot < 4; rot++) {
      const key = cellsKey(cur);
      if (!seen.has(key)) {
        seen.add(key);
        list.push(cur);
      }
      cur = rotateCellsCW(cur);
    }
    cur = flipCellsH(normalizeCells(piece.cells));
  }
  PIECE_ORIENTATIONS[piece.id] = list;
}

/** 總格數驗證應為 89 */
const TOTAL_SQUARES_PER_COLOR = BLOKUS_PIECES.reduce((sum, p) => sum + p.size, 0);
