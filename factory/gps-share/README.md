# Shared road speeds (GPS OS): in test, not open

- `gps-os/share.js`: the driver's side. `OPEN` is false, so no choice is shown and nothing is asked or sent, except on a phone chosen for the test (five quick taps on the title "Drive report" in the settings).
- `gps-os/privacy.html`: what drivers are told, in English and French.
- `worker.mjs`, `wrangler.toml`: the server (Cloudflare Workers, free plan), online since 2026-12-30 at https://gps-os-roads.gpsos-app.workers.dev

## Before it opens
1. The owner has read `privacy.html` and says yes.
2. The title and contact of the person in charge are in `privacy.html` (done). The "not open" texts are taken out on the day it opens.
3. The study below is reread and signed by that person, because notes may be handled outside Québec.
4. The owner makes a free Cloudflare account (done). The workflow `gps-share-server.yml`, started by hand, puts the server online with request logs off.
5. A test between two or three known phones, whose drivers know it.
6. Cloudflare's data agreement (version 6.4, https://www.cloudflare.com/cloudflare-customer-dpa/) is part of the free terms, but section 6.1 of those terms names European, British and Californian data only. Ask Cloudflare in writing that it covers people in Québec.
7. The owner says yes: `OPEN` becomes true.

## The account (only the owner can do this)
1. Make a free account at https://dash.cloudflare.com/sign-up
2. Open https://dash.cloudflare.com/?to=/:account/api-tokens, press Create Token, choose the template "Edit Cloudflare Workers", limit it to this one account, create it and copy it once.
3. Save it on GitHub (repository, Settings, Secrets and variables, Actions) as `CLOUDFLARE_API_TOKEN`.
4. Copy the Account ID from the Cloudflare dashboard and save it the same way as `CLOUDFLARE_ACCOUNT_ID`.

Never put either one in a chat or a file.

Free plan limits (Cloudflare docs, read 2026-12-30): 100,000 requests a day, 13,000 GB-s of object time a day, about 28 hours of one object. That is why one object holds all squares.

## Privacy study, first version
| Risk | What is done | What is left |
| --- | --- | --- |
| Finding where someone lives or works | First and last 800 to 1,400 m never sent; nothing within 600 m of the start, the car or a saved place | A place not saved, passed without stopping, can be in a note |
| Following one car | No id, each note alone, random wait, 5-minute time | On an empty road at night, neighbouring notes can be guessed to be one car. The server sees each note, other drivers only see roads with 3 notes |
| Internet address | Not read, not kept, logs off | The server's company sees it while the note travels |
| Data outside Québec | Only road notes, 30 minutes, memory only | Cloudflare is American |
| False notes | Exact shape checked, middle value of 3 or more | Many false notes from one place could still paint a false jam. A limit per address would need the server to read the address: change `privacy.html` first |

Location is hard to make anonymous. Treat the notes as personal information until the person in charge decides otherwise.

# Car phone (gps-os/carphone.js): hidden test
A phone left in the car tells its owner's phone where the car is. The same server passes the letters: `POST /car/<id>` with `{"w":"car"|"own","b":"<locked text>"}` answers with the other side's last letter; `GET /car/<id>` is the owner looking.
- The code (12 signs, 60 bits) is made on the phone in the car and typed on the other phone. PBKDF2 (300,000 rounds) makes the id and the key from it; AES-GCM locks each letter. The code and the key never reach the server.
- Memory only, last letter of each side, 24 hours, at most 500 pairs. If the server forgets, the next letter (one minute) puts it back.
- Free plan: about 1,440 requests a day for a parked car, plus about 4 to 6 a minute while the owner looks. Count this again before it opens to everyone.
- Before it opens: the owner's yes, rules against following people without their knowledge (for example a spoken word when the car starts), and the Cloudflare question above.
- Test: two simulated phones with this server's real code (`two.cjs`).
