// node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {siguientePaso} from '../window-anchor@psantoss26/colocacion.js';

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
