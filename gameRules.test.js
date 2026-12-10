import assert from 'node:assert/strict'
import test from 'node:test'
import { createBoard, createBoardGraph } from './board.js'
import {
  beginInitialSetup,
  beginRobberSequence,
  acceptTradeOffer,
  buyDevelopmentCard,
  createDevelopmentDeck,
  createTradeOffer,
  checkForWinnerAtTurnStart,
  discardResources,
  distributeResources,
  emptyResources,
  getBankTradeRate,
  getLongestRoadLength,
  getPlayerScore,
  getPublicPlayerScore,
  getLegalMoves,
  placeCity,
  placeRoad,
  placeSettlement,
  moveRobber,
  playDevelopmentCard,
  tradeWithBank,
  updateAchievementHolders,
} from './gameRules.js'

function createTestRoom() {
  const board = createBoard()
  return {
    board,
    graph: createBoardGraph(board),
    players: [
      { id: 'one', resources: emptyResources(), developmentCards: [] },
      { id: 'two', resources: emptyResources(), developmentCards: [] },
    ],
    settlements: [],
    cities: [],
    roads: [],
    robberHexId: `${board.find((tile) => tile.terrain === 'desert').q},${board.find((tile) => tile.terrain === 'desert').r}`,
    robberStep: null,
    pendingDiscards: [],
    currentPlayer: 0,
    phase: 'lobby',
    dice: null,
    setupOrder: [],
    setupCursor: 0,
    setupStep: null,
    setupSettlementVertexId: null,
    developmentDeck: [],
    nextDevelopmentCardId: 1,
    turnNumber: 1,
    developmentCardPlayedThisTurn: false,
    freeRoadsPlayerId: null,
    freeRoadsRemaining: 0,
  }
}

function findEdgePath(graph, length) {
  function extend(vertexId, visitedVertices, path) {
    if (path.length === length) return path
    for (const edge of graph.edges) {
      if (!edge.vertexIds.includes(vertexId)) continue
      const nextVertexId = edge.vertexIds.find((candidate) => candidate !== vertexId)
      if (visitedVertices.has(nextVertexId)) continue
      const result = extend(nextVertexId, new Set([...visitedVertices, nextVertexId]), [...path, edge])
      if (result) return result
    }
    return null
  }

  for (const vertex of graph.vertices) {
    const path = extend(vertex.id, new Set([vertex.id]), [])
    if (path) return path
  }
  return null
}

test('completes snake setup and awards resources for the second settlement', () => {
  const room = createTestRoom()
  const secondSettlements = new Map()
  beginInitialSetup(room)

  while (room.phase === 'setup') {
    const player = room.players[room.currentPlayer]
    const moves = getLegalMoves(room)
    if (room.setupStep === 'settlement') {
      const vertexId = moves.settlements[0]
      if (room.setupCursor >= room.players.length) secondSettlements.set(player.id, vertexId)
      const result = placeSettlement(room, player, vertexId)
      assert.equal(result.ok, true)
    } else {
      const result = placeRoad(room, player, moves.roads[0])
      assert.equal(result.ok, true)
    }
  }

  assert.equal(room.phase, 'playing')
  assert.equal(room.currentPlayer, 0)
  assert.equal(room.settlements.length, 4)
  assert.equal(room.roads.length, 4)
  for (const player of room.players) {
    assert.equal(room.settlements.filter((settlement) => settlement.playerId === player.id).length, 2)
    const totalResources = Object.values(player.resources).reduce((sum, count) => sum + count, 0)
    const vertex = room.graph.vertices.find((candidate) => candidate.id === secondSettlements.get(player.id))
    const tiles = new Map(room.board.map((tile) => [`${tile.q},${tile.r}`, tile]))
    const expectedResources = vertex.hexIds.filter((tileId) => tiles.get(tileId).terrain !== 'desert').length
    assert.equal(totalResources, expectedResources)
  }
})

