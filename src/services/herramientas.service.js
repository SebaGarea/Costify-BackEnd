import {
  VentasModel,
  ProductoModel,
  TareasModel,
  MateriaPrimaModel,
} from "../dao/models/index.js";
import { ventasService } from "./ventas.service.js";
import { listaCompraService } from "./listaCompra.service.js";
import { cajaService } from "./caja.service.js";
import { filtroBusqueda } from "../utils/busqueda.js";
import { isValidObjectId } from "mongoose";

const PRIORIDADES = ["alta", "media", "baja"];
const SECCIONES_COMPRA = ["herreria", "carpinteria", "pintura", "otros"];
const aFecha = (s) => (s ? new Date(`${String(s).slice(0, 10)}T12:00:00.000Z`) : null);
const MEDIOS_VENTA = ["instagram", "mercado_libre", "whatsapp", "nube", "otro"]; // mismos que el formulario de ventas
const TIPOS_MOVIMIENTO = ["egreso", "ingreso"];

const diasAtras = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

// Entidades que cada herramienta de escritura afecta (para refrescar el front).
export const ENTIDAD_POR_TOOL = {
  crearTarea: "tarea",
  completarTarea: "tarea",
  editarTarea: "tarea",
  borrarTarea: "tarea",
  registrarCobro: "venta",
  marcarDespachada: "venta",
  crearVenta: "venta",
  crearProducto: "producto",
  agregarListaCompra: "compra",
  registrarMovimiento: "caja",
};

const fetchJson = async (url, ms = 6000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    return await res.json();
  } finally {
    clearTimeout(t);
  }
};

