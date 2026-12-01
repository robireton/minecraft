# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Mod updater

`mod-update.js` keeps Fabric mods, resource packs, shader packs and world data packs in each game directory under `~/Minecraft` (override with `MINECRAFT_ROOT`) current from Modrinth. It runs daily via launchd (`pub.lastchance.mod-update.plist` → `mod-update.zsh`, logs in `~/Library/Logs/mod-update*.log`), following the same pattern as `~/Projects/Annie`.

- `npm run check`: dry run; `npm run update`: apply. `npm test` (node:test, `test/`), `npm run lint` (neostandard, which all JS must follow; ESM, no semicolons).
- Each top-level folder under `~/Minecraft` is a launcher game directory. `Archive` and dot-folders are skipped. The game version comes from the most recently used profile in `~/Library/Application Support/minecraft/launcher_profiles.json` whose `gameDir` matches (`fabric-loader-<loader>-<game>`), falling back to the folder name.
- Installed files are identified by sha512 via Modrinth's `POST /version_files`; anything Modrinth doesn't recognize is left alone. Candidates come from `GET /project/{id}/version` filtered by loader (`fabric` / `minecraft` / `datapack`, or the installed version's loaders for shader packs) and game version.
- Channel rule lives in `lib/select.js`: only versions published after the installed one; newest release wins; betas/alphas only if the installed version is at least as unstable.
- Replaced files go to `<instance>/.mod-updates/<timestamp>/<relative path>` and are pruned after 30 days. An instance is skipped while a Minecraft process has it as `--gameDir`. Two files in one folder that resolve to the same Modrinth project are reported and skipped, not resolved.
