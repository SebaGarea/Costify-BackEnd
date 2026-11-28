// Búsqueda de texto tolerante a acentos y mayúsculas, para filtros de Mongo.
// "porton" encuentra "Portón corredizo"; "corredizo porton" también (todas las
// palabras, en cualquier orden). La usan el asistente interno y el bot público.

const MAX_PALABRAS = 8;

// Cada letra base se reemplaza por la clase con sus variantes acentuadas.
const VARIANTES = {
  a: "[aáàäâ]",
  e: "[eéèëê]",
  i: "[iíìïî]",
  o: "[oóòöô]",
  u: "[uúùüû]",
  n: "[nñ]",
};

const ESPECIALES = /[.*+?^${}()|[\]\\/-]/;

// Quita acentos y pasa a minúscula ("Portón" → "porton"; "ñ" → "n").
const sinAcentos = (t) => String(t).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Separa el texto en palabras normalizadas (sin acentos, en minúscula). */
export const palabrasBusqueda = (texto) =>
  sinAcentos(texto ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_PALABRAS);

/** Patrón de una palabra: escapa caracteres especiales y expande las vocales y la n. */
export const patronPalabra = (palabra) =>
  [...sinAcentos(palabra)]
    .map((c) => VARIANTES[c] || (ESPECIALES.test(c) ? `\\${c}` : c))
    .join("");

/** RegExp case-insensitive que encuentra la palabra ignorando acentos. */
export const regexPalabra = (palabra) => new RegExp(patronPalabra(palabra), "i");

/**
 * Filtro de Mongo: el documento tiene que contener TODAS las palabras del texto,
 * cada una en alguno de los campos.
 * @param {string} texto
 * @param {string[]} campos - ej: ["nombre", "modelo"]
 * @returns {object|null} null si el texto no tiene palabras
 */
export const filtroBusqueda = (texto, campos) => {
  const palabras = palabrasBusqueda(texto);
  if (!palabras.length || !campos?.length) return null;
  return {
    $and: palabras.map((p) => {
      const re = regexPalabra(p);
      return { $or: campos.map((campo) => ({ [campo]: re })) };
    }),
  };
};
