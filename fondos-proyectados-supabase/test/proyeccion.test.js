'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { proyectar, periodos } = require('../js/proyeccion');

const condiciones = new Map([
  [1, { nombre: '30-60 dias ff', tramos: [{ dias: 30, porcentaje: 0.5 }, { dias: 60, porcentaje: 0.5 }] }],
  [2, { nombre: '90 dias ff', tramos: [{ dias: 90, porcentaje: 1 }] }],
]);
const clientes = new Map([['1', { codigo: '1', condicion_id: 1 }], ['2', { codigo: '2', condicion_id: 2 }]]);
const exclusiones = new Map([['9', 'CANJE']]);
const f = (codigo, fecha, saldo) => ({ cliente_codigo: codigo, fecha_emision: fecha, saldo, razon_social: 'X' + codigo });

test('períodos: hoy al 10 del mes siguiente, 11 al 10, 11 en adelante', () => {
  const p = periodos('2026-11-13');
  assert.deepStrictEqual(p.map((x) => [x.desde, x.hasta]), [['2026-11-13', '2026-12-10'], ['2026-12-11', '2027-01-10'], ['2027-01-11', null]]);
});

test('reparte tramos, vencidas al primer período, excluye canjes y saldo 0', () => {
  const r = proyectar({
    fecha: '2026-11-13', clientes, condiciones, exclusiones,
    facturas: [
      f('1', '2026-10-01', 1000), // 31/10 (vencida → p1) y 30/11 (p1)
      f('1', '2026-11-12', 1000), // 12/12 (p2) y 11/01 (p3)
      f('2', '2026-08-01', 500),  // 30/10 vencida → p1
      f('9', '2026-11-01', 777),  // canje → excluida
      f('2', '2026-11-01', 0),    // sin saldo
      f('5', '2026-11-01', 300),  // cliente sin condición → revisar
    ],
  });
  assert.strictEqual(r.totales.p1, 1500);
  assert.strictEqual(r.totales.p2, 500);
  assert.strictEqual(r.totales.p3, 500);
  assert.strictEqual(r.totales.sin_proyectar, 300);
  assert.strictEqual(r.totales.saldo_total, 2800);
  assert.strictEqual(r.totales.excluido, 777);
  assert.strictEqual(r.totales.control, 0);
  assert.strictEqual(r.totales.cant_excluidas, 1);
  assert.strictEqual(r.totales.cant_sin_saldo, 1);
  assert.strictEqual(r.facturas[0].cobros[0].fecha_estimada, '2026-11-13');
});
