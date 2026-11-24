import * as hmUI from '@zos/ui'
import { px, log } from '@zos/utils'
import { Geolocation, Vibrator, VIBRATOR_SCENE_SHORT_STRONG } from '@zos/sensor'
import { getSportData } from '@zos/app-access'

const TAG = 'bikenav-ext'
const W = px(390)
const H = px(450)

let geo = null
let geoListener = null
let gnssListener = null
let gpsLabel = null
let gnssLabel = null
let sportLabel = null
let vib = null

function setText(widget, text) {
  if (widget) widget.setProperty(hmUI.prop.TEXT, text)
}

function onGeoChange() {
  if (!geo || !gpsLabel) return
  try {
    if (geo.getStatus() === 'A') {
      const lat = geo.getLatitude()
      const lon = geo.getLongitude()
      setText(gpsLabel, 'GPS OK\n' + lat.toFixed(5) + ', ' + lon.toFixed(5))
    } else {
      setText(gpsLabel, 'GPS searching (' + geo.getStatus() + ')')
    }
  } catch (e) {
    setText(gpsLabel, 'GPS err ' + (e && e.message ? e.message : e))
  }
}

function onGnssChange(info) {
  if (!gnssLabel || !info) return
  try {
    setText(gnssLabel, 'sat ' + info.nb_used_satellite + '/' + info.nb_valid_satellite + ' ' + info.elapsed_time + 's')
  } catch (e) {
    setText(gnssLabel, 'gnss err')
  }
}

function readSportData() {
  try {
    getSportData({ type: 'speed' }, (res) => {
      if (res && res.code === 0) {
        try {
          const arr = JSON.parse(res.data)
          const speed = arr && arr[0] ? arr[0].speed : '-'
          setText(sportLabel, 'spd ' + speed + ' km/h')
        } catch (e) {
          setText(sportLabel, 'spd parse err')
        }
      } else {
        setText(sportLabel, 'spd code ' + (res && res.code))
      }
    })
  } catch (e) {
    setText(sportLabel, 'spd err ' + (e && e.message ? e.message : e))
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
    setText(gpsLabel, 'GPS starting...')
  } catch (e) {
    setText(gpsLabel, 'gps start err ' + (e && e.message ? e.message : e))
    logger.log('gps start failed', e && e.message)
  }
}

function drawArrow(logger) {
  try {
    const canvas = hmUI.createWidget(hmUI.widget.CANVAS, { x: 0, y: 0, w: W, h: H })
    if (!canvas) {
      logger.log('no canvas')
      return
    }
    const cx = W / 2
    canvas.setPaint({ color: 0x2ea8ff, line_width: px(16) })
    canvas.drawLine({ x1: cx, y1: px(280), x2: cx, y2: px(110) })
    canvas.drawLine({ x1: cx, y1: px(110), x2: cx - px(58), y2: px(168) })
    canvas.drawLine({ x1: cx, y1: px(110), x2: cx + px(58), y2: px(168) })
    logger.log('arrow drawn')
  } catch (e) {
    logger.log('canvas failed', e && e.message)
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

    drawArrow(logger)

    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(40), w: W, h: px(44),
        text: 'BikeNav EXT',
        color: 0xffffff, text_size: px(26),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'title failed', e && e.message)
    }

    try {
      gpsLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(296), w: W, h: px(66),
        text: 'GPS idle',
        color: 0xffffff, text_size: px(19),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'gps label failed', e && e.message)
    }

    try {
      gnssLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(360), w: W, h: px(28),
        text: 'sat -/-',
        color: 0x9fb3c8, text_size: px(16),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'gnss label failed', e && e.message)
    }

    try {
      sportLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(392), w: W, h: px(32),
        text: 'spd -',
        color: 0x7ee787, text_size: px(18),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'sport label failed', e && e.message)
    }

    startGps(logger)
    readSportData()

    try {
      vib = new Vibrator()
      vib.setMode(VIBRATOR_SCENE_SHORT_STRONG)
      vib.start()
    } catch (e) {
      console.log(TAG, 'vibrator failed', e && e.message)
    }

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
  },

  onPause() {
    console.log(TAG, 'onPause')
  },

  onDestroy() {
    console.log(TAG, 'onDestroy')
    try {
      if (geo) {
        if (geoListener) geo.offChange(geoListener)
        if (gnssListener) geo.offGnssChange(gnssListener)
        geo.stop()
      }
    } catch (e) {
      console.log(TAG, 'destroy failed', e && e.message)
    }
  }
})
