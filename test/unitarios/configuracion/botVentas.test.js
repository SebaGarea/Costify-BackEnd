import { expect } from 'chai';
import { ConfiguracionModel } from '../../../src/dao/models/ConfiguracionSchema.js';
import { armarInfoPublica, armarSetBot, sinCamposBot } from '../../../src/services/configuracion.service.js';

const VACIO = {
  infoPublica: { envios: '', formasPago: '', sena: '', retiro: '', garantia: '', horarioAtencion: '', faq: [] },
  botActivo: false,
  botActivoPorCanal: { instagram: false, messenger: false, whatsapp: false },
};

describe('Configuración: bot de ventas', () => {
  describe('schema', () => {
    it('arranca con el bot apagado en todos los canales y la info vacía', () => {
      const c = new ConfiguracionModel({}).toObject();
      expect(c.botActivo).to.equal(false);
      expect(c.botActivoPorCanal).to.deep.equal(VACIO.botActivoPorCanal);
      expect(c.infoPublica).to.deep.equal(VACIO.infoPublica);
    });

    it('rechaza más de 30 preguntas frecuentes y textos demasiado largos', () => {
      const faq = Array.from({ length: 31 }, (_, i) => ({ pregunta: `P${i}`, respuesta: 'R' }));
      const err = new ConfiguracionModel({ infoPublica: { faq, envios: 'x'.repeat(2001) } }).validateSync();
      expect(err.errors).to.have.keys('infoPublica.faq', 'infoPublica.envios');
    });
  });

  describe('armarInfoPublica', () => {
    it('sin documento devuelve todo vacío y apagado', () => {
      expect(armarInfoPublica(null)).to.deep.equal(VACIO);
      expect(armarInfoPublica({ precioPinturaM2: 15000 })).to.deep.equal(VACIO);
    });

    it('nunca incluye perfilNegocio ni otros datos internos', () => {
      const r = armarInfoPublica({
        perfilNegocio: 'privado', precioPinturaM2: 1, sociosCaja: ['Sebi'],
        infoPublica: { envios: 'CABA', faq: [{ pregunta: 'P', respuesta: 'R', _id: 'x' }] },
        botActivo: true, botActivoPorCanal: { whatsapp: true },
      });
      expect(r).to.have.all.keys('infoPublica', 'botActivo', 'botActivoPorCanal');
      expect(r.infoPublica.envios).to.equal('CABA');
      expect(r.infoPublica.faq).to.deep.equal([{ pregunta: 'P', respuesta: 'R' }]);
      expect(r.botActivo).to.equal(true);
      expect(r.botActivoPorCanal).to.deep.equal({ instagram: false, messenger: false, whatsapp: true });
      expect(JSON.stringify(r)).to.not.include('privado');
    });
  });

  describe('armarSetBot (update parcial por rutas)', () => {
    it('solo arma $set de lo que viene', () => {
      expect(armarSetBot({ infoPublica: { envios: '  CABA  ' } })).to.deep.equal({ 'infoPublica.envios': 'CABA' });
      expect(armarSetBot({ botActivoPorCanal: { whatsapp: true } })).to.deep.equal({ 'botActivoPorCanal.whatsapp': true });
      expect(armarSetBot({ botActivo: false })).to.deep.equal({ botActivo: false });
      expect(armarSetBot({ perfilNegocio: 'x' })).to.deep.equal({});
    });

    it('reemplaza la FAQ entera y descarta preguntas vacías o incompletas', () => {
      const set = armarSetBot({
        infoPublica: { faq: [{ pregunta: ' ¿Hacen envíos? ', respuesta: ' Sí ' }, { pregunta: '', respuesta: 'x' }, { pregunta: 'y', respuesta: '  ' }] },
      });
      expect(set).to.deep.equal({ 'infoPublica.faq': [{ pregunta: '¿Hacen envíos?', respuesta: 'Sí' }] });
      expect(armarSetBot({ infoPublica: { faq: [] } })).to.deep.equal({ 'infoPublica.faq': [] });
    });
  });

  it('sinCamposBot saca los campos del bot y deja el resto', () => {
    const c = { precioPinturaM2: 1, perfilNegocio: 'p', infoPublica: {}, botActivo: true, botActivoPorCanal: {} };
    expect(sinCamposBot(c)).to.deep.equal({ precioPinturaM2: 1, perfilNegocio: 'p' });
    expect(c).to.have.property('botActivo'); // no muta el original
  });
});
