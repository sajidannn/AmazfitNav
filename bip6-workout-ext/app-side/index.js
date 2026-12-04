import { MessageBuilder } from '../shared/message-side'
import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import { inflate } from 'pako'

const messageBuilder = new MessageBuilder()

const NOMINATIM = 'https://nominatim.openstreetmap.org/search'
const ROUTE_BASE = {
  bike: 'https://routing.openstreetmap.de/routed-bike/route/v1/cycling',
  motor: 'https://routing.openstreetmap.de/routed-car/route/v1/driving'
}
const TILE_BASE = 'https://tiles.openfreemap.org/planet/latest'
const UA = 'BikeNavEXT/1.17.0 (personal Zepp OS project)'
const MAP_TTL = 10 * 60 * 1000
const MAP_MAX_TILES = 12
const MAP_VIEW_RADIUS_M = 2000
// Fitur peta tidak lagi hanya koridor rute. Saat rider keluar jalur, jalan di
// sekitar posisi asli harus tetap terlihat. Radius dibuat berlapis supaya
// payload tetap ringan: jalan besar paling luas, jalan lokal lebih dekat.
const MAP_DETAIL_RADIUS_M = 1200
const MAP_LOCAL_RADIUS_M = 800
const MAP_SERVICE_RADIUS_M = 300
const MAP_MAX_LABELS = 24

let geocodeCache = new Map()
let lastNominatimAt = 0
let routeCache = { key: '', result: null, ts: 0 }
let mapCache = {}
let tileCache = {}
let tileLogged = false
let debugLines = []
let changeTimer = null
let previewBusy = false
let previewQueued = false

function two(n) {
  return n < 10 ? '0' + n : '' + n
}

function clock() {
  const d = new Date()
  return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds())
}

function dbg(msg) {
  debugLines.push(clock() + ' ' + msg)
  if (debugLines.length > 12) debugLines.shift()
  console.log('bikenav-side', msg)
}

function kmText(m) {
  if (!isFinite(m) || m < 0) return '-'
  if (m < 1000) return Math.round(m) + ' m'
  return (m / 1000).toFixed(1) + ' km'
}

function setRouteStatus(text, kind) {
  try {
    settings.settingsStorage.setItem('routeStatus', text || '')
    settings.settingsStorage.setItem('routeStatusKind', kind || 'idle')
  } catch (e) {
    // ignore
  }
}

function friendlyError(e, fallback) {
  const msg = e && e.message ? e.message : ''
  if (/timeout/i.test(msg)) return 'Koneksi timeout. Coba lagi.'
  if (/tidak ditemukan/i.test(msg)) return msg
  return fallback || 'Gagal menyiapkan rute.'
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + ' timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

async function fetchJson(url) {
  const res = await fetch({
    url,
    method: 'GET',
    headers: {
      'User-Agent': UA,
      Accept: 'application/json'
    }
  })
  const body = typeof res.body === 'string' ? JSON.parse(res.body) : res.body
  return body
}

function normCoord(v) {
  return Math.round(v * 1000000) / 1000000
}

function parseLatLon(text) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text || '')
  if (!m) return null
  const lat = normCoord(Number(m[1]))
  const lon = normCoord(Number(m[2]))
  if (!isFinite(lat) || !isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return null
  }
  return { lat, lon, name: lat + ',' + lon }
}

function parseMapsLink(text) {
  const s = text || ''
  if (s.indexOf('google.') < 0 && s.indexOf('maps.app') < 0 && s.indexOf('goo.gl') < 0) {
    return null
  }

  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&]q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&]destination=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&]ll=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/
  ]

  for (let i = 0; i < patterns.length; i++) {
    const m = patterns[i].exec(s)
    if (m) {
      return {
        lat: normCoord(Number(m[1])),
        lon: normCoord(Number(m[2])),
        name: 'Google Maps pin'
      }
    }
  }
  return null
}

async function geocode(query) {
  const direct = parseLatLon(query) || parseMapsLink(query)
  if (direct) return direct

  const now = Date.now()
  const cached = geocodeCache.get(query)
  if (cached && now - cached.ts < 3600000) {
    return cached.result
  }
  // Hormati batas Nominatim 1 req/detik antar query berbeda.
  const gap = now - lastNominatimAt
  if (gap < 1100) await delay(1100 - gap)
  lastNominatimAt = Date.now()

  const url = NOMINATIM + '?format=json&limit=1&q=' + encodeURIComponent(query)
  dbg('nominatim start')
  const data = await withTimeout(fetchJson(url), 12000, 'Nominatim')
  dbg('nominatim ok')

  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Tujuan tidak ditemukan')
  }

  const item = data[0]
  const result = {
    lat: normCoord(Number(item.lat)),
    lon: normCoord(Number(item.lon)),
    name: item.display_name || query
  }

  if (geocodeCache.size >= 16) geocodeCache.clear()
  geocodeCache.set(query, { result, ts: now })
  return result
}

function haversine(a, b) {
  const R = 6371000
  const dLat = ((b[0] - a[0]) * Math.PI) / 180
  const dLon = ((b[1] - a[1]) * Math.PI) / 180
  const lat1 = (a[0] * Math.PI) / 180
  const lat2 = (b[0] * Math.PI) / 180
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
}

// Jarak cepat untuk filter fitur per titik (tanpa alokasi array).
function distM(lat1, lon1, lat2, lon2) {
  const dLat = (lat1 - lat2) * 111320
  const dLon =
    (lon1 - lon2) * 111320 * Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180)
  return Math.sqrt(dLat * dLat + dLon * dLon)
}

