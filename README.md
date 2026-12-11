# Taro — caja de efectivo para restaurantes

<img src="public/icon-192.png" width="96" alt="Taro">

Caja registradora en efectivo para restaurantes, hecha para el ritmo de un servicio lleno:
botones grandes, cobro en un toque, cambio exacto con los billetes que **realmente** hay en la caja
e historial que no se puede borrar, para que nunca haya confusión con el dueño.

- **Hosting:** Cloudflare Workers (archivos estáticos, conectado a este repositorio de GitHub).
- **Base de datos:** Supabase (PostgreSQL + Auth + Row Level Security).
- **Sin internet:** sigue cobrando. Todo se guarda en el dispositivo y se sincroniza solo al volver la conexión.

---

## Qué hace

### 1. Caja registradora (efectivo)
1. **Abrir caja:** se cuenta el fondo inicial por billete y moneda ($100 … 1¢). Botón *Usar fondo anterior* para abrir en 2 segundos.
2. **Cobrar con el menú:** el menú completo de Sushi Sake Miami ya está cargado con sus **precios exactos** (482 botones, en `public/js/menu.js`).
   - Tocas lo que pidió el cliente y la cuenta se suma sola (con `−`/`+` para cantidades).
   - **Lupa:** escribe cualquier letra (o `/`) y busca al instante, aunque escribas sin acentos. `Enter` agrega el primer resultado.
   - *Otro monto* agrega algo que no está en el menú. Los platos sin precio fijo piden el precio al tocarlos.
   - Impuesto de venta opcional en *Ajustes* (ej. 7% en Miami-Dade).
   - Solo escribes **cuánto dinero te dio el cliente**: botones *Exacto*, *$30*, *$40*… (1 toque completa la venta), tocar los billetes, o *Escribir monto*.
   - **📷 Escanear Toast:** toca *Escanear Toast*, apunta la cámara del teléfono a la pantalla de Toast y Taro lee sola la orden (platos, cantidades, precios, subtotal, impuesto y total).
     Funciona con la pantalla de **Toast Go** (renglones verdes, nombres partidos en 2-3 renglones, botón *Pay $X*): el **precio que manda es el de Toast**; el menú solo se usa para escribir bien el nombre. Si Toast solo muestra el total, el impuesto se calcula como total − platos y se compara con el impuesto de *Ajustes*. Si un precio se lee sin nombre, se agrega igual como "Artículo" para que la cuenta cuadre.
     Avisa si algo no cuadra con el total de Toast. Revisas, tocas *Agregar a la cuenta* y solo escribes con cuánto pagó el cliente.
     Todo se lee **dentro del teléfono** (no se envían fotos a internet). Si no hay cámara, sirve *Subir foto*.
3. **Cambio, explicado para cualquiera:** la app dibuja los billetes y monedas que hay que dar, paso a paso (*"Toma 1 billete de $10"*, *"Toma 2 monedas de 25¢ (la grande)"*) y te dice cómo contarlo en voz alta: $10 → $11 → $12 → $13 ✓.
   - Usa solo lo que **realmente** hay en la caja (algoritmo exacto con programación dinámica).
   - **Si no hay cambio exacto**, te dice qué billete sacar de la caja y por cuáles cambiarlo (ej. *"Saca 1 billete de $20 y cámbialo por 1 de $10, 1 de $5 y 5 de $1"*). Tocas *Ya lo cambié* y queda registrado en el historial.
4. **Fondo fijo por caja:** en *Ajustes → Cajas y fondo fijo* defines cuánto debe quedar siempre en cada caja (ej. Caja 1 = $100, Caja 2 = $200), o lo escribes a mano al abrir y al cerrar.
   Al abrir te dice si falta o sobra; al cerrar te dibuja qué billetes sacar y cuáles dejar para que quede exacto (deja los billetes chicos para dar cambio).
5. **Entradas y salidas de efectivo** con motivo (pago a proveedor, cambio del banco…).
6. **Recontar / cambiar billetes:** registra un $20 cambiado por 20×$1 sin alterar el total. Si hay diferencia, queda registrada como ajuste.
7. **Cierre de caja a ciegas:** el cajero cuenta sin ver el esperado. Luego aparece *Esperado vs Contado*, la diferencia y el detalle por denominación. Se puede imprimir con espacio para firma.
8. **Anulaciones:** nunca se borra nada. Un cajero necesita el **PIN de un gerente**. Queda registrado quién anuló, quién aprobó y por qué.

### 2. Cierre de Take Out (la lógica original de tu app)
- `contado − fondo fijo = a retirar`, `a retirar − ventas = propina`.
- **Turno Día:** la propina es toda de una persona. **Turno Noche:** se divide exacta en 2. El centavo impar va a la persona 1, así la suma siempre es igual al total.
- Indica **qué billetes** van a Take Out, cuáles a cada persona y cuáles se quedan de fondo. Deja los billetes chicos en la caja porque sirven para dar cambio.
- Corregir un cierre crea una **versión nueva**. El original queda en el historial marcado como *CORREGIDO*.

### 3. Historial para el dueño
- Todo: ventas, anuladas, entradas, salidas, ajustes, aperturas, cierres y Take Out.
- Filtros por día (Hoy, Ayer, 7 días, 30 días, Todo), por tipo y por empleado, más búsqueda por mesa, motivo o monto.
- Totales del periodo: ventas en efectivo, anuladas, entradas y salidas, diferencias de caja y propinas.
- Exportar **CSV** (abre en Excel) e **imprimir** el reporte.

### 4. Personal
- Cada empleado entra con su **PIN** (4 a 6 dígitos), igual que en un POS. Cada movimiento queda firmado con su nombre.
- Roles: **Gerente** (aprueba anulaciones y administra el personal) y **Cajero**.
- Bloqueo automático configurable y botón de bloqueo rápido para cambiar de usuario.

