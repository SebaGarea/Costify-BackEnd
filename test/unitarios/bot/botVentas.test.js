import { expect } from 'chai';
import sinon from 'sinon';
import {
  crearBotVentas,
  pidePersona,
  textoDerivacion,
  limiteMensajesHora,
  TEXTO_LIMITE,
} from '../../../src/services/botVentas.service.js';

const CONV = { _id: 'c1', canal: 'instagram', estado: 'bot' };
const MSG = { rol: 'cliente', tipo: 'texto', fecha: new Date('2026-12-23T10:00:00-03:00'), texto: '¿Cuánto sale la mesa ratona?' };
const INFO = {
  infoPublica: { horarioAtencion: 'Lun a vie 9 a 18' },
  botActivo: true,
  botActivoPorCanal: { instagram: true, messenger: false, whatsapp: false },
};

describe('botVentas.service (decide qué hace el bot)', () => {
  let conversaciones;
  let responder;
  let herramientas;
  let derivacion;

  const crear = (info = INFO) =>
    crearBotVentas({
      conversaciones,
      responder,
      getInfoPublica: async () => info,
      crearHerramientas: ({ onDerivar }) => {
        herramientas.onDerivar = onDerivar;
        return herramientas;
      },
    });

  beforeEach(() => {
    derivacion = null;
    conversaciones = {
      derivar: sinon.stub().resolves(),
      contarMensajesCliente: sinon.stub().resolves(1),
      historialParaIA: sinon.stub().resolves([{ role: 'user', content: MSG.texto }]),
    };
    responder = sinon.stub().resolves({ ok: true, texto: 'Sale $120.000.', herramientas: [] });
    herramientas = { tools: [{ name: 'buscarProductos' }], executeTool: sinon.stub(), derivacion: () => derivacion };
  });

  afterEach(() => {
    delete process.env.BOT_LIMITE_MENSAJES_HORA;
  });

  it('si la IA pidió fotos de productos, las devuelve junto con el texto', async () => {
    herramientas.fotos = () => ['https://x.test/kiri.jpg'];
    const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG });
    expect(r).to.deep.equal({ accion: 'responder', texto: 'Sale $120.000.', fotos: ['https://x.test/kiri.jpg'] });
  });

  it('sin fotos pedidas, la respuesta no trae la clave fotos', async () => {
    herramientas.fotos = () => [];
    const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG });
    expect(r).to.deep.equal({ accion: 'responder', texto: 'Sale $120.000.' });
  });

  it('responde con la IA usando el historial y las herramientas públicas', async () => {
    const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG });

    expect(r).to.deep.equal({ accion: 'responder', texto: 'Sale $120.000.' });
    const args = responder.firstCall.args[0];
    expect(args.mensajes).to.deep.equal([{ role: 'user', content: MSG.texto }]);
    expect(args.tools).to.equal(herramientas.tools);
    expect(conversaciones.historialParaIA.calledOnceWith('c1', { fecha: MSG.fecha })).to.equal(true);
    expect(conversaciones.derivar.called).to.equal(false);
  });

  describe('no responde', () => {
    it('con el bot apagado en general o en ese canal', async () => {
      for (const info of [{ ...INFO, botActivo: false }, { ...INFO, botActivoPorCanal: { instagram: false } }, { ...INFO, botActivoPorCanal: undefined }]) {
        expect(await crear(info).procesarMensaje({ conversacion: CONV, mensaje: MSG })).to.deep.equal({ accion: 'nada', razon: 'bot_apagado' });
      }
      expect(responder.called).to.equal(false);
    });

    it('con la conversación en manos de una persona (estado humano)', async () => {
      const r = await crear().procesarMensaje({ conversacion: { ...CONV, estado: 'humano' }, mensaje: MSG });
      expect(r).to.deep.equal({ accion: 'nada', razon: 'conversacion_en_humano' });
      expect(responder.called).to.equal(false);
      expect(conversaciones.contarMensajesCliente.called).to.equal(false);
    });
  });

  describe('dudas pendientes', () => {
    it('le da a la IA una forma de anotar la duda en la conversación, sin derivar', async () => {
      conversaciones.anotarPregunta = sinon.stub().resolves();
      let deps;
      const bot = crearBotVentas({
        conversaciones,
        responder,
        getInfoPublica: async () => INFO,
        crearHerramientas: (d) => {
          deps = d;
          return herramientas;
        },
      });
      await bot.procesarMensaje({ conversacion: CONV, mensaje: MSG });
      await deps.onAnotarPregunta({ pregunta: '¿cómo se fija?' });
      expect(conversaciones.anotarPregunta.calledOnceWith('c1', { pregunta: '¿cómo se fija?' })).to.equal(true);
      expect(conversaciones.derivar.called).to.equal(false);
    });
  });

  describe('reacciones, emojis y menciones', () => {
    const msg = (extra) => ({ ...MSG, ...extra });

    it('un emoji solo (reacción a una historia) se contesta con ❤️, sin IA ni derivar', async () => {
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: msg({ texto: '🔥' }) });
      expect(r).to.deep.equal({ accion: 'responder', texto: '❤️' });
      expect(responder.called).to.equal(false);
      expect(conversaciones.derivar.called).to.equal(false);
    });

    it('al mismo cliente se le agradece una sola vez cada 24 h', async () => {
      let t = Date.parse('2026-12-23T10:00:00Z');
      const bot = crearBotVentas({
        conversaciones,
        responder,
        getInfoPublica: async () => INFO,
        crearHerramientas: () => herramientas,
        ahora: () => new Date(t),
      });
      expect((await bot.procesarMensaje({ conversacion: CONV, mensaje: msg({ texto: '❤️' }) })).accion).to.equal('responder');
      expect(await bot.procesarMensaje({ conversacion: CONV, mensaje: msg({ texto: '👍' }) })).to.deep.equal({ accion: 'nada', razon: 'ya_agradecido' });
      t += 25 * 60 * 60 * 1000;
      expect((await bot.procesarMensaje({ conversacion: CONV, mensaje: msg({ texto: '❤️' }) })).accion).to.equal('responder');
    });

    it('un texto con letras no es una reacción: va a la IA', async () => {
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: msg({ texto: '👍 dale, ¿precio?' }) });
      expect(r.accion).to.equal('responder');
      expect(responder.calledOnce).to.equal(true);
    });

    it('el corazón/sticker de Instagram se trata como un emoji: ❤️ y no se deriva', async () => {
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: msg({ tipo: 'sticker', texto: '' }) });
      expect(r).to.deep.equal({ accion: 'responder', texto: '❤️' });
      expect(conversaciones.derivar.called).to.equal(false);
    });

    it('mención en una historia: agradece sin derivar ni avisar', async () => {
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: msg({ tipo: 'mencion_historia', texto: '[Te mencionó en una historia]' }) });
      expect(r.accion).to.equal('responder');
      expect(r.texto).to.match(/Gracias por etiquetarnos/);
      expect(conversaciones.derivar.called).to.equal(false);
    });

    it('reacción a un mensaje: no contesta', async () => {
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: msg({ tipo: 'reaccion', texto: '[Reaccionó ❤️ a un mensaje]' }) });
      expect(r).to.deep.equal({ accion: 'nada', razon: 'reaccion' });
    });

    it('si la conversación está con una persona, no contesta nada', async () => {
      const r = await crear().procesarMensaje({ conversacion: { ...CONV, estado: 'humano' }, mensaje: msg({ texto: '❤️' }) });
      expect(r.accion).to.equal('nada');
    });
  });

  describe('límite de mensajes por hora', () => {
    it('al pasar el límite deriva con un aviso y no llama a la IA', async () => {
      conversaciones.contarMensajesCliente.resolves(31);
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG });

      expect(r).to.deep.equal({ accion: 'derivar', motivo: 'limite_mensajes', texto: TEXTO_LIMITE });
      expect(conversaciones.derivar.firstCall.args[1].motivo).to.equal('limite_mensajes');
      expect(responder.called).to.equal(false);
      // cuenta la última hora
      const desde = conversaciones.contarMensajesCliente.firstCall.args[1];
      expect(Date.now() - desde.getTime()).to.be.closeTo(60 * 60 * 1000, 1000);
    });

    it('justo en el límite todavía responde', async () => {
      conversaciones.contarMensajesCliente.resolves(30);
      expect((await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG })).accion).to.equal('responder');
    });

    it('BOT_LIMITE_MENSAJES_HORA lo configura (inválido → 30)', () => {
      expect(limiteMensajesHora()).to.equal(30);
      process.env.BOT_LIMITE_MENSAJES_HORA = '10';
      expect(limiteMensajesHora()).to.equal(10);
      for (const v of ['0', '-5', 'muchos', '2.5']) {
        process.env.BOT_LIMITE_MENSAJES_HORA = v;
        expect(limiteMensajesHora(), v).to.equal(30);
      }
    });
  });

  describe('reglas fijas (sin IA)', () => {
    it('audio, video, ubicación u otro → deriva con el horario', async () => {
      for (const tipo of ['audio', 'video', 'ubicacion', 'otro']) {
        conversaciones.derivar.resetHistory();
        const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: { ...MSG, tipo, texto: '' } });
        expect(r, tipo).to.deep.equal({
          accion: 'derivar',
          motivo: 'mensaje_no_texto',
          texto: 'Te paso con una persona del equipo, que te responde a la brevedad. Horario de atención: Lun a vie 9 a 18',
        });
        expect(conversaciones.derivar.firstCall.args[1].motivo).to.equal('mensaje_no_texto');
      }
      expect(responder.called).to.equal(false);
    });

    it('una imagen la ve la IA (fotos del espacio para trabajos a medida)', async () => {
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: { ...MSG, tipo: 'imagen' } });
      expect(r.accion).to.equal('responder');
    });

    it('pedir una persona o un reclamo → deriva sin IA', async () => {
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: { ...MSG, texto: 'Quiero hablar con un humano' } });
      expect(r.motivo).to.equal('palabra_clave');
      expect(conversaciones.derivar.firstCall.args[1].resumen).to.include('Quiero hablar con un humano');
      expect(responder.called).to.equal(false);
    });

    it('detecta pedidos de persona sin falsos positivos comunes', () => {
      for (const t of ['Quiero hablar con un HUMANO', 'necesito hablar con alguien', '¿Puedo hablar con el dueño?', 'tengo un reclamo', 'es una estafa', 'Hablar con Sebi', 'una persona real por favor']) {
        expect(pidePersona(t), t).to.equal(true);
      }
      for (const t of ['mesa para 6 personas', 'precio de la mesa', 'la quiero en paraíso', '', undefined, 'humanidad']) {
        expect(pidePersona(t), String(t)).to.equal(false);
      }
    });
  });

  describe('la IA', () => {
    it('si deriva con su herramienta, se usa su texto y no se deriva dos veces', async () => {
      responder.callsFake(async () => {
        derivacion = { motivo: 'a_medida', resumen: 'Mesa 2x1' };
        return { ok: true, texto: 'Perfecto, le paso tus medidas a Sebi.', herramientas: ['derivarAHumano'] };
      });
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG });

      expect(r).to.deep.equal({ accion: 'derivar', motivo: 'a_medida', texto: 'Perfecto, le paso tus medidas a Sebi.' });
      expect(conversaciones.derivar.called).to.equal(false); // lo hace onDerivar de la herramienta
    });

    it('onDerivar de las herramientas deriva ESTA conversación', async () => {
      await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG });
      await herramientas.onDerivar({ motivo: 'compra', resumen: 'x' });
      expect(conversaciones.derivar.calledOnceWith('c1', { motivo: 'compra', resumen: 'x' })).to.equal(true);
    });

    it('si la IA falla → deriva por error_ia con el texto fijo', async () => {
      responder.resolves({ ok: false, motivo: 'error_ia', herramientas: [] });
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG });

      expect(r.accion).to.equal('derivar');
      expect(r.motivo).to.equal('error_ia');
      expect(r.texto).to.equal(textoDerivacion('Lun a vie 9 a 18'));
      expect(conversaciones.derivar.firstCall.args[1]).to.deep.equal({ motivo: 'error_ia', resumen: 'El bot no pudo responder (error_ia).' });
    });

    it('si la IA derivó y después falló, no se deriva otra vez', async () => {
      responder.callsFake(async () => {
        derivacion = { motivo: 'reclamo', resumen: 'r' };
        return { ok: false, motivo: 'error_ia', herramientas: ['derivarAHumano'] };
      });
      const r = await crear().procesarMensaje({ conversacion: CONV, mensaje: MSG });
      expect(r.motivo).to.equal('reclamo');
      expect(conversaciones.derivar.called).to.equal(false);
    });
  });

  it('textoDerivacion sin horario cargado', () => {
    expect(textoDerivacion('')).to.equal('Te paso con una persona del equipo, que te responde a la brevedad.');
  });
});
