export const resourceTypes = ['wood', 'brick', 'wool', 'grain', 'ore']
export const pieceLimits = { settlements: 5, cities: 4, roads: 15 }

const resourceForTerrain = {
  forest: 'wood',
  hill: 'brick',
  pasture: 'wool',
  field: 'grain',
  mountain: 'ore',
}
const settlementCost = { wood: 1, brick: 1, wool: 1, grain: 1 }
const roadCost = { wood: 1, brick: 1 }
const cityCost = { ore: 3, grain: 2 }
const developmentCardCost = { ore: 1, wool: 1, grain: 1 }

export function createDevelopmentDeck(expanded = false) {
  const deck = [
    ...Array(expanded ? 20 : 14).fill('knight'),
    ...Array(5).fill('victoryPoint'),
    ...Array(expanded ? 3 : 2).fill('roadBuilding'),
    ...Array(expanded ? 3 : 2).fill('yearOfPlenty'),
    ...Array(expanded ? 3 : 2).fill('monopoly'),
  ]
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    ;[deck[index], deck[swapIndex]] = [deck[swapIndex], deck[index]]
  }
  return deck
}

export function emptyResources() {
  return Object.fromEntries(resourceTypes.map((resource) => [resource, 0]))
}

function canTrade(room, player) {
  return Boolean(player)
    && room.phase === 'playing'
    && Boolean(room.dice)
    && !room.robberStep
    && room.players[room.currentPlayer]?.id === player.id
}

function canPlayDevelopmentCard(room, player) {
  return Boolean(player)
    && room.phase === 'playing'
    && !room.robberStep
    && room.players[room.currentPlayer]?.id === player.id
}

export function getBankTradeRate(room, player, giveResource) {
  const ownedVertices = new Set([
    ...room.settlements,
    ...room.cities,
  ].filter((building) => building.playerId === player?.id).map((building) => building.vertexId))
  const accessiblePorts = (room.ports ?? []).filter((port) => port.vertexIds.some((vertexId) => ownedVertices.has(vertexId)))

  if (accessiblePorts.some((port) => port.resource === giveResource)) return 2
  if (accessiblePorts.some((port) => port.resource === null)) return 3
  return 4
}

export function tradeWithBank(room, player, giveResource, receiveResource) {
  if (!canTrade(room, player)) return { ok: false, error: 'Сейчас нельзя торговать с банком' }
  if (room.tradeOffer) return { ok: false, error: 'Сначала завершите текущий обмен' }
  if (!resourceTypes.includes(giveResource) || !resourceTypes.includes(receiveResource) || giveResource === receiveResource) {
    return { ok: false, error: 'Выберите два разных ресурса' }
  }
  const rate = getBankTradeRate(room, player, giveResource)
  if (player.resources[giveResource] < rate) return { ok: false, error: `Для обмена с банком нужны ${rate} карты этого ресурса` }

  player.resources[giveResource] -= rate
  player.resources[receiveResource] += 1
  return { ok: true, rate }
}

export function createTradeOffer(room, player, targetId, giveResource, giveAmount, receiveResource, receiveAmount) {
  if (!canTrade(room, player)) return { ok: false, error: 'Сейчас нельзя предлагать обмен' }
  if (room.tradeOffer) return { ok: false, error: 'Сначала завершите текущий обмен' }
  if (!resourceTypes.includes(giveResource) || !resourceTypes.includes(receiveResource) || giveResource === receiveResource) {
    return { ok: false, error: 'Выберите два разных ресурса' }
  }
  if (!Number.isInteger(giveAmount) || giveAmount < 1 || !Number.isInteger(receiveAmount) || receiveAmount < 1) {
    return { ok: false, error: 'Количество ресурсов должно быть положительным целым числом' }
  }
  const target = room.players.find((candidate) => candidate.id === targetId)
  if (!target || target.id === player.id) return { ok: false, error: 'Выберите другого игрока' }
  if (player.resources[giveResource] < giveAmount) return { ok: false, error: 'У вас недостаточно ресурсов для предложения' }

  room.tradeOffer = {
    proposerId: player.id,
    targetId: target.id,
    giveResource,
    giveAmount,
    receiveResource,
    receiveAmount,
  }
  return { ok: true }
}

