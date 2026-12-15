import path from "node:path";
import multer from "multer";
import logger from "../config/logger.js";

// Límites para el Excel de importación de materias primas (se lee en memoria).
export const MAX_MB_EXCEL = 5;
export const EXTENSIONES_EXCEL = [".xlsx", ".xls"];

const TIPO_NO_PERMITIDO = "TIPO_NO_PERMITIDO";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB_EXCEL * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    // Se filtra por extensión: el mimetype de los .xls varía según navegador y sistema.
    const extension = path.extname(file.originalname || "").toLowerCase();
    if (EXTENSIONES_EXCEL.includes(extension)) return cb(null, true);
    const error = new Error(file.originalname);
    error.code = TIPO_NO_PERMITIDO;
    cb(error);
  },
});

const mensajeError = (err) => {
  switch (err.code) {
    case "LIMIT_FILE_SIZE":
      return `El Excel puede pesar hasta ${MAX_MB_EXCEL} MB.`;
    case "LIMIT_FILE_COUNT":
      return "Subí un solo archivo por vez.";
    case "LIMIT_UNEXPECTED_FILE":
      return err.field === "file"
        ? "Subí un solo archivo por vez."
        : `Campo de archivo no permitido: "${err.field}". Usá "file".`;
    case TIPO_NO_PERMITIDO:
      return `"${err.message}" no es un Excel válido. Formatos permitidos: .xlsx o .xls.`;
    default:
      return null;
  }
};

/**
 * Recibe el Excel del campo "file" (multipart).
 * Si se exceden los límites o no es un Excel responde 400 con un mensaje claro.
 */
export const subirExcel = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (!err) return next();
    const mensaje = err instanceof multer.MulterError || err.code === TIPO_NO_PERMITIDO ? mensajeError(err) : null;
    if (!mensaje) return next(err);
    logger.warn("Excel de importación rechazado", { code: err.code, field: err.field });
    return res.status(400).json({ mensaje });
  });
};