function bearingBetween(a, b) {
  const dLon = ((b[1] - a[1]) * Math.PI) / 180
  const y = Math.sin(dLon) * Math.cos((b[0] * Math.PI) / 180)
  const x =
    Math.cos((a[0] * Math.PI) / 180) * Math.sin((b[0] * Math.PI) / 180) -
    Math.sin((a[0] * Math.PI) / 180) *
      Math.cos((b[0] * Math.PI) / 180) *
      Math.cos(dLon)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

// Simpan titik sudut & kurva, jarangkan bagian lurus.
// Ini yang bikin belokan tampil "siku" mengikuti jalan, bukan garis diagonal
// hasil memotong tikungan.
function keepCorners(pts, angleTh, distTh) {
  if (pts.length <= 2) return pts
  const out = [pts[0]]
  let lastKept = 0
  let acc = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const b1 = bearingBetween(pts[i - 1], pts[i])
    const b2 = bearingBetween(pts[i], pts[i + 1])
    const turn = Math.abs(((b2 - b1 + 540) % 360) - 180)
    acc += turn
    const d = haversine(pts[lastKept], pts[i])
    if (turn >= angleTh || acc >= angleTh * 1.5 || d >= distTh) {
      out.push(pts[i])
      lastKept = i
      acc = 0
    }
  }
  const last = pts[pts.length - 1]
  if (out[out.length - 1] !== last) out.push(last)
  return out
}

function uniformThin(pts, maxPts) {
  const step = Math.ceil(pts.length / maxPts)
  const out = []
  for (let i = 0; i < pts.length; i += step) out.push(pts[i])
  const last = pts[pts.length - 1]
  if (out[out.length - 1] !== last) out.push(last)
  return out
}

function simplify(points, minM, maxPts) {
  if (points.length <= 2) return points
  void minM
  // Jangan pakai toleransi besar: tikungan akan terpotong jadi garis lurus
  // diagonal. Sudut dipertahankan, bagian lurus yang dijarangkan.
  const attempts = [
    [6, 30],
    [8, 45],
    [12, 70],
    [18, 110],
    [26, 170],
    [36, 260],
    [50, 400]
  ]
  for (let i = 0; i < attempts.length; i++) {
    const r = keepCorners(points, attempts[i][0], attempts[i][1])
    if (r.length <= maxPts) return r
  }
  return uniformThin(points, maxPts)
}

function bodyToBytes(body) {
  if (!body) return null
  if (typeof body === 'string') {
    const out = new Uint8Array(body.length)
    for (let i = 0; i < body.length; i++) out[i] = body.charCodeAt(i) & 0xff
    return out
  }
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) {
    return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  }
  if (Array.isArray(body)) return new Uint8Array(body)
  if (body.type === 'Buffer' && Array.isArray(body.data)) return new Uint8Array(body.data)
  if (body.buffer instanceof ArrayBuffer) {
    return new Uint8Array(body.buffer, body.byteOffset || 0, body.byteLength || body.buffer.byteLength)
  }
  return null
}

async function fetchTile(z, x, y) {
  const key = z + '/' + x + '/' + y
  const now = Date.now()
  const cached = tileCache[key]
  if (cached && now - cached.ts < 30 * 60 * 1000) return cached.bytes

  const res = await withTimeout(
    fetch({
      url: TILE_BASE + '/' + key + '.pbf',
      method: 'GET',
      headers: {
        'User-Agent': UA,
        Accept: 'application/vnd.mapbox-vector-tile'
      }
    }),
    15000,
    'map tile'
  )

  const body = res && res.body
  let bytes = null
  if (res && typeof res.arrayBuffer === 'function') {
    try {
      const ab = await res.arrayBuffer()
      bytes = new Uint8Array(ab)
    } catch (e) {
      bytes = null
    }
  }
  if (!bytes) bytes = bodyToBytes(body)
  if (!bytes) {
    throw new Error('tile body ' + Object.prototype.toString.call(body))
  }
  if (!tileLogged) {
    tileLogged = true
    dbg('tile ' + Object.prototype.toString.call(body) + ' ' + bytes.length + 'B')
  }
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    bytes = inflate(bytes)
  }
  if (!bytes || bytes.length < 4) throw new Error('tile empty')

  tileCache[key] = { bytes, ts: now }
  const keys = Object.keys(tileCache)
  if (keys.length > 24) {
    keys.sort((a, b) => tileCache[a].ts - tileCache[b].ts)
    for (let i = 0; i < keys.length - 24; i++) delete tileCache[keys[i]]
  }
  return bytes
}

function routeBox(pts, padM) {
  let minLat = 90
  let minLon = 180
  let maxLat = -90
  let maxLon = -180
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    if (p[0] < minLat) minLat = p[0]
    if (p[0] > maxLat) maxLat = p[0]
    if (p[1] < minLon) minLon = p[1]
    if (p[1] > maxLon) maxLon = p[1]
  }
  const lat0 = (minLat + maxLat) / 2
  const padLat = padM / 111320
  const padLon = padM / (111320 * Math.cos((lat0 * Math.PI) / 180))
  return [minLat - padLat, minLon - padLon, maxLat + padLat, maxLon + padLon]
}

// Zoom dari radius pandang rider, bukan span rute. z14 = detail penuh untuk area 2km.
function zoomForView(radiusM) {
  if (radiusM <= 1200) return 15
  if (radiusM <= 2500) return 14
  if (radiusM <= 5000) return 13
  return 12
}

function lonToTile(lon, z) {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, z))
}

function latToTile(lat, z) {
  const r = (lat * Math.PI) / 180
  return Math.floor(
    ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * Math.pow(2, z)
  )
}

function isFiniteLatLon(lat, lon) {
  return isFinite(lat) && isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
}

// Ambil tile di sekitar posisi rider (view radius 2000 m), bukan bbox rute.
// Ini menyelesaikan rute diagonal panjang yang sebelumnya drop ke z10 atau terpotong slice.
function tileListAround(lat, lon, z, radiusM) {
  const n = Math.pow(2, z)
  const latD = radiusM / 111320
  const lonD = radiusM / (111320 * Math.cos((lat * Math.PI) / 180))
  const x0 = Math.max(0, Math.min(n - 1, lonToTile(lon - lonD, z)))
  const x1 = Math.max(0, Math.min(n - 1, lonToTile(lon + lonD, z)))
  const y0 = Math.max(0, Math.min(n - 1, latToTile(lat + latD, z)))
  const y1 = Math.max(0, Math.min(n - 1, latToTile(lat - latD, z)))
  const out = []
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) out.push([x, y])
  }
  // Urutkan berdasarkan jarak tile ke posisi rider agar tile terdekat keluar duluan.
  const cx = (Math.pow(2, z) - 1) / 2
  out.sort((a, b) => {
    const da = (a[0] - (lonToTile(lon, z))) ** 2 + (a[1] - latToTile(lat, z)) ** 2
    const db = (b[0] - (lonToTile(lon, z))) ** 2 + (b[1] - latToTile(lat, z)) ** 2
    return da - db
  })
  return out
}

