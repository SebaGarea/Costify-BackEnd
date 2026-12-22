/**
 * @swagger
 * tags:
 *   name: Productos
 *   description: Endpoints para gestión de productos
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     Producto:
 *       type: object
 *       properties:
 *         _id:
 *           type: string
 *         nombre:
 *           type: string
 *         descripcion:
 *           type: string
 *         planillaCosto:
 *           type: string
 *         imagenes:
 *           type: array
 *           items:
 *             type: string
 *         catalogo:
 *           type: string
 *         modelo:
 *           type: string
 *         activo:
 *           type: boolean
 *         precio:
 *           type: number
 *         stock:
 *           type: number
 *           description: Stock total. Con variantes es la suma de las variantes. Se cambia con PATCH /productos/{id}/stock (el PUT lo ignora).
 *         variantes:
 *           type: array
 *           description: Variantes con stock propio (por ejemplo color de estructura). Vacío = el producto usa solo stock. En POST y PUT se manda como JSON; en el PUT, las que ya existen (con _id) conservan su stock.
 *           items:
 *             type: object
 *             properties:
 *               _id:
 *                 type: string
 *               nombre:
 *                 type: string
 *                 maxLength: 60
 *                 example: Estructura negra
 *               stock:
 *                 type: integer
 *                 minimum: 0
 *         descripcionBot:
 *           type: string
 *           maxLength: 1000
 *           description: Texto para clientes del bot de ventas. Si está vacío se usa descripcion.
 *         diasEntregaConStock:
 *           type: integer
 *           minimum: 0
 *           maximum: 365
 *           default: 2
 *           description: Días para despachar si hay stock (0 o 1 = inmediato).
 *         diasFabricacion:
 *           type: integer
 *           minimum: 0
 *           maximum: 365
 *           nullable: true
 *           description: Días para fabricarlo a pedido si no hay stock. Vacío = no informado.
 *         visibleEnBot:
 *           type: boolean
 *           default: true
 *           description: Si es false el bot no ofrece el producto (sigue activo en Costify).
 *         variante:
 *           type: string
 *           maxLength: 50
 *           example: paraiso
 *           description: Madera o terminación, para agrupar variantes de un mismo modelo. Se guarda en minúscula.
 */

/**
 * @swagger
 * /productos:
 *   post:
 *     summary: Crea un nuevo producto
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               nombre:
 *                 type: string
 *               descripcion:
 *                 type: string
 *               planillaCosto:
 *                 type: string
 *               imagenes:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Archivos de imagen (hasta 10, máximo 5 MB cada uno, JPG, PNG o WEBP)
 *               catalogo:
 *                 type: string
 *               modelo:
 *                 type: string
 *               precio:
 *                 type: number
 *               stock:
 *                 type: number
 *               descripcionBot:
 *                 type: string
 *                 maxLength: 1000
 *                 description: Texto para clientes del bot de ventas. Si está vacío se usa descripcion.
 *               diasEntregaConStock:
 *                 type: integer
 *                 minimum: 0
 *                 maximum: 365
 *                 default: 2
 *                 description: Días para despachar si hay stock (0 o 1 = inmediato).
 *               diasFabricacion:
 *                 type: integer
 *                 minimum: 0
 *                 maximum: 365
 *                 nullable: true
 *                 description: Días para fabricarlo a pedido si no hay stock. Vacío = no informado.
 *               visibleEnBot:
 *                 type: boolean
 *                 default: true
 *                 description: Si es false el bot no ofrece el producto (sigue activo en Costify).
 *               variante:
 *                 type: string
 *                 maxLength: 50
 *                 example: paraiso
 *                 description: Madera o terminación, para agrupar variantes de un mismo modelo. Se guarda en minúscula.
 *     responses:
 *       201:
 *         description: Producto creado exitosamente
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Producto'
 *       400:
 *         description: Datos inválidos o imágenes fuera de los límites
 */

/**
 * @swagger
 * /productos:
 *   get:
 *     summary: Obtiene todos los productos
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Lista de productos
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Producto'
 */

/**
 * @swagger
 * /productos/{id}:
 *   get:
 *     summary: Obtiene un producto por ID
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: ID del producto
 *     responses:
 *       200:
 *         description: Producto encontrado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Producto'
 *       404:
 *         description: Producto no encontrado
 */

/**
 * @swagger
 * /productos/catalogo/{catalogo}:
 *   get:
 *     summary: Obtiene productos por catálogo
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: catalogo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Nombre del catálogo
 *     responses:
 *       200:
 *         description: Productos encontrados
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Producto'
 *       404:
 *         description: Productos no encontrados
 */

