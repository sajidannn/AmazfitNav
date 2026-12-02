const PICKER_BASE = 'https://sajidannn.github.io/AmazfitNav/map-picker/'

const INK = '#0f172a'
const SUB = '#64748b'
const FAINT = '#94a3b8'
const LINE = '#e2e8f0'
const LINE_STRONG = '#cbd5e1'
const CARD = '#ffffff'
const SOFT = '#f8fafc'
const GOLD = '#f5b942'
const PRIMARY = '#3f51b5'
const DANGER = '#b91c1c'
const DANGER_BG = '#fef2f2'
const CLEAR_BG = '#64748b'
const FAV_KEY = 'routeFavorites'
const FAV_MAX = 4

function km(m) {
  if (!isFinite(m) || m < 0) return '-'
  if (m < 1000) return Math.round(m) + ' m'
  return (m / 1000).toFixed(1) + ' km'
}

function minutes(sec) {
  if (!isFinite(sec) || sec <= 0) return ''
  return Math.max(1, Math.round(sec / 60)) + ' mnt'
}

function hhmm(ts) {
  try {
    const d = new Date(ts)
    const h = d.getHours()
    const m = d.getMinutes()
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m
  } catch (e) {
    return ''
  }
}

function parseCoords(text) {
  const m = /^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(
    (text || '').trim()
  )
  if (!m) return null
  const lat = Number(m[1])
  const lon = Number(m[2])
  if (!isFinite(lat) || !isFinite(lon)) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  return { lat, lon, text: lat.toFixed(6) + ',' + lon.toFixed(6) }
}

function looksLikeCoords(text) {
  const raw = (text || '').trim()
  return raw.indexOf(',') >= 0 && /^[-\d.,\s]+$/.test(raw)
}

function parsePayload(text) {
  const raw = (text || '').trim()
  if (!raw) return { origin: '', dest: '', name: '', combined: false }
  const parts = raw.split('|').map((s) => s.trim())
  if (parts.length === 3) {
    return {
      origin: parts[0],
      dest: parts[1],
      name: parts[2].slice(0, 80),
      combined: true
    }
  }
  if (parts.length === 2) {
    return { origin: parts[0], dest: parts[1], name: '', combined: true }
  }
  return { origin: '', dest: raw, name: '', combined: false }
}

function coordMapUrl(coord) {
  if (!coord) return ''
  return (
    'https://static-maps.yandex.ru/1.x/?lang=en_US&ll=' +
    coord.lon.toFixed(6) +
    ',' +
    coord.lat.toFixed(6) +
    '&z=15&l=map&size=600,360&pt=' +
    coord.lon.toFixed(6) +
    ',' +
    coord.lat.toFixed(6) +
    ',pm2rdm'
  )
}

function pickerUrl(originText, destText, title, destName, mode) {
  const params = ['v=5']
  const origin = parseCoords(originText)
  const dest = parseCoords(destText)
  if (origin) params.push('start=' + encodeURIComponent(origin.text))
  if (dest) {
    params.push('dest=' + encodeURIComponent(dest.text))
  } else if (destText && !/^https?:/i.test(destText)) {
    params.push('q=' + encodeURIComponent(destText.slice(0, 120)))
  }
  if (title) params.push('title=' + encodeURIComponent(title.slice(0, 80)))
  if (destName) params.push('name=' + encodeURIComponent(destName.slice(0, 80)))
  if (mode === 'motor') params.push('mode=motor')
  return PICKER_BASE + '?' + params.join('&')
}

// Pilihan mode rute: sepeda (jalur sepeda) atau motor (jalan raya).
function modeSelector(current, onPick) {
  const options = [
    { id: 'bike', label: 'Sepeda', sub: 'Jalur sepeda' },
    { id: 'motor', label: 'Motor', sub: 'Jalan raya' }
  ]
  return View(
    {
      style: {
        display: 'flex',
        flexDirection: 'row',
        gap: '8px'
      }
    },
    options.map((o) => {
      const active = current === o.id
      return View(
        {
          style: {
            flex: 1,
            minHeight: '48px',
            borderRadius: '12px',
            border: '1.5px solid ' + (active ? PRIMARY : LINE_STRONG),
            backgroundColor: active ? '#eef2ff' : CARD,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '1px'
          },
          onClick: () => onPick(o.id)
        },
        [
          Text(
            {
              style: {
                fontSize: '14px',
                fontWeight: '800',
                color: active ? PRIMARY : INK
              }
            },
            o.label
          ),
          Text(
            { style: { fontSize: '11px', color: active ? PRIMARY : FAINT } },
            o.sub
          )
        ]
      )
    })
  )
}

