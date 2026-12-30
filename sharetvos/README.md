# ShareTVOS

Up to 10 people, in any country, watch the same video at the same second. **https://fisbal.github.io/sharetvos/**

- Create a room, send its **6-character code** (or the invitation link), paste a YouTube link. French and English.
- Leave, reload, change app, lose the network: you come back at the room's present second, with picture and sound. The room goes on when the person who created it leaves.
- Videos and photos from your own phone or computer: they go straight from device to device, and everybody who has a piece passes it on.
- Microphone and camera for each person, 10 and 30 second jumps, full screen (also upright on a phone, turned on its side).
- One remote for the room (give it, ask for it, or let everybody use it), playlist, chat, private messages.

## How it works
Same system as Table Games OS: static files on GitHub Pages, browsers linked directly (WebRTC, PeerJS), no server of ours. No build step.

| File | What |
|---|---|
| `js/room.js` | The room and its rules. It keeps one line, "at room time T the video was at P and playing"; everybody computes the present second from it. |
| `js/sync.js` | `Clock`: one time for everybody (Cristian's algorithm, best of 20 answers). `Follower`: under 1.4 s apart the speed changes a little, beyond it jumps, and learns how long a jump takes on this device. |
| `js/net.js` | One device keeps the room, all hold a copy. When the keeper goes, the next in line takes over; two keepers find each other and the one with more people stays. |
| `js/files.js`, `sw.js` | Films and photos from a device: 256 KB pieces, exchanged between everybody (as BitTorrent does), never through the relay. The service worker lets a film play while it arrives. |
| `js/call.js` | Microphones and cameras: a direct link between every two people, never through the relay. |
| `js/players.js`, `js/screen.js` | YouTube, video files, photos; sound after a reload; weak connections. |

## Rules to keep
- **The room never stops for one person** (Martin, 2026-12-27). A weak line gets a lighter picture and catches up alone. Only the start of a film from a device waits, until everybody has enough of it.
- YouTube, Netflix etc. cannot be passed from person to person: each device gets them from the service. YouTube does not let a page choose the quality; it follows the line and the size of the player, so a weak line gets a small player shown enlarged.
- Nothing may cover YouTube's player (its terms), and adverts must stay clickable. Adverts differ per person; afterwards the follower brings everybody back together.
- Browsers refuse sound before the first touch of a page: after a reload the picture may come first, with a "Tap for sound" button.
- A message through PeerJS must stay under 16 KB (`fit` in `room.js`).

- The Android app's shell refuses the microphone and camera to apps that open a website (`onPermissionRequest` in `factory/android`), and has no page full screen: the page fills its own window there.

## Tests
`npm test` (rules, clock, follower), `npm run live` (real browsers: leaving, reloading, crashing, ten people, films from a device; needs ffmpeg). Both run in `.github/workflows/sharetvos-test.yml`.
