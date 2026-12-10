// node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {alSoltar, emparejar, esAppWebDeChrome, ordenDeApilado, ordenarParaAbrir, pasosSeguidos, seCierraEntera, siguientePaso} from '../window-anchor@psantoss26/colocacion.js';

const NADA = 0, HORIZONTAL = 1, AMBAS = 3;
const rect = (x, y, ancho, alto) => ({x, y, ancho, alto});
const destino = maximizada => ({monitor: 1, maximizada, rect: rect(2600, 60, 900, 1000)});
const estado = cambios => ({
    monitor: 0, maximizado: NADA, rect: rect(0, 0, 1200, 800), ...cambios,
});

test('una ventana que nace maximizada en el principal primero se des-maximiza', () => {
    for (const maximizada of [true, false])
        assert.equal(siguientePaso(estado({maximizado: AMBAS}), destino(maximizada)), 'desmaximizar');
});

test('no se maximiza hasta estar en el monitor de destino', () => {
    assert.equal(siguientePaso(estado(), destino(true)), 'mover');
    assert.equal(siguientePaso(estado({monitor: 1}), destino(true)), 'maximizar');
});

test('maximizada en su monitor no se toca (repetirlo la devolvía al principal)', () => {
    assert.equal(siguientePaso(estado({monitor: 1, maximizado: AMBAS}), destino(true)), null);
});

test('maximizada solo en un eje en su monitor se completa', () => {
    assert.equal(siguientePaso(estado({monitor: 1, maximizado: HORIZONTAL}), destino(true)), 'maximizar');
});

test('sin maximizar: corrige monitor y rectángulo, y para al acertar', () => {
    const d = destino(false);
    assert.equal(siguientePaso(estado(), d), 'mover');
    assert.equal(siguientePaso(estado({monitor: 1}), d), 'mover');
    assert.equal(siguientePaso(estado({monitor: 1, rect: d.rect}), d), null);
});

// Una ventana que aún no se ve se puede llevar a su sitio de una vez: así su
// animación de apertura empieza ya en su sitio y no salta a mitad.
test('sin mostrar, todos los pasos seguidos hasta su sitio', () => {
    assert.deepEqual(pasosSeguidos(estado({maximizado: AMBAS}), destino(true)),
        ['desmaximizar', 'mover', 'maximizar']);
    assert.deepEqual(pasosSeguidos(estado(), destino(true)), ['mover', 'maximizar']);
    assert.deepEqual(pasosSeguidos(estado({maximizado: AMBAS}), destino(false)),
        ['desmaximizar', 'mover']);
});

test('sin mostrar y ya en su sitio, ningún paso', () => {
    assert.deepEqual(pasosSeguidos(estado({monitor: 1, maximizado: AMBAS}), destino(true)), []);
    const d = destino(false);
    assert.deepEqual(pasosSeguidos(estado({monitor: 1, rect: d.rect}), d), []);
});

// Títulos inventados: el formato es el de Chrome, «<pestaña activa> - Google Chrome».
const CHROME = t => `${t} - Google Chrome`;

test('cada ventana vuelve a la entrada de su título aunque aparezcan en otro orden', () => {
    const guardadas = [CHROME('Correo de ejemplo'), CHROME('Panel de pruebas')];
    const ventanas = [CHROME('Panel de pruebas'), CHROME('Correo de ejemplo')];
    assert.deepEqual(emparejar(guardadas, ventanas), [1, 0]);
});

test('un título que ha cambiado un poco sigue emparejando con el suyo', () => {
    const guardadas = [CHROME('Bandeja (3) Correo de ejemplo'), CHROME('Panel de pruebas')];
    const ventanas = [CHROME('Panel de pruebas nuevo'), CHROME('Bandeja (5) Correo de ejemplo')];
    assert.deepEqual(emparejar(guardadas, ventanas), [1, 0]);
});

test('sin parecido (lo común a todas no cuenta) se reparte por orden de apertura', () => {
    const guardadas = [CHROME('Correo de ejemplo'), CHROME('Panel de pruebas')];
    assert.deepEqual(emparejar(guardadas, ['Google Chrome', 'Google Chrome']), [0, 1]);
    assert.deepEqual(emparejar([undefined, undefined], [CHROME('A b'), CHROME('C d')]), [0, 1]);
});

test('si una empareja por título, las demás se quedan las entradas libres en orden', () => {
    const guardadas = [CHROME('Uno alfa'), CHROME('Dos beta'), CHROME('Tres gamma')];
    const ventanas = ['Google Chrome', CHROME('Uno alfa'), 'Google Chrome'];
    assert.deepEqual(emparejar(guardadas, ventanas), [1, 0, 2]);
});

