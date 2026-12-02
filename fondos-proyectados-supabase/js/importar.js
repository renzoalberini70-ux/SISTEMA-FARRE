/* Lee en el navegador el Excel exportado del sistema de gestión (mismas columnas que la
 * "HOJA DE TRABAJO"). Busca la fila de encabezados automáticamente, así sirve tanto para la
 * exportación cruda como para la planilla completa. Usa SheetJS (window.XLSX). */
(function (root) {
  'use strict';

  const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const COLUMNAS = {
    comprobante: ['comprobante'],
    pto_vta: ['ptovta', 'puntodeventa', 'ptoventa'],
    nro: ['nrocpr', 'nrocomprobante', 'numero', 'nro'],
    letra: ['letracpr', 'letra'],
    fecha_emision: ['fechaemision', 'fecha', 'fechadeemision'],
    monto: ['monto', 'importe', 'total'],
    saldo: ['saldo'],
    cliente_codigo: ['codcliente', 'codigocliente', 'codigo', 'cliente'],
    razon_social: ['razonsocial'],
    vendedor: ['empleado', 'vendedor'],
  };
  const OBLIGATORIAS = ['fecha_emision', 'saldo', 'cliente_codigo'];

  function aFecha(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())).toISOString().slice(0, 10);
    if (typeof v === 'number') { // número de serie de Excel
      return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/); // dd/mm/aaaa
    if (m) {
      const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      return new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[1]))).toISOString().slice(0, 10);
    }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  }

  function aNumero(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return v;
    let s = String(v).trim().replace(/\$/g, '').replace(/\s/g, '');
    if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); // 1.234.567,89
    else s = s.replace(/,/g, '');
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function aCodigo(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return String(Math.round(v));
    return String(v).trim().replace(/\.0+$/, '');
  }
  const txt = (v) => (v == null || v === '' ? null : String(v).trim());

  function buscarEncabezados(filas) {
    for (let r = 0; r < Math.min(filas.length, 15); r++) {
      const mapa = {};
      (filas[r] || []).forEach((celda, col) => {
        const h = norm(celda);
        for (const [campo, alias] of Object.entries(COLUMNAS)) {
          if (mapa[campo] == null && alias.includes(h)) mapa[campo] = col;
        }
      });
      if (OBLIGATORIAS.every((c) => mapa[c] != null)) return { fila: r, mapa };
    }
    return null;
  }

  /** @param {ArrayBuffer} buffer  @returns {{hoja, facturas, errores}} */
  function leerExcel(buffer) {
    const XLSX = root.XLSX;
    const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
    const nombres = [...wb.SheetNames].sort((a, b) => (norm(b) === 'hojadetrabajo') - (norm(a) === 'hojadetrabajo'));
    for (const nombre of nombres) {
      const filas = XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, raw: true, defval: null, blankrows: false });
      const enc = buscarEncabezados(filas);
      if (!enc) continue;
      const facturas = [];
      const errores = [];
      for (let r = enc.fila + 1; r < filas.length; r++) {
        const fila = filas[r] || [];
        const get = (campo) => (enc.mapa[campo] != null ? fila[enc.mapa[campo]] : null);
        const codigo = aCodigo(get('cliente_codigo'));
        const saldoRaw = get('saldo');
        if (!codigo && (saldoRaw == null || saldoRaw === '')) continue; // fila vacía
        const fecha = aFecha(get('fecha_emision'));
        const saldo = aNumero(saldoRaw);
        if (!codigo || !fecha || saldo == null) { errores.push(`Fila ${r + 1}: datos incompletos (código, fecha o saldo)`); continue; }
        facturas.push({
          comprobante: txt(get('comprobante')), pto_vta: txt(get('pto_vta')), nro: txt(get('nro')), letra: txt(get('letra')),
          fecha_emision: fecha, monto: aNumero(get('monto')), saldo, cliente_codigo: codigo,
          razon_social: txt(get('razon_social')), vendedor: txt(get('vendedor')),
        });
      }
      return { hoja: nombre, facturas, errores };
    }
    throw new Error('No encontré las columnas "Fecha emisión", "Saldo" y "Cód. Cliente" en el archivo. Verificá que sea la exportación de facturas con saldo.');
  }

  root.Importar = { leerExcel, aFecha, aNumero };
})(typeof self !== 'undefined' ? self : this);
