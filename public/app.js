(() => {
  'use strict';

  const STORAGE_KEY = 'sorteoAngel.state.v1';

  // --- DOM References ---
  const authView = document.getElementById('auth-view');
  const roomView = document.getElementById('room-view');
  const authAlert = document.getElementById('auth-alert');
  const roomAlert = document.getElementById('room-alert');

  const tabButtons = document.querySelectorAll('.tab-btn');
  const joinForm = document.getElementById('join-form');
  const joinNameInput = document.getElementById('join-name');
  const joinRoomInput = document.getElementById('join-room');
  const joinRecoveryGroup = document.getElementById('join-recovery-group');
  const joinRecoveryInput = document.getElementById('join-recovery');
  const toggleRecoveryBtn = document.getElementById('toggle-recovery-btn');

  const ownerForm = document.getElementById('owner-form');
  const ownerActionRadios = document.querySelectorAll('input[name="owner-action"]');
  const ownerRoomInput = document.getElementById('owner-room');
  const ownerRoomHint = document.getElementById('owner-room-hint');
  const ownerPinInput = document.getElementById('owner-pin');
  const ownerPinHint = document.getElementById('owner-pin-hint');
  const ownerParticipateCheckbox = document.getElementById('owner-participate');
  const ownerNameGroup = document.getElementById('owner-name-group');
  const ownerNameInput = document.getElementById('owner-name');
  const ownerSubmitBtn = document.getElementById('owner-submit-btn');

  const displayRoomCode = document.getElementById('display-room-code');
  const wsStatusBadge = document.getElementById('ws-status-badge');
  const wsStatusText = document.getElementById('ws-status-text');
  const copyLinkBtn = document.getElementById('copy-link-btn');
  const leaveRoomBtn = document.getElementById('leave-room-btn');

  const meBanner = document.getElementById('me-banner');
  const meName = document.getElementById('me-name');
  const meRecoveryCode = document.getElementById('me-recovery-code');

  const waitingState = document.getElementById('waiting-state');
  const waitingSubtitle = document.getElementById('waiting-subtitle');
  const drawnState = document.getElementById('drawn-state');
  const assignmentContainer = document.getElementById('assignment-container');
  const spectatorDrawnMsg = document.getElementById('spectator-drawn-msg');
  const revealBox = document.getElementById('reveal-box');
  const assignmentName = document.getElementById('assignment-name');
  const toggleRevealBtn = document.getElementById('toggle-reveal-btn');

  const ownerPanel = document.getElementById('owner-panel');
  const ownerHint = document.getElementById('owner-hint');
  const drawBtn = document.getElementById('draw-btn');
  const resetDrawBtn = document.getElementById('reset-draw-btn');
  const resetAllBtn = document.getElementById('reset-all-btn');

  const participantCount = document.getElementById('participant-count');
  const roomPhasePill = document.getElementById('room-phase-pill');
  const participantsList = document.getElementById('participants-list');
  const toastEl = document.getElementById('toast');

  // --- Client State ---
  let ws = null;
  let reconnectTimer = null;
  let reconnectDelay = 1000;
  let currentRoomState = null;
  let isAssignmentRevealed = false;
  let toastTimer = null;

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        activeRoom: parsed.activeRoom || null,
        rooms: parsed.rooms && typeof parsed.rooms === 'object' ? parsed.rooms : {},
      };
    } catch {
      return { activeRoom: null, rooms: {} };
    }
  }

  function saveStore(store) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Ignore storage quota errors in private browsing modes.
    }
  }

  function saveRoomCredentials(roomCode, { sessionToken, ownerToken, participantName }) {
    const store = loadStore();
    const prev = store.rooms[roomCode] || {};
    store.activeRoom = roomCode;
    store.rooms[roomCode] = {
      sessionToken: sessionToken !== undefined ? sessionToken : prev.sessionToken || null,
      ownerToken: ownerToken !== undefined ? ownerToken : prev.ownerToken || null,
      participantName:
        participantName !== undefined ? participantName : prev.participantName || null,
    };
    saveStore(store);
  }

  function clearActiveRoom(forgetCredentials = false) {
    const store = loadStore();
    if (forgetCredentials && store.activeRoom) {
      delete store.rooms[store.activeRoom];
    }
    store.activeRoom = null;
    saveStore(store);
  }

  function showAlert(el, message, type = 'error') {
    if (!message) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = message;
    el.className = `alert alert-${type}`;
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 2600);
  }

  async function apiPost(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.message || 'Ocurrió un error al comunicarse con el servidor.');
      err.code = data.code || 'API_ERROR';
      throw err;
    }
    return data;
  }

  function switchTab(target) {
    showAlert(authAlert, null);
    tabButtons.forEach((btn) => {
      const active = btn.dataset.tab === target;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    joinForm.classList.toggle('hidden', target !== 'player');
    ownerForm.classList.toggle('hidden', target !== 'owner');
  }

  function updateOwnerFormMode() {
    const mode = document.querySelector('input[name="owner-action"]:checked').value;
    const isCreate = mode === 'create';
    ownerRoomHint.textContent = isCreate
      ? '(opcional: se genera uno si lo dejas vacío)'
      : '(ANGEL por defecto)';
    ownerRoomInput.placeholder = isCreate ? 'Ej. NAVIDAD (opcional)' : 'ANGEL';
    ownerPinHint.textContent = isCreate
      ? '(PIN de Owner requerido para crear salas)'
      : '(clave de organizador)';
    ownerSubmitBtn.textContent = isCreate ? 'Crear sala como Owner' : 'Entrar como Owner';
  }

  function enterRoomView(roomCode) {
    authView.classList.add('hidden');
    roomView.classList.remove('hidden');
    displayRoomCode.textContent = roomCode;
    showAlert(roomAlert, null);
    connectWebSocket();
  }

  function leaveRoomView(forgetCredentials = false, notice = null) {
    clearActiveRoom(forgetCredentials);
    currentRoomState = null;
    isAssignmentRevealed = false;
    closeWebSocket();
    roomView.classList.add('hidden');
    authView.classList.remove('hidden');
    if (notice) {
      showAlert(authAlert, notice, 'info');
    }
  }

  function setWsStatus(online, text) {
    wsStatusBadge.classList.toggle('is-online', online);
    wsStatusText.textContent = text;
  }

  function closeWebSocket() {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
      ws = null;
    }
  }

  function connectWebSocket() {
    const store = loadStore();
    const roomCode = store.activeRoom;
    const creds = roomCode ? store.rooms[roomCode] : null;
    if (!roomCode || (!creds?.sessionToken && !creds?.ownerToken)) {
      return;
    }

    closeWebSocket();
    setWsStatus(false, 'Conectando...');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${window.location.host}`);
    ws = socket;

    socket.onopen = () => {
      reconnectDelay = 1000;
      setWsStatus(true, 'En vivo');
      socket.send(
        JSON.stringify({
          type: 'subscribe',
          payload: {
            roomCode,
            sessionToken: creds.sessionToken,
            ownerToken: creds.ownerToken,
          },
        })
      );
    };

    socket.onmessage = (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === 'room_state') {
        handleRoomState(msg.payload);
      } else if (msg.type === 'error') {
        const code = msg.payload?.code;
        if (code === 'SESSION_NOT_FOUND' || code === 'ROOM_NOT_FOUND') {
          leaveRoomView(true, msg.payload.message);
        } else {
          showAlert(roomAlert, msg.payload?.message || 'Error en la sala.');
        }
      }
    };

    socket.onclose = () => {
      setWsStatus(false, 'Reconectando...');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectDelay = Math.min(reconnectDelay * 1.5, 8000);
        connectWebSocket();
      }, reconnectDelay);
    };
  }

  function handleRoomState(state) {
    // If participant was removed or room cleared while non-owner, return to join screen.
    if (!state.me && !state.isOwner) {
      leaveRoomView(
        true,
        'La sala fue reiniciada o fuiste removido por el organizador. Puedes volver a entrar.'
      );
      return;
    }

    // Reset reveal state when transitioning back to waiting or changing assignment.
    if (
      !currentRoomState ||
      currentRoomState.status !== state.status ||
      currentRoomState.myAssignment?.id !== state.myAssignment?.id
    ) {
      isAssignmentRevealed = false;
    }

    currentRoomState = state;
    renderRoomState(state);
  }

  function renderRoomState(state) {
    displayRoomCode.textContent = state.code;
    participantCount.textContent = String(state.participantCount);
    roomPhasePill.textContent = state.status === 'drawn' ? 'Sorteado' : 'En espera';

    if (state.me) {
      meBanner.classList.remove('hidden');
      meName.textContent = state.me.name;
      meRecoveryCode.textContent = state.me.recoveryCode;
    } else {
      meBanner.classList.add('hidden');
    }

    // Status Card
    const isDrawn = state.status === 'drawn';
    waitingState.classList.toggle('hidden', isDrawn);
    drawnState.classList.toggle('hidden', !isDrawn);

    if (!isDrawn) {
      waitingSubtitle.textContent = state.isOwner
        ? 'Cuando todos tus amigos estén en la lista, pulsa "Sortear ahora".'
        : 'Esperando a que el organizador inicie el sorteo. Tu pantalla se actualizará sola.';
    } else if (state.myAssignment) {
      assignmentContainer.classList.remove('hidden');
      spectatorDrawnMsg.classList.add('hidden');
      renderRevealBox(state.myAssignment.name);
    } else {
      assignmentContainer.classList.add('hidden');
      spectatorDrawnMsg.classList.remove('hidden');
    }

    // Owner Panel
    ownerPanel.classList.toggle('hidden', !state.isOwner);
    if (state.isOwner) {
      drawBtn.classList.toggle('hidden', isDrawn);
      resetDrawBtn.classList.toggle('hidden', !isDrawn);
      drawBtn.disabled = state.participantCount < 2;

      if (isDrawn) {
        ownerHint.textContent = 'El sorteo está completo. Si alguien faltó, puedes reiniciar el sorteo manteniendo la lista.';
      } else if (state.participantCount < 2) {
        ownerHint.textContent = 'Se necesitan al menos 2 participantes para poder sortear (idealmente 3 o más).';
      } else if (state.participantCount === 2) {
        ownerHint.textContent = 'Ya hay 2 participantes: puedes sortear, aunque con 3 o más el secreto es más divertido.';
      } else {
        ownerHint.textContent = `Todo listo con ${state.participantCount} participantes. Nadie podrá sacarse a sí mismo.`;
      }
    }

    renderParticipants(state);
  }

  function renderRevealBox(targetName) {
    revealBox.classList.toggle('is-hidden', !isAssignmentRevealed);
    assignmentName.textContent = isAssignmentRevealed ? targetName : '••••••••';
    toggleRevealBtn.textContent = isAssignmentRevealed
      ? 'Ocultar resultado'
      : 'Mostrar resultado';
  }

  function renderParticipants(state) {
    participantsList.innerHTML = '';

    if (state.participants.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'muted';
      empty.textContent = 'Aún no hay participantes en esta sala.';
      participantsList.appendChild(empty);
      return;
    }

    state.participants.forEach((p) => {
      const li = document.createElement('li');
      li.className = 'participant-item';

      const main = document.createElement('div');
      main.className = 'participant-main';

      const avatar = document.createElement('span');
      avatar.className = 'avatar';
      avatar.textContent = p.name.charAt(0).toUpperCase();

      const nameEl = document.createElement('span');
      nameEl.className = 'participant-name';
      nameEl.textContent = p.name;

      main.append(avatar, nameEl);

      if (state.me && state.me.id === p.id) {
        const youTag = document.createElement('span');
        youTag.className = 'participant-tag';
        youTag.textContent = 'Tú';
        main.appendChild(youTag);
      }

      const right = document.createElement('div');
      right.className = 'participant-right';

      if (state.isOwner && p.recoveryCode) {
        const recChip = document.createElement('span');
        recChip.className = 'recovery-chip';
        recChip.title = 'Código de recuperación del participante';
        recChip.textContent = p.recoveryCode;
        right.appendChild(recChip);
      }

      const dot = document.createElement('span');
      dot.className = `conn-dot ${p.connected ? 'online' : ''}`;
      dot.title = p.connected ? 'Conectado' : 'Desconectado';

      const connLabel = document.createElement('span');
      connLabel.className = 'conn-label';
      connLabel.textContent = p.connected ? 'En línea' : 'Fuera';

      right.append(dot, connLabel);

      if (state.isOwner && state.status === 'waiting') {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'remove-btn';
        removeBtn.title = `Quitar a ${p.name}`;
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', () => handleRemoveParticipant(p.id, p.name));
        right.appendChild(removeBtn);
      }

      li.append(main, right);
      participantsList.appendChild(li);
    });
  }

  // --- Event Handlers ---

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  ownerActionRadios.forEach((radio) => {
    radio.addEventListener('change', updateOwnerFormMode);
  });

  ownerParticipateCheckbox.addEventListener('change', () => {
    ownerNameGroup.classList.toggle('hidden', !ownerParticipateCheckbox.checked);
  });

  toggleRecoveryBtn.addEventListener('click', () => {
    joinRecoveryGroup.classList.toggle('hidden');
    if (!joinRecoveryGroup.classList.contains('hidden')) {
      joinRecoveryInput.focus();
    }
  });

  joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(authAlert, null);

    const name = joinNameInput.value.trim();
    const roomCode = joinRoomInput.value.trim();
    const recoveryCode = joinRecoveryInput.value.trim();
    const store = loadStore();
    const normalizedRoom = (roomCode || 'ANGEL').toUpperCase();
    const savedCreds = store.rooms[normalizedRoom] || {};
    const sameSavedName =
      savedCreds.participantName &&
      savedCreds.participantName.trim().toLowerCase() === name.toLowerCase();

    try {
      const data = await apiPost('/api/rooms/join', {
        roomCode,
        name,
        sessionToken: sameSavedName ? savedCreds.sessionToken : null,
        recoveryCode,
      });

      saveRoomCredentials(data.roomCode, {
        sessionToken: data.sessionToken,
        participantName: data.participant?.name || name,
      });
      enterRoomView(data.roomCode);
      if (data.recovered) {
        showToast('Sesión recuperada correctamente.');
      }
    } catch (err) {
      if (err.code === 'RECOVERY_CODE_REQUIRED' || err.code === 'INVALID_RECOVERY_CODE') {
        joinRecoveryGroup.classList.remove('hidden');
        joinRecoveryInput.focus();
      }
      showAlert(authAlert, err.message);
    }
  });

  ownerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(authAlert, null);

    const mode = document.querySelector('input[name="owner-action"]:checked').value;
    const roomCode = ownerRoomInput.value.trim();
    const ownerPin = ownerPinInput.value.trim();
    const participate = ownerParticipateCheckbox.checked;
    const ownerName = ownerNameInput.value.trim();

    if (participate && !ownerName) {
      showAlert(authAlert, 'Escribe tu nombre para participar en el sorteo (o desmarca la casilla).');
      return;
    }

    try {
      const endpoint = mode === 'create' ? '/api/rooms/create' : '/api/rooms/owner-login';
      const store = loadStore();
      const normalizedRoom = (roomCode || 'ANGEL').toUpperCase();
      const savedCreds = store.rooms[normalizedRoom] || {};

      const data = await apiPost(endpoint, {
        roomCode,
        ownerPin,
        ownerName,
        participate,
        sessionToken: savedCreds.sessionToken,
      });

      saveRoomCredentials(data.roomCode, {
        ownerToken: data.ownerToken,
        sessionToken: data.sessionToken,
        participantName: data.participant?.name || null,
      });
      enterRoomView(data.roomCode);
      showToast(mode === 'create' ? `Sala ${data.roomCode} creada.` : 'Sesión de Owner iniciada.');
    } catch (err) {
      showAlert(authAlert, err.message);
    }
  });

  toggleRevealBtn.addEventListener('click', () => {
    if (!currentRoomState?.myAssignment) return;
    isAssignmentRevealed = !isAssignmentRevealed;
    renderRevealBox(currentRoomState.myAssignment.name);
  });

  copyLinkBtn.addEventListener('click', async () => {
    const code = currentRoomState?.code || displayRoomCode.textContent;
    const url = `${window.location.origin}/?room=${encodeURIComponent(code)}`;
    try {
      await navigator.clipboard.writeText(url);
      showToast(`Enlace copiado (${code})`);
    } catch {
      prompt('Copia este enlace para tus amigos:', url);
    }
  });

  leaveRoomBtn.addEventListener('click', () => {
    leaveRoomView(false);
  });

  drawBtn.addEventListener('click', async () => {
    const store = loadStore();
    const roomCode = currentRoomState?.code;
    const ownerToken = store.rooms[roomCode]?.ownerToken;
    if (!roomCode || !ownerToken) return;

    drawBtn.disabled = true;
    showAlert(roomAlert, null);

    try {
      await apiPost(`/api/rooms/${encodeURIComponent(roomCode)}/draw`, { ownerToken });
      showToast('¡Sorteo realizado!');
    } catch (err) {
      showAlert(roomAlert, err.message);
      drawBtn.disabled = false;
    }
  });

  resetDrawBtn.addEventListener('click', async () => {
    if (!window.confirm('¿Reiniciar el sorteo? Todos volverán a la sala de espera para sortear de nuevo.')) {
      return;
    }
    await resetRoom(false);
  });

  resetAllBtn.addEventListener('click', async () => {
    if (!window.confirm('¿Vaciar y reiniciar toda la sala? Se eliminarán los participantes y asignaciones actuales.')) {
      return;
    }
    await resetRoom(true);
  });

  async function resetRoom(clearParticipants) {
    const store = loadStore();
    const roomCode = currentRoomState?.code;
    const ownerToken = store.rooms[roomCode]?.ownerToken;
    if (!roomCode || !ownerToken) return;

    showAlert(roomAlert, null);
    try {
      await apiPost(`/api/rooms/${encodeURIComponent(roomCode)}/reset`, {
        ownerToken,
        clearParticipants,
      });
      if (clearParticipants) {
        saveRoomCredentials(roomCode, { sessionToken: null, ownerToken });
      }
      showToast(clearParticipants ? 'Sala vaciada y reiniciada.' : 'Sorteo reiniciado.');
    } catch (err) {
      showAlert(roomAlert, err.message);
    }
  }

  async function handleRemoveParticipant(participantId, name) {
    if (!window.confirm(`¿Quitar a "${name}" de la sala de espera?`)) {
      return;
    }
    const store = loadStore();
    const roomCode = currentRoomState?.code;
    const ownerToken = store.rooms[roomCode]?.ownerToken;
    if (!roomCode || !ownerToken) return;

    try {
      await apiPost(
        `/api/rooms/${encodeURIComponent(roomCode)}/participants/${encodeURIComponent(participantId)}/remove`,
        { ownerToken }
      );
      showToast(`${name} fue removido.`);
    } catch (err) {
      showAlert(roomAlert, err.message);
    }
  }

  // --- Bootstrap on Load ---
  function init() {
    updateOwnerFormMode();

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      const normalized = roomParam.trim().toUpperCase();
      joinRoomInput.value = normalized;
      ownerRoomInput.value = normalized;
    }

    const store = loadStore();
    const targetRoom = roomParam ? roomParam.trim().toUpperCase() : store.activeRoom;
    const creds = targetRoom ? store.rooms[targetRoom] : null;

    if (targetRoom && (creds?.sessionToken || creds?.ownerToken)) {
      saveRoomCredentials(targetRoom, {});
      enterRoomView(targetRoom);
    }
  }

  init();
})();
