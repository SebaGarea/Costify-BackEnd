import { ProductoDAOMongo } from '../dao/index.js';
import { computePlanillaPricing } from '../utils/pricing.js';
import { leerVariantes, variantesParaCrear, combinarVariantes, guardarVariantes, ajustarStock } from './stock.service.js';

const toPlain = (doc) => {
  if (!doc) return null;
  return typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
};

const sumValues = (entries = {}) =>
  Object.values(entries).reduce((total, value) => total + Number(value || 0), 0);

export const attachPrecioActual = async (producto) => {
  if (!producto) return producto;
  const plainProducto = toPlain(producto);
  const { planillaCosto: originalPlanilla, ...restoProducto } = plainProducto;
  let precioActual = Number(plainProducto.precio ?? 0);

  const planilla = originalPlanilla ? toPlain(originalPlanilla) : null;
  if (planilla && Array.isArray(planilla.items) && planilla.items.length > 0) {
    // SIEMPRE recalcular en vivo con los precios actuales de MP
    // para que el precio del producto refleje cambios en MP sin esperar recalculo background
    const pricing = await computePlanillaPricing(planilla);
    const precioCalculado = Number(pricing.precioFinal ?? pricing.unitPrice ?? 0);
    if (Number.isFinite(precioCalculado) && precioCalculado > 0) {
      precioActual = precioCalculado;
      // Inyectar el precio recalculado en la plantilla devuelta
      planilla.precioFinal = precioCalculado;
      planilla.costoTotal = pricing.costoTotal ?? planilla.costoTotal;
      planilla.ganancia = pricing.ganancia ?? planilla.ganancia;
    }
  }

  const resultado = { ...restoProducto, precioActual };
  if (planilla) {
    resultado.planillaCosto = planilla;
  }
  return resultado;
};

// Una plantilla pertenece a un solo producto (índice único parcial en planillaCosto).
const errorPlantillaOcupada = (nombre) => {
  const error = new Error(
    nombre
      ? `La plantilla ya está asignada al producto "${nombre}". Quitásela a ese producto o elegí otra.`
      : "La plantilla ya está asignada a otro producto. Elegí otra."
  );
  error.status = 409;
  return error;
};
const esPlantillaDuplicada = (err) => err?.code === 11000 && "planillaCosto" in (err.keyPattern || err.keyValue || {});

export class ProductoService {
  constructor(dao) {
    this.dao = dao;
  }

  // Si la plantilla ya es de otro producto, 409 con el nombre de ese producto.
  async asegurarPlantillaLibre(planillaId, productoId = null) {
    if (!planillaId) return;
    const otro = await this.dao.getByPlanilla(planillaId);
    if (otro && String(otro._id) !== String(productoId)) throw errorPlantillaOcupada(otro.nombre);
  }

  // El chequeo previo da el mensaje claro; el índice único cubre la carrera entre dos pedidos.
  async guardarConPlantilla(planillaId, productoId, guardar) {
    await this.asegurarPlantillaLibre(planillaId, productoId);
    try {
      return await guardar();
    } catch (err) {
      if (esPlantillaDuplicada(err)) throw errorPlantillaOcupada();
      throw err;
    }
  }

  async createProducto(data) {
    const datos = { ...data };
    // Con variantes, el stock del producto es la suma de las variantes.
    const variantes = leerVariantes(datos.variantes);
    delete datos.variantes;
    if (variantes?.length) Object.assign(datos, variantesParaCrear(variantes, datos.stock));
    const producto = await this.guardarConPlantilla(datos.planillaCosto, null, () => this.dao.create(datos));
    return attachPrecioActual(producto);
  }

  async getAllProductos() {
    const productos = await this.dao.getAll();
    return Promise.all(productos.map(attachPrecioActual));
  }

  async getProductoById(id) {
    const producto = await this.dao.getById(id);
    return attachPrecioActual(producto);
  }

  async getProductByCatalogo(catalogo){
    const productos = await this.dao.getByCatalogo(catalogo);
    return Promise.all(productos.map(attachPrecioActual));
  }
  async getProductByModelo(modelo){
    const productos = await this.dao.getByModelo(modelo);
    return Promise.all(productos.map(attachPrecioActual));
  }

  // El stock no se cambia acá: se ajusta con ajustarStock (PATCH /productos/:id/stock).
  // Así, guardar el formulario no pisa lo que una venta descontó mientras estaba abierto.
  // Las variantes sí se editan acá (nombres, altas y bajas); las existentes conservan su stock.
  async updateProducto(id, data) {
    const datos = { ...data };
    delete datos.stock;
    const variantes = leerVariantes(datos.variantes);
    delete datos.variantes;
    if (variantes !== undefined) {
      // Validar antes de guardar nada (por ejemplo, quitar una variante que tiene stock).
      const actual = await this.dao.getById(id);
      if (actual) combinarVariantes(actual, variantes);
    }
    let producto = await this.guardarConPlantilla(datos.planillaCosto, id, () => this.dao.update(id, datos));
    if (producto && variantes !== undefined) {
      await guardarVariantes(id, variantes);
      producto = await this.dao.getById(id);
    }
    return attachPrecioActual(producto);
  }

  async ajustarStock(id, cambio) {
    const producto = await ajustarStock(id, cambio);
    return attachPrecioActual(producto);
  }

  async deleteProducto(id) {
    return await this.dao.delete(id);
  }

  async sincronizarPreciosDesdeProductosPlanillas() {
    const productos = await this.dao.getAll();
    let updated = 0;
    for (const producto of productos) {
      const planilla = producto.planillaCosto;
      if (!planilla) continue;
      const precioFinal = Number(planilla.precioFinal ?? 0);
      if (!Number.isFinite(precioFinal) || precioFinal <= 0) continue;
      await this.dao.update(producto._id, { precio: precioFinal });
      updated++;
    }
    return { updated };
  }
}

export const productoService = new ProductoService(ProductoDAOMongo);