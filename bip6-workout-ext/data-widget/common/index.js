import * as hmUI from '@zos/ui'
import { px, log } from '@zos/utils'
import { getPackageInfo } from '@zos/app'
import * as ble from '@zos/ble'
import { Geolocation, Vibrator, VIBRATOR_SCENE_SHORT_STRONG, Compass, checkSensor, FREQ_MODE_NORMAL } from '@zos/sensor'
import { getSportData } from '@zos/app-access'
import { LocalStorage } from '@zos/storage'
import { MessageBuilder } from '../../shared/message'

const TAG = 'bikenav-ext'
const W = px(390)
const H = px(450)
const DEBUG_MAX = 3

let geo = null
let geoListener = null
let gnssListener = null
let canvas = null
let gpsLabel = null
let routeLabel = null
let statusLabel = null
let nextLabel = null
let debugLabel = null
let messageBuilder = null
let vibrator = null
let speedTimer = null
let previewTimer = null
let watchdogTimer = null
let pageLogger = null
let compass = null
let compassListener = null

let route = null
let routeSource = null
let routePending = false
let lastRouteAttempt = 0
let destName = ''
let latestConfigKey = ''
let userLat = null
let userLon = null
let gpsState = 'idle'
let satText = '-'
let speedText = '-'
let stage = 'boot'
let debugLines = []
let mapRadius = 300
let currentTurn = ''
let lastBuzzStep = -1
let offRoute = false
let offRouteSince = 0
let arrived = false
let lastSegIndex = 0
let needGlobalMatch = true
let compassHeading = null
let compassCalibrated = false
let compassAvailable = true
let lastCompassAt = 0
let compassText = 'C--'
let gpsCourse = null
let prevFix = null
let gpsLineText = ''
let viewMode = 'heading'
let mapRotation = 0
let currentBearing = 0
let routeBehind = false
let behindSince = 0
let warnText = ''
let zoomOverrideUntil = 0
let lastRedrawAt = 0
let lastDrawnHeading = -999
let debugVisible = false
let debugTapCount = 0
let debugTapTimer = null
let statusText = ''
let statusTimer = null
let storage = null

try {
  storage = new LocalStorage()
} catch (e) {
  storage = null
}
let mapData = null
let mapKey = ''
let mapPending = false
let mapWatchdog = null
let mapToken = 0
let mapLines = []
let mapPolys = []
let mapLineClasses = { 1: [], 2: [], 3: [] }
let mapFeatureCount = 0

const TERMINAL = {
  done: 1,
  error: 1,
  'route-timeout': 1,
  'side-fail': 1
}

function two(n) {
  return n < 10 ? '0' + n : '' + n
}

function clock() {
  const d = new Date()
  return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds())
}

function formatEta(remaining, totalS, distM) {
  if (!totalS || !distM || !isFinite(totalS) || !isFinite(distM)) return ''
  const sec = Math.max(0, Math.round((totalS * remaining) / distM))
  if (sec < 30) return ''
  const d = new Date(Date.now() + sec * 1000)
  return 'ETA ' + two(d.getHours()) + ':' + two(d.getMinutes())
}

function roundTurnDistance(m) {
  if (m < 50) return Math.max(5, Math.round(m / 5) * 5)
  if (m < 200) return Math.round(m / 10) * 10
  if (m < 1000) return Math.round(m / 25) * 25
  return Math.round(m / 100) * 100
}

function dbg(msg) {
  debugLines.push(clock() + ' ' + msg)
  if (debugLines.length > DEBUG_MAX) debugLines.shift()
  if (debugVisible) setText(debugLabel, debugLines.join('\n'))
  console.log(TAG, msg)
}

function setText(widget, text) {
  if (widget) widget.setProperty(hmUI.prop.TEXT, text)
}

function setStatus(text, ms) {
  if (statusTimer) {
    clearTimeout(statusTimer)
    statusTimer = null
  }
  if (text === statusText && statusLabel) return
  statusText = text || ''
  setText(statusLabel, statusText)
  if (ms && statusText) {
    statusTimer = setTimeout(() => {
      statusTimer = null
      statusText = ''
      setText(statusLabel, '')
    }, ms)
  }
}

function onDebugTap() {
  debugTapCount += 1
  if (debugTapTimer) clearTimeout(debugTapTimer)
  debugTapTimer = setTimeout(() => {
    debugTapTimer = null
    debugTapCount = 0
  }, 1200)
  if (debugTapCount >= 3) {
    debugTapCount = 0
    debugVisible = !debugVisible
    setText(debugLabel, debugVisible ? debugLines.join('\n') : '')
    if (debugVisible) dbg('debug on')
  }
}

function vibrate() {
  try {
    if (!vibrator) vibrator = new Vibrator()
    vibrator.setMode(VIBRATOR_SCENE_SHORT_STRONG)
    vibrator.start()
  } catch (e) {
    console.log(TAG, 'vibrate failed', e && e.message)
  }
}

function armWatchdog() {
  if (watchdogTimer) {
    clearTimeout(watchdogTimer)
    watchdogTimer = null
  }

  const ms = stage === 'route' ? 35000 : 12000

  watchdogTimer = setTimeout(() => {
    watchdogTimer = null
    if (stage === 'link' || stage === 'status') {
      dbg('WATCHDOG shake')
      retryShake()
      armWatchdog()
    } else if (stage === 'route') {
      routePending = false
      offRoute = false
      offRouteSince = 0
      dbg('WATCHDOG route')
      setStage('route-timeout')
    } else if (stage === 'side-ok' || stage === 'dest') {
      dbg('WATCHDOG dest')
      retryAll()
    }
  }, ms)
}

function setStage(nextStage, msg) {
  stage = nextStage
  dbg(nextStage + (msg ? ' ' + msg : ''))
  if (nextStage === 'error' || nextStage === 'route-timeout' || nextStage === 'side-fail') {
    setStatus('Rute gagal - tap untuk coba lagi', 5000)
  }
  if (TERMINAL[nextStage]) {
    if (watchdogTimer) {
      clearTimeout(watchdogTimer)
      watchdogTimer = null
    }
  } else {
    armWatchdog()
  }
}

