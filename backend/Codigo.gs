// ============================================================================
// FINANZAHOGAR PE v3.1 - BACKEND COMPLETO (WEB + EXCEL + CALENDAR + BOT WA + HABITOS)
// ============================================================================
const SHEET_NAME = "Sincronizacion_Nube";
const READABLE_SHEET = "Resumen_Legible_Excel";
const DIAS_ANTICIPACION_ALERTA = 5;
const CHUNK_SIZE = 45000;
const MAX_CHUNKS = 11; // Hasta ~495,000 caracteres distribuidos en B + E..N
const MAX_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB

const GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-flash-lite-latest",
  "gemini-flash-latest"
];

const CATEGORIAS_UNIFICADAS = [
  "Alimentación / Bodega",
  "Salidas / Comida fuera",
  "Transporte / Gasolina",
  "Salud / Imprevistos",
  "Hijos / Familia",
  "Otros / Personal"
];

const SCRIPT_PROPS = PropertiesService.getScriptProperties();

function cargarUsuariosAutorizados_() {
  const raw = SCRIPT_PROPS.getProperty("USUARIOS_AUTORIZADOS_JSON");
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === "object") ? parsed : {};
  } catch (e) {
    Logger.log("Error leyendo USUARIOS_AUTORIZADOS_JSON: " + e.toString());
    return {};
  }
}

const BOT_CONFIG = {
  CODIGO_FAMILIAR: SCRIPT_PROPS.getProperty("CODIGO_FAMILIAR") || "HOGAR-2026",
  VERIFY_TOKEN: SCRIPT_PROPS.getProperty("VERIFY_TOKEN") || "CAMBIA_ESTE_VERIFY_TOKEN",
  SYNC_TOKEN: SCRIPT_PROPS.getProperty("SYNC_TOKEN") || "",
  META_TOKEN: SCRIPT_PROPS.getProperty("META_TOKEN") || "",
  META_PHONE_ID: SCRIPT_PROPS.getProperty("META_PHONE_ID") || "",
  META_API_VERSION: SCRIPT_PROPS.getProperty("META_API_VERSION") || "v21.0",
  META_ALERT_TEMPLATE_NAME: SCRIPT_PROPS.getProperty("META_ALERT_TEMPLATE_NAME") || "",
  META_ALERT_TEMPLATE_LANG: SCRIPT_PROPS.getProperty("META_ALERT_TEMPLATE_LANG") || "es_PE",
  GEMINI_API_KEY: SCRIPT_PROPS.getProperty("GEMINI_API_KEY") || "",
  GROQ_API_KEY: SCRIPT_PROPS.getProperty("GROQ_API_KEY") || "",
  OCR_SPACE_API_KEY: SCRIPT_PROPS.getProperty("OCR_SPACE_API_KEY") || "",
  DASHBOARD_URL: SCRIPT_PROPS.getProperty("DASHBOARD_URL") || "https://gjsusm.github.io/finanzahogar-pe/",
  USUARIOS_AUTORIZADOS: cargarUsuariosAutorizados_(),
  NOTIFICAR_PAREJA: true,
  MONTO_ALERTA_PAREJA: 100,
  TOPES_CATEGORIA: {
    "Alimentación / Bodega": 1200,
    "Salidas / Comida fuera": 400,
    "Transporte / Gasolina": 350,
    "Salud / Imprevistos": 300,
    "Hijos / Familia": 500,
    "Otros / Personal": 300
  }
};

// ============================================================================
// 0. HELPER PARA GUARDAR CREDENCIALES EN PROPIEDADES DEL SCRIPT (UNA SOLA VEZ)
// ============================================================================
function guardarCredencialesEnScript() {
  PropertiesService.getScriptProperties().setProperties({
    "CODIGO_FAMILIAR": "HOGAR-2026",
    "VERIFY_TOKEN": "REEMPLAZA_CON_TU_VERIFY_TOKEN",
    "SYNC_TOKEN": "REEMPLAZA_CON_UN_PIN_SECRETO_OPCIONAL",
    "META_TOKEN": "REEMPLAZA_CON_TU_META_TOKEN",
    "META_PHONE_ID": "REEMPLAZA_CON_TU_META_PHONE_ID",
    "META_API_VERSION": "v21.0",
    "GEMINI_API_KEY": "REEMPLAZA_CON_TU_GEMINI_API_KEY",
    "GROQ_API_KEY": "",
    "OCR_SPACE_API_KEY": "",
    "META_ALERT_TEMPLATE_NAME": "",
    "META_ALERT_TEMPLATE_LANG": "es_PE",
    "DASHBOARD_URL": "https://gjsusm.github.io/finanzahogar-pe/",
    "USUARIOS_AUTORIZADOS_JSON": JSON.stringify({
      "51900000001": "Esposo",
      "51900000002": "Esposa"
    })
  });
  Logger.log("Credenciales plantilla guardadas en Script Properties.");
}

