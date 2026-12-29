import { ConversacionModel, MensajeClienteModel } from "./models/ConversacionSchema.js";

const esDuplicadoMeta = (err) =>
  err?.code === 11000 && "metaMessageId" in (err.keyPattern || err.keyValue || {});

export class ConversacionDAOMongo {
  /**
   * Busca la conversación del cliente en ese canal o la crea (atómico, sin duplicados).
   * Si viene un nombre, lo actualiza (el cliente puede cambiarlo en su red).
   */
  static async obtenerOCrear({ canal, clienteId, nombre }) {
    const update = { $setOnInsert: { canal, clienteId, estado: "bot" } };
    if (nombre) update.$set = { nombre };
    try {
      return await ConversacionModel.findOneAndUpdate({ canal, clienteId }, update, {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }).lean();
    } catch (err) {
      // Dos webhooks del mismo cliente a la vez: el segundo upsert choca con el índice único.
      if (err?.code === 11000) return ConversacionModel.findOne({ canal, clienteId }).lean();
      throw err;
    }
  }

  static async getById(id) {
    return ConversacionModel.findById(id).lean();
  }

  static async actualizar(id, set) {
    return ConversacionModel.findByIdAndUpdate(id, set, { new: true, runValidators: true }).lean();
  }

  /** Bandeja: más recientes primero, filtrable por estado y canal. */
  static async listar({ estado, canal, limite = 50, antesDe } = {}) {
    const filtro = {};
    if (estado) filtro.estado = estado;
    if (canal) filtro.canal = canal;
    if (antesDe) filtro.ultimaActividad = { $lt: antesDe };
    return ConversacionModel.find(filtro).sort({ ultimaActividad: -1 }).limit(limite).lean();
  }

  /**
   * Borra la conversación y todos sus mensajes, solo de la base de Costify (no toca Instagram).
   * Primero la conversación: si algo falla a mitad de camino, quedan mensajes sueltos que nadie ve.
   * @returns {Promise<{conversacion: object, mensajesEliminados: number} | null>} null si no existe.
   */
  static async eliminar(id) {
    const conversacion = await ConversacionModel.findByIdAndDelete(id).lean();
    if (!conversacion) return null;
    const r = await MensajeClienteModel.deleteMany({ conversacionId: conversacion._id });
    return { conversacion, mensajesEliminados: r.deletedCount ?? 0 };
  }

  /** Conversaciones en manos de una persona, las más viejas primero (barrido de vuelta al bot). */
  static async listarHumanas(limite = 500) {
    return ConversacionModel.find({ estado: "humano" }).sort({ derivadaEn: 1 }).limit(limite).lean();
  }

  /** Devuelve varias conversaciones al bot de una vez. Solo toca las que siguen en "humano". */
  static async devolverAlBotVarias(ids) {
    if (!ids?.length) return 0;
    const r = await ConversacionModel.updateMany(
      { _id: { $in: ids }, estado: "humano" },
      { $set: { estado: "bot", motivoDerivacion: null, resumen: "", derivadaEn: null } }
    );
    return r.modifiedCount ?? 0;
  }

  /** Guarda un mensaje. Si el metaMessageId ya existe (webhook repetido), devuelve null. */
  static async guardarMensaje(data) {
    try {
      const doc = await MensajeClienteModel.create(data);
      return doc.toObject();
    } catch (err) {
      if (esDuplicadoMeta(err)) return null;
      throw err;
    }
  }

  static async existeMensajeMeta(metaMessageId) {
    if (!metaMessageId) return false;
    return Boolean(await MensajeClienteModel.exists({ metaMessageId }));
  }

  /** Últimos N mensajes, en orden cronológico. Con `desde`, solo los de esa fecha en adelante. */
  static async ultimosMensajes(conversacionId, limite = 20, desde) {
    const docs = await MensajeClienteModel.find({ conversacionId, ...(desde ? { fecha: { $gte: desde } } : {}) })
      .sort({ fecha: -1, _id: -1 })
      .limit(limite)
      .lean();
    return docs.reverse();
  }

  static async contarMensajesDesde(conversacionId, rol, desde) {
    return MensajeClienteModel.countDocuments({ conversacionId, rol, fecha: { $gte: desde } });
  }
}
