/* =========================================================
   數字急轉彎・乘除進階版 — 2～4 人連線牌桌（Firebase RTDB REST + SSE）
   零外部 CDN 依賴、零 API Key、ETag 原子搶牌防衝突
   ========================================================= */

window.OnlineRoomClient = (() => {
  const DB_BASE = 'https://math-games-room-default-rtdb.asia-southeast1.firebasedatabase.app';
  const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 小時過期房間可回收
  const MAX_SEATS = 4;
  const HEARTBEAT_INTERVAL_MS = 5000;     // 每 5 秒回報一次在線心跳
  const OFFLINE_TIMEOUT_MS = 16000;       // 超過 16 秒沒心跳視為離線

  const SEAT_PROFILES = [
    { seatIndex: 0, name: '🦊 橘狐', color: '#d96b43', bg: '#fdece4' },
    { seatIndex: 1, name: '🐳 藍鯨', color: '#3f78c4', bg: '#e3effc' },
    { seatIndex: 2, name: '🐸 綠蛙', color: '#2f9e5b', bg: '#e3f5ea' },
    { seatIndex: 3, name: '🐻 紫熊', color: '#7c56c8', bg: '#efe8fb' }
  ];

  const PLAYER_ID_KEY = 'mathgames_7date9_online_pid_v1';

  function getOrCreatePlayerId() {
    try {
      let pid = sessionStorage.getItem(PLAYER_ID_KEY);
      if (!pid) {
        pid = 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
        sessionStorage.setItem(PLAYER_ID_KEY, pid);
      }
      return pid;
    } catch {
      return 'p_' + Math.random().toString(36).slice(2, 10);
    }
  }

  const myPlayerId = getOrCreatePlayerId();

  let activeRoomCode = null;
  let sseSource = null;
  let pollTimer = null;
  let heartbeatTimer = null;
  let publicState = null;
  let onStateChange = null;
  let onConnectionChange = null;
  let hostReserveDeck = [];

  function roomUrl(code, subPath = '') {
    const tail = subPath ? `/${subPath}` : '';
    return `${DB_BASE}/rooms/${encodeURIComponent(code)}${tail}.json`;
  }

  async function rtdbGet(url, withEtag = false) {
    const headers = withEtag ? { 'X-Firebase-ETag': 'true' } : {};
    const res = await fetch(url, { method: 'GET', headers, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const etag = res.headers.get('etag');
    return { data, etag };
  }

  async function rtdbPut(url, body, ifMatch = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (ifMatch) {
      headers['If-Match'] = ifMatch;
      headers['X-Firebase-ETag'] = 'true';
    }
    const res = await fetch(url, {
      method: 'PUT',
      headers,
      body: JSON.stringify(body)
    });
    const etag = res.headers.get('etag');
    const data = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, data, etag };
  }

  async function rtdbPatch(url, body) {
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function rtdbDelete(url) {
    await fetch(url, { method: 'DELETE' }).catch(() => {});
  }

  // 在物件中依據 Firebase SSE path ("/" 或 "/center" 或 "/seats/p_xxx/handCount") 套用更新
  function applySseUpdate(root, path, data, isPatch) {
    if (!path || path === '/') {
      if (isPatch && root && typeof root === 'object' && data && typeof data === 'object') {
        return Object.assign({}, root, data);
      }
      return data;
    }

    const keys = path.split('/').filter(Boolean);
    const cloned = root && typeof root === 'object' ? JSON.parse(JSON.stringify(root)) : {};
    let cur = cloned;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k];
    }
    const lastKey = keys[keys.length - 1];
    if (data === null) {
      delete cur[lastKey];
    } else if (isPatch && cur[lastKey] && typeof cur[lastKey] === 'object' && typeof data === 'object') {
      cur[lastKey] = Object.assign({}, cur[lastKey], data);
    } else {
      cur[lastKey] = data;
    }
    return cloned;
  }

  function disconnect() {
    if (sseSource) {
      try { sseSource.close(); } catch { /* ignore */ }
      sseSource = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    activeRoomCode = null;
    publicState = null;
    hostReserveDeck = [];
    if (onConnectionChange) onConnectionChange('disconnected');
  }

  // 判斷某個座位目前的在線狀態：'online' | 'offline' | 'forfeited'
  function getSeatPresence(seat, now = Date.now()) {
    if (!seat) return 'offline';
    if (seat.status === 'forfeited') return 'forfeited';
    if (seat.id === myPlayerId) return 'online';
    const last = seat.lastSeen || seat.joinedAt || 0;
    if (now - last > OFFLINE_TIMEOUT_MS) return 'offline';
    return 'online';
  }

  function subscribeRoom(code, stateCb, connCb) {
    disconnect();
    activeRoomCode = code;
    onStateChange = stateCb;
    onConnectionChange = connCb;

    const url = roomUrl(code, 'public');
    if (onConnectionChange) onConnectionChange('connecting');

    if (typeof EventSource !== 'undefined') {
      sseSource = new EventSource(url);

      sseSource.addEventListener('open', () => {
        if (onConnectionChange) onConnectionChange('connected');
      });

      sseSource.addEventListener('put', ev => {
        try {
          const msg = JSON.parse(ev.data);
          publicState = applySseUpdate(publicState, msg.path, msg.data, false);
          if (onStateChange) onStateChange(publicState);
        } catch { /* ignore */ }
      });

      sseSource.addEventListener('patch', ev => {
        try {
          const msg = JSON.parse(ev.data);
          publicState = applySseUpdate(publicState, msg.path, msg.data, true);
          if (onStateChange) onStateChange(publicState);
        } catch { /* ignore */ }
      });

      sseSource.onerror = () => {
        if (onConnectionChange) onConnectionChange('reconnecting');
      };
    }

    // 定期回報在線心跳（每 5 秒）
    heartbeatTimer = setInterval(() => {
      if (!activeRoomCode) return;
      rtdbPatch(roomUrl(activeRoomCode, `public/seats/${myPlayerId}`), {
        lastSeen: Date.now(),
        status: 'online'
      }).catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);

    // 安全備援輪詢（每 3 秒確認同步與檢查對手離線逾時）
    pollTimer = setInterval(async () => {
      if (!activeRoomCode) return;
      try {
        const { data } = await rtdbGet(roomUrl(activeRoomCode, 'public'));
        if (data) {
          publicState = data;
          if (onStateChange) onStateChange(publicState);
          if (onConnectionChange) onConnectionChange('connected');
        }
      } catch { /* ignore transient offline */ }
    }, 3000);
  }

  // 隨機產生 4 碼房號（避開 2 小時內仍在使用的房間）
  async function generateFreeRoomCode() {
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const { data } = await rtdbGet(roomUrl(code, 'public/meta'));
      if (!data || !data.updatedAt || (Date.now() - data.updatedAt > ROOM_TTL_MS)) {
        return code;
      }
    }
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  // 房主建立新牌桌
  async function createRoom({ opMode = 'all', cardsPerPlayer = 25, showHint = false } = {}) {
    const code = await generateFreeRoomCode();
    const now = Date.now();
    const profile = SEAT_PROFILES[0];

    const initialPublic = {
      meta: {
        roomCode: code,
        status: 'lobby', // lobby | countdown | playing | finished
        hostId: myPlayerId,
        opMode,
        cardsPerPlayer,
        showHint,
        roundNum: 0,
        createdAt: now,
        updatedAt: now,
        lastEvent: `${profile.name} 建立了牌桌，等待同學加入…`
      },
      center: null,
      seats: {
        [myPlayerId]: {
          id: myPlayerId,
          seatIndex: 0,
          name: profile.name,
          color: profile.color,
          bg: profile.bg,
          handCount: 0,
          pileCount: 0,
          totalRemaining: 0,
          needsDeadlock: false,
          wins: 0,
          status: 'online',
          joinedAt: now,
          lastSeen: now
        }
      }
    };

    // 先清掉可能殘留的舊房間資料
    await rtdbDelete(roomUrl(code));
    const res = await rtdbPut(roomUrl(code, 'public'), initialPublic);
    if (!res.ok) throw new Error('無法建立牌桌，請確認網路連線。');
    publicState = initialPublic;
    return { code, publicState };
  }

  // 同學加入現有牌桌
  async function joinRoom(rawCode) {
    const code = String(rawCode || '').trim();
    if (!/^\d{4}$/.test(code)) {
      throw new Error('請輸入 4 位數房號。');
    }

    const { data: pub } = await rtdbGet(roomUrl(code, 'public'));
    if (!pub || !pub.meta) {
      throw new Error(`找不到房號 ${code}，請確認房號是否正確。`);
    }

    const seats = pub.seats || {};
    // 若自己本來就在這桌，直接重連
    if (seats[myPlayerId]) {
      publicState = pub;
      return { code, publicState: pub, rejoined: true };
    }

    if (pub.meta.status !== 'lobby') {
      throw new Error('這桌已經開局囉！請等這局結束或開新牌桌。');
    }

    const usedIndices = new Set(Object.values(seats).map(s => s.seatIndex));
    if (usedIndices.size >= MAX_SEATS) {
      throw new Error('這桌已經滿 4 人囉！');
    }

    let nextIdx = 0;
    while (usedIndices.has(nextIdx) && nextIdx < MAX_SEATS) nextIdx++;
    const profile = SEAT_PROFILES[nextIdx] || SEAT_PROFILES[0];
    const now = Date.now();

    const newSeat = {
      id: myPlayerId,
      seatIndex: nextIdx,
      name: profile.name,
      color: profile.color,
      bg: profile.bg,
      handCount: 0,
      pileCount: 0,
      totalRemaining: 0,
      needsDeadlock: false,
      wins: 0,
      status: 'online',
      joinedAt: now,
      lastSeen: now
    };

    await rtdbPut(roomUrl(code, `public/seats/${myPlayerId}`), newSeat);
    await rtdbPatch(roomUrl(code, 'public/meta'), {
      updatedAt: now,
      lastEvent: `${profile.name} 加入了牌桌！`
    });

    const { data: refreshed } = await rtdbGet(roomUrl(code, 'public'));
    publicState = refreshed;
    return { code, publicState: refreshed, rejoined: false };
  }

  // 房主更新房間設定（大廳階段）
  async function updateRoomSettings({ opMode, cardsPerPlayer, showHint }) {
    if (!activeRoomCode) return;
    await rtdbPatch(roomUrl(activeRoomCode, 'public/meta'), {
      opMode,
      cardsPerPlayer,
      showHint,
      updatedAt: Date.now()
    });
  }

  // 房主開始發牌（開新局）
  async function startRound(E) {
    if (!activeRoomCode || !publicState) throw new Error('尚未加入牌桌');
    const seatsObj = publicState.seats || {};
    const seatList = Object.values(seatsObj).sort((a, b) => a.seatIndex - b.seatIndex);
    if (seatList.length < 2) {
      throw new Error('至少需要 2 位玩家才能開始發牌喔！');
    }

    const meta = publicState.meta;
    const playerIds = seatList.map(s => s.id);
    const deal = E.createOnlineDeal(playerIds, {
      opMode: meta.opMode,
      cardsPerPlayer: meta.cardsPerPlayer
    });

    hostReserveDeck = deal.reserve.slice();

    // 1. 寫入每位玩家的專屬初始牌組（各自只讀自己的節點）
    await rtdbPut(roomUrl(activeRoomCode, 'decks'), deal.decks);

    // 2. 更新每位玩家的公開剩餘張數（只納入目前在線未棄權的玩家；或重啟時全員恢復上線狀態）
    const activeSeatList = seatList.filter(s => getSeatPresence(s) === 'online');
    const dealList = activeSeatList.length >= 2 ? activeSeatList : seatList;
    const nextSeats = {};
    dealList.forEach(s => {
      const d = deal.decks[s.id];
      if (!d) return;
      nextSeats[s.id] = Object.assign({}, s, {
        handCount: d.hand.length,
        pileCount: d.drawPile.length,
        totalRemaining: d.hand.length + d.drawPile.length,
        needsDeadlock: false,
        status: 'online',
        lastSeen: Date.now()
      });
    });

    const now = Date.now();
    const nextRound = (meta.roundNum || 0) + 1;

    const nextPublic = {
      meta: Object.assign({}, meta, {
        status: 'countdown',
        roundNum: nextRound,
        countdownStartAt: now,
        gameStartAt: now + 2200,
        winnerId: null,
        winnerName: null,
        updatedAt: now,
        lastEvent: `第 ${nextRound} 局開始發牌！準備搶牌！`
      }),
      center: {
        card: deal.centerCard,
        seq: 1,
        playedBy: null,
        playedByName: '系統發牌',
        playedNum: deal.centerCard.num
      },
      seats: nextSeats
    };

    await rtdbPut(roomUrl(activeRoomCode, 'public'), nextPublic);
    return nextPublic;
  }

  // 房主將狀態從 countdown 切到 playing
  async function markPlaying(roundNum) {
    if (!activeRoomCode) return;
    await rtdbPatch(roomUrl(activeRoomCode, 'public/meta'), {
      status: 'playing',
      updatedAt: Date.now()
    });
  }

  // 玩家領取自己的專屬發牌
  async function fetchMyDeck() {
    if (!activeRoomCode) return null;
    const { data } = await rtdbGet(roomUrl(activeRoomCode, `decks/${myPlayerId}`));
    if (!data) return null;
    return {
      hand: Array.isArray(data.hand) ? data.hand : [],
      drawPile: Array.isArray(data.drawPile) ? data.drawPile : []
    };
  }

  // 原子搶牌：使用 Firebase ETag If-Match 確保同毫秒搶牌只有最快者成功
  async function attemptAtomicPlay(E, card, mySeatName) {
    if (!activeRoomCode) return { ok: false, reason: 'disconnected' };

    const centerEndpoint = roomUrl(activeRoomCode, 'public/center');
    const { data: remoteCenter, etag } = await rtdbGet(centerEndpoint, true);
    if (!remoteCenter || !remoteCenter.card) {
      return { ok: false, reason: 'no_center' };
    }

    if (!E.canPlayCard(card, remoteCenter.card)) {
      return { ok: false, reason: 'raced', remoteCenter };
    }

    const nextCenter = {
      card,
      seq: (remoteCenter.seq || 0) + 1,
      playedBy: myPlayerId,
      playedByName: mySeatName,
      playedNum: card.num,
      playedAt: Date.now()
    };

    const putRes = await rtdbPut(centerEndpoint, nextCenter, etag);
    if (putRes.status === 412) {
      return { ok: false, reason: 'raced' };
    }
    if (!putRes.ok) {
      return { ok: false, reason: 'network' };
    }

    // 更新事件提示
    rtdbPatch(roomUrl(activeRoomCode, 'public/meta'), {
      updatedAt: Date.now(),
      lastEvent: `${mySeatName} 搶出 ${card.num}！`
    }).catch(() => {});

    return { ok: true, nextCenter };
  }

  // 同步自己的公開張數與是否無牌可出
  async function syncMySeat({ handCount, pileCount, needsDeadlock }) {
    if (!activeRoomCode) return;
    await rtdbPatch(roomUrl(activeRoomCode, `public/seats/${myPlayerId}`), {
      handCount,
      pileCount,
      totalRemaining: handCount + pileCount,
      needsDeadlock: Boolean(needsDeadlock),
      status: 'online',
      lastSeen: Date.now()
    }).catch(() => {});
  }

  // 宣告獲勝（支援一般出完獲勝或對手全數棄權／離線自動判勝）
  async function declareWinner(winnerSeat, { reason = 'cleared' } = {}) {
    if (!activeRoomCode || !winnerSeat) return;
    const now = Date.now();
    const nextWins = (winnerSeat.wins || 0) + 1;
    const isForfeitWin = reason === 'opponent_left';

    const seatPatch = {
      wins: nextWins,
      needsDeadlock: false,
      lastSeen: now
    };
    if (!isForfeitWin) {
      seatPatch.handCount = 0;
      seatPatch.pileCount = 0;
      seatPatch.totalRemaining = 0;
    }

    await rtdbPatch(roomUrl(activeRoomCode, `public/seats/${winnerSeat.id}`), seatPatch);
    await rtdbPatch(roomUrl(activeRoomCode, 'public/meta'), {
      status: 'finished',
      winnerId: winnerSeat.id,
      winnerName: winnerSeat.name,
      winReason: reason,
      finishedAt: now,
      updatedAt: now,
      lastEvent: isForfeitWin
        ? `🏆 對手皆已棄權或離線，${winnerSeat.name} 自動獲勝！`
        : `🏆 ${winnerSeat.name} 率先出完手牌獲勝！`
    });
  }

  // 房主解除全桌僵局（所有玩家皆無牌可出時）
  async function hostResolveDeadlock(E) {
    if (!activeRoomCode || !publicState) return;
    const meta = publicState.meta;
    if (!meta || meta.hostId !== myPlayerId || meta.status !== 'playing') return;

    const modeCfg = E.VERSUS_MODES[meta.opMode] || E.VERSUS_MODES.all;
    if (hostReserveDeck.length === 0) {
      hostReserveDeck = E.buildDeck(modeCfg.types, 18);
    }
    const newCard = hostReserveDeck.pop();
    const curSeq = (publicState.center && publicState.center.seq) || 1;

    await rtdbPut(roomUrl(activeRoomCode, 'public/center'), {
      card: newCard,
      seq: curSeq + 1,
      playedBy: 'system',
      playedByName: '系統翻新',
      playedNum: newCard.num,
      playedAt: Date.now()
    });

    // 重設所有人的 needsDeadlock
    const seats = publicState.seats || {};
    const resetUpdates = {};
    Object.keys(seats).forEach(pid => {
      resetUpdates[`${pid}/needsDeadlock`] = false;
    });
    await rtdbPatch(roomUrl(activeRoomCode, 'public/seats'), resetUpdates);
    await rtdbPatch(roomUrl(activeRoomCode, 'public/meta'), {
      updatedAt: Date.now(),
      lastEvent: '🔄 全桌無牌可出 → 系統自動翻新中央算式！'
    });
  }

  // 離開牌桌（若對局進行中則標記為「已棄權」保留紀錄，讓對手看到明確標示並可自動判勝）
  async function leaveRoom({ keepalive = false } = {}) {
    const code = activeRoomCode;
    const pub = publicState;
    disconnect();
    if (!code || !pub) return;

    const seats = pub.seats || {};
    const mySeat = seats[myPlayerId];
    const meta = pub.meta || {};
    const now = Date.now();

    const remainingOnline = Object.values(seats)
      .filter(s => s.id !== myPlayerId && getSeatPresence(s, now) === 'online')
      .sort((a, b) => a.seatIndex - b.seatIndex);

    // 遊戲進行中主動離桌 → 標記棄權（不直接蒸發），若只剩 1 位在線對手則直接判該對手勝
    if (mySeat && (meta.status === 'playing' || meta.status === 'countdown')) {
      const seatPatch = {
        status: 'forfeited',
        needsDeadlock: false,
        forfeitedAt: now
      };
      const metaPatch = {
        updatedAt: now,
        lastEvent: `🏳️ ${mySeat.name} 已棄權離桌！`
      };

      if (meta.hostId === myPlayerId && remainingOnline.length > 0) {
        metaPatch.hostId = remainingOnline[0].id;
      }

      if (remainingOnline.length === 1) {
        const soleWinner = remainingOnline[0];
        metaPatch.status = 'finished';
        metaPatch.winnerId = soleWinner.id;
        metaPatch.winnerName = soleWinner.name;
        metaPatch.winReason = 'opponent_left';
        metaPatch.finishedAt = now;
        metaPatch.lastEvent = `🏳️ ${mySeat.name} 已棄權，${soleWinner.name} 自動獲勝！`;

        fetch(roomUrl(code, `public/seats/${soleWinner.id}`), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ wins: (soleWinner.wins || 0) + 1 }),
          keepalive
        }).catch(() => {});
      }

      await fetch(roomUrl(code, `public/seats/${myPlayerId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(seatPatch),
        keepalive
      }).catch(() => {});

      await fetch(roomUrl(code, 'public/meta'), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(metaPatch),
        keepalive
      }).catch(() => {});
      return;
    }

    // 等候室或已結束狀態離開 → 移除座位；若已無人則清空房間
    const remainingIds = Object.keys(seats).filter(id => id !== myPlayerId);
    if (remainingIds.length === 0) {
      await rtdbDelete(roomUrl(code));
      return;
    }

    await fetch(roomUrl(code, `public/seats/${myPlayerId}`), {
      method: 'DELETE',
      keepalive
    }).catch(() => {});

    const nextHost = remainingIds
      .map(id => seats[id])
      .sort((a, b) => a.seatIndex - b.seatIndex)[0];
    const metaPatch = {
      updatedAt: now,
      lastEvent: mySeat ? `${mySeat.name} 離開了牌桌。` : '有玩家離開了牌桌。'
    };
    if (meta.hostId === myPlayerId && nextHost) {
      metaPatch.hostId = nextHost.id;
      metaPatch.lastEvent = `房主已離席，由 ${nextHost.name} 接任房主。`;
    }
    await fetch(roomUrl(code, 'public/meta'), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metaPatch),
      keepalive
    }).catch(() => {});
  }

  return {
    myPlayerId,
    SEAT_PROFILES,
    MAX_SEATS,
    getActiveRoomCode: () => activeRoomCode,
    getPublicState: () => publicState,
    getSeatPresence,
    createRoom,
    joinRoom,
    subscribeRoom,
    disconnect,
    updateRoomSettings,
    startRound,
    markPlaying,
    fetchMyDeck,
    attemptAtomicPlay,
    syncMySeat,
    declareWinner,
    hostResolveDeadlock,
    leaveRoom
  };
})();