function statusTheme(kind) {
  if (kind === 'ok') return { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', dot: '#22c55e' }
  if (kind === 'warn') return { bg: '#fffbeb', border: '#fde68a', color: '#b45309', dot: '#f5b942' }
  if (kind === 'error') return { bg: DANGER_BG, border: '#fecaca', color: DANGER, dot: '#ef4444' }
  if (kind === 'busy') return { bg: '#eff6ff', border: '#bfdbfe', color: '#1d4ed8', dot: '#3b82f6' }
  return { bg: SOFT, border: LINE, color: '#475569', dot: '#94a3b8' }
}

function sectionLabel(text) {
  return View(
    {
      style: {
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: '8px'
      }
    },
    [
      View({
        style: {
          width: '4px',
          height: '15px',
          borderRadius: '2px',
          backgroundColor: GOLD
        }
      }),
      Text(
        {
          style: {
            fontSize: '13px',
            fontWeight: '800',
            color: INK,
            letterSpacing: '0.02em'
          }
        },
        text
      )
    ]
  )
}

function storageHas(store, key) {
  try {
    if (typeof store.toObject === 'function') {
      const all = store.toObject()
      return Object.prototype.hasOwnProperty.call(all, key)
    }
  } catch (e) {
    // ignore
  }
  return !!store.getItem(key)
}

function clearStorage(store, key) {
  try {
    if (typeof store.removeItem === 'function') {
      store.removeItem(key)
      return
    }
  } catch (e) {
    // ignore
  }
  store.setItem(key, '')
}

function readFavorites(store) {
  let raw = null
  try {
    raw = JSON.parse(store.getItem(FAV_KEY) || 'null')
  } catch (e) {
    raw = null
  }
  if (!Array.isArray(raw)) return []
  const out = []
  for (let i = 0; i < raw.length && out.length < FAV_MAX; i++) {
    const f = raw[i]
    if (!f || typeof f !== 'object') continue
    const title = String(f.title || '').trim().slice(0, 80)
    const dest = String(f.dest || '').trim().slice(0, 500)
    const origin = String(f.origin || '').trim().slice(0, 500)
    const mode = f.mode === 'motor' ? 'motor' : 'bike'
    if (!title || !dest) continue
    out.push({ title, dest, origin, mode })
  }
  return out
}

function writeFavorites(store, list) {
  try {
    store.setItem(FAV_KEY, JSON.stringify(list.slice(0, FAV_MAX)))
  } catch (e) {
    // ignore
  }
}

function favoriteRow(store, fav, i) {
  const label = fav.title + (fav.mode === 'motor' ? ' · Motor' : ' · Sepeda')
  const sub = fav.dest.slice(0, 80) + (fav.origin ? '  ←  ' + fav.origin.slice(0, 40) : '')
  return View(
    {
      style: {
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: '8px',
        padding: '8px 4px 8px 10px',
        borderRadius: '10px',
        backgroundColor: SOFT,
        border: '1px solid ' + LINE
      },
      onClick: () => {
        store.setItem('destText', fav.dest)
        store.setItem('originText', fav.origin || '')
        store.setItem('titleText', fav.title)
        store.setItem('modeText', fav.mode)
        store.setItem(
          'destLabel',
          fav.origin || fav.title
            ? JSON.stringify({ for: fav.dest, name: fav.title })
            : ''
        )
        store.setItem('routeStatus', 'Favorit dimuat · tekan Simpan rute.')
        store.setItem('routeStatusKind', 'warn')
      }
    },
    [
      View({ style: { flex: 1, minWidth: 0 } }, [
        Text(
          { style: { fontSize: '13px', fontWeight: '800', color: INK } },
          '★  ' + label.slice(0, 60)
        ),
        Text({ style: { fontSize: '11px', color: FAINT } }, sub.slice(0, 90))
      ]),
      View(
        {
          style: {
            width: '44px',
            height: '44px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          },
          onClick: () => {
            const list = readFavorites(store)
            list.splice(i, 1)
            writeFavorites(store, list)
            store.setItem('routeStatus', 'Favorit dihapus.')
            store.setItem('routeStatusKind', 'idle')
          }
        },
        [
          Text(
            { style: { fontSize: '16px', fontWeight: '800', color: DANGER } },
            '🗑'
          )
        ]
      )
    ]
  )
}

function card(children) {
  return View(
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '16px',
        borderRadius: '16px',
        border: '1px solid ' + LINE,
        backgroundColor: CARD
      }
    },
    children
  )
}

