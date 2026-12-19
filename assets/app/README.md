# Learning harness icon

`icon.svg` is the source for the transparent spiral and staircase. Keep the openings transparent so the mark works against dark and light backgrounds.

Run `npx --no-install tsx scripts/generate-icon.ts` from the repository root after changing the SVG. Commit the 1024 px PNG and multi-resolution Windows ICO alongside it. The Windows executable, installer, uninstaller, taskbar windows and tray use the ICO. The welcome screen uses the PNG.
