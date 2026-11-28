const APP_TITLE = 'BikeNav EXT'
const APP_SUB = 'Rencanakan rute sepeda, lalu navigasi langsung di jam.'
const PICKER_BASE = 'https://sajidannn.github.io/AmazfitNav/map-picker/'

const NAVY = '#0f172a'
const GOLD = '#f5b942'
const GOLD_INK = '#1a1206'
const BLUE = '#1f6feb'
const INK = '#0f172a'
const SUB = '#64748b'
const FAINT = '#94a3b8'
const LINE = '#e2e8f0'
const CARD = '#ffffff'
const SOFT = '#f8fafc'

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

function parseInput(text) {
  const raw = (text || '').trim()
  if (!raw) return { origin: '', dest: '', ok: false, combined: false }
  const parts = raw.split('|')
  if (parts.length === 2) {
    return {
      origin: parts[0].trim(),
      dest: parts[1].trim(),
      ok: !!parts[1].trim(),
      combined: true
    }
  }
  return { origin: '', dest: raw, ok: true, combined: false }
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

function pickerUrl(originText, destText, title) {
  const params = ['v=4']
  const origin = parseCoords(originText)
  const dest = parseCoords(destText)
  if (origin) params.push('start=' + encodeURIComponent(origin.text))
  if (dest) {
    params.push('dest=' + encodeURIComponent(dest.text))
  } else if (destText && !/^https?:/i.test(destText)) {
    params.push('q=' + encodeURIComponent(destText.slice(0, 120)))
  }
  if (title) params.push('title=' + encodeURIComponent(title.slice(0, 80)))
  return PICKER_BASE + '?' + params.join('&')
}

function previewMeta(p) {
  if (!p) return ''
  const bits = []
  if (p.hasRoute) {
    bits.push('Rute sepeda ' + km(p.dist))
    const dur = minutes(p.dur)
    if (dur) bits.push(dur)
  } else if (isFinite(p.dist) && p.dist >= 0) {
    bits.push('Jarak lurus ' + km(p.dist))
  } else {
    bits.push('Titik tujuan')
  }
  bits.push(p.origin ? (p.originSource === 'watch' ? 'awal jam terakhir' : 'awal dari peta') : 'awal GPS jam')
  if (p.updated) bits.push('diperbarui ' + hhmm(p.updated))
  return bits.join(' · ')
}

function statusTheme(kind) {
  if (kind === 'ok') return { bg: '#ecfdf5', border: '#a7f3d0', color: '#047857', dot: '#22c55e' }
  if (kind === 'warn') return { bg: '#fffbeb', border: '#fde68a', color: '#b45309', dot: '#f5b942' }
  if (kind === 'error') return { bg: '#fef2f2', border: '#fecaca', color: '#b91c1c', dot: '#ef4444' }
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

function clearButton(onClick) {
  return View(
    {
      style: {
        padding: '5px 10px',
        borderRadius: '999px',
        backgroundColor: '#fef2f2',
        border: '1px solid #fecaca'
      },
      onClick: onClick
    },
    [
      Text(
        { style: { fontSize: '10px', fontWeight: '800', color: '#b91c1c' } },
        'Hapus'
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

function card(children) {
  return View(
    {
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        padding: '12px',
        borderRadius: '14px',
        border: '1px solid ' + LINE,
        backgroundColor: CARD
      }
    },
    children
  )
}

AppSettingsPage({
  build(props) {
    const store = props.settingsStorage
    const savedTitle = (store.getItem('routeTitle') || '').trim()
    const savedDest = (store.getItem('destQuery') || '').trim()
    const savedOrigin = (store.getItem('originQuery') || '').trim()

    const coordText = storageHas(store, 'coordText')
      ? store.getItem('coordText') || ''
      : savedDest
        ? savedOrigin
          ? savedOrigin + ' | ' + savedDest
          : savedDest
        : ''

    const titleText = storageHas(store, 'titleText')
      ? store.getItem('titleText') || ''
      : savedTitle

    const draft = parseInput(coordText)
    const dirty =
      (draft.origin || '') !== savedOrigin ||
      (draft.dest || '') !== savedDest ||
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
      statusText = 'Ada perubahan belum disimpan. Tekan Simpan rute.'
      statusKind = 'warn'
    } else if (!statusText) {
      statusText = savedDest
        ? 'Rute tersimpan. Tekan Simpan untuk memperbarui.'
        : 'Isi tujuan lalu simpan rute.'
      statusKind = savedDest ? 'ok' : 'idle'
    }
    const st = statusTheme(statusKind)

    const draftCoord = parseCoords(draft.dest)
    const fallbackUrl = !preview || !preview.url ? coordMapUrl(draftCoord) : ''
    const mapUrl = preview && preview.url ? preview.url : fallbackUrl

    let previewTitle = 'Belum ada pratinjau'
    if (preview && (preview.title || (preview.dest && preview.dest.name))) {
      previewTitle = (
        titleText ||
        preview.title ||
        (preview.dest && preview.dest.name) ||
        savedDest
      ).slice(0, 72)
    } else if (draft.dest) {
      previewTitle = (titleText || draft.dest).slice(0, 72)
    }

    let previewSub = ''
    if (preview && preview.url) {
      previewSub = previewMeta(preview)
      if (!preview.hasRoute && !preview.origin) previewSub += ' · tambah awal untuk rute'
      if (dirty) previewSub += ' · perlu simpan ulang'
    } else if (fallbackUrl) {
      previewSub = 'Pratinjau lokasi tujuan · simpan untuk melihat rute sepeda.'
    } else {
      previewSub = 'Pilih titik tujuan lalu simpan untuk melihat peta rute.'
    }

    const gDest =
      (dirty
        ? draftCoord
        : (preview && preview.dest && isFinite(preview.dest.lat)
            ? preview.dest
            : draftCoord)) || null
    const gOrigin =
      (dirty
        ? parseCoords(draft.origin)
        : (preview && preview.origin && isFinite(preview.origin.lat)
            ? preview.origin
            : parseCoords(draft.origin))) || null

    let gmapsUrl = 'https://www.google.com/maps'
    if (gDest && gOrigin) {
      gmapsUrl =
        'https://www.google.com/maps/dir/?api=1&origin=' +
        gOrigin.lat + ',' + gOrigin.lon +
        '&destination=' + gDest.lat + ',' + gDest.lon +
        '&travelmode=bicycling'
    } else if (gDest) {
      gmapsUrl = 'https://www.google.com/maps/search/?api=1&query=' + gDest.lat + ',' + gDest.lon
    } else if (draft.dest) {
      gmapsUrl = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(draft.dest)
    }

    const picker = pickerUrl(draft.origin, draft.dest, titleText)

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
        // Header berwarna
        View(
          {
            style: {
              display: 'flex',
              flexDirection: 'column',
              gap: '5px',
              padding: '14px',
              borderRadius: '16px',
              backgroundColor: NAVY
            }
          },
          [
            View(
              {
                style: {
                  display: 'flex',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between'
                }
              },
              [
                Text(
                  { style: { fontSize: '22px', fontWeight: '800', color: '#ffffff' } },
                  APP_TITLE
                ),
                View(
                  {
                    style: {
                      padding: '3px 8px',
                      borderRadius: '6px',
                      backgroundColor: GOLD
                    }
                  },
                  [
                    Text(
                      { style: { fontSize: '9px', fontWeight: '800', color: GOLD_INK } },
                      'RUTE SEPEDA'
                    )
                  ]
                )
              ]
            ),
            Text({ style: { fontSize: '12px', color: '#94a3b8' } }, APP_SUB)
          ]
        ),

        // Judul rute
        card([
          View(
            {
              style: {
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between'
              }
            },
            [
              sectionLabel('Judul rute'),
              clearButton(() => store.setItem('titleText', ''))
            ]
          ),
          TextInput({
            value: titleText,
            placeholder: 'Contoh: Rumah ke kantor',
            maxLength: 80,
            onChange: (val) => store.setItem('titleText', val || '')
          }),
          Text(
            { style: { fontSize: '10px', color: FAINT } },
            'Opsional · dipakai sebagai nama rute saat disiapkan di jam.'
          )
        ]),

        // Pratinjau
        sectionLabel('Pratinjau rute'),
        View(
          {
            style: {
              border: '1px solid ' + LINE,
              borderRadius: '14px',
              overflow: 'hidden',
              backgroundColor: CARD
            }
          },
          [
            mapUrl
              ? Image({
                  src: mapUrl,
                  width: '100%',
                  height: 180,
                  alt: 'Pratinjau peta rute',
                  style: {
                    display: 'block',
                    width: '100%',
                    height: '180px',
                    objectFit: 'cover',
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
                      backgroundColor: '#eef2f7'
                    }
                  },
                  [
                    Text(
                      { style: { fontSize: '14px', fontWeight: '700', color: '#334155' } },
                      'Peta pratinjau'
                    ),
                    Text(
                      { style: { fontSize: '11px', color: SUB, textAlign: 'center' } },
                      'Pilih titik tujuan lalu simpan rute.'
                    )
                  ]
                ),
            View(
              {
                style: {
                  padding: '11px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                  borderTop: '1px solid ' + LINE
                }
              },
              [
                View(
                  {
                    style: {
                      padding: '2px 7px',
                      borderRadius: '5px',
                      backgroundColor: '#fef3c7',
                      alignSelf: 'flex-start'
                    }
                  },
                  [
                    Text(
                      { style: { fontSize: '9px', fontWeight: '800', color: '#92400e' } },
                      'PETA RUTE'
                    )
                  ]
                ),
                Text(
                  { style: { fontSize: '16px', fontWeight: '800', color: INK } },
                  previewTitle
                ),
                Text(
                  { style: { fontSize: '11px', color: SUB, lineHeight: '16px' } },
                  previewSub
                ),
                Link(
                  { source: gmapsUrl },
                  Text(
                    { style: { fontSize: '12px', fontWeight: '700', color: BLUE, marginTop: '2px' } },
                    'Buka di Google Maps →'
                  )
                )
              ]
            )
          ]
        ),

        // Tujuan
        card([
          View(
            {
              style: {
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between'
              }
            },
            [
              sectionLabel('Tujuan'),
              clearButton(() => store.setItem('coordText', ''))
            ]
          ),
          View(
            {
              style: {
                display: 'flex',
                flexDirection: 'row',
                gap: '8px',
                alignItems: 'center'
              }
            },
            [
              View(
                { style: { width: '112px', flexShrink: 0 } },
                [
                  Link(
                    { source: picker },
                    View(
                      {
                        style: {
                          width: '100%',
                          backgroundColor: BLUE,
                          borderRadius: '10px',
                          padding: '11px 6px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center'
                        }
                      },
                      [
                        Text(
                          {
                            style: {
                              fontSize: '13px',
                              fontWeight: '700',
                              color: '#ffffff',
                              textAlign: 'center'
                            }
                          },
                          'Pilih di peta'
                        )
                      ]
                    )
                  )
                ]
              ),
              View(
                { style: { flex: '1' } },
                [
                  TextInput({
                    value: coordText,
                    placeholder: 'Tempel hasil peta / nama tempat',
                    maxLength: 500,
                    onChange: (val) => store.setItem('coordText', val || '')
                  })
                ]
              )
            ]
          ),
          Text(
            { style: { fontSize: '10px', color: FAINT, lineHeight: '15px' } },
            'Geser pin di peta lalu Salin. Bisa ketik nama tempat, atau "awal | tujuan".'
          )
        ]),

        // Simpan
        Button({
          color: 'primary',
          label: 'Simpan rute',
          style: {
            width: '100%',
            borderRadius: '12px',
            fontSize: '16px',
            fontWeight: '700',
            padding: '13px'
          },
          onClick: () => {
            const raw = (
              (storageHas(store, 'coordText')
                ? store.getItem('coordText')
                : coordText) || ''
            ).trim()
            const title = (
              (storageHas(store, 'titleText')
                ? store.getItem('titleText')
                : titleText) || ''
            ).trim()
            const nonce = String(Date.now()) + ':' + Math.random().toString(36).slice(2, 7)

            if (!raw) {
              store.setItem('titleText', title)
              store.setItem('routeTitle', title)
              store.setItem('coordText', '')
              store.setItem('originQuery', '')
              store.setItem('destQuery', '')
              store.setItem('routeStatus', 'Rute dikosongkan.')
              store.setItem('routeStatusKind', 'idle')
              store.setItem('saveNonce', nonce)
              return
            }

            const parsed = parseInput(raw)
            if (!parsed.ok || !parsed.dest) {
              store.setItem('routeStatus', 'Tujuan belum diisi dengan benar.')
              store.setItem('routeStatusKind', 'error')
              return
            }

            store.setItem('titleText', title)
            store.setItem('routeTitle', title)
            store.setItem('coordText', raw)
            store.setItem('originQuery', parsed.origin || '')
            store.setItem('destQuery', parsed.dest || '')
            store.setItem('routeStatus', 'Menyiapkan rute...')
            store.setItem('routeStatusKind', 'busy')
            store.setItem('saveNonce', nonce)
          }
        }),

        // Status
        View(
          {
            style: {
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 12px',
              borderRadius: '10px',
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
                  fontSize: '12px',
                  fontWeight: '700',
                  color: st.color,
                  lineHeight: '16px'
                }
              },
              statusText
            )
          ]
        ),

        Text(
          {
            style: {
              fontSize: '9px',
              color: '#9ca3af',
              textAlign: 'center'
            }
          },
          '© OpenFreeMap · © OpenMapTiles · Data © OpenStreetMap contributors'
        )
      ]
    )
  }
})
