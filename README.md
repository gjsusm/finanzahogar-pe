# FinanzaHogar PE v3.0

Sistema financiero familiar de costo cero (**GitHub Pages + Google Apps Script + Google Sheets + Google Calendar + Bot de WhatsApp Cloud API**) con **Rollover sincronizado**, **Bóveda de Ahorro**, **Amortización exacta TEA/TEM**, **Topes por categoría** y **Respaldo multimodal resiliente**.

---

## Novedades y mejoras en v3.0

1. **Paridad matemática Web ↔ WhatsApp:**
   - Configuración explícita de **Mes de Inicio (`startMonth`)** y **Saldo Inicial en Caja (`initialBalance`)**, tanto en la Web (`Inicio`) como desde WhatsApp (`inicio 2026-12 500`).
   - El **Rollover automático** se calcula de forma idéntica en `js/finance.js` y `backend/Codigo.gs`.
   - La tarjeta **Dinero Libre Real** ahora muestra la **Cuota diaria sugerida (`S/ X/día`)** igual que el bot.
   - **6 categorías unificadas** y **Topes mensuales editables** desde la pestaña *Gastos Varios / Yape*, reflejados en las alertas del bot (80% y 100%).
2. **Corrección de errores críticos:**
   - Cronograma de préstamos TEA/TEM corregido para cerrar la última cuota con **Saldo Vivo = S/ 0.00** (sin residuos de redondeo).
   - URL de `enviarPayloadMeta()` corregida en `Codigo.gs`.
   - Validación `NaN`-safe en pagos de reglas fijas y préstamos sin `actualAmount`.
   - Corrección de gramática singular/plural (`¡Vence mañana!`, `1 día`), etiquetas cortas en gráfico de 6 meses (`Nov 26`, `Dic 26`, `Ene 27`), diseño KPI balanceado y eliminación de `user-scalable=no` para accesibilidad móvil.
3. **Sincronización segura y escalable:**
   - **Merge determinístico por `id` + `updatedAt`** en `doPost` (`mode: "merge"`) para nunca perder gastos de WhatsApp al guardar desde la web.
   - **Almacenamiento segmentado (`chunked`)** en Google Sheets para superar el límite de 50,000 caracteres por celda de forma transparente.
   - **PIN opcional (`SYNC_TOKEN`)** para proteger `doGet`/`doPost` y verificación de `phone_number_id` en el webhook de Meta.
   - **Sincronización diferencial en Google Calendar** (sin borrar y recrear todos los eventos ni enviar invitaciones repetidas).
4. **Media resiliente (sin bloqueo por `503`):**
   - Fallback automático entre modelos Gemini activos (`gemini-3.5-flash-lite` → `gemini-3.6-flash` → `gemini-3.8-flash` + autodescubrimiento en vivo) con limpieza de MIME para notas de voz de WhatsApp, validación previa de descarga y límite de 8 MB.
   - Respaldo opcional configurable vía *Script Properties*: **Groq Whisper** (`GROQ_API_KEY`) para notas de voz y **OCR.Space** (`OCR_SPACE_API_KEY`) para capturas Yape/Plin.
   - Manejo de la **ventana de 24 h de Meta** en alertas diarias (botones interactivos dentro de 24 h o plantilla aprobada fuera de ventana).
5. **PWA real y seguridad Frontend:**
   - `manifest.json`, iconos vectoriales (`icons/icon.svg`, `icons/icon-maskable.svg`) y Service Worker (`sw.js`) para carga offline.
   - Cero `onclick` inline; escape HTML estricto contra XSS y conceptos con apóstrofes (ej. `Bodega D'Onofrio`).

---

## Cómo probar la rama `v3` antes de fusionar a `main`

1. En GitHub, abre la rama **`v3`** de `gjsusm/finanzahogar-pe` y revisa los cambios.
2. Cuando quieras publicarla en GitHub Pages (`https://gjsusm.github.io/finanzahogar-pe/`), crea un **Pull Request de `v3` → `main`** y haz merge.

