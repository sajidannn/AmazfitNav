import './shared/device-polyfill'

App({
  onCreate(options) {
    console.log('bikenav-ext', 'app onCreate')
  },

  onDestroy(options) {
    console.log('bikenav-ext', 'app onDestroy')
  }
})
