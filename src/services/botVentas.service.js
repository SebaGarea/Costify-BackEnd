import { conversacionesService } from "./conversaciones.service.js";
import { responderClientePublico } from "./asistentePublico.service.js";
import { crearHerramientasPublicas } from "./herramientasPublicas.service.js";
import { configuracionService } from "./configuracion.service.js";
import { origenesBotService } from "./origenesBot.service.js";
import { esSoloEmoji } from "../utils/emoji.js";
import logger from "../config/logger.js";

// Decide qué hace el bot con un mensaje del cliente que ya se guardó (conversacionesService.registrarEntrante).
// No habla con Meta: devuelve qué responder y el canal (A6) lo envía y lo registra.
//
// Orden de las reglas (las fijas van antes de la IA y no dependen de ella):
//   1. Bot apagado (general o en el canal)            → nada
//   2. Conversación en manos de una persona           → nada
//   3. Límite de mensajes por hora del cliente        → deriva una vez, después silencio
//   4. Mensaje que no es texto ni imagen (audio, …)   → deriva
//   5. Palabras clave ("humano", "reclamo", …)        → deriva
//   6. IA (asistente público + herramientas)          → responde, o deriva si ella lo decide o si falla

const LIMITE_MENSAJES_HORA_DEFAULT = 30;
const HORA_MS = 60 * 60 * 1000;
const TIPOS_QUE_ENTIENDE = ["texto", "imagen"];

/** Mensajes del cliente por hora antes de cortar. BOT_LIMITE_MENSAJES_HORA, default 30. */
export const limiteMensajesHora = () => {
  const n = Number(process.env.BOT_LIMITE_MENSAJES_HORA);
  return Number.isInteger(n) && n > 0 ? n : LIMITE_MENSAJES_HORA_DEFAULT;
};

// Pedidos explícitos de una persona o de un reclamo. Palabras completas, sin tildes.
const PATRONES_DERIVACION = [
  /\bhumanos?\b/,
  /\bpersonas? (real|de verdad)\b/,
  /\bhablar con (alguien|una persona|el dueno|la duena|el encargado|la encargada|un asesor|una asesora|sebi)\b/,
  /\b(me atiende|atendeme|que me atienda) (alguien|una persona|el dueno|la duena)\b/,
  /\breclamos?\b/,
  /\b(estafa|denuncia|defensa del consumidor)\b/,
];

