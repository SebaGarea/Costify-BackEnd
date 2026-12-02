import { ProductoModel } from "../dao/models/ProductoSchema.js";
import { PlantillaCostoModel } from "../dao/models/PlantillaCostoSchema.js";
import { VentasDAOMongo } from "../dao/index.js";
import { computePlanillaPricing } from "../utils/pricing.js";

const buildVentaSnapshotPayload = async ({ productoDoc, precioManual }) => {
  const snapshot = {
    precioUnitarioSnapshot: 0,
    snapshotOrigenPrecio: "manual",
    snapshotRegistradoEn: new Date(),
    materiasPrimasSnapshot: [],
  };

  if (productoDoc) {
    snapshot.snapshotOrigenPrecio = "catalogo";
    // Siempre buscar la plantilla actualizada por su ID
    let planillaId = null;
    if (productoDoc.planillaCosto) {
      planillaId = typeof productoDoc.planillaCosto === "object" && productoDoc.planillaCosto?._id
        ? productoDoc.planillaCosto._id
        : productoDoc.planillaCosto;
    }
    let planillaObjetivo = null;
    if (planillaId) {
      planillaObjetivo = await PlantillaCostoModel.findById(planillaId).lean();
    }
    if (planillaObjetivo) {
      const planillaData = typeof planillaObjetivo.toObject === "function"
        ? planillaObjetivo.toObject()
        : planillaObjetivo;
      const pricing = await computePlanillaPricing(planillaData);
      const precioPersistido = Number(planillaData.precioFinal ?? 0);
      const precioCalculado =
        precioPersistido > 0
          ? precioPersistido
          : (pricing.precioFinal ?? pricing.unitPrice);

      if (Number.isFinite(precioCalculado) && precioCalculado > 0) {
        snapshot.precioUnitarioSnapshot = precioCalculado;
      } else {
        snapshot.precioUnitarioSnapshot = Number(productoDoc.precio ?? 0);
      }
      snapshot.materiasPrimasSnapshot = pricing.snapshots;
    } else {
      // Si no hay plantilla, usar el precio del producto
      snapshot.precioUnitarioSnapshot = Number(productoDoc.precio ?? 0);
    }
    return snapshot;
  }

  snapshot.precioUnitarioSnapshot = Number(precioManual ?? 0);
  return snapshot;
};

// ---------- Stock de productos ----------
const idDe = (ref) => (ref && typeof ref === "object" && ref._id ? ref._id : ref) || null;

// Descuenta hasta `maximo` unidades con lo que haya en stock (nunca queda
// negativo). Lo que falta se fabrica. Devuelve cuántas se descontaron.
// Es atómico: si otra venta cambió el stock en el medio, reintenta.
const descontarHasta = async (productoId, maximo) => {
  if (!productoId || !(maximo > 0)) return 0;
  for (let intento = 0; intento < 20; intento += 1) {
    const prod = await ProductoModel.findById(productoId).select("stock").lean();
    if (!prod) return 0;
    const actual = Math.max(0, Number(prod.stock || 0));
    const tomar = Math.min(actual, maximo);
    if (tomar <= 0) return 0;
    const ok = await ProductoModel.updateOne(
      { _id: productoId, stock: prod.stock },
      { $inc: { stock: -tomar } }
    );
    if (ok.modifiedCount === 1) return tomar;
  }
  return 0;
};

const devolverStock = async (productoId, unidades) => {
  if (!productoId || !(unidades > 0)) return;
  await ProductoModel.updateOne({ _id: productoId }, { $inc: { stock: unidades } });
};

// Lleva el stock del estado anterior de la venta al nuevo. Devuelve cuántas
// unidades quedan descontadas y una función para deshacerlo si después falla
// el guardado de la venta.
const moverStock = async ({ antesProducto, antesUnidades, despuesProducto, despuesUnidades }) => {
  const mismo = antesProducto && despuesProducto && String(antesProducto) === String(despuesProducto);
  if (mismo) {
    if (despuesUnidades <= antesUnidades) {
      const devuelto = antesUnidades - despuesUnidades;
      await devolverStock(despuesProducto, devuelto);
      return {
        descontado: despuesUnidades,
        deshacer: () => descontarHasta(despuesProducto, devuelto),
      };
    }
    const tomado = await descontarHasta(despuesProducto, despuesUnidades - antesUnidades);
    return { descontado: antesUnidades + tomado, deshacer: () => devolverStock(despuesProducto, tomado) };
  }
  await devolverStock(antesProducto, antesUnidades);
  const tomado = await descontarHasta(despuesProducto, despuesUnidades);
  return {
    descontado: tomado,
    deshacer: async () => {
      await devolverStock(despuesProducto, tomado);
      await descontarHasta(antesProducto, antesUnidades);
    },
  };
};