function retryShake() {
  if (!messageBuilder) return
  try {
    messageBuilder.sendShake()
    dbg('shake sent')
  } catch (e) {
    dbg('shake err')
  }
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2)
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function bearingDegrees(lat1, lon1, lat2, lon2) {
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const y = Math.sin(dLon) * Math.cos((lat2 * Math.PI) / 180)
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos(dLon)
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

function angleDiff(a, b) {
  return ((a - b + 540) % 360) - 180
}

function bearingAt(index) {
  if (!route || !route.pts || route.pts.length < 2) return 0
  const i = Math.max(0, Math.min(index, route.pts.length - 2))
  return bearingDegrees(route.pts[i][0], route.pts[i][1], route.pts[i + 1][0], route.pts[i + 1][1])
}

function activeHeading() {
  if (compassHeading !== null && Date.now() - lastCompassAt < 8000) return compassHeading
  if (gpsCourse !== null) return gpsCourse
  return null
}

function setWarn(text) {
  if (text === warnText) return
  warnText = text
  redrawThrottled()
}

function updateHeadingUi() {
  const heading = activeHeading()

  if (compassHeading !== null) {
    compassText = 'C' + (Math.round(compassHeading) % 360)
  } else if (!compassAvailable) {
    compassText = 'C n/a'
  } else if (!compassCalibrated) {
    compassText = 'C!'
  } else {
    compassText = 'C--'
  }
  updateGpsLine()

  if (
    route &&
    userLat !== null &&
    routeSource !== 'preview' &&
    !offRoute &&
    !arrived &&
    heading !== null
  ) {
    const diff = Math.abs(angleDiff(heading, currentBearing))
    if (diff > 115) {
      if (!behindSince) behindSince = Date.now()
      if (!routeBehind && Date.now() - behindSince > 1500) {
        routeBehind = true
        vibrate()
        dbg('route behind ' + Math.round(diff))
      }
    } else {
      behindSince = 0
      if (routeBehind && diff < 75) routeBehind = false
    }
    setWarn(routeBehind ? 'RUTE DI BELAKANG' : '')
  } else {
    routeBehind = false
    behindSince = 0
    setWarn('')
  }
}

function onCompassChange() {
  if (!compass) return
  try {
    compassCalibrated = !!compass.getStatus()
    const raw = compass.getDirectionAngle()
    if (compassCalibrated && typeof raw === 'number' && isFinite(raw)) {
      const next = ((raw % 360) + 360) % 360
      if (compassHeading === null) {
        compassHeading = next
      } else {
        const delta = angleDiff(next, compassHeading)
        compassHeading = ((compassHeading + delta * 0.3) % 360 + 360) % 360
      }
      lastCompassAt = Date.now()
    } else {
      compassHeading = null
    }
    updateHeadingUi()
    if (
      compassHeading !== null &&
      Math.abs(angleDiff(compassHeading, lastDrawnHeading)) >= 1.5
    ) {
      redrawThrottled()
    }
  } catch (e) {
    compassHeading = null
    compassCalibrated = false
  }
}

function startCompass(logger) {
  if (compass) return
  try {
    if (typeof checkSensor === 'function' && !checkSensor(Compass)) {
      compassAvailable = false
      compassText = 'C n/a'
      dbg('compass n/a')
      return
    }
    compass = new Compass()
    compassListener = onCompassChange
    compass.onChange(compassListener)
    try {
      compass.setFreqMode(FREQ_MODE_NORMAL)
    } catch (e) {
      // default frequency is fine
    }
    compass.start()
    logger.log('compass start')
    setTimeout(() => {
      if (compass && !compassCalibrated) {
        dbg('kompas belum kalibrasi')
        setStatus('Kompas belum kalibrasi', 5000)
      }
    }, 2500)
  } catch (e) {
    compassAvailable = false
    compass = null
    compassListener = null
    compassText = 'C err'
    logger.log('compass failed', e && e.message)
  }
}

function stopCompass() {
  if (!compass) return
  try {
    if (compassListener) compass.offChange(compassListener)
  } catch (e) {
    // ignore
  }
  try {
    compass.stop()
  } catch (e) {
    // ignore
  }
  compass = null
  compassListener = null
  compassHeading = null
}

function cycleViewMode() {
  const modes = ['heading', 'track', 'north']
  const i = modes.indexOf(viewMode)
  viewMode = modes[(i + 1) % modes.length]
  try {
    if (storage) storage.setItem('bikenv.mode', viewMode)
  } catch (e) {
    // ignore
  }
  dbg('mode ' + viewMode)
  redraw()
}

function redrawThrottled() {
  const now = Date.now()
  if (now - lastRedrawAt < 150) return
  lastRedrawAt = now
  redraw()
}

function updateGpsLine() {
  const text = 'GPS ' + gpsState + ' | sat ' + satText + ' | ' + speedText + ' km/h | ' + compassText
  if (text === gpsLineText && gpsLabel) return
  gpsLineText = text
  setText(gpsLabel, text)
}

function onGeoChange() {
  if (!geo) return
  try {
    if (geo.getStatus() === 'A') {
      userLat = geo.getLatitude()
      userLon = geo.getLongitude()
      gpsState = 'OK'

      if (prevFix) {
        const moved = haversine(prevFix[0], prevFix[1], userLat, userLon)
        const elapsed = Date.now() - prevFix[2]
        if (moved > 8 || elapsed > 5000) {
          if (moved > 3) {
            gpsCourse = bearingDegrees(prevFix[0], prevFix[1], userLat, userLon)
          }
          prevFix = [userLat, userLon, Date.now()]
        }
      } else {
        prevFix = [userLat, userLon, Date.now()]
      }

      updateGpsLine()

      if (!route || routeSource === 'preview') {
        requestRoute(userLat, userLon, false, false)
      }
      if (route) {
        updateNext()
        redraw()
      }
    } else {
      gpsState = geo.getStatus()
      updateGpsLine()
    }
  } catch (e) {
    gpsState = 'err'
    updateGpsLine()
  }
}

function onGnssChange(info) {
  if (!info) return
  try {
    satText = info.nb_used_satellite + '/' + info.nb_valid_satellite
    updateGpsLine()
  } catch (e) {
    satText = 'err'
  }
}

function readSportData() {
  try {
    getSportData({ type: 'speed' }, (res) => {
      if (res && res.code === 0) {
        try {
          const arr = JSON.parse(res.data)
          speedText = arr && arr[0] ? arr[0].speed : '-'
          updateGpsLine()
        } catch (e) {
          speedText = 'parse'
        }
      }
    })
  } catch (e) {
    speedText = 'err'
  }
}

function startGps(logger) {
  try {
    if (!geo) {
      geo = new Geolocation()
      geoListener = onGeoChange
      geo.onChange(geoListener)
      try {
        gnssListener = onGnssChange
        geo.onGnssChange(gnssListener)
      } catch (e) {
        logger.log('onGnssChange unavailable', e && e.message)
      }
    }
    geo.start()
    logger.log('gps start')
  } catch (e) {
    setText(gpsLabel, 'gps start err ' + (e && e.message ? e.message : e))
    logger.log('gps start failed', e && e.message)
  }
}

function makeProjector(lat0, lon0, rotation) {
  const mPerPx = (2 * mapRadius) / H
  const kx = ((Math.PI / 180) * 6371000 * Math.cos((lat0 * Math.PI) / 180)) / mPerPx
  const ky = ((Math.PI / 180) * 6371000) / mPerPx
  const rad = (-rotation * Math.PI) / 180
  return {
    lat0,
    lon0,
    kx,
    ky,
    cos: Math.cos(rad),
    sin: Math.sin(rad)
  }
}

function projectWith(lat, lon, p) {
  const dx = (lon - p.lon0) * p.kx
  const dy = -(lat - p.lat0) * p.ky
  return [W / 2 + dx * p.cos - dy * p.sin, H / 2 + dx * p.sin + dy * p.cos]
}

function drawArrowPlaceholder() {
  if (!canvas) return
  const cx = W / 2
  canvas.setPaint({ color: 0x35e06f, line_width: px(16) })
  canvas.drawLine({ x1: cx, y1: px(270), x2: cx, y2: px(110) })
  canvas.drawLine({ x1: cx, y1: px(110), x2: cx - px(54), y2: px(164) })
  canvas.drawLine({ x1: cx, y1: px(110), x2: cx + px(54), y2: px(164) })
}

function drawProgress(progress) {
  const x = px(10)
  const y = px(68)
  const w = W - px(20)
  const h = px(4)

  try {
    canvas.setPaint({ color: 0x1f2937, line_width: 1 })
    canvas.drawRect({ x1: x, y1: y, x2: x + w, y2: y + h, color: 0x1f2937 })
    const pct = Math.max(0, Math.min(1, progress / (route.distM || route.totalM || 1)))
    if (pct > 0) {
      canvas.drawRect({ x1: x, y1: y, x2: x + w * pct, y2: y + h, color: 0x2ea8ff })
    }
  } catch (e) {
    // ignore
  }
}

function drawTurn(code, cx, cy) {
  if (!canvas || !code) return
  const s = px(14)
  canvas.setPaint({ color: 0xffffff, line_width: px(5) })

  if (code === 'A') {
    canvas.drawCircle({ center_x: cx, center_y: cy, radius: px(10), color: 0x7ee787 })
    return
  }

  if (code === 'X') {
    canvas.drawLine({ x1: cx - s, y1: cy - s, x2: cx + s, y2: cy + s })
    canvas.drawLine({ x1: cx + s, y1: cy - s, x2: cx - s, y2: cy + s })
    return
  }

  if (code === 'U') {
    canvas.drawLine({ x1: cx - s, y1: cy + s, x2: cx - s, y2: cy - s })
    canvas.drawLine({ x1: cx - s, y1: cy - s, x2: cx + s, y2: cy - s })
    canvas.drawLine({ x1: cx + s, y1: cy - s, x2: cx + s, y2: cy })
    canvas.drawLine({ x1: cx + s, y1: cy, x2: cx + s - px(9), y2: cy - px(9) })
    canvas.drawLine({ x1: cx + s, y1: cy, x2: cx + s + px(9), y2: cy - px(9) })
    return
  }

  if (code === 'R' || code === 'SR' || code === 'SHR') {
    canvas.drawLine({ x1: cx - s, y1: cy, x2: cx + s, y2: cy })
    canvas.drawLine({ x1: cx + s, y1: cy, x2: cx + s - px(10), y2: cy - px(10) })
    canvas.drawLine({ x1: cx + s, y1: cy, x2: cx + s - px(10), y2: cy + px(10) })
    return
  }

  if (code === 'L' || code === 'SL' || code === 'SHL') {
    canvas.drawLine({ x1: cx + s, y1: cy, x2: cx - s, y2: cy })
    canvas.drawLine({ x1: cx - s, y1: cy, x2: cx - s + px(10), y2: cy - px(10) })
    canvas.drawLine({ x1: cx - s, y1: cy, x2: cx - s + px(10), y2: cy + px(10) })
    return
  }

  canvas.drawLine({ x1: cx, y1: cy + s, x2: cx, y2: cy - s })
  canvas.drawLine({ x1: cx, y1: cy - s, x2: cx - px(10), y2: cy - s + px(10) })
  canvas.drawLine({ x1: cx, y1: cy - s, x2: cx + px(10), y2: cy - s + px(10) })
}

function smoothScreenPath(points) {
  if (points.length < 3) return points
  const out = [points[0]]
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 })
    out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 })
  }
  out.push(points[points.length - 1])
  return out
}

