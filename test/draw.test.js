'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { WebSocket } = require('ws');

const { generateDerangement } = require('../src/draw');
const { RoomManager, DomainError } = require('../src/roomManager');

test('generateDerangement rejects fewer than 2 participants', () => {
  assert.throws(() => generateDerangement([]), /al menos 2/);
  assert.throws(() => generateDerangement([{ id: '1', name: 'Ana' }]), /al menos 2/);
});

test('generateDerangement produces valid derangement without self-assignments', () => {
  for (const size of [2, 3, 5, 12, 30]) {
    const participants = Array.from({ length: size }, (_, i) => ({
      id: `p-${i}`,
      name: `Jugador ${i}`,
    }));

    for (let trial = 0; trial < 50; trial++) {
      const assignments = generateDerangement(participants);
      const givers = Object.keys(assignments);
      const receivers = Object.values(assignments);

      assert.equal(givers.length, size);
      assert.equal(new Set(receivers).size, size);

      for (const p of participants) {
        assert.ok(assignments[p.id], 'missing assignment for participant');
        assert.notEqual(assignments[p.id], p.id, 'self-assignment is forbidden');
      }
    }
  }
});

test('RoomManager handles join, draw, anti-cheat recovery, privacy, and reset', () => {
  const manager = new RoomManager({ storagePath: null, defaultOwnerPin: '9999' });

  const owner = manager.loginOwner({
    roomCode: 'ANGEL',
    ownerPin: '9999',
    ownerName: 'Matías',
    participate: true,
  });
  assert.equal(owner.roomCode, 'ANGEL');
  assert.ok(owner.ownerToken);
  assert.ok(owner.participant);

  const p2 = manager.joinRoom({ roomCode: 'ANGEL', name: 'Lucía' });
  const p3 = manager.joinRoom({ roomCode: 'ANGEL', name: 'Carlos' });

  // Simulate active connection for Lucía: duplicate join while online must fail.
  manager.markConnected(p2.participant.id, 'conn-lucia');
  assert.throws(
    () => manager.joinRoom({ roomCode: 'ANGEL', name: 'lucía' }),
    (err) => err instanceof DomainError && err.code === 'NAME_IN_USE'
  );

  // Run draw as Owner
  manager.runDraw({ roomCode: 'ANGEL', ownerToken: owner.ownerToken });

  // New player cannot join after draw
  assert.throws(
    () => manager.joinRoom({ roomCode: 'ANGEL', name: 'Intruso' }),
    (err) => err instanceof DomainError && err.code === 'DRAW_ALREADY_DONE'
  );

  // Reloading with sessionToken recovers seamlessly
  const recoveredByToken = manager.joinRoom({
    roomCode: 'ANGEL',
    sessionToken: p3.participant.sessionToken,
  });
  assert.equal(recoveredByToken.recovered, true);
  assert.equal(recoveredByToken.participant.id, p3.participant.id);

  // Re-entering by name only without token requires recoveryCode
  assert.throws(
    () => manager.joinRoom({ roomCode: 'ANGEL', name: 'Carlos' }),
    (err) => err instanceof DomainError && err.code === 'RECOVERY_CODE_REQUIRED'
  );

  // Wrong recoveryCode fails
  assert.throws(
    () => manager.joinRoom({ roomCode: 'ANGEL', name: 'Carlos', recoveryCode: '0000' }),
    (err) => err instanceof DomainError && err.code === 'INVALID_RECOVERY_CODE'
  );

  // Correct recoveryCode recovers assignment
  const recoveredByCode = manager.joinRoom({
    roomCode: 'ANGEL',
    name: 'Carlos',
    recoveryCode: p3.participant.recoveryCode,
  });
  assert.equal(recoveredByCode.participant.id, p3.participant.id);

  // Privacy check: player state only sees their own assignment and no other recovery codes
  const luciaState = manager.getClientState({
    roomCode: 'ANGEL',
    participantId: p2.participant.id,
    isOwner: false,
  });
  assert.ok(luciaState.myAssignment);
  assert.notEqual(luciaState.myAssignment.id, p2.participant.id);
  for (const listed of luciaState.participants) {
    assert.equal(listed.recoveryCode, undefined);
  }
  assert.equal(luciaState.assignments, undefined);

  // Owner state sees recovery codes for support, but never others' assignments
  const ownerState = manager.getClientState({
    roomCode: 'ANGEL',
    participantId: owner.participant.id,
    isOwner: true,
  });
  assert.ok(ownerState.myAssignment);
  assert.equal(ownerState.assignments, undefined);
  assert.ok(ownerState.participants.every((p) => typeof p.recoveryCode === 'string'));

  // Non-owners cannot create rooms without the master Owner PIN
  assert.throws(
    () => manager.createRoom({ roomCode: 'HACK', ownerPin: '0000', ownerName: 'Intruso' }),
    (err) => err instanceof DomainError && err.code === 'UNAUTHORIZED_OWNER'
  );
  assert.throws(
    () => manager.createRoom({ roomCode: 'HACK', ownerName: 'Intruso' }),
    (err) => err instanceof DomainError && err.code === 'UNAUTHORIZED_OWNER'
  );

  // Reset keeping participants
  manager.resetRoom({ roomCode: 'ANGEL', ownerToken: owner.ownerToken, clearParticipants: false });
  const afterReset = manager.getClientState({
    roomCode: 'ANGEL',
    participantId: p2.participant.id,
    isOwner: false,
  });
  assert.equal(afterReset.status, 'waiting');
  assert.equal(afterReset.myAssignment, null);
  assert.equal(afterReset.participantCount, 3);
});

