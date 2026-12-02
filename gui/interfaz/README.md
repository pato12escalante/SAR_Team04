# Interfaz AGV SAR (Next.js)

Consola web del AGV Mecanum con brazo de 4 GDL: vista 3D con la malla del CAD, articulaciones, brazo físico (PCA9685), base Mecanum, rutas, cinemática inversa (NR/LM/analítica, recta LSPB), visión con webcam externa (ArUco de la pieza, del AGV y de la arena) y rescate autónomo, banco de motores V6 y control Xbox.

Es una app estática (`output: "export"`): no necesita servidor Node en producción.

## Cómo se conecta al robot

El navegador no puede abrir el puerto USB/COM, así que la interfaz habla con `../consola/consola.py` (servidor Python local en `http://127.0.0.1:8765`), que es quien abre el USB o el WiFi del ESP32.

- **Con `consola.py` corriendo**: modo *Local*, con hardware.
- **Sin él**: modo *Demo*. La simulación, la IK, las trayectorias y el área de trabajo funcionan igual en el navegador, porque la cinemática está portada a JS en `lib/kin.js`. La interfaz busca el servidor cada 6 s y se conecta sola en cuanto aparece.

## Uso diario (sin internet, red CartPI-AGV)

```
cd interfaz && npm install && npm run build     # una vez, o tras cambiar la interfaz
cd ../consola && python consola.py              # abre http://127.0.0.1:8765
```

`consola.py` sirve esta interfaz desde `interfaz/out`. La consola anterior sigue disponible en `/clasica`.

## Desarrollo

```
cd consola && python consola.py --no-abrir      # backend en :8765
cd interfaz && npm run dev                      # http://localhost:3000
```

`localhost:3000` ya está permitido en el CORS del backend.

## Subirla a un hosting (Vercel, Netlify, GitHub Pages…)

1. `npm run build` genera `out/`. En Vercel basta con importar la carpeta `interfaz` (detecta Next.js). En Netlify o Pages, publica `out/`.
2. Para que la versión publicada maneje el robot desde tu laptop, arranca el backend autorizando ese dominio:
   ```
   python consola.py --origen https://tu-app.vercel.app
   ```
   También puedes usar la variable `AGV_ORIGENES=https://a.app,https://b.app`.
3. Ábrela en Chrome o Edge y acepta el permiso de "acceso a la red local". Sin backend, la página funciona en modo demo; sirve para presentar.

Límites del hosting:
- Conectado a la red **CartPI-AGV** no hay internet. Ahí usa `http://127.0.0.1:8765`, que es la misma interfaz.

## Estructura

| Archivo | Qué hace |
|---|---|
| `lib/engine.js` | Estado y lazos de control (port de `app.js` + `cart.js`): tick de 60 ms, brazo físico, banco V6 con permiso/latido, Xbox, cámara |
| `lib/backend.js` | Cliente de `consola.py` y simulador del modo demo |
| `lib/kin.js` | Cinemática de `modelo.py` en JS (FK, IK, choques, LSPB, área de trabajo) |
| `components/Scene3D.js` | Vista 3D (three.js) con `public/brazo_mesh.json` |
| `components/View*.js` | Pestañas |
| `scripts/malla.mjs` | `npm run malla`: regenera `public/brazo_mesh.json` desde `consola/brazo_mesh.js` |

Atajos: `Esc` PARO, `1`…`6` pestañas, `Espacio` + `WASD`/`QE` base simulada.
