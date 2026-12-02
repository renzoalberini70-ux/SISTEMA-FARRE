# Fondos Proyectados · versión Supabase

Sistema web para proyectar la cobranza de cuentas corrientes, basado en la planilla
`Fondos_Reales_Estimativos_Proyectados.xlsx` y con sus mismas reglas.

- **Base de datos y login:** Supabase (Postgres + Auth). Permisos con RLS: solo entran
  los emails autorizados.
- **Web:** archivos estáticos (HTML/CSS/JS), sin compilar y sin servidor propio. Se puede subir a
  Vercel, Netlify, Cloudflare Pages, GitHub Pages o cualquier hosting.
- **Excel:** se lee en el navegador con SheetJS. Acepta .xlsx y .xls. Los cálculos también
  corren en el navegador.

| Planilla Excel       | En el sistema                 | Tabla en Supabase              |
|----------------------|-------------------------------|--------------------------------|
| HOJA DE TRABAJO      | Importar Excel                | `importaciones`, `facturas`    |
| NO TENER EN CUENTA   | Obras y canjes                | `exclusiones`                  |
| forma de pago real   | Clientes y forma de pago      | `clientes`                     |
| CALENDARIO DE PAGOS  | Calendario de pagos           | `condiciones`, `tramos`        |
| facturas con saldo   | Facturas con saldo            | (se calcula)                   |
| Resumen              | Resumen                       | (se calcula)                   |

---

## Instalación (15 minutos)

### 1. Crear el proyecto en Supabase
En [supabase.com](https://supabase.com) creá un proyecto nuevo (la región São Paulo es la más
cercana a Argentina).

### 2. Crear las tablas
Andá a **SQL Editor → New query**, pegá el contenido de
`supabase/migrations/20261113000000_fondos_proyectados.sql` y tocá **Run**.

### 3. Cargar los datos de la planilla
En otra query, pegá `supabase/seed.sql` y tocá **Run**. Esto carga 12 condiciones de pago,
205 clientes con su forma de pago y 34 clientes de obras y canjes.

### 4. Crear los usuarios
1. **Authentication → Users → Add user → Create new user**: email y contraseña, con
   "Auto Confirm User" tildado.
2. Autorizá ese email en el SQL Editor:
   ```sql
   insert into public.usuarios_autorizados (email, nombre)
   values ('renzo@softech.ar', 'Renzo');
   ```
3. **Recomendado:** en **Authentication → Sign In / Providers → Email**, desactivá
   **"Allow new users to sign up"**. Así nadie puede crearse una cuenta desde afuera.
   Igual, aunque alguien se registre, si su email no está en `usuarios_autorizados` no ve ni
   modifica nada (lo bloquean las políticas RLS).

Para quitarle el acceso a alguien: `delete from public.usuarios_autorizados where email = '...';`

### 5. Configurar la web
En **Project Settings → API** (o el botón **Connect**) copiá la **Project URL** y la
**anon / publishable key** en `js/config.js`:

```js
window.CONFIG = {
  SUPABASE_URL: 'https://abcdefgh.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOi...',
};
```

La anon key está pensada para ir en el navegador: la seguridad la dan las políticas RLS.
**Nunca pongas la `service_role` / secret key en la web.**

### 6. Publicar la web
Es una carpeta de archivos estáticos. Algunas opciones:

- **Netlify:** arrastrá la carpeta a [app.netlify.com/drop](https://app.netlify.com/drop).
- **Vercel:** `npx vercel` dentro de la carpeta (o importar el repo desde GitHub).
- **Hosting propio / cPanel:** subí los archivos a `public_html` o a una subcarpeta.
- **Probar en tu compu:** `npx serve .` y abrí `http://localhost:3000`.

### 7. Configurar las URLs en Supabase
En **Authentication → URL Configuration**, poné la URL donde publicaste la web en
**Site URL** (por ejemplo `https://fondos.softech.ar`). Sin esto no funciona el
"Olvidé mi contraseña".

---

## Cómo se usa

1. **Importar Excel:** subí el archivo exportado del sistema de gestión, con las mismas
   columnas que pegabas en la HOJA DE TRABAJO. También se puede subir la planilla completa:
   el sistema usa la hoja "HOJA DE TRABAJO". Solo necesita las columnas *Fecha emisión*,
   *Saldo* y *Cód. Cliente*; además lee *Pto. vta.*, *Nro. Cpr.*, *Monto*, *Razón social*
   y *Empleado*.
2. El sistema descarta solo las facturas con saldo 0 y las de clientes de **obras y canjes**,
   así que ya no hace falta filtrar ni borrar a mano.
3. Cada saldo se reparte según la forma de pago del cliente y los tramos del calendario
   (días desde la factura y % del saldo). Si un tramo ya venció, se estima cobrarlo desde la
   fecha de proyección.
4. El **Resumen** muestra los 3 períodos, igual que la planilla:
   - Período 1: de la fecha de proyección al día 10 del mes siguiente.
   - Período 2: del día 11 del mes siguiente al día 10 del otro mes.
   - Período 3: del día 11 de ese mes en adelante.

   También muestra lo que entra por semana, los fondos por cliente y el control.
5. Los clientes **sin forma de pago** aparecen en el Resumen para asignársela en el momento.
6. **Exportar a Excel** descarga Resumen, Facturas, Por cliente y Agenda de cobros.

Cada importación queda guardada en el historial; desde el selector de arriba se puede ver
cualquier proyección anterior o cambiar la fecha para simular.

---

## Estructura

```
index.html, styles.css           Interfaz
js/config.js                     URL y anon key de Supabase  ← completar
js/datos.js                      Lecturas/escrituras contra Supabase
js/proyeccion.js                 Reglas de cálculo (equivalen a las fórmulas del Excel)
js/importar.js                   Lectura del Excel exportado
js/app.js                        Pantallas
supabase/migrations/*.sql        Tablas, seguridad (RLS) y funciones
supabase/seed.sql                Datos iniciales de la planilla
test/                            Pruebas de la lógica (node --test test/)
```

### Funciones en la base
- `importar_facturas(p_archivo, p_facturas jsonb)`: guarda una importación completa en una
  sola transacción.
- `guardar_condicion(p_id, p_nombre, p_tramos jsonb)`: crea o edita una condición. Valida que
  los % sumen 100 (33,33 + 33,33 + 33,33 se ajusta a tercios exactos).
- `es_autorizado()`: verifica que el email del usuario esté en `usuarios_autorizados`.

### Supabase CLI (opcional)
Si usás la CLI, la carpeta `supabase/` ya tiene el formato esperado:
```bash
supabase link --project-ref TU-PROYECTO
supabase db push                 # aplica la migración
psql "$DB_URL" -f supabase/seed.sql
```

## Notas
- La condición "30-45 dias ff" está cargada como 100% a 38 días, igual que en la planilla.
- Supabase devuelve como máximo 1000 filas por consulta; el sistema pagina solo, así que no
  hay límite práctico de facturas.
- Backups: en el plan pago Supabase los hace automáticamente. En el gratuito, exportá desde
  **Database → Backups** o con `pg_dump`.