/**
 * @swagger
 * /productos/modelo/{modelo}:
 *   get:
 *     summary: Obtiene productos por modelo
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: modelo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Nombre del modelo
 *     responses:
 *       200:
 *         description: Productos encontrados
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Producto'
 *       404:
 *         description: Productos no encontrados
 */

/**
 * @swagger
 * /productos/{id}:
 *   put:
 *     summary: Actualiza un producto por ID
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: ID del producto
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               nombre:
 *                 type: string
 *               descripcion:
 *                 type: string
 *               planillaCosto:
 *                 type: string
 *               imagenes:
 *                 type: array
 *                 items:
 *                   type: string
 *                 description: Archivos de imagen (hasta 10, máximo 5 MB cada uno, JPG, PNG o WEBP)
 *               catalogo:
 *                 type: string
 *               modelo:
 *                 type: string
 *               precio:
 *                 type: number
 *               stock:
 *                 type: number
 *               descripcionBot:
 *                 type: string
 *                 maxLength: 1000
 *                 description: Texto para clientes del bot de ventas. Si está vacío se usa descripcion.
 *               diasEntregaConStock:
 *                 type: integer
 *                 minimum: 0
 *                 maximum: 365
 *                 default: 2
 *                 description: Días para despachar si hay stock (0 o 1 = inmediato).
 *               diasFabricacion:
 *                 type: integer
 *                 minimum: 0
 *                 maximum: 365
 *                 nullable: true
 *                 description: Días para fabricarlo a pedido si no hay stock. Vacío lo borra.
 *               visibleEnBot:
 *                 type: boolean
 *                 default: true
 *                 description: Si es false el bot no ofrece el producto (sigue activo en Costify).
 *               variante:
 *                 type: string
 *                 maxLength: 50
 *                 example: paraiso
 *                 description: Madera o terminación, para agrupar variantes de un mismo modelo. Se guarda en minúscula.
 *     responses:
 *       200:
 *         description: Producto actualizado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Producto'
 *       400:
 *         description: Datos inválidos o imágenes fuera de los límites
 *       404:
 *         description: Producto no encontrado
 */

/**
 * @swagger
 * /productos/{id}:
 *   delete:
 *     summary: Elimina un producto por ID
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: ID del producto
 *     responses:
 *       200:
 *         description: Producto eliminado
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 mensaje:
 *                   type: string
 *                 producto:
 *                   $ref: '#/components/schemas/Producto'
 *       404:
 *         description: Producto no encontrado
 */
/**
 * @swagger
 * /productos/bot/catalogo:
 *   get:
 *     summary: Catálogo del bot de ventas (qué le falta a cada producto)
 *     description: |
 *       Cada producto con su estado para el bot (listo, incompleto u oculto), lo que le falta
 *       (descripcion, precio, foto, diasFabricacion), avisos (variante) y la vista previa tal como
 *       la ve el cliente. Nunca incluye costos ni la plantilla. Los ocultos no cuentan en el total.
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Resumen y productos
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 resumen:
 *                   type: object
 *                   properties:
 *                     total: { type: integer }
 *                     listos: { type: integer }
 *                     incompletos: { type: integer }
 *                     ocultos: { type: integer }
 *                 productos:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       _id: { type: string }
 *                       nombre: { type: string }
 *                       variante: { type: string }
 *                       estado: { type: string, enum: [listo, incompleto, oculto] }
 *                       faltantes: { type: array, items: { type: string, enum: [descripcion, precio, foto, diasFabricacion] } }
 *                       avisos: { type: array, items: { type: string, enum: [variante] } }
 *                       vistaPrevia: { type: object, description: Producto tal como lo ve el cliente en el bot }
 */

/**
 * @swagger
 * /productos/{id}/stock:
 *   patch:
 *     summary: Ajusta el stock de un producto o de una de sus variantes
 *     description: Atómico y nunca deja el stock negativo. Mandá delta (sumar o restar) o valor (fijar), uno de los dos. Si el producto tiene variantes, varianteId es obligatorio.
 *     tags: [Productos]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               varianteId:
 *                 type: string
 *               delta:
 *                 type: integer
 *                 example: -1
 *               valor:
 *                 type: integer
 *                 minimum: 0
 *     responses:
 *       200:
 *         description: Producto actualizado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Producto'
 *       400:
 *         description: Datos inválidos, stock insuficiente o falta elegir la variante
 *       404:
 *         description: Producto o variante no encontrados
 *       409:
 *         description: El stock cambió mientras se ajustaba; reintentar
 */
