import crypto from "node:crypto";
import logger from "../config/logger.js";

// Canal Instagram del bot de ventas (A6): habla con la API de Instagram (Instagram Login).
// - Verifica la suscripción del webhook (GET con hub.verify_token).
// - Verifica la firma de cada webhook (X-Hub-Signature-256, HMAC-SHA256 con el app secret).
// - Convierte el payload de Meta en eventos simples (mensaje del cliente / eco nuestro).
// - Envía texto, cortado en partes de hasta 1000 bytes (límite de Meta), con reintentos.
// No decide qué responder: eso es botVentas. No guarda nada: eso es conversaciones.
//
// Variables de entorno (nunca en el código):
//   META_APP_SECRET         secreto con el que Meta firma los webhooks
//   META_VERIFY_TOKEN       texto que elegís vos y cargás igual en el panel de Meta
//   INSTAGRAM_ACCESS_TOKEN  token para mandar mensajes (ver los dos modos abajo)
//   INSTAGRAM_ACCOUNT_ID    id de la cuenta profesional de Instagram. Elige el modo:
//     - con INSTAGRAM_ACCOUNT_ID → "Unified login" / Facebook Login (apps nuevas):
//         POST https://graph.facebook.com/<versión>/<INSTAGRAM_ACCOUNT_ID>/messages
//         token de usuario del sistema (SUAT) o de página con instagram_basic + instagram_manage_messages
//     - sin INSTAGRAM_ACCOUNT_ID → Instagram Login (apps viejas):
//         POST https://graph.instagram.com/<versión>/me/messages
//         token de Instagram con instagram_business_basic + instagram_business_manage_messages
//   INSTAGRAM_API_VERSION   default v26.0
//   INSTAGRAM_MODO_PRUEBA   "true" = no manda nada a Meta, solo lo registra en el log

export const LIMITE_BYTES_MENSAJE = 1000;
const API_VERSION_DEFAULT = "v26.0";
const MAX_REINTENTOS = 3;
const TIMEOUT_MS = 10000;
const PERFIL_TIMEOUT_MS = 5000;

const env = (k) => String(process.env[k] ?? "").trim();
export const modoPrueba = () => env("INSTAGRAM_MODO_PRUEBA").toLowerCase() === "true";
export const instagramConfigurado = () => Boolean(env("META_APP_SECRET") && env("INSTAGRAM_ACCESS_TOKEN"));

const igualSeguro = (a, b) => {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};

/** GET de verificación del webhook. Devuelve el challenge si el token coincide, si no null. */
export const verificarSuscripcion = ({ mode, token, challenge } = {}) => {
  const esperado = env("META_VERIFY_TOKEN");
  if (!esperado || mode !== "subscribe" || !token || challenge === undefined) return null;
  return igualSeguro(token, esperado) ? String(challenge) : null;
};