export function buyDevelopmentCard(room, player) {
  const canBuy = room.phase === 'specialBuild'
    ? room.players[room.currentPlayer]?.id === player?.id
    : canTrade(room, player)
  if (!canBuy) return { ok: false, error: 'Сейчас нельзя покупать карту развития' }
  if (room.tradeOffer) return { ok: false, error: 'Сначала завершите текущий обмен' }
  if (room.developmentDeck.length === 0) return { ok: false, error: 'Карты развития закончились' }
  if (!canAfford(player, developmentCardCost)) return { ok: false, error: 'Для карты нужны 1 руда, 1 шерсть и 1 зерно' }

  payCost(player, developmentCardCost)
  const card = {
    id: `development-${room.nextDevelopmentCardId}`,
    type: room.developmentDeck.pop(),
    boughtTurn: room.turnNumber + (room.phase === 'specialBuild' ? 1 : 0),
  }
  room.nextDevelopmentCardId += 1
  player.developmentCards.push(card)
  finishIfWon(room, player)
  return { ok: true, card }
}

export function playDevelopmentCard(room, player, cardId, choice = {}) {
  if (!canPlayDevelopmentCard(room, player)) return { ok: false, error: 'Сейчас нельзя разыгрывать карту развития' }
  if (room.tradeOffer) return { ok: false, error: 'Сначала завершите текущий обмен' }
  if (room.developmentCardPlayedThisTurn) return { ok: false, error: 'За ход можно разыграть только одну карту развития' }
  if (!Number.isInteger(room.turnNumber)) return { ok: false, error: 'Не удалось определить текущий ход' }

  const card = player.developmentCards.find((candidate) => candidate.id === cardId)
  if (!card || card.type === 'victoryPoint') return { ok: false, error: 'Эту карту нельзя разыграть' }
  if (card.boughtTurn >= room.turnNumber) return { ok: false, error: 'Карту нельзя разыграть в ход покупки' }

  if (card.type === 'yearOfPlenty'
    && (!Array.isArray(choice.resources) || choice.resources.length !== 2 || choice.resources.some((resource) => !resourceTypes.includes(resource)))) {
    return { ok: false, error: 'Выберите два допустимых ресурса' }
  }
  if (card.type === 'monopoly' && !resourceTypes.includes(choice.resource)) {
    return { ok: false, error: 'Выберите ресурс для монополии' }
  }

  player.developmentCards = player.developmentCards.filter((candidate) => candidate.id !== cardId)
  room.developmentCardPlayedThisTurn = true
  if (card.type === 'knight') {
    player.knightsPlayed = (player.knightsPlayed ?? 0) + 1
    updateAchievementHolders(room)
    room.robberStep = 'move'
  } else if (card.type === 'roadBuilding') {
    room.freeRoadsPlayerId = player.id
    room.freeRoadsRemaining = 2
    if (room.roads.filter((road) => road.playerId === player.id).length >= pieceLimits.roads
      || getRoadLocations(room, player, false).length === 0) {
      room.freeRoadsPlayerId = null
      room.freeRoadsRemaining = 0
    }
  } else if (card.type === 'yearOfPlenty') {
    for (const resource of choice.resources) player.resources[resource] += 1
  } else if (card.type === 'monopoly') {
    for (const otherPlayer of room.players) {
      if (otherPlayer.id === player.id) continue
      player.resources[choice.resource] += otherPlayer.resources[choice.resource]
      otherPlayer.resources[choice.resource] = 0
    }
  }
  finishIfWon(room, player)
  return { ok: true, card, gained: choice.resources, resource: choice.resource }
}

export function acceptTradeOffer(room, player) {
  const offer = room.tradeOffer
  if (!canTrade(room, room.players[room.currentPlayer]) || !offer || offer.targetId !== player.id) {
    return { ok: false, error: 'Для вас нет действующего предложения обмена' }
  }

  const proposer = room.players.find((candidate) => candidate.id === offer.proposerId)
  if (!proposer || proposer.resources[offer.giveResource] < offer.giveAmount || player.resources[offer.receiveResource] < offer.receiveAmount) {
    return { ok: false, error: 'У одного из игроков больше нет нужного количества ресурсов' }
  }

  proposer.resources[offer.giveResource] -= offer.giveAmount
  proposer.resources[offer.receiveResource] += offer.receiveAmount
  player.resources[offer.receiveResource] -= offer.receiveAmount
  player.resources[offer.giveResource] += offer.giveAmount
  room.tradeOffer = null
  return { ok: true, offer }
}