function drawCockpitBars() {
  if (!canvas) return
  canvas.drawRect({ x1: 0, y1: 0, x2: W, y2: px(78), color: 0x05070b })
  canvas.drawRect({ x1: 0, y1: px(296), x2: W, y2: H, color: 0x05070b })
  canvas.drawLine({ x1: 0, y1: px(78), x2: W, y2: px(78), color: 0x111827 })
  canvas.drawLine({ x1: 0, y1: px(296), x2: W, y2: px(296), color: 0x111827 })
}

function drawUserArrow() {
  if (!canvas) return
  const cx = W / 2
  const cy = H / 2
  const heading = activeHeading()
  let arrowAngle = 0

  if (viewMode === 'track') {
    arrowAngle = heading !== null ? angleDiff(heading, currentBearing) : 0
  } else if (viewMode === 'north') {
    arrowAngle = heading !== null ? heading : currentBearing
  }

  const rad = (arrowAngle * Math.PI) / 180
  const r = px(17)
  const base = px(9)
  const tip = { x: cx + r * Math.sin(rad), y: cy - r * Math.cos(rad) }
  const left = {
    x: cx + base * Math.sin(rad + 2.45),
    y: cy - base * Math.cos(rad + 2.45)
  }
  const right = {
    x: cx + base * Math.sin(rad - 2.45),
    y: cy - base * Math.cos(rad - 2.45)
  }

  function expand(p, f) {
    return { x: cx + (p.x - cx) * f, y: cy + (p.y - cy) * f }
  }

  canvas.drawCircle({ center_x: cx, center_y: cy, radius: px(14), color: 0xffffff })
  canvas.drawCircle({ center_x: cx, center_y: cy, radius: px(11), color: 0x0b1220 })

  canvas.drawPoly({
    data_array: [expand(tip, 1.28), expand(left, 1.3), expand(right, 1.3), expand(tip, 1.28)],
    color: 0xffffff
  })
  canvas.drawPoly({ data_array: [tip, left, right, tip], color: 0xffd166 })
}