const aBooleano = (v) => v === true || v === "true";

class VentasService {
  constructor(dao) {
    this.dao = dao;
  }

  async createVenta(data, userId = null) {
    try {
      const hasProducto = Boolean(data.productoId);
      let producto = null;
      if (hasProducto) {
        producto = await ProductoModel.findById(data.productoId).populate("planillaCosto");
        if (!producto) throw new Error("Producto no encontrado");
      }

      const valorEnvio = Number(data.valorEnvio || 0);
      const cantidad = Number(data.cantidad || 0);
      if (cantidad <= 0) throw new Error("La cantidad debe ser mayor a cero");

      const precioManual = Number(data.precioManual || 0);

      if (!hasProducto && precioManual <= 0) {
        throw new Error("El precio manual debe ser mayor a cero");
      }

      const snapshotPayload = await buildVentaSnapshotPayload({
        productoDoc: hasProducto ? producto : null,
        precioManual: hasProducto ? null : precioManual,
      });

      const precioUnitarioCalculado = snapshotPayload.precioUnitarioSnapshot;
      if (!Number.isFinite(precioUnitarioCalculado) || precioUnitarioCalculado <= 0) {
        throw new Error("No se pudo determinar el precio unitario actual del producto");
      }

      const valorTotalCalculado = precioUnitarioCalculado * cantidad + valorEnvio;

      const seña = Number(data.seña || 0);
      if (seña > valorTotalCalculado)
        throw new Error("La seña no puede ser mayor al total");
      const estadoInicial = data.estado || "pendiente";
      const restan = estadoInicial === "despachada" ? 0 : valorTotalCalculado - seña;

      const ventaLimpia = {
        fecha: data.fecha || new Date(),
        cliente: data.cliente,
        medio: data.medio,
        producto: hasProducto ? data.productoId : null,
        productoNombre: data.productoNombre || "",
        plantilla: data.plantillaId || null,
        cantidad,
        descripcion: (data.descripcion ?? data.descripcionVenta) || "",
        valorEnvio,
        seña,
        valorTotal: valorTotalCalculado,
        restan,
        precioManual: hasProducto ? null : precioManual,
        fechaLimite: data.fechaLimite || null,
        // estado por defecto si no se provee
        estado: estadoInicial,
        precioUnitarioSnapshot: snapshotPayload.precioUnitarioSnapshot,
        snapshotOrigenPrecio: snapshotPayload.snapshotOrigenPrecio,
        snapshotRegistradoEn: snapshotPayload.snapshotRegistradoEn,
        materiasPrimasSnapshot: snapshotPayload.materiasPrimasSnapshot,
        createdBy: userId || null,
        updatedBy: userId || null,
      };

      // Stock: por defecto se descuenta lo que haya (lo que falta se fabrica).
      // Solo con descontarStock=false la venta no toca el stock.
      const quiereDescontar =
        hasProducto && estadoInicial !== "cancelada" &&
        (typeof data.descontarStock === "undefined" || aBooleano(data.descontarStock));
      const unidadesStock = quiereDescontar ? await descontarHasta(producto._id, cantidad) : 0;
      ventaLimpia.descuentaStock = Boolean(quiereDescontar);
      ventaLimpia.stockDescontado = unidadesStock;

      let nuevaVenta;
      try {
        nuevaVenta = await this.dao.create(ventaLimpia);
      } catch (error) {
        await devolverStock(producto?._id, unidadesStock);
        throw error;
      }
      return nuevaVenta;
    } catch (error) {
      console.error("Error al crear la venta:", error);
      throw error;
    }
  }

  async getAllVentas() {
    return await this.dao.getAll();
  }

  async getAllVentasPaginated(page = 1, limit = 10, filtro = "todas") {
    return await this.dao.getAllPaginated(page, limit, filtro);
  }

  async getVentaById(id) {
    return await this.dao.getById(id);
  }

