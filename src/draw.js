'use strict';

const crypto = require('node:crypto');

/**
 * Generates a single-cycle derangement (1-to-1 Secret Santa assignment)
 * using Sattolo's algorithm with cryptographically secure randomness.
 * Guarantees no participant draws themselves and every participant is
 * assigned to and receives from exactly one other participant.
 *
 * @param {Array<{ id: string, name: string }>} participants
 * @returns {Record<string, string>} Mapping of giverId -> receiverId
 */
function generateDerangement(participants) {
  if (!Array.isArray(participants) || participants.length < 2) {
    throw new Error('Se necesitan al menos 2 participantes para realizar el sorteo.');
  }

  const ids = participants.map((p) => p.id);
  const uniqueIds = new Set(ids);
  if (uniqueIds.size !== ids.length) {
    throw new Error('Existen participantes duplicados en la lista.');
  }

  const n = ids.length;
  const perm = Array.from({ length: n }, (_, index) => index);

  // Sattolo's algorithm: produces a uniformly random cyclic permutation of length n.
  for (let i = n - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i);
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }

  const assignments = Object.create(null);
  const assignedReceivers = new Set();

  for (let i = 0; i < n; i++) {
    const giverId = ids[i];
    const receiverId = ids[perm[i]];

    if (giverId === receiverId) {
      throw new Error('Error interno: se detectó una auto-asignación.');
    }
    if (assignedReceivers.has(receiverId)) {
      throw new Error('Error interno: se detectó un receptor duplicado.');
    }

    assignedReceivers.add(receiverId);
    assignments[giverId] = receiverId;
  }

  return assignments;
}

module.exports = {
  generateDerangement,
};
