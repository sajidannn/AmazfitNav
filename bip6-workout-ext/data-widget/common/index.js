import * as hmUI from '@zos/ui'
import { px, log } from '@zos/utils'
import { getPackageInfo } from '@zos/app'
import * as ble from '@zos/ble'
import { Geolocation, Vibrator, VIBRATOR_SCENE_SHORT_STRONG, Compass, checkSensor, FREQ_MODE_NORMAL } from '@zos/sensor'
import { LocalStorage } from '@zos/storage'
import { MessageBuilder } from '../../shared/message'

let getSportData = null
try {
  const access = require('@zos/app-access')
  if (access && typeof access.getSportData === 'function') getSportData = access.getSportData
} catch (e) {
  getSportData = null
}

const TAG = 'bikenav-ext'
const W = px(390)
const H = px(450)
const DEBUG_MAX = 3

let geo = null
let geoListener = null
let canvas = null
let routeLabel = null
let statusLabel = null
let nextLabel = null
let streetLabel = null
let debugLabel = null
let messageBuilder = null
let vibrator = null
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
let stage = 'boot'
let debugLines = []
let mapRadius = 300
let currentTurn = ''
let rbExitAngle = 0
let rbInside = false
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
let gpsCourse = null
let gpsCourseAt = 0
let gpsSpeed = 0
let paused = false
let routeToken = 0
let prevFix = null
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
let mapLabels = []
let mapLineClasses = { 1: [], 2: [], 3: [] }
let mapFeatureCount = 0
let mapAnchorLat = null
let mapAnchorLon = null
let lastMapAttemptAt = 0
let mapLocalDrawAt = 0
let mapLocalTimer = null
let mapUpgradeTimer = null
let workoutPaused = false
let lastDurSample = -1
let lastDurChangeAt = 0
let lastDurProbeAt = 0
let durProbeInFlight = false
let resumeGraceUntil = 0
let sportProbeInFlight = false
let sportSpeedRaw = -1
let sportSpeedAt = 0
let speedUnitMul = 1
let speedUnitLocked = false
let navActiveSec = 0
let lastNavTickAt = 0
let offRouteFixes = 0

let fsApi = null
try {
  const fsm = require('@zos/fs')
  if (fsm && typeof fsm.writeFileSync === 'function' && typeof fsm.readFileSync === 'function') {
    fsApi = fsm
  }
} catch (e) {
  fsApi = null
}
const PERSIST_ROUTE_FILE = 'bikenv-route.json'
const PERSIST_MAP_FILE = 'bikenv-map.json'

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

void formatEta

function routeLabelText(remaining) {
  const base = (remaining / 1000).toFixed(1) + ' km'
  const kmh = displaySpeedKmh()
  if (isFinite(kmh) && kmh > 0.4) return base + '  ' + kmh.toFixed(0) + ' km/h'
  return base + '  - km/h'
}

function formatCountdown(sec) {
  if (!isFinite(sec) || sec <= 0) return ''
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  if (m >= 60) return Math.floor(m / 60) + ' j ' + (m % 60) + ' mnt'
  if (m > 0) return m + ' mnt ' + (s < 10 ? '0' : '') + s + ' dtk'
  return s + ' dtk'
}

// ETA live: kecepatan efektif = rata-rata aktual (maju / detik aktif), dengan
// batas bawah kecepatan minimum supaya tidak meledak saat macet. Kalau data
// belum cukup, pakai rata-rata OSRM seperti sebelumnya.
// Kecepatan efektif untuk ETA: rata-rata aktual (maju / detik aktif), dengan
// batas bawah supaya tidak meledak. Dipisah dari pemformat supaya dipakai
// ulang oleh countdown belokan.
function effectiveSpeed(progress, distM, totalS) {
  const activeSpeed = navActiveSec > 20 && progress > 50 ? progress / navActiveSec : 0
  const osrmAvg = totalS > 0 && distM > 0 ? distM / totalS : 0
  if (activeSpeed > 0.8) return activeSpeed
  if (osrmAvg > 0.8) return osrmAvg
  return 2
}

function etaSeconds(remaining, progress, distM, totalS) {
  if (!isFinite(remaining) || remaining < 20) return 0
  const eff = effectiveSpeed(progress, distM, totalS)
  if (!(eff > 0)) return 0
  return remaining / eff
}

function etaText(remaining, progress, distM, totalS) {
  const sec = etaSeconds(remaining, progress, distM, totalS)
  if (sec < 30) return ''
  const d = new Date(Date.now() + sec * 1000)
  return 'ETA ' + two(d.getHours()) + ':' + two(d.getMinutes())
}

// Kecepatan untuk tampilan: prioritas getSportData, fallback gpsSpeed.
// Nilai mentah dilalukan lewat pengunci unit (sekali per sesi).
function displaySpeedKmh() {
  const now = Date.now()
  if (sportSpeedRaw > 0 && now - sportSpeedAt < 8000) {
    return sportSpeedRaw * speedUnitMul * 3.6
  }
  if (gpsSpeed > 0) return gpsSpeed * 3.6
  return -1
}

function lockSpeedUnit(raw) {
  if (speedUnitLocked || !(raw > 0)) return
  speedUnitLocked = true
  // Heuristik sekali jalan: angka 5-80 kemungkinan km/h, sisanya m/s.
  speedUnitMul = raw >= 5 && raw <= 80 ? 1 / 3.6 : 1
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
  // GPS mencerminkan arah sepeda, kompas hanya arah jam (pergelangan). Saat
  // bergerak, pakai GPS; kompas hanya untuk pelan/berhenti atau saat GPS basi.
  if (gpsSpeed > 2 && gpsCourse !== null && Date.now() - gpsCourseAt < 8000) return gpsCourse
  if (compassHeading !== null && Date.now() - lastCompassAt < 8000) return compassHeading
  return gpsCourse
}

function setWarn(text) {
  if (text === warnText) return
  warnText = text
  redrawThrottled()
}

function parseDurationSec(raw) {
  if (typeof raw === 'number' && isFinite(raw)) {
    return raw > 100000 ? Math.floor(raw / 1000) : Math.floor(raw)
  }
  if (typeof raw !== 'string') return -1
  const s = raw.trim()
  if (!s) return -1
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s)
    return n > 100000 ? Math.floor(n / 1000) : Math.floor(n)
  }
  const parts = s.split(':').map((p) => Number(p))
  if (parts.some((p) => !isFinite(p))) return -1
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return -1
}

// Deteksi pause workout dari durasi net sistem: aktif selalu naik walau diam,
// pause membeku. Dipicu dari GPS (bukan timer) supaya tetap jalan saat layar mati.
function probeWorkoutPause() {
  if (!getSportData || durProbeInFlight) return
  const now = Date.now()
  if (now - lastDurProbeAt < 3000) return
  lastDurProbeAt = now
  durProbeInFlight = true
  try {
    const ok = getSportData({ type: 'duration' }, (res) => {
      durProbeInFlight = false
      if (!res || res.code !== 0) return
      let items = null
      try {
        items = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
      } catch (e) {
        return
      }
      if (!Array.isArray(items) || !items.length) return
      const sec = parseDurationSec(items[0] && items[0].duration)
      if (sec < 0) return
      const at = Date.now()
      if (lastDurSample < 0) {
        lastDurSample = sec
        lastDurChangeAt = at
        return
      }
      if (sec > lastDurSample) {
        lastDurSample = sec
        lastDurChangeAt = at
        if (workoutPaused) setWorkoutPaused(false)
      } else if (sec === lastDurSample && !workoutPaused && at - lastDurChangeAt > 8000) {
        setWorkoutPaused(true)
      }
    })
    if (!ok) durProbeInFlight = false
  } catch (e) {
    durProbeInFlight = false
  }
}

