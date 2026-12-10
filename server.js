import express from 'express'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Server } from 'socket.io'
import { AuthError, createAuthService, sessionCookieName, sessionDurationMs } from './auth.js'
import { createBoard, createBoardGraph, createPorts } from './board.js'
import { playerColors } from './playerColors.js'
import { replacePlayerId } from './roomState.js'
import {
  chooseBotDevelopmentCard,
  chooseBotRobberHex,
  chooseBotRobberVictim,
  chooseBotRoad,
  chooseBotSettlement,
  findBotBankTrade,
  shouldAcceptBotTrade,
} from './botStrategy.js'
import {
  beginInitialSetup,
  beginRobberSequence,
  acceptTradeOffer,
  cancelTradeOffer,
  buyDevelopmentCard,
  checkForWinnerAtTurnStart,
  createDevelopmentDeck,
  discardResources,
  distributeResources,
  createTradeOffer,
  emptyResources,
  getLegalMoves,
  getLongestRoadLength,
  moveRobber,
  placeCity,
  placeRoad,
  placeSettlement,
  playDevelopmentCard,
  getPublicPlayerScore,
  resourceTypes,
  rejectTradeOffer,
  stealResource,
  tradeWithBank,
  updateAchievementHolders,
} from './gameRules.js'

const app = express()
const httpServer = createServer(app)
const configuredOrigins = new Set((process.env.CLIENT_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean))
const herokuAppOrigin = process.env.HEROKU_APP_NAME
  ? `https://${process.env.HEROKU_APP_NAME}.herokuapp.com`
  : null
const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.DYNO)

function isAllowedOrigin(origin) {
  if (!origin || configuredOrigins.has(origin) || origin === herokuAppOrigin) return true
  let url
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' || url.port !== '5173') return false
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return true

  const octets = url.hostname.split('.').map(Number)
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false
  return octets[0] === 10
    || (octets[0] === 192 && octets[1] === 168)
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 169 && octets[1] === 254)
}

const io = new Server(httpServer, {
  cors: {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) return callback(null, true)
      callback(new Error('Origin is not allowed'))
    },
    credentials: true,
  },
})

app.use((req, res, next) => {
  const origin = req.get('origin')
  if (origin && isAllowedOrigin(origin)) {
    res.set('Access-Control-Allow-Origin', origin)
    res.set('Access-Control-Allow-Credentials', 'true')
    res.set('Access-Control-Allow-Headers', 'Content-Type')
    res.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
    res.vary('Origin')
  }
  if (req.method === 'OPTIONS') {
    if (origin && !isAllowedOrigin(origin)) return res.sendStatus(403)
    return res.sendStatus(204)
  }
  next()
})
app.use(express.json({ limit: '16kb' }))

const authService = createAuthService(
  process.env.AUTH_STORE_PATH || fileURLToPath(new URL('./data/accounts.json', import.meta.url)),
)
await authService.initialize()

function getSessionToken(cookieHeader = '') {
  const prefix = `${sessionCookieName}=`
  const cookie = cookieHeader.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))
  return cookie ? cookie.slice(prefix.length) : ''
}

function setSessionCookie(res, token) {
  res.cookie(sessionCookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    maxAge: sessionDurationMs,
    path: '/',
  })
}

function requireTrustedOrigin(req, res, next) {
  if (!req.get('origin') || !isAllowedOrigin(req.get('origin'))) {
    return res.status(403).json({ error: 'Источник запроса не разрешён' })
  }
  next()
}

function respondAuthError(error, res) {
  if (error instanceof AuthError) return res.status(error.status).json({ error: error.message })
  console.error(error)
  res.status(500).json({ error: 'Не удалось обработать аккаунт' })
}

app.get('/api/auth/me', async (req, res) => {
  try {
    const user = await authService.getUserForToken(getSessionToken(req.get('cookie')))
    res.json({ user })
  } catch (error) {
    respondAuthError(error, res)
  }
})

app.post('/api/auth/register', requireTrustedOrigin, async (req, res) => {
  try {
    const { user, token } = await authService.register(req.body?.username, req.body?.password)
    setSessionCookie(res, token)
    res.status(201).json({ user })
  } catch (error) {
    respondAuthError(error, res)
  }
})

app.post('/api/auth/login', requireTrustedOrigin, async (req, res) => {
  try {
    const { user, token } = await authService.login(req.body?.username, req.body?.password)
    setSessionCookie(res, token)
    res.json({ user })
  } catch (error) {
    respondAuthError(error, res)
  }
})

app.post('/api/auth/logout', requireTrustedOrigin, async (req, res) => {
  try {
    await authService.logout(getSessionToken(req.get('cookie')))
    res.clearCookie(sessionCookieName, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
      path: '/',
    })
    res.json({ ok: true })
  } catch (error) {
    respondAuthError(error, res)
  }
})

if (isProduction) {
  const clientBuildDirectory = fileURLToPath(new URL('./dist/', import.meta.url))
  const clientEntryPath = fileURLToPath(new URL('./dist/index.html', import.meta.url))
  app.use(express.static(clientBuildDirectory))
  app.get(/.*/, (req, res, next) => {
    if (req.path.startsWith('/api/')) return next()
    res.sendFile(clientEntryPath)
  })
}

const rooms = new Map()
const botTimers = new Map()
const offlinePlayerTimers = new Map()
const offlineGracePeriodMs = 5 * 60 * 1000
const maxPlayers = playerColors.length

function getAvailableColor(room) {
  const takenColors = new Set(room.players.map((player) => player.color))
  return playerColors.find(({ value }) => !takenColors.has(value))?.value
}