function descubrirModelosGemini_() {
  if (!BOT_CONFIG.GEMINI_API_KEY) return [];
  const cache = CacheService.getScriptCache();
  const cached = cache.get("gemini_discovered_models");
  if (cached) {
    try {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {}
  }

  try {
    const url = "https://generativelanguage.googleapis.com/v1beta/models?key=" + BOT_CONFIG.GEMINI_API_KEY;
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) {
      Logger.log("ListModels HTTP " + res.getResponseCode() + ": " + truncarTexto(res.getContentText(), 220));
      return [];
    }
    const json = JSON.parse(res.getContentText() || "{}");
    const models = Array.isArray(json.models) ? json.models : [];
    const filtrados = models
      .filter(function (m) {
        const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
        const rawName = String(m.name || "").replace(/^models\//i, "");
        const lower = rawName.toLowerCase();
        return methods.indexOf("generateContent") !== -1 &&
          lower.indexOf("gemini") !== -1 &&
          lower.indexOf("flash") !== -1 &&
          !/(tts|image|embedding|live|robotics|computer-use)/.test(lower);
      })
      .map(function (m) { return String(m.name || "").replace(/^models\//i, ""); });

    const lites = filtrados.filter(function (n) { return n.toLowerCase().indexOf("flash-lite") !== -1; }).sort().reverse();
    const flashes = filtrados.filter(function (n) { return n.toLowerCase().indexOf("flash-lite") === -1; }).sort().reverse();
    const ordenados = lites.concat(flashes);

    cache.put("gemini_discovered_models", JSON.stringify(ordenados), 21600);
    return ordenados;
  } catch (e) {
    Logger.log("Error descubriendo modelos Gemini: " + e.toString());
    return [];
  }
}

function obtenerModelosGemini_() {
  const lista = [];
  const seen = {};
  const add = function (name) {
    const clean = String(name || "").trim();
    if (clean && !seen[clean]) {
      seen[clean] = true;
      lista.push(clean);
    }
  };

  const working = CacheService.getScriptCache().get("gemini_working_model");
  if (working) add(working);
  GEMINI_MODELS.forEach(add);
  descubrirModelosGemini_().forEach(add);
  return lista;
}

function probarProveedoresMedia() {
  if (BOT_CONFIG.GEMINI_API_KEY) {
    const descubiertos = descubrirModelosGemini_();
    Logger.log("Modelos Flash descubiertos en vivo (" + descubiertos.length + "): " + (descubiertos.join(", ") || "ninguno"));
    const candidatos = obtenerModelosGemini_();
    let modeloOk = "";
    for (let i = 0; i < candidatos.length; i++) {
      const modelName = candidatos[i];
      const url = "https://generativelanguage.googleapis.com/v1beta/models/" + modelName + ":generateContent?key=" + BOT_CONFIG.GEMINI_API_KEY;
      const res = UrlFetchApp.fetch(url, {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({ contents: [{ parts: [{ text: "Responde OK" }] }] }),
        muteHttpExceptions: true
      });
      const code = res.getResponseCode();
      if (code === 200) {
        Logger.log("Gemini (" + modelName + "): HTTP 200 OK");
        CacheService.getScriptCache().put("gemini_working_model", modelName, 3600);
        modeloOk = modelName;
        break;
      }
      Logger.log("Gemini (" + modelName + "): HTTP " + code + " | " + truncarTexto(res.getContentText(), 160));
    }
    if (!modeloOk) {
      Logger.log("⚠️ Ningún modelo Gemini respondió HTTP 200.");
    }
  } else {
    Logger.log("Gemini: GEMINI_API_KEY no configurada.");
  }
  const lastDiag = SCRIPT_PROPS.getProperty("LAST_MEDIA_DIAG");
  if (lastDiag) Logger.log("Último diagnóstico media: " + lastDiag);
  Logger.log("Groq Whisper: " + (BOT_CONFIG.GROQ_API_KEY ? "Configurado" : "Opcional no configurado"));
  Logger.log("OCR.Space: " + (BOT_CONFIG.OCR_SPACE_API_KEY ? "Configurado" : "Opcional no configurado"));
}

// ============================================================================
// 1. RECEPCIÓN GET: WEB DESCARGA DATOS O META VERIFICA EL WEBHOOK
// ============================================================================
function doGet(e) {
  const params = (e && e.parameter) || {};
  if (params["hub.mode"] === "subscribe" && params["hub.verify_token"] === BOT_CONFIG.VERIFY_TOKEN) {
    return ContentService
      .createTextOutput(String(params["hub.challenge"] || ""))
      .setMimeType(ContentService.MimeType.TEXT);
  }

  if (BOT_CONFIG.SYNC_TOKEN && String(params.token || "").trim() !== BOT_CONFIG.SYNC_TOKEN) {
    return ContentService
      .createTextOutput(JSON.stringify({ status: "unauthorized", message: "Token de sincronización inválido" }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  const sheet = getOrCreateSheet();
  const code = (params.code || BOT_CONFIG.CODIGO_FAMILIAR).trim().toUpperCase();
  const state = leerEstadoDesdeSheets(sheet, code);

  if (state) {
    const meta = leerMetaFilaSheets_(sheet, code);
    return ContentService.createTextOutput(JSON.stringify({
      status: "ok",
      code: code,
      version: Number(state.version || 1),
      payload: state,
      updatedAt: meta.updatedAt,
      updatedBy: meta.updatedBy
    })).setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService.createTextOutput(JSON.stringify({
    status: "empty",
    message: "Código familiar aún sin datos en la nube"
  })).setMimeType(ContentService.MimeType.JSON);
}

// ============================================================================
// 2. RECEPCIÓN POST: WEB (MERGE SEGURO) O EVENTOS DE WHATSAPP
// ============================================================================
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");

    if (body.object === "whatsapp_business_account") {
      procesarEventoWhatsApp(body);
      return ContentService.createTextOutput("EVENT_RECEIVED").setMimeType(ContentService.MimeType.TEXT);
    }

    if (BOT_CONFIG.SYNC_TOKEN && String(body.token || "").trim() !== BOT_CONFIG.SYNC_TOKEN) {
      return ContentService.createTextOutput(JSON.stringify({
        status: "unauthorized",
        message: "Token de sincronización inválido"
      })).setMimeType(ContentService.MimeType.JSON);
    }

    const sheet = getOrCreateSheet();
    const code = (body.code || BOT_CONFIG.CODIGO_FAMILIAR).trim().toUpperCase();
    const clientPayload = migrarEstado_(body.payload || {});
    const member = body.member || "Web";
    const mode = body.mode === "overwrite" ? "overwrite" : "merge";

    const serverState = leerEstadoDesdeSheets(sheet, code);
    let finalState = clientPayload;
    let status = "saved";

    if (serverState && mode === "merge") {
      finalState = fusionarEstados(serverState, clientPayload);
      status = "merged";
    } else {
      finalState.version = Math.max(1, Number((serverState && serverState.version) || 0) + 1);
      finalState.updatedAt = new Date().toISOString();
    }

    const now = guardarEstadoCompleto(sheet, code, finalState, member, true, true);
    return ContentService.createTextOutput(JSON.stringify({
      status: status,
      version: finalState.version,
      updatedAt: now,
      payload: finalState
    })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    Logger.log("Error en doPost: " + err.toString());
    return ContentService.createTextOutput(JSON.stringify({
      status: "error",
      message: err.toString()
    })).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

// ============================================================================
// 3. ROUTER PRINCIPAL DE WHATSAPP
// ============================================================================
function procesarEventoWhatsApp(webhookData) {
  const entry = webhookData.entry && webhookData.entry[0];
  const changes = entry && entry.changes && entry.changes[0];
  const value = changes && changes.value;

  if (BOT_CONFIG.META_PHONE_ID && value && value.metadata && value.metadata.phone_number_id) {
    if (String(value.metadata.phone_number_id) !== String(BOT_CONFIG.META_PHONE_ID)) {
      Logger.log("Phone ID ignorado: " + value.metadata.phone_number_id);
      return;
    }
  }

  const messages = value && value.messages;
  if (!messages || messages.length === 0) return;
  const msg = messages[0];

  if (msg.id) {
    const cache = CacheService.getScriptCache();
    if (cache.get("wa_msg_" + msg.id)) return;
    cache.put("wa_msg_" + msg.id, "1", 300);
  }

  const remitente = String(msg.from || "").replace(/\D/g, "");
  const miembro = BOT_CONFIG.USUARIOS_AUTORIZADOS[remitente];
  if (!miembro) {
    Logger.log("Número no autorizado ignorado: " + remitente);
    return;
  }

  // Registrar última interacción del usuario para respetar ventana de 24h de Meta
  PropertiesService.getScriptProperties().setProperty("last_wa_in_" + remitente, String(Date.now()));

  const sheet = getOrCreateSheet();
  const code = BOT_CONFIG.CODIGO_FAMILIAR.toUpperCase();
  const state = leerEstadoDesdeSheets(sheet, code);
  if (!state) {
    enviarMensajeWhatsApp(remitente, "⚠️ Aún no hay datos en la nube para el código *" + code + "*. Abre la web y pulsa *Guardar y Subir (Merge)*.");
    return;
  }

  const fechaInfo = obtenerFechaLima();

  // CASO 1: BOTONES O LISTAS NATIVAS
  if (msg.type === "interactive" && msg.interactive) {
    manejarInteraccionWhatsApp(remitente, miembro, msg.interactive, state, sheet, code, fechaInfo);
    return;
  }

  // CASO 2: TEXTO
  if (msg.type === "text" && msg.text && msg.text.body) {
    const texto = msg.text.body.trim();
    const lower = normalizarTexto(texto);

    if (/^(cancelar|salir|abortar)$/i.test(lower)) {
      limpiarSesionUsuario(remitente);
      enviarMensajeWhatsApp(remitente, "❌ Operación cancelada. Puedes continuar con cualquier comando.");
      return;
    }

    const sesion = obtenerSesionUsuario(remitente);
    if (sesion) {
      manejarPasoSesionTexto(remitente, miembro, texto, sesion, state, sheet, code, fechaInfo);
      return;
    }

    if (/^(ayuda|comandos|menu|hola|h|\?)$/i.test(lower)) {
      enviarMensajeWhatsApp(remitente, generarMenuAyudaWhatsApp(miembro));
      return;
    }

    if (/^(d|dash|dashboard|web|link|excel|hoja|reporte)$/i.test(lower)) {
      actualizarHojaLegibleExcel(state);
      enviarMensajeWhatsApp(remitente, generarMensajeDashboard());
      return;
    }

    if (/^(pdf|estado de cuenta|descargar pdf)$/i.test(lower)) {
      enviarPdfEstadoCuenta(remitente, state, fechaInfo.ym);
      return;
    }

    if (/^(s|sal|saldo|disponible|resumen|estado|cuanto tengo|cuanto queda)$/i.test(lower)) {
      enviarMensajeWhatsApp(remitente, generarResumenSaldoWhatsApp(state, fechaInfo.ym));
      return;
    }

    const matchMes = lower.match(/^mes\s+(\d{4}-\d{2})$/);
    if (matchMes) {
      enviarMensajeWhatsApp(remitente, generarResumenSaldoWhatsApp(state, matchMes[1]));
      return;
    }

    if (/^inicio(?:\s+|$)/i.test(lower)) {
      manejarComandoInicio(remitente, miembro, texto, state, sheet, code, fechaInfo);
      return;
    }

    if (/^(p|pend|pendientes|pagos|por pagar|vencimientos|deudas|que falta)$/i.test(lower)) {
      enviarListaPendientesInteractiva(remitente, state, fechaInfo);
      return;
    }

    if (/^(cuota|letra)\s+/i.test(lower)) {
      manejarEditarCuotaPrestamo(remitente, miembro, texto, state, sheet, code, fechaInfo);
      return;
    }

    if (/^(nf|nuevo\s+fijo)$/i.test(lower)) {
      guardarSesionUsuario(remitente, { flujo: "nuevo_fijo", paso: 1, datos: {} });
      enviarMensajeWhatsApp(remitente, "📌 *Nuevo Gasto Fijo Mensual (1/3)*\n\n¿Cuál es el nombre del servicio o gasto?\n_Ejemplo: Internet Claro_\n_(Escribe `cancelar` para salir)_");
      return;
    }

    if (/^(np|nuevo\s+prestamo)$/i.test(lower)) {
      guardarSesionUsuario(remitente, { flujo: "nuevo_prestamo", paso: 1, datos: {} });
      enviarMensajeWhatsApp(remitente, "🏦 *Nuevo Préstamo (1/5)*\n\n¿Nombre del banco o préstamo?\n_Ejemplo: Compartamos_\n_(Escribe `cancelar` para salir)_");
      return;
    }

    if (/^(if|ingreso\s+fijo)\s+/i.test(lower)) {
      manejarIngresoFijoUnaLinea(remitente, miembro, texto, state, sheet, code, fechaInfo);
      return;
    }

    if (/^fijo\s+/i.test(lower)) {
      manejarGastoFijoUnaLinea(remitente, miembro, texto, state, sheet, code, fechaInfo);
      return;
    }

    if (/^(prestamo|prest)\s+/i.test(lower)) {
      manejarPrestamoUnaLinea(remitente, miembro, texto, state, sheet, code, fechaInfo);
      return;
    }

    if (/^(b|bov|boveda|mi ahorro|ver ahorro)$/i.test(lower)) {
      enviarMensajeWhatsApp(remitente, generarResumenBovedaWhatsApp(state, fechaInfo.ym));
      return;
    }

    if (/^(retiro\s+boveda|retirar\s+boveda|sacar\s+boveda|ahorro|ahorrar|guardar\s+boveda|boveda)\b/i.test(lower)) {
      const movBoveda = interpretarMovimientoBoveda(texto, miembro, fechaInfo.ym);
      if (!movBoveda) {
        enviarMensajeWhatsApp(remitente, "⚠️ Indica el monto para la bóveda.\nEjemplos:\n• `ahorro 150`\n• `ahorro 200 emergencia`\n• `retiro boveda 50`");
        return;
      }
      const dispPrev = calcularDisponibleMes(state, fechaInfo.ym);
      if (movBoveda.type === "withdraw" && movBoveda.amount > dispPrev.bovedaTotal) {
        enviarMensajeWhatsApp(remitente, "⚠️ No puedes retirar S/ " + movBoveda.amount.toFixed(2) + " porque tu Bóveda tiene *S/ " + dispPrev.bovedaTotal.toFixed(2) + "*.");
        return;
      }
      aplicarMovimientoBoveda(state, movBoveda);
      guardarEstadoCompleto(sheet, code, state, miembro + " (WA)", false, false);
      const disp = calcularDisponibleMes(state, fechaInfo.ym);
      const accionTxt = movBoveda.type === "withdraw" ? "Retiro de Bóveda" : "Guardado en Bóveda";
      const emojiBov = movBoveda.type === "withdraw" ? "📤" : "🛡️";
      enviarMensajeWhatsApp(remitente,
        emojiBov + " *" + accionTxt + " (" + miembro + ")*\n" +
        "• *Monto:* S/ " + movBoveda.amount.toFixed(2) + "\n" +
        "• *Nota:* " + movBoveda.note + "\n" +
        "───────────────\n" +
        "🏦 *Total en Bóveda:* S/ " + disp.bovedaTotal.toFixed(2) + "\n" +
        "✅ *Dinero Libre:* S/ " + disp.libre.toFixed(2) + " _(S/ " + disp.cuotaDiaria.toFixed(2) + "/día)_\n" +
        "_Responde_ `z` _si hubo error._"
      );
      return;
    }

    if (/^(c|cat|categorias|top|gastos por categoria|en que gaste)$/i.test(lower)) {
      enviarMensajeWhatsApp(remitente, generarResumenCategoriasWhatsApp(state, fechaInfo.ym));
      return;
    }

    if (/^buscar\s+/i.test(lower)) {
      const termino = texto.replace(/^buscar\s+/i, "").trim();
      enviarMensajeWhatsApp(remitente, generarBusquedaConceptoWhatsApp(state, termino, fechaInfo.ym));
      return;
    }

    if (/^(cat|categoria)\s+/i.test(lower)) {
      const nuevaCat = texto.replace(/^(cat|categor[ií]a)\s+/i, "").trim();
      const resp = corregirUltimoGastoWA(state, "category", nuevaCat);
      if (resp.ok) guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Edit)", false, false);
      enviarMensajeWhatsApp(remitente, resp.msg);
      return;
    }

    if (/^(metodo|pago)\s+/i.test(lower)) {
      const nuevoMet = texto.replace(/^(m[eé]todo|pago)\s+/i, "").trim();
      const resp = corregirUltimoGastoWA(state, "method", nuevoMet);
      if (resp.ok) guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Edit)", false, false);
      enviarMensajeWhatsApp(remitente, resp.msg);
      return;
    }

    if (/^(habitos|mis\s+habitos|patrones|perfil)$/i.test(lower)) {
      manejarComandoHabitos_(remitente, state, fechaInfo);
      return;
    }

    if (/^(coach|analisis|consejo|diagnostico)$/i.test(lower)) {
      manejarComandoCoach_(remitente, state, fechaInfo);
      return;
    }

    if (/^olvidar\s+/i.test(lower)) {
      const terminoOlv = texto.replace(/^olvidar\s+/i, "").trim();
      manejarComandoOlvidar_(remitente, terminoOlv, state, sheet, code, miembro);
      return;
    }

    if (/^(u|ult|ultimos|historial|movimientos)$/i.test(lower)) {
      enviarMensajeWhatsApp(remitente, generarUltimosMovimientosWhatsApp(state));
      return;
    }

    if (/^(z|deshacer|borrar ultimo|eliminar ultimo|anular)$/i.test(lower)) {
      const respDeshacer = deshacerUltimoMovimientoWA(state);
      guardarEstadoCompleto(sheet, code, state, miembro + " (WA)", true, false);
      enviarMensajeWhatsApp(remitente, respDeshacer);
      return;
    }

    if (intentarAccionCompromisoInteligente(remitente, miembro, texto, lower, state, sheet, code, fechaInfo)) {
      return;
    }

    const mov = interpretarTextoFinanciero(texto, miembro, fechaInfo.ym);
    if (!mov) {
      enviarMensajeWhatsApp(remitente,
        "🤔 No entendí el comando ni el monto.\n\n" +
        "• Gasto rápido: `gasolina 30` o `pollo 45 efectivo`\n" +
        "• Pagar pendiente: `compartamos pagar`, `p 1` o solo `compartamos`\n" +
        "• Inicio app: `inicio 2026-12 500`\n" +
        "• Atajos: `s` (saldo) · `p` (pendientes) · `d` (dash) · `z` (deshacer)\n" +
        "• Escribe `h` para ver todos los comandos."
      );
      return;
    }

    mov.metodoExplicito = /\b(yape|plin|efectivo|cash|tarjeta|debito|d[eé]bito|credito|cr[eé]dito|pos|transf|prestamo)\b/i.test(lower);
    registrarYConfirmarMovimiento(remitente, miembro, mov, state, sheet, code, fechaInfo, "", false);
    return;
  }

  // CASO 3: IMAGEN O DOCUMENTO DE IMAGEN SIN COMPRIMIR (GEMINI FALLBACK -> OCR.SPACE OPCIONAL)
  const docEsImagen = msg.type === "document" && msg.document && msg.document.id && /^image\//i.test(msg.document.mime_type || "");
  if ((msg.type === "image" && msg.image && msg.image.id) || docEsImagen) {
    const imgObj = docEsImagen ? msg.document : msg.image;
    const caption = (imgObj.caption || "").trim();
    const datosImagen = procesarMediaResiliente(imgObj.id, "image", caption, miembro, fechaInfo.ym);
    if (!datosImagen || !datosImagen.monto || Number(datosImagen.monto) <= 0) {
      enviarMensajeWhatsApp(remitente, "⚠️ No logré leer el monto de la imagen. Puedes registrarlo en 1 línea:\n`yape 25 comercio` o `bodega 18 efectivo`");
      return;
    }
    const mov = {
      tipo: datosImagen.tipo === "income" ? "income" : "expense",
      concepto: datosImagen.concepto || caption || "Pago con Captura",
      monto: Number(datosImagen.monto),
      metodo: datosImagen.metodo || "Yape",
      metodoExplicito: true,
      categoria: normalizarCategoria_(datosImagen.categoria),
      miembro: miembro,
      mes: fechaInfo.ym
    };
    const tagImg = datosImagen.proveedor ? ("📸 Captura (" + datosImagen.proveedor + ")") : "📸 Captura OCR";
    registrarYConfirmarMovimiento(remitente, miembro, mov, state, sheet, code, fechaInfo, tagImg, false);
    return;
  }

  // CASO 4: AUDIO (GEMINI FALLBACK -> GROQ WHISPER OPCIONAL)
  if (msg.type === "audio" && msg.audio && msg.audio.id) {
    const datosAudio = procesarMediaResiliente(msg.audio.id, "audio", "", miembro, fechaInfo.ym);
    if (!datosAudio || !datosAudio.monto || Number(datosAudio.monto) <= 0) {
      enviarMensajeWhatsApp(remitente, "⚠️ No logré entender el monto en la nota de voz. Reenvíala o escríbelo así:\n`farmacia 25 yape`");
      return;
    }
    const mov = {
      tipo: datosAudio.tipo === "income" ? "income" : "expense",
      concepto: datosAudio.concepto || "Nota de Voz",
      monto: Number(datosAudio.monto),
      metodo: datosAudio.metodo || "Yape",
      metodoExplicito: Boolean(datosAudio.transcripcion && /\b(yape|plin|efectivo|cash|tarjeta|debito|credito|transf)\b/i.test(normalizarTexto(datosAudio.transcripcion))),
      categoria: normalizarCategoria_(datosAudio.categoria),
      miembro: miembro,
      mes: fechaInfo.ym
    };
    const etiqueta = datosAudio.transcripcion
      ? ("🎙️ Voz: _\"" + truncarTexto(datosAudio.transcripcion, 80) + "\"_")
      : "🎙️ Nota de Voz";
    registrarYConfirmarMovimiento(remitente, miembro, mov, state, sheet, code, fechaInfo, etiqueta, false);
  }
}

function manejarComandoInicio(remitente, miembro, texto, state, sheet, code, fechaInfo) {
  state.settings = state.settings || {};
  const match = texto.trim().match(/^inicio(?:\s+(\d{4}-\d{2}))?(?:\s+(-?\d+(?:[.,]\d{1,2})?))?$/i);
  if (!match || !match[1]) {
    const curStart = state.settings.startMonth || fechaInfo.ym;
    const curInit = Number(state.settings.initialBalance || 0);
    enviarMensajeWhatsApp(remitente,
      "⚙️ *Configuración de Inicio*\n" +
      "• *Mes de inicio:* " + curStart + "\n" +
      "• *Saldo inicial:* S/ " + curInit.toFixed(2) + "\n\n" +
      "Para cambiarlo escribe:\n`inicio 2026-12 500`"
    );
    return;
  }

  const nuevoMes = match[1];
  const nuevoSaldo = match[2] !== undefined ? parseFloat(match[2].replace(",", ".")) : Number(state.settings.initialBalance || 0);
  state.settings.startMonth = nuevoMes;
  state.settings.initialBalance = Math.round(nuevoSaldo * 100) / 100;
  guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Inicio)", false, false);

  const disp = calcularDisponibleMes(state, fechaInfo.ym);
  enviarMensajeWhatsApp(remitente,
    "✅ *Inicio Actualizado (" + miembro + ")*\n" +
    "• *Mes de inicio:* " + nuevoMes + "\n" +
    "• *Saldo inicial:* S/ " + state.settings.initialBalance.toFixed(2) + "\n" +
    "• *Dinero Libre (" + fechaInfo.ym + "):* S/ " + disp.libre.toFixed(2)
  );
}

// ============================================================================
// 4. DETECTOR INTELIGENTE DE PAGOS / POSTERGACIÓN / DESPAGAR
// ============================================================================
function intentarAccionCompromisoInteligente(remitente, miembro, texto, lower, state, sheet, code, fechaInfo) {
  if (/\b(despagar|revertir\s+pago|no\s+pagado)\b/i.test(lower)) {
    const query = lower
      .replace(/\b(despagar|revertir\s+pago|no\s+pagado|el|la|de|del|cuota|letra|recibo)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!query) {
      enviarMensajeWhatsApp(remitente, "⚠️ Indica qué pago quieres revertir. Ejemplo: `despagar compartamos`");
      return true;
    }
    manejarComandoDespagar(remitente, miembro, query, state, sheet, code, fechaInfo);
    return true;
  }

  if (/\b(postergar|posponer|aplazar)\b/i.test(lower)) {
    const limpio = lower
      .replace(/\b(postergar|posponer|aplazar|el|la|de|del|por|dias|dia|cuota|letra|recibo)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    const partes = separarQueryYNumero(limpio, true);
    const dias = partes.numero ? Math.max(1, Math.min(30, Math.round(partes.numero))) : 3;
    const item = buscarCompromiso(state, fechaInfo, partes.query, false);
    if (!item) {
      enviarMensajeWhatsApp(remitente, "⚠️ No encontré un pago pendiente para *" + (partes.query || texto) + "*. Escribe `p` para ver la lista.");
      return true;
    }
    ejecutarPostergacionCompromiso(remitente, miembro, item, dias, state, sheet, code, fechaInfo);
    return true;
  }

  const esAtajoP = /^p\s+\S+/i.test(lower);
  const tieneVerboPago = /\b(pagar|pague|pagado|cancelado|listo|ok)\b/i.test(lower);
  if (esAtajoP || tieneVerboPago) {
    const limpio = lower
      .replace(/^p\s+/i, "")
      .replace(/\b(ya|el|la|los|las|de|del|mi|por|en|con|s\/|soles|pagar|pague|pagado|cancelado|listo|ok|cuota|letra|recibo|mensual)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!limpio) return false;
    const partes = separarQueryYNumero(limpio, false);
    const item = buscarCompromiso(state, fechaInfo, partes.query, false);
    if (item) {
      const montoFinal = (partes.numero && partes.numero > 0) ? partes.numero : item.monto;
      ejecutarPagoCompromiso(remitente, miembro, item, montoFinal, state, sheet, code, fechaInfo);
      return true;
    }
    if ((esAtajoP || /^pagar\s+/i.test(lower)) && !partes.numero) {
      enviarMensajeWhatsApp(remitente, "⚠️ No encontré un pendiente llamado *" + partes.query + "*. Escribe `p` para ver tus pagos pendientes.");
      return true;
    }
    return false;
  }

  if (!/\d/.test(lower) && lower.length >= 3) {
    const item = buscarCompromiso(state, fechaInfo, lower, false);
    if (item) {
      enviarMenuAccionCompromiso(remitente, item);
      return true;
    }
  }
  return false;
}

function separarQueryYNumero(textoLimpio, esPostergar) {
  const tokens = textoLimpio.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { query: "", numero: null };
  if (tokens.length === 1 && /^\d+$/.test(tokens[0])) {
    return { query: tokens[0], numero: null };
  }
  if (tokens.length === 2 && /^\d+$/.test(tokens[0]) && /^\d+(?:[.,]\d{1,2})?$/.test(tokens[1])) {
    return { query: tokens[0], numero: parseFloat(tokens[1].replace(",", ".")) };
  }
  let numero = null;
  const palabras = [];
  tokens.forEach(function (tk) {
    if (numero === null && /^\d+(?:[.,]\d{1,2})?$/.test(tk)) {
      numero = parseFloat(tk.replace(",", "."));
    } else {
      palabras.push(tk);
    }
  });
  if (palabras.length === 0 && numero !== null && !esPostergar) {
    return { query: String(numero), numero: null };
  }
  return { query: palabras.join(" ").trim(), numero: numero };
}

function enviarMenuAccionCompromiso(remitente, item) {
  const texto = "📌 *" + item.nombre + "*\n" +
    "• Monto programado: *S/ " + item.monto.toFixed(2) + "*\n" +
    "• Vence: Día " + item.diaVence + "\n\n" +
    "¿Qué deseas hacer?";
  enviarBotonesWhatsApp(remitente, texto, [
    { id: "pf|" + item.execKey, title: "✅ Pagar S/ " + Math.round(item.monto) },
    { id: "pc|" + item.execKey, title: "✏️ Otro monto" },
    { id: "sn|" + item.execKey, title: "⏰ Postergar 3d" }
  ]);
}

// ============================================================================
// 5. MANEJO DE BOTONES INTERACTIVOS Y LISTAS
// ============================================================================
function manejarInteraccionWhatsApp(remitente, miembro, interactive, state, sheet, code, fechaInfo) {
  const id = (interactive.type === "button_reply" && interactive.button_reply && interactive.button_reply.id) ||
    (interactive.type === "list_reply" && interactive.list_reply && interactive.list_reply.id) || "";
  if (!id) return;

  if (id === "dup_no") {
    limpiarSesionUsuario(remitente);
    enviarMensajeWhatsApp(remitente, "✅ Descartado como duplicado. No se registró dos veces.");
    return;
  }

  if (id === "dup_ok") {
    const sesionDup = obtenerSesionUsuario(remitente);
    limpiarSesionUsuario(remitente);
    if (!sesionDup || sesionDup.flujo !== "confirmar_duplicado" || !sesionDup.mov) {
      enviarMensajeWhatsApp(remitente, "ℹ️ Esta confirmación ya expiró.");
      return;
    }
    registrarYConfirmarMovimiento(remitente, miembro, sesionDup.mov, state, sheet, code, fechaInfo, sesionDup.origenTag || "", true);
    return;
  }

  if (id === "hab_no") {
    enviarMensajeWhatsApp(remitente, "👌 Perfecto, tu dinero queda libre en caja.");
    return;
  }

  if (id.indexOf("hab_bov|") === 0) {
    const montoBov = Number(id.split("|")[1] || 0);
    if (montoBov > 0) {
      aplicarMovimientoBoveda(state, {
        type: "deposit",
        amount: montoBov,
        note: "Ahorro sugerido (Día de pago)",
        goal: "Ahorro Familiar",
        owner: miembro,
        month: fechaInfo.ym
      });
      guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Habito)", false, false);
      const dispB = calcularDisponibleMes(state, fechaInfo.ym);
      enviarMensajeWhatsApp(remitente,
        "🛡️ *Blindado en Bóveda (" + miembro + ")*\n" +
        "• *Monto:* S/ " + montoBov.toFixed(2) + "\n" +
        "• *Total en Bóveda:* S/ " + dispB.bovedaTotal.toFixed(2) + "\n" +
        "• *Dinero Libre:* S/ " + dispB.libre.toFixed(2)
      );
    }
    return;
  }

  if (id.indexOf("hab_fix_no|") === 0) {
    const nombreDesc = normalizarClaveComercio_(id.slice("hab_fix_no|".length));
    state.habits = normalizarHabits_(state.habits);
    if (nombreDesc && state.habits.dismissedRecurring.indexOf(nombreDesc) === -1) {
      state.habits.dismissedRecurring.push(nombreDesc);
      guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Habito)", false, false);
    }
    enviarMensajeWhatsApp(remitente, "👌 Entendido, no te volveré a sugerir ese gasto como fijo.");
    return;
  }

  if (id.indexOf("hab_fix|") === 0) {
    const pFix = id.split("|");
    const nombreFix = capitalizar(pFix[1] || "Gasto recurrente");
    const montoFix = Number(pFix[2] || 0);
    const diaFix = Math.max(1, Math.min(31, Number(pFix[3] || 15)));
    if (montoFix > 0) {
      finalizarSesionGuiada(remitente, miembro, { flujo: "nuevo_fijo", datos: { name: nombreFix, amount: montoFix, dueDay: diaFix } }, state, sheet, code, fechaInfo);
    }
    return;
  }

  if (id === "wiz_no") {
    limpiarSesionUsuario(remitente);
    enviarMensajeWhatsApp(remitente, "❌ Registro cancelado.");
    return;
  }

  if (id === "wiz_ok") {
    const sesion = obtenerSesionUsuario(remitente);
    if (!sesion) {
      enviarMensajeWhatsApp(remitente, "ℹ️ Esta confirmación ya expiró. Inicia de nuevo con `nf` o `np`.");
      return;
    }
    finalizarSesionGuiada(remitente, miembro, sesion, state, sheet, code, fechaInfo);
    return;
  }

  if (id === "loan_old" || id === "loan_new") {
    const sesion = obtenerSesionUsuario(remitente);
    if (!sesion || sesion.flujo !== "nuevo_prestamo") return;
    if (id === "loan_old") {
      sesion.datos.disbursementType = "existing";
      sesion.datos.disbursedCash = 0;
      sesion.paso = 52;
      guardarSesionUsuario(remitente, sesion);
      enviarMensajeWhatsApp(remitente,
        "🔢 *Letra / Cuota Actual (Deuda anterior)*\n\n" +
        "De las *" + sesion.datos.totalInstallments + " cuotas* de *" + sesion.datos.name + "*, ¿qué número de cuota corresponde pagar en *este mes (" + fechaInfo.ym + ")*?\n\n" +
        "_Ejemplo: si ya pagaste 2 meses antes y este mes toca la 3ra letra, escribe `3`. Si recién empiezas este mes, escribe `1`._"
      );
    } else {
      sesion.datos.disbursementType = "new_cash";
      sesion.datos.currentInstallment = 1;
      sesion.datos.startMonth = fechaInfo.ym;
      sesion.paso = 55;
      guardarSesionUsuario(remitente, sesion);
      enviarMensajeWhatsApp(remitente, "💵 ¿Cuánto dinero en efectivo te desembolsaron este mes?\n_Ejemplo: 4000_");
    }
    return;
  }

  const partes = id.split("|");
  const accion = partes[0];
  const execKey = partes.slice(1).join("|");
  if (!execKey) return;

  const pendientes = obtenerCompromisosPendientesMes(state, fechaInfo.anio, fechaInfo.mesNum, fechaInfo.ym, true);
  const item = pendientes.find(function (p) { return p.execKey === execKey; });
  if (!item) {
    enviarMensajeWhatsApp(remitente, "ℹ️ No encontré ese compromiso en el mes actual.");
    return;
  }

  if (accion === "sel") {
    enviarMenuAccionCompromiso(remitente, item);
  } else if (accion === "pf") {
    ejecutarPagoCompromiso(remitente, miembro, item, item.monto, state, sheet, code, fechaInfo);
  } else if (accion === "pc") {
    guardarSesionUsuario(remitente, { flujo: "pagar_custom", execKey: item.execKey, nombre: item.nombre });
    enviarMensajeWhatsApp(remitente, "✏️ Escribe el *monto exacto* que pagaste por *" + item.nombre + "*:\n_Ejemplo: 158.40_\n_(Escribe `cancelar` para salir)_");
  } else if (accion === "sn") {
    ejecutarPostergacionCompromiso(remitente, miembro, item, 3, state, sheet, code, fechaInfo);
  }
}

// ============================================================================
// 6. PAGAR, DESPAGAR, POSTERGAR Y EDITAR CUOTA DE PRÉSTAMO
// ============================================================================
function formatearCuentaRegresiva_(diff) {
  if (diff < -1) return "⚠️ Vencido hace " + Math.abs(diff) + " días";
  if (diff === -1) return "⚠️ Vencido ayer";
  if (diff === 0) return "🚨 HOY";
  if (diff === 1) return "⏳ Mañana";
  return "En " + diff + " días";
}

function enviarListaPendientesInteractiva(remitente, state, fechaInfo) {
  const pendientes = obtenerCompromisosPendientesMes(state, fechaInfo.anio, fechaInfo.mesNum, fechaInfo.ym, false);
  if (pendientes.length === 0) {
    enviarMensajeWhatsApp(remitente, "🎉 *¡Todo al día en " + fechaInfo.ym + "!*\nNo tienes pagos fijos ni cuotas pendientes este mes.");
    return;
  }
  let total = 0;
  const lineas = pendientes.map(function (p, idx) {
    total += p.monto;
    const diff = p.diaVence - fechaInfo.diaHoy;
    const tag = diff <= 1 ? formatearCuentaRegresiva_(diff) : ("Día " + p.diaVence);
    const snTag = (p.snoozeUntil && p.snoozeUntil > fechaInfo.hoyStr) ? (" ⏰(hasta " + p.snoozeUntil.slice(5) + ")") : "";
    return (idx + 1) + ". *" + p.nombre + "* — S/ " + p.monto.toFixed(2) + " _(" + tag + ")_" + snTag;
  });

  const cuerpo = "📅 *PAGOS PENDIENTES (" + fechaInfo.ym + ")*\n\n" +
    lineas.join("\n") +
    "\n───────────────\n" +
    "🔒 *Total por pagar:* *S/ " + total.toFixed(2) + "*\n\n" +
    "_Toca el botón abajo o responde rápido:_ `p 1` · `compartamos pagar`";

  const filas = pendientes.slice(0, 10).map(function (p) {
    return {
      id: "sel|" + p.execKey,
      title: truncarTexto(p.nombre, 24),
      description: truncarTexto("S/ " + p.monto.toFixed(2) + " · Vence día " + p.diaVence + " (" + p.responsable + ")", 72)
    };
  });
  enviarListaWhatsApp(remitente, cuerpo, "Gestionar pago", "Compromisos del mes", filas);
}

function manejarComandoDespagar(remitente, miembro, query, state, sheet, code, fechaInfo) {
  const todos = obtenerCompromisosPendientesMes(state, fechaInfo.anio, fechaInfo.mesNum, fechaInfo.ym, true);
  const pagados = todos.filter(function (p) { return p.paid; });
  const qNorm = normalizarTexto(query);
  const item = pagados.find(function (p) {
    return normalizarTexto(p.nombre).indexOf(qNorm) !== -1 || normalizarTexto(p.nombreBase || p.nombre).indexOf(qNorm) !== -1;
  });
  if (!item) {
    enviarMensajeWhatsApp(remitente, "⚠️ No encontré un pago marcado como pagado que coincida con *" + query + "* este mes.");
    return;
  }
  state.monthlyExecution = state.monthlyExecution || {};
  if (state.monthlyExecution[item.execKey]) {
    state.monthlyExecution[item.execKey].paid = false;
    state.monthlyExecution[item.execKey].updatedAt = new Date().toISOString();
    delete state.monthlyExecution[item.execKey].paidTs;
  }
  guardarEstadoCompleto(sheet, code, state, miembro + " (WA)", true, false);
  const disp = calcularDisponibleMes(state, fechaInfo.ym);
  enviarMensajeWhatsApp(remitente,
    "↩️ *Pago revertido a Pendiente*\n" +
    "• *Concepto:* " + item.nombre + "\n" +
    "• *Dinero Libre:* S/ " + disp.libre.toFixed(2)
  );
}

function manejarEditarCuotaPrestamo(remitente, miembro, texto, state, sheet, code, fechaInfo) {
  const sinCmd = texto.replace(/^(cuota|letra)\s+/i, "").trim();
  const partes = separarQueryYNumero(normalizarTexto(sinCmd), false);
  if (!partes.query || !partes.numero) {
    enviarMensajeWhatsApp(remitente, "⚠️ Formato: `cuota compartamos 3`\n_(Indica el número de cuota que corresponde a este mes)_");
    return;
  }
  const loans = (state.loans || []).filter(function (l) { return !l.deleted; });
  const loan = loans.find(function (l) { return normalizarTexto(l.name).indexOf(partes.query) !== -1; });
  if (!loan) {
    enviarMensajeWhatsApp(remitente, "⚠️ No encontré ningún préstamo que coincida con *" + partes.query + "*.");
    return;
  }
  const numCuota = Math.round(partes.numero);
  if (numCuota < 1 || numCuota > loan.totalInstallments) {
    enviarMensajeWhatsApp(remitente, "⚠️ *" + loan.name + "* tiene *" + loan.totalInstallments + " cuotas* en total. Indica un número entre `1` y `" + loan.totalInstallments + "`.");
    return;
  }
  loan.startMonth = desplazarMes(fechaInfo.ym, -(numCuota - 1));
  loan.updatedAt = new Date().toISOString();
  const finMes = desplazarMes(loan.startMonth, loan.totalInstallments - 1);
  guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Cuota)", true, false);
  enviarMensajeWhatsApp(remitente,
    "🔢 *Letra Actualizada (" + miembro + ")*\n" +
    "• *Préstamo:* " + loan.name + "\n" +
    "• *Este mes (" + fechaInfo.ym + "):* *Letra " + numCuota + " de " + loan.totalInstallments + "*\n" +
    "• *Vigencia:* " + loan.startMonth + " → " + finMes
  );
}

function ejecutarPagoCompromiso(remitente, miembro, item, montoReal, state, sheet, code, fechaInfo) {
  const avisoPico = verificarPicoRecibo_(state, item, montoReal);
  state.monthlyExecution = state.monthlyExecution || {};
  state.monthlyExecution[item.execKey] = {
    paid: true,
    actualAmount: Number(montoReal),
    paidAt: fechaInfo.hoyStr,
    paidBy: miembro,
    paidTs: Date.now(),
    updatedAt: new Date().toISOString(),
    fromWhatsApp: true
  };
  if (Number(montoReal) >= 150) {
    registrarMuestraPago_(state, fechaInfo, Number(montoReal), "outflow_wave");
  }
  guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Pago)", true, false);
  const disp = calcularDisponibleMes(state, fechaInfo.ym);
  const cicloInfo = calcularDiasAlProximoPago_(fechaInfo, (state.habits && state.habits.learnedPayday));
  const lineaCiclo = (cicloInfo && disp.libre > 0)
    ? ("\n🎯 *Hasta próx. pago (~día " + cicloInfo.typicalDay + "):* S/ " + (disp.libre / cicloInfo.dias).toFixed(2) + "/día _(" + cicloInfo.dias + "d)_")
    : "";
  enviarMensajeWhatsApp(remitente,
    "✅ *Pago Registrado (" + miembro + ")*\n" +
    "• *Compromiso:* " + item.nombre + "\n" +
    "• *Monto Pagado:* S/ " + Number(montoReal).toFixed(2) + "\n" +
    "• *Alarma Calendar:* Apagada automáticamente 🔕" +
    (avisoPico ? ("\n" + avisoPico) : "") + "\n" +
    "───────────────\n" +
    "🔒 *Aún Separado:* S/ " + disp.separado.toFixed(2) + "\n" +
    "✅ *Dinero Libre:* S/ " + disp.libre.toFixed(2) + " _(S/ " + disp.cuotaDiaria.toFixed(2) + "/día)_" +
    lineaCiclo + "\n" +
    "_Si fue un error, responde_ `z`"
  );
  notificarEspejoPareja(remitente,
    "🤝 *Aviso Familiar (" + miembro + ")*\n" +
    "Se marcó como pagado: *" + item.nombre + "* por *S/ " + Number(montoReal).toFixed(2) + "*.\n" +
    "✅ Dinero libre del mes: *S/ " + disp.libre.toFixed(2) + "*"
  );
}

function ejecutarPostergacionCompromiso(remitente, miembro, item, dias, state, sheet, code, fechaInfo) {
  const fechaDestino = new Date(fechaInfo.ahora.getTime() + dias * 86400000);
  const snoozeStr = Utilities.formatDate(fechaDestino, "America/Lima", "yyyy-MM-dd");
  state.monthlyExecution = state.monthlyExecution || {};
  const actual = state.monthlyExecution[item.execKey] || { paid: false, actualAmount: item.monto };
  actual.snoozeUntil = snoozeStr;
  actual.updatedAt = new Date().toISOString();
  state.monthlyExecution[item.execKey] = actual;
  guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Postergar)", false, false);
  enviarMensajeWhatsApp(remitente,
    "⏰ *Alerta Postergada (" + dias + (dias === 1 ? " día" : " días") + ")*\n" +
    "• *Compromiso:* " + item.nombre + " (S/ " + item.monto.toFixed(2) + ")\n" +
    "• *Te volveré a recordar el:* *" + snoozeStr + "*\n" +
    "_Sigue apareciendo en `p` y separado en tu presupuesto._"
  );
}

function buscarCompromiso(state, fechaInfo, query, incluirPagados) {
  const q = normalizarTexto(query);
  if (!q) return null;
  const lista = obtenerCompromisosPendientesMes(state, fechaInfo.anio, fechaInfo.mesNum, fechaInfo.ym, incluirPagados);
  if (/^\d+$/.test(q)) {
    const idx = parseInt(q, 10) - 1;
    return (idx >= 0 && idx < lista.length) ? lista[idx] : null;
  }
  let match = lista.find(function (p) { return normalizarTexto(p.nombreBase || p.nombre) === q; });
  if (match) return match;
  match = lista.find(function (p) {
    return normalizarTexto(p.nombre).indexOf(q) !== -1 || normalizarTexto(p.nombreBase || p.nombre).indexOf(q) !== -1;
  });
  return match || null;
}

// ============================================================================
// 7. FLUJOS GUIADOS Y COMANDOS EN 1 LÍNEA
// ============================================================================
function manejarPasoSesionTexto(remitente, miembro, texto, sesion, state, sheet, code, fechaInfo) {
  if (sesion.flujo === "pagar_custom") {
    const monto = extraerNumero(texto);
    if (!monto || monto <= 0) {
      enviarMensajeWhatsApp(remitente, "⚠️ Escribe un número válido (ej. `158.40`) o escribe `cancelar`.");
      return;
    }
    const todos = obtenerCompromisosPendientesMes(state, fechaInfo.anio, fechaInfo.mesNum, fechaInfo.ym, true);
    const item = todos.find(function (p) { return p.execKey === sesion.execKey; });
    limpiarSesionUsuario(remitente);
    if (!item) {
      enviarMensajeWhatsApp(remitente, "⚠️ No encontré el compromiso seleccionado.");
      return;
    }
    ejecutarPagoCompromiso(remitente, miembro, item, monto, state, sheet, code, fechaInfo);
    return;
  }

  if (sesion.flujo === "nuevo_fijo") {
    if (sesion.paso === 1) {
      sesion.datos.name = capitalizar(texto);
      sesion.paso = 2;
      guardarSesionUsuario(remitente, sesion);
      enviarMensajeWhatsApp(remitente, "💰 *Nuevo Gasto Fijo (2/3)*\n\n¿Cuál es el monto mensual en soles de *" + sesion.datos.name + "*?\n_Ejemplo: 95_");
      return;
    }
    if (sesion.paso === 2) {
      const m = extraerNumero(texto);
      if (!m || m <= 0) {
        enviarMensajeWhatsApp(remitente, "⚠️ Ingresa un monto válido (ej. `95`).");
        return;
      }
      sesion.datos.amount = m;
      sesion.paso = 3;
      guardarSesionUsuario(remitente, sesion);
      enviarMensajeWhatsApp(remitente, "📅 *Nuevo Gasto Fijo (3/3)*\n\n¿Qué día del mes vence (1 al 31)?\n_Ejemplo: 15_");
      return;
    }
    if (sesion.paso === 3) {
      const dia = Math.round(extraerNumero(texto) || 0);
      if (dia < 1 || dia > 31) {
        enviarMensajeWhatsApp(remitente, "⚠️ Ingresa un día válido entre 1 y 31.");
        return;
      }
      sesion.datos.dueDay = dia;
      sesion.paso = 4;
      guardarSesionUsuario(remitente, sesion);
      const resumen = "📌 *Confirma el Nuevo Gasto Fijo:*\n" +
        "• *Nombre:* " + sesion.datos.name + "\n" +
        "• *Monto:* S/ " + sesion.datos.amount.toFixed(2) + "/mes\n" +
        "• *Vence:* Día " + sesion.datos.dueDay + " (Todo el año)";
      enviarBotonesWhatsApp(remitente, resumen, [
        { id: "wiz_ok", title: "✅ Guardar Fijo" },
        { id: "wiz_no", title: "❌ Cancelar" }
      ]);
      return;
    }
  }

  if (sesion.flujo === "nuevo_prestamo") {
    if (sesion.paso === 1) {
      sesion.datos.name = capitalizar(texto);
      sesion.paso = 2;
      guardarSesionUsuario(remitente, sesion);
      enviarMensajeWhatsApp(remitente, "💰 *Nuevo Préstamo (2/5)*\n\n¿Cuál es la *cuota mensual* en soles de *" + sesion.datos.name + "*?\n_Ejemplo: 642_");
      return;
    }
    if (sesion.paso === 2) {
      const c = extraerNumero(texto);
      if (!c || c <= 0) {
        enviarMensajeWhatsApp(remitente, "⚠️ Ingresa una cuota válida (ej. `642`).");
        return;
      }
      sesion.datos.monthlyPayment = c;
      sesion.paso = 3;
      guardarSesionUsuario(remitente, sesion);
      enviarMensajeWhatsApp(remitente, "🔢 *Nuevo Préstamo (3/5)*\n\n¿Cuántas *cuotas totales* tiene?\n_Ejemplo: 6_");
      return;
    }
    if (sesion.paso === 3) {
      const n = Math.round(extraerNumero(texto) || 0);
      if (n < 1 || n > 360) {
        enviarMensajeWhatsApp(remitente, "⚠️ Ingresa un número válido de cuotas (ej. `6`).");
        return;
      }
      sesion.datos.totalInstallments = n;
      sesion.paso = 4;
      guardarSesionUsuario(remitente, sesion);
      enviarMensajeWhatsApp(remitente, "📅 *Nuevo Préstamo (4/5)*\n\n¿Qué *día del mes* vence la cuota (1 al 31)?\n_Ejemplo: 2_");
      return;
    }
    if (sesion.paso === 4) {
      const d = Math.round(extraerNumero(texto) || 0);
      if (d < 1 || d > 31) {
        enviarMensajeWhatsApp(remitente, "⚠️ Ingresa un día válido entre 1 y 31.");
        return;
      }
      sesion.datos.dueDay = d;
      sesion.paso = 5;
      guardarSesionUsuario(remitente, sesion);
      enviarBotonesWhatsApp(remitente,
        "💵 *Nuevo Préstamo (5/5)*\n\n¿Es una deuda que ya venías pagando o un desembolso nuevo que entra a tu caja este mes?",
        [
          { id: "loan_old", title: "Deuda anterior" },
          { id: "loan_new", title: "Nuevo desembolso" },
          { id: "wiz_no", title: "❌ Cancelar" }
        ]
      );
      return;
    }
    if (sesion.paso === 52) {
      const cuotaActual = Math.round(extraerNumero(texto) || 0);
      if (cuotaActual < 1 || cuotaActual > sesion.datos.totalInstallments) {
        enviarMensajeWhatsApp(remitente, "⚠️ Indica un número de cuota entre `1` y `" + sesion.datos.totalInstallments + "`.");
        return;
      }
      sesion.datos.currentInstallment = cuotaActual;
      sesion.datos.startMonth = desplazarMes(fechaInfo.ym, -(cuotaActual - 1));
      sesion.paso = 6;
      guardarSesionUsuario(remitente, sesion);
      enviarConfirmacionWizardPrestamo(remitente, sesion.datos, fechaInfo.ym);
      return;
    }
    if (sesion.paso === 55) {
      const cash = extraerNumero(texto);
      if (!cash || cash <= 0) {
        enviarMensajeWhatsApp(remitente, "⚠️ Ingresa el monto desembolsado en soles (ej. `4000`).");
        return;
      }
      sesion.datos.disbursedCash = cash;
      sesion.paso = 6;
      guardarSesionUsuario(remitente, sesion);
      enviarConfirmacionWizardPrestamo(remitente, sesion.datos, fechaInfo.ym);
    }
  }
}

function enviarConfirmacionWizardPrestamo(remitente, d, ymActual) {
  const startM = d.startMonth || ymActual;
  const finM = desplazarMes(startM, d.totalInstallments - 1);
  const cuotaActual = d.currentInstallment || 1;
  const tipoTxt = d.disbursementType === "new_cash"
    ? ("Nuevo desembolso (+S/ " + d.disbursedCash.toFixed(2) + " a caja)")
    : "Deuda anterior";
  const resumen = "🏦 *Confirma el Nuevo Préstamo:*\n" +
    "• *Entidad:* " + d.name + "\n" +
    "• *Cuota:* S/ " + d.monthlyPayment.toFixed(2) + " x " + d.totalInstallments + " meses\n" +
    "• *Este mes (" + ymActual + "):* Letra " + cuotaActual + " de " + d.totalInstallments + "\n" +
    "• *Vigencia:* " + startM + " → " + finM + "\n" +
    "• *Vence:* Día " + d.dueDay + " de cada mes\n" +
    "• *Tipo:* " + tipoTxt;
  enviarBotonesWhatsApp(remitente, resumen, [
    { id: "wiz_ok", title: "✅ Guardar Préstamo" },
    { id: "wiz_no", title: "❌ Cancelar" }
  ]);
}

function finalizarSesionGuiada(remitente, miembro, sesion, state, sheet, code, fechaInfo) {
  limpiarSesionUsuario(remitente);
  const nowIso = new Date().toISOString();

  if (sesion.flujo === "nuevo_fijo") {
    const nuevoFijo = {
      id: "wa-fix-" + Date.now(),
      name: sesion.datos.name,
      amount: Number(sesion.datos.amount),
      dueDay: Number(sesion.datos.dueDay),
      type: "exact",
      owner: miembro,
      activeMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      fromWhatsApp: true,
      updatedAt: nowIso
    };
    state.fixedRules = state.fixedRules || [];
    state.fixedRules.push(nuevoFijo);
    guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Fijo)", true, false);
    const disp = calcularDisponibleMes(state, fechaInfo.ym);
    enviarMensajeWhatsApp(remitente,
      "✅ *Gasto Fijo Creado (" + miembro + ")*\n" +
      "• *" + nuevoFijo.name + "*: S/ " + nuevoFijo.amount.toFixed(2) + " (Día " + nuevoFijo.dueDay + ")\n" +
      "• Alarma de Google Calendar creada automáticamente.\n" +
      "───────────────\n" +
      "✅ *Dinero Libre:* S/ " + disp.libre.toFixed(2)
    );
    notificarEspejoPareja(remitente, "📌 *Nuevo Gasto Fijo (" + miembro + ")*: " + nuevoFijo.name + " — S/ " + nuevoFijo.amount.toFixed(2) + " (Día " + nuevoFijo.dueDay + ").");
    return;
  }

  if (sesion.flujo === "nuevo_prestamo") {
    const startMonth = sesion.datos.startMonth || fechaInfo.ym;
    const cuotaActual = sesion.datos.currentInstallment || 1;
    const nuevoLoan = {
      id: "wa-loan-" + Date.now(),
      name: sesion.datos.name,
      mode: "fixed",
      principal: Number(sesion.datos.monthlyPayment) * Number(sesion.datos.totalInstallments),
      tea: 0,
      monthlyInsurance: 0,
      monthlyPayment: Number(sesion.datos.monthlyPayment),
      startMonth: startMonth,
      totalInstallments: Number(sesion.datos.totalInstallments),
      dueDay: Number(sesion.datos.dueDay),
      owner: miembro,
      disbursementType: sesion.datos.disbursementType || "existing",
      disbursedCash: Number(sesion.datos.disbursedCash || 0),
      disbursementMonth: sesion.datos.disbursementType === "new_cash" ? fechaInfo.ym : "",
      fromWhatsApp: true,
      updatedAt: nowIso
    };
    state.loans = state.loans || [];
    state.loans.push(nuevoLoan);
    guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Préstamo)", true, false);
    const disp = calcularDisponibleMes(state, fechaInfo.ym);
    enviarMensajeWhatsApp(remitente,
      "✅ *Préstamo Registrado (" + miembro + ")*\n" +
      "• *" + nuevoLoan.name + "*: S/ " + nuevoLoan.monthlyPayment.toFixed(2) + " x " + nuevoLoan.totalInstallments + " cuotas (Día " + nuevoLoan.dueDay + ")\n" +
      "• *Letra de este mes:* C" + cuotaActual + "/" + nuevoLoan.totalInstallments + " _(Inicio: " + nuevoLoan.startMonth + ")_\n" +
      "───────────────\n" +
      "✅ *Dinero Libre:* S/ " + disp.libre.toFixed(2) + "\n" +
      "_Para marcarla pagada ahora responde:_ `" + nuevoLoan.name.toLowerCase() + " pagar`"
    );
    notificarEspejoPareja(remitente, "🏦 *Nuevo Préstamo (" + miembro + ")*: " + nuevoLoan.name + " — Cuota S/ " + nuevoLoan.monthlyPayment.toFixed(2) + " (Letra " + cuotaActual + "/" + nuevoLoan.totalInstallments + ").");
  }
}

