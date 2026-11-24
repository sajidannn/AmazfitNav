import * as hmUI from '@zos/ui'
import { px, log } from '@zos/utils'
import { getDeviceInfo } from '@zos/device'
import {
  setPageBrightTime,
  resetPageBrightTime,
  pauseDropWristScreenOff,
  resetDropWristScreenOff,
  setWakeUpRelaunch
} from '@zos/display'
import { Geolocation, Vibrator, VIBRATOR_SCENE_SHORT_STRONG } from '@zos/sensor'

const TAG = 'bikenav'
const W = px(390)
const H = px(450)

let geo = null
let gpsLabel = null
let gnssLabel = null
let geoListener = null
let gnssListener = null

function setText(widget, text) {
  if (widget) widget.setProperty(hmUI.prop.TEXT, text)
}

function drawArrowFallback() {
  const blue = 0x2ea8ff
  hmUI.createWidget(hmUI.widget.FILL_RECT, { x: px(181), y: px(100), w: px(28), h: px(170), color: blue })
  hmUI.createWidget(hmUI.widget.FILL_RECT, { x: px(133), y: px(100), w: px(62), h: px(28), color: blue })
  hmUI.createWidget(hmUI.widget.FILL_RECT, { x: px(195), y: px(100), w: px(62), h: px(28), color: blue })
}

function drawArrow(logger) {
  try {
    const canvas = hmUI.createWidget(hmUI.widget.CANVAS, { x: 0, y: 0, w: W, h: H })
    if (!canvas) {
      logger.log('canvas unavailable, using rect fallback')
      drawArrowFallback()
      return
    }
    const cx = W / 2
    canvas.setPaint({ color: 0x2ea8ff, line_width: px(18) })
    canvas.drawLine({ x1: cx, y1: px(280), x2: cx, y2: px(100) })
    canvas.drawLine({ x1: cx, y1: px(100), x2: cx - px(62), y2: px(162) })
    canvas.drawLine({ x1: cx, y1: px(100), x2: cx + px(62), y2: px(162) })
    logger.log('canvas arrow drawn')
  } catch (e) {
    logger.log('canvas failed', e && e.message)
    drawArrowFallback()
  }
}

function keepScreenOn(logger) {
  try {
    const r1 = setPageBrightTime({ brightTime: 2147483000 })
    logger.log('setPageBrightTime', r1)
  } catch (e) {
    logger.log('setPageBrightTime failed', e && e.message)
  }

  try {
    const r2 = pauseDropWristScreenOff({ duration: 0 })
    logger.log('pauseDropWristScreenOff', r2)
  } catch (e) {
    logger.log('pauseDropWristScreenOff failed', e && e.message)
  }

  try {
    setWakeUpRelaunch({ relaunch: true })
    logger.log('setWakeUpRelaunch ok')
  } catch (e) {
    logger.log('setWakeUpRelaunch failed', e && e.message)
  }
}

function onGeoChange() {
  if (!geo || !gpsLabel) return
  try {
    const status = geo.getStatus()
    if (status === 'A') {
      const lat = geo.getLatitude()
      const lon = geo.getLongitude()
      setText(gpsLabel, 'GPS OK\n' + lat.toFixed(5) + ', ' + lon.toFixed(5))
      console.log(TAG, 'gps fix', lat, lon)
    } else {
      setText(gpsLabel, 'GPS: searching... (' + status + ')')
    }
  } catch (e) {
    setText(gpsLabel, 'GPS error: ' + (e && e.message ? e.message : e))
  }
}

function onGnssChange(info) {
  if (!gnssLabel || !info) return
  try {
    const used = info.nb_used_satellite
    const valid = info.nb_valid_satellite
    const elapsed = info.elapsed_time
    const dual = info.is_dualband ? ' dual' : ''
    setText(gnssLabel, 'sat ' + used + '/' + valid + ' - ' + elapsed + 's' + dual)
  } catch (e) {
    setText(gnssLabel, 'gnss error: ' + (e && e.message ? e.message : e))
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
        logger.log('onGnssChange failed', e && e.message)
      }
    }
    geo.start()
    setText(gpsLabel, 'GPS: starting...')
    logger.log('gps start requested')

    try {
      const setting = geo.getSetting()
      logger.log('gps setting', JSON.stringify(setting))
    } catch (e) {
      logger.log('getSetting failed', e && e.message)
    }

    const vib = new Vibrator()
    vib.setMode(VIBRATOR_SCENE_SHORT_STRONG)
    vib.start()
  } catch (e) {
    setText(gpsLabel, 'start error: ' + (e && e.message ? e.message : e))
    logger.log('gps start failed', e && e.message)
  }
}

Page({
  onInit() {
    console.log(TAG, 'onInit')
  },

  build() {
    console.log(TAG, 'build start')
    const logger = log.getLogger(TAG)

    try {
      hmUI.createWidget(hmUI.widget.FILL_RECT, { x: 0, y: 0, w: W, h: H, color: 0x000000 })
    } catch (e) {
      console.log(TAG, 'background failed', e && e.message)
    }

    try {
      drawArrow(logger)
    } catch (e) {
      console.log(TAG, 'arrow failed', e && e.message)
    }

    try {
      gpsLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(286), w: W, h: px(64),
        text: 'GPS: idle',
        color: 0xffffff, text_size: px(20),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'gps label failed', e && e.message)
    }

    try {
      gnssLabel = hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(348), w: W, h: px(32),
        text: 'sat -/-',
        color: 0x9fb3c8, text_size: px(17),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'gnss label failed', e && e.message)
    }

    try {
      hmUI.createWidget(hmUI.widget.BUTTON, {
        x: px(95), y: px(390), w: px(200), h: px(48),
        text: 'RESTART GPS',
        text_size: px(22),
        color: 0xffffff,
        normal_color: 0x1f6feb,
        press_color: 0x1155aa,
        radius: px(8),
        click_func: () => startGps(logger)
      })
    } catch (e) {
      console.log(TAG, 'button failed', e && e.message)
    }

    let sizeText = '390 x 450 (default)'
    try {
      const info = getDeviceInfo()
      if (info && info.width) sizeText = info.width + ' x ' + info.height
      logger.log('device info', sizeText)
    } catch (e) {
      logger.log('device info unavailable:', e && e.message)
    }

    try {
      hmUI.createWidget(hmUI.widget.TEXT, {
        x: 0, y: px(58), w: W, h: px(40),
        text: 'layar ' + sizeText + ' - screen on',
        color: 0xffffff, text_size: px(18),
        align_h: hmUI.align.CENTER_H,
        align_v: hmUI.align.CENTER_V
      })
    } catch (e) {
      console.log(TAG, 'size label failed', e && e.message)
    }

    keepScreenOn(logger)

    try {
      startGps(logger)
    } catch (e) {
      console.log(TAG, 'gps init failed', e && e.message)
    }

    console.log(TAG, 'build done')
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
      console.log(TAG, 'destroy gps error', e && e.message)
    }
    try {
      resetDropWristScreenOff()
      resetPageBrightTime()
    } catch (e) {
      console.log(TAG, 'reset display error', e && e.message)
    }
  }
})
