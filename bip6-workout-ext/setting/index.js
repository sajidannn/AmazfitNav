const APP_TITLE = 'BikeNav EXT'
const APP_SUB = 'Rencanakan rute sepeda untuk jam.'
const PICKER_BASE = 'https://sajidannn.github.io/AmazfitNav/map-picker/'

const COLOR = {
  text: '#111827',
  sub: '#6b7280',
  faint: '#94a3b8',
  line: '#e5e7eb',
  card: '#ffffff',
  soft: '#f8fafc',
  primary: '#1f6feb',
  primaryText: '#ffffff',
  ok: '#047857',
  warn: '#b45309',
  error: '#b91c1c',
  busy: '#1d4ed8',
  idle: '#475569'
}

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
  return {
    lat,
    lon,
    text: lat.toFixed(6) + ',' + lon.toFixed(6)
  }
}

function parseInput(text) {
  const raw = (text || '').trim()
  if (!raw) return { origin: '', dest: '', ok: false, combined: false }

  const parts = raw.split('|')
  if (parts.length === 2) {
    const origin = parts[0].trim()
    const dest = parts[1].trim()
    return {
      origin,
      dest,
      ok: !!dest,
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
  const params = ['v=3']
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

  if (p.origin) {
    bits.push(p.originSource === 'watch' ? 'awal jam terakhir' : 'awal dari peta')
  } else {
    bits.push('awal GPS jam')
  }

  if (p.updated) bits.push('diperbarui ' + hhmm(p.updated))
  return bits.join(' · ')
}

function statusTheme(kind) {
  if (kind === 'ok') {
    return { bg: '#ecfdf5', border: '#a7f3d0', color: COLOR.ok }
  }
  if (kind === 'warn') {
    return { bg: '#fffbeb', border: '#fde68a', color: COLOR.warn }
  }
  if (kind === 'error') {
    return { bg: '#fef2f2', border: '#fecaca', color: COLOR.error }
  }
  if (kind === 'busy') {
    return { bg: '#eff6ff', border: '#bfdbfe', color: COLOR.busy }
  }
  return { bg: COLOR.soft, border: COLOR.line, color: COLOR.idle }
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
        gOrigin.lat +
        ',' +
        gOrigin.lon +
        '&destination=' +
        gDest.lat +
        ',' +
        gDest.lon +
        '&travelmode=bicycling'
    } else if (gDest) {
      gmapsUrl =
        'https://www.google.com/maps/search/?api=1&query=' +
        gDest.lat +
        ',' +
        gDest.lon
    } else if (draft.dest) {
      gmapsUrl =
        'https://www.google.com/maps/search/?api=1&query=' +
        encodeURIComponent(draft.dest)
    }

    const picker = pickerUrl(draft.origin, draft.dest, titleText)

    return View(
      {
        style: {
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          maxWidth: '520px',
          margin: '0 auto'
        }
      },
      [
        Text(
          {
            style: {
              fontSize: '20px',
              fontWeight: '700',
              color: COLOR.text
            }
          },
          APP_TITLE
        ),
        Text(
          {
            style: {
              fontSize: '12px',
              color: COLOR.sub,
              marginTop: '-6px'
            }
          },
          APP_SUB
        ),

        TextInput({
          label: 'Judul rute (opsional)',
          value: titleText,
          placeholder: 'Contoh: Rumah ke kantor',
          maxLength: 80,
          onChange: (val) => {
            store.setItem('titleText', val || '')
          }
        }),
        Text(
          {
            style: {
              fontSize: '10px',
              color: COLOR.faint,
              marginTop: '-6px'
            }
          },
          'Dipakai sebagai nama rute saat rute disiapkan di jam.'
        ),

        Text(
          {
            style: {
              fontSize: '12px',
              fontWeight: '700',
              color: '#374151'
            }
          },
          'Pratinjau rute'
        ),
        View(
          {
            style: {
              border: '1px solid ' + COLOR.line,
              borderRadius: '12px',
              overflow: 'hidden',
              backgroundColor: COLOR.card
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
                      backgroundColor: '#f1f5f9'
                    }
                  },
                  [
                    Text(
                      {
                        style: {
                          fontSize: '14px',
                          fontWeight: '600',
                          color: '#475569'
                        }
                      },
                      'Peta pratinjau'
                    ),
                    Text(
                      {
                        style: {
                          fontSize: '11px',
                          color: '#64748b',
                          textAlign: 'center'
                        }
                      },
                      'Pilih titik tujuan lalu simpan rute.'
                    )
                  ]
                ),
            View(
              {
                style: {
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px'
                }
              },
              [
                Text(
                  {
                    style: {
                      fontSize: '13px',
                      fontWeight: '600',
                      color: COLOR.text
                    }
                  },
                  previewTitle
                ),
                Text(
                  {
                    style: {
                      fontSize: '11px',
                      color: COLOR.sub,
                      lineHeight: '16px'
                    }
                  },
                  previewSub
                ),
                Link(
                  { source: gmapsUrl },
                  Text(
                    {
                      style: {
                        fontSize: '11px',
                        color: COLOR.primary,
                        marginTop: '3px'
                      }
                    },
                    'Buka di Google Maps'
                  )
                )
              ]
            )
          ]
        ),

        Text(
          {
            style: {
              fontSize: '12px',
              fontWeight: '700',
              color: '#374151'
            }
          },
          'Tujuan'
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
              {
                style: {
                  width: '124px',
                  flexShrink: 0
                }
              },
              [
                Link(
                  { source: picker },
                  View(
                    {
                      style: {
                        width: '100%',
                        backgroundColor: COLOR.primary,
                        borderRadius: '8px',
                        padding: '11px 8px',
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
                            fontWeight: '600',
                            color: COLOR.primaryText,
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
              {
                style: {
                  flex: '1'
                }
              },
              [
                TextInput({
                  value: coordText,
                  placeholder: 'Tempel hasil peta / nama tempat',
                  maxLength: 500,
                  onChange: (val) => {
                    store.setItem('coordText', val || '')
                  }
                })
              ]
            )
          ]
        ),
        Text(
          {
            style: {
              fontSize: '10px',
              color: COLOR.faint,
              lineHeight: '15px'
            }
          },
          'Di peta: geser pin ke tujuan lalu Salin. Bisa juga ketik nama tempat. Format titik awal + tujuan: "awal | tujuan".'
        ),

        Button({
          color: 'primary',
          label: 'Simpan rute',
          style: {
            width: '100%',
            borderRadius: '10px',
            fontSize: '15px',
            padding: '12px',
            marginTop: '2px'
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
            const nonce =
              String(Date.now()) + ':' + Math.random().toString(36).slice(2, 7)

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
        Text(
          {
            style: {
              fontSize: '10px',
              color: COLOR.faint,
              marginTop: '-4px'
            }
          },
          'Rute dipakai jam saat aplikasi BikeNav dibuka.'
        ),

        View(
          {
            style: {
              padding: '9px 10px',
              borderRadius: '8px',
              backgroundColor: st.bg,
              border: '1px solid ' + st.border
            }
          },
          [
            Text(
              {
                style: {
                  fontSize: '11px',
                  fontWeight: '600',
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
              marginTop: '2px'
            }
          },
          'Peta jam: © OpenFreeMap · © OpenMapTiles · Data © OpenStreetMap contributors'
        )
      ]
    )
  }
})
