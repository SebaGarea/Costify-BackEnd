// Revisa (y si se pide, corrige) el stock de los productos para el cambio de variantes.
//
// El cambio de variantes es compatible con los datos actuales: un producto sin
// variantes sigue usando su `stock` de siempre, así que no hace falta migrar nada
// para que funcione. Este script solo deja todo prolijo y lo verifica:
//   - Productos sin el campo `variantes`: se les pone una lista vacía (el stock no se toca).
//   - Productos sin variantes con un stock raro (vacío, negativo o con decimales):
//     se lleva al entero válido más cercano desde 0.
//   - Productos con variantes cuyo total no coincide con la suma: el total pasa a ser la suma.
// Nunca borra variantes ni baja el stock de una variante.
//
// Idempotente: correrlo dos veces no cambia nada la segunda vez.
// NO lee el .env a propósito: la base se indica a mano para no apuntar a producción por accidente.
//
// Uso (PowerShell), contra una base local o de prueba:
//   $env:MIGRACION_MONGO_URI = "mongodb://127.0.0.1:27017"
//   $env:MIGRACION_DB_NAME = "costify_demo"
//   node scripts/revisar-stock-variantes.js            # solo muestra qué cambiaría
//   node scripts/revisar-stock-variantes.js --aplicar  # muestra el plan, pide confirmación y lo aplica
import mongoose from "mongoose";
import readline from "node:readline/promises";
import { pathToFileURL } from "node:url";

const COLECCION = "productos";

const enteroValido = (v) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Qué habría que cambiarle a un producto.
 * @returns {{ $set: object, motivos: string[] } | null} null = está bien
 */
export const planificarProducto = (producto) => {
  const $set = {};
  const motivos = [];
  const variantes = producto.variantes;

  if (!Array.isArray(variantes)) {
    $set.variantes = [];
    motivos.push("sin lista de variantes: se agrega vacía");
  }

  if (Array.isArray(variantes) && variantes.length > 0) {
    const suma = variantes.reduce((t, v) => t + enteroValido(v?.stock), 0);
    if (producto.stock !== suma) {
      $set.stock = suma;
      motivos.push(`total ${JSON.stringify(producto.stock ?? null)} distinto de la suma de variantes (${suma})`);
    }
  } else if (producto.stock !== enteroValido(producto.stock)) {
    $set.stock = enteroValido(producto.stock);
    motivos.push(`stock ${JSON.stringify(producto.stock ?? null)} pasa a ${$set.stock}`);
  }

  return motivos.length ? { $set, motivos } : null;
};

const describirUri = (uri) => {
  try {
    const u = new URL(uri);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "(URI no válida)";
  }
};

const main = async () => {
  const uri = process.env.MIGRACION_MONGO_URI;
  const dbName = process.env.MIGRACION_DB_NAME;
  const aplicar = process.argv.includes("--aplicar");
  if (!uri || !dbName) {
    console.error("Faltan MIGRACION_MONGO_URI y/o MIGRACION_DB_NAME. Este script no lee el .env a propósito.");
    process.exit(1);
  }

  console.log(`Servidor:  ${describirUri(uri)}`);
  console.log(`Base:      ${dbName}`);
  console.log(`Colección: ${COLECCION}\n`);

  await mongoose.connect(uri, { dbName, autoIndex: false });
  try {
    const coleccion = mongoose.connection.db.collection(COLECCION);
    const productos = await coleccion.find({}, { projection: { nombre: 1, stock: 1, variantes: 1 } }).toArray();
    const cambios = productos
      .map((p) => ({ producto: p, plan: planificarProducto(p) }))
      .filter((c) => c.plan);

    console.log(`Productos revisados: ${productos.length}. Para corregir: ${cambios.length}.`);
    for (const { producto, plan } of cambios) {
      console.log(`- ${producto.nombre || producto._id}: ${plan.motivos.join("; ")}`);
    }
    if (!cambios.length || !aplicar) {
      if (cambios.length) console.log("\nNo se cambió nada. Para aplicarlo, corré de nuevo con --aplicar.");
      return;
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const respuesta = (await rl.question(`\n¿Aplicar ${cambios.length} cambios en "${dbName}"? Escribí "si": `)).trim().toLowerCase();
    rl.close();
    if (respuesta !== "si" && respuesta !== "sí") {
      console.log("Cancelado. No se cambió nada.");
      return;
    }

    let aplicados = 0;
    for (const { producto, plan } of cambios) {
      // Solo si el producto sigue como se leyó (si una venta lo cambió en el medio, se saltea).
      const r = await coleccion.updateOne({ _id: producto._id, stock: producto.stock ?? null }, { $set: plan.$set });
      aplicados += r.modifiedCount;
    }
    console.log(`Listo: ${aplicados} de ${cambios.length} productos actualizados.`);
    if (aplicados < cambios.length) console.log("Algunos cambiaron mientras corría el script: volvé a correrlo para revisarlos.");
  } finally {
    await mongoose.disconnect();
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
