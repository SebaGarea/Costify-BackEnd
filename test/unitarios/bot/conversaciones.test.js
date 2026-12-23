import { expect } from 'chai';
import { ConversacionModel, MensajeClienteModel } from '../../../src/dao/models/ConversacionSchema.js';
import {
  aHistorialIA,
  crearConversacionesService,
  debeVolverAlBot,
  dentroDeVentana,
  horasVolverAlBot,
  iniciarBarridoVueltaAlBot,
  detenerBarridoVueltaAlBot,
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

    it('vuelve después de 24 h sin actividad de una persona (default)', () => {
      expect(debeVolverAlBot(derivada({ derivadaEn: hace(25) }), ahora, 24)).to.equal(true);
      expect(debeVolverAlBot(derivada({ derivadaEn: hace(23) }), ahora, 24)).to.equal(false);
    });

    it('cuenta desde la última respuesta de la persona', () => {
      expect(debeVolverAlBot(derivada({ ultimaRespuestaHumana: hace(2) }), ahora, 12)).to.equal(false);
    });

    it('nunca si está en bot, sin fechas o con 0 horas', () => {
      expect(debeVolverAlBot({ estado: 'bot', derivadaEn: hace(100) }, ahora, 12)).to.equal(false);
      expect(debeVolverAlBot({ estado: 'humano' }, ahora, 12)).to.equal(false);
      expect(debeVolverAlBot(derivada({ derivadaEn: hace(1000) }), ahora, 0)).to.equal(false);
    });

    it('BOT_HORAS_VOLVER_AL_BOT configura las horas (sin valor o inválido → 24)', () => {
      const original = process.env.BOT_HORAS_VOLVER_AL_BOT;
      try {
        delete process.env.BOT_HORAS_VOLVER_AL_BOT;
        expect(horasVolverAlBot()).to.equal(24);
        process.env.BOT_HORAS_VOLVER_AL_BOT = '0';
        expect(horasVolverAlBot()).to.equal(0);
        process.env.BOT_HORAS_VOLVER_AL_BOT = '6';
        expect(horasVolverAlBot()).to.equal(6);
        process.env.BOT_HORAS_VOLVER_AL_BOT = 'mucho';
        expect(horasVolverAlBot()).to.equal(24);
      } finally {
        if (original === undefined) delete process.env.BOT_HORAS_VOLVER_AL_BOT;
        else process.env.BOT_HORAS_VOLVER_AL_BOT = original;
      }
    });
  });

  describe('barrido: devolver solas al bot las conversaciones vencidas', () => {
    const daoFalso = (humanas) => {
      const llamadas = { devueltas: null };
      return {
        llamadas,
        listarHumanas: async () => humanas,
        devolverAlBotVarias: async (ids) => {
          llamadas.devueltas = ids;
          return ids.length;
        },
      };
    };
    const conv = (id, extra) => ({ _id: id, estado: 'humano', derivadaEn: hace(30), ultimaRespuestaHumana: null, ...extra });
    const conVariable = async (valor, fn) => {
      const original = process.env.BOT_HORAS_VOLVER_AL_BOT;
      try {
        if (valor === undefined) delete process.env.BOT_HORAS_VOLVER_AL_BOT;
        else process.env.BOT_HORAS_VOLVER_AL_BOT = valor;
        return await fn();
      } finally {
        if (original === undefined) delete process.env.BOT_HORAS_VOLVER_AL_BOT;
        else process.env.BOT_HORAS_VOLVER_AL_BOT = original;
      }
    };

    it('devuelve las de más de 24 h y deja las que una persona atendió hace poco', async () => {
      const dao = daoFalso([
        conv('vieja'),
        conv('reciente', { derivadaEn: hace(10) }),
        conv('atendida', { derivadaEn: hace(40), ultimaRespuestaHumana: hace(3) }),
        conv('justo', { derivadaEn: hace(24) }),
      ]);
      const r = await conVariable(undefined, () => crearConversacionesService(dao).devolverVencidasAlBot(ahora));
      expect(r).to.deep.equal({ devueltas: 2 });
      expect(dao.llamadas.devueltas).to.deep.equal(['vieja', 'justo']);
    });

    it('sin conversaciones vencidas no escribe nada', async () => {
      const dao = daoFalso([conv('reciente', { derivadaEn: hace(1) })]);
      const r = await conVariable(undefined, () => crearConversacionesService(dao).devolverVencidasAlBot(ahora));
      expect(r).to.deep.equal({ devueltas: 0 });
      expect(dao.llamadas.devueltas).to.equal(null);
    });

    it('con BOT_HORAS_VOLVER_AL_BOT=0 nunca devuelve', async () => {
      const dao = daoFalso([conv('vieja', { derivadaEn: hace(500) })]);
      const r = await conVariable('0', () => crearConversacionesService(dao).devolverVencidasAlBot(ahora));
      expect(r).to.deep.equal({ devueltas: 0 });
      expect(dao.llamadas.devueltas).to.equal(null);
    });

    it('respeta las horas configuradas', async () => {
      const dao = daoFalso([conv('a', { derivadaEn: hace(8) })]);
      const r = await conVariable('6', () => crearConversacionesService(dao).devolverVencidasAlBot(ahora));
      expect(r.devueltas).to.equal(1);
    });

    it('el temporizador se crea una sola vez y no mantiene vivo el proceso', () => {
      try {
        const t1 = iniciarBarridoVueltaAlBot({ devolverVencidasAlBot: async () => ({ devueltas: 0 }) }, 60 * 60 * 1000);
        const t2 = iniciarBarridoVueltaAlBot({ devolverVencidasAlBot: async () => ({ devueltas: 0 }) }, 60 * 60 * 1000);
        expect(t2).to.equal(t1);
        expect(t1.hasRef()).to.equal(false);
      } finally {
        detenerBarridoVueltaAlBot();
      }
    });
  });

  describe('anotarPregunta (dudas pendientes, sin derivar)', () => {
    it('agrega la duda (recortada) y conserva solo las últimas 20', async () => {
      const llamadas = [];
      const svc = crearConversacionesService({ actualizar: async (id, set) => { llamadas.push({ id, set }); return { _id: id }; } });
      await svc.anotarPregunta('c1', { pregunta: '  ' + 'x'.repeat(400) });
      expect(llamadas[0].set.$push.preguntasPendientes.$slice).to.equal(-20);
      expect(llamadas[0].set.$push.preguntasPendientes.$each[0]).to.have.length(300);
      expect(llamadas[0].set.$set).to.equal(undefined); // no cambia el estado
      expect(await svc.anotarPregunta('c1', { pregunta: '   ' })).to.equal(null);
      expect(llamadas).to.have.length(1);
    });

    it('el esquema arranca sin preguntas pendientes', () => {
      expect(new ConversacionModel({ canal: 'instagram', clienteId: '1' }).preguntasPendientes).to.have.length(0);
    });
  });

  describe('actualizarPerfil (nombre y @usuario)', () => {
    const conDao = () => {
      const llamadas = [];
      return { llamadas, dao: { actualizar: async (id, set) => { llamadas.push({ id, set }); return { _id: id }; } } };
    };

    it('guarda nombre y usuario (sin arroba, sin espacios)', async () => {
      const { llamadas, dao } = conDao();
      await crearConversacionesService(dao).actualizarPerfil('c1', { nombre: '  Laura  ', usuario: '@laura.p ' });
      expect(llamadas).to.deep.equal([{ id: 'c1', set: { $set: { nombre: 'Laura', usuario: 'laura.p' } } }]);
    });

    it('nunca pisa con vacío: solo escribe lo que viene con valor', async () => {
      const { llamadas, dao } = conDao();
      const svc = crearConversacionesService(dao);
      await svc.actualizarPerfil('c1', { nombre: '', usuario: 'solo_usuario' });
      expect(llamadas[0].set).to.deep.equal({ $set: { usuario: 'solo_usuario' } });
      expect(await svc.actualizarPerfil('c1', { nombre: '  ', usuario: '@' })).to.equal(null);
      expect(await svc.actualizarPerfil('c1')).to.equal(null);
      expect(llamadas).to.have.length(1);
    });

    it('el esquema acepta el usuario y arranca vacío', () => {
      const c = new ConversacionModel({ canal: 'instagram', clienteId: '1' });
      expect(c.usuario).to.equal('');
      expect(new ConversacionModel({ canal: 'instagram', clienteId: '1', usuario: 'x'.repeat(101) }).validateSync().errors).to.have.key('usuario');
    });
  });

  describe('eliminar una conversación', () => {
    it('delega en el DAO y devuelve lo borrado', async () => {
      const pedidos = [];
      const dao = {
        eliminar: async (id) => {
          pedidos.push(id);
          return { conversacion: { _id: id, canal: 'instagram' }, mensajesEliminados: 7 };
        },
      };
      const r = await crearConversacionesService(dao).eliminar('abc');
      expect(pedidos).to.deep.equal(['abc']);
      expect(r.mensajesEliminados).to.equal(7);
    });

    it('si no existe devuelve null (no lanza)', async () => {
      const r = await crearConversacionesService({ eliminar: async () => null }).eliminar('nada');
      expect(r).to.equal(null);
    });
  });

  it('ventana de 24 h', () => {
    expect(dentroDeVentana({ ventana24hHasta: new Date(ahora.getTime() + HORA) }, ahora)).to.equal(true);
    expect(dentroDeVentana({ ventana24hHasta: hace(1) }, ahora)).to.equal(false);
    expect(dentroDeVentana({}, ahora)).to.equal(false);
  });
});