export function rejectTradeOffer(room, player) {
  if (room.tradeOffer?.targetId !== player.id) return { ok: false, error: 'Для вас нет действующего предложения обмена' }
  room.tradeOffer = null
  return { ok: true }
}

export function cancelTradeOffer(room, player) {
  if (room.tradeOffer?.proposerId !== player.id) return { ok: false, error: 'Вы не можете отменить это предложение' }
  room.tradeOffer = null
  return { ok: true }
}

function canAfford(player, cost) {
  return Object.entries(cost).every(([resource, amount]) => player.resources[resource] >= amount)
}

function payCost(player, cost) {
  for (const [resource, amount] of Object.entries(cost)) player.resources[resource] -= amount
}

function getSettlementLocations(room, player, initial) {
  const occupied = new Set(room.settlements.map((settlement) => settlement.vertexId))
  return room.graph.vertices.filter((vertex) => {
    if (occupied.has(vertex.id)) return false
    if (vertex.neighborVertexIds.some((neighborId) => occupied.has(neighborId))) return false
    if (initial) return true
    return vertex.edgeIds.some((edgeId) => room.roads.some(
      (road) => road.edgeId === edgeId && road.playerId === player.id,
    ))
  }).map((vertex) => vertex.id)
}

function getRoadLocations(room, player, initial) {
  const occupied = new Set(room.roads.map((road) => road.edgeId))
  const vertices = new Map(room.graph.vertices.map((vertex) => [vertex.id, vertex]))
  const buildings = new Map([...room.settlements, ...room.cities].map((building) => [building.vertexId, building]))

  return room.graph.edges.filter((edge) => {
    if (occupied.has(edge.id)) return false
    if (initial) return edge.vertexIds.includes(room.setupSettlementVertexId)
    return edge.vertexIds.some((vertexId) => {
      const building = buildings.get(vertexId)
      if (building) return building.playerId === player.id
      return vertices.get(vertexId).edgeIds.some((edgeId) => room.roads.some(
        (road) => road.edgeId === edgeId && road.playerId === player.id,
      ))
    })
  }).map((edge) => edge.id)
}

export function getLongestRoadLength(room, playerId) {
  const edgeById = new Map(room.graph.edges.map((edge) => [edge.id, edge]))
  const roadsByVertex = new Map()
  for (const road of room.roads) {
    if (road.playerId !== playerId) continue
    const edge = edgeById.get(road.edgeId)
    if (!edge) continue
    for (const vertexId of edge.vertexIds) {
      if (!roadsByVertex.has(vertexId)) roadsByVertex.set(vertexId, [])
      roadsByVertex.get(vertexId).push(edge)
    }
  }

  const blockedVertices = new Set([
    ...room.settlements,
    ...room.cities,
  ].filter((building) => building.playerId !== playerId).map((building) => building.vertexId))
  const usedEdges = new Set()

  function walk(vertexId) {
    let longest = usedEdges.size
    if (usedEdges.size > 0 && blockedVertices.has(vertexId)) return longest

    for (const edge of roadsByVertex.get(vertexId) ?? []) {
      if (usedEdges.has(edge.id)) continue
      usedEdges.add(edge.id)
      const nextVertexId = edge.vertexIds.find((candidate) => candidate !== vertexId)
      longest = Math.max(longest, walk(nextVertexId))
      usedEdges.delete(edge.id)
    }
    return longest
  }

  return Math.max(0, ...[...roadsByVertex.keys()].map((vertexId) => walk(vertexId)))
}

function updateHolder(room, holderProperty, scoreByPlayer, threshold) {
  const maximum = Math.max(0, ...scoreByPlayer.values())
  const currentHolder = room[holderProperty]
  if (currentHolder && (scoreByPlayer.get(currentHolder) ?? 0) >= threshold
    && scoreByPlayer.get(currentHolder) === maximum) return
  if (maximum < threshold) {
    room[holderProperty] = null
    return
  }

  const leaders = [...scoreByPlayer].filter(([, score]) => score === maximum).map(([playerId]) => playerId)
  room[holderProperty] = leaders.length === 1 ? leaders[0] : null
}

