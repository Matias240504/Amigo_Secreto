# Juego del Ángel — Amigo Secreto en Tiempo Real

Aplicación web ligera en **Node.js + Express + WebSockets (`ws`) + Vanilla JS** para organizar sorteos de Amigo Secreto / Juego del Ángel entre amigos en tiempo real.

## Características

- **Sala de espera en tiempo real:** Los jugadores ven en vivo quiénes se conectan.
- **Recuperación segura de sesión:** Recargar la página recupera automáticamente tu sesión (`sessionToken` en `localStorage`). Si cambias de dispositivo tras el sorteo, puedes recuperar tu resultado con tu código personal de 4 caracteres (evitando que otros suplanten tu nombre).
- **Panel del Owner:** Crea salas nuevas con tu propio PIN o administra la sala principal (`ANGEL`). Permite sortear, remover participantes en espera o reiniciar la sala.
- **Algoritmo estricto (Sattolo):** Garantiza asignación 1 a 1 en ciclo cerrado (`nadie se saca a sí mismo` y `nadie se repite`).
- **Privacidad total:** Cada cliente recibe únicamente su propia asignación desde el servidor, con botón **Mostrar / Ocultar** en pantalla.

## Ejecutar en local

```bash
npm install
npm start
```

Abre `http://localhost:3000`.

- Sala principal por defecto: `ANGEL`
- PIN de Owner por defecto para `ANGEL`: `1234` (puedes cambiarlo con la variable de entorno `OWNER_PIN`)

### Pruebas automáticas

```bash
npm test
```

## Despliegue en Railway

1. Sube este proyecto a un repositorio de GitHub (o usa `railway up` con Railway CLI).
2. Crea un nuevo proyecto en [Railway](https://railway.app) conectado a tu repositorio.
3. Railway detectará `package.json` y ejecutará `npm start` automáticamente usando `process.env.PORT`.
4. *(Opcional)* En **Variables** dentro de Railway, define:
   - `OWNER_PIN=tu_pin_secreto` (cambia el PIN por defecto de la sala `ANGEL`).
5. Genera el dominio público en **Settings → Networking → Generate Domain** y comparte el enlace con tus amigos.
