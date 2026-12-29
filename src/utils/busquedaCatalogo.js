// Búsqueda tolerante del catálogo para el bot de ventas.
// "kirikan", "kiri khan", "Kiri-Khan" y "KIRIKHAN" son lo mismo; "maderas duras" y "mix maderas duras" también.
//
// Normaliza (minúsculas, sin tildes, guiones y signos como espacios, sin la letra h), separa en palabras
// y compara cada palabra del cliente con las del producto: exacta, prefijo, pegada ("kirikan" dentro de
// "kiri kan") o con una letra de diferencia. Es lógica pura: no toca la base.

const MAX_LARGO = 100;
const MAX_PALABRAS = 6;
const UMBRAL_COINCIDENCIA = 0.7;

/** "Kiri-Khan" → "kiri kan". Sin tildes, sin signos y sin h (muda en español; "khan" ≈ "kan"). */
export const normalizar = (texto) =>
  String(texto ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/h/g, "")
    .replace(/\s+/g, " ")
    .trim();

// Plural → singular simple: "sillas" → "silla", "sillones" → "sillon", "maderas" → "madera".
export const singular = (palabra) => {
  if (palabra.length <= 4 || !palabra.endsWith("s")) return palabra;
  if (palabra.endsWith("es") && !"aeiou".includes(palabra.at(-3))) return palabra.slice(0, -2);
  return palabra.slice(0, -1);
};

// Palabras que no ayudan a buscar. Se pasan por normalizar() para que coincidan con las del texto.
const PALABRAS_VACIAS = new Set(
  [
    "de", "del", "la", "las", "el", "los", "un", "una", "unos", "unas", "con", "sin", "para", "por", "en", "al",
    "que", "y", "o", "me", "te", "tenes", "tienen", "tenian", "hay", "precio", "precios", "valor", "cuanto", "cuesta",
    "sale", "costo", "quiero", "queria", "quisiera", "consulta", "info", "informacion", "hola", "buenas", "buen", "dia",
    "tarde", "noche", "gracias", "favor", "mix", "mezcla", "su", "tu", "mi", "es", "son", "a", "ver", "saber",
  ].map(normalizar)
);

/** Palabras de búsqueda: normalizadas, sin las vacías, en singular, hasta MAX_PALABRAS. */
export const palabrasDeBusqueda = (texto) =>
  normalizar(String(texto ?? "").slice(0, MAX_LARGO))
    .split(" ")
    .filter((p) => p.length >= 2 && !PALABRAS_VACIAS.has(p))
    .map(singular)
    .slice(0, MAX_PALABRAS);

/** Distancia de edición, cortando en cuanto supera `tope` (devuelve tope + 1). */
export const distancia = (a, b, tope = 2) => {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > tope) return tope + 1;
  let previa = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const actual = [i];
    let minimo = i;
    for (let j = 1; j <= b.length; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      actual[j] = Math.min(previa[j] + 1, actual[j - 1] + 1, previa[j - 1] + costo);
      if (actual[j] < minimo) minimo = actual[j];
    }
    if (minimo > tope) return tope + 1;
    previa = actual;
  }
  return previa[b.length];
};

const toleranciaDe = (palabra) => (palabra.length >= 8 ? 2 : palabra.length >= 4 ? 1 : 0);

/** Qué tan bien coincide una palabra del cliente con el texto de un producto (0 a 1). */
const similitud = (palabra, { palabras, pegado, inicios, fines }) => {
  if (palabras.includes(palabra)) return 1;
  let mejor = 0;
  if (palabra.length >= 3 && palabras.some((d) => d.startsWith(palabra))) mejor = 0.9;
  // "kirikan" escrito pegado contra "kiri kan": tiene que empezar y terminar en límite de palabra,
  // si no "sillon" coincidiría con "silla|nordica" (la ventana "sillan" cruza dos palabras).
  const enLimites = (desde, largo) => inicios.has(desde) && fines.has(desde + largo);
  if (palabra.length >= 5) {
    for (let i = pegado.indexOf(palabra); i !== -1; i = pegado.indexOf(palabra, i + 1)) {
      if (enLimites(i, palabra.length)) {
        mejor = Math.max(mejor, 0.95);
        break;
      }
    }
  }
  if (mejor) return mejor;

  const tolerancia = toleranciaDe(palabra);
  if (!tolerancia) return 0;
  for (const d of palabras) {
    const dist = distancia(palabra, d, tolerancia);
    if (dist <= tolerancia) mejor = Math.max(mejor, dist === 1 ? 0.8 : 0.72);
  }
  // Con una letra mal escrita en una palabra pegada ("kirykan" ≈ "kirikan").
  if (!mejor && palabra.length >= 6) {
    for (let largo = palabra.length - 1; largo <= palabra.length + 1 && !mejor; largo++) {
      for (let i = 0; i + largo <= pegado.length; i++) {
        if (enLimites(i, largo) && distancia(palabra, pegado.slice(i, i + largo), 1) <= 1) {
          mejor = 0.75;
          break;
        }
      }
    }
  }
  return mejor;
};

