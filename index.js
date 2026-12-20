import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import fs from 'fs';
import path from 'path';
import readline from 'readline';

// ===================== MANEJO GLOBAL DE ERRORES =====================
process.on('uncaughtException', (err) => {
  console.error('❌ ERROR CRÍTICO:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('❌ PROMESA RECHAZADA:', err);
});

// ===================== CONFIGURACIÓN INICIAL =====================
const CONFIG = {
  PREFIJO: '.',
// Tu número personal (dueño) con código de país sin '+' ni espacios (ej. México: 52181XXXXXXXX)
  OWNER_NUMBER: '5218145662510',
  // Número de WhatsApp QUE SE VINCULARÁ COMO BOT (sin '+' ni espacios).
  // Si lo dejas vacío '', la consola te lo preguntará antes de generar el código de 8 dígitos.
  BOT_NUMBER: '15482975016',
  // Déjalo vacío al inicio, agrega el bot al grupo, escribe .idgrupo y pégalo aquí
  GROUP_ID: '120363432832055491@g.us',
  ZONA_HORARIA: 'America/Monterrey',
  
  // false = te avisa por privado y espera que respondas .aprobar / .rechazar
  // true  = los aprueba automáticamente y te manda un aviso privado de quién entró
  AUTO_APROBAR: false,

  // Opcional: si tu versión de Baileys no dispara group.join-request en tiempo real,
  // pon p. ej. 60 para revisar solicitudes cada 60 segundos (0 = desactivado).
  REVISAR_SOLICITUDES_CADA_SEG: 0,

  // Minutos mínimos antes de repetir el aviso de "fuera de horario" / "mantenimiento" al mismo usuario
  COOLDOWN_FUERA_HORARIO_MIN: 30,

  // Segundos mínimos entre reportes con .soporte / .reportar del mismo usuario
  COOLDOWN_SOPORTE_SEG: 60,
};

const DEFAULT_CONFIG = {
  antiEnlaces: {
    activo: true,
    modo: 'expulsar', // 'borrar' o 'expulsar'
    maxAdvertencias: 2,
    bloquearInvitacionesWA: true,
    bloquearCualquierEnlace: true,
    permitidos: [],
  },
  antiFlood: {
    activo: true,
    maxMensajes: 6,
    maxStickers: 4,
    ventanaSeg: 8,
    maxRepeticiones: 4,
    maxAdvertencias: 3,
    expulsarAlLimite: false, // false = borra y advierte; true = expulsa al llegar al límite
  },
  horario: {
    activo: false,
    // Respaldo general (se conserva por compatibilidad)
    abrir: '07:00',
    cerrar: '23:00',
    // 0 = Domingo, 1 = Lunes, ..., 6 = Sábado
    dias: {
      0: { abierto: true, siempre: true, abrir: '00:00', cerrar: '23:59' }, // Domingo: 24 horas
      1: { abierto: true, siempre: false, abrir: '07:00', cerrar: '23:00' }, // Lunes
      2: { abierto: true, siempre: false, abrir: '07:00', cerrar: '23:00' }, // Martes
      3: { abierto: true, siempre: false, abrir: '07:00', cerrar: '23:00' }, // Miércoles
      4: { abierto: true, siempre: false, abrir: '07:00', cerrar: '23:00' }, // Jueves
      5: { abierto: true, siempre: false, abrir: '07:00', cerrar: '23:00' }, // Viernes
      6: { abierto: true, siempre: false, abrir: '07:00', cerrar: '23:59' }, // Sábado
    },
  },
  mantenimiento: {
    activo: false,
    motivo: '',
    desde: '',
  },
  textos: {
    bienvenida:
      '👋 *¡Bienvenido/a a COMPANY D.S.M.S!* @usuario\n\n' +
      'Gracias por unirte al grupo.\n' +
      '📌 Escribe *.reglas* para ver las normas y *.ayuda* para ver los comandos disponibles.',

    grupoCerrado:
      '🔒 *GRUPO CERRADO*\n\n' +
      'En este momento solo los administradores pueden enviar mensajes.\n' +
      'En cuanto reabramos el grupo les avisamos por aquí. *— COMPANY D.S.M.S*',

    grupoAbierto:
      '🔓 *GRUPO ABIERTO*\n\n' +
      '¡Ya pueden enviar mensajes de nuevo! *— COMPANY D.S.M.S*',

    fueraDeHorario:
      '🌙 *Estamos fuera de horario en COMPANY D.S.M.S*\n\n' +
      'Hoy ({dia}) nuestro horario es: *{horario}* (hora Monterrey).\n' +
      'Te respondemos en cuanto abramos.\n\n' +
      '*Horarios de atención:*\n{semanal}',

    mantenimiento:
      '🛠️ *ESTAMOS EN MANTENIMIENTO — COMPANY D.S.M.S*\n\n' +
      'En este momento no estamos atendiendo mientras realizamos ajustes.\n' +
      '📝 *Motivo:* {motivo}\n\n' +
      'Te avisamos en cuanto estemos de vuelta.',

    reglas:
      '📜 *REGLAS — COMPANY D.S.M.S*\n\n' +
      '1. Respeto hacia administradores y miembros.\n' +
      '2. Prohibido spam, flood o enlaces externos no autorizados.\n' +
      '3. Mantén tus mensajes relacionados con el tema del grupo.',
  },
};
// =================================================================

const crearSocket =
  typeof makeWASocket === 'function' ? makeWASocket : makeWASocket?.default;

const browserConfig = Browsers?.ubuntu
  ? Browsers.ubuntu('Chrome')
  : ['Ubuntu', 'Chrome', '20.0.04'];

const OWNER_DIGITS = CONFIG.OWNER_NUMBER.replace(/\D/g, '');
const OWNER_JID = `${OWNER_DIGITS}@s.whatsapp.net`;
let botDigitsCache = CONFIG.BOT_NUMBER.replace(/\D/g, '');

const DATA_DIR = path.resolve('./data');
const ARCHIVOS = {
  config: path.join(DATA_DIR, 'config.json'),
  moderacion: path.join(DATA_DIR, 'moderacion.json'),
  meta: path.join(DATA_DIR, 'meta.json'),
};

const logger = pino({ level: 'error' });
const INICIO_BOT = Date.now();

const NOMBRES_DIAS = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];
const ORDEN_DIAS = [1, 2, 3, 4, 5, 6, 0]; // Lunes a Domingo
const MAPA_DIAS = {
  d: 0,
  dom: 0,
  domingo: 0,
  l: 1,
  lun: 1,
  lunes: 1,
  ma: 2,
  mar: 2,
  martes: 2,
  mi: 3,
  mie: 3,
  miercoles: 3,
  j: 4,
  jue: 4,
  jueves: 4,
  v: 5,
  vie: 5,
  viernes: 5,
  s: 6,
  sab: 6,
  sabado: 6,
};

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function guardarJSON(ruta, data) {
  const contenido = JSON.stringify(data, null, 2);
  const tmp = `${ruta}.tmp`;
  try {
    fs.writeFileSync(tmp, contenido);
    fs.renameSync(tmp, ruta);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    try {
      fs.writeFileSync(ruta, contenido);
    } catch (err2) {
      console.error(`Error guardando ${path.basename(ruta)}:`, err2.message || err.message);
    }
  }
}

function cargarJSON(ruta, porDefecto) {
  try {
    if (fs.existsSync(ruta)) {
      const data = JSON.parse(fs.readFileSync(ruta, 'utf-8'));
      if (data && typeof data === 'object') return data;
    }
  } catch (err) {
    console.error(`No se pudo leer ${path.basename(ruta)}:`, err.message);
  }
  return structuredClone(porDefecto);
}

function parsearHoraHHMM(texto) {
  const m = String(texto || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function cargarConfig() {
  const guardado = cargarJSON(ARCHIVOS.config, DEFAULT_CONFIG);
  const dias = {};
  for (let d = 0; d <= 6; d++) {
    const defDia = DEFAULT_CONFIG.horario.dias[d];
    const savedDia =
      guardado.horario?.dias?.[d] || guardado.horario?.dias?.[String(d)] || {};
    dias[d] = {
      abierto: typeof savedDia.abierto === 'boolean' ? savedDia.abierto : defDia.abierto,
      siempre: typeof savedDia.siempre === 'boolean' ? savedDia.siempre : defDia.siempre,
      abrir: parsearHoraHHMM(savedDia.abrir) || defDia.abrir,
      cerrar: parsearHoraHHMM(savedDia.cerrar) || defDia.cerrar,
    };
  }

  return {
    antiEnlaces: { ...DEFAULT_CONFIG.antiEnlaces, ...(guardado.antiEnlaces || {}) },
    antiFlood: { ...DEFAULT_CONFIG.antiFlood, ...(guardado.antiFlood || {}) },
    horario: {
      activo:
        typeof guardado.horario?.activo === 'boolean'
          ? guardado.horario.activo
          : DEFAULT_CONFIG.horario.activo,
      abrir: parsearHoraHHMM(guardado.horario?.abrir) || DEFAULT_CONFIG.horario.abrir,
      cerrar: parsearHoraHHMM(guardado.horario?.cerrar) || DEFAULT_CONFIG.horario.cerrar,
      dias,
    },
    mantenimiento: {
      ...DEFAULT_CONFIG.mantenimiento,
      ...(guardado.mantenimiento || {}),
    },
    textos: { ...DEFAULT_CONFIG.textos, ...(guardado.textos || {}) },
  };
}

const configDB = cargarConfig();
const moderacionDB = cargarJSON(ARCHIVOS.moderacion, { advertencias: {}, blacklist: {} });
const metaDB = cargarJSON(ARCHIVOS.meta, {
  ultimoBackup: '',
  ultimoAvisoHorario: { abrir: '', cerrar: '' },
});

// Crea o actualiza data/config.json automáticamente si faltaban las claves nuevas
if (!fs.existsSync(ARCHIVOS.config)) {
  guardarJSON(ARCHIVOS.config, configDB);
} else {
  const rawCfg = cargarJSON(ARCHIVOS.config, {});
  if (!rawCfg.horario?.dias || !rawCfg.mantenimiento || !rawCfg.textos?.mantenimiento) {
    guardarJSON(ARCHIVOS.config, configDB);
  }
}

if (!metaDB.ultimoAvisoHorario) metaDB.ultimoAvisoHorario = { abrir: '', cerrar: '' };
if (!moderacionDB.advertencias) moderacionDB.advertencias = {};
if (!moderacionDB.blacklist) moderacionDB.blacklist = {};

const solicitudesNotificadas = new Set();
const floodTracker = new Map();
const cooldownFueraHorario = new Map();
const cooldownSoporte = new Map();
let cachePendientes = [];
let intervaloRevision = null;
let intervaloPlanificador = null;
let timerReconexion = null;

const REGEX_WA_INVITE =
  /(?:https?:\/\/)?(?:chat\.whatsapp\.com|whatsapp\.com\/channel)\/[^\s]+/gi;
const REGEX_URL_ESQUEMA = /\b(?:https?:\/\/|www\.)[^\s]+/gi;
const REGEX_DOMINIO_CONOCIDO =
  /\b(?:t\.me|wa\.me|fb\.watch|youtu\.be|bit\.ly|tinyurl\.com|shorturl\.at|discord\.gg|discord\.com|instagram\.com|facebook\.com|tiktok\.com|youtube\.com|twitter\.com|x\.com|telegram\.me)\/[^\s]*/gi;
const REGEX_TLD =
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|mx|info|io|gg|ly|be|xyz|vip|store|shop|site|online|app|link|lat|click|live|pro|club)(?:\.[a-z]{2})?(?:\/[^\s]*)?(?=$|[\s,;!?)])/gi;