function manejarIngresoFijoUnaLinea(remitente, miembro, texto, state, sheet, code, fechaInfo) {
  const sinCmd = texto.replace(/^(if|ingreso\s+fijo)\s+/i, "").trim();
  const matchMonto = sinCmd.match(/(\d+(?:[.,]\d{1,2})?)/);
  if (!matchMonto) {
    enviarMensajeWhatsApp(remitente, "⚠️ Formato: `ingreso fijo sueldo 3200` o `if sueldo 3200`");
    return;
  }
  const amount = parseFloat(matchMonto[1].replace(",", "."));
  let name = sinCmd.replace(/s\/\s*/gi, "").replace(matchMonto[0], "").replace(/\s+/g, " ").trim() || "Ingreso Fijo";
  name = capitalizar(name);
  state.incomes = state.incomes || [];
  state.incomes.push({
    id: "wa-" + Date.now(),
    name: name,
    amount: amount,
    recurring: "monthly",
    month: fechaInfo.ym,
    date: fechaInfo.hoyStr,
    dayOfWeek: fechaInfo.diaSemana,
    owner: miembro,
    fromWhatsApp: true,
    updatedAt: new Date().toISOString()
  });
  if (amount >= 300) {
    registrarMuestraPago_(state, fechaInfo, amount, "income");
  }
  guardarEstadoCompleto(sheet, code, state, miembro + " (WA)", false, false);
  const disp = calcularDisponibleMes(state, fechaInfo.ym);
  enviarMensajeWhatsApp(remitente,
    "💰 *Ingreso Fijo Mensual Agregado (" + miembro + ")*\n" +
    "• *Concepto:* " + name + "\n" +
    "• *Monto:* +S/ " + amount.toFixed(2) + "/mes\n" +
    "───────────────\n" +
    "✅ *Dinero Libre:* S/ " + disp.libre.toFixed(2) + " _(S/ " + disp.cuotaDiaria.toFixed(2) + "/día)_"
  );
  if (amount >= 300 && disp.libre >= 200) {
    enviarSugerenciaBoveda_(remitente, state, disp.libre);
  }
}