function fmtDur(sec) {
  if (!isFinite(sec) || sec < 0) return '-'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return (h > 0 ? h + ':' : '') + two(m) + ':' + two(s)
}

function parseSportNumber(item, keys) {
  if (!item) return -1
  for (let i = 0; i < keys.length; i++) {
    const v = Number(item[keys[i]])
    if (isFinite(v) && v >= 0) return v
  }
  return -1
}

// Probe speed workout untuk tampilan label; berbagi throttle dengan probe
// durasi supaya tidak membanjiri firmware.
function probeSportSpeed() {
  if (!getSportData || sportProbeInFlight || workoutPaused) return
  sportProbeInFlight = true
  try {
    const ok = getSportData({ type: 'speed' }, (res) => {
      sportProbeInFlight = false
      if (!res || res.code !== 0) return
      let items = null
      try {
        items = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
      } catch (e) {
        return
      }
      if (!Array.isArray(items) || !items.length) return
      const raw = parseSportNumber(items[0], ['speed', 'avg_speed', 'pace'])
      if (raw < 0) return
      lockSpeedUnit(raw)
      sportSpeedRaw = raw
      sportSpeedAt = Date.now()
    })
    if (!ok) sportProbeInFlight = false
  } catch (e) {
    sportProbeInFlight = false
  }
}

function savePersisted(file, text) {
  if (!fsApi || !text || text.length > 180000) return false
  try {
    fsApi.writeFileSync({ path: file, data: text, options: { encoding: 'utf8' } })
    return true
  } catch (e) {
    return false
  }
}

function loadPersisted(file, maxLen) {
  if (!fsApi) return ''
  try {
    const out = fsApi.readFileSync({ path: file, options: { encoding: 'utf8' } })
    if (typeof out !== 'string' || !out.length) return ''
    if (maxLen && out.length > maxLen) return ''
    return out
  } catch (e) {
    return ''
  }
}

// Simpan rute terakhir: kunci + payload penuh (<=180 KB) supaya extension
// bisa langsung lanjut tanpa fetch ulang saat dibuka kembali.
function persistRoute(r) {
  if (!r || !r.pts || r.pts.length < 2) return
  try {
    savePersisted(
      PERSIST_ROUTE_FILE,
      JSON.stringify({
        configKey: r.configKey || '',
        source: routeSource || 'gps',
        savedAt: Date.now(),
        route: r
      })
    )
  } catch (e) {
    // ignore
  }
}

function persistMap(data, keyText) {
  if (!data || (!data.l && !data.p)) return
  try {
    savePersisted(
      PERSIST_MAP_FILE,
      JSON.stringify({
        key: keyText || mapKey,
        anchorLat: mapAnchorLat,
        anchorLon: mapAnchorLon,
        savedAt: Date.now(),
        data
      })
    )
  } catch (e) {
    // ignore
  }
}

function restorePersistedRoute() {
  const raw = loadPersisted(PERSIST_ROUTE_FILE, 180000)
  if (!raw) return false
  let saved = null
  try {
    saved = JSON.parse(raw)
  } catch (e) {
    return false
  }
  const r = saved && saved.route
  if (!r || !Array.isArray(r.pts) || r.pts.length < 2 || !Array.isArray(r.steps)) return false
  try {
    prepareRoute(r)
  } catch (e) {
    return false
  }
  route = r
  routeSource = saved.source === 'preview' ? 'preview' : 'gps'
  route.configKey = r.configKey || saved.configKey || ''
  return true
}

function restorePersistedMap(route) {
  const raw = loadPersisted(PERSIST_MAP_FILE, 180000)
  if (!raw) return false
  let saved = null
  try {
    saved = JSON.parse(raw)
  } catch (e) {
    return false
  }
  if (!saved || !saved.data) return false
  const hasAnchor =
    typeof saved.anchorLat === 'number' &&
    isFinite(saved.anchorLat) &&
    typeof saved.anchorLon === 'number' &&
    isFinite(saved.anchorLon)
  if (!hasAnchor) return false
  // Peta tersimpan hanya boleh dipakai kalau areanya dekat dengan rute.
  // Pakai jarak ke titik rute terdekat, bukan hanya awal rute, supaya restore
  // tetap bekerja saat rider sudah jauh di tengah rute.
  if (route && route.pts && route.pts.length) {
    let nearRoute = false
    for (let i = 0; i < route.pts.length; i++) {
      const p = route.pts[i]
      if (haversine(saved.anchorLat, saved.anchorLon, p[0], p[1]) <= 2000) {
        nearRoute = true
        break
      }
    }
    if (!nearRoute) return false
  }
  try {
    prepareMap(saved.data)
  } catch (e) {
    return false
  }
  mapAnchorLat = saved.anchorLat
  mapAnchorLon = saved.anchorLon
  mapKey = mapKeyForAnchor(saved.anchorLat, saved.anchorLon)
  return true
}

function setWorkoutPaused(next) {
  if (next === workoutPaused) return
  workoutPaused = next
  if (next) {
    offRouteSince = 0
    behindSince = 0
    routeBehind = false
    setWarn('')
    setStatus('Workout dijeda - navigasi berhenti', 0)
    dbg('workout pause @' + fmtDur(lastDurSample))
  } else {
    needGlobalMatch = true
    offRouteSince = 0
    behindSince = 0
    resumeGraceUntil = Date.now() + 9000
    setStatus('', 0)
    dbg('workout resume @' + fmtDur(lastDurSample))
  }
  redrawThrottled()
}