export function updateAchievementHolders(room) {
  const roadLengths = new Map(room.players.map((player) => [player.id, getLongestRoadLength(room, player.id)]))
  const armySizes = new Map(room.players.map((player) => [player.id, player.knightsPlayed ?? 0]))
  updateHolder(room, 'longestRoadHolderId', roadLengths, 5)
  updateHolder(room, 'largestArmyHolderId', armySizes, 3)
}

function resourceCount(player) {
  return Object.values(player.resources).reduce((total, count) => total + count, 0)
}

function getRobberVictims(room) {
  const tile = room.board.find((candidate) => `${candidate.q},${candidate.r}` === room.robberHexId)
  const player = room.players[room.currentPlayer]
  if (!tile || !player) return []

  const buildings = new Map([
    ...room.settlements.map((settlement) => [settlement.vertexId, settlement]),
    ...room.cities.map((city) => [city.vertexId, city]),
  ])
  const victims = new Set()
  for (const vertexId of tile.vertexIds) {
    const building = buildings.get(vertexId)
    if (!building || building.playerId === player.id) continue
    const victim = room.players.find((candidate) => candidate.id === building.playerId)
    if (victim && resourceCount(victim) > 0) victims.add(victim.id)
  }
  return [...victims]
}

export function getLegalMoves(room, player = room.players[room.currentPlayer]) {
  const emptyMoves = { settlements: [], roads: [], cities: [], robberHexes: [], robberVictims: [] }
  if (!player || room.players[room.currentPlayer]?.id !== player.id) return emptyMoves

  if (room.phase === 'setup') {
    if (room.setupStep === 'settlement') {
      return { ...emptyMoves, settlements: getSettlementLocations(room, player, true) }
    }
    if (room.setupStep === 'road') {
      return { ...emptyMoves, roads: getRoadLocations(room, player, true) }
    }
    return emptyMoves
  }

  if (room.phase === 'specialBuild') {
    return {
      ...emptyMoves,
      settlements: room.settlements.filter((settlement) => settlement.playerId === player.id).length < pieceLimits.settlements
        && canAfford(player, settlementCost) ? getSettlementLocations(room, player, false) : [],
      roads: room.roads.filter((road) => road.playerId === player.id).length < pieceLimits.roads
        && canAfford(player, roadCost) ? getRoadLocations(room, player, false) : [],
      cities: room.cities.filter((city) => city.playerId === player.id).length < pieceLimits.cities
        && canAfford(player, cityCost)
        ? room.settlements.filter((settlement) => settlement.playerId === player.id).map((settlement) => settlement.vertexId)
        : [],
    }
  }
  if (room.phase !== 'playing') return emptyMoves
  if (room.robberStep === 'move') {
    return {
      ...emptyMoves,
      robberHexes: room.board
        .filter((tile) => `${tile.q},${tile.r}` !== room.robberHexId)
        .map((tile) => `${tile.q},${tile.r}`),
    }
  }
  if (room.robberStep === 'steal') return { ...emptyMoves, robberVictims: getRobberVictims(room) }
  if (room.robberStep) return emptyMoves
  if (!room.dice) {
    return {
      ...emptyMoves,
      roads: room.freeRoadsPlayerId === player.id
        && room.freeRoadsRemaining > 0
        && room.roads.filter((road) => road.playerId === player.id).length < pieceLimits.roads
        ? getRoadLocations(room, player, false) : [],
    }
  }

  return {
    settlements: room.settlements.filter((settlement) => settlement.playerId === player.id).length < pieceLimits.settlements
      && canAfford(player, settlementCost) ? getSettlementLocations(room, player, false) : [],
    roads: room.roads.filter((road) => road.playerId === player.id).length < pieceLimits.roads
      && (canAfford(player, roadCost) || (room.freeRoadsPlayerId === player.id && room.freeRoadsRemaining > 0))
      ? getRoadLocations(room, player, false) : [],
    cities: room.cities.filter((city) => city.playerId === player.id).length < pieceLimits.cities
      && canAfford(player, cityCost)
      ? room.settlements.filter((settlement) => settlement.playerId === player.id).map((settlement) => settlement.vertexId)
      : [],
  }
}