test('settlements collect resources from matching dice rolls', () => {
  const room = createTestRoom()
  const tile = room.board.find((candidate) => candidate.number !== null)
  const resourceByTerrain = { forest: 'wood', hill: 'brick', pasture: 'wool', field: 'grain', mountain: 'ore' }
  const player = room.players[0]
  room.phase = 'playing'
  room.settlements.push({ vertexId: tile.vertexIds[0], playerId: player.id })

  distributeResources(room, tile.number)

  assert.ok(player.resources[resourceByTerrain[tile.terrain]] > 0)
})

test('building a settlement charges its resource cost', () => {
  const room = createTestRoom()
  beginInitialSetup(room)
  while (room.phase === 'setup') {
    const player = room.players[room.currentPlayer]
    const moves = getLegalMoves(room)
    if (room.setupStep === 'settlement') placeSettlement(room, player, moves.settlements[0])
    else placeRoad(room, player, moves.roads[0])
  }

  const player = room.players[0]
  player.resources = { wood: 20, brick: 20, wool: 2, grain: 2, ore: 0 }
  room.dice = [2, 3]
  let moves = getLegalMoves(room)
  let roadCount = 0
  while (moves.settlements.length === 0 && roadCount < 20) {
    assert.ok(moves.roads.length > 0)
    assert.equal(placeRoad(room, player, moves.roads[0]).ok, true)
    moves = getLegalMoves(room)
    roadCount += 1
  }
  assert.ok(moves.settlements.length > 0)
  player.resources = { wood: 2, brick: 2, wool: 2, grain: 2, ore: 0 }
  const settlement = moves.settlements[0]
  assert.ok(settlement)
  assert.equal(placeSettlement(room, player, settlement).ok, true)
  assert.deepEqual(player.resources, { wood: 1, brick: 1, wool: 1, grain: 1, ore: 0 })
})

test('upgrading a settlement to a city charges ore and grain and adds a point', () => {
  const room = createTestRoom()
  beginInitialSetup(room)
  while (room.phase === 'setup') {
    const player = room.players[room.currentPlayer]
    const moves = getLegalMoves(room)
    if (room.setupStep === 'settlement') placeSettlement(room, player, moves.settlements[0])
    else placeRoad(room, player, moves.roads[0])
  }

  const player = room.players[0]
  player.resources = { wood: 0, brick: 0, wool: 0, grain: 2, ore: 3 }
  room.dice = [2, 4]
  const scoreBefore = getPlayerScore(room, player.id)
  const cityVertex = getLegalMoves(room).cities[0]

  assert.ok(cityVertex)
  assert.equal(placeCity(room, player, cityVertex).ok, true)
  assert.equal(room.settlements.some((settlement) => settlement.vertexId === cityVertex), false)
  assert.equal(room.cities.some((city) => city.vertexId === cityVertex && city.playerId === player.id), true)
  assert.deepEqual(player.resources, { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 })
  assert.equal(getPlayerScore(room, player.id), scoreBefore + 1)
})

test('cities produce two resources from a matching tile', () => {
  const room = createTestRoom()
  const tile = room.board.find((candidate) => candidate.number !== null)
  const resourceByTerrain = { forest: 'wood', hill: 'brick', pasture: 'wool', field: 'grain', mountain: 'ore' }
  const player = room.players[0]
  room.phase = 'playing'
  room.cities.push({ vertexId: tile.vertexIds[0], playerId: player.id })

  distributeResources(room, tile.number)

  assert.ok(player.resources[resourceByTerrain[tile.terrain]] >= 2)
})

test('enforces the settlement, city, and road piece limits', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [3, 4]
  player.resources = { wood: 20, brick: 20, wool: 20, grain: 20, ore: 20 }
  room.settlements = Array.from({ length: 5 }, (_, index) => ({ vertexId: `s${index}`, playerId: player.id }))
  room.cities = Array.from({ length: 4 }, (_, index) => ({ vertexId: `c${index}`, playerId: player.id }))
  room.roads = Array.from({ length: 15 }, (_, index) => ({ edgeId: `r${index}`, playerId: player.id }))

  const moves = getLegalMoves(room)
  assert.deepEqual(moves.settlements, [])
  assert.deepEqual(moves.cities, [])
  assert.deepEqual(moves.roads, [])
})

