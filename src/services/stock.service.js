// Stock de productos, con o sin variantes.
//
// Un producto puede tener variantes (por ejemplo "Estructura negra" y
// "Estructura blanca"), cada una con su propio stock. Si tiene variantes,
// `stock` del producto es siempre la suma de las variantes: se actualizan
// juntos en la misma operación sobre el documento, así nunca quedan desfasados.
// Sin variantes, el producto funciona como siempre: un solo número.
//
// Todas las operaciones son atómicas: si otra venta o ajuste cambió el stock
// en el medio, se vuelve a leer y se reintenta. El stock nunca queda negativo.
import { ProductoModel } from "../dao/models/ProductoSchema.js";

export const SIN_ESPECIFICAR = "Sin especificar";
export const MAX_VARIANTES = 30;
export const MAX_NOMBRE_VARIANTE = 60;
const MAX_INTENTOS = 20;

const errorStock = (message, status = 400) => Object.assign(new Error(message), { status });
const mismoId = (a, b) => String(a ?? "") === String(b ?? "");
const idDe = (ref) => (ref && typeof ref === "object" && ref._id ? ref._id : ref) || null;
const clave = (nombre) =>
  String(nombre ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
const noNegativo = (v) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const sumar = (variantes = []) => variantes.reduce((t, v) => t + noNegativo(v.stock), 0);

export const tieneVariantes = (producto) =>
  Array.isArray(producto?.variantes) && producto.variantes.length > 0;

const buscarVariante = (producto, varianteId) =>
  (producto?.variantes || []).find((v) => mismoId(v._id, varianteId)) || null;

// ---------- Ventas ----------

/**
 * Descuenta hasta `maximo` unidades con lo que haya (lo que falta se fabrica).
 * Con variantes, descuenta de esa variante; un producto con variantes y sin
 * variante elegida no se toca (no se sabe de cuál sacar).
 * @returns {Promise<number>} unidades descontadas de verdad
 */
export const descontarHasta = async (productoId, maximo, varianteId = null) => {
  if (!productoId || !(maximo > 0)) return 0;
  for (let intento = 0; intento < MAX_INTENTOS; intento += 1) {
    const prod = await ProductoModel.findById(productoId).select("stock variantes").lean();
    if (!prod) return 0;
    const conVariantes = tieneVariantes(prod);
    if (conVariantes && !varianteId) return 0;

    let actualCrudo;
    let filtro;
    if (conVariantes) {
      const variante = buscarVariante(prod, varianteId);
      if (!variante) return 0;
      actualCrudo = variante.stock;
      filtro = { _id: productoId, variantes: { $elemMatch: { _id: variante._id, stock: actualCrudo ?? null } } };
    } else {
      actualCrudo = prod.stock;
      filtro = { _id: productoId, stock: actualCrudo ?? null, "variantes.0": { $exists: false } };
    }
    const tomar = Math.min(noNegativo(actualCrudo), maximo);
    if (tomar <= 0) return 0;
    const inc = conVariantes ? { "variantes.$.stock": -tomar, stock: -tomar } : { stock: -tomar };
    const ok = await ProductoModel.updateOne(filtro, { $inc: inc });
    if (ok.modifiedCount === 1) return tomar;
  }
  return 0;
};

/**
 * Devuelve unidades al stock. Si la venta era de una variante que ya no existe,
 * o es una venta vieja (sin variante) de un producto que ahora tiene variantes,
 * las unidades van a la variante "Sin especificar" para no perderlas.
 */
export const devolverStock = async (productoId, unidades, varianteId = null) => {
  if (!productoId || !(unidades > 0)) return;
  if (varianteId) {
    const r = await ProductoModel.updateOne(
      { _id: productoId, "variantes._id": varianteId },
      { $inc: { "variantes.$.stock": unidades, stock: unidades } }
    );
    if (r.matchedCount === 1) return;
  }
  const sinVariantes = await ProductoModel.updateOne(
    { _id: productoId, "variantes.0": { $exists: false } },
    { $inc: { stock: unidades } }
  );
  if (sinVariantes.matchedCount === 1) return;

  for (let intento = 0; intento < 3; intento += 1) {
    const r = await ProductoModel.updateOne(
      { _id: productoId, "variantes.nombre": SIN_ESPECIFICAR },
      { $inc: { "variantes.$.stock": unidades, stock: unidades } }
    );
    if (r.matchedCount === 1) return;
    const creada = await ProductoModel.updateOne(
      { _id: productoId, "variantes.nombre": { $ne: SIN_ESPECIFICAR } },
      { $push: { variantes: { nombre: SIN_ESPECIFICAR, stock: unidades } }, $inc: { stock: unidades } }
    );
    if (creada.matchedCount === 1) return;
  }
};

/**
 * Lleva el stock del estado anterior de una venta al nuevo.
 * `antes` y `despues` son { producto, variante, unidades }.
 * @returns {{ descontado: number, deshacer: () => Promise<void> }}
 */
export const moverStock = async ({ antes, despues }) => {
  const a = { producto: idDe(antes?.producto), variante: idDe(antes?.variante), unidades: Number(antes?.unidades || 0) };
  const d = { producto: idDe(despues?.producto), variante: idDe(despues?.variante), unidades: Number(despues?.unidades || 0) };
  const mismo = a.producto && d.producto && mismoId(a.producto, d.producto) && mismoId(a.variante, d.variante);
  if (mismo) {
    if (d.unidades <= a.unidades) {
      const devuelto = a.unidades - d.unidades;
      await devolverStock(d.producto, devuelto, d.variante);
      return {
        descontado: d.unidades,
        deshacer: async () => { await descontarHasta(d.producto, devuelto, d.variante); },
      };
    }
    const tomado = await descontarHasta(d.producto, d.unidades - a.unidades, d.variante);
    return {
      descontado: a.unidades + tomado,
      deshacer: () => devolverStock(d.producto, tomado, d.variante),
    };
  }
  await devolverStock(a.producto, a.unidades, a.variante);
  const tomado = await descontarHasta(d.producto, d.unidades, d.variante);
  return {
    descontado: tomado,
    deshacer: async () => {
      await devolverStock(d.producto, tomado, d.variante);
      await descontarHasta(a.producto, a.unidades, a.variante);
    },
  };
};

// ---------- Ajuste manual (+ / − o fijar el número) ----------

/**
 * Ajusta el stock de un producto o de una de sus variantes.
 * @param {string} productoId
 * @param {{ varianteId?: string, delta?: number, valor?: number }} cambio
 *   delta suma o resta; valor fija el número. Uno de los dos.
 * @returns {Promise<object>} el producto actualizado (lean)
 */
export const ajustarStock = async (productoId, { varianteId = null, delta, valor } = {}) => {
  const usaValor = valor !== undefined && valor !== null && valor !== "";
  const usaDelta = delta !== undefined && delta !== null && delta !== "";
  if (usaValor === usaDelta) throw errorStock("Mandá delta (sumar o restar) o valor (fijar el stock), uno de los dos");
  const numero = Number(usaValor ? valor : delta);
  if (!Number.isInteger(numero)) throw errorStock("El stock tiene que ser un número entero");
  if (usaValor && numero < 0) throw errorStock("El stock no puede ser negativo");

  for (let intento = 0; intento < MAX_INTENTOS; intento += 1) {
    const prod = await ProductoModel.findById(productoId).select("stock variantes").lean();
    if (!prod) throw errorStock("Producto no encontrado", 404);
    const conVariantes = tieneVariantes(prod);
    if (conVariantes && !varianteId) throw errorStock("Este producto tiene variantes: elegí cuál ajustar");

    let actualCrudo;
    let filtro;
    if (conVariantes) {
      const variante = buscarVariante(prod, varianteId);
      if (!variante) throw errorStock("Variante no encontrada", 404);
      actualCrudo = variante.stock;
      filtro = { _id: productoId, variantes: { $elemMatch: { _id: variante._id, stock: actualCrudo ?? null } } };
    } else {
      if (varianteId) throw errorStock("Variante no encontrada", 404);
      actualCrudo = prod.stock;
      filtro = { _id: productoId, stock: actualCrudo ?? null, "variantes.0": { $exists: false } };
    }
    const actual = noNegativo(actualCrudo);
    const objetivo = usaValor ? numero : actual + numero;
    if (objetivo < 0) throw errorStock("No hay tanto stock para restar");
    const diferencia = objetivo - actual;
    // Un producto viejo sin stock cargado (o con un valor raro) se fija al número limpio.
    const valorRaro = !conVariantes && actualCrudo !== actual;
    if (diferencia === 0 && !valorRaro) {
      return await ProductoModel.findById(productoId).populate("planillaCosto").lean();
    }
    const update = valorRaro
      ? { $set: { stock: objetivo } }
      : { $inc: conVariantes ? { "variantes.$.stock": diferencia, stock: diferencia } : { stock: diferencia } };
    const actualizado = await ProductoModel.findOneAndUpdate(filtro, update, { new: true })
      .populate("planillaCosto")
      .lean();
    if (actualizado) return actualizado;
  }
  throw errorStock("El stock cambió mientras lo ajustabas. Probá de nuevo.", 409);
};

// ---------- Alta y edición de variantes ----------

/**
 * Lee las variantes que manda el formulario. Con multipart llegan como texto JSON.
 * @returns {Array<{_id?: string, nombre: string, stock?: number}>|undefined} undefined = no vinieron
 */
export const leerVariantes = (entrada) => {
  if (entrada === undefined) return undefined;
  if (entrada === null || entrada === "") return [];
  let lista = entrada;
  if (typeof entrada === "string") {
    try {
      lista = JSON.parse(entrada);
    } catch {
      throw errorStock("Las variantes no tienen un formato válido");
    }
  }
  if (!Array.isArray(lista)) throw errorStock("Las variantes tienen que ser una lista");
  if (lista.length > MAX_VARIANTES) throw errorStock(`Un producto admite hasta ${MAX_VARIANTES} variantes`);
  const vistos = new Set();
  return lista.map((v) => {
    const nombre = String(v?.nombre ?? "").trim().replace(/\s+/g, " ");
    if (!nombre) throw errorStock("Cada variante necesita un nombre");
    if (nombre.length > MAX_NOMBRE_VARIANTE) throw errorStock(`El nombre de la variante admite hasta ${MAX_NOMBRE_VARIANTE} caracteres`);
    const k = clave(nombre);
    if (vistos.has(k)) throw errorStock(`La variante "${nombre}" está repetida`);
    vistos.add(k);
    const stock = v?.stock === undefined || v?.stock === "" ? 0 : Number(v.stock);
    if (!Number.isInteger(stock) || stock < 0) throw errorStock(`El stock de "${nombre}" tiene que ser un entero desde 0`);
    return { ...(v?._id ? { _id: String(v._id) } : {}), nombre, stock };
  });
};

/** Variantes y stock total para un producto nuevo. */
export const variantesParaCrear = (entrada, stockSuelto) => {
  if (!entrada || entrada.length === 0) return { variantes: [], stock: noNegativo(stockSuelto) };
  const variantes = entrada.map(({ nombre, stock }) => ({ nombre, stock: noNegativo(stock) }));
  return { variantes, stock: sumar(variantes) };
};

/**
 * Combina las variantes que mandó el formulario con las que tiene el producto.
 * - Las que ya existen (mismo _id) conservan su stock: el stock se cambia con el ajuste, no acá.
 * - Las nuevas entran con el stock inicial que se cargó.
 * - No deja quitar una variante que todavía tiene stock (se perderían unidades).
 * - Si el producto no tenía variantes y tenía stock, lo que no se repartió va a "Sin especificar".
 */
export const combinarVariantes = (actual, entrada) => {
  const existentes = actual?.variantes || [];
  const stockPrevio = noNegativo(actual?.stock);
  const porId = new Map(existentes.map((v) => [String(v._id), v]));
  const usadas = new Set();
  const nuevas = entrada.map((e) => {
    const existente = e._id ? porId.get(String(e._id)) : null;
    if (existente) {
      usadas.add(String(existente._id));
      return { _id: existente._id, nombre: e.nombre, stock: noNegativo(existente.stock) };
    }
    return { nombre: e.nombre, stock: noNegativo(e.stock) };
  });

  for (const v of existentes) {
    if (!usadas.has(String(v._id)) && noNegativo(v.stock) > 0) {
      throw errorStock(`La variante "${v.nombre}" todavía tiene ${noNegativo(v.stock)} en stock. Pasala a 0 antes de quitarla.`);
    }
  }

  if (nuevas.length === 0) {
    return { variantes: [], stock: existentes.length ? 0 : stockPrevio };
  }

  if (existentes.length === 0 && stockPrevio > sumar(nuevas)) {
    const resto = stockPrevio - sumar(nuevas);
    const sinEspecificar = nuevas.find((v) => clave(v.nombre) === clave(SIN_ESPECIFICAR));
    if (sinEspecificar) sinEspecificar.stock += resto;
    else nuevas.push({ nombre: SIN_ESPECIFICAR, stock: resto });
  }
  return { variantes: nuevas, stock: sumar(nuevas) };
};

/**
 * Guarda las variantes de un producto existente sin pisar ventas que entren en el medio:
 * solo escribe si el stock no cambió desde que se leyó; si cambió, vuelve a leer.
 */
export const guardarVariantes = async (productoId, entrada) => {
  for (let intento = 0; intento < 5; intento += 1) {
    const actual = await ProductoModel.findById(productoId).select("stock variantes").lean();
    if (!actual) throw errorStock("Producto no encontrado", 404);
    const { variantes, stock } = combinarVariantes(actual, entrada);
    const filtro = { _id: productoId, stock: actual.stock ?? null };
    if (tieneVariantes(actual)) {
      filtro.$and = actual.variantes.map((v) => ({ variantes: { $elemMatch: { _id: v._id, stock: v.stock ?? null } } }));
    }
    const r = await ProductoModel.updateOne(filtro, { $set: { variantes, stock } });
    if (r.matchedCount === 1) return;
  }
  throw errorStock("El stock cambió mientras guardabas. Probá de nuevo.", 409);
};