function drawCompassRose() {
  if (!canvas) return
  const cx = W - px(34)
  const cy = px(104)
  const r = px(17)

  canvas.drawCircle({ center_x: cx, center_y: cy, radius: r, color: 0x111827 })

  const rad = (-mapRotation * Math.PI) / 180
  const nr = px(14)
  const nx = cx + nr * Math.sin(rad)
  const ny = cy - nr * Math.cos(rad)
  const sx = cx - nr * Math.sin(rad)
  const sy = cy + nr * Math.cos(rad)

  canvas.setPaint({ color: 0xef4444, line_width: px(3) })
  canvas.drawLine({ x1: cx, y1: cy, x2: nx, y2: ny })
  canvas.setPaint({ color: 0x6b7280, line_width: px(2) })
  canvas.drawLine({ x1: cx, y1: cy, x2: sx, y2: sy })
  canvas.drawText({ x: nx - px(4), y: ny - px(7), text: 'N', text_size: px(10), color: 0xffffff })

  const label = viewMode === 'heading' ? 'HDG' : viewMode === 'track' ? 'TRK' : 'N'
  canvas.drawText({
    x: cx - px(14),
    y: cy + px(20),
    text: label,
    text_size: px(10),
    color: 0x9fb3c8
  })
}

function drawScaleBar() {
  if (!canvas) return
  const mPerPx = (2 * mapRadius) / H
  const candidates = [20, 50, 100, 200, 500, 1000, 2000]
  let best = candidates[0]
  let bestDiff = Infinity

  for (let i = 0; i < candidates.length; i++) {
    const diff = Math.abs(candidates[i] / mPerPx - px(55))
    if (diff < bestDiff) {
      bestDiff = diff
      best = candidates[i]
    }
  }

  const len = best / mPerPx
  const x = px(12)
  const y = px(88)

  canvas.setPaint({ color: 0xffffff, line_width: px(2) })
  canvas.drawLine({ x1: x, y1: y, x2: x + len, y2: y })
  canvas.drawLine({ x1: x, y1: y - px(4), x2: x, y2: y + px(4) })
  canvas.drawLine({ x1: x + len, y1: y - px(4), x2: x + len, y2: y + px(4) })
  canvas.drawText({
    x: x + len + px(6),
    y: y - px(7),
    text: best >= 1000 ? best / 1000 + 'km' : best + 'm',
    text_size: px(10),
    color: 0xffffff
  })
  canvas.drawText({
    x: px(8),
    y: px(290),
    text: '(c) OpenFreeMap/OSM',
    text_size: px(8),
    color: 0x475569
  })
}

function drawWarn() {
  if (!canvas || !warnText) return
  const w = px(250)
  const x = W / 2 - w / 2
  const y = px(280)

  canvas.drawRect({ x1: x, y1: y, x2: x + w, y2: y + px(18), color: 0x3b0a0a })
  const tx = Math.max(x + px(8), W / 2 - warnText.length * px(3.6))
  canvas.drawText({
    x: tx,
    y: y + px(2),
    text: warnText,
    text_size: px(13),
    color: 0xff5a5f
  })
}

function drawZoomButtons() {
  if (!canvas) return
  const x = W - px(28)
  const y1 = px(238)
  const y2 = px(274)

  canvas.drawCircle({ center_x: x, center_y: y1, radius: px(14), color: 0x1f2937 })
  canvas.drawText({ x: x - px(5), y: y1 - px(9), text: '+', text_size: px(18), color: 0xffffff })
  canvas.drawCircle({ center_x: x, center_y: y2, radius: px(14), color: 0x1f2937 })
  canvas.drawText({ x: x - px(4), y: y2 - px(7), text: '-', text_size: px(18), color: 0xffffff })
}

function zoomBy(factor) {
  zoomOverrideUntil = Date.now() + 30000
  mapRadius = Math.max(80, Math.min(1500, mapRadius * factor))
  dbg('zoom ' + Math.round(mapRadius) + 'm')
  redraw()
}

