import mongoose, { Schema } from "mongoose";

const MateriaPrimaSnapshotSchema = new Schema(
  {
    materiaPrima: { type: Schema.Types.ObjectId, ref: "materias_primas" },
    nombre: { type: String },
    categoria: { type: String },
    categoriaNormalizada: { type: String },
    type: { type: String },
    medida: { type: String },
    espesor: { type: String },
    precio: { type: Number },
    cantidadUtilizada: { type: Number },
    subtotal: { type: Number },
    gananciaIndividual: { type: Number },
    actualizadoEn: { type: Date },
  },
  { _id: false }
);

const VentasSchema = new Schema(
  {
    fecha: { type: Date, default: Date.now },
    fechaLimite: { type: Date, default: null },
    cliente: { type: String, required: true },
    medio: { type: String, required: true },
    producto: {
      type: Schema.Types.ObjectId,
      ref: "Producto", // Referencia al modelo Producto
      required: false,
      default: null,
    },
    productoNombre: {
      type: String,
      required: false,
      default: ""
    },
    plantilla: {
      type: Schema.Types.ObjectId,
      ref: "PlantillaCosto", // Referencia al modelo PlantillaCosto
      required: false, // Puede ser opcional si no siempre hay plantilla asociada
    },
    // Variante vendida (si el producto tiene variantes). varianteNombre queda
    // guardado para mostrarlo aunque después se renombre o se borre la variante.
    variante: { type: Schema.Types.ObjectId, default: null },
    varianteNombre: { type: String, default: "" },
    cantidad: { type: Number, required: true },
    // Venta de un producto que ya estaba hecho: descuenta unidades del stock.
    // descuentaStock = la intención; stockDescontado = cuánto se descontó de verdad
    // (para devolverlo exacto si se cancela, se edita o se borra la venta).
    descuentaStock: { type: Boolean, default: false },
    stockDescontado: { type: Number, default: 0 },
    precioManual: { type: Number, default: null },
    descripcion: { type: String },
    valorEnvio: { type: Number, default: 0 },
    valorTotal: { type: Number, required: true },
    seña: { type: Number, default: 0 },
    restan: { type: Number, required: true },
    precioUnitarioSnapshot: { type: Number, default: 0 },
    snapshotOrigenPrecio: {
      type: String,
      enum: ["catalogo", "manual"],
      default: "manual",
    },
    snapshotRegistradoEn: { type: Date, default: Date.now },
    materiasPrimasSnapshot: {
      type: [MateriaPrimaSnapshotSchema],
      default: [],
    },
    estado: {
      type: String,
      enum: ["pendiente", "en_proceso", "finalizada", "despachada", "cancelada"],
      default: "pendiente",
    },
    enProcesoAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "users", default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: "users", default: null },
  },
  { timestamps: true }
);

// Índices para mejorar rendimiento en ordenamientos y filtros más comunes
VentasSchema.index({ fecha: -1 });
VentasSchema.index({ cliente: 1, fecha: -1, createdAt: -1 });
VentasSchema.index({ estado: 1, fecha: -1, createdAt: -1 });
VentasSchema.index({ createdAt: -1 });
VentasSchema.index({ fechaLimite: 1 });

export const VentasModel = mongoose.model("Ventas", VentasSchema);