/** Palabras del catálogo de un producto, sin las vacías y en singular ("Mesa de arrime" → mesa, arrime). */
const palabrasCatalogo = (p) =>
  normalizar(p.catalogo)
    .split(" ")
    .filter((w) => w && !PALABRAS_VACIAS.has(w))
    .map(singular);

// Las mesas elevables también son mesas ratonas para el cliente, aunque en Costify sean otra categoría:
// quien busca "mesa ratona" tiene que ver las dos. Solo afecta a la búsqueda del bot.
const esElevable = (producto) => {
  const cat = palabrasCatalogo(producto);
  return cat.includes("mesa") && cat.includes("elevable");
};

/** Campos de un producto donde se busca: nombre, modelo, variante (madera), catálogo y opciones. */
export const textoBuscable = (producto = {}) => {
  const opciones = (Array.isArray(producto.variantes) ? producto.variantes : []).map((v) => v?.nombre);
  const texto = [producto.nombre, producto.modelo, producto.variante, producto.catalogo, ...opciones]
    .filter(Boolean)
    .join(" ");
  const palabras = normalizar(texto)
    .split(" ")
    .filter((p) => p && !PALABRAS_VACIAS.has(p))
    .map(singular);
  if (esElevable(producto)) palabras.push("ratona");
  const inicios = new Set();
  const fines = new Set();
  let posicion = 0;
  for (const p of palabras) {
    inicios.add(posicion);
    posicion += p.length;
    fines.add(posicion);
  }
  return { palabras, pegado: palabras.join(""), inicios, fines };
};

const claveFamilia = (p) => normalizar(p.modelo || p.nombre).replace(/ /g, "");

// "Tipo" de producto para agrupar cuando hay demasiados resultados: su catálogo ("mesa de arrime", "mesa elevable").
const claveCatalogo = (p) => normalizar(p.catalogo || p.nombre).replace(/ /g, "");

/**
 * ¿El catálogo del producto está dentro de lo que se buscó? ("mesa" y "mesa de comedor" ↔ catálogo "mesa";
 * "mesa" no coincide con el catálogo "mesa de arrime", que además pide "arrime").
 */
const catalogoEsLoBuscado = (producto, palabras) => {
  const cat = palabrasCatalogo(producto);
  return cat.length > 0 && cat.every((w) => palabras.includes(w));
};

/**
 * Busca en una lista liviana de productos ({_id, nombre, modelo, variante, catalogo, variantes}).
 * - Si algún producto coincide con todas las palabras: devuelve esos, mejores primero.
 * - Si no, y hay coincidencia con parte de las palabras: devuelve esos y TODA su familia (mismo modelo),
 *   para que el cliente elija la variante, y marca `parcial` con las palabras que no encontró.
 * - Más coincidencias que `max`: se agrupan por tipo (catálogo) y se avisa con `hayMas`/`total`/`masDelMismoTipo`.
 * - Las mesas elevables cuentan como ratonas; si salen de las dos, avisa con `ratonaYElevable`.
 * @returns {null | {ids: string[], parcial: boolean, noEncontrado: string[], total: number, hayMas: boolean, masDelMismoTipo: Object<string, number>}}  null = no había nada que buscar
 */
export const buscarEnCatalogo = (texto, productos = [], opciones = {}) => {
  const resultado = buscar(texto, productos, opciones);
  if (!resultado) return resultado;
  const palabras = palabrasDeBusqueda(texto);
  if (!palabras.includes("ratona") || palabras.includes("elevable")) return resultado;
  const elegidos = new Set(resultado.ids);
  const visibles = productos.filter((p) => elegidos.has(String(p._id)));
  const hayDeLasDos = visibles.some(esElevable) && visibles.some((p) => !esElevable(p));
  return hayDeLasDos ? { ...resultado, ratonaYElevable: true } : resultado;
};

