import { ProductoModel } from './models/index.js';

// planillaCosto: null significa "desvincular la plantilla": se borra el campo ($unset).
export const armarUpdate = (data = {}) => {
  if (data.planillaCosto !== null) return data;
  const resto = { ...data };
  delete resto.planillaCosto;
  return { $set: resto, $unset: { planillaCosto: 1 } };
};

export const FILTRO_PUBLICO = { activo: { $ne: false }, visibleEnBot: { $ne: false } };

export class ProductoDAOMongo {
  static async create(data) {
    return await ProductoModel.create(data);
  }

  static async getAll() {
    return await ProductoModel.find()
      .populate('planillaCosto') 
      .lean();
  }

  static async getById(id) {
    return await ProductoModel.findById(id)
      .populate('planillaCosto')
      .lean();
  }

  static async getByCatalogo(catalogo) {
    return await ProductoModel.find({ catalogo: catalogo })
      .populate('planillaCosto') 
      .lean();
  }
  static async getByModelo(modelo) {
    return await ProductoModel.find({ modelo: modelo })
      .populate('planillaCosto') 
      .lean();
  }

  static async update(id, data) {
    return await ProductoModel.findByIdAndUpdate(id, armarUpdate(data), { new: true })
      .populate('planillaCosto')
      .lean();
  }

  // Producto que ya tiene asignada esa plantilla (o null).
  static async getByPlanilla(planillaId) {
    return await ProductoModel.findOne({ planillaCosto: planillaId }).select('nombre').lean();
  }

  // --- Bot de ventas: solo productos activos y visibles en el bot ---
  // (los documentos viejos sin esos campos cuentan como activos y visibles)

  static async buscarPublicos(filtro = {}, limite = 8) {
    return await ProductoModel.find({ ...filtro, ...FILTRO_PUBLICO })
      .populate('planillaCosto')
      .sort({ nombre: 1 })
      .limit(limite)
      .lean();
  }

  // Lista liviana (sin planilla de costos) de todo lo visible en el bot, para la búsqueda tolerante.
  static async listarParaBusqueda(limite = 1000) {
    return await ProductoModel.find(FILTRO_PUBLICO)
      .select('nombre modelo variante catalogo variantes.nombre')
      .limit(limite)
      .lean();
  }

  static async getPublicoById(id) {
    return await ProductoModel.findOne({ _id: id, ...FILTRO_PUBLICO })
      .populate('planillaCosto')
      .lean();
  }

  static async delete(id) {
    return await ProductoModel.findByIdAndDelete(id).lean();
  }
}