test('awards longest road at five edges and removes it when an opponent interrupts the route', () => {
  const room = createTestRoom()
  const path = findEdgePath(room.graph, 5)
  assert.ok(path)
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [2, 4]
  player.resources = { wood: 1, brick: 1, wool: 0, grain: 0, ore: 0 }
  room.settlements.push({ vertexId: path[0].vertexIds[0], playerId: player.id })
  room.roads = path.slice(0, 4).map((edge) => ({ edgeId: edge.id, playerId: player.id }))

  assert.ok(getLegalMoves(room, player).roads.includes(path[4].id))
  assert.equal(placeRoad(room, player, path[4].id).ok, true)
  assert.equal(getLongestRoadLength(room, player.id), 5)
  assert.equal(room.longestRoadHolderId, 'one')
  assert.equal(getPublicPlayerScore(room, 'one'), 3)

  const blockedVertexId = path[1].vertexIds.find((vertexId) => path[2].vertexIds.includes(vertexId))
  room.settlements.push({ vertexId: blockedVertexId, playerId: 'two' })
  updateAchievementHolders(room)

  assert.equal(getLongestRoadLength(room, 'one'), 3)
  assert.equal(room.longestRoadHolderId, null)
  assert.equal(getPublicPlayerScore(room, 'one'), 1)
})

test('awards largest army at three knights and keeps the title on a tie', () => {
  const room = createTestRoom()
  room.players[0].knightsPlayed = 3
  room.players[1].knightsPlayed = 3
  updateAchievementHolders(room)
  assert.equal(room.largestArmyHolderId, null)

  room.players[0].knightsPlayed = 4
  updateAchievementHolders(room)
  assert.equal(room.largestArmyHolderId, 'one')
  assert.equal(getPublicPlayerScore(room, 'one'), 2)

  room.players[1].knightsPlayed = 4
  updateAchievementHolders(room)
  assert.equal(room.largestArmyHolderId, 'one')
  room.players[1].knightsPlayed = 5
  updateAchievementHolders(room)
  assert.equal(room.largestArmyHolderId, 'two')
})

test('requires every player with more than seven resources to discard half', () => {
  const room = createTestRoom()
  room.phase = 'playing'
  room.players[0].resources = { wood: 5, brick: 4, wool: 0, grain: 0, ore: 0 }
  room.players[1].resources = { wood: 4, brick: 4, wool: 0, grain: 0, ore: 0 }

  beginRobberSequence(room)
  assert.deepEqual(room.pendingDiscards, [{ playerId: 'one', count: 4 }, { playerId: 'two', count: 4 }])
  assert.equal(discardResources(room, 'one', { wood: 5, brick: 0 }).ok, false)
  assert.equal(discardResources(room, 'one', { wood: 4 }).ok, true)
  assert.equal(room.robberStep, 'discard')
  assert.equal(discardResources(room, 'two', { brick: 4 }).ok, true)
  assert.equal(room.robberStep, 'move')
  assert.deepEqual(room.players.map((player) => Object.values(player.resources).reduce((sum, count) => sum + count, 0)), [5, 4])
})

test('moving the robber blocks a hex and steals one resource from its neighbor', () => {
  const room = createTestRoom()
  const target = room.board.find((tile) => tile.terrain !== 'desert')
  const thief = room.players[0]
  const victim = room.players[1]
  room.phase = 'playing'
  room.robberStep = 'move'
  victim.resources = { wood: 0, brick: 0, wool: 3, grain: 0, ore: 0 }
  room.settlements.push({ vertexId: target.vertexIds[0], playerId: victim.id })

  const result = moveRobber(room, thief, `${target.q},${target.r}`)

  assert.equal(result.ok, true)
  assert.equal(result.victimId, victim.id)
  assert.equal(result.resource, 'wool')
  assert.equal(thief.resources.wool, 1)
  assert.equal(victim.resources.wool, 2)
  assert.equal(room.robberStep, null)

  const blockedTile = room.board.find((tile) => tile.number !== null && `${tile.q},${tile.r}` !== room.robberHexId)
  const resourceByTerrain = { forest: 'wood', hill: 'brick', pasture: 'wool', field: 'grain', mountain: 'ore' }
  room.robberHexId = `${blockedTile.q},${blockedTile.r}`
  room.players.forEach((player) => { player.resources = emptyResources() })
  room.settlements = [{ vertexId: blockedTile.vertexIds[0], playerId: thief.id }]
  distributeResources(room, blockedTile.number)
  assert.equal(thief.resources[resourceByTerrain[blockedTile.terrain]], 0)
})

