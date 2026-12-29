import { expect } from 'chai';
import { buscarEnCatalogo, normalizar, palabrasDeBusqueda, distancia, textoBuscable } from '../../../src/utils/busquedaCatalogo.js';

const P = [
  { _id: 'k1', nombre: 'Mesa Kiri-Khan', modelo: 'kiri-khan', variante: 'mix maderas duras', catalogo: 'mesas' },
  { _id: 'k2', nombre: 'Mesa Kiri-Khan', modelo: 'kiri-khan', variante: 'paraiso', catalogo: 'mesas' },
  { _id: 'k3', nombre: 'Mesa Kiri-Khan', modelo: 'kiri-khan', variante: 'pino', catalogo: 'mesas' },
  { _id: 'r1', nombre: 'Mesa ratona industrial', modelo: 'ratona-industrial', variante: '', catalogo: 'muebles' },
  { _id: 'e1', nombre: 'Mesa elevable', modelo: 'elevable', variante: '', catalogo: 'muebles', variantes: [{ nombre: 'Estructura negra' }, { nombre: 'Estructura blanca' }] },
  { _id: 's1', nombre: 'Silla Nórdica', modelo: 'nordica', variante: 'roble', catalogo: 'sillas' },
];
const ids = (texto) => buscarEnCatalogo(texto, P)?.ids;