// ---------- Declaraciones (formato Anthropic: name, description, input_schema en JSON Schema) ----------
export const toolDeclarations = [
  {
    name: "getMetricasNegocio",
    description:
      "Métricas de ventas del negocio en un período: facturación total, cantidad de ventas, ticket promedio, saldo pendiente de cobro y entregas vencidas.",
    input_schema: {
      type: "object",
      properties: {
        dias: { type: "number", description: "Cantidad de días hacia atrás. Default 30." },
      },
    },
  },
  {
    name: "getEntregasProximas",
    description:
      "Lista de ventas no despachadas: las vencidas y las que vencen dentro de N días. Útil para saber qué hay que entregar.",
    input_schema: {
      type: "object",
      properties: {
        dias: { type: "number", description: "Ventana de próximos días. Default 7." },
      },
    },
  },
  {
    name: "buscarProducto",
    description:
      "Busca productos del catálogo por nombre o modelo y devuelve precio de venta, costo y precio de la planilla, y stock.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Nombre o parte del nombre/modelo del producto." },
      },
      required: ["texto"],
    },
  },
  {
    name: "getMateriasBajoStock",
    description:
      "Lista las materias primas con stock bajo (por debajo o igual a un umbral). Útil para saber qué hay que reponer o comprar.",
    input_schema: {
      type: "object",
      properties: {
        umbral: { type: "number", description: "Stock máximo para considerar 'bajo'. Default 5." },
      },
    },
  },
  {
    name: "getMargenProductos",
    description:
      "Productos ordenados por margen de ganancia (precio final menos costo de la planilla). Útil para saber qué conviene vender o empujar.",
    input_schema: {
      type: "object",
      properties: {
        limite: { type: "number", description: "Cuántos productos devolver. Default 5." },
      },
    },
  },
  {
    name: "compararVentas",
    description:
      "Compara la facturación y cantidad de ventas del mes actual contra el mes anterior, con la variación porcentual.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "getClima",
    description: "Clima actual de una ciudad: temperatura, sensación térmica, viento y estado.",
    input_schema: {
      type: "object",
      properties: {
        ciudad: { type: "string", description: "Nombre de la ciudad. Ej: 'Buenos Aires'." },
      },
      required: ["ciudad"],
    },
  },
  {
    name: "getDolar",
    description: "Cotización actual del dólar en Argentina (oficial y blue), compra y venta.",
    input_schema: { type: "object", properties: {} },
  },
  // Búsqueda web nativa de Claude (herramienta de servidor: la ejecuta Anthropic,
  // no pasa por executeTool). Reemplaza al viejo buscarWeb con grounding de Google.
  // IMPORTANTE: SOLO para el asistente interno. El asistente público del bot
  // (asistentePublico / herramientasPublicas) NUNCA debe incluir búsqueda web.
  { type: "web_search_20250305", name: "web_search", max_uses: 3 },
  {
    name: "crearTarea",
    description:
      "Crea una tarea / recordatorio en la app. Usalo cuando el usuario pida agendar, recordar o anotar algo para hacer.",
    input_schema: {
      type: "object",
      properties: {
        titulo: { type: "string", description: "Qué hay que hacer." },
        prioridad: { type: "string", enum: PRIORIDADES, description: "Prioridad (default media)." },
        fecha: { type: "string", description: "Fecha de vencimiento YYYY-MM-DD (opcional)." },
        notas: { type: "string", description: "Detalles adicionales (opcional)." },
      },
      required: ["titulo"],
    },
  },
  {
    name: "completarTarea",
    description:
      "Marca una tarea existente como hecha. Buscá la tarea por su título o parte de él.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Título o parte del título de la tarea a completar." },
        id: { type: "string", description: "ID exacto de uno de los candidatos que devolvió esta herramienta cuando hubo varias coincidencias (opcional; si viene, manda sobre el texto)." },
      },
      required: ["texto"],
    },
  },
  {
    name: "editarTarea",
    description:
      "Edita una tarea existente (cambiar fecha de vencimiento, prioridad, notas o título). Buscá la tarea por su título actual.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Título o parte del título de la tarea a editar." },
        id: { type: "string", description: "ID exacto de uno de los candidatos que devolvió esta herramienta cuando hubo varias coincidencias (opcional; si viene, manda sobre el texto)." },
        titulo: { type: "string", description: "Nuevo título (opcional)." },
        fecha: { type: "string", description: "Nueva fecha de vencimiento YYYY-MM-DD (opcional)." },
        prioridad: { type: "string", enum: PRIORIDADES, description: "Nueva prioridad (opcional)." },
        notas: { type: "string", description: "Nuevas notas (opcional)." },
      },
      required: ["texto"],
    },
  },
  {
    name: "borrarTarea",
    description:
      "Elimina una tarea existente. ACCIÓN DESTRUCTIVA: confirmá con el usuario antes de usarla.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Título o parte del título de la tarea a eliminar." },
        id: { type: "string", description: "ID exacto de uno de los candidatos que devolvió esta herramienta cuando hubo varias coincidencias (opcional; si viene, manda sobre el texto)." },
      },
      required: ["texto"],
    },
  },
  {
    name: "registrarCobro",
    description:
      "Registra un cobro (pago parcial o total) sobre una venta con saldo pendiente. Resta el monto al saldo. Buscá la venta por nombre del cliente.",
    input_schema: {
      type: "object",
      properties: {
        cliente: { type: "string", description: "Nombre del cliente de la venta." },
        id: { type: "string", description: "ID exacto de uno de los candidatos que devolvió esta herramienta cuando hubo varias coincidencias (opcional; si viene, manda sobre el texto)." },
        monto: { type: "number", description: "Monto cobrado." },
        producto: { type: "string", description: "Producto, para desambiguar si hay varias ventas (opcional)." },
      },
      required: ["cliente", "monto"],
    },
  },
  {
    name: "marcarDespachada",
    description:
      "Marca una venta como despachada/entregada (pone el saldo en 0). Buscá la venta por nombre del cliente.",
    input_schema: {
      type: "object",
      properties: {
        cliente: { type: "string", description: "Nombre del cliente de la venta." },
        id: { type: "string", description: "ID exacto de uno de los candidatos que devolvió esta herramienta cuando hubo varias coincidencias (opcional; si viene, manda sobre el texto)." },
        producto: { type: "string", description: "Producto, para desambiguar (opcional)." },
      },
      required: ["cliente"],
    },
  },
  {
    name: "crearVenta",
    description:
      "Registra una venta nueva. Si el producto está en el catálogo, usá productoTexto para tomar su precio; si no, indicá precio (precio unitario manual). ACCIÓN IMPORTANTE: confirmá los datos con el usuario antes de crearla.",
    input_schema: {
      type: "object",
      properties: {
        cliente: { type: "string", description: "Nombre del cliente." },
        productoTexto: { type: "string", description: "Nombre del producto del catálogo (opcional)." },
        cantidad: { type: "number", description: "Cantidad. Default 1." },
        precio: { type: "number", description: "Precio unitario manual (si el producto NO está en catálogo)." },
        medio: { type: "string", enum: MEDIOS_VENTA, description: "Medio de venta (default otro)." },
        // Sin ñ: la API de Claude solo acepta [a-zA-Z0-9_.-] en los nombres de parámetros.
        sena: { type: "number", description: "Seña/adelanto cobrado (opcional)." },
        fechaLimite: { type: "string", description: "Fecha de entrega YYYY-MM-DD (opcional)." },
        descripcion: { type: "string", description: "Detalle de la venta (opcional)." },
      },
      required: ["cliente"],
    },
  },
  {
    name: "crearProducto",
    description:
      "Crea un producto en el catálogo. ACCIÓN IMPORTANTE: confirmá los datos con el usuario antes de crearlo.",
    input_schema: {
      type: "object",
      properties: {
        nombre: { type: "string", description: "Nombre del producto." },
        catalogo: { type: "string", description: "Categoría/catálogo (ej: Muebles, Sillas)." },
        modelo: { type: "string", description: "Modelo del producto." },
        precio: { type: "number", description: "Precio de venta." },
        stock: { type: "number", description: "Stock inicial (opcional, default 0)." },
        descripcion: { type: "string", description: "Descripción (opcional)." },
      },
      required: ["nombre", "catalogo", "modelo", "precio"],
    },
  },
  {
    name: "agregarListaCompra",
    description:
      "Agrega un ítem a la lista de compras. Usalo cuando el usuario pida anotar algo para comprar.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Qué comprar." },
        cantidad: { type: "number", description: "Cantidad. Default 1." },
        seccion: { type: "string", enum: SECCIONES_COMPRA, description: "Sección de la lista (default otros)." },
        precio: { type: "number", description: "Precio estimado unitario (opcional)." },
      },
      required: ["texto"],
    },
  },
  {
    name: "registrarMovimiento",
    description:
      "Registra un gasto (egreso) o un ingreso de dinero en la Caja. Usalo cuando el usuario cuente que pagó/gastó algo o que entró plata que no es cobro de una venta (para cobros de ventas usá registrarCobro).",
    input_schema: {
      type: "object",
      properties: {
        tipo: { type: "string", enum: TIPOS_MOVIMIENTO, description: "egreso (gasto) o ingreso." },
        monto: { type: "number", description: "Monto en pesos." },
        // enum de cuenta y categoria: se completa con los datos de la base en getToolDeclarations.
        categoria: { type: "string", description: "Categoría del movimiento, del mismo tipo (egreso/ingreso) (opcional)." },
        cuenta: { type: "string", description: "Cuenta de la Caja (opcional; default Efectivo)." },
        descripcion: { type: "string", description: "Detalle breve del movimiento." },
        fecha: { type: "string", description: "Fecha YYYY-MM-DD (opcional, default hoy)." },
        socio: { type: "string", description: "Solo para retiros de socios (categoría Retiros de socios): quién retiró la plata, ej: Marcos o Sebi." },
      },
      required: ["tipo", "monto"],
    },
  },
  {
    name: "consultarCaja",
    description:
      "Devuelve el saldo de cada cuenta de la Caja (efectivo, billeteras) y el resumen de ingresos, egresos y gastos por categoría de un período (default: mes actual).",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "Fecha desde YYYY-MM-DD (opcional)." },
        hasta: { type: "string", description: "Fecha hasta YYYY-MM-DD (opcional)." },
      },
    },
  },
];

