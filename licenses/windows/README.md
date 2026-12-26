# Windows x64 player

The audio and subtitle menus use the unmodified Twemoji Country Flags font from
[country-flag-emoji-polyfill](https://www.npmjs.com/package/country-flag-emoji-polyfill).
[Twemoji](https://github.com/twitter/twemoji) artwork by Twitter and contributors is licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Lumo includes an unmodified `mpv.exe` from the [2026-12-10 Windows build](https://github.com/shinchiro/mpv-winbuild-cmake/releases/tag/20261210).
The [build workflow](https://github.com/shinchiro/mpv-winbuild-cmake/actions/runs/48435676886)
used [mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake/tree/75033c1e5b207aee88d0c44a5839331ba64dfb5d).
Its build scripts describe the dependencies, patches and source downloads.

- [mpv v0.42.0-269-gafd386480 source](https://github.com/mpv-player/mpv/tree/afd386480c27e8556e9fdef503a9ca82ab754d4f) and [copyright and license notices](mpv.txt).
- [FFmpeg N-129782-ga08586ab6 source](https://github.com/FFmpeg/FFmpeg/tree/a08586ab61540afbf523538f6896af8969a22483) and [license notices](ffmpeg.txt).
- [Lumo license](LICENSE-Lumo.txt).

The Windows build enables GPL components. The command `npm run win:player` checks the SHA-256 digests of the archive and executable before installing the player locally.
