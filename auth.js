import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { promisify } from 'node:util'
import pg from 'pg'
import { achievements } from './achievements.js'

const scrypt = promisify(scryptCallback)
const usernamePattern = /^[\p{L}\p{N}_ -]+$/u
const passwordKeyLength = 64

export const sessionCookieName = 'islands_session'
export const sessionDurationMs = 30 * 24 * 60 * 60 * 1000

export class AuthError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'AuthError'
    this.status = status
  }
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    achievements: user.achievements ?? [],
    stats: {
      gamesPlayed: user.stats?.gamesPlayed ?? 0,
      wins: user.stats?.wins ?? 0,
    },
  }
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('hex')
}

function constantTimeHexEqual(first, second) {
  if (typeof first !== 'string' || typeof second !== 'string') return false
  const firstBuffer = Buffer.from(first, 'hex')
  const secondBuffer = Buffer.from(second, 'hex')
  return firstBuffer.length === secondBuffer.length && firstBuffer.length > 0 && timingSafeEqual(firstBuffer, secondBuffer)
}

function validateCredentials(username, password) {
  if (typeof username !== 'string') throw new AuthError('Введите имя аккаунта')
  const normalizedUsername = username.normalize('NFKC').trim()
  const nameLength = Array.from(normalizedUsername).length
  if (nameLength < 3 || nameLength > 16 || !usernamePattern.test(normalizedUsername)) {
    throw new AuthError('Имя должно содержать 3–16 букв, цифр, пробелов, дефисов или подчёркиваний')
  }
  if (typeof password !== 'string' || Array.from(password).length < 8 || Buffer.byteLength(password, 'utf8') > 128) {
    throw new AuthError('Пароль должен содержать не менее 8 символов и не более 128 байт')
  }
  return { username: normalizedUsername, usernameKey: normalizedUsername.toLowerCase(), password }
}