function createRoom(code, playerCount) {
  const expanded = playerCount > 4
  const board = createBoard(expanded ? 'expanded' : 'standard')
  const graph = createBoardGraph(board)
  return {
    code,
    gameId: randomUUID(),
    mode: 'classic',
    maxPlayers: playerCount,
    boardMode: expanded ? 'expanded' : 'standard',
    players: [],
    board,
    graph,
    ports: createPorts(graph),
    developmentDeck: createDevelopmentDeck(expanded),
    nextDevelopmentCardId: 1,
    turnNumber: 0,
    developmentCardPlayedThisTurn: false,
    freeRoadsPlayerId: null,
    freeRoadsRemaining: 0,
    settlements: [],
    cities: [],
    roads: [],
    longestRoadHolderId: null,
    largestArmyHolderId: null,
    currentPlayer: 0,
    dice: null,
    phase: 'lobby',
    matchPlayerCount: null,
    robberHexId: `${board.find((tile) => tile.terrain === 'desert').q},${board.find((tile) => tile.terrain === 'desert').r}`,
    robberStep: null,
    pendingDiscards: [],
    tradeOffer: null,
    completedTradesByPlayer: {},
    setupOrder: [],
    setupCursor: 0,
    setupStep: null,
    setupSettlementVertexId: null,
    specialBuildQueue: [],
    specialBuildNextPlayerId: null,
    log: ['Комната создана'],
  }
}

function publicRoom(room, viewerId) {
  const roomState = { ...room }
  delete roomState.developmentDeck
  delete roomState.gameId
  delete roomState.completedTradesByPlayer
  delete roomState.achievementProgress
  return {
    ...roomState,
    developmentDeckCount: room.developmentDeck.length,
    players: room.players.map((player) => {
      const publicPlayer = { ...player }
      delete publicPlayer.accountId
      delete publicPlayer.achievementProgress
      return {
        ...publicPlayer,
        developmentCardCount: player.developmentCards.length,
        developmentCards: player.id === viewerId ? player.developmentCards : [],
      }
    }),
    playerCount: room.players.length,
    legalMoves: getLegalMoves(room),
  }
}

function addLog(room, message) {
  room.log.unshift(message)
  room.log = room.log.slice(0, 12)
}

function emitRoom(room) {
  for (const player of room.players) {
    if (getResourceCount(player) >= 20) {
      player.achievementProgress.bigHand = true
      void awardAchievements(player, ['big-hand'])
    }
  }
  recordFinishedMatch(room)
  for (const player of room.players) {
    if (!player.isBot) io.to(player.id).emit('room:update', publicRoom(room, player.id))
  }
}

function sendAccountUpdate(playerId, result) {
  io.to(playerId).emit('account:update', result.user)
  if (result.unlocked.length > 0) io.to(playerId).emit('achievements:unlocked', result.unlocked)
}

async function awardAchievements(player, ids) {
  if (!player.accountId) return
  try {
    const result = await authService.awardAchievements(player.accountId, ids)
    sendAccountUpdate(player.id, result)
  } catch (error) {
    console.error(error)
    io.to(player.id).emit('account:error', 'Не удалось сохранить достижение. Оно будет проверено в конце партии.')
  }
}

async function recordCompletedTrade(room, proposer, receiver) {
  for (const player of [proposer, receiver]) {
    if (!player) continue
    const partners = player.achievementProgress.tradePartners
    const otherPlayer = player.id === proposer.id ? receiver : proposer
    if (!partners.includes(otherPlayer.id)) partners.push(otherPlayer.id)
    if (room.matchPlayerCount === 4 && partners.length === 3) {
      await awardAchievements(player, ['trade-circle'])
    }
  }
}

const finishedMatchWrites = new WeakMap()

function recordFinishedMatch(room) {
  if (room.phase !== 'finished' || finishedMatchWrites.has(room)) return
  const writes = Promise.all(room.players
    .filter((player) => player.accountId)
    .map(async (player) => {
      const result = await authService.recordGame(player.accountId, room.gameId, {
        won: player.id === room.winnerId,
        settlements: room.settlements.filter((settlement) => settlement.playerId === player.id).length,
        cities: room.cities.filter((city) => city.playerId === player.id).length,
        settlementsBuilt: player.achievementProgress.settlementsBuilt,
        citiesBuilt: player.achievementProgress.citiesBuilt,
        playerCount: room.matchPlayerCount ?? room.players.length,
        tradePartnersCount: player.achievementProgress.tradePartners.length,
        bankTwoToOneTrades: player.achievementProgress.bankTwoToOneTrades,
        maxMonopolyGain: player.achievementProgress.maxMonopolyGain,
        cityFromNothing: player.achievementProgress.cityFromNothing,
        twoRoadsAtOnce: player.achievementProgress.twoRoadsAtOnce,
        playedDevelopmentTypes: player.achievementProgress.playedDevelopmentTypes,
        generousRoll: player.achievementProgress.generousRoll,
        bigHand: player.achievementProgress.bigHand,
        maxRoadLength: player.achievementProgress.maxRoadLength,
        knights: player.knightsPlayed ?? 0,
        longestRoad: room.longestRoadHolderId === player.id,
        largestArmy: room.largestArmyHolderId === player.id,
        publicScore: getPublicPlayerScore(room, player.id),
        victoryPointCards: player.developmentCards.filter((card) => card.type === 'victoryPoint').length,
        boughtVictoryPointAtNine: player.achievementProgress.boughtVictoryPointAtNine,
        turnStartDeficit: player.achievementProgress.turnStartDeficit,
        discardedFiveOnSeven: player.achievementProgress.discardedFiveOnSeven,
      })
      return { player, result }
    }))
    .then((updates) => {
      updates.forEach(({ player, result }) => sendAccountUpdate(player.id, result))
    })
    .catch((error) => {
      finishedMatchWrites.delete(room)
      console.error(error)
      room.players
        .filter((player) => player.accountId)
        .forEach((player) => io.to(player.id).emit('account:error', 'Не удалось сохранить достижения за эту партию.'))
    })
  finishedMatchWrites.set(room, writes)
}

function createAchievementProgress() {
  return {
    settlementsBuilt: 0,
    citiesBuilt: 0,
    maxRoadLength: 0,
    tradePartners: [],
    bankTwoToOneTrades: 0,
    maxMonopolyGain: 0,
    cityFromNothing: false,
    yearOfPlentyCityTurn: null,
    roadBuildingTurn: null,
    freeRoadsBuiltForCard: 0,
    twoRoadsAtOnce: false,
    playedDevelopmentTypes: [],
    generousRoll: false,
    bigHand: false,
    boughtVictoryPointAtNine: false,
    turnStartDeficit: 0,
    discardedFiveOnSeven: false,
  }
}

