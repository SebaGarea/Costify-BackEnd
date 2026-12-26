import mongoose, { Schema } from "mongoose";
import { CANALES_BOT } from "./ConfiguracionSchema.js";

// Conversaciones del bot de ventas con clientes (Instagram, Messenger, WhatsApp).
// Separadas del chat del asistente interno (ChatMessage).

export const ESTADOS_CONVERSACION = ["bot", "humano"];

// Motivos que elige la IA con la herramienta derivarAHumano.
export const MOTIVOS_DERIVACION_IA = ["pide_humano", "a_medida", "reclamo", "compra", "fuera_de_alcance", "no_resuelto"];
// Motivos que aplica el código, sin depender de la IA.
export const MOTIVOS_DERIVACION_FIJOS = [
  "palabra_clave", // el cliente escribió "humano", "persona", "reclamo"…
  "mensaje_no_texto", // audio, sticker, ubicación…
  "error_ia", // la IA falló o no respondió
  "error_envio", // no se pudo enviar la respuesta por el canal (Meta rechazó o no respondió)
  "respuesta_humana", // alguien respondió desde la app (eco de Meta)
  "manual", // se pasó a humano desde Costify
  "limite_mensajes", // el cliente superó el límite de mensajes por hora
];
export const MOTIVOS_DERIVACION = [...MOTIVOS_DERIVACION_IA, ...MOTIVOS_DERIVACION_FIJOS];

export const ROLES_MENSAJE = ["cliente", "bot", "humano"];
export const TIPOS_MENSAJE = ["texto", "imagen", "audio", "video", "sticker", "ubicacion", "reaccion", "mencion_historia", "otro"];

export const LIMITES_CONVERSACION = { texto: 4000, resumen: 1000, nombre: 200, usuario: 100 };

const ConversacionSchema = new Schema(
  {
    canal: { type: String, enum: CANALES_BOT, required: true },
    clienteId: { type: String, required: true, trim: true }, // número de WhatsApp o ID de Meta (IGSID / PSID)
    nombre: { type: String, trim: true, default: "", maxlength: LIMITES_CONVERSACION.nombre },
    usuario: { type: String, trim: true, default: "", maxlength: LIMITES_CONVERSACION.usuario }, // @usuario de Instagram, sin la arroba
    estado: { type: String, enum: ESTADOS_CONVERSACION, default: "bot" },
    motivoDerivacion: { type: String, enum: [...MOTIVOS_DERIVACION, null], default: null },
    resumen: { type: String, default: "", maxlength: LIMITES_CONVERSACION.resumen },
    derivadaEn: { type: Date, default: null },
    // Dudas del cliente que el bot no pudo contestar con los datos cargados (el bot sigue atendiendo; no se deriva).
    preguntasPendientes: { type: [String], default: [] },
    // Último anuncio o historia desde el que escribió ("historia:<id>" | "anuncio:<id>") y si ya se le presentó el producto.
    origenClave: { type: String, default: null },
    origenEn: { type: Date, default: null },
    origenPresentado: { type: Boolean, default: false },
    ultimaActividad: { type: Date, default: Date.now },
    ultimaRespuestaHumana: { type: Date, default: null },
    // Meta permite responder libremente hasta 24 h después del último mensaje del cliente.
    ventana24hHasta: { type: Date, default: null },
  },
  { timestamps: true }
);

// Una conversación por cliente y canal.
ConversacionSchema.index({ canal: 1, clienteId: 1 }, { unique: true });
// Bandeja: por estado y más recientes primero.
ConversacionSchema.index({ estado: 1, ultimaActividad: -1 });

const MensajeClienteSchema = new Schema(
  {
    conversacionId: { type: Schema.Types.ObjectId, ref: "Conversacion", required: true },
    rol: { type: String, enum: ROLES_MENSAJE, required: true },
    tipo: { type: String, enum: TIPOS_MENSAJE, default: "texto" },
    texto: { type: String, default: "", maxlength: LIMITES_CONVERSACION.texto },
    mediaUrl: { type: String, default: null },
    metaMessageId: { type: String, trim: true }, // id del mensaje en Meta (idempotencia)
    fecha: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

MensajeClienteSchema.index({ conversacionId: 1, fecha: -1 });
// Meta puede reenviar el mismo webhook: el mismo metaMessageId no se guarda dos veces.
// Parcial: los mensajes sin id de Meta (por ejemplo, respuestas que fallaron al enviarse) no chocan.
MensajeClienteSchema.index(
  { metaMessageId: 1 },
  { name: "metaMessageId_1", unique: true, partialFilterExpression: { metaMessageId: { $type: "string" } } }
);

export const ConversacionModel = mongoose.model("Conversacion", ConversacionSchema, "conversaciones");
export const MensajeClienteModel = mongoose.model("MensajeCliente", MensajeClienteSchema, "mensajesclientes");
