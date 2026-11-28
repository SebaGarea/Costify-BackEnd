import { ConfiguracionDAOMongo } from "../dao/ConfiguracionDAOMongo.js";
import { SECCIONES_INFO_PUBLICA, CANALES_BOT } from "../dao/models/ConfiguracionSchema.js";

// Campos del bot de ventas dentro de la configuración (solo admin).
export const CAMPOS_BOT = ["infoPublica", "botActivo", "botActivoPorCanal"];

/**
 * Parte pública de la configuración, con defaults completos (documento inexistente o viejo).
 * Es lo único que puede ver el bot: nunca incluye perfilNegocio, costos ni otros datos internos.
 */
export const armarInfoPublica = (config = {}) => {
  const info = config?.infoPublica || {};
  return {
    infoPublica: {
      ...Object.fromEntries(SECCIONES_INFO_PUBLICA.map((s) => [s, info[s] ?? ""])),
      faq: (info.faq || []).map(({ pregunta, respuesta }) => ({ pregunta, respuesta })),
    },
    botActivo: config?.botActivo === true,
    botActivoPorCanal: Object.fromEntries(CANALES_BOT.map((c) => [c, config?.botActivoPorCanal?.[c] === true])),
  };
};

/**
 * Update parcial con rutas ($set "infoPublica.envios", "botActivoPorCanal.whatsapp"…):
 * guardar los textos no pisa los interruptores y prender un canal no toca los demás.
 * La FAQ se reemplaza entera; las preguntas sin pregunta o sin respuesta se descartan.
 * Espera el body ya validado (configuracion.validation.js).
 */
export const armarSetBot = (body = {}) => {
  const set = {};
  const info = body.infoPublica;
  if (info && typeof info === "object") {
    for (const s of SECCIONES_INFO_PUBLICA) {
      if (info[s] !== undefined) set[`infoPublica.${s}`] = String(info[s]).trim();
    }
    if (info.faq !== undefined) {
      set["infoPublica.faq"] = info.faq
        .map((f) => ({ pregunta: String(f.pregunta ?? "").trim(), respuesta: String(f.respuesta ?? "").trim() }))
        .filter((f) => f.pregunta && f.respuesta);
    }
  }
  if (body.botActivo !== undefined) set.botActivo = body.botActivo;
  if (body.botActivoPorCanal && typeof body.botActivoPorCanal === "object") {
    for (const c of CANALES_BOT) {
      if (body.botActivoPorCanal[c] !== undefined) set[`botActivoPorCanal.${c}`] = body.botActivoPorCanal[c];
    }
  }
  return set;
};

/** Configuración sin los campos del bot (para quien no es admin). */
export const sinCamposBot = (config) => {
  if (!config) return config;
  const copia = { ...config };
  for (const campo of CAMPOS_BOT) delete copia[campo];
  return copia;
};

export const configuracionService = {
  get() {
    return ConfiguracionDAOMongo.get();
  },

  update(data) {
    return ConfiguracionDAOMongo.update(data);
  },

  // La usa el bot (A4: infoNegocio) directamente, sin pasar por HTTP.
  async getInfoPublica() {
    return armarInfoPublica(await ConfiguracionDAOMongo.get());
  },

  async aplicarPrecioPinturaATodas(precio) {
    const result = await ConfiguracionDAOMongo.bulkUpdatePrecioPinturaPlantillas(precio);
    return { modificadas: result.modifiedCount };
  },
};