function collectStartingResources(room, player, vertexId) {
  const vertex = room.graph.vertices.find((candidate) => candidate.id === vertexId)
  const tiles = new Map(room.board.map((tile) => [`${tile.q},${tile.r}`, tile]))
  for (const tileId of vertex.hexIds) {
    const resource = resourceForTerrain[tiles.get(tileId).terrain]
    if (resource) player.resources[resource] += 1
  }
}

export function beginInitialSetup(room) {
  const forward = room.players.map((_, index) => index)
  room.setupOrder = [...forward, ...forward.slice().reverse()]
  room.setupCursor = 0
  room.setupStep = 'settlement'
  room.setupSettlementVertexId = null
  room.currentPlayer = room.setupOrder[0]
  room.phase = 'setup'
  room.dice = null
  room.turnNumber = 0
}

export function placeSettlement(room, player, vertexId) {
  const moves = getLegalMoves(room, player)
  if (!moves.settlements.includes(vertexId)) {
    return { ok: false, error: 'Это место нельзя занять поселением' }
  }

  const initial = room.phase === 'setup'
  if (!initial && !canAfford(player, settlementCost)) {
    return { ok: false, error: 'Не хватает ресурсов на поселение' }
  }
  if (!initial) payCost(player, settlementCost)

  room.settlements.push({ vertexId, playerId: player.id })
  updateAchievementHolders(room)
  if (initial) {
    room.setupSettlementVertexId = vertexId
    room.setupStep = 'road'
    if (room.setupCursor >= room.players.length) collectStartingResources(room, player, vertexId)
  } else finishIfWon(room, player)
  return { ok: true }
}

export function placeCity(room, player, vertexId) {
  const moves = getLegalMoves(room, player)
  if (!moves.cities.includes(vertexId)) {
    return { ok: false, error: 'Город можно построить только на своём поселении' }
  }
  if (!canAfford(player, cityCost)) {
    return { ok: false, error: 'Не хватает ресурсов на город' }
  }

  payCost(player, cityCost)
  room.settlements = room.settlements.filter((settlement) => settlement.vertexId !== vertexId)
  room.cities.push({ vertexId, playerId: player.id })
  finishIfWon(room, player)
  return { ok: true }
}

export function getPublicPlayerScore(room, playerId) {
  const settlements = room.settlements.filter((settlement) => settlement.playerId === playerId).length
  const cities = room.cities.filter((city) => city.playerId === playerId).length
  const longestRoadPoints = room.longestRoadHolderId === playerId ? 2 : 0
  const largestArmyPoints = room.largestArmyHolderId === playerId ? 2 : 0
  return settlements + cities * 2 + longestRoadPoints + largestArmyPoints
}

export function getPlayerScore(room, playerId) {
  const victoryPoints = room.players.find((player) => player.id === playerId)?.developmentCards
    ?.filter((card) => card.type === 'victoryPoint').length ?? 0
  return getPublicPlayerScore(room, playerId) + victoryPoints
}

function finishIfWon(room, player) {
  if (!['playing', 'specialBuild'].includes(room.phase) || getPlayerScore(room, player.id) < 10) return false
  room.phase = 'finished'
  room.winnerId = player.id
  return true
}

export function checkForWinnerAtTurnStart(room) {
  const player = room.players[room.currentPlayer]
  return Boolean(player && finishIfWon(room, player))
}

export function placeRoad(room, player, edgeId) {
  const moves = getLegalMoves(room, player)
  if (!moves.roads.includes(edgeId)) {
    return { ok: false, error: 'Эту дорогу нельзя построить здесь' }
  }

  const initial = room.phase === 'setup'
  const free = !initial && room.freeRoadsPlayerId === player.id && room.freeRoadsRemaining > 0
  if (!initial && !free && !canAfford(player, roadCost)) {
    return { ok: false, error: 'Не хватает ресурсов на дорогу' }
  }
  if (!initial && !free) payCost(player, roadCost)
  room.roads.push({ edgeId, playerId: player.id })
  updateAchievementHolders(room)

  if (free) {
    room.freeRoadsRemaining -= 1
    if (room.freeRoadsRemaining === 0 || getRoadLocations(room, player, false).length === 0) {
      room.freeRoadsRemaining = 0
      room.freeRoadsPlayerId = null
    }
  }

  if (initial) {
    room.setupCursor += 1
    room.setupSettlementVertexId = null
    if (room.setupCursor >= room.setupOrder.length) {
      room.phase = 'playing'
      room.setupOrder = []
      room.setupStep = null
      room.currentPlayer = 0
      room.turnNumber = 1
    } else {
      room.currentPlayer = room.setupOrder[room.setupCursor]
      room.setupStep = 'settlement'
    }
  }
  finishIfWon(room, player)
  return { ok: true }
}

