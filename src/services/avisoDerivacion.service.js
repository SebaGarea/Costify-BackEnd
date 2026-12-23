import { emailService } from "./email.service.js";
import logger from "../config/logger.js";

// Aviso al dueño cuando el bot pasa una conversación a una persona (A7).
// La charla con el cliente sigue en su canal (Instagram); esto solo avisa que hay que responder.
// APAGADO por defecto. Se elige con AVISO_DERIVACION_CANAL:
//   (vacío) / off  → no avisa (la conversación igual queda marcada en la bandeja de Costify)
//   whatsapp       → WhatsApp Cloud API. Necesita:
//                      WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID (el número del negocio que envía),
//                      AVISO_WHATSAPP_NUMERO (a quién avisar, con código de país, sin +),
//                      AVISO_WHATSAPP_PLANTILLA (plantilla aprobada por Meta; sin plantilla, Meta solo
//                      entrega el aviso si ese número le escribió al del negocio en las últimas 24 h),
//                      AVISO_WHATSAPP_IDIOMA (default es_AR)
//   email          → mail con el SMTP que ya usa Costify (EMAIL_*). Necesita AVISO_EMAIL_PARA.
// Link a la conversación: FRONTEND_URL + /bot/conversaciones/:id
// Nunca lanza: si el aviso falla, queda en el log y el bot sigue.

const WHATSAPP_API_VERSION_DEFAULT = "v26.0";
const env = (k) => String(process.env[k] ?? "").trim();

const MOTIVOS_TEXTO = {
  pide_humano: "pidió hablar con una persona",
  a_medida: "consulta por un trabajo a medida",
  reclamo: "reclamo",
  compra: "quiere comprar o señar",
  fuera_de_alcance: "consulta que el bot no sabe responder",
  no_resuelto: "el bot no pudo resolverlo",
  palabra_clave: "pidió una persona o un reclamo",
  mensaje_no_texto: "mandó un audio, video o archivo",
  error_ia: "falló la IA",
  error_envio: "no se pudo enviar la respuesta por Instagram",
  limite_mensajes: "mandó demasiados mensajes seguidos",
};

export const canalAviso = () => {
  const c = env("AVISO_DERIVACION_CANAL").toLowerCase();
  return ["whatsapp", "email"].includes(c) ? c : "off";
};

export const linkConversacion = (conversacionId) => {
  const base = env("FRONTEND_URL").replace(/\/+$/, "");
  return base ? `${base}/bot/conversaciones/${conversacionId}` : "";
};

/** Texto del aviso, en una sola línea por parte (WhatsApp no acepta saltos en parámetros de plantilla). */
export const armarAviso = (conversacion) => {
  const usuario = conversacion.usuario ? `@${String(conversacion.usuario).replace(/^@/, "")}` : "";
  const quien = conversacion.nombre && usuario ? `${conversacion.nombre} (${usuario})` : conversacion.nombre || usuario || "Un cliente";
  const canal = conversacion.canal === "instagram" ? "Instagram" : conversacion.canal;
  const motivo = MOTIVOS_TEXTO[conversacion.motivoDerivacion] || "necesita una persona";
  const resumen = String(conversacion.resumen || "").replace(/\s+/g, " ").trim().slice(0, 500);
  const link = linkConversacion(conversacion._id);
  return { quien, canal, motivo, resumen, link };
};

const textoPlano = ({ quien, canal, motivo, resumen, link }) =>
  [`${quien} te espera en ${canal}: ${motivo}.`, resumen && `Resumen: ${resumen}`, link && `Ver en Costify: ${link}`, `Respondele desde la app de ${canal}.`]
    .filter(Boolean)
    .join("\n");

const enviarWhatsApp = async (aviso, fetchImpl) => {
  const token = env("WHATSAPP_ACCESS_TOKEN");
  const phoneId = env("WHATSAPP_PHONE_NUMBER_ID");
  const para = env("AVISO_WHATSAPP_NUMERO").replace(/\D/g, "");
  if (!token || !phoneId || !para) throw new Error("faltan WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID o AVISO_WHATSAPP_NUMERO");

  const plantilla = env("AVISO_WHATSAPP_PLANTILLA");
  const cuerpo = plantilla
    ? {
        messaging_product: "whatsapp",
        to: para,
        type: "template",
        template: {
          name: plantilla,
          language: { code: env("AVISO_WHATSAPP_IDIOMA") || "es_AR" },
          // La plantilla tiene que tener 4 variables en este orden: quién, canal, motivo/resumen, link.
          components: [
            {
              type: "body",
              parameters: [
                aviso.quien,
                aviso.canal,
                [aviso.motivo, aviso.resumen].filter(Boolean).join(". ").slice(0, 900),
                aviso.link || "-",
              ].map((text) => ({ type: "text", text })),
            },
          ],
        },
      }
    : { messaging_product: "whatsapp", to: para, type: "text", text: { body: textoPlano(aviso), preview_url: false } };

  const version = env("WHATSAPP_API_VERSION") || WHATSAPP_API_VERSION_DEFAULT;
  const res = await fetchImpl(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(`WhatsApp rechazó el aviso: ${data?.error?.code ?? res.status} ${data?.error?.message ?? ""}`.trim());
  }
};

const enviarEmail = async (aviso, mailer) => {
  const para = env("AVISO_EMAIL_PARA");
  if (!para) throw new Error("falta AVISO_EMAIL_PARA");
  await mailer.sendMail({
    to: para,
    subject: `Costify: ${aviso.quien} te espera en ${aviso.canal}`,
    text: textoPlano(aviso),
  });
};

export const crearAvisoDerivacion = ({ fetchImpl = globalThis.fetch, mailer = emailService } = {}) => ({
  /** @returns {Promise<{enviado:boolean, canal:string, error?:string}>} */
  async avisar(conversacion) {
    const canal = canalAviso();
    if (canal === "off" || !conversacion) return { enviado: false, canal };
    const aviso = armarAviso(conversacion);
    try {
      if (canal === "whatsapp") await enviarWhatsApp(aviso, fetchImpl);
      else await enviarEmail(aviso, mailer);
      logger.info("Bot de ventas: aviso de derivación enviado", { canal, conversacionId: String(conversacion._id) });
      return { enviado: true, canal };
    } catch (err) {
      logger.error("Bot de ventas: no se pudo enviar el aviso de derivación", { canal, error: err.message });
      return { enviado: false, canal, error: err.message };
    }
  },
});

export const avisoDerivacion = crearAvisoDerivacion();
