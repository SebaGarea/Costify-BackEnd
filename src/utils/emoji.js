/**
 * ¿El texto es solo emojis/símbolos (sin letras ni números)? Así llega una reacción rápida a una historia
 * de Instagram (❤️, 🔥, 😂...). Corto a propósito: un párrafo de emojis no es una reacción.
 */
export const esSoloEmoji = (texto) => {
  const t = String(texto ?? "").trim();
  if (!t || Array.from(t).length > 12) return false;
  if (/[\p{L}\p{N}]/u.test(t)) return false;
  return /\p{Extended_Pictographic}/u.test(t);
};
