import multer from "multer";
import logger from "../config/logger.js";

// Límites para las imágenes de productos (se guardan en memoria y se suben a Cloudinary).
export const MAX_IMAGENES = 10;
export const MAX_MB_IMAGEN = 5;
export const TIPOS_IMAGEN = ["image/jpeg", "image/png", "image/webp"];

const TIPO_NO_PERMITIDO = "TIPO_NO_PERMITIDO";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB_IMAGEN * 1024 * 1024, files: MAX_IMAGENES },
  fileFilter: (_req, file, cb) => {
    if (TIPOS_IMAGEN.includes(file.mimetype)) return cb(null, true);
    const error = new Error(file.originalname);
    error.code = TIPO_NO_PERMITIDO;
    cb(error);
  },
});

const mensajeError = (err) => {
  switch (err.code) {
    case "LIMIT_FILE_SIZE":
      return `Cada imagen puede pesar hasta ${MAX_MB_IMAGEN} MB.`;
    case "LIMIT_FILE_COUNT":
      return `Podés subir hasta ${MAX_IMAGENES} imágenes por producto.`;
    case "LIMIT_UNEXPECTED_FILE":
      return err.field === "imagenes"
        ? `Podés subir hasta ${MAX_IMAGENES} imágenes por producto.`
        : `Campo de archivo no permitido: "${err.field}". Usá "imagenes".`;
    case TIPO_NO_PERMITIDO:
      return `"${err.message}" no es una imagen válida. Formatos permitidos: JPG, PNG o WEBP.`;
    default:
      return null;
  }
};

/**
 * Recibe las imágenes del campo "imagenes" (multipart) y deja los demás campos en req.body.
 * Tiene que ir ANTES de las validaciones: con multipart, req.body se arma acá.
 * Si se exceden los límites responde 400 con un mensaje claro.
 */
export const subirImagenesProducto = (req, res, next) => {
  upload.array("imagenes", MAX_IMAGENES)(req, res, (err) => {
    if (!err) return next();
    const mensaje = err instanceof multer.MulterError || err.code === TIPO_NO_PERMITIDO ? mensajeError(err) : null;
    if (!mensaje) return next(err);
    logger.warn("Imágenes de producto rechazadas", { code: err.code, field: err.field });
    return res.status(400).json({ mensaje });
  });
};