 async updateVenta(id, data, userId = null) {
  try {
    // Obtener la venta actual (puede venir poblada por DAO)
    const actual = await this.dao.getById(id);
    if (!actual) throw new Error("Venta no encontrada");

    const prevEstado = actual?.estado;

    // Construir objeto merged partiendo de la venta actual
    const merged = { ...actual };

    // Aplicar solo campos definidos en data
    if (typeof data.fecha !== 'undefined') merged.fecha = data.fecha;
    if (typeof data.cliente !== 'undefined') merged.cliente = data.cliente;
    if (typeof data.medio !== 'undefined') merged.medio = data.medio;
    const hasProductoId = typeof data.productoId !== 'undefined' && data.productoId !== null && data.productoId !== '';
    if (hasProductoId) {
      merged.producto = data.productoId;
    } else if (typeof data.productoId !== 'undefined') {
      merged.producto = null;
    }
    if (typeof data.productoNombre !== 'undefined') merged.productoNombre = data.productoNombre;
    if (typeof data.plantillaId !== 'undefined') merged.plantilla = data.plantillaId;
    if (typeof data.cantidad !== 'undefined') merged.cantidad = data.cantidad;
    if (typeof data.descripcion !== 'undefined') merged.descripcion = data.descripcion;
    if (typeof data.descripcionVenta !== 'undefined') merged.descripcion = data.descripcionVenta;
    if (typeof data.valorEnvio !== 'undefined') merged.valorEnvio = data.valorEnvio;
    if (typeof data.seña !== 'undefined') merged.seña = data.seña;
    if (typeof data.restan !== 'undefined') {
      const restanValue = Number(data.restan);
      merged.restan = Number.isNaN(restanValue) ? merged.restan : restanValue;
    }
    if (typeof data.estado !== 'undefined') merged.estado = data.estado;
    if (typeof data.precioManual !== 'undefined') merged.precioManual = data.precioManual;

    // fechaLimite: parseo seguro
    if (typeof data.fechaLimite !== 'undefined') {
      if (!data.fechaLimite) merged.fechaLimite = null;
      else if (typeof data.fechaLimite === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.fechaLimite)) {
        const [y, m, d] = data.fechaLimite.split('-').map(Number);
        merged.fechaLimite = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      } else merged.fechaLimite = data.fechaLimite;
    }

    // Recalcular valorTotal/restan sólo si cambió producto/cantidad/valorEnvio/seña
    const priceInputsChanged = [
      typeof data.productoId !== 'undefined',
      typeof data.cantidad !== 'undefined',
      typeof data.precioManual !== 'undefined'
    ].some(Boolean);

    const needsRecalc =
      priceInputsChanged ||
      typeof data.valorEnvio !== 'undefined' ||
      typeof data.seña !== 'undefined';
    if (needsRecalc) {
      const cantidad = Number(typeof merged.cantidad !== 'undefined' ? merged.cantidad : 0);
      if (cantidad <= 0) throw new Error('La cantidad debe ser mayor a cero');
      const valorEnvioActual = Number(typeof merged.valorEnvio !== 'undefined' ? merged.valorEnvio : 0);
      const señaActual = Number(typeof merged.seña !== 'undefined' ? merged.seña : 0);

      let valorTotal = 0;
      let productoDocParaSnapshot = null;
      let snapshotPayload = null;
      let precioUnitarioParaCalculo = Number(
        typeof merged.precioUnitarioSnapshot !== 'undefined'
          ? merged.precioUnitarioSnapshot
          : typeof actual.precioUnitarioSnapshot !== 'undefined'
            ? actual.precioUnitarioSnapshot
            : 0
      );

      if (priceInputsChanged) {
        if (merged.producto) {
          if (
            typeof merged.producto === 'object' &&
            merged.producto.planillaCosto
          ) {
            productoDocParaSnapshot = merged.producto;
          } else {
            const productoId =
              typeof merged.producto === 'object' && merged.producto._id
                ? merged.producto._id
                : merged.producto;
            productoDocParaSnapshot = await ProductoModel.findById(productoId).populate('planillaCosto');
          }
          if (!productoDocParaSnapshot) throw new Error('Producto no encontrado');
          snapshotPayload = await buildVentaSnapshotPayload({
            productoDoc: productoDocParaSnapshot,
            precioManual: null,
          });
          merged.precioManual = null;
        } else {
          const precioManual = Number(
            typeof merged.precioManual !== 'undefined' && merged.precioManual !== null
              ? merged.precioManual
              : typeof actual.precioManual !== 'undefined'
                ? actual.precioManual
                : 0
          );
          if (precioManual <= 0) throw new Error('El precio manual debe ser mayor a cero');
          snapshotPayload = await buildVentaSnapshotPayload({
            productoDoc: null,
            precioManual,
          });
          merged.precioManual = precioManual;
        }
        precioUnitarioParaCalculo = snapshotPayload.precioUnitarioSnapshot;
      } else if (!merged.producto) {
        const precioManualActual = Number(
          typeof merged.precioManual !== 'undefined' && merged.precioManual !== null
            ? merged.precioManual
            : typeof actual.precioManual !== 'undefined'
              ? actual.precioManual
              : 0
        );
        if (precioManualActual <= 0) throw new Error('El precio manual debe ser mayor a cero');
        merged.precioManual = precioManualActual;
      }

      if (!Number.isFinite(precioUnitarioParaCalculo) || precioUnitarioParaCalculo <= 0) {
        throw new Error('No se pudo determinar el precio unitario actual del producto');
      }

      valorTotal = precioUnitarioParaCalculo * cantidad + valorEnvioActual;

      if (señaActual > valorTotal) throw new Error('La seña no puede ser mayor al total');
      merged.valorTotal = valorTotal;
      if (typeof data.restan === 'undefined') {
        // Respetar lo ya cobrado aparte de la seña (por ejemplo, al marcarla
        // pagada): editar la venta no la vuelve a dejar impaga. Si cambió el
        // total, solo queda pendiente la diferencia.
        const cobradoAntes = Math.max(0, Number(actual.valorTotal || 0) - Number(actual.restan || 0));
        const pagadoAparteDeSeña = Math.max(0, cobradoAntes - Number(actual.seña || 0));
        merged.restan = Math.max(0, valorTotal - señaActual - pagadoAparteDeSeña);
      }

      if (priceInputsChanged) {
        merged.precioUnitarioSnapshot = snapshotPayload.precioUnitarioSnapshot;
        merged.snapshotOrigenPrecio = snapshotPayload.snapshotOrigenPrecio;
        merged.snapshotRegistradoEn = snapshotPayload.snapshotRegistradoEn;
        merged.materiasPrimasSnapshot = snapshotPayload.materiasPrimasSnapshot;
      }
    }

    // Manejar timestamps para en_proceso
    if (typeof data.estado !== 'undefined') {
      if (data.estado === 'en_proceso') merged.enProcesoAt = new Date();
      else merged.enProcesoAt = null;
    }

    // Regla de negocio (según UX): al TRANSICIONAR a despachada, se auto-setea restan=0.
    // Pero luego se permite deshacer el check de `restan` aunque siga en despachada.
    const isTransitionToDespachada =
      typeof data.estado !== 'undefined' &&
      data.estado === 'despachada' &&
      prevEstado !== 'despachada';
    if (isTransitionToDespachada) {
      merged.restan = 0;
    }

    if (userId) {
      merged.updatedBy = userId;
    }

    // Stock: lo descontado tiene que coincidir con el estado final de la venta
    // (producto, cantidad, si descuenta y si está cancelada).
    if (typeof data.descontarStock !== 'undefined') merged.descuentaStock = aBooleano(data.descontarStock);
    const despuesProducto = idDe(merged.producto);
    const despuesUnidades =
      merged.descuentaStock && despuesProducto && merged.estado !== 'cancelada'
        ? Number(merged.cantidad || 0)
        : 0;
    const antesProducto = idDe(actual.producto);
    const antesUnidades = Number(actual.stockDescontado || 0);
    const antesObjetivo =
      actual.descuentaStock && antesProducto && actual.estado !== 'cancelada'
        ? Number(actual.cantidad || 0)
        : 0;
    // Solo se toca el stock si cambió algo que lo afecta (producto, cantidad,
    // cancelación o la casilla). Así, cobrar o despachar no mueve el stock.
    const cambioStock =
      String(antesProducto || '') !== String(despuesProducto || '') || antesObjetivo !== despuesUnidades;
    let deshacerStock = null;
    if (cambioStock) {
      const r = await moverStock({ antesProducto, antesUnidades, despuesProducto, despuesUnidades });
      merged.stockDescontado = r.descontado;
      deshacerStock = r.deshacer;
    } else {
      merged.stockDescontado = antesUnidades;
    }

    let updatedVenta;
    try {
      updatedVenta = await this.dao.update(id, merged);
    } catch (error) {
      await deshacerStock?.();
      throw error;
    }
    return updatedVenta;
  } catch (error) {
    const e = new Error(error.status === 400 ? error.message : `Error al actualizar la venta: ${error.message}`);
    e.status = error.status;
    throw e;
  }
}

async deleteVenta(id) {
    const borrada = await this.dao.delete(id);
    // La venta ya no existe: las unidades vuelven al stock.
    if (borrada) await devolverStock(idDe(borrada.producto), Number(borrada.stockDescontado || 0));
    return borrada;
  }
}
export const ventasService = new VentasService(VentasDAOMongo);
export { VentasService };
