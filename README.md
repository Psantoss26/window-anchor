# Colocador de ventanas

Extensión de GNOME Shell que recuerda en qué **monitor, posición y tamaño** va cada aplicación y coloca sus ventanas ahí en cuanto se abren, en lugar de que todas aparezcan en el monitor principal.

Pensada para Wayland (GNOME 49–51), donde las herramientas clásicas como `wmctrl`, `xdotool` o `devilspie2` no pueden mover ventanas de otras aplicaciones.

## Instalación

```bash
./instalar.sh
```

Después hay que **cerrar sesión y volver a entrar**: en Wayland, GNOME solo carga extensiones nuevas al iniciar sesión.

## Uso

1. Coloca las ventanas como las quieres.
2. En el icono de la barra superior, pulsa **Guardar disposición de todas las ventanas**.
3. A partir de ahí, cada aplicación se abre en su sitio.

Opciones del menú:

| Opción | Qué hace |
| --- | --- |
| Colocar ventanas al abrirlas | Activa o pausa la colocación automática |
| Guardar disposición de todas las ventanas | Guarda la posición de cada app abierta (las cerradas conservan la suya) |
| Guardar solo la ventana activa | Guarda o actualiza solo esa ventana |
| Olvidar la app de la ventana activa | Borra lo guardado para esa app |
| Recolocar ahora las ventanas abiertas | Aplica la disposición a lo que ya está abierto |
| Editar / Recargar archivo de disposición | Abre o vuelve a leer el JSON |

## Archivo de disposición

Se guarda en `~/.config/colocador-ventanas/disposicion.json`:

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

- **monitor**: conector del monitor (`DP-4`, `HDMI-2`...), no su número. Si ese monitor no está conectado, la ventana no se mueve.
- **x, y**: posición relativa a la esquina superior izquierda de ese monitor.
- **titulo** (opcional): expresión regular sobre el título de la ventana. Sirve para mandar ventanas concretas de una misma app a sitios distintos.
- Las entradas sin `titulo` se asignan por orden de apertura: la 2ª ventana de la app usa la 2ª entrada, y así sucesivamente.
- **reintentoMs**: algunas apps (Chrome, Electron) se redimensionan solas al abrirse, así que la ventana se vuelve a colocar pasado este tiempo.

Las apps se identifican por su archivo `.desktop`, o por `wmclass:<clase>` si no tienen uno.

## Desarrollo

Tras editar `extension.js`, ejecuta `./instalar.sh` y vuelve a iniciar sesión. Para ver errores:

```bash
journalctl -f -o cat /usr/bin/gnome-shell
```
