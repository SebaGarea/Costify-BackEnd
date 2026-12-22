import {body, param, validationResult} from 'express-validator';
import logger from '../../config/logger.js';

// El formulario manda planillaCosto: "" cuando no se elige plantilla.
// - Alta: se descarta (producto sin plantilla).
// - Edición: null = desvincular la plantilla (el DAO lo convierte en $unset).
const limpiarPlanillaVacia = (modo) => (req, _res, next) => {
  if (req.body?.planillaCosto === "") {
    if (modo === "update") req.body.planillaCosto = null;
    else delete req.body.planillaCosto;
  }
  next();
};

const validacionPlanilla = () =>
  body("planillaCosto").optional({ values: "null" }).isMongoId().withMessage("La plantilla de costos no es válida");

export const MAX_DIAS_BOT = 365;
export const MAX_DESCRIPCION_BOT = 1000;
export const MAX_VARIANTE = 50;

// El FormData del front manda "" en los campos que quedaron vacíos.
// - Alta: se descartan, así Mongoose aplica los defaults (2 días, visible).
// - Edición: "" en diasFabricacion lo borra (null); en diasEntregaConStock y
//   visibleEnBot se ignora (se mantiene el valor actual). Los textos vacíos se guardan tal cual.
const limpiarVaciosBot = (modo) => (req, _res, next) => {
  const b = req.body;
  if (!b) return next();
  for (const campo of ['diasEntregaConStock', 'diasFabricacion', 'visibleEnBot', 'descripcionBot', 'variante']) {
    if (b[campo] !== '') continue;
    if (modo === 'update' && campo === 'diasFabricacion') b[campo] = null;
    else if (modo === 'update' && (campo === 'descripcionBot' || campo === 'variante')) continue;
    else delete b[campo];
  }
  next();
};

const validacionesBot = () => [
  body('diasEntregaConStock')
    .optional()
    .isInt({ min: 0, max: MAX_DIAS_BOT }).withMessage(`Los días de entrega con stock deben ser un número entero entre 0 y ${MAX_DIAS_BOT}`)
    .toInt(),
  body('diasFabricacion')
    .optional({ values: 'null' })
    .isInt({ min: 0, max: MAX_DIAS_BOT }).withMessage(`Los días de fabricación deben ser un número entero entre 0 y ${MAX_DIAS_BOT}`)
    .toInt(),
  body('visibleEnBot')
    .optional()
    .isBoolean().withMessage('visibleEnBot debe ser true o false')
    .toBoolean(true),
  body('descripcionBot')
    .optional()
    .isString().withMessage('La descripción para el bot debe ser texto')
    .isLength({ max: MAX_DESCRIPCION_BOT }).withMessage(`La descripción para el bot admite hasta ${MAX_DESCRIPCION_BOT} caracteres`),
  body('variante')
    .optional()
    .isString().withMessage('La variante debe ser texto')
    .isLength({ max: MAX_VARIANTE }).withMessage(`La variante admite hasta ${MAX_VARIANTE} caracteres`),
];

export const validacionCreateProducto = [
  limpiarPlanillaVacia("create"),
  limpiarVaciosBot('create'),
  body("nombre").notEmpty().withMessage("El nombre es obligatorio"),
  body("catalogo").notEmpty().withMessage("El catálogo es obligatorio"),
  body("modelo").notEmpty().withMessage("El modelo es obligatorio"),
  body("precio").isFloat({ min: 0 }).withMessage("El precio debe ser un número positivo"),
  validacionPlanilla(),
  ...validacionesBot(),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      logger.warn('Validación de creación de producto fallida', { errores: errors.array() });
      return res.status(400).json({ errores: errors.array() });
    }
    next();
  },
];

export const validacionUpdateProducto = [
  param("id").isMongoId().withMessage("ID inválido"),
  limpiarPlanillaVacia("update"),
  limpiarVaciosBot('update'),
  body("nombre").optional().notEmpty().withMessage("El nombre es obligatorio"),
  body("catalogo").optional().notEmpty().withMessage("El catálogo es obligatorio"),
  body("modelo").optional().notEmpty().withMessage("El modelo es obligatorio"),
  body("precio").optional().isFloat({ min: 0 }).withMessage("El precio debe ser un número positivo"),
  validacionPlanilla(),
  ...validacionesBot(),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      logger.warn('Validación de actualización de producto fallida', { errores: errors.array() });
      return res.status(400).json({ errores: errors.array() });
    }
    next();
  },
];

export const validacionIdProducto = [
  param("id").isMongoId().withMessage("ID inválido"),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      logger.warn('Validación de ID de producto fallida', { errores: errors.array() });
      return res.status(400).json({ errores: errors.array() });
    }
    next();
  },
];

// PATCH /productos/:id/stock — { delta } suma o resta; { valor } fija el número. varianteId si el producto tiene variantes.
export const validacionAjusteStock = [
  param("id").isMongoId().withMessage("ID de producto no válido"),
  body("varianteId").optional({ values: "falsy" }).isMongoId().withMessage("La variante no es válida"),
  body("delta").optional({ values: "null" }).isInt({ min: -100000, max: 100000 }).withMessage("delta debe ser un número entero").toInt(),
  body("valor").optional({ values: "null" }).isInt({ min: 0, max: 100000 }).withMessage("valor debe ser un entero desde 0").toInt(),
  body().custom((b) => {
    const tieneDelta = b?.delta !== undefined && b?.delta !== null;
    const tieneValor = b?.valor !== undefined && b?.valor !== null;
    if (tieneDelta === tieneValor) throw new Error("Mandá delta o valor, uno de los dos");
    return true;
  }),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      logger.warn('Validación de ajuste de stock fallida', { errores: errors.array() });
      return res.status(400).json({ errores: errors.array() });
    }
    next();
  },
];