/** Firma X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(cuerpo crudo, META_APP_SECRET). */
export const verificarFirma = (rawBody, header, secret = env("META_APP_SECRET")) => {
  if (!secret || !rawBody || typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const esperado = "sha256=" + crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return igualSeguro(header, esperado);
};

import { esSoloEmoji } from "../utils/emoji.js";

const TIPOS_ADJUNTO = { image: "imagen", audio: "audio", video: "video", ig_reel: "video", reel: "video" };
// Cuando Instagram no dice de qué anuncio es (solo llega la tarjeta vacía), se junta todo en este origen.
export const ANUNCIO_SIN_IDENTIFICAR = "sin-identificar";
// Adjuntos que sí son algo que mandó el cliente aunque no tengan tipo propio.
const ADJUNTOS_DEL_CLIENTE = ["file", "share"];

/**
 * ¿Desde qué anuncio o historia escribe? Los anuncios de Instagram traen "referral" (source ADS) y las
 * respuestas a historias "reply_to.story".
 * @returns {{tipo:'anuncio'|'historia', id:string, titulo:string, imagenUrl:string|null} | null}
 */
export const origenDelMensaje = (ev) => {
  const ref = ev?.message?.referral ?? ev?.referral;
  if (ref?.source === "ADS" && ref.ad_id) {
    const datos = ref.ads_context_data ?? {};
    return {
      tipo: "anuncio",
      id: String(ref.ad_id),
      titulo: String(datos.ad_title ?? "").trim(),
      imagenUrl: datos.photo_url || datos.video_url || null,
    };
  }
  const historia = ev?.message?.reply_to?.story;
  if (historia?.id) return { tipo: "historia", id: String(historia.id), titulo: "", imagenUrl: historia.url || null };
  return null;
};

/**
 * Payload de Meta → eventos. Ignora lo que no es un mensaje (leídos, reacciones, borrados).
 * @returns {Array<{tipo:'entrante'|'eco', clienteId:string, metaMessageId:string, texto:string, tipoMensaje:string, mediaUrl:string|null, fecha:Date}>}
 */
export const parsearWebhook = (body) => {
  if (!body || body.object !== "instagram" || !Array.isArray(body.entry)) return [];
  const eventos = [];
  for (const entry of body.entry) {
    for (const ev of Array.isArray(entry?.messaging) ? entry.messaging : []) {
      // Alguien reaccionó (❤️, 👍...) a un mensaje del chat: se anota, el bot no contesta.
      const reaccion = ev?.reaction;
      if (reaccion && !ev.message) {
        const clienteId = String(ev.sender?.id ?? "");
        if (!clienteId || clienteId === String(entry?.id ?? "") || reaccion.action === "unreact" || !reaccion.mid) continue;
        const emoji = typeof reaccion.emoji === "string" && reaccion.emoji.trim() ? reaccion.emoji.trim() : "❤️";
        eventos.push({
          tipo: "entrante",
          clienteId,
          metaMessageId: `reaccion:${reaccion.mid}:${clienteId}:${ev.timestamp ?? ""}`,
          texto: `[Reaccionó ${emoji} a un mensaje]`,
          tipoMensaje: "reaccion",
          mediaUrl: null,
          fecha: ev.timestamp ? new Date(Number(ev.timestamp)) : new Date(),
        });
        continue;
      }
      const m = ev?.message;
      if (!m || !m.mid || m.is_deleted || m.is_unsupported) continue;
      const eco = Boolean(m.is_echo);
      const clienteId = String((eco ? ev.recipient?.id : ev.sender?.id) ?? "");
      if (!clienteId) continue;

      const adjunto = Array.isArray(m.attachments) ? m.attachments[0] : null;
      let tipoMensaje = "texto";
      if (adjunto) tipoMensaje = TIPOS_ADJUNTO[adjunto.type] || "otro";
      if (m.sticker_id || adjunto?.type === "like_heart") tipoMensaje = "sticker";
      if (adjunto?.type === "story_mention") tipoMensaje = "mencion_historia";
      let texto = typeof m.text === "string" ? m.text : "";
      if (tipoMensaje === "mencion_historia") texto = "[Te mencionó en una historia]";
      // Respuesta a una historia: el texto lleva el contexto para que el bot sepa de qué habla.
      // Un emoji solo (reacción rápida) se deja tal cual: el bot lo reconoce y contesta con un corazón.
      else if (m.reply_to?.story && texto.trim() && !esSoloEmoji(texto)) texto = `[Respondió a una historia nuestra] ${texto.trim()}`;
      if (tipoMensaje === "texto" && !texto.trim()) continue;
      // La tarjeta que acompaña a un anuncio llega como adjunto sin texto ni archivo: se guarda, pero el bot no
      // reacciona (contesta el mensaje que viene atrás). Un archivo o publicación de verdad trae su link.
      const url = adjunto?.payload?.url || null;
      const sinContenido = tipoMensaje === "otro" && !texto.trim() && !(url && ADJUNTOS_DEL_CLIENTE.includes(adjunto?.type));
      let origen = eco ? null : origenDelMensaje(ev);
      if (!eco && !origen && sinContenido && !url) {
        origen = { tipo: "anuncio", id: ANUNCIO_SIN_IDENTIFICAR, titulo: "", imagenUrl: null };
      }

      eventos.push({
        tipo: eco ? "eco" : "entrante",
        clienteId,
        metaMessageId: String(m.mid),
        texto,
        tipoMensaje,
        mediaUrl: adjunto?.payload?.url || null,
        fecha: ev.timestamp ? new Date(Number(ev.timestamp)) : new Date(),
        ...(origen ? { origen } : {}),
        // Solo los nombres de los campos, para saber qué manda Meta sin guardar contenido.
        ...(sinContenido
          ? { sinContenido: true, adjuntoTipo: String(adjunto?.type ?? ""), campos: [...Object.keys(m), ...Object.keys(adjunto?.payload ?? {})] }
          : {}),
      });
    }
  }
  return eventos;
};

const bytes = (s) => Buffer.byteLength(s, "utf8");

/** Corta un texto en partes de hasta maxBytes (UTF-8), sin romper palabras si se puede. */
export const dividirMensaje = (texto, maxBytes = LIMITE_BYTES_MENSAJE) => {
  const limpio = String(texto ?? "").trim();
  if (!limpio) return [];
  const partes = [];
  let resto = limpio;
  while (bytes(resto) > maxBytes) {
    // El prefijo más largo (en caracteres) que entra en maxBytes.
    const chars = Array.from(resto);
    let n = 0;
    let usados = 0;
    while (n < chars.length && usados + bytes(chars[n]) <= maxBytes) usados += bytes(chars[n++]);
    let corte = chars.slice(0, n).join("");
    const ultimoEspacio = Math.max(corte.lastIndexOf("\n"), corte.lastIndexOf(" "));
    if (ultimoEspacio > corte.length / 2) corte = corte.slice(0, ultimoEspacio);
    partes.push(corte.trim());
    resto = resto.slice(corte.length).trim();
  }
  if (resto) partes.push(resto);
  return partes.filter(Boolean);
};

/** URL de envío según el modo (ver arriba). El id se valida para que no se arme otra ruta. */
export const urlEnvio = () => {
  const version = env("INSTAGRAM_API_VERSION") || API_VERSION_DEFAULT;
  const cuenta = env("INSTAGRAM_ACCOUNT_ID");
  if (cuenta) {
    if (!/^\d+$/.test(cuenta)) throw new Error("INSTAGRAM_ACCOUNT_ID tiene que ser solo números");
    return `https://graph.facebook.com/${version}/${cuenta}/messages`;
  }
  return `https://graph.instagram.com/${version}/me/messages`;
};

/**
 * URL del perfil del cliente (nombre y @usuario) según el modo, igual que urlEnvio.
 * El id tiene que ser solo números (IGSID) para que no se arme otra ruta.
 */
export const urlPerfil = (clienteId) => {
  const id = String(clienteId ?? "");
  if (!/^\d+$/.test(id)) throw new Error("El id del cliente tiene que ser solo números");
  const version = env("INSTAGRAM_API_VERSION") || API_VERSION_DEFAULT;
  const host = env("INSTAGRAM_ACCOUNT_ID") ? "graph.facebook.com" : "graph.instagram.com";
  return `https://${host}/${version}/${id}?fields=name,username`;
};

/**
 * Nombre y @usuario de quien le escribe a la cuenta. Un solo intento y nunca lanza: si Meta no lo da
 * (permiso, ventana vencida, error), devuelve null y la conversación sigue sin nombre.
 * En modo prueba no llama a Meta. No se loguea el token.
 * @returns {Promise<{nombre:string, usuario:string}|null>}
 */
export const obtenerPerfil = async ({ clienteId, fetchImpl = globalThis.fetch, forzarPrueba = false } = {}) => {
  const token = env("INSTAGRAM_ACCESS_TOKEN");
  if (!token || forzarPrueba || modoPrueba() || !/^\d+$/.test(String(clienteId ?? ""))) return null;
  try {
    const res = await fetchImpl(urlPerfil(clienteId), {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(PERFIL_TIMEOUT_MS),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      logger.warn("Instagram: no se pudo pedir el perfil del cliente", {
        clienteId: String(clienteId),
        error: data?.error ? `${data.error.code ?? ""} ${data.error.message ?? ""}`.trim() : `HTTP ${res.status}`,
      });
      return null;
    }
    const nombre = String(data?.name ?? "").trim();
    const usuario = String(data?.username ?? "").trim().replace(/^@/, "");
    return nombre || usuario ? { nombre, usuario } : null;
  } catch (err) {
    logger.warn("Instagram: falló el pedido del perfil del cliente", { clienteId: String(clienteId), error: err.message });
    return null;
  }
};

const esTransitorio = (status) => status === 429 || status >= 500;
let dormir = (ms) => new Promise((r) => setTimeout(r, ms));
/** Solo para tests. */
export const __setDormir = (fn) => {
  dormir = fn;
};

/**
 * POST a la API de mensajes con reintentos (red caída, 429 y 5xx). Devuelve el message_id de Meta.
 * No se loguea el token ni el contenido: solo el error de Meta.
 */
const postearMensaje = async ({ clienteId, message, fetchImpl }) => {
  const token = env("INSTAGRAM_ACCESS_TOKEN");
  if (!token) throw new Error("INSTAGRAM_ACCESS_TOKEN no está configurado");
  const url = urlEnvio();

  let intento = 0;
  for (;;) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ recipient: { id: clienteId }, message }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      if (intento < MAX_REINTENTOS) {
        await dormir(500 * 2 ** intento++);
        continue;
      }
      throw new Error(`Instagram: no se pudo conectar (${err.message})`);
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.message_id) return String(data.message_id);
    if (esTransitorio(res.status) && intento < MAX_REINTENTOS) {
      const ra = Number(res.headers?.get?.("retry-after"));
      await dormir(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 10000) : 500 * 2 ** intento);
      intento++;
      continue;
    }
    const detalle = data?.error ? `${data.error.code ?? ""} ${data.error.message ?? ""}`.trim() : `HTTP ${res.status}`;
    throw new Error(`Instagram rechazó el mensaje: ${detalle}`);
  }
};

