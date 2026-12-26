import { Router } from "express";
import passport from "passport";
import rateLimit from "express-rate-limit";
import { botController } from "../controllers/bot.controller.js";
import { requireRole } from "../middlewares/auth/requireRole.js";

export const router = Router();

const auth = passport.authenticate("jwt", { session: false });
const soloAdmin = [auth, requireRole("admin")];

// Cada mensaje de prueba usa la IA (cuesta): se limita.
const pruebaLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas pruebas seguidas. Esperá un momento." },
});

// Webhook de Instagram: sin login, lo llama Meta. El POST se valida con la firma (META_APP_SECRET).
router.get("/instagram/webhook", botController.verificarWebhookInstagram);
router.post("/instagram/webhook", botController.recibirWebhookInstagram);

// Modo prueba: simula un mensaje entrante sin mandar nada a Meta.
router.post("/instagram/prueba", ...soloAdmin, pruebaLimiter, botController.probarInstagram);

// Anuncios e historias desde los que escriben, y el producto de cada uno.
router.get("/origenes", ...soloAdmin, botController.listarOrigenes);
router.put("/origenes/:id", ...soloAdmin, botController.asignarProductosOrigen);
router.delete("/origenes/:id", ...soloAdmin, botController.eliminarOrigen);

// Bandeja de conversaciones.
router.get("/conversaciones", ...soloAdmin, botController.listarConversaciones);
router.get("/conversaciones/:id", ...soloAdmin, botController.verConversacion);
router.post("/conversaciones/:id/devolver-al-bot", ...soloAdmin, botController.devolverAlBot);
router.post("/conversaciones/:id/pasar-a-humano", ...soloAdmin, botController.pasarAHumano);
// Borra la conversación y sus mensajes solo en Costify (no toca Instagram).
router.delete("/conversaciones/:id", ...soloAdmin, botController.eliminarConversacion);
