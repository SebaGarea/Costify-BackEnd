import { ConversacionDAOMongo } from "../dao/ConversacionDAOMongo.js";
import {
  MOTIVOS_DERIVACION,
  LIMITES_CONVERSACION,
  TIPOS_MENSAJE,
} from "../dao/models/ConversacionSchema.js";
import { LIMITES_ASISTENTE_PUBLICO } from "./asistentePublico.service.js";
import logger from "../config/logger.js";

// Conversaciones del bot de ventas: guarda lo que entra y sale, y lleva el estado bot/humano.
// No habla con Meta ni con la IA: eso lo hacen los canales (A6) y el asistente público (A3).

const VENTANA_MS = 24 * 60 * 60 * 1000;
const HORA_MS = 60 * 60 * 1000;
const HORAS_VOLVER_AL_BOT_DEFAULT = 12;

const recortar = (texto, max) => String(texto ?? "").trim().slice(0, max);
const aFecha = (f) => {
  const d = f ? new Date(f) : new Date();
  return Number.isNaN(d.getTime()) ? new Date() : d;
};

/** Horas sin actividad humana para que una conversación derivada vuelva sola al bot. 0 = nunca. */
export const horasVolverAlBot = () => {
  const v = process.env.BOT_HORAS_VOLVER_AL_BOT;
  if (v === undefined || v === "") return HORAS_VOLVER_AL_BOT_DEFAULT;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : HORAS_VOLVER_AL_BOT_DEFAULT;
};

/**
 * ¿La conversación derivada ya puede volver al bot? Cuenta desde lo último que hizo una
 * persona: la derivación o su última respuesta.
 */
export const debeVolverAlBot = (conversacion, ahora = new Date(), horas = horasVolverAlBot()) => {
  if (!conversacion || conversacion.estado !== "humano" || !horas) return false;
  const ultimaHumana = Math.max(
    new Date(conversacion.derivadaEn || 0).getTime(),
    new Date(conversacion.ultimaRespuestaHumana || 0).getTime()
  );
  if (!ultimaHumana) return false;
  return ahora.getTime() - ultimaHumana >= horas * HORA_MS;
};

/** ¿Se le puede responder libremente? (ventana de 24 h de Meta desde el último mensaje del cliente) */
export const dentroDeVentana = (conversacion, ahora = new Date()) =>
  Boolean(conversacion?.ventana24hHasta) && new Date(conversacion.ventana24hHasta).getTime() > ahora.getTime();

const MARCADOR_TIPO = {
  imagen: "[El cliente mandó una imagen]",
  audio: "[El cliente mandó un audio]",
  video: "[El cliente mandó un video]",
  sticker: "[El cliente mandó un sticker]",
  ubicacion: "[El cliente mandó una ubicación]",
  otro: "[El cliente mandó un archivo]",
};

/**
 * Mensajes guardados → historial para la IA. Cliente = user; bot y persona = assistant
 * (así la IA sabe lo que ya se le respondió, aunque lo haya escrito una persona).
 */
export const aHistorialIA = (mensajes = []) =>
  mensajes
    .map((m) => {
      const texto = String(m.texto ?? "").trim();
      if (m.rol === "cliente") {
        const marcador = m.tipo && m.tipo !== "texto" ? MARCADOR_TIPO[m.tipo] || MARCADOR_TIPO.otro : "";
        const content = [marcador, texto].filter(Boolean).join(" ");
        return content ? { role: "user", content } : null;
      }
      return texto ? { role: "assistant", content: texto } : null;
    })
    .filter(Boolean);

