// 機智連方塊 — 零件庫與全 16 題關卡資料（已全數驗證僅旋轉、不重複即有解）

// 教師專區預設密碼（老師可直接在網頁的「教師專區 → 密碼與課堂設定」中更改，或直接修改此處預設值）
const DEFAULT_TEACHER_PIN = 'thjh1234';

const PIECE_DEFS = [
  // 一連方塊 (1)
  { id: '1-I', size: 1, label: '1-I', color: '#6D6875', cells: [[0,0]] },

  // 二連方塊 (1)
  { id: '2-I', size: 2, label: '2-I', color: '#9E9358', cells: [[0,0],[0,1]] },

  // 三連方塊 (2)
  { id: '3-I', size: 3, label: '3-I', color: '#8C5A4B', cells: [[0,0],[0,1],[0,2]] },
  { id: '3-L', size: 3, label: '3-L', color: '#D46A92', cells: [[0,1],[1,0],[1,1]] },

  // 四連方塊 (5) — 依學習單第一頁原始方向
  { id: '4-I', size: 4, label: '4-I', color: '#A99992', cells: [[0,0],[0,1],[0,2],[0,3]] },
  { id: '4-Z', size: 4, label: '4-Z', color: '#6BA368', cells: [[0,0],[0,1],[1,1],[1,2]] },
  { id: '4-T', size: 4, label: '4-T', color: '#8E4162', cells: [[0,1],[1,0],[1,1],[1,2]] },
  { id: '4-J', size: 4, label: '4-J', color: '#5B82B8', cells: [[0,0],[1,0],[1,1],[1,2]] },
  { id: '4-O', size: 4, label: '4-O', color: '#D96348', cells: [[0,0],[0,1],[1,0],[1,1]] },

  // 五連方塊 (12) — 依學習單第一頁原始方向
  { id: '5-I', size: 5, label: '5-I', color: '#84A955', cells: [[0,0],[0,1],[0,2],[0,3],[0,4]] },
  { id: '5-L', size: 5, label: '5-L', color: '#C84B4B', cells: [[0,3],[1,0],[1,1],[1,2],[1,3]] },
  { id: '5-Y', size: 5, label: '5-Y', color: '#E08B7E', cells: [[0,1],[1,0],[1,1],[1,2],[1,3]] },
  { id: '5-N', size: 5, label: '5-N', color: '#7BB6D9', cells: [[0,0],[0,1],[0,2],[1,2],[1,3]] },
  { id: '5-U', size: 5, label: '5-U', color: '#E29552', cells: [[0,0],[0,2],[1,0],[1,1],[1,2]] },
  { id: '5-P', size: 5, label: '5-P', color: '#E9C45A', cells: [[0,1],[0,2],[1,0],[1,1],[1,2]] },
  { id: '5-T', size: 5, label: '5-T', color: '#9AB89A', cells: [[0,1],[1,1],[2,0],[2,1],[2,2]] },
  { id: '5-Z', size: 5, label: '5-Z', color: '#B08563', cells: [[0,2],[1,0],[1,1],[1,2],[2,0]] },
  { id: '5-F', size: 5, label: '5-F', color: '#DCA0C2', cells: [[0,1],[1,1],[1,2],[2,0],[2,1]] },
  { id: '5-W', size: 5, label: '5-W', color: '#5C4B8A', cells: [[0,0],[1,0],[1,1],[2,1],[2,2]] },
  { id: '5-X', size: 5, label: '5-X', color: '#5FA8D3', cells: [[0,1],[1,0],[1,1],[1,2],[2,1]] },
  { id: '5-V', size: 5, label: '5-V', color: '#8F7CB5', cells: [[0,0],[1,0],[2,0],[2,1],[2,2]] },
];

const PIECE_MAP = Object.fromEntries(PIECE_DEFS.map(p => [p.id, p]));

function makeRectGrid(rows, cols) {
  return Array.from({ length: rows }, () => '#'.repeat(cols));
}

const LEVELS = [
  {
    id: 1,
    name: '第一關',
    subtitle: '請利用四連方塊，拼湊組出指定的圖形',
    allowedSizes: [4],
    puzzles: [
      { id: '1-1', num: 1, grid: ['.####', '#####', '.#.##'] },
      { id: '1-2', num: 2, grid: ['.####', '#####', '#.#.#'] },
      { id: '1-3', num: 3, grid: ['#####', '#####', '#...#'] },
      { id: '1-4', num: 4, grid: ['..###', '.####', '#####'] },
    ],
  },
  {
    id: 2,
    name: '第二關',
    subtitle: '請利用四連方塊和五連方塊，拼湊組出指定的圖形',
    allowedSizes: [4, 5],
    puzzles: [
      { id: '2-1', num: 1, grid: ['##.###.', '#######', '#######', '##.###.'] },
      { id: '2-2', num: 2, grid: ['..#####', '#######', '#######', '#####..'] },
      { id: '2-3', num: 3, grid: ['##...##', '###.###', '#######', '#######'] },
      { id: '2-4', num: 4, grid: ['.#####.', '.#####.', '#######', '#######'] },
      { id: '2-5', num: 5, grid: ['######', '.#####', '######', '######'] },
      { id: '2-6', num: 6, grid: ['.#...#.', '##.#.##', '#######', '#######', '#######'] },
      { id: '2-7', num: 7, grid: ['#######.', '#######.', '#######.', '#####.##'] },
      { id: '2-8', num: 8, grid: ['..#...', '.#####', '######', '######', '#####.'] },
    ],
  },
  {
    id: 3,
    name: '第三關',
    subtitle: '不限制零件（1～5 連方塊），拼組成指定的矩形',
    allowedSizes: [1, 2, 3, 4, 5],
    puzzles: [
      { id: '3-1', num: 1, label: '7 × 7', grid: makeRectGrid(7, 7) },
      { id: '3-2', num: 2, label: '8 × 8', grid: makeRectGrid(8, 8) },
      { id: '3-3', num: 3, label: '5 × 9', grid: makeRectGrid(5, 9) },
      { id: '3-4', num: 4, label: '5 × 7', grid: makeRectGrid(5, 7) },
    ],
  },
];
