import mongoose from "mongoose";
import { canalInstagram } from "../services/canalInstagram.service.js";
import { verificarSuscripcion, verificarFirma } from "../services/instagram.service.js";
import { conversacionesService } from "../services/conversaciones.service.js";
import { origenesBotService, MAX_PRODUCTOS_POR_ORIGEN } from "../services/origenesBot.service.js";
import { ESTADOS_CONVERSACION } from "../dao/models/ConversacionSchema.js";
import { CANALES_BOT } from "../dao/models/ConfiguracionSchema.js";
import logger from "../config/logger.js";

const LIMITE_TEXTO_PRUEBA = 1000;

const accion = (nombre, fn) => async (req, res, next) => {
  try {
    res.json(await fn(req, res));
  } catch (error) {
    if (!error.status || error.status >= 500) logger.error(`Error en bot: ${nombre}`, { error: error.message });
    next(error);
  }
};

const errorHttp = (status, mensaje) => Object.assign(new Error(mensaje), { status });
const idValido = (id) => {
  if (!mongoose.isValidObjectId(id)) throw errorHttp(400, "Id de conversación inválido");
  return id;
};

const idOrigen = (id) => {
  if (!mongoose.isValidObjectId(id)) throw errorHttp(400, "Id inválido");
  return id;
};

export const botController = {
  // GET del webhook: Meta lo llama una vez al configurar la URL.
  verificarWebhookInstagram(req, res) {
    const challenge = verificarSuscripcion({
      mode: req.query["hub.mode"],
      token: req.query["hub.verify_token"],
      challenge: req.query["hub.challenge"],
    });
    if (challenge === null) {
      logger.warn("Instagram: verificación de webhook rechazada", { ip: req.ip });
      return res.sendStatus(403);
    }
    res.type("text/plain").send(challenge);
  },

  // POST del webhook: se verifica la firma, se responde 200 enseguida y se procesa después
  // (Meta reintenta si tardamos; los reintentos no duplican nada por el metaMessageId).
  recibirWebhookInstagram(req, res) {
    if (!verificarFirma(req.rawBody, req.get("x-hub-signature-256"))) {
      logger.warn("Instagram: webhook con firma inválida o sin META_APP_SECRET", { ip: req.ip });
      return res.sendStatus(403);
    }
    res.sendStatus(200);
    canalInstagram.procesarWebhook(req.body).catch((err) =>
      logger.error("Instagram: error procesando el webhook", { error: err.message })
    );
  },

  // Modo prueba (solo admin): simula un mensaje de Instagram y devuelve qué haría el bot.
  // Nunca envía nada a Meta ni manda avisos. Respeta los interruptores del bot.
  probarInstagram: accion("probarInstagram", async (req) => {
    const texto = String(req.body?.texto ?? "").trim().slice(0, LIMITE_TEXTO_PRUEBA);
    if (!texto) throw errorHttp(400, "Falta el texto del mensaje");
    const clienteId = `prueba-${String(req.body?.clienteId || "local").replace(/[^\w-]/g, "").slice(0, 40) || "local"}`;
    const r = await canalInstagram.procesarEvento(
      {
        tipo: "entrante",
        clienteId,
        nombre: String(req.body?.nombre || "Cliente de prueba").slice(0, 100),
        metaMessageId: `prueba-in-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        texto,
        tipoMensaje: "texto",
        fecha: new Date(),
      },
      { forzarPrueba: true }
    );
    if (r?.error) throw errorHttp(500, "El bot falló procesando el mensaje de prueba");
    const historial = r.conversacionId ? await conversacionesService.ultimosMensajes(r.conversacionId, 10) : [];
    return {
      modoPrueba: true,
      clienteId,
      decision: r.decision,
      conversacionId: r.conversacionId ?? null,
      historial: historial.map(({ rol, texto: t, fecha }) => ({ rol, texto: t, fecha })),
    };
  }),

  // ---- Anuncios e historias (solo admin) ----
  listarOrigenes: accion("listarOrigenes", async () => origenesBotService.listar()),

  asignarProductosOrigen: accion("asignarProductosOrigen", async (req) => {
    const id = idOrigen(req.params.id);
    const productos = req.body?.productos;
    if (!Array.isArray(productos) || productos.length > MAX_PRODUCTOS_POR_ORIGEN || !productos.every((p) => mongoose.isValidObjectId(p))) {
      throw errorHttp(400, `Mandá hasta ${MAX_PRODUCTOS_POR_ORIGEN} productos válidos`);
    }
    const o = await origenesBotService.asignarProductos(id, productos);
    if (!o) throw errorHttp(404, "Anuncio o historia no encontrado");
    return o;
  }),

  eliminarOrigen: accion("eliminarOrigen", async (req) => {
    const o = await origenesBotService.eliminar(idOrigen(req.params.id));
    if (!o) throw errorHttp(404, "Anuncio o historia no encontrado");
    return { eliminado: true };
  }),

  // ---- Bandeja (solo admin) ----
  listarConversaciones: accion("listarConversaciones", async (req) => {
    const { estado, canal } = req.query;
    const limite = Math.min(Math.max(Number(req.query.limite) || 50, 1), 100);
    return conversacionesService.listar({
      estado: ESTADOS_CONVERSACION.includes(estado) ? estado : undefined,
      canal: CANALES_BOT.includes(canal) ? canal : undefined,
      limite,
    });
  }),

  verConversacion: accion("verConversacion", async (req) => {
    const id = idValido(req.params.id);
    const conversacion = await conversacionesService.getById(id);
    if (!conversacion) throw errorHttp(404, "Conversación no encontrada");
    const mensajes = await conversacionesService.ultimosMensajes(id, 100);
    return { conversacion, mensajes };
  }),

  devolverAlBot: accion("devolverAlBot", async (req) => {
    const c = await conversacionesService.devolverAlBot(idValido(req.params.id));
    if (!c) throw errorHttp(404, "Conversación no encontrada");
    return c;
  }),

  eliminarConversacion: accion("eliminarConversacion", async (req) => {
    const r = await conversacionesService.eliminar(idValido(req.params.id));
    if (!r) throw errorHttp(404, "Conversación no encontrada");
    return { eliminada: true, mensajesEliminados: r.mensajesEliminados };
  }),

  pasarAHumano: accion("pasarAHumano", async (req) => {
    const c = await conversacionesService.derivar(idValido(req.params.id), {
      motivo: "manual",
      resumen: "Pasada a una persona desde Costify.",
    });
    if (!c) throw errorHttp(404, "Conversación no encontrada");
    return c;
  }),
};
