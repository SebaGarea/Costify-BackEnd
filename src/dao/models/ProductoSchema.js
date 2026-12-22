import mongoose from 'mongoose';
const { Schema } = mongoose;

// Variante con stock propio (por ejemplo "Estructura negra"). Si un producto tiene
// variantes, `stock` es la suma de todas (ver src/services/stock.service.js).
const VarianteSchema = new Schema({
  nombre: { type: String, required: true, trim: true },
  stock: { type: Number, default: 0, min: 0 },
});

const ProductoSchema = new Schema({
  nombre: { type: String, required: true },
  descripcion: { type: String },
  planillaCosto: { type: Schema.Types.ObjectId, ref: 'PlantillaCosto', required: false }, // Relación con la planilla de costos (única: ver índice abajo)
  imagenes: [{ type: String }], // URLs de imágenes en la nube
  imagenesPublicIds: [{ type: String }], // Identificadores en Cloudinary para su posterior borrado
  catalogo: { type: String, required: true, set: v => v.toLowerCase() }, // Ej: "Muebles", "Sillas", "Mesas", etc.
  modelo: { type: String, required: true, set: v => v.toLowerCase() }, // Nuevo campo para el modelo
  activo: { type: Boolean, default: true },
  precio: { type: Number, required: true },
  stock:{type:Number, default: 0},
  variantes: { type: [VarianteSchema], default: [] }, // Vacío = el producto usa solo `stock`

  // Bot de ventas. Todos opcionales: los productos que no los tienen siguen funcionando.
  descripcionBot: { type: String, trim: true, default: "" }, // Texto para clientes; vacío = se usa `descripcion`
  diasEntregaConStock: { type: Number, default: 2, min: 0 }, // Con stock: "despacho en X días" (0 o 1 = inmediato)
  diasFabricacion: { type: Number, min: 0 }, // Sin stock: "se fabrica a pedido en Y días"; vacío = no informado
  visibleEnBot: { type: Boolean, default: true }, // Ocultar del bot sin desactivar el producto
  variante: { type: String, trim: true, lowercase: true }, // Madera o terminación ("paraiso", "pino"), para agrupar
}, { timestamps: true });

// Una plantilla pertenece a un solo producto, pero puede haber muchos productos sin plantilla.
// Índice único PARCIAL: solo aplica cuando planillaCosto es un ObjectId (no cuando falta o es null).
// Las bases que tenían el índice único viejo se migran con scripts/migrar-indice-planilla.js.
export const INDICE_PLANILLA = {
  campos: { planillaCosto: 1 },
  opciones: { name: 'planillaCosto_1', unique: true, partialFilterExpression: { planillaCosto: { $type: 'objectId' } } },
};
ProductoSchema.index(INDICE_PLANILLA.campos, INDICE_PLANILLA.opciones);

export const ProductoModel = mongoose.model('Producto', ProductoSchema);


