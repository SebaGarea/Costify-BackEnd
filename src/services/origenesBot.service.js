import { OrigenBotDAOMongo } from "../dao/OrigenBotDAOMongo.js";
import { copiarImagenExterna } from "./cloudinary.service.js";
import logger from "../config/logger.js";

export const MAX_PRODUCTOS_POR_ORIGEN = 4;

export const crearOrigenesBotService = ({ dao = OrigenBotDAOMongo, copiarImagen = copiarImagenExterna } = {}) => ({
  /**
   * Anota que un cliente escribió desde un anuncio o historia. Nunca lanza.
   * Los links de Instagram vencen: la primera vez se guarda una copia de la imagen (sin frenar la respuesta).
   */
  async registrar(origen) {
    try {
      const clave = `${origen.tipo}:${origen.id}`;
      const r = await dao.registrar({
        clave,
        tipo: origen.tipo,
        origenId: origen.id,
        titulo: String(origen.titulo || "").slice(0, 300),
        imagenUrl: origen.imagenUrl || null,
      });
      if (r.nuevo && origen.imagenUrl) {
        Promise.resolve(copiarImagen(origen.imagenUrl))
          .then((url) => url && dao.actualizar(r.origen._id, { imagenUrl: url }))
          .catch((err) => logger.warn("Bot de ventas: no se pudo copiar la imagen del anuncio o historia", { error: err.message }));
      }
      return clave;
    } catch (err) {
      logger.error("Bot de ventas: no se pudo registrar el anuncio o historia", { error: err.message });
      return null;
    }
  },
  porClave: (clave) => dao.porClave(clave),
  listar: () => dao.listar(),
  asignarProductos: (id, productos) => dao.actualizar(id, { productos }),
  eliminar: (id) => dao.eliminar(id),
});

export const origenesBotService = crearOrigenesBotService();
