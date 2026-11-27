import * as hmUI from '@zos/ui'
import { px, log } from '@zos/utils'
import { getPackageInfo } from '@zos/app'
import * as ble from '@zos/ble'
import { Geolocation, Vibrator, VIBRATOR_SCENE_SHORT_STRONG } from '@zos/sensor'
import { getSportData } from '@zos/app-access'
import { MessageBuilder } from '../../shared/message'

const TAG = 'bikenav-ext'
const W = px(390)
const H = px(450)
const MAP_RADIUS_M = 300
const DEBUG_MAX = 4

let geo = null
let geoListener = null
let gnssListener = null
let canvas = null
let gpsLabel = null
let routeLabel = null
let nextLabel = null
let debugLabel = null
let messageBuilder = null
let vibrator = null
let speedTimer = null
let previewTimer = null
let watchdogTimer = null
let pageLogger = null

let route = null
let routeSource = null
let routePending = false
let lastRouteAttempt = 0
let destName = ''
let latestConfigKey = ''
let configDirty = false
let userLat = null
let userLon = null
let gpsState = 'idle'
let satText = '-'
let speedText = '-'
let stage = 'boot'
let debugLines = []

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

function dbg(msg) {
  debugLines.push(clock() + ' ' + msg)
  if (debugLines.length > DEBUG_MAX) debugLines.shift()
  setText(debugLabel, debugLines.join('\n'))
  console.log(TAG, msg)
}

function setText(widget, text) {
  if (widget) widget.setProperty(hmUI.prop.TEXT, text)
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
      dbg('WATCHDOG shake retry')
      retryShake()
      armWatchdog()
    } else if (stage === 'route') {
      routePending = false
      dbg('WATCHDOG route timeout')
      setStage('route-timeout')
    } else if (stage === 'side-ok' || stage === 'dest') {
      dbg('WATCHDOG dest retry')
      retryAll()
    }
  }, ms)
}

