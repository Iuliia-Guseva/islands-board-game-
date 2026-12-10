import assert from 'node:assert/strict'
import test from 'node:test'
import { replacePlayerId } from './roomState.js'

test('rebinds a resumed player across game and trade state', () => {
  const room = {
    players: [
      { achievementProgress: { tradePartners: ['old-player', 'other-player'] } },
      { achievementProgress: { tradePartners: ['old-player'] } },
    ],
    settlements: [{ playerId: 'old-player' }],
    cities: [{ playerId: 'old-player' }],
    roads: [{ playerId: 'old-player' }],
    longestRoadHolderId: 'old-player',
    largestArmyHolderId: null,
    winnerId: null,
    freeRoadsPlayerId: 'old-player',
    specialBuildNextPlayerId: 'old-player',
    tradeOffer: { proposerId: 'old-player', targetId: 'other-player' },
    pendingDiscards: [{ playerId: 'old-player', count: 2 }],
    specialBuildQueue: ['old-player', 'other-player'],
    setupOrder: ['old-player', 'other-player'],
  }

  replacePlayerId(room, 'old-player', 'new-player')

  assert.equal(room.settlements[0].playerId, 'new-player')
  assert.equal(room.cities[0].playerId, 'new-player')
  assert.equal(room.roads[0].playerId, 'new-player')
  assert.equal(room.longestRoadHolderId, 'new-player')
  assert.equal(room.freeRoadsPlayerId, 'new-player')
  assert.equal(room.specialBuildNextPlayerId, 'new-player')
  assert.deepEqual(room.tradeOffer, { proposerId: 'new-player', targetId: 'other-player' })
  assert.deepEqual(room.pendingDiscards, [{ playerId: 'new-player', count: 2 }])
  assert.deepEqual(room.specialBuildQueue, ['new-player', 'other-player'])
  assert.deepEqual(room.setupOrder, ['new-player', 'other-player'])
  assert.deepEqual(room.players.map((player) => player.achievementProgress.tradePartners), [
    ['new-player', 'other-player'],
    ['new-player'],
  ])
})