function simplifyGeo(coords, minM, close) {
  if (coords.length <= 2) return coords
  const out = [coords[0]]
  for (let i = 1; i < coords.length - 1; i++) {
    if (haversine(out[out.length - 1], coords[i]) >= minM) out.push(coords[i])
  }
  out.push(coords[coords.length - 1])
  if (close && out.length > 2) {
    const a = out[0]
    const b = out[out.length - 1]
    if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]])
  }
  return out
}

function mapKeyFor(pts) {
  let minLat = 90
  let minLon = 180
  let maxLat = -90
  let maxLon = -180
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    if (p[0] < minLat) minLat = p[0]
    if (p[0] > maxLat) maxLat = p[0]
    if (p[1] < minLon) minLon = p[1]
    if (p[1] > maxLon) maxLon = p[1]
  }
  return [
    minLat.toFixed(3),
    minLon.toFixed(3),
    maxLat.toFixed(3),
    maxLon.toFixed(3)
  ].join(',')
}

// Peta sekarang hanya bergantung pada posisi rider, bukan bbox rute. Key
// berbasis anchor membuat rute baru dari area yang sama memakai peta yang
// sudah ada (tidak fetch ulang / freeze lagi).
function mapAnchorKey(lat, lon) {
  return isFiniteLatLon(lat, lon) ? lat.toFixed(3) + ',' + lon.toFixed(3) : 'mid'
}

