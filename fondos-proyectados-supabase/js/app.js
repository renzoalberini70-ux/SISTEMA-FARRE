'use strict';
(() => {
  if (!window.Datos) return; // falta configurar Supabase (ver js/config.js)
  const D = window.Datos;
  const { proyectar, hoyArgentina } = window.Proyeccion;

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const $m = (n) => (n ? '$ ' + nf.format(n) : '–');
  const fLocal = (ts) => new Date(ts).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  const fAR = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
  const pctTxt = (p) => new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(p * 100) + '%';
  const lblPer = (p) => (p.hasta ? `${fAR(p.desde)} al ${fAR(p.hasta)}` : `${fAR(p.desde)} en adelante`);

  const state = { data: null, condiciones: [], clientes: [], imports: [], cacheFacturas: new Map(), view: 'resumen', iniciado: false };

  function toast(msg, err) {
    const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 4000);
  }
  const intentar = (fn) => async (...a) => { try { await fn(...a); } catch (e) { console.error(e); toast(e.message, true); } };

  // ---------- Sesión ----------
  function mostrarLogin(msg) {
    $('#app').hidden = true; $('#login').hidden = false;
    $('#noAutorizado').textContent = msg || ''; $('#noAutorizado').hidden = !msg;
  }
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const b = e.target.querySelector('button[type=submit]'); b.disabled = true;
    try { await D.login(fd.usuario.trim(), fd.clave); $('#loginError').hidden = true; await iniciar(); }
    catch (err) { $('#loginError').textContent = err.message; $('#loginError').hidden = false; }
    b.disabled = false;
  });
  $('#olvide').onclick = intentar(async () => {
    const email = $('#loginForm [name=usuario]').value.trim() || prompt('Tu email');
    if (!email) return;
    await D.recuperarClave(email);
    toast('Si el email está registrado, te llega un enlace para crear una nueva contraseña.');
  });
  $('#btnSalir').onclick = async () => { await D.logout().catch(() => {}); state.iniciado = false; mostrarLogin(); };
  $('#btnClave').onclick = intentar(async () => {
    const nueva = prompt('Nueva contraseña (mínimo 8 caracteres)'); if (nueva == null) return;
    if (nueva.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres');
    await D.cambiarClave(nueva); toast('Contraseña actualizada');
  });
  D.onAuth((evento) => {
    if (evento === 'PASSWORD_RECOVERY') {
      setTimeout(intentar(async () => {
        const nueva = prompt('Ingresá tu nueva contraseña (mínimo 8 caracteres)');
        if (!nueva || nueva.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres');
        await D.cambiarClave(nueva); toast('Contraseña actualizada'); iniciar();
      }), 300);
    }
    if (evento === 'SIGNED_OUT') { state.iniciado = false; mostrarLogin(); }
  });

  // ---------- Navegación ----------
  const titulos = { resumen: 'Resumen de fondos proyectados', facturas: 'Facturas con saldo', importar: 'Importar Excel', clientes: 'Clientes y forma de pago', condiciones: 'Calendario de pagos', exclusiones: 'Obras y canjes (no tener en cuenta)' };
  $('#nav').addEventListener('click', (e) => { const a = e.target.closest('a[data-view]'); if (a) ir(a.dataset.view); });
  function ir(v) {
    state.view = v;
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === v));
    $$('.view').forEach((s) => (s.hidden = s.id !== 'v-' + v));
    $('#titulo').textContent = titulos[v];
    $('.controls').style.visibility = ['resumen', 'facturas'].includes(v) ? 'visible' : 'hidden';
    ({ resumen: renderResumen, facturas: renderFacturas, importar: cargarImports, clientes: cargarClientes, condiciones: cargarCondiciones, exclusiones: cargarExclusiones })[v]();
    history.replaceState(null, '', '#' + v);
  }

  // ---------- Proyección (se calcula en el navegador) ----------
  async function cargarProyeccion() {
    const impId = Number($('#selImport').value) || null;
    const imp = state.imports.find((i) => i.id === impId) || null;
    let facturas = [];
    if (imp) {
      if (!state.cacheFacturas.has(imp.id)) state.cacheFacturas.set(imp.id, await D.facturas(imp.id));
      facturas = state.cacheFacturas.get(imp.id);
    }
    const maestros = await D.maestros();
    state.data = proyectar({ fecha: $('#fechaProy').value || hoyArgentina(), facturas, ...maestros });
    state.data.importacion = imp;
    const d = state.data; const av = $('#aviso');
    if (!imp) { av.innerHTML = 'Todavía no hay facturas cargadas. <button class="link" id="irImp">Importá el Excel exportado</button> para ver la proyección.'; av.hidden = false; $('#irImp').onclick = () => ir('importar'); }
    else if (d.totales.cant_sin_proyectar) { av.textContent = `Hay ${d.totales.cant_sin_proyectar} factura(s) por ${$m(d.totales.sin_proyectar)} de clientes sin forma de pago: no se incluyen en los períodos hasta que les asignes una.`; av.hidden = false; }
    else av.hidden = true;
  }
  const recargar = intentar(async () => { await cargarProyeccion(); if (state.view === 'resumen') renderResumen(); if (state.view === 'facturas') renderFacturas(); });
  $('#fechaProy').addEventListener('change', recargar);
  $('#selImport').addEventListener('change', recargar);

  function renderResumen() {
    const d = state.data; if (!d) return;
    const t = d.totales; const P = d.periodos;
    const tot = t.saldo_total || 1;
    $('#kpis').innerHTML = `
      <div class="kpi"><div class="lbl">Saldo total cuentas corrientes</div><div class="val">${$m(t.saldo_total)}</div>
        <div class="sub">${t.cant_ok} facturas a cobrar</div>
        <div class="stack">${P.map((p) => `<span style="width:${(t[p.clave] / tot) * 100}%;background:var(--${p.clave})"></span>`).join('')}</div></div>
      ${P.map((p, i) => `<div class="kpi ${p.clave}"><div class="lbl">Período ${i + 1}</div><div class="val">${$m(t[p.clave])}</div>
        <div class="sub">${lblPer(p)} · ${((t[p.clave] / tot) * 100).toFixed(1)}%</div></div>`).join('')}`;
    $('#kpis2').innerHTML = `
      <div class="kpi ${t.sin_proyectar ? 'warn' : ''}"><div class="lbl">Sin proyectar (revisar)</div><div class="val">${$m(t.sin_proyectar)}</div><div class="sub">${t.cant_sin_proyectar} facturas</div></div>
      <div class="kpi"><div class="lbl">Excluido obras / canjes</div><div class="val">${$m(t.excluido)}</div><div class="sub">${t.cant_excluidas} facturas</div></div>
      <div class="kpi"><div class="lbl">Facturas sin saldo descartadas</div><div class="val">${t.cant_sin_saldo}</div><div class="sub">${d.importacion ? 'Importación: ' + esc(d.importacion.archivo) : ''}</div></div>
      <div class="kpi ${Math.abs(t.control) < 1 ? 'ok' : 'bad'}"><div class="lbl">Control</div><div class="val">${Math.abs(t.control) < 1 ? 'OK' : $m(t.control)}</div><div class="sub">saldo − períodos − sin proyectar</div></div>`;

    const sem = d.agenda_semanal.slice(0, 16);
    const max = Math.max(1, ...sem.map((s) => s.monto));
    const perDe = (f) => (f < P[1].desde ? 'p1' : f < P[2].desde ? 'p2' : 'p3');
    $('#agenda').innerHTML = sem.length ? `
      <div class="legend">${P.map((p, i) => `<span><i style="background:var(--${p.clave})"></i>Período ${i + 1}</span>`).join('')}</div>
      ${sem.map((s, i) => `<div class="bar-row"><span>${i === 0 ? 'Hasta ' : 'Sem. '}${fAR(i === 0 ? addDays(s.semana, 6) : s.semana)}</span>
        <div class="bar ${perDe(s.semana)}" style="width:${(s.monto / max) * 100}%"></div><span class="num">${$m(s.monto)}</span></div>`).join('')}
      ${d.agenda_semanal.length > 16 ? `<p class="muted">… y ${d.agenda_semanal.length - 16} semanas más (ver exportación a Excel).</p>` : ''}
      <p class="muted">La primera barra incluye todo lo vencido, que se estima cobrar desde la fecha de proyección.</p>` : '<p class="muted">Sin datos.</p>';

    $('#cardSinCond').hidden = !d.sin_condicion.length;
    if (d.sin_condicion.length) {
      $('#sinCond').innerHTML = `<table><thead><tr><th>Cliente</th><th class="num">Saldo</th><th>Asignar forma de pago</th></tr></thead><tbody>
        ${d.sin_condicion.map((c) => `<tr><td><b>${esc(c.razon_social)}</b><div class="muted">Cód. ${esc(c.codigo)} · ${c.facturas} fact.</div></td>
          <td class="num">${$m(c.saldo)}</td>
          <td><select data-asignar="${esc(c.codigo)}" data-nombre="${esc(c.razon_social)}">${opcionesCond(null)}</select></td></tr>`).join('')}
      </tbody></table>`;
      $$('#sinCond select').forEach((s) => (s.onchange = intentar(async () => {
        if (!s.value) return;
        await D.guardarCliente(s.dataset.asignar, s.dataset.nombre, Number(s.value));
        toast('Forma de pago asignada'); await recargar();
      })));
    }
    renderPorCliente();
  }
  function addDays(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }

  function renderPorCliente() {
    const d = state.data; if (!d) return;
    const q = $('#buscaCli').value.trim().toLowerCase();
    const rows = d.por_cliente.filter((c) => !q || (c.razon_social || '').toLowerCase().includes(q) || c.codigo.includes(q));
    const P = d.periodos;
    const sum = (k) => rows.reduce((a, c) => a + c[k], 0);
    $('#tPorCliente').innerHTML = `<thead><tr><th>Cliente</th><th>Forma de pago</th><th class="num">Fact.</th><th class="num">Saldo</th>
      ${P.map((p) => `<th class="num">${lblPer(p)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((c) => `<tr class="clickable" data-cli="${esc(c.codigo)}"><td><b>${esc(c.razon_social)}</b> <span class="muted">${esc(c.codigo)}</span></td>
        <td>${c.condicion ? esc(c.condicion) : '<span class="pill REVISAR">Sin forma de pago</span>'}</td><td class="num">${c.facturas}</td>
        <td class="num">${$m(c.saldo)}</td>${P.map((p) => `<td class="num">${$m(c[p.clave])}</td>`).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="2">Total (${rows.length} clientes)</td><td class="num">${rows.reduce((a, c) => a + c.facturas, 0)}</td><td class="num">${$m(sum('saldo'))}</td>
        ${P.map((p) => `<td class="num">${$m(sum(p.clave))}</td>`).join('')}</tr></tfoot>`;
    $$('#tPorCliente tr[data-cli]').forEach((tr) => (tr.onclick = () => { $('#buscaFac').value = tr.dataset.cli; $('#filtroEstado').value = ''; ir('facturas'); }));
  }
  $('#buscaCli').addEventListener('input', renderPorCliente);

  // ---------- Facturas ----------
  function renderFacturas() {
    const d = state.data; if (!d) return;
    const q = $('#buscaFac').value.trim().toLowerCase();
    const est = $('#filtroEstado').value;
    const rows = d.facturas.filter((f) => (!est || f.estado === est) &&
      (!q || (f.razon_social || '').toLowerCase().includes(q) || String(f.cliente_codigo) === q || `${f.pto_vta}-${f.nro}`.includes(q) || String(f.nro || '').includes(q)));
    const P = d.periodos; const LIM = 1500;
    $('#cuentaFac').textContent = `${rows.length} facturas · saldo ${$m(rows.reduce((a, f) => a + f.saldo, 0))}`;
    $('#tFacturas').innerHTML = `<thead><tr><th>Comprobante</th><th>Emisión</th><th>Cliente</th><th>Forma de pago</th><th class="num">Monto</th><th class="num">Saldo</th>
      ${P.map((p, i) => `<th class="num" title="${lblPer(p)}">Período ${i + 1}</th>`).join('')}<th>Estado</th></tr></thead>
      <tbody>${rows.slice(0, LIM).map((f) => `<tr class="clickable" data-id="${f.id}">
        <td>${esc(f.letra || '')} ${esc(f.pto_vta || '')}-${esc(f.nro || '')}</td><td>${fAR(f.fecha_emision)}</td>
        <td>${esc(f.razon_social)} <span class="muted">${esc(f.cliente_codigo)}</span></td>
        <td>${esc(f.condicion || f.motivo || '')}</td><td class="num">${$m(f.monto)}</td><td class="num">${$m(f.saldo)}</td>
        ${P.map((p) => `<td class="num">${$m(f[p.clave])}</td>`).join('')}
        <td><span class="pill ${f.estado.split(' ')[0]}">${esc(f.estado)}</span></td></tr>`).join('')}
        ${rows.length > LIM ? `<tr><td colspan="10" class="muted">Mostrando ${LIM} de ${rows.length}. Usá el buscador o exportá a Excel.</td></tr>` : ''}</tbody>`;
    $$('#tFacturas tr[data-id]').forEach((tr) => (tr.onclick = () => {
      const sig = tr.nextElementSibling;
      if (sig && sig.classList.contains('detalle')) return sig.remove();
      const f = d.facturas.find((x) => String(x.id) === tr.dataset.id);
      const det = document.createElement('tr'); det.className = 'detalle';
      det.innerHTML = `<td colspan="10">${f.cobros.length ? '<b>Fechas estimadas de cobro:</b> ' + f.cobros.map((c) =>
        `<span class="cobro ${c.vencida ? 'vencida' : ''}" title="Vence ${fAR(c.vencimiento)}">${fAR(c.fecha_estimada)} · ${pctTxt(c.porcentaje)} · ${$m(c.monto)}${c.vencida ? ' (vencida el ' + fAR(c.vencimiento) + ')' : ''}</span>`).join('')
        : esc(f.motivo || 'No se proyecta')}${f.vendedor ? `<span class="muted"> · Vendedor: ${esc(f.vendedor)}</span>` : ''}</td>`;
      tr.after(det);
    }));
  }
  $('#buscaFac').addEventListener('input', renderFacturas);
  $('#filtroEstado').addEventListener('change', renderFacturas);

  // ---------- Exportar a Excel (en el navegador) ----------
  $('#btnExportar').onclick = intentar(() => {
    const d = state.data; if (!d) return;
    const X = window.XLSX; const P = d.periodos;
    const money = '#,##0.00;[Red]-#,##0.00;-';
    const hoja = (filas, anchos, colsMoneda = [], colsFecha = []) => {
      const ws = X.utils.aoa_to_sheet(filas);
      ws['!cols'] = anchos.map((w) => ({ wch: w }));
      const rango = X.utils.decode_range(ws['!ref']);
      for (let r = 1; r <= rango.e.r; r++) {
        for (const c of colsMoneda) { const cell = ws[X.utils.encode_cell({ r, c })]; if (cell && cell.t === 'n') cell.z = money; }
        for (const c of colsFecha) { const cell = ws[X.utils.encode_cell({ r, c })]; if (cell) cell.z = 'dd/mm/yyyy'; }
      }
      ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: rango.e.c } }) };
      return ws;
    };
    const fecha = (iso) => Date.parse(iso + 'T00:00:00Z') / 864e5 + 25569; // número de serie de Excel
    const wb = X.utils.book_new();
    const t = d.totales;
    X.utils.book_append_sheet(wb, hoja([
      ['Concepto', 'Importe'], ['Fecha de proyección', fAR(d.fecha)], ['Saldo total cuentas corrientes', t.saldo_total],
      ...P.map((p) => [`Fondos ${lblPer(p)}`, t[p.clave]]),
      ['Saldo sin proyectar (revisar)', t.sin_proyectar], ['Excluido (obras / canjes)', t.excluido], ['Control (debe dar 0)', t.control],
    ], [44, 22], [1]), 'Resumen');
    X.utils.book_append_sheet(wb, hoja([
      ['Pto. vta.', 'Nro. Cpr.', 'Fecha emisión', 'Monto', 'Saldo', 'Cód. Cliente', 'Razón social', 'Estado', 'Forma de pago', ...P.map(lblPer), 'Fechas estimadas de cobro'],
      ...d.facturas.map((f) => [f.pto_vta, f.nro, fecha(f.fecha_emision), f.monto, f.saldo, f.cliente_codigo, f.razon_social, f.estado, f.condicion || f.motivo || '',
        f.p1, f.p2, f.p3, f.cobros.map((c) => `${fAR(c.fecha_estimada)}: ${nf.format(c.monto)}`).join(' | ')]),
    ], [9, 11, 13, 16, 16, 12, 40, 12, 28, 24, 24, 24, 50], [3, 4, 9, 10, 11], [2]), 'Facturas con saldo');
    X.utils.book_append_sheet(wb, hoja([
      ['Cód. Cliente', 'Razón social', 'Forma de pago', 'Facturas', 'Saldo', ...P.map(lblPer), 'Sin proyectar'],
      ...d.por_cliente.map((c) => [c.codigo, c.razon_social, c.condicion || 'SIN FORMA DE PAGO', c.facturas, c.saldo, c.p1, c.p2, c.p3, c.sin_proyectar]),
    ], [12, 40, 28, 10, 18, 24, 24, 24, 16], [4, 5, 6, 7, 8]), 'Por cliente');
    X.utils.book_append_sheet(wb, hoja([
      ['Fecha estimada', 'Importe'], ...d.agenda_diaria.map((a) => [fecha(a.fecha), a.monto]),
    ], [16, 20], [1], [0]), 'Agenda de cobros');
    X.writeFile(wb, `fondos_proyectados_${d.fecha}.xlsx`);
  });

  // ---------- Importar ----------
  async function cargarSelImports(seleccion) {
    state.imports = await D.importaciones();
    $('#selImport').innerHTML = state.imports.length
      ? state.imports.map((i, k) => `<option value="${i.id}">${k === 0 ? 'Última: ' : ''}${esc(i.archivo)} (${fLocal(i.fecha)})</option>`).join('')
      : '<option value="">Sin importaciones</option>';
    if (seleccion && state.imports.some((i) => i.id === Number(seleccion))) $('#selImport').value = seleccion;
  }
  const cargarImports = intentar(async () => {
    await cargarSelImports($('#selImport').value);
    $('#tImports').innerHTML = `<thead><tr><th>Fecha</th><th>Archivo</th><th>Usuario</th><th class="num">Filas</th><th></th></tr></thead>
      <tbody>${state.imports.map((i) => `<tr><td>${fLocal(i.fecha)}</td><td>${esc(i.archivo)}</td><td>${esc(i.usuario)}</td><td class="num">${i.filas}</td>
        <td><button class="btn sm" data-ver="${i.id}">Ver</button> <button class="btn sm danger" data-del="${i.id}">Borrar</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Sin importaciones.</td></tr>'}</tbody>`;
    $$('#tImports [data-ver]').forEach((b) => (b.onclick = intentar(async () => { $('#selImport').value = b.dataset.ver; await cargarProyeccion(); ir('resumen'); })));
    $$('#tImports [data-del]').forEach((b) => (b.onclick = intentar(async () => {
      if (!confirm('¿Borrar esta importación y sus facturas?')) return;
      await D.borrarImportacion(Number(b.dataset.del)); state.cacheFacturas.delete(Number(b.dataset.del));
      await cargarSelImports(); await cargarProyeccion(); cargarImports();
    })));
  });
  async function subir(file) {
    if (!file) return;
    const res = $('#resImport');
    try {
      if (!/\.xlsx?$/i.test(file.name)) throw new Error('El archivo tiene que ser Excel (.xlsx o .xls).');
      res.innerHTML = '<p class="muted">Leyendo el archivo…</p>';
      const { hoja, facturas, errores } = window.Importar.leerExcel(await file.arrayBuffer());
      if (!facturas.length) throw new Error('El archivo no tiene facturas para importar.');
      res.innerHTML = `<p class="muted">Guardando ${facturas.length} facturas…</p>`;
      const id = await D.importar(file.name, facturas);
      const t = proyectar({ fecha: hoyArgentina(), facturas, ...(await D.maestros()) }).totales;
      res.innerHTML = `<div class="result"><b>Importación correcta</b> — hoja "${esc(hoja)}", ${facturas.length} filas leídas.<br>
        A cobrar: <b>${t.cant_ok}</b> facturas por <b>${$m(t.saldo_total)}</b> · Excluidas obras/canjes: <b>${t.cant_excluidas}</b> · Sin saldo: <b>${t.cant_sin_saldo}</b>
        ${t.cant_sin_proyectar ? `<br>⚠ ${t.cant_sin_proyectar} facturas de clientes sin forma de pago (${$m(t.sin_proyectar)}).` : ''}
        ${errores.length ? `<br>⚠ ${errores.length} filas con datos incompletos se ignoraron: ${errores.slice(0, 5).map(esc).join('; ')}` : ''}
        <br><button class="btn primary sm" id="verRes" style="margin-top:8px">Ver resumen</button></div>`;
      await cargarSelImports(id); await cargarProyeccion(); cargarImports();
      $('#verRes').onclick = () => ir('resumen');
    } catch (e) { console.error(e); res.innerHTML = `<div class="result err">${esc(e.message)}</div>`; }
    $('#archivo').value = '';
  }
  $('#archivo').accept = '.xlsx,.xls';
  $('#archivo').addEventListener('change', (e) => subir(e.target.files[0]));
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => subir(e.dataTransfer.files[0]));

  // ---------- Condiciones ----------
  function opcionesCond(sel) {
    return `<option value="">— Sin forma de pago —</option>` + state.condiciones.map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('');
  }
  async function traerCondiciones() { state.condiciones = await D.condiciones(); $$('.selCond').forEach((s) => (s.innerHTML = opcionesCond(null))); }
  const descTramos = (tr) => tr.map((t) => `${pctTxt(t.porcentaje)} a ${t.dias} días`).join(' + ');
  const cargarCondiciones = intentar(async () => {
    await traerCondiciones();
    $('#tCond').innerHTML = `<thead><tr><th>Condición</th><th>Tramos</th><th class="num">Clientes</th><th></th></tr></thead>
      <tbody>${state.condiciones.map((c) => `<tr><td><b>${esc(c.nombre)}</b></td><td>${descTramos(c.tramos)}</td><td class="num">${c.clientes}</td>
        <td><button class="btn sm" data-edit="${c.id}">Editar</button> <button class="btn sm danger" data-del="${c.id}">Borrar</button></td></tr>`).join('')}</tbody>`;
    $$('#tCond [data-edit]').forEach((b) => (b.onclick = () => editarCond(state.condiciones.find((c) => c.id === Number(b.dataset.edit)))));
    $$('#tCond [data-del]').forEach((b) => (b.onclick = intentar(async () => {
      if (!confirm('¿Borrar esta condición?')) return;
      await D.borrarCondicion(Number(b.dataset.del)); toast('Condición borrada'); cargarCondiciones();
    })));
    if (!$('#tramosBody').children.length) editarCond(null);
  });
  function filaTramo(dias = '', pct = '') {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input type="number" min="0" step="1" class="t-dias" value="${dias}" required></td>
      <td><input type="number" min="0.0001" max="100" step="any" class="t-pct" value="${pct}" required></td>
      <td><button type="button" class="btn sm danger">✕</button></td>`;
    tr.querySelector('button').onclick = () => tr.remove();
    $('#tramosBody').append(tr);
  }
  function editarCond(c) {
    const f = $('#fCond');
    f.id.value = c ? c.id : ''; f.nombre.value = c ? c.nombre : '';
    $('#tramosBody').innerHTML = '';
    (c ? c.tramos : [{ dias: '', porcentaje: 1 }]).forEach((t) => filaTramo(t.dias, +(t.porcentaje * 100).toFixed(4)));
    $('#tituloCond').textContent = c ? 'Editar condición: ' + c.nombre : 'Nueva condición de pago';
    $('#cancelCond').hidden = !c;
    if (c) f.scrollIntoView({ behavior: 'smooth' });
  }
  $('#addTramo').onclick = () => filaTramo();
  $('#cancelCond').onclick = () => editarCond(null);
  $('#iguales').onclick = () => { const p = $$('.t-pct'); p.forEach((i) => (i.value = +(100 / p.length).toFixed(4))); };
  $('#fCond').addEventListener('submit', intentar(async (e) => {
    e.preventDefault();
    const f = e.target;
    const tramos = $$('#tramosBody tr').map((tr) => ({ dias: Number($('.t-dias', tr).value), porcentaje: Number($('.t-pct', tr).value) / 100 }));
    await D.guardarCondicion(f.id.value ? Number(f.id.value) : null, f.nombre.value, tramos);
    toast('Condición guardada'); editarCond(null); cargarCondiciones(); cargarProyeccion();
  }));

  // ---------- Clientes ----------
  const cargarClientes = intentar(async () => {
    await traerCondiciones();
    state.clientes = await D.clientes();
    renderClientes();
  });
  function renderClientes() {
    const q = $('#buscaClientes').value.trim().toLowerCase();
    const cargados = new Set(state.clientes.map((c) => c.codigo));
    const faltantes = (state.data?.sin_condicion || []).filter((c) => !cargados.has(c.codigo)).map((c) => ({ codigo: c.codigo, razon_social: c.razon_social, condicion_id: null, nuevo: true }));
    const rows = [...faltantes, ...state.clientes].filter((c) => !q || (c.razon_social || '').toLowerCase().includes(q) || c.codigo.includes(q));
    $('#tClientes').innerHTML = `<thead><tr><th>Código</th><th>Razón social</th><th>Forma de pago</th><th></th></tr></thead>
      <tbody>${rows.map((c) => `<tr><td>${esc(c.codigo)}</td><td>${esc(c.razon_social)} ${c.nuevo ? '<span class="pill REVISAR">En facturas, sin cargar</span>' : ''}</td>
        <td><select data-cli="${esc(c.codigo)}" data-nombre="${esc(c.razon_social)}">${opcionesCond(c.condicion_id)}</select></td>
        <td>${c.nuevo ? '' : `<button class="btn sm danger" data-del="${esc(c.codigo)}">Borrar</button>`}</td></tr>`).join('')}</tbody>`;
    $$('#tClientes select').forEach((s) => (s.onchange = intentar(async () => {
      await D.guardarCliente(s.dataset.cli, s.dataset.nombre, s.value ? Number(s.value) : null);
      toast('Forma de pago actualizada'); state.clientes = await D.clientes(); cargarProyeccion();
    })));
    $$('#tClientes [data-del]').forEach((b) => (b.onclick = intentar(async () => {
      if (!confirm('¿Borrar el cliente ' + b.dataset.del + '?')) return;
      await D.borrarCliente(b.dataset.del); cargarClientes(); cargarProyeccion();
    })));
  }
  $('#buscaClientes').addEventListener('input', renderClientes);
  $('#fCliente').addEventListener('submit', intentar(async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    await D.guardarCliente(fd.codigo, fd.razon_social, fd.condicion_id ? Number(fd.condicion_id) : null);
    e.target.reset(); toast('Cliente guardado'); cargarClientes(); cargarProyeccion();
  }));

  // ---------- Exclusiones ----------
  const cargarExclusiones = intentar(async () => {
    const ex = await D.exclusiones();
    $('#tExcl').innerHTML = `<thead><tr><th>Código</th><th>Cliente</th><th>Motivo</th><th></th></tr></thead>
      <tbody>${ex.map((e) => `<tr><td>${esc(e.codigo)}</td><td>${esc(e.razon_social || '')}</td><td>${esc(e.motivo)}</td>
        <td><button class="btn sm danger" data-del="${esc(e.codigo)}">Quitar</button></td></tr>`).join('')}</tbody>`;
    $$('#tExcl [data-del]').forEach((b) => (b.onclick = intentar(async () => {
      await D.borrarExclusion(b.dataset.del); toast('Exclusión quitada'); cargarExclusiones(); cargarProyeccion();
    })));
  });
  $('#fExcl').addEventListener('submit', intentar(async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    await D.guardarExclusion(fd.codigo, fd.motivo);
    e.target.reset(); toast('Cliente excluido'); cargarExclusiones(); cargarProyeccion();
  }));

  // ---------- Inicio ----------
  async function iniciar() {
    const u = await D.usuario();
    if (!u) return mostrarLogin();
    if (!(await D.autorizado().catch(() => false))) {
      await D.logout();
      return mostrarLogin(`El usuario ${u.email} no está autorizado. Pedile al administrador que lo agregue en la tabla usuarios_autorizados.`);
    }
    if (state.iniciado) return;
    state.iniciado = true;
    $('#usuarioActual').textContent = u.email;
    if (!$('#fechaProy').value) $('#fechaProy').value = hoyArgentina();
    $('#login').hidden = true; $('#app').hidden = false;
    try {
      await traerCondiciones();
      await cargarSelImports();
      await cargarProyeccion();
    } catch (e) { toast(e.message, true); }
    const v = location.hash.slice(1);
    ir(titulos[v] ? v : 'resumen');
  }
  iniciar().catch((e) => { console.error(e); mostrarLogin(e.message); });
})();