test('Real-time WebSocket broadcasts personalized assignments when Owner draws', async () => {
  process.env.ROOMS_STORAGE_PATH = '';
  const { server, roomManager } = require('../server');

  // Ensure clean test room using server's defaultOwnerPin
  const created = roomManager.createRoom({
    roomCode: 'TEST-WS',
    ownerPin: roomManager.defaultOwnerPin,
    ownerName: 'Ana',
    participate: true,
  });
  const bob = roomManager.joinRoom({ roomCode: 'TEST-WS', name: 'Bob' });
  const carol = roomManager.joinRoom({ roomCode: 'TEST-WS', name: 'Carol' });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  const connectAndSubscribe = (sessionToken, ownerToken) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      const states = [];
      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            payload: { roomCode: 'TEST-WS', sessionToken, ownerToken },
          })
        );
      });
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'room_state') {
          states.push(msg.payload);
          if (states.length === 1) resolve({ ws, states });
        }
      });
      ws.on('error', reject);
    });

  try {
    const c1 = await connectAndSubscribe(created.participant.sessionToken, created.ownerToken);
    const c2 = await connectAndSubscribe(bob.participant.sessionToken, null);
    const c3 = await connectAndSubscribe(carol.participant.sessionToken, null);

    const waitDrawn = (client) =>
      new Promise((resolve) => {
        const existing = client.states.find((s) => s.status === 'drawn');
        if (existing) return resolve(existing);
        client.ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === 'room_state' && msg.payload.status === 'drawn') {
            resolve(msg.payload);
          }
        });
      });

    // Trigger draw via HTTP endpoint
    await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/rooms/TEST-WS/draw',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
        (res) => {
          assert.equal(res.statusCode, 200);
          res.resume();
          res.on('end', resolve);
        }
      );
      req.on('error', reject);
      req.write(JSON.stringify({ ownerToken: created.ownerToken }));
      req.end();
    });

    const [s1, s2, s3] = await Promise.all([waitDrawn(c1), waitDrawn(c2), waitDrawn(c3)]);

    assert.ok(s1.myAssignment && s1.myAssignment.name !== 'Ana');
    assert.ok(s2.myAssignment && s2.myAssignment.name !== 'Bob');
    assert.ok(s3.myAssignment && s3.myAssignment.name !== 'Carol');

    const targets = new Set([s1.myAssignment.name, s2.myAssignment.name, s3.myAssignment.name]);
    assert.equal(targets.size, 3);

    c1.ws.close();
    c2.ws.close();
    c3.ws.close();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
