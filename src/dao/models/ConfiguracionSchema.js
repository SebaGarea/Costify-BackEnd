import mongoose from "mongoose";
const { Schema } = mongoose;

const PorcentajesPlataformasSchema = new Schema(
  {
    mercadoLibreBase:       { type: Number, default: 14 },
    mercadoLibreInteresBajo:{ type: Number, default: 4 },
    mercadoLibre3Cuotas:    { type: Number, default: 8.2 },
    mercadoLibre6Cuotas:    { type: Number, default: 12.7 },
    mercadoLibre9Cuotas:    { type: Number, default: 17.4 },
    mercadoLibre12Cuotas:   { type: Number, default: 21.8 },
    nubeVentaBase:          { type: Number, default: 10 },
    nubeCuotasExtra:        { type: Number, default: 17 },
  },
  { _id: false }
);

// ---- Bot de ventas: información que ven los CLIENTES (no mezclar con perfilNegocio) ----
export const SECCIONES_INFO_PUBLICA = ["envios", "formasPago", "sena", "retiro", "garantia", "horarioAtencion"];
export const CANALES_BOT = ["instagram", "messenger", "whatsapp"];
export const LIMITES_INFO_PUBLICA = { seccion: 2000, pregunta: 200, respuesta: 1000, faq: 30 };

const FaqSchema = new Schema(
  {
    pregunta: { type: String, required: true, trim: true, maxlength: LIMITES_INFO_PUBLICA.pregunta },
    respuesta: { type: String, required: true, trim: true, maxlength: LIMITES_INFO_PUBLICA.respuesta },
  },
  { _id: false }
);

const InfoPublicaSchema = new Schema(
  {
    ...Object.fromEntries(
      SECCIONES_INFO_PUBLICA.map((s) => [s, { type: String, default: "", trim: true, maxlength: LIMITES_INFO_PUBLICA.seccion }])
    ),
    faq: {
      type: [FaqSchema],
      default: () => [],
      validate: [(v) => v.length <= LIMITES_INFO_PUBLICA.faq, `Hasta ${LIMITES_INFO_PUBLICA.faq} preguntas frecuentes`],
    },
  },
  { _id: false }
);

// El bot responde en un canal solo si están prendidos el interruptor general Y el del canal.
// Todo arranca apagado.
const BotCanalesSchema = new Schema(
  Object.fromEntries(CANALES_BOT.map((c) => [c, { type: Boolean, default: false }])),
  { _id: false }
);

const ConfiguracionSchema = new Schema(
  {
    precioPinturaM2: { type: Number, default: 15000 },
    materiaPrimaPinturaId: { type: Schema.Types.ObjectId, ref: "materias_primas", default: null },
    porcentajesPlataformas: { type: PorcentajesPlataformasSchema, default: () => ({}) },
    perfilNegocio: { type: String, default: "", trim: true, maxlength: 2000 },
    // Cuenta de Caja donde entran por defecto los cobros de ventas.
    cuentaCobroDefault: { type: Schema.Types.ObjectId, ref: "CuentaDinero", default: null },
    // Socios que retiran plata del negocio (Caja → Retiros de socios).
    sociosCaja: { type: [String], default: () => ["Marcos", "Sebi"] },
    // Bot de ventas (solo admin). infoPublica la lee el bot (A4: infoNegocio).
    infoPublica: { type: InfoPublicaSchema, default: () => ({}) },
    botActivo: { type: Boolean, default: false },
    botActivoPorCanal: { type: BotCanalesSchema, default: () => ({}) },
  },
  { timestamps: true }
);

export const ConfiguracionModel = mongoose.model("configuracion", ConfiguracionSchema);
