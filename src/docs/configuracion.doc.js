/**
 * @swagger
 * tags:
 *   name: Configuracion
 *   description: Preferencias del negocio y del bot de ventas
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     InfoPublica:
 *       type: object
 *       description: Información del negocio que ve el CLIENTE a través del bot de ventas. Separada de perfilNegocio (interno).
 *       properties:
 *         envios:
 *           type: string
 *           maxLength: 2000
 *           description: Zonas, costos y plazos de envío (texto libre).
 *           example: "CABA $8.000, GBA $12.000, interior a convenir. Despacho en 48 h."
 *         formasPago:
 *           type: string
 *           maxLength: 2000
 *         sena:
 *           type: string
 *           maxLength: 2000
 *         retiro:
 *           type: string
 *           maxLength: 2000
 *         garantia:
 *           type: string
 *           maxLength: 2000
 *         horarioAtencion:
 *           type: string
 *           maxLength: 2000
 *         faq:
 *           type: array
 *           maxItems: 30
 *           items:
 *             type: object
 *             required: [pregunta, respuesta]
 *             properties:
 *               pregunta:
 *                 type: string
 *                 maxLength: 200
 *               respuesta:
 *                 type: string
 *                 maxLength: 1000
 *     BotActivoPorCanal:
 *       type: object
 *       description: El bot responde en un canal solo si están prendidos botActivo y el interruptor del canal.
 *       properties:
 *         instagram:
 *           type: boolean
 *           default: false
 *         messenger:
 *           type: boolean
 *           default: false
 *         whatsapp:
 *           type: boolean
 *           default: false
 *     InfoPublicaBot:
 *       type: object
 *       properties:
 *         infoPublica:
 *           $ref: '#/components/schemas/InfoPublica'
 *         botActivo:
 *           type: boolean
 *           default: false
 *         botActivoPorCanal:
 *           $ref: '#/components/schemas/BotActivoPorCanal'
 *     Configuracion:
 *       type: object
 *       properties:
 *         precioPinturaM2:
 *           type: number
 *         materiaPrimaPinturaId:
 *           type: string
 *           nullable: true
 *         porcentajesPlataformas:
 *           type: object
 *           additionalProperties:
 *             type: number
 *         perfilNegocio:
 *           type: string
 *           maxLength: 2000
 *           description: Perfil interno para el asistente IA (puede tener datos privados).
 *         cuentaCobroDefault:
 *           type: string
 *           nullable: true
 *         sociosCaja:
 *           type: array
 *           items:
 *             type: string
 *         infoPublica:
 *           $ref: '#/components/schemas/InfoPublica'
 *         botActivo:
 *           type: boolean
 *         botActivoPorCanal:
 *           $ref: '#/components/schemas/BotActivoPorCanal'
 */

/**
 * @swagger
 * /configuracion:
 *   get:
 *     summary: Obtiene la configuración del negocio
 *     description: Los campos del bot de ventas (infoPublica, botActivo, botActivoPorCanal) solo se devuelven a administradores.
 *     tags: [Configuracion]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Configuración actual
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Configuracion'
 *   put:
 *     summary: Actualiza la configuración (parcial)
 *     description: |
 *       Solo se modifican los campos enviados. En el bot de ventas la actualización es por sección:
 *       guardar los textos no toca los interruptores y prender un canal no toca los demás.
 *       La lista faq se reemplaza entera; las preguntas sin pregunta o sin respuesta se descartan.
 *       infoPublica, botActivo y botActivoPorCanal requieren rol admin.
 *     tags: [Configuracion]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               precioPinturaM2:
 *                 type: number
 *               materiaPrimaPinturaId:
 *                 type: string
 *                 nullable: true
 *               porcentajesPlataformas:
 *                 type: object
 *               perfilNegocio:
 *                 type: string
 *               infoPublica:
 *                 $ref: '#/components/schemas/InfoPublica'
 *               botActivo:
 *                 type: boolean
 *               botActivoPorCanal:
 *                 $ref: '#/components/schemas/BotActivoPorCanal'
 *     responses:
 *       200:
 *         description: Configuración actualizada
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Configuracion'
 *       400:
 *         description: Datos inválidos
 *       403:
 *         description: Los campos del bot de ventas requieren rol admin
 */

/**
 * @swagger
 * /configuracion/info-publica:
 *   get:
 *     summary: Información pública y estado del bot de ventas (lectura interna)
 *     description: Lo que puede ver el bot. Nunca incluye perfilNegocio ni datos internos. Solo admin.
 *     tags: [Configuracion]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Información pública con valores por defecto
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/InfoPublicaBot'
 *       403:
 *         description: Requiere rol admin
 */

/**
 * @swagger
 * /configuracion/aplicar-precio-pintura:
 *   post:
 *     summary: Aplica el precio de pintura por m² a todas las plantillas
 *     tags: [Configuracion]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [precioPinturaM2]
 *             properties:
 *               precioPinturaM2:
 *                 type: number
 *     responses:
 *       200:
 *         description: Plantillas actualizadas
 *       400:
 *         description: Precio inválido
 */
