import { expect } from 'chai';
import { validationResult } from 'express-validator';
import {
  MAX_DESCRIPCION_BOT,
  validacionCreateProducto,
} from '../../../src/middlewares/validations/products.validation.js';

const base = { nombre: 'Mesa ratona', catalogo: 'Mesas', modelo: 'Industrial', precio: 1000 };

// Corre solo las cadenas de express-validator (las que tienen .run), sin pasar por Express.
const validar = async (body) => {
  const req = { body: { ...body }, params: {}, query: {}, headers: {} };
  for (const mw of validacionCreateProducto) {
    if (typeof mw.run === 'function') await mw.run(req);
  }
  return validationResult(req).array();
};

describe('Validación de producto: descripcionBot', () => {
  it('el límite es de 2000 caracteres', () => {
    expect(MAX_DESCRIPCION_BOT).to.equal(2000);
  });

  it('acepta una descripción de exactamente 2000 caracteres', async () => {
    const errores = await validar({ ...base, descripcionBot: 'x'.repeat(2000) });
    expect(errores.filter((e) => e.path === 'descripcionBot')).to.have.length(0);
  });

  it('rechaza una descripción de 2001 caracteres', async () => {
    const errores = await validar({ ...base, descripcionBot: 'x'.repeat(2001) });
    const delBot = errores.filter((e) => e.path === 'descripcionBot');
    expect(delBot).to.have.length(1);
    expect(delBot[0].msg).to.include('2000');
  });

  it('acepta la descripción vacía u omitida', async () => {
    expect((await validar({ ...base, descripcionBot: '' })).filter((e) => e.path === 'descripcionBot')).to.have.length(0);
    expect((await validar(base)).filter((e) => e.path === 'descripcionBot')).to.have.length(0);
  });
});