test('bank trades require four matching resources and exchange them at 4:1', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [2, 3]
  player.resources.wood = 4

  assert.equal(tradeWithBank(room, player, 'wood', 'ore').ok, true)
  assert.equal(player.resources.wood, 0)
  assert.equal(player.resources.ore, 1)
  assert.equal(tradeWithBank(room, player, 'wood', 'ore').ok, false)
  assert.equal(tradeWithBank(room, player, 'ore', 'ore').ok, false)
})

test('owned ports improve the bank rate for any resource or a matching resource', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [2, 3]
  room.settlements.push({ vertexId: 'port-vertex', playerId: player.id })
  room.ports = [{ resource: null, rate: 3, vertexIds: ['port-vertex', 'other-vertex'] }]

  assert.equal(getBankTradeRate(room, player, 'wood'), 3)
  room.ports.push({ resource: 'ore', rate: 2, vertexIds: ['port-vertex', 'second-vertex'] })
  assert.equal(getBankTradeRate(room, player, 'ore'), 2)
  assert.equal(getBankTradeRate(room, player, 'brick'), 3)

  player.resources.ore = 2
  assert.equal(tradeWithBank(room, player, 'ore', 'wood').ok, true)
  assert.equal(player.resources.ore, 0)
  assert.equal(player.resources.wood, 1)
})

test('player trade offers can only be accepted by their target and exchange resources atomically', () => {
  const room = createTestRoom()
  const proposer = room.players[0]
  const target = room.players[1]
  room.phase = 'playing'
  room.dice = [3, 4]
  proposer.resources.wood = 2
  target.resources.brick = 1

  assert.equal(createTradeOffer(room, proposer, target.id, 'wood', 2, 'brick', 1).ok, true)
  assert.equal(acceptTradeOffer(room, proposer).ok, false)
  const result = acceptTradeOffer(room, target)

  assert.equal(result.ok, true)
  assert.equal(proposer.resources.wood, 0)
  assert.equal(proposer.resources.brick, 1)
  assert.equal(target.resources.wood, 2)
  assert.equal(target.resources.brick, 0)
  assert.equal(room.tradeOffer, null)
})

test('development deck uses the standard card mix', () => {
  const deck = createDevelopmentDeck()

  assert.equal(deck.length, 25)
  assert.equal(deck.filter((card) => card === 'knight').length, 14)
  assert.equal(deck.filter((card) => card === 'victoryPoint').length, 5)
  assert.equal(deck.filter((card) => card === 'roadBuilding').length, 2)
  assert.equal(deck.filter((card) => card === 'yearOfPlenty').length, 2)
  assert.equal(deck.filter((card) => card === 'monopoly').length, 2)
})

test('expanded development deck has the six-player card mix', () => {
  const deck = createDevelopmentDeck(true)

  assert.equal(deck.length, 34)
  assert.equal(deck.filter((card) => card === 'knight').length, 20)
  assert.equal(deck.filter((card) => card === 'victoryPoint').length, 5)
  assert.equal(deck.filter((card) => card === 'roadBuilding').length, 3)
  assert.equal(deck.filter((card) => card === 'yearOfPlenty').length, 3)
  assert.equal(deck.filter((card) => card === 'monopoly').length, 3)
})