---

## Matemática: por qué es confiable

| Regla | Dónde |
|---|---|
| Todo el dinero se maneja en **centavos enteros**, nunca en decimales (sin errores tipo 0.1 + 0.2). | `public/js/money.js` |
| La base de datos **vuelve a verificar** cada cálculo: cambio = recibido − total, total = suma de los billetes, propina = retiro − ventas, división noche exacta. Un cálculo incorrecto se **rechaza**. | `supabase/schema.sql` (CHECK) |
| El historial es **solo de inserción**: sin UPDATE ni DELETE ni TRUNCATE, ni siquiera desde el navegador. | `schema.sql` (permisos + RLS) |
| Los reintentos sin internet **no duplican** cobros: cada registro tiene un ID único que se genera en el dispositivo. | `public/js/store.js` |
| Pruebas automáticas: 30 casos, incluyendo 3,000 casos aleatorios comparados contra búsqueda exhaustiva. | `tests/money.test.mjs` |

```bash
npm test
```

---

## Puesta en marcha

### Paso 1 — GitHub
El código ya está en este repositorio. Cada `git push` a `main` vuelve a publicar la app.

### Paso 2 — Cloudflare (hosting)
1. Entra a **dash.cloudflare.com** → **Workers & Pages** → **Create** → pestaña **Workers** → **Import a repository**.
2. Conecta tu cuenta de GitHub y elige este repositorio.
3. Configuración:
   - **Build command:** *(vacío)*
   - **Deploy command:** `npx wrangler deploy`
   - Rama: `main`
4. **Deploy.** Cloudflare lee `wrangler.jsonc` y publica la carpeta `public/`.
   Te da una URL tipo `https://caja-restaurante.<tu-cuenta>.workers.dev`. También puedes conectar tu propio dominio en *Settings → Domains & Routes*.

> Ya funciona en **modo local** (solo ese dispositivo) aunque todavía no conectes Supabase.

### Actualizar la base de datos después de una versión nueva
Cuando una versión agrega columnas (por ejemplo, productos de la venta o el fondo fijo de cada caja), entra a **Supabase → SQL Editor**, pega todo [`supabase/schema.sql`](supabase/schema.sql) y toca **Run**. No borra nada.
Si no lo haces, *Ajustes* muestra el aviso *"Hay que actualizar la base de datos"*.

### Paso 3 — Supabase (base de datos)
1. Entra a **supabase.com** → **New project**. Elige la región más cercana (ej. *East US*) y guarda la contraseña de la base de datos.
2. **SQL Editor** → **New query** → pega todo el contenido de [`supabase/schema.sql`](supabase/schema.sql) → **Run**.
   Se puede volver a ejecutar sin perder datos.
3. **Authentication → URL Configuration:** en *Site URL* pon la URL de Cloudflare del paso 2.
4. **Project Settings → API:** copia
   - **Project URL**
   - **anon public key** (pestaña *Legacy API keys*). **Nunca** uses la `service_role`.
5. Pégalos en [`public/config.js`](public/config.js), haz commit y push. Cloudflare vuelve a publicar solo.

   (Alternativa sin tocar código: en la primera pantalla de la app elige *Nube (Supabase)* y pega los datos. Así queda guardado solo en ese dispositivo.)
6. Abre la app → **Crear una cuenta nueva** (correo del dueño) → nombre del restaurante → crea el primer gerente con su PIN.

En cada tablet o caja del restaurante se inicia sesión una vez con la cuenta del restaurante. Después, cada empleado entra solo con su PIN.

---

## Uso rápido con teclado (caja con teclado físico)
| Tecla | Acción |
|---|---|
| Letras o `/` | Buscar en el menú (lupa) · `Enter` agrega el primer resultado |
| `0-9` | Escribir cuánto dinero dio el cliente |
| `Enter` | Cobrar / *Siguiente cliente* |
| `Esc` | Limpiar búsqueda / nueva venta |

---

## Estructura
```
public/              ← lo que publica Cloudflare
  index.html
  styles.css         ← estilo POS: fondo #262932, acento #ff4c00
  config.js          ← URL + anon key de Supabase
  sw.js              ← funcionamiento sin internet
  _headers           ← cabeceras de seguridad (CSP, etc.)
  js/money.js        ← motor matemático (puro, con pruebas)
  js/store.js        ← datos offline-first + sincronización con Supabase
  js/app.js          ← interfaz
  js/i18n.js         ← Español / English
  js/menu.js         ← menú con precios (generado por tools/build_menu.py)
  js/scan.js         ← cámara + lector de la pantalla de Toast
  js/scanparse.js    ← convierte el texto leído en platos y precios (con pruebas)
  vendor/tesseract/  ← lector de texto (Tesseract.js 5.1.1, Apache-2.0), incluido para funcionar sin depender de otros servidores
supabase/schema.sql  ← tablas, validaciones, seguridad, auditoría
tests/               ← pruebas de la matemática
wrangler.jsonc       ← configuración de Cloudflare
```

## Seguridad
- Row Level Security: cada restaurante solo ve sus datos (multi-restaurante, listo para venderse como servicio).
- Los usuarios anónimos no tienen acceso a nada.
- Los PIN se guardan como hash SHA-256 con el ID del restaurante, nunca en texto. Es un control de turno estilo POS. La seguridad real de la cuenta la da el login de Supabase.
- Los cambios a empleados y a la configuración quedan en `audit_log`.
- CSP estricta: solo se cargan scripts propios y la librería fija de Supabase.

## Desarrollo local
```bash
npm run dev
```
Abre http://localhost:8787.