function createPlayer(id, name, color, isBot = false) {
  return {
    id,
    name: name.trim().slice(0, 16) || 'Игрок',
    color,
    isBot,
    connected: true,
    resources: emptyResources(),
    developmentCards: [],
    knightsPlayed: 0,
    achievementProgress: createAchievementProgress(),
  }
}

function getResourceCount(player) {
  return resourceTypes.reduce((total, resource) => total + player.resources[resource], 0)
}

function canAffordCity(player) {
  return player.resources.ore >= 3 && player.resources.grain >= 2
}

function rollForCurrentPlayer(room) {
  const die1 = Math.floor(Math.random() * 6) + 1
  const die2 = Math.floor(Math.random() * 6) + 1
  room.dice = [die1, die2]
  const total = die1 + die2
  const player = room.players[room.currentPlayer]
  const playerScore = getPublicPlayerScore(room, player.id)
  const leadingOpponentScore = Math.max(0, ...room.players
    .filter((candidate) => candidate.id !== player.id)
    .map((candidate) => getPublicPlayerScore(room, candidate.id)))
  player.achievementProgress.turnStartDeficit = Math.max(0, leadingOpponentScore - playerScore)
  if (total === 7) {
    beginRobberSequence(room)
    addLog(room, `${player.name} выбросил 7. Разбойник активирован`)
  } else {
    const resourcesBeforeRoll = new Map(room.players.map((candidate) => [candidate.id, getResourceCount(candidate)]))
    distributeResources(room, total)
    for (const candidate of room.players) {
      const gained = getResourceCount(candidate) - resourcesBeforeRoll.get(candidate.id)
      if (gained >= 4) {
        candidate.achievementProgress.generousRoll = true
        void awardAchievements(candidate, ['generous-roll'])
      }
    }
    addLog(room, `${player.name} выбросил ${total}`)
  }
}

function advanceTurn(room) {
  if (room.phase !== 'playing') return
  const turnOwnerIndex = room.currentPlayer
  const nextPlayerIndex = (turnOwnerIndex + 1) % room.players.length
  room.dice = null
  room.robberStep = null
  room.pendingDiscards = []
  room.tradeOffer = null
  room.developmentCardPlayedThisTurn = false
  room.freeRoadsPlayerId = null
  room.freeRoadsRemaining = 0

  if (room.maxPlayers > 4) {
    const queue = Array.from({ length: room.players.length - 1 }, (_, offset) => (
      room.players[(turnOwnerIndex + offset + 1) % room.players.length].id
    ))
    beginSpecialBuild(room, queue)
    emitRoom(room)
    scheduleBotTurn(room.code)
    return
  }

  room.currentPlayer = nextPlayerIndex
  room.turnNumber += 1
  const nextPlayer = room.players[room.currentPlayer]
  if (checkForWinnerAtTurnStart(room)) addLog(room, `${nextPlayer.name} победил при передаче хода!`)
  else addLog(room, `Ход перешёл к ${nextPlayer.name}`)
  emitRoom(room)
  scheduleBotTurn(room.code)
}

function beginSpecialBuild(room, playerIds) {
  room.phase = 'specialBuild'
  room.specialBuildQueue = playerIds
  room.specialBuildNextPlayerId = playerIds[0] ?? null
  room.currentPlayer = room.players.findIndex((player) => player.id === room.specialBuildQueue[0])
  addLog(room, 'Началась фаза строительства между ходами')
}

function completeSpecialBuild(room) {
  room.phase = 'playing'
  room.specialBuildQueue = []
  room.currentPlayer = room.players.findIndex((player) => player.id === room.specialBuildNextPlayerId)
  if (room.currentPlayer < 0) room.currentPlayer = 0
  room.specialBuildNextPlayerId = null
  room.turnNumber += 1
  const nextPlayer = room.players[room.currentPlayer]
  if (checkForWinnerAtTurnStart(room)) addLog(room, `${nextPlayer.name} победил при передаче хода!`)
  else addLog(room, `Ход перешёл к ${nextPlayer.name}`)
}

function advanceSpecialBuild(room) {
  if (room.phase !== 'specialBuild') return
  room.specialBuildQueue.shift()
  if (room.specialBuildQueue.length === 0) {
    completeSpecialBuild(room)
  } else {
    room.currentPlayer = room.players.findIndex((player) => player.id === room.specialBuildQueue[0])
    addLog(room, `Строительная фаза: ход игрока ${room.players[room.currentPlayer].name}`)
  }
  emitRoom(room)
  scheduleBotTurn(room.code)
}

function randomChoice(items) {
  return items[Math.floor(Math.random() * items.length)]
}

function getBotCardChoice(room, player, card) {
  if (card.type === 'monopoly') {
    const resource = resourceTypes.reduce((best, candidate) => {
      const opponentTotal = room.players
        .filter((otherPlayer) => otherPlayer.id !== player.id)
        .reduce((total, otherPlayer) => total + otherPlayer.resources[candidate], 0)
      const bestTotal = room.players
        .filter((otherPlayer) => otherPlayer.id !== player.id)
        .reduce((total, otherPlayer) => total + otherPlayer.resources[best], 0)
      return opponentTotal > bestTotal ? candidate : best
    }, resourceTypes[0])
    return { resource }
  }
  if (card.type === 'yearOfPlenty') {
    const costs = [
      { ore: 3, grain: 2 },
      { wood: 1, brick: 1, wool: 1, grain: 1 },
      { wood: 1, brick: 1 },
      { ore: 1, wool: 1, grain: 1 },
    ]
    for (const cost of costs) {
      const missing = Object.entries(cost)
        .filter(([resource, amount]) => player.resources[resource] < amount)
        .flatMap(([resource, amount]) => Array(amount - player.resources[resource]).fill(resource))
      if (missing.length > 0) return { resources: [missing[0], missing[1] || missing[0]] }
    }
    return { resources: [randomChoice(resourceTypes), randomChoice(resourceTypes)] }
  }
  return {}
}

