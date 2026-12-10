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

// Todos los pasos para llevar a su sitio una ventana que aún no se ve. Mientras
// no se ha mostrado no hay animación que estropear ni redibujado que esperar, así
// que se le piden de una vez y su animación de apertura empieza ya en su sitio.
// Si algo no surte efecto, el bucle de siguientePaso lo corrige después.
export function pasosSeguidos(estado, destino) {
    const pasos = [];
    let e = {...estado};
    for (let paso = siguientePaso(e, destino); paso && pasos.length < 3;
        paso = siguientePaso(e, destino)) {
        pasos.push(paso);
        if (paso === 'desmaximizar')
            e = {...e, maximizado: SIN_MAXIMIZAR};
        else if (paso === 'mover')
            e = {...e, monitor: destino.monitor, rect: destino.rect};
        else
            e = {...e, maximizado: MAXIMIZADA};
    }
    return pasos;
}

// Parecido mínimo (palabras en común / palabras en total) para emparejar por título.
const UMBRAL_PARECIDO = 1 / 3;

const palabras = titulo => new Set((titulo ?? '').toLowerCase().split(/\s+/)
    .filter(p => p && !/^[-–—|·:]+$/.test(p)));

// Reparte las ventanas de una app entre sus entradas guardadas. Cada ventana se
// queda la entrada cuyo título guardado se parece más al suyo; las que no se
// parecen a ninguna se quedan las entradas libres por orden de apertura.
// Las palabras que tienen todos los títulos («Google Chrome») no cuentan.
// titulosEntradas: título guardado de cada entrada (o undefined).
// titulosVentanas: título actual de cada ventana, por orden de apertura.
// Devuelve, por cada ventana, el índice de su entrada, o -1 si sobra.
export function emparejar(titulosEntradas, titulosVentanas) {
    const entradas = titulosEntradas.map(palabras);
    const ventanas = titulosVentanas.map(palabras);
    const todos = [...entradas, ...ventanas];
    const comunes = [...(todos[0] ?? [])].filter(p => todos.every(s => s.has(p)));
    for (const s of todos)
        comunes.forEach(p => s.delete(p));

    const parejas = [];
    ventanas.forEach((v, i) => entradas.forEach((e, j) => {
        const enComun = [...v].filter(p => e.has(p)).length;
        const parecido = enComun / (v.size + e.size - enComun || 1);
        if (parecido >= UMBRAL_PARECIDO)
            parejas.push({i, j, parecido});
    }));
    // Primero las más parecidas; a igualdad, la que respeta el orden de apertura.
    parejas.sort((a, b) => b.parecido - a.parecido ||
        Math.abs(a.i - a.j) - Math.abs(b.i - b.j) || a.j - b.j);

    const asignacion = ventanas.map(() => -1);
    const usadas = new Set();
    for (const {i, j} of parejas) {
        if (asignacion[i] < 0 && !usadas.has(j)) {
            asignacion[i] = j;
            usadas.add(j);
        }
    }
    const libres = entradas.map((_e, j) => j).filter(j => !usadas.has(j));
    return asignacion.map(j => j >= 0 ? j : libres.shift() ?? -1);
}

// Las apps web instaladas desde Chrome tienen .desktop propios con el id de la
// app (32 letras de la «a» a la «p») y el perfil: chrome-<id>-Default.desktop.
export function esAppWebDeChrome(clave) {
    return /^chrome-[a-p]{32}-[^/]+\.desktop$/.test(clave);
}

// Orden en que se abren las apps de un espacio: las apps web de Chrome al final.
// Si una arrancase Chrome antes que su icono, Chrome abriría solo esa app y no
// restauraría la sesión (las demás ventanas y sus pestañas).
export function ordenarParaAbrir(claves) {
    return [...claves.filter(c => !esAppWebDeChrome(c)), ...claves.filter(esAppWebDeChrome)];
}

// Ids del .desktop de VS Code según cómo se instale: el .deb/.rpm oficial
// (com.microsoft.VSCode, antes code), Flatpak, Snap, Code - OSS y VSCodium.
const VS_CODE = /^(code(-insiders|-oss)?|code_code|com\.microsoft\.VSCode(Insiders)?|com\.visualstudio\.code|codium|com\.vscodium\.codium)\.desktop$/;

// Apps que al cerrar ventana a ventana olvidan las demás: Chrome y los navegadores
// basados en Chromium (con sus apps web) y VS Code solo restauran las ventanas
// abiertas cuando la app termina. A estas se les pide salir enteras.
export function seCierraEntera(clave) {
    return esAppWebDeChrome(clave) ||
        /^(google-chrome|chromium|brave-browser|microsoft-edge|vivaldi)(-[a-z]+)?\.desktop$/.test(clave) ||
        VS_CODE.test(clave);
}

// Orden en que hay que subir las ventanas de un espacio para que queden apiladas
// como al guardarlo: "capa" es su puesto de abajo (0) a arriba. Se suben de la
// más al fondo a la de encima; las de espacios guardados sin capa no se tocan.
export function ordenDeApilado(colocadas) {
    return colocadas
        .filter(c => Number.isInteger(c.capa))
        .sort((a, b) => a.capa - b.capa)
        .map(c => c.ventana);
}

// Qué hacer con una ventana recién abierta según el ratón. Al sacar una pestaña
// de Chrome, la ventana nueva nace con el botón aún pulsado y sigue al cursor (en
// Wayland, sin que Mutter avise de un agarre): si se coloca entonces, salta bajo el
// ratón. Se espera a que se suelte y solo se coloca si sigue viva (no se ha unido
// a otra ventana) y no se ha maximizado ni puesto en mosaico con un atajo.
// estado: {viva, botonPulsado, maximizado (Meta.MaximizeFlags)}
// Devuelve 'esperar', 'colocar' o null si ya no hay que tocarla.
export function alSoltar({viva, botonPulsado, maximizado}) {
    if (!viva)
        return null;
    if (botonPulsado)
        return 'esperar';
    return maximizado === SIN_MAXIMIZAR ? 'colocar' : null;
}