function redraw() {
  if (!canvas) return
  try {
    canvas.clear({ x: 0, y: 0, w: W, h: H })
  } catch (e) {
    console.log(TAG, 'clear failed', e && e.message)
  }

  if (!route || !route.pts || userLat === null) {
    mapRotation = viewMode === 'heading' && activeHeading() !== null ? activeHeading() : 0
    drawArrowPlaceholder()
    drawCompassRose()
    return
  }

  try {
    const near = nearestSegment(userLat, userLon)
    currentBearing = bearingAt(near.index)
    const heading = activeHeading()

    if (viewMode === 'heading') {
      mapRotation = heading !== null ? heading : currentBearing
    } else if (viewMode === 'track') {
      mapRotation = currentBearing
    } else {
      mapRotation = 0
    }
    lastDrawnHeading = heading !== null ? heading : -999

    const proj = makeProjector(userLat, userLon, mapRotation)
    drawMapBackground(proj)

    const routePts = []
    for (let i = 0; i < route.pts.length; i++) {
      const p = route.pts[i]
      const s = projectWith(p[0], p[1], proj)
      routePts.push({ x: s[0], y: s[1] })
    }
    const smoothRoute = smoothScreenPath(routePts)

    canvas.setPaint({ color: 0x052e16, line_width: px(13) })
    canvas.strokePoly({ data_array: smoothRoute, color: 0x052e16 })

    canvas.setPaint({ color: 0x35e06f, line_width: px(7) })
    const split = Math.max(0, Math.min(near.index, routePts.length - 1))
    const passed = routePts.slice(0, split + 1)
    const ahead = routePts.slice(split)
    if (passed.length >= 2) {
      canvas.strokePoly({
        data_array: smoothScreenPath(passed),
        color: 0x1f5a3c
      })
    }
    if (ahead.length >= 2) {
      canvas.strokePoly({
        data_array: smoothScreenPath(ahead),
        color: 0x35e06f
      })
    }

    const dest = routePts[routePts.length - 1]
    if (dest && dest.x > -40 && dest.x < W + 40 && dest.y > -40 && dest.y < H + 40) {
      canvas.drawCircle({ center_x: dest.x, center_y: dest.y, radius: px(8), color: 0xff5a5f })
    }

    drawCockpitBars()
    drawUserArrow()
    drawCompassRose()
    drawScaleBar()
    drawZoomButtons()
    drawProgress(near.along)
    drawTurn(currentTurn, px(45), px(322))
    drawWarn()
  } catch (e) {
    console.log(TAG, 'draw route failed', e && e.message)
  }
}

function prepareRoute(r) {
  const pts = r.pts
  const cum = [0]
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + haversine(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]))
  }
  r.cum = cum
  r.distM = cum[cum.length - 1]
  return r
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
  return [minLat.toFixed(3), minLon.toFixed(3), maxLat.toFixed(3), maxLon.toFixed(3)].join(',')
}

function parseMapFlat(arr, isPoly) {
  const out = []
  if (!arr || !arr.length) return out
  let i = 0
  while (i + 1 < arr.length) {
    const cls = arr[i++]
    const n = arr[i++]
    if (!n || n < (isPoly ? 3 : 2) || i + n * 2 > arr.length) break
    const p = []
    let minLat = 90
    let minLon = 180
    let maxLat = -90
    let maxLon = -180
    for (let k = 0; k < n; k++) {
      const lat = arr[i] / 100000
      const lon = arr[i + 1] / 100000
      i += 2
      p.push([lat, lon])
      if (lat < minLat) minLat = lat
      if (lat > maxLat) maxLat = lat
      if (lon < minLon) minLon = lon
      if (lon > maxLon) maxLon = lon
    }
    if (isPoly) {
      const w = haversine(minLat, minLon, minLat, maxLon)
      const h = haversine(minLat, minLon, maxLat, minLon)
      if (w * h < 2000) continue
    } else {
      const diag = haversine(minLat, minLon, maxLat, maxLon)
      if (diag < 25) continue
    }
    out.push({ c: cls, p, bb: [minLat, minLon, maxLat, maxLon] })
  }
  return out
}

function clearMap() {
  mapData = null
  mapKey = ''
  mapLines = []
  mapPolys = []
  mapLineClasses = { 1: [], 2: [], 3: [] }
  mapFeatureCount = 0
}

function prepareMap(data) {
  mapLines = parseMapFlat(data.l, false)
  mapPolys = parseMapFlat(data.p, true)
  mapLineClasses = { 1: [], 2: [], 3: [] }
  for (let i = 0; i < mapLines.length; i++) {
    const f = mapLines[i]
    if (!mapLineClasses[f.c]) mapLineClasses[f.c] = []
    mapLineClasses[f.c].push(f)
  }
  mapFeatureCount = mapLines.length + mapPolys.length
  mapData = data
}

function requestMap(r) {
  if (!messageBuilder || mapPending || !r || !r.pts || r.pts.length < 2) return

  const key = mapKeyFor(r.pts)
  if (mapKey === key && mapData) return

  mapPending = true
  const token = ++mapToken
  dbg('map req')
  setStatus('Memuat peta...', 0)

  if (mapWatchdog) {
    clearTimeout(mapWatchdog)
    mapWatchdog = null
  }
  mapWatchdog = setTimeout(() => {
    mapWatchdog = null
    if (mapPending) {
      mapPending = false
      dbg('map watchdog')
      setStatus('Peta lambat - tap untuk coba lagi', 5000)
    }
  }, 40000)

  messageBuilder
    .request({ method: 'GET_MAP', params: { key, pts: r.pts } }, { timeout: 35000 })
    .then((res) => {
      if (token !== mapToken) return
      mapPending = false
      if (mapWatchdog) {
        clearTimeout(mapWatchdog)
        mapWatchdog = null
      }
      if (!route || mapKeyFor(route.pts) !== key) {
        if (route && res && res.result) requestMap(route)
        return
      }
      if (!res || res.error || !res.result) {
        dbg('map fail')
        setStatus('Peta gagal - cek internet HP', 5000)
        return
      }
      const data = res.result
      if (!data.l && !data.p) {
        dbg('map empty')
        setStatus('Peta kosong', 3000)
        return
      }
      prepareMap(data)
      mapKey = data.key || key
      dbg('map ' + mapFeatureCount + 'f')
      setStatus('Peta siap', 2000)
      redraw()
    })
    .catch(() => {
      if (token !== mapToken) return
      mapPending = false
      if (mapWatchdog) {
        clearTimeout(mapWatchdog)
        mapWatchdog = null
      }
      dbg('map timeout')
      setStatus('Peta gagal - cek internet HP', 5000)
      if (route && mapKeyFor(route.pts) !== key) requestMap(route)
    })
}

