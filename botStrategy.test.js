import assert from 'node:assert/strict'
import test from 'node:test'
import { createBoard, createBoardGraph } from './board.js'
import {
  chooseBotDevelopmentCard,
  chooseBotRobberHex,
  chooseBotRobberVictim,
  chooseBotSettlement,
  findBotBankTrade,
  getBotSettlementScore,
  shouldAcceptBotTrade,
} from './botStrategy.js'
import { emptyResources } from './gameRules.js'

function createRoom() {
  const board = createBoard()
  return {
    board,
    graph: createBoardGraph(board),
    players: [
      { id: 'bot', resources: emptyResources(), developmentCards: [] },
      { id: 'opponent', resources: emptyResources(), developmentCards: [] },
      { id: 'leader', resources: emptyResources(), developmentCards: [] },
    ],
    settlements: [],
    cities: [],
    roads: [],
    ports: [],
    longestRoadHolderId: null,
    largestArmyHolderId: null,
  }
}

test('bot chooses a settlement with stronger production and resource diversity', () => {
  const room = createRoom()
  const locations = room.graph.vertices.map((vertex) => vertex.id)
  const ranked = locations
    .map((vertexId) => [vertexId, getBotSettlementScore(room, 'bot', vertexId)])
    .sort((first, second) => first[1] - second[1])
  const low = ranked[0]
  const high = ranked[ranked.length - 1]

  assert.ok(high[1] > low[1])
  assert.equal(chooseBotSettlement(room, 'bot', [low[0], high[0]]), high[0])
})

test('bot moves the robber to block an opponent rather than its own productive hex', () => {
  const room = createRoom()
  const firstTile = room.board[0]
  const secondTile = room.board.find((tile) => tile.vertexIds.some((vertexId) => !firstTile.vertexIds.includes(vertexId)))
  const firstVertex = firstTile.vertexIds.find((vertexId) => !secondTile.vertexIds.includes(vertexId))
  const secondVertex = secondTile.vertexIds.find((vertexId) => !firstTile.vertexIds.includes(vertexId))
  firstTile.number = 6
  secondTile.number = 8
  room.settlements = [
    { vertexId: firstVertex, playerId: 'opponent' },
    { vertexId: secondVertex, playerId: 'bot' },
  ]

  assert.equal(
    chooseBotRobberHex(room, 'bot', [`${firstTile.q},${firstTile.r}`, `${secondTile.q},${secondTile.r}`]),
    `${firstTile.q},${firstTile.r}`,
  )
})

test('bot steals from a resource-rich opponent who is ahead', () => {
  const room = createRoom()
  room.players[1].resources.wood = 2
  room.players[2].resources.ore = 4
  room.settlements = Array.from({ length: 4 }, (_, index) => ({ vertexId: `v${index}`, playerId: 'leader' }))

  assert.equal(chooseBotRobberVictim(room, 'bot', ['opponent', 'leader']), 'leader')
})

test('bot uses road building when it unlocks free roads without resources', () => {
  const room = createRoom()
  const player = room.players[0]
  room.phase = 'playing'
  room.currentPlayer = 0
  room.dice = [2, 4]
  room.turnNumber = 2
  room.settlements.push({ vertexId: room.graph.vertices[0].id, playerId: player.id })
  player.developmentCards = [{ id: 'roads', type: 'roadBuilding', boughtTurn: 1 }]

  assert.deepEqual(player.resources, emptyResources())
  assert.equal(chooseBotDevelopmentCard(room, player).id, 'roads')
})

test('bot spends surplus resources and can trade specifically to buy a development card', () => {
  const room = createRoom()
  const player = room.players[0]
  player.resources = { wood: 8, brick: 4, wool: 0, grain: 1, ore: 3 }

  assert.deepEqual(findBotBankTrade(room, player), {
    giveResource: 'wood',
    receiveResource: 'grain',
    rate: 4,
    score: 6,
  })

  player.resources = { wood: 4, brick: 0, wool: 1, grain: 1, ore: 0 }
  assert.deepEqual(findBotBankTrade(room, player), {
    giveResource: 'wood',
    receiveResource: 'ore',
    rate: 4,
    score: 2,
  })
})

test('bot accepts a 1:1 offer when the received resource better advances its plans', () => {
  const room = createRoom()
  const bot = room.players[0]
  const proposer = room.players[1]
  bot.resources.wool = 1
  proposer.resources.wood = 1
  room.tradeOffer = {
    giveResource: 'wood',
    giveAmount: 1,
    receiveResource: 'wool',
    receiveAmount: 1,
  }

  assert.equal(shouldAcceptBotTrade(room, bot, proposer), true)
})

test('bot rejects a 1:1 offer that gives away a more useful resource', () => {
  const room = createRoom()
  const bot = room.players[0]
  const proposer = room.players[1]
  bot.resources.wood = 1
  proposer.resources.wool = 1
  room.tradeOffer = {
    giveResource: 'wool',
    giveAmount: 1,
    receiveResource: 'wood',
    receiveAmount: 1,
  }

  assert.equal(shouldAcceptBotTrade(room, bot, proposer), false)
})

test('bot rejects an otherwise useful offer if it cannot pay the requested amount', () => {
  const room = createRoom()
  const bot = room.players[0]
  const proposer = room.players[1]
  proposer.resources.wood = 2
  room.tradeOffer = {
    giveResource: 'wood',
    giveAmount: 2,
    receiveResource: 'ore',
    receiveAmount: 1,
  }

  assert.equal(shouldAcceptBotTrade(room, bot, proposer), false)
})