test('special build phase permits construction and card purchases but not trading or card play', () => {
  const room = createTestRoom()
  beginInitialSetup(room)
  while (room.phase === 'setup') {
    const player = room.players[room.currentPlayer]
    const moves = getLegalMoves(room)
    if (room.setupStep === 'settlement') placeSettlement(room, player, moves.settlements[0])
    else placeRoad(room, player, moves.roads[0])
  }

  const player = room.players[0]
  room.phase = 'specialBuild'
  room.currentPlayer = 0
  room.dice = null
  room.developmentDeck = ['knight']
  player.resources = { wood: 10, brick: 10, wool: 10, grain: 10, ore: 10 }
  player.developmentCards = [{ id: 'old-card', type: 'knight', boughtTurn: 0 }]
  const roadId = getLegalMoves(room).roads[0]

  assert.ok(roadId)
  assert.equal(placeRoad(room, player, roadId).ok, true)
  assert.equal(tradeWithBank(room, player, 'wood', 'ore').ok, false)
  assert.equal(playDevelopmentCard(room, player, 'old-card').ok, false)

  const purchase = buyDevelopmentCard(room, player)
  assert.equal(purchase.ok, true)
  assert.equal(purchase.card.boughtTurn, room.turnNumber + 1)
})

test('development cards charge their cost, cannot be played on purchase turn, and award victory points', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [2, 4]
  room.developmentDeck = ['yearOfPlenty', 'victoryPoint']
  player.resources = { wood: 0, brick: 0, wool: 2, grain: 2, ore: 2 }

  const purchase = buyDevelopmentCard(room, player)

  assert.equal(purchase.ok, true)
  assert.deepEqual(player.resources, { wood: 0, brick: 0, wool: 1, grain: 1, ore: 1 })
  assert.equal(playDevelopmentCard(room, player, purchase.card.id, { resources: ['wood', 'ore'] }).ok, false)

  room.developmentDeck = ['yearOfPlenty']
  const yearCard = buyDevelopmentCard(room, player).card
  assert.ok(yearCard)
  assert.equal(getPlayerScore(room, player.id), 1)
  assert.equal(playDevelopmentCard(room, player, yearCard.id, { resources: ['wood', 'ore'] }).ok, false)
})

test('buying a victory point card can finish the game at ten points', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [2, 4]
  room.settlements = Array.from({ length: 9 }, (_, index) => ({ vertexId: `v${index}`, playerId: player.id }))
  player.resources = { wood: 0, brick: 0, wool: 1, grain: 1, ore: 1 }
  room.developmentDeck = ['victoryPoint']

  const result = buyDevelopmentCard(room, player)

  assert.equal(result.ok, true)
  assert.equal(room.phase, 'finished')
  assert.equal(room.winnerId, player.id)
  assert.equal(getPlayerScore(room, player.id), 10)
})

test('buying a victory point card during special build can finish the game', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'specialBuild'
  room.developmentDeck = ['victoryPoint']
  player.developmentCards = Array.from({ length: 9 }, (_, index) => ({
    id: `point-${index}`,
    type: 'victoryPoint',
    boughtTurn: 0,
  }))
  player.resources = { wood: 0, brick: 0, wool: 1, grain: 1, ore: 1 }

  const result = buyDevelopmentCard(room, player)

  assert.equal(result.ok, true)
  assert.equal(room.phase, 'finished')
  assert.equal(room.winnerId, player.id)
  assert.equal(getPlayerScore(room, player.id), 10)
})

test('public score excludes hidden victory points while the owner total includes them', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.settlements = Array.from({ length: 8 }, (_, index) => ({ vertexId: `v${index}`, playerId: player.id }))
  player.developmentCards = [{ id: 'hidden-point', type: 'victoryPoint', boughtTurn: 1 }]

  assert.equal(getPublicPlayerScore(room, player.id), 8)
  assert.equal(getPlayerScore(room, player.id), 9)
})

