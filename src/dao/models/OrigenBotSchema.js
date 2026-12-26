import mongoose, { Schema } from "mongoose";

// Anuncios e historias de Instagram desde los que escribieron clientes. Se cargan solos con lo que
// manda Meta; en Costify se les asigna el producto del que hablan.

export const TIPOS_ORIGEN = ["historia", "anuncio"];

const OrigenBotSchema = new Schema(
  {
    clave: { type: String, required: true, unique: true }, // "historia:<id>" | "anuncio:<id>"
    tipo: { type: String, enum: TIPOS_ORIGEN, required: true },
    origenId: { type: String, required: true },
    titulo: { type: String, default: "", maxlength: 300 }, // ad_title (solo anuncios)
    imagenUrl: { type: String, default: null },
    productos: [{ type: Schema.Types.ObjectId, ref: "Producto" }],
    consultas: { type: Number, default: 0 },
    ultimaConsulta: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const OrigenBotModel = mongoose.model("OrigenBot", OrigenBotSchema, "origenesbot");
