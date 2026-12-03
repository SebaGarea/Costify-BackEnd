// Migra el índice único de productos.planillaCosto a un índice único PARCIAL.
//
// Antes: { planillaCosto: 1 } unique → solo un producto podía quedar sin plantilla.
// Después: { planillaCosto: 1 } unique + partialFilterExpression { planillaCosto: { $type: "objectId" } }
//          → la unicidad aplica solo a productos con plantilla.
//
// Idempotente: si el índice ya es el parcial, no hace nada.
// NO lee el .env a propósito: la base se indica a mano para no apuntar a producción por accidente.
//
// Uso (PowerShell):
//   $env:MIGRACION_MONGO_URI = "mongodb://127.0.0.1:27017"
//   $env:MIGRACION_DB_NAME = "costify_demo"
//   node scripts/migrar-indice-planilla.js            # muestra el plan y pide confirmación
//   node scripts/migrar-indice-planilla.js --dry-run  # solo muestra el plan
import mongoose from "mongoose";
import readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { INDICE_PLANILLA } from "../src/dao/models/ProductoSchema.js";

const COLECCION = "productos";
const NOMBRE = INDICE_PLANILLA.opciones.name;

const mismoFiltro = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Decide qué hacer a partir de los índices actuales de la colección.
 * @returns {{ estado: "ok"|"crear"|"migrar", acciones: string[], indiceActual: object|null }}
 */
export const planificar = (indices) => {
  const actual = indices.find((i) => i.name === NOMBRE) || null;
  const esperado = INDICE_PLANILLA.opciones.partialFilterExpression;
  if (actual && actual.unique && mismoFiltro(actual.partialFilterExpression, esperado)) {
    return { estado: "ok", acciones: [], indiceActual: actual };
  }
  const crear = `Crear el índice único parcial "${NOMBRE}" { planillaCosto: 1 } con partialFilterExpression ${JSON.stringify(esperado)}`;
  if (!actual) return { estado: "crear", acciones: [crear], indiceActual: null };
  return {
    estado: "migrar",
    acciones: [`Borrar el índice actual "${NOMBRE}" ${JSON.stringify({ unique: !!actual.unique, partialFilterExpression: actual.partialFilterExpression })}`, crear],
    indiceActual: actual,
  };
};

/** Productos que comparten la misma plantilla (impiden crear el índice único). */
export const buscarDuplicados = (coleccion) =>
  coleccion
    .aggregate([
      { $match: { planillaCosto: { $type: "objectId" } } },
      { $group: { _id: "$planillaCosto", cantidad: { $sum: 1 }, productos: { $push: { _id: "$_id", nombre: "$nombre" } } } },
      { $match: { cantidad: { $gt: 1 } } },
    ])
    .toArray();

// Muestra host y base sin usuario ni contraseña.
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
  const dryRun = process.argv.includes("--dry-run");
  if (!uri || !dbName) {
    console.error("Faltan MIGRACION_MONGO_URI y/o MIGRACION_DB_NAME. Este script no lee el .env a propósito.");
    process.exit(1);
  }

  console.log(`Servidor: ${describirUri(uri)}`);
  console.log(`Base:     ${dbName}`);
  console.log(`Colección: ${COLECCION}\n`);

  await mongoose.connect(uri, { dbName, autoIndex: false });
  try {
    const coleccion = mongoose.connection.db.collection(COLECCION);
    const [indices, total, sinPlantilla] = await Promise.all([
      coleccion.indexes().catch((e) => (e.codeName === "NamespaceNotFound" ? [] : Promise.reject(e))),
      coleccion.countDocuments(),
      coleccion.countDocuments({ planillaCosto: { $not: { $type: "objectId" } } }),
    ]);
    console.log(`Productos: ${total} (sin plantilla: ${sinPlantilla})`);

    const plan = planificar(indices);
    if (plan.estado === "ok") {
      console.log(`El índice "${NOMBRE}" ya es único parcial. No hay nada que hacer.`);
      return 0;
    }

    const duplicados = await buscarDuplicados(coleccion);
    if (duplicados.length) {
      console.error("\nHay productos que comparten plantilla; el índice único no se puede crear:");
      for (const d of duplicados) {
        console.error(`- plantilla ${d._id}: ${d.productos.map((p) => `${p.nombre} (${p._id})`).join(", ")}`);
      }
      console.error("\nResolvé esos duplicados y volvé a correr el script. No se modificó nada.");
      return 1;
    }
    console.log("Duplicados de planillaCosto: ninguno.\n");

    console.log("Plan:");
    plan.acciones.forEach((a, i) => console.log(`  ${i + 1}. ${a}`));
    if (dryRun) {
      console.log("\n--dry-run: no se modificó nada.");
      return 0;
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const respuesta = (await rl.question(`\nPara confirmar, escribí el nombre de la base (${dbName}): `)).trim();
    rl.close();
    if (respuesta !== dbName) {
      console.log("No coincide. Cancelado: no se modificó nada.");
      return 1;
    }

    if (plan.estado === "migrar") {
      await coleccion.dropIndex(NOMBRE);
      console.log(`Índice "${NOMBRE}" borrado.`);
    }
    await coleccion.createIndex(INDICE_PLANILLA.campos, INDICE_PLANILLA.opciones);
    const final = planificar(await coleccion.indexes());
    if (final.estado !== "ok") throw new Error("El índice no quedó como se esperaba");
    console.log(`Índice "${NOMBRE}" creado: ${JSON.stringify(final.indiceActual)}`);
    console.log("Listo.");
    return 0;
  } finally {
    await mongoose.disconnect();
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main()
    .then((codigo) => process.exit(codigo))
    .catch((err) => {
      console.error("Error:", err.message);
      process.exit(1);
    });
}