const normalizar = (texto) =>
  String(texto ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

export const pidePersona = (texto) => {
  const t = normalizar(texto);
  return PATRONES_DERIVACION.some((re) => re.test(t));
};

export const textoDerivacion = (horarioAtencion = "") => {
  const horario = String(horarioAtencion || "").trim();
  return (
    "Te paso con una persona del equipo, que te responde a la brevedad." +
    (horario ? ` Horario de atención: ${horario}` : "")
  );
};

export const TEXTO_REACCION = "❤️";
export const TEXTO_MENCION = "¡Gracias por etiquetarnos! ❤️ Si querés consultar por algún producto, escribinos por acá.";
// Reacciones y menciones: se agradece una sola vez por cliente cada 24 h (en memoria; reiniciar el servidor lo reinicia).
const PAUSA_AGRADECIMIENTO_MS = 24 * HORA_MS;
const MAX_AGRADECIDOS = 1000;

export const TEXTO_LIMITE =
  "Recibimos muchos mensajes seguidos. Le pasamos tu consulta a una persona del equipo, que te responde a la brevedad.";

// Cuánto vale el anuncio o la historia como contexto de la charla.
const VIGENCIA_ORIGEN_MS = 48 * HORA_MS;
const NOMBRE_ORIGEN = { anuncio: "un anuncio nuestro", historia: "una historia nuestra" };

export const crearBotVentas = ({
  conversaciones = conversacionesService,
  responder = responderClientePublico,
  crearHerramientas = crearHerramientasPublicas,
  getInfoPublica = () => configuracionService.getInfoPublica(),
  origenes = origenesBotService,
  ahora = () => new Date(),
} = {}) => {
  /**
   * Datos del anuncio o la historia desde la que escribe, para que la IA conteste directo sobre ese producto.
   * La primera vez además deja cargadas las fotos. Si algo falla, el bot sigue sin contexto.
   * @returns {Promise<{contexto:string, presentar:boolean} | null>}
   */
  const contextoDeOrigen = async (conversacion, herramientas) => {
    const { origenClave, origenEn, origenPresentado } = conversacion;
    if (!origenClave || !origenEn || ahora().getTime() - new Date(origenEn).getTime() > VIGENCIA_ORIGEN_MS) return null;
    try {
      const origen = await origenes.porClave(origenClave);
      if (!origen) return null;
      const productos = [];
      for (const id of (origen.productos ?? []).map(String)) {
        const r = await herramientas.executeTool("verProducto", { id });
        if (r?.encontrado) productos.push(r.producto);
      }
      const desde = `El cliente escribió desde ${NOMBRE_ORIGEN[origen.tipo]}`;
      if (!productos.length) {
        return origen.titulo
          ? { contexto: `${desde} titulado "${origen.titulo}". Buscá ese producto con buscarProductos y contestá sobre él.`, presentar: false }
          : null;
      }
      const presentar = !origenPresentado;
      if (presentar) {
        // Con un solo producto van todas sus fotos (por ejemplo, los otros colores de estructura); con varios, una de cada uno.
        const todas = productos.length === 1 ? { todas: true } : {};
        for (const p of productos) await herramientas.executeTool("enviarFotoProducto", { id: String(p.id), ...todas });
      }
      const contexto =
        `${desde} sobre ${productos.length > 1 ? "estos productos" : "este producto"} (datos actuales del catálogo): ${JSON.stringify(productos)}. ` +
        "Aunque su mensaje sea genérico (\"quiero más información\"), no le preguntes qué producto busca: " +
        (presentar
          ? "respondé directo con su data y su precio (si hay varias variantes, el precio de cada una). Las fotos ya se mandan con tu respuesta: no llames a enviarFotoProducto."
          : "seguí la charla sobre eso, salvo que pregunte por otra cosa.");
      return { contexto, presentar };
    } catch (error) {
      logger.error("Bot de ventas: no se pudo armar el contexto del anuncio o historia", { error: error.message });
      return null;
    }
  };

  const agradecidos = new Map();
  const agradecer = (conversacion, tipo, texto) => {
    const clave = `${conversacion.canal}:${conversacion.clienteId}:${tipo}`;
    const t = ahora().getTime();
    const previo = agradecidos.get(clave);
    if (previo !== undefined && t - previo < PAUSA_AGRADECIMIENTO_MS) return { accion: "nada", razon: "ya_agradecido" };
    agradecidos.set(clave, t);
    if (agradecidos.size > MAX_AGRADECIDOS) agradecidos.delete(agradecidos.keys().next().value);
    return { accion: "responder", texto };
  };

  const derivar = async (conversacion, motivo, resumen, info) => {
    await conversaciones.derivar(conversacion._id, { motivo, resumen });
    return { accion: "derivar", motivo, texto: textoDerivacion(info.infoPublica?.horarioAtencion) };
  };

  return {
    /**
     * @param {object} p
     * @param {object} p.conversacion - la conversación ya actualizada por registrarEntrante
     * @param {object} p.mensaje - el mensaje del cliente recién guardado
     * @returns {Promise<{accion:'nada', razon:string} | {accion:'responder', texto:string, fotos?:string[]} | {accion:'derivar', motivo:string, texto:string}>}
     */
    async procesarMensaje({ conversacion, mensaje }) {
      const info = await getInfoPublica();

      if (!info.botActivo || !info.botActivoPorCanal?.[conversacion.canal]) {
        return { accion: "nada", razon: "bot_apagado" };
      }
      if (conversacion.estado === "humano") {
        return { accion: "nada", razon: "conversacion_en_humano" };
      }

      // Reacciones y menciones: nada que vender ni derivar. Se anotan en la Bandeja y, como mucho, se agradece.
      const tipoMensaje = mensaje.tipo || "texto";
      if (tipoMensaje === "reaccion") return { accion: "nada", razon: "reaccion" };
      if (tipoMensaje === "mencion_historia") return agradecer(conversacion, tipoMensaje, TEXTO_MENCION);
      // El "me gusta" (corazón) y los stickers de Instagram se tratan como un emoji solo.
      if (tipoMensaje === "sticker" || (tipoMensaje === "texto" && esSoloEmoji(mensaje.texto))) return agradecer(conversacion, "emoji", TEXTO_REACCION);

      // Cuenta el mensaje actual. Al pasar el límite se deriva una sola vez: la conversación
      // queda en "humano" y los mensajes siguientes caen en la regla anterior (silencio).
      const limite = limiteMensajesHora();
      const recientes = await conversaciones.contarMensajesCliente(conversacion._id, new Date(ahora().getTime() - HORA_MS));
      if (recientes > limite) {
        logger.warn("Bot de ventas: límite de mensajes por hora superado", {
          conversacionId: String(conversacion._id),
          canal: conversacion.canal,
          mensajes: recientes,
          limite,
        });
        await conversaciones.derivar(conversacion._id, {
          motivo: "limite_mensajes",
          resumen: `El cliente mandó ${recientes} mensajes en la última hora; el bot dejó de responder.`,
        });
        return { accion: "derivar", motivo: "limite_mensajes", texto: TEXTO_LIMITE };
      }

      if (!TIPOS_QUE_ENTIENDE.includes(mensaje.tipo || "texto")) {
        return derivar(conversacion, "mensaje_no_texto", `El cliente mandó un mensaje de tipo ${mensaje.tipo}.`, info);
      }

      if (pidePersona(mensaje.texto)) {
        return derivar(conversacion, "palabra_clave", `El cliente escribió: "${String(mensaje.texto).slice(0, 300)}"`, info);
      }

      const herramientas = crearHerramientas({
        onDerivar: (d) => conversaciones.derivar(conversacion._id, d),
        onAnotarPregunta: (d) => conversaciones.anotarPregunta(conversacion._id, d),
      });
      const historial = await conversaciones.historialParaIA(conversacion._id, { fecha: mensaje.fecha });
      const origen = await contextoDeOrigen(conversacion, herramientas);
      const r = await responder({
        mensajes: historial,
        tools: herramientas.tools,
        executeTool: herramientas.executeTool,
        ...(origen ? { contexto: origen.contexto } : {}),
      });

      const derivacion = herramientas.derivacion();
      if (!r.ok) {
        // Si la IA ya había derivado antes de fallar, no se deriva dos veces.
        if (derivacion) return { accion: "derivar", motivo: derivacion.motivo, texto: textoDerivacion(info.infoPublica?.horarioAtencion) };
        return derivar(conversacion, "error_ia", `El bot no pudo responder (${r.motivo}).`, info);
      }
      if (derivacion) return { accion: "derivar", motivo: derivacion.motivo, texto: r.texto };
      if (origen?.presentar) await conversaciones.marcarOrigenPresentado(conversacion._id);
      const fotos = herramientas.fotos?.() ?? [];
      return fotos.length ? { accion: "responder", texto: r.texto, fotos } : { accion: "responder", texto: r.texto };
    },
  };
};

export const botVentas = crearBotVentas();