function addStealLog(room, result, player) {
  if (!result.resource) return
  const victim = room.players.find((candidate) => candidate.id === result.victimId)
  addLog(room, `${player.name} украл ресурс у ${victim?.name}`)
}

function runBotTurn(code, botId) {
  const room = rooms.get(code)
  const player = room?.players.find((candidate) => candidate.id === botId)
  if (!room || !player?.isBot) return

  if (room.phase === 'setup') {
    if (room.players[room.currentPlayer]?.id !== botId) return
    const moves = getLegalMoves(room)
    const placingSettlement = room.setupStep === 'settlement'
    const result = placingSettlement
      ? placeSettlement(room, player, chooseBotSettlement(room, player.id, moves.settlements))
      : placeRoad(room, player, chooseBotRoad(room, player.id, moves.roads))
    if (!result.ok) {
      console.error(`AI setup failed in room ${code}: ${result.error}`)
      return
    }

    if (placingSettlement) {
      addLog(room, `${player.name} поставил начальное поселение`)
    } else {
      addLog(room, `${player.name} построил начальную дорогу`)
    }
    if (room.phase === 'playing') addLog(room, 'Начальная расстановка завершена')
    emitRoom(room)
    scheduleBotTurn(code)
    return
  }

  if (room.phase === 'specialBuild') {
    if (room.players[room.currentPlayer]?.id !== botId) return
    const moves = getLegalMoves(room)
    let result
    if (moves.cities.length > 0) {
      result = placeCity(room, player, chooseBotSettlement(room, player.id, moves.cities))
      if (result.ok) addLog(room, `${player.name} улучшил поселение до города`)
    } else if (moves.settlements.length > 0) {
      result = placeSettlement(room, player, chooseBotSettlement(room, player.id, moves.settlements))
      if (result.ok) addLog(room, `${player.name} построил поселение`)
    } else if (moves.roads.length > 0) {
      result = placeRoad(room, player, chooseBotRoad(room, player.id, moves.roads))
      if (result.ok) addLog(room, `${player.name} построил дорогу`)
    } else if (room.developmentDeck.length > 0) {
      result = buyDevelopmentCard(room, player)
      if (result.ok) addLog(room, `${player.name} купил карту развития`)
    }

    if (result?.ok) {
      if (room.phase === 'finished') {
        addLog(room, `${player.name} победил!`)
        emitRoom(room)
      } else {
        advanceSpecialBuild(room)
      }
    } else {
      advanceSpecialBuild(room)
    }
    return
  }

  if (room.phase !== 'playing') return
  if (room.robberStep === 'discard') {
    const pending = room.pendingDiscards[0]
    if (pending?.playerId !== botId) return
    const discard = emptyResources()
    for (let count = 0; count < pending.count; count += 1) {
      const available = resourceTypes.filter((resource) => player.resources[resource] > discard[resource])
      discard[randomChoice(available)] += 1
    }
    const result = discardResources(room, botId, discard)
    if (!result.ok) {
      console.error(`AI discard failed in room ${code}: ${result.error}`)
      return
    }
    addLog(room, `${player.name} сбросил ${result.count} ресурсов`)
    if (room.robberStep === 'move') addLog(room, `${room.players[room.currentPlayer].name}: переместите разбойника`)
    emitRoom(room)
    scheduleBotTurn(code)
    return
  }

  if (room.players[room.currentPlayer]?.id !== botId) return
  if (room.robberStep === 'move') {
    const hexId = chooseBotRobberHex(room, player.id, getLegalMoves(room).robberHexes)
    const result = moveRobber(room, player, hexId)
    if (!result.ok) {
      console.error(`AI robber move failed in room ${code}: ${result.error}`)
      return
    }
    addLog(room, `${player.name} переместил разбойника`)
    if (result.victimId) addStealLog(room, result, player)
    if (result.victims) addLog(room, 'ИИ выбирает, у кого украсть ресурс')
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    emitRoom(room)
    scheduleBotTurn(code)
    return
  }
  if (room.robberStep === 'steal') {
    const victimId = chooseBotRobberVictim(room, player.id, getLegalMoves(room).robberVictims)
    const result = stealResource(room, player, victimId)
    if (!result.ok) {
      console.error(`AI resource theft failed in room ${code}: ${result.error}`)
      return
    }
    addStealLog(room, result, player)
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    emitRoom(room)
    scheduleBotTurn(code)
    return
  }

  if (!room.dice) {
    rollForCurrentPlayer(room)
    emitRoom(room)
    scheduleBotTurn(code)
    return
  }

  if (!room.developmentCardPlayedThisTurn) {
    const card = chooseBotDevelopmentCard(room, player)
    if (card) {
      const result = playDevelopmentCard(room, player, card.id, getBotCardChoice(room, player, card))
      if (!result.ok) {
        console.error(`AI development card failed in room ${code}: ${result.error}`)
        return
      }
      addLog(room, `${player.name} разыграл карту развития`)
      emitRoom(room)
      scheduleBotTurn(code)
      return
    }
  }

  const moves = getLegalMoves(room)
  let result
  if (room.freeRoadsPlayerId === botId && room.freeRoadsRemaining > 0 && moves.roads.length > 0) {
    result = placeRoad(room, player, chooseBotRoad(room, player.id, moves.roads))
    if (result.ok) addLog(room, `${player.name} построил бесплатную дорогу`)
  } else if (moves.cities.length > 0) {
    result = placeCity(room, player, chooseBotSettlement(room, player.id, moves.cities))
    if (result.ok) addLog(room, `${player.name} улучшил поселение до города`)
  } else if (moves.settlements.length > 0) {
    result = placeSettlement(room, player, chooseBotSettlement(room, player.id, moves.settlements))
    if (result.ok) addLog(room, `${player.name} построил поселение`)
  } else if (moves.roads.length > 0) {
    result = placeRoad(room, player, chooseBotRoad(room, player.id, moves.roads))
    if (result.ok) addLog(room, `${player.name} построил дорогу`)
  }

  if (!result) {
    const exchange = findBotBankTrade(room, player)
    if (exchange) {
      const tradeResult = tradeWithBank(room, player, exchange.giveResource, exchange.receiveResource)
      if (!tradeResult.ok) {
        console.error(`AI bank trade failed in room ${code}: ${tradeResult.error}`)
        return
      }
      addLog(room, `${player.name} обменял ${tradeResult.rate} ресурса на 1 в банке`)
      emitRoom(room)
      scheduleBotTurn(code)
      return
    }
  }

  if (!result && room.developmentDeck.length > 0) {
    const purchase = buyDevelopmentCard(room, player)
    if (purchase.ok) {
      addLog(room, `${player.name} купил карту развития`)
      if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
      emitRoom(room)
      scheduleBotTurn(code)
      return
    }
  }

  if (result?.ok) {
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    emitRoom(room)
    scheduleBotTurn(code)
  } else {
    advanceTurn(room)
  }
}

