import { expect } from "chai";
import { planificarProducto } from "../../../scripts/revisar-stock-variantes.js";

describe("scripts/revisar-stock-variantes", () => {
  it("producto sano: no hay nada que cambiar", () => {
    expect(planificarProducto({ stock: 3, variantes: [] })).to.equal(null);
    expect(planificarProducto({ stock: 3, variantes: [{ stock: 1 }, { stock: 2 }] })).to.equal(null);
  });

  it("producto viejo sin variantes: agrega la lista vacía y no toca el stock", () => {
    expect(planificarProducto({ stock: 4 }).$set).to.deep.equal({ variantes: [] });
  });

  it("stock raro sin variantes: lo lleva a un entero desde 0", () => {
    expect(planificarProducto({ variantes: [] }).$set).to.deep.equal({ stock: 0 });
    expect(planificarProducto({ stock: -2, variantes: [] }).$set).to.deep.equal({ stock: 0 });
    expect(planificarProducto({ stock: 2.7, variantes: [] }).$set).to.deep.equal({ stock: 2 });
  });

  it("con variantes: el total pasa a ser la suma", () => {
    expect(planificarProducto({ stock: 9, variantes: [{ stock: 1 }, { stock: 2 }] }).$set).to.deep.equal({ stock: 3 });
  });
});
