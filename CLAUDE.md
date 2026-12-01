# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Proyecto

Paisaje de Marte en tiempo real con **Vite + Three.js** (JS plano, sin framework ni TypeScript). No hay lint ni tests unitarios; la verificación es `npm run check`.

## Comandos

- `npm run dev`: servidor de desarrollo en **http://localhost:5180** (el 5173 lo ocupa Docker/WSL en esta máquina).
- `npm run build`: build de producción en `dist/`. El aviso de chunk > 500 kB es Three.js y es esperado.
- `npm run check`: levanta su propio Vite (puerto 5199), abre la página en el **Chrome instalado** en modo headless mediante `playwright-core` (nunca descarga navegadores; WebGL vía SwiftShader). Guarda `screenshots/check.png` (vista inicial), maneja el rover con W+A unos segundos, guarda `screenshots/check-drive.png` (huellas y seguimiento) y muestra los `console.log` de la página. Falla (código 1) si hay errores/warnings de consola, `pageerror`, `requestfailed` o si el rover no se movió. Abre la página con `?maxdt=1`, porque SwiftShader da unos 2 fps y con el tope normal de 0,1 s por frame la simulación iría a cámara lenta. Ruta de Chrome alternativa: variable `CHROME_PATH`.
- `npm install` ejecuta `postinstall` → `scripts/copy-draco.mjs`, que copia el decodificador Draco de three a `public/draco/` (ignorado en git). El GLB del rover lo necesita.

Node se instaló con winget en `C:\Program Files\nodejs`. Si una shell vieja no lo encuentra, antepón esa ruta al `PATH`.

## Arquitectura (`src/`)

- `main.js`: renderer (ACESFilmic, sombras PCF), mapa de entorno PMREM generado del propio cielo (solo para el rover), elige el punto de salida del rover (alto y plano, sin duna detrás), encuadra con el sol a la izquierda y las lunas a la derecha, cámara de persecución sobre OrbitControls (sigue al rover, se coloca detrás al manejar y sube si una duna tapa la vista), la luz del sol y su sombra viajan con el rover, post-procesado (`RenderPass` → `UnrealBloomPass` → `OutputPass`) y bucle. Pone `window.__sceneReady = true` 5 frames después de cargar el rover; `check.mjs` espera esa bandera. `window.__rover` expone el estado de conducción.
- `terrain.js`: `heightAt(x, z)` es el ruido analítico; **`surfaceHeight(x, z)` es la altura exacta de la malla** (interpola el mismo triángulo que dibuja la GPU). Usa `surfaceHeight` para apoyar cualquier cosa (rover, rocas, cámara), o flotará o se hundirá entre vértices (celda de 4,7 m).
- `rover.js`: `loadRover` carga `public/models/perseverance.glb` (modelo oficial de la NASA, Draco + webp) y lo escala por el ancho real (2,7 m; el modelo ya viene en metros). Pone `transmission = 0` porque la cubierta se ve como vidrio, y escribe en consola la lista de piezas que son cámaras (`window.__roverCameras`). `createDriver` implementa WASD (Shift = rápido) y choques con rocas grandes. Pega el rover al terreno con 4 puntos de contacto (cabeceo y alabeo). Límites: el cuadrado del mapa de huellas. Las 6 ruedas son una sola malla (`Wheels_objs`), así que no giran.
- `tracks.js`: las huellas se pintan en un render target de 4096² que cubre 256 m alrededor de la salida (sellos con blending MAX y textura de garras). El material del terreno lo lee vía `onBeforeCompile` y oscurece la arena, así que las huellas nunca flotan.
- `sky.js`: domo con `ShaderMaterial` (degradado caramelo, disco solar, halo, bruma en el horizonte). Exporta `SUN_DIR` (fuente única de la dirección del sol) y `SKY_FOG`.
- `lighting.js`: luz direccional cálida con sombras + hemisférica.
- `rocks.js`: 4 geometrías de roca deformadas con ruido (`mergeVertices` para normales suaves) en `InstancedMesh`, distribuidas delante de la salida del rover (12 m libres). Devuelve `colliders` de las rocas grandes.
- `moons.js`: Fobos y Deimos colocadas por ángulo (yaw/elevación) relativo a la cámara para que siempre queden en el encuadre inicial.
- `dust.js`: `Points` de polvo que siguen a la cámara y derivan con el viento.

Gotcha de Three r187: `PCFSoftShadowMap` y `THREE.Clock` están retirados o deprecados y emiten warnings, lo que hace fallar `check`.
