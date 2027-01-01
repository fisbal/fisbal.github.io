import { BasePage } from '@zeppos/zml/base-page'
import { Time } from '@zos/sensor'
import { set } from '@zos/alarm'
import { notify } from '@zos/notification'
import { getLanguage } from '@zos/settings'
import { localStorage } from '@zos/storage'

// The small part that stays awake after Kelali OS is closed on the watch. Once a minute it asks the phone "has a trip begun?";
// the part in the Zepp app waits with its answer (app-side/index.js, peek), so a trip that begins is known a few seconds later.
// No app may come to the front of a Bip 6 by itself: an alarm clock of the app, one second ahead, may open its page.
AppService(
  BasePage({
    onInit() {
      this.trip = ''
      this.tries = 0
      try { this.clock = new Time(); this.clock.onPerMinute(() => this.look()) } catch (e) {}
      this.look()
    },

    look() {
      let up = 0
      try { up = +localStorage.getItem('up') || 0 } catch (e) {}
      if (Date.now() - up < 90000) return // the app is open: it talks to the phone itself
      try { this.request({ method: 'peek', params: {} }).then((r) => this.begun((r && r.trip) || '')).catch(() => {}) } catch (e) {}
    },

    begun(trip) {
      if (!trip) return
      if (trip !== this.trip) { this.trip = trip; this.tries = 0 }
      this.tries++
      if (this.tries === 1) { let id = 0; try { id = set({ url: 'page/index', delay: 1, param: 'trip' }) } catch (e) {} if (id) return; this.tries = 2 }
      if (this.tries > 2) return
      // the alarm did not open the app: a buzz with a button that does
      const fr = (() => { try { return getLanguage() === 6 } catch (e) { return false } })()
      try { notify({ title: 'Kelali OS', content: fr ? 'Votre trajet commence' : 'Your trip has started', vibrate: 5, actions: [{ text: fr ? 'Ouvrir' : 'Open', file: 'page/index', param: 'trip' }] }) } catch (e) {}
    },
  }),
)
