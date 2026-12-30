/* =========================================================
   7 ATE 9 數字急轉彎 — 核心規則與牌組引擎
   ========================================================= */

window.SevenAteNineEngine = (() => {
  const BASE_HAND_SIZE = 7;
  const MAX_HAND_SIZE = 9;
  const MISPLAY_PENALTY_THRESHOLD = 3;
  const MISPLAY_PENALTY_MS = 10000;

  // 單人暖身 3 關定義（預設 7 張手牌、最多抽至 9 張）
  const SOLO_LEVELS = [
    {
      id: 1,
      title: '第 1 關｜認識 ±1 與循環',
      shortTitle: '認識 ±1',
      desc: '只有綠色 ±1 牌（15 張），搭配 1～10 循環數軸與算式提示，輕鬆掌握 1↔10 首尾相接！',
      mods: [1],
      totalCards: 15,
      showWheel: true,
      showFormula: true,
      stampText: '±1 入門達人'
    },
    {
      id: 2,
      title: '第 2 關｜挑戰 ±2 與 ±3',
      shortTitle: '進階 ±2/±3',
      desc: '加入藍紫 ±2 與紅色 ±3 完整三色牌組（20 張），搭配循環數軸練習跨過 10 與小於 1 的計算。',
      mods: [1, 2, 3],
      totalCards: 20,
      showWheel: true,
      showFormula: false,
      stampText: '三色心算師'
    },
    {
      id: 3,
      title: '第 3 關｜獨立實戰熱身',
      shortTitle: '獨立熱身',
      desc: '關閉輔助提示，獨立出完 25 張標準牌組！過關就能拿到「急轉彎認證章」挑戰多人連線對戰！',
      mods: [1, 2, 3],
      totalCards: 25,
      showWheel: false,
      showFormula: false,
      stampText: '急轉彎認證'
    }
  ];

  // 1～10 環狀循環公式：>10 減 10，<1 加 10（0 對應 10）
  function wrap10(n) {
    return (((n - 1) % 10) + 10) % 10 + 1;
  }

  // 計算中央牌可接的兩個目標數字 [減的結果, 加的結果]
  function getValidTargets(card) {
    if (!card) return [];
    const minusVal = wrap10(card.num - card.mod);
    const plusVal = wrap10(card.num + card.mod);
    return [minusVal, plusVal];
  }

  function canPlayCard(card, centerCard) {
    if (!card || !centerCard) return false;
    const targets = getValidTargets(centerCard);
    return targets.includes(card.num);
  }

  function hasPlayableCard(hand, centerCard) {
    return hand.some(c => canPlayCard(c, centerCard));
  }

  // Fisher-Yates 洗牌
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  let uidCounter = 1;

  // 建立指定加減值集合的牌組（確保足夠張數且數字 1~10 均勻分布）
  function buildDeck(mods, minCount) {
    const deck = [];
    // 每組 (1~10) × mods 產生一輪，重複直到滿足 minCount
    while (deck.length < minCount) {
      for (const mod of mods) {
        for (let num = 1; num <= 10; num++) {
          deck.push({
            uid: uidCounter++,
            num,
            mod
          });
        }
      }
    }
    return shuffle(deck);
  }

  // 建立單人關卡初始狀態
  function createSoloGame(levelId) {
    const cfg = SOLO_LEVELS.find(l => l.id === levelId) || SOLO_LEVELS[0];
    const fullDeck = buildDeck(cfg.mods, cfg.totalCards + 20);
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
      reserveCenterDeck: fullDeck, // 僅在牌堆空且死局時翻新中央牌用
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
  function createVersusGame({ difficulty = 'standard', cardsPerPlayer = 15, showWheel = false } = {}) {
    const mods = difficulty === 'easy' ? [1, 2] : [1, 2, 3];
    const needed = cardsPerPlayer * 2 + 20;
    const fullDeck = buildDeck(mods, needed);
    const centerCard = fullDeck.pop();

    const p1Cards = fullDeck.splice(0, cardsPerPlayer);
    const p2Cards = fullDeck.splice(0, cardsPerPlayer);

    return {
      mode: 'versus',
      settings: { difficulty, cardsPerPlayer, showWheel },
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
      player.cooldownUntil = now + 450; // 短暫冷卻防狂點
      return {
        ok: false,
        reason: 'mismatch',
        card,
        consecutiveWrong: player.consecutiveWrong,
        remainingTries: MISPLAY_PENALTY_THRESHOLD - player.consecutiveWrong
      };
    }

    // 合法出牌！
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

    // 檢查勝利條件：手牌與個人牌堆全空
    if (player.hand.length === 0 && player.drawPile.length === 0) {
      state.finished = true;
      state.winner = playerIndex;
      return { ok: true, won: true, autoDrew, playedCard: card };
    }

    return { ok: true, won: false, autoDrew, playedCard: card };
  }

  // 點擊個人牌堆抽牌（方案 A：最多暫時擴展至 7 張；若已滿 7 張但無牌可出且牌堆仍有牌，則換掉最舊 1 張）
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

    // 已達 7 張上限：若手上已經有可出的牌，提示玩家先出牌；若真的全都不能出，幫忙把第 1 張放回牌堆底換新牌
    if (hasPlayableCard(player.hand, state.centerCard)) {
      return { ok: false, reason: 'max_hand_has_playable' };
    }

    const cycledOut = player.hand.shift();
    player.drawPile.unshift(cycledOut);
    const drawn = player.drawPile.pop();
    player.hand.push(drawn);
    return { ok: true, action: 'swap', card: drawn };
  }

  // 檢查是否進入無法繼續的死局（所有玩家手牌皆無合法牌，且牌堆已空或已達 9 張上限連牌堆也無解）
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

  // 解除死局：從備用牌庫（或重洗棄牌堆）翻一張能讓至少一位玩家接牌的新中央牌
  function resolveDeadlock(state) {
    const mods = state.mode === 'solo'
      ? state.config.mods
      : (state.settings.difficulty === 'easy' ? [1, 2] : [1, 2, 3]);

    if (state.reserveCenterDeck.length === 0) {
      state.reserveCenterDeck = buildDeck(mods, 15);
    }

    // 優先找一張讓場上至少一位玩家有牌可接的中央牌
    let chosenIdx = state.reserveCenterDeck.findIndex(candidate =>
      state.players.some(p => hasPlayableCard(p.hand, candidate))
    );
    if (chosenIdx === -1) chosenIdx = state.reserveCenterDeck.length - 1;

    const [newCenter] = state.reserveCenterDeck.splice(chosenIdx, 1);
    state.centerCard = newCenter;
    state.discardPile.push(newCenter);
    return newCenter;
  }

  // 計算玩家剩餘總張數（手牌 + 牌堆）
  function getRemainingCount(player) {
    return player.hand.length + player.drawPile.length;
  }

  // 建立多人連線發牌結果（供房主發牌用，每位玩家各自領取 7 張手牌 + 牌堆）
  function createOnlineDeal(playerIds, { difficulty = 'standard', cardsPerPlayer = 25 } = {}) {
    const mods = difficulty === 'easy' ? [1, 2] : [1, 2, 3];
    const needed = cardsPerPlayer * Math.max(2, playerIds.length) + 36;
    const fullDeck = buildDeck(mods, needed);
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
    wrap10,
    getValidTargets,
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