const buscar = (texto, productos, { max = 12 }) => {
  const palabras = palabrasDeBusqueda(texto);
  if (!palabras.length) return null;

  const evaluados = productos.map((producto) => {
    const buscable = textoBuscable(producto);
    const sims = palabras.map((p) => similitud(p, buscable));
    const coinciden = sims.map((s) => s >= UMBRAL_COINCIDENCIA);
    return {
      producto,
      delCatalogo: catalogoEsLoBuscado(producto, palabras),
      coinciden,
      cantidad: coinciden.filter(Boolean).length,
      puntaje: sims.reduce((acc, s) => acc + (s >= UMBRAL_COINCIDENCIA ? s : 0), 0),
    };
  });

  // Mejor coincidencia primero; con el mismo puntaje, primero los del catálogo que se buscó y recién después el nombre.
  const ordenar = (lista) =>
    [...lista].sort(
      (a, b) =>
        b.puntaje - a.puntaje ||
        Number(b.delCatalogo) - Number(a.delCatalogo) ||
        String(a.producto.nombre).localeCompare(String(b.producto.nombre), "es")
    );
  const aIds = (lista) => lista.slice(0, max).map((e) => String(e.producto._id));

  // Cuando hay más coincidencias que lugares, se agrupan por tipo (catálogo): un representante por tipo, con cuántos
  // más hay de ese tipo. Los del catálogo buscado nunca se agrupan: son justo lo que pidió el cliente.
  const agruparPorTipo = (lista) => {
    const porTipo = new Map();
    const salida = [];
    for (const e of lista) {
      if (e.delCatalogo) {
        salida.push({ e, mas: 0 });
        continue;
      }
      const grupo = porTipo.get(claveCatalogo(e.producto));
      if (grupo) grupo.mas += 1;
      else {
        const nuevo = { e, mas: 0 };
        porTipo.set(claveCatalogo(e.producto), nuevo);
        salida.push(nuevo);
      }
    }
    return salida;
  };

  const completos = evaluados.filter((e) => e.cantidad === palabras.length);
  if (completos.length) {
    const ordenados = ordenar(completos);
    if (ordenados.length <= max) {
      return { ids: aIds(ordenados), parcial: false, noEncontrado: [], total: ordenados.length, hayMas: false, masDelMismoTipo: {} };
    }
    const visibles = agruparPorTipo(ordenados).slice(0, max);
    return {
      ids: visibles.map((g) => String(g.e.producto._id)),
      parcial: false,
      noEncontrado: [],
      total: ordenados.length,
      hayMas: true,
      masDelMismoTipo: Object.fromEntries(visibles.filter((g) => g.mas > 0).map((g) => [String(g.e.producto._id), g.mas])),
    };
  }

  const mejor = Math.max(0, ...evaluados.map((e) => e.cantidad));
  // Una sola palabra sin coincidencia, o menos de la mitad de las palabras: no hay nada razonable que ofrecer.
  if (mejor < 1 || mejor < Math.ceil(palabras.length / 2)) {
    return { ids: [], parcial: false, noEncontrado: palabras, total: 0, hayMas: false, masDelMismoTipo: {} };
  }

  const cercanos = evaluados.filter((e) => e.cantidad === mejor);
  const familias = new Set(cercanos.map((e) => claveFamilia(e.producto)));
  const familia = evaluados.filter((e) => !cercanos.includes(e) && familias.has(claveFamilia(e.producto)));
  const noEncontrado = palabras.filter((_, i) => !cercanos.some((e) => e.coinciden[i]));
  const candidatos = [...ordenar(cercanos), ...ordenar(familia)];
  if (candidatos.length <= max) {
    return { ids: aIds(candidatos), parcial: true, noEncontrado, total: candidatos.length, hayMas: false, masDelMismoTipo: {} };
  }
  // Demasiados para mostrar: igual que arriba, un representante por tipo (los del catálogo buscado no se agrupan).
  const visibles = agruparPorTipo(candidatos).slice(0, max);
  return {
    ids: visibles.map((g) => String(g.e.producto._id)),
    parcial: true,
    noEncontrado,
    total: candidatos.length,
    hayMas: true,
    masDelMismoTipo: Object.fromEntries(visibles.filter((g) => g.mas > 0).map((g) => [String(g.e.producto._id), g.mas])),
  };
};
