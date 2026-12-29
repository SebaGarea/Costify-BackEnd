import mongoose from "mongoose";
import { ProductoDAOMongo } from "../dao/ProductoDAOMongo.js";
import { configuracionService } from "./configuracion.service.js";
import { attachPrecioActual } from "./producto.service.js";
import { ProductoPublicoDTO } from "../dtos/productoPublico.dto.js";
import { SECCIONES_INFO_PUBLICA } from "../dao/models/ConfiguracionSchema.js";
import { MOTIVOS_DERIVACION_IA } from "../dao/models/ConversacionSchema.js";
import { buscarEnCatalogo, palabrasDeBusqueda, singular as singularBusqueda } from "../utils/busquedaCatalogo.js";
import logger from "../config/logger.js";

// Herramientas del bot de ventas (asistente PÚBLICO). Todas de solo lectura sobre Costify:
// ninguna crea ni modifica productos, ventas ni configuración. derivarAHumano solo avisa
// a quien llama (onDerivar), que en A5/A7 cambia el estado de la conversación y notifica.
// Separadas a propósito de herramientas.service.js (asistente interno).

export const MAX_RESULTADOS_BUSQUEDA = 12;
export const MAX_FOTOS_POR_RESPUESTA = 3;
// Con todas: true (por ejemplo la barra de balcón, cuya imagen descriptiva muestra el soporte) entran más fotos.
export const MAX_FOTOS_TODAS = 4;
const MAX_LARGO_RESUMEN = 1000;

export const TEMAS_INFO = [...SECCIONES_INFO_PUBLICA, "faq", "todo"];
export const MOTIVOS_DERIVACION = MOTIVOS_DERIVACION_IA;

// --- Búsqueda: tolerante a tildes, guiones, la h y pequeñas diferencias de letras (src/utils/busquedaCatalogo.js) ---

export const singular = singularBusqueda;

// --- Declaraciones (formato Anthropic) ---

export const DECLARACIONES_PUBLICAS = [
  {
    name: "buscarProductos",
    description:
      "Busca productos del catálogo por nombre, modelo, madera/variante o categoría. Tolera diferencias de escritura (kirikan = Kiri-Khan). Devuelve hasta 12 con precio actual y disponibilidad. Si el resultado trae parcial: true, no se encontró la variante exacta: mostrale al cliente todas las opciones con su precio para que elija. Usala antes de dar cualquier precio o plazo.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Lo que busca el cliente, por ejemplo: \"mesa ratona\", \"banco paraiso\", \"sillas\"." },
      },
      required: ["texto"],
    },
  },
  {
    name: "enviarFotoProducto",
    description:
      "Manda al cliente, junto con tu respuesta, la foto cargada de un producto (por el id que devolvió buscarProductos o verProducto). Usala cuando el cliente pregunta por un producto concreto o pide verlo. Si no tiene foto, no se manda nada. No pegues links de fotos en el texto.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "id del producto" },
        todas: { type: "boolean", description: "true para mandar todas las imágenes cargadas del producto (por ejemplo, la descriptiva con el soporte), no solo la primera." },
      },
      required: ["id"],
    },
  },
  {
    name: "verProducto",
    description:
      "Detalle de un producto por su id (el que devolvió buscarProductos), con las otras variantes del mismo modelo.",
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "id del producto" } },
      required: ["id"],
    },
  },
  {
    name: "infoNegocio",
    description:
      "Información del negocio para clientes: envíos, formas de pago, seña, retiro, garantía, horario de atención y preguntas frecuentes. Si un tema no tiene información cargada, no la inventes.",
    input_schema: {
      type: "object",
      properties: {
        tema: {
          type: "string",
          enum: TEMAS_INFO,
          description: "envios, formasPago, sena, retiro, garantia, horarioAtencion, faq o todo",
        },
      },
      required: ["tema"],
    },
  },
  {
    name: "anotarPreguntaPendiente",
    description:
      "Anota para el equipo una duda del cliente que no podés contestar con los datos cargados (por ejemplo cómo se fija un soporte), SIN derivar: la conversación sigue con vos. Después contestá con lo que sí sabés y seguí ayudando.",
    input_schema: {
      type: "object",
      properties: { pregunta: { type: "string", description: "La duda puntual del cliente, con el producto." } },
      required: ["pregunta"],
    },
  },
  {
    name: "derivarAHumano",
    description:
      "Pasa la conversación a una persona del negocio y deja de responder en este chat. Usala cuando el cliente pide una persona, quiere comprar o señar, en trabajos a medida (después de juntar medidas, uso y fotos), reclamos o pagos, o insiste y tu respuesta no le sirvió. NO la uses porque falte un dato puntual: para eso, anotarPreguntaPendiente.",
    input_schema: {
      type: "object",
      properties: {
        motivo: { type: "string", enum: MOTIVOS_DERIVACION },
        resumen: {
          type: "string",
          description: "2 o 3 líneas para la persona que sigue: qué quiere el cliente y los datos que ya juntaste (producto, medidas, zona, etc.).",
        },
      },
      required: ["motivo", "resumen"],
    },
  },
];