function manejarGastoFijoUnaLinea(remitente, miembro, texto, state, sheet, code, fechaInfo) {
  const match = texto.match(/^fijo\s+(.+?)\s+(\d+(?:[.,]\d{1,2})?)(?:\s+(?:d[ií]a|d)\s*(\d{1,2}))?$/i);
  if (!match) {
    enviarMensajeWhatsApp(remitente, "⚠️ Formato: `fijo internet 95 d15`\n_(O escribe `nf` para hacerlo paso a paso)_");
    return;
  }
  const name = capitalizar(match[1].trim());
  const amount = parseFloat(match[2].replace(",", "."));
  const dueDay = match[3] ? Math.max(1, Math.min(31, parseInt(match[3], 10))) : 15;
  finalizarSesionGuiada(remitente, miembro, { flujo: "nuevo_fijo", datos: { name: name, amount: amount, dueDay: dueDay } }, state, sheet, code, fechaInfo);
}

function manejarPrestamoUnaLinea(remitente, miembro, texto, state, sheet, code, fechaInfo) {
  const match = texto.match(/^(?:pr[eé]stamo|prest)\s+(.+?)\s+(\d+(?:[.,]\d{1,2})?)\s*x\s*(\d{1,3})(?:\s+(?:d[ií]a|d)\s*(\d{1,2}))?(?:\s+(?:cuota|letra|c)\s*(\d{1,3}))?(?:\s+desembolso\s+(\d+(?:[.,]\d{1,2})?))?$/i);
  if (!match) {
    enviarMensajeWhatsApp(remitente, "⚠️ Formato: `prest compartamos 642 x 6 d2 c3`\n_(O escribe `np` para hacerlo paso a paso)_");
    return;
  }
  const name = capitalizar(match[1].trim());
  const monthlyPayment = parseFloat(match[2].replace(",", "."));
  const totalInstallments = parseInt(match[3], 10);
  const dueDay = match[4] ? Math.max(1, Math.min(31, parseInt(match[4], 10))) : 15;
  const currentInstallment = match[5] ? Math.max(1, Math.min(totalInstallments, parseInt(match[5], 10))) : 1;
  const disbursedCash = match[6] ? parseFloat(match[6].replace(",", ".")) : 0;
  const startMonth = desplazarMes(fechaInfo.ym, -(currentInstallment - 1));
  const sesionSim = {
    flujo: "nuevo_prestamo",
    datos: {
      name: name,
      monthlyPayment: monthlyPayment,
      totalInstallments: totalInstallments,
      dueDay: dueDay,
      currentInstallment: currentInstallment,
      startMonth: startMonth,
      disbursementType: disbursedCash > 0 ? "new_cash" : "existing",
      disbursedCash: disbursedCash
    }
  };
  finalizarSesionGuiada(remitente, miembro, sesionSim, state, sheet, code, fechaInfo);
}

// ============================================================================
// 8. REGISTRO DE MOVIMIENTOS, TOPES, EDICIÓN RÁPIDA Y CONSULTAS
// ============================================================================
function registrarYConfirmarMovimiento(remitente, miembro, mov, state, sheet, code, fechaInfo, origenTag, omitirDupCheck) {
  let notaHabito = "";
  if (mov.tipo === "expense") {
    const resHab = aplicarReglasHabitos_(state, mov, Boolean(mov.metodoExplicito));
    if (resHab) notaHabito = "\n🧠 _Clasificado por tu hábito (" + resHab + ")_";

    if (!omitirDupCheck) {
      const dup = detectarPosibleDuplicado_(state, mov);
      if (dup) {
        guardarSesionUsuario(remitente, { flujo: "confirmar_duplicado", mov: mov, origenTag: origenTag || "" });
        enviarBotonesWhatsApp(remitente,
          "⚠️ *Posible gasto duplicado*\n\n" +
          "Hace menos de 15 min ya registraste:\n" +
          "• *" + dup.name + "* — S/ " + Number(dup.amount).toFixed(2) + " (" + dup.method + ")\n\n" +
          "¿Quieres registrar *" + mov.concepto + "* (S/ " + Number(mov.monto).toFixed(2) + ") igual?",
          [
            { id: "dup_ok", title: "✅ Registrar igual" },
            { id: "dup_no", title: "❌ Es duplicado" }
          ]
        );
        return;
      }
    }
  }

  aplicarMovimientoAlEstado(state, mov, fechaInfo);

  if (mov.tipo === "income" && Number(mov.monto) >= 300) {
    registrarMuestraPago_(state, fechaInfo, Number(mov.monto), "income");
  } else if (mov.tipo === "expense") {
    const rawMes = calcularMesCrudo_(state, fechaInfo.ym);
    if ((rawMes.varios + rawMes.fijosPagados) >= 150) {
      registrarMuestraPago_(state, fechaInfo, rawMes.varios + rawMes.fijosPagados, "outflow_wave");
    }
  }

  guardarEstadoCompleto(sheet, code, state, miembro + " (WA)", false, false);
  const disp = calcularDisponibleMes(state, fechaInfo.ym);
  const signo = mov.tipo === "income" ? "+" : "-";
  const emoji = mov.tipo === "income" ? "💰" : "💸";
  const alertaTope = mov.tipo === "expense" ? verificarTopeCategoria(state, fechaInfo.ym, mov.categoria) : "";
  const alertaRitmo = mov.tipo === "expense" ? verificarRitmoCategoria_(state, fechaInfo.ym, mov.categoria, fechaInfo) : "";
  const encabezado = origenTag ? (origenTag + "\n") : "";
  const cicloInfo = calcularDiasAlProximoPago_(fechaInfo, (state.habits && state.habits.learnedPayday));
  const lineaCiclo = (cicloInfo && disp.libre > 0)
    ? ("\n🎯 *Hasta próx. pago (~día " + cicloInfo.typicalDay + "):* S/ " + (disp.libre / cicloInfo.dias).toFixed(2) + "/día _(" + cicloInfo.dias + "d)_")
    : "";

  enviarMensajeWhatsApp(remitente,
    encabezado +
    emoji + " *Registrado (" + miembro + ")*\n" +
    "• *Concepto:* " + mov.concepto + "\n" +
    "• *Monto:* " + signo + "S/ " + mov.monto.toFixed(2) + "\n" +
    "• *Detalle:* " + mov.categoria + " (" + mov.metodo + ")" +
    notaHabito +
    (alertaTope ? ("\n" + alertaTope) : "") +
    (alertaRitmo ? ("\n" + alertaRitmo) : "") + "\n" +
    "───────────────\n" +
    "✅ *Dinero Libre:* S/ " + disp.libre.toFixed(2) + "\n" +
    "🚦 *Cuota sugerida hoy:* S/ " + disp.cuotaDiaria.toFixed(2) + "/día" +
    lineaCiclo + "\n" +
    "_Edita con_ `cat ...` / `metodo ...` _o anula con_ `z`"
  );

  if (mov.tipo === "income" && Number(mov.monto) >= 300 && disp.libre >= 200) {
    enviarSugerenciaBoveda_(remitente, state, disp.libre);
  }

  if (mov.tipo === "expense" && mov.monto >= Number(BOT_CONFIG.MONTO_ALERTA_PAREJA || 999999)) {
    notificarEspejoPareja(remitente,
      "🔔 *Gasto Relevante (" + miembro + ")*\n" +
      "• " + mov.concepto + ": *-S/ " + mov.monto.toFixed(2) + "* (" + mov.metodo + ")\n" +
      "✅ Dinero libre del mes: *S/ " + disp.libre.toFixed(2) + "*"
    );
  }
}

function obtenerTopesEstado_(state) {
  const deEstado = (state && state.settings && state.settings.categoryBudgets) || {};
  const resultado = {};
  CATEGORIAS_UNIFICADAS.forEach(function (cat) {
    if (deEstado[cat] !== undefined && deEstado[cat] !== null) {
      resultado[cat] = Number(deEstado[cat]) || 0;
    } else {
      resultado[cat] = Number((BOT_CONFIG.TOPES_CATEGORIA && BOT_CONFIG.TOPES_CATEGORIA[cat]) || 0);
    }
  });
  return resultado;
}

function verificarTopeCategoria(state, ym, categoria) {
  const topes = obtenerTopesEstado_(state);
  const limite = Number(topes[categoria] || 0);
  if (limite <= 0) return "";
  const gastado = (state.variableExpenses || [])
    .filter(function (v) { return !v.deleted && v.month === ym && v.category === categoria; })
    .reduce(function (a, b) { return a + Number(b.amount || 0); }, 0);
  const pct = Math.round((gastado / limite) * 100);
  if (pct >= 100) {
    return "🚨 *Tope excedido (" + pct + "%):* Llevas S/ " + gastado.toFixed(2) + " de S/ " + limite.toFixed(2) + " en " + categoria;
  }
  if (pct >= 80) {
    return "⚠️ *Cerca del tope (" + pct + "%):* Llevas S/ " + gastado.toFixed(2) + " de S/ " + limite.toFixed(2) + " en " + categoria;
  }
  return "";
}