// ===================== UTILIDADES =====================
function preguntar(texto) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return new Promise((resolve) => {
    rl.question(texto, (respuesta) => {
      rl.close();
      resolve(respuesta.trim());
    });
  });
}

function capitalizar(texto = '') {
  return texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : '';
}

function normalizarTextoSimple(texto = '') {
  return String(texto)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function limpiarIntervalos() {
  if (intervaloRevision) {
    clearInterval(intervaloRevision);
    intervaloRevision = null;
  }
  if (intervaloPlanificador) {
    clearInterval(intervaloPlanificador);
    intervaloPlanificador = null;
  }
}

function programarReconexion(ms = 3000) {
  if (timerReconexion) clearTimeout(timerReconexion);
  timerReconexion = setTimeout(() => {
    timerReconexion = null;
    iniciarBot();
  }, ms);
}

function soloDigitos(jid = '') {
  return String(jid).split('@')[0].split(':')[0].replace(/\D/g, '');
}

function coincidenNumeros(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.startsWith('521') && b === '52' + a.slice(3)) return true;
  if (b.startsWith('521') && a === '52' + b.slice(3)) return true;
  return false;
}

function esDueno(msg, sender, esGrupo) {
  const alt = esGrupo
    ? msg.key?.participantAlt || msg.key?.senderPn
    : msg.key?.remoteJidAlt;
  return [sender, alt]
    .filter(Boolean)
    .some((jid) => coincidenNumeros(soloDigitos(jid), OWNER_DIGITS));
}

function obtenerNumeroReal(msg, sender, esGrupo) {
  const alt = esGrupo
    ? msg.key?.participantAlt || msg.key?.senderPn
    : msg.key?.remoteJidAlt;
  return soloDigitos(alt || sender) || String(sender).split('@')[0];
}

function claveUsuario(groupId, msg, sender) {
  return `${groupId}:${obtenerNumeroReal(msg, sender, true)}`;
}

function formatearUptime(ms) {
  const seg = Math.floor(ms / 1000);
  const d = Math.floor(seg / 86400);
  const h = Math.floor((seg % 86400) / 3600);
  const m = Math.floor((seg % 3600) / 60);
  const s = seg % 60;
  const partes = [];
  if (d) partes.push(`${d}d`);
  if (h) partes.push(`${h}h`);
  if (m) partes.push(`${m}m`);
  partes.push(`${s}s`);
  return partes.join(' ');
}

function parsearComando(texto) {
  const sinPrefijo = texto.slice(CONFIG.PREFIJO.length).trim();
  const match = sinPrefijo.match(/^(\S+)([\s\S]*)$/);
  return {
    cmd: match ? match[1].toLowerCase() : '',
    arg: match ? match[2].trim() : '',
  };
}

function desempaquetarMensaje(message) {
  let m = message;
  if (!m) return null;
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
  if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
  if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
  if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
  return m;
}

function extraerTexto(msg) {
  const m = desempaquetarMensaje(msg.message);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  ).trim();
}

function extraerTextoCitado(msg) {
  const m = desempaquetarMensaje(msg.message);
  const q = desempaquetarMensaje(m?.extendedTextMessage?.contextInfo?.quotedMessage);
  if (!q) return '';
  return (
    q.conversation ||
    q.extendedTextMessage?.text ||
    q.imageMessage?.caption ||
    q.videoMessage?.caption ||
    q.documentMessage?.caption ||
    ''
  ).trim();
}

function describirMensajeCitado(msg) {
  const m = desempaquetarMensaje(msg.message);
  const ctx = m?.extendedTextMessage?.contextInfo;
  const q = desempaquetarMensaje(ctx?.quotedMessage);
  if (!q) return null;

  const texto = (
    q.conversation ||
    q.extendedTextMessage?.text ||
    q.imageMessage?.caption ||
    q.videoMessage?.caption ||
    q.documentMessage?.caption ||
    ''
  ).trim();

  let tipo = '';
  if (q.imageMessage) tipo = '[Imagen]';
  else if (q.videoMessage) tipo = '[Video]';
  else if (q.stickerMessage) tipo = '[Sticker]';
  else if (q.audioMessage) tipo = '[Audio]';
  else if (q.documentMessage) {
    tipo = `[Documento: ${q.documentMessage.fileName || 'archivo'}]`;
  } else if (q.locationMessage) tipo = '[Ubicación]';
  else if (q.contactMessage) tipo = '[Contacto]';

  const contenido =
    tipo && texto ? `${tipo} ${texto}` : texto || tipo || '[Mensaje sin texto]';
  const autorJid = ctx?.participant || '';
  const autorNum = autorJid ? soloDigitos(autorJid) : '';

  return { contenido, autorJid, autorNum };
}