/**
 * Manda un texto a un cliente. Devuelve los message_id de Meta, uno por parte.
 * En modo prueba no llama a Meta y devuelve ids "prueba-…".
 * Lanza si Meta rechaza o no responde después de los reintentos.
 */
export const enviarTexto = async ({ clienteId, texto, fetchImpl = globalThis.fetch, forzarPrueba = false }) => {
  const partes = dividirMensaje(texto);
  if (!clienteId || !partes.length) return [];

  if (forzarPrueba || modoPrueba()) {
    logger.info("Instagram (modo prueba): no se envía a Meta", { clienteId, partes: partes.length });
    return partes.map(() => `prueba-${crypto.randomUUID()}`);
  }

  const ids = [];
  for (const parte of partes) ids.push(await postearMensaje({ clienteId, message: { text: parte }, fetchImpl }));
  return ids;
};

/**
 * Manda una imagen (por URL pública https) a un cliente como adjunto de imagen. Devuelve el message_id.
 * Las fotos de Cloudinary se piden en JPG de hasta 1080 px de ancho: Meta rechaza formatos raros y archivos grandes.
 * En modo prueba no llama a Meta. Lanza si Meta rechaza o no responde después de los reintentos.
 */
export const urlImagenParaMeta = (url) => {
  const u = String(url ?? "").trim();
  return /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//i.test(u) && !/\/upload\/[^/]*f_jpg/i.test(u)
    ? u.replace("/upload/", "/upload/f_jpg,q_auto,w_1080/")
    : u;
};

export const enviarImagen = async ({ clienteId, url, fetchImpl = globalThis.fetch, forzarPrueba = false }) => {
  const imagen = urlImagenParaMeta(url);
  if (!clienteId || !/^https:\/\/\S+$/i.test(imagen)) throw new Error("Instagram: la imagen tiene que ser una URL https");

  if (forzarPrueba || modoPrueba()) {
    logger.info("Instagram (modo prueba): no se envía la imagen a Meta", { clienteId });
    return `prueba-${crypto.randomUUID()}`;
  }
  return postearMensaje({
    clienteId,
    message: { attachment: { type: "image", payload: { url: imagen } } },
    fetchImpl,
  });
};
