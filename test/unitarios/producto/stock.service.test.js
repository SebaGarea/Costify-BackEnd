import { expect } from "chai";
import sinon from "sinon";
import { ProductoModel } from "../../../src/dao/models/ProductoSchema.js";
import {
  SIN_ESPECIFICAR,
  leerVariantes,
  variantesParaCrear,
  combinarVariantes,
  descontarHasta,
  devolverStock,
  moverStock,
  ajustarStock,
  guardarVariantes,
} from "../../../src/services/stock.service.js";

// findById(...).select(...).lean() y findOneAndUpdate(...).populate(...).lean()
const consulta = (valor) => ({
  select: () => ({ lean: async () => valor }),
  populate: () => ({ lean: async () => valor }),
  lean: async () => valor,
});

const P = "64b000000000000000000001";
const V1 = "64b0000000000000000000a1";
const V2 = "64b0000000000000000000a2";

describe("stock.service", () => {
  afterEach(() => sinon.restore());

  describe("leerVariantes", () => {
    it("undefined = no vinieron; vacío = sin variantes", () => {
      expect(leerVariantes(undefined)).to.equal(undefined);
      expect(leerVariantes("")).to.deep.equal([]);
      expect(leerVariantes("[]")).to.deep.equal([]);
    });

    it("lee el JSON del formulario y limpia los nombres", () => {
      const r = leerVariantes(JSON.stringify([{ nombre: "  Estructura   negra ", stock: "2" }, { _id: V2, nombre: "Blanca" }]));
      expect(r).to.deep.equal([
        { nombre: "Estructura negra", stock: 2 },
        { _id: V2, nombre: "Blanca", stock: 0 },
      ]);
    });

    it("rechaza nombres vacíos, repetidos (sin importar acentos ni mayúsculas) y stock inválido", () => {
      expect(() => leerVariantes([{ nombre: "" }])).to.throw(/nombre/);
      expect(() => leerVariantes([{ nombre: "Marrón" }, { nombre: "marron" }])).to.throw(/repetida/);
      expect(() => leerVariantes([{ nombre: "Negro", stock: -1 }])).to.throw(/entero/);
      expect(() => leerVariantes([{ nombre: "Negro", stock: 1.5 }])).to.throw(/entero/);
      expect(() => leerVariantes("{malo")).to.throw(/formato/);
    });
  });

  describe("variantesParaCrear", () => {
    it("sin variantes deja el stock suelto; con variantes el total es la suma", () => {
      expect(variantesParaCrear([], "4")).to.deep.equal({ variantes: [], stock: 4 });
      expect(variantesParaCrear([{ nombre: "Negra", stock: 2 }, { nombre: "Blanca", stock: 3 }], 99)).to.deep.equal({
        variantes: [{ nombre: "Negra", stock: 2 }, { nombre: "Blanca", stock: 3 }],
        stock: 5,
      });
    });
  });

  describe("combinarVariantes", () => {
    it("las variantes que ya existen conservan su stock aunque el formulario mande otro", () => {
      const actual = { stock: 3, variantes: [{ _id: V1, nombre: "Negra", stock: 3 }] };
      const r = combinarVariantes(actual, [{ _id: V1, nombre: "Estructura negra", stock: 50 }, { nombre: "Blanca", stock: 1 }]);
      expect(r.variantes).to.deep.equal([
        { _id: V1, nombre: "Estructura negra", stock: 3 },
        { nombre: "Blanca", stock: 1 },
      ]);
      expect(r.stock).to.equal(4);
    });

    it("al pasar a variantes, lo que no se repartió va a 'Sin especificar'", () => {
      const r = combinarVariantes({ stock: 5, variantes: [] }, [{ nombre: "Negra", stock: 2 }, { nombre: "Blanca", stock: 0 }]);
      expect(r.variantes).to.deep.equal([
        { nombre: "Negra", stock: 2 },
        { nombre: "Blanca", stock: 0 },
        { nombre: SIN_ESPECIFICAR, stock: 3 },
      ]);
      expect(r.stock).to.equal(5);
    });

    it("no deja quitar una variante que todavía tiene stock", () => {
      const actual = { stock: 2, variantes: [{ _id: V1, nombre: "Negra", stock: 2 }] };
      expect(() => combinarVariantes(actual, [])).to.throw(/todavía tiene 2/);
    });

    it("quitar todas las variantes (en 0) deja el producto sin variantes", () => {
      const actual = { stock: 0, variantes: [{ _id: V1, nombre: "Negra", stock: 0 }] };
      expect(combinarVariantes(actual, [])).to.deep.equal({ variantes: [], stock: 0 });
    });
  });

  describe("descontarHasta", () => {
    it("sin variantes descuenta del producto y nunca deja negativo", async () => {
      sinon.stub(ProductoModel, "findById").returns(consulta({ _id: P, stock: 2, variantes: [] }));
      const upd = sinon.stub(ProductoModel, "updateOne").resolves({ modifiedCount: 1 });
      expect(await descontarHasta(P, 5)).to.equal(2);
      expect(upd.firstCall.args[1]).to.deep.equal({ $inc: { stock: -2 } });
    });

    it("con variante descuenta de la variante y del total juntos", async () => {
      sinon.stub(ProductoModel, "findById").returns(
        consulta({ _id: P, stock: 4, variantes: [{ _id: V1, nombre: "Negra", stock: 3 }, { _id: V2, nombre: "Blanca", stock: 1 }] })
      );
      const upd = sinon.stub(ProductoModel, "updateOne").resolves({ modifiedCount: 1 });
      expect(await descontarHasta(P, 2, V1)).to.equal(2);
      expect(upd.firstCall.args[0].variantes.$elemMatch).to.deep.equal({ _id: V1, stock: 3 });
      expect(upd.firstCall.args[1]).to.deep.equal({ $inc: { "variantes.$.stock": -2, stock: -2 } });
    });

    it("producto con variantes y sin variante elegida: no toca el stock", async () => {
      sinon.stub(ProductoModel, "findById").returns(consulta({ _id: P, stock: 4, variantes: [{ _id: V1, nombre: "Negra", stock: 4 }] }));
      const upd = sinon.stub(ProductoModel, "updateOne");
      expect(await descontarHasta(P, 2)).to.equal(0);
      expect(upd.called).to.equal(false);
    });

    it("si otra venta cambió el stock en el medio, reintenta", async () => {
      const find = sinon.stub(ProductoModel, "findById");
      find.onFirstCall().returns(consulta({ _id: P, stock: 3, variantes: [] }));
      find.onSecondCall().returns(consulta({ _id: P, stock: 1, variantes: [] }));
      const upd = sinon.stub(ProductoModel, "updateOne");
      upd.onFirstCall().resolves({ modifiedCount: 0 });
      upd.onSecondCall().resolves({ modifiedCount: 1 });
      expect(await descontarHasta(P, 3)).to.equal(1);
    });
  });

  describe("devolverStock", () => {
    it("vuelve a la variante si existe", async () => {
      const upd = sinon.stub(ProductoModel, "updateOne").resolves({ matchedCount: 1 });
      await devolverStock(P, 2, V1);
      expect(upd.calledOnce).to.equal(true);
      expect(upd.firstCall.args[1]).to.deep.equal({ $inc: { "variantes.$.stock": 2, stock: 2 } });
    });

    it("venta vieja de un producto que ahora tiene variantes: va a 'Sin especificar'", async () => {
      const upd = sinon.stub(ProductoModel, "updateOne");
      upd.onCall(0).resolves({ matchedCount: 0 }); // no es un producto sin variantes
      upd.onCall(1).resolves({ matchedCount: 0 }); // todavía no hay "Sin especificar"
      upd.onCall(2).resolves({ matchedCount: 1 }); // se crea
      await devolverStock(P, 3);
      expect(upd.thirdCall.args[1]).to.deep.equal({
        $push: { variantes: { nombre: SIN_ESPECIFICAR, stock: 3 } },
        $inc: { stock: 3 },
      });
    });
  });

  describe("moverStock", () => {
    it("cambiar de variante devuelve a la anterior y descuenta de la nueva", async () => {
      sinon.stub(ProductoModel, "findById").returns(
        consulta({ _id: P, stock: 3, variantes: [{ _id: V1, nombre: "Negra", stock: 0 }, { _id: V2, nombre: "Blanca", stock: 3 }] })
      );
      const upd = sinon.stub(ProductoModel, "updateOne").resolves({ matchedCount: 1, modifiedCount: 1 });
      const r = await moverStock({
        antes: { producto: P, variante: V1, unidades: 1 },
        despues: { producto: P, variante: V2, unidades: 1 },
      });
      expect(r.descontado).to.equal(1);
      expect(upd.firstCall.args[0]).to.deep.include({ "variantes._id": V1 });
      expect(upd.secondCall.args[0].variantes.$elemMatch._id).to.equal(V2);
    });
  });

  describe("ajustarStock", () => {
    it("suma con delta en un producto sin variantes", async () => {
      sinon.stub(ProductoModel, "findById").returns(consulta({ _id: P, stock: 2, variantes: [] }));
      const fou = sinon.stub(ProductoModel, "findOneAndUpdate").returns(consulta({ _id: P, stock: 3 }));
      const r = await ajustarStock(P, { delta: 1 });
      expect(r.stock).to.equal(3);
      expect(fou.firstCall.args[1]).to.deep.equal({ $inc: { stock: 1 } });
    });

    it("fija el valor de una variante y ajusta el total con la diferencia", async () => {
      sinon.stub(ProductoModel, "findById").returns(
        consulta({ _id: P, stock: 5, variantes: [{ _id: V1, nombre: "Negra", stock: 2 }, { _id: V2, nombre: "Blanca", stock: 3 }] })
      );
      const fou = sinon.stub(ProductoModel, "findOneAndUpdate").returns(consulta({ _id: P }));
      await ajustarStock(P, { varianteId: V1, valor: 6 });
      expect(fou.firstCall.args[1]).to.deep.equal({ $inc: { "variantes.$.stock": 4, stock: 4 } });
    });

    it("no deja quedar negativo ni ajustar sin elegir variante", async () => {
      sinon.stub(ProductoModel, "findById").returns(consulta({ _id: P, stock: 1, variantes: [{ _id: V1, nombre: "Negra", stock: 1 }] }));
      const e1 = await ajustarStock(P, { varianteId: V1, delta: -2 }).catch((e) => e);
      expect(e1.status).to.equal(400);
      const e2 = await ajustarStock(P, { delta: 1 }).catch((e) => e);
      expect(e2.message).to.match(/elegí cuál/);
    });

    it("pide delta o valor, uno de los dos", async () => {
      const e = await ajustarStock(P, { delta: 1, valor: 2 }).catch((x) => x);
      expect(e.status).to.equal(400);
    });

    it("producto viejo sin stock cargado: lo fija al número limpio", async () => {
      sinon.stub(ProductoModel, "findById").returns(consulta({ _id: P, variantes: [] }));
      const fou = sinon.stub(ProductoModel, "findOneAndUpdate").returns(consulta({ _id: P, stock: 1 }));
      await ajustarStock(P, { delta: 1 });
      expect(fou.firstCall.args[0]).to.deep.include({ stock: null });
      expect(fou.firstCall.args[1]).to.deep.equal({ $set: { stock: 1 } });
    });
  });

  describe("guardarVariantes", () => {
    it("solo escribe si el stock no cambió desde que se leyó", async () => {
      sinon.stub(ProductoModel, "findById").returns(consulta({ _id: P, stock: 2, variantes: [{ _id: V1, nombre: "Negra", stock: 2 }] }));
      const upd = sinon.stub(ProductoModel, "updateOne").resolves({ matchedCount: 1 });
      await guardarVariantes(P, [{ _id: V1, nombre: "Negra" }, { nombre: "Blanca", stock: 1 }]);
      const [filtro, cambio] = upd.firstCall.args;
      expect(filtro.stock).to.equal(2);
      expect(filtro.$and[0]).to.deep.equal({ variantes: { $elemMatch: { _id: V1, stock: 2 } } });
      expect(cambio.$set.stock).to.equal(3);
    });
  });
});
