import mongoose from 'mongoose';
const { Schema } = mongoose;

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
  stock:{type:Number, default: 0} 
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


