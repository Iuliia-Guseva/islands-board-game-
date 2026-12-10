import { useEffect, useMemo, useState } from 'react'
import { io } from 'socket.io-client'
import { achievements } from '../achievements.js'
import { emptyResources, getBankTradeRate, getPlayerScore, getPublicPlayerScore } from '../gameRules.js'
import { playerColors } from '../playerColors.js'
import './App.css'

const socketUrl = import.meta.env.VITE_SERVER_URL || (
  import.meta.env.DEV ? `http://${window.location.hostname}:3001` : window.location.origin
)
const maxPlayers = playerColors.length
const roomStorageKey = 'islands.roomCode'
const resourceLabels = {
  wood: ['Дерево', 'Д'],
  brick: ['Глина', 'Г'],
  wool: ['Шерсть', 'Ш'],
  grain: ['Зерно', 'З'],
  ore: ['Руда', 'Р'],
}
const developmentCardLabels = {
  knight: ['Рыцарь', 'Переместить разбойника'],
  roadBuilding: ['Строительство дорог', 'До 2 дорог бесплатно'],
  yearOfPlenty: ['Изобилие', 'Выбрать 2 ресурса'],
  monopoly: ['Монополия', 'Забрать ресурс у соперников'],
  victoryPoint: ['Победное очко', 'Засчитывается автоматически'],
}

function getAuthErrorMessage(error, fallback) {
  if (error instanceof TypeError) {
    return 'Сервер входа недоступен. Запустите npm run server в папке проекта и повторите попытку.'
  }
  return error.message || fallback
}

function AuthGate({ onAuthenticate, error, busy, loading }) {
  const [mode, setMode] = useState('register')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [passwordConfirmation, setPasswordConfirmation] = useState('')
  const [formError, setFormError] = useState('')

  const submit = (event) => {
    event.preventDefault()
    if (mode === 'register' && password !== passwordConfirmation) {
      setFormError('Пароли не совпадают')
      return
    }
    setFormError('')
    onAuthenticate(mode, { username, password })
  }

  return (
    <main className="lobby">
      <div className="brand">
        <span className="brand-mark">✦</span>
        <h1>Острова</h1>
        <p>Семейная настольная игра</p>
      </div>
      <form className="lobby-card auth-card" onSubmit={submit}>
        <p className="eyebrow">Аккаунт игрока</p>
        <h2>{loading ? 'Проверяем вход…' : mode === 'register' ? 'Создать аккаунт' : 'Войти в аккаунт'}</h2>
        {!loading && (
          <>
            <label>Имя аккаунта
              <input
                autoComplete="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                minLength="3"
                maxLength="16"
                required
                disabled={busy}
              />
            </label>
            <label>Пароль
              <input
                type="password"
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={mode === 'register' ? '8' : undefined}
                maxLength="128"
                required
                disabled={busy}
              />
            </label>
            {mode === 'register' && (
              <label>Повторите пароль
                <input
                  type="password"
                  autoComplete="new-password"
                  value={passwordConfirmation}
                  onChange={(event) => setPasswordConfirmation(event.target.value)}
                  minLength="8"
                  maxLength="128"
                  required
                  disabled={busy}
                />
              </label>
            )}
            <button className="primary" type="submit" disabled={busy}>
              {busy ? 'Подождите…' : mode === 'register' ? 'Создать аккаунт' : 'Войти'}
            </button>
            <button
              className="auth-switch"
              type="button"
              disabled={busy}
              onClick={() => {
                setMode(mode === 'register' ? 'login' : 'register')
                setFormError('')
              }}
            >
              {mode === 'register' ? 'Уже есть аккаунт? Войти' : 'Впервые здесь? Создать аккаунт'}
            </button>
          </>
        )}
        {(formError || error) && <p className="error">{formError || error}</p>}
      </form>
    </main>
  )
}

function AchievementCenter({ account, onClose }) {
  const unlocked = new Set(account.achievements ?? [])
  const stats = account.stats ?? { gamesPlayed: 0, wins: 0 }

  return (
    <div
      className="achievement-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <section className="achievement-panel" role="dialog" aria-modal="true" aria-labelledby="achievement-title">
        <header className="achievement-panel-header">
          <div>
            <p className="eyebrow">Профиль игрока</p>
            <h2 id="achievement-title">Достижения</h2>
          </div>
          <button className="achievement-close" autoFocus aria-label="Закрыть достижения" onClick={onClose}>×</button>
        </header>
        <p className="achievement-stats">Партий: {stats.gamesPlayed} · Побед: {stats.wins}</p>
        <div className="achievement-list">
          {achievements.map((achievement) => {
            const isUnlocked = unlocked.has(achievement.id)
            const progress = achievement.id === 'five-wins'
              ? `${Math.min(stats.wins, 5)} / 5 побед`
              : achievement.id === 'ten-games'
                ? `${Math.min(stats.gamesPlayed, 10)} / 10 партий`
                : isUnlocked ? 'Получено' : 'Пока не получено'
            return (
              <article className={`achievement-item${isUnlocked ? ' is-unlocked' : ''}`} key={achievement.id}>
                <span className="achievement-item-icon" aria-hidden="true">{achievement.icon}</span>
                <div>
                  <h3>{achievement.title}</h3>
                  <p>{achievement.description}</p>
                  <small>{progress}</small>
                </div>
                {isUnlocked && <span className="achievement-check" aria-label="Получено">✓</span>}
              </article>
            )
          })}
        </div>
      </section>
    </div>
  )
}

function AchievementToast({ achievement, onDismiss }) {
  if (!achievement) return null
  return (
    <aside className="achievement-toast">
      <span className="achievement-toast-icon" aria-hidden="true">{achievement.icon}</span>
      <div className="achievement-toast-message" role="status" aria-live="polite">
        <small>ДОСТИЖЕНИЕ ПОЛУЧЕНО</small>
        <strong>{achievement.title}</strong>
        <span>{achievement.description}</span>
      </div>
      <button className="achievement-toast-close" aria-label="Закрыть уведомление" onClick={onDismiss}>×</button>
    </aside>
  )
}

function Hex({ hex, centerX, centerY }) {
  const x = centerX + hex.q * 48 + hex.r * 24
  const y = centerY + hex.r * 42
  return (
    <g className="hex" transform={`translate(${x} ${y})`}>
      <polygon points="0,-28 24,-14 24,14 0,28 -24,14 -24,-14" className={`terrain ${hex.terrain}`} />
      {hex.terrain === 'desert' && (
        <path d="M0 10V-9M0-3C-7-3-7-8-7-8V-1M0 3C7 3 7-2 7-2V4M-9 11H9" className="cactus" />
      )}
      {hex.number && <circle cx="0" cy="0" r="10" className="number-token" />}
      {hex.number && <text y="4" className="number">{hex.number}</text>}
    </g>
  )
}

