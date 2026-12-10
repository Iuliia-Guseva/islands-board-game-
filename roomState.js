export function replacePlayerId(room, previousId, nextId) {
  if (previousId === nextId) return

  for (const player of [...room.settlements, ...room.cities, ...room.roads]) {
    if (player.playerId === previousId) player.playerId = nextId
  }

  for (const field of [
    'longestRoadHolderId',
    'largestArmyHolderId',
    'winnerId',
    'freeRoadsPlayerId',
    'specialBuildNextPlayerId',
  ]) {
    if (room[field] === previousId) room[field] = nextId
  }

  if (room.tradeOffer) {
    if (room.tradeOffer.proposerId === previousId) room.tradeOffer.proposerId = nextId
    if (room.tradeOffer.targetId === previousId) room.tradeOffer.targetId = nextId
  }

  room.pendingDiscards = room.pendingDiscards.map((discard) => (
    discard.playerId === previousId ? { ...discard, playerId: nextId } : discard
  ))
  room.specialBuildQueue = room.specialBuildQueue.map((playerId) => (
    playerId === previousId ? nextId : playerId
  ))
  room.setupOrder = room.setupOrder.map((playerId) => (
    playerId === previousId ? nextId : playerId
  ))

  for (const player of room.players) {
    player.achievementProgress.tradePartners = player.achievementProgress.tradePartners.map((playerId) => (
      playerId === previousId ? nextId : playerId
    ))
  }
}
