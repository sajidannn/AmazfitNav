const TITLE = 'BikeNav EXT - Rute'
const PICKER_URL = 'https://sajidannn.github.io/AmazfitNav/map-picker/'
const HINT =
  'Tujuan: nama tempat, "lat,lon", atau link Google Maps. Titik awal opsional — dipakai kalau jam belum dapat GPS.'

function km(m) {
  if (m < 0) return '-'
  if (m < 1000) return m + ' m'
  return (m / 1000).toFixed(1) + ' km'
}

AppSettingsPage({
  build(props) {
    const dest = props.settingsStorage.getItem('destQuery') || ''
    const origin = props.settingsStorage.getItem('originQuery') || ''
    const status = props.settingsStorage.getItem('cmdStatus') || 'belum ada'

    const pickerUrl =
      PICKER_URL +
      '?start=' +
      encodeURIComponent(origin) +
      '&dest=' +
      encodeURIComponent(dest)

    const combined = origin && dest ? origin + ' | ' + dest : ''

    let lines = []
    try {
      lines = JSON.parse(props.settingsStorage.getItem('debugLog') || '[]')
    } catch (e) {
      lines = []
    }

    let preview = null
    try {
      preview = JSON.parse(props.settingsStorage.getItem('preview') || 'null')
    } catch (e) {
      preview = null
    }

    let gmapsUrl = 'https://www.google.com/maps'
    if (preview && preview.dest) {
      gmapsUrl =
        'https://www.google.com/maps/search/?api=1&query=' +
        preview.dest.lat +
        ',' +
        preview.dest.lon
    } else if (dest) {
      gmapsUrl = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(dest)
    }

    const previewChildren = []
    if (preview && preview.url) {
      previewChildren.push(
        Image({
          src: preview.url,
          width: 320,
          height: 170,
          alt: 'Peta preview tidak bisa dimuat',
          style: { borderRadius: '8px', marginBottom: '6px' }
        })
      )
      previewChildren.push(
        Text(
          {
            style: {
              fontSize: '11px',
              color: '#444'
            }
          },
          'Tujuan: ' +
            ((preview.dest && preview.dest.name) || '-').slice(0, 80) +
            '\nAwal: ' +
            ((preview.origin && preview.origin.name) || '(GPS jam)').slice(0, 80) +
            '\nJarak lurus: ' +
            km(preview.dist)
        )
      )
    } else {
      previewChildren.push(
        Text(
          {
            style: {
              fontSize: '11px',
              color: '#888'
            }
          },
          'Preview peta muncul setelah tujuan disimpan.'
        )
      )
    }

    previewChildren.push(
      Link(
        { source: gmapsUrl },
        Text(
          {
            style: {
              fontSize: '12px',
              color: '#1f6feb',
              marginTop: '6px'
            }
          },
          'Buka di Google Maps'
        )
      )
    )

    return View(
      {
        style: {
          padding: '16px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px'
        }
      },
      [
        Text(
          {
            style: {
              fontSize: '16px',
              fontWeight: 'bold',
              color: '#222'
            }
          },
          TITLE
        ),
        Text(
          {
            style: {
              fontSize: '12px',
              color: '#666',
              marginBottom: '8px'
            }
          },
          HINT
        ),
        TextInput({
          label: 'Tujuan',
          value: dest,
          maxLength: 300,
          onChange: (val) => {
            props.settingsStorage.setItem('destQuery', val || '')
          }
        }),
        TextInput({
          label: 'Titik awal (opsional)',
          value: origin,
          maxLength: 300,
          onChange: (val) => {
            props.settingsStorage.setItem('originQuery', val || '')
          }
        }),
        Button({
          label: 'Simpan & siapkan rute',
          style: {
            marginTop: '12px',
            background: '#1f6feb',
            color: 'white',
            borderRadius: '8px',
            fontSize: '14px'
          },
          onClick: () => {
            const destText = (props.settingsStorage.getItem('destQuery') || '').trim()
            const originText = (props.settingsStorage.getItem('originQuery') || '').trim()
            props.settingsStorage.setItem('destQuery', destText)
            props.settingsStorage.setItem('originQuery', originText)
            props.settingsStorage.setItem(
              'cmdStatus',
              destText
                ? 'siap: ' + destText + (originText ? ' | awal: ' + originText : '')
                : 'tujuan dikosongkan'
            )
          }
        }),
        View(
          {
            style: {
              marginTop: '14px',
              padding: '10px',
              border: '1px solid #eaeaea',
              borderRadius: '6px',
              backgroundColor: '#f8fafc'
            }
          },
          [
            Text(
              {
                style: {
                  fontSize: '11px',
                  fontWeight: 'bold',
                  color: '#333',
                  marginBottom: '6px'
                }
              },
              'Map Picker'
            ),
            Link(
              { source: pickerUrl },
              Text(
                {
                  style: {
                    fontSize: '12px',
                    color: '#1f6feb',
                    marginBottom: '8px'
                  }
                },
                'Buka Map Picker (pilih titik di peta)'
              )
            ),
            TextInput({
              label: 'Hasil Map Picker (start | dest)',
              value: combined,
              maxLength: 300,
              onChange: (val) => {
                const parts = (val || '').split('|')
                if (parts.length !== 2) return
                const a = parts[0].trim()
                const b = parts[1].trim()
                const re = /^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/
                if (re.test(a) && re.test(b)) {
                  props.settingsStorage.setItem('originQuery', a)
                  props.settingsStorage.setItem('destQuery', b)
                }
              }
            })
          ]
        ),
        Text(
          {
            style: {
              marginTop: '16px',
              fontSize: '12px',
              color: '#333'
            }
          },
          'Status: ' + status
        ),
        Text(
          {
            style: {
              marginTop: '8px',
              fontSize: '11px',
              color: '#888'
            }
          },
          'Tips: pilih titik di Gmaps (long-press), copy koordinat, lalu paste ke kolom di atas.'
        ),
        View(
          {
            style: {
              marginTop: '14px',
              padding: '10px',
              border: '1px solid #eaeaea',
              borderRadius: '6px',
              backgroundColor: '#fafafa'
            }
          },
          [
            Text(
              {
                style: {
                  fontSize: '11px',
                  fontWeight: 'bold',
                  color: '#333',
                  marginBottom: '6px'
                }
              },
              'Preview rute'
            ),
            ...previewChildren
          ]
        ),
        View(
          {
            style: {
              marginTop: '14px',
              padding: '10px',
              border: '1px solid #eaeaea',
              borderRadius: '6px',
              backgroundColor: '#fafafa'
            }
          },
          [
            Text(
              {
                style: {
                  fontSize: '11px',
                  fontWeight: 'bold',
                  color: '#333',
                  marginBottom: '4px'
                }
              },
              'Log side service'
            ),
            Text(
              {
                style: {
                  fontSize: '10px',
                  color: '#555',
                  lineHeight: '15px'
                }
              },
              lines.length ? lines.join('\n') : '(kosong)'
            )
          ]
        ),
        Text(
          {
            style: {
              marginTop: '12px',
              fontSize: '10px',
              color: '#999'
            }
          },
          'Peta jam: © OpenFreeMap · © OpenMapTiles · Data © OpenStreetMap contributors'
        )
      ]
    )
  }
})
