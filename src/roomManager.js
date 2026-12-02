'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { generateDerangement } = require('./draw');

const DEFAULT_ROOM_CODE = 'ANGEL';
const DEFAULT_OWNER_PIN = (process.env.OWNER_PIN || '1234').trim();
const RECOVERY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

class DomainError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

function normalizeRoomCode(rawCode) {
  const cleaned = String(rawCode || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '');
  return cleaned || DEFAULT_ROOM_CODE;
}

function normalizeName(rawName) {
  const display = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ');
  return {
    display,
    normalized: display.toLowerCase(),
  };
}

function generateRecoveryCode() {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
  }
  return code;
}

function generateRoomCode() {
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
  }
  return `ANG-${suffix}`;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Manages rooms, participants, session recovery, draw state, and optional JSON persistence.
 */
class RoomManager {
  constructor(options = {}) {
    const envStorage = process.env.ROOMS_STORAGE_PATH;
    this.storagePath =
      options.storagePath !== undefined
        ? options.storagePath
        : envStorage !== undefined
          ? envStorage || null
          : path.join(__dirname, '..', 'data', 'rooms.json');
    this.defaultOwnerPin = String(options.defaultOwnerPin || DEFAULT_OWNER_PIN).trim();
    this.rooms = new Map();
    this.activeConnections = new Map(); // participantId -> Set<connectionId>

    this._loadFromDisk();
    this._ensureDefaultRoom();
  }

  _ensureDefaultRoom() {
    if (!this.rooms.has(DEFAULT_ROOM_CODE)) {
      this.rooms.set(DEFAULT_ROOM_CODE, {
        code: DEFAULT_ROOM_CODE,
        ownerPin: this.defaultOwnerPin,
        ownerToken: crypto.randomUUID(),
        status: 'waiting',
        createdAt: new Date().toISOString(),
        drawnAt: null,
        participants: [],
        assignments: null,
      });
      this._saveToDisk();
    } else if (process.env.OWNER_PIN) {
      // Keep default room PIN synced if explicitly configured via environment variable.
      const room = this.rooms.get(DEFAULT_ROOM_CODE);
      if (room.ownerPin !== this.defaultOwnerPin) {
        room.ownerPin = this.defaultOwnerPin;
        this._saveToDisk();
      }
    }
  }

  _loadFromDisk() {
    if (!this.storagePath) return;
    try {
      if (!fs.existsSync(this.storagePath)) return;
      const raw = fs.readFileSync(this.storagePath, 'utf8');
      if (!raw.trim()) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.rooms)) return;

