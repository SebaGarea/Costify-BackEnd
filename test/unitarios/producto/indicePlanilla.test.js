import { expect } from 'chai';
import sinon from 'sinon';
import { ProductoModel } from '../../../src/dao/models/index.js';
import { ProductoDAOMongo, armarUpdate } from '../../../src/dao/ProductoDAOMongo.js';
import { planificar } from '../../../scripts/migrar-indice-planilla.js';

const PARCIAL = { planillaCosto: { $type: 'objectId' } };

describe('índice de planillaCosto (único parcial)', () => {
  afterEach(() => sinon.restore());

  it('el schema declara el índice único parcial y el campo ya no es unique', () => {
    const indice = ProductoModel.schema.indexes().find(([campos]) => 'planillaCosto' in campos);
    expect(indice).to.deep.equal([
      { planillaCosto: 1 },
      { name: 'planillaCosto_1', unique: true, partialFilterExpression: PARCIAL, background: true },
    ]);
    expect(ProductoModel.schema.path('planillaCosto').options.unique).to.equal(undefined);
  });

  describe('planificar (script de migración)', () => {
    const id = { v: 2, key: { _id: 1 }, name: '_id_' };

    it('índice único viejo → migrar (borrar y crear)', () => {
      const plan = planificar([id, { v: 2, key: { planillaCosto: 1 }, name: 'planillaCosto_1', unique: true }]);
      expect(plan.estado).to.equal('migrar');
      expect(plan.acciones).to.have.length(2);
      expect(plan.acciones[0]).to.match(/^Borrar/);
      expect(plan.acciones[1]).to.match(/^Crear/);
    });

    it('sin índice → crear', () => {
      const plan = planificar([id]);
      expect(plan.estado).to.equal('crear');
      expect(plan.acciones).to.have.length(1);
    });

    it('ya migrado → no hace nada (idempotente)', () => {
      const plan = planificar([id, { v: 2, key: { planillaCosto: 1 }, name: 'planillaCosto_1', unique: true, partialFilterExpression: PARCIAL }]);
      expect(plan).to.include({ estado: 'ok' });
      expect(plan.acciones).to.deep.equal([]);
    });

    it('parcial con otro filtro o sin unique → migrar', () => {
      expect(planificar([{ name: 'planillaCosto_1', unique: true, partialFilterExpression: { planillaCosto: { $exists: true } } }]).estado).to.equal('migrar');
      expect(planificar([{ name: 'planillaCosto_1', partialFilterExpression: PARCIAL }]).estado).to.equal('migrar');
    });
  });

  describe('desvincular la plantilla al editar', () => {
    it('armarUpdate convierte planillaCosto: null en $unset y deja el resto en $set', () => {
      expect(armarUpdate({ nombre: 'Mesa', planillaCosto: null })).to.deep.equal({
        $set: { nombre: 'Mesa' },
        $unset: { planillaCosto: 1 },
      });
    });

    it('armarUpdate no toca el update si no se desvincula', () => {
      const data = { nombre: 'Mesa', planillaCosto: '507f1f77bcf86cd799439011' };
      expect(armarUpdate(data)).to.equal(data);
      expect(armarUpdate({ nombre: 'Mesa' })).to.deep.equal({ nombre: 'Mesa' });
    });

    it('ProductoDAOMongo.update manda el $unset a Mongo', async () => {
      const lean = sinon.stub().resolves({ _id: 'p1' });
      const populate = sinon.stub().returns({ lean });
      const update = sinon.stub(ProductoModel, 'findByIdAndUpdate').returns({ populate });

      await ProductoDAOMongo.update('p1', { stock: 2, planillaCosto: null });

      expect(update.firstCall.args).to.deep.equal(['p1', { $set: { stock: 2 }, $unset: { planillaCosto: 1 } }, { new: true }]);
    });
  });
});