function divider() {
  return View({
    style: {
      width: '100%',
      height: '1px',
      backgroundColor: LINE
    }
  })
}

function clearableField(opts) {
  const has = !!(opts.value && opts.value.trim())
  const hint = opts.hint || ''
  const hintStrong = !!opts.hintStrong
  return View(
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: '4px'
      }
    },
    [
      Text(
        { style: { fontSize: '12px', fontWeight: '700', color: SUB } },
        opts.label
      ),
      View(
        {
          style: {
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            gap: '8px',
            minHeight: '52px',
            paddingLeft: '12px',
            paddingRight: '4px',
            borderRadius: '12px',
            border: '1.5px solid ' + (opts.error ? DANGER : LINE_STRONG),
            backgroundColor: CARD
          }
        },
        [
          opts.leading || null,
          View(
            { style: { flex: 1, minWidth: 0 } },
            [
              TextInput({
                multiline: false,
                value: opts.value || '\u00A0',
                placeholder: opts.placeholder,
                maxLength: opts.maxLength,
                subStyle: { color: INK, fontSize: '15px' },
                onChange: (val) =>
                  opts.onChange((val || '').replace(/^[\s\u00A0]+/, ''))
              })
            ]
          ),
          has
            ? View(
                {
                  style: {
                    width: '44px',
                    height: '44px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  },
                  onClick: opts.onClear
                },
                [
                  View(
                    {
                      style: {
                        width: '22px',
                        height: '22px',
                        borderRadius: '11px',
                        backgroundColor: CLEAR_BG,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }
                    },
                    [
                      Text(
                        {
                          style: {
                            fontSize: '14px',
                            fontWeight: '800',
                            color: '#ffffff',
                            lineHeight: '14px'
                          }
                        },
                        '×'
                      )
                    ]
                  )
                ]
              )
            : null
        ].filter(Boolean)
      ),
      hint
        ? Text(
            {
              style: {
                fontSize: hintStrong ? '13px' : '12px',
                fontWeight: hintStrong ? '700' : '400',
                color: opts.error ? DANGER : hintStrong ? INK : FAINT
              }
            },
            hint
          )
        : null
    ].filter(Boolean)
  )
}

function infoChip(text, tone) {
  return View(
    {
      style: {
        padding: '6px 12px',
        borderRadius: '999px',
        border: '1px solid ' + (tone === 'ok' ? '#a7f3d0' : LINE),
        backgroundColor: tone === 'ok' ? '#ecfdf5' : SOFT
      }
    },
    [
      Text(
        {
          style: {
            fontSize: '12px',
            fontWeight: '700',
            color: tone === 'ok' ? '#047857' : tone === 'muted' ? FAINT : SUB
          }
        },
        text
      )
    ]
  )
}

function turnLabel(t) {
  if (t === 'S') return 'Lurus'
  if (t === 'L') return 'Belok kiri'
  if (t === 'R') return 'Belok kanan'
  if (t === 'SL') return 'Serong kiri'
  if (t === 'SR') return 'Serong kanan'
  if (t === 'SHL') return 'Belok tajam kiri'
  if (t === 'SHR') return 'Belok tajam kanan'
  if (t === 'U') return 'Putar balik'
  if (t === 'FL') return 'Ikuti kiri (percabangan)'
  if (t === 'FR') return 'Ikuti kanan (percabangan)'
  if (t === 'KL') return 'Tetap di kiri'
  if (t === 'KR') return 'Tetap di kanan'
  if (t === 'MG') return 'Gabung jalur'
  if (t === 'RPL') return 'Keluar ramp kiri'
  if (t === 'RPR') return 'Keluar ramp kanan'
  if (t === 'RB1' || t === 'RB2' || t === 'RB3' || t === 'RB4') {
    return 'Bundaran, ambil pintu ' + t.slice(2)
  }
  if (t === 'RB') return 'Bundaran'
  if (t === 'A') return 'Tiba'
  if (t === 'D') return 'Berangkat'
  return 'Lurus'
}