export function distributeResources(room, roll) {
  const buildings = new Map([
    ...room.settlements.map((settlement) => [settlement.vertexId, { ...settlement, yield: 1 }]),
    ...room.cities.map((city) => [city.vertexId, { ...city, yield: 2 }]),
  ])

  for (const tile of room.board) {
    if (tile.number !== roll || `${tile.q},${tile.r}` === room.robberHexId) continue
    const resource = resourceForTerrain[tile.terrain]
    if (!resource) continue
    for (const vertexId of tile.vertexIds) {
      const building = buildings.get(vertexId)
      const player = room.players.find((candidate) => candidate.id === building?.playerId)
      if (player) player.resources[resource] += building.yield
    }
  }
}

export function beginRobberSequence(room) {
  room.pendingDiscards = room.players
    .map((_, offset) => room.players[(room.currentPlayer + offset) % room.players.length])
    .filter((player) => resourceCount(player) > 7)
    .map((player) => ({ playerId: player.id, count: Math.floor(resourceCount(player) / 2) }))
  room.robberStep = room.pendingDiscards.length > 0 ? 'discard' : 'move'
}

export function discardResources(room, playerId, discard) {
  const pending = room.pendingDiscards?.[0]
  if (room.robberStep !== 'discard' || pending?.playerId !== playerId) {
    return { ok: false, error: 'Сейчас не ваша очередь сбрасывать ресурсы' }
  }

  const player = room.players.find((candidate) => candidate.id === playerId)
  if (!player) return { ok: false, error: 'Игрок не найден' }
  for (const resource of resourceTypes) {
    const amount = discard?.[resource] ?? 0
    if (!Number.isInteger(amount) || amount < 0 || amount > player.resources[resource]) {
      return { ok: false, error: 'Выбрано недопустимое количество ресурсов' }
    }
  }
  const total = resourceTypes.reduce((sum, resource) => sum + (discard?.[resource] ?? 0), 0)
  if (total !== pending.count) return { ok: false, error: `Нужно сбросить ${pending.count} ресурсов` }

  for (const resource of resourceTypes) player.resources[resource] -= discard[resource] ?? 0
  room.pendingDiscards.shift()
  room.robberStep = room.pendingDiscards.length > 0 ? 'discard' : 'move'
  return { ok: true, count: pending.count }
}

function stealFromPlayer(room, victimId) {
  const thief = room.players[room.currentPlayer]
  const victim = room.players.find((player) => player.id === victimId)
  const resources = victim && resourceTypes.flatMap((resource) => Array(victim.resources[resource]).fill(resource))
  if (!victim || victim.id === thief.id || !resources?.length) {
    return { ok: false, error: 'У этого игрока нет ресурсов для кражи' }
  }

  const resource = resources[Math.floor(Math.random() * resources.length)]
  victim.resources[resource] -= 1
  thief.resources[resource] += 1
  room.robberStep = null
  finishIfWon(room, thief)
  return { ok: true, victimId, resource }
}

export function moveRobber(room, player, hexId) {
  const moves = getLegalMoves(room, player)
  if (!moves.robberHexes.includes(hexId)) {
    return { ok: false, error: 'Нельзя переместить разбойника на эту клетку' }
  }

  room.robberHexId = hexId
  const victims = getRobberVictims(room)
  if (victims.length === 0) {
    room.robberStep = null
    finishIfWon(room, player)
    return { ok: true, victimId: null, resource: null }
  }
  if (victims.length === 1) return stealFromPlayer(room, victims[0])

  room.robberStep = 'steal'
  return { ok: true, victims }
}

export function stealResource(room, player, victimId) {
  const moves = getLegalMoves(room, player)
  if (!moves.robberVictims.includes(victimId)) {
    return { ok: false, error: 'Нельзя украсть ресурс у этого игрока' }
  }
  return stealFromPlayer(room, victimId)
}