      for (const room of parsed.rooms) {
        if (room && room.code) {
          this.rooms.set(room.code, room);
        }
      }
    } catch (err) {
      console.warn('No se pudo cargar el estado previo desde disco:', err.message);
    }
  }

  _saveToDisk() {
    if (!this.storagePath) return;
    try {
      const dir = path.dirname(this.storagePath);
      fs.mkdirSync(dir, { recursive: true });
      const payload = JSON.stringify({ rooms: Array.from(this.rooms.values()) }, null, 2);
      const tmpPath = `${this.storagePath}.tmp`;
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, this.storagePath);
    } catch (err) {
      console.warn('No se pudo guardar el estado en disco:', err.message);
    }
  }

  _getRoomOrThrow(rawCode) {
    const code = normalizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) {
      throw new DomainError(
        'ROOM_NOT_FOUND',
        `No existe ninguna sala con el código "${code}". Verifica el código o crea la sala como Owner.`,
        404
      );
    }
    return room;
  }

  _assertOwner(room, ownerToken) {
    if (!ownerToken || !safeEqual(ownerToken, room.ownerToken)) {
      throw new DomainError(
        'UNAUTHORIZED_OWNER',
        'No tienes permisos de Owner en esta sala. Inicia sesión con el PIN de Owner.',
        403
      );
    }
  }

  _isParticipantConnected(participantId) {
    const conns = this.activeConnections.get(participantId);
    return Boolean(conns && conns.size > 0);
  }

  markConnected(participantId, connectionId) {
    if (!participantId || !connectionId) return;
    let set = this.activeConnections.get(participantId);
    if (!set) {
      set = new Set();
      this.activeConnections.set(participantId, set);
    }
    set.add(connectionId);
  }

  markDisconnected(participantId, connectionId) {
    if (!participantId || !connectionId) return;
    const set = this.activeConnections.get(participantId);
    if (!set) return;
    set.delete(connectionId);
    if (set.size === 0) {
      this.activeConnections.delete(participantId);
    }
  }

  /**
   * Creates a new custom room (only authorized Owners knowing defaultOwnerPin may create rooms).
   */
  createRoom({ roomCode, ownerPin, roomPin, ownerName, participate = true }) {
    const authPin = String(ownerPin || '').trim();
    if (!authPin || !safeEqual(authPin, this.defaultOwnerPin)) {
      throw new DomainError(
        'UNAUTHORIZED_OWNER',
        'Solo un Owner autorizado puede crear nuevas salas. PIN de Owner incorrecto.',
        403
      );
    }

    const rawTrimmed = String(roomCode || '').trim();
    const code = rawTrimmed ? normalizeRoomCode(rawTrimmed) : generateRoomCode();

    if (code.length < 2 || code.length > 20) {
      throw new DomainError(
        'INVALID_ROOM_CODE',
        'El código de sala debe tener entre 2 y 20 caracteres alfanuméricos.'
      );
    }
    if (this.rooms.has(code)) {
      throw new DomainError(
        'ROOM_EXISTS',
        `La sala "${code}" ya existe. Puedes entrar como Owner usando su PIN.`,
        409
      );
    }

    const finalRoomPin = String(roomPin || authPin).trim();
    if (finalRoomPin.length < 3 || finalRoomPin.length > 32) {
      throw new DomainError(
        'INVALID_PIN',
        'El PIN de Owner debe tener entre 3 y 32 caracteres.'
      );
    }

    const room = {
      code,
      ownerPin: finalRoomPin,
      ownerToken: crypto.randomUUID(),
      status: 'waiting',
      createdAt: new Date().toISOString(),
      drawnAt: null,
      participants: [],
      assignments: null,
    };

    this.rooms.set(code, room);

    let participant = null;
    if (participate && String(ownerName || '').trim()) {
      const joined = this.joinRoom({ roomCode: code, name: ownerName });
      participant = joined.participant;
    } else {
      this._saveToDisk();
    }

    return {
      roomCode: room.code,
      ownerToken: room.ownerToken,
      participant,
    };
  }

  /**
   * Authenticates an Owner into an existing room via PIN or saved ownerToken.
   */
  loginOwner({ roomCode, ownerPin, ownerToken, ownerName, participate = false, sessionToken }) {
    const room = this._getRoomOrThrow(roomCode);

    const validByToken = ownerToken && safeEqual(ownerToken, room.ownerToken);
    const validByPin = ownerPin && safeEqual(String(ownerPin).trim(), room.ownerPin);

    if (!validByToken && !validByPin) {
      throw new DomainError('INVALID_OWNER_PIN', 'PIN de Owner incorrecto.', 403);
    }

    let participant = null;
    if (sessionToken) {
      participant = room.participants.find((p) => safeEqual(p.sessionToken, sessionToken)) || null;
    }

    if (!participant && participate && String(ownerName || '').trim()) {
      if (room.status === 'waiting') {
        const joined = this.joinRoom({
          roomCode: room.code,
          name: ownerName,
          sessionToken,
        });
        participant = joined.participant;
      } else {
        const { normalized } = normalizeName(ownerName);
        participant = room.participants.find((p) => p.normalizedName === normalized) || null;
      }
    }

    return {
      roomCode: room.code,
      ownerToken: room.ownerToken,
      participant,
    };
  }

  /**
   * Joins a room as a participant, or recovers an existing session safely.
   */
  joinRoom({ roomCode, name, sessionToken, recoveryCode }) {
    const room = this._getRoomOrThrow(roomCode);

    // 1. Automatic recovery via stored sessionToken (works before & after draw).
    if (sessionToken) {
      const byToken = room.participants.find((p) => safeEqual(p.sessionToken, sessionToken));
      if (byToken) {
        return {
          roomCode: room.code,
          participant: byToken,
          recovered: true,
        };
      }
    }

    const { display, normalized } = normalizeName(name);
    if (!display || display.length < 2 || display.length > 30) {
      throw new DomainError(
        'INVALID_NAME',
        'Escribe un nombre válido (entre 2 y 30 caracteres).'
      );
    }

    const existing = room.participants.find((p) => p.normalizedName === normalized);

    // 2. Name already exists in the room: handle anti-cheat recovery rules.
    if (existing) {
      const providedCode = String(recoveryCode || '').trim().toUpperCase();

      if (room.status === 'drawn') {
        if (!providedCode) {
          throw new DomainError(
            'RECOVERY_CODE_REQUIRED',
            'El sorteo ya ocurrió. Ingresa tu código de recuperación de 4 caracteres (o pídelo al Owner) para recuperar tu resultado.',
            403
          );
        }
        if (!safeEqual(providedCode, existing.recoveryCode)) {
          throw new DomainError(
            'INVALID_RECOVERY_CODE',
            'El código de recuperación no coincide con ese participante.',
            403
          );
        }
        return {
          roomCode: room.code,
          participant: existing,
          recovered: true,
        };
      }

      // Waiting room: allow reclaiming if offline or recoveryCode matches.
      if (this._isParticipantConnected(existing.id) && !safeEqual(providedCode, existing.recoveryCode)) {
        throw new DomainError(
          'NAME_IN_USE',
          `El nombre "${existing.name}" ya está conectado en la sala. Usa otro nombre o ingresa tu código de recuperación.`,
          409
        );
      }

      return {
        roomCode: room.code,
        participant: existing,
        recovered: true,
      };
    }

    // 3. New participant trying to join after draw is locked.
    if (room.status === 'drawn') {
      throw new DomainError(
        'DRAW_ALREADY_DONE',
        'El sorteo ya fue realizado. No se pueden agregar participantes nuevos hasta que el Owner reinicie la sala.',
        403
      );
    }

    const participant = {
      id: crypto.randomUUID(),
      name: display,
      normalizedName: normalized,
      sessionToken: crypto.randomUUID(),
      recoveryCode: generateRecoveryCode(),
      joinedAt: new Date().toISOString(),
    };

    room.participants.push(participant);
    this._saveToDisk();

    return {
      roomCode: room.code,
      participant,
      recovered: false,
    };
  }

  /**
   * Executes the Secret Santa draw for the given room (Owner only).
   */
  runDraw({ roomCode, ownerToken }) {
    const room = this._getRoomOrThrow(roomCode);
    this._assertOwner(room, ownerToken);

    if (room.status === 'drawn') {
      throw new DomainError(
        'ALREADY_DRAWN',
        'El sorteo ya fue realizado. Reinicia la sala si deseas sortear de nuevo.',
        409
      );
    }

    if (room.participants.length < 2) {
      throw new DomainError(
        'NOT_ENOUGH_PARTICIPANTS',
        'Se necesitan al menos 2 participantes para iniciar el sorteo.'
      );
    }

    room.assignments = generateDerangement(room.participants);
    room.status = 'drawn';
    room.drawnAt = new Date().toISOString();
    this._saveToDisk();

    return room;
  }

  /**
   * Resets a room back to waiting state, optionally clearing all participants.
   */
  resetRoom({ roomCode, ownerToken, clearParticipants = false }) {
    const room = this._getRoomOrThrow(roomCode);
    this._assertOwner(room, ownerToken);

    room.status = 'waiting';
    room.assignments = null;
    room.drawnAt = null;
    if (clearParticipants) {
      room.participants = [];
    }
    this._saveToDisk();

    return room;
  }

  /**
   * Removes a participant from the waiting room before the draw (Owner only).
   */
  removeParticipant({ roomCode, ownerToken, participantId }) {
    const room = this._getRoomOrThrow(roomCode);
    this._assertOwner(room, ownerToken);

    if (room.status === 'drawn') {
      throw new DomainError(
        'DRAW_ALREADY_DONE',
        'No se pueden eliminar participantes después del sorteo. Reinicia primero.',
        409
      );
    }

    const index = room.participants.findIndex((p) => p.id === participantId);
    if (index === -1) {
      throw new DomainError('PARTICIPANT_NOT_FOUND', 'Participante no encontrado.', 404);
    }

    room.participants.splice(index, 1);
    this._saveToDisk();
    return room;
  }

  /**
   * Builds a privacy-preserving view of the room for a specific client socket.
   * Never exposes other players' assignments.
   */
  getClientState({ roomCode, participantId = null, isOwner = false }) {
    const room = this._getRoomOrThrow(roomCode);
    const me = participantId
      ? room.participants.find((p) => p.id === participantId) || null
      : null;

    let myAssignment = null;
    if (room.status === 'drawn' && me && room.assignments) {
      const receiverId = room.assignments[me.id];
      const receiver = room.participants.find((p) => p.id === receiverId);
      if (receiver) {
        myAssignment = {
          id: receiver.id,
          name: receiver.name,
        };
      }
    }

    return {
      code: room.code,
      status: room.status,
      drawnAt: room.drawnAt,
      participantCount: room.participants.length,
      participants: room.participants.map((p) => ({
        id: p.id,
        name: p.name,
        connected: this._isParticipantConnected(p.id),
        ...(isOwner ? { recoveryCode: p.recoveryCode } : {}),
      })),
      me: me
        ? {
            id: me.id,
            name: me.name,
            recoveryCode: me.recoveryCode,
          }
        : null,
      myAssignment,
      isOwner: Boolean(isOwner),
    };
  }
}

module.exports = {
  RoomManager,
  DomainError,
  DEFAULT_ROOM_CODE,
  DEFAULT_OWNER_PIN,
  normalizeRoomCode,
};
