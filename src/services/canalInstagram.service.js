import { conversacionesService, dentroDeVentana } from "./conversaciones.service.js";
import { botVentas } from "./botVentas.service.js";
import * as instagram from "./instagram.service.js";
import { avisoDerivacion } from "./avisoDerivacion.service.js";
import { origenesBotService } from "./origenesBot.service.js";
import logger from "../config/logger.js";

// Canal Instagram (A6): une el webhook de Meta con el bot y las conversaciones.
//   mensaje del cliente → se guarda → el bot decide → se envía → se guarda la respuesta
//   eco de Meta (algo que mandó la cuenta) → si no lo mandó el bot, lo escribió una persona
//   desde la app de Instagram → se guarda como "humano" y el bot se pausa en esa conversación.

const CANAL = "instagram";
// Meta puede mandar el eco de una respuesta del bot antes de que terminemos de guardarla.
// Se espera un poco antes de decidir que el eco lo escribió una persona.
const ESPERA_ECO_MS_DEFAULT = 3000;
const MAX_IDS_RECIENTES = 500;
// Con el login unificado de Meta, el id que devuelve la API al enviar NO es el mid del eco (formatos distintos),
// así que el eco del bot se reconoce por cliente + tipo + contenido dentro de esta ventana.
const VENTANA_ECO_MS_DEFAULT = 5 * 60 * 1000;
const MAX_ENVIOS_PENDIENTES = 300;
// Si Meta no da el perfil de un cliente, se vuelve a intentar como mucho una vez por hora.
const REINTENTO_PERFIL_MS = 60 * 60 * 1000;
const MAX_PERFILES_CONSULTADOS = 500;

