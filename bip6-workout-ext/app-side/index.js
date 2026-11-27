import { MessageBuilder } from '../shared/message-side'

const messageBuilder = new MessageBuilder()

const NOMINATIM = 'https://nominatim.openstreetmap.org/search'
const OSRM = 'https://routing.openstreetmap.de/routed-bike/route/v1/cycling'
const UA = 'BikeNavEXT/1.5 (personal Zepp OS project)'

let geocodeCache = { query: '', result: null, ts: 0 }
let routeCache = { key: '', result: null, ts: 0 }
let debugLines = []
let changeTimer = null
let previewBusy = false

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
  try {
    settings.settingsStorage.setItem('debugLog', JSON.stringify(debugLines))
    settings.settingsStorage.setItem('cmdStatus', msg)
  } catch (e) {
    // ignore
  }
  console.log('bikenav-side', msg)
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
  if (geocodeCache.result && geocodeCache.query === query && now - geocodeCache.ts < 3600000) {
    return geocodeCache.result
  }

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

  geocodeCache = { query, result, ts: now }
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

function simplify(points, minM, maxPts) {
  if (points.length <= 2) return points

  const out = [points[0]]
  for (let i = 1; i < points.length - 1; i++) {
    if (haversine(out[out.length - 1], points[i]) >= minM) {
      out.push(points[i])
    }
  }
  out.push(points[points.length - 1])

  if (out.length <= maxPts) return out

  const step = Math.ceil(out.length / maxPts)
  const thinned = []
  for (let i = 0; i < out.length; i += step) thinned.push(out[i])
  if (thinned[thinned.length - 1] !== out[out.length - 1]) {
    thinned.push(out[out.length - 1])
  }
  return thinned
}

function mapTurn(type, modifier) {
  if (type === 'arrive') return 'A'
  if (type === 'depart') return 'D'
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

function configKey() {
  return (
    (settings.settingsStorage.getItem('destQuery') || '') +
    '|' +
    (settings.settingsStorage.getItem('originQuery') || '') +
    '|' +
    (settings.settingsStorage.getItem('configRevision') || '')
  )
}

function staticMapUrl(a, b) {
  const points = []
  if (a) points.push(a.lon + ',' + a.lat + ',pm2blm')
  if (b) points.push(b.lon + ',' + b.lat + ',pm2rdm')

  let center = ''
  let zoom = 14

  if (a && b) {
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

  return (
    'https://static-maps.yandex.ru/1.x/?lang=en_US&ll=' +
    center +
    '&z=' +
    zoom +
    '&l=map&size=600,300&pt=' +
    points.join('~') +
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
  if (previewBusy) return
  previewBusy = true

  try {
    const destQ = settings.settingsStorage.getItem('destQuery') || ''
    const originQ = settings.settingsStorage.getItem('originQuery') || ''

    if (!destQ) {
      clearPreview()
      return
    }

    const dest = await geocode(destQ)
    let origin = null
    if (originQ) {
      await delay(1100)
      origin = await geocode(originQ)
    }

    const url = staticMapUrl(origin, dest)
    const dist = origin ? Math.round(haversine([origin.lat, origin.lon], [dest.lat, dest.lon])) : -1

    settings.settingsStorage.setItem(
      'preview',
      JSON.stringify({ origin, dest, url, dist, updated: Date.now() })
    )
    dbg('preview ready')
  } catch (e) {
    dbg('preview err ' + (e && e.message ? e.message : e))
  } finally {
    previewBusy = false
  }
}

function onConfigChanged() {
  if (changeTimer) clearTimeout(changeTimer)

  changeTimer = setTimeout(() => {
    changeTimer = null
    const rev = String(Date.now())
    settings.settingsStorage.setItem('configRevision', rev)
    geocodeCache = { query: '', result: null, ts: 0 }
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
  const key =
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
    OSRM +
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
  const pts = simplify(coords, 15, 150)

  const rawSteps = route.legs && route.legs[0] && route.legs[0].steps ? route.legs[0].steps : []
  const steps = []
  let cum = 0
  for (let i = 0; i < rawSteps.length; i++) {
    const s = rawSteps[i]
    const type = s.maneuver ? s.maneuver.type : 'turn'
    const mod = s.maneuver ? s.maneuver.modifier : ''
    if (type !== 'depart') {
      steps.push({
        at: Math.round(cum),
        turn: mapTurn(type, mod),
        name: s.name || '',
        dist: Math.round(s.distance || 0)
      })
    }
    cum += s.distance || 0
  }

  const result = {
    dest: dest.name,
    pts,
    steps,
    totalM: Math.round(route.distance || 0),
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
              revision: settings.settingsStorage.getItem('configRevision') || '',
              configKey: configKey()
            }
          }
        })
      } else if (msg.method === 'GET_ROUTE' || msg.method === 'REROUTE') {
        handleRouteRequest(ctx, msg)
      } else {
        ctx.response({ data: { error: 'unknown-method' } })
      }
    })

    settings.settingsStorage.addListener('change', ({ key, newValue }) => {
      if (key === 'destQuery' || key === 'originQuery') {
        dbg(key + ' saved')
        onConfigChanged()
      }
    })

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