async function buildMapData(pts, key, anchorLat, anchorLon) {
  // Anchor adalah posisi rider saat request. Kalau tidak ada, pakai titik tengah rute.
  const anchor = isFiniteLatLon(anchorLat, anchorLon)
    ? [anchorLat, anchorLon]
    : pts[Math.floor(pts.length / 2)]
  const z = zoomForView(MAP_VIEW_RADIUS_M)
  // Bounding-box clip: lingkaran pandangan rider + sedikit toleransi.
  const bb = routeBox([anchor], MAP_VIEW_RADIUS_M * 1.15)
  // Selalu pakai tile di sekitar rider. Dulu tile difilter berdasarkan jarak ke
  // rute; saat rider sengaja keluar jalur, area di sekitar posisi asli jadi
  // berlubang dan jalan yang benar-benar ada tidak ikut terkirim.
  const tilesAll = tileListAround(anchor[0], anchor[1], z, MAP_VIEW_RADIUS_M)
  const finalTiles = tilesAll.slice(0, MAP_MAX_TILES)

  dbg('map tiles ' + finalTiles.length + ' z' + z)

  // 12 m di z14: cukup halus untuk layar 390px tanpa membengkakkan payload.
  const minLine = z >= 14 ? 12 : z === 13 ? 28 : 45
  const minPoly = z >= 14 ? 28 : z === 13 ? 40 : 55
  const lines = []
  const polys = []
  const labels = []
  const lineClasses = {
    motorway: 1,
    trunk: 1,
    primary: 1,
    secondary: 2,
    tertiary: 2,
    // OpenMapTiles menggabungkan residential/living_street/unclassified ke
    // class "minor". Tanpa ini, jalan kecil di sekitar rider tidak pernah ada.
    minor: 3,
    service: 3
  }
  const waterClasses = { river: 10, lake: 10, pond: 10, ocean: 10 }
  const landClasses = {
    grass: 11,
    wood: 12,
    park: 11,
    forest: 12,
    meadow: 11,
    recreation_ground: 11
  }

  function addTile(tile, tx, ty) {
    function addLayer(name, classMap, isPoly) {
      const layer = tile.layers[name]
      if (!layer) return
      const n = Math.pow(2, z)
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i)
        const srcClass = f.properties.class
        const cls = classMap[srcClass]
        if (!cls) continue
        let rings
        try {
          rings = f.loadGeometry()
        } catch (e) {
          continue
        }
        for (let r = 0; r < rings.length; r++) {
          const ring = rings[r]
          if (ring.length < 2) continue
          const coords = []
          for (let k = 0; k < ring.length; k++) {
            const p = ring[k]
            const wx = (tx + p.x / layer.extent) / n
            const wy = (ty + p.y / layer.extent) / n
            const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * wy))) * 180) / Math.PI
            const lon = wx * 360 - 180
            if (
              lat < bb[0] - 0.01 ||
              lat > bb[2] + 0.01 ||
              lon < bb[1] - 0.01 ||
              lon > bb[3] + 0.01
            ) {
              continue
            }
            coords.push([lat, lon])
          }
          if (coords.length < 2) continue
          // Batas radius per jenis jalan. Jalan besar tetap terlihat saat rider
          // keluar jalur; jalan lokal hanya di sekitar posisi agar peta ringan.
          const limit = isPoly
            ? MAP_DETAIL_RADIUS_M
            : srcClass === 'service'
              ? MAP_SERVICE_RADIUS_M
              : cls === 3
                ? MAP_LOCAL_RADIUS_M
                : MAP_DETAIL_RADIUS_M
          let near = false
          let minD = Infinity
          for (let k = 0; k < coords.length; k++) {
            const d = distM(coords[k][0], coords[k][1], anchor[0], anchor[1])
            if (d < minD) minD = d
            if (d <= limit) near = true
          }
          if (!near) continue
          const simp = simplifyGeo(coords, isPoly ? minPoly : minLine, isPoly)
          if (simp.length < (isPoly ? 3 : 2)) continue
          if (isPoly) {
            let pMinLat = 90
            let pMinLon = 180
            let pMaxLat = -90
            let pMaxLon = -180
            for (let k = 0; k < simp.length; k++) {
              const p = simp[k]
              if (p[0] < pMinLat) pMinLat = p[0]
              if (p[0] > pMaxLat) pMaxLat = p[0]
              if (p[1] < pMinLon) pMinLon = p[1]
              if (p[1] > pMaxLon) pMaxLon = p[1]
            }
            const w = haversine([pMinLat, pMinLon], [pMinLat, pMaxLon])
            const h = haversine([pMinLat, pMinLon], [pMaxLat, pMinLon])
            if (w * h < 2500) continue
          }
          const arr = [cls, simp.length]
          for (let k = 0; k < simp.length; k++) {
            arr.push(Math.round(simp[k][0] * 1e5), Math.round(simp[k][1] * 1e5))
          }
          const encoded = deltaEncode(arr)
          // Simpan jarak minimum ke rider; dipakai saat trim agar jalan lokal
          // yang paling dekat yang dipertahankan.
          encoded.d = minD
          ;(isPoly ? polys : lines).push(encoded)
        }
      }
    }

    // Layer terpisah: transportation_name hanya berisi geometri + nama jalan.
    // Ambil satu titik tengah per segmen untuk label di jam.
    function addLabels(tile, tx, ty) {
      const layer = tile.layers.transportation_name
      if (!layer) return
      const n = Math.pow(2, z)
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i)
        const srcClass = f.properties.class
        const cls = lineClasses[srcClass]
        if (!cls) continue
        let text = String(f.properties.name || f.properties.ref || '')
          .replace(/\s+/g, ' ')
          .trim()
        if (!text) continue
        if (/^Jalan\s+/i.test(text)) text = 'Jl. ' + text.slice(6)
        if (text.length > 24) text = text.slice(0, 24)
        let rings
        try {
          rings = f.loadGeometry()
        } catch (e) {
          continue
        }
        let best = null
        for (let r = 0; r < rings.length; r++) {
          const ring = rings[r]
          if (ring.length < 2) continue
          if (!best || ring.length > best.length) best = ring
        }
        if (!best) continue
        const coords = []
        for (let k = 0; k < best.length; k++) {
          const p = best[k]
          const wx = (tx + p.x / layer.extent) / n
          const wy = (ty + p.y / layer.extent) / n
          const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * wy))) * 180) / Math.PI
          const lon = wx * 360 - 180
          if (
            lat < bb[0] - 0.01 ||
            lat > bb[2] + 0.01 ||
            lon < bb[1] - 0.01 ||
            lon > bb[3] + 0.01
          ) {
            continue
          }
          coords.push([lat, lon])
        }
        if (coords.length < 2) continue
        const mid = coords[Math.floor(coords.length / 2)]
        let minD = Infinity
        for (let k = 0; k < coords.length; k++) {
          const d = distM(coords[k][0], coords[k][1], anchor[0], anchor[1])
          if (d < minD) minD = d
        }
        const limit =
          srcClass === 'service'
            ? MAP_SERVICE_RADIUS_M
            : cls === 3
              ? MAP_LOCAL_RADIUS_M
              : MAP_DETAIL_RADIUS_M
        if (minD > limit) continue
        labels.push({ lat: mid[0], lon: mid[1], text, cls, dist: minD })
      }
    }

    addLayer('transportation', lineClasses, false)
    addLayer('water', waterClasses, true)
    addLayer('landcover', landClasses, true)
    addLayer('landuse', landClasses, true)
    addLabels(tile, tx, ty)
  }

  let okTiles = 0
  for (let i = 0; i < finalTiles.length; i += 3) {
    const batch = finalTiles.slice(i, i + 3)
    const bufs = await Promise.all(
      batch.map((t) =>
        fetchTile(z, t[0], t[1]).catch((e) => {
          dbg('tile err ' + (e && e.message ? e.message : e))
          return null
        })
      )
    )
    for (let k = 0; k < batch.length; k++) {
      if (!bufs[k]) continue
      try {
        addTile(new VectorTile(new Pbf(bufs[k])), batch[k][0], batch[k][1])
        okTiles += 1
      } catch (e) {
        dbg('decode err ' + (e && e.message ? e.message : e))
      }
    }
  }

  if (okTiles === 0) throw new Error('Peta gagal dimuat')

  let totalPoints = 0
  for (let i = 0; i < lines.length; i++) totalPoints += lines[i][1]
  for (let i = 0; i < polys.length; i++) totalPoints += polys[i][1]
  // Batasi payload agar transfer BLE pertama tidak membuat jam freeze.
  // Urutan prioritas: jalan besar dulu, lalu jalan lokal terdekat ke rider.
  if (totalPoints > 3800 || lines.length > 360) {
    lines.sort((a, b) => a[0] - b[0] || (a.d || 0) - (b.d || 0))
    const kept = []
    let used = 0
    for (let i = 0; i < lines.length; i++) {
      if (kept.length >= 360) break
      if (used + lines[i][1] > 3200) continue
      kept.push(lines[i])
      used += lines[i][1]
    }
    lines.length = 0
    for (let i = 0; i < kept.length; i++) lines.push(kept[i])
    dbg('map trim ' + lines.length)
  }

  // Pilih label yang tidak bertumpuk. Jalan lokal hanya yang dekat supaya
  // label tidak muncul untuk jalan yang geometrinya ikut terpotong.
  labels.sort((a, b) => a.cls - b.cls || a.dist - b.dist)
  const pickedLabels = []
  for (let i = 0; i < labels.length; i++) {
    if (pickedLabels.length >= MAP_MAX_LABELS) break
    const l = labels[i]
    if (l.cls === 3 && l.dist > 600) continue
    let tooClose = false
    for (let k = 0; k < pickedLabels.length; k++) {
      const c = pickedLabels[k]
      const d = haversine([l.lat, l.lon], [c.lat, c.lon])
      // Nama yang sama diulang tiap 600 m; nama berbeda cukup 110 m.
      if (c.text === l.text ? d < 600 : d < 110) {
        tooClose = true
        break
      }
    }
    if (!tooClose) pickedLabels.push(l)
  }

  // Delta-encoding: koordinat disimpan sebagai delta int dari titik sebelumnya.
  // Titik pertama absolut (×1e5), sisanya delta. Ini memangkas ukuran BLE jauh
  // karena delta antar titik berurutan biasanya kecil (puluhan/ratusan).
  const data = { v: 4, z, key, l: [], p: [], labels: [] }
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i]
    // a = [cls, n, lat0, lon0, dlat1, dlon1, ...]
    for (let k = 0; k < a.length; k++) data.l.push(a[k])
  }
  for (let i = 0; i < polys.length; i++) {
    const a = polys[i]
    for (let k = 0; k < a.length; k++) data.p.push(a[k])
  }
  for (let i = 0; i < pickedLabels.length; i++) {
    const l = pickedLabels[i]
    data.labels.push([
      Math.round(l.lat * 1e5),
      Math.round(l.lon * 1e5),
      l.text,
      l.cls
    ])
  }
  data.n = lines.length + polys.length
  return data
}