function extraerTimestampWa_(id) {
  const m = String(id || "").match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

function corregirUltimoGastoWA(state, campo, valorCrudo) {
  const varList = state.variableExpenses || [];
  let bestIdx = -1;
  let bestTs = -1;
  varList.forEach(function (v, idx) {
    if (!v.deleted && String(v.id || "").indexOf("wa-") === 0) {
      const ts = extraerTimestampWa_(v.id);
      if (ts > bestTs) {
        bestTs = ts;
        bestIdx = idx;
      }
    }
  });

  if (bestIdx === -1) {
    return { ok: false, msg: "ℹ️ No encontré un gasto reciente de WhatsApp para editar." };
  }

  const v = normalizarTexto(valorCrudo);
  if (campo === "method") {
    let metodo = capitalizar(valorCrudo);
    if (/yape/.test(v)) metodo = "Yape";
    else if (/plin/.test(v)) metodo = "Plin";
    else if (/efectivo|cash/.test(v)) metodo = "Efectivo";
    else if (/prestamo/.test(v)) metodo = "Dinero del Préstamo";
    else if (/tarjeta|debito|credito|transf/.test(v)) metodo = "Transferencia / Débito";
    varList[bestIdx].method = metodo;
    varList[bestIdx].updatedAt = new Date().toISOString();
    aprenderDeCorreccion_(state, varList[bestIdx].name, null, metodo);
    return { ok: true, msg: "✏️ *Método actualizado y aprendido:* " + varList[bestIdx].name + " → *" + metodo + "*" };
  }

  if (campo === "category") {
    let cat = normalizarCategoria_(valorCrudo);
    if (/transp|gasolina|taxi|grifo/.test(v)) cat = "Transporte / Gasolina";
    else if (/salida|comida|rest|almuerzo/.test(v)) cat = "Salidas / Comida fuera";
    else if (/salud|farmacia|medic/.test(v)) cat = "Salud / Imprevistos";
    else if (/hijo|familia|colegio/.test(v)) cat = "Hijos / Familia";
    else if (/alim|bodega|mercado|super/.test(v)) cat = "Alimentación / Bodega";
    else if (/otro|personal|ropa|gusto/.test(v)) cat = "Otros / Personal";
    varList[bestIdx].category = cat;
    varList[bestIdx].updatedAt = new Date().toISOString();
    aprenderDeCorreccion_(state, varList[bestIdx].name, cat, null);
    return { ok: true, msg: "✏️ *Categoría actualizada y aprendida:* " + varList[bestIdx].name + " → *" + cat + "*" };
  }
  return { ok: false, msg: "⚠️ Campo no soportado." };
}

function generarBusquedaConceptoWhatsApp(state, termino, ymActual) {
  const qNorm = normalizarTexto(termino);
  const todos = (state.variableExpenses || []).filter(function (v) {
    return !v.deleted && (normalizarTexto(v.name || "").indexOf(qNorm) !== -1 || normalizarTexto(v.category || "").indexOf(qNorm) !== -1);
  });
  const delMes = todos.filter(function (v) { return v.month === ymActual; });
  const lista = delMes.length > 0 ? delMes : todos.slice(0, 10);
  if (lista.length === 0) {
    return "🔍 No encontré gastos que coincidan con *" + termino + "*.";
  }
  const total = lista.reduce(function (a, b) { return a + Number(b.amount || 0); }, 0);
  const titulo = delMes.length > 0
    ? ("🔍 *Búsqueda \"" + termino + "\" (" + ymActual + ")*")
    : ("🔍 *Búsqueda \"" + termino + "\" (Histórico reciente)*");
  const lineas = lista.slice(0, 8).map(function (v) {
    return "• " + v.name + ": *S/ " + Number(v.amount).toFixed(2) + "* (" + v.method + " · " + v.month + ")";
  });
  return titulo + "\n\n" + lineas.join("\n") + "\n───────────────\n💸 *Total encontrado:* *S/ " + total.toFixed(2) + "* (" + lista.length + " reg.)";
}

function generarMensajeDashboard() {
  const ssUrl = SpreadsheetApp.getActiveSpreadsheet().getUrl();
  const webUrl = (BOT_CONFIG.DASHBOARD_URL && BOT_CONFIG.DASHBOARD_URL.indexOf("PEGA_AQUI") === -1)
    ? BOT_CONFIG.DASHBOARD_URL
    : "_(Aún no configurada en Script Properties: DASHBOARD_URL)_";
  return [
    "💻 *ACCESOS FINANZAHOGAR PE v3.0*",
    "",
    "🌐 *Dashboard Web:*",
    webUrl,
    "",
    "📊 *Excel / Google Sheets:*",
    ssUrl,
    "",
    "🔑 *Código Familiar:* `" + BOT_CONFIG.CODIGO_FAMILIAR + "`",
    "_Escribe `pdf` si deseas recibir el resumen en archivo PDF aquí mismo._"
  ].join("\n");
}

function enviarPdfEstadoCuenta(remitente, state, ym) {
  try {
    actualizarHojaLegibleExcel(state);
    SpreadsheetApp.flush();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(READABLE_SHEET);
    if (!sheet) {
      enviarMensajeWhatsApp(remitente, "⚠️ Aún no existe la hoja de resumen para exportar.");
      return;
    }
    const exportUrl = "https://docs.google.com/spreadsheets/d/" + ss.getId() +
      "/export?format=pdf&gid=" + sheet.getSheetId() +
      "&size=A4&portrait=false&fitw=true&sheetnames=true&printtitle=false&pagenumbers=true&gridlines=true&fzr=true";
    const pdfRes = UrlFetchApp.fetch(exportUrl, {
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    if (pdfRes.getResponseCode() !== 200) {
      Logger.log("Error exportando PDF: " + pdfRes.getResponseCode());
      enviarMensajeWhatsApp(remitente, "⚠️ No pude generar el PDF automático. Puedes verlo directo aquí:\n" + ss.getUrl());
      return;
    }
    const fileName = "FinanzaHogar_" + ym + ".pdf";
    const pdfBlob = pdfRes.getBlob().setName(fileName).setContentType("application/pdf");
    const uploadUrl = "https://graph.facebook.com/" + BOT_CONFIG.META_API_VERSION + "/" + BOT_CONFIG.META_PHONE_ID + "/media";
    const uploadRes = UrlFetchApp.fetch(uploadUrl, {
      method: "post",
      headers: { Authorization: "Bearer " + BOT_CONFIG.META_TOKEN },
      payload: { messaging_product: "whatsapp", type: "application/pdf", file: pdfBlob },
      muteHttpExceptions: true
    });
    const uploadJson = JSON.parse(uploadRes.getContentText() || "{}");
    if (!uploadJson.id) {
      Logger.log("Error subiendo PDF a Meta: " + uploadRes.getContentText());
      enviarMensajeWhatsApp(remitente, "⚠️ No pude adjuntar el PDF a WhatsApp. Ábrelo desde tu hoja:\n" + ss.getUrl());
      return;
    }
    enviarPayloadMeta({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: remitente,
      type: "document",
      document: { id: uploadJson.id, filename: fileName, caption: "📄 Resumen FinanzaHogar PE (" + ym + ")" }
    });
  } catch (e) {
    Logger.log("Error en enviarPdfEstadoCuenta: " + e.toString());
    enviarMensajeWhatsApp(remitente, "⚠️ Ocurrió un error generando el PDF. Usa `d` para abrir el Google Sheet.");
  }
}

// ============================================================================
// 9. PARSERS DE TEXTO, MEDIA RESILIENTE (GEMINI + GROQ + OCR.SPACE) Y CÁLCULOS
// ============================================================================
function normalizarCategoria_(catRaw) {
  const s = normalizarTexto(catRaw);
  for (let i = 0; i < CATEGORIAS_UNIFICADAS.length; i++) {
    if (normalizarTexto(CATEGORIAS_UNIFICADAS[i]) === s) return CATEGORIAS_UNIFICADAS[i];
  }
  if (/transp|gasolina|taxi|grifo|uber/.test(s)) return "Transporte / Gasolina";
  if (/salida|comida|rest|almuerzo|cena|pollo|chifa/.test(s)) return "Salidas / Comida fuera";
  if (/salud|farmacia|medic|botica|doctor/.test(s)) return "Salud / Imprevistos";
  if (/hijo|familia|colegio|utiles/.test(s)) return "Hijos / Familia";
  if (/otro|personal/.test(s)) return "Otros / Personal";
  return "Alimentación / Bodega";
}

function interpretarTextoFinanciero(texto, miembro, ymActual) {
  const matchMonto = texto.match(/(\d+(?:[.,]\d{1,2})?)/);
  if (!matchMonto) return null;
  const monto = parseFloat(matchMonto[1].replace(",", "."));
  if (isNaN(monto) || monto <= 0) return null;

  const limpio = texto.replace(/s\/\s*/gi, "").replace(matchMonto[0], "").replace(/\s+/g, " ").trim();
  const lower = normalizarTexto(limpio);

  let metodo = "Yape";
  if (/\bplin\b/i.test(lower)) metodo = "Plin";
  else if (/\befectivo|cash\b/i.test(lower)) metodo = "Efectivo";
  else if (/\bprestamo\b/i.test(lower)) metodo = "Dinero del Préstamo";
  else if (/\btarjeta|debito|credito|pos|transf\b/i.test(lower)) metodo = "Transferencia / Débito";
  else if (/\byape\b/i.test(lower)) metodo = "Yape";

  let concepto = limpio
    .replace(/\b(yape|plin|efectivo|tarjeta|debito|d[eé]bito|credito|cr[eé]dito|cash)\b/gi, "")
    .replace(/\b(hoy|ayer|gaste|gast[eé]|pague|pagu[eé]|compre|compr[eé]|soles)\b/gi, "")
    .replace(/^\s*(en|de|por|con|el|la|un|una)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!concepto) concepto = "Movimiento WhatsApp";
  concepto = capitalizar(concepto);

  const esIngreso = /\b(sueldo|ingreso|extra|bono|gratificacion|grati|abono|cobro|pago recibido|devolucion)\b/i.test(lower);
  if (esIngreso) {
    return {
      tipo: "income",
      concepto: concepto,
      monto: monto,
      metodo: metodo,
      categoria: "Ingreso Extra",
      miembro: miembro,
      mes: ymActual
    };
  }

  let categoria = "Alimentación / Bodega";
  if (/\b(gasolina|grifo|taxi|uber|indriver|mototaxi|pasaje|colectivo|peaje|cochera)\b/i.test(lower)) {
    categoria = "Transporte / Gasolina";
  } else if (/\b(menu|almuerzo|cena|desayuno|pollo|chifa|ceviche|pizza|cafe|restaurante|antojo|helado)\b/i.test(lower)) {
    categoria = "Salidas / Comida fuera";
  } else if (/\b(farmacia|botica|medico|doctor|pastilla|clinica|salud)\b/i.test(lower)) {
    categoria = "Salud / Imprevistos";
  } else if (/\b(colegio|utiles|lonchera|juguete|panal|ropa|hija|hijo)\b/i.test(lower)) {
    categoria = "Hijos / Familia";
  } else if (/\b(personal|peluqueria|barberia|regalo|suscripcion|netflix|spotify|gusto)\b/i.test(lower)) {
    categoria = "Otros / Personal";
  }

  return {
    tipo: "expense",
    concepto: concepto,
    monto: monto,
    metodo: metodo,
    categoria: categoria,
    miembro: miembro,
    mes: ymActual
  };
}

function interpretarMovimientoBoveda(texto, miembro, ymActual) {
  const matchMonto = texto.match(/(\d+(?:[.,]\d{1,2})?)/);
  if (!matchMonto) return null;
  const amount = parseFloat(matchMonto[1].replace(",", "."));
  if (isNaN(amount) || amount <= 0) return null;
  const isWithdraw = /^(retiro\s+b[oó]veda|retirar\s+b[oó]veda|sacar\s+b[oó]veda)/i.test(texto.trim());
  let note = texto
    .replace(/^(retiro\s+b[oó]veda|retirar\s+b[oó]veda|sacar\s+b[oó]veda|ahorro|ahorrar|guardar\s+b[oó]veda|b[oó]veda)\b/i, "")
    .replace(/s\/\s*/gi, "")
    .replace(matchMonto[0], "")
    .replace(/\s+/g, " ")
    .trim();
  if (!note) note = isWithdraw ? "Retiro desde WhatsApp" : "Ahorro desde WhatsApp";
  return {
    type: isWithdraw ? "withdraw" : "deposit",
    amount: amount,
    note: capitalizar(note),
    goal: "Ahorro Familiar",
    owner: miembro,
    month: ymActual
  };
}

function descargarMediaMeta_(mediaId, mediaKind) {
  if (!BOT_CONFIG.META_TOKEN) return null;
  const metaInfoUrl = "https://graph.facebook.com/" + BOT_CONFIG.META_API_VERSION + "/" + mediaId;
  const infoRes = UrlFetchApp.fetch(metaInfoUrl, {
    headers: { Authorization: "Bearer " + BOT_CONFIG.META_TOKEN },
    muteHttpExceptions: true
  });
  if (infoRes.getResponseCode() !== 200) {
    Logger.log("Error info media Meta: " + infoRes.getContentText());
    return null;
  }
  const infoJson = JSON.parse(infoRes.getContentText() || "{}");
  if (!infoJson.url) return null;

  const binRes = UrlFetchApp.fetch(infoJson.url, {
    headers: { Authorization: "Bearer " + BOT_CONFIG.META_TOKEN },
    muteHttpExceptions: true
  });
  if (binRes.getResponseCode() !== 200) {
    Logger.log("Error descargando binario Meta HTTP " + binRes.getResponseCode());
    return null;
  }

  const blob = binRes.getBlob();
  const bytes = blob.getBytes();
  if (!bytes || bytes.length === 0 || bytes.length > MAX_MEDIA_BYTES) {
    Logger.log("Media vacío o supera 8 MB (" + (bytes ? bytes.length : 0) + " bytes)");
    return null;
  }

  let mimeType = infoJson.mime_type || blob.getContentType() || "";
  mimeType = String(mimeType).split(";")[0].trim().toLowerCase();
  if (mimeType === "image/jpg") mimeType = "image/jpeg";
  if (!mimeType || mimeType === "application/octet-stream") {
    mimeType = mediaKind === "audio" ? "audio/ogg" : "image/jpeg";
  }

  return {
    blob: blob,
    mimeType: mimeType,
    base64Data: Utilities.base64Encode(bytes)
  };
}

function procesarMediaResiliente(mediaId, mediaKind, caption, miembro, ymActual) {
  try {
    const media = descargarMediaMeta_(mediaId, mediaKind);
    if (!media) return null;

    // 1. Intentar con Gemini (fallback automático entre modelos)
    const resGemini = analizarMediaConGemini_(media, mediaKind, caption);
    if (resGemini && resGemini.monto && Number(resGemini.monto) > 0) {
      resGemini.proveedor = "Gemini";
      return resGemini;
    }

    // 2. Plan B para Audio: Groq Whisper (opcional si GROQ_API_KEY está configurada)
    if (mediaKind === "audio" && BOT_CONFIG.GROQ_API_KEY) {
      const textoAudio = transcribirConGroqWhisper_(media.blob);
      if (textoAudio) {
        const parsed = interpretarTextoFinanciero(textoAudio, miembro, ymActual);
        if (parsed && parsed.monto > 0) {
          parsed.transcripcion = textoAudio;
          parsed.proveedor = "Groq Whisper";
          return parsed;
        }
      }
    }

    // 3. Plan B para Imagen: OCR.Space (opcional si OCR_SPACE_API_KEY está configurada)
    if (mediaKind === "image" && BOT_CONFIG.OCR_SPACE_API_KEY) {
      const textoOcr = extraerTextoConOcrSpace_(media.base64Data, media.mimeType);
      if (textoOcr) {
        const parsedOcr = parsearComprobantePeruOcr_(textoOcr, caption, miembro, ymActual);
        if (parsedOcr && parsedOcr.monto > 0) {
          parsedOcr.proveedor = "OCR.Space";
          return parsedOcr;
        }
      }
    }

    return null;
  } catch (e) {
    Logger.log("Error procesarMediaResiliente: " + e.toString());
    return null;
  }
}

function analizarMediaConGemini_(media, mediaKind, caption) {
  if (!BOT_CONFIG.GEMINI_API_KEY) return null;
  const catsStr = CATEGORIAS_UNIFICADAS.join(", ");
  const prompt = mediaKind === "audio"
    ? "Escucha esta nota de voz en español de Perú sobre un gasto o ingreso personal. Devuelve ÚNICAMENTE un JSON válido sin texto extra: {\"tipo\": \"expense o income\", \"monto\": 0.00, \"concepto\": \"descripcion corta\", \"metodo\": \"Yape, Plin, Efectivo o Transferencia / Débito\", \"categoria\": \"" + catsStr + "\", \"transcripcion\": \"texto corto transcrito\"}"
    : "Analiza esta captura de pago o boleta en Perú (Yape, Plin, transferencia o ticket). Nota del usuario: '" + caption + "'. Devuelve ÚNICAMENTE un JSON válido sin texto extra: {\"tipo\": \"expense o income\", \"monto\": 0.00, \"concepto\": \"comercio o destinatario corto\", \"metodo\": \"Yape, Plin, Efectivo o Transferencia / Débito\", \"categoria\": \"" + catsStr + "\"}";

  const payloadStr = JSON.stringify({
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: media.mimeType, data: media.base64Data } }] }],
    generationConfig: { responseMimeType: "application/json" }
  });

  const fetchOpts = {
    method: "post",
    contentType: "application/json",
    payload: payloadStr,
    muteHttpExceptions: true
  };

  const modelos = obtenerModelosGemini_();
  const intentosDiag = [];

  for (let i = 0; i < modelos.length; i++) {
    const modelName = modelos[i];
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + modelName + ":generateContent?key=" + BOT_CONFIG.GEMINI_API_KEY;
    let res = UrlFetchApp.fetch(url, fetchOpts);
    let code = res.getResponseCode();

    if (code === 503 || code === 429) {
      Utilities.sleep(1500);
      res = UrlFetchApp.fetch(url, fetchOpts);
      code = res.getResponseCode();
    }

    intentosDiag.push(modelName + ":" + code);

    if (code === 200) {
      try {
        const aiJson = JSON.parse(res.getContentText());
        const partes = (aiJson.candidates && aiJson.candidates[0] && aiJson.candidates[0].content && aiJson.candidates[0].content.parts) || [];
        const partesFinales = partes.filter(function (p) { return !p.thought && p.text; });
        const partesUsar = partesFinales.length > 0 ? partesFinales : partes;
        const textoParte = partesUsar.map(function (p) { return p.text || ""; }).join("").trim();
        const limpio = textoParte.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
        const jsonMatch = limpio.match(/\{[\s\S]*\}/);
        const parsedJson = JSON.parse(jsonMatch ? jsonMatch[0] : limpio);
        CacheService.getScriptCache().put("gemini_working_model", modelName, 3600);
        SCRIPT_PROPS.setProperty("LAST_MEDIA_DIAG", new Date().toISOString() + " | " + mediaKind + " (" + media.mimeType + ") -> " + intentosDiag.join(", "));
        return parsedJson;
      } catch (parseErr) {
        Logger.log("Error parseando JSON de " + modelName + ": " + parseErr.toString());
        intentosDiag[intentosDiag.length - 1] = modelName + ":200-JSON_ERR";
      }
    } else {
      Logger.log("Gemini (" + modelName + ") HTTP " + code + ": " + truncarTexto(res.getContentText(), 240));
    }
  }
  SCRIPT_PROPS.setProperty("LAST_MEDIA_DIAG", new Date().toISOString() + " | " + mediaKind + " (" + media.mimeType + ") FAILED -> " + intentosDiag.join(", "));
  return null;
}

function transcribirConGroqWhisper_(blob) {
  try {
    const audioBlob = blob.copyBlob().setName("nota.ogg");
    const res = UrlFetchApp.fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "post",
      headers: { Authorization: "Bearer " + BOT_CONFIG.GROQ_API_KEY },
      payload: {
        file: audioBlob,
        model: "whisper-large-v3-turbo",
        language: "es",
        response_format: "json"
      },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) {
      Logger.log("Error Groq HTTP " + res.getResponseCode() + ": " + res.getContentText());
      return null;
    }
    const json = JSON.parse(res.getContentText() || "{}");
    return json.text ? String(json.text).trim() : null;
  } catch (e) {
    Logger.log("Error Groq Whisper: " + e.toString());
    return null;
  }
}