function extraerTextoParaFiltro(msg) {
  const m = desempaquetarMensaje(msg.message);
  if (!m) return '';
  return [
    m.conversation,
    m.extendedTextMessage?.text,
    m.extendedTextMessage?.matchedText,
    m.extendedTextMessage?.canonicalUrl,
    m.imageMessage?.caption,
    m.videoMessage?.caption,
    m.documentMessage?.caption,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
}

function pausa(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function avisarDueno(sock, contenido) {
  if (!OWNER_DIGITS || OWNER_DIGITS.length < 10) return false;
  try {
    await sock.sendMessage(OWNER_JID, contenido);
    return true;
  } catch (err) {
    console.error('No se pudo avisar al dueño:', err.message);
    return false;
  }
}

// ===================== FECHAS, HORARIOS Y MANTENIMIENTO =====================
function ahoraLocal(fecha = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: CONFIG.ZONA_HORARIA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(fecha);

  const get = (t) => partes.find((p) => p.type === t)?.value || '00';
  const anio = Number(get('year'));
  const mes = Number(get('month'));
  const dia = Number(get('day'));
  let hora = Number(get('hour'));
  if (hora === 24) hora = 0;
  const minuto = Number(get('minute'));
  const ts = Date.UTC(anio, mes - 1, dia);
  const diaSemana = new Date(ts).getUTCDay(); // 0 = domingo

  const p2 = (v) => String(v).padStart(2, '0');
  return {
    hora,
    minuto,
    diaSemana,
    HHMM: `${p2(hora)}:${p2(minuto)}`,
    fechaTexto: `${p2(dia)}/${p2(mes)}/${anio}`,
    fechaISO: `${anio}-${p2(mes)}-${p2(dia)}`,
  };
}

function obtenerReglaDia(horario, diaSemana) {
  const r = horario?.dias?.[diaSemana];
  if (r) return r;
  return {
    abierto: true,
    siempre: false,
    abrir: horario?.abrir || '07:00',
    cerrar: horario?.cerrar || '23:00',
  };
}

function claveRegla(regla) {
  if (!regla.abierto) return 'CERRADO';
  if (regla.siempre) return '24H';
  return `${regla.abrir}-${regla.cerrar}`;
}

function textoRegla(regla) {
  if (!regla.abierto) return 'Cerrado todo el día';
  if (regla.siempre) return '24 horas';
  return `${regla.abrir} – ${regla.cerrar}`;
}

function construirResumenSemanal(horario) {
  const grupos = [];
  for (const d of ORDEN_DIAS) {
    const regla = obtenerReglaDia(horario, d);
    const clave = claveRegla(regla);
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.clave === clave) {
      ultimo.fin = d;
    } else {
      grupos.push({ inicio: d, fin: d, clave, texto: textoRegla(regla) });
    }
  }
  return grupos
    .map((g) => {
      const etiqueta =
        g.inicio === g.fin
          ? capitalizar(NOMBRES_DIAS[g.inicio])
          : `${capitalizar(NOMBRES_DIAS[g.inicio])} a ${capitalizar(NOMBRES_DIAS[g.fin])}`;
      return `• *${etiqueta}:* ${g.texto}`;
    })
    .join('\n');
}

function parsearDias(raw) {
  const norm = normalizarTextoSimple(raw);
  if (!norm) return null;

  if (norm === 'lv' || norm === 'l-v' || norm === 'entresemana') {
    return [1, 2, 3, 4, 5];
  }
  if (norm === 'fs' || norm === 'finde' || norm === 'fines') {
    return [6, 0];
  }
  if (norm === 'todos' || norm === 'diario' || norm === 'all') {
    return [...ORDEN_DIAS];
  }

  const conjunto = new Set();
  const partes = norm.split(',').filter(Boolean);
  for (const parte of partes) {
    if (parte.includes('-')) {
      const [aStr, bStr] = parte.split('-');
      const a = MAPA_DIAS[aStr];
      const b = MAPA_DIAS[bStr];
      if (a === undefined || b === undefined) return null;
      let cur = a;
      for (let i = 0; i < 7; i++) {
        conjunto.add(cur);
        if (cur === b) break;
        cur = (cur + 1) % 7;
      }
    } else {
      const idx = MAPA_DIAS[parte];
      if (idx === undefined) return null;
      conjunto.add(idx);
    }
  }
  return conjunto.size ? [...conjunto] : null;
}

function estaAbiertoEnInstante(horario, diaSemana, hhmm) {
  if (!horario?.activo) return true;

  // Respeta el cierre del turno nocturno del día anterior (si cruza medianoche)
  const ayer = (diaSemana + 6) % 7;
  const reglaAyer = obtenerReglaDia(horario, ayer);
  if (
    reglaAyer.abierto &&
    !reglaAyer.siempre &&
    reglaAyer.abrir > reglaAyer.cerrar &&
    hhmm < reglaAyer.cerrar
  ) {
    return true;
  }

  const regla = obtenerReglaDia(horario, diaSemana);
  if (!regla.abierto) return false;
  if (regla.siempre) return true;
  if (regla.abrir === regla.cerrar) return true;
  if (regla.abrir < regla.cerrar) {
    return hhmm >= regla.abrir && hhmm < regla.cerrar;
  }
  return hhmm >= regla.abrir;
}

function formatearAvisoFueraHorario(ahora) {
  const regla = obtenerReglaDia(configDB.horario, ahora.diaSemana);
  const abrirTxt = !regla.abierto ? 'Cerrado' : regla.siempre ? '00:00' : regla.abrir;
  const cerrarTxt = !regla.abierto ? 'Cerrado' : regla.siempre ? '23:59' : regla.cerrar;
  return configDB.textos.fueraDeHorario
    .replace(/\{dia\}/g, NOMBRES_DIAS[ahora.diaSemana])
    .replace(/\{horario\}/g, textoRegla(regla))
    .replace(/\{abrir\}/g, abrirTxt)
    .replace(/\{cerrar\}/g, cerrarTxt)
    .replace(/\{semanal\}/g, construirResumenSemanal(configDB.horario));
}

function formatearAvisoMantenimiento() {
  const motivo = configDB.mantenimiento.motivo || 'Ajustes y mejoras temporales';
  return configDB.textos.mantenimiento.replace(/\{motivo\}/g, motivo);
}

// ===================== AYUDA Y EDICIÓN DE TEXTOS =====================
function construirAyuda(incluirAdmin, incluirDueno) {
  let texto =
    `🤖 *COMANDOS — COMPANY D.S.M.S*\n\n` +
    `*Miembros:*\n` +
    `• *.reglas* — Normas del grupo\n` +
    `• *.soporte <mensaje>* — Enviar duda a administración\n` +
    `• *.reportar* _(citando mensaje)_ — Reportar al dueño\n` +
    `• *.ayuda* — Ver esta lista de comandos`;

  if (incluirAdmin || incluirDueno) {
    texto +=
      `\n\n*Administradores (grupo):*\n` +
      `• *.cerrar* / *.abrir* — Cerrar o abrir grupo\n` +
      `• *.todos [mensaje]* — Avisa a todo el grupo\n` +
      `• *.antilink on|off* — Filtro antienlaces\n` +
      `• *.antiflood on|off* — Filtro antispam/flood\n` +
      `• *.ban / .unban / .listanegra* — Lista negra\n` +
      `• *.pendientes / .aprobar / .rechazar* — Ingresos\n` +
      `• *.idgrupo* — Obtener ID del grupo\n` +
      `• *.estado* — Salud y métricas del bot`;
  }

  if (incluirDueno) {
    texto +=
      `\n\n*Dueño:*\n` +
      `• *.editar <clave> <texto>* — Editar mensajes\n` +
      `• *.horario* — Ver o configurar horario por día\n` +
      `• *.mantenimiento on|off [motivo]* — Modo mantenimiento\n` +
      `• *.backup* — Recibir respaldo de datos`;
  }
  return texto;
}

const ALIAS_TEXTOS = {
  reglas: 'reglas',
  bienvenida: 'bienvenida',
  cerrado: 'grupoCerrado',
  grupocerrado: 'grupoCerrado',
  abierto: 'grupoAbierto',
  grupoabierto: 'grupoAbierto',
  horario: 'fueraDeHorario',
  fueradehorario: 'fueraDeHorario',
  mantenimiento: 'mantenimiento',
};

async function manejarEditarTexto(sock, replyTo, msg, arg) {
  const m = arg.match(/^(\S+)([\s\S]*)$/);
  const claveRaw = (m?.[1] || '').toLowerCase();
  const claveReal = ALIAS_TEXTOS[claveRaw];
  const nuevoTexto = (m?.[2] || '').trim() || extraerTextoCitado(msg);

  if (!claveReal || !nuevoTexto) {
    const lista = Object.keys(configDB.textos).join(', ');
    await sock.sendMessage(
      replyTo,
      {
        text:
          `Uso correcto:\n\`.editar <clave> <nuevo texto>\`\n` +
          `_(También puedes citar un mensaje largo y escribir solo \`.editar reglas\`.)_\n\n` +
          `Claves válidas: ${lista}\n` +
          `Variables:\n` +
          `• *@usuario* (en bienvenida)\n` +
          `• *{dia}*, *{horario}*, *{semanal}*, *{abrir}*, *{cerrar}* (en fueraDeHorario)\n` +
          `• *{motivo}* (en mantenimiento)`,
      },
      { quoted: msg }
    );
    return;
  }

  configDB.textos[claveReal] = nuevoTexto;
  guardarJSON(ARCHIVOS.config, configDB);
  await sock.sendMessage(
    replyTo,
    { text: `✅ Texto *${claveReal}* actualizado.\n\nVista previa:\n${nuevoTexto}` },
    { quoted: msg }
  );
}

// ===================== SOPORTE Y REPORTES =====================
async function manejarSoporte(sock, from, sender, msg, arg, esGrupo, cmd) {
  const soyDueno = esDueno(msg, sender, esGrupo);
  const numRemitente = obtenerNumeroReal(msg, sender, esGrupo);
  const citado = describirMensajeCitado(msg);

  if (!arg && !citado) {
    const ayuda =
      cmd === 'reportar'
        ? 'Uso: cita el mensaje que quieres reportar y escribe `.reportar [motivo]`.'
        : 'Uso: `.soporte <tu duda o mensaje>` (también puedes citar un mensaje).';
    await sock.sendMessage(from, { text: ayuda }, { quoted: msg });
    return;
  }

  if (!soyDueno) {
    const ult = cooldownSoporte.get(numRemitente) || 0;
    const esperaMs = CONFIG.COOLDOWN_SOPORTE_SEG * 1000;
    if (Date.now() - ult < esperaMs) {
      const restan = Math.ceil((esperaMs - (Date.now() - ult)) / 1000);
      await sock.sendMessage(
        from,
        { text: `⏳ Espera *${restan} s* antes de enviar otro ${cmd}.` },
        { quoted: msg }
      );
      return;
    }
    cooldownSoporte.set(numRemitente, Date.now());
  }

  let autorCitadoNum = citado?.autorNum || '';
  if (esGrupo && citado?.autorJid?.endsWith('@lid')) {
    try {
      const meta = await sock.groupMetadata(from);
      const p = meta.participants.find(
        (x) => (x.id || x.jid) === citado.autorJid
      );
      if (p?.phoneNumber) autorCitadoNum = soloDigitos(p.phoneNumber);
    } catch {}
  }

  const hoy = ahoraLocal();
  const nombre = msg.pushName || 'Sin nombre';
  const titulo =
    cmd === 'reportar'
      ? '🚨 *NUEVO REPORTE — COMPANY D.S.M.S*'
      : '🆘 *NUEVA SOLICITUD DE SOPORTE — COMPANY D.S.M.S*';

  const lineas = [
    titulo,
    '',
    `• *Origen:* ${esGrupo ? 'Grupo' : 'Chat privado'}`,
    `• *De:* ${nombre} (+${numRemitente})`,
    `• *Hora:* ${hoy.fechaTexto} ${hoy.HHMM}`,
  ];

  if (arg) lineas.push(`• *Mensaje:* ${arg}`);
  if (citado) {
    if (autorCitadoNum) lineas.push(`• *Autor citado:* +${autorCitadoNum}`);
    lineas.push(`• *Texto citado:* ${citado.contenido}`);
  }
  lineas.push('', `💬 Responder directo: https://wa.me/${numRemitente}`);

  const enviado = await avisarDueno(sock, { text: lineas.join('\n') });
  if (!enviado) {
    await sock.sendMessage(
      from,
      { text: '⚠️ No se pudo enviar tu aviso en este momento. Inténtalo más tarde.' },
      { quoted: msg }
    );
    return;
  }

  const etiqueta = cmd === 'reportar' ? 'reporte' : 'mensaje de soporte';
  await sock.sendMessage(
    from,
    { text: `✅ Tu *${etiqueta}* fue enviado a administración. Te atenderán en cuanto sea posible.` },
    { quoted: msg }
  );
}

// ===================== LISTA NEGRA (BLACKLIST) =====================
function buscarEnBlacklist(jidOnumero) {
  const d = soloDigitos(jidOnumero);
  if (!d) return null;
  const entrada = Object.keys(moderacionDB.blacklist).find((k) => coincidenNumeros(k, d));
  return entrada ? { key: entrada, ...moderacionDB.blacklist[entrada] } : null;
}

function extraerObjetivoBan(msg, arg) {
  const m = desempaquetarMensaje(msg.message);
  const ctx = m?.extendedTextMessage?.contextInfo;
  if (ctx?.mentionedJid?.length) {
    const motivo = arg.replace(/@\d+/g, '').trim();
    return { numero: soloDigitos(ctx.mentionedJid[0]), motivo };
  }
  if (ctx?.participant && !/^\d{7,}/.test(arg)) {
    return { numero: soloDigitos(ctx.participant), motivo: arg.trim() };
  }
  const match = arg.match(/^(\+?\d[\d\s\-]{6,})(?:\s+([\s\S]+))?$/);
  if (match) {
    return { numero: match[1].replace(/\D/g, ''), motivo: (match[2] || '').trim() };
  }
  return null;
}

async function manejarBan(sock, replyTo, msg, arg, esGrupo) {
  const obj = extraerObjetivoBan(msg, arg);
  if (!obj || !obj.numero) {
    await sock.sendMessage(
      replyTo,
      { text: 'Uso: `.ban <número> [motivo]` (en el grupo también puedes citar un mensaje o mencionar con @).' },
      { quoted: msg }
    );
    return;
  }
  if (coincidenNumeros(obj.numero, OWNER_DIGITS)) {
    await sock.sendMessage(replyTo, { text: '⚠️ No puedes agregar al dueño a la lista negra.' }, { quoted: msg });
    return;
  }

  moderacionDB.blacklist[obj.numero] = {
    numero: obj.numero,
    motivo: obj.motivo || 'Sin motivo especificado',
    fecha: ahoraLocal().fechaTexto,
  };
  guardarJSON(ARCHIVOS.moderacion, moderacionDB);

  let expulsado = '';
  if (esGrupo && CONFIG.GROUP_ID) {
    try {
      const meta = await sock.groupMetadata(CONFIG.GROUP_ID);
      const p = meta.participants.find(
        (x) =>
          coincidenNumeros(soloDigitos(x.id || x.jid), obj.numero) ||
          coincidenNumeros(soloDigitos(x.phoneNumber), obj.numero)
      );
      if (p && p.admin !== 'admin' && p.admin !== 'superadmin') {
        await sock.groupParticipantsUpdate(CONFIG.GROUP_ID, [p.id || p.jid], 'remove');
        expulsado = ' y expulsado del grupo';
      }
    } catch {}
  }

  await sock.sendMessage(
    replyTo,
    {
      text: `🚫 *+${obj.numero}* añadido a la lista negra${expulsado}.\n*Motivo:* ${moderacionDB.blacklist[obj.numero].motivo}`,
    },
    { quoted: msg }
  );
}

async function manejarUnban(sock, replyTo, msg, arg) {
  const num = arg.replace(/\D/g, '');
  const found = buscarEnBlacklist(num);
  if (!found) {
    await sock.sendMessage(replyTo, { text: '⚠️ Ese número no está en la lista negra.' }, { quoted: msg });
    return;
  }
  delete moderacionDB.blacklist[found.key];
  guardarJSON(ARCHIVOS.moderacion, moderacionDB);
  await sock.sendMessage(replyTo, { text: `✅ *+${found.key}* eliminado de la lista negra.` }, { quoted: msg });
}

async function manejarListaNegra(sock, replyTo, msg) {
  const items = Object.values(moderacionDB.blacklist);
  if (items.length === 0) {
    await sock.sendMessage(replyTo, { text: '✅ La lista negra está vacía.' }, { quoted: msg });
    return;
  }
  const lineas = items.map((x) => `• +${x.numero} — ${x.motivo} (${x.fecha})`);
  await sock.sendMessage(
    replyTo,
    { text: `🚫 *Lista negra (${items.length}):*\n\n${lineas.join('\n')}` },
    { quoted: msg }
  );
}

// ===================== FILTROS ANTIENLACES Y ANTIFLOOD =====================
function esEnlacePermitido(coincidencia) {
  const permitidos = configDB.antiEnlaces.permitidos || [];
  if (permitidos.length === 0) return false;

  const limpia = coincidencia.replace(/[.,;!?)]+$/, '');
  const conEsquema = /^https?:\/\//i.test(limpia) ? limpia : `https://${limpia}`;
  let url;
  try {
    url = new URL(conEsquema);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const ruta = url.pathname.toLowerCase();

  return permitidos.some((entradaRaw) => {
    const entrada = entradaRaw
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/+$/, '');
    if (!entrada) return false;
    const idxBarra = entrada.indexOf('/');
    const pHost = idxBarra === -1 ? entrada : entrada.slice(0, idxBarra);
    const pRuta = idxBarra === -1 ? '' : entrada.slice(idxBarra);
    const coincideHost = host === pHost || host.endsWith(`.${pHost}`);
    if (!coincideHost) return false;
    if (!pRuta) return true;
    return ruta === pRuta || ruta.startsWith(`${pRuta}/`);
  });
}

