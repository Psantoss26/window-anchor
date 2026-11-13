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

Menu options (the UI is in Spanish):

| Option | What it does |
| --- | --- |
| Colocar ventanas al abrirlas | Turns automatic placement on or off |
| Guardar disposición de todas las ventanas | Saves the position of every open app (closed apps keep theirs) |
| Guardar solo la ventana activa | Saves or updates only the focused window |
| Olvidar la app de la ventana activa | Forgets what was saved for that app |
| Recolocar ahora las ventanas abiertas | Applies the layout to windows that are already open |
| Editar / Recargar archivo de disposición | Opens or reloads the JSON file |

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
  }
}
```

- **monitor** — the monitor's connector (`DP-4`, `HDMI-2`…), not its index. If that monitor isn't connected, the window is left alone.
- **x, y** — position relative to that monitor's top-left corner.
- **titulo** (optional) — a regular expression on the window title, to send specific windows of the same app to different places.
- Entries without `titulo` are assigned in opening order: the app's 2nd window uses the 2nd entry, and so on.
- **reintentoMs** — some apps (Chrome, Electron) resize themselves right after opening, so the window is placed again after this delay.

Apps are identified by their `.desktop` file, or by `wmclass:<class>` when they don't have one.

## Development

After editing `extension.js`, run `./install.sh` and log in again. To see errors:

```bash
journalctl -f -o cat /usr/bin/gnome-shell
```