// Declaraciones con los enum que dependen de la base (cuentas y categorías de la
// Caja): se arman en cada consulta para que reflejen lo que cargó el usuario.
// Si la base falla, se devuelven las declaraciones estáticas (sin esos enum).
export const getToolDeclarations = async () => {
  try {
    const [{ cuentas }, categorias] = await Promise.all([
      cajaService.listarCuentas(),
      cajaService.listarCategorias(),
    ]);
    const nombresUnicos = (lista) => [...new Set(lista.map((x) => x?.nombre).filter(Boolean))];
    // Fuera del enum las cuentas que se importan solas (integración activa, ej:
    // Mercado Pago sincronizado): cargarlas a mano duplicaría movimientos.
    // listarCuentas ya devuelve integracion: null si la sincronización está pausada,
    // y en ese caso la cuenta es manual y sí se ofrece.
    const nombresCuentas = nombresUnicos((cuentas || []).filter((c) => !c.integracion));
    const nombresCategorias = nombresUnicos(categorias || []);

    return toolDeclarations.map((tool) => {
      if (tool.name !== "registrarMovimiento") return tool;
      const props = { ...tool.input_schema.properties };
      if (nombresCuentas.length) props.cuenta = { ...props.cuenta, enum: nombresCuentas };
      if (nombresCategorias.length) props.categoria = { ...props.categoria, enum: nombresCategorias };
      return { ...tool, input_schema: { ...tool.input_schema, properties: props } };
    });
  } catch {
    return toolDeclarations;
  }
};

// ---------- Lecturas / análisis ----------
const getMetricasNegocio = async ({ dias } = {}) => {
  const n = Number.isFinite(Number(dias)) && Number(dias) > 0 ? Number(dias) : 30;
  const [agg, pend, vencidas] = await Promise.all([
    VentasModel.aggregate([
      { $match: { fecha: { $gte: diasAtras(n) } } },
      { $group: { _id: null, total: { $sum: "$valorTotal" }, count: { $sum: 1 } } },
    ]),
    VentasModel.aggregate([
      { $match: { restan: { $gt: 0 } } },
      { $group: { _id: null, total: { $sum: "$restan" }, count: { $sum: 1 } } },
    ]),
    VentasModel.countDocuments({ estado: { $ne: "despachada" }, fechaLimite: { $lt: new Date(), $ne: null } }),
  ]);
  const a = agg[0] || {};
  const p = pend[0] || {};
  return {
    periodoDias: n,
    facturacion: a.total || 0,
    cantidadVentas: a.count || 0,
    ticketPromedio: a.count ? Math.round((a.total || 0) / a.count) : 0,
    saldoPendiente: p.total || 0,
    ventasConSaldo: p.count || 0,
    entregasVencidas: vencidas || 0,
    moneda: "ARS",
  };
};

