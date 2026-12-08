// Qué hay que pedirle a una ventana para llevarla a su sitio. Sin dependencias de
// GNOME, para poder probarlo con `node --test tests/*.test.mjs`.
//
// En Wayland cada petición es asíncrona: la app tiene que redibujarse antes de que
// surta efecto. Si se encadenan des-maximizar, mover y maximizar de golpe, Mutter
// puede acabar maximizando la ventana en el monitor del que venía. Por eso se pide
// un solo paso cada vez y el siguiente se decide mirando cómo ha quedado la ventana.

const SIN_MAXIMIZAR = 0;
const MAXIMIZADA = 3; // Meta.MaximizeFlags.BOTH

// estado:  {monitor, maximizado (Meta.MaximizeFlags), rect: {x, y, ancho, alto}}
// destino: {monitor, maximizada (boolean), rect}
// Devuelve 'desmaximizar', 'mover', 'maximizar' o null si ya está en su sitio.
export function siguientePaso(estado, destino) {
    const enSuMonitor = estado.monitor === destino.monitor;

    if (destino.maximizada) {
        if (enSuMonitor)
            return estado.maximizado === MAXIMIZADA ? null : 'maximizar';
        return estado.maximizado === SIN_MAXIMIZAR ? 'mover' : 'desmaximizar';
    }

    if (estado.maximizado !== SIN_MAXIMIZAR)
        return 'desmaximizar';
    const enSuRect = ['x', 'y', 'ancho', 'alto'].every(k => estado.rect[k] === destino.rect[k]);
    return enSuMonitor && enSuRect ? null : 'mover';
}