function ResourceIcon({ resource, className = 'resource-card-icon', size = 48 }) {
  const icons = {
    wood: (
      <g>
        <path d="M21 27h6v16h-6z" fill="#79502f" />
        <path d="M24 4 12 21h7L8 33h12v5h8v-5h12L29 21h7z" fill="#4f914f" />
        <path d="m24 4-7 10h8l-5 8h9l-5-8h7z" fill="#78b65d" />
      </g>
    ),
    brick: (
      <g>
        <rect x="7" y="9" width="34" height="31" rx="4" fill="#c66b4b" />
        <path d="M8 19h32M8 30h32M18 9v10m13 0v11M14 30v10m14-10v10" fill="none" stroke="#f5d6ad" strokeWidth="2" />
        <path d="M10 12h28" stroke="#e6946d" strokeWidth="2" />
      </g>
    ),
    wool: (
      <g>
        <path d="M12 29c-4-1-5-7-1-9 0-5 7-7 10-3 3-5 11-3 11 2 6-1 9 6 5 10 1 5-6 8-10 5-4 4-11 2-12-2-2 1-4 0-3-3Z" fill="#fffdf3" stroke="#d7ccb2" strokeWidth="2" />
        <path d="M32 23c5-1 8 2 7 6-1 3-4 4-7 3l-2-3z" fill="#805d43" />
        <circle cx="37" cy="27" r="1" fill="#fff" />
        <path d="M17 34v7m9-6v6m8-6v6" stroke="#75543d" strokeWidth="2.5" strokeLinecap="round" />
      </g>
    ),
    grain: (
      <g>
        <path d="M23 43V8" fill="none" stroke="#9b762c" strokeWidth="3" strokeLinecap="round" />
        <path d="M23 19c-7 0-10-4-10-9 6 0 10 3 10 9Zm1 7c7 0 10-4 10-9-6 0-10 3-10 9Zm-1 5c-7 0-10-4-10-9 6 0 10 3 10 9Zm1 5c7 0 10-4 10-9-6 0-10 3-10 9Z" fill="#e0b83f" stroke="#b48b2e" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M18 14 23 19m6 3-5 4m-6 2 5 3m6 2-5 4" stroke="#f7d96c" strokeWidth="1.5" />
      </g>
    ),
    ore: (
      <g>
        <path d="m5 39 9-17 10 17z" fill="#a8b7b6" stroke="#657d83" strokeWidth="2" strokeLinejoin="round" />
        <path d="m17 39 12-29 13 29z" fill="#708b96" stroke="#4f6873" strokeWidth="2" strokeLinejoin="round" />
        <path d="m29 39 9-16 8 16z" fill="#94a7a7" stroke="#657d83" strokeWidth="2" strokeLinejoin="round" />
        <path d="m29 10-1 18 7-5 7 16M14 22l1 17m23-16 1 16" fill="none" stroke="#d5e0dc" strokeWidth="2" />
      </g>
    ),
  }

  return <svg className={className} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">{icons[resource]}</svg>
}

function Lobby({
  account,
  onCreate,
  onJoin,
  onLogout,
  onShowAchievements,
  onCloseAchievements,
  showAchievements,
  achievementToast,
  onDismissAchievement,
  logoutBusy,
  error,
  connected,
  connectionError,
}) {
  const [code, setCode] = useState('')
  const [creatingGame, setCreatingGame] = useState(false)
  const [selectedMode, setSelectedMode] = useState(null)
  const [playerGroup, setPlayerGroup] = useState(null)
  const [playerCount, setPlayerCount] = useState(null)

  const choosePlayerGroup = (group) => {
    setPlayerGroup(group)
    setPlayerCount(null)
  }

  return (
    <main className="lobby">
      <div className="brand">
        <span className="brand-mark">✦</span>
        <h1>Острова</h1>
        <p>Семейная настольная игра</p>
      </div>
      <div className="lobby-card">
        <p className="account-welcome">Вы вошли как <strong>{account.username}</strong></p>
        {creatingGame ? (
          <div className="game-setup">
            <p className="eyebrow">Новая игра</p>
            <h2>Выберите режим</h2>
            <div className="mode-card-grid">
              <button
                className={`mode-card${selectedMode === 'classic' ? ' is-selected' : ''}`}
                type="button"
                onClick={() => setSelectedMode('classic')}
              >
                <strong>Классика</strong>
                <small>Знакомые правила и остров</small>
              </button>
              <button className="mode-card is-unavailable" type="button" disabled>
                <strong>Мореходы</strong>
                <small>В разработке</small>
              </button>
              <button className="mode-card is-unavailable" type="button" disabled>
                <strong>Случайная карта</strong>
                <small>Свободная форма поля · в разработке</small>
              </button>
            </div>
            {selectedMode === 'classic' && (
              <>
                <p className="player-group-title">Количество игроков</p>
                <div className="player-group-options">
                  <button
                    className={playerGroup === 'standard' ? 'is-selected' : ''}
                    type="button"
                    onClick={() => choosePlayerGroup('standard')}
                  >2–4 · стандартное поле</button>
                  <button
                    className={playerGroup === 'expanded' ? 'is-selected' : ''}
                    type="button"
                    onClick={() => choosePlayerGroup('expanded')}
                  >5–6 · расширенное поле</button>
                </div>
                {playerGroup && (
                  <>
                    <p className="player-group-title">Выберите число игроков</p>
                    <div className="player-count-options">
                      {(playerGroup === 'standard' ? [2, 3, 4] : [5, 6]).map((count) => (
                        <button
                          className={playerCount === count ? 'is-selected' : ''}
                          type="button"
                          key={count}
                          aria-pressed={playerCount === count}
                          onClick={() => setPlayerCount(count)}
                        >{count}</button>
                      ))}
                    </div>
                    <button
                      className="primary"
                      type="button"
                      disabled={!connected || !playerCount}
                      onClick={() => onCreate({ mode: selectedMode, playerCount })}
                    >Создать игру{playerCount ? ` на ${playerCount} игроков` : ''}</button>
                  </>
                )}
              </>
            )}
            <button className="auth-switch" type="button" onClick={() => setCreatingGame(false)}>Назад</button>
          </div>
        ) : (
          <>
            <button className="primary" type="button" disabled={!connected} onClick={() => setCreatingGame(true)}>Создать новую игру</button>
            <div className="divider"><span>или</span></div>
            <form onSubmit={(event) => { event.preventDefault(); onJoin(code) }}>
              <label>Код комнаты
                <input value={code} onChange={(event) => setCode(event.target.value)} placeholder="A1B2C" maxLength="5" />
              </label>
              <button className="secondary" type="submit" disabled={!code.trim() || !connected}>Присоединиться</button>
            </form>
          </>
        )}
        {!connected && <p className="connection-status">{connectionError || 'Подключаемся к серверу игры…'}</p>}
        {error && <p className="error">{error}</p>}
        <button className="auth-switch" type="button" onClick={onShowAchievements}>
          Достижения: {account.achievements?.length ?? 0} / {achievements.length}
        </button>
        <button className="auth-switch" type="button" disabled={logoutBusy} onClick={onLogout}>
          {logoutBusy ? 'Выходим…' : 'Выйти из аккаунта'}
        </button>
      </div>
      {showAchievements && <AchievementCenter account={account} onClose={onCloseAchievements} />}
      <AchievementToast achievement={achievementToast} onDismiss={onDismissAchievement} />
    </main>
  )
}

