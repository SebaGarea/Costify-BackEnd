import mongoose from "mongoose";
import { ProductoDAOMongo } from "../dao/ProductoDAOMongo.js";
import { configuracionService } from "./configuracion.service.js";
import { attachPrecioActual } from "./producto.service.js";
import { ProductoPublicoDTO } from "../dtos/productoPublico.dto.js";
import { SECCIONES_INFO_PUBLICA } from "../dao/models/ConfiguracionSchema.js";
import { MOTIVOS_DERIVACION_IA } from "../dao/models/ConversacionSchema.js";
import logger from "../config/logger.js";

// Herramientas del bot de ventas (asistente PÚBLICO). Todas de solo lectura sobre Costify:
// ninguna crea ni modifica productos, ventas ni configuración. derivarAHumano solo avisa
// a quien llama (onDerivar), que en A5/A7 cambia el estado de la conversación y notifica.
// Separadas a propósito de herramientas.service.js (asistente interno).

export const MAX_RESULTADOS_BUSQUEDA = 8;
const MAX_LARGO_BUSQUEDA = 100;
const MAX_PALABRAS_BUSQUEDA = 5;
const MAX_LARGO_RESUMEN = 1000;

export const TEMAS_INFO = [...SECCIONES_INFO_PUBLICA, "faq", "todo"];
export const MOTIVOS_DERIVACION = MOTIVOS_DERIVACION_IA;

// --- Búsqueda: regex escapado e insensible a tildes, cada palabra tiene que aparecer en algún campo ---

const CAMPOS_BUSQUEDA = ["nombre", "modelo", "variante", "catalogo"];
// Mayúsculas explícitas: no depender de cómo el motor de regex de Mongo pliega las tildes.
const VOCALES = {
  a: "aáàäAÁÀÄ",
  e: "eéèëEÉÈË",
  i: "iíìïIÍÌÏ",
  o: "oóòöOÓÒÖ",
  u: "uúùüUÚÙÜ",
  n: "nñNÑ",
};

export const escaparRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const sinTildes = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

export const patronPalabra = (palabra) =>
  [...sinTildes(palabra.toLowerCase())]
    .map((c) => (VOCALES[c] ? `[${VOCALES[c]}]` : escaparRegex(c)))
    .join("");

// Palabras que no ayudan a buscar ("mesa DE roble"): si se exigieran, dejarían afuera productos válidos.
const PALABRAS_VACIAS = new Set([
  "de", "del", "la", "las", "el", "los", "un", "una", "unos", "unas", "con", "sin", "para", "por",
  "en", "al", "que", "y", "o", "me", "te", "tenes", "tienen", "hay", "precio", "cuanto", "sale",
]);

// Plural → singular simple, para que "sillas" encuentre "Silla" y "sillones" encuentre "Sillón".
export const singular = (palabra) => {
  if (palabra.length <= 4 || !palabra.endsWith("s")) return palabra;
  if (palabra.endsWith("es") && !"aeiou".includes(palabra.at(-3))) return palabra.slice(0, -2);
  return palabra.slice(0, -1);
};

export const armarFiltroBusqueda = (texto) => {
  const palabras = String(texto ?? "")
    .slice(0, MAX_LARGO_BUSQUEDA)
    .split(/[\s,;.¿?¡!]+/)
    .map((p) => sinTildes(p.trim().toLowerCase()))
    .filter((p) => p.length >= 2 && !PALABRAS_VACIAS.has(p))
    .map(singular)
    .slice(0, MAX_PALABRAS_BUSQUEDA);
  if (!palabras.length) return null;
  return {
    $and: palabras.map((p) => {
      const regex = new RegExp(patronPalabra(p), "i");
      return { $or: CAMPOS_BUSQUEDA.map((campo) => ({ [campo]: regex })) };
    }),
  };
};

// --- Declaraciones (formato Anthropic) ---

export const DECLARACIONES_PUBLICAS = [
  {
    name: "buscarProductos",
    description:
      "Busca productos del catálogo por nombre, modelo, madera/variante o categoría. Devuelve hasta 8 con precio actual, disponibilidad y foto. Usala antes de dar cualquier precio o plazo.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Lo que busca el cliente, por ejemplo: \"mesa ratona\", \"banco paraiso\", \"sillas\"." },
      },
      required: ["texto"],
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
    name: "derivarAHumano",
    description:
      "Pasa la conversación a una persona del negocio y deja de responder en este chat. Usala cuando el cliente pide una persona, quiere comprar o señar, en trabajos a medida (después de juntar medidas, uso y fotos), reclamos o pagos, o cuando no sabés la respuesta.",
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

const aPublico = async (producto) => ProductoPublicoDTO.from(await attachPrecioActual(producto));

/**
 * Arma las herramientas públicas para una conversación.
 * @param {object} [deps]
 * @param {object} [deps.dao] - DAO de productos (inyectable en tests)
 * @param {() => Promise<object>} [deps.getInfoPublica]
 * @param {(d:{motivo:string, resumen:string}) => Promise<void>|void} [deps.onDerivar]
 * @returns {{ tools: Array, executeTool: (name:string, args:object)=>Promise<any>, derivacion: () => (null|{motivo:string, resumen:string}) }}
 */
export const crearHerramientasPublicas = ({
  dao = ProductoDAOMongo,
  getInfoPublica = () => configuracionService.getInfoPublica(),
  onDerivar,
} = {}) => {
  let derivacion = null;

  const herramientas = {
    async buscarProductos({ texto } = {}) {
      const filtro = armarFiltroBusqueda(texto);
      if (!filtro) return { error: "Indicá qué producto buscar." };
      const productos = await dao.buscarPublicos(filtro, MAX_RESULTADOS_BUSQUEDA);
      const resultados = await Promise.all(productos.map(aPublico));
      return { cantidad: resultados.length, productos: resultados };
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

  return { tools: DECLARACIONES_PUBLICAS, executeTool, derivacion: () => derivacion };
};
