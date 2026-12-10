import assert from 'node:assert/strict'
import test from 'node:test'
import { areAdjacentHexes, createBoard, createBoardGraph, createPorts } from './board.js'

const productionPips = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 }
const resourceTerrains = ['forest', 'pasture', 'field', 'hill', 'mountain']

function assertBalancedPlayableBoard(board) {
  const redTiles = board.filter((tile) => tile.number === 6 || tile.number === 8)
  for (let first = 0; first < redTiles.length; first += 1) {
    for (let second = first + 1; second < redTiles.length; second += 1) {
      assert.equal(areAdjacentHexes(redTiles[first], redTiles[second]), false)
    }
  }

  const producingTiles = board.filter((tile) => tile.terrain !== 'desert')
  const targetPipsPerTile = producingTiles.reduce((total, tile) => total + productionPips[tile.number], 0) / producingTiles.length
  for (const terrain of resourceTerrains) {
    const terrainTiles = producingTiles.filter((tile) => tile.terrain === terrain)
    const pipsPerTile = terrainTiles.reduce((total, tile) => total + productionPips[tile.number], 0) / terrainTiles.length
    assert.ok(Math.abs(pipsPerTile - targetPipsPerTile) <= 2.5, `${terrain} production is unusually weak or strong`)
    assert.ok(terrainTiles.some((tile) => productionPips[tile.number] >= 4), `${terrain} has no high-yield hex`)
  }

  const tilesById = new Map(board.map((tile) => [`${tile.q},${tile.r}`, tile]))
  const graph = createBoardGraph(board)
  let strongSettlementSites = 0
  for (const vertex of graph.vertices) {
    const adjacent = vertex.hexIds.map((hexId) => tilesById.get(hexId)).filter((tile) => tile.terrain !== 'desert')
    if (adjacent.length === 3) {
      assert.ok(new Set(adjacent.map((tile) => tile.terrain)).size >= 2, 'a three-hex settlement has only one resource type')
    }
    if (adjacent.length >= 2
      && new Set(adjacent.map((tile) => tile.terrain)).size >= 2
      && adjacent.reduce((total, tile) => total + productionPips[tile.number], 0) >= 9) {
      strongSettlementSites += 1
    }
  }
  assert.ok(strongSettlementSites >= 10, 'too few attractive and resource-diverse settlement locations')
}

test('generates the standard terrain and number-token counts', () => {
  const board = createBoard()
  const terrainCounts = Object.groupBy(board, (tile) => tile.terrain)
  const numberCounts = Object.groupBy(board.filter((tile) => tile.number !== null), (tile) => tile.number)

  assert.equal(board.length, 19)
  assert.equal(terrainCounts.desert.length, 1)
  assert.equal(terrainCounts.forest.length, 4)
  assert.equal(terrainCounts.pasture.length, 4)
  assert.equal(terrainCounts.field.length, 4)
  assert.equal(terrainCounts.hill.length, 3)
  assert.equal(terrainCounts.mountain.length, 3)
  assert.equal(numberCounts[2].length, 1)
  assert.equal(numberCounts[12].length, 1)
  for (const number of [3, 4, 5, 6, 8, 9, 10, 11]) {
    assert.equal(numberCounts[number].length, 2)
  }
  assert.equal(board.find((tile) => tile.terrain === 'desert').number, null)
})

test('never places 6 or 8 tokens on adjacent hexes', () => {
  const board = createBoard()
  const redTiles = board.filter((tile) => tile.number === 6 || tile.number === 8)

  for (let first = 0; first < redTiles.length; first += 1) {
    for (let second = first + 1; second < redTiles.length; second += 1) {
      assert.equal(areAdjacentHexes(redTiles[first], redTiles[second]), false)
    }
  }
})