function App() {
  const [socket] = useState(() => io(socketUrl, { autoConnect: false, withCredentials: true }))
  const [account, setAccount] = useState(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [achievementQueue, setAchievementQueue] = useState([])
  const [showAchievements, setShowAchievements] = useState(false)
  const [room, setRoom] = useState(null)
  const [code, setCode] = useState('')
  const [playerId, setPlayerId] = useState('')
  const [error, setError] = useState('')
  const [gameError, setGameError] = useState('')
  const [connected, setConnected] = useState(socket.connected)
  const [connectionError, setConnectionError] = useState('')
  const [buildMode, setBuildMode] = useState(null)
  const [dismissedWinnerId, setDismissedWinnerId] = useState(null)
  const [discardState, setDiscardState] = useState(() => ({ key: '', resources: emptyResources() }))
  const [tradeForm, setTradeForm] = useState({
    bankGive: 'wood',
    bankReceive: 'brick',
    targetId: '',
    giveResource: 'wood',
    giveAmount: '1',
    receiveResource: 'brick',
    receiveAmount: '1',
  })
  const [tradeMode, setTradeMode] = useState('bank')
  const [developmentChoice, setDevelopmentChoice] = useState({
    firstResource: 'wood',
    secondResource: 'brick',
    monopolyResource: 'wood',
  })

  const accountId = account?.id

  useEffect(() => {
    if (!accountId) {
      return undefined
    }

    socket.on('room:update', setRoom)
    const handleConnect = () => {
      setConnected(true)
      setConnectionError('')
      const savedRoomCode = sessionStorage.getItem(roomStorageKey)
      if (!savedRoomCode) return
      socket.emit('room:resume', { code: savedRoomCode }, (result) => {
        if (!result.ok) {
          sessionStorage.removeItem(roomStorageKey)
          setRoom(null)
          setCode('')
          setPlayerId('')
          setError(result.error)
          return
        }
        setRoom(result.room)
        setCode(result.code)
        setPlayerId(result.playerId)
      })
    }
    const handleDisconnect = () => setConnected(false)
    const handleConnectError = () => {
      setConnected(false)
      setConnectionError('Сервер игры недоступен. Запустите npm start в папке проекта.')
    }
    socket.on('connect', handleConnect)
    socket.on('disconnect', handleDisconnect)
    socket.on('connect_error', handleConnectError)
    socket.on('account:update', setAccount)
    socket.on('achievements:unlocked', (ids) => setAchievementQueue((queue) => [...queue, ...ids]))
    socket.on('account:error', setGameError)
    socket.connect()
    return () => {
      socket.off('room:update', setRoom)
      socket.off('connect', handleConnect)
      socket.off('disconnect', handleDisconnect)
      socket.off('connect_error', handleConnectError)
      socket.off('account:update', setAccount)
      socket.off('achievements:unlocked')
      socket.off('account:error', setGameError)
      socket.disconnect()
    }
  }, [socket, accountId])

  useEffect(() => {
    let active = true
    fetch(`${socketUrl}/api/auth/me`, { credentials: 'include' })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok) throw new Error(result.error || 'Не удалось проверить аккаунт')
        return result
      })
      .then(({ user }) => {
        if (active) setAccount(user)
      })
      .catch((requestError) => {
        if (active) setAuthError(getAuthErrorMessage(requestError, 'Не удалось проверить аккаунт'))
      })
      .finally(() => {
        if (active) setAuthLoading(false)
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (achievementQueue.length === 0) return undefined
    const timer = setTimeout(() => setAchievementQueue((queue) => queue.slice(1)), 5000)
    return () => clearTimeout(timer)
  }, [achievementQueue])

  const currentPlayer = room?.players[room.currentPlayer]
  const roomMaxPlayers = room?.maxPlayers ?? maxPlayers
  const ownPlayer = room?.players.find((player) => player.id === playerId)
  const isMyTurn = currentPlayer?.id === playerId
  const verticesById = useMemo(() => new Map(room?.graph.vertices.map((vertex) => [vertex.id, vertex]) ?? []), [room])
  const playersById = useMemo(() => new Map(room?.players.map((player) => [player.id, player]) ?? []), [room])
  const pendingDiscard = room?.pendingDiscards?.[0]
  const otherPlayers = room?.players.filter((player) => player.id !== playerId) ?? []
  const selectedTradeTarget = otherPlayers.find((player) => player.id === (tradeForm.targetId || otherPlayers[0]?.id))
  const tradeOffer = room?.tradeOffer
  const bankTradeRate = room && ownPlayer ? getBankTradeRate(room, ownPlayer, tradeForm.bankGive) : 4
  const discardKey = `${pendingDiscard?.playerId || ''}:${pendingDiscard?.count || 0}`
  const discardSelection = discardState.key === discardKey ? discardState.resources : emptyResources()
  const selectedDiscardCount = Object.values(discardSelection).reduce((total, count) => total + count, 0)

  const authenticate = async (mode, credentials) => {
    setAuthBusy(true)
    setAuthError('')
    try {
      const response = await fetch(`${socketUrl}/api/auth/${mode}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Не удалось войти в аккаунт')
      setAccount(result.user)
    } catch (requestError) {
      setAuthError(getAuthErrorMessage(requestError, 'Не удалось войти в аккаунт'))
    } finally {
      setAuthBusy(false)
    }
  }

  const logout = async () => {
    setAuthBusy(true)
    setAuthError('')
    try {
      const response = await fetch(`${socketUrl}/api/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Не удалось выйти из аккаунта')
      sessionStorage.removeItem(roomStorageKey)
      socket.disconnect()
      setConnected(false)
      setRoom(null)
      setCode('')
      setPlayerId('')
      setAccount(null)
      setAchievementQueue([])
      setShowAchievements(false)
    } catch (requestError) {
      setAuthError(requestError.message || 'Не удалось выйти из аккаунта')
    } finally {
      setAuthBusy(false)
    }
  }

  const createRoom = (configuration) => {
    setError('')
    socket.emit('room:create', configuration, (result) => {
      if (!result.ok) return setError(result.error)
      setRoom(result.room)
      setCode(result.code)
      setPlayerId(result.playerId)
      sessionStorage.setItem(roomStorageKey, result.code)
    })
  }

  const joinRoom = (roomCode) => {
    setError('')
    socket.emit('room:join', { code: roomCode }, (result) => {
      if (!result.ok) return setError(result.error)
      setRoom(result.room)
      setCode(result.code)
      setPlayerId(result.playerId)
      sessionStorage.setItem(roomStorageKey, result.code)
    })
  }

  const choosePlayerColor = (color) => {
    setError('')
    socket.emit('room:setColor', { code, color }, (result) => {
      if (result && !result.ok) setError(result.error)
    })
  }

  const emitAction = (eventName, payload = {}) => {
    setGameError('')
    socket.emit(eventName, { code, ...payload }, (result) => {
      if (result && !result.ok) setGameError(result.error)
    })
  }

  const placeSettlement = (vertexId) => {
    emitAction('game:placeSettlement', { vertexId })
    setBuildMode(null)
  }

  const placeRoad = (edgeId) => {
    const freeRoadsRemaining = room?.freeRoadsPlayerId === playerId ? room.freeRoadsRemaining : 0
    emitAction('game:placeRoad', { edgeId })
    setBuildMode(freeRoadsRemaining > 1 ? 'road' : null)
  }

  const placeCity = (vertexId) => {
    emitAction('game:placeCity', { vertexId })
    setBuildMode(null)
  }

  const updateDiscardSelection = (resource, change) => {
    const current = discardState.key === discardKey ? discardState.resources : emptyResources()
    const maximum = ownPlayer?.resources[resource] ?? 0
    setDiscardState({
      key: discardKey,
      resources: { ...current, [resource]: Math.max(0, Math.min(maximum, current[resource] + change)) },
    })
  }

  const offerTrade = (event) => {
    event.preventDefault()
    emitAction('game:offerTrade', {
      targetId: tradeForm.targetId || otherPlayers[0]?.id,
      giveResource: tradeForm.giveResource,
      giveAmount: Number(tradeForm.giveAmount),
      receiveResource: tradeForm.receiveResource,
      receiveAmount: Number(tradeForm.receiveAmount),
    })
  }

  const playDevelopmentCard = (card) => {
    const choice = card.type === 'yearOfPlenty'
      ? { resources: [developmentChoice.firstResource, developmentChoice.secondResource] }
      : card.type === 'monopoly'
        ? { resource: developmentChoice.monopolyResource }
        : {}
    emitAction('game:playDevelopmentCard', { cardId: card.id, choice })
    if (card.type === 'roadBuilding') setBuildMode('road')
  }

  const copyCode = async () => {
    await navigator.clipboard?.writeText(code)
  }

  const dismissAchievement = () => setAchievementQueue((queue) => queue.slice(1))
  const achievementToast = achievements.find((achievement) => achievement.id === achievementQueue[0])

  if (!account) {
    return <AuthGate onAuthenticate={authenticate} error={authError} busy={authBusy} loading={authLoading} />
  }
  if (!room) {
    return (
      <Lobby
        account={account}
        onCreate={createRoom}
        onJoin={joinRoom}
        onLogout={logout}
        onShowAchievements={() => setShowAchievements(true)}
        onCloseAchievements={() => setShowAchievements(false)}
        showAchievements={showAchievements}
        achievementToast={achievementToast}
        onDismissAchievement={dismissAchievement}
        logoutBusy={authBusy}
        error={error}
        connected={connected}
        connectionError={connectionError}
      />
    )
  }

  const setupSettlement = room.phase === 'setup' && room.setupStep === 'settlement'
  const setupRoad = room.phase === 'setup' && room.setupStep === 'road'
  const isBuildWindow = room.phase === 'playing' || room.phase === 'specialBuild'
  const canBuildNow = isMyTurn && (room.phase === 'specialBuild' || Boolean(room.dice))
  const canBuildRoadNow = canBuildNow || (isMyTurn && room.phase === 'playing'
    && room.freeRoadsPlayerId === playerId && room.freeRoadsRemaining > 0)
  const canChooseSettlement = isMyTurn && room.legalMoves.settlements.length > 0
    && (setupSettlement || (isBuildWindow && buildMode === 'settlement'))
  const canChooseRoad = isMyTurn && room.legalMoves.roads.length > 0
    && (setupRoad || (isBuildWindow && buildMode === 'road'))
  const canChooseCity = isBuildWindow && isMyTurn && buildMode === 'city'
    && room.legalMoves.cities.length > 0
  const canChooseRobberHex = isMyTurn && room.robberStep === 'move'
  const winner = room.players.find((player) => player.id === room.winnerId)
  const developmentCards = ownPlayer?.developmentCards ?? []
  const canBuyDevelopmentCard = isMyTurn
    && (room.phase === 'specialBuild' || (room.phase === 'playing' && room.dice && !room.robberStep && !tradeOffer))
    && !tradeOffer
    && room.developmentDeckCount > 0
    && ['ore', 'wool', 'grain'].every((resource) => (ownPlayer?.resources[resource] ?? 0) >= 1)

  return (
    <main className="game active-game">
      <header>
        <div className="brand small"><span className="brand-mark">✦</span><h1>Острова</h1></div>
        <div className="header-account">
          <span className="account-name">{account.username}</span>
          <button className="achievements-button" onClick={() => setShowAchievements(true)}>
            Награды {account.achievements?.length ?? 0}/{achievements.length}
          </button>
          <button className="room-code" onClick={copyCode} title="Скопировать код">{code}<span>Копировать</span></button>
          <button className="logout-button" onClick={logout} disabled={authBusy}>Выйти</button>
        </div>
      </header>

      {room.phase === 'lobby' ? (
        <section className="waiting-room">
          <div className="waiting-card">
            <p className="eyebrow">Комната {code}</p>
            <p className="eyebrow">{room.mode === 'classic' ? 'Классика' : 'Игра'} · {room.boardMode === 'expanded' ? 'расширенное поле' : 'стандартное поле'}</p>
            <h2>Игроки · {room.players.length}/{roomMaxPlayers}</h2>
            <div className="player-list">
              {room.players.map((player, index) => (
                <div className="player" key={player.id}>
                  <span className="avatar" style={{ background: player.color }}>{player.name.slice(0, 1).toUpperCase()}</span>
                  <span>{player.name}{player.id === playerId ? ' (вы)' : ''}</span>
                  {!player.connected ? <small>Отключён</small> : index === 0 ? <small>Хозяин</small> : player.isBot && <small>ИИ</small>}
                </div>
              ))}
              {Array.from({ length: roomMaxPlayers - room.players.length }, (_, index) => <div className="player empty" key={index}><span className="avatar">+</span><span>Свободное место</span></div>)}
            </div>
            {ownPlayer && (
              <div className="player-color-picker">
                <p className="player-color-title">Ваш цвет</p>
                <div className="player-color-options" role="group" aria-label="Выберите цвет игрока">
                  {playerColors.map((color) => {
                    const selected = ownPlayer.color === color.value
                    const takenBy = room.players.find((player) => player.id !== playerId && player.color === color.value)
                    return (
                      <button
                        className={`player-color-option${selected ? ' is-selected' : ''}`}
                        type="button"
                        key={color.value}
                        aria-label={`Цвет ${color.name}${selected ? ', выбран' : takenBy ? `, занят игроком ${takenBy.name}` : ''}`}
                        aria-pressed={selected}
                        title={takenBy ? `Цвет занят: ${takenBy.name}` : color.name}
                        disabled={Boolean(takenBy)}
                        onClick={() => choosePlayerColor(color.value)}
                      >
                        <span className="player-color-swatch" style={{ backgroundColor: color.value }} />
                        <span>{color.name}</span>
                      </button>
                    )
                  })}
                </div>
                <small className="player-color-hint">Цвета игроков не повторяются.</small>
              </div>
            )}
            {error && <p className="error">{error}</p>}
            {room.players[0]?.id === playerId && (
              <>
                <button className="secondary add-bot" disabled={room.players.length >= roomMaxPlayers} onClick={() => socket.emit('room:addBot', { code })}>Добавить ИИ</button>
                <button className="primary" disabled={room.players.length !== roomMaxPlayers} onClick={() => socket.emit('game:start', { code })}>Начать игру</button>
              </>
            )}
          </div>
        </section>
      ) : (
        <section className="game-layout">
          <aside className="players-panel">
            {room.players.map((player, index) => {
              const points = getPlayerScore(room, player.id)
              const publicPoints = getPublicPlayerScore(room, player.id)
              const scoreLabel = player.id === playerId && points > publicPoints
                ? `${publicPoints} (${points})`
                : publicPoints
              const settlementCount = room.settlements.filter((settlement) => settlement.playerId === player.id).length
              const cityCount = room.cities.filter((city) => city.playerId === player.id).length
              const roadCount = room.roads.filter((road) => road.playerId === player.id).length
              const achievements = [
                room.longestRoadHolderId === player.id && 'Длиннейшая дорога (+2)',
                room.largestArmyHolderId === player.id && 'Наибольшая армия (+2)',
              ].filter(Boolean)
              return (
                <div className={`player-row ${index === room.currentPlayer ? 'active' : ''}`} key={player.id}>
                  <span className="avatar" style={{ background: player.color }}>{player.name.slice(0, 1).toUpperCase()}</span>
                  <div className="player-details">
                    <strong>{player.name}</strong>
                    <small>{player.isBot ? 'ИИ · ' : ''}{index === room.currentPlayer ? (room.phase === 'specialBuild' ? 'Строит' : 'Сейчас ходит') : 'Ждёт хода'}{player.connected ? '' : ' · Отключён'} · {scoreLabel} оч.</small>
                    <small className="knight-count">Разыграно рыцарей: {player.knightsPlayed ?? 0}</small>
                    {achievements.length > 0 && <small className="achievement-badges">{achievements.join(' · ')}</small>}
                  </div>
                  {player.id === playerId && (
                    <div className="piece-inventory" aria-label="Ваши оставшиеся фишки">
                      <span title="Поселения">🏠 {5 - settlementCount}</span>
                      <span title="Города">🏙️ {4 - cityCount}</span>
                      <span title="Дороги">🛣️ {15 - roadCount}</span>
                    </div>
                  )}
                </div>
              )
            })}
          </aside>

          <div className="board-wrap">
            <svg className="board" viewBox={`0 0 ${room.graph.width} ${room.graph.height}`} role="img" aria-label="Игровая карта">
              <circle cx={room.graph.centerX} cy={room.graph.centerY} r={Math.min(room.graph.width, room.graph.height) / 2 - 8} className="sea" />
              {room.board.map((hex) => <Hex hex={hex} centerX={room.graph.centerX} centerY={room.graph.centerY} key={`${hex.q}-${hex.r}`} />)}
              {(room.ports ?? []).map((port) => {
                const edge = room.graph.edges.find((candidate) => candidate.id === port.edgeId)
                const first = verticesById.get(edge.vertexIds[0])
                const second = verticesById.get(edge.vertexIds[1])
                const x = (first.x + second.x) / 2
                const y = (first.y + second.y) / 2
                return (
                  <g className="port-marker" key={port.id} transform={`translate(${x} ${y})`}>
                    <title>{port.resource ? `${resourceLabels[port.resource][0]}: ${port.rate}:1` : `Любой ресурс: ${port.rate}:1`}</title>
                    <path className="port-dock" d="M-9 8H9L6 12H-6Z" />
                    <rect className="port-badge" x="-15" y="-10" width="30" height="19" rx="6" />
                    <circle className="port-emblem-bg" cx="-7" cy="-0.5" r="5" />
                    {port.resource ? (
                      <g transform="translate(-11 -4.5)">
                        <ResourceIcon resource={port.resource} className="port-resource-icon" size={8} />
                      </g>
                    ) : (
                      <path className="port-anchor" transform="translate(0 -1.5)" d="M-7-3v5m-3-2c0 2 1.3 4 3 4s3-2 3-4m-3 2v3m-2 0h4" />
                    )}
                    <text className="port-rate" x="4" y="1.8">{port.rate}:1</text>
                  </g>
                )
              })}
              {canChooseRobberHex && room.board
                .filter((hex) => room.legalMoves.robberHexes.includes(`${hex.q},${hex.r}`))
                .map((hex) => (
                  <g key={`robber-target-${hex.q}-${hex.r}`} transform={`translate(${room.graph.centerX + hex.q * 48 + hex.r * 24} ${room.graph.centerY + hex.r * 42})`} onClick={() => emitAction('game:moveRobber', { hexId: `${hex.q},${hex.r}` })}>
                    <polygon points="0,-28 24,-14 24,14 0,28 -24,14 -24,-14" className="robber-target" />
                  </g>
                ))}
              {(() => {
                const robberTile = room.board.find((hex) => `${hex.q},${hex.r}` === room.robberHexId)
                if (!robberTile) return null
                const x = room.graph.centerX + robberTile.q * 48 + robberTile.r * 24
                const y = room.graph.centerY + robberTile.r * 42
                return (
                  <g transform={`translate(${x} ${y})`} className="robber-token">
                    <path d="M-5 10L-3 1A5 5 0 0 1 3 1L5 10Z" />
                    <circle cy="-4" r="3.5" />
                  </g>
                )
              })()}
              {room.roads.map((road) => {
                const edge = room.graph.edges.find((candidate) => candidate.id === road.edgeId)
                const first = verticesById.get(edge.vertexIds[0])
                const second = verticesById.get(edge.vertexIds[1])
                const owner = playersById.get(road.playerId)
                return (
                  <g className="built-road" key={road.edgeId}>
                    <line x1={first.x} y1={first.y} x2={second.x} y2={second.y} className="built-road-shadow" />
                    <line x1={first.x} y1={first.y} x2={second.x} y2={second.y} className="built-road-body" style={{ stroke: owner?.color }} />
                    <line x1={first.x} y1={first.y} x2={second.x} y2={second.y} className="built-road-highlight" />
                  </g>
                )
              })}
              {room.cities.map((city) => {
                const vertex = verticesById.get(city.vertexId)
                const owner = playersById.get(city.playerId)
                return (
                  <g className="built-city" key={city.vertexId} transform={`translate(${vertex.x} ${vertex.y})`} style={{ color: owner?.color }}>
                    <ellipse className="building-shadow" cx="0" cy="5.5" rx="9" ry="3" />
                    <path className="city-building-outline" d="M-8 5V-2L-5-5V-2L-2-5V-2L1-5V-2L4-5V-2L8-2V5Z" />
                    <path className="city-building-face" d="M-6 4V-1.5L-4-3.5V-1.5L-1-3.5V-1.5L2-3.5V-1.5L4-3.5V-1.5H6V4Z" />
                    <path className="city-building-highlight" d="M-4 0V3M1-1V3M4 0V3" />
                    <path className="city-building-door" d="M-1 4V1.5Q0 0.5 1 1.5V4Z" />
                  </g>
                )
              })}
              {room.graph.edges.map((edge) => {
                if (!canChooseRoad || !room.legalMoves.roads.includes(edge.id)) return null
                const first = verticesById.get(edge.vertexIds[0])
                const second = verticesById.get(edge.vertexIds[1])
                return <line key={`target-${edge.id}`} x1={first.x} y1={first.y} x2={second.x} y2={second.y} className="road-target" onClick={() => placeRoad(edge.id)} />
              })}
              {room.settlements.map((settlement) => {
                const vertex = verticesById.get(settlement.vertexId)
                const owner = playersById.get(settlement.playerId)
                return (
                  <g key={settlement.vertexId}>
                    <g className="built-settlement" transform={`translate(${vertex.x} ${vertex.y})`} style={{ color: owner?.color }}>
                      <ellipse className="building-shadow" cx="0" cy="5.5" rx="7" ry="2.5" />
                      <path className="settlement-outline" d="M-6 1L0-6L6 1V5H-6Z" />
                      <path className="settlement-roof" d="M-5 1L0-5L5 1L0-1Z" />
                      <path className="settlement-face" d="M-4 1L0-3L4 1V4H-4Z" />
                      <path className="settlement-door" d="M-1 4V1.5Q0 0.5 1 1.5V4Z" />
                    </g>
                    {canChooseCity && room.legalMoves.cities.includes(vertex.id) && <circle cx={vertex.x} cy={vertex.y} r="9" className="city-target" onClick={() => placeCity(vertex.id)} />}
                  </g>
                )
              })}
              {canChooseSettlement && room.graph.vertices.map((vertex) => (
                room.legalMoves.settlements.includes(vertex.id)
                  ? <circle key={`target-${vertex.id}`} cx={vertex.x} cy={vertex.y} r="3.5" className="settlement-target" onClick={() => placeSettlement(vertex.id)} />
                  : null
              ))}
            </svg>
          </div>

          <aside className="action-panel">
            {room.phase === 'finished' ? (
              <div className="winner-banner">
                <p className="eyebrow">Игра завершена</p>
                <h2>{winner?.name || 'Победитель'} победил!</h2>
              </div>
            ) : room.phase === 'setup' ? (
              <>
                <p className="eyebrow">Начальная расстановка</p>
                <h2>{currentPlayer?.name}</h2>
                <p className="action-hint">
                  {isMyTurn
                    ? setupSettlement ? 'Выбери свободный угол для поселения.' : 'Теперь выбери дорогу, которая выходит из поселения.'
                    : `Ожидаем ход игрока ${currentPlayer?.name}.`}
                </p>
              </>
            ) : room.robberStep === 'discard' ? (
              <>
                <p className="eyebrow">Разбойник · сброс ресурсов</p>
                <h2>{pendingDiscard?.playerId === playerId ? 'Ваш сброс' : `${room.players.find((player) => player.id === pendingDiscard?.playerId)?.name || 'Игрок'} сбрасывает`}</h2>
                {pendingDiscard?.playerId === playerId ? (
                  <>
                    <p className="action-hint">Выберите {pendingDiscard.count} ресурса. Выбрано: {selectedDiscardCount}.</p>
                    <div className="discard-list">
                      {Object.entries(resourceLabels).map(([resource, [label]]) => (
                        <div className="discard-row" key={resource}>
                          <span>{label}: {ownPlayer?.resources[resource] ?? 0}</span>
                          <div>
                            <button aria-label={`Убрать ${label}`} disabled={!discardSelection[resource]} onClick={() => updateDiscardSelection(resource, -1)}>−</button>
                            <strong>{discardSelection[resource]}</strong>
                            <button
                              aria-label={`Добавить ${label}`}
                              disabled={selectedDiscardCount >= pendingDiscard.count || discardSelection[resource] >= (ownPlayer?.resources[resource] ?? 0)}
                              onClick={() => updateDiscardSelection(resource, 1)}
                            >+</button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <button className="primary" disabled={selectedDiscardCount !== pendingDiscard.count} onClick={() => emitAction('game:discardResources', { resources: discardSelection })}>Сбросить ресурсы</button>
                  </>
                ) : <p className="action-hint">Ожидаем, пока игрок сбросит {pendingDiscard?.count} ресурса.</p>}
              </>
            ) : room.robberStep === 'move' ? (
              <>
                <p className="eyebrow">Разбойник</p>
                <h2>Переместите его</h2>
                <p className="action-hint">{isMyTurn ? 'Выберите гекс на карте. Он перестанет приносить ресурсы.' : `Ход игрока ${currentPlayer?.name}: ожидаем выбор гекса.`}</p>
              </>
            ) : room.robberStep === 'steal' ? (
              <>
                <p className="eyebrow">Разбойник</p>
                <h2>У кого украсть?</h2>
                {isMyTurn && room.legalMoves.robberVictims.map((victimId) => {
                  const victim = playersById.get(victimId)
                  return <button className="secondary victim-button" key={victimId} onClick={() => emitAction('game:steal', { victimId })}>{victim?.name}</button>
                })}
                {!isMyTurn && <p className="action-hint">Игрок {currentPlayer?.name} выбирает цель.</p>}
              </>
            ) : (
              <>
                <p className="eyebrow">{room.phase === 'specialBuild'
                  ? isMyTurn ? 'Строительство между ходами' : `Строит игрок ${currentPlayer?.name}`
                  : isMyTurn ? 'Ваш ход' : `Ход игрока ${currentPlayer?.name}`}</p>
                {room.phase === 'playing' ? (
                  <>
                    <div className="dice">
                      {room.dice ? room.dice.map((die, index) => <span key={index}>{die}</span>) : <><span>?</span><span>?</span></>}
                    </div>
                    {room.dice && <p className="dice-total">Итого: {room.dice[0] + room.dice[1]}</p>}
                    <button className="primary" disabled={!isMyTurn || room.dice} onClick={() => emitAction('game:roll')}>Бросить кубики</button>
                  </>
                ) : (
                  <p className="action-hint">Можно один раз построить дорогу, поселение или город либо купить карту. Торговля и розыгрыш карт недоступны.</p>
                )}
                <details className="trade-section" open={Boolean(tradeOffer)} hidden={room.phase !== 'playing'}>
                  <summary>Обмен</summary>
                  {tradeOffer ? (
                    tradeOffer.targetId === playerId ? (
                      <>
                        <p className="action-hint">
                          {playersById.get(tradeOffer.proposerId)?.name} предлагает: {tradeOffer.giveAmount} {resourceLabels[tradeOffer.giveResource][0]} за {tradeOffer.receiveAmount} {resourceLabels[tradeOffer.receiveResource][0]}.
                        </p>
                        <button className="primary" onClick={() => emitAction('game:acceptTrade')}>Принять обмен</button>
                        <button className="secondary" onClick={() => emitAction('game:rejectTrade')}>Отклонить</button>
                      </>
                    ) : tradeOffer.proposerId === playerId ? (
                      <>
                        <p className="action-hint">Ожидаем ответа игрока {playersById.get(tradeOffer.targetId)?.name}.</p>
                        <button className="secondary" onClick={() => emitAction('game:cancelTrade')}>Отменить предложение</button>
                      </>
                    ) : <p className="action-hint">Ожидаем завершения другого обмена.</p>
                  ) : (
                    <>
                      <label className="trade-mode">С кем торговать
                          <select value={tradeMode} onChange={(event) => setTradeMode(event.target.value)}>
                            <option value="bank">С банком</option>
                            <option value="player">С игроком</option>
                          </select>
                      </label>
                      {tradeMode === 'bank' ? (
                          <>
                            <p className="action-hint">Ваш курс: {bankTradeRate}:1</p>
                            <div className="trade-controls">
                              <label>Отдать
                                <select value={tradeForm.bankGive} onChange={(event) => setTradeForm({ ...tradeForm, bankGive: event.target.value })}>
                                  {Object.entries(resourceLabels).map(([resource, [label]]) => <option key={resource} value={resource}>{label} ({ownPlayer?.resources[resource] ?? 0})</option>)}
                                </select>
                              </label>
                              <label>Получить
                                <select value={tradeForm.bankReceive} onChange={(event) => setTradeForm({ ...tradeForm, bankReceive: event.target.value })}>
                                  {Object.entries(resourceLabels).map(([resource, [label]]) => <option key={resource} value={resource}>{label}</option>)}
                                </select>
                              </label>
                            </div>
                            <button
                              className="secondary"
                              disabled={!isMyTurn || !room.dice || room.robberStep || tradeForm.bankGive === tradeForm.bankReceive || (ownPlayer?.resources[tradeForm.bankGive] ?? 0) < bankTradeRate}
                              onClick={() => emitAction('game:bankTrade', { giveResource: tradeForm.bankGive, receiveResource: tradeForm.bankReceive })}
                            >Обменять {bankTradeRate} на 1</button>
                          </>
                      ) : (
                          <form onSubmit={offerTrade}>
                            <label className="trade-target">Кому
                              <select
                                value={tradeForm.targetId || otherPlayers[0]?.id || ''}
                                onChange={(event) => setTradeForm({ ...tradeForm, targetId: event.target.value })}
                              >
                                {otherPlayers.map((player) => <option key={player.id} value={player.id}>{player.name}</option>)}
                              </select>
                            </label>
                            <div className="trade-controls">
                              <label>Отдать
                                <select value={tradeForm.giveResource} onChange={(event) => setTradeForm({ ...tradeForm, giveResource: event.target.value })}>
                                  {Object.entries(resourceLabels).map(([resource, [label]]) => <option key={resource} value={resource}>{label}</option>)}
                                </select>
                                <input aria-label="Количество отдаваемого ресурса" type="number" min="1" max={ownPlayer?.resources[tradeForm.giveResource] ?? 1} value={tradeForm.giveAmount} onChange={(event) => setTradeForm({ ...tradeForm, giveAmount: event.target.value })} />
                              </label>
                              <label>Получить
                                <select value={tradeForm.receiveResource} onChange={(event) => setTradeForm({ ...tradeForm, receiveResource: event.target.value })}>
                                  {Object.entries(resourceLabels).map(([resource, [label]]) => <option key={resource} value={resource}>{label}</option>)}
                                </select>
                                <input aria-label="Количество запрашиваемого ресурса" type="number" min="1" max={selectedTradeTarget?.resources[tradeForm.receiveResource] ?? 1} value={tradeForm.receiveAmount} onChange={(event) => setTradeForm({ ...tradeForm, receiveAmount: event.target.value })} />
                              </label>
                            </div>
                            <button
                              className="secondary"
                              type="submit"
                              disabled={!isMyTurn || !room.dice || room.robberStep || tradeForm.giveResource === tradeForm.receiveResource || !selectedTradeTarget
                                || Number(tradeForm.giveAmount) < 1 || Number(tradeForm.giveAmount) > (ownPlayer?.resources[tradeForm.giveResource] ?? 0)
                                || Number(tradeForm.receiveAmount) < 1 || Number(tradeForm.receiveAmount) > (selectedTradeTarget?.resources[tradeForm.receiveResource] ?? 0)}
                            >Предложить обмен</button>
                          </form>
                      )}
                    </>
                  )}
                </details>
                <details className="development-section">
                  <summary>Карты развития ({developmentCards.length})</summary>
                  <p className="action-hint">Колода: {room.developmentDeckCount} · Цена: 1 руда, 1 шерсть, 1 зерно</p>
                  <button className="primary" disabled={!canBuyDevelopmentCard} onClick={() => emitAction('game:buyDevelopmentCard')}>Купить карту</button>
                  {developmentCards.map((card) => {
                    const [label, description] = developmentCardLabels[card.type]
                    const canPlayCard = room.phase === 'playing' && isMyTurn && !room.robberStep && !tradeOffer
                      && !room.developmentCardPlayedThisTurn && card.type !== 'victoryPoint' && card.boughtTurn < room.turnNumber
                    return (
                      <div className="development-card" key={card.id}>
                        <strong>{label}</strong>
                        <small>{description}</small>
                        {card.type === 'yearOfPlenty' && (
                          <div className="trade-controls">
                            <label>Ресурс 1
                              <select value={developmentChoice.firstResource} onChange={(event) => setDevelopmentChoice({ ...developmentChoice, firstResource: event.target.value })}>
                                {Object.entries(resourceLabels).map(([resource, [name]]) => <option key={resource} value={resource}>{name}</option>)}
                              </select>
                            </label>
                            <label>Ресурс 2
                              <select value={developmentChoice.secondResource} onChange={(event) => setDevelopmentChoice({ ...developmentChoice, secondResource: event.target.value })}>
                                {Object.entries(resourceLabels).map(([resource, [name]]) => <option key={resource} value={resource}>{name}</option>)}
                              </select>
                            </label>
                          </div>
                        )}
                        {card.type === 'monopoly' && (
                          <label>Забрать
                            <select value={developmentChoice.monopolyResource} onChange={(event) => setDevelopmentChoice({ ...developmentChoice, monopolyResource: event.target.value })}>
                              {Object.entries(resourceLabels).map(([resource, [name]]) => <option key={resource} value={resource}>{name}</option>)}
                            </select>
                          </label>
                        )}
                        {card.type === 'victoryPoint' ? (
                          <small>Очко уже включено в ваш счёт.</small>
                        ) : (
                          <button className="secondary" disabled={!canPlayCard} onClick={() => playDevelopmentCard(card)}>
                          {room.phase === 'specialBuild' ? 'Недоступна в строительной фазе' : card.boughtTurn >= room.turnNumber ? 'Доступна со следующего хода' : room.developmentCardPlayedThisTurn ? 'Карта уже разыграна в этом ходу' : 'Разыграть'}
                          </button>
                        )}
                      </div>
                    )
                  })}
                </details>
                <div className="build-buttons">
                  <button className={buildMode === 'settlement' ? 'selected' : ''} disabled={!canBuildNow || !room.legalMoves.settlements.length} onClick={() => setBuildMode(buildMode === 'settlement' ? null : 'settlement')}>
                    <span>Поселение</span><small>по 1: дерево · глина · шерсть · зерно</small>
                  </button>
                  <button className={buildMode === 'road' ? 'selected' : ''} disabled={!canBuildRoadNow
                    || (room.phase !== 'specialBuild' && !room.dice && !(room.freeRoadsPlayerId === playerId && room.freeRoadsRemaining > 0))
                    || !room.legalMoves.roads.length} onClick={() => setBuildMode(buildMode === 'road' ? null : 'road')}>
                    <span>Дорога</span><small>{room.freeRoadsPlayerId === playerId && room.freeRoadsRemaining > 0 ? `до ${room.freeRoadsRemaining} бесплатно` : '1 дерево · 1 глина'}</small>
                  </button>
                  <button className={buildMode === 'city' ? 'selected' : ''} disabled={!canBuildNow || !room.legalMoves.cities.length} onClick={() => setBuildMode(buildMode === 'city' ? null : 'city')}>
                    <span>Город</span><small>3 руды · 2 зерна</small>
                  </button>
                </div>
                {buildMode && <p className="action-hint">{room.freeRoadsPlayerId === playerId && room.freeRoadsRemaining > 0 && buildMode === 'road' ? `Выберите до ${room.freeRoadsRemaining} бесплатных дорог.` : 'Нажми на подсвеченное место на карте.'}</p>}
                <button
                  className="secondary end-turn"
                  disabled={!isMyTurn || (room.phase === 'playing' && (!room.dice || tradeOffer))}
                  onClick={() => {
                    setBuildMode(null)
                    emitAction(room.phase === 'specialBuild' ? 'game:endSpecialBuild' : 'game:endTurn')
                  }}
                >{room.phase === 'specialBuild' ? 'Пропустить строительство' : 'Завершить ход'}</button>
              </>
            )}
            {gameError && <p className="error">{gameError}</p>}
            <details className="log-section">
              <summary>История ходов</summary>
              <div className="log">
                {room.log.map((item, index) => <p key={`${item}-${index}`}>{item}</p>)}
              </div>
            </details>
          </aside>
          <section className="resource-hand" aria-label="Ваши ресурсы">
            <p className="resource-hand-title">Ваши ресурсы</p>
            <div className="resource-cards">
              {Object.entries(resourceLabels).map(([resource, [label]]) => {
                const count = ownPlayer?.resources[resource] ?? 0
                return (
                  <div
                    className={`resource-card resource-card--${resource}${count === 0 ? ' is-empty' : ''}`}
                    key={resource}
                    role="group"
                    aria-label={`${label}: ${count}`}
                    title={`${label}: ${count}`}
                  >
                    <ResourceIcon resource={resource} size={54} />
                    <strong className="resource-card-count">{count}</strong>
                  </div>
                )
              })}
            </div>
          </section>
        </section>
      )}
      {room.phase === 'finished' && dismissedWinnerId !== room.winnerId && (
        <section className="victory-overlay" aria-label="Празднование победы">
          <div className="victory-confetti" aria-hidden="true">
            {Array.from({ length: 24 }, (_, index) => (
              <span
                className={`victory-confetti-piece victory-confetti-piece-${index % 3}`}
                key={index}
                style={{
                  '--confetti-left': `${(index * 37 + 8) % 100}%`,
                  '--confetti-delay': `${(index % 6) * 0.12}s`,
                  '--confetti-drift': `${((index % 5) - 2) * 24}px`,
                  '--confetti-spin': `${index % 2 ? 540 : -540}deg`,
                  '--confetti-color': ['#d6a53c', '#5f9f79', '#d97557', '#7b8ac4', '#eee0aa'][index % 5],
                }}
              />
            ))}
          </div>
          <article className="victory-card">
            <div className="victory-emblem" aria-hidden="true">✦</div>
            <div className="victory-message" role="status" aria-live="polite">
              <p className="eyebrow">Партия завершена</p>
              <h2>{winner?.name || 'Победитель'} победил!</h2>
              <p className="victory-subtitle">Остров покорён!</p>
            </div>
            <button className="primary victory-button" onClick={() => setDismissedWinnerId(room.winnerId)}>Смотреть поле</button>
          </article>
        </section>
      )}
      {showAchievements && <AchievementCenter account={account} onClose={() => setShowAchievements(false)} />}
      <AchievementToast achievement={achievementToast} onDismiss={dismissAchievement} />
    </main>
  )
}

export default App
