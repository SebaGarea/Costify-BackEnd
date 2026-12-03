import { expect } from 'chai';
import { ProductoModel } from '../../../src/dao/models/index.js';

const base = { nombre: 'Mesa ratona', catalogo: 'Mesas', modelo: 'Industrial', precio: 1000 };

describe('ProductoSchema: campos del bot de ventas', () => {
  it('un producto sin los campos nuevos valida (productos existentes)', () => {
    const p = new ProductoModel(base);
    expect(p.validateSync()).to.equal(undefined);
  });

  it('aplica los defaults: 2 días con stock, visible en el bot, descripción vacía', () => {
    const p = new ProductoModel(base);
    expect(p.diasEntregaConStock).to.equal(2);
    expect(p.visibleEnBot).to.equal(true);
    expect(p.descripcionBot).to.equal('');
    expect(p.diasFabricacion).to.equal(undefined);
    expect(p.variante).to.equal(undefined);
  });

  it('guarda los valores informados, con la variante en minúscula y sin espacios', () => {
    const p = new ProductoModel({
      ...base,
      descripcionBot: '  Mesa de hierro y madera  ',
      diasEntregaConStock: 0,
      diasFabricacion: 15,
      visibleEnBot: false,
      variante: '  Paraíso ',
    });
    expect(p.validateSync()).to.equal(undefined);
    expect(p.descripcionBot).to.equal('Mesa de hierro y madera');
    expect(p.diasEntregaConStock).to.equal(0);
    expect(p.diasFabricacion).to.equal(15);
    expect(p.visibleEnBot).to.equal(false);
    expect(p.variante).to.equal('paraíso');
  });

  it('convierte los strings del multipart ("5", "false")', () => {
    const p = new ProductoModel({ ...base, diasEntregaConStock: '5', diasFabricacion: '20', visibleEnBot: 'false' });
    expect(p.diasEntregaConStock).to.equal(5);
    expect(p.diasFabricacion).to.equal(20);
    expect(p.visibleEnBot).to.equal(false);
  });

  it('rechaza días negativos', () => {
    const err = new ProductoModel({ ...base, diasEntregaConStock: -1, diasFabricacion: -3 }).validateSync();
    expect(err.errors).to.have.keys('diasEntregaConStock', 'diasFabricacion');
  });
});
