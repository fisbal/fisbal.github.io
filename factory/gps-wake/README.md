# The word "Kelali"

`gps-os/wake/kelali.bin` (0.5 MB) is a small network of our own that hears one word. `WakeNet.java` (gps-os/android) runs it in plain Java on the phone: no library, no internet, about 1% of one processor core on a computer. Not measured on a real phone yet.

**How it hears.** 40 sound bands every 10 ms, 8 light layers, one score every 20 ms.
- A voice it does not know: the word counts when the score is over 4.5.
- After "Teach it my voice": it keeps 4 patterns of the owner's word (the network's inner values, not sound; `noBackupFilesDir/kelali-mine.bin`) and compares every top in the score with them: score - 20 x distance > -2. The patterns belong to this very network: a new `kelali.bin` asks the owner to teach it again, so change it only for a good reason.

**How it was made.** First all sounds of French and English (Google FLEURS, read speech), then the word, with made voices and much ordinary speech, noise and music around it.
- Voices: Piper libritts_r, vctk, siwis, gilles and a few other languages, Coqui css10, Kokoro. Noise: MUSAN. Licences were open ones (CC0, CC BY, Apache 2.0, MIT); voices with a non-commercial licence served only for tests.
- Trap: Piper `fr_FR-mls-medium` speaks nonsense for most of its voices. Listen before you teach with it.
- The scripts are kept in the project's files (gps-wake-training), not here.

**What was measured** (made voices it never heard, 4.5 hours of real French and English speech; no real person's "Kelali" yet):
| | heard, quiet | heard, some noise (10 dB) | opened by mistake |
|---|---|---|---|
| any voice | 58% (French voices much less) | 56% | 0.4 an hour of speech |
| after teaching | about 96% | about 80% | about 0.15 an hour of speech |

Made voices repeat themselves more evenly than people, so expect somewhat less in real life. Words that sound close ("Delali", "Kelani") can open it.

**Test.** `WakeCheck.java` runs the same code on a computer with the sounds in `test/` (one Kokoro voice, 16 bit, 16000 a second): `teach.raw` = four times the word, `yes*.raw` must be heard, `no*.raw` must not. `.github/workflows/wake-test.yml` does this, then tries the app on virtual phones.