function updateHeadingUi() {
  const heading = activeHeading()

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
    if (compassCalibrated && statusText === 'Kompas belum kalibrasi') setStatus('', 0)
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
      Math.abs(angleDiff(compassHeading, lastDrawnHeading)) >= 4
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
      dbg('compass n/a')
      setStatus('Kompas tidak tersedia', 5000)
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
    logger.log('compass failed', e && e.message)
    setStatus('Kompas error', 5000)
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

function onGeoChange() {
  if (!geo) return
  try {
    if (geo.getStatus() === 'A') {
      userLat = geo.getLatitude()
      userLon = geo.getLongitude()
      if (statusText === 'Menunggu GPS...') setStatus('', 0)

      if (prevFix) {
        const moved = haversine(prevFix[0], prevFix[1], userLat, userLon)
        const elapsed = Date.now() - prevFix[2]
        if (moved > 8 || elapsed > 5000) {
          if (elapsed > 0) gpsSpeed = moved / (elapsed / 1000)
          if (moved > 3) {
            gpsCourse = bearingDegrees(prevFix[0], prevFix[1], userLat, userLon)
            gpsCourseAt = Date.now()
          }
          prevFix = [userLat, userLon, Date.now()]
        } else if (Date.now() - prevFix[2] > 10000) {
          gpsSpeed = 0
        }
      } else {
        prevFix = [userLat, userLon, Date.now()]
      }

      if (!route || routeSource === 'preview') {
        requestRoute(userLat, userLon, false, false)
      }
      probeWorkoutPause()
      probeSportSpeed()
      // Akumulator detik aktif: hanya maju saat workout jalan dan progres maju.
      // Dipakai untuk kecepatan aktual ETA, bukan estimasi OSRM.
      if (!workoutPaused) {
        const nowTick = Date.now()
        if (lastNavTickAt > 0 && route) {
          const dt = (nowTick - lastNavTickAt) / 1000
          if (dt > 0 && dt < 30 && gpsSpeed > 0.8) navActiveSec += dt
        }
        lastNavTickAt = nowTick
      }
      if (route && !workoutPaused) {
        updateNext()
        if (!paused) redraw()
      }
    } else {
      if (!statusText) setStatus('Menunggu GPS...', 0)
    }
  } catch (e) {
    if (!statusText) setStatus('Menunggu GPS...', 0)
  }
}

function startGps(logger) {
  try {
    if (!geo) {
      geo = new Geolocation()
      geoListener = onGeoChange
      geo.onChange(geoListener)
    }
    geo.start()
    logger.log('gps start')
  } catch (e) {
    setStatus('GPS error', 5000)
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
  canvas.setPaint({ color: 0xffb020, line_width: px(16) })
  canvas.drawLine({ x1: cx, y1: px(270), x2: cx, y2: px(110) })
  canvas.drawLine({ x1: cx, y1: px(110), x2: cx - px(54), y2: px(164) })
  canvas.drawLine({ x1: cx, y1: px(110), x2: cx + px(54), y2: px(164) })
}

function drawProgress(progress) {
  const x = 0
  const y = px(46)
  const w = W
  const h = px(2)

  try {
    canvas.setPaint({ color: 0x1f2937, line_width: 1 })
    canvas.drawRect({ x1: x, y1: y, x2: x + w, y2: y + h, color: 0x1f2937 })
    const pct = Math.max(0, Math.min(1, progress / (route.distM || route.totalM || 1)))
    if (pct > 0) {
      canvas.drawRect({ x1: x, y1: y, x2: x + w * pct, y2: y + h, color: 0xf5b942 })
    }
  } catch (e) {
    // ignore
  }
}

function circlePts(cx, cy, r, steps, a0, a1) {
  const pts = []
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
  }
  return pts
}

// Panah isi padat dengan notch ekor, angle 0 = atas, 90 = kanan.
// Titik tengah dart ada di (cx, cy) supaya tidak nyundul elemen lain.
function filledArrow(cx, cy, angleDeg, size, color, outerColor) {
  const rad = (angleDeg * Math.PI) / 180
  const dx = Math.sin(rad)
  const dy = -Math.cos(rad)
  const pvx = Math.cos(rad)
  const pvy = Math.sin(rad)
  const tip = { x: cx + dx * size * 0.6, y: cy + dy * size * 0.6 }
  const base = { x: cx - dx * size * 0.45, y: cy - dy * size * 0.45 }
  const left = { x: base.x - pvx * size * 0.42, y: base.y - pvy * size * 0.42 }
  const right = { x: base.x + pvx * size * 0.42, y: base.y + pvy * size * 0.42 }
  const notch = { x: base.x + dx * size * 0.16, y: base.y + dy * size * 0.16 }
  function ex(p, f, oy) {
    return { x: cx + (p.x - cx) * f, y: cy + (p.y - cy) * f + oy }
  }
  const oy = px(2)
  if (outerColor) {
    canvas.drawPoly({
      data_array: [
        ex(tip, 1.18, oy),
        ex(left, 1.24, oy),
        ex(notch, 1.0, oy),
        ex(right, 1.24, oy),
        ex(tip, 1.18, oy)
      ],
      color: outerColor
    })
  }
  canvas.drawPoly({ data_array: [tip, left, notch, right, tip], color: color })
}

// Batang jalur dari bawah ke arah exitAngle (ala ikon GMaps), diklem ke
// kotak aman supaya tidak menutupi teks.
function drawLane(cx, cy, exitAngle, color, width, lenScale) {
  const s = px(24)
  const len = s * (lenScale || 1)
  const rad = (exitAngle * Math.PI) / 180
  const pts = [
    { x: cx, y: cy + s * 0.85 },
    { x: cx, y: cy + s * 0.25 },
    { x: cx + Math.sin(rad) * len * 0.75, y: cy - Math.cos(rad) * len * 0.75 }
  ]
  canvas.setPaint({ color, line_width: width })
  canvas.strokePoly({ data_array: pts, color })
  return {
    x: cx + Math.sin(rad) * len * 0.9,
    y: cy - Math.cos(rad) * len * 0.9
  }
}

function drawTurn(code, cx, cy) {
  if (!canvas || !code) return
  const s = px(24)
  canvas.setPaint({ color: 0xffffff, line_width: px(6) })

  if (code === 'A') {
    canvas.drawCircle({ center_x: cx, center_y: cy + px(2), radius: px(14), color: 0x000000 })
    canvas.drawCircle({ center_x: cx, center_y: cy, radius: px(14), color: 0xf5b942 })
    canvas.drawCircle({ center_x: cx - px(4), center_y: cy - px(4), radius: px(6), color: 0xffd97a })
    return
  }

  if (code === 'X') {
    canvas.setPaint({ color: 0xffffff, line_width: px(7) })
    canvas.strokePoly({ data_array: circlePts(cx, cy, px(17), 36, 0, Math.PI * 2), color: 0xffffff })
    canvas.setPaint({ color: 0xff5a5f, line_width: px(6) })
    canvas.drawLine({ x1: cx - px(12), y1: cy - px(12), x2: cx + px(12), y2: cy + px(12) })
    canvas.drawLine({ x1: cx + px(12), y1: cy - px(12), x2: cx - px(12), y2: cy + px(12) })
    return
  }

  // U-turn halus: batang masuk dari bawah, arc membulat, batang keluar + kepala.
  if (code === 'U') {
    const r = px(9)
    const pts = [{ x: cx, y: cy + s }]
    const left = true
    const acx = left ? cx - r : cx + r
    if (!left) {
      // tidak dipakai sekarang: OSRM tidak membedakan arah U-turn, tapi branch
      // dipertahankan agar mapping UL/UR tinggal diubah tanpa refactoring.
    }
    pts.push({ x: cx, y: cy - s + r })
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI * 0.5 + (Math.PI * i) / 12
      pts.push({ x: acx + r * Math.cos(a), y: cy - s + r + r * Math.sin(a) })
    }
    canvas.setPaint({ color: 0xffffff, line_width: px(6) })
    canvas.strokePoly({ data_array: pts, color: 0xffffff })
    filledArrow(cx - px(2) - r, cy + px(8), 180, px(15), 0xffffff, 0x000000)
    return
  }

  if (code === 'R' || code === 'SR' || code === 'SHR') {
    const ang = code === 'R' || code === 'SHR' ? 85 : 45
    const tip = drawLane(cx, cy, ang, 0xffffff, px(6))
    filledArrow(tip.x, tip.y, ang, px(16), 0xffffff, 0x000000)
    return
  }

  if (code === 'L' || code === 'SL' || code === 'SHL') {
    const ang = code === 'L' || code === 'SHL' ? 275 : 315
    const tip = drawLane(cx, cy, ang, 0xffffff, px(6))
    filledArrow(tip.x, tip.y, ang, px(16), 0xffffff, 0x000000)
    return
  }

  // Fork: batang Y — satu jalur utama putih + satu ghost abu ke sisi lain.
  if (code === 'FL' || code === 'FR') {
    const right = code === 'FR'
    drawLane(cx, cy, right ? 318 : 42, 0x94a3b8, px(4), 0.8)
    const tip = drawLane(cx, cy, right ? 42 : 318, 0xffffff, px(6))
    filledArrow(tip.x, tip.y, right ? 42 : 318, px(15), 0xffffff, 0x000000)
    return
  }

  // Keep: jalur redup sejajar + panah menjauh ke sisi keep.
  if (code === 'KL' || code === 'KR') {
    const left = code === 'KL'
    const gx = cx + (left ? px(8) : -px(8))
    canvas.setPaint({ color: 0x94a3b8, line_width: px(4) })
    canvas.drawLine({ x1: gx, y1: cy + s, x2: gx, y2: cy - s })
    const tip = drawLane(cx, cy, left ? 340 : 20, 0xffffff, px(5))
    filledArrow(tip.x, tip.y, left ? 340 : 20, px(14), 0xffffff, 0x000000)
    return
  }

  // Merge: dua batang menyatu jadi satu panah ke atas.
  if (code === 'MG') {
    canvas.setPaint({ color: 0x94a3b8, line_width: px(4) })
    canvas.strokePoly({
      data_array: [
        { x: cx - px(14), y: cy + s * 0.8 },
        { x: cx - px(6), y: cy + s * 0.3 },
        { x: cx, y: cy + s * 0.1 }
      ],
      color: 0x94a3b8
    })
    const tip = drawLane(cx, cy, 0, 0xffffff, px(6))
    filledArrow(tip.x, tip.y, 0, px(16), 0xffffff, 0x000000)
    return
  }

  // Ramp: garis redup lurus + panah melengkung keluar.
  if (code === 'RPL' || code === 'RPR') {
    const left = code === 'RPL'
    const gx = cx + (left ? px(8) : -px(8))
    canvas.setPaint({ color: 0x94a3b8, line_width: px(4) })
    canvas.drawLine({ x1: gx, y1: cy + s, x2: gx, y2: cy - s })
    const rr = px(16)
    const acx = cx + (left ? -px(6) : px(6))
    const pts = [{ x: acx, y: cy + s * 0.7 }]
    const a0 = left ? Math.PI * 0.1 : Math.PI * 0.9
    const a1 = left ? Math.PI * 1.35 : -Math.PI * 0.35
    for (let i = 0; i <= 12; i++) {
      const a = a0 + ((a1 - a0) * i) / 12
      pts.push({ x: acx + rr * Math.cos(a), y: cy - px(2) + rr * Math.sin(a) })
    }
    canvas.strokePoly({ data_array: pts, color: 0xffffff })
    filledArrow(cx + (left ? -px(12) : px(12)), cy - px(8), left ? 340 : 20, px(12), 0xffffff, 0x000000)
    return
  }

  if (code === 'RB' || code === 'RB1' || code === 'RB2' || code === 'RB3' || code === 'RB4') {
    // Glyph bundaran GMaps-style: busur searah jarum jam + ghost arc redup +
    // kepala panah keluar di posisi sesuai arah exit (rbExitAngle dari step).
    const r = px(16)
    const ang = isFinite(rbExitAngle) ? Math.max(-170, Math.min(170, rbExitAngle)) : 0
    const exitRad = (ang * Math.PI) / 180
    const ex = cx + r * Math.sin(exitRad)
    const ey = cy - r * Math.cos(exitRad)
    // Busur putih dari bawah (titik masuk) searah jarum jam sampai posisi exit;
    // kelanjutan lingkaran digambar redup sebagai ghost.
    const arcEnd = Math.atan2(ey - cy, ex - cx)
    let arcLen = arcEnd - Math.PI / 2
    while (arcLen < 0) arcLen += Math.PI * 2
    canvas.setPaint({ color: 0x5b6575, line_width: px(5) })
    canvas.strokePoly({
      data_array: circlePts(cx, cy, r, 36, Math.PI / 2 + arcLen, Math.PI / 2 + Math.PI * 2),
      color: 0x5b6575
    })
    canvas.setPaint({ color: 0xffffff, line_width: px(5) })
    canvas.strokePoly({
      data_array: circlePts(cx, cy, r, Math.max(8, Math.round((arcLen / (Math.PI * 2)) * 48)), Math.PI / 2, Math.PI / 2 + arcLen),
      color: 0xffffff
    })
    filledArrow(ex + Math.sin(exitRad) * px(4), ey - Math.cos(exitRad) * px(4), ang, px(13), 0xffffff, 0x000000)
    return
  }

  const straightTip = drawLane(cx, cy, 0, 0xffffff, px(6))
  filledArrow(straightTip.x, straightTip.y, 0, px(16), 0xffffff, 0x000000)
}

