import {
  getBankTradeRate,
  getLegalMoves,
  getPlayerScore,
  getPublicPlayerScore,
  resourceTypes,
} from './gameRules.js'

const resourceForTerrain = {
  forest: 'wood',
  hill: 'brick',
  pasture: 'wool',
  field: 'grain',
  mountain: 'ore',
}
const numberPips = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 }
const developmentCardCost = { ore: 1, wool: 1, grain: 1 }
const tradeGoals = [
  { cost: { wood: 1, brick: 1, wool: 1, grain: 1 }, weight: 4 },
  { cost: { ore: 3, grain: 2 }, weight: 3 },
  { cost: { wood: 1, brick: 1 }, weight: 1.6 },
  { cost: developmentCardCost, weight: 1.2 },
]

function getProductionProfile(room, playerId) {
  const production = Object.fromEntries(resourceTypes.map((resource) => [resource, 0]))
  const tiles = new Map(room.board.map((tile) => [`${tile.q},${tile.r}`, tile]))
  for (const building of [...room.settlements, ...room.cities]) {
    if (building.playerId !== playerId) continue
    const vertex = room.graph.vertices.find((candidate) => candidate.id === building.vertexId)
    if (!vertex) continue
    const yieldAmount = room.cities.includes(building) ? 2 : 1
    for (const tileId of vertex.hexIds) {
      const tile = tiles.get(tileId)
      const resource = tile && resourceForTerrain[tile.terrain]
      if (resource) production[resource] += (numberPips[tile.number] ?? 0) * yieldAmount
    }
  }
  return production
}

function getSettlementScore(room, playerId, vertexId, production = getProductionProfile(room, playerId)) {
  const vertex = room.graph.vertices.find((candidate) => candidate.id === vertexId)
  if (!vertex) return 0
  const tiles = new Map(room.board.map((tile) => [`${tile.q},${tile.r}`, tile]))
  let score = 0
  for (const tileId of vertex.hexIds) {
    const tile = tiles.get(tileId)
    const resource = tile && resourceForTerrain[tile.terrain]
    if (!resource) continue
    const pips = numberPips[tile.number] ?? 0
    score += pips * (1 + 3 / (3 + production[resource]))
    if (production[resource] === 0) score += 1
  }
  const port = (room.ports ?? []).find((candidate) => candidate.vertexIds.includes(vertexId))
  if (port) score += port.resource ? 1.25 : 0.75
  return score
}

export function getBotSettlementScore(room, playerId, vertexId) {
  return getSettlementScore(room, playerId, vertexId)
}

function chooseBest(items, scoreItem) {
  if (items.length === 0) return null
  const scored = items.map((item) => ({ item, score: scoreItem(item) }))
  const bestScore = Math.max(...scored.map(({ score }) => score))
  const bestItems = scored
    .filter(({ score }) => Math.abs(score - bestScore) < 0.000001)
    .map(({ item }) => item)
  return bestItems[Math.floor(Math.random() * bestItems.length)]
}

export function chooseBotSettlement(room, playerId, locations) {
  const production = getProductionProfile(room, playerId)
  return chooseBest(locations, (vertexId) => getSettlementScore(room, playerId, vertexId, production))
}

function isOpenSettlementLocation(room, vertexId) {
  const buildings = new Map([...room.settlements, ...room.cities].map((building) => [building.vertexId, building]))
  const vertex = room.graph.vertices.find((candidate) => candidate.id === vertexId)
  return Boolean(vertex && !buildings.has(vertexId)
    && vertex.neighborVertexIds.every((neighborId) => !buildings.has(neighborId)))
}

export function chooseBotRoad(room, playerId, edgeIds) {
  const production = getProductionProfile(room, playerId)
  return chooseBest(edgeIds, (edgeId) => {
    const edge = room.graph.edges.find((candidate) => candidate.id === edgeId)
    if (!edge) return 0
    let bestScore = 0
    for (const vertexId of edge.vertexIds) {
      if (isOpenSettlementLocation(room, vertexId)) {
        bestScore = Math.max(bestScore, getSettlementScore(room, playerId, vertexId, production))
        continue
      }
      const vertex = room.graph.vertices.find((candidate) => candidate.id === vertexId)
      for (const neighborId of vertex?.neighborVertexIds ?? []) {
        if (isOpenSettlementLocation(room, neighborId)) {
          bestScore = Math.max(bestScore, getSettlementScore(room, playerId, neighborId, production) * 0.65)
        }
      }
    }
    return bestScore
  })
}

