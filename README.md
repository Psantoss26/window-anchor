# Window Anchor

A GNOME Shell extension that remembers **which monitor, position and size** each application belongs to, and puts its windows right there the moment they open — instead of piling everything onto the primary monitor.

Built for **Wayland** (GNOME 49–51), where classic tools such as `wmctrl`, `xdotool` or `devilspie2` can no longer move other apps' windows.

## Install

```bash
./install.sh
```

Then **log out and back in**: on Wayland, GNOME only loads new extensions at login.

## Usage

1. Arrange your windows the way you like.
2. From the top-bar icon, choose **Guardar disposición de todas las ventanas** (save layout of all windows).
3. From then on, every app opens in its place.

A window that opens while you're dragging it (a tab torn out of Chrome) follows your cursor until you let go, and only then moves to its place. If you drop the tab onto another window, or maximize or tile the new window with a shortcut before letting go, it's left alone.

Menu options (the UI is in Spanish):

| Option | What it does |
| --- | --- |
| *Workspace buttons* (top of the menu) | One button per saved workspace: click to open it (see below) |
| Colocar ventanas al abrirlas | Turns automatic placement on or off |
| Guardar disposición de todas las ventanas | Saves the position of every open app (closed apps keep theirs) |
| Guardar solo la ventana activa | Saves or updates only the focused window |
| Olvidar la app de la ventana activa | Forgets what was saved for that app |
| Recolocar ahora las ventanas abiertas | Applies the layout to windows that are already open |
| Cerrar todas las ventanas | Closes every window on every desktop as if you clicked its × (apps with unsaved changes still ask). Chrome-family browsers and VS Code (any install: .deb, Flatpak, Snap, VSCodium) are instead told to quit as a whole app (SIGTERM, like logging out), so they remember all their windows and the workspace reopens every one with its tabs or folders |
| Editar / Recargar archivo de disposición | Opens or reloads the JSON file |

> **Tip:** closing Chrome or VS Code window by window (with each ×) makes them forget every window but the last. Quit them as a whole instead (Ctrl+Shift+Q in Chrome, File › Exit in VS Code) or use «Cerrar todas las ventanas».

## Workspaces

A workspace is a named set of apps and their positions that you can open with one click.

- **Guardar ventanas abiertas como espacio…** asks for a name and saves every open window (app, monitor, position, size). Saving under an existing name replaces it.
- Each saved workspace appears as a button at the top of the menu; clicking it opens it: windows of its apps that are already open are brought to the current GNOME workspace and placed; missing ones are launched and placed as soon as they appear (within 60 s). Nothing already open is closed.
- The refresh button next to a name replaces that workspace with the windows open right now (same as saving again under its name).
- The trash button next to a name deletes that workspace.

An app that isn't running is started the same way as clicking its icon, so it restores its own session (for example the terminal's tabs and folders, or Chrome's tabs when it's set to continue where you left off). If after 10 s the workspace still has windows of that app missing, they're opened as new windows.

**Smooth opening:** apps are started one every 300 ms instead of all at once, so they don't compete for the CPU while their opening animations run. When a new window is already known to belong to the workspace before it's first drawn, it's moved, resized and maximized in one go before it appears, so its opening animation starts in its final place instead of jumping halfway through.

**Several windows of the same app** (for example two Chrome windows on different monitors): each saved window also stores its title. When the windows come back, each one goes to the saved position whose title shares the most words with it, ignoring words every title has (like "Google Chrome"); at least a third of the words must match. Windows with no clear match take the remaining positions in opening order. Since Chrome changes the title while the restored tabs load, the assignment is recalculated on every title change during the first 10 s, and stops as soon as you grab one of those windows.

**Chrome web apps** (`chrome-<id>-<profile>.desktop`) are opened after the browser. If the browser itself had to be started, they wait 10 s and are only launched if Chrome didn't restore them, so they neither block the session restore nor appear twice.

Limits: apps without a `.desktop` file (`wmclass:` keys) can be placed but not launched, and single-window apps only open one window.

## Layout file

Stored in `~/.config/window-anchor/layout.json`. A layout saved under the old name (`~/.config/colocador-ventanas/disposicion.json`) is read automatically and migrated on the next save.

```json
{
  "colocarAlAbrir": true,
  "reintentoMs": 400,
  "apps": {
    "google-chrome.desktop": [
      { "monitor": "DP-2", "titulo": "^YouTube", "x": 0, "y": 0, "ancho": 1080, "alto": 960, "maximizada": false },
      { "monitor": "DP-4", "x": 100, "y": 50, "ancho": 2400, "alto": 1300, "maximizada": false }
    ]
  },
  "espacios": {
    "Programar": {
      "apps": {
        "code.desktop": [{ "monitor": "DP-4", "x": 0, "y": 0, "ancho": 2560, "alto": 1440, "maximizada": true }],
        "google-chrome.desktop": [{ "monitor": "DP-2", "x": 0, "y": 0, "ancho": 1080, "alto": 1920, "maximizada": false }]
      }
    }
  }
}
```

- **monitor** — the monitor's connector (`DP-4`, `HDMI-2`…), not its index. If that monitor isn't connected, the window is left alone.
- **x, y** — position relative to that monitor's top-left corner.
- **tituloVentana** (workspaces only, written when saving) — the window's title at save time, used to tell apart windows of the same app when the workspace is opened.
- **capa** (workspaces only, written when saving) — the window's place in the stack, from the bottom (0) to the top. When the workspace is opened and its windows stop arriving, they are raised in this order so overlapping windows end up as they were, and the top one gets the focus. Grabbing one of them while the workspace opens stops this. Workspaces saved before this field existed leave the stacking alone: update them to record it.
- **titulo** (optional) — a regular expression on the window title, to send specific windows of the same app to different places.
- Entries without `titulo` are assigned in opening order: the app's 2nd window uses the 2nd entry, and so on.
- **reintentoMs** — some apps (Chrome, Electron) move, resize or maximize themselves right after opening, so each window is watched and corrected until it has stayed in place for this long (never less than 3 s; it gives up after 15 s more). Grabbing the window yourself stops the watch.

Apps are identified by their `.desktop` file, or by `wmclass:<class>` when they don't have one.

## Development

After editing the extension, run `./install.sh` and log in again. The placement logic has tests:

```bash
node --test tests/*.test.mjs
```

To see errors:

```bash
journalctl -f -o cat /usr/bin/gnome-shell
```

## License

[MIT](LICENSE)
