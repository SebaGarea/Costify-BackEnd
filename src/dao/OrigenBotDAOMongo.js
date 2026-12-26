import { OrigenBotModel } from "./models/OrigenBotSchema.js";

const PRODUCTO = { path: "productos", select: "nombre variante" };

export class OrigenBotDAOMongo {
  /** Crea el origen si es nuevo y suma una consulta. Devuelve { origen, nuevo }. */
  static async registrar({ clave, tipo, origenId, titulo, imagenUrl }) {
    const r = await OrigenBotModel.findOneAndUpdate(
      { clave },
      {
        $setOnInsert: { clave, tipo, origenId, titulo, imagenUrl },
        $inc: { consultas: 1 },
        $set: { ultimaConsulta: new Date() },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true, includeResultMetadata: true }
    ).lean();
    return { origen: r.value, nuevo: !r.lastErrorObject?.updatedExisting };
  }

  static async porClave(clave) {
    return OrigenBotModel.findOne({ clave }).lean();
  }

  static async listar(limite = 50) {
    return OrigenBotModel.find().sort({ ultimaConsulta: -1 }).limit(limite).populate(PRODUCTO).lean();
  }

  static async actualizar(id, set) {
    return OrigenBotModel.findByIdAndUpdate(id, { $set: set }, { new: true, runValidators: true }).populate(PRODUCTO).lean();
  }

  static async eliminar(id) {
    return OrigenBotModel.findByIdAndDelete(id).lean();
  }
}