function extraerTextoConOcrSpace_(base64Data, mimeType) {
  try {
    const dataUri = "data:" + mimeType + ";base64," + base64Data;
    const res = UrlFetchApp.fetch("https://api.ocr.space/parse/image", {
      method: "post",
      headers: { apikey: BOT_CONFIG.OCR_SPACE_API_KEY },
      payload: {
        base64Image: dataUri,
        language: "spa",
        OCREngine: "2",
        isOverlayRequired: "false"
      },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) {
      Logger.log("Error OCR.Space HTTP " + res.getResponseCode());
      return null;
    }
    const json = JSON.parse(res.getContentText() || "{}");
    const parsed = json.ParsedResults && json.ParsedResults[0];
    return (parsed && parsed.ParsedText) ? String(parsed.ParsedText).trim() : null;
  } catch (e) {
    Logger.log("Error OCR.Space: " + e.toString());
    return null;
  }
}

function parsearComprobantePeruOcr_(ocrText, caption, miembro, ymActual) {
  const lower = normalizarTexto(ocrText + " " + (caption || ""));
  let metodo = "Yape";
  if (/\bplin\b/.test(lower)) metodo = "Plin";
  else if (/\bbcp|bbva|interbank|scotiabank|transferencia\b/.test(lower)) metodo = "Transferencia / Débito";

  const matchMonto = ocrText.match(/(?:s\/\.?|pen)\s*(\d+(?:[.,]\d{1,2})?)/i) || ocrText.match(/(\d+[.,]\d{2})/);
  if (!matchMonto) return null;
  const monto = parseFloat(matchMonto[1].replace(",", "."));
  if (isNaN(monto) || monto <= 0) return null;

  const esIngreso = /\bte yapeo|recibiste|abono recibido\b/.test(lower);
  const textoBase = (caption ? (caption + " ") : "") + monto + " " + metodo;
  const parsed = interpretarTextoFinanciero(textoBase, miembro, ymActual) || {};
  return {
    tipo: esIngreso ? "income" : "expense",
    monto: monto,
    concepto: caption || ("Comprobante " + metodo),
    metodo: metodo,
    categoria: parsed.categoria || "Alimentación / Bodega"
  };
}

function aplicarMovimientoAlEstado(state, mov, fechaInfo) {
  const f = fechaInfo || obtenerFechaLima();
  const id = "wa-" + Date.now();
  const nowIso = new Date().toISOString();
  if (mov.tipo === "income") {
    state.incomes = state.incomes || [];
    state.incomes.push({
      id: id,
      name: mov.concepto + " (WA)",
      amount: mov.monto,
      recurring: "once",
      month: mov.mes,
      date: f.hoyStr,
      dayOfWeek: f.diaSemana,
      owner: mov.miembro,
      fromWhatsApp: true,
      updatedAt: nowIso
    });
  } else {
    state.variableExpenses = state.variableExpenses || [];
    state.variableExpenses.unshift({
      id: id,
      month: mov.mes,
      date: f.hoyStr,
      dayOfWeek: f.diaSemana,
      name: mov.concepto,
      amount: mov.monto,
      method: mov.metodo,
      category: normalizarCategoria_(mov.categoria),
      owner: mov.miembro,
      fromWhatsApp: true,
      updatedAt: nowIso
    });
  }
}

function aplicarMovimientoBoveda(state, movBoveda) {
  const f = obtenerFechaLima();
  const id = "wa-" + Date.now();
  state.vaultTransactions = state.vaultTransactions || [];
  state.vaultTransactions.unshift({
    id: id,
    month: movBoveda.month,
    date: f.hoyStr,
    dayOfWeek: f.diaSemana,
    type: movBoveda.type,
    amount: movBoveda.amount,
    note: movBoveda.note,
    goal: movBoveda.goal,
    owner: movBoveda.owner,
    fromWhatsApp: true,
    updatedAt: new Date().toISOString()
  });
}

function deshacerUltimoMovimientoWA(state) {
  const candidatos = [];
  const nowIso = new Date().toISOString();

  (state.variableExpenses || []).forEach(function (v) {
    if (!v.deleted && String(v.id).indexOf("wa-") === 0) {
      candidatos.push({ tipo: "var", item: v, ts: extraerTimestampWa_(v.id), label: "Gasto: " + v.name + " (S/ " + Number(v.amount).toFixed(2) + ")" });
    }
  });
  (state.incomes || []).forEach(function (i) {
    if (!i.deleted && String(i.id).indexOf("wa-") === 0) {
      candidatos.push({ tipo: "inc", item: i, ts: extraerTimestampWa_(i.id), label: "Ingreso: " + i.name + " (S/ " + Number(i.amount).toFixed(2) + ")" });
    }
  });
  (state.vaultTransactions || []).forEach(function (t) {
    if (!t.deleted && String(t.id).indexOf("wa-") === 0) {
      candidatos.push({ tipo: "vau", item: t, ts: extraerTimestampWa_(t.id), label: "Bóveda: " + t.note + " (S/ " + Number(t.amount).toFixed(2) + ")" });
    }
  });
  (state.fixedRules || []).forEach(function (r) {
    if (!r.deleted && String(r.id).indexOf("wa-") === 0) {
      candidatos.push({ tipo: "fix", item: r, ts: extraerTimestampWa_(r.id), label: "Gasto Fijo: " + r.name });
    }
  });
  (state.loans || []).forEach(function (l) {
    if (!l.deleted && String(l.id).indexOf("wa-") === 0) {
      candidatos.push({ tipo: "loan", item: l, ts: extraerTimestampWa_(l.id), label: "Préstamo: " + l.name });
    }
  });

  const ejec = state.monthlyExecution || {};
  Object.keys(ejec).forEach(function (k) {
    if (ejec[k] && ejec[k].paid && ejec[k].fromWhatsApp && ejec[k].paidTs) {
      candidatos.push({
        tipo: "pay",
        key: k,
        ts: Number(ejec[k].paidTs),
        label: "Pago de compromiso (S/ " + Number(ejec[k].actualAmount || 0).toFixed(2) + ")"
      });
    }
  });

  if (candidatos.length === 0) return "ℹ️ No hay ningún movimiento reciente de WhatsApp para deshacer.";
  candidatos.sort(function (a, b) { return b.ts - a.ts; });
  const top = candidatos[0];

  if (top.tipo === "pay") {
    state.monthlyExecution[top.key].paid = false;
    state.monthlyExecution[top.key].updatedAt = nowIso;
    delete state.monthlyExecution[top.key].paidTs;
  } else if (top.item) {
    top.item.deleted = true;
    top.item.deletedAt = nowIso;
    top.item.updatedAt = nowIso;
  }
  return "↩️ *Movimiento anulado:*\n• " + top.label;
}

function diferenciaMeses_(ymA, ymB) {
  const a = String(ymA || "").split("-").map(Number);
  const b = String(ymB || "").split("-").map(Number);
  if (a.length !== 2 || b.length !== 2) return 0;
  return (b[0] - a[0]) * 12 + (b[1] - a[1]);
}

function calcularMesCrudo_(state, ym) {
  const sp = ym.split("-").map(Number);
  const anioNum = sp[0];
  const mesNum = sp[1];
  const ejec = state.monthlyExecution || {};

  const ingresos = (state.incomes || [])
    .filter(function (i) { return !i.deleted && (i.recurring === "monthly" || i.month === ym); })
    .reduce(function (a, b) { return a + Number(b.amount || 0); }, 0);

  const desembolsos = (state.loans || [])
    .filter(function (l) { return !l.deleted && l.disbursementType === "new_cash" && l.disbursementMonth === ym; })
    .reduce(function (a, b) { return a + Number(b.disbursedCash || 0); }, 0);

  let fijosTotal = 0;
  let fijosPagados = 0;

  (state.fixedRules || []).forEach(function (r) {
    if (r.deleted) return;
    const activos = (Array.isArray(r.activeMonths) && r.activeMonths.length > 0) ? r.activeMonths : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    if (activos.indexOf(mesNum) === -1) return;
    const key = ym + "__" + r.id;
    const reg = ejec[key] || {};
    const pagado = Boolean(reg.paid);
    const hasActual = pagado && reg.actualAmount !== undefined && reg.actualAmount !== null && !isNaN(Number(reg.actualAmount));
    const monto = hasActual ? Number(reg.actualAmount) : Number(r.amount || 0);
    fijosTotal += monto;
    if (pagado) fijosPagados += monto;
  });

  (state.loans || []).forEach(function (l) {
    if (l.deleted) return;
    const spLoan = String(l.startMonth || "").split("-").map(Number);
    if (spLoan.length !== 2) return;
    const idx = (anioNum - spLoan[0]) * 12 + (mesNum - spLoan[1]);
    if (idx >= 0 && idx < Number(l.totalInstallments || 1)) {
      const key = ym + "__" + l.id;
      const reg = ejec[key] || {};
      const pagado = Boolean(reg.paid);
      const hasActual = pagado && reg.actualAmount !== undefined && reg.actualAmount !== null && !isNaN(Number(reg.actualAmount));
      const monto = hasActual ? Number(reg.actualAmount) : Number(l.monthlyPayment || 0);
      fijosTotal += monto;
      if (pagado) fijosPagados += monto;
    }
  });

  const varios = (state.variableExpenses || [])
    .filter(function (v) { return !v.deleted && v.month === ym; })
    .reduce(function (a, b) { return a + Number(b.amount || 0); }, 0);

  const bovedaMes = (state.vaultTransactions || [])
    .filter(function (t) { return !t.deleted && t.month === ym; })
    .reduce(function (a, t) {
      return a + (t.type === "withdraw" ? -Number(t.amount || 0) : Number(t.amount || 0));
    }, 0);

  return { ingresos: ingresos, desembolsos: desembolsos, fijosTotal: fijosTotal, fijosPagados: fijosPagados, varios: varios, bovedaMes: bovedaMes };
}

/**
 * Calcula saldo disponible del mes incluyendo Rollover desde settings.startMonth + initialBalance.
 * Equivalente exacto a js/finance.js calculateMonthMetrics().
 */
function calcularDisponibleMes(state, ym) {
  const fechaInfo = obtenerFechaLima();
  const settings = (state && state.settings) || {};
  const startMonth = /^\d{4}-\d{2}$/.test(String(settings.startMonth || "")) ? settings.startMonth : fechaInfo.ym;
  const initialBalance = Number(settings.initialBalance || 0);

  let rollover = 0;
  if (ym === startMonth) {
    rollover = initialBalance;
  } else if (ym > startMonth) {
    const steps = Math.min(120, Math.max(0, diferenciaMeses_(startMonth, ym)));
    let cursor = startMonth;
    let carry = initialBalance;
    for (let i = 0; i < steps; i++) {
      const prev = calcularMesCrudo_(state, cursor);
      const enManoPrev = carry + prev.ingresos + prev.desembolsos - prev.bovedaMes - prev.fijosPagados - prev.varios;
      const sepPrev = prev.fijosTotal - prev.fijosPagados;
      carry = enManoPrev - sepPrev;
      cursor = desplazarMes(cursor, 1);
    }
    rollover = carry;
  }

  const raw = calcularMesCrudo_(state, ym);
  const enMano = rollover + raw.ingresos + raw.desembolsos - raw.bovedaMes - raw.fijosPagados - raw.varios;
  const separado = raw.fijosTotal - raw.fijosPagados;
  const libre = enMano - separado;

  const sp = ym.split("-").map(Number);
  const ultimoDiaMes = new Date(sp[0], sp[1], 0).getDate();
  const diasRestantes = (ym === fechaInfo.ym) ? Math.max(1, ultimoDiaMes - fechaInfo.diaHoy + 1) : ultimoDiaMes;
  const cuotaDiaria = libre > 0 ? (libre / diasRestantes) : 0;

  const bovedaTotal = (state.vaultTransactions || [])
    .filter(function (t) { return !t.deleted; })
    .reduce(function (a, t) {
      return a + (t.type === "withdraw" ? -Number(t.amount || 0) : Number(t.amount || 0));
    }, 0);

  return {
    rollover: rollover,
    enMano: enMano,
    separado: separado,
    libre: libre,
    bovedaTotal: bovedaTotal,
    bovedaMes: raw.bovedaMes,
    varios: raw.varios,
    cuotaDiaria: cuotaDiaria,
    diasRestantes: diasRestantes,
    startMonth: startMonth
  };
}

function generarMenuAyudaWhatsApp(miembro) {
  return [
    "🤖 *FINANZAHOGAR PE v3.1* (" + miembro + ")",
    "",
    "⚡ *Atajos de 1 letra:*",
    "• `s` Saldo · `p` Pendientes · `b` Bóveda · `c` Categorías",
    "• `u` Últimos · `d` Dashboard · `z` Deshacer · `pdf` Reporte",
    "",
    "📝 *Registro Rápido:*",
    "• `gasolina 30` / `almuerzo 45 efectivo` / `sueldo 3200`",
    "• `ahorro 150` · `retiro boveda 50` · 📸 Foto · 🎙️ Voz",
    "",
    "📅 *Pagos y Préstamos (orden libre):*",
    "• `compartamos pagar` · `p 1` · `ya pague luz 158.40`",
    "• Escribe solo `compartamos` para ver botones al instante",
    "• `compartamos postergar 5` · `despagar luz` · `cuota compartamos 3`",
    "• `nf` (nuevo fijo) · `np` (nuevo préstamo)",
    "• 1 línea: `fijo internet 95 d15` · `prest compartamos 642 x 6 d2 c3`",
    "",
    "🧠 *Hábitos Inteligentes:*",
    "• `habitos` Ver lo aprendido (ciclo de pago, comercios, recurrentes)",
    "• `coach` Diagnóstico personalizado con Gemini",
    "• `olvidar <comercio>` Borrar regla memorizada",
    "",
    "⚙️ *Inicio y Búsqueda:*",
    "• `inicio 2026-12 500` · `mes 2026-11` · `buscar gasolina`",
    "• `cat salud` · `metodo efectivo`"
  ].join("\n");
}

function generarResumenSaldoWhatsApp(state, ym) {
  const d = calcularDisponibleMes(state, ym);
  const fechaInfo = obtenerFechaLima();
  const cicloInfo = (ym === fechaInfo.ym) ? calcularDiasAlProximoPago_(fechaInfo, (state.habits && state.habits.learnedPayday)) : null;
  const lineas = [
    "📊 *RESUMEN FINANZAHOGAR (" + ym + ")*",
    "",
    "🔄 *Saldo Inicial / Rollover:* S/ " + d.rollover.toFixed(2),
    "🏦 *Dinero en Mano Hoy:* S/ " + d.enMano.toFixed(2),
    "🔒 *Separado (Por Pagar):* S/ " + d.separado.toFixed(2),
    "✅ *DINERO LIBRE REAL:* *S/ " + d.libre.toFixed(2) + "*",
    "🚦 *Cuota sugerida:* S/ " + d.cuotaDiaria.toFixed(2) + "/día _(" + d.diasRestantes + "d rest.)_"
  ];
  if (cicloInfo && d.libre > 0) {
    lineas.push("🎯 *Hasta próx. pago (~día " + cicloInfo.typicalDay + "):* S/ " + (d.libre / cicloInfo.dias).toFixed(2) + "/día _(" + cicloInfo.dias + "d)_");
  }
  lineas.push(
    "🛡️ *Bóveda de Ahorro:* S/ " + d.bovedaTotal.toFixed(2),
    "💸 *Gastos Varios del Mes:* S/ " + d.varios.toFixed(2)
  );
  return lineas.join("\n");
}

function generarResumenBovedaWhatsApp(state, ym) {
  const d = calcularDisponibleMes(state, ym);
  return [
    "🛡️ *BÓVEDA DE AHORRO FAMILIAR*",
    "",
    "💰 *Saldo Total Blindado:* *S/ " + d.bovedaTotal.toFixed(2) + "*",
    "📆 *Movimiento Neto en " + ym + ":* S/ " + d.bovedaMes.toFixed(2),
    "",
    "_Guardar:_ `ahorro 100` · _Retirar:_ `retiro boveda 50`"
  ].join("\n");
}

function generarResumenCategoriasWhatsApp(state, ym) {
  const gastos = (state.variableExpenses || []).filter(function (v) { return !v.deleted && v.month === ym; });
  if (gastos.length === 0) return "ℹ️ Aún no hay gastos varios registrados en *" + ym + "*.";
  const mapa = {};
  let total = 0;
  gastos.forEach(function (g) {
    const cat = normalizarCategoria_(g.category);
    const m = Number(g.amount) || 0;
    mapa[cat] = (mapa[cat] || 0) + m;
    total += m;
  });
  const topes = obtenerTopesEstado_(state);
  const ordenadas = Object.keys(mapa).sort(function (a, b) { return mapa[b] - mapa[a]; });
  const lineas = ordenadas.map(function (cat) {
    const pct = total > 0 ? Math.round((mapa[cat] / total) * 100) : 0;
    const tope = Number(topes[cat] || 0);
    const topeTxt = tope > 0 ? (" · Tope " + Math.round((mapa[cat] / tope) * 100) + "%") : "";
    return "• *" + cat + "*: S/ " + mapa[cat].toFixed(2) + " (" + pct + "%" + topeTxt + ")";
  });
  return [
    "📂 *GASTOS POR CATEGORÍA (" + ym + ")*",
    "",
    lineas.join("\n"),
    "───────────────",
    "💸 *Total Gastos Varios:* *S/ " + total.toFixed(2) + "*"
  ].join("\n");
}

function generarUltimosMovimientosWhatsApp(state) {
  const items = [];
  (state.variableExpenses || []).forEach(function (v) {
    if (!v.deleted && String(v.id).indexOf("wa-") === 0) {
      items.push({ ts: extraerTimestampWa_(v.id), txt: "💸 -" + Number(v.amount).toFixed(2) + " · " + v.name + " (" + v.owner + ")" });
    }
  });
  (state.incomes || []).forEach(function (i) {
    if (!i.deleted && String(i.id).indexOf("wa-") === 0) {
      items.push({ ts: extraerTimestampWa_(i.id), txt: "💰 +" + Number(i.amount).toFixed(2) + " · " + i.name + " (" + i.owner + ")" });
    }
  });
  (state.vaultTransactions || []).forEach(function (t) {
    if (!t.deleted && String(t.id).indexOf("wa-") === 0) {
      const s = t.type === "withdraw" ? "-" : "+";
      items.push({ ts: extraerTimestampWa_(t.id), txt: "🛡️ " + s + Number(t.amount).toFixed(2) + " · " + t.note + " (" + t.owner + ")" });
    }
  });
  if (items.length === 0) return "ℹ️ Aún no hay movimientos registrados desde WhatsApp.";
  items.sort(function (a, b) { return b.ts - a.ts; });
  return "🕒 *ÚLTIMOS MOVIMIENTOS WHATSAPP*\n\n" +
    items.slice(0, 5).map(function (x) { return "• " + x.txt; }).join("\n") +
    "\n\n_Responde_ `z` _para anular el más reciente._";
}

// ============================================================================
// 10. ENVÍO A META CLOUD API (URL CORREGIDA + PLANTILLA 24H)
// ============================================================================
function enviarPayloadMeta(payloadObj) {
  if (!BOT_CONFIG.META_TOKEN || !BOT_CONFIG.META_PHONE_ID) {
    Logger.log("Meta credentials no configuradas en Script Properties.");
    return false;
  }
  const url = "https://graph.facebook.com/" + BOT_CONFIG.META_API_VERSION + "/" + BOT_CONFIG.META_PHONE_ID + "/messages";
  const res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + BOT_CONFIG.META_TOKEN },
    payload: JSON.stringify(payloadObj),
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    Logger.log("Error Meta (" + res.getResponseCode() + "): " + res.getContentText());
    return false;
  }
  return true;
}

function enviarMensajeWhatsApp(telefono, texto) {
  return enviarPayloadMeta({
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: telefono,
    type: "text",
    text: { preview_url: false, body: texto }
  });
}

function enviarBotonesWhatsApp(telefono, cuerpoTexto, botones) {
  return enviarPayloadMeta({
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: telefono,
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: truncarTexto(cuerpoTexto, 1024) },
      action: {
        buttons: botones.slice(0, 3).map(function (b) {
          return { type: "reply", reply: { id: b.id, title: truncarTexto(b.title, 20) } };
        })
      }
    }
  });
}

function enviarListaWhatsApp(telefono, cuerpoTexto, textoBoton, tituloSeccion, filas) {
  return enviarPayloadMeta({
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: telefono,
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: truncarTexto(cuerpoTexto, 1024) },
      action: {
        button: truncarTexto(textoBoton, 20),
        sections: [{ title: truncarTexto(tituloSeccion, 24), rows: filas.slice(0, 10) }]
      }
    }
  });
}

function enviarPlantillaAlertaWhatsApp_(telefono, nombreCompromiso, montoTxt, estadoTxt) {
  if (!BOT_CONFIG.META_ALERT_TEMPLATE_NAME) return false;
  return enviarPayloadMeta({
    messaging_product: "whatsapp",
    to: telefono,
    type: "template",
    template: {
      name: BOT_CONFIG.META_ALERT_TEMPLATE_NAME,
      language: { code: BOT_CONFIG.META_ALERT_TEMPLATE_LANG || "es_PE" },
      components: [{
        type: "body",
        parameters: [
          { type: "text", text: truncarTexto(nombreCompromiso, 60) },
          { type: "text", text: montoTxt },
          { type: "text", text: truncarTexto(estadoTxt, 60) }
        ]
      }]
    }
  });
}

function dentroVentana24h_(telefono) {
  const raw = PropertiesService.getScriptProperties().getProperty("last_wa_in_" + telefono);
  if (!raw) return false;
  const elapsed = Date.now() - Number(raw);
  return elapsed >= 0 && elapsed < (23.5 * 3600 * 1000);
}

function notificarEspejoPareja(remitenteActual, mensaje) {
  if (!BOT_CONFIG.NOTIFICAR_PAREJA) return;
  const usuarios = BOT_CONFIG.USUARIOS_AUTORIZADOS || {};
  Object.keys(usuarios).forEach(function (tel) {
    if (tel !== remitenteActual && dentroVentana24h_(tel)) {
      enviarMensajeWhatsApp(tel, mensaje);
    }
  });
}

// ============================================================================
// 11. SESIONES TEMPORALES, UTILIDADES Y MERGE DE ESTADO
// ============================================================================
function obtenerSesionUsuario(telefono) {
  const raw = PropertiesService.getScriptProperties().getProperty("ses_" + telefono);
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    if (Date.now() - (obj.ts || 0) > 15 * 60 * 1000) {
      limpiarSesionUsuario(telefono);
      return null;
    }
    return obj;
  } catch (e) {
    return null;
  }
}

function guardarSesionUsuario(telefono, obj) {
  obj.ts = Date.now();
  PropertiesService.getScriptProperties().setProperty("ses_" + telefono, JSON.stringify(obj));
}

function limpiarSesionUsuario(telefono) {
  PropertiesService.getScriptProperties().deleteProperty("ses_" + telefono);
}

function obtenerFechaLima() {
  const ahora = new Date();
  const isoDow = Number(Utilities.formatDate(ahora, "America/Lima", "u"));
  return {
    ahora: ahora,
    anio: Number(Utilities.formatDate(ahora, "America/Lima", "yyyy")),
    mesNum: Number(Utilities.formatDate(ahora, "America/Lima", "M")),
    diaHoy: Number(Utilities.formatDate(ahora, "America/Lima", "d")),
    diaSemana: isoDow % 7, // 0=Dom, 1=Lun .. 6=Sáb
    ym: Utilities.formatDate(ahora, "America/Lima", "yyyy-MM"),
    hoyStr: Utilities.formatDate(ahora, "America/Lima", "yyyy-MM-dd")
  };
}

function desplazarMes(ym, deltaMeses) {
  const sp = ym.split("-").map(Number);
  const total = sp[0] * 12 + (sp[1] - 1) + deltaMeses;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return ny + "-" + String(nm).padStart(2, "0");
}

function normalizarTexto(str) {
  return String(str || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

function capitalizar(str) {
  const s = String(str || "").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "";
}

function extraerNumero(texto) {
  const m = String(texto || "").match(/(\d+(?:[.,]\d{1,2})?)/);
  return m ? parseFloat(m[1].replace(",", ".")) : null;
}

function truncarTexto(str, max) {
  const s = String(str || "");
  return s.length > max ? (s.slice(0, max - 1) + "…") : s;
}

function parseTs_(isoOrMs) {
  if (typeof isoOrMs === "number") return isoOrMs;
  if (!isoOrMs) return 0;
  const t = Date.parse(String(isoOrMs));
  return isNaN(t) ? 0 : t;
}

function migrarEstado_(raw) {
  const s = (raw && typeof raw === "object") ? raw : {};
  const fechaInfo = obtenerFechaLima();
  const settings = (s.settings && typeof s.settings === "object") ? s.settings : {};
  s.schemaVersion = 3;
  s.version = Math.max(1, Number(s.version || 1));
  s.updatedAt = s.updatedAt || new Date().toISOString();
  s.settings = {
    startMonth: /^\d{4}-\d{2}$/.test(String(settings.startMonth || "")) ? settings.startMonth : fechaInfo.ym,
    initialBalance: Number(settings.initialBalance || 0),
    categoryBudgets: Object.assign({}, BOT_CONFIG.TOPES_CATEGORIA, settings.categoryBudgets || {})
  };
  s.incomes = Array.isArray(s.incomes) ? s.incomes : [];
  s.fixedRules = Array.isArray(s.fixedRules) ? s.fixedRules : [];
  s.loans = Array.isArray(s.loans) ? s.loans : [];
  s.variableExpenses = Array.isArray(s.variableExpenses) ? s.variableExpenses : [];
  s.vaultTransactions = Array.isArray(s.vaultTransactions) ? s.vaultTransactions : [];
  s.monthlyExecution = (s.monthlyExecution && typeof s.monthlyExecution === "object") ? s.monthlyExecution : {};
  s.calendarEventMap = (s.calendarEventMap && typeof s.calendarEventMap === "object") ? s.calendarEventMap : {};
  s.habits = normalizarHabits_(s.habits);
  return s;
}

function fusionarColeccionPorId_(serverArr, clientArr) {
  const map = {};
  const order = [];
  function upsert(item) {
    if (!item || !item.id) return;
    if (!map[item.id]) {
      map[item.id] = Object.assign({}, item);
      order.push(item.id);
      return;
    }
    const existing = map[item.id];
    const existingTs = parseTs_(existing.updatedAt || existing.deletedAt);
    const incomingTs = parseTs_(item.updatedAt || item.deletedAt);
    if (incomingTs >= existingTs) {
      map[item.id] = Object.assign({}, existing, item);
    }
  }
  (serverArr || []).forEach(upsert);
  (clientArr || []).forEach(upsert);
  return order.map(function (id) { return map[id]; });
}

function fusionarEstados(serverRaw, clientRaw) {
  const server = migrarEstado_(serverRaw);
  const client = migrarEstado_(clientRaw);
  const srvTs = parseTs_(server.updatedAt);
  const cliTs = parseTs_(client.updatedAt);
  const newerSettings = cliTs >= srvTs ? client.settings : server.settings;

  const mergedExec = Object.assign({}, server.monthlyExecution);
  Object.keys(client.monthlyExecution || {}).forEach(function (k) {
    const cliVal = client.monthlyExecution[k];
    const srvVal = mergedExec[k];
    if (!srvVal) {
      mergedExec[k] = Object.assign({}, cliVal);
      return;
    }
    const cliExecTs = Math.max(parseTs_(cliVal.updatedAt), Number(cliVal.paidTs || 0));
    const srvExecTs = Math.max(parseTs_(srvVal.updatedAt), Number(srvVal.paidTs || 0));
    if (cliExecTs >= srvExecTs) {
      mergedExec[k] = Object.assign({}, srvVal, cliVal);
    }
  });

  return {
    schemaVersion: 3,
    version: Math.max(server.version || 1, client.version || 1) + 1,
    updatedAt: new Date().toISOString(),
    isDemo: Boolean(server.isDemo && client.isDemo),
    settings: newerSettings,
    alertEmails: cliTs >= srvTs ? (client.alertEmails || server.alertEmails || {}) : (server.alertEmails || client.alertEmails || {}),
    waPhones: cliTs >= srvTs ? (client.waPhones || server.waPhones || {}) : (server.waPhones || client.waPhones || {}),
    incomes: fusionarColeccionPorId_(server.incomes, client.incomes),
    fixedRules: fusionarColeccionPorId_(server.fixedRules, client.fixedRules),
    loans: fusionarColeccionPorId_(server.loans, client.loans),
    variableExpenses: fusionarColeccionPorId_(server.variableExpenses, client.variableExpenses),
    vaultTransactions: fusionarColeccionPorId_(server.vaultTransactions, client.vaultTransactions),
    monthlyExecution: mergedExec,
    calendarEventMap: Object.assign({}, server.calendarEventMap, client.calendarEventMap),
    habits: fusionarHabits_(server.habits, client.habits)
  };
}

// ============================================================================
// 11B. MOTOR DE APRENDIZAJE DE HÁBITOS (100% WHATSAPP)
// ============================================================================
function normalizarHabits_(raw) {
  const h = (raw && typeof raw === "object") ? raw : {};
  const lp = (h.learnedPayday && typeof h.learnedPayday === "object") ? h.learnedPayday : {};
  return {
    merchantRules: (h.merchantRules && typeof h.merchantRules === "object") ? h.merchantRules : {},
    paydaySamples: Array.isArray(h.paydaySamples) ? h.paydaySamples : [],
    learnedPayday: {
      typicalDay: lp.typicalDay ? Number(lp.typicalDay) : null,
      windowMin: lp.windowMin ? Number(lp.windowMin) : null,
      windowMax: lp.windowMax ? Number(lp.windowMax) : null,
      sampleCount: Number(lp.sampleCount || 0)
    },
    dismissedRecurring: Array.isArray(h.dismissedRecurring) ? h.dismissedRecurring : []
  };
}

function fusionarHabits_(srvRaw, cliRaw) {
  const s = normalizarHabits_(srvRaw);
  const c = normalizarHabits_(cliRaw);
  const merchantRules = Object.assign({}, s.merchantRules);
  Object.keys(c.merchantRules).forEach(function (k) {
    const existing = merchantRules[k];
    const incoming = c.merchantRules[k];
    if (!existing || parseTs_(incoming.updatedAt) >= parseTs_(existing.updatedAt)) {
      merchantRules[k] = Object.assign({}, incoming);
    }
  });

  const sampleMap = {};
  s.paydaySamples.concat(c.paydaySamples).forEach(function (sp) {
    if (!sp || !sp.ym || !sp.day) return;
    const key = sp.ym + "|" + sp.day + "|" + (sp.source || "income");
    sampleMap[key] = sp;
  });
  const paydaySamples = Object.keys(sampleMap).map(function (k) { return sampleMap[k]; }).slice(-36);

  const dismissedSet = {};
  s.dismissedRecurring.concat(c.dismissedRecurring).forEach(function (d) {
    if (d) dismissedSet[String(d)] = true;
  });

  const merged = {
    merchantRules: merchantRules,
    paydaySamples: paydaySamples,
    learnedPayday: { typicalDay: null, windowMin: null, windowMax: null, sampleCount: 0 },
    dismissedRecurring: Object.keys(dismissedSet)
  };
  merged.learnedPayday = recalcularVentanaPago_(paydaySamples);
  return merged;
}

function normalizarClaveComercio_(nombre) {
  return normalizarTexto(nombre)
    .replace(/\b(wa|pago|captura|nota de voz|soles|yape|plin|efectivo|transferencia)\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function aprenderDeCorreccion_(state, nombre, category, method) {
  const key = normalizarClaveComercio_(nombre);
  if (!key || key.length < 3) return;
  state.habits = normalizarHabits_(state.habits);
  const prev = state.habits.merchantRules[key] || { label: nombre };
  if (category) prev.category = category;
  if (method) prev.method = method;
  prev.label = prev.label || nombre;
  prev.hits = Number(prev.hits || 0) + 1;
  prev.updatedAt = new Date().toISOString();
  state.habits.merchantRules[key] = prev;
}

function aplicarReglasHabitos_(state, mov, metodoExplicito) {
  state.habits = normalizarHabits_(state.habits);
  const key = normalizarClaveComercio_(mov.concepto);
  if (!key) return "";
  const rules = state.habits.merchantRules;
  let regla = rules[key];
  if (!regla) {
    const keys = Object.keys(rules);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].length >= 4 && key.indexOf(keys[i]) !== -1) {
        regla = rules[keys[i]];
        break;
      }
    }
  }
  if (!regla) return "";
  const cambios = [];
  if (regla.category) {
    mov.categoria = regla.category;
    cambios.push(regla.category);
  }
  if (regla.method && !metodoExplicito) {
    mov.metodo = regla.method;
    cambios.push(regla.method);
  }
  return cambios.join(" · ");
}

function detectarPosibleDuplicado_(state, mov) {
  const ahoraMs = Date.now();
  const ventanaMs = 15 * 60 * 1000;
  const gastos = state.variableExpenses || [];
  for (let i = 0; i < gastos.length; i++) {
    const v = gastos[i];
    if (v.deleted || String(v.id || "").indexOf("wa-") !== 0) continue;
    const ts = extraerTimestampWa_(v.id);
    if (!ts || (ahoraMs - ts) > ventanaMs) continue;
    const mismoMonto = Math.abs(Number(v.amount || 0) - Number(mov.monto || 0)) < 0.01;
    const mismoDueno = (v.owner || "") === (mov.miembro || "");
    if (mismoMonto && mismoDueno) return v;
  }
  return null;
}

function recalcularVentanaPago_(samples) {
  const incomeSamples = samples.filter(function (s) { return s.source === "income"; });
  const base = incomeSamples.length > 0 ? incomeSamples : samples;
  if (base.length === 0) {
    return { typicalDay: null, windowMin: null, windowMax: null, sampleCount: 0 };
  }
  const dias = base.map(function (s) { return Number(s.day); }).filter(function (d) { return d >= 1 && d <= 31; }).sort(function (a, b) { return a - b; });
  if (dias.length === 0) {
    return { typicalDay: null, windowMin: null, windowMax: null, sampleCount: 0 };
  }
  const mid = Math.floor(dias.length / 2);
  const typicalDay = dias.length % 2 === 1 ? dias[mid] : Math.round((dias[mid - 1] + dias[mid]) / 2);
  return {
    typicalDay: typicalDay,
    windowMin: dias[0],
    windowMax: dias[dias.length - 1],
    sampleCount: base.length
  };
}

function registrarMuestraPago_(state, fechaInfo, amount, source) {
  state.habits = normalizarHabits_(state.habits);
  const samples = state.habits.paydaySamples;
  const yaTiene = samples.some(function (s) {
    return s.ym === fechaInfo.ym && s.source === source;
  });
  if (yaTiene) return;
  if (source === "outflow_wave" && samples.some(function (s) { return s.ym === fechaInfo.ym && s.source === "income"; })) {
    return;
  }
  samples.push({
    ym: fechaInfo.ym,
    day: fechaInfo.diaHoy,
    amount: Math.round(Number(amount || 0) * 100) / 100,
    source: source
  });
  if (samples.length > 36) samples.splice(0, samples.length - 36);
  state.habits.learnedPayday = recalcularVentanaPago_(samples);
}

function calcularDiasAlProximoPago_(fechaInfo, learnedPayday) {
  if (!learnedPayday || !learnedPayday.typicalDay) return null;
  const typ = Number(learnedPayday.typicalDay);
  const lastDay = new Date(fechaInfo.anio, fechaInfo.mesNum, 0).getDate();
  const targetThisMonth = Math.min(typ, lastDay);
  let dias;
  if (fechaInfo.diaHoy < targetThisMonth) {
    dias = targetThisMonth - fechaInfo.diaHoy;
  } else {
    const nextYm = desplazarMes(fechaInfo.ym, 1).split("-").map(Number);
    const nextLast = new Date(nextYm[0], nextYm[1], 0).getDate();
    const targetNext = Math.min(typ, nextLast);
    dias = (lastDay - fechaInfo.diaHoy) + targetNext;
  }
  return { typicalDay: typ, dias: Math.max(1, dias) };
}

function sugerirMontoBoveda_(state, libre) {
  const pct = 0.25;
  const raw = Math.floor((libre * pct) / 10) * 10;
  return Math.max(50, Math.min(raw, Math.floor(libre * 0.5)));
}

function enviarSugerenciaBoveda_(remitente, state, libre) {
  const sugerido = sugerirMontoBoveda_(state, libre);
  enviarBotonesWhatsApp(remitente,
    "🛡️ *Sugerencia de Ahorro (Día de pago)*\n" +
    "Tienes *S/ " + libre.toFixed(2) + "* libres este mes.\n" +
    "¿Blindamos *S/ " + sugerido.toFixed(2) + "* en tu Bóveda antes de gastar?",
    [
      { id: "hab_bov|" + sugerido, title: "🛡️ Blindar S/ " + sugerido },
      { id: "hab_no", title: "Ahora no" }
    ]
  );
}

function verificarPicoRecibo_(state, item, montoReal) {
  const ejec = state.monthlyExecution || {};
  const sufijo = "__" + item.id;
  const previos = [];
  Object.keys(ejec).forEach(function (k) {
    if (k !== item.execKey && k.slice(-sufijo.length) === sufijo && ejec[k] && ejec[k].paid && Number(ejec[k].actualAmount) > 0) {
      previos.push(Number(ejec[k].actualAmount));
    }
  });
  const base = previos.length > 0
    ? (previos.reduce(function (a, b) { return a + b; }, 0) / previos.length)
    : Number(item.monto || 0);
  if (base <= 0) return "";
  const diff = Number(montoReal) - base;
  const pct = Math.round((diff / base) * 100);
  if (pct >= 20 && diff >= 15) {
    return "📈 *Aviso de consumo:* Pagaste *+" + pct + "%* más que tu promedio habitual (S/ " + base.toFixed(2) + ").";
  }
  return "";
}

function verificarRitmoCategoria_(state, ym, categoria, fechaInfo) {
  const gastos = state.variableExpenses || [];
  const actual = gastos
    .filter(function (v) { return !v.deleted && v.month === ym && v.category === categoria; })
    .reduce(function (a, b) { return a + Number(b.amount || 0); }, 0);
  if (actual < 60) return "";

  const porMes = {};
  gastos.forEach(function (v) {
    if (!v.deleted && v.month !== ym && v.category === categoria) {
      porMes[v.month] = (porMes[v.month] || 0) + Number(v.amount || 0);
    }
  });
  const meses = Object.keys(porMes);
  if (meses.length === 0) return "";
  const promMensual = meses.reduce(function (a, m) { return a + porMes[m]; }, 0) / meses.length;
  const esperadoHoy = promMensual * (Math.max(1, fechaInfo.diaHoy) / 30);
  if (esperadoHoy <= 0) return "";
  const ratio = actual / esperadoHoy;
  if (ratio >= 1.35) {
    const pct = Math.round((ratio - 1) * 100);
    return "⏩ *Ritmo acelerado en " + categoria + ":* +" + pct + "% sobre tu ritmo habitual (S/ " + actual.toFixed(2) + ").";
  }
  return "";
}

function detectarGastosRecurrentes_(state) {
  state.habits = normalizarHabits_(state.habits);
  const fijosNorm = (state.fixedRules || [])
    .filter(function (r) { return !r.deleted; })
    .map(function (r) { return normalizarClaveComercio_(r.name); });
  const dismissed = state.habits.dismissedRecurring || [];

  const grupos = {};
  (state.variableExpenses || []).forEach(function (v) {
    if (v.deleted || !v.date) return;
    const key = normalizarClaveComercio_(v.name);
    if (!key || key.length < 3) return;
    if (dismissed.indexOf(key) !== -1) return;
    if (fijosNorm.some(function (f) { return f && (f.indexOf(key) !== -1 || key.indexOf(f) !== -1); })) return;
    if (!grupos[key]) grupos[key] = [];
    grupos[key].push(v);
  });

  const candidatos = [];
  Object.keys(grupos).forEach(function (key) {
    const list = grupos[key].slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    if (list.length < 2) return;
    const d1 = new Date(list[list.length - 2].date + "T12:00:00Z");
    const d2 = new Date(list[list.length - 1].date + "T12:00:00Z");
    const diffDias = Math.round((d2 - d1) / 86400000);
    if (diffDias < 15 || diffDias > 38) return;
    const m1 = Number(list[list.length - 2].amount || 0);
    const m2 = Number(list[list.length - 1].amount || 0);
    if (m1 <= 0 || m2 <= 0) return;
    const prom = (m1 + m2) / 2;
    if (Math.abs(m2 - m1) / prom > 0.25) return;
    const diaEst = Number(String(list[list.length - 1].date).split("-")[2] || 15);
    candidatos.push({
      key: key,
      name: capitalizar(list[list.length - 1].name),
      amount: Math.round(prom * 100) / 100,
      intervalDays: diffDias,
      dueDay: Math.max(1, Math.min(31, diaEst))
    });
  });
  return candidatos;
}

function calcularProporcionFinDeSemana_(state, ym) {
  let semana = 0;
  let finde = 0;
  (state.variableExpenses || []).forEach(function (v) {
    if (v.deleted || v.month !== ym) return;
    let dow = (v.dayOfWeek !== undefined && v.dayOfWeek !== null) ? Number(v.dayOfWeek) : null;
    if (dow === null && v.date) {
      const dt = new Date(v.date + "T12:00:00Z");
      if (!isNaN(dt.getTime())) dow = dt.getUTCDay();
    }
    if (dow === null) return;
    const m = Number(v.amount || 0);
    if (dow === 0 || dow === 5 || dow === 6) finde += m;
    else semana += m;
  });
  const total = semana + finde;
  return {
    semana: semana,
    finde: finde,
    pctFinde: total > 0 ? Math.round((finde / total) * 100) : 0,
    tieneDatos: total > 0
  };
}

function manejarComandoHabitos_(remitente, state, fechaInfo) {
  state.habits = normalizarHabits_(state.habits);
  const lp = state.habits.learnedPayday;
  const lineas = ["🧠 *LO QUE HE APRENDIDO DE TI*", ""];

  if (lp.typicalDay) {
    const ciclo = calcularDiasAlProximoPago_(fechaInfo, lp);
    lineas.push("📅 *Ventana de pago/movimientos:* ~Día " + lp.typicalDay + " _(rango " + lp.windowMin + "–" + lp.windowMax + ", " + lp.sampleCount + " mes(es))_");
    if (ciclo) lineas.push("⏳ *Próximo pago estimado:* en *" + ciclo.dias + " días*");
  } else {
    lineas.push("📅 *Ventana de pago:* Aún aprendiendo (registra un ingreso o tus pagos del mes).");
  }

  const finde = calcularProporcionFinDeSemana_(state, fechaInfo.ym);
  if (finde.tieneDatos) {
    lineas.push("📆 *Ritmo semanal:* Vie–Dom *" + finde.pctFinde + "%* (S/ " + finde.finde.toFixed(2) + ") vs Lun–Jue S/ " + finde.semana.toFixed(2));
  }

  const ruleKeys = Object.keys(state.habits.merchantRules);
  if (ruleKeys.length > 0) {
    lineas.push("", "🏷️ *Comercios memorizados (" + ruleKeys.length + "):*");
    ruleKeys.slice(0, 6).forEach(function (k) {
      const r = state.habits.merchantRules[k];
      const det = [r.category, r.method].filter(Boolean).join(" · ");
      lineas.push("• *" + (r.label || k) + "* → " + det);
    });
    lineas.push("_Usa `olvidar <comercio>` para borrar una regla._");
  } else {
    lineas.push("", "🏷️ *Comercios memorizados:* 0 _(corrige con `cat ...` o `metodo ...` y los recordaré solo)_");
  }

  const recurrentes = detectarGastosRecurrentes_(state);
  if (recurrentes.length > 0) {
    const rec = recurrentes[0];
    lineas.push("", "🔁 *Gasto repetitivo detectado:* *" + rec.name + "* (~S/ " + rec.amount.toFixed(2) + " cada " + rec.intervalDays + "d)");
    enviarBotonesWhatsApp(remitente, lineas.join("\n"), [
      { id: "hab_fix|" + truncarTexto(rec.name, 24) + "|" + rec.amount + "|" + rec.dueDay, title: "📌 Hacer fijo" },
      { id: "hab_fix_no|" + truncarTexto(rec.key, 30), title: "Ignorar" }
    ]);
    return;
  }

  enviarMensajeWhatsApp(remitente, lineas.join("\n"));
}

function manejarComandoOlvidar_(remitente, termino, state, sheet, code, miembro) {
  const q = normalizarClaveComercio_(termino);
  if (!q) {
    enviarMensajeWhatsApp(remitente, "⚠️ Formato: `olvidar bodega`");
    return;
  }
  state.habits = normalizarHabits_(state.habits);
  const rules = state.habits.merchantRules;
  let borrados = 0;
  Object.keys(rules).forEach(function (k) {
    if (k.indexOf(q) !== -1) {
      delete rules[k];
      borrados++;
    }
  });
  if (borrados === 0) {
    enviarMensajeWhatsApp(remitente, "ℹ️ No encontré una regla memorizada que coincida con *" + termino + "*.");
    return;
  }
  guardarEstadoCompleto(sheet, code, state, miembro + " (WA-Olvidar)", false, false);
  enviarMensajeWhatsApp(remitente, "🗑️ Eliminé *" + borrados + "* regla(s) aprendida(s) para *" + termino + "*.");
}

function llamarGeminiTexto_(prompt) {
  if (!BOT_CONFIG.GEMINI_API_KEY) return null;
  const modelos = obtenerModelosGemini_();
  const payloadStr = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] });
  const fetchOpts = { method: "post", contentType: "application/json", payload: payloadStr, muteHttpExceptions: true };

  for (let i = 0; i < modelos.length; i++) {
    const modelName = modelos[i];
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + modelName + ":generateContent?key=" + BOT_CONFIG.GEMINI_API_KEY;
    const res = UrlFetchApp.fetch(url, fetchOpts);
    if (res.getResponseCode() === 200) {
      try {
        const aiJson = JSON.parse(res.getContentText());
        const partes = (aiJson.candidates && aiJson.candidates[0] && aiJson.candidates[0].content && aiJson.candidates[0].content.parts) || [];
        const finales = partes.filter(function (p) { return !p.thought && p.text; });
        const usar = finales.length > 0 ? finales : partes;
        const txt = usar.map(function (p) { return p.text || ""; }).join("").trim();
        if (txt) {
          CacheService.getScriptCache().put("gemini_working_model", modelName, 3600);
          return txt;
        }
      } catch (e) {}
    }
  }
  return null;
}

