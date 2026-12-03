import { body, validationResult } from "express-validator";
import logger from "../../config/logger.js";
import { SECCIONES_INFO_PUBLICA, CANALES_BOT, LIMITES_INFO_PUBLICA as L } from "../../dao/models/ConfiguracionSchema.js";
import { CAMPOS_BOT } from "../../services/configuracion.service.js";

const esObjeto = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const soloClaves = (permitidas, que) => (v) => {
  if (!esObjeto(v)) throw new Error(`${que} debe ser un objeto`);
  const extra = Object.keys(v).filter((k) => !permitidas.includes(k));
  if (extra.length) throw new Error(`${que}: campo no permitido (${extra.join(", ")})`);
  return true;
};
const booleano = (que) => (v) => {
  if (typeof v !== "boolean") throw new Error(`${que} debe ser true o false`);
  return true;
};

const nombreCanal = { instagram: "Instagram", messenger: "Messenger", whatsapp: "WhatsApp" };

/** La sección "Bot de ventas" de Configuración es solo para admin. */
export const soloAdminParaBot = (req, res, next) => {
  const tocaBot = CAMPOS_BOT.some((c) => req.body?.[c] !== undefined);
  if (tocaBot && req.user?.role !== "admin") {
    logger.warn("Intento de modificar el bot de ventas sin ser admin", { userId: req.user?._id });
    return res.status(403).json({ mensaje: "Solo un administrador puede modificar el bot de ventas" });
  }
  next();
};

export const validacionBotVentas = [
  body("infoPublica").optional().custom(soloClaves([...SECCIONES_INFO_PUBLICA, "faq"], "infoPublica")),
  ...SECCIONES_INFO_PUBLICA.map((s) =>
    body(`infoPublica.${s}`)
      .optional()
      .isString().withMessage(`infoPublica.${s} debe ser texto`)
      .isLength({ max: L.seccion }).withMessage(`Cada sección admite hasta ${L.seccion} caracteres`)
  ),
  body("infoPublica.faq")
    .optional()
    .isArray({ max: L.faq }).withMessage(`Las preguntas frecuentes deben ser una lista de hasta ${L.faq}`),
  body("infoPublica.faq.*").custom(soloClaves(["pregunta", "respuesta"], "Cada pregunta frecuente")),
  body("infoPublica.faq.*.pregunta")
    .optional()
    .isString().withMessage("La pregunta debe ser texto")
    .isLength({ max: L.pregunta }).withMessage(`Cada pregunta admite hasta ${L.pregunta} caracteres`),
  body("infoPublica.faq.*.respuesta")
    .optional()
    .isString().withMessage("La respuesta debe ser texto")
    .isLength({ max: L.respuesta }).withMessage(`Cada respuesta admite hasta ${L.respuesta} caracteres`),
  body("botActivo").optional().custom(booleano("botActivo")),
  body("botActivoPorCanal").optional().custom(soloClaves(CANALES_BOT, "botActivoPorCanal")),
  ...CANALES_BOT.map((c) => body(`botActivoPorCanal.${c}`).optional().custom(booleano(`El interruptor de ${nombreCanal[c]}`))),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      logger.warn("Validación del bot de ventas fallida", { errores: errors.array() });
      return res.status(400).json({ mensaje: errors.array()[0].msg, errores: errors.array() });
    }
    next();
  },
];
