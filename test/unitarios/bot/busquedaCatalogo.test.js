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
        expect(buscarEnCatalogo(consulta, P)).to.deep.equal({ ids: ['k1'], parcial: false, noEncontrado: [] });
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
      expect(buscarEnCatalogo('zzzzzz', P)).to.deep.equal({ ids: [], parcial: false, noEncontrado: ['zzzzzz'] });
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
});
