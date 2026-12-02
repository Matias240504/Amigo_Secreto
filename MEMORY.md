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

## Pendientes detectados en la auditoría visual/funcional

En la auditoría en vivo sobre `http://localhost:3005` (0 errores de consola) se identificaron 4 mejoras pendientes por aplicar:

1. **[Crítico] Layout tablet/escritorio estrecho (`~780–900px`):** En `.room-grid` de 2 columnas, la tarjeta `Participantes` queda muy angosta y comprime el nombre del participante cuando conviven avatar, nombre, tag `Tú`, código de respaldo, estado de conexión y botón `×`. *Solución sugerida:* subir el breakpoint de 2 columnas a `900px` o permitir `flex-wrap` en `.participant-item`.
2. **[Medio] Toast solapado:** El `.toast` inferior centrado (`bottom: 22px`) se superpone sobre botones del Panel del Owner. *Solución sugerida:* moverlo a esquina superior derecha con `pointer-events: none`.
3. **[Medio] Cambio de usuario tras pulsar `Salir`:** En `public/app.js`, al enviar `join-form` tras pulsar `Salir`, se sigue enviando `savedCreds.sessionToken` aunque el usuario escriba un nombre diferente, recuperando la sesión anterior. *Solución sugerida:* enviar `sessionToken` solo en recarga automática o cuando el nombre coincida.
4. **[Bajo] Pulido visual y discreción del PIN:** Centrar `#auth-view` en escritorio, ajustar el estilo del radio no seleccionado en `.pill-option`, y evaluar ocultar la pista del PIN por defecto (`1234 por defecto en ANGEL`) en la UI.