const getEntregasProximas = async ({ dias } = {}) => {
  const n = Number.isFinite(Number(dias)) && Number(dias) > 0 ? Number(dias) : 7;
  const now = new Date();
  const hasta = new Date(now.getTime() + n * 24 * 60 * 60 * 1000);
  const docs = await VentasModel.find({
    estado: { $ne: "despachada" },
    fechaLimite: { $ne: null, $lte: hasta },
  })
    .sort({ fechaLimite: 1 })
    .limit(30)
    .lean();
  return {
    items: docs.map((d) => ({
      producto: d.productoNombre || "Producto",
      cliente: typeof d.cliente === "string" ? d.cliente : d.cliente?.nombre || "",
      fechaLimite: d.fechaLimite,
      vencida: new Date(d.fechaLimite) < now,
    })),
  };
};

const buscarProducto = async ({ texto } = {}) => {
  // Sin acentos ni mayúsculas, todas las palabras en cualquier orden, en nombre o modelo.
  const filtro = filtroBusqueda(texto, ["nombre", "modelo"]);
  if (!filtro) return { error: "Falta el texto de búsqueda" };
  const docs = await ProductoModel.find(filtro)
    .limit(5)
    .populate("planillaCosto", "nombre precioFinal costoTotal")
    .lean();
  if (!docs.length) {
    return {
      items: [],
      pista: `No hubo coincidencias para "${texto}". Ofrecé ver el catálogo o preguntá el producto de otra forma (otro nombre, modelo o menos palabras). No inventes productos ni precios.`,
    };
  }
  return {
    items: docs.map((d) => ({
      nombre: `${d.nombre || ""} ${d.modelo || ""}`.trim(),
      precioVenta: d.precio,
      stock: d.stock,
      ...(d.variantes?.length ? { stockPorVariante: d.variantes.map((v) => ({ variante: v.nombre, stock: v.stock })) } : {}),
      costoPlanilla: d.planillaCosto?.costoTotal ?? null,
      precioPlanilla: d.planillaCosto?.precioFinal ?? null,
    })),
  };
};

const getMateriasBajoStock = async ({ umbral } = {}) => {
  const max = Number.isFinite(Number(umbral)) ? Number(umbral) : 5;
  const docs = await MateriaPrimaModel.find({ stock: { $lte: max } })
    .sort({ stock: 1 })
    .limit(30)
    .lean();
  return {
    umbral: max,
    items: docs.map((d) => ({
      nombre: d.nombre,
      categoria: d.categoria,
      stock: d.stock,
      unidad: d.unidad,
    })),
  };
};

const getMargenProductos = async ({ limite } = {}) => {
  const n = Number.isFinite(Number(limite)) && Number(limite) > 0 ? Number(limite) : 5;
  const docs = await ProductoModel.find({})
    .populate("planillaCosto", "precioFinal costoTotal")
    .lean();
  const items = docs
    .map((d) => {
      const precio = Number(d.planillaCosto?.precioFinal ?? d.precio ?? 0);
      const costo = Number(d.planillaCosto?.costoTotal ?? 0);
      const margen = precio - costo;
      return {
        nombre: `${d.nombre || ""} ${d.modelo || ""}`.trim(),
        precio,
        costo,
        margen,
        margenPct: precio > 0 ? Math.round((margen / precio) * 100) : null,
      };
    })
    .filter((x) => x.costo > 0)
    .sort((a, b) => b.margen - a.margen)
    .slice(0, n);
  return { items };
};

const compararVentas = async () => {
  const now = new Date();
  const inicioMes = new Date(now.getFullYear(), now.getMonth(), 1);
  const inicioMesPrev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const sumar = async (desde, hasta) => {
    const agg = await VentasModel.aggregate([
      { $match: { fecha: { $gte: desde, $lt: hasta } } },
      { $group: { _id: null, total: { $sum: "$valorTotal" }, count: { $sum: 1 } } },
    ]);
    return { total: agg[0]?.total || 0, count: agg[0]?.count || 0 };
  };
  const [actual, anterior] = await Promise.all([
    sumar(inicioMes, now),
    sumar(inicioMesPrev, inicioMes),
  ]);
  const variacionPct =
    anterior.total > 0
      ? Math.round(((actual.total - anterior.total) / anterior.total) * 100)
      : null;
  return { mesActual: actual, mesAnterior: anterior, variacionPct, moneda: "ARS" };
};