test('checks for a winner when the player with ten points starts their turn', () => {
  const room = createTestRoom()
  room.phase = 'playing'
  room.settlements = Array.from({ length: 8 }, (_, index) => ({ vertexId: `v${index}`, playerId: 'two' }))
  room.longestRoadHolderId = 'two'

  assert.equal(checkForWinnerAtTurnStart(room), false)
  assert.equal(room.phase, 'playing')

  room.currentPlayer = 1
  assert.equal(checkForWinnerAtTurnStart(room), true)
  assert.equal(room.phase, 'finished')
  assert.equal(room.winnerId, 'two')
})

test('year of plenty can be played before rolling and still enforces one card per turn', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [3, 4]
  room.developmentDeck = ['yearOfPlenty']
  player.resources = { wood: 0, brick: 0, wool: 1, grain: 1, ore: 1 }
  const card = buyDevelopmentCard(room, player).card
  room.turnNumber += 1
  room.dice = null

  assert.equal(playDevelopmentCard(room, player, card.id, { resources: ['wood', 'wood'] }).ok, true)
  assert.equal(player.resources.wood, 2)
  assert.equal(room.developmentCardPlayedThisTurn, true)
  assert.equal(playDevelopmentCard(room, player, card.id, { resources: ['ore', 'ore'] }).ok, false)
})

test('road building can be played and its free roads built before rolling', () => {
  const room = createTestRoom()
  beginInitialSetup(room)
  while (room.phase === 'setup') {
    const player = room.players[room.currentPlayer]
    const moves = getLegalMoves(room)
    if (room.setupStep === 'settlement') placeSettlement(room, player, moves.settlements[0])
    else placeRoad(room, player, moves.roads[0])
  }

  const player = room.players[0]
  player.resources = emptyResources()
  player.developmentCards = [{ id: 'roads-1', type: 'roadBuilding', boughtTurn: 0 }]
  assert.equal(playDevelopmentCard(room, player, 'roads-1').ok, true)
  assert.equal(room.dice, null)

  for (let count = 0; count < 2; count += 1) {
    const edgeId = getLegalMoves(room).roads[0]
    assert.ok(edgeId)
    assert.equal(placeRoad(room, player, edgeId).ok, true)
  }

  assert.equal(room.roads.filter((road) => road.playerId === player.id).length, 4)
  assert.equal(room.freeRoadsRemaining, 0)
  assert.deepEqual(player.resources, emptyResources())
})

test('monopoly collects the chosen resource from every opponent', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [1, 5]
  room.turnNumber = 2
  player.developmentCards = [{ id: 'monopoly-1', type: 'monopoly', boughtTurn: 1 }]
  room.players[1].resources.ore = 3

  const result = playDevelopmentCard(room, player, 'monopoly-1', { resource: 'ore' })

  assert.equal(result.ok, true)
  assert.equal(player.resources.ore, 3)
  assert.equal(room.players[1].resources.ore, 0)
})

test('knight can be played before rolling and starts robber movement without discards', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.turnNumber = 3
  player.developmentCards = [{ id: 'knight-1', type: 'knight', boughtTurn: 1 }]

  const result = playDevelopmentCard(room, player, 'knight-1')

  assert.equal(result.ok, true)
  assert.equal(room.robberStep, 'move')
  assert.equal(player.knightsPlayed, 1)
  assert.deepEqual(room.pendingDiscards, [])
  assert.ok(getLegalMoves(room).robberHexes.length > 0)
})

test('earning largest army can immediately end the game at ten points', () => {
  const room = createTestRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.dice = [2, 5]
  room.turnNumber = 3
  room.settlements = Array.from({ length: 8 }, (_, index) => ({ vertexId: `v${index}`, playerId: player.id }))
  player.knightsPlayed = 2
  player.developmentCards = [{ id: 'knight-3', type: 'knight', boughtTurn: 1 }]

  const result = playDevelopmentCard(room, player, 'knight-3')

  assert.equal(result.ok, true)
  assert.equal(room.largestArmyHolderId, player.id)
  assert.equal(room.phase, 'finished')
  assert.equal(room.winnerId, player.id)
})