// --- Implementación ---

/** Solo URLs https: Meta descarga la imagen desde internet. */
export const urlFotoValida = (url) => typeof url === "string" && /^https:\/\/\S+$/i.test(url) && url.length <= 2000;

const aPublico = async (producto) => ProductoPublicoDTO.from(await attachPrecioActual(producto));

/**
 * Arma las herramientas públicas para una conversación.
 * @param {object} [deps]
 * @param {object} [deps.dao] - DAO de productos (inyectable en tests)
 * @param {() => Promise<object>} [deps.getInfoPublica]
 * @param {(d:{motivo:string, resumen:string}) => Promise<void>|void} [deps.onDerivar]
 * @returns {{ tools: Array, executeTool: (name:string, args:object)=>Promise<any>, derivacion: () => (null|{motivo:string, resumen:string}), fotos: () => string[] }}
 */
export const crearHerramientasPublicas = ({
  dao = ProductoDAOMongo,
  getInfoPublica = () => configuracionService.getInfoPublica(),
  onDerivar,
  onAnotarPregunta,
} = {}) => {
  let derivacion = null;
  const fotos = [];

  const herramientas = {
    async buscarProductos({ texto } = {}) {
      if (!palabrasDeBusqueda(texto).length) return { error: "Indicá qué producto buscar." };
      const encontrados = buscarEnCatalogo(texto, await dao.listarParaBusqueda(), { max: MAX_RESULTADOS_BUSQUEDA });
      if (!encontrados.ids.length) return { cantidad: 0, productos: [] };
      const productos = await dao.buscarPublicos({ _id: { $in: encontrados.ids } }, MAX_RESULTADOS_BUSQUEDA);
      // La base los devuelve por nombre: se reordenan por qué tan bien coincidieron.
      const orden = new Map(encontrados.ids.map((id, i) => [id, i]));
      productos.sort((x, y) => orden.get(String(x._id)) - orden.get(String(y._id)));
      const resultados = await Promise.all(productos.map(aPublico));
      // Si se agrupó, cada representante dice cuántos productos más hay de su mismo tipo.
      resultados.forEach((r, i) => {
        const mas = encontrados.masDelMismoTipo?.[String(productos[i]._id)];
        if (mas) r.masDelMismoTipo = mas;
      });
      const respuesta = { cantidad: resultados.length, productos: resultados };
      if (encontrados.hayMas) {
        respuesta.hayMas = true;
        respuesta.total = encontrados.total;
        const agrupado = Object.keys(encontrados.masDelMismoTipo ?? {}).length > 0;
        respuesta.indicacion =
          `Hay ${encontrados.total} productos que coinciden y acá ves solo una parte` +
          (agrupado ? " (agrupados por tipo; masDelMismoTipo dice cuántos más hay de cada uno)" : "") +
          ". No los listes todos: nombrale al cliente los tipos o modelos que ves y preguntale cuál busca; cuando elija, volvé a buscar con ese nombre.";
      }
      if (encontrados.parcial) {
        respuesta.parcial = true;
        respuesta.noEncontrado = encontrados.noEncontrado;
        respuesta.indicacion = [
          respuesta.indicacion,
          "No hay una coincidencia exacta con todo lo que pidió el cliente. Mostrale estas opciones con su precio para que elija.",
        ]
          .filter(Boolean)
          .join(" ");
      }
      if (encontrados.ratonaYElevable) {
        respuesta.indicacion = [
          respuesta.indicacion,
          "El cliente pidió mesa ratona y las mesas elevables también lo son: no contestes con un solo modelo. Nombrale las opciones de los dos tipos (ratonas y elevables, por ejemplo cada modelo elevable) y preguntale cuál le interesa.",
        ]
          .filter(Boolean)
          .join(" ");
      }
      return respuesta;
    },

    async anotarPreguntaPendiente({ pregunta } = {}) {
      const texto = String(pregunta ?? "").trim();
      if (!texto) return { anotada: false };
      try {
        await onAnotarPregunta?.({ pregunta: texto });
      } catch (error) {
        logger.error("Bot de ventas: no se pudo anotar la pregunta pendiente", { error: error.message });
      }
      return { anotada: true, indicacion: "Contestá con lo que sí sabés, decile que ese detalle lo confirma una persona del equipo y seguí ayudando. No derives." };
    },

    async enviarFotoProducto({ id, todas } = {}) {
      if (!mongoose.isValidObjectId(id)) return { enviada: false, motivo: "producto_no_encontrado" };
      const producto = await dao.getPublicoById(id);
      if (!producto) return { enviada: false, motivo: "producto_no_encontrado" };
      const { foto } = await aPublico(producto);
      const urls = todas === true
        ? (Array.isArray(producto.imagenes) ? producto.imagenes : []).map(String).filter(urlFotoValida)
        : [foto].filter(urlFotoValida);
      if (!urls.length) {
        return { enviada: false, motivo: "sin_foto", indicacion: "Este producto no tiene foto cargada: respondé solo con texto." };
      }
      const tope = todas === true ? MAX_FOTOS_TODAS : MAX_FOTOS_POR_RESPUESTA;
      for (const url of urls) if (!fotos.includes(url) && fotos.length < tope) fotos.push(url);
      return {
        enviada: true,
        cantidad: urls.length,
        indicacion: urls.length > 1 ? "Las fotos se mandan junto con tu respuesta. No pegues los links." : "La foto se manda junto con tu respuesta. No pegues el link.",
      };
    },

    async verProducto({ id } = {}) {
      if (!mongoose.isValidObjectId(id)) return { encontrado: false };
      const producto = await dao.getPublicoById(id);
      if (!producto) return { encontrado: false };
      const detalle = await aPublico(producto);
      const hermanos = producto.modelo
        ? await dao.buscarPublicos({ modelo: producto.modelo, _id: { $ne: producto._id } }, MAX_RESULTADOS_BUSQUEDA)
        : [];
      const otrasVariantes = (await Promise.all(hermanos.map(aPublico))).map(
        ({ id: idVariante, variante, precio, disponibilidad }) => ({ id: idVariante, variante, precio, disponibilidad })
      );
      return { encontrado: true, producto: detalle, otrasVariantes };
    },

    async infoNegocio({ tema } = {}) {
      if (!TEMAS_INFO.includes(tema)) return { error: `Tema desconocido. Opciones: ${TEMAS_INFO.join(", ")}.` };
      const { infoPublica } = await getInfoPublica();
      if (tema === "todo") {
        const cargado = Object.fromEntries(SECCIONES_INFO_PUBLICA.filter((s) => infoPublica[s]).map((s) => [s, infoPublica[s]]));
        if (infoPublica.faq.length) cargado.faq = infoPublica.faq;
        return Object.keys(cargado).length ? { tema, info: cargado } : { tema, sinDatos: true };
      }
      if (tema === "faq") return infoPublica.faq.length ? { tema, faq: infoPublica.faq } : { tema, sinDatos: true };
      return infoPublica[tema] ? { tema, texto: infoPublica[tema] } : { tema, sinDatos: true };
    },

    async derivarAHumano({ motivo, resumen } = {}) {
      const datos = {
        motivo: MOTIVOS_DERIVACION.includes(motivo) ? motivo : "no_resuelto",
        resumen: String(resumen ?? "").trim().slice(0, MAX_LARGO_RESUMEN),
      };
      derivacion = datos;
      try {
        await onDerivar?.(datos);
      } catch (error) {
        // La derivación igual queda registrada en `derivacion` para que el canal la maneje.
        logger.error("Bot de ventas: falló el aviso de derivación", { error: error.message });
      }
      return { derivado: true, indicacion: "Avisale al cliente que una persona le va a responder a la brevedad." };
    },
  };

  const executeTool = async (name, args = {}) => {
    const fn = Object.hasOwn(herramientas, name) ? herramientas[name] : null;
    if (!fn) return { error: `Herramienta desconocida: ${name}` };
    return fn(args || {});
  };

  return { tools: DECLARACIONES_PUBLICAS, executeTool, derivacion: () => derivacion, fotos: () => [...fotos] };
};
