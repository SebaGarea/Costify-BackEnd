import { expect } from "chai";
import request from "supertest";
import mongoose from "mongoose";
import { ProductoModel } from "../../src/dao/models/index.js";

const { default: app } = await import("../../src/app.js");

// Flujo real de punta a punta (HTTP → validación → servicio → DAO → Mongo con el índice parcial).
// Usa un Mongo LOCAL y una base propia que se borra al terminar. Si no hay Mongo, se saltea.
// Nunca toma la URI del .env: solo localhost o TEST_MONGO_URI puesta a mano.
const URI = process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017";
const DB = "costify_test_flujo_plantilla";

describe("Integración (Mongo real) - quitar y volver a poner la plantilla de un producto", function () {
  this.timeout(15000);
  let conectado = false;
  let p1;
  let p2;

  const crearProducto = (nombre, planillaCosto) => {
    let req = request(app)
      .post("/api/productos")
      .field("nombre", nombre)
      .field("catalogo", "pruebas")
      .field("modelo", nombre.toLowerCase())
      .field("precio", "100");
    if (planillaCosto !== undefined) req = req.field("planillaCosto", planillaCosto);
    return req;
  };
  const editarPlantilla = (id, planillaCosto) =>
    request(app).put(`/api/productos/${id}`).field("planillaCosto", planillaCosto);
  const leer = (id) => ProductoModel.collection.findOne({ _id: new mongoose.Types.ObjectId(id) });

  before(async function () {
    if (mongoose.connection.readyState !== 0) return this.skip(); // otra conexión abierta: no mezclar
    try {
      await mongoose.connect(URI, { dbName: DB, serverSelectionTimeoutMS: 1500 });
    } catch {
      return this.skip();
    }
    conectado = true;
    await mongoose.connection.db.dropDatabase();
    await ProductoModel.syncIndexes(); // índice único parcial de planillaCosto
    const plantillas = mongoose.connection.collection("plantillacostos");
    p1 = (await plantillas.insertOne({ nombre: "Plantilla 1", items: [] })).insertedId.toString();
    p2 = (await plantillas.insertOne({ nombre: "Plantilla 2", items: [] })).insertedId.toString();
  });

  after(async () => {
    if (!conectado) return;
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  it("quitar → guardar → volver a poner → guardar", async () => {
    const alta = await crearProducto("Mesa", p1);
    expect(alta.status).to.equal(201);
    const id = alta.body._id;
    expect(String((await leer(id)).planillaCosto)).to.equal(p1);

    const quitar = await editarPlantilla(id, "");
    expect(quitar.status).to.equal(200);
    expect(await leer(id)).to.not.have.property("planillaCosto");

    const poner = await editarPlantilla(id, p1);
    expect(poner.status).to.equal(200);
    expect(poner.body.planillaCosto._id).to.equal(p1);
    expect(String((await leer(id)).planillaCosto)).to.equal(p1);

    // Y se puede volver a quitar y a poner otra libre.
    expect((await editarPlantilla(id, "")).status).to.equal(200);
    const otra = await editarPlantilla(id, p2);
    expect(otra.status).to.equal(200);
    expect(String((await leer(id)).planillaCosto)).to.equal(p2);
  });

  it("varios productos pueden quedar sin plantilla", async () => {
    const a = await crearProducto("Sin plantilla A", "");
    const b = await crearProducto("Sin plantilla B");
    expect(a.status).to.equal(201);
    expect(b.status).to.equal(201);
  });

  it("asignar una plantilla de otro producto responde 409 con su nombre y no cambia nada", async () => {
    const duena = await crearProducto("Portón", undefined);
    const plantillas = mongoose.connection.collection("plantillacostos");
    const p3 = (await plantillas.insertOne({ nombre: "Plantilla 3", items: [] })).insertedId.toString();
    expect((await editarPlantilla(duena.body._id, p3)).status).to.equal(200);

    const otro = await crearProducto("Reja", "");
    const res = await editarPlantilla(otro.body._id, p3);

    expect(res.status).to.equal(409);
    expect(res.body.mensaje).to.equal('La plantilla ya está asignada al producto "Portón". Quitásela a ese producto o elegí otra.');
    expect(await leer(otro.body._id)).to.not.have.property("planillaCosto");

    const altaDuplicada = await crearProducto("Reja 2", p3);
    expect(altaDuplicada.status).to.equal(409);
  });
});