test('dos ventanas no se quedan nunca la misma entrada', () => {
    const guardadas = [CHROME('Documento compartido'), CHROME('Otra cosa')];
    const ventanas = [CHROME('Documento compartido'), CHROME('Documento compartido')];
    assert.deepEqual(emparejar(guardadas, ventanas), [0, 1]);
});

test('las ventanas que sobran se quedan sin entrada (-1)', () => {
    assert.deepEqual(emparejar([CHROME('Uno alfa')], [CHROME('Dos beta'), CHROME('Uno alfa')]), [-1, 0]);
    assert.deepEqual(emparejar([], ['x']), [-1]);
});

// Id inventado con el formato de Chrome: 32 letras de la «a» a la «p».
const APP_WEB = `chrome-${'abcdefghijklmnop'.repeat(2)}-Default.desktop`;

test('reconoce los .desktop de las apps web de Chrome', () => {
    assert.equal(esAppWebDeChrome(APP_WEB), true);
    assert.equal(esAppWebDeChrome(APP_WEB.replace('Default', 'Profile_1')), true);
    assert.equal(esAppWebDeChrome('google-chrome.desktop'), false);
    assert.equal(esAppWebDeChrome('wmclass:chrome-algo'), false);
});

test('al abrir un espacio, las apps web de Chrome van detrás del navegador', () => {
    assert.deepEqual(
        ordenarParaAbrir(['editor.desktop', APP_WEB, 'google-chrome.desktop', 'terminal.desktop']),
        ['editor.desktop', 'google-chrome.desktop', 'terminal.desktop', APP_WEB]);
});

test('los navegadores Chromium y VS Code se cierran como app entera', () => {
    for (const clave of ['google-chrome.desktop', 'google-chrome-stable.desktop', 'chromium.desktop',
        'chromium-browser.desktop', 'brave-browser.desktop', 'microsoft-edge.desktop',
        'code.desktop', 'code-insiders.desktop', APP_WEB])
        assert.equal(seCierraEntera(clave), true, clave);
});

test('VS Code se cierra entero con el id de su .desktop oficial, Flatpak, Snap y VSCodium', () => {
    for (const clave of ['com.microsoft.VSCode.desktop', 'com.microsoft.VSCodeInsiders.desktop',
        'com.visualstudio.code.desktop', 'code_code.desktop', 'code-oss.desktop',
        'codium.desktop', 'com.vscodium.codium.desktop'])
        assert.equal(seCierraEntera(clave), true, clave);
});

test('el resto de apps se cierran ventana a ventana', () => {
    for (const clave of ['org.gnome.Terminal.desktop', 'org.gnome.TextEditor.desktop',
        'firefox.desktop', 'codium-otro.desktop', 'wmclass:code', ''])
        assert.equal(seCierraEntera(clave), false, clave);
});

test('ordenDeApilado sube primero la ventana que estaba más al fondo y deja arriba la de encima', () => {
    const colocadas = [{capa: 2, ventana: 'chrome'}, {capa: 0, ventana: 'code'}, {capa: 1, ventana: 'terminal'}];
    assert.deepEqual(ordenDeApilado(colocadas), ['code', 'terminal', 'chrome']);
});

test('ordenDeApilado no toca las ventanas de espacios guardados sin capa', () => {
    const colocadas = [{ventana: 'vieja'}, {capa: 1, ventana: 'b'}, {capa: 0, ventana: 'a'}];
    assert.deepEqual(ordenDeApilado(colocadas), ['a', 'b']);
});

// Al sacar una pestaña de Chrome, la ventana nueva nace con el botón aún pulsado
// y sigue al cursor: colocarla entonces la hacía saltar bajo el ratón.
const arrastre = cambios => ({viva: true, botonPulsado: false, maximizado: NADA, ...cambios});

test('alSoltar espera mientras la ventana nueva se sigue arrastrando', () => {
    assert.equal(alSoltar(arrastre({botonPulsado: true})), 'esperar');
});

test('alSoltar coloca la ventana cuando se suelta', () => {
    assert.equal(alSoltar(arrastre()), 'colocar');
});

test('alSoltar no coloca la pestaña que se ha unido a otra ventana', () => {
    for (const botonPulsado of [true, false])
        assert.equal(alSoltar(arrastre({viva: false, botonPulsado})), null);
});

test('alSoltar respeta la ventana que se maximizó o se puso en mosaico con un atajo', () => {
    for (const maximizado of [AMBAS, HORIZONTAL, 2])
        assert.equal(alSoltar(arrastre({maximizado})), null);
});