const WMO = {
  0: "Despejado",
  1: "Mayormente despejado",
  2: "Parcialmente nublado",
  3: "Nublado",
  45: "Niebla",
  48: "Niebla con escarcha",
  51: "Llovizna leve",
  53: "Llovizna",
  55: "Llovizna intensa",
  61: "Lluvia leve",
  63: "Lluvia",
  65: "Lluvia fuerte",
  71: "Nieve leve",
  73: "Nieve",
  75: "Nieve fuerte",
  80: "Chubascos",
  81: "Chubascos fuertes",
  82: "Chubascos violentos",
  95: "Tormenta",
  96: "Tormenta con granizo",
  99: "Tormenta fuerte con granizo",
};

const getClima = async ({ ciudad } = {}) => {
  if (!ciudad) return { error: "Falta la ciudad" };
  const geo = await fetchJson(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(ciudad)}&count=1&language=es&format=json`
  );
  const loc = geo?.results?.[0];
  if (!loc) return { error: `No encontré la ciudad "${ciudad}"` };
  const f = await fetchJson(
    `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m`
  );
  const c = f?.current || {};
  return {
    ciudad: `${loc.name}${loc.admin1 ? ", " + loc.admin1 : ""}${loc.country ? ", " + loc.country : ""}`,
    temperaturaC: c.temperature_2m ?? null,
    sensacionC: c.apparent_temperature ?? null,
    vientoKmh: c.wind_speed_10m ?? null,
    estado: WMO[c.weather_code] ?? "Desconocido",
  };
};

const getDolar = async () => {
  const data = await fetchJson("https://dolarapi.com/v1/dolares");
  if (!Array.isArray(data)) return { error: "No pude obtener la cotización" };
  const pick = (casa) => data.find((d) => d.casa === casa);
  const oficial = pick("oficial");
  const blue = pick("blue");
  return {
    oficial: oficial ? { compra: oficial.compra, venta: oficial.venta } : null,
    blue: blue ? { compra: blue.compra, venta: blue.venta } : null,
    fecha: oficial?.fechaActualizacion || blue?.fechaActualizacion || null,
  };
};

// ---------- Acciones: Tareas ----------
const crearTarea = async ({ titulo, prioridad, fecha, notas } = {}, ctx = {}) => {
  if (!ctx.userId) return { error: "No se pudo identificar al usuario" };
  if (!titulo) return { error: "Falta el título de la tarea" };
  const tarea = await TareasModel.create({
    title: titulo,
    notes: notas || "",
    priority: PRIORIDADES.includes(prioridad) ? prioridad : "media",
    dueDate: aFecha(fecha),
    tags: [],
    createdBy: ctx.userId,
    updatedBy: ctx.userId,
  });
  return { ok: true, id: String(tarea._id), titulo: tarea.title, vence: tarea.dueDate };
};

// ---------- Resolución de UN documento para las acciones ----------
// Las búsquedas por texto ignoran acentos y mayúsculas y piden todas las palabras
// en cualquier orden ("llamar corralon" encuentra "Llamar al corralón").
// Las acciones solo se ejecutan si hay exactamente una coincidencia. Si hay
// varias, no se elige ninguna: se devuelven los candidatos para que el asistente
// pregunte cuál es y vuelva a llamar con el id elegido.
const MAX_CANDIDATOS = 5;

const buscarUnico = async (Model, filtro, orden) => {
  const docs = await Model.find(filtro).sort(orden).limit(MAX_CANDIDATOS + 1);
  if (docs.length === 1) return { doc: docs[0] };
  return { doc: null, candidatos: docs.slice(0, MAX_CANDIDATOS), hayMas: docs.length > MAX_CANDIDATOS };
};

const respuestaAmbigua = (candidatos, hayMas, aCandidato, que) => ({
  ambiguo: true,
  mensaje:
    `Hay ${hayMas ? `más de ${MAX_CANDIDATOS}` : candidatos.length} ${que} que coinciden. No ejecuté nada: ` +
    "mostrale los candidatos al usuario, preguntale cuál es y volvé a llamar a la herramienta con el id elegido.",
  candidatos: candidatos.map(aCandidato),
});

// Filtro por id (si viene, manda) o por texto en los campos indicados.
const filtroPorIdOTexto = (id, textos) => {
  if (id) return isValidObjectId(id) ? { _id: id } : null;
  const partes = textos.filter(([t]) => t).map(([t, campos]) => filtroBusqueda(t, campos));
  if (!partes.length || partes.some((p) => !p)) return null;
  return { $and: partes.flatMap((p) => p.$and) };
};

// ---------- Tareas ----------
const aCandidatoTarea = (t) => ({
  id: String(t._id),
  titulo: t.title,
  estado: t.status,
  prioridad: t.priority,
  vence: t.dueDate ?? null,
});

const resolverTarea = async ({ texto, id }, soloPendientes = false) => {
  const filtro = texto || id ? filtroPorIdOTexto(id, [[texto, ["title"]]]) : null;
  const que = soloPendientes ? "tarea pendiente" : "tarea";
  if (!filtro) return { error: `No encontré una ${que} que coincida con "${id || texto || ""}"` };
  if (soloPendientes) filtro.status = { $ne: "hecho" };
  const { doc, candidatos, hayMas } = await buscarUnico(TareasModel, filtro, { createdAt: -1 });
  if (doc) return { doc };
  if (!candidatos.length) return { error: `No encontré una ${que} que coincida con "${id || texto}"` };
  return { respuesta: respuestaAmbigua(candidatos, hayMas, aCandidatoTarea, soloPendientes ? "tareas pendientes" : "tareas") };
};

const completarTarea = async ({ texto, id } = {}, ctx = {}) => {
  if (!texto && !id) return { error: "Falta indicar qué tarea completar" };
  const r = await resolverTarea({ texto, id }, true);
  if (!r.doc) return r.respuesta || { error: r.error };
  const tarea = r.doc;
  tarea.status = "hecho";
  tarea.updatedBy = ctx.userId;
  await tarea.save();
  return { ok: true, id: String(tarea._id), titulo: tarea.title };
};

const editarTarea = async ({ texto, id, titulo, fecha, prioridad, notas } = {}, ctx = {}) => {
  if (!texto && !id) return { error: "Falta indicar qué tarea editar" };
  const r = await resolverTarea({ texto, id });
  if (!r.doc) return r.respuesta || { error: r.error };
  const tarea = r.doc;
  if (typeof titulo === "string" && titulo.trim()) tarea.title = titulo.trim();
  if (typeof notas === "string") tarea.notes = notas;
  if (PRIORIDADES.includes(prioridad)) tarea.priority = prioridad;
  if (typeof fecha !== "undefined") tarea.dueDate = aFecha(fecha);
  tarea.updatedBy = ctx.userId;
  await tarea.save();
  return { ok: true, id: String(tarea._id), titulo: tarea.title, vence: tarea.dueDate };
};

const borrarTarea = async ({ texto, id } = {}) => {
  if (!texto && !id) return { error: "Falta indicar qué tarea borrar" };
  const r = await resolverTarea({ texto, id });
  if (!r.doc) return r.respuesta || { error: r.error };
  const tarea = r.doc;
  const titulo = tarea.title;
  await tarea.deleteOne();
  return { ok: true, titulo };
};

// ---------- Acciones: Ventas ----------
const aCandidatoVenta = (v) => ({
  id: String(v._id),
  cliente: v.cliente,
  producto: v.productoNombre || "",
  fecha: v.fecha ?? null,
  saldo: v.restan ?? 0,
  total: v.valorTotal ?? null,
  estado: v.estado,
});

const resolverVenta = async ({ cliente, producto, id, soloConSaldo = false, soloActivas = false }) => {
  const descripcion = soloConSaldo ? "venta con saldo pendiente" : "venta activa";
  const quien = id || [cliente, producto].filter(Boolean).join(" / ");
  const filtro = cliente || id ? filtroPorIdOTexto(id, [[cliente, ["cliente"]], [producto, ["productoNombre"]]]) : null;
  if (!filtro) return { error: `No encontré una ${descripcion} de "${quien}"` };
  if (soloConSaldo) filtro.restan = { $gt: 0 };
  if (soloActivas) filtro.estado = { $nin: ["despachada", "cancelada"] };
  const { doc, candidatos, hayMas } = await buscarUnico(VentasModel, filtro, { fecha: -1 });
  if (doc) return { doc };
  if (!candidatos.length) return { error: `No encontré una ${descripcion} de "${quien}"` };
  return { respuesta: respuestaAmbigua(candidatos, hayMas, aCandidatoVenta, soloConSaldo ? "ventas con saldo" : "ventas activas") };
};

// ---------- Caja ----------
const normalizar = (t = "") =>
  String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

// Busca una cuenta de Caja por nombre aproximado ("mp", "mercadopago", "secundaria").
const cuentaPorNombre = async (texto) => {
  if (!texto) return null;
  const buscado = normalizar(texto).replace(/\s+/g, "");
  const alias = { mp: "mercadopago", secundaria: "cuentasecundaria", caja: "efectivo", cash: "efectivo" };
  const objetivo = alias[buscado] || buscado;
  const { cuentas } = await cajaService.listarCuentas();
  const encontrada = cuentas.find((c) => {
    const nombre = normalizar(c.nombre).replace(/\s+/g, "");
    return nombre === objetivo || nombre.includes(objetivo) || objetivo.includes(nombre);
  });
  return encontrada ? String(encontrada._id) : null;
};

const registrarMovimiento = async ({ tipo, monto, categoria, cuenta, descripcion, fecha, socio } = {}, ctx = {}) => {
  const tipoMov = tipo === "ingreso" ? "ingreso" : "egreso";
  const m = Number(monto);
  if (!Number.isFinite(m) || m <= 0) return { error: "El monto debe ser mayor a cero" };

  const { cuentas } = await cajaService.listarCuentas();
  let cuentaId = await cuentaPorNombre(cuenta);
  if (cuenta && !cuentaId) {
    return { error: "No encontré la cuenta \"" + cuenta + "\". Cuentas: " + cuentas.map((c) => c.nombre).join(", ") };
  }
  if (!cuentaId) {
    const efectivo = cuentas.find((c) => !c.esDigital) || cuentas[0];
    cuentaId = efectivo ? String(efectivo._id) : null;
  }
  if (!cuentaId) return { error: "No hay cuentas en la Caja" };
  if (cuentas.find((c) => String(c._id) === String(cuentaId))?.integracion === "mercadopago") {
    return { error: "Los movimientos de Mercado Pago se importan solos: no se cargan a mano. Usá Efectivo." };
  }

  const categorias = await cajaService.listarCategorias();
  const delTipo = categorias.filter((c) => c.tipo === tipoMov);
  let cat = null;
  if (categoria) {
    const buscada = normalizar(categoria);
    cat =
      delTipo.find((c) => normalizar(c.nombre) === buscada) ||
      delTipo.find((c) => normalizar(c.nombre).includes(buscada) || buscada.includes(normalizar(c.nombre))) ||
      null;
  }
  // Si nombra a un socio, es un retiro de socio.
  if (socio && tipoMov === "egreso") cat = delTipo.find((c) => c.clave === "retiros") || cat;
  if (!cat) {
    const porDefecto = tipoMov === "egreso" ? "otros gastos" : "otros ingresos";
    cat = delTipo.find((c) => normalizar(c.nombre) === porDefecto) || null;
  }

  try {
    const mov = await cajaService.crearMovimiento(
      {
        tipo: tipoMov,
        monto: m,
        cuenta: cuentaId,
        categoria: cat ? String(cat._id) : null,
        descripcion: descripcion || "",
        fecha: fecha ? String(fecha).slice(0, 10) : undefined,
        socio: socio || undefined,
      },
      ctx.userId
    );
    return {
      ok: true,
      tipo: tipoMov,
      monto: mov.monto,
      cuenta: mov.cuenta?.nombre,
      categoria: mov.categoria?.nombre || "Sin categoría",
    };
  } catch (err) {
    return { error: err.message };
  }
};

const consultarCaja = async ({ desde, hasta } = {}) => {
  const r = await cajaService.resumen({ desde, hasta });
  return {
    periodo: r.periodo,
    saldos: r.cuentas.map((c) => ({ cuenta: c.nombre, disponible: c.disponible, aLiberar: c.aLiberar, digital: c.esDigital })),
    totalDisponible: r.totales.disponible,
    totalALiberar: r.totales.aLiberar,
    ingresos: r.ingresos,
    egresos: r.egresos,
    resultado: r.resultado,
    gastosPorCategoria: r.egresosPorCategoria.map((c) => ({ categoria: c.nombre, total: c.total })),
  };
};

const registrarCobro = async ({ cliente, monto, producto, id } = {}, ctx = {}) => {
  if (!cliente && !id) return { error: "Falta el cliente" };
  const m = Number(monto);
  if (!Number.isFinite(m) || m <= 0) return { error: "El monto debe ser mayor a cero" };
  const r = await resolverVenta({ cliente, producto, id, soloConSaldo: true });
  if (!r.doc) return r.respuesta || { error: r.error };
  const venta = r.doc;
  const cobrado = Math.min(m, venta.restan);
  venta.restan = Math.max(0, venta.restan - m);
  venta.seña = Number(venta.seña || 0) + cobrado;
  venta.updatedBy = ctx.userId;
  await venta.save();
  return {
    ok: true,
    cliente: venta.cliente,
    producto: venta.productoNombre || "",
    cobrado,
    saldoRestante: venta.restan,
  };
};

const marcarDespachada = async ({ cliente, producto, id } = {}, ctx = {}) => {
  if (!cliente && !id) return { error: "Falta el cliente" };
  const r = await resolverVenta({ cliente, producto, id, soloActivas: true });
  if (!r.doc) return r.respuesta || { error: r.error };
  const venta = r.doc;
  venta.estado = "despachada";
  venta.restan = 0;
  venta.updatedBy = ctx.userId;
  await venta.save();
  return { ok: true, cliente: venta.cliente, producto: venta.productoNombre || "" };
};

const crearVenta = async (
  { cliente, productoTexto, cantidad, precio, medio, sena, fechaLimite, descripcion } = {},
  ctx = {}
) => {
  if (!cliente) return { error: "Falta el nombre del cliente" };

  let productoDoc = null;
  if (productoTexto) {
    const filtro = filtroBusqueda(productoTexto, ["nombre", "modelo"]);
    productoDoc = filtro ? await ProductoModel.findOne(filtro).lean() : null;
  }
  const cant = Number.isFinite(Number(cantidad)) && Number(cantidad) > 0 ? Number(cantidad) : 1;

  if (!productoDoc && !(Number(precio) > 0)) {
    return {
      error:
        "No encontré el producto en el catálogo. Indicá un precio unitario (precio) para registrar la venta manual.",
    };
  }

  try {
    const venta = await ventasService.createVenta(
      {
        cliente,
        medio: medio || "otro",
        productoId: productoDoc?._id || null,
        productoNombre: productoDoc ? `${productoDoc.nombre || ""} ${productoDoc.modelo || ""}`.trim() : productoTexto || "",
        cantidad: cant,
        precioManual: productoDoc ? null : Number(precio),
        seña: Number(sena) > 0 ? Number(sena) : 0,
        fechaLimite: aFecha(fechaLimite),
        descripcion: descripcion || "",
      },
      ctx.userId
    );
    return {
      ok: true,
      id: String(venta._id),
      cliente: venta.cliente,
      producto: venta.productoNombre || "",
      total: venta.valorTotal,
      saldo: venta.restan,
    };
  } catch (err) {
    return { error: err.message };
  }
};

// ---------- Acciones: Productos ----------
const crearProducto = async ({ nombre, catalogo, modelo, precio, stock, descripcion } = {}) => {
  if (!nombre || !catalogo || !modelo) return { error: "Faltan datos: nombre, catálogo y modelo son obligatorios" };
  if (!(Number(precio) > 0)) return { error: "El precio debe ser mayor a cero" };
  try {
    const prod = await ProductoModel.create({
      nombre,
      catalogo,
      modelo,
      precio: Number(precio),
      stock: Number.isFinite(Number(stock)) ? Number(stock) : 0,
      descripcion: descripcion || "",
    });
    return { ok: true, id: String(prod._id), nombre: prod.nombre, precio: prod.precio };
  } catch (err) {
    return { error: err.message };
  }
};

// ---------- Acciones: Lista de compras ----------
const agregarListaCompra = async ({ texto, cantidad, seccion, precio } = {}) => {
  if (!texto) return { error: "Falta indicar qué comprar" };
  const sec = SECCIONES_COMPRA.includes(seccion) ? seccion : "otros";
  const lista = await listaCompraService.getListaCompra();
  const item = {
    id: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    categoria: "",
    tipo: "",
    medida: "",
    espesor: "",
    materiaId: "",
    nombreMadera: "",
    cantidad: String(Number.isFinite(Number(cantidad)) && Number(cantidad) > 0 ? Number(cantidad) : 1),
    descripcion: "",
    detalle: "",
    precioOverride: null,
    esPersonalizado: true,
    nombrePersonalizado: texto,
    valorPersonalizado: Number(precio) > 0 ? Number(precio) : 0,
  };
  const sectionItems = { ...lista.sectionItems };
  sectionItems[sec] = [...(sectionItems[sec] || []), item];
  await listaCompraService.updateListaCompra({
    sectionItems,
    efectivoDisponible: lista.efectivoDisponible,
    dineroDigital: lista.dineroDigital,
  });
  return { ok: true, item: texto, seccion: sec, cantidad: item.cantidad };
};

// ---------- Dispatcher ----------
export const executeTool = async (name, args = {}, ctx = {}) => {
  switch (name) {
    case "getMetricasNegocio":
      return getMetricasNegocio(args);
    case "getEntregasProximas":
      return getEntregasProximas(args);
    case "buscarProducto":
      return buscarProducto(args);
    case "getMateriasBajoStock":
      return getMateriasBajoStock(args);
    case "getMargenProductos":
      return getMargenProductos(args);
    case "compararVentas":
      return compararVentas();
    case "getClima":
      return getClima(args);
    case "getDolar":
      return getDolar();
    case "crearTarea":
      return crearTarea(args, ctx);
    case "completarTarea":
      return completarTarea(args, ctx);
    case "editarTarea":
      return editarTarea(args, ctx);
    case "borrarTarea":
      return borrarTarea(args, ctx);
    case "registrarCobro":
      return registrarCobro(args, ctx);
    case "marcarDespachada":
      return marcarDespachada(args, ctx);
    case "crearVenta":
      return crearVenta(args, ctx);
    case "crearProducto":
      return crearProducto(args, ctx);
    case "agregarListaCompra":
      return agregarListaCompra(args);
    case "registrarMovimiento":
      return registrarMovimiento(args, ctx);
    case "consultarCaja":
      return consultarCaja(args);
    default:
      return { error: `Herramienta desconocida: ${name}` };
  }
};
