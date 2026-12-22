# Third-party code in the macOS player

Lumo itself is under the GNU GPL v3, see [LICENSE](../LICENSE).

The built-in player of `Lumo-mac.zip` (`Lumo.app/Contents/Resources/lumo-player`) contains libmpv, FFmpeg and the
libraries they use, unmodified binaries from [IINA](https://iina.io) 1.5.2. FFmpeg is built with `--enable-gpl`.
Their licenses are in [player/](player). Inside the app they are in `Contents/Resources/licenses`.

The source code of exactly these versions, with IINA's patches and build scripts, is attached to every release that
contains the player: `Lumo-mac-player-sources.tar`. `scripts/player-sources.sh` puts it together,
`scripts/mac-player.sh` builds the player.