function scheduleBotTurn(code) {
  const room = rooms.get(code)
  if (!room || !['setup', 'playing', 'specialBuild'].includes(room.phase)) return
  const actorId = room.robberStep === 'discard'
    ? room.pendingDiscards[0]?.playerId
    : room.players[room.currentPlayer]?.id
  const player = room.players.find((candidate) => candidate.id === actorId)
  if (!player?.isBot) return

  clearTimeout(botTimers.get(code))
  const timer = setTimeout(() => {
    botTimers.delete(code)
    runBotTurn(code, actorId)
  }, 900)
  botTimers.set(code, timer)
}

function fail(callback, error) {
  callback?.({ ok: false, error })
}

function offlinePlayerTimerKey(code, accountId) {
  return `${code}:${accountId}`
}

function clearOfflinePlayerTimer(code, accountId) {
  if (!accountId) return
  const key = offlinePlayerTimerKey(code, accountId)
  clearTimeout(offlinePlayerTimers.get(key))
  offlinePlayerTimers.delete(key)
}

function removePlayerFromRoom(code, playerId) {
  const room = rooms.get(code)
  const index = room?.players.findIndex((player) => player.id === playerId) ?? -1
  if (!room || index < 0) return

  const wasCurrentPlayer = index === room.currentPlayer
  const [player] = room.players.splice(index, 1)
  clearOfflinePlayerTimer(code, player.accountId)
  addLog(room, `${player.name} покинул игру`)
  if (room.tradeOffer?.proposerId === player.id || room.tradeOffer?.targetId === player.id) {
    room.tradeOffer = null
  }

  if (room.players.length === 0) {
    clearTimeout(botTimers.get(code))
    botTimers.delete(code)
    for (const [timerKey, timer] of offlinePlayerTimers) {
      if (!timerKey.startsWith(`${code}:`)) continue
      clearTimeout(timer)
      offlinePlayerTimers.delete(timerKey)
    }
    rooms.delete(code)
    return
  }

  let turnWasPassed = false
  if (room.phase === 'setup') {
    room.settlements = []
    room.cities = []
    room.roads = []
    for (const remainingPlayer of room.players) {
      remainingPlayer.resources = emptyResources()
      remainingPlayer.achievementProgress = createAchievementProgress()
    }
    if (room.players.length >= 2) {
      beginInitialSetup(room)
      addLog(room, 'Игрок покинул комнату. Начальная расстановка началась заново')
    } else {
      room.phase = 'lobby'
      room.setupOrder = []
      room.setupCursor = 0
      room.setupStep = null
      room.setupSettlementVertexId = null
    }
  } else {
    room.settlements = room.settlements.filter((settlement) => settlement.playerId !== player.id)
    room.cities = room.cities.filter((city) => city.playerId !== player.id)
    room.roads = room.roads.filter((road) => road.playerId !== player.id)
    room.pendingDiscards = room.pendingDiscards.filter((discard) => discard.playerId !== player.id)
    if (room.freeRoadsPlayerId === player.id) {
      room.freeRoadsPlayerId = null
      room.freeRoadsRemaining = 0
    }
    if (room.phase === 'specialBuild') {
      room.specialBuildQueue = room.specialBuildQueue.filter((queuedPlayerId) => queuedPlayerId !== player.id)
      if (room.specialBuildNextPlayerId === player.id) {
        room.specialBuildNextPlayerId = room.specialBuildQueue[0] ?? room.players[index % room.players.length]?.id
      }
      if (room.specialBuildQueue.length === 0) {
        completeSpecialBuild(room)
      } else {
        room.currentPlayer = room.players.findIndex((candidate) => candidate.id === room.specialBuildQueue[0])
      }
    } else {
      if (index < room.currentPlayer) room.currentPlayer -= 1
      else room.currentPlayer %= room.players.length
      if (wasCurrentPlayer && room.robberStep !== 'discard' && room.maxPlayers > 4) {
        room.dice = null
        room.robberStep = null
        room.developmentCardPlayedThisTurn = false
        const playerOrder = room.players.map((_, offset) => (
          room.players[(room.currentPlayer + offset) % room.players.length].id
        ))
        beginSpecialBuild(room, playerOrder)
      } else if (wasCurrentPlayer && room.robberStep !== 'discard') {
        room.dice = null
        room.robberStep = null
        room.turnNumber += 1
        room.developmentCardPlayedThisTurn = false
        turnWasPassed = true
      } else if (room.robberStep === 'discard' && room.pendingDiscards.length === 0) {
        room.robberStep = 'move'
      }
      if (room.robberStep === 'steal' && getLegalMoves(room).robberVictims.length === 0) room.robberStep = null
    }
  }

  updateAchievementHolders(room)
  const currentPlayer = room.players[room.currentPlayer]
  if (turnWasPassed && checkForWinnerAtTurnStart(room)) {
    addLog(room, `${currentPlayer.name} победил при передаче хода!`)
  }
  emitRoom(room)
  scheduleBotTurn(code)
}

function scheduleOfflinePlayerRemoval(code, player) {
  const key = offlinePlayerTimerKey(code, player.accountId)
  clearTimeout(offlinePlayerTimers.get(key))
  const timer = setTimeout(() => {
    offlinePlayerTimers.delete(key)
    const room = rooms.get(code)
    const offlinePlayer = room?.players.find((candidate) => candidate.accountId === player.accountId)
    if (offlinePlayer && !offlinePlayer.connected) removePlayerFromRoom(code, offlinePlayer.id)
  }, offlineGracePeriodMs)
  offlinePlayerTimers.set(key, timer)
}