function contieneEnlaceProhibido(texto) {
  if (!texto) return false;
  const sinCorreos = texto.replace(
    /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}(?![/\w])/gi,
    ' '
  );
  const coincidencias = new Set();

  if (configDB.antiEnlaces.bloquearInvitacionesWA) {
    for (const m of sinCorreos.matchAll(REGEX_WA_INVITE)) coincidencias.add(m[0]);
  }
  if (configDB.antiEnlaces.bloquearCualquierEnlace) {
    for (const regex of [REGEX_URL_ESQUEMA, REGEX_DOMINIO_CONOCIDO, REGEX_TLD]) {
      for (const m of sinCorreos.matchAll(regex)) coincidencias.add(m[0]);
    }
  }
  for (const enlace of coincidencias) {
    if (!esEnlacePermitido(enlace)) return true;
  }
  return false;
}

async function verificarEsAdmin(sock, groupId, sender, msg) {
  if (esDueno(msg, sender, true)) return true;
  try {
    const meta = await sock.groupMetadata(groupId);
    const senderDigits = soloDigitos(sender);
    return meta.participants.some((p) => {
      const pId = p.id || p.jid || '';
      const pPhone = p.phoneNumber || '';
      const coincide =
        pId === sender ||
        coincidenNumeros(soloDigitos(pId), senderDigits) ||
        coincidenNumeros(soloDigitos(pPhone), senderDigits);
      return coincide && (p.admin === 'admin' || p.admin === 'superadmin');
    });
  } catch (err) {
    console.error('Error verificando admin:', err.message);
    return false;
  }
}

async function aplicarFiltroAntiEnlaces(sock, from, msg, sender) {
  const textoFiltro = extraerTextoParaFiltro(msg);
  if (!contieneEnlaceProhibido(textoFiltro)) return false;

  const esAdmin = await verificarEsAdmin(sock, from, sender, msg);
  if (esAdmin) return false;

  try {
    await sock.sendMessage(from, { delete: msg.key });
  } catch (err) {
    console.error('No se pudo borrar enlace:', err.message);
  }

  const num = obtenerNumeroReal(msg, sender, true);

  if (configDB.antiEnlaces.modo === 'expulsar') {
    const clave = `link:${claveUsuario(from, msg, sender)}`;
    const conteo = (moderacionDB.advertencias[clave] || 0) + 1;
    moderacionDB.advertencias[clave] = conteo;
    guardarJSON(ARCHIVOS.moderacion, moderacionDB);

    if (conteo >= configDB.antiEnlaces.maxAdvertencias) {
      delete moderacionDB.advertencias[clave];
      guardarJSON(ARCHIVOS.moderacion, moderacionDB);
      try {
        await sock.groupParticipantsUpdate(from, [sender], 'remove');
        await sock.sendMessage(from, {
          text:
            `🚫 *Usuario expulsado por enlaces no permitidos*\n` +
            `• @${num} (${conteo}/${configDB.antiEnlaces.maxAdvertencias} advertencias).`,
          mentions: [sender],
        });
        await avisarDueno(sock, {
          text: `🛡️ *Antienlaces:* se expulsó a +${num} por enlaces prohibidos.`,
        });
      } catch {
        await sock.sendMessage(from, {
          text: `⚠️ @${num}, los enlaces no están permitidos.`,
          mentions: [sender],
        });
      }
      return true;
    }

    await sock.sendMessage(from, {
      text:
        `⚠️ @${num}, *no se permiten enlaces en este grupo.*\n` +
        `Advertencia *${conteo}/${configDB.antiEnlaces.maxAdvertencias}*.`,
      mentions: [sender],
    });
    return true;
  }

  await sock.sendMessage(from, {
    text: `⚠️ @${num}, tu mensaje fue eliminado porque *no se permiten enlaces.*`,
    mentions: [sender],
  });
  return true;
}