function drawCockpitBars() {
  if (!canvas) return
  canvas.drawRect({ x1: 0, y1: 0, x2: W, y2: px(48), color: 0x000000 })
  canvas.drawRect({ x1: 0, y1: px(362), x2: W, y2: H, color: 0x000000 })
  canvas.drawLine({ x1: 0, y1: px(48), x2: W, y2: px(48), color: 0x7a5c16 })
  canvas.drawLine({ x1: 0, y1: px(362), x2: W, y2: px(362), color: 0x7a5c16 })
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
  const r = px(20)
  const base = px(10)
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

  canvas.drawCircle({ center_x: cx, center_y: cy, radius: px(16), color: 0xffffff })
  canvas.drawCircle({ center_x: cx, center_y: cy, radius: px(13), color: 0x0b1220 })

  canvas.drawPoly({
    data_array: [expand(tip, 1.25), expand(left, 1.28), expand(right, 1.28), expand(tip, 1.25)],
    color: 0xffffff
  })
  canvas.drawPoly({ data_array: [tip, left, right, tip], color: 0x2dd4bf })
}

function drawCompassRose() {
  if (!canvas) return
  const cx = W - px(40)
  const cy = px(110)
  const r = px(24)

  canvas.drawCircle({ center_x: cx, center_y: cy, radius: r + px(2), color: 0x1f2937 })
  canvas.drawCircle({ center_x: cx, center_y: cy, radius: r, color: 0x0b1220 })

  const rad = (-mapRotation * Math.PI) / 180
  const nr = px(19)
  const nx = cx + nr * Math.sin(rad)
  const ny = cy - nr * Math.cos(rad)
  const sx = cx - nr * Math.sin(rad)
  const sy = cy + nr * Math.cos(rad)

  canvas.setPaint({ color: 0xef4444, line_width: px(4) })
  canvas.drawLine({ x1: cx, y1: cy, x2: nx, y2: ny })
  canvas.setPaint({ color: 0x6b7280, line_width: px(3) })
  canvas.drawLine({ x1: cx, y1: cy, x2: sx, y2: sy })
  canvas.drawText({ x: nx - px(5), y: ny - px(8), text: 'N', text_size: px(12), color: 0xffffff })

  const label = viewMode === 'heading' ? 'HDG' : viewMode === 'track' ? 'TRK' : 'N'
  canvas.drawText({
    x: cx - px(16),
    y: cy + px(29),
    text: label,
    text_size: px(11),
    color: 0xf5b942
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
  const y = px(64)

  canvas.setPaint({ color: 0xffffff, line_width: px(2) })
  canvas.drawLine({ x1: x, y1: y, x2: x + len, y2: y })
  canvas.drawLine({ x1: x, y1: y - px(5), x2: x, y2: y + px(5) })
  canvas.drawLine({ x1: x + len, y1: y - px(5), x2: x + len, y2: y + px(5) })
  canvas.drawText({
    x: x + len + px(6),
    y: y - px(8),
    text: best >= 1000 ? best / 1000 + 'km' : best + 'm',
    text_size: px(13),
    color: 0xffffff
  })
  canvas.drawText({
    x: px(8),
    y: px(352),
    text: '(c) OpenFreeMap/OSM',
    text_size: px(8),
    color: 0x475569
  })
}

function drawWarn() {
  if (!canvas) return
  if (workoutPaused) {
    const w = px(120)
    const x = W / 2 - w / 2
    const y = px(330)
    canvas.drawRect({ x1: x, y1: y, x2: x + w, y2: y + px(22), color: 0x1f2937 })
    const label = 'JEDA'
    const tx = Math.max(x + px(8), W / 2 - label.length * px(3.6))
    canvas.drawText({
      x: tx,
      y: y + px(4),
      text: label,
      text_size: px(13),
      color: 0xf5b942
    })
    return
  }
  if (!warnText) return
  const w = px(260)
  const x = W / 2 - w / 2
  const y = px(330)

  canvas.drawRect({ x1: x, y1: y, x2: x + w, y2: y + px(22), color: 0x3b0a0a })
  const tx = Math.max(x + px(8), W / 2 - warnText.length * px(3.6))
  canvas.drawText({
    x: tx,
    y: y + px(4),
    text: warnText,
    text_size: px(13),
    color: 0xff5a5f
  })
}

function drawZoomButtons() {
  if (!canvas) return
  const x = W - px(32)
  const y1 = px(238)
  const y2 = px(284)
  const r = px(19)

  canvas.drawCircle({ center_x: x, center_y: y1, radius: r + px(1), color: 0x334155 })
  canvas.drawCircle({ center_x: x, center_y: y1, radius: r, color: 0x111827 })
  canvas.drawText({ x: x - px(6), y: y1 - px(12), text: '+', text_size: px(22), color: 0xffffff })
  canvas.drawCircle({ center_x: x, center_y: y2, radius: r + px(1), color: 0x334155 })
  canvas.drawCircle({ center_x: x, center_y: y2, radius: r, color: 0x111827 })
  canvas.drawText({ x: x - px(5), y: y2 - px(9), text: '-', text_size: px(22), color: 0xffffff })
}

function zoomBy(factor) {
  zoomOverrideUntil = Date.now() + 30000
  // Detail peta disimpan sampai 1200 m dari rider (sudut layar saat rotasi
  // butuh ~1.2x radius); batasi zoom-out agar tepi peta tidak kosong.
  mapRadius = Math.max(80, Math.min(900, mapRadius * factor))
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
    drawMapLabels(proj)

    const routePts = []
    for (let i = 0; i < route.pts.length; i++) {
      const p = route.pts[i]
      const s = projectWith(p[0], p[1], proj)
      routePts.push({ x: s[0], y: s[1] })
    }

    // Gambar garis rute apa adanya (tanpa Chaikin smoothing) supaya sudut
    // belokan tetap tajam dan pas dengan jalan. Smoothing lama memotong
    // tikungan jadi garis diagonal yang meleset dari jalur.
    canvas.setPaint({ color: 0x3a2505, line_width: px(14) })
    canvas.strokePoly({ data_array: routePts, color: 0x3a2505 })

    canvas.setPaint({ color: 0xffb020, line_width: px(8) })
    const split = Math.max(0, Math.min(near.index, routePts.length - 1))
    const passed = routePts.slice(0, split + 1)
    const ahead = routePts.slice(split)
    if (passed.length >= 2) {
      canvas.strokePoly({
        data_array: passed,
        color: 0x6b4a12
      })
    }
    if (ahead.length >= 2) {
      canvas.strokePoly({
        data_array: ahead,
        color: 0xffb020
      })
    }

    const dest = routePts[routePts.length - 1]
    if (dest && dest.x > -40 && dest.x < W + 40 && dest.y > -40 && dest.y < H + 40) {
      canvas.drawCircle({ center_x: dest.x, center_y: dest.y, radius: px(10), color: 0xff5a5f })
    }

    drawCockpitBars()
    drawUserArrow()
    drawCompassRose()
    drawScaleBar()
    drawZoomButtons()
    drawProgress(near.along)
    drawTurn(currentTurn, px(52), px(398))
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

// Key peta berbasis area rider, sama dengan sisi HP. Rute baru dari titik yang
// sama tidak perlu mengunduh peta lagi.
function mapKeyForAnchor(lat, lon) {
  if (!isFinite(lat) || !isFinite(lon)) return ''
  return lat.toFixed(3) + ',' + lon.toFixed(3)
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
    // Delta-decoding: titik pertama absolut, sisanya delta dari titik sebelumnya.
    let curLat = 0
    let curLon = 0
    for (let k = 0; k < n; k++) {
      if (k === 0) {
        curLat = arr[i] / 100000
        curLon = arr[i + 1] / 100000
      } else {
        curLat += arr[i] / 100000
        curLon += arr[i + 1] / 100000
      }
      i += 2
      p.push([curLat, curLon])
      if (curLat < minLat) minLat = curLat
      if (curLat > maxLat) maxLat = curLat
      if (curLon < minLon) minLon = curLon
      if (curLon > maxLon) maxLon = curLon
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
  mapLabels = []
  mapLineClasses = { 1: [], 2: [], 3: [] }
  mapFeatureCount = 0
  mapAnchorLat = null
  mapAnchorLon = null
}

function prepareMap(data) {
  mapLines = parseMapFlat(data.l, false)
  mapPolys = parseMapFlat(data.p, true)
  mapLabels = []
  if (Array.isArray(data.labels)) {
    for (let i = 0; i < data.labels.length; i++) {
      const l = data.labels[i]
      if (!Array.isArray(l) || l.length < 4) continue
      const lat = l[0] / 100000
      const lon = l[1] / 100000
      const text = String(l[2] || '').slice(0, 24)
      const cls = Number(l[3]) || 2
      if (isFinite(lat) && isFinite(lon) && text) {
        mapLabels.push({ lat, lon, text, cls })
      }
    }
  }
  mapLineClasses = { 1: [], 2: [], 3: [] }
  for (let i = 0; i < mapLines.length; i++) {
    const f = mapLines[i]
    if (!mapLineClasses[f.c]) mapLineClasses[f.c] = []
    mapLineClasses[f.c].push(f)
  }
  mapFeatureCount = mapLines.length + mapPolys.length
  mapData = data
  // Frame pertama cukup jalan besar dulu; jalan lokal menyusul sebentar lagi.
  if (mapLocalTimer) {
    clearTimeout(mapLocalTimer)
    mapLocalTimer = null
  }
  mapLocalDrawAt = Date.now() + 350
}

// Peta lama (sebelum label jalan) tetap dipakai agar buka-ulang tidak freeze,
// lalu di-upgrade diam-diam setelah layar sempat tampil.
function scheduleMapUpgrade() {
  if (!route || !mapData || mapData.v >= 4 || mapPending || mapUpgradeTimer) return
  mapUpgradeTimer = setTimeout(() => {
    mapUpgradeTimer = null
    if (route && mapData && mapData.v < 4 && !mapPending) {
      requestMap(route, true, true)
    }
  }, 2500)
}

function requestMap(r, silent, force) {
  if (!messageBuilder || mapPending || !r || !r.pts || r.pts.length < 2) return

  const key =
    userLat !== null && userLon !== null
      ? mapKeyForAnchor(userLat, userLon)
      : mapKeyFor(r.pts)
  if (!force && mapKey === key && mapData) return

  mapPending = true
  lastMapAttemptAt = Date.now()
  const token = ++mapToken
  const ptsRef = r.pts
  dbg('map req')
  if (!silent) setStatus('Memuat peta...', 0)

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

  // Kirim posisi rider saat ini sebagai anchor agar tile dipusatkan di sekitar rider,
  // bukan bbox seluruh rute.
  const reqLat = userLat
  const reqLon = userLon
  const params = { key, pts: r.pts }
  if (reqLat !== null && reqLon !== null) {
    params.lat = reqLat
    params.lon = reqLon
  }

  messageBuilder
    .request({ method: 'GET_MAP', params }, { timeout: 35000 })
    .then((res) => {
      if (token !== mapToken) return
      mapPending = false
      if (mapWatchdog) {
        clearTimeout(mapWatchdog)
        mapWatchdog = null
      }
      if (!route || route.pts !== ptsRef) {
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
      // Anchor mengikuti posisi saat request, bukan posisi sekarang. Kalau
      // rider sudah bergerak, data peta ini memang dipusatkan di titik lama.
      if (reqLat !== null && reqLon !== null) {
        mapAnchorLat = reqLat
        mapAnchorLon = reqLon
      }
      const persistKey = mapKey
      dbg('map ' + mapFeatureCount + 'f')
      if (!silent) setStatus('Peta siap', 2000)
      redraw()
      // Tulis snapshot setelah render; ini yang bikin buka-ulang berikutnya
      // langsung mulus tanpa transfer BLE.
      setTimeout(() => {
        if (mapData === data) persistMap(data, persistKey)
      }, 700)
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
      if (route && route.pts !== ptsRef) requestMap(route)
    })
}

function polyColor(c) {
  if (c === 10) return 0x12304a
  if (c === 12) return 0x102617
  if (c === 13) return 0x1a1f2e
  return 0x14301c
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
    1: { color: 0x6b7280, width: px(6) },
    2: { color: 0x4b5563, width: px(4) },
    3: { color: 0x3f4a5a, width: px(3) }
  }

  // Jalan lokal digambar paling bawah supaya jalan besar tetap menonjol.
  // Saat zoom-out, jalan lokal disembunyikan: peta lebih bersih dan ringan.
  // 350 ms pertama setelah map baru dimuat, jalan lokal ditunda agar frame
  // pertama cepat tampil.
  const localReady = Date.now() >= mapLocalDrawAt
  const order = localReady && mapRadius <= 720 ? [3, 2, 1] : [2, 1]
  if (!localReady && mapData && !mapLocalTimer) {
    const wait = Math.max(30, mapLocalDrawAt - Date.now())
    mapLocalTimer = setTimeout(() => {
      mapLocalTimer = null
      if (mapData) redraw()
    }, wait)
  }
  for (let oi = 0; oi < order.length; oi++) {
    const c = order[oi]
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

function drawMapLabels(proj) {
  if (!canvas || !mapLabels.length || userLat === null || userLon === null) return
  if (mapRadius > 760) return
  const textSize = px(10)
  const padX = px(3)
  const lineH = px(13)
  const showLocal = mapRadius <= 520
  const placed = []

  for (let i = 0; i < mapLabels.length; i++) {
    const l = mapLabels[i]
    if (l.cls === 3 && !showLocal) continue
    const q = projectWith(l.lat, l.lon, proj)
    if (q[0] < px(8) || q[0] > W - px(58) || q[1] < px(54) || q[1] > px(350)) {
      continue
    }
    const w = l.text.length * textSize * 0.6 + padX * 2
    const h = lineH
    const x = q[0] - w / 2
    const y = q[1] - h / 2
    let hit = false
    for (let k = 0; k < placed.length; k++) {
      const p = placed[k]
      if (!(x + w < p.x || x > p.x + p.w || y + h < p.y || y > p.y + p.h)) {
        hit = true
        break
      }
    }
    if (hit) continue
    placed.push({ x, y, w, h })
    canvas.drawRect({ x1: x, y1: y, x2: x + w, y2: y + h, color: 0x0b1220 })
    canvas.drawText({
      x: x + padX,
      y: y + px(1),
      text: l.text,
      text_size: textSize,
      color: l.cls === 1 ? 0xdbe4f0 : l.cls === 2 ? 0xc3cfdd : 0x9fb0c3
    })
  }
}

function projectOnSegment(lat, lon, a, b) {
  const lat0 = (a[0] + b[0]) / 2
  const mPerDegLat = 111320
  const mPerDegLon = 111320 * Math.cos((lat0 * Math.PI) / 180)

  const bx = (b[1] - a[1]) * mPerDegLon
  const by = (b[0] - a[0]) * mPerDegLat
  const pxx = (lon - a[1]) * mPerDegLon
  const pyy = (lat - a[0]) * mPerDegLat

  const dx = bx
  const dy = by
  const len2 = dx * dx + dy * dy
  let t = len2 > 0 ? (pxx * dx + pyy * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))

  const qx = t * dx
  const qy = t * dy
  const dist = Math.sqrt((pxx - qx) * (pxx - qx) + (pyy - qy) * (pyy - qy))

  return { t, dist }
}

function nearestSegment(lat, lon) {
  if (!route || !route.cum || route.pts.length < 2) {
    return { index: 0, t: 0, dist: Infinity, along: 0 }
  }

  const n = route.pts.length
  let best = { index: 0, t: 0, dist: Infinity, along: 0 }

  // Window berbasis meter, bukan indeks: 120 m di belakang / 300 m di depan
  // dari progres terakhir. Ini aman untuk rute bolak-balik dan jalan paralel.
  const lastAlong = best.along || 0
  const behind = 120
  const ahead = 300

  function consider(i) {
    const a = route.pts[i]
    const b = route.pts[i + 1]
    const candAlong = route.cum[i]
    // Skip segmen yang benar-benar di luar window untuk menghemat CPU,
    // kecuali saat global match.
    if (!needGlobalMatch && (candAlong < lastAlong - behind - 50 || candAlong > lastAlong + ahead + 50)) {
      return
    }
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

  if (needGlobalMatch) {
    for (let i = 0; i < n - 1; i++) consider(i)
    needGlobalMatch = false
  } else {
    // Fokus di sekitar lastSegIndex tapi juga hormati window meter.
    for (let i = 0; i < n - 1; i++) consider(i)
    if (best.dist > 80) {
      // Ada kemungkinan rider jauh dari rute (off-route) atau window terlalu sempit.
      // Global fallback tapi dengan progres monoton: hanya maju, tidak mundur jauh.
      const fallback = { index: 0, t: 0, dist: Infinity, along: 0 }
      for (let i = 0; i < n - 1; i++) {
        const a = route.pts[i]
        const b = route.pts[i + 1]
        const r = projectOnSegment(lat, lon, a, b)
        if (r.dist < fallback.dist) {
          const segLen = route.cum[i + 1] - route.cum[i]
          fallback.index = i
          fallback.t = r.t
          fallback.dist = r.dist
          fallback.along = route.cum[i] + r.t * segLen
        }
      }
      // Monoton: kalau fallback jauh lebih kecil dari progres sekarang, tahan di progres lama.
      // Kecuali kalau rute benar-benar membalik (rider kembali ke awal), yang terdeteksi
      // sebagai dist jauh di belakang — dalam hal itu izinkan mundur.
      const aloneDiff = fallback.along - lastAlong
      if (aloneDiff < -150 && fallback.dist <= 30) {
        best = fallback
      } else if (aloneDiff >= -15 || fallback.dist < best.dist - 10) {
        best = fallback
      }
    }
  }

  // Progres monoton: tidak mundur lebih dari 10 m antar update (kecuali reroute global).
  if (!needGlobalMatch && best.along < lastAlong - 25) {
    // Tahan progres lama, tapi update segmen terdekat untuk menggambar.
    // Ini cegah panah "Sekarang" berkedip mundur karena jitter GPS.
    best.along = Math.max(best.along, lastAlong - 25)
  }

  lastSegIndex = best.index
  // Simpan progres terakhir untuk window berikutnya.
  best.alongLast = best.along
  return best
}

function chooseRadius(distToTurn) {
  if (distToTurn < 80) return 120
  if (distToTurn < 250) return 190
  if (distToTurn < 600) return 320
  return 520
}

function updateNext() {
  if (!route || userLat === null || userLon === null) return

  const near = nearestSegment(userLat, userLon)
  currentBearing = bearingAt(near.index)
  const progress = near.along
  const remaining = Math.max(0, (route.distM || route.totalM || 0) - progress)

  // Tile incremental: kalau rider sudah >500 m dari anchor terakhir, muat peta
  // baru. Detail jalan lokal hanya disimpan 800 m dari anchor, jadi recenter
  // lebih rapat supaya jalan di bawah rider tidak pernah hilang.
  if (mapData && !mapPending && mapAnchorLat !== null && mapAnchorLon !== null) {
    const distFromAnchor = haversine(mapAnchorLat, mapAnchorLon, userLat, userLon)
    if (distFromAnchor > 500 && Date.now() - lastMapAttemptAt > 20000) {
      dbg('map recenter ' + Math.round(distFromAnchor) + 'm')
      requestMap(route, true, true)
    }
  }

  checkOffRoute(near)
  updateHeadingUi()

  const eta = etaText(remaining, progress, route.distM, route.totalS)
  setText(
    routeLabel,
    routeLabelText(remaining) + (eta ? '  |  ' + eta : '')
  )

  if (offRoute) {
    currentTurn = 'X'
    setText(nextLabel, 'Off route')
    setText(streetLabel, 'menghitung ulang...')
    return
  }

  if (remaining < 20) {
    currentTurn = 'A'
    setText(routeLabel, 'Sampai tujuan')
    setText(nextLabel, 'Tiba')
    setText(streetLabel, 'Selamat sampai tujuan')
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
    if (steps[i].at > progress - 15) {
      next = steps[i]
      nextIndex = i
      break
    }
  }

  if (!next) {
    currentTurn = 'A'
    setText(nextLabel, 'Tiba')
    setText(streetLabel, '')
    return
  }

  currentTurn = next.turn
  rbExitAngle = isFinite(next.rbDir) ? Math.max(-170, Math.min(170, next.rbDir)) : 0
  // Fase 2: sudah masuk bundaran (progres >= entry) tapi belum sampai pintu
  // keluar berpasangan -> teks jalan diganti petunjuk fase dalam-bundaran.
  rbInside =
    (next.turn === 'RB' ||
      next.turn === 'RB1' ||
      next.turn === 'RB2' ||
      next.turn === 'RB3' ||
      next.turn === 'RB4') &&
    isFinite(next.at) &&
    progress >= next.at &&
    isFinite(next.rbExitAt) &&
    progress < next.rbExitAt
  const distTo = Math.max(0, Math.round(next.at - progress))
  if (Date.now() > zoomOverrideUntil) {
    const targetRadius = chooseRadius(distTo)
    if (Math.abs(targetRadius - mapRadius) > 20) mapRadius = targetRadius
  }

  const exitNum =
    currentTurn === 'RB1' || currentTurn === 'RB2' || currentTurn === 'RB3' || currentTurn === 'RB4'
      ? currentTurn.slice(2)
      : ''
  let name = (next.name || '').slice(0, 28)
  if (rbInside && exitNum) {
    name = 'Di bundaran · keluar ' + exitNum
  } else if (!rbInside && exitNum) {
    name = (name ? name.slice(0, 20) + ' · ' : '') + 'Keluar ' + exitNum
  }
  const rounded = roundTurnDistance(distTo)
  let distText =
    distTo < 20 ? 'Sekarang' : rounded >= 1000 ? (rounded / 1000).toFixed(1) + ' km' : rounded + ' m'
  // Countdown belokan dekat: jarak belokan dibagi kecepatan efektif yang
  // sama dengan ETA. Hanya <=300 m dan estimasi 5-600 detik.
  if (distTo >= 20 && distTo <= 300) {
    const eff = effectiveSpeed(progress, route.distM, route.totalS)
    const turnSec = eff > 0 ? distTo / eff : 0
    const cd = turnSec >= 5 && turnSec < 600 ? formatCountdown(turnSec) : ''
    if (cd) distText = distText + ' · ' + cd
  }
  setText(nextLabel, distText)
  setText(streetLabel, name)

  if (
    distTo <= 100 &&
    distTo > 0 &&
    lastBuzzStep !== nextIndex &&
    next.turn !== 'S' &&
    next.turn !== 'D'
  ) {
    lastBuzzStep = nextIndex
    if (rbInside) {
      // Fase 2: tiga getar pendek vs satu getar normal (dideteksi pola 3x).
      vibrate()
      setTimeout(vibrate, 250)
      setTimeout(vibrate, 500)
    } else {
      vibrate()
    }
    dbg('buzz ' + distTo + 'm')
  }
}

function checkOffRoute(near) {
  if (!route || routeSource === 'preview' || routePending || arrived) return
  // Workout dijeda: jangan hitung ulang. Grace period setelah resume.
  if (workoutPaused) {
    offRouteSince = 0
    offRouteFixes = 0
    return
  }
  const now = Date.now()
  if (now < resumeGraceUntil) {
    offRouteSince = 0
    offRouteFixes = 0
    return
  }
  // Posisi diam/basi bukan alasan reroute: tunggu gerak yang nyata.
  if (!(gpsSpeed > 2.5)) {
    offRouteSince = 0
    offRouteFixes = 0
    return
  }

  const threshold = 45
  const rejoin = rejoinCheck(near.dist)

  if (near.dist <= threshold) {
    offRouteSince = 0
    offRouteFixes = 0
    if (offRoute) {
      offRoute = false
      dbg('back on route')
    }
    return
  }

  if (!offRouteSince) {
    offRouteSince = now
    offRouteFixes = 1
    return
  }

  offRouteFixes += 1
  // Konfirmasi 2 fix + jeda minimum: satu fix meleset tidak boleh memicu.
  if (offRouteFixes < 2 || now - offRouteSince < 4000) return

  // Rejoin: arah gerak menuju rute dan ETA bergabung <60 dtk -> beri
  // kesempatan bergabung, tapi tetap hitung ulang kalau sudah >20 dtk.
  if (rejoin && rejoinEta < 60 && now - offRouteSince <= 20000) {
    setStatus('Kembali ke rute...', 0)
    return
  }

  if (now - offRouteSince < 8000) return
  if (now - lastRouteAttempt < 20000) return

  offRoute = true
  dbg('OFF ' + Math.round(near.dist) + 'm')
  vibrate()
  setText(nextLabel, 'Off route')
  setText(streetLabel, 'menghitung ulang...')
  requestRoute(userLat, userLon, true, false)
}

let rejoinPrevDist = -1
let rejoinEta = Infinity

// Apakah pergerakan mengarah kembali ke rute? Jarak menyusut + arah GPS
// searah bearing rute = kemungkinan rejoin, bukan butuh hitung ulang.
function rejoinCheck(distNow) {
  const prev = rejoinPrevDist
  rejoinPrevDist = distNow
  rejoinEta = Infinity
  if (!isFinite(prev) || !isFinite(distNow)) return false
  if (!(distNow < prev - 3)) return false
  if (gpsCourse === null) return false
  if (!(Math.abs(angleDiff(gpsCourse, currentBearing)) < 60)) return false
  const margin = Math.max(0, distNow - 45)
  rejoinEta = gpsSpeed > 1 ? margin / gpsSpeed : Infinity
  return rejoinEta < 120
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
      const dDest = (d && d.destQuery) || ''
      destName = dDest ? (d.title || dDest) : ''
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
  // Pengaman: jalur normal sudah diblokir saat pause; ini menutup jalur retry
  // manual dan watchdog agar tidak salah kirim reroute GPS saat dijeda.
  if (workoutPaused && !preview) return

  const now = Date.now()
  if (!force && now - lastRouteAttempt < 15000) return
  lastRouteAttempt = now
  routePending = true
  const token = ++routeToken
  setStage('route', preview ? 'preview' : 'gps')
  setStatus('Mencari rute...', 0)

  const params = preview ? {} : { lat, lon }

  messageBuilder
    .request({ method: 'GET_ROUTE', params }, { timeout: 30000 })
    .then((res) => {
      if (token !== routeToken) return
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
      // Simpan setelah frame pertama sempat digambar; JSON stringify rute
      // jangan menahan render awal.
      setTimeout(() => {
        if (route === r) persistRoute(r)
      }, 900)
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
      // Peta hanya bergantung pada area rider. Kalau rute baru dimulai di area
      // yang sama, pakai peta yang sudah ada supaya tidak fetch ulang.
      const sameArea =
        !!mapData &&
        mapAnchorLat !== null &&
        mapAnchorLon !== null &&
        userLat !== null &&
        userLon !== null &&
        haversine(mapAnchorLat, mapAnchorLon, userLat, userLon) < 450
      if (!sameArea) {
        const newMapKey =
          userLat !== null && userLon !== null
            ? mapKeyForAnchor(userLat, userLon)
            : mapKeyFor(r.pts)
        if (newMapKey !== mapKey) clearMap()
      }
      setStatus('')
      if (!mapData || !sameArea) requestMap(r)
      else scheduleMapUpgrade()
      setStage('done', r.pts.length + ' pts')
      updateNext()
      redraw()
      vibrate()
    })
    .catch((e) => {
      if (token !== routeToken) return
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
  routeToken++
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
          // Kalau rute hasil restore ternyata basi, minta rute segar.
          const restoredStale =
            route && latestConfigKey && route.configKey && route.configKey !== latestConfigKey
          if (restoredStale) {
            dbg('restored stale, refetch')
            if (userLat !== null) {
              requestRoute(userLat, userLon, true, false)
            } else {
              schedulePreview()
            }
          } else if (userLat !== null) {
            if (!route) requestRoute(userLat, userLon, true, false)
          } else {
            if (!route) schedulePreview()
          }
          // Rute hasil restore boleh tampil dulu, tapi peta yang tidak punya
          // anchor (atau belum ada) harus segera diminta ulang.
          if (route && !routePending && (!mapData || !mapKey)) requestMap(route)
          else if (route && mapData) scheduleMapUpgrade()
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

        if (x < W * 0.42 && y > px(50) && y < px(90)) {
          onDebugTap()
          return
        }
        if (x > W - 100 && y >= 70 && y <= 170) {
          cycleViewMode()
          return
        }
        if (x > W - 64 && y > 210 && y < 310) {
          if (y < 260) zoomBy(0.75)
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
        x: px(8), y: px(4), w: W - px(16), h: px(40),
        text: 'tujuan belum diset di HP',
        color: 0xffffff, text_size: px(23),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.NONE
      })
    } catch (e) {
      console.log(TAG, 'route label failed', e && e.message)
    }

    try {
      statusLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(8), y: px(426), w: W - px(16), h: px(16),
        text: statusText,
        color: 0x94a3b8, text_size: px(10),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.NONE
      })
    } catch (e) {
      console.log(TAG, 'status label failed', e && e.message)
    }

    try {
      nextLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(92), y: px(364), w: W - px(104), h: px(38),
        text: 'menunggu rute',
        color: 0xffffff, text_size: px(28),
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.NONE
      })
    } catch (e) {
      console.log(TAG, 'next label failed', e && e.message)
    }

    try {
      streetLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(92), y: px(400), w: W - px(104), h: px(24),
        text: '',
        color: 0xcbd5e1, text_size: px(16),
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.CENTER_V,
        text_style: hmUI.text_style.NONE
      })
    } catch (e) {
      console.log(TAG, 'street label failed', e && e.message)
    }

    try {
      debugLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(8), y: px(52), w: W - px(16), h: px(42),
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
    // Restore offline: rute + peta tersimpan dipakai langsung bila configKey
    // masih cocok; kalau tidak cocok, alur normal akan menimpa.
    try {
      if (restorePersistedRoute()) {
        if (restorePersistedMap(route)) {
          dbg('restored route+map')
          setStatus('Rute dipulihkan', 2000)
        } else {
          dbg('restored route')
        }
        lastBuzzStep = -1
        lastSegIndex = 0
        needGlobalMatch = true
        offRoute = false
        offRouteSince = 0
        arrived = false
        routeBehind = false
        behindSince = 0
        setWarn('')
      }
    } catch (e) {
      console.log(TAG, 'restore failed', e && e.message)
    }
    if (mapData) scheduleMapUpgrade()
    setupMessaging(logger)

    console.log(TAG, 'build done')
  },

  onResume() {
    console.log(TAG, 'onResume')
    paused = false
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
    paused = true
    // Simpan snapshot sesi agar tutup/buka extension tidak fetch ulang.
    if (route) persistRoute(route)
    if (mapData) persistMap(mapData, mapKey)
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
    try {
      if (geo) {
        if (geoListener) geo.offChange(geoListener)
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