function manejarComandoCoach_(remitente, state, fechaInfo) {
  const disp = calcularDisponibleMes(state, fechaInfo.ym);
  const lp = (state.habits && state.habits.learnedPayday) || {};
  const finde = calcularProporcionFinDeSemana_(state, fechaInfo.ym);
  const mapaCat = {};
  (state.variableExpenses || []).forEach(function (v) {
    if (!v.deleted && v.month === fechaInfo.ym) {
      const c = normalizarCategoria_(v.category);
      mapaCat[c] = (mapaCat[c] || 0) + Number(v.amount || 0);
    }
  });
  const topCats = Object.keys(mapaCat)
    .sort(function (a, b) { return mapaCat[b] - mapaCat[a]; })
    .slice(0, 3)
    .map(function (c) { return c + ": S/ " + mapaCat[c].toFixed(2); })
    .join(", ") || "sin gastos varios aún";

  const resumenDatos =
    "Mes: " + fechaInfo.ym + ", día hoy: " + fechaInfo.diaHoy +
    ". Dinero en mano: S/ " + disp.enMano.toFixed(2) +
    ", Separado por pagar: S/ " + disp.separado.toFixed(2) +
    ", Libre real: S/ " + disp.libre.toFixed(2) +
    ", Bóveda: S/ " + disp.bovedaTotal.toFixed(2) +
    ", Gastos varios: S/ " + disp.varios.toFixed(2) +
    ", Cuota diaria: S/ " + disp.cuotaDiaria.toFixed(2) +
    ", Día habitual de pago: " + (lp.typicalDay || "aún aprendiendo") +
    ", % gasto Vie-Dom: " + (finde.tieneDatos ? (finde.pctFinde + "%") : "sin datos") +
    ", Top categorías: " + topCats + ".";

  const prompt =
    "Eres un coach financiero familiar en Perú (moneda S/). Responde en español directo, breve y práctico en WhatsApp usando máximo 3 viñetas cortas con acciones concretas basadas SOLO en estos datos:\n" +
    resumenDatos;

  const respuestaIA = llamarGeminiTexto_(prompt);
  if (respuestaIA) {
    enviarMensajeWhatsApp(remitente, "🧠 *COACH FINANZAHOGAR (" + fechaInfo.ym + ")*\n\n" + truncarTexto(respuestaIA, 950));
    return;
  }

  enviarMensajeWhatsApp(remitente,
    "🧠 *ANÁLISIS RÁPIDO (" + fechaInfo.ym + ")*\n\n" +
    "• *Libre real:* S/ " + disp.libre.toFixed(2) + " (S/ " + disp.cuotaDiaria.toFixed(2) + "/día)\n" +
    "• *Top gasto:* " + topCats + "\n" +
    (lp.typicalDay ? ("• *Ciclo habitual:* ~Día " + lp.typicalDay + "\n") : "") +
    "_Envía `habitos` para ver tus patrones aprendidos._"
  );
}

// ============================================================================
// 12. PERSISTENCIA CHUNKED EN SHEETS, EXCEL LEGIBLE, CALENDAR Y ALERTAS
// ============================================================================
function getOrCreateSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(["Codigo_Familiar", "Datos_JSON", "Ultima_Actualizacion", "Actualizado_Por"]);
    sheet.getRange("A1:D1").setFontWeight("bold").setBackground("#0f172a").setFontColor("#ffffff");
    sheet.setColumnWidth(1, 160);
    sheet.setColumnWidth(2, 420);
    sheet.setColumnWidth(3, 180);
    sheet.setColumnWidth(4, 140);
  }
  return sheet;
}

function leerMetaFilaSheets_(sheet, code) {
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).toUpperCase() === code) {
      return { updatedAt: data[i][2], updatedBy: data[i][3] };
    }
  }
  return { updatedAt: "", updatedBy: "" };
}

function leerEstadoDesdeSheets(sheet, code) {
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).toUpperCase() === code) {
      const partes = [String(data[i][1] || "")];
      // Leer chunks adicionales en columnas E..N (índices 4..13) si existen
      for (let c = 4; c < data[i].length; c++) {
        if (data[i][c]) partes.push(String(data[i][c]));
      }
      const rawJson = partes.join("");
      if (!rawJson) return null;
      return migrarEstado_(JSON.parse(rawJson));
    }
  }
  return null;
}

function guardarEstadoCompleto(sheet, code, payload, member, actualizarCalendar, regenerarExcel) {
  payload.version = Math.max(1, Number(payload.version || 0) + 1);
  payload.updatedAt = new Date().toISOString();

  if (actualizarCalendar) {
    sincronizarAlarmasNativasCelular(payload);
  }

  const payloadStr = JSON.stringify(payload);
  const chunks = [];
  for (let pos = 0; pos < payloadStr.length; pos += CHUNK_SIZE) {
    chunks.push(payloadStr.slice(pos, pos + CHUNK_SIZE));
  }
  if (chunks.length > MAX_CHUNKS) {
    throw new Error("El historial excede el límite seguro de almacenamiento (" + payloadStr.length + " caracteres).");
  }

  const now = Utilities.formatDate(new Date(), "America/Lima", "dd/MM/yyyy HH:mm:ss");
  const totalCols = 4 + (MAX_CHUNKS - 1); // A..N = 14 columnas
  const rowValues = new Array(totalCols).fill("");
  rowValues[0] = code;
  rowValues[1] = chunks[0] || "{}";
  rowValues[2] = now;
  rowValues[3] = member;
  for (let k = 1; k < chunks.length; k++) {
    rowValues[3 + k] = chunks[k];
  }

  const data = sheet.getDataRange().getValues();
  let foundRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).toUpperCase() === code) {
      foundRow = i + 1;
      break;
    }
  }
  if (foundRow !== -1) {
    sheet.getRange(foundRow, 1, 1, totalCols).setValues([rowValues]);
  } else {
    sheet.appendRow(rowValues);
  }

  if (regenerarExcel) {
    actualizarHojaLegibleExcel(payload);
  }
  return now;
}

function actualizarHojaLegibleExcel(state) {
  if (!state) return;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(READABLE_SHEET);
    if (!sheet) sheet = ss.insertSheet(READABLE_SHEET);
    sheet.clear();
    sheet.appendRow(["Mes / Vigencia", "Módulo", "Concepto / Entidad", "Detalle / Regla", "Responsable", "Monto (S/)", "Estado / Info"]);
    sheet.getRange("A1:G1").setFontWeight("bold").setBackground("#10b981").setFontColor("#ffffff");

    const rows = [];
    (state.incomes || []).filter(function (i) { return !i.deleted; }).forEach(function (i) {
      rows.push([i.recurring === "monthly" ? "Fijo Mensual" : i.month, "1. INGRESO", i.name, i.recurring, i.owner, Number(i.amount), "Activo"]);
    });
    (state.fixedRules || []).filter(function (r) { return !r.deleted; }).forEach(function (r) {
      rows.push(["Día " + r.dueDay + " c/mes", "2. REGLA FIJA", r.name, r.type, r.owner, Number(r.amount), "Meses: " + (r.activeMonths || []).join(",")]);
    });
    (state.loans || []).filter(function (l) { return !l.deleted; }).forEach(function (l) {
      const tipoDesemb = l.disbursementType === "new_cash"
        ? ("Nuevo Desembolso (S/ " + l.disbursedCash + " en " + l.disbursementMonth + ")")
        : "Deuda Anterior";
      rows.push(["1ra Cuota: " + l.startMonth, "3. PRÉSTAMO", l.name, tipoDesemb + " · Vence día " + l.dueDay, l.owner, Number(l.monthlyPayment), l.totalInstallments + " cuotas"]);
    });
    (state.variableExpenses || []).filter(function (v) { return !v.deleted; }).forEach(function (v) {
      rows.push([v.month, "4. GASTO VARIO", v.name, v.category + " (" + v.method + ")", v.owner, -Number(v.amount), "Registrado"]);
    });
    (state.vaultTransactions || []).filter(function (vt) { return !vt.deleted; }).forEach(function (vt) {
      const signo = vt.type === "withdraw" ? -Number(vt.amount) : Number(vt.amount);
      rows.push([vt.month, "5. BÓVEDA AHORRO", vt.note, vt.goal, vt.owner, signo, vt.type === "withdraw" ? "Retiro a Caja" : "Blindado en Bóveda"]);
    });

    if (rows.length > 0) {
      sheet.getRange(2, 1, rows.length, 7).setValues(rows);
    }
  } catch (e) {
    Logger.log("Aviso hoja legible: " + e.toString());
  }
}

/**
 * Sincronización diferencial de Google Calendar (evita borrar/recrear todos los eventos y evita spam de invitados).
 */
function sincronizarAlarmasNativasCelular(state) {
  if (!state) return;
  try {
    const cal = CalendarApp.getDefaultCalendar();
    const fechaInfo = obtenerFechaLima();
    const pendientes = obtenerCompromisosPendientesMes(state, fechaInfo.anio, fechaInfo.mesNum, fechaInfo.ym, false);
    const pendientesMap = {};
    pendientes.forEach(function (item) { pendientesMap[item.execKey] = item; });

    state.calendarEventMap = state.calendarEventMap || {};

    // 1. Eliminar eventos de compromisos ya pagados, borrados o de meses anteriores
    Object.keys(state.calendarEventMap).forEach(function (execKey) {
      if (!pendientesMap[execKey]) {
        const eventId = state.calendarEventMap[execKey];
        if (eventId) {
          try {
            const ev = cal.getEventById(eventId);
            if (ev) ev.deleteEvent();
          } catch (delErr) {
            Logger.log("No se pudo eliminar evento Calendar " + eventId + ": " + delErr.toString());
          }
        }
        delete state.calendarEventMap[execKey];
      }
    });

    // 2. Crear solo los eventos pendientes que aún no existen en el mapa
    const invitados = obtenerCorreosInvitados(state);
    const ultimoDiaMes = new Date(fechaInfo.anio, fechaInfo.mesNum, 0).getDate();

    pendientes.forEach(function (item) {
      if (state.calendarEventMap[item.execKey]) return;
      const diaReal = Math.min(item.diaVence, ultimoDiaMes);
      const inicioEv = new Date(fechaInfo.anio, fechaInfo.mesNum - 1, diaReal, 8, 30, 0);
      const finEv = new Date(fechaInfo.anio, fechaInfo.mesNum - 1, diaReal, 9, 0, 0);
      const titulo = "🚨 [FinanzaHogar] Pagar " + item.nombre + " (S/ " + item.monto.toFixed(2) + ")";
      const desc = "Pago pendiente en FinanzaHogar PE.\n• Monto: S/ " + item.monto.toFixed(2) +
        "\n• Responsable: " + item.responsable +
        "\n• Puedes pagarlo desde WhatsApp respondiendo: p";
      const opciones = { description: desc };
      if (invitados) opciones.guests = invitados;
      const ev = cal.createEvent(titulo, inicioEv, finEv, opciones);
      ev.removeAllReminders();
      ev.addPopupReminder(10);
      ev.addPopupReminder(1440);
      state.calendarEventMap[item.execKey] = ev.getId();
    });
  } catch (e) {
    Logger.log("Aviso Calendar: " + e.toString());
  }
}

function obtenerCorreosInvitados(state) {
  const correos = [];
  if (state && state.alertEmails) {
    if (state.alertEmails.husband && state.alertEmails.husband.indexOf("@") !== -1) correos.push(state.alertEmails.husband.trim());
    if (state.alertEmails.wife && state.alertEmails.wife.indexOf("@") !== -1) correos.push(state.alertEmails.wife.trim());
  }
  return correos.join(",");
}

function obtenerCompromisosPendientesMes(state, anio, mesNum, ymActual, incluirPagados) {
  const lista = [];
  const ejecucion = state.monthlyExecution || {};

  (state.fixedRules || []).forEach(function (rule) {
    if (rule.deleted) return;
    const mesesActivos = (Array.isArray(rule.activeMonths) && rule.activeMonths.length > 0) ? rule.activeMonths : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    if (mesesActivos.indexOf(mesNum) === -1) return;
    const execKey = ymActual + "__" + rule.id;
    const reg = ejecucion[execKey] || {};
    const paid = Boolean(reg.paid);
    if (!incluirPagados && paid) return;
    const hasActual = paid && reg.actualAmount !== undefined && reg.actualAmount !== null && !isNaN(Number(reg.actualAmount));
    lista.push({
      id: rule.id,
      execKey: execKey,
      tipo: "fixed",
      nombreBase: rule.name,
      nombre: rule.name,
      monto: hasActual ? Number(reg.actualAmount) : Number(rule.amount || 0),
      diaVence: Number(rule.dueDay) || 15,
      responsable: rule.owner || "Compartido",
      paid: paid,
      snoozeUntil: reg.snoozeUntil || ""
    });
  });

  (state.loans || []).forEach(function (loan) {
    if (loan.deleted) return;
    const partes = String(loan.startMonth || "").split("-").map(Number);
    if (partes.length !== 2) return;
    const numCuota = (anio - partes[0]) * 12 + (mesNum - partes[1]) + 1;
    if (numCuota >= 1 && numCuota <= Number(loan.totalInstallments || 1)) {
      const execKey = ymActual + "__" + loan.id;
      const reg = ejecucion[execKey] || {};
      const paid = Boolean(reg.paid);
      if (!incluirPagados && paid) return;
      const hasActual = paid && reg.actualAmount !== undefined && reg.actualAmount !== null && !isNaN(Number(reg.actualAmount));
      lista.push({
        id: loan.id,
        execKey: execKey,
        tipo: "loan",
        nombreBase: loan.name,
        nombre: loan.name + " (C" + numCuota + "/" + loan.totalInstallments + ")",
        monto: hasActual ? Number(reg.actualAmount) : Number(loan.monthlyPayment || 0),
        diaVence: Number(loan.dueDay) || 15,
        responsable: loan.owner || "Compartido",
        paid: paid,
        snoozeUntil: reg.snoozeUntil || ""
      });
    }
  });

  lista.sort(function (a, b) { return a.diaVence - b.diaVence; });
  return lista;
}

function revisarYEnviarAlertasDiarias() {
  const sheet = getOrCreateSheet();
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return;

  const fechaInfo = obtenerFechaLima();
  const usuariosWA = Object.keys(BOT_CONFIG.USUARIOS_AUTORIZADOS || {});

  for (let i = 1; i < data.length; i++) {
    const rowCode = String(data[i][0] || "").toUpperCase();
    if (!rowCode) continue;
    const state = leerEstadoDesdeSheets(sheet, rowCode);
    if (!state) continue;

    sincronizarAlarmasNativasCelular(state);
    actualizarHojaLegibleExcel(state);

    const pendientes = obtenerCompromisosPendientesMes(state, fechaInfo.anio, fechaInfo.mesNum, fechaInfo.ym, false);
    const urgentes = pendientes.filter(function (u) {
      const dentroRango = (u.diaVence - fechaInfo.diaHoy) <= DIAS_ANTICIPACION_ALERTA;
      const enPausa = u.snoozeUntil && fechaInfo.hoyStr < u.snoozeUntil;
      return dentroRango && !enPausa;
    });
    if (urgentes.length === 0) continue;

    if (rowCode === BOT_CONFIG.CODIGO_FAMILIAR.toUpperCase()) {
      urgentes.slice(0, 5).forEach(function (u) {
        const diff = u.diaVence - fechaInfo.diaHoy;
        const estadoTxt = formatearCuentaRegresiva_(diff) + " (Día " + u.diaVence + ")";
        const mensajeWA = "🔔 *ALERTA DE PAGO FINANZAHOGAR*\n\n" +
          "• *Compromiso:* " + u.nombre + "\n" +
          "• *Monto:* S/ " + u.monto.toFixed(2) + "\n" +
          "• *Estado:* " + estadoTxt + "\n" +
          "• *Responsable:* " + u.responsable;

        usuariosWA.forEach(function (tel) {
          if (dentroVentana24h_(tel)) {
            enviarBotonesWhatsApp(tel, mensajeWA, [
              { id: "pf|" + u.execKey, title: "✅ Ya lo pagué" },
              { id: "pc|" + u.execKey, title: "✏️ Otro monto" },
              { id: "sn|" + u.execKey, title: "⏰ Postergar 3d" }
            ]);
          } else if (BOT_CONFIG.META_ALERT_TEMPLATE_NAME) {
            enviarPlantillaAlertaWhatsApp_(tel, u.nombre, "S/ " + u.monto.toFixed(2), estadoTxt);
          } else {
            Logger.log("Fuera de ventana 24h para " + tel + " y sin META_ALERT_TEMPLATE_NAME configurada; solo se enviará alerta por correo.");
          }
        });
      });
    }

    const totalUrgente = urgentes.reduce(function (acc, u) { return acc + u.monto; }, 0);
    const destinatariosCorreo = obtenerCorreosInvitados(state);
    if (destinatariosCorreo) {
      const filas = urgentes.map(function (u) {
        const diff = u.diaVence - fechaInfo.diaHoy;
        const tag = formatearCuentaRegresiva_(diff) + " (Día " + u.diaVence + ")";
        return "<li><strong>" + u.nombre + "</strong>: " + tag + " — <strong>S/ " + u.monto.toFixed(2) + "</strong> (" + u.responsable + ")</li>";
      }).join("");
      MailApp.sendEmail({
        to: destinatariosCorreo,
        subject: "🚨 [FinanzaHogar PE] " + urgentes.length + " pago(s) por vencer (S/ " + totalUrgente.toFixed(2) + ")",
        htmlBody: "<div style='font-family:sans-serif;padding:16px;border:2px solid #ef4444;border-radius:12px;'>" +
          "<h3 style='color:#b91c1c;margin-top:0;'>🚨 Alertas de Vencimiento Familiar</h3>" +
          "<p>Estos compromisos siguen pendientes de pago esta semana:</p><ul>" + filas + "</ul>" +
          "<p style='font-size:15px;'><strong>Total urgente: S/ " + totalUrgente.toFixed(2) + "</strong></p>" +
          "<p style='font-size:12px;color:#64748b;'>Puedes marcarlo como pagado o postergarlo directo desde WhatsApp respondiendo <b>p</b>.</p>" +
          "</div>"
      });
    }
  }
}