// Helper: ubah simp array [lat,lon,...] absolut -> delta.
function deltaEncode(arr) {
  // arr = [cls, n, lat0, lon0, lat1, lon1, ...]
  const out = [arr[0], arr[1]]
  let prevLat = 0
  let prevLon = 0
  for (let i = 2; i < arr.length; i += 2) {
    const lat = arr[i]
    const lon = arr[i + 1]
    if (i === 2) {
      out.push(lat, lon)
    } else {
      out.push(lat - prevLat, lon - prevLon)
    }
    prevLat = lat
    prevLon = lon
  }
  return out
}

async function handleMapRequest(ctx, msg) {
  const pts = msg.params && msg.params.pts
  if (!Array.isArray(pts) || pts.length < 2) {
    ctx.response({ data: { error: 'Map points missing' } })
    return
  }

  const key = (msg.params && msg.params.key) || mapKeyFor(pts)
  const anchorLat = msg.params && Number(msg.params.lat)
  const anchorLon = msg.params && Number(msg.params.lon)
  // Cache hanya bergantung pada area rider. Rute berbeda dari titik yang sama
  // tetap memakai peta yang sama.
  const anchorKey = mapAnchorKey(anchorLat, anchorLon)
  const cacheKey = anchorKey === 'mid' ? 'mid@' + key : 'm4@' + anchorKey
  const cached = mapCache[cacheKey]
  if (cached && Date.now() - cached.ts < MAP_TTL) {
    dbg('map cache ' + cached.data.n + 'f')
    // Key mengikuti permintaan terbaru supaya jam bisa mencocokkan cache.
    ctx.response({ data: { result: Object.assign({}, cached.data, { key }) } })
    return
  }

  try {
    const data = await buildMapData(pts, key, anchorLat, anchorLon)
    mapCache[cacheKey] = { data, ts: Date.now() }
    const keys = Object.keys(mapCache)
    if (keys.length > 6) {
      keys.sort((a, b) => mapCache[a].ts - mapCache[b].ts)
      for (let i = 0; i < keys.length - 6; i++) delete mapCache[keys[i]]
    }
    // Ukuran log dari jumlah koordinat, tanpa stringify ekstra (framework
    // sendiri yang men-serialize untuk dikirim lewat BLE).
    let coordCount = 0
    for (let i = 0; i < data.l.length; i++) coordCount++
    for (let i = 0; i < data.p.length; i++) coordCount++
    dbg('map ok ' + data.n + 'f ' + coordCount + ' items z' + data.z)
    ctx.response({ data: { result: data } })
  } catch (e) {
    const msgText = e && e.message ? e.message : String(e)
    dbg('map ERR ' + msgText)
    ctx.response({ data: { error: msgText } })
  }
}


function normDir(d) {
  if (!isFinite(d)) return 0
  let n = ((d % 360) + 360) % 360
  if (n > 180) n -= 360
  return Math.round(n)
}

// Arah keluar bundaran dari nomor exit (lalu lintas kiri: exit 1 = kiri).
// Dipakai hanya kalau bearing OSRM tidak tersedia.
function rbDirFromExit(ex) {
  if (ex === 1) return -90
  if (ex === 3) return 90
  if (ex !== null && ex !== undefined && ex >= 4) return 180
  return 0
}

function mapTurn(type, modifier, exit) {
  if (type === 'arrive') return 'A'
  if (type === 'depart') return 'D'
  // Bundaran: entry (rotary/roundabout/roundabout turn) dan exit
  // (exit rotary/exit roundabout) memakai glyph RB yang sama supaya fase
  // "masuk bundaran" dan "ambil pintu keluar" tampil konsisten.
  if (
    type === 'rotary' ||
    type === 'roundabout' ||
    type === 'roundabout turn' ||
    type === 'exit rotary' ||
    type === 'exit roundabout'
  ) {
    if (exit === 1) return 'RB1'
    if (exit === 2) return 'RB2'
    if (exit === 3) return 'RB3'
    if (exit === 4) return 'RB4'
    return 'RB'
  }
  // Sinyal OSRM asli (terlihat di profil motor): merge + ramp.
  if (type === 'merge') return 'MG'
  if (type === 'on ramp' || type === 'off ramp') {
    return (modifier || '').indexOf('left') >= 0 ? 'RPL' : 'RPR'
  }
  if (type === 'fork') {
    return (modifier || '').indexOf('left') >= 0 ? 'FL' : 'FR'
  }
  // Heuristik keep: continue/end of road dengan sisi kiri/kanan.
  if (type === 'end of road' || type === 'continue') {
    const mod = modifier || ''
    if (mod.indexOf('left') >= 0) return 'KL'
    if (mod.indexOf('right') >= 0) return 'KR'
    return 'S'
  }
  // Lanjut jalan yang sama (cuma ganti nama): bukan belokan, jangan getar.
  if (type === 'new name' || type === 'notification') return 'S'
  const mod = modifier || ''
  if (mod.indexOf('uturn') >= 0) return 'U'
  if (mod.indexOf('sharp left') >= 0) return 'SHL'
  if (mod.indexOf('sharp right') >= 0) return 'SHR'
  if (mod.indexOf('slight left') >= 0) return 'SL'
  if (mod.indexOf('slight right') >= 0) return 'SR'
  if (mod.indexOf('left') >= 0) return 'L'
  if (mod.indexOf('right') >= 0) return 'R'
  return 'S'
}

