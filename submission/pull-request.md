# Author checklist

- [x] I've read the [terms for authors](https://github.com/busy-app/busy-apps-catalog/blob/main/TERMS.md) and my app follows them
- [x] I'm the author of the app or have write access to its repository
- [x] The app builds with `busy-cli build`, and its lock file is committed
- [x] The manifest follows the Catalog manifest format
- [x] I've tested the app on a BUSY Bar running the latest release firmware or using the official [BUSY Bar Emulator](https://github.com/busy-app/busybar-emulator)
- [x] All screenshots were captured from a BUSY Bar or the official [BUSY Bar Emulator](https://github.com/busy-app/busybar-emulator)
- [x] (optional) My app takes part in the BUSY JS Apps Contest, and I accept the [contest rules](https://go.busy.app/terms-of-js-apps-contest)

# AI usage

- Fully AI-generated: the game, its music and effects and its tools were written by Claude (Anthropic) under my direction, and tested by me on my BUSY Bar.

  `src/main.js` is the game, in plain JavaScript with no dependency. It draws the well, the pieces and the score with `display/draw` (`xpmbitmap`, `rectangle` and `text` elements, sending only what changed), reads the wheel and the buttons with `listen("input")`, plays the music and effects packed in `src/sounds` with `audio/play`, reads its three settings with `apps/settings`, keeps the best score and the last start level in `localStorage`, and sets the volume from the pause screen with `audio/volume`. It makes no request outside the bar.

  `tools/` holds offline tools that are not part of the package: the synthesizer of the music and effects (Python), a simulator with a bot that plays (`npm test`), renderers of frames and videos, and the script that captured the screenshots from the bar.
