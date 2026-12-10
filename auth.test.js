import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { achievements } from './achievements.js'
import { createAuthService } from './auth.js'

async function createTemporaryAuth(t) {
  const directory = await mkdtemp(join(tmpdir(), 'islands-auth-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const storagePath = join(directory, 'accounts.json')
  const auth = createAuthService(storagePath)
  await auth.initialize()
  return { auth, storagePath }
}

function createMemoryPostgresPool() {
  let data = null
  return {
    async query(statement, parameters = []) {
      if (statement.includes('CREATE TABLE IF NOT EXISTS islands_auth_store')) return { rows: [] }
      if (statement === 'SELECT data FROM islands_auth_store WHERE id = 1') {
        return { rows: data ? [{ data }] : [] }
      }
      if (statement.includes('INSERT INTO islands_auth_store')) {
        data = JSON.parse(parameters[0])
        return { rows: [] }
      }
      throw new Error(`Unexpected SQL in test: ${statement}`)
    },
    get data() {
      return data
    },
  }
}

test('registers accounts with hashed passwords and persistent sessions', async (t) => {
  const { auth, storagePath } = await createTemporaryAuth(t)
  const registered = await auth.register('Оля', 'надёжный-пароль')

  assert.equal(registered.user.username, 'Оля')
  assert.equal((await auth.getUserForToken(registered.token)).id, registered.user.id)

  const stored = JSON.parse(await readFile(storagePath, 'utf8'))
  assert.equal(stored.users[0].passwordHash.includes('надёжный-пароль'), false)
  assert.equal(stored.sessions.length, 1)

  const restartedAuth = createAuthService(storagePath)
  await restartedAuth.initialize()
  assert.equal((await restartedAuth.getUserForToken(registered.token)).id, registered.user.id)
  assert.equal((await restartedAuth.login('оля', 'надёжный-пароль')).user.id, registered.user.id)
})

test('migrates the local account store and persists sessions in PostgreSQL', async (t) => {
  const { auth: localAuth, storagePath } = await createTemporaryAuth(t)
  const registered = await localAuth.register('Неон', 'надёжный-пароль')
  const pool = createMemoryPostgresPool()
  const auth = createAuthService(storagePath, { pool })
  await auth.initialize()
  assert.equal(pool.data.users[0].username, 'Неон')

  const restartedAuth = createAuthService(storagePath, { pool })
  await restartedAuth.initialize()
  assert.equal((await restartedAuth.getUserForToken(registered.token)).id, registered.user.id)
})

test('rejects duplicate names and invalid passwords', async (t) => {
  const { auth } = await createTemporaryAuth(t)
  await auth.register('Оля', 'надёжный-пароль')

  await assert.rejects(auth.register('оля', 'другой-пароль'), /уже занято/)
  await assert.rejects(auth.register('Оля2', 'коротко'), /не менее 8 символов/)
  await assert.rejects(auth.login('Оля', 'неверный-пароль'), /Неверное имя аккаунта или пароль/)
})

test('logout invalidates the session token', async (t) => {
  const { auth } = await createTemporaryAuth(t)
  const registered = await auth.register('Игрок 1', 'надёжный-пароль')

  await auth.logout(registered.token)

  assert.equal(await auth.getUserForToken(registered.token), null)
})

test('stores earned achievements and counts a finished game only once', async (t) => {
  const { auth } = await createTemporaryAuth(t)
  const registered = await auth.register('Победитель', 'надёжный-пароль')

  const bigHand = await auth.awardAchievements(registered.user.id, ['big-hand'])
  assert.deepEqual(bigHand.unlocked, ['big-hand'])
  assert.deepEqual((await auth.awardAchievements(registered.user.id, ['big-hand'])).unlocked, [])

  const gameResult = {
    won: true,
    settlements: 2,
    cities: 1,
    settlementsBuilt: 5,
    citiesBuilt: 4,
    knights: 7,
    longestRoad: true,
    largestArmy: true,
    publicScore: 10,
    victoryPointCards: 0,
    turnStartDeficit: 3,
    discardedFiveOnSeven: true,
    maxRoadLength: 10,
  }
  const recorded = await auth.recordGame(registered.user.id, 'game-1', gameResult)
  assert.equal(recorded.user.stats.gamesPlayed, 1)
  assert.equal(recorded.user.stats.wins, 1)
  assert.ok(recorded.unlocked.includes('first-win'))
  assert.ok(recorded.unlocked.includes('four-cities-win'))
  assert.ok(recorded.unlocked.includes('open-score-win'))
  assert.ok(recorded.unlocked.includes('double-crown'))
  assert.ok(recorded.unlocked.includes('knight-order'))
  assert.ok(recorded.unlocked.includes('five-settlements'))
  assert.ok(recorded.unlocked.includes('four-cities'))
  assert.ok(recorded.unlocked.includes('ten-road'))

  const duplicate = await auth.recordGame(registered.user.id, 'game-1', gameResult)
  assert.equal(duplicate.user.stats.gamesPlayed, 1)
  assert.equal(duplicate.user.stats.wins, 1)
  assert.deepEqual(duplicate.unlocked, [])
})

test('defines 23 unique achievements and awards match actions even on a loss', async (t) => {
  assert.equal(achievements.length, 23)
  assert.equal(new Set(achievements.map(({ id }) => id)).size, 23)

  const { auth } = await createTemporaryAuth(t)
  const registered = await auth.register('Строитель', 'надёжный-пароль')
  const result = await auth.recordGame(registered.user.id, 'game-actions', {
    won: false,
    settlementsBuilt: 5,
    citiesBuilt: 4,
    maxRoadLength: 10,
    playerCount: 4,
    tradePartnersCount: 3,
    bankTwoToOneTrades: 5,
    maxMonopolyGain: 5,
    cityFromNothing: true,
    twoRoadsAtOnce: true,
    playedDevelopmentTypes: ['knight', 'roadBuilding', 'yearOfPlenty', 'monopoly'],
    generousRoll: true,
    bigHand: true,
  })

  assert.deepEqual(new Set(result.unlocked), new Set([
    'five-settlements',
    'four-cities',
    'ten-road',
    'trade-circle',
    'port-master',
    'monopoly-five',
    'city-from-nothing',
    'two-roads-at-once',
    'development-deck',
    'generous-roll',
    'big-hand',
  ]))
})

test('migrates obsolete achievement IDs while preserving matching progress', async (t) => {
  const { auth, storagePath } = await createTemporaryAuth(t)
  const registered = await auth.register('Старый профиль', 'надёжный-пароль')
  const stored = JSON.parse(await readFile(storagePath, 'utf8'))
  stored.users[0].achievements = ['first-settlement', 'longest-road', 'first-win', 'five-wins']
  await writeFile(storagePath, JSON.stringify(stored))

  const restartedAuth = createAuthService(storagePath)
  await restartedAuth.initialize()

  assert.deepEqual((await restartedAuth.getUserForToken(registered.token)).achievements, ['first-win', 'five-wins'])
})

test('awards win and end-of-game achievements only when their conditions are met', async (t) => {
  const { auth } = await createTemporaryAuth(t)
  const registered = await auth.register('Тактик', 'надёжный-пароль')

  const hiddenVictory = await auth.recordGame(registered.user.id, 'hidden-victory', {
    won: true,
    citiesBuilt: 0,
    publicScore: 9,
    victoryPointCards: 1,
    boughtVictoryPointAtNine: true,
    turnStartDeficit: 3,
    discardedFiveOnSeven: true,
    knights: 0,
    longestRoad: true,
    largestArmy: true,
  })
  for (const id of ['first-win', 'no-cities-win', 'victory-point-at-nine', 'comeback-win', 'storm-survivor', 'no-knights-win', 'longest-road-win', 'double-crown']) {
    assert.ok(hiddenVictory.unlocked.includes(id), `expected ${id}`)
  }

  const openVictory = await auth.recordGame(registered.user.id, 'open-victory', {
    won: true,
    settlementsBuilt: 5,
    citiesBuilt: 4,
    publicScore: 10,
    victoryPointCards: 0,
    knights: 1,
    longestRoad: true,
    largestArmy: false,
  })
  for (const id of ['four-cities-win', 'open-score-win', 'five-settlements', 'four-cities']) {
    assert.ok(openVictory.unlocked.includes(id), `expected ${id}`)
  }
  assert.ok(!openVictory.unlocked.includes('no-cities-win'))
  assert.ok(!openVictory.unlocked.includes('no-knights-win'))

  const armyAtFinish = await auth.recordGame(registered.user.id, 'army-at-finish', {
    won: false,
    knights: 7,
    largestArmy: true,
  })
  assert.deepEqual(armyAtFinish.unlocked, ['knight-order'])
})
