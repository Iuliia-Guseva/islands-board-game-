const standardTerrainDistribution = [
  'forest', 'forest', 'forest', 'forest',
  'pasture', 'pasture', 'pasture', 'pasture',
  'field', 'field', 'field', 'field',
  'hill', 'hill', 'hill',
  'mountain', 'mountain', 'mountain',
  'desert',
]

const standardNumberTokens = [
  2, 3, 3, 4, 4, 5, 5,
  9, 9, 10, 10, 11, 11, 12,
]
const expandedTerrainDistribution = [
  ...Array(6).fill('forest'),
  ...Array(6).fill('pasture'),
  ...Array(6).fill('field'),
  ...Array(5).fill('hill'),
  ...Array(5).fill('mountain'),
  ...Array(2).fill('desert'),
]
const expandedNumberTokens = [
  ...standardNumberTokens,
  2, 3, 4, 5, 9, 10, 11, 12,
]
const numberProduction = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 }
const cornerOffsets = [
  [0, -28], [24, -14], [24, 14],
  [0, 28], [-24, 14], [-24, -14],
]

function shuffle(items) {
  const shuffled = [...items]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]]
  }
  return shuffled
}

export function areAdjacentHexes(first, second) {
  return Math.max(
    Math.abs(first.q - second.q),
    Math.abs(first.r - second.r),
    Math.abs(first.q + first.r - second.q - second.r),
  ) === 1
}

function getSettlementTiles(board) {
  const settlements = new Map()
  for (const tile of board) {
    for (const [offsetX, offsetY] of cornerOffsets) {
      const x = tile.q * 48 + tile.r * 24 + offsetX
      const y = tile.r * 42 + offsetY
      const key = `${x},${y}`
      const adjacentTiles = settlements.get(key) ?? []
      adjacentTiles.push(tile)
      settlements.set(key, adjacentTiles)
    }
  }
  return [...settlements.values()]
}

function isPlayableBoard(board) {
  return getSettlementTiles(board).every((adjacentTiles) => {
    if (adjacentTiles.length !== 3 || adjacentTiles.some((tile) => tile.terrain === 'desert')) return true
    return new Set(adjacentTiles.map((tile) => tile.terrain)).size > 1
  })
}

function getBoardBalanceScore(board) {
  const productionByTerrain = new Map()
  let totalProduction = 0
  for (const tile of board) {
    if (tile.terrain === 'desert') continue
    const production = numberProduction[tile.number] ?? 0
    const terrainProduction = productionByTerrain.get(tile.terrain) ?? { tiles: 0, production: 0, highYieldTiles: 0 }
    terrainProduction.tiles += 1
    terrainProduction.production += production
    terrainProduction.highYieldTiles += production >= 4 ? 1 : 0
    productionByTerrain.set(tile.terrain, terrainProduction)
    totalProduction += production
  }

  const producingTileCount = [...productionByTerrain.values()].reduce(
    (total, terrain) => total + terrain.tiles,
    0,
  )
  const averageProductionPerTile = totalProduction / producingTileCount
  let score = 0
  for (const terrain of productionByTerrain.values()) {
    const terrainAverage = terrain.production / terrain.tiles
    score += ((terrainAverage - averageProductionPerTile) / averageProductionPerTile) ** 2 * 100
    if (terrain.highYieldTiles === 0) score += 12
  }

  let strongSettlementSites = 0
  for (const adjacentTiles of getSettlementTiles(board)) {
    const producingTiles = adjacentTiles.filter((tile) => tile.terrain !== 'desert')
    if (producingTiles.length < 2) continue

    const terrainTypes = new Set(producingTiles.map((tile) => tile.terrain))
    const production = producingTiles.reduce((total, tile) => total + (numberProduction[tile.number] ?? 0), 0)
    const redTiles = producingTiles.filter((tile) => tile.number === 6 || tile.number === 8).length

    if (adjacentTiles.length === 3 && terrainTypes.size === 1) score += 8
    if (redTiles > 1) score += (redTiles - 1) ** 2 * 10
    if (production > 18) score += (production - 18) ** 2
    if (production >= 9 && production <= 17 && terrainTypes.size >= 2) strongSettlementSites += 1
  }

  if (strongSettlementSites < 10) score += (10 - strongSettlementSites) * 2
  return score
}

function chooseRedTokenLocations(tiles, count) {
  const shuffledTiles = shuffle(tiles)

  function search(startIndex, chosen) {
    if (chosen.length === count) return chosen
    if (chosen.length + shuffledTiles.length - startIndex < count) return null

    for (let index = startIndex; index < shuffledTiles.length; index += 1) {
      const tile = shuffledTiles[index]
      if (chosen.some((selected) => areAdjacentHexes(selected, tile))) continue
      const result = search(index + 1, [...chosen, tile])
      if (result) return result
    }
    return null
  }

  const chosen = search(0, [])
  if (!chosen) throw new Error('Could not place red number tokens on the board')
  return chosen
}

function getBoardCoordinates(expanded) {
  const coordinates = []
  if (expanded) {
    const rows = [
      { r: -3, qMin: 0, qMax: 3 },
      { r: -2, qMin: -1, qMax: 3 },
      { r: -1, qMin: -2, qMax: 3 },
      { r: 0, qMin: -2, qMax: 3 },
      { r: 1, qMin: -2, qMax: 2 },
      { r: 2, qMin: -2, qMax: 1 },
    ]
    for (const { r, qMin, qMax } of rows) {
      for (let q = qMin; q <= qMax; q += 1) coordinates.push({ q, r })
    }
  } else {
    for (let q = -2; q <= 2; q += 1) {
      const rMin = Math.max(-2, -q - 2)
      const rMax = Math.min(2, -q + 2)
      for (let r = rMin; r <= rMax; r += 1) coordinates.push({ q, r })
    }
  }

  return coordinates
}

