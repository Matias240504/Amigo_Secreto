'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const {
  RoomManager,
  DomainError,
  DEFAULT_ROOM_CODE,
  DEFAULT_OWNER_PIN,
  normalizeRoomCode,
} = require('./src/roomManager');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const roomManager = new RoomManager();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function sendWs(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

/**
 * Broadcasts personalized, privacy-safe room state to all sockets in a room.
 */
function broadcastRoom(roomCode) {
  const normalized = normalizeRoomCode(roomCode);
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    if (!client.meta || client.meta.roomCode !== normalized) continue;

    try {
      const state = roomManager.getClientState({
        roomCode: normalized,
        participantId: client.meta.participantId,
        isOwner: client.meta.isOwner,
      });
      sendWs(client, { type: 'room_state', payload: state });
    } catch (err) {
      sendWs(client, {
        type: 'error',
        payload: { code: err.code || 'STATE_ERROR', message: err.message },
      });
    }
  }
}

function attachSocketToRoom(ws, { roomCode, sessionToken, ownerToken }) {
  const normalized = normalizeRoomCode(roomCode);
  const room = roomManager._getRoomOrThrow(normalized);

  // Detach previous participant connection if socket re-subscribes.
  if (ws.meta && ws.meta.participantId) {
    roomManager.markDisconnected(ws.meta.participantId, ws.connectionId);
  }

  let participant = null;
  if (sessionToken) {
    participant = room.participants.find((p) => p.sessionToken === sessionToken) || null;
  }

  const isOwner = Boolean(ownerToken && ownerToken === room.ownerToken);

  if (!participant && !isOwner) {
    ws.meta = { roomCode: null, participantId: null, isOwner: false };
    throw new DomainError(
      'SESSION_NOT_FOUND',
      'Tu sesión no existe o la sala fue reiniciada. Vuelve a ingresar tu nombre.',
      401
    );
  }

  ws.meta = {
    roomCode: room.code,
    participantId: participant ? participant.id : null,
    isOwner,
  };

  if (participant) {
    roomManager.markConnected(participant.id, ws.connectionId);
  }

  broadcastRoom(room.code);
}

// --- HTTP API Endpoints ---

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    defaultRoom: DEFAULT_ROOM_CODE,
    rooms: roomManager.rooms.size,
  });
});

app.get('/api/config', (_req, res) => {
  res.json({
    defaultRoom: DEFAULT_ROOM_CODE,
  });
});

app.post('/api/rooms/create', (req, res, next) => {
  try {
    const { roomCode, ownerPin, ownerName, participate } = req.body || {};
    const result = roomManager.createRoom({
      roomCode,
      ownerPin,
      ownerName,
      participate: Boolean(participate),
    });

    res.status(201).json({
      roomCode: result.roomCode,
      ownerToken: result.ownerToken,
      sessionToken: result.participant ? result.participant.sessionToken : null,
      participant: result.participant
        ? {
            id: result.participant.id,
            name: result.participant.name,
            recoveryCode: result.participant.recoveryCode,
          }
        : null,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/rooms/owner-login', (req, res, next) => {
  try {
    const { roomCode, ownerPin, ownerToken, ownerName, participate, sessionToken } = req.body || {};
    const result = roomManager.loginOwner({
      roomCode,
      ownerPin,
      ownerToken,
      ownerName,
      participate: Boolean(participate),
      sessionToken,
    });

    broadcastRoom(result.roomCode);

    res.json({
      roomCode: result.roomCode,
      ownerToken: result.ownerToken,
      sessionToken: result.participant ? result.participant.sessionToken : sessionToken || null,
      participant: result.participant
        ? {
            id: result.participant.id,
            name: result.participant.name,
            recoveryCode: result.participant.recoveryCode,
          }
        : null,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/rooms/join', (req, res, next) => {
  try {
    const { roomCode, name, sessionToken, recoveryCode } = req.body || {};
    const result = roomManager.joinRoom({
      roomCode,
      name,
      sessionToken,
      recoveryCode,
    });

    broadcastRoom(result.roomCode);

    res.json({
      roomCode: result.roomCode,
      recovered: result.recovered,
      sessionToken: result.participant.sessionToken,
      participant: {
        id: result.participant.id,
        name: result.participant.name,
        recoveryCode: result.participant.recoveryCode,
      },
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/rooms/:code/draw', (req, res, next) => {
  try {
    const { ownerToken } = req.body || {};
    const room = roomManager.runDraw({
      roomCode: req.params.code,
      ownerToken,
    });
    broadcastRoom(room.code);
    res.json({ ok: true, status: room.status, drawnAt: room.drawnAt });
  } catch (err) {
    next(err);
  }
});

app.post('/api/rooms/:code/reset', (req, res, next) => {
  try {
    const { ownerToken, clearParticipants } = req.body || {};
    const room = roomManager.resetRoom({
      roomCode: req.params.code,
      ownerToken,
      clearParticipants: Boolean(clearParticipants),
    });
    broadcastRoom(room.code);
    res.json({ ok: true, status: room.status });
  } catch (err) {
    next(err);
  }
});

app.post('/api/rooms/:code/participants/:participantId/remove', (req, res, next) => {
  try {
    const { ownerToken } = req.body || {};
    const room = roomManager.removeParticipant({
      roomCode: req.params.code,
      ownerToken,
      participantId: req.params.participantId,
    });
    broadcastRoom(room.code);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// SPA fallback to index.html for clean URLs
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, _req, res, _next) => {
  if (err instanceof DomainError) {
    return res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
    });
  }
  console.error('Error inesperado:', err);
  return res.status(500).json({
    code: 'INTERNAL_ERROR',
    message: 'Ocurrió un error interno en el servidor.',
  });
});

// --- WebSocket Real-time Layer ---

wss.on('connection', (ws) => {
  ws.connectionId = crypto.randomUUID();
  ws.isAlive = true;
  ws.meta = { roomCode: null, participantId: null, isOwner: false };

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      sendWs(ws, {
        type: 'error',
        payload: { code: 'INVALID_JSON', message: 'Mensaje WebSocket inválido.' },
      });
      return;
    }

    try {
      if (msg.type === 'subscribe') {
        attachSocketToRoom(ws, msg.payload || {});
      } else if (msg.type === 'ping') {
        sendWs(ws, { type: 'pong' });
      }
    } catch (err) {
      sendWs(ws, {
        type: 'error',
        payload: { code: err.code || 'WS_ERROR', message: err.message },
      });
    }
  });

  ws.on('close', () => {
    if (ws.meta && ws.meta.participantId) {
      roomManager.markDisconnected(ws.meta.participantId, ws.connectionId);
      if (ws.meta.roomCode) {
        broadcastRoom(ws.meta.roomCode);
      }
    }
  });
});

// Heartbeat interval to detect stale mobile/idle sockets
const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);
heartbeatInterval.unref();

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Servidor Juego del Ángel escuchando en http://${HOST}:${PORT}`);
    console.log(
      `Sala principal por defecto: "${DEFAULT_ROOM_CODE}" | PIN de Owner por defecto: "${DEFAULT_OWNER_PIN}"`
    );
  });
}

module.exports = {
  app,
  server,
  wss,
  roomManager,
};