function routeMode() {
  const m = settings.settingsStorage.getItem('routeMode') || 'bike'
  return m === 'motor' ? 'motor' : 'bike'
}

function configKey() {
  return (
    routeMode() +
    '|' +
    (settings.settingsStorage.getItem('destQuery') || '') +
    '|' +
    (settings.settingsStorage.getItem('originQuery') || '') +
    '|' +
    (settings.settingsStorage.getItem('configRevision') || '')
  )
}

function staticMapUrl(a, b, routePts, pointCap) {
  const points = []
  if (a) points.push(a.lon + ',' + a.lat + ',pm2blm')
  if (b) points.push(b.lon + ',' + b.lat + ',pm2rdm')

  let center = ''
  let zoom = 14

  if (routePts && routePts.length >= 2) {
    let minLat = 90
    let minLon = 180
    let maxLat = -90
    let maxLon = -180
    for (let i = 0; i < routePts.length; i++) {
      const p = routePts[i]
      if (p[0] < minLat) minLat = p[0]
      if (p[0] > maxLat) maxLat = p[0]
      if (p[1] < minLon) minLon = p[1]
      if (p[1] > maxLon) maxLon = p[1]
    }
    center = ((minLon + maxLon) / 2).toFixed(6) + ',' + ((minLat + maxLat) / 2).toFixed(6)
    const spanLat = haversine([minLat, minLon], [maxLat, minLon])
    const spanLon = haversine([minLat, minLon], [minLat, maxLon])
    const span = Math.max(spanLat, spanLon)
    zoom = span < 1200 ? 15 : span < 3000 ? 14 : span < 8000 ? 13 : 12
  } else if (a && b) {
    center = ((a.lon + b.lon) / 2).toFixed(6) + ',' + ((a.lat + b.lat) / 2).toFixed(6)
    const d = haversine([a.lat, a.lon], [b.lat, b.lon])
    zoom = d < 1500 ? 15 : d < 4000 ? 14 : d < 10000 ? 13 : 12
  } else if (a || b) {
    const p = a || b
    center = p.lon + ',' + p.lat
    zoom = 15
  } else {
    return ''
  }

  let polyline = ''
  if (routePts && routePts.length >= 2) {
    // Yandex Static API menolak polyline >100 titik ("Too many polyline
    // coords"). Rute 10 km bisa punya 300 titik, jadi pratinjau dibatasi 90.
    const maxPreviewPts = pointCap || 90
    const step = Math.max(
      1,
      Math.ceil((routePts.length - 1) / (maxPreviewPts - 1))
    )
    const coords = []
    for (let i = 0; i < routePts.length; i += step) {
      coords.push(routePts[i][1].toFixed(6) + ',' + routePts[i][0].toFixed(6))
    }
    const last = routePts[routePts.length - 1]
    const lastText = last[1].toFixed(6) + ',' + last[0].toFixed(6)
    if (coords.length >= maxPreviewPts) coords.length = maxPreviewPts - 1
    if (coords[coords.length - 1] !== lastText) coords.push(lastText)
    polyline = '&pl=c:f5b942,w:7,' + coords.join(',')
  }

  return (
    'https://static-maps.yandex.ru/1.x/?lang=en_US&ll=' +
    center +
    '&z=' +
    zoom +
    '&l=map&size=600,360&pt=' +
    points.join('~') +
    polyline +
    '&t=' +
    Date.now()
  )
}

function clearPreview() {
  try {
    settings.settingsStorage.setItem('preview', '')
  } catch (e) {
    // ignore
  }
}

async function refreshPreview() {
  if (previewBusy) {
    previewQueued = true
    return
  }
  previewBusy = true

  try {
    const destQ = (settings.settingsStorage.getItem('destQuery') || '').trim()
    const originQ = (settings.settingsStorage.getItem('originQuery') || '').trim()
    const title = (settings.settingsStorage.getItem('routeTitle') || '').trim()

    if (!destQ) {
      clearPreview()
      setRouteStatus('Isi tujuan lalu simpan rute.', 'idle')
      return
    }

    setRouteStatus('Menyiapkan rute...', 'busy')

    let dest = null
    try {
      dest = await geocode(destQ)
    } catch (e) {
      dbg('preview dest err ' + (e && e.message ? e.message : e))
      clearPreview()
      setRouteStatus(friendlyError(e, 'Tujuan tidak ditemukan.'), 'error')
      return
    }

    let origin = null
    let originFailed = false
    if (originQ) {
      try {
        await delay(1100)
        origin = await geocode(originQ)
      } catch (e) {
        originFailed = true
        dbg('preview origin err ' + (e && e.message ? e.message : e))
      }
    }

    setRouteStatus('Menghitung rute sepeda...', 'busy')

    let routePts = null
    let routeSteps = null
    let dist = -1
    let dur = -1
    if (origin) {
      try {
        const route = await computeRoute(origin.lat, origin.lon, dest)
        routePts = route.pts
        routeSteps = route.steps
        dist = route.totalM
        dur = route.totalS
      } catch (e) {
        dbg('preview route err ' + (e && e.message ? e.message : e))
        dist = Math.round(
          haversine([origin.lat, origin.lon], [dest.lat, dest.lon])
        )
      }
    }

    let url = staticMapUrl(origin, dest, routePts)
    // Fallback deterministik: kalau URL tetap kepanjangan (provider menolak),
    // turunkan jumlah titik; kalau masih gagal, pakai peta marker saja.
    if (url && url.length > 2400) url = staticMapUrl(origin, dest, routePts, 45)
    if (!url) url = staticMapUrl(origin, dest, null)
    const previewSteps = Array.isArray(routeSteps)
      ? routeSteps.map((s) => ({
          at: Math.round(s.at || 0),
          turn: s.turn || 'S',
          name: (s.name || '').slice(0, 40),
          dist: Math.round(s.dist || 0),
          ...(isFinite(s.dir) ? { dir: s.dir } : {}),
          ...(isFinite(s.rbExitAt) ? { rbExitAt: Math.round(s.rbExitAt) } : {})
        }))
      : null
    const previewData = {
      title,
      dest,
      origin,
      url,
      dist,
      dur,
      mode: routeMode(),
      steps: previewSteps,
      hasRoute: !!routePts,
      destQuery: destQ,
      originQuery: originQ,
      originSource: origin ? 'manual' : 'none',
      v: 4,
      updated: Date.now()
    }

    settings.settingsStorage.setItem('preview', JSON.stringify(previewData))
    dbg('preview ready' + (routePts ? ' + route' : ''))

    if (origin && routePts) {
      const durText = dur > 0 ? ' · ' + Math.max(1, Math.round(dur / 60)) + ' mnt' : ''
      const modeLabel = previewData.mode === 'motor' ? 'Rute motor' : 'Rute sepeda'
      setRouteStatus(modeLabel + ' siap · ' + kmText(dist) + durText, 'ok')
    } else if (origin) {
      setRouteStatus('Titik siap · rute tidak ditemukan.', 'warn')
    } else if (originFailed) {
      setRouteStatus('Awal tidak ditemukan · tujuan tetap tersimpan.', 'warn')
    } else {
      setRouteStatus('Tujuan siap · tambahkan awal untuk pratinjau rute.', 'warn')
    }
  } catch (e) {
    dbg('preview err ' + (e && e.message ? e.message : e))
    setRouteStatus(friendlyError(e, 'Gagal menyiapkan pratinjau.'), 'error')
  } finally {
    previewBusy = false
    if (previewQueued) {
      previewQueued = false
      setTimeout(refreshPreview, 0)
    }
  }
}