// Texto comparable: solo letras y números en minúscula (Meta puede cambiar espacios, saltos o comillas).
const claveTexto = (texto) => {
  const limpio = String(texto ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return limpio || String(texto ?? "").trim();
};

export const crearCanalInstagram = ({
  conversaciones = conversacionesService,
  bot = botVentas,
  enviar = instagram.enviarTexto,
  enviarImagen = instagram.enviarImagen,
  obtenerPerfil = instagram.obtenerPerfil,
  aviso = avisoDerivacion,
  origenes = origenesBotService,
  esperaEcoMs = ESPERA_ECO_MS_DEFAULT,
  ventanaEcoMs = VENTANA_ECO_MS_DEFAULT,
  ahora = () => Date.now(),
  dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) => {
  // ids que mandó el bot hace poco (en memoria, para el caso del eco que llega antes de guardar)
  const enviadosRecientes = new Set();
  const recordarEnviado = (id) => {
    enviadosRecientes.add(id);
    if (enviadosRecientes.size > MAX_IDS_RECIENTES) enviadosRecientes.delete(enviadosRecientes.values().next().value);
  };

  // Lo que el bot mandó y todavía no tuvo su eco: { clienteId, tipo: "texto"|"imagen", clave, hasta }.
  // Se anota ANTES de enviar y se saca si el envío falla.
  let enviosPendientes = [];
  const anotarEnvio = (clienteId, tipo, texto) => {
    const t = ahora();
    enviosPendientes = enviosPendientes.filter((e) => e.hasta > t).slice(-(MAX_ENVIOS_PENDIENTES - 1));
    const envio = { clienteId: String(clienteId), tipo, clave: tipo === "texto" ? claveTexto(texto) : null, hasta: t + ventanaEcoMs };
    enviosPendientes.push(envio);
    return envio;
  };
  const olvidarEnvio = (envio) => {
    enviosPendientes = enviosPendientes.filter((e) => e !== envio);
  };
  // ¿Este eco es de algo que mandó el bot? Si sí, lo consume (cada envío reconoce un solo eco).
  const consumirEnvio = (ev) => {
    const t = ahora();
    const tipo = ev.tipoMensaje === "imagen" ? "imagen" : ev.tipoMensaje === "texto" ? "texto" : null;
    if (!tipo) return false;
    const clave = tipo === "texto" ? claveTexto(ev.texto) : null;
    const i = enviosPendientes.findIndex(
      (e) => e.hasta > t && e.clienteId === String(ev.clienteId) && e.tipo === tipo && e.clave === clave
    );
    if (i === -1) return false;
    enviosPendientes.splice(i, 1);
    return true;
  };

  // Una cola por cliente: los mensajes de una misma persona se procesan en orden.
  const colas = new Map();
  const enCola = (clienteId, tarea) => {
    const previa = colas.get(clienteId) || Promise.resolve();
    const actual = previa.catch(() => {}).then(tarea);
    colas.set(clienteId, actual);
    actual.finally(() => {
      if (colas.get(clienteId) === actual) colas.delete(clienteId);
    });
    return actual;
  };

  // Avisa al dueño (WhatsApp o mail, según configuración; apagado por defecto). Nunca frena al bot.
  // Nombre y @usuario del cliente: el webhook de Meta no los trae, se piden a la API (una vez, sin frenar la respuesta).
  // Nunca lanza.
  const consultasPerfil = new Map();
  const completarPerfil = async (conversacion, { forzarPrueba = false } = {}) => {
    try {
      if (forzarPrueba || (conversacion.nombre && conversacion.usuario)) return;
      const t = ahora();
      const clave = String(conversacion.clienteId);
      const previo = consultasPerfil.get(clave);
      if (previo !== undefined && t - previo < REINTENTO_PERFIL_MS) return;
      consultasPerfil.set(clave, t);
      if (consultasPerfil.size > MAX_PERFILES_CONSULTADOS) consultasPerfil.delete(consultasPerfil.keys().next().value);
      const perfil = await obtenerPerfil({ clienteId: conversacion.clienteId });
      if (perfil) await conversaciones.actualizarPerfil(conversacion._id, perfil);
    } catch (err) {
      logger.warn("Instagram: no se pudo guardar el perfil del cliente", { error: err.message });
    }
  };

  const avisar = async (conversacionId, { forzarPrueba = false } = {}) => {
    // En el modo prueba no sale ningún aviso real.
    if (forzarPrueba) return;
    try {
      const conv = await conversaciones.getById(conversacionId);
      if (conv) await aviso.avisar(conv);
    } catch (err) {
      logger.error("Instagram: error al avisar la derivación", { error: err.message });
    }
  };

  const responder = async (conversacion, texto, { forzarPrueba = false } = {}) => {
    if (!dentroDeVentana(conversacion)) {
      logger.warn("Instagram: fuera de la ventana de 24 h, no se responde", { conversacionId: String(conversacion._id) });
      return { enviado: false, motivo: "fuera_de_ventana", ids: [] };
    }
    let ids;
    const anotados = forzarPrueba
      ? []
      : instagram.dividirMensaje(texto).map((parte) => anotarEnvio(conversacion.clienteId, "texto", parte));
    try {
      ids = await enviar({ clienteId: conversacion.clienteId, texto, forzarPrueba });
    } catch (err) {
      anotados.forEach(olvidarEnvio);
      logger.error("Instagram: no se pudo enviar la respuesta del bot", {
        conversacionId: String(conversacion._id),
        error: err.message,
      });
      // Se guarda lo que el bot quiso decir (sin id de Meta) y la conversación pasa a una persona.
      await conversaciones.registrarRespuestaBot(conversacion._id, { texto });
      await conversaciones.derivar(conversacion._id, {
        motivo: "error_envio",
        resumen: `No se pudo enviar la respuesta por Instagram (${err.message}).`,
      });
      await avisar(conversacion._id, { forzarPrueba });
      return { enviado: false, motivo: "error_envio", ids: [] };
    }
    ids.forEach(recordarEnviado);
    // Una fila por parte enviada, cada una con su id de Meta (así su eco se reconoce).
    const partes = instagram.dividirMensaje(texto);
    for (let i = 0; i < partes.length; i++) {
      await conversaciones.registrarRespuestaBot(conversacion._id, { texto: partes[i], metaMessageId: ids[i] });
    }
    return { enviado: true, ids };
  };

  // Fotos de producto después del texto. Si una falla, se avisa en el log y se sigue: el cliente ya tiene la respuesta.
  const enviarFotos = async (conversacion, fotos, { forzarPrueba = false } = {}) => {
    const enviadas = [];
    for (const url of fotos) {
      const anotado = forzarPrueba ? null : anotarEnvio(conversacion.clienteId, "imagen");
      try {
        const id = await enviarImagen({ clienteId: conversacion.clienteId, url, forzarPrueba });
        recordarEnviado(id);
        await conversaciones.registrarRespuestaBot(conversacion._id, {
          texto: "[Se envió la foto del producto]",
          tipo: "imagen",
          mediaUrl: url,
          metaMessageId: id,
        });
        enviadas.push(url);
      } catch (err) {
        if (anotado) olvidarEnvio(anotado);
        logger.warn("Instagram: no se pudo enviar la foto del producto", {
          conversacionId: String(conversacion._id),
          error: err.message,
        });
      }
    }
    return enviadas;
  };

  const procesarEntrante = async (ev, opciones = {}) => {
    if (ev.origen) logger.info("Instagram: mensaje desde un anuncio o historia", { tipo: ev.origen.tipo, id: ev.origen.id });
    const origenClave = ev.origen ? await origenes.registrar(ev.origen) : null;
    const r = await conversaciones.registrarEntrante({
      canal: CANAL,
      clienteId: ev.clienteId,
      nombre: ev.nombre,
      metaMessageId: ev.metaMessageId,
      texto: ev.texto,
      tipo: ev.tipoMensaje,
      mediaUrl: ev.mediaUrl,
      fecha: ev.fecha,
      ...(origenClave ? { origenClave } : {}),
    });
    if (r.duplicado) return { decision: { accion: "nada", razon: "duplicado" } };
    if (ev.sinContenido) {
      logger.info("Instagram: adjunto sin contenido, el bot lo ignora", { adjuntoTipo: ev.adjuntoTipo, campos: ev.campos });
      return { decision: { accion: "nada", razon: "adjunto_sin_contenido" }, conversacionId: r.conversacion._id };
    }

    // El perfil se pide en paralelo al bot; se espera al final para que el aviso ya lo tenga.
    const perfil = completarPerfil(r.conversacion, opciones);
    try {
      const decision = await bot.procesarMensaje({ conversacion: r.conversacion, mensaje: r.mensaje });
      if (decision.accion === "nada" || !decision.texto) return { decision, conversacionId: r.conversacion._id };
      const envio = await responder(r.conversacion, decision.texto, opciones);
      if (envio.enviado && decision.accion === "responder" && decision.fotos?.length) {
        envio.fotos = await enviarFotos(r.conversacion, decision.fotos, opciones);
      }
      await perfil;
      // Si el envío falló, responder ya derivó y avisó.
      if (decision.accion === "derivar" && envio.motivo !== "error_envio") await avisar(r.conversacion._id, opciones);
      return { decision, envio, conversacionId: r.conversacion._id };
    } finally {
      await perfil;
    }
  };

  // Eco reconocido como del bot: se recuerda su mid para que un reintento del webhook también lo reconozca.
  const esEcoDelBot = (ev) => {
    if (enviadosRecientes.has(ev.metaMessageId) || consumirEnvio(ev)) {
      recordarEnviado(ev.metaMessageId);
      return true;
    }
    return false;
  };

  const procesarEco = async (ev) => {
    if (esEcoDelBot(ev)) return { eco: "bot" };
    if (esperaEcoMs > 0) await dormir(esperaEcoMs);
    if (esEcoDelBot(ev)) return { eco: "bot" };
    const r = await conversaciones.registrarRespuestaHumana({
      canal: CANAL,
      clienteId: ev.clienteId,
      metaMessageId: ev.metaMessageId,
      texto: ev.texto,
      tipo: ev.tipoMensaje,
      mediaUrl: ev.mediaUrl,
      fecha: ev.fecha,
    });
    // duplicado = ya estaba guardado (lo mandó el bot y se guardó antes de que llegue el eco)
    return { eco: r.duplicado ? "bot" : "humano" };
  };

  return {
    /** Procesa un evento ya parseado. Nunca lanza: los errores quedan en el log. */
    procesarEvento(ev, opciones = {}) {
      return enCola(ev.clienteId, async () => {
        try {
          return ev.tipo === "eco" ? await procesarEco(ev) : await procesarEntrante(ev, opciones);
        } catch (err) {
          logger.error("Instagram: error procesando el mensaje", { tipo: ev.tipo, error: err.message });
          return { error: err.message };
        }
      });
    },

    /** Webhook ya verificado: procesa todos sus eventos. */
    procesarWebhook(body) {
      return Promise.all(instagram.parsearWebhook(body).map((ev) => this.procesarEvento(ev)));
    },
  };
};

export const canalInstagram = crearCanalInstagram();