function polyColor(c) {
  if (c === 10) return 0x0e2a3a
  if (c === 12) return 0x0b2413
  if (c === 13) return 0x1a1f2e
  return 0x0f2a18
}

function bbHit(bb, view) {
  return !(bb[2] < view[0] || bb[0] > view[2] || bb[3] < view[1] || bb[1] > view[3])
}

function drawMapBackground(proj) {
  if (!mapData || userLat === null || userLon === null) return

  const latD = (mapRadius * 1.35) / 111320
  const lonD = (mapRadius * 1.35) / (111320 * Math.cos((userLat * Math.PI) / 180))
  const view = [userLat - latD, userLon - lonD, userLat + latD, userLon + lonD]

  for (let i = 0; i < mapPolys.length; i++) {
    const f = mapPolys[i]
    if (!bbHit(f.bb, view)) continue
    const arr = []
    let visible = false
    let minX = 1e9
    let maxX = -1e9
    let minY = 1e9
    let maxY = -1e9
    for (let k = 0; k < f.p.length; k++) {
      const q = projectWith(f.p[k][0], f.p[k][1], proj)
      arr.push({ x: q[0], y: q[1] })
      if (q[0] < minX) minX = q[0]
      if (q[0] > maxX) maxX = q[0]
      if (q[1] < minY) minY = q[1]
      if (q[1] > maxY) maxY = q[1]
    }
    if (maxX > 0 && minX < W && maxY > 0 && minY < H) visible = true
    if (!visible) continue
    canvas.drawPoly({ data_array: arr, color: polyColor(f.c) })
  }

  const styles = {
    1: { color: 0x5a6778, width: px(6) },
    2: { color: 0x3c4757, width: px(4) },
    3: { color: 0x2a3340, width: px(3) }
  }

  for (let c = 1; c <= 3; c++) {
    const list = mapLineClasses[c]
    if (!list || !list.length) continue
    canvas.setPaint({ color: styles[c].color, line_width: styles[c].width })
    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      if (!bbHit(f.bb, view)) continue
      const arr = []
      for (let k = 0; k < f.p.length; k++) {
        const q = projectWith(f.p[k][0], f.p[k][1], proj)
        arr.push({ x: q[0], y: q[1] })
      }
      if (arr.length === 2) {
        canvas.drawLine({
          x1: arr[0].x,
          y1: arr[0].y,
          x2: arr[1].x,
          y2: arr[1].y,
          color: styles[c].color
        })
      } else {
        canvas.strokePoly({ data_array: arr, color: styles[c].color })
      }
    }
  }
}

function projectOnSegment(lat, lon, a, b) {
  const lat0 = (a[0] + b[0]) / 2
  const mPerDegLat = 111320
  const mPerDegLon = 111320 * Math.cos((lat0 * Math.PI) / 180)

  const bx = (b[1] - a[1]) * mPerDegLon
  const by = (b[0] - a[0]) * mPerDegLat
  const px = (lon - a[1]) * mPerDegLon
  const py = (lat - a[0]) * mPerDegLat

  const dx = bx
  const dy = by
  const len2 = dx * dx + dy * dy
  let t = len2 > 0 ? (px * dx + py * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))

  const qx = t * dx
  const qy = t * dy
  const dist = Math.sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy))

  return { t, dist }
}

function nearestSegment(lat, lon) {
  if (!route || !route.cum || route.pts.length < 2) {
    return { index: 0, t: 0, dist: Infinity, along: 0 }
  }

  const n = route.pts.length
  let best = { index: 0, t: 0, dist: Infinity, along: 0 }

  function consider(i) {
    const a = route.pts[i]
    const b = route.pts[i + 1]
    const r = projectOnSegment(lat, lon, a, b)
    if (r.dist < best.dist) {
      const segLen = route.cum[i + 1] - route.cum[i]
      best = {
        index: i,
        t: r.t,
        dist: r.dist,
        along: route.cum[i] + r.t * segLen
      }
    }
  }

  // Cari di sekitar posisi terakhir supaya progress tidak loncat ke segmen lain
  // yang kebetulan berdekatan (jalan paralel / rute bolak-balik).
  if (needGlobalMatch) {
    for (let i = 0; i < n - 1; i++) consider(i)
    needGlobalMatch = false
  } else {
    const start = Math.max(0, lastSegIndex - 8)
    const end = Math.min(n - 2, lastSegIndex + 40)
    for (let i = start; i <= end; i++) consider(i)

    if (best.dist > 80) {
      best = { index: 0, t: 0, dist: Infinity, along: 0 }
      for (let i = 0; i < n - 1; i++) consider(i)
    }
  }

  lastSegIndex = best.index
  return best
}

function chooseRadius(distToTurn) {
  if (distToTurn < 80) return 120
  if (distToTurn < 250) return 190
  if (distToTurn < 600) return 320
  return 520
}

function updateNext() {
  if (!route || userLat === null) return

  const near = nearestSegment(userLat, userLon)
  currentBearing = bearingAt(near.index)
  const progress = near.along
  const remaining = Math.max(0, (route.distM || route.totalM || 0) - progress)

  checkOffRoute(near)
  updateHeadingUi()

  const destShort = (route.dest || destName || 'rute').slice(0, 20)
  const eta = formatEta(remaining, route.totalS, route.distM)
  setText(
    routeLabel,
    destShort + ' | ' + (remaining / 1000).toFixed(1) + ' km' + (eta ? ' | ' + eta : '')
  )

  if (offRoute) {
    currentTurn = 'X'
    setText(nextLabel, 'Off route\nmenghitung ulang...')
    return
  }

  if (remaining < 20) {
    currentTurn = 'A'
    setText(routeLabel, destShort + ' | sampai')
    setText(nextLabel, 'Sampai tujuan')
    if (!arrived) {
      arrived = true
      vibrate()
      dbg('arrived')
    }
    return
  }

  const steps = route.steps || []
  let next = null
  let nextIndex = -1
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].at > progress + 5) {
      next = steps[i]
      nextIndex = i
      break
    }
  }

  if (!next) {
    currentTurn = 'A'
    setText(nextLabel, 'Sampai tujuan')
    return
  }

  currentTurn = next.turn
  const distTo = Math.max(0, Math.round(next.at - progress))
  if (Date.now() > zoomOverrideUntil) {
    const targetRadius = chooseRadius(distTo)
    if (Math.abs(targetRadius - mapRadius) > 20) mapRadius = targetRadius
  }

  const name = (next.name || '').slice(0, 24)
  const rounded = roundTurnDistance(distTo)
  const distText =
    distTo < 20 ? 'sekarang' : rounded >= 1000 ? (rounded / 1000).toFixed(1) + ' km' : rounded + ' m'
  setText(nextLabel, distText + (name ? '\n' + name : ''))

  if (distTo <= 100 && distTo > 0 && lastBuzzStep !== nextIndex) {
    lastBuzzStep = nextIndex
    vibrate()
    dbg('buzz ' + distTo + 'm')
  }
}

