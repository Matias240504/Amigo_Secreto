# MEMORY.md

Registro del estado actual, decisiones técnicas y pendientes del proyecto **Juego del Ángel / Amigo Secreto en Tiempo Real**.

## Estado general

- **Repositorio:** `sorteo_angel`
- **Stack:** Node.js (`>=18`), Express (`^4.21.2`), WebSockets (`ws` `^8.18.0`), Vanilla HTML/CSS/JS, pruebas nativas con `node --test`.
- **Despliegue:** Listo para Railway (`npm start`, `process.env.PORT`, `0.0.0.0`, endpoint `/health`, HTTP + WS en el mismo servidor).

## Lo construido hasta ahora

1. **Backend y lógica de dominio:**
   - `src/draw.js`: Algoritmo de desarreglo en ciclo cerrado (`generateDerangement`) con algoritmo de Sattolo + `crypto.randomInt`. Valida mínimo 2 participantes, sin duplicados ni auto-asignaciones.
   - `src/roomManager.js`: Gestión de salas (sala principal `ANGEL` por defecto), creación de salas restringida a Owners que conozcan `defaultOwnerPin` (`process.env.OWNER_PIN || '1234'`), autenticación por `ownerToken` (`crypto.timingSafeEqual`), recuperación de sesión (`sessionToken` + `recoveryCode` de 4 caracteres), bloqueo de nuevos registros tras el sorteo, y persistencia atómica en JSON (`data/rooms.json` o `ROOMS_STORAGE_PATH`).
   - `server.js`: API REST (`/health`, `/api/config`, `/api/rooms/create`, `/api/rooms/owner-login`, `/api/rooms/join`, `/api/rooms/:code/draw`, `/api/rooms/:code/reset`, `/api/rooms/:code/participants/:participantId/remove`) y capa WebSocket con heartbeat (`25s`) y broadcast personalizado por socket (`room_state` sin exponer asignaciones ajenas).

2. **Frontend (`public/`):**
   - `index.html`, `styles.css`, `app.js`: Flujo completo de jugador y Owner, sala de espera en tiempo real, reconexión WebSocket con backoff exponencial, tarjeta de resultado con botón **Mostrar / Ocultar**, copiar enlace de invitación (`?room=CODE`), y controles de Owner (sortear, remover en espera, reiniciar manteniendo lista, vaciar sala).
   - **Rediseño visual:** Aplicado siguiendo `.agents/skills/frontend-design/SKILL.md` manteniendo la paleta original (`#0f1322`, `#171c30`, `#222944`, `#f3f5fc`, `#9da8c7`, `#ff6b6b`, `#f7b731`, `#2ed573`, `#ff4757`), con tipografías `Fraunces` + `Plus Jakarta Sans`, cabecera editorial, pestañas subrayadas, grilla de 2 columnas en escritorio (`.room-grid`) y tarjeta de sobre secreto con borde superior dorado.

3. **Documentación y pruebas:**
   - `README.md`: Guía de uso local y despliegue en Railway.
   - `AGENTS.md`: Reglas, comandos e invariantes críticos para agentes.
   - `test/draw.test.js`: 4 pruebas (validaciones de `generateDerangement`, flujo completo y privacidad en `RoomManager`, restricción de creación de salas a no-Owners, e integración HTTP + WebSocket en tiempo real). **Última ejecución:** `npm test` → 4/4 pasaron.

## Correcciones aplicadas tras la auditoría visual/funcional

Tras la auditoría en vivo (`http://localhost:3005`, 0 errores de consola), se aplicaron y verificaron las 4 correcciones:

1. **[Crítico] Layout tablet/escritorio estrecho (`public/styles.css`):** Se subió el breakpoint de 2 columnas de `.room-grid` a `@media (min-width: 920px)` (sidebar mínimo `290px`) y se habilitó `flex-wrap: wrap` + `flex: 1 1 130px` en `.participant-item` / `.participant-main` para que los nombres nunca se compriman.
2. **[Medio] Toast sin solapamiento (`public/styles.css`):** Se movió `.toast` a la esquina superior derecha (`top: 20px; right: 20px`) con `pointer-events: none` (y ancho adaptado en móvil `<= 520px`) para que no tape los botones del Panel del Owner.
3. **[Medio] Cambio de usuario tras pulsar `Salir` (`public/app.js`):** `saveRoomCredentials` ahora guarda `participantName`; al enviar `join-form`, `sessionToken` solo se reutiliza si el nombre ingresado coincide con el último guardado en esa sala, evitando recuperar silenciosamente al usuario anterior en dispositivos compartidos.
4. **[Bajo] Pulido visual y discreción del PIN (`public/styles.css`, `public/index.html`, `public/app.js`):** Se centró `#auth-view` y `.hero` en la pantalla de ingreso usando `body:has(#auth-view:not(.hidden))`, se estilizó `.pill-option input` con círculo hueco personalizado para radios no seleccionados, y se reemplazó el hint del PIN por defecto (`1234 por defecto en ANGEL`) por `(clave de organizador)`.

## Pendientes actuales

- Sin pendientes bloqueantes. Todas las pruebas (`node --check public/app.js` y `npm test`: 4/4) pasan tras los últimos cambios.
