/**
 * 格格不入 (Blokus) — AI 對手策略模組
 * 支援兩種難度：
 *  - ai-easy   (簡單)：會優先出中大方塊並帶隨機性，適合新手練習
 *  - ai-normal (標準)：重視大方塊消化、搶佔中心、開拓己方角點與封鎖對手角點
 */

const BlokusAI = {
  /**
   * 根據目前棋盤與回合，為指定顏色挑選一步最佳（或合適）落子
   * @param {BlokusEngine} engine
   * @param {string} color
   * @param {'ai-easy'|'ai-normal'} difficulty
   * @returns {object|null} move
   */
  chooseMove(engine, color, difficulty = 'ai-normal') {
    const moves = engine.getAllValidMoves(color);
    if (moves.length === 0) return null;

    const controller = engine.getControllerPlayer(color);
    const isNeutral = engine.modeId === '3p' && color === engine.neutralColor;
    const myColors = new Set(controller ? controller.colors : [color]);

    // 預先收集「對手顏色的合法角點」與「自己主色的合法角點」
    const oppAnchorSet = new Set();
    const myMainAnchorSet = new Set();
    for (const c of engine.colors) {
      if (c === color) continue;
      const anchors = engine.getValidAnchorCells(c);
      if (myColors.has(c)) {
        for (const [r, col] of anchors) myMainAnchorSet.add(r * 32 + col);
      } else {
        for (const [r, col] of anchors) oppAnchorSet.add(r * 32 + col);
      }
    }

    const size = engine.boardSize;
    const center = (size - 1) / 2;
    const placedCount = engine.colorState[color].placedCount;
    const isEarly = placedCount < 7;
    const isEasy = difficulty === 'ai-easy';

    // 若合法步極多（例如超過 900 步），先按方塊格數優先篩選前 600 步確保極速
    let candidates = moves;
    if (moves.length > 650) {
      candidates = [...moves].sort((a, b) => b.size - a.size).slice(0, 650);
    }

    const scored = [];
    for (const move of candidates) {
      let score = 0;

      // 1. 方塊大小（核心策略：早點消化 5 格與 4 格方塊）
      score += move.size * (isEasy ? 10 : 24);

      // 2. 搶佔中心（前期權重高，後期降低）
      let distSum = 0;
      let blocksOpp = 0;
      let blocksSelf = 0;
      const moveSet = new Set();

      for (const [r, c] of move.absCells) {
        moveSet.add(r * 32 + c);
        distSum += Math.abs(r - center) + Math.abs(c - center);
        const key = r * 32 + c;
        if (oppAnchorSet.has(key)) blocksOpp++;
        if (myMainAnchorSet.has(key)) blocksSelf++;
      }

      const avgDist = distSum / move.size;
      const centerWeight = isEarly ? (isEasy ? 1.2 : 3.2) : (isEasy ? 0.3 : 0.8);
      score += (size - avgDist) * centerWeight;

      // 3. 封鎖對手角點 / 避免擋到自己另一色（雙色局、3人中立色特別重要）
      if (!isEasy) {
        score += blocksOpp * (isNeutral ? 22 : 14);
        score -= blocksSelf * 18;
      } else {
        score += blocksOpp * 4;
        score -= blocksSelf * 6;
      }

      // 4. 開拓己方新角點（保持未來機動性）
      if (!isEasy && !isNeutral) {
        const newCorners = new Set();
        for (const [r, c] of move.absCells) {
          for (const [dr, dc] of DIAG_DIRS) {
            const nr = r + dr;
            const nc = c + dc;
            if (!engine.inBounds(nr, nc)) continue;
            const nKey = nr * 32 + nc;
            if (moveSet.has(nKey) || engine.board[nr][nc] !== null) continue;
            if (newCorners.has(nKey)) continue;

            // 確保這個新角點不與自己顏色（含剛放的方塊）正交相鄰
            let bad = false;
            for (const [or, oc] of ORTHO_DIRS) {
              const ar = nr + or;
              const ac = nc + oc;
              if (!engine.inBounds(ar, ac)) continue;
              if (engine.board[ar][ac] === color || moveSet.has(ar * 32 + ac)) {
                bad = true;
                break;
              }
            }
            if (!bad) newCorners.add(nKey);
          }
        }
        score += newCorners.size * 4.5;
      }

      // 5. 隨機微調（簡單模式隨機幅度大，標準模式僅作同分破局）
      score += Math.random() * (isEasy ? 28 : 1.8);

      scored.push({ move, score });
    }

    scored.sort((a, b) => b.score - a.score);

    if (isEasy) {
      // 從前 30% 中隨機挑一步，讓學生有成就感
      const topK = Math.max(1, Math.min(8, Math.ceil(scored.length * 0.3)));
      const pick = Math.floor(Math.random() * topK);
      return scored[pick].move;
    }

    return scored[0].move;
  }
};
