// Producto tal como lo ve el CLIENTE a través del bot de ventas.
// Lista blanca: solo se copian estos campos. Nunca planillaCosto, costos, ganancia,
// stock exacto ni ids de Cloudinary. Si se agrega un campo acá, revisar el test
// "no expone costos" (test/unitarios/bot/productoPublico.dto.test.js).

export const CAMPOS_PRODUCTO_PUBLICO = [
  "id",
  "nombre",
  "catalogo",
  "modelo",
  "variante",
  "descripcion",
  "precio",
  "hayStock",
  "opciones",
  "disponibilidad",
  "foto",
];

const texto = (v) => (typeof v === "string" ? v.trim() : "");
const numero = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));

const dias = (n) => (n === 1 ? "1 día" : `${n} días`);

/**
 * Texto de disponibilidad para el cliente a partir del stock y los tiempos (A1).
 * - Con stock: despacho en diasEntregaConStock (default 2; 0 o 1 = inmediato).
 * - Sin stock: fabricación a pedido en diasFabricacion; si no está cargado, lo confirma una persona.
 */
export const disponibilidad = (producto = {}) => {
  const stock = numero(producto.stock);
  if (Number.isFinite(stock) && stock > 0) {
    const entrega = numero(producto.diasEntregaConStock);
    const diasEntrega = Number.isFinite(entrega) && entrega >= 0 ? entrega : 2;
    return diasEntrega <= 1
      ? "En stock, con despacho inmediato."
      : `En stock, se despacha en ${dias(diasEntrega)}.`;
  }
  const fabricacion = numero(producto.diasFabricacion);
  if (Number.isFinite(fabricacion) && fabricacion > 0) {
    return `Sin stock por ahora: se fabrica a pedido en ${dias(fabricacion)}.`;
  }
  return "Sin stock por ahora: se fabrica a pedido; el plazo lo confirma una persona.";
};

/**
 * Opciones del producto (variantes con stock propio, por ejemplo "Estructura negra"),
 * solo con nombre y si hay stock: nunca la cantidad exacta. "Sin especificar" es interna.
 */
const opcionesPublicas = (producto) =>
  (Array.isArray(producto.variantes) ? producto.variantes : [])
    .filter((v) => texto(v?.nombre) && texto(v.nombre).toLowerCase() !== "sin especificar")
    .map((v) => ({ nombre: texto(v.nombre), hayStock: Number(v.stock) > 0 }));

/** Precio redondeado, o null si no hay un precio válido ("a consultar"). */
const precioPublico = (producto) => {
  const p = numero(producto.precioActual ?? producto.precio);
  return Number.isFinite(p) && p > 0 ? Math.round(p) : null;
};

export class ProductoPublicoDTO {
  /** @param {object} producto - producto con precioActual ya calculado (attachPrecioActual) */
  static from(producto) {
    if (!producto) return null;
    const stock = numero(producto.stock);
    return {
      id: String(producto._id ?? producto.id ?? ""),
      nombre: texto(producto.nombre),
      catalogo: texto(producto.catalogo),
      modelo: texto(producto.modelo),
      variante: texto(producto.variante),
      descripcion: texto(producto.descripcionBot) || texto(producto.descripcion),
      precio: precioPublico(producto),
      hayStock: Number.isFinite(stock) && stock > 0,
      opciones: opcionesPublicas(producto),
      disponibilidad: disponibilidad(producto),
      foto: Array.isArray(producto.imagenes) && producto.imagenes[0] ? String(producto.imagenes[0]) : null,
    };
  }

  static fromArray(productos = []) {
    return productos.map((p) => ProductoPublicoDTO.from(p)).filter(Boolean);
  }
}
