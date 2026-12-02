# AGENTS.md

Guía para agentes de programación que trabajen en este repositorio (**Juego del Ángel / Amigo Secreto en Tiempo Real**).

## Stack y arquitectura

- **Backend:** Node.js (`>=18`), Express (`express`), WebSockets (`ws`) sobre un único servidor HTTP en `server.js` (usa `process.env.PORT` para compatibilidad con Railway).
- **Lógica de dominio:**
  - `src/draw.js`: Algoritmo de sorteo (`generateDerangement` con Sattolo + `crypto.randomInt`).
  - `src/roomManager.js`: Gestión de salas, participantes, tokens de sesión/Owner, recuperación anti-trampa y persistencia opcional en JSON (`data/rooms.json` o `ROOMS_STORAGE_PATH`).
- **Frontend:** HTML5, CSS3 y JavaScript nativo (Vanilla JS) sin build step en `public/` (`index.html`, `styles.css`, `app.js`).
- **Pruebas:** `node --test` en `test/draw.test.js`.

## Comandos principales

```bash
npm install   # Instalar dependencias
npm start     # Iniciar servidor (http://localhost:3000)
npm run dev   # Modo desarrollo con --watch
npm test      # Ejecutar pruebas unitarias e integración WebSocket
```

## Reglas e invariantes críticos

1. **Privacidad estricta del sorteo:**
   - `RoomManager.getClientState` y los mensajes WebSocket `room_state` **nunca** deben exponer `room.assignments` completo ni el `myAssignment` de otros jugadores, ni siquiera al Owner.
   - Los `recoveryCode` de otros participantes solo se incluyen en `getClientState` cuando `isOwner === true`.

2. **Autorización de Owner y creación de salas:**
   - Solo un Owner autorizado (que conozca `defaultOwnerPin`, configurado vía `process.env.OWNER_PIN`, por defecto `'1234'`) puede crear salas nuevas (`RoomManager.createRoom`).
   - Las acciones administrativas (`runDraw`, `resetRoom`, `removeParticipant`) requieren `ownerToken` válido verificado con `crypto.timingSafeEqual` (`safeEqual`).

3. **Algoritmo del sorteo (`src/draw.js`):**
   - Debe garantizar siempre un desarreglo 1 a 1 (`giverId !== receiverId` para todos y sin receptores repetidos) con mínimo 2 participantes.

4. **Recuperación de sesión anti-trampa:**
   - Recargar el navegador recupera automáticamente vía `sessionToken` en `localStorage`.
   - Reingresar solo con el nombre después de realizado el sorteo (`status === 'drawn'`) exige `recoveryCode` de 4 caracteres; no se permiten nuevos registros tras el sorteo.

5. **Compatibilidad con Railway:**
   - Mantener HTTP y WebSocket en el mismo `server` escuchando en `process.env.PORT` y `0.0.0.0`.
   - No introducir pasos de compilación obligatorios en `package.json` sin actualizar el script `start`.
