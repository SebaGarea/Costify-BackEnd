import { expect } from 'chai';
import { ConversacionModel, MensajeClienteModel } from '../../../src/dao/models/ConversacionSchema.js';
import {
  aHistorialIA,
  debeVolverAlBot,
  dentroDeVentana,
  horasVolverAlBot,
} from '../../../src/services/conversaciones.service.js';

const HORA = 60 * 60 * 1000;
const ahora = new Date('2026-12-01T12:00:00Z');
const hace = (horas) => new Date(ahora.getTime() - horas * HORA);

describe('Conversaciones del bot (schemas y reglas)', () => {
  describe('schemas', () => {
    it('una conversación nueva arranca en "bot" y sin derivación', () => {
      const c = new ConversacionModel({ canal: 'instagram', clienteId: '123' });
      expect(c.validateSync()).to.equal(undefined);
      expect(c.estado).to.equal('bot');
      expect(c.motivoDerivacion).to.equal(null);
    });

    it('valida canal, estado y motivo', () => {
      const err = new ConversacionModel({ canal: 'telegram', clienteId: '1', estado: 'pausa', motivoDerivacion: 'x' }).validateSync();
      expect(err.errors).to.have.keys('canal', 'estado', 'motivoDerivacion');
      expect(new ConversacionModel({ canal: 'whatsapp' }).validateSync().errors).to.have.key('clienteId');
    });

    it('mensaje: rol obligatorio y válido, tipo por defecto texto', () => {
      const m = new MensajeClienteModel({ conversacionId: '64b000000000000000000001', rol: 'cliente', texto: 'hola' });
      expect(m.validateSync()).to.equal(undefined);
      expect(m.tipo).to.equal('texto');
      const err = new MensajeClienteModel({ conversacionId: '64b000000000000000000001', rol: 'sistema' }).validateSync();
      expect(err.errors).to.have.key('rol');
    });

    it('índices: una conversación por canal+cliente y metaMessageId único parcial', () => {
      const conv = ConversacionModel.schema.indexes();
      expect(conv).to.deep.include([{ canal: 1, clienteId: 1 }, { unique: true, background: true }]);
      const meta = MensajeClienteModel.schema.indexes().find(([campos]) => campos.metaMessageId);
      expect(meta[1]).to.include({ unique: true, name: 'metaMessageId_1' });
      expect(meta[1].partialFilterExpression).to.deep.equal({ metaMessageId: { $type: 'string' } });
    });
  });

  describe('aHistorialIA', () => {
    it('cliente → user; bot y persona → assistant; marca lo que no es texto; descarta vacíos', () => {
      const historial = aHistorialIA([
        { rol: 'cliente', texto: 'Hola' },
        { rol: 'bot', texto: '¡Hola! ¿En qué te ayudo?' },
        { rol: 'cliente', tipo: 'imagen', texto: '', mediaUrl: 'https://x' },
        { rol: 'cliente', tipo: 'imagen', texto: 'así es el espacio' },
        { rol: 'humano', texto: 'Soy Sebi, te paso el presupuesto' },
        { rol: 'bot', texto: '   ' },
        { rol: 'cliente', tipo: 'audio' },
      ]);
      expect(historial).to.deep.equal([
        { role: 'user', content: 'Hola' },
        { role: 'assistant', content: '¡Hola! ¿En qué te ayudo?' },
        { role: 'user', content: '[El cliente mandó una imagen]' },
        { role: 'user', content: '[El cliente mandó una imagen] así es el espacio' },
        { role: 'assistant', content: 'Soy Sebi, te paso el presupuesto' },
        { role: 'user', content: '[El cliente mandó un audio]' },
      ]);
    });
  });

  describe('volver solo al bot', () => {
    const derivada = (extra) => ({ estado: 'humano', derivadaEn: hace(13), ultimaRespuestaHumana: null, ...extra });

    it('vuelve después de 12 h sin actividad de una persona (default)', () => {
      expect(debeVolverAlBot(derivada(), ahora, 12)).to.equal(true);
      expect(debeVolverAlBot(derivada({ derivadaEn: hace(11) }), ahora, 12)).to.equal(false);
    });

    it('cuenta desde la última respuesta de la persona', () => {
      expect(debeVolverAlBot(derivada({ ultimaRespuestaHumana: hace(2) }), ahora, 12)).to.equal(false);
    });

    it('nunca si está en bot, sin fechas o con 0 horas', () => {
      expect(debeVolverAlBot({ estado: 'bot', derivadaEn: hace(100) }, ahora, 12)).to.equal(false);
      expect(debeVolverAlBot({ estado: 'humano' }, ahora, 12)).to.equal(false);
      expect(debeVolverAlBot(derivada({ derivadaEn: hace(1000) }), ahora, 0)).to.equal(false);
    });

    it('BOT_HORAS_VOLVER_AL_BOT configura las horas (inválido → 12)', () => {
      const original = process.env.BOT_HORAS_VOLVER_AL_BOT;
      try {
        delete process.env.BOT_HORAS_VOLVER_AL_BOT;
        expect(horasVolverAlBot()).to.equal(12);
        process.env.BOT_HORAS_VOLVER_AL_BOT = '0';
        expect(horasVolverAlBot()).to.equal(0);
        process.env.BOT_HORAS_VOLVER_AL_BOT = '6';
        expect(horasVolverAlBot()).to.equal(6);
        process.env.BOT_HORAS_VOLVER_AL_BOT = 'mucho';
        expect(horasVolverAlBot()).to.equal(12);
      } finally {
        if (original === undefined) delete process.env.BOT_HORAS_VOLVER_AL_BOT;
        else process.env.BOT_HORAS_VOLVER_AL_BOT = original;
      }
    });
  });

  it('ventana de 24 h', () => {
    expect(dentroDeVentana({ ventana24hHasta: new Date(ahora.getTime() + HORA) }, ahora)).to.equal(true);
    expect(dentroDeVentana({ ventana24hHasta: hace(1) }, ahora)).to.equal(false);
    expect(dentroDeVentana({}, ahora)).to.equal(false);
  });
});