---

## Configuración del Backend (`backend/Codigo.gs`)

1. Abre tu hoja de Google Sheets → **Extensiones → Apps Script**.
2. Pega el contenido completo de `backend/Codigo.gs` y guarda (`Ctrl + S`).
3. En **Configuración del proyecto → Propiedades de secuencia de comandos** (o ejecutando una sola vez `guardarCredencialesEnScript()` con tus datos reales y luego restaurando los placeholders), configura:

| Propiedad | Requerida | Descripción |
| :--- | :--- | :--- |
| `CODIGO_FAMILIAR` | Sí | Código compartido entre web y bot (ej. `HOGAR-2026`). |
| `VERIFY_TOKEN` | Sí | Token secreto para verificar el webhook en Meta. |
| `META_TOKEN` | Sí | Token permanente de WhatsApp Cloud API. |
| `META_PHONE_ID` | Sí | ID del número de WhatsApp Business en Meta. |
| `USUARIOS_AUTORIZADOS_JSON` | Sí | JSON de teléfonos autorizados, ej. `{"51999888777":"Esposo","51999888666":"Esposa"}`. |
| `GEMINI_API_KEY` | Recomendada | Clave de Google AI Studio (usa `3.5-flash-lite` → `3.6-flash` → `3.8-flash` + autodescubrimiento). |
| `SYNC_TOKEN` | Opcional | PIN secreto que también ingresas en el modal de Sincronización de la web. |
| `GROQ_API_KEY` | Opcional | Plan B para notas de voz con `whisper-large-v3-turbo`. |
| `OCR_SPACE_API_KEY` | Opcional | Plan B OCR para capturas de Yape/Plin/boletas. |
| `META_ALERT_TEMPLATE_NAME` | Opcional | Plantilla aprobada en Meta para alertas fuera de la ventana de 24 h. |
| `DASHBOARD_URL` | Recomendada | `https://gjsusm.github.io/finanzahogar-pe/` |

4. Despliega en **Implementar → Nueva implementación → Aplicación web** (*Ejecutar como: Yo* · *Quién tiene acceso: Cualquier usuario*), copia la URL `/exec` y pégala en el botón **Sincronización** de la web.

---

## Comandos rápidos de WhatsApp

- **Consultas:** `s` (saldo + cuota diaria + cuota hasta próximo pago si se aprendió), `p` (pendientes interactivos), `b` (bóveda), `c` (categorías y topes), `u` (últimos movimientos), `d` (links web/sheet), `pdf` (estado de cuenta PDF), `mes 2026-11`.
- **Hábitos inteligentes (v3.1):** `habitos` (muestra tu ventana de pago aprendida, gasto Lun–Jue vs Vie–Dom, comercios memorizados y recurrentes ocultos con botón para hacerlos fijos), `coach` / `analisis` (3 consejos concretos con Gemini usando tus propios datos), `olvidar <comercio>` (borra una regla aprendida).
  - Además, en segundo plano el bot guarda fecha exacta y día de semana, memoriza correcciones de `cat`/`metodo`, alerta posibles gastos duplicados (< 15 min), avisa picos en recibos variables (+20%), advierte ritmo acelerado por categoría y sugiere blindar ahorro en Bóveda cuando entra un ingreso >= S/ 300.
- **Configuración:** `inicio 2026-12 500` (mes de inicio y saldo inicial), `cuota compartamos 3` (letra actual del préstamo).
- **Registro rápido:** `gasolina 30`, `pollo 45 efectivo`, `sueldo 3200`, `if sueldo 3200`, `ahorro 150`, `retiro boveda 50`, nota de voz o foto de Yape/Plin.
- **Acciones:** `compartamos pagar`, `p 1`, `compartamos postergar 5`, `despagar luz`, `cat salud`, `metodo efectivo`, `z` (deshacer).
