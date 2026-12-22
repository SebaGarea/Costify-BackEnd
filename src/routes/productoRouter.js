import { Router } from 'express';
import { productoController } from '../controllers/index.js';
import { validacionCreateProducto, validacionUpdateProducto, validacionIdProducto, validacionAjusteStock } from '../middlewares/validations/index.js';
import { subirImagenesProducto } from '../middlewares/uploadImagenes.js';
import passport from "passport";

export const router = Router();

// subirImagenesProducto va antes de la validación: con multipart, multer es el que arma req.body.
router.post('/',passport.authenticate("jwt", { session: false }), subirImagenesProducto, validacionCreateProducto, productoController.create);
router.get('/',passport.authenticate("jwt", { session: false }), productoController.getAll);
router.get('/bot/catalogo',passport.authenticate("jwt", { session: false }), productoController.getCatalogoBot);
router.get('/:id',passport.authenticate("jwt", { session: false }),validacionIdProducto, productoController.getById);
router.get('/catalogo/:catalogo',passport.authenticate("jwt", { session: false }), productoController.getByCatalogo);
router.put('/:id',passport.authenticate("jwt", { session: false }), subirImagenesProducto, validacionUpdateProducto, productoController.update);
router.patch('/:id/stock',passport.authenticate("jwt", { session: false }), validacionAjusteStock, productoController.ajustarStock);
router.delete('/:id',passport.authenticate("jwt", { session: false }),validacionIdProducto, productoController.delete);
router.get('/modelo/:modelo',passport.authenticate("jwt", { session: false }), productoController.getByModelo);