async function aplicarFiltroAntiFlood(sock, from, msg, sender, texto) {
  const cfg = configDB.antiFlood;
  const ahora = Date.now();
  const clave = claveUsuario(from, msg, sender);
  const m = desempaquetarMensaje(msg.message);
  const esSticker = Boolean(m?.stickerMessage);

  let estado = floodTracker.get(clave);
  if (!estado) {
    estado = { msgs: [], stickers: [], ultTexto: '', repeticiones: 0, ultAviso: 0 };
    floodTracker.set(clave, estado);
  }

  const ventanaMs = (cfg.ventanaSeg || 8) * 1000;
  estado.msgs = estado.msgs.filter((t) => ahora - t < ventanaMs);
  estado.stickers = estado.stickers.filter((t) => ahora - t < ventanaMs);
  estado.msgs.push(ahora);
  if (esSticker) estado.stickers.push(ahora);

  const textoNorm = (texto || '').trim().toLowerCase();
  if (textoNorm.length >= 2 && textoNorm === estado.ultTexto) {
    estado.repeticiones += 1;
  } else {
    estado.ultTexto = textoNorm;
    estado.repeticiones = 1;
  }

  const exceso =
    estado.msgs.length > cfg.maxMensajes ||
    estado.stickers.length > cfg.maxStickers ||
    estado.repeticiones >= cfg.maxRepeticiones;

  if (!exceso) return false;

  const esAdmin = await verificarEsAdmin(sock, from, sender, msg);
  if (esAdmin) return false;

  try {
    await sock.sendMessage(from, { delete: msg.key });
  } catch {}

  if (ahora - estado.ultAviso > 15000) {
    estado.ultAviso = ahora;
    const num = obtenerNumeroReal(msg, sender, true);
    const kAdv = `flood:${clave}`;
    const conteo = (moderacionDB.advertencias[kAdv] || 0) + 1;
    moderacionDB.advertencias[kAdv] = conteo;
    guardarJSON(ARCHIVOS.moderacion, moderacionDB);

    if (cfg.expulsarAlLimite && conteo >= cfg.maxAdvertencias) {
      delete moderacionDB.advertencias[kAdv];
      guardarJSON(ARCHIVOS.moderacion, moderacionDB);
      try {
        await sock.groupParticipantsUpdate(from, [sender], 'remove');
        await sock.sendMessage(from, {
          text: `🚫 @${num} fue expulsado/a por spam repetido.`,
          mentions: [sender],
        });
      } catch {}
    } else {
      await sock.sendMessage(from, {
        text: `⚠️ @${num}, por favor *no hagas spam ni envíes tantos mensajes/stickers seguidos.*`,
        mentions: [sender],
      });
    }
  }
  return true;
}

// ===================== AVISOS Y SOLICITUDES =====================
function obtenerCita(msg, from, sock) {
  const m = desempaquetarMensaje(msg.message);
  const ctx = m?.extendedTextMessage?.contextInfo;
  if (ctx?.stanzaId && ctx?.quotedMessage) {
    const botDigits = soloDigitos(sock.user?.id || '');
    const quotedDigits = soloDigitos(ctx.participant || '');
    return {
      key: {
        remoteJid: from,
        fromMe: Boolean(botDigits && quotedDigits === botDigits),
        id: ctx.stanzaId,
        participant: ctx.participant,
      },
      message: ctx.quotedMessage,
    };
  }
  return msg;
}

async function enviarAvisoATodos(sock, from, msg, arg) {
  const meta = await sock.groupMetadata(from);
  const botDigits = soloDigitos(sock.user?.id || '');
  const menciones = meta.participants
    .map((p) => p.id || p.jid)
    .filter((jid) => jid && (!botDigits || !coincidenNumeros(soloDigitos(jid), botDigits)));

  const cita = obtenerCita(msg, from, sock);
  const tieneCita = cita !== msg;
  const textoAviso = arg
    ? arg
    : tieneCita
    ? '📢 *¡Atención grupo!*\nRevisen este mensaje. *— COMPANY D.S.M.S*'
    : '📢 *Aviso importante — COMPANY D.S.M.S*\n\nRevisen los mensajes recientes del grupo.';

  await sock.sendMessage(
    from,
    { text: textoAviso, mentions: menciones },
    tieneCita ? { quoted: cita } : undefined
  );
}

function extraerJidSolicitud(item) {
  return typeof item === 'string' ? item : item?.jid || item?.id || '';
}

async function actualizarPendientes(sock) {
  if (!CONFIG.GROUP_ID) return [];
  const lista = await sock.groupRequestParticipantsList(CONFIG.GROUP_ID);
  cachePendientes = lista.map((item) => extraerJidSolicitud(item)).filter(Boolean);
  return cachePendientes;
}

async function procesarNuevaSolicitud(sock, participantJid) {
  if (!participantJid || solicitudesNotificadas.has(participantJid)) return;
  solicitudesNotificadas.add(participantJid);
  const num = soloDigitos(participantJid) || participantJid;

  const vetado = buscarEnBlacklist(participantJid);
  if (vetado) {
    try {
      await sock.groupRequestParticipantsUpdate(CONFIG.GROUP_ID, [participantJid], 'reject');
      solicitudesNotificadas.delete(participantJid);
      await avisarDueno(sock, {
        text:
          `🚫 *Solicitud rechazada automáticamente (lista negra)*\n\n` +
          `• Usuario: +${num}\n• Motivo: ${vetado.motivo}`,
      });
    } catch {
      await avisarDueno(sock, {
        text: `⚠️ +${num} está en lista negra y pidió entrar, pero no pude rechazarlo automáticamente.`,
      });
    }
    return;
  }

  if (CONFIG.AUTO_APROBAR) {
    try {
      await sock.groupRequestParticipantsUpdate(CONFIG.GROUP_ID, [participantJid], 'approve');
      await avisarDueno(sock, {
        text: `✅ *Solicitud aprobada automáticamente*\n• Usuario: +${num}\n• Grupo: COMPANY D.S.M.S`,
      });
    } catch {
      solicitudesNotificadas.delete(participantJid);
      await avisarDueno(sock, {
        text: `⚠️ No pude aprobar automáticamente a +${num}. Verifica que el bot sea admin.`,
      });
    }
    return;
  }

  try {
    await actualizarPendientes(sock);
  } catch {
    if (!cachePendientes.includes(participantJid)) cachePendientes.push(participantJid);
  }
  const idx = cachePendientes.indexOf(participantJid) + 1;
  const ref = idx > 0 ? idx : num;

  await avisarDueno(sock, {
    text:
      `🔔 *Nueva solicitud de ingreso*\n\n` +
      `• Usuario: +${num}\n• Índice: #${ref}\n• Grupo: COMPANY D.S.M.S\n\n` +
      `Responde:\n✅ *.aprobar ${ref}* (o *.aprobar todos*)\n❌ *.rechazar ${ref}*\n📋 *.pendientes*`,
  });
}

async function manejarPendientes(sock, replyTo, msg) {
  if (!CONFIG.GROUP_ID) {
    await sock.sendMessage(replyTo, { text: '⚠️ Configura primero GROUP_ID en index.js.' }, { quoted: msg });
    return;
  }
  try {
    const pendientes = await actualizarPendientes(sock);
    if (pendientes.length === 0) {
      await sock.sendMessage(replyTo, { text: '✅ No hay solicitudes pendientes.' }, { quoted: msg });
      return;
    }
    const lineas = pendientes.map((jid, i) => `${i + 1}. +${soloDigitos(jid) || jid}`);
    await sock.sendMessage(
      replyTo,
      { text: `📋 *Solicitudes pendientes (${pendientes.length}):*\n\n${lineas.join('\n')}\n\nUsa *.aprobar 1*, *.aprobar todos* o *.rechazar 1*` },
      { quoted: msg }
    );
  } catch {
    await sock.sendMessage(
      replyTo,
      { text: '⚠️ No pude obtener solicitudes. Verifica que el bot sea admin y tenga aprobación activa.' },
      { quoted: msg }
    );
  }
}

async function manejarDecisionSolicitud(sock, replyTo, msg, argumento, accion) {
  if (!CONFIG.GROUP_ID) {
    await sock.sendMessage(replyTo, { text: '⚠️ Configura primero GROUP_ID en index.js.' }, { quoted: msg });
    return;
  }
  if (!argumento) {
    await sock.sendMessage(
      replyTo,
      { text: `Uso: *.${accion === 'approve' ? 'aprobar' : 'rechazar'} <n°|num${accion === 'approve' ? '|todos' : ''}>*` },
      { quoted: msg }
    );
    return;
  }
  try {
    const pendientes = await actualizarPendientes(sock);
    if (pendientes.length === 0) {
      await sock.sendMessage(replyTo, { text: 'ℹ️ No hay solicitudes pendientes.' }, { quoted: msg });
      return;
    }
    let objetivos = [];
    if (argumento.toLowerCase() === 'todos' && accion === 'approve') {
      objetivos = [...pendientes];
    } else if (/^\d{1,3}$/.test(argumento)) {
      const idx = parseInt(argumento, 10) - 1;
      if (pendientes[idx]) objetivos = [pendientes[idx]];
    } else {
      const busq = argumento.replace(/\D/g, '');
      const found = pendientes.find((jid) => coincidenNumeros(soloDigitos(jid), busq));
      if (found) objetivos = [found];
    }
    if (objetivos.length === 0) {
      await sock.sendMessage(replyTo, { text: '⚠️ Solicitud no encontrada. Usa *.pendientes*.' }, { quoted: msg });
      return;
    }
    await sock.groupRequestParticipantsUpdate(CONFIG.GROUP_ID, objetivos, accion);
    objetivos.forEach((j) => solicitudesNotificadas.delete(j));
    const listaTexto = objetivos.map((j) => `+${soloDigitos(j) || j}`).join(', ');
    const etiqueta = accion === 'approve' ? '✅ Aprobado(s)' : '❌ Rechazado(s)';
    await sock.sendMessage(replyTo, { text: `${etiqueta}: ${listaTexto}` }, { quoted: msg });

    if (replyTo !== OWNER_JID && !esDueno(msg, msg.key?.participant || replyTo, replyTo.endsWith('@g.us'))) {
      await avisarDueno(sock, { text: `ℹ️ *Solicitudes*\n${etiqueta}: ${listaTexto}` });
    }
  } catch (err) {
    console.error('Error en solicitud:', err.message);
    await sock.sendMessage(replyTo, { text: '⚠️ Error actualizando solicitud.' }, { quoted: msg });
  }
}

