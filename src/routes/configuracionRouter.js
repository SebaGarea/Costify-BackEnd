import { Router } from "express";
import passport from "passport";
import { ConfiguracionController } from "../controllers/configuracion.controller.js";
import { requireRole } from "../middlewares/auth/requireRole.js";
import { soloAdminParaBot, validacionBotVentas } from "../middlewares/validations/configuracion.validation.js";

export const router = Router();

const auth = passport.authenticate("jwt", { session: false });

router.get("/", auth, ConfiguracionController.get);
router.get("/info-publica", auth, requireRole("admin"), ConfiguracionController.getInfoPublica);
// Los campos del bot de ventas (infoPublica, botActivo, botActivoPorCanal) son solo para admin.
router.put("/", auth, soloAdminParaBot, validacionBotVentas, ConfiguracionController.update);
router.post("/aplicar-precio-pintura", auth, ConfiguracionController.aplicarATodas);
