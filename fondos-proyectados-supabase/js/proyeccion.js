(function (root) {
'use strict';
/**
 * Lógica de proyección de fondos (equivalente a la hoja "facturas con saldo" + "Resumen").
 *
 * Reglas (iguales al Excel):
 *  - Solo cuentan facturas con saldo > 0 cuyo cliente NO esté en exclusiones (obras / canjes).
 *  - Cada cliente tiene una condición de pago; cada condición tiene tramos (días desde la
 *    fecha de factura y % del saldo).
 *  - Fecha estimada de cobro = fecha de emisión + días del tramo. Si ya pasó, se toma la
 *    fecha de proyección (el importe cae en el primer período).
 *  - Períodos: 1) fecha de proyección → día 10 del mes siguiente
 *              2) día 11 del mes siguiente → día 10 del mes subsiguiente
 *              3) día 11 del mes subsiguiente en adelante
 */

const DIA = 86400000;

function parseFecha(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
function fmtFecha(t) {
  return new Date(t).toISOString().slice(0, 10);
}
function dia11(t, mesesAdelante) {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + mesesAdelante, 11);
}
function hoyArgentina() {
  // Fecha local de Argentina en formato YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
}
const r2 = (n) => Math.round(n * 100) / 100;

function periodos(fechaProy) {
  const t0 = parseFecha(fechaProy);
  const p2 = dia11(t0, 1);
  const p3 = dia11(t0, 2);
  return [
    { clave: 'p1', desde: fmtFecha(t0), hasta: fmtFecha(p2 - DIA) },
    { clave: 'p2', desde: fmtFecha(p2), hasta: fmtFecha(p3 - DIA) },
    { clave: 'p3', desde: fmtFecha(p3), hasta: null },
  ];
}

/**
 * @param {object} p
 * @param {string} p.fecha           fecha de proyección YYYY-MM-DD
 * @param {Array}  p.facturas        filas de la tabla facturas
 * @param {Map}    p.clientes        codigo -> { razon_social, condicion_id }
 * @param {Map}    p.condiciones     id -> { nombre, tramos:[{dias, porcentaje}] }
 * @param {Map}    p.exclusiones     codigo -> motivo
 */
function proyectar({ fecha, facturas, clientes, condiciones, exclusiones }) {
  const t0 = parseFecha(fecha);
  const p2 = dia11(t0, 1);
  const p3 = dia11(t0, 2);

  const tot = { saldo_total: 0, p1: 0, p2: 0, p3: 0, sin_proyectar: 0, excluido: 0, cant_ok: 0, cant_excluidas: 0, cant_sin_saldo: 0, cant_sin_proyectar: 0 };
  const porCliente = new Map();
  const agenda = new Map(); // fecha -> monto
  const sinCondicion = new Map();
  const detalle = [];

  for (const f of facturas) {
    const fila = { ...f, estado: 'OK', motivo: null, condicion: null, cobros: [], p1: 0, p2: 0, p3: 0 };
    const codigo = String(f.cliente_codigo);

    if (!(f.saldo > 0)) {
      fila.estado = 'SIN SALDO';
      tot.cant_sin_saldo++;
      detalle.push(fila);
      continue;
    }
    if (exclusiones.has(codigo)) {
      fila.estado = 'EXCLUIDA';
      fila.motivo = exclusiones.get(codigo);
      tot.cant_excluidas++;
      tot.excluido += f.saldo;
      detalle.push(fila);
      continue;
    }

    tot.cant_ok++;
    tot.saldo_total += f.saldo;

    const cli = clientes.get(codigo);
    const cond = cli && cli.condicion_id != null ? condiciones.get(cli.condicion_id) : null;
    let pc = porCliente.get(codigo);
    if (!pc) {
      pc = { codigo, razon_social: (cli && cli.razon_social) || f.razon_social, condicion: cond ? cond.nombre : null, facturas: 0, saldo: 0, p1: 0, p2: 0, p3: 0, sin_proyectar: 0 };
      porCliente.set(codigo, pc);
    }
    pc.facturas++;
    pc.saldo += f.saldo;

    if (!cond || !cond.tramos.length) {
      fila.estado = 'REVISAR';
      fila.motivo = !cli ? 'Cliente sin condición de pago' : 'Condición sin tramos configurados';
      tot.sin_proyectar += f.saldo;
      tot.cant_sin_proyectar++;
      pc.sin_proyectar += f.saldo;
      const s = sinCondicion.get(codigo) || { codigo, razon_social: f.razon_social, facturas: 0, saldo: 0 };
      s.facturas++; s.saldo += f.saldo;
      sinCondicion.set(codigo, s);
      detalle.push(fila);
      continue;
    }

    fila.condicion = cond.nombre;
    const te = parseFecha(f.fecha_emision);
    for (const t of cond.tramos) {
      const monto = f.saldo * t.porcentaje;
      const venc = te + t.dias * DIA;
      const efectiva = Math.max(venc, t0);
      const per = efectiva < p2 ? 'p1' : efectiva < p3 ? 'p2' : 'p3';
      fila[per] += monto;
      pc[per] += monto;
      tot[per] += monto;
      const fe = fmtFecha(efectiva);
      fila.cobros.push({ dias: t.dias, porcentaje: t.porcentaje, vencimiento: fmtFecha(venc), fecha_estimada: fe, vencida: venc < t0, monto: r2(monto), periodo: per });
      agenda.set(fe, (agenda.get(fe) || 0) + monto);
    }
    detalle.push(fila);
  }

  tot.control = r2(tot.saldo_total - tot.p1 - tot.p2 - tot.p3 - tot.sin_proyectar);
  if (Object.is(tot.control, -0)) tot.control = 0;
  for (const k of ['saldo_total', 'p1', 'p2', 'p3', 'sin_proyectar', 'excluido']) tot[k] = r2(tot[k]);

  const redondear = (o) => { for (const k of ['saldo', 'p1', 'p2', 'p3', 'sin_proyectar']) if (k in o) o[k] = r2(o[k]); return o; };
  for (const f of detalle) { f.p1 = r2(f.p1); f.p2 = r2(f.p2); f.p3 = r2(f.p3); }

  // Agenda agrupada por semana (lunes) para ver cuándo entra la plata
  const semanas = new Map();
  for (const [fe, monto] of agenda) {
    const t = parseFecha(fe);
    const dow = (new Date(t).getUTCDay() + 6) % 7; // lunes = 0
    const lunes = fmtFecha(t - dow * DIA);
    semanas.set(lunes, (semanas.get(lunes) || 0) + monto);
  }

  return {
    fecha,
    periodos: periodos(fecha),
    totales: tot,
    por_cliente: [...porCliente.values()].map(redondear).sort((a, b) => b.saldo - a.saldo),
    sin_condicion: [...sinCondicion.values()].map(redondear).sort((a, b) => b.saldo - a.saldo),
    agenda_diaria: [...agenda.entries()].sort().map(([fecha, monto]) => ({ fecha, monto: r2(monto) })),
    agenda_semanal: [...semanas.entries()].sort().map(([semana, monto]) => ({ semana, monto: r2(monto) })),
    facturas: detalle,
  };
}

const api = { proyectar, periodos, hoyArgentina, parseFecha, fmtFecha };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.Proyeccion = api;
})(typeof self !== 'undefined' ? self : this);
