import { BasePage } from '@zeppos/zml/base-page'
import { Time } from '@zos/sensor'
import { set } from '@zos/alarm'
import { notify } from '@zos/notification'
import { getLanguage } from '@zos/settings'
import { LocalStorage } from '@zos/storage'

// The small part that stays awake after Kelali OS is closed on the watch. It asks the phone "has a trip begun?";
// the part in the Zepp app waits with its answer (app-side/index.js, peek), so a trip that begins is known a few seconds later; after an empty answer it asks again at once. The clock's minute starts it again if the phone was away.
// No app may come to the front of a Bip 6 by itself: an alarm clock of the app, two seconds ahead, may open its page.
AppService(
  BasePage({
    onInit() {
      this.trip = ''
      this.tries = 0
      try { this.clock = new Time(); this.clock.onPerMinute(() => this.look()) } catch (e) {}
      this.look()
    },

    look() {
      if (Date.now() - (this.asked || 0) < 58000) return // the phone still holds a question
      let up = 0
      try { up = +new LocalStorage('up.json').getItem('up') || 0 } catch (e) {} // opened again each time: the page writes it, and a kept copy would be old
      if (Date.now() - up < 45000) return // the app is open: it talks to the phone itself
      const t = (this.asked = Date.now())
      const over = (trip) => {
        if (t !== this.asked) return
        this.asked = 0
        this.begun(trip)
        if (!trip && Date.now() - t > 20000) this.look() // not after a quick answer: that would never stop
      }
      try { this.request({ method: 'peek', params: {} }).then((r) => over((r && r.trip) || '')).catch(() => over('')) } catch (e) { this.asked = 0 }
    },

    /** Kept by the phone half, for the link screen: what was done about the last trip. */
    did(what) { try { this.request({ method: 'did', params: { what } }).catch(() => {}) } catch (e) {} },

    begun(trip) {
      if (!trip) return
      if (trip !== this.trip) { this.trip = trip; this.tries = 0 }
      this.tries++
      if (this.tries === 1) { let id = 0; try { id = set({ url: 'page/index', delay: 2, param: 'trip' }) } catch (e) { id = -1 } this.did(id > 0 ? 'alarm ' + id : 'no alarm ' + id); if (id > 0) return; this.tries = 2 }
      if (this.tries > 2) return
      // the alarm did not open the app: a buzz with a button that does
      const fr = (() => { try { return getLanguage() === 6 } catch (e) { return false } })()
      this.did('card')
      try { notify({ title: 'Kelali OS', content: fr ? 'Votre trajet commence' : 'Your trip has started', vibrate: 5, actions: [{ text: fr ? 'Ouvrir' : 'Open', file: 'page/index', param: 'trip' }] }) } catch (e) {}
    },
  }),
)
