# pi-stuff

A collection of extensions for [pi](https://pi.dev).

## Install

```bash
pi install git:github.com/affsantos/pi-stuff
```

## Extensions

### 📋 Initiatives

A full initiative/project tracker with todos, right inside pi.

**Commands:** `/initiatives`, `/todos`
**Tools:** `initiative_todo`, `initiative_create`

Features:
- Interactive split-panel TUI to browse initiatives, view todos, and manage PRs
- LLM-callable tools to create initiatives, add/toggle/claim todos, change status
- Persistent widget showing active initiative count and open todos
- WIP tracking with stale detection (>24h)
- Quick-resume and full-resume for picking up where you left off
- New initiative wizard with team, type, priority, DRI, and tags
- File-level locking for safe concurrent access

**Configuration** (checked in order):
1. `pi-initiatives.dir` in `~/.pi/agent/settings.json`:
   ```json
   { "pi-initiatives": { "dir": "~/my/initiatives" } }
   ```
2. `PI_INITIATIVES_DIR` environment variable
3. Default: `~/Initiatives`

Teams are auto-discovered from top-level subdirectories. Create folders to define your teams:
```bash
mkdir -p ~/Initiatives/"Engineering"
mkdir -p ~/Initiatives/"Product"
```

### 📷 Screenshots

Browse, capture, and attach screenshots to your prompts.

**Commands:** `/ss`, `/ss-capture`, `/ss-clear`
**Shortcut:** `Ctrl+\`

Features:
- Screenshot picker with fuzzy browsing of recent images
- macOS screenshot capture (`screencapture -i`)
- Stage multiple screenshots, auto-attached on next message
- Widget shows staged count below editor

**Configuration** (checked in order):
1. `pi-screenshots.dir` in `~/.pi/agent/settings.json`:
   ```json
   { "pi-screenshots": { "dir": "~/Screenshots" } }
   ```
2. `PI_SCREENSHOTS_DIR` environment variable
3. macOS: reads `defaults read com.apple.screencapture location`, falls back to Desktop
4. Linux: checks `~/Pictures/Screenshots`, `~/Pictures`, `~/Screenshots`, `~/Desktop`

## License

MIT
