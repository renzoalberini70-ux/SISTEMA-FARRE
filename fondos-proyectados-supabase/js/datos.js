/* Capa de datos: todas las lecturas y escrituras contra Supabase. */
(function (root) {
  'use strict';
  const cfg = root.CONFIG || {};
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_URL.includes('TU-PROYECTO')) {
    root.Datos = null;
    document.addEventListener('DOMContentLoaded', () => {
      document.body.innerHTML = '<div style="font-family:Arial;padding:40px;max-width:640px"><h2>Falta configurar Supabase</h2>' +
        '<p>Completá <code>SUPABASE_URL</code> y <code>SUPABASE_ANON_KEY</code> en el archivo <code>js/config.js</code>. Ver README.</p></div>';
    });
    return;
  }
  const sb = root.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);

  // Traduce errores de Postgres/Supabase a mensajes claros
  function error(e) {
    if (!e) return null;
    const msg = e.message || String(e);
    if (e.code === '23503') return new Error('No se puede borrar: hay clientes que usan esta condición. Cambiales la forma de pago primero.');
    if (e.code === '23505') return new Error('Ya existe un registro con ese código o nombre.');
    if (e.code === '42501' || /row-level security/i.test(msg)) return new Error('Tu usuario no está autorizado para usar el sistema.');
    if (/Invalid login credentials/i.test(msg)) return new Error('Email o contraseña incorrectos');
    return new Error(msg);
  }
  const ok = ({ data, error: e }) => { if (e) throw error(e); return data; };

  // Supabase devuelve como máximo 1000 filas por consulta: paginamos
  async function todas(tabla, columnas, filtro, orden = 'id') {
    const out = []; const N = 1000;
    for (let desde = 0; ; desde += N) {
      let q = sb.from(tabla).select(columnas).order(orden).range(desde, desde + N - 1);
      if (filtro) q = filtro(q);
      const data = ok(await q);
      out.push(...data);
      if (data.length < N) return out;
    }
  }

  const D = {
    // ---- Sesión ----
    async login(email, clave) { ok(await sb.auth.signInWithPassword({ email, password: clave })); },
    async logout() { await sb.auth.signOut(); },
    async usuario() { const { data } = await sb.auth.getSession(); return data.session ? data.session.user : null; },
    async autorizado() { return ok(await sb.rpc('es_autorizado')); },
    async cambiarClave(nueva) { ok(await sb.auth.updateUser({ password: nueva })); },
    async recuperarClave(email) { ok(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname })); },
    onAuth(fn) { sb.auth.onAuthStateChange(fn); },

    // ---- Datos maestros ----
    async condiciones() {
      const [conds, tramos, clientes] = await Promise.all([
        todas('condiciones', 'id, nombre'),
        todas('tramos', 'condicion_id, dias, porcentaje', null, 'dias'),
        todas('clientes', 'condicion_id', null, 'codigo'),
      ]);
      return conds.map((c) => ({
        ...c,
        tramos: tramos.filter((t) => t.condicion_id === c.id).map(({ dias, porcentaje }) => ({ dias, porcentaje })),
        clientes: clientes.filter((x) => x.condicion_id === c.id).length,
      })).sort((a, b) => a.nombre.localeCompare(b.nombre));
    },
    async clientes() {
      const [cl, conds] = await Promise.all([todas('clientes', 'codigo, razon_social, condicion_id', null, 'codigo'), todas('condiciones', 'id, nombre')]);
      const n = new Map(conds.map((c) => [c.id, c.nombre]));
      return cl.map((c) => ({ ...c, condicion: n.get(c.condicion_id) || null })).sort((a, b) => (a.razon_social || '').localeCompare(b.razon_social || ''));
    },
    async exclusiones() {
      const [ex, cl] = await Promise.all([todas('exclusiones', 'codigo, motivo', null, 'codigo'), todas('clientes', 'codigo, razon_social', null, 'codigo')]);
      const n = new Map(cl.map((c) => [c.codigo, c.razon_social]));
      return ex.map((e) => ({ ...e, razon_social: n.get(e.codigo) || null })).sort((a, b) => a.motivo.localeCompare(b.motivo) || a.codigo.localeCompare(b.codigo));
    },
    /** Maps listos para Proyeccion.proyectar */
    async maestros() {
      const [conds, tramos, clientes, excl] = await Promise.all([
        todas('condiciones', 'id, nombre'),
        todas('tramos', 'condicion_id, dias, porcentaje', null, 'dias'),
        todas('clientes', 'codigo, razon_social, condicion_id', null, 'codigo'),
        todas('exclusiones', 'codigo, motivo', null, 'codigo'),
      ]);
      const condiciones = new Map(conds.map((c) => [c.id, { nombre: c.nombre, tramos: [] }]));
      for (const t of tramos) condiciones.get(t.condicion_id)?.tramos.push({ dias: t.dias, porcentaje: t.porcentaje });
      return {
        condiciones,
        clientes: new Map(clientes.map((c) => [c.codigo, c])),
        exclusiones: new Map(excl.map((e) => [e.codigo, e.motivo])),
      };
    },

    async guardarCondicion(id, nombre, tramos) { return ok(await sb.rpc('guardar_condicion', { p_id: id || null, p_nombre: nombre, p_tramos: tramos })); },
    async borrarCondicion(id) { ok(await sb.from('condiciones').delete().eq('id', id)); },
    async guardarCliente(codigo, razon_social, condicion_id) {
      ok(await sb.from('clientes').upsert({ codigo: String(codigo).trim(), razon_social: razon_social || null, condicion_id: condicion_id || null }, { onConflict: 'codigo' }));
    },
    async borrarCliente(codigo) { ok(await sb.from('clientes').delete().eq('codigo', codigo)); },
    async guardarExclusion(codigo, motivo) { ok(await sb.from('exclusiones').upsert({ codigo: String(codigo).trim(), motivo: motivo.trim() }, { onConflict: 'codigo' })); },
    async borrarExclusion(codigo) { ok(await sb.from('exclusiones').delete().eq('codigo', codigo)); },

    // ---- Importaciones y facturas ----
    async importaciones() { return ok(await sb.from('importaciones').select('*').order('id', { ascending: false })); },
    async facturas(importacionId) {
      const f = await todas('facturas', '*', (q) => q.eq('importacion_id', importacionId));
      return f.sort((a, b) => (a.razon_social || '').localeCompare(b.razon_social || '') || a.fecha_emision.localeCompare(b.fecha_emision));
    },
    async importar(archivo, facturas) { return ok(await sb.rpc('importar_facturas', { p_archivo: archivo, p_facturas: facturas })); },
    async borrarImportacion(id) { ok(await sb.from('importaciones').delete().eq('id', id)); },
  };
  root.Datos = D;
})(typeof self !== 'undefined' ? self : this);