function setStage(nextStage, msg) {
  stage = nextStage
  dbg(nextStage + (msg ? ' ' + msg : ''))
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

function updateGpsLine() {
  setText(gpsLabel, 'GPS ' + gpsState + ' | sat ' + satText + ' | ' + speedText + ' km/h')
}

function onGeoChange() {
  if (!geo) return
  try {
    if (geo.getStatus() === 'A') {
      userLat = geo.getLatitude()
      userLon = geo.getLongitude()
      gpsState = 'OK'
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

function project(lat, lon, lat0, lon0) {
  const mPerPx = (2 * MAP_RADIUS_M) / H
  const x =
    W / 2 +
    (((lon - lon0) * Math.PI) / 180) * 6371000 * Math.cos((lat0 * Math.PI) / 180) / mPerPx
  const y = H / 2 - ((((lat - lat0) * Math.PI) / 180) * 6371000) / mPerPx
  return [x, y]
}

function onScreen(p) {
  return p[0] > -40 && p[0] < W + 40 && p[1] > -40 && p[1] < H + 40
}

function drawArrow() {
  if (!canvas) return
  const cx = W / 2
  canvas.setPaint({ color: 0x2ea8ff, line_width: px(16) })
  canvas.drawLine({ x1: cx, y1: px(270), x2: cx, y2: px(110) })
  canvas.drawLine({ x1: cx, y1: px(110), x2: cx - px(54), y2: px(164) })
  canvas.drawLine({ x1: cx, y1: px(110), x2: cx + px(54), y2: px(164) })
}

function redraw() {
  if (!canvas) return
  try {
    canvas.clear({ x: 0, y: 0, w: W, h: H })
  } catch (e) {
    console.log(TAG, 'clear failed', e && e.message)
  }

  if (!route || !route.pts || userLat === null) {
    drawArrow()
    return
  }

  try {
    canvas.setPaint({ color: 0x2ea8ff, line_width: px(9) })
    let prev = null
    for (let i = 0; i < route.pts.length; i++) {
      const p = route.pts[i]
      const s = project(p[0], p[1], userLat, userLon)
      if (prev && (onScreen(prev) || onScreen(s))) {
        canvas.drawLine({ x1: prev[0], y1: prev[1], x2: s[0], y2: s[1] })
      }
      prev = s
    }

    const dest = route.pts[route.pts.length - 1]
    const d = project(dest[0], dest[1], userLat, userLon)
    if (onScreen(d)) {
      canvas.drawCircle({ center_x: d[0], center_y: d[1], radius: px(8), color: 0xff5a5f })
    }

    canvas.drawCircle({ center_x: W / 2, center_y: H / 2, radius: px(9), color: 0xffffff })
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
  return r
}

function nearestIndex(lat, lon) {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < route.pts.length; i++) {
    const d = haversine(lat, lon, route.pts[i][0], route.pts[i][1])
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return { index: best, dist: bestD }
}

function turnSymbol(code) {
  if (code === 'L') return '<'
  if (code === 'R') return '>'
  if (code === 'SL') return '<'
  if (code === 'SR') return '>'
  if (code === 'SHL') return '<<'
  if (code === 'SHR') return '>>'
  if (code === 'U') return 'U'
  if (code === 'A') return '*'
  return '^'
}

function updateNext() {
  if (!route || userLat === null) return

  const near = nearestIndex(userLat, userLon)
  const progress = route.cum[near.index]
  let next = null

  for (let i = 0; i < route.steps.length; i++) {
    if (route.steps[i].at > progress + 10) {
      next = route.steps[i]
      break
    }
  }

  if (!next) {
    setText(nextLabel, 'Sampai tujuan')
    return
  }

  const distTo = Math.max(0, Math.round(next.at - progress))
  const name = (next.name || '').slice(0, 28)
  setText(nextLabel, turnSymbol(next.turn) + ' ' + distTo + ' m\n' + name)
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
      if (destName) {
        setText(routeLabel, 'Tujuan: ' + destName.slice(0, 34))
      } else {
        setText(routeLabel, 'tujuan belum diset di HP')
      }
      if (route && route.configKey && latestConfigKey && route.configKey !== latestConfigKey) {
        configDirty = true
        dbg('config stale')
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

  const params = preview ? {} : { lat, lon }

  messageBuilder
    .request({ method: 'GET_ROUTE', params }, { timeout: 30000 })
    .then((res) => {
      routePending = false
      if (res && res.error) {
        setStage('error', res.error)
        return
      }

      const r = res && res.result
      if (!r || !r.pts || r.pts.length < 2) {
        setStage('error', 'route kosong')
        return
      }

      prepareRoute(r)
      route = r
      routeSource = r.preview ? 'preview' : 'gps'
      clearPreviewTimer()

      if (routeSource === 'preview' && userLat === null) {
        userLat = r.pts[0][0]
        userLon = r.pts[0][1]
      }

      const label = (r.dest || destName || 'rute').slice(0, 34)
      route.configKey = r.configKey || ''
      setText(
        routeLabel,
        (routeSource === 'preview' ? 'PREVIEW | ' : '') +
          label +
          ' | ' +
          (r.totalM / 1000).toFixed(1) +
          ' km'
      )
      setStage('done', r.pts.length + ' pts')
      updateNext()
      redraw()
      vibrate()
    })
    .catch((e) => {
      routePending = false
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
          configDirty = true
          requestDest().then(() => {
            if (!configDirty) return
            configDirty = false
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
      setTimeout(retryShake, 2000)
      setTimeout(retryShake, 5000)
      setTimeout(retryShake, 9000)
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
      drawArrow()
      canvas.addEventListener(hmUI.event.CLICK_UP, () => retryAll())
    } catch (e) {
      console.log(TAG, 'canvas failed', e && e.message)
    }

    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(18), w: W, h: px(28),
        text: 'BikeNav EXT',
        color: 0xffffff, text_size: px(22),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'title failed', e && e.message)
    }

    try {
      routeLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(8), y: px(46), w: W - px(16), h: px(26),
        text: 'tujuan belum diset di HP',
        color: 0x9fb3c8, text_size: px(15),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'route label failed', e && e.message)
    }

    try {
      nextLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(8), y: px(306), w: W - px(16), h: px(44),
        text: 'menunggu rute',
        color: 0xffffff, text_size: px(19),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'next label failed', e && e.message)
    }

    try {
      gpsLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(354), w: W, h: px(22),
        text: 'GPS idle',
        color: 0x9fb3c8, text_size: px(14),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'gps label failed', e && e.message)
    }

    try {
      debugLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: px(8), y: px(380), w: W - px(16), h: px(66),
        text: '',
        color: 0xffd166, text_size: px(11),
        align_h: hmUI.align.LEFT,
        align_v: hmUI.align.TOP,
        text_style: hmUI.text_style.WRAP
      })
    } catch (e) {
      console.log(TAG, 'debug label failed', e && e.message)
    }

    startGps(logger)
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
    readSportData()
    if (route) {
      updateNext()
      redraw()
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
  },

  onDestroy() {
    console.log(TAG, 'onDestroy')
    clearPreviewTimer()
    if (watchdogTimer) {
      clearTimeout(watchdogTimer)
      watchdogTimer = null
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