// ===================== ESTADO, HORARIO, MANTENIMIENTO Y BACKUP =====================
async function manejarEstado(sock, replyTo, msg) {
  const mem = process.memoryUsage();
  const rssMB = (mem.rss / 1024 / 1024).toFixed(1);
  const heapMB = (mem.heapUsed / 1024 / 1024).toFixed(1);
  const hoy = ahoraLocal();
  const reglaHoy = obtenerReglaDia(configDB.horario, hoy.diaSemana);
  const mnt = configDB.mantenimiento;

  await sock.sendMessage(
    replyTo,
    {
      text:
        `📊 *ESTADO DEL BOT — COMPANY D.S.M.S*\n\n` +
        `• *Hora local:* ${hoy.fechaTexto} ${hoy.HHMM} (${NOMBRES_DIAS[hoy.diaSemana]})\n` +
        `• *Activo hace:* ${formatearUptime(Date.now() - INICIO_BOT)}\n` +
        `• *Memoria RAM:* ${rssMB} MB (heap: ${heapMB} MB)\n` +
        `• *Grupo vinculado:* ${CONFIG.GROUP_ID ? 'Sí ✅' : 'Falta GROUP_ID ⚠️'}\n` +
        `• *Mantenimiento:* ${mnt.activo ? `ON 🛠️ (${mnt.motivo || 'Sin motivo'})` : 'OFF'}\n` +
        `• *Antienlaces:* ${configDB.antiEnlaces.activo ? 'ON' : 'OFF'} (${configDB.antiEnlaces.modo})\n` +
        `• *Antiflood:* ${configDB.antiFlood.activo ? 'ON' : 'OFF'}\n` +
        `• *Horario:* ${configDB.horario.activo ? `ON (hoy: ${textoRegla(reglaHoy)})` : 'OFF'}\n` +
        `• *Lista negra:* ${Object.keys(moderacionDB.blacklist).length}`,
    },
    { quoted: msg }
  );
}

async function manejarHorario(sock, replyTo, msg, arg) {
  const limpio = arg.trim();
  const op = normalizarTextoSimple(limpio);

  if (!op) {
    const h = configDB.horario;
    const mntAviso = configDB.mantenimiento.activo
      ? '\n⚠️ _Nota: el modo mantenimiento está activo y tiene prioridad sobre el horario._\n'
      : '';
    await sock.sendMessage(
      replyTo,
      {
        text:
          `⏰ *Horario automático:* *${h.activo ? 'ACTIVADO' : 'DESACTIVADO'}*\n` +
          `🌎 Zona: ${CONFIG.ZONA_HORARIA}\n\n` +
          `${construirResumenSemanal(h)}\n${mntAviso}\n` +
          `*Comandos:*\n` +
          `• \`.horario on\` / \`.horario off\`\n` +
          `• \`.horario lv 07:00 23:00\`\n` +
          `• \`.horario sab 07:00 23:59\`\n` +
          `• \`.horario dom 24h\`\n` +
          `• \`.horario dom cerrado\`\n` +
          `• \`.horario 09:00 22:00\` _(aplica a todos los días)_`,
      },
      { quoted: msg }
    );
    return;
  }

  if (op === 'on') {
    configDB.horario.activo = true;
    guardarJSON(ARCHIVOS.config, configDB);
    await sock.sendMessage(
      replyTo,
      {
        text:
          `✅ Horario automático *activado* (${CONFIG.ZONA_HORARIA}):\n\n` +
          `${construirResumenSemanal(configDB.horario)}`,
      },
      { quoted: msg }
    );
    return;
  }

  if (op === 'off') {
    configDB.horario.activo = false;
    guardarJSON(ARCHIVOS.config, configDB);
    await sock.sendMessage(
      replyTo,
      { text: 'ℹ️ Horario automático *desactivado*.' },
      { quoted: msg }
    );
    return;
  }

  const partes = limpio.split(/\s+/);

  // Formato rápido para todos los días: .horario 09:00 22:00
  if (partes.length === 2 && parsearHoraHHMM(partes[0]) && parsearHoraHHMM(partes[1])) {
    const abrir = parsearHoraHHMM(partes[0]);
    const cerrar = parsearHoraHHMM(partes[1]);
    configDB.horario.activo = true;
    configDB.horario.abrir = abrir;
    configDB.horario.cerrar = cerrar;
    for (let d = 0; d <= 6; d++) {
      configDB.horario.dias[d] = { abierto: true, siempre: false, abrir, cerrar };
    }
    guardarJSON(ARCHIVOS.config, configDB);
    await sock.sendMessage(
      replyTo,
      { text: `✅ Horario actualizado para *todos los días*: *${abrir} – ${cerrar}*.` },
      { quoted: msg }
    );
    return;
  }

  // Formato por día o rango: .horario <dias> 24h | cerrado | HH:MM HH:MM
  const dias = parsearDias(partes[0]);
  if (!dias) {
    await sock.sendMessage(
      replyTo,
      {
        text:
          '⚠️ Formato inválido. Ejemplos:\n' +
          '• `.horario lv 07:00 23:00`\n' +
          '• `.horario sab 07:00 23:59`\n' +
          '• `.horario dom 24h`\n' +
          '• `.horario dom cerrado`\n' +
          '• `.horario lun,mie,vie 08:00 20:00`',
      },
      { quoted: msg }
    );
    return;
  }

  const accion = normalizarTextoSimple(partes[1] || '');
  let nuevaRegla = null;

  if (accion === '24h' || accion === '24' || accion === 'siempre' || accion === 'abierto') {
    nuevaRegla = { abierto: true, siempre: true, abrir: '00:00', cerrar: '23:59' };
  } else if (accion === 'cerrado' || accion === 'off') {
    nuevaRegla = { abierto: false, siempre: false, abrir: '00:00', cerrar: '00:00' };
  } else if (partes.length >= 3) {
    const abrir = parsearHoraHHMM(partes[1]);
    const cerrar = parsearHoraHHMM(partes[2]);
    if (abrir && cerrar) {
      nuevaRegla = { abierto: true, siempre: false, abrir, cerrar };
    }
  }

  if (!nuevaRegla) {
    await sock.sendMessage(
      replyTo,
      {
        text:
          '⚠️ Hora inválida (usa formato 24h `00:00` a `23:59`, o escribe `24h` / `cerrado`).\n' +
          'Ejemplo: `.horario sab 07:00 23:59` o `.horario dom 24h`.',
      },
      { quoted: msg }
    );
    return;
  }

  for (const d of dias) {
    configDB.horario.dias[d] = { ...nuevaRegla };
  }
  configDB.horario.activo = true;
  guardarJSON(ARCHIVOS.config, configDB);

  const nombres = dias.map((d) => capitalizar(NOMBRES_DIAS[d])).join(', ');
  await sock.sendMessage(
    replyTo,
    {
      text:
        `✅ Horario actualizado para *${nombres}*: *${textoRegla(nuevaRegla)}*\n\n` +
        `${construirResumenSemanal(configDB.horario)}`,
    },
    { quoted: msg }
  );
}

async function manejarMantenimiento(sock, replyTo, msg, arg) {
  const m = arg.match(/^(\S+)([\s\S]*)$/);
  const op = normalizarTextoSimple(m?.[1] || '');
  const motivoArg = (m?.[2] || '').trim();

  if (!op) {
    const mnt = configDB.mantenimiento;
    await sock.sendMessage(
      replyTo,
      {
        text:
          `🛠️ *Modo mantenimiento:* *${mnt.activo ? 'ACTIVADO' : 'DESACTIVADO'}*\n` +
          (mnt.activo
            ? `• Motivo: ${mnt.motivo || 'Sin motivo'}\n• Desde: ${mnt.desde || 'N/A'}\n\n`
            : '\n') +
          `Comandos:\n` +
          `• \`.mantenimiento on [motivo]\`\n` +
          `• \`.mantenimiento off\`\n` +
          `• \`.editar mantenimiento <texto>\``,
      },
      { quoted: msg }
    );
    return;
  }

  if (op === 'on' || op === 'activar') {
    const ahora = ahoraLocal();
    const motivo = motivoArg || 'Ajustes y mejoras temporales';
    configDB.mantenimiento = {
      activo: true,
      motivo,
      desde: `${ahora.fechaTexto} ${ahora.HHMM}`,
    };
    cooldownFueraHorario.clear();
    guardarJSON(ARCHIVOS.config, configDB);

    let estadoGrupo = '';
    if (CONFIG.GROUP_ID) {
      try {
        await sock.groupSettingUpdate(CONFIG.GROUP_ID, 'announcement');
        await sock.sendMessage(CONFIG.GROUP_ID, { text: formatearAvisoMantenimiento() });
        estadoGrupo = '\n🔒 Grupo cerrado y aviso publicado.';
      } catch {
        estadoGrupo = '\n⚠️ No pude cerrar el grupo automáticamente (revisa que el bot sea admin).';
      }
    }

    await sock.sendMessage(
      replyTo,
      {
        text:
          `🛠️ *Modo mantenimiento ACTIVADO*\n` +
          `• Motivo: ${motivo}${estadoGrupo}\n\n` +
          `Los mensajes privados recibirán el aviso de mantenimiento hasta que uses *.mantenimiento off*.`,
      },
      { quoted: msg }
    );
    return;
  }

  if (op === 'off' || op === 'desactivar') {
    configDB.mantenimiento = { activo: false, motivo: '', desde: '' };
    cooldownFueraHorario.clear();
    guardarJSON(ARCHIVOS.config, configDB);

    let estadoGrupo = '';
    if (CONFIG.GROUP_ID) {
      const ahora = ahoraLocal();
      const debeAbrir = estaAbiertoEnInstante(
        configDB.horario,
        ahora.diaSemana,
        ahora.HHMM
      );
      if (debeAbrir) {
        try {
          await sock.groupSettingUpdate(CONFIG.GROUP_ID, 'not_announcement');
          await sock.sendMessage(CONFIG.GROUP_ID, {
            text: `✅ *Mantenimiento finalizado.*\n\n${configDB.textos.grupoAbierto}`,
          });
          estadoGrupo = '\n🔓 Grupo reabierto y aviso enviado.';
        } catch {
          estadoGrupo = '\n⚠️ No pude reabrir el grupo automáticamente (revisa que el bot sea admin).';
        }
      } else {
        const reglaHoy = obtenerReglaDia(configDB.horario, ahora.diaSemana);
        estadoGrupo = `\nℹ️ El grupo sigue cerrado porque estás fuera del horario de hoy (${textoRegla(reglaHoy)}).`;
      }
    }

    await sock.sendMessage(
      replyTo,
      { text: `✅ *Modo mantenimiento DESACTIVADO.*${estadoGrupo}` },
      { quoted: msg }
    );
    return;
  }

  await sock.sendMessage(
    replyTo,
    { text: 'Uso: `.mantenimiento on [motivo]` o `.mantenimiento off`.' },
    { quoted: msg }
  );
}