export function chooseBotRobberHex(room, playerId, hexIds) {
  const tiles = new Map(room.board.map((tile) => [`${tile.q},${tile.r}`, tile]))
  const buildings = new Map([
    ...room.settlements.map((building) => [building.vertexId, { ...building, yield: 1 }]),
    ...room.cities.map((building) => [building.vertexId, { ...building, yield: 2 }]),
  ])
  return chooseBest(hexIds, (hexId) => {
    const tile = tiles.get(hexId)
    if (!tile) return 0
    const pips = numberPips[tile.number] ?? 0
    return tile.vertexIds.reduce((score, vertexId) => {
      const building = buildings.get(vertexId)
      if (!building) return score
      const production = pips * building.yield
      if (building.playerId === playerId) return score - production * 1.5
      const scoreDifference = getPublicPlayerScore(room, building.playerId) - getPublicPlayerScore(room, playerId)
      return score + production * (1 + Math.max(0, scoreDifference) * 0.05)
    }, 0)
  })
}

export function chooseBotRobberVictim(room, playerId, victimIds) {
  return chooseBest(victimIds, (victimId) => {
    const victim = room.players.find((player) => player.id === victimId)
    if (!victim) return -1
    const resources = Object.values(victim.resources).reduce((total, count) => total + count, 0)
    const leaderBonus = Math.max(0, getPlayerScore(room, victimId) - getPlayerScore(room, playerId))
    return resources + leaderBonus * 0.5
  })
}

function getBotCardPriority(room, player, card) {
  if (card.type === 'knight') return player.knightsPlayed === 2 ? 5 : 3
  if (card.type === 'roadBuilding') {
    const freeRoadsRoom = { ...room, freeRoadsPlayerId: player.id, freeRoadsRemaining: 2 }
    return getLegalMoves(freeRoadsRoom, player).roads.length > 0 ? 2 : -1
  }
  if (card.type === 'yearOfPlenty' || card.type === 'monopoly') return 2
  return -1
}

export function chooseBotDevelopmentCard(room, player) {
  return player.developmentCards
    .filter((card) => card.type !== 'victoryPoint' && card.boughtTurn < room.turnNumber)
    .sort((first, second) => getBotCardPriority(room, player, second) - getBotCardPriority(room, player, first))
    .find((card) => getBotCardPriority(room, player, card) >= 0)
}

function scoreTradePortfolio(room, player, resources) {
  const production = getProductionProfile(room, player.id)
  return tradeGoals.reduce((totalScore, { cost, weight }) => {
    const costTotal = Object.values(cost).reduce((total, amount) => total + amount, 0)
    const supplied = Object.entries(cost).reduce((total, [resource, amount]) => (
      total + Math.min(resources[resource], amount)
    ), 0)
    const complete = supplied === costTotal
    const progressScore = supplied / costTotal + (complete ? 0.35 : 0)
    const scarcityAdjustedWeight = Object.keys(cost).reduce((total, resource) => (
      total + (weight / Object.keys(cost).length) * (1 + 1 / (1 + production[resource]))
    ), 0)
    return totalScore + progressScore * scarcityAdjustedWeight
  }, 0)
}

export function shouldAcceptBotTrade(room, bot, proposer) {
  const offer = room.tradeOffer
  if (!offer || bot.resources[offer.receiveResource] < offer.receiveAmount) return false

  const botAfter = { ...bot.resources }
  botAfter[offer.giveResource] += offer.giveAmount
  botAfter[offer.receiveResource] -= offer.receiveAmount

  const proposerAfter = { ...proposer.resources }
  proposerAfter[offer.giveResource] -= offer.giveAmount
  proposerAfter[offer.receiveResource] += offer.receiveAmount

  const botGain = scoreTradePortfolio(room, bot, botAfter) - scoreTradePortfolio(room, bot, bot.resources)
  const proposerGain = scoreTradePortfolio(room, proposer, proposerAfter)
    - scoreTradePortfolio(room, proposer, proposer.resources)
  const quantityBonus = (offer.giveAmount - offer.receiveAmount) * 0.12

  return botGain - Math.max(0, proposerGain) * 0.65 + quantityBonus > 0.2
}

export function findBotBankTrade(room, player) {
  const costs = [
    { ore: 3, grain: 2 },
    { wood: 1, brick: 1, wool: 1, grain: 1 },
    { wood: 1, brick: 1 },
    developmentCardCost,
  ]

  for (const cost of costs) {
    if (Object.entries(cost).every(([resource, amount]) => player.resources[resource] >= amount)) continue
    const options = []
    for (const [receiveResource, amount] of Object.entries(cost)) {
      if (player.resources[receiveResource] + 1 < amount) continue
      for (const giveResource of resourceTypes) {
        if (giveResource === receiveResource) continue
        const rate = getBankTradeRate(room, player, giveResource)
        if (player.resources[giveResource] < rate) continue
        const afterTrade = { ...player.resources }
        afterTrade[giveResource] -= rate
        afterTrade[receiveResource] += 1
        if (!Object.entries(cost).every(([resource, required]) => afterTrade[resource] >= required)) continue
        options.push({
          giveResource,
          receiveResource,
          rate,
          score: player.resources[giveResource] - rate * 0.5,
        })
      }
    }
    const bestOption = chooseBest(options, (option) => option.score)
    if (bestOption) return bestOption
  }
  return null
}
