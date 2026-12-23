import { ProductoDAOMongo } from "../dao/ProductoDAOMongo.js";
import { attachPrecioActual } from "./producto.service.js";
import { ProductoPublicoDTO } from "../dtos/productoPublico.dto.js";

// Pantalla "Catálogo del bot": qué le falta a cada producto para que el bot lo pueda ofrecer bien.
// La vista previa sale del MISMO DTO que usa el bot, así lo que se ve es lo que va a decir.

// Sin esto el bot no puede responder bien sobre el producto.
export const FALTANTES = ["descripcion", "precio", "foto", "diasFabricacion"];
// Recomendado, no obligatorio.
export const AVISOS = ["variante"];

const visibleParaElBot = (p) => p.activo !== false && p.visibleEnBot !== false;
const texto = (v) => (typeof v === "string" ? v.trim() : "");

/**
 * Arma una fila del catálogo.
 * @param {object} producto - producto con precioActual (attachPrecioActual)
 * @param {Map<string, number>} visiblesPorModelo - cuántos productos visibles hay de cada modelo
 */
export const armarFilaCatalogo = (producto, visiblesPorModelo = new Map()) => {
  const vistaPrevia = ProductoPublicoDTO.from(producto);
  const oculto = !visibleParaElBot(producto);

  const faltantes = [];
  if (!vistaPrevia.descripcion) faltantes.push("descripcion");
  if (vistaPrevia.precio === null) faltantes.push("precio");
  if (!vistaPrevia.foto) faltantes.push("foto");
  const diasFab = Number(producto.diasFabricacion);
  if (!vistaPrevia.hayStock && !(Number.isFinite(diasFab) && diasFab > 0)) faltantes.push("diasFabricacion");

  // La variante importa cuando hay más de un producto del mismo modelo: si no, el bot no los distingue.
  const avisos = [];
  if (!vistaPrevia.variante && (visiblesPorModelo.get(texto(producto.modelo)) || 0) > 1) avisos.push("variante");

  const diasEntrega = Number(producto.diasEntregaConStock);
  return {
    _id: String(producto._id),
    nombre: texto(producto.nombre),
    catalogo: texto(producto.catalogo),
    modelo: texto(producto.modelo),
    variante: texto(producto.variante),
    activo: producto.activo !== false,
    visibleEnBot: producto.visibleEnBot !== false,
    descripcion: texto(producto.descripcion),
    descripcionBot: texto(producto.descripcionBot),
    diasEntregaConStock: Number.isFinite(diasEntrega) ? diasEntrega : 2,
    diasFabricacion: Number.isFinite(diasFab) && producto.diasFabricacion !== null ? diasFab : null,
    stock: Number(producto.stock) || 0,
    // Stock por variante (el mismo que se edita en Productos); vacío si el producto no tiene variantes.
    variantes: (Array.isArray(producto.variantes) ? producto.variantes : []).map((v) => ({
      _id: String(v._id),
      nombre: texto(v.nombre),
      stock: Math.max(0, Math.trunc(Number(v.stock)) || 0),
    })),
    estado: oculto ? "oculto" : faltantes.length ? "incompleto" : "listo",
    faltantes,
    avisos,
    vistaPrevia,
  };
};

export const crearCatalogoBotService = (dao = ProductoDAOMongo) => ({
  async getCatalogo() {
    const productos = await Promise.all((await dao.getAll()).map(attachPrecioActual));

    const visiblesPorModelo = new Map();
    for (const p of productos) {
      if (!visibleParaElBot(p)) continue;
      const modelo = texto(p.modelo);
      visiblesPorModelo.set(modelo, (visiblesPorModelo.get(modelo) || 0) + 1);
    }

    const filas = productos
      .map((p) => armarFilaCatalogo(p, visiblesPorModelo))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es") || a.variante.localeCompare(b.variante, "es"));

    const contar = (estado) => filas.filter((f) => f.estado === estado).length;
    const listos = contar("listo");
    const incompletos = contar("incompleto");
    return {
      resumen: { total: listos + incompletos, listos, incompletos, ocultos: contar("oculto") },
      productos: filas,
    };
  },
});

export const catalogoBotService = crearCatalogoBotService();
