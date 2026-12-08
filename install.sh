#!/usr/bin/env bash
# Copia la extensión a la carpeta de extensiones del usuario y la marca como activa.
set -euo pipefail

UUID="window-anchor@psantoss26"
ANTIGUO="colocador-ventanas@pablo"
ORIGEN="$(cd "$(dirname "$0")" && pwd)/$UUID"
DESTINO="$HOME/.local/share/gnome-shell/extensions/$UUID"

# Quita la versión con el nombre antiguo, si existe.
if [[ -e "$HOME/.local/share/gnome-shell/extensions/$ANTIGUO" ]]; then
    gnome-extensions disable "$ANTIGUO" 2>/dev/null || true
    rm -rf "$HOME/.local/share/gnome-shell/extensions/$ANTIGUO"
fi
actuales="$(gsettings get org.gnome.shell enabled-extensions)"
if [[ "$actuales" == *"$ANTIGUO"* ]]; then
    gsettings set org.gnome.shell enabled-extensions "$(python3 -c "import ast,sys;l=ast.literal_eval(sys.argv[1].replace('@as ',''));print([x for x in l if x!=sys.argv[2]])" "$actuales" "$ANTIGUO")"
fi

mkdir -p "$DESTINO"
cp "$ORIGEN/metadata.json" "$ORIGEN/extension.js" "$ORIGEN/colocacion.js" "$DESTINO/"
cp -r "$ORIGEN/icons" "$DESTINO/"

if ! gnome-extensions enable "$UUID" 2>/dev/null; then
    actuales="$(gsettings get org.gnome.shell enabled-extensions)"
    if [[ "$actuales" != *"$UUID"* ]]; then
        nuevas="$(python3 -c "import ast,sys;l=ast.literal_eval(sys.argv[1].replace('@as ',''));l.append(sys.argv[2]);print(l)" "$actuales" "$UUID")"
        gsettings set org.gnome.shell enabled-extensions "$nuevas"
    fi
    echo "Instalada. Cierra sesión y vuelve a entrar para cargar la nueva versión."
else
    echo "Instalada y activada. Si ya estaba cargada, cierra sesión y vuelve a entrar para ver los cambios."
fi
