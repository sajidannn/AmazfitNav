const TITLE = 'BikeNav EXT - Rute'
const HINT =
  'Tujuan: nama tempat, "lat,lon", atau link Google Maps. Titik awal opsional — dipakai kalau jam belum dapat GPS.'

AppSettingsPage({
  build(props) {
    const dest = props.settingsStorage.getItem('destQuery') || ''
    const origin = props.settingsStorage.getItem('originQuery') || ''
    const status = props.settingsStorage.getItem('cmdStatus') || 'belum ada'

    let lines = []
    try {
      lines = JSON.parse(props.settingsStorage.getItem('debugLog') || '[]')
    } catch (e) {
      lines = []
    }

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
          'Tips: isi titik awal kalau mau tes rute di dalam ruangan. Tanpa titik awal, rute menunggu GPS jam.'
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
        )
      ]
    )
  }
})