function onConfigChanged() {
  if (changeTimer) clearTimeout(changeTimer)

  changeTimer = setTimeout(() => {
    changeTimer = null
    const rev = String(Date.now())
    settings.settingsStorage.setItem('configRevision', rev)
    geocodeCache.clear()
    routeCache = { key: '', result: null, ts: 0 }
    dbg('config rev ' + rev)

    try {
      messageBuilder.call({ method: 'CONFIG_CHANGED', params: { revision: rev } }).catch(() => {})
    } catch (e) {
      // ignore
    }

    refreshPreview()
  }, 900)
}

async function computeRoute(originLat, originLon, dest) {
  const mode = routeMode()
  const key =
    mode +
    ';' +
    originLat.toFixed(4) +
    ',' +
    originLon.toFixed(4) +
    ';' +
    dest.lat.toFixed(4) +
    ',' +
    dest.lon.toFixed(4)

  const now = Date.now()
  if (routeCache.result && routeCache.key === key && now - routeCache.ts < 60000) {
    return routeCache.result
  }

  const url =
    ROUTE_BASE[mode] +
    '/' +
    originLon.toFixed(6) +
    ',' +
    originLat.toFixed(6) +
    ';' +
    dest.lon.toFixed(6) +
    ',' +
    dest.lat.toFixed(6) +
    '?overview=full&steps=true&geometries=geojson&alternatives=false'

  dbg('osrm start')
  const data = await withTimeout(fetchJson(url), 20000, 'OSRM')
  dbg('osrm ' + (data && data.code))

  if (!data || data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
    throw new Error('Rute tidak ditemukan (OSRM: ' + (data && data.code) + ')')
  }

  const route = data.routes[0]
  const coords = route.geometry.coordinates.map((c) => [c[1], c[0]])
  // 300 titik: cukup rapat supaya garis rute tetap menempel di jalan
  // (deviasi < ~4 m) tapi masih wajar untuk BLE.
  const pts = simplify(coords, 15, 300)

  // Jarak kumulatif polyline hasil penyederhanaan (sama dengan basis cum di jam)
  const cumPoly = [0]
  for (let i = 1; i < pts.length; i++) cumPoly.push(cumPoly[i - 1] + haversine(pts[i - 1], pts[i]))
  const polyTotal = cumPoly[cumPoly.length - 1] || 1
  const osrmTotal = route.distance || polyTotal

  // Proyeksikan setiap maneuver OSRM ke polyline: cari titik coords terdekat,
  // lalu petakan ke indeks pts (DP mempertahankan subset dari coords).
  function projectToPoly(lat, lon) {
    let ci = 0
    let bestD = Infinity
    for (let i = 0; i < coords.length; i++) {
      const d = haversine([lat, lon], coords[i])
      if (d < bestD) {
        bestD = d
        ci = i
      }
    }
    const target = coords[ci]
    let pi = 0
    bestD = Infinity
    for (let i = 0; i < pts.length; i++) {
      const d = haversine(target, pts[i])
      if (d < bestD) {
        bestD = d
        pi = i
      }
    }
    return cumPoly[pi]
  }

  const rawSteps = route.legs && route.legs[0] && route.legs[0].steps ? route.legs[0].steps : []
  const steps = []
  const rbStack = []
  let cumOsrm = 0
  for (let i = 0; i < rawSteps.length; i++) {
    const s = rawSteps[i]
    const type = s.maneuver ? s.maneuver.type : 'turn'
    const mod = s.maneuver ? s.maneuver.modifier : ''
    const exit = s.maneuver && typeof s.maneuver.exit === 'number' ? s.maneuver.exit : null
    if (type !== 'depart') {
      const m = s.maneuver || {}
      const mLat = typeof m.location === 'object' && m.location ? m.location[1] : null
      const mLon = typeof m.location === 'object' && m.location ? m.location[0] : null
      // Skala OSRM->polyline agar total tetap cocok dengan totalM jam.
      const at = isFinite(mLat) && isFinite(mLon)
        ? Math.round(projectToPoly(mLat, mLon) * (osrmTotal / polyTotal))
        : Math.round(cumOsrm)
      const turn = mapTurn(type, mod, exit)
      const step = {
        at,
        turn,
        name: s.name || '',
        dist: Math.round(s.distance || 0)
      }
      // Arah putar: sudut signed bearing_before -> bearing_after dari OSRM.
      if (isFinite(m.bearing_before) && isFinite(m.bearing_after)) {
        step.dir = normDir(m.bearing_after - m.bearing_before)
      }
      // Pasangkan entry/exit bundaran supaya fase "di dalam bundaran" bisa
      // dirender dengan panah kemajuan yang sama.
      if (type === 'rotary' || type === 'roundabout' || type === 'roundabout turn') {
        if (typeof exit === 'number') {
          rbStack.push({ exit, index: steps.length })
        }
      } else if (type === 'exit rotary' || type === 'exit roundabout') {
        for (let k = rbStack.length - 1; k >= 0; k--) {
          if (rbStack[k].exit !== exit) continue
          steps[rbStack[k].index].rbExitAt = at
          step.rbEntryAt = steps[rbStack[k].index].at
          rbStack.splice(k, 1)
          break
        }
      }
      // Arah keluar bundaran: dari bearing exit OSRM kalau ada, kalau tidak
      // dari nomor exit (lalu lintas kiri: exit 1 = kiri).
      if (turn === 'RB' || turn === 'RB1' || turn === 'RB2' || turn === 'RB3' || turn === 'RB4') {
        if (isFinite(m.bearing_before) && isFinite(m.bearing_after)) {
          step.rbDir = normDir(m.bearing_after - m.bearing_before)
        } else {
          step.rbDir = rbDirFromExit(exit)
        }
      }
      steps.push(step)
    }
    cumOsrm += s.distance || 0
  }

  // Jaga monotonik: proyeksi ke polyline bisa mundur beberapa meter,
  // padahal pemilihan step di jam mengasumsikan urutan menaik.
  let lastAt = -1
  for (let i = 0; i < steps.length; i++) {
    if (!isFinite(steps[i].at)) steps[i].at = lastAt >= 0 ? lastAt : 0
    if (steps[i].at < lastAt) steps[i].at = lastAt
    lastAt = steps[i].at
  }

  const result = {
    dest: dest.name,
    mode,
    pts,
    steps,
    totalM: Math.round(osrmTotal),
    totalS: Math.round(route.duration || 0),
    configKey: configKey()
  }

  routeCache = { key, result, ts: now }
  return result
}

