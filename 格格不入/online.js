/**
 * 格格不入 (Blokus) — 2～4 人即時連線對戰模組（Firebase RTDB REST + SSE）
 * 共用專案 Firebase 資料庫，使用獨立前綴 rooms/blokus_XXXX，不與其他遊戲撞房。
 * 特色：
 *  - 房主自訂人數（2 / 3 / 4 人）與 2 人模式（14×14 快速局 / 20×20 雙色局）
 *  - 4 碼房號＋離線 QR Code，免登入掃碼即入座
 *  - 5 秒心跳＋16 秒離線偵測：中途斷線／休眠自動改由 AI 代打並標註提醒；重連後無縫恢復手動
 *  - ETag 樂觀鎖＋moveSeq 驗證，確保多人落子與 AI 代打不衝突
 */

window.BlokusOnline = (() => {
  const DB_BASE = 'https://math-games-room-default-rtdb.asia-southeast1.firebasedatabase.app';
  const ROOM_PREFIX = 'blokus_';
  const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
  const HEARTBEAT_INTERVAL_MS = 5000;
  const OFFLINE_TIMEOUT_MS = 16000;
  const POLL_INTERVAL_MS = 3000;
  const PLAYER_ID_KEY = 'mathgames_blokus_online_pid_v1';

  function getOrCreatePlayerId() {
    try {
      let pid = sessionStorage.getItem(PLAYER_ID_KEY);
      if (!pid) {
        pid = 'bp_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
        sessionStorage.setItem(PLAYER_ID_KEY, pid);
      }
      return pid;
    } catch {
      return 'bp_' + Math.random().toString(36).slice(2, 10);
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

  function roomUrl(code, subPath = '') {
    const tail = subPath ? `/${subPath}` : '';
    return `${DB_BASE}/rooms/${ROOM_PREFIX}${encodeURIComponent(code)}${tail}.json`;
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

  function applySseUpdate(root, path, data, isPatch) {
    if (!path || path === '/') {
      if (isPatch && root && typeof root === 'object' && data && typeof data === 'object') {
        return { ...root, ...data };
      }
      return data;
    }
    const parts = path.split('/').filter(Boolean);
    const cloned = root && typeof root === 'object' ? JSON.parse(JSON.stringify(root)) : {};
    let cur = cloned;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k];
    }
    const lastKey = parts[parts.length - 1];
    if (isPatch && cur[lastKey] && typeof cur[lastKey] === 'object' && data && typeof data === 'object') {
      cur[lastKey] = { ...cur[lastKey], ...data };
    } else if (data === null) {
      delete cur[lastKey];
    } else {
      cur[lastKey] = data;
    }
    return cloned;
  }

  function stopSync() {
    if (sseSource) {
      sseSource.close();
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
  }

  function startSync(code, stateCb, connCb) {
    stopSync();
    activeRoomCode = code;
    onStateChange = stateCb;
    onConnectionChange = connCb;

    const url = roomUrl(code, 'public');
    if (typeof EventSource !== 'undefined') {
      sseSource = new EventSource(url);

      sseSource.addEventListener('put', ev => {
        try {
          const msg = JSON.parse(ev.data);
          publicState = applySseUpdate(publicState, msg.path, msg.data, false);
          if (onStateChange) onStateChange(publicState);
          if (onConnectionChange) onConnectionChange('connected');
        } catch { /* ignore */ }
      });

      sseSource.addEventListener('patch', ev => {
        try {
          const msg = JSON.parse(ev.data);
          publicState = applySseUpdate(publicState, msg.path, msg.data, true);
          if (onStateChange) onStateChange(publicState);
          if (onConnectionChange) onConnectionChange('connected');
        } catch { /* ignore */ }
      });

      sseSource.onerror = () => {
        if (onConnectionChange) onConnectionChange('reconnecting');
      };
    }

    // 立即送出一次心跳並定時回報上線狀態
    const sendHeartbeat = () => {
      if (!activeRoomCode) return;
      rtdbPatch(roomUrl(activeRoomCode, `public/seats/${myPlayerId}`), {
        lastSeen: Date.now(),
        status: 'online'
      }).catch(() => {});
    };
    sendHeartbeat();
    heartbeatTimer = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);

    // 備援輪詢（防部分校園 Wi-Fi 斷開長連線 SSE）
    pollTimer = setInterval(async () => {
      if (!activeRoomCode) return;
      try {
        const { data } = await rtdbGet(roomUrl(activeRoomCode, 'public'));
        if (data) {
          publicState = data;
          if (onStateChange) onStateChange(publicState);
          if (onConnectionChange) onConnectionChange('connected');
        }
      } catch { /* ignore */ }
    }, POLL_INTERVAL_MS);
  }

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

  function getSortedSeats(state) {
    if (!state || !state.seats) return [];
    return Object.values(state.seats)
      .filter(s => s && typeof s.seatIndex === 'number')
      .sort((a, b) => a.seatIndex - b.seatIndex);
  }

  function isSeatOffline(seat, now = Date.now()) {
    if (!seat) return true;
    if (seat.status === 'left') return true;
    return (now - (seat.lastSeen || 0)) > OFFLINE_TIMEOUT_MS;
  }

  /** 選出目前在線且座位序號最小的玩家作為離線 AI 代打執行者（避免重複執行） */
  function getDesignatedAIFailoverPlayerId(state, now = Date.now()) {
    const seats = getSortedSeats(state);
    for (const s of seats) {
      if (!isSeatOffline(s, now)) return s.id;
    }
    return null;
  }

  async function createRoom({
    targetPlayers = 4,
    modeId = '4p',
    playerName = '玩家 1',
    hintLimit = 3,
    hintDelaySec = 60
  } = {}) {
    const code = await generateFreeRoomCode();
    const now = Date.now();
    const safeName = (playerName || '').trim() || '玩家 1';

    const initialPublic = {
      meta: {
        roomCode: code,
        status: 'lobby',
        hostId: myPlayerId,
        targetPlayers,
        modeId,
        hintLimit,
        hintDelaySec,
        roundNum: 0,
        createdAt: now,
        updatedAt: now,
        lastEvent: `${safeName} 建立了對戰房間，等待同學加入…`
      },
      seats: {
        [myPlayerId]: {
          id: myPlayerId,
          seatIndex: 0,
          name: safeName,
          status: 'online',
          joinedAt: now,
          lastSeen: now
        }
      },
      game: null
    };

    await rtdbDelete(roomUrl(code));
    const res = await rtdbPut(roomUrl(code, 'public'), initialPublic);
    if (!res.ok) throw new Error('無法建立房間，請確認網路連線。');
    publicState = initialPublic;
    return { code, publicState };
  }

  async function joinRoom(rawCode, playerName = '') {
    const code = String(rawCode || '').trim().replace(/\D/g, '');
    if (code.length !== 4) throw new Error('請輸入 4 碼數字房號。');

    for (let attempt = 0; attempt < 4; attempt++) {
      const { data, etag } = await rtdbGet(roomUrl(code, 'public'), true);
      if (!data || !data.meta) throw new Error(`找不到房號 ${code}，請確認房號是否正確。`);
      if (Date.now() - (data.meta.updatedAt || 0) > ROOM_TTL_MS) {
        throw new Error(`房號 ${code} 已過期，請房主重新建立房間。`);
      }

      const seatsObj = data.seats || {};
      const now = Date.now();

      // 若自己已在房間內（例如誤重整或休眠回來），直接無縫重連
      if (seatsObj[myPlayerId]) {
        seatsObj[myPlayerId].status = 'online';
        seatsObj[myPlayerId].lastSeen = now;
        if (playerName && playerName.trim() && data.meta.status === 'lobby') {
          seatsObj[myPlayerId].name = playerName.trim();
        }
        data.meta.updatedAt = now;
        const putRes = await rtdbPut(roomUrl(code, 'public'), data, etag);
        if (putRes.status === 412) continue;
        if (!putRes.ok) throw new Error('重新連線失敗，請再試一次。');
        publicState = data;
        return { code, publicState, reconnected: true };
      }

      if (data.meta.status !== 'lobby') {
        throw new Error('這間房間已經開戰了，無法中途加入。');
      }

      const targetPlayers = data.meta.targetPlayers || 4;
      const usedIndexes = new Set(Object.values(seatsObj).map(s => s.seatIndex));
      let freeIdx = -1;
      for (let i = 0; i < targetPlayers; i++) {
        if (!usedIndexes.has(i)) {
          freeIdx = i;
          break;
        }
      }
      if (freeIdx === -1) {
        throw new Error(`房號 ${code} 已額滿（${targetPlayers}/${targetPlayers} 人）。`);
      }

      const finalName = (playerName || '').trim() || `玩家 ${freeIdx + 1}`;
      seatsObj[myPlayerId] = {
        id: myPlayerId,
        seatIndex: freeIdx,
        name: finalName,
        status: 'online',
        joinedAt: now,
        lastSeen: now
      };
      data.seats = seatsObj;
      data.meta.updatedAt = now;
      data.meta.lastEvent = `${finalName} 加入了房間！`;

      const putRes = await rtdbPut(roomUrl(code, 'public'), data, etag);
      if (putRes.status === 412) continue;
      if (!putRes.ok) throw new Error('加入房間失敗，請稍後再試。');
      publicState = data;
      return { code, publicState, reconnected: false };
    }
    throw new Error('同時加入人數過多，請再按一次加入。');
  }

  async function updateLobbyConfig({ targetPlayers, modeId, hintLimit, hintDelaySec }) {
    if (!activeRoomCode) return;
    const now = Date.now();
    await rtdbPatch(roomUrl(activeRoomCode, 'public/meta'), {
      targetPlayers,
      modeId,
      hintLimit,
      hintDelaySec,
      updatedAt: now
    });
  }

  async function updateMyName(name) {
    if (!activeRoomCode) return;
    const trimmed = (name || '').trim();
    if (!trimmed) return;
    await rtdbPatch(roomUrl(activeRoomCode, `public/seats/${myPlayerId}`), {
      name: trimmed,
      lastSeen: Date.now()
    });
  }

  async function startGame(initialEngineJson) {
    if (!activeRoomCode) throw new Error('尚未加入房間');
    const { data, etag } = await rtdbGet(roomUrl(activeRoomCode, 'public'), true);
    if (!data || !data.meta) throw new Error('房間不存在');
    if (data.meta.hostId !== myPlayerId) throw new Error('僅房主可以開始遊戲');

    const now = Date.now();
    data.meta.status = 'playing';
    data.meta.roundNum = (data.meta.roundNum || 0) + 1;
    data.meta.updatedAt = now;
    data.meta.lastEvent = '遊戲開始！';
    data.game = {
      moveSeq: 0,
      engineJson: initialEngineJson,
      lastActionByAI: false,
      lastActionSeat: -1,
      updatedAt: now
    };

    const res = await rtdbPut(roomUrl(activeRoomCode, 'public'), data, etag);
    if (!res.ok) throw new Error('啟動遊戲失敗，請再試一次。');
    publicState = data;
    return data;
  }

  /**
   * 原子寫入最新棋局狀態（附帶 moveSeq 與 ETag 檢查，防止多人同時寫入衝突）
   */
  async function commitGameState({ engineJson, expectedMoveSeq, lastEvent = '', isFinished = false, byAI = false, actionSeat = -1 }) {
    if (!activeRoomCode) return { ok: false, conflict: false };

    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, etag } = await rtdbGet(roomUrl(activeRoomCode, 'public'), true);
      if (!data || !data.game) return { ok: false, conflict: false };
      if ((data.game.moveSeq || 0) !== expectedMoveSeq) {
        return { ok: false, conflict: true, latestState: data };
      }

      const now = Date.now();
      data.game = {
        moveSeq: expectedMoveSeq + 1,
        engineJson,
        lastActionByAI: !!byAI,
        lastActionSeat: actionSeat,
        updatedAt: now
      };
      data.meta.status = isFinished ? 'finished' : 'playing';
      data.meta.updatedAt = now;
      if (lastEvent) data.meta.lastEvent = lastEvent;

      // 順便更新自己的心跳
      if (data.seats && data.seats[myPlayerId]) {
        data.seats[myPlayerId].lastSeen = now;
        data.seats[myPlayerId].status = 'online';
      }

      const putRes = await rtdbPut(roomUrl(activeRoomCode, 'public'), data, etag);
      if (putRes.status === 412) continue;
      if (!putRes.ok) return { ok: false, conflict: false };

      publicState = data;
      return { ok: true, state: data };
    }
    return { ok: false, conflict: true };
  }

  async function returnToLobby() {
    if (!activeRoomCode) return;
    const { data, etag } = await rtdbGet(roomUrl(activeRoomCode, 'public'), true);
    if (!data || !data.meta || data.meta.hostId !== myPlayerId) return;
    const now = Date.now();
    data.meta.status = 'lobby';
    data.meta.updatedAt = now;
    data.meta.lastEvent = '房主已回到等候室，準備開新局！';
    data.game = null;
    await rtdbPut(roomUrl(activeRoomCode, 'public'), data, etag);
  }

  async function leaveRoom() {
    const code = activeRoomCode;
    const curState = publicState;
    stopSync();
    activeRoomCode = null;
    publicState = null;

    if (!code) return;
    try {
      if (curState && curState.meta && curState.meta.status === 'lobby') {
        if (curState.meta.hostId === myPlayerId) {
          await rtdbDelete(roomUrl(code));
        } else {
          await rtdbDelete(roomUrl(code, `public/seats/${myPlayerId}`));
        }
      } else {
        // 對局中離開：標記 left，讓其他玩家立刻由 AI 代打接手
        await rtdbPatch(roomUrl(code, `public/seats/${myPlayerId}`), {
          status: 'left',
          lastSeen: 0
        });
      }
    } catch { /* ignore */ }
  }

  return {
    OFFLINE_TIMEOUT_MS,
    getMyPlayerId: () => myPlayerId,
    getActiveRoomCode: () => activeRoomCode,
    getPublicState: () => publicState,
    getSortedSeats,
    isSeatOffline,
    getDesignatedAIFailoverPlayerId,
    startSync,
    stopSync,
    createRoom,
    joinRoom,
    updateLobbyConfig,
    updateMyName,
    startGame,
    commitGameState,
    returnToLobby,
    leaveRoom
  };
})();