function turnArrow(t) {
  if (t === 'L' || t === 'SHL') return '←'
  if (t === 'R' || t === 'SHR') return '→'
  if (t === 'SL' || t === 'FL') return '↖'
  if (t === 'SR' || t === 'FR') return '↗'
  if (t === 'U') return '↩'
  if (t === 'KL') return '⇤'
  if (t === 'KR') return '⇥'
  if (t === 'MG') return '⤴'
  if (t === 'RPL' || t === 'RPR') return '⤴'
  if (t === 'RB1' || t === 'RB2' || t === 'RB3' || t === 'RB4' || t === 'RB') return '⟳'
  if (t === 'A') return '◎'
  if (t === 'D') return '●'
  return '↑'
}

function statusChip(text, tone) {
  let bg = SOFT
  let border = LINE
  let color = FAINT
  if (tone === 'ok') {
    bg = '#ecfdf5'
    border = '#a7f3d0'
    color = '#047857'
  } else if (tone === 'warn') {
    bg = '#fef3c7'
    border = '#fde68a'
    color = '#92400e'
  }
  return View(
    {
      style: {
        padding: '4px 10px',
        borderRadius: '999px',
        backgroundColor: bg,
        border: '1px solid ' + border
      }
    },
    [Text({ style: { fontSize: '12px', fontWeight: '700', color: color } }, text)]
  )
}

function stepRow(s, gap) {
  const left = turnArrow(s.turn) + '  ' + turnLabel(s.turn)
  const right = km(gap)
  const name = (s.name || '').trim()
  return View(
    {
      style: {
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        padding: '8px 10px',
        borderRadius: '10px',
        backgroundColor: SOFT,
        border: '1px solid ' + LINE
      }
    },
    [
      View({ style: { flex: 1, minWidth: 0 } }, [
        Text(
          { style: { fontSize: '13px', fontWeight: '800', color: INK } },
          left
        ),
        name
          ? Text(
              { style: { fontSize: '12px', color: SUB } },
              name.slice(0, 60)
            )
          : null
      ].filter(Boolean)),
      Text(
        { style: { fontSize: '12px', fontWeight: '700', color: SUB, flexShrink: 0 } },
        right
      )
    ]
  )
}

function applyPaste(store, field, val, currentTitle) {
  const p = parsePayload(val)
  if (!p.combined) {
    store.setItem(field, val)
    return
  }
  store.setItem('originText', p.origin)
  store.setItem('destText', p.dest)
  if (p.name) {
    store.setItem(
      'destLabel',
      JSON.stringify({ for: p.dest, name: p.name })
    )
    if (!(currentTitle || '').trim()) store.setItem('titleText', p.name)
  }
}

