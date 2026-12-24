# Studio Manager Producer OS

Write a song, play it with a full band, record a voice, master it, make the video and pack the release.
Static page, no build step: open `index.html` from a web server. Rooms: Lyrics, SUNMusic, Studio, Master, Musiker, DiskFix.

Songs and recordings stay in the browser. In the Windows app Claude can write lyrics with your own API key; in the web and Android versions lyrics go through claude.ai by copy and paste. The AI singer (ACE-Step 1.5, MIT) runs in the Windows app, as a free download started from SUNMusic.

## Credits

- Piano: Salamander Grand Piano V3 by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), trimmed and re-encoded.
- Other instruments: rendered from GeneralUser GS 1.471 by S. Christian Collins, licence v2.0.
- MP3 writing: lamejs, a JavaScript port of [LAME](https://lame.sourceforge.net), LGPL, unmodified and in its own file (`vendor/lame.js`, `vendor/lame-LICENSE.txt`).
- Word lists: [wordfreq](https://github.com/rspeer/wordfreq) by Robyn Speer, with data from Google Books Ngrams, OpenSubtitles.org, SUBTLEX and others, and the CMU Pronouncing Dictionary. `words/en.txt` and `words/fr.txt` are shared under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/); full notice in `words/CREDITS.txt`.
- MP4 writing: mp4-muxer by Vanilagy, MIT (`vendor/mp4-muxer-LICENSE.txt`).