async function handleRouteRequest(ctx, msg) {
  const query = settings.settingsStorage.getItem('destQuery') || ''
  if (!query) {
    ctx.response({ data: { error: 'Tujuan belum diisi di Settings' } })
    return
  }

  let lat = msg.params && Number(msg.params.lat)
  let lon = msg.params && Number(msg.params.lon)
  let preview = false

  try {
    if (!isFinite(lat) || !isFinite(lon)) {
      const originQuery = settings.settingsStorage.getItem('originQuery') || ''
      if (!originQuery) {
        ctx.response({ data: { error: 'GPS belum siap dan titik awal belum diisi' } })
        return
      }
      dbg('origin geocode')
      const origin = await geocode(originQuery)
      lat = origin.lat
      lon = origin.lon
      preview = true
    }

    dbg('dest geocode')
    const dest = await geocode(query)

    if (haversine([lat, lon], [dest.lat, dest.lon]) < 5) {
      throw new Error('Titik awal dan tujuan sama')
    }

    const route = await computeRoute(lat, lon, dest)
    route.preview = preview

    dbg('respond ' + route.pts.length + ' pts')
    ctx.response({ data: { result: route } })
  } catch (e) {
    const msgText = e && e.message ? e.message : String(e)
    dbg('ERR ' + msgText)
    ctx.response({ data: { error: msgText } })
  }
}

AppSideService({
  onInit() {
    dbg('side onInit')

    messageBuilder.listen(() => {
      dbg('side listen')
      try {
        messageBuilder.sendShake()
        dbg('shake -> device')
      } catch (e) {
        dbg('shake err')
      }
      setTimeout(() => {
        try {
          messageBuilder.sendShake()
        } catch (e) {
          // ignore
        }
      }, 1500)
      setTimeout(() => {
        try {
          messageBuilder.sendShake()
        } catch (e) {
          // ignore
        }
      }, 4000)
    })

    messageBuilder.on('request', (ctx) => {
      let msg = null
      try {
        msg = messageBuilder.buf2Json(ctx.request.payload)
      } catch (e) {
        ctx.response({ data: { error: 'parse-error' } })
        return
      }

      dbg('req ' + (msg && msg.method))
      try {
        messageBuilder.sendShake()
      } catch (e) {
        // ignore
      }

      if (!msg) {
        ctx.response({ data: { error: 'empty' } })
      } else if (msg.method === 'GET_STATUS') {
        ctx.response({ data: { result: 'ok', ts: Date.now() } })
      } else if (msg.method === 'GET_DEST') {
        ctx.response({
          data: {
            result: {
              destQuery: settings.settingsStorage.getItem('destQuery') || '',
              originQuery: settings.settingsStorage.getItem('originQuery') || '',
              title: settings.settingsStorage.getItem('routeTitle') || '',
              revision: settings.settingsStorage.getItem('configRevision') || '',
              configKey: configKey()
            }
          }
        })
      } else if (msg.method === 'GET_ROUTE' || msg.method === 'REROUTE') {
        handleRouteRequest(ctx, msg)
      } else if (msg.method === 'GET_MAP') {
        handleMapRequest(ctx, msg)
      } else {
        ctx.response({ data: { error: 'unknown-method' } })
      }
    })

    settings.settingsStorage.addListener('change', ({ key, newValue }) => {
      if (key === 'saveNonce') {
        dbg('save trigger ' + newValue)
        onConfigChanged()
      }
    })

    try {
      const hasDest = !!settings.settingsStorage.getItem('destQuery')
      let saved = null
      try {
        saved = JSON.parse(settings.settingsStorage.getItem('preview') || 'null')
      } catch (e) {
        saved = null
      }
      const age = saved && saved.updated ? Date.now() - saved.updated : Infinity
      if (hasDest && (!saved || saved.v !== 4 || age > 15 * 60 * 1000)) {
        setTimeout(refreshPreview, 400)
      }
    } catch (e) {
      // ignore
    }

    try {
      messageBuilder.sendShake()
      dbg('initial shake')
    } catch (e) {
      dbg('initial shake err')
    }
  },

  onRun() {},

  onDestroy() {
    dbg('side onDestroy')
  }
})