export function createAuthService(storagePath, { databaseUrl = process.env.DATABASE_URL, pool: providedPool } = {}) {
  let store = { users: [], sessions: [] }
  let saveQueue = Promise.resolve()
  const pool = providedPool ?? (databaseUrl
    ? new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 10000 })
    : null)

  async function loadFileStore() {
    try {
      const savedStore = JSON.parse(await readFile(storagePath, 'utf8'))
      if (!Array.isArray(savedStore.users) || !Array.isArray(savedStore.sessions)) {
        throw new Error('Account store has an invalid structure')
      }
      return savedStore
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }

  function persist() {
    const snapshot = JSON.stringify(store, null, 2)
    const nextSave = saveQueue.catch(() => {}).then(async () => {
      if (pool) {
        await pool.query(
          `INSERT INTO islands_auth_store (id, data)
           VALUES (1, $1::jsonb)
           ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
          [snapshot],
        )
        return
      }
      await mkdir(dirname(storagePath), { recursive: true })
      const temporaryPath = `${storagePath}.${randomUUID()}.tmp`
      await writeFile(temporaryPath, snapshot, { mode: 0o600 })
      await rename(temporaryPath, storagePath)
    })
    saveQueue = nextSave
    return nextSave
  }

  async function createSession(user) {
    const token = randomBytes(32).toString('base64url')
    const session = {
      tokenHash: tokenDigest(token),
      userId: user.id,
      expiresAt: Date.now() + sessionDurationMs,
    }
    store.sessions.push(session)
    try {
      await persist()
    } catch (error) {
      store.sessions = store.sessions.filter((candidate) => candidate !== session)
      throw error
    }
    return { user: publicUser(user), token }
  }

  return {
    async initialize() {
      if (pool) {
        await pool.query(
          `CREATE TABLE IF NOT EXISTS islands_auth_store (
            id SMALLINT PRIMARY KEY CHECK (id = 1),
            data JSONB NOT NULL
          )`,
        )
        const result = await pool.query('SELECT data FROM islands_auth_store WHERE id = 1')
        if (result.rows.length > 0) {
          const savedStore = result.rows[0].data
          if (!savedStore || !Array.isArray(savedStore.users) || !Array.isArray(savedStore.sessions)) {
            throw new Error('Account store has an invalid structure')
          }
          store = savedStore
        } else {
          store = await loadFileStore() ?? { users: [], sessions: [] }
          await persist()
        }
      } else {
        const savedStore = await loadFileStore()
        store = savedStore ?? { users: [], sessions: [] }
        if (!savedStore) await persist()
      }

      let accountsMigrated = false
      const knownIds = new Set(achievements.map((achievement) => achievement.id))
      store.users = store.users.map((user) => {
        const validAchievements = Array.isArray(user.achievements)
          ? user.achievements.filter((id) => knownIds.has(id))
          : []
        const requiresMigration = !Array.isArray(user.achievements)
          || validAchievements.length !== user.achievements.length
          || !user.stats
          || !Array.isArray(user.completedGameIds)
        if (!requiresMigration) return user
        accountsMigrated = true
        return {
          ...user,
          achievements: validAchievements,
          stats: user.stats ?? { gamesPlayed: 0, wins: 0 },
          completedGameIds: user.completedGameIds ?? [],
        }
      })
      const activeSessions = store.sessions.filter((session) => session.expiresAt > Date.now())
      if (activeSessions.length !== store.sessions.length || accountsMigrated) {
        store.sessions = activeSessions
        await persist()
      }
    },

    async register(username, password) {
      const credentials = validateCredentials(username, password)
      if (store.users.some((user) => user.usernameKey === credentials.usernameKey)) {
        throw new AuthError('Это имя аккаунта уже занято', 409)
      }

      const salt = randomBytes(16)
      const passwordHash = await scrypt(credentials.password, salt, passwordKeyLength)
      const user = {
        id: randomUUID(),
        username: credentials.username,
        usernameKey: credentials.usernameKey,
        salt: salt.toString('hex'),
        passwordHash: passwordHash.toString('hex'),
        createdAt: new Date().toISOString(),
        achievements: [],
        stats: { gamesPlayed: 0, wins: 0 },
        completedGameIds: [],
      }
      const token = randomBytes(32).toString('base64url')
      const session = {
        tokenHash: tokenDigest(token),
        userId: user.id,
        expiresAt: Date.now() + sessionDurationMs,
      }
      store.users.push(user)
      store.sessions.push(session)
      try {
        await persist()
        return { user: publicUser(user), token }
      } catch (error) {
        store.users = store.users.filter((candidate) => candidate.id !== user.id)
        store.sessions = store.sessions.filter((candidate) => candidate !== session)
        throw error
      }
    },

    async login(username, password) {
      const normalizedUsername = typeof username === 'string'
        ? username.normalize('NFKC').trim().toLowerCase()
        : ''
      const user = store.users.find((candidate) => candidate.usernameKey === normalizedUsername)
      if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 128) {
        throw new AuthError('Неверное имя аккаунта или пароль', 401)
      }

      const salt = user ? Buffer.from(user.salt, 'hex') : Buffer.alloc(16, 0x5a)
      const expectedHash = user ? Buffer.from(user.passwordHash, 'hex') : Buffer.alloc(passwordKeyLength)
      const actualHash = await scrypt(password, salt, passwordKeyLength)
      const passwordMatches = expectedHash.length === actualHash.length && timingSafeEqual(expectedHash, actualHash)
      if (!user || !passwordMatches) {
        throw new AuthError('Неверное имя аккаунта или пароль', 401)
      }

      return createSession(user)
    },

    async getUserForToken(token) {
      if (typeof token !== 'string' || token.length > 128) return null
      const activeSessions = store.sessions.filter((session) => session.expiresAt > Date.now())
      if (activeSessions.length !== store.sessions.length) {
        store.sessions = activeSessions
        await persist()
      }

      const digest = tokenDigest(token)
      const session = store.sessions.find((candidate) => constantTimeHexEqual(candidate.tokenHash, digest))
      const user = session && store.users.find((candidate) => candidate.id === session.userId)
      return user ? publicUser(user) : null
    },

    async awardAchievements(userId, achievementIds) {
      const user = store.users.find((candidate) => candidate.id === userId)
      if (!user) throw new AuthError('Аккаунт не найден', 404)
      const knownIds = new Set(achievements.map((achievement) => achievement.id))
      const newIds = [...new Set(achievementIds)]
        .filter((id) => knownIds.has(id) && !user.achievements.includes(id))
      if (newIds.length === 0) return { user: publicUser(user), unlocked: [] }

      const previousAchievements = user.achievements
      user.achievements = [...previousAchievements, ...newIds]
      try {
        await persist()
      } catch (error) {
        user.achievements = previousAchievements
        throw error
      }
      return { user: publicUser(user), unlocked: newIds }
    },

    async recordGame(userId, gameId, result) {
      const user = store.users.find((candidate) => candidate.id === userId)
      if (!user) throw new AuthError('Аккаунт не найден', 404)
      if (user.completedGameIds.includes(gameId)) return { user: publicUser(user), unlocked: [] }
      if (typeof gameId !== 'string' || !gameId) throw new TypeError('A game ID is required')

      const previousStats = user.stats
      const previousAchievements = user.achievements
      const previousCompletedGames = user.completedGameIds
      const stats = {
        gamesPlayed: (previousStats?.gamesPlayed ?? 0) + 1,
        wins: (previousStats?.wins ?? 0) + Number(result.won),
      }
      const eligibleIds = []
      if (result.won) {
        eligibleIds.push('first-win')
        if ((result.citiesBuilt ?? result.cities ?? 0) === 0) eligibleIds.push('no-cities-win')
        if ((result.citiesBuilt ?? result.cities ?? 0) >= 4) eligibleIds.push('four-cities-win')
        if (result.boughtVictoryPointAtNine) eligibleIds.push('victory-point-at-nine')
        if (result.publicScore === 10 && (result.victoryPointCards ?? 0) === 0) eligibleIds.push('open-score-win')
        if ((result.turnStartDeficit ?? 0) >= 3) eligibleIds.push('comeback-win')
        if (result.discardedFiveOnSeven) eligibleIds.push('storm-survivor')
        if ((result.knights ?? 0) === 0) eligibleIds.push('no-knights-win')
        if (result.longestRoad) eligibleIds.push('longest-road-win')
        if (result.longestRoad && result.largestArmy) eligibleIds.push('double-crown')
      }
      if (stats.wins >= 5) eligibleIds.push('five-wins')
      if ((result.settlementsBuilt ?? result.settlements ?? 0) >= 5) eligibleIds.push('five-settlements')
      if ((result.citiesBuilt ?? result.cities ?? 0) >= 4) eligibleIds.push('four-cities')
      if ((result.maxRoadLength ?? 0) >= 10) eligibleIds.push('ten-road')
      if ((result.knights ?? 0) >= 7 && result.largestArmy) eligibleIds.push('knight-order')
      if (result.playerCount === 4 && (result.tradePartnersCount ?? 0) >= 3) eligibleIds.push('trade-circle')
      if ((result.bankTwoToOneTrades ?? 0) >= 5) eligibleIds.push('port-master')
      if ((result.maxMonopolyGain ?? 0) >= 5) eligibleIds.push('monopoly-five')
      if (result.cityFromNothing) eligibleIds.push('city-from-nothing')
      if (result.twoRoadsAtOnce) eligibleIds.push('two-roads-at-once')
      if (['knight', 'roadBuilding', 'yearOfPlenty', 'monopoly']
        .every((type) => (result.playedDevelopmentTypes ?? []).includes(type))) eligibleIds.push('development-deck')
      if (result.generousRoll) eligibleIds.push('generous-roll')
      if (result.bigHand) eligibleIds.push('big-hand')

      const knownIds = new Set(achievements.map((achievement) => achievement.id))
      const newIds = [...new Set(eligibleIds)]
        .filter((id) => knownIds.has(id) && !user.achievements.includes(id))
      user.stats = stats
      user.achievements = [...user.achievements, ...newIds]
      user.completedGameIds = [...user.completedGameIds, gameId]

      try {
        await persist()
      } catch (error) {
        user.stats = previousStats
        user.achievements = previousAchievements
        user.completedGameIds = previousCompletedGames
        throw error
      }
      return { user: publicUser(user), unlocked: newIds }
    },

    async logout(token) {
      if (typeof token !== 'string' || token.length > 128) return
      const digest = tokenDigest(token)
      const activeSessions = store.sessions.filter((session) => !constantTimeHexEqual(session.tokenHash, digest))
      if (activeSessions.length === store.sessions.length) return

      const previousSessions = store.sessions
      store.sessions = activeSessions
      try {
        await persist()
      } catch (error) {
        store.sessions = previousSessions
        throw error
      }
    },

    async close() {
      await pool?.end()
    },
  }
}