function createCandidateBoard(expanded, coordinates) {
  const board = shuffle(expanded ? expandedTerrainDistribution : standardTerrainDistribution).map((terrain, index) => ({
    ...coordinates[index],
    terrain,
    number: null,
  }))
  const numberedTiles = board.filter((tile) => tile.terrain !== 'desert')
  const redTokenCount = expanded ? 6 : 4
  const redTiles = chooseRedTokenLocations(numberedTiles, redTokenCount)
  const redNumbers = shuffle(expanded ? [6, 6, 6, 8, 8, 8] : [6, 6, 8, 8])

  redTiles.forEach((tile, index) => {
    tile.number = redNumbers[index]
  })

  const remainingTiles = numberedTiles.filter((tile) => !redTiles.includes(tile))
  const remainingNumbers = shuffle(expanded ? expandedNumberTokens : standardNumberTokens)
  remainingTiles.forEach((tile, index) => {
    tile.number = remainingNumbers[index]
  })

  return board
}

export function createBoard(mode = 'standard') {
  const expanded = mode === 'expanded'
  const coordinates = getBoardCoordinates(expanded)
  const candidates = Array.from({ length: 64 }, () => {
    const board = createCandidateBoard(expanded, coordinates)
    return { board, score: getBoardBalanceScore(board) }
  })
    .filter(({ board }) => isPlayableBoard(board))
    .sort((first, second) => first.score - second.score)

  if (candidates.length === 0) throw new Error('Could not generate a playable board')
  const finalists = candidates.slice(0, 4)
  return finalists[Math.floor(Math.random() * finalists.length)].board
}

export function createBoardGraph(board) {
  const centerXValues = board.map((tile) => tile.q * 48 + tile.r * 24)
  const centerYValues = board.map((tile) => tile.r * 42)
  const minCenterX = Math.min(...centerXValues)
  const maxCenterX = Math.max(...centerXValues)
  const minCenterY = Math.min(...centerYValues)
  const maxCenterY = Math.max(...centerYValues)
  const centerX = 36 - minCenterX
  const centerY = 34 - minCenterY
  const width = maxCenterX - minCenterX + 72
  const height = maxCenterY - minCenterY + 68
  const vertices = new Map()
  const edges = new Map()

  for (const tile of board) {
    const tileId = `${tile.q},${tile.r}`
    tile.vertexIds = cornerOffsets.map(([offsetX, offsetY]) => {
      const localX = tile.q * 48 + tile.r * 24 + offsetX
      const localY = tile.r * 42 + offsetY
      const id = `${localX},${localY}`
      let vertex = vertices.get(id)
      if (!vertex) {
        vertex = {
          id,
          x: centerX + localX,
          y: centerY + localY,
          hexIds: [],
          edgeIds: [],
          neighborVertexIds: [],
        }
        vertices.set(id, vertex)
      }
      vertex.hexIds.push(tileId)
      return id
    })

    for (let index = 0; index < tile.vertexIds.length; index += 1) {
      const first = tile.vertexIds[index]
      const second = tile.vertexIds[(index + 1) % tile.vertexIds.length]
      const id = [first, second].sort().join('|')
      let edge = edges.get(id)
      if (!edge) {
        edge = { id, vertexIds: [first, second], hexIds: [] }
        edges.set(id, edge)
      }
      edge.hexIds.push(tileId)
    }
  }

  for (const edge of edges.values()) {
    const [first, second] = edge.vertexIds
    vertices.get(first).edgeIds.push(edge.id)
    vertices.get(first).neighborVertexIds.push(second)
    vertices.get(second).edgeIds.push(edge.id)
    vertices.get(second).neighborVertexIds.push(first)
  }

  return {
    vertices: [...vertices.values()],
    edges: [...edges.values()],
    centerX,
    centerY,
    width,
    height,
    isExpanded: board.length > standardTerrainDistribution.length,
  }
}

export function createPorts(graph) {
  const definitions = [
    ...Array(graph.isExpanded ? 6 : 4).fill({ resource: null, rate: 3 }),
    { resource: 'wood', rate: 2 },
    { resource: 'brick', rate: 2 },
    { resource: 'wool', rate: 2 },
    { resource: 'grain', rate: 2 },
    { resource: 'ore', rate: 2 },
  ]
  const coastalEdges = shuffle(graph.edges.filter((edge) => edge.hexIds.length === 1))
  const selectedEdges = []

  for (const edge of coastalEdges) {
    if (selectedEdges.some((selected) => selected.vertexIds.some((vertexId) => edge.vertexIds.includes(vertexId)))) continue
    selectedEdges.push(edge)
    if (selectedEdges.length === definitions.length) break
  }
  if (selectedEdges.length !== definitions.length) throw new Error('Could not place all ports along the coast')

  return definitions.map((definition, index) => ({
    id: `port-${index + 1}`,
    edgeId: selectedEdges[index].id,
    vertexIds: selectedEdges[index].vertexIds,
    ...definition,
  }))
}