AppSettingsPage({
  build(props) {
    const store = props.settingsStorage
    const savedTitle = (store.getItem('routeTitle') || '').trim()
    const savedDest = (store.getItem('destQuery') || '').trim()
    const savedOrigin = (store.getItem('originQuery') || '').trim()
    const savedMode = (store.getItem('routeMode') || 'bike') === 'motor' ? 'motor' : 'bike'
    const modeText = (store.getItem('modeText') || savedMode) === 'motor' ? 'motor' : 'bike'

    const hasCoordText = storageHas(store, 'coordText')
    const legacy = parsePayload(hasCoordText ? store.getItem('coordText') || '' : '')

    const destText = storageHas(store, 'destText')
      ? store.getItem('destText') || ''
      : hasCoordText
        ? legacy.dest
        : savedDest
    const originText = storageHas(store, 'originText')
      ? store.getItem('originText') || ''
      : hasCoordText
        ? legacy.origin
        : savedOrigin
    const titleText = storageHas(store, 'titleText')
      ? store.getItem('titleText') || ''
      : savedTitle

    let destLabel = null
    try {
      destLabel = JSON.parse(store.getItem('destLabel') || 'null')
    } catch (e) {
      destLabel = null
    }
    const destName =
      destLabel && destLabel.for === destText.trim() ? destLabel.name || '' : ''

    const dirty =
      originText.trim() !== savedOrigin ||
      destText.trim() !== savedDest ||
      titleText.trim() !== savedTitle

    let preview = null
    try {
      preview = JSON.parse(store.getItem('preview') || 'null')
    } catch (e) {
      preview = null
    }

    let statusText = store.getItem('routeStatus') || ''
    let statusKind = store.getItem('routeStatusKind') || 'idle'
    if (dirty && statusKind !== 'error') {
      statusText = 'Perubahan belum disimpan'
      statusKind = 'warn'
    } else if (!statusText) {
      statusText = savedDest
        ? 'Rute tersimpan. Tekan Perbarui rute untuk memperbarui.'
        : 'Isi tujuan lalu simpan rute.'
      statusKind = savedDest ? 'ok' : 'idle'
    }
    const st = statusTheme(statusKind)
    const busy = statusKind === 'busy'

    const favorites = readFavorites(store)
    const favIsCurrent = favorites.some(
      (f) =>
        f.dest === destText.trim() &&
        (f.origin || '') === originText.trim() &&
        f.mode === modeText
    )

    const destErrorMsg =
      statusKind === 'error' && statusText === 'Tujuan wajib diisi'
        ? 'Tujuan wajib diisi'
        : statusKind === 'error' && statusText === 'Koordinat tidak valid'
          ? 'Koordinat tidak valid'
          : ''

    let destHint = ''
    let destHintStrong = false
    if (destErrorMsg) {
      destHint = destErrorMsg
    } else if (destName) {
      destHint = destName
      destHintStrong = true
    } else if (destText.trim() && parseCoords(destText)) {
      destHint = 'Titik koordinat'
    } else if (destText.trim()) {
      destHint = 'Nama tempat · dicari lewat OpenStreetMap'
    }

    const draftCoord = parseCoords(destText)
    const fallbackUrl = !preview || !preview.url ? coordMapUrl(draftCoord) : ''
    const mapUrl = preview && preview.url ? preview.url : fallbackUrl
    const hasPreview = !!(preview && preview.url)

    let previewTitle = 'Belum ada pratinjau'
    if (titleText.trim()) {
      previewTitle = titleText.trim().slice(0, 72)
    } else if (preview && (preview.title || (preview.dest && preview.dest.name))) {
      previewTitle = (
        preview.title ||
        (preview.dest && preview.dest.name) ||
        savedDest
      ).slice(0, 72)
    } else if (destText.trim()) {
      previewTitle = destText.trim().slice(0, 72)
    }

    const previewChips = []
    if (hasPreview) {
      if (preview.hasRoute) {
        previewChips.push(
          infoChip(km(preview.dist), 'normal')
        )
        const dur = minutes(preview.dur)
        if (dur) previewChips.push(infoChip(dur, 'normal'))
      } else if (isFinite(preview.dist) && preview.dist >= 0) {
        previewChips.push(infoChip('Lurus ' + km(preview.dist), 'normal'))
      }
      previewChips.push(
        infoChip(
          preview.origin ? 'Awal: titik peta' : 'Tanpa titik awal',
          preview.origin ? 'normal' : 'muted'
        )
      )
    }

    const showStraightHint = hasPreview && !preview.hasRoute

    // Daftar belokan untuk observability: rute yang sama persis dikirim ke jam,
    // jadi kasus "bundaran tapi panah lurus" bisa dibuktikan dari datanya.
    const stepCards = []
    if (
      preview &&
      preview.hasRoute &&
      Array.isArray(preview.steps) &&
      preview.steps.length
    ) {
      const raw = preview.steps
      let prevAt = 0
      for (let i = 0; i < raw.length && stepCards.length < 25; i++) {
        const s = raw[i]
        if (!s || s.turn === 'D') {
          prevAt = s && isFinite(s.at) ? s.at : prevAt
          continue
        }
        const at = isFinite(s.at) ? Math.round(s.at) : 0
        stepCards.push(stepRow(s, Math.max(0, at - prevAt)))
        prevAt = at
      }
      if (raw.length > stepCards.length + 1) {
        stepCards.push(
          Text(
            { style: { fontSize: '12px', color: FAINT } },
            '… +' + (raw.length - stepCards.length - 1) + ' belokan lagi'
          )
        )
      }
    }

    let routeChip = { text: 'Belum ada rute', tone: 'muted' }
    if (dirty) {
      routeChip = { text: 'Perlu disimpan', tone: 'warn' }
    } else if (savedDest) {
      routeChip = { text: 'Tersimpan', tone: 'ok' }
    }

    const gDest =
      (dirty
        ? draftCoord
        : preview && preview.dest && isFinite(preview.dest.lat)
          ? preview.dest
          : draftCoord) || null
    const gOrigin =
      (dirty
        ? parseCoords(originText)
        : preview && preview.origin && isFinite(preview.origin.lat)
          ? preview.origin
          : parseCoords(originText)) || null

    let gmapsUrl = 'https://www.google.com/maps'
    if (gDest && gOrigin) {
      gmapsUrl =
        'https://www.google.com/maps/dir/?api=1&origin=' +
        gOrigin.lat + ',' + gOrigin.lon +
        '&destination=' + gDest.lat + ',' + gDest.lon +
        '&travelmode=bicycling'
    } else if (gDest) {
      gmapsUrl =
        'https://www.google.com/maps/search/?api=1&query=' +
        gDest.lat + ',' + gDest.lon
    } else if (destText) {
      gmapsUrl =
        'https://www.google.com/maps/search/?api=1&query=' +
        encodeURIComponent(destText)
    }

    const picker = pickerUrl(originText, destText, titleText, destName, modeText)
    const saveLabel = busy
      ? 'Menyimpan…'
      : dirty || !savedDest
        ? 'Simpan rute'
        : 'Perbarui rute'

    const resetArmedAt = Number(store.getItem('resetArmedAt') || 0)
    const resetArmed =
      resetArmedAt > 0 && Date.now() - resetArmedAt <= 4000
    const resetLabel = resetArmed
      ? 'Ketuk lagi untuk menghapus'
      : 'Kosongkan rute'

    const liveTitle = () =>
      (storageHas(store, 'titleText')
        ? store.getItem('titleText')
        : titleText) || ''

    const clearError = () => {
      if ((store.getItem('routeStatusKind') || 'idle') === 'error') {
        store.setItem('routeStatus', '')
        store.setItem('routeStatusKind', 'idle')
      }
    }

    const save = () => {
      if ((store.getItem('routeStatusKind') || 'idle') === 'busy') return

      const dText = (
        (storageHas(store, 'destText')
          ? store.getItem('destText')
          : destText) || ''
      ).trim()
      const oText = (
        (storageHas(store, 'originText')
          ? store.getItem('originText')
          : originText) || ''
      ).trim()
      const tText = (
        (storageHas(store, 'titleText')
          ? store.getItem('titleText')
          : titleText) || ''
      ).trim()
      const nonce =
        String(Date.now()) + ':' + Math.random().toString(36).slice(2, 7)

      if (!dText) {
        store.setItem('routeStatus', 'Tujuan wajib diisi')
        store.setItem('routeStatusKind', 'error')
        return
      }
      if (looksLikeCoords(dText) && !parseCoords(dText)) {
        store.setItem('routeStatus', 'Koordinat tidak valid')
        store.setItem('routeStatusKind', 'error')
        return
      }

      store.setItem('destText', dText)
      store.setItem('originText', oText)
      store.setItem('titleText', tText)
      store.setItem('routeTitle', tText)
      store.setItem('originQuery', oText)
      store.setItem('destQuery', dText)
      store.setItem('coordText', oText ? oText + ' | ' + dText : dText)
      store.setItem('resetArmedAt', '')
      store.setItem('routeStatus', 'Menyiapkan rute...')
      store.setItem('routeStatusKind', 'busy')
      store.setItem('saveNonce', nonce)
    }

    const clearRoute = () => {
      const now = Date.now()
      const armed = Number(store.getItem('resetArmedAt') || 0)
      if (!armed || now - armed > 4000) {
        store.setItem('resetArmedAt', String(now))
        setTimeout(() => {
          if (Number(store.getItem('resetArmedAt') || 0) === now) {
            store.setItem('resetArmedAt', '')
          }
        }, 4200)
        return
      }

      const nonce =
        String(Date.now()) + ':' + Math.random().toString(36).slice(2, 7)
      store.setItem('destText', '')
      store.setItem('originText', '')
      store.setItem('titleText', '')
      clearStorage(store, 'destLabel')
      store.setItem('resetArmedAt', '')
      store.setItem('routeTitle', '')
      store.setItem('coordText', '')
      store.setItem('originQuery', '')
      store.setItem('destQuery', '')
      store.setItem('routeStatus', 'Rute dikosongkan.')
      store.setItem('routeStatusKind', 'idle')
      store.setItem('saveNonce', nonce)
    }

    return View(
      {
        style: {
          padding: '14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          maxWidth: '520px',
          margin: '0 auto'
        }
      },
      [
        // Banner status
        View(
          {
            style: {
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 12px',
              borderRadius: '12px',
              backgroundColor: st.bg,
              border: '1px solid ' + st.border
            }
          },
          [
            View({
              style: {
                width: '8px',
                height: '8px',
                borderRadius: '4px',
                backgroundColor: st.dot,
                flexShrink: 0
              }
            }),
            Text(
              {
                style: {
                  fontSize: '13px',
                  fontWeight: '700',
                  color: st.color,
                  lineHeight: '17px'
                }
              },
              statusText
            )
          ]
        ),

        // Card Rute
        card([
          sectionLabel('Rute'),

          modeSelector(modeText, (mode) => {
            if (mode === modeText) return
            store.setItem('routeMode', mode)
            store.setItem('modeText', mode)
            store.setItem(
              'routeStatus',
              mode === 'motor' ? 'Mode motor · menyiapkan rute...' : 'Mode sepeda · menyiapkan rute...'
            )
            store.setItem('routeStatusKind', 'busy')
            store.setItem(
              'saveNonce',
              String(Date.now()) + ':' + Math.random().toString(36).slice(2, 7)
            )
          }),

          divider(),
          clearableField({
            leading: View({
              style: {
                width: '14px',
                height: '14px',
                borderRadius: '7px',
                backgroundColor: '#ef4444',
                flexShrink: 0
              }
            }),
            label: 'Tujuan',
            value: destText,
            placeholder: 'Nama tempat atau koordinat',
            maxLength: 500,
            error: !!destErrorMsg,
            hint: destHint,
            hintStrong: destHintStrong,
            onChange: (val) => {
              clearError()
              applyPaste(store, 'destText', val, liveTitle())
            },
            onClear: () => {
              clearError()
              store.setItem('destText', '')
              clearStorage(store, 'destLabel')
            }
          }),

          View(
            { style: { width: '100%' } },
            [
              Link(
                { source: picker },
                View(
                  {
                    style: {
                      width: '100%',
                      height: '48px',
                      borderRadius: '14px',
                      border: '1.5px solid ' + PRIMARY,
                      backgroundColor: CARD,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }
                  },
                  [
                    Text(
                      {
                        style: {
                          fontSize: '14px',
                          fontWeight: '700',
                          color: PRIMARY
                        }
                      },
                      'Pilih di peta'
                    )
                  ]
                )
              )
            ]
          ),

          !destText.trim() && !destErrorMsg
            ? Text(
                { style: { fontSize: '12px', color: FAINT } },
                'Sudah menyalin dari peta? Tempel di kolom Tujuan.'
              )
            : null,

          divider(),

          clearableField({
            label: 'Nama rute (opsional)',
            value: titleText,
            placeholder: 'Contoh: Rumah ke kantor',
            maxLength: 80,
            onChange: (val) => store.setItem('titleText', val),
            onClear: () => store.setItem('titleText', '')
          }),

          divider(),

          clearableField({
            label: 'Titik awal (untuk pratinjau)',
            value: originText,
            placeholder: 'Otomatis',
            maxLength: 500,
            onChange: (val) =>
              applyPaste(store, 'originText', val, liveTitle()),
            onClear: () => store.setItem('originText', '')
          }),

          Text(
            {
              style: {
                fontSize: '12px',
                color: FAINT,
                lineHeight: '17px'
              }
            },
            'Saat berkendara, jam memakai posisi GPS-nya sendiri. Titik ini hanya untuk perkiraan jarak di pratinjau.'
          )
        ].filter(Boolean)),

        // Card Favorit
        card([
          sectionLabel('Favorit (' + favorites.length + '/' + FAV_MAX + ')'),

          View(
            {
              style: {
                width: '100%',
                minHeight: '48px',
                borderRadius: '14px',
                border: '1.5px solid ' + (favIsCurrent || !destText.trim() ? LINE_STRONG : GOLD),
                backgroundColor: favIsCurrent || !destText.trim() ? SOFT : '#fffbeb',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              },
              onClick: () => {
                const d = (store.getItem('destText') || destText || '').trim()
                if (!d) return
                if (readFavorites(store).length >= FAV_MAX) {
                  store.setItem('routeStatus', 'Favorit penuh (' + FAV_MAX + '). Hapus satu dulu.')
                  store.setItem('routeStatusKind', 'warn')
                  return
                }
                const o = (store.getItem('originText') || originText || '').trim()
                const t = (
                  store.getItem('titleText') ||
                  titleText ||
                  d
                ).trim().slice(0, 80) || d.slice(0, 80)
                const m = (store.getItem('modeText') || modeText) === 'motor' ? 'motor' : 'bike'
                const list = readFavorites(store).filter(
                  (f) => !(f.dest === d && (f.origin || '') === o && f.mode === m)
                )
                list.unshift({ title: t, dest: d, origin: o, mode: m })
                writeFavorites(store, list)
                store.setItem('routeStatus', '★ Disimpan ke favorit.')
                store.setItem('routeStatusKind', 'ok')
              }
            },
            [
              Text(
                {
                  style: {
                    fontSize: '14px',
                    fontWeight: '700',
                    color: favIsCurrent || !destText.trim() ? FAINT : INK
                  }
                },
                favIsCurrent ? '★ Sudah di favorit' : '★ Simpan rute ini ke favorit'
              )
            ]
          ),

          favorites.length
            ? View(
                {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                  }
                },
                favorites.map((f, i) => favoriteRow(store, f, i))
              )
            : Text(
                { style: { fontSize: '12px', color: FAINT } },
                'Belum ada favorit. Simpan rute yang sering dipakai supaya sekali ketuk.'
              )
        ].filter(Boolean)),

        // Card Pratinjau
        card([
          View(
            {
              style: {
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px'
              }
            },
            [
              sectionLabel('Pratinjau'),
              statusChip(routeChip.text, routeChip.tone)
            ]
          ),

          mapUrl
            ? Image({
                src: mapUrl,
                width: '100%',
                height: 168,
                alt: 'Pratinjau peta rute',
                style: {
                  display: 'block',
                  width: '100%',
                  height: '168px',
                  objectFit: 'cover',
                  borderRadius: '12px',
                  backgroundColor: '#e5e7eb'
                }
              })
            : View(
                {
                  style: {
                    height: '140px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                    borderRadius: '12px',
                    backgroundColor: '#eef2f7'
                  }
                },
                [
                  Text(
                    {
                      style: {
                        fontSize: '13px',
                        fontWeight: '700',
                        color: '#334155',
                        textAlign: 'center',
                        padding: '0 12px'
                      }
                    },
                    'Pratinjau muncul setelah rute disimpan'
                  )
                ]
              ),

          Text(
            {
              style: {
                fontSize: '17px',
                fontWeight: '800',
                color: INK,
                lineHeight: '22px'
              }
            },
            previewTitle
          ),

          previewChips.length
            ? View(
                {
                  style: {
                    display: 'flex',
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: '8px'
                  }
                },
                previewChips
              )
            : null,

          showStraightHint
            ? Text(
                {
                  style: {
                    fontSize: '12px',
                    color: FAINT,
                    lineHeight: '17px'
                  }
                },
                'Perkiraan jarak muncul jika titik awal terisi (otomatis saat memilih lewat peta).'
              )
            : null,

          stepCards.length
            ? View(
                {
                  style: {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                  }
                },
                [sectionLabel('Belokan'), ...stepCards]
              )
            : null,

          View(
            {
              style: {
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px'
              }
            },
            [
              Text(
                { style: { fontSize: '12px', color: FAINT } },
                hasPreview && preview.updated
                  ? 'Diperbarui ' + hhmm(preview.updated)
                  : ''
              ),
              Link(
                { source: gmapsUrl },
                Text(
                  {
                    style: {
                      fontSize: '13px',
                      fontWeight: '700',
                      color: PRIMARY
                    }
                  },
                  'Buka di Google Maps →'
                )
              )
            ]
          )
        ].filter(Boolean)),

        // Simpan
        Button({
          color: 'primary',
          label: saveLabel,
          style: {
            width: '100%',
            height: '52px',
            borderRadius: '14px',
            fontSize: '16px',
            fontWeight: '800',
            padding: '14px'
          },
          onClick: save
        }),

        // Kosongkan rute
        View(
          {
            style: {
              minHeight: '44px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            },
            onClick: clearRoute
          },
          [
            Text(
              {
                style: {
                  fontSize: '13px',
                  fontWeight: '700',
                  color: DANGER,
                  textAlign: 'center'
                }
              },
              resetLabel
            )
          ]
        ),

        Text(
          {
            style: {
              fontSize: '11px',
              color: '#9ca3af',
              textAlign: 'center'
            }
          },
          '© OpenFreeMap · © OpenMapTiles · Data © OpenStreetMap contributors'
        )
      ].filter(Boolean)
    )
  }
})