/* =========================================================
   數字急轉彎・乘除進階版 — 核心規則與牌組引擎
   規則：
   - 手牌大數字：1～9（6、9 帶底線防上下看反）
   - 乘法牌（mul）：算出乘積，可接十位數或個位數（個位為 0 如 20 只接 2）
   - 整除牌（div）：算出商，可接商（1～9）
   - 餘數除法牌（rem）：算出商與餘數，可接商或餘數（1～9）
   ========================================================= */

window.SevenDateNineEngine = (() => {
  const BASE_HAND_SIZE = 7;
  const MAX_HAND_SIZE = 9;
  const MISPLAY_PENALTY_THRESHOLD = 3;
  const MISPLAY_PENALTY_MS = 10000;

  // 單人暖身 3 關定義（逐關解鎖、預設 7 張手牌、最多抽至 9 張）
  const SOLO_LEVELS = [
    {
      id: 1,
      title: '第 1 關｜乘法拆位入門',
      shortTitle: '乘法拆位',
      desc: '純九九乘法牌（15 張），開啟乘積拆解提示：算出積後，接十位數或個位數（如 6×7=42 → 接 4 或 2；20 只接 2）。',
      types: ['mul'],
      totalCards: 15,
      defaultHint: true,
      highlightPlayable: true,
      stampText: '乘法神算手'
    },
    {
      id: 2,
      title: '第 2 關｜整除與餘數挑戰',
      shortTitle: '整除＋餘數',
      desc: '加入綠色「整除牌」（接商）與紅色「餘數除法牌」（接商或餘數），共 20 張，附可開關的拆解提示。',
      types: ['div', 'rem'],
      totalCards: 20,
      defaultHint: true,
      highlightPlayable: false,
      stampText: '除法小達人'
    },
    {
      id: 3,
      title: '第 3 關｜乘除混合實戰',
      shortTitle: '乘除實戰',
      desc: '預設關閉提示，完整三色「乘法＋整除＋餘數」出完 25 張標準牌組！過關獲得認證章即可挑戰多人連線對戰！',
      types: ['mul', 'div', 'rem'],
      totalCards: 25,
      defaultHint: false,
      highlightPlayable: false,
      stampText: '乘除急轉彎'
    }
  ];

  // 雙人對戰模式定義
  const VERSUS_MODES = {
    mul: {
      label: '純乘法',
      chip: '純乘法',
      types: ['mul']
    },
    mul_div: {
      label: '乘＋整除',
      chip: '乘＋整除',
      types: ['mul', 'div']
    },
    all: {
      label: '乘除全開（含餘數）',
      chip: '乘除全開',
      types: ['mul', 'div', 'rem']
    }
  };

  // Fisher-Yates 洗牌
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // 產生所有合法題庫池
  function buildExpressionPools() {
    const mul = [];
    for (let a = 2; a <= 9; a++) {
      for (let b = 2; b <= 9; b++) {
        mul.push({ type: 'mul', a, b });
      }
    }

    const div = [];
    for (let b = 2; b <= 9; b++) {
      for (let q = 1; q <= 9; q++) {
        div.push({ type: 'div', a: b * q, b });
      }
    }

    const rem = [];
    for (let b = 2; b <= 9; b++) {
      for (let q = 1; q <= 9; q++) {
        for (let r = 1; r < b; r++) {
          // 優先收錄商與餘數皆在 1～9 的題目（b<=9 保證 r<=8，q<=9）
          rem.push({ type: 'rem', a: b * q + r, b });
        }
      }
    }

    return { mul, div, rem };
  }

  const POOLS = buildExpressionPools();

  // 計算算式結果與合法目標數字陣列（保證皆在 1～9 且去重）
  function evaluateCard(card) {
    if (!card) return { targets: [], exprText: '', resultText: '', explainText: '' };

    if (card.type === 'mul') {
      const product = card.a * card.b;
      const tens = Math.floor(product / 10);
      const ones = product % 10;
      const raw = [];
      if (tens >= 1 && tens <= 9) raw.push(tens);
      if (ones >= 1 && ones <= 9 && !raw.includes(ones)) raw.push(ones);

      const exprText = `${card.a} × ${card.b}`;
      const resultText = `${product}`;
      let explainText = '';
      if (product < 10) {
        explainText = `${exprText} = ${product} → 接 ${raw[0]}`;
      } else if (ones === 0) {
        explainText = `${exprText} = ${product}（個位 0 不計）→ 只接 ${raw[0]}`;
      } else if (raw.length === 1) {
        explainText = `${exprText} = ${product} → 接 ${raw[0]}`;
      } else {
        explainText = `${exprText} = ${product} → 接 ${raw[0]} 或 ${raw[1]}`;
      }
      return { targets: raw, exprText, resultText, explainText, product };
    }

    if (card.type === 'div') {
      const q = Math.floor(card.a / card.b);
      const exprText = `${card.a} ÷ ${card.b}`;
      const resultText = `${q}`;
      const explainText = `${exprText} = ${q}（整除）→ 接 ${q}`;
      return { targets: [q], exprText, resultText, explainText, quotient: q, remainder: 0 };
    }

    // rem: 有餘數除法
    const q = Math.floor(card.a / card.b);
    const r = card.a % card.b;
    const raw = [q];
    if (r >= 1 && r <= 9 && !raw.includes(r)) raw.push(r);
    const exprText = `${card.a} ÷ ${card.b}`;
    const resultText = `${q} ⋯ ${r}`;
    const explainText = raw.length === 2
      ? `${exprText} = ${q} ⋯ ${r} → 接商 ${q} 或餘 ${r}`
      : `${exprText} = ${q} ⋯ ${r}（商與餘相同）→ 接 ${q}`;
    return { targets: raw, exprText, resultText, explainText, quotient: q, remainder: r };
  }

  function getValidTargets(card) {
    return evaluateCard(card).targets;
  }

  function getCardTypeLabel(type) {
    if (type === 'mul') return '乘法';
    if (type === 'div') return '整除';
    return '餘數';
  }

  function canPlayCard(card, centerCard) {
    if (!card || !centerCard) return false;
    return getValidTargets(centerCard).includes(card.num);
  }

  function hasPlayableCard(hand, centerCard) {
    return hand.some(c => canPlayCard(c, centerCard));
  }

  let uidCounter = 1;

  // 建立指定題型集合的牌組，並確保大數字 1～9 均勻分布
  function buildDeck(types, minCount) {
    const activeTypes = types && types.length ? types : ['mul', 'div', 'rem'];
    // 為每種題型準備洗勻的候選題列
    const queues = {};
    activeTypes.forEach(t => {
      queues[t] = shuffle(POOLS[t]);
    });

    const pickExpr = type => {
      if (!queues[type] || queues[type].length === 0) {
        queues[type] = shuffle(POOLS[type]);
      }
      return queues[type].pop();
    };

    const deck = [];
    let typeIdx = 0;

    // 每一輪依序分配大數字 1～9，確保所有數字出現次數均衡
    while (deck.length < minCount) {
      const nums = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      for (const num of nums) {
        const t = activeTypes[typeIdx % activeTypes.length];
        typeIdx += 1;
        const expr = pickExpr(t);
        deck.push({
          uid: uidCounter++,
          num,
          type: expr.type,
          a: expr.a,
          b: expr.b
        });
      }
    }

    return shuffle(deck);
  }

  // 建立單人關卡初始狀態
  function createSoloGame(levelId) {
    const cfg = SOLO_LEVELS.find(l => l.id === levelId) || SOLO_LEVELS[0];
    const fullDeck = buildDeck(cfg.types, cfg.totalCards + 27);
    const centerCard = fullDeck.pop();
    const playerCards = fullDeck.splice(0, cfg.totalCards);
    const hand = playerCards.splice(0, Math.min(BASE_HAND_SIZE, playerCards.length));
    const drawPile = playerCards;

    return {
      mode: 'solo',
      levelId: cfg.id,
      config: cfg,
      centerCard,
      discardPile: [centerCard],
      reserveCenterDeck: fullDeck,
      players: [
        {
          id: 0,
          name: '玩家',
          hand,
          drawPile,
          cooldownUntil: 0,
          penaltyUntil: 0,
          consecutiveWrong: 0,
          playedCount: 0,
          wrongCount: 0
        }
      ],
      startTime: Date.now(),
      finished: false,
      winner: null
    };
  }

  // 建立雙人對戰初始狀態
  function createVersusGame({ opMode = 'all', cardsPerPlayer = 15, showHint = false } = {}) {
    const modeCfg = VERSUS_MODES[opMode] || VERSUS_MODES.all;
    const needed = cardsPerPlayer * 2 + 27;
    const fullDeck = buildDeck(modeCfg.types, needed);
    const centerCard = fullDeck.pop();

    const p1Cards = fullDeck.splice(0, cardsPerPlayer);
    const p2Cards = fullDeck.splice(0, cardsPerPlayer);

    return {
      mode: 'versus',
      settings: { opMode, cardsPerPlayer, showHint, types: modeCfg.types },
      centerCard,
      discardPile: [centerCard],
      reserveCenterDeck: fullDeck,
      players: [
        {
          id: 0,
          name: '下方玩家（橘隊）',
          shortName: '下方橘隊',
          hand: p1Cards.splice(0, Math.min(BASE_HAND_SIZE, p1Cards.length)),
          drawPile: p1Cards,
          cooldownUntil: 0,
          penaltyUntil: 0,
          consecutiveWrong: 0,
          playedCount: 0,
          wrongCount: 0
        },
        {
          id: 1,
          name: '上方玩家（藍隊）',
          shortName: '上方藍隊',
          hand: p2Cards.splice(0, Math.min(BASE_HAND_SIZE, p2Cards.length)),
          drawPile: p2Cards,
          cooldownUntil: 0,
          penaltyUntil: 0,
          consecutiveWrong: 0,
          playedCount: 0,
          wrongCount: 0
        }
      ],
      startTime: Date.now(),
      finished: false,
      winner: null,
      lastPlayedBy: null
    };
  }

  // 嘗試出牌（方案 A：成功出牌後若手牌 < 5 且牌堆有牌，自動補 1 張）
  function attemptPlayCard(state, playerIndex, cardUid, now = Date.now()) {
    if (state.finished) return { ok: false, reason: 'finished' };
    const player = state.players[playerIndex];
    if (!player) return { ok: false, reason: 'invalid_player' };

    if (now < player.penaltyUntil) {
      return { ok: false, reason: 'penalty', remainingMs: player.penaltyUntil - now };
    }

    if (now < player.cooldownUntil) {
      return { ok: false, reason: 'cooldown' };
    }

    const idx = player.hand.findIndex(c => c.uid === cardUid);
    if (idx === -1) return { ok: false, reason: 'not_found' };

    const card = player.hand[idx];
    if (!canPlayCard(card, state.centerCard)) {
      player.wrongCount += 1;
      player.consecutiveWrong = (player.consecutiveWrong || 0) + 1;
      if (player.consecutiveWrong >= MISPLAY_PENALTY_THRESHOLD) {
        player.consecutiveWrong = 0;
        player.penaltyUntil = now + MISPLAY_PENALTY_MS;
        player.cooldownUntil = player.penaltyUntil;
        return {
          ok: false,
          reason: 'penalty_triggered',
          card,
          penaltyUntil: player.penaltyUntil,
          durationMs: MISPLAY_PENALTY_MS
        };
      }
      player.cooldownUntil = now + 450;
      return {
        ok: false,
        reason: 'mismatch',
        card,
        consecutiveWrong: player.consecutiveWrong,
        remainingTries: MISPLAY_PENALTY_THRESHOLD - player.consecutiveWrong
      };
    }

    player.consecutiveWrong = 0;
    player.hand.splice(idx, 1);
    player.playedCount += 1;
    state.centerCard = card;
    state.discardPile.push(card);
    state.lastPlayedBy = playerIndex;

    let autoDrew = false;
    if (player.hand.length < BASE_HAND_SIZE && player.drawPile.length > 0) {
      player.hand.push(player.drawPile.pop());
      autoDrew = true;
    }

    if (player.hand.length === 0 && player.drawPile.length === 0) {
      state.finished = true;
      state.winner = playerIndex;
      return { ok: true, won: true, autoDrew, playedCard: card };
    }

    return { ok: true, won: false, autoDrew, playedCard: card };
  }

  // 點擊個人牌堆抽牌（方案 A：最多暫時擴展至 7 張；滿 7 張無牌可出時換掉最舊 1 張）
  function drawExtraCard(state, playerIndex, now = Date.now()) {
    if (state.finished) return { ok: false, reason: 'finished' };
    const player = state.players[playerIndex];
    if (!player) return { ok: false, reason: 'invalid_player' };
    if (now < player.penaltyUntil) return { ok: false, reason: 'penalty', remainingMs: player.penaltyUntil - now };
    if (now < player.cooldownUntil) return { ok: false, reason: 'cooldown' };

    if (player.drawPile.length === 0) {
      return { ok: false, reason: 'empty_pile' };
    }

    if (player.hand.length < MAX_HAND_SIZE) {
      const drawn = player.drawPile.pop();
      player.hand.push(drawn);
      return { ok: true, action: 'draw', card: drawn };
    }

    if (hasPlayableCard(player.hand, state.centerCard)) {
      return { ok: false, reason: 'max_hand_has_playable' };
    }

    const cycledOut = player.hand.shift();
    player.drawPile.unshift(cycledOut);
    const drawn = player.drawPile.pop();
    player.hand.push(drawn);
    return { ok: true, action: 'swap', card: drawn };
  }

  // 檢查死局（所有玩家手牌皆無合法牌，且牌堆已空或已達 7 張上限連牌堆也無解）
  function isDeadlock(state) {
    if (state.finished) return false;
    return state.players.every(p => {
      if (hasPlayableCard(p.hand, state.centerCard)) return false;
      if (p.drawPile.length === 0) return true;
      if (p.hand.length >= MAX_HAND_SIZE && !hasPlayableCard(p.drawPile, state.centerCard)) {
        return true;
      }
      return false;
    });
  }

  // 解除死局：翻一張能讓至少一位玩家接牌的新中央牌
  function resolveDeadlock(state) {
    const types = state.mode === 'solo'
      ? state.config.types
      : state.settings.types;

    if (state.reserveCenterDeck.length === 0) {
      state.reserveCenterDeck = buildDeck(types, 18);
    }

    let chosenIdx = state.reserveCenterDeck.findIndex(candidate =>
      state.players.some(p => hasPlayableCard(p.hand, candidate))
    );
    if (chosenIdx === -1) {
      // 從全題庫中直接挑一張可讓玩家接牌的牌，確保必能解僵局
      const allNums = new Set();
      state.players.forEach(p => p.hand.forEach(c => allNums.add(c.num)));
      for (const t of types) {
        const match = POOLS[t].find(expr =>
          getValidTargets(expr).some(target => allNums.has(target))
        );
        if (match) {
          const fallbackCard = {
            uid: uidCounter++,
            num: Math.floor(Math.random() * 9) + 1,
            type: match.type,
            a: match.a,
            b: match.b
          };
          state.centerCard = fallbackCard;
          state.discardPile.push(fallbackCard);
          return fallbackCard;
        }
      }
      chosenIdx = state.reserveCenterDeck.length - 1;
    }

    const [newCenter] = state.reserveCenterDeck.splice(chosenIdx, 1);
    state.centerCard = newCenter;
    state.discardPile.push(newCenter);
    return newCenter;
  }

  function getRemainingCount(player) {
    return player.hand.length + player.drawPile.length;
  }

  // 建立多人連線發牌結果（供房主發牌用，每位玩家各自領取自己的 hand + drawPile）
  function createOnlineDeal(playerIds, { opMode = 'all', cardsPerPlayer = 25 } = {}) {
    const modeCfg = VERSUS_MODES[opMode] || VERSUS_MODES.all;
    const needed = cardsPerPlayer * Math.max(2, playerIds.length) + 36;
    const fullDeck = buildDeck(modeCfg.types, needed);
    const centerCard = fullDeck.pop();

    const decks = {};
    playerIds.forEach(pid => {
      const cards = fullDeck.splice(0, cardsPerPlayer);
      decks[pid] = {
        hand: cards.splice(0, Math.min(BASE_HAND_SIZE, cards.length)),
        drawPile: cards
      };
    });

    return {
      centerCard,
      decks,
      reserve: fullDeck
    };
  }

  return {
    BASE_HAND_SIZE,
    MAX_HAND_SIZE,
    MISPLAY_PENALTY_THRESHOLD,
    MISPLAY_PENALTY_MS,
    SOLO_LEVELS,
    VERSUS_MODES,
    evaluateCard,
    getValidTargets,
    getCardTypeLabel,
    canPlayCard,
    hasPlayableCard,
    buildDeck,
    createSoloGame,
    createVersusGame,
    createOnlineDeal,
    attemptPlayCard,
    drawExtraCard,
    isDeadlock,
    resolveDeadlock,
    getRemainingCount
  };
})();