io.use(async (socket, next) => {
  try {
    const account = await authService.getUserForToken(getSessionToken(socket.handshake.headers.cookie))
    if (!account) return next(new Error('Войдите в аккаунт'))
    socket.data.account = account
    next()
  } catch (error) {
    next(error)
  }
})

io.on('connection', (socket) => {
  socket.on('room:resume', ({ code }, callback) => {
    const roomCode = typeof code === 'string' ? code.trim().toUpperCase() : ''
    const room = rooms.get(roomCode)
    if (!room) return fail(callback, 'Комната больше недоступна')

    const player = room.players.find((candidate) => candidate.accountId === socket.data.account.id)
    if (!player) return fail(callback, 'Ваш игрок больше не найден в этой комнате')

    const previousId = player.id
    clearOfflinePlayerTimer(roomCode, player.accountId)
    replacePlayerId(room, previousId, socket.id)
    player.id = socket.id
    player.connected = true
    socket.join(roomCode)

    if (previousId !== socket.id) {
      io.sockets.sockets.get(previousId)?.disconnect(true)
    }

    addLog(room, `${player.name} вернулся в игру`)
    emitRoom(room)
    callback?.({ ok: true, code: roomCode, room: publicRoom(room, socket.id), playerId: socket.id })
    scheduleBotTurn(roomCode)
  })

  socket.on('room:create', (payload, callback) => {
    const playerCount = payload?.playerCount
    if (payload?.mode !== 'classic') return fail(callback, 'Выберите режим «Классика»')
    if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > maxPlayers) {
      return fail(callback, 'Выберите число игроков от 2 до 6')
    }
    const code = Math.random().toString(36).slice(2, 7).toUpperCase()
    const room = createRoom(code, playerCount)
    const player = createPlayer(socket.id, socket.data.account.username, getAvailableColor(room))
    player.accountId = socket.data.account.id
    room.players.push(player)
    rooms.set(code, room)
    socket.join(code)
    callback?.({ ok: true, code, room: publicRoom(room, socket.id), playerId: socket.id })
  })

  socket.on('room:join', ({ code }, callback) => {
    const roomCode = code.trim().toUpperCase()
    const room = rooms.get(roomCode)
    if (!room) return fail(callback, 'Комната не найдена')
    if (room.players.length >= room.maxPlayers) return fail(callback, 'Комната заполнена')
    if (room.phase !== 'lobby') return fail(callback, 'Игра уже началась')

    const player = createPlayer(socket.id, socket.data.account.username, getAvailableColor(room))
    player.accountId = socket.data.account.id
    room.players.push(player)
    socket.join(roomCode)
    addLog(room, `${player.name} присоединился`)
    emitRoom(room)
    callback?.({ ok: true, code: roomCode, room: publicRoom(room, socket.id), playerId: socket.id })
  })

  socket.on('room:setColor', ({ code, color }, callback) => {
    const room = rooms.get(code)
    if (!room || room.phase !== 'lobby') return fail(callback, 'Цвет можно выбрать только до начала игры')

    const player = room.players.find((candidate) => candidate.id === socket.id)
    if (!player) return fail(callback, 'Вы не состоите в этой комнате')
    if (!playerColors.some((candidate) => candidate.value === color)) return fail(callback, 'Выберите цвет из списка')
    if (room.players.some((candidate) => candidate.id !== player.id && candidate.color === color)) {
      return fail(callback, 'Этот цвет уже выбрал другой игрок')
    }

    player.color = color
    emitRoom(room)
    callback?.({ ok: true })
  })

  socket.on('room:addBot', ({ code }) => {
    const room = rooms.get(code)
    if (!room || room.phase !== 'lobby' || room.players[0]?.id !== socket.id || room.players.length >= room.maxPlayers) return

    const botCount = room.players.filter((player) => player.isBot).length
    room.players.push(createPlayer(`bot-${code}-${botCount + 1}`, `ИИ ${botCount + 1}`, getAvailableColor(room), true))
    addLog(room, `${room.players[room.players.length - 1].name} присоединился`)
    emitRoom(room)
  })

  socket.on('game:start', ({ code }) => {
    const room = rooms.get(code)
    if (!room || room.phase !== 'lobby' || room.players[0]?.id !== socket.id || room.players.length !== room.maxPlayers) return
    room.matchPlayerCount = room.players.length
    beginInitialSetup(room)
    addLog(room, `Начальная расстановка: ${room.players[room.currentPlayer].name} ставит поселение`)
    emitRoom(room)
    scheduleBotTurn(code)
  })

  socket.on('game:placeSettlement', async ({ code, vertexId }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || !player || player.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const wasSpecialBuild = room.phase === 'specialBuild'
    const result = placeSettlement(room, player, vertexId)
    if (!result.ok) return fail(callback, result.error)
    player.achievementProgress.settlementsBuilt += 1
    if (player.achievementProgress.settlementsBuilt >= 5) await awardAchievements(player, ['five-settlements'])
    addLog(room, `${player.name} поставил ${room.phase === 'setup' ? 'начальное ' : ''}поселение`)
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    else if (room.phase === 'setup') addLog(room, `${player.name}: теперь проложите дорогу от поселения`)
    if (wasSpecialBuild && room.phase === 'specialBuild') advanceSpecialBuild(room)
    else emitRoom(room)
    callback?.({ ok: true })
    if (!wasSpecialBuild) scheduleBotTurn(code)
  })

  socket.on('game:placeCity', async ({ code, vertexId }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || !player || player.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const wasSpecialBuild = room.phase === 'specialBuild'
    const result = placeCity(room, player, vertexId)
    if (!result.ok) return fail(callback, result.error)
    player.achievementProgress.citiesBuilt += 1
    const cityAchievementIds = []
    if (player.achievementProgress.citiesBuilt >= 4) cityAchievementIds.push('four-cities')
    if (player.achievementProgress.yearOfPlentyCityTurn === room.turnNumber) {
      player.achievementProgress.cityFromNothing = true
      cityAchievementIds.push('city-from-nothing')
    }
    if (cityAchievementIds.length > 0) await awardAchievements(player, cityAchievementIds)
    addLog(room, `${player.name} улучшил поселение до города`)
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    if (wasSpecialBuild && room.phase === 'specialBuild') advanceSpecialBuild(room)
    else emitRoom(room)
    callback?.({ ok: true })
    if (!wasSpecialBuild) scheduleBotTurn(code)
  })

  socket.on('game:placeRoad', ({ code, edgeId }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || !player || player.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const wasSetup = room.phase === 'setup'
    const wasSpecialBuild = room.phase === 'specialBuild'
    const wasFree = room.freeRoadsPlayerId === player.id && room.freeRoadsRemaining > 0
    const result = placeRoad(room, player, edgeId)
    if (!result.ok) return fail(callback, result.error)
    const progress = player.achievementProgress
    const roadLength = getLongestRoadLength(room, player.id)
    progress.maxRoadLength = Math.max(progress.maxRoadLength, roadLength)
    const roadAchievements = []
    if (progress.maxRoadLength >= 10) roadAchievements.push('ten-road')
    if (wasFree && progress.roadBuildingTurn === room.turnNumber) {
      progress.freeRoadsBuiltForCard += 1
      if (progress.freeRoadsBuiltForCard >= 2) {
        progress.twoRoadsAtOnce = true
        roadAchievements.push('two-roads-at-once')
      }
    }
    if (roadAchievements.length > 0) void awardAchievements(player, roadAchievements)
    addLog(room, `${player.name} построил ${wasSetup ? 'начальную ' : wasFree ? 'бесплатную ' : ''}дорогу`)
    if (wasSetup && room.phase === 'playing') addLog(room, 'Начальная расстановка завершена. Ходит первый игрок')
    else if (wasSetup) addLog(room, `Начальная расстановка: ${room.players[room.currentPlayer].name} ставит поселение`)
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    if (wasSpecialBuild && room.phase === 'specialBuild') advanceSpecialBuild(room)
    else emitRoom(room)
    callback?.({ ok: true })
    if (!wasSpecialBuild) scheduleBotTurn(code)
  })

  socket.on('game:roll', ({ code }, callback) => {
    const room = rooms.get(code)
    if (!room || room.phase !== 'playing' || room.dice) return fail(callback, 'Сейчас нельзя бросить кубики')
    if (room.players[room.currentPlayer]?.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')
    rollForCurrentPlayer(room)
    emitRoom(room)
    callback?.({ ok: true })
    scheduleBotTurn(code)
  })

  socket.on('game:buyDevelopmentCard', ({ code }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || !player || player.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const wasSpecialBuild = room.phase === 'specialBuild'
    const result = buyDevelopmentCard(room, player)
    if (!result.ok) return fail(callback, result.error)
    if (result.card.type === 'victoryPoint' && getPublicPlayerScore(room, player.id) === 9) {
      player.achievementProgress.boughtVictoryPointAtNine = true
    }
    addLog(room, `${player.name} купил карту развития`)
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    if (wasSpecialBuild && room.phase === 'specialBuild') advanceSpecialBuild(room)
    else emitRoom(room)
    callback?.({ ok: true })
    if (!wasSpecialBuild) scheduleBotTurn(code)
  })

  socket.on('game:playDevelopmentCard', ({ code, cardId, choice }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || !player || player.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const couldAffordCity = canAffordCity(player)
    const monopolyGain = choice?.resource && resourceTypes.includes(choice.resource)
      ? room.players
        .filter((candidate) => candidate.id !== player.id)
        .reduce((total, candidate) => total + candidate.resources[choice.resource], 0)
      : 0
    const result = playDevelopmentCard(room, player, cardId, choice)
    if (!result.ok) return fail(callback, result.error)
    const progress = player.achievementProgress
    if (!progress.playedDevelopmentTypes.includes(result.card.type)) {
      progress.playedDevelopmentTypes.push(result.card.type)
    }
    const cardAchievements = []
    if (result.card.type === 'yearOfPlenty' && !couldAffordCity && canAffordCity(player)) {
      progress.yearOfPlentyCityTurn = room.turnNumber
    }
    if (result.card.type === 'roadBuilding') {
      progress.roadBuildingTurn = room.turnNumber
      progress.freeRoadsBuiltForCard = 0
    }
    if (result.card.type === 'monopoly') {
      progress.maxMonopolyGain = Math.max(progress.maxMonopolyGain, monopolyGain)
      if (monopolyGain >= 5) cardAchievements.push('monopoly-five')
    }
    if (['knight', 'roadBuilding', 'yearOfPlenty', 'monopoly']
      .every((type) => progress.playedDevelopmentTypes.includes(type))) {
      cardAchievements.push('development-deck')
    }
    if (cardAchievements.length > 0) void awardAchievements(player, cardAchievements)
    if (result.card.type === 'knight') addLog(room, `${player.name} разыграл рыцаря. Переместите разбойника`)
    else if (result.card.type === 'roadBuilding') addLog(room, `${player.name} разыграл строительство дорог`)
    else if (result.card.type === 'yearOfPlenty') addLog(room, `${player.name} получил два ресурса из банка`)
    else if (result.card.type === 'monopoly') addLog(room, `${player.name} разыграл монополию`)
    emitRoom(room)
    callback?.({ ok: true })
    scheduleBotTurn(code)
  })

  socket.on('game:bankTrade', ({ code, giveResource, receiveResource }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || !player || player.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const result = tradeWithBank(room, player, giveResource, receiveResource)
    if (!result.ok) return fail(callback, result.error)
    if (result.rate === 2) {
      player.achievementProgress.bankTwoToOneTrades += 1
      if (player.achievementProgress.bankTwoToOneTrades >= 5) {
        void awardAchievements(player, ['port-master'])
      }
    }
    addLog(room, `${player.name} обменял ${result.rate} ресурса на 1 в банке`)
    emitRoom(room)
    callback?.({ ok: true })
    scheduleBotTurn(code)
  })

  socket.on('game:offerTrade', async ({ code, targetId, giveResource, giveAmount, receiveResource, receiveAmount }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || !player || player.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const result = createTradeOffer(room, player, targetId, giveResource, giveAmount, receiveResource, receiveAmount)
    if (!result.ok) return fail(callback, result.error)

    const target = room.players.find((candidate) => candidate.id === targetId)
    if (target.isBot) {
      const accepted = shouldAcceptBotTrade(room, target, player)
      const response = accepted
        ? acceptTradeOffer(room, target)
        : rejectTradeOffer(room, target)
      if (!response.ok) return fail(callback, response.error)
      if (accepted) await recordCompletedTrade(room, player, target)
      addLog(room, accepted
        ? `${target.name} принял предложение обмена`
        : `${target.name} отклонил предложение обмена`)
    } else {
      addLog(room, `${player.name} предложил обмен игроку ${target.name}`)
    }
    emitRoom(room)
    callback?.({ ok: true })
  })

  socket.on('game:acceptTrade', async ({ code }, callback) => {
    const room = rooms.get(code)
    const player = room?.players.find((candidate) => candidate.id === socket.id)
    if (!room || !player) return fail(callback, 'Игрок не найден')
    const result = acceptTradeOffer(room, player)
    if (!result.ok) return fail(callback, result.error)

    const proposer = room.players.find((candidate) => candidate.id === result.offer.proposerId)
    await recordCompletedTrade(room, proposer, player)
    addLog(room, `${player.name} принял предложение обмена от ${proposer?.name}`)
    emitRoom(room)
    callback?.({ ok: true })
  })

  socket.on('game:rejectTrade', ({ code }, callback) => {
    const room = rooms.get(code)
    const player = room?.players.find((candidate) => candidate.id === socket.id)
    if (!room || !player) return fail(callback, 'Игрок не найден')
    const result = rejectTradeOffer(room, player)
    if (!result.ok) return fail(callback, result.error)
    addLog(room, `${player.name} отклонил предложение обмена`)
    emitRoom(room)
    callback?.({ ok: true })
  })

  socket.on('game:cancelTrade', ({ code }, callback) => {
    const room = rooms.get(code)
    const player = room?.players.find((candidate) => candidate.id === socket.id)
    if (!room || !player) return fail(callback, 'Игрок не найден')
    const result = cancelTradeOffer(room, player)
    if (!result.ok) return fail(callback, result.error)
    addLog(room, `${player.name} отменил предложение обмена`)
    emitRoom(room)
    callback?.({ ok: true })
  })

  socket.on('game:discardResources', ({ code, resources }, callback) => {
    const room = rooms.get(code)
    if (!room) return fail(callback, 'Комната не найдена')
    const result = discardResources(room, socket.id, resources)
    if (!result.ok) return fail(callback, result.error)
    const player = room.players.find((candidate) => candidate.id === socket.id)
    if (result.count >= 5) player.achievementProgress.discardedFiveOnSeven = true
    addLog(room, `${player.name} сбросил ${result.count} ресурсов`)
    if (room.robberStep === 'move') addLog(room, `${room.players[room.currentPlayer].name}: переместите разбойника`)
    emitRoom(room)
    callback?.({ ok: true })
    scheduleBotTurn(code)
  })

  socket.on('game:moveRobber', ({ code, hexId }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || room.phase !== 'playing' || player?.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const result = moveRobber(room, player, hexId)
    if (!result.ok) return fail(callback, result.error)
    addLog(room, `${player.name} переместил разбойника`)
    addStealLog(room, result, player)
    if (result.victims) addLog(room, 'Выберите игрока, у которого украсть ресурс')
    else if (!result.victimId) addLog(room, 'На этой клетке нет ресурсов для кражи')
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    emitRoom(room)
    callback?.({ ok: true })
    scheduleBotTurn(code)
  })

  socket.on('game:steal', ({ code, victimId }, callback) => {
    const room = rooms.get(code)
    const player = room?.players[room.currentPlayer]
    if (!room || room.phase !== 'playing' || player?.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')

    const result = stealResource(room, player, victimId)
    if (!result.ok) return fail(callback, result.error)
    addStealLog(room, result, player)
    if (room.phase === 'finished') addLog(room, `${player.name} победил!`)
    emitRoom(room)
    callback?.({ ok: true })
    scheduleBotTurn(code)
  })

  socket.on('game:endTurn', ({ code }, callback) => {
    const room = rooms.get(code)
    if (!room || room.phase !== 'playing' || !room.dice || room.robberStep) return fail(callback, 'Сначала завершите действия с разбойником и бросьте кубики')
    if (room.players[room.currentPlayer]?.id !== socket.id) return fail(callback, 'Сейчас не ваш ход')
    if (room.tradeOffer) return fail(callback, 'Сначала завершите или отмените обмен')
    advanceTurn(room)
    callback?.({ ok: true })
  })

  socket.on('game:endSpecialBuild', ({ code }, callback) => {
    const room = rooms.get(code)
    if (!room || room.phase !== 'specialBuild') return fail(callback, 'Сейчас нет фазы строительства')
    if (room.players[room.currentPlayer]?.id !== socket.id) return fail(callback, 'Сейчас не ваша очередь строить')
    advanceSpecialBuild(room)
    callback?.({ ok: true })
  })

  socket.on('disconnect', (reason) => {
    for (const [code, room] of rooms) {
      const player = room.players.find((candidate) => candidate.id === socket.id)
      if (!player) continue
      if (reason === 'client namespace disconnect') {
        removePlayerFromRoom(code, player.id)
        continue
      }

      player.connected = false
      addLog(room, `${player.name} временно отключился. Вернуться можно в течение 5 минут`)
      emitRoom(room)
      scheduleOfflinePlayerRemoval(code, player)
    }
  })
})

const port = Number(process.env.PORT) || 3001
httpServer.listen(port, () => {
  console.log(`Catan server listening on http://localhost:${port}`)
})

function shutdown() {
  io.close(() => {
    authService.close().catch((error) => {
      console.error('Failed to close account storage', error)
      process.exitCode = 1
    })
  })
}

process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