async function enviarBackup(sock, destino, motivo = 'manual') {
  const hoy = ahoraLocal();
  await sock.sendMessage(destino, {
    text: `💾 *Respaldo (${motivo}) — COMPANY D.S.M.S*\n📅 ${hoy.fechaTexto} ${hoy.HHMM}`,
  });

  for (const [nombre, ruta] of Object.entries(ARCHIVOS)) {
    if (!fs.existsSync(ruta)) continue;
    try {
      await sock.sendMessage(destino, {
        document: fs.readFileSync(ruta),
        mimetype: 'application/json',
        fileName: `${nombre}-${hoy.fechaISO}.json`,
      });
      await pausa(500);
    } catch (err) {
      console.error(`Error enviando backup ${nombre}:`, err.message);
    }
  }
}

function iniciarPlanificador(sock) {
  if (intervaloPlanificador) clearInterval(intervaloPlanificador);

  // Revisa cada 30 segundos para no saltarse transiciones exactas de minuto
  intervaloPlanificador = setInterval(async () => {
    try {
      const msNow = Date.now();
      const ahora = ahoraLocal(new Date(msNow));
      const hace1Min = ahoraLocal(new Date(msNow - 60 * 1000));
      const marca = `${ahora.fechaISO} ${ahora.HHMM}`;

      // 1) Apertura y cierre automático por día (se pausa durante mantenimiento)
      if (!configDB.mantenimiento.activo && configDB.horario.activo && CONFIG.GROUP_ID) {
        const abiertoAhora = estaAbiertoEnInstante(
          configDB.horario,
          ahora.diaSemana,
          ahora.HHMM
        );
        const abiertoAntes = estaAbiertoEnInstante(
          configDB.horario,
          hace1Min.diaSemana,
          hace1Min.HHMM
        );

        if (abiertoAhora && !abiertoAntes && metaDB.ultimoAvisoHorario.abrir !== marca) {
          metaDB.ultimoAvisoHorario.abrir = marca;
          guardarJSON(ARCHIVOS.meta, metaDB);
          await sock.groupSettingUpdate(CONFIG.GROUP_ID, 'not_announcement');
          await sock.sendMessage(CONFIG.GROUP_ID, { text: configDB.textos.grupoAbierto });
        } else if (!abiertoAhora && abiertoAntes && metaDB.ultimoAvisoHorario.cerrar !== marca) {
          metaDB.ultimoAvisoHorario.cerrar = marca;
          guardarJSON(ARCHIVOS.meta, metaDB);
          await sock.groupSettingUpdate(CONFIG.GROUP_ID, 'announcement');
          await sock.sendMessage(CONFIG.GROUP_ID, { text: configDB.textos.grupoCerrado });
        }
      }

      // 2) Backup semanal automático (domingos desde las 10:00 AM)
      if (
        OWNER_DIGITS.length >= 10 &&
        ahora.diaSemana === 0 &&
        ahora.hora >= 10 &&
        metaDB.ultimoBackup !== ahora.fechaISO
      ) {
        metaDB.ultimoBackup = ahora.fechaISO;
        guardarJSON(ARCHIVOS.meta, metaDB);
        await enviarBackup(sock, OWNER_JID, 'automático semanal');
      }

      // 3) Limpieza ligera de memoria
      for (const [k, t] of cooldownFueraHorario) {
        if (msNow - t > CONFIG.COOLDOWN_FUERA_HORARIO_MIN * 60 * 1000) {
          cooldownFueraHorario.delete(k);
        }
      }
      for (const [k, t] of cooldownSoporte) {
        if (msNow - t > CONFIG.COOLDOWN_SOPORTE_SEG * 1000) {
          cooldownSoporte.delete(k);
        }
      }
      for (const [k, est] of floodTracker) {
        if (est.msgs.length === 0 || msNow - est.msgs[est.msgs.length - 1] > 60000) {
          floodTracker.delete(k);
        }
      }
    } catch (err) {
      console.error('Error en planificador:', err.message);
    }
  }, 30 * 1000);
}

