# Caja — POS de efectivo para restaurantes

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
2. **Cobrar:** escribes el total en el teclado y luego eliges un camino:
   - **Pago rápido de 1 toque:** botones *Exacto*, *$14*, *$15*, *$20*, *$50*, *$100*, que se calculan según el total. Un toque completa la venta.
   - **Tocar los billetes** que entregó el cliente (2×$20, 1×$5…) y presionar *Cobrar* / Enter.
3. **Cambio:** la app dice cuánto devolver **y con qué billetes y monedas exactos** (ej. 1×$5, 1×$1, 2×25¢, 1×5¢), usando solo lo que hay en la caja.
   - Si no hay forma física de dar el cambio exacto, lo avisa antes de cobrar.
   - El algoritmo es exacto: primero intenta el método voraz y, si no alcanza, usa programación dinámica (encuentra, por ejemplo, $60 con 3×$20 cuando el método voraz se trabaría con el $50).
4. **Entradas y salidas de efectivo** con motivo (pago a proveedor, cambio del banco…).
5. **Recontar / cambiar billetes:** registra un $20 cambiado por 20×$1 sin alterar el total. Si hay diferencia, queda registrada como ajuste.
6. **Cierre de caja a ciegas:** el cajero cuenta sin ver el esperado. Luego aparece *Esperado vs Contado*, la diferencia y el detalle por denominación. Se puede imprimir con espacio para firma.
7. **Anulaciones:** nunca se borra nada. Un cajero necesita el **PIN de un gerente**. Queda registrado quién anuló, quién aprobó y por qué.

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
| Pruebas automáticas: 15 casos, incluyendo 3,000 casos aleatorios comparados contra búsqueda exhaustiva. | `tests/money.test.mjs` |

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
| `0-9` | Escribir el total (o lo recibido, según el campo activo) |
| `Tab` | Cambiar entre *Total* y *Recibido* |
| `Enter` | Cobrar / *Siguiente cliente* |
| `Esc` | Nueva venta (limpiar) |
| `Backspace` | Borrar dígito |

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