function checkOffRoute(near) {
  if (!route || routeSource === 'preview' || routePending || arrived) return

  const now = Date.now()
  const threshold = 45

  if (near.dist <= threshold) {
    offRouteSince = 0
    if (offRoute) {
      offRoute = false
      dbg('back on route')
    }
    return
  }

  if (!offRouteSince) {
    offRouteSince = now
    return
  }

  if (now - offRouteSince < 8000) return
  if (now - lastRouteAttempt < 20000) return

  offRoute = true
  dbg('OFF ' + Math.round(near.dist) + 'm')
  vibrate()
  setText(nextLabel, 'Off route\nmenghitung ulang...')
  requestRoute(userLat, userLon, true, false)
}

function clearPreviewTimer() {
  if (previewTimer) {
    clearTimeout(previewTimer)
    previewTimer = null
  }
}

function requestDest() {
  if (!messageBuilder) return Promise.resolve()

  return messageBuilder
    .request({ method: 'GET_DEST' }, { timeout: 5000 })
    .then((res) => {
      const d = res && res.result
      destName = (d && d.destQuery) || ''
      latestConfigKey = (d && d.configKey) || ''
      if (!route) {
        if (destName) {
          setText(routeLabel, 'Tujuan: ' + destName.slice(0, 28))
        } else {
          setText(routeLabel, 'tujuan belum diset di HP')
        }
      }
      dbg('dest ok')
    })
    .catch(() => {
      dbg('dest fail')
    })
}

function requestRoute(lat, lon, force, preview) {
  if (!messageBuilder || routePending) return

  const now = Date.now()
  if (!force && now - lastRouteAttempt < 15000) return
  lastRouteAttempt = now
  routePending = true
  setStage('route', preview ? 'preview' : 'gps')
  setStatus('Mencari rute...', 0)

  const params = preview ? {} : { lat, lon }

  messageBuilder
    .request({ method: 'GET_ROUTE', params }, { timeout: 30000 })
    .then((res) => {
      routePending = false
      if (res && res.error) {
        offRoute = false
        offRouteSince = 0
        setStage('error', res.error)
        return
      }

      const r = res && res.result
      if (!r || !r.pts || r.pts.length < 2) {
        offRoute = false
        offRouteSince = 0
        setStage('error', 'route kosong')
        return
      }

      prepareRoute(r)
      route = r
      routeSource = r.preview ? 'preview' : 'gps'
      route.configKey = r.configKey || ''
      lastBuzzStep = -1
      lastSegIndex = 0
      needGlobalMatch = true
      offRoute = false
      offRouteSince = 0
      arrived = false
      routeBehind = false
      behindSince = 0
      zoomOverrideUntil = 0
      setWarn('')
      clearPreviewTimer()

      if (routeSource === 'preview' && userLat === null) {
        userLat = r.pts[0][0]
        userLon = r.pts[0][1]
      }

      mapRadius = 300
      const newMapKey = mapKeyFor(r.pts)
      if (newMapKey !== mapKey) clearMap()
      setStatus('')
      requestMap(r)
      setStage('done', r.pts.length + ' pts')
      updateNext()
      redraw()
      vibrate()
    })
    .catch((e) => {
      routePending = false
      offRoute = false
      offRouteSince = 0
      setStage('error', 'timeout')
      console.log(TAG, 'route request failed', e && (e.message || e))
    })
}

function schedulePreview() {
  if (previewTimer || route) return
  previewTimer = setTimeout(() => {
    previewTimer = null
    if (!route && !routePending) {
      dbg('preview timer')
      requestRoute(null, null, true, true)
    }
  }, 8000)
}

function retryAll() {
  dbg('TAP retry')
  routePending = false
  lastRouteAttempt = 0
  offRoute = false
  offRouteSince = 0
  arrived = false
  routeBehind = false
  behindSince = 0
  setWarn('')

  if (!messageBuilder) {
    setupMessaging(pageLogger)
    return
  }

  retryShake()
  requestDest()
  if (userLat !== null) {
    requestRoute(userLat, userLon, true, false)
  } else {
    requestRoute(null, null, true, true)
  }
}

function setupMessaging(logger) {
  pageLogger = logger
  if (messageBuilder) return

  try {
    const info = getPackageInfo()
    messageBuilder = new MessageBuilder({
      appId: info.appId,
      appDevicePort: 20,
      appSidePort: 0,
      ble
    })

    messageBuilder.on('error', (e) => {
      dbg('msg err')
      console.log('bikenav-ext', 'msg error', e && (e.message || e))
    })

    messageBuilder.on('call', (payload) => {
      try {
        const msg = messageBuilder.buf2Json(payload.payload)
        if (msg && msg.method === 'CONFIG_CHANGED') {
          dbg('config changed')
          requestDest().then(() => {
            if (routePending) return
            if (userLat !== null) {
              requestRoute(userLat, userLon, true, false)
            } else {
              requestRoute(null, null, true, true)
            }
          })
          return
        }
        if (msg && msg.method === 'SET_TEXT') {
          dbg('msg ' + (msg.params && msg.params.text ? msg.params.text : '?'))
          vibrate()
        }
      } catch (e) {
        dbg('call parse err')
      }
    })

    messageBuilder.connect(() => {
      setStage('link')
      setTimeout(() => {
        if (stage === 'link' || stage === 'status') retryShake()
      }, 2500)
      setTimeout(() => {
        if (stage === 'link' || stage === 'status') retryShake()
      }, 6000)
    })

    setTimeout(() => {
      setStage('status')
      messageBuilder
        .request({ method: 'GET_STATUS' }, { timeout: 6000 })
        .then(() => {
          setStage('side-ok')
          return requestDest()
        })
        .then(() => {
          if (userLat !== null) {
            requestRoute(userLat, userLon, true, false)
          } else {
            schedulePreview()
          }
        })
        .catch((e) => {
          setStage('side-fail')
          console.log(TAG, 'status failed', e && (e.message || e))
          schedulePreview()
        })
    }, 1500)
  } catch (e) {
    setStage('side-fail')
    dbg('setup err')
    console.log(TAG, 'messaging setup failed', e && e.message)
  }
}