test('generates the expanded terrain, number tokens, and non-adjacent red tokens', () => {
  const board = createBoard('expanded')
  const terrainCounts = Object.groupBy(board, (tile) => tile.terrain)
  const numberCounts = Object.groupBy(board.filter((tile) => tile.number !== null), (tile) => tile.number)
  const redTiles = board.filter((tile) => tile.number === 6 || tile.number === 8)

  assert.equal(board.length, 30)
  assert.equal(terrainCounts.desert.length, 2)
  assert.equal(terrainCounts.forest.length, 6)
  assert.equal(terrainCounts.pasture.length, 6)
  assert.equal(terrainCounts.field.length, 6)
  assert.equal(terrainCounts.hill.length, 5)
  assert.equal(terrainCounts.mountain.length, 5)
  assert.equal(board.filter((tile) => tile.number !== null).length, 28)
  assert.equal(numberCounts[2].length, 2)
  assert.equal(numberCounts[12].length, 2)
  for (const number of [3, 4, 5, 6, 8, 9, 10, 11]) {
    assert.equal(numberCounts[number].length, 3)
  }
  for (let first = 0; first < redTiles.length; first += 1) {
    for (let second = first + 1; second < redTiles.length; second += 1) {
      assert.equal(areAdjacentHexes(redTiles[first], redTiles[second]), false)
    }
  }
})

test('creates different layouts for different boards', () => {
  const layouts = new Set(
    Array.from({ length: 6 }, () => createBoard().map(({ terrain, number }) => `${terrain}:${number}`).join(',')),
  )

  assert.ok(layouts.size > 1)
})

test('keeps standard and expanded boards balanced and playable across generated layouts', () => {
  for (const mode of ['standard', 'expanded']) {
    for (let index = 0; index < 24; index += 1) {
      assertBalancedPlayableBoard(createBoard(mode))
    }
  }
})

test('creates the standard settlement and road network', () => {
  const graph = createBoardGraph(createBoard())

  assert.equal(graph.vertices.length, 54)
  assert.equal(graph.edges.length, 72)
  assert.ok(graph.vertices.every((vertex) => vertex.edgeIds.length >= 2 && vertex.edgeIds.length <= 3))
})

test('creates the expanded settlement network and correctly sized SVG geometry', () => {
  const graph = createBoardGraph(createBoard('expanded'))

  assert.equal(graph.vertices.length, 80)
  assert.equal(graph.edges.length, 109)
  assert.equal(graph.isExpanded, true)
  assert.ok(graph.width > 264)
  assert.ok(graph.height > 236)
})

test('places nine non-overlapping ports along the coast with standard trade rates', () => {
  const graph = createBoardGraph(createBoard())
  const ports = createPorts(graph)
  const coastalEdges = new Set(graph.edges.filter((edge) => edge.hexIds.length === 1).map((edge) => edge.id))
  const portVertices = ports.flatMap((port) => port.vertexIds)

  assert.equal(ports.length, 9)
  assert.equal(ports.filter((port) => port.resource === null && port.rate === 3).length, 4)
  assert.equal(ports.filter((port) => port.resource && port.rate === 2).length, 5)
  assert.ok(ports.every((port) => coastalEdges.has(port.edgeId)))
  assert.equal(new Set(portVertices).size, portVertices.length)
})

test('places eleven non-overlapping ports on the expanded coast', () => {
  const graph = createBoardGraph(createBoard('expanded'))
  const ports = createPorts(graph)
  const coastalEdges = new Set(graph.edges.filter((edge) => edge.hexIds.length === 1).map((edge) => edge.id))
  const portVertices = ports.flatMap((port) => port.vertexIds)

  assert.equal(ports.length, 11)
  assert.equal(ports.filter((port) => port.resource === null && port.rate === 3).length, 6)
  assert.equal(ports.filter((port) => port.resource && port.rate === 2).length, 5)
  assert.ok(ports.every((port) => coastalEdges.has(port.edgeId)))
  assert.equal(new Set(portVertices).size, portVertices.length)
})