describe('busquedaCatalogo (búsqueda tolerante del bot)', () => {
  describe('normalizar', () => {
    it('minúsculas, sin tildes, guiones y signos como espacios, sin la h', () => {
      expect(normalizar('Kiri-Khan')).to.equal('kiri kan');
      expect(normalizar('KIRIKHAN')).to.equal('kirikan');
      expect(normalizar('  Nórdica,  ¡Paraíso! ')).to.equal('nordica paraiso');
      expect(normalizar(null)).to.equal('');
    });

    it('palabras de búsqueda: sin palabras vacías, en singular', () => {
      expect(palabrasDeBusqueda('Valor de la mesa kirikan maderas duras?')).to.deep.equal(['mesa', 'kirikan', 'madera', 'dura']);
      expect(palabrasDeBusqueda('mix maderas duras')).to.deep.equal(palabrasDeBusqueda('maderas duras'));
      expect(palabrasDeBusqueda('¿cuánto sale?')).to.deep.equal([]);
      expect(palabrasDeBusqueda(undefined)).to.deep.equal([]);
    });

    it('distancia de edición con tope', () => {
      expect(distancia('kirikan', 'kirikan')).to.equal(0);
      expect(distancia('kirikan', 'kirykan')).to.equal(1);
      expect(distancia('abc', 'xyzxyz', 2)).to.equal(3);
    });

    it('busca también en las opciones del producto', () => {
      expect(textoBuscable(P[4]).palabras).to.include.members(['estructura', 'negra', 'blanca']);
    });
  });

  describe('Kiri-Khan con todas sus grafías', () => {
    for (const consulta of ['kirikan', 'kirikhan', 'kiri khan', 'kiri-khan', 'Kiri-Khan', 'KIRI KHAN', 'kiri kan', 'mesa kirikan', 'Precio de la mesa kirikan?']) {
      it(`"${consulta}" trae las tres variantes`, () => {
        const r = buscarEnCatalogo(consulta, P);
        expect(r.ids).to.have.members(['k1', 'k2', 'k3']);
        expect(r.ids).to.not.include('r1');
        expect(r.parcial).to.equal(false);
      });
    }

    it('tolera una letra mal escrita', () => {
      expect(ids('kirykan')).to.have.members(['k1', 'k2', 'k3']);
      expect(ids('mesa kirikn')).to.have.members(['k1', 'k2', 'k3']);
    });
  });

  describe('variante: maderas duras', () => {
    for (const consulta of [
      'mesa kirikan maderas duras',
      'mesa kirikan mix maderas duras',
      'Valor de la mesa kirikan maderas duras?',
      'kiri khan madera dura',
      'kirikan maderas duras',
    ]) {
      it(`"${consulta}" va directo a esa variante`, () => {
        expect(buscarEnCatalogo(consulta, P)).to.deep.include({ ids: ['k1'], parcial: false, noEncontrado: [], total: 1, hayMas: false });
      });
    }

    it('"maderas duras" y "mix maderas duras" son lo mismo', () => {
      expect(ids('maderas duras')).to.deep.equal(ids('mix maderas duras'));
      expect(ids('maderas duras')).to.deep.equal(['k1']);
    });
  });

  describe('cuando no está seguro de la variante', () => {
    it('variante que no existe: muestra toda la familia, la que más coincide primero', () => {
      const r = buscarEnCatalogo('mesa kirikan roble', P);
      expect(r.parcial).to.equal(true);
      expect(r.noEncontrado).to.deep.equal(['roble']);
      expect(r.ids).to.have.members(['k1', 'k2', 'k3']);
      expect(r.ids).to.not.include('s1'); // roble existe en la silla, pero no es de esta familia
    });

    it('el parcial pone primero lo que mejor coincide y agrega el resto de su familia', () => {
      const r = buscarEnCatalogo('kirikan roble duras', P);
      expect(r.parcial).to.equal(true);
      expect(r.ids[0]).to.equal('k1');
      expect(r.ids).to.have.members(['k1', 'k2', 'k3']);
    });

    it('sin nada razonable que ofrecer devuelve vacío', () => {
      expect(buscarEnCatalogo('zzzzzz', P)).to.deep.include({ ids: [], parcial: false, noEncontrado: ['zzzzzz'], total: 0, hayMas: false });
      expect(buscarEnCatalogo('xxxx yyyy zzzz', P).ids).to.deep.equal([]);
    });

    it('sin texto útil o sin catálogo', () => {
      expect(buscarEnCatalogo('', P)).to.equal(null);
      expect(buscarEnCatalogo('¿cuánto sale?', P)).to.equal(null);
      expect(buscarEnCatalogo('kirikan', []).ids).to.deep.equal([]);
    });
  });

  describe('otros productos del catálogo', () => {
    it('mesa elevable por nombre, por opción y en plural', () => {
      expect(ids('mesa elevable')).to.deep.equal(['e1']);
      expect(ids('mesa elevable estructura negra')).to.deep.equal(['e1']);
      expect(ids('mesas elevables')).to.deep.equal(['e1']);
      expect(ids('elebable')).to.deep.equal(['e1']);
    });

    it('silla nórdica con o sin tilde, plural y con la h de más', () => {
      for (const c of ['silla nordica', 'sillas nórdicas', 'SILLA NORDICA', 'silla nhordica']) expect(ids(c), c).to.deep.equal(['s1']);
    });

    it('una palabra no coincide cruzando dos palabras del producto ("sillon" no es "silla|nordica")', () => {
      expect(ids('sillon')).to.deep.equal([]);
      expect(ids('sillanor')).to.deep.equal([]);
    });

    it('mesa ratona', () => {
      expect(ids('ratona')).to.deep.equal(['r1']);
      expect(ids('mesa ratona industrial')).to.deep.equal(['r1']);
    });

    it('respeta el máximo de resultados', () => {
      const muchos = Array.from({ length: 30 }, (_, i) => ({ _id: `m${i}`, nombre: 'Mesa', modelo: 'mesa', variante: `v${i}`, catalogo: 'mesas' }));
      expect(buscarEnCatalogo('mesa', muchos, { max: 12 }).ids).to.have.length(12);
    });
  });

  describe('muchas coincidencias: agrupar por tipo y avisar que hay más', () => {
    // Réplica reducida del catálogo real: 14 productos con "mesa"; la Nord y la Maya son del catálogo "mesa".
    const mesa = (id, nombre, catalogo, modelo = nombre) => ({ _id: id, nombre, modelo, variante: '', catalogo });
    const MESAS = [
      ...['50', '60', '70'].flatMap((n) => [
        mesa(`arrime${n}`, `Mesa de Arrime ${n}`, 'mesa de arrime', 'paraiso'),
        mesa(`arrime${n}p`, `Mesa de Arrime ${n}  Pino`, 'mesa de arrime', `mesa de arrime ${n} pino`),
      ]),
      mesa('bankok', 'Mesa Elevable Bankok Paraiso', 'mesa elevable'),
      mesa('kiri1', 'Mesa Elevable Kiri-Khan Eucalipto', 'mesa elevable', 'kiri-khan eucalipto'),
      mesa('kiri2', 'Mesa Elevable Kiri-Khan Eucalipto 30mm', 'mesa elevable', 'kiti khan 30mm'),
      mesa('kiri3', 'Mesa Elevable Kiri-Khan Mezcla Duras', 'mesa elevable', 'kiri-khan mezcla dura'),
      mesa('kiri4', 'Mesa Elevable Kiri-Khan Paraiso Enchapdo', 'mesa elevable', 'kiri-khan paraiso enchapado'),
      mesa('nord', 'Mesa Guayubira Nord', 'mesa', 'nord guayubira'),
      mesa('maya', 'Mesa Peteribi Maia', 'mesa', 'peteribi maia'),
      mesa('kubik', 'Mesa Ratona Kubik', 'mesa ratona', 'kubik'),
      { _id: 'silla', nombre: 'Silla Nórdica', modelo: 'nordica', variante: 'roble', catalogo: 'sillas' },
    ];

    it('regresión: buscar "mesa" ya no deja afuera a la Maya (antes quedaba fuera de los 12 por orden alfabético)', () => {
      const r = buscarEnCatalogo('mesa', MESAS, { max: 12 });
      expect(r.ids).to.include.members(['nord', 'maya']);
      expect(r.total).to.equal(14);
      expect(r.hayMas).to.equal(true);
    });

    it('los productos del catálogo buscado van primero y nunca se agrupan entre sí', () => {
      expect(buscarEnCatalogo('mesa', MESAS, { max: 12 }).ids.slice(0, 2)).to.deep.equal(['nord', 'maya']);
      // También con un tope chico: entran los del catálogo buscado antes que cualquier otro tipo.
      expect(buscarEnCatalogo('mesa', MESAS, { max: 2 }).ids).to.deep.equal(['nord', 'maya']);
    });

    it('un representante por tipo y cuántos más hay de ese tipo', () => {
      const r = buscarEnCatalogo('mesa', MESAS, { max: 12 });
      expect(r.ids).to.have.length(5); // nord, maya + arrime + elevable + ratona
      expect(r.ids.filter((id) => id.startsWith('arrime'))).to.have.length(1);
      expect(r.ids.filter((id) => id.startsWith('kiri') || id === 'bankok')).to.have.length(1);
      const arrime = r.ids.find((id) => id.startsWith('arrime'));
      const elevable = r.ids.find((id) => id.startsWith('kiri') || id === 'bankok');
      expect(r.masDelMismoTipo).to.deep.equal({ [arrime]: 5, [elevable]: 4 });
      expect(r.ids).to.include('kubik');
    });

    it('si todo entra no se agrupa ni se avisa: se devuelven todos', () => {
      const r = buscarEnCatalogo('mesa', MESAS, { max: 20 });
      expect(r.ids).to.have.length(14);
      expect(r.hayMas).to.equal(false);
      expect(r.masDelMismoTipo).to.deep.equal({});
      expect(r.ids.slice(0, 2)).to.deep.equal(['nord', 'maya']);
    });

    it('al pedir un tipo concreto devuelve todas sus opciones, sin agrupar', () => {
      const r = buscarEnCatalogo('mesa de arrime', MESAS, { max: 12 });
      expect(r.ids).to.have.length(6);
      expect(r.hayMas).to.equal(false);
      expect(buscarEnCatalogo('mesa maya', MESAS).ids).to.deep.equal(['maya']);
    });

    it('el desempate por catálogo también ordena cuando hay pocas coincidencias', () => {
      // "mesa" vs catálogo "mesa ratona": el catálogo "mesa" gana el empate aunque su nombre vaya después.
      const lista = [mesa('a', 'Mesa Alfa', 'mesa ratona'), mesa('z', 'Mesa Zeta', 'mesa')];
      expect(buscarEnCatalogo('mesa', lista).ids).to.deep.equal(['z', 'a']);
    });

    it('regresión: "mesa de comedor" (una palabra que no existe) tampoco deja afuera a la Nord y la Maya', () => {
      const r = buscarEnCatalogo('mesa de comedor', MESAS, { max: 12 });
      expect(r.parcial).to.equal(true);
      expect(r.noEncontrado).to.deep.equal(['comedor']);
      expect(r.ids.slice(0, 2)).to.deep.equal(['nord', 'maya']);
      expect(r.total).to.equal(14);
      expect(r.hayMas).to.equal(true);
      expect(r.ids.filter((id) => id.startsWith('arrime'))).to.have.length(1);
      expect(Object.values(r.masDelMismoTipo)).to.have.members([5, 4]);
    });

    it('parcial con pocos candidatos: se devuelven todos, sin agrupar (variantes para elegir)', () => {
      const r = buscarEnCatalogo('mesa kirikan roble', P);
      expect(r.parcial).to.equal(true);
      expect(r.hayMas).to.equal(false);
      expect(r.masDelMismoTipo).to.deep.equal({});
    });

    it('con coincidencia parcial avisa si cortó la lista (total y hayMas)', () => {
      const muchos = Array.from({ length: 5 }, (_, i) => ({ _id: `m${i}`, nombre: `Mesa Roble ${i}`, modelo: 'roble', variante: `v${i}`, catalogo: 'mesas' }));
      const r = buscarEnCatalogo('mesa kirikan roble', muchos, { max: 3 });
      expect(r.parcial).to.equal(true);
      expect(r.ids).to.have.length(3);
      expect(r.total).to.equal(5);
      expect(r.hayMas).to.equal(true);
    });
  });

  describe('mesa ratona: incluye las elevables (otra categoría en Costify)', () => {
    const mesa = (id, nombre, catalogo) => ({ _id: id, nombre, modelo: nombre, variante: '', catalogo });
    const M = [
      mesa('kubik', 'Mesa Ratona Kubik', 'mesa ratona'),
      mesa('kiri', 'Mesa Elevable Kiri-Khan Mezcla Duras', 'mesa elevable'),
      mesa('bankok', 'Mesa Elevable Bankok Paraiso', 'mesa elevable'),
      mesa('nord', 'Mesa Guayubira Nord', 'mesa'),
      mesa('arrime', 'Mesa de Arrime 50', 'mesa de arrime'),
    ];
    const buscar = (texto, opciones) => buscarEnCatalogo(texto, M, opciones);

    for (const consulta of ['mesa ratona', 'ratona', 'Mesas ratonas', 'hola, me interesa la mesa ratona']) {
      it(`"${consulta}" trae la ratona y las elevables, y avisa que hay de los dos tipos`, () => {
        const r = buscar(consulta);
        expect(r.ids).to.have.members(['kubik', 'kiri', 'bankok']);
        if (consulta.toLowerCase().includes('mesa')) expect(r.ids[0]).to.equal('kubik');
        expect(r.ratonaYElevable).to.equal(true);
      });
    }

    it('con muchas coincidencias igual queda una elevable a la vista', () => {
      const r = buscar('mesa ratona', { max: 2 });
      expect(r.ids).to.deep.equal(['kubik', 'bankok']);
      expect(r.hayMas).to.equal(true);
      expect(r.ratonaYElevable).to.equal(true);
    });

    it('quien pide un modelo o la elevable recibe solo eso', () => {
      expect(buscar('mesa ratona kubik').ids).to.deep.equal(['kubik']);
      expect(buscar('mesa ratona kirikan').ids).to.deep.equal(['kiri']);
      expect(buscar('mesa elevable').ids).to.have.members(['kiri', 'bankok']);
      expect(buscar('mesa ratona elevable').ids).to.have.members(['kiri', 'bankok']);
      for (const c of ['mesa ratona kubik', 'mesa elevable', 'mesa ratona elevable']) {
        expect(buscar(c), c).to.not.have.property('ratonaYElevable');
      }
    });
  });
});
