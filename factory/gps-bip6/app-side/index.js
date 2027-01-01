import { BaseSideService } from '@zeppos/zml/base-side'

// The part that runs in the Zepp app on the phone. For the map test it fetches one map picture and sends it to the watch, with the time each step took.
const PIC = 'https://raw.githubusercontent.com/fisbal/fisbal.github.io/bip6-builds/ground720.png'

AppSideService(
  BaseSideService({
    onInit() {},
    onRun() {},
    onDestroy() {},
    onRequest(req, res) {
      if (req.method !== 'PICTURE') return res(null, { ok: false })
      const t0 = Date.now(), n = t0 % 100000, raw = `g${n}.png`
      let task
      const fail = (why, e) => res(null, { ok: false, why: why + (e ? ' ' + String(e.message || e).slice(0, 40) : '') })
      try { task = this.download(PIC + '?' + n, { filePath: raw, timeout: 20000 }) } catch (e) { return fail('download', e) }
      task.onFail = (e) => fail('download', e)
      task.onSuccess = async () => {
        const t1 = Date.now(), out = `data://download/w${n}.png`
        try { await this.convert({ filePath: 'data://download/' + raw, targetFilePath: out }) } catch (e) { return fail('convert', e) }
        res(null, { ok: true, got: t1 - t0, made: Date.now() - t1 })
        try { this.sendFile(out, { type: 'map' }) } catch (e) { console.log('send', e) }
      }
    },
  }),
)