// ===================== INICIO DE CONEXIÓN =====================
async function iniciarBot() {
  try {
    if (typeof crearSocket !== 'function') {
      throw new Error('No se pudo cargar makeWASocket. Reinstala dependencias con: npm install');
    }

    const { state, saveCreds } = await useMultiFileAuthState('./auth_info');

    // Pedir número por consola solo si aún no hay sesión y BOT_NUMBER está vacío
    if (!state.creds.registered && botDigitsCache.length < 10) {
      console.log('');
      const entrada = await preguntar(
        'Ingresa el número de WhatsApp del bot (con código de país, sin + ni espacios, ej. 52181XXXXXXXX o 5281XXXXXXXX): '
      );
      botDigitsCache = entrada.replace(/\D/g, '');
      if (botDigitsCache.length < 10) {
        console.log('⚠️ Número inválido. Vuelve a intentarlo.');
        programarReconexion(1000);
        return;
      }
    }

    console.log('Iniciando bot COMPANY D.S.M.S...');

    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
      console.log('Versión de WhatsApp Web obtenida:', version.join('.'));
    } catch (err) {
      console.log('No se pudo consultar la última versión de WA; usando la integrada:', err.message);
    }

    const sock = crearSocket({
      ...(version ? { version } : {}),
      logger,
      auth: state,
      browser: browserConfig,
    });

    let codigoSolicitado = false;
    let socketCerrado = false;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      // Solicitar código de 8 dígitos cuando la conexión esté lista y no haya sesión registrada
      if (qr && !state.creds.registered && !codigoSolicitado && !socketCerrado) {
        codigoSolicitado = true;
        try {
          await pausa(1000);
          if (socketCerrado) return;
          console.log(`\nSolicitando código de vinculación para +${botDigitsCache}...`);
          const rawCode = await sock.requestPairingCode(botDigitsCache);
          const code = rawCode?.match(/.{1,4}/g)?.join('-') || rawCode;

          console.log('\n========================================');
          console.log(`  CODIGO DE VINCULACION: ${code}`);
          console.log('========================================');
          console.log('En el telefono del bot abre:');
          console.log('WhatsApp > Dispositivos vinculados > Vincular un dispositivo');
          console.log('> Vincular con el numero de telefono');
          console.log('Escribe el codigo de arriba.');
          console.log('(Si no llega la notificacion con 521..., cierra con Ctrl+C y prueba sin el 1: 52...)\n');
        } catch (err) {
          codigoSolicitado = false;
          console.error('❌ Error pidiendo el código de vinculación:', err.message);
        }
      }

      if (connection === 'close') {
        socketCerrado = true;
        limpiarIntervalos();
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const detalle = lastDisconnect?.error?.message || String(lastDisconnect?.error || 'sin detalle');

        if (statusCode === DisconnectReason.restartRequired) {
          console.log('Reinicio requerido por WhatsApp tras vincular. Reconectando en 2 segundos...');
          programarReconexion(2000);
          return;
        }

        console.log(`⚠️ Conexión cerrada (código: ${statusCode ?? 'desconocido'}). Detalle: ${detalle}`);

        if (statusCode === DisconnectReason.loggedOut) {
          console.log('Sesión cerrada desde el teléfono. Borra la carpeta auth_info y vuelve a correr node index.js.');
          return;
        }
        if (statusCode === DisconnectReason.connectionReplaced) {
          console.log('La sesión fue abierta en otro proceso o equipo. Cierra la otra instancia antes de reconectar.');
          return;
        }

        console.log('Reintentando conexión en 3 segundos...');
        programarReconexion(3000);
      } else if (connection === 'open') {
        console.log('✅ Bot de administración COMPANY D.S.M.S conectado.');
        iniciarPlanificador(sock);

        if (CONFIG.REVISAR_SOLICITUDES_CADA_SEG > 0 && CONFIG.GROUP_ID) {
          if (intervaloRevision) clearInterval(intervaloRevision);
          intervaloRevision = setInterval(async () => {
            try {
              const lista = await actualizarPendientes(sock);
              for (const jid of lista) await procesarNuevaSolicitud(sock, jid);
            } catch {}
          }, CONFIG.REVISAR_SOLICITUDES_CADA_SEG * 1000);
        }
      }
    });

    // 1) Bienvenida y limpieza de advertencias
    sock.ev.on('group-participants.update', async ({ id, participants, action }) => {
      try {
        if (!CONFIG.GROUP_ID || id !== CONFIG.GROUP_ID) return;
        for (const p of participants) {
          const jid = typeof p === 'string' ? p : p?.id || p?.jid;
          if (!jid) continue;
          if (action === 'add') {
            solicitudesNotificadas.delete(jid);
            const numero = soloDigitos(jid) || jid.split('@')[0];
            const vetado = buscarEnBlacklist(jid);
            if (vetado) {
              await avisarDueno(sock, {
                text: `⚠️ Alerta: +${numero} está en la *lista negra* (${vetado.motivo}) y entró al grupo.`,
              });
            }
            const textoBienv = configDB.textos.bienvenida.replace(/@usuario/gi, `@${numero}`);
            await sock.sendMessage(id, { text: textoBienv, mentions: [jid] });
          } else if (action === 'remove') {
            const d =
              soloDigitos(typeof p === 'object' && p?.phoneNumber ? p.phoneNumber : jid) ||
              jid;
            delete moderacionDB.advertencias[`link:${id}:${d}`];
            delete moderacionDB.advertencias[`flood:${id}:${d}`];
            guardarJSON(ARCHIVOS.moderacion, moderacionDB);
          }
        }
      } catch (err) {
        console.error('Error en group-participants.update:', err.message);
      }
    });

    // 2) Solicitud de ingreso (con bloqueo de lista negra)
    sock.ev.on('group.join-request', async (event) => {
      try {
        if (!CONFIG.GROUP_ID || event.id !== CONFIG.GROUP_ID || event.action !== 'created') return;
        await procesarNuevaSolicitud(sock, event.participant);
      } catch (err) {
        console.error('Error en group.join-request:', err.message);
      }
    });

    // 3) Mensajes entrantes
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      for (const msg of messages) {
        try {
          if (!msg.message || msg.key.fromMe) continue;

          const from = msg.key.remoteJid;
          if (!from || from === 'status@broadcast') continue;

          const esGrupo = from.endsWith('@g.us');
          const sender = esGrupo ? msg.key.participant || msg.participant : from;
          const texto = extraerTexto(msg);
          const esCmd = texto.startsWith(CONFIG.PREFIJO);
          const { cmd, arg } = esCmd ? parsearComando(texto) : { cmd: '', arg: '' };

          // ============ CHAT PRIVADO ============
          if (!esGrupo) {
            const soyDueno = esDueno(msg, sender, false);

            if (soyDueno && esCmd) {
              switch (cmd) {
                case 'pendientes': await manejarPendientes(sock, from, msg); continue;
                case 'aprobar': await manejarDecisionSolicitud(sock, from, msg, arg, 'approve'); continue;
                case 'rechazar': await manejarDecisionSolicitud(sock, from, msg, arg, 'reject'); continue;
                case 'editar': await manejarEditarTexto(sock, from, msg, arg); continue;
                case 'horario': await manejarHorario(sock, from, msg, arg); continue;
                case 'mantenimiento': await manejarMantenimiento(sock, from, msg, arg); continue;
                case 'ban': await manejarBan(sock, from, msg, arg, false); continue;
                case 'unban': await manejarUnban(sock, from, msg, arg); continue;
                case 'listanegra': await manejarListaNegra(sock, from, msg); continue;
                case 'estado':
                case 'ping': await manejarEstado(sock, from, msg); continue;
                case 'backup': await enviarBackup(sock, from, 'manual'); continue;
                case 'antilink': {
                  const op = arg.toLowerCase();
                  if (op === 'on' || op === 'off') {
                    configDB.antiEnlaces.activo = op === 'on';
                    guardarJSON(ARCHIVOS.config, configDB);
                  }
                  await sock.sendMessage(from, { text: `🛡️ Antienlaces: *${configDB.antiEnlaces.activo ? 'ACTIVADO' : 'DESACTIVADO'}*` }, { quoted: msg });
                  continue;
                }
                case 'antiflood': {
                  const op = arg.toLowerCase();
                  if (op === 'on' || op === 'off') {
                    configDB.antiFlood.activo = op === 'on';
                    guardarJSON(ARCHIVOS.config, configDB);
                  }
                  await sock.sendMessage(from, { text: `🌊 Antiflood: *${configDB.antiFlood.activo ? 'ACTIVADO' : 'DESACTIVADO'}*` }, { quoted: msg });
                  continue;
                }
              }
            }

            if (esCmd) {
              switch (cmd) {
                case 'reglas': await sock.sendMessage(from, { text: configDB.textos.reglas }, { quoted: msg }); continue;
                case 'soporte':
                case 'reportar':
                  await manejarSoporte(sock, from, sender, msg, arg, false, cmd);
                  continue;
                case 'ayuda':
                  await sock.sendMessage(from, { text: construirAyuda(soyDueno, soyDueno) }, { quoted: msg });
                  continue;
              }
            }

            // Aviso automático en privado (mantenimiento tiene prioridad sobre horario)
            if (!soyDueno) {
              if (configDB.mantenimiento.activo) {
                const ult = cooldownFueraHorario.get(from) || 0;
                if (Date.now() - ult > CONFIG.COOLDOWN_FUERA_HORARIO_MIN * 60 * 1000) {
                  cooldownFueraHorario.set(from, Date.now());
                  await sock.sendMessage(from, { text: formatearAvisoMantenimiento() });
                }
              } else if (configDB.horario.activo) {
                const ahora = ahoraLocal();
                if (!estaAbiertoEnInstante(configDB.horario, ahora.diaSemana, ahora.HHMM)) {
                  const ult = cooldownFueraHorario.get(from) || 0;
                  if (Date.now() - ult > CONFIG.COOLDOWN_FUERA_HORARIO_MIN * 60 * 1000) {
                    cooldownFueraHorario.set(from, Date.now());
                    await sock.sendMessage(from, { text: formatearAvisoFueraHorario(ahora) });
                  }
                }
              }
            }
            continue;
          }

          // ============ CHAT DE GRUPO ============
          if (esCmd && cmd === 'idgrupo') {
            if (await verificarEsAdmin(sock, from, sender, msg)) {
              await sock.sendMessage(from, { text: `🆔 ID de este grupo:\n\`${from}\`` }, { quoted: msg });
            }
            continue;
          }

          if (CONFIG.GROUP_ID && from !== CONFIG.GROUP_ID) continue;

          if (CONFIG.GROUP_ID && from === CONFIG.GROUP_ID) {
            if (configDB.antiEnlaces.activo) {
              if (await aplicarFiltroAntiEnlaces(sock, from, msg, sender)) continue;
            }
            if (configDB.antiFlood.activo) {
              if (await aplicarFiltroAntiFlood(sock, from, msg, sender, texto)) continue;
            }
          }

          if (!esCmd) continue;

          switch (cmd) {
            case 'reglas':
              await sock.sendMessage(from, { text: configDB.textos.reglas }, { quoted: msg });
              continue;
            case 'soporte':
            case 'reportar':
              await manejarSoporte(sock, from, sender, msg, arg, true, cmd);
              continue;
            case 'ayuda': {
              const soyDueno = esDueno(msg, sender, true);
              const esAdm = await verificarEsAdmin(sock, from, sender, msg);
              await sock.sendMessage(from, { text: construirAyuda(esAdm, soyDueno) }, { quoted: msg });
              continue;
            }
          }

          // Comandos exclusivos del dueño (también utilizables en el grupo)
          if (cmd === 'mantenimiento') {
            if (!esDueno(msg, sender, true)) continue;
            await manejarMantenimiento(sock, from, msg, arg);
            continue;
          }

          const comandosAdmin = [
            'cerrar',
            'abrir',
            'todos',
            'antilink',
            'antiflood',
            'pendientes',
            'aprobar',
            'rechazar',
            'ban',
            'unban',
            'listanegra',
            'estado',
            'ping',
          ];
          if (!comandosAdmin.includes(cmd)) continue;
          if (!(await verificarEsAdmin(sock, from, sender, msg))) continue;

          try {
            if (cmd === 'cerrar') {
              await sock.groupSettingUpdate(from, 'announcement');
              await sock.sendMessage(from, { text: configDB.textos.grupoCerrado });
            } else if (cmd === 'abrir') {
              await sock.groupSettingUpdate(from, 'not_announcement');
              await sock.sendMessage(from, { text: configDB.textos.grupoAbierto });
            } else if (cmd === 'todos') {
              await enviarAvisoATodos(sock, from, msg, arg);
            } else if (cmd === 'antilink') {
              const op = arg.toLowerCase();
              if (op === 'on' || op === 'off') {
                configDB.antiEnlaces.activo = op === 'on';
                guardarJSON(ARCHIVOS.config, configDB);
              }
              await sock.sendMessage(
                from,
                { text: `🛡️ Antienlaces: *${configDB.antiEnlaces.activo ? 'ACTIVADO' : 'DESACTIVADO'}*\nUsa *.antilink on* o *.antilink off*.` },
                { quoted: msg }
              );
            } else if (cmd === 'antiflood') {
              const op = arg.toLowerCase();
              if (op === 'on' || op === 'off') {
                configDB.antiFlood.activo = op === 'on';
                guardarJSON(ARCHIVOS.config, configDB);
              }
              await sock.sendMessage(
                from,
                { text: `🌊 Antiflood: *${configDB.antiFlood.activo ? 'ACTIVADO' : 'DESACTIVADO'}*\nUsa *.antiflood on* o *.antiflood off*.` },
                { quoted: msg }
              );
            } else if (cmd === 'pendientes') {
              await manejarPendientes(sock, from, msg);
            } else if (cmd === 'aprobar') {
              await manejarDecisionSolicitud(sock, from, msg, arg, 'approve');
            } else if (cmd === 'rechazar') {
              await manejarDecisionSolicitud(sock, from, msg, arg, 'reject');
            } else if (cmd === 'ban') {
              await manejarBan(sock, from, msg, arg, true);
            } else if (cmd === 'unban') {
              await manejarUnban(sock, from, msg, arg);
            } else if (cmd === 'listanegra') {
              await manejarListaNegra(sock, from, msg);
            } else if (cmd === 'estado' || cmd === 'ping') {
              await manejarEstado(sock, from, msg);
            }
          } catch (err) {
            console.error(`Error ejecutando .${cmd}:`, err.message);
            await sock.sendMessage(
              from,
              { text: `⚠️ No pude ejecutar .${cmd}. Revisa que el bot sea administrador.` },
              { quoted: msg }
            );
          }
        } catch (err) {
          console.error('Error procesando mensaje:', err.message);
        }
      }
    });
  } catch (err) {
    console.error('❌ Error al iniciar el bot:', err);
    console.log('Reintentando en 5 segundos...');
    programarReconexion(5000);
  }
}

process.on('SIGINT', () => {
  limpiarIntervalos();
  if (timerReconexion) clearTimeout(timerReconexion);
  console.log('\nBot detenido.');
  process.exit(0);
});

process.on('exit', (code) => {
  console.log('\nProceso de Node terminado con código:', code);
});

iniciarBot();