export const crearConversacionesService = (dao = ConversacionDAOMongo) => ({
  /**
   * Mensaje que llega del cliente. Idempotente por metaMessageId: si Meta reenvía el
   * webhook, devuelve { duplicado: true } y no guarda nada.
   */
  async registrarEntrante({ canal, clienteId, nombre, metaMessageId, texto, tipo = "texto", mediaUrl, fecha }) {
    if (metaMessageId && (await dao.existeMensajeMeta(metaMessageId))) {
      return { duplicado: true };
    }
    const cuando = aFecha(fecha);
    let conversacion = await dao.obtenerOCrear({ canal, clienteId, nombre: recortar(nombre, LIMITES_CONVERSACION.nombre) });

    const mensaje = await dao.guardarMensaje({
      conversacionId: conversacion._id,
      rol: "cliente",
      tipo: TIPOS_MENSAJE.includes(tipo) ? tipo : "otro",
      texto: recortar(texto, LIMITES_CONVERSACION.texto),
      mediaUrl: mediaUrl || null,
      ...(metaMessageId ? { metaMessageId } : {}),
      fecha: cuando,
    });
    if (!mensaje) return { duplicado: true }; // carrera: otro webhook igual lo guardó recién

    const set = { ultimaActividad: cuando, ventana24hHasta: new Date(cuando.getTime() + VENTANA_MS) };
    // Si estaba derivada y pasó el tiempo sin actividad de una persona, vuelve sola al bot.
    if (debeVolverAlBot(conversacion, cuando)) {
      Object.assign(set, { estado: "bot", motivoDerivacion: null, resumen: "", derivadaEn: null });
      logger.info("Bot de ventas: conversación vuelve sola al bot", { conversacionId: String(conversacion._id) });
    }
    conversacion = await dao.actualizar(conversacion._id, { $set: set });
    return { duplicado: false, conversacion, mensaje };
  },

  /** Respuesta que mandó el bot. */
  async registrarRespuestaBot(conversacionId, { texto, tipo = "texto", mediaUrl, metaMessageId } = {}) {
    const mensaje = await dao.guardarMensaje({
      conversacionId,
      rol: "bot",
      tipo,
      texto: recortar(texto, LIMITES_CONVERSACION.texto),
      mediaUrl: mediaUrl || null,
      ...(metaMessageId ? { metaMessageId } : {}),
      fecha: new Date(),
    });
    await dao.actualizar(conversacionId, { $set: { ultimaActividad: new Date() } });
    return mensaje;
  },

  /**
   * Una persona respondió desde la app de Instagram, Messenger o WhatsApp (eco de Meta).
   * Se guarda como "humano" y pausa el bot en esa conversación, para que nunca hablen a la vez.
   */
  async registrarRespuestaHumana({ canal, clienteId, metaMessageId, texto, tipo = "texto", mediaUrl, fecha }) {
    if (metaMessageId && (await dao.existeMensajeMeta(metaMessageId))) return { duplicado: true };
    const cuando = aFecha(fecha);
    const conversacion = await dao.obtenerOCrear({ canal, clienteId });
    const mensaje = await dao.guardarMensaje({
      conversacionId: conversacion._id,
      rol: "humano",
      tipo: TIPOS_MENSAJE.includes(tipo) ? tipo : "otro",
      texto: recortar(texto, LIMITES_CONVERSACION.texto),
      mediaUrl: mediaUrl || null,
      ...(metaMessageId ? { metaMessageId } : {}),
      fecha: cuando,
    });
    if (!mensaje) return { duplicado: true };

    const set = { ultimaActividad: cuando, ultimaRespuestaHumana: cuando };
    if (conversacion.estado !== "humano") {
      Object.assign(set, { estado: "humano", motivoDerivacion: "respuesta_humana", derivadaEn: cuando });
    }
    return { duplicado: false, conversacion: await dao.actualizar(conversacion._id, { $set: set }), mensaje };
  },

  /** Pasa la conversación a una persona (la IA con derivarAHumano, o una regla fija). */
  async derivar(conversacionId, { motivo, resumen } = {}) {
    const motivoFinal = MOTIVOS_DERIVACION.includes(motivo) ? motivo : "no_resuelto";
    const conversacion = await dao.actualizar(conversacionId, {
      $set: {
        estado: "humano",
        motivoDerivacion: motivoFinal,
        resumen: recortar(resumen, LIMITES_CONVERSACION.resumen),
        derivadaEn: new Date(),
      },
    });
    logger.info("Bot de ventas: conversación derivada a una persona", { conversacionId: String(conversacionId), motivo: motivoFinal });
    return conversacion;
  },

  /** Botón "Devolver al bot" (A8). */
  async devolverAlBot(conversacionId) {
    return dao.actualizar(conversacionId, {
      $set: { estado: "bot", motivoDerivacion: null, resumen: "", derivadaEn: null },
    });
  },

  /** Historial para el asistente público: solo los últimos N mensajes. */
  async historialParaIA(conversacionId, limite = LIMITES_ASISTENTE_PUBLICO.mensajes) {
    return aHistorialIA(await dao.ultimosMensajes(conversacionId, limite));
  },

  /** Mensajes del cliente desde una fecha (límite por cliente, A9). */
  contarMensajesCliente: (conversacionId, desde) => dao.contarMensajesDesde(conversacionId, "cliente", desde),

  getById: (id) => dao.getById(id),
  listar: (filtros) => dao.listar(filtros),
  ultimosMensajes: (id, limite) => dao.ultimosMensajes(id, limite),
});

export const conversacionesService = crearConversacionesService();