DataWidget({
  onInit() {
    console.log(TAG, 'onInit')
  },

  build() {
    console.log(TAG, 'build start')
    const logger = log.getLogger(TAG)

    try {
      hmUI.createWidget(hmUI.widget.FILL_RECT, { x: 0, y: 0, w: W, h: H, color: 0x000000 })
    } catch (e) {
      console.log(TAG, 'bg failed', e && e.message)
    }

    try {
      canvas = hmUI.createWidget(hmUI.widget.CANVAS, { x: 0, y: 0, w: W, h: H })
      drawArrowPlaceholder()
      canvas.addEventListener(hmUI.event.CLICK_UP, (info) => {
        const x = info && typeof info.x === 'number' ? info.x : -1
        const y = info && typeof info.y === 'number' ? info.y : -1

        if (x < W * 0.4 && y > px(78) && y < px(112)) {
          onDebugTap()
          return
        }
        if (x > W - 90 && y >= 60 && y <= 150) {
          cycleViewMode()
          return
        }
        if (x > W - 60 && y > 216 && y < 300) {
          if (y < 258) zoomBy(0.75)
          else zoomBy(1.35)
          return
        }
        if (!route || stage === 'error' || stage === 'route-timeout' || stage === 'side-fail') {
          retryAll()
        }
      })
    } catch (e) {
      console.log(TAG, 'canvas failed', e && e.message)
    }

    try {
      const savedMode = storage && storage.getItem('bikenv.mode')
      if (savedMode === 'heading' || savedMode === 'track' || savedMode === 'north') {
        viewMode = savedMode
      }
    } catch (e) {
      // ignore
    }

    try {
      routeLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(8), y: px(6), w: W - px(16), h: px(28),
        text: 'tujuan belum diset di HP',
        color: 0xffffff, text_size: px(15),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.NONE
      })
    } catch (e) {
      console.log(TAG, 'route label failed', e && e.message)
    }

    try {
      statusLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(8), y: px(44), w: W - px(16), h: px(18),
        text: statusText,
        color: 0x9fb3c8, text_size: px(10),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.NONE
      })
    } catch (e) {
      console.log(TAG, 'status label failed', e && e.message)
    }

    try {
      nextLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(78), y: px(300), w: W - px(86), h: px(44),
        text: 'menunggu rute',
        color: 0xffffff, text_size: px(17),
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.WRAP
      })
    } catch (e) {
      console.log(TAG, 'next label failed', e && e.message)
    }

    try {
      gpsLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(348), w: W, h: px(18),
        text: 'GPS idle',
        color: 0x64748b, text_size: px(10),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.NONE
      })
    } catch (e) {
      console.log(TAG, 'gps label failed', e && e.message)
    }

    try {
      debugLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(8), y: px(366), w: W - px(16), h: px(38),
        text: '',
        color: 0xffd166, text_size: px(9),
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP
      })
    } catch (e) {
      console.log(TAG, 'debug label failed', e && e.message)
    }

    startGps(logger)
    startCompass(logger)
    setupMessaging(logger)
    readSportData()
    speedTimer = setInterval(readSportData, 3000)

    console.log(TAG, 'build done')
  },

  onResume() {
    console.log(TAG, 'onResume')
    try {
      if (geo) geo.start()
    } catch (e) {
      console.log(TAG, 'resume gps failed', e && e.message)
    }
    if (!compass && compassAvailable) {
      startCompass(pageLogger || log.getLogger(TAG))
    } else if (compass) {
      try {
        compass.start()
      } catch (e) {
        console.log(TAG, 'resume compass failed', e && e.message)
      }
    }
    readSportData()
    if (route) {
      updateNext()
      redraw()
      if (!mapData && !mapPending) requestMap(route)
      requestDest().then(() => {
        if (route && latestConfigKey && route.configKey !== latestConfigKey) {
          dbg('config stale on resume')
          if (userLat !== null) {
            requestRoute(userLat, userLon, true, false)
          } else {
            requestRoute(null, null, true, true)
          }
        }
      })
    } else {
      retryAll()
    }
  },

  onPause() {
    console.log(TAG, 'onPause')
    stopCompass()
  },

  onDestroy() {
    console.log(TAG, 'onDestroy')
    stopCompass()
    clearPreviewTimer()
    if (watchdogTimer) {
      clearTimeout(watchdogTimer)
      watchdogTimer = null
    }
    if (mapWatchdog) {
      clearTimeout(mapWatchdog)
      mapWatchdog = null
    }
    if (debugTapTimer) {
      clearTimeout(debugTapTimer)
      debugTapTimer = null
    }
    if (statusTimer) {
      clearTimeout(statusTimer)
      statusTimer = null
    }
    if (speedTimer) {
      clearInterval(speedTimer)
      speedTimer = null
    }
    try {
      if (geo) {
        if (geoListener) geo.offChange(geoListener)
        if (gnssListener) geo.offGnssChange(gnssListener)
        geo.stop()
      }
    } catch (e) {
      console.log(TAG, 'destroy gps failed', e && e.message)
    }
    try {
      if (messageBuilder) messageBuilder.disConnect()
    } catch (e) {
      console.log(TAG, 'destroy messaging failed', e && e.message)
    }
    messageBuilder = null
  }
})