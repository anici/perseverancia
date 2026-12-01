import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { createTerrain } from './terrain.js';
import { createSky, SUN_DIR, SKY_FOG } from './sky.js';
import { createLighting } from './lighting.js';
import { createRocks } from './rocks.js';
import { createMoons } from './moons.js';
import { createDust } from './dust.js';
import { createTracks } from './tracks.js';
import { loadRover, createDriver } from './rover.js';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(SKY_FOG, 0.0016);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 9000);

const terrain = createTerrain();
scene.add(terrain.mesh);
scene.add(createSky());

// Reflejos del rover: mapa de entorno generado a partir del propio cielo
const envScene = new THREE.Scene();
envScene.add(createSky());
const pmrem = new THREE.PMREMGenerator(renderer);
const envMap = pmrem.fromScene(envScene, 0.02).texture;
pmrem.dispose();

// Encuadre: el sol queda a la izquierda del centro, las lunas a la derecha
const sunYaw = Math.atan2(SUN_DIR.x, -SUN_DIR.z);
const viewYaw = sunYaw + THREE.MathUtils.degToRad(16);
const forward = new THREE.Vector3(Math.sin(viewYaw), 0, -Math.cos(viewYaw));

// El rover arranca en un punto alto pero plano (no en el filo de una cresta),
// con vista libre hacia delante y sin una duna que tape la cámara por detrás
const H = terrain.surfaceHeight;
let best = { x: 0, z: 0, h: -Infinity };
for (let x = -120; x <= 120; x += 4) {
  for (let z = -40; z <= 160; z += 4) {
    const h = H(x, z);
    let slope = 0;
    for (const [dx, dz] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) slope = Math.max(slope, Math.abs(H(x + dx, z + dz) - h));
    const ahead = Math.max(0, H(x + forward.x * 40, z + forward.z * 40) - h);
    const behind = Math.max(0, H(x - forward.x * 10, z - forward.z * 10) - h);
    const score = h - slope * 12 - ahead * 2 - behind * 6;
    if (score > best.h) best = { x, z, h: score };
  }
}
const start = new THREE.Vector3(best.x, H(best.x, best.z), best.z);

const lights = createLighting(scene, SUN_DIR);

const rocks = createRocks(H, start, forward);
scene.add(rocks.group);
const moons = createMoons(start.clone().setY(start.y + 3), viewYaw);
scene.add(moons);
const dust = createDust();
scene.add(dust);

const tracks = createTracks(renderer, start, 0.3);
tracks.patch(terrain.mesh.material);

// Cámara de persecución: detrás y un poco por encima del rover; el mouse puede orbitar
const LOOK_HEIGHT = 2.0;
const target = start.clone().setY(start.y + LOOK_HEIGHT);
camera.position.copy(target).addScaledVector(forward, -10).setY(target.y + 1.6);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(target);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 4;
controls.maxDistance = 40;
controls.maxPolarAngle = Math.PI * 0.53;
controls.update();

let driver = null;
loadRover(envMap)
  .then(({ rover, geometry }) => {
    scene.add(rover);
    const heading = Math.atan2(forward.x, forward.z);
    const bounds = { cx: start.x, cz: start.z, half: tracks.size / 2 - 6 };
    driver = createDriver(rover, geometry, H, rocks.colliders, start, heading, bounds);
    window.__rover = driver.state;
  })
  .catch((err) => console.error('[rover] no se pudo cargar el modelo:', err));

function followRover(dt) {
  const p = driver.state.pos;
  const newTarget = new THREE.Vector3(p.x, p.y + LOOK_HEIGHT, p.z);
  const delta = newTarget.clone().sub(controls.target);
  camera.position.add(delta);
  controls.target.copy(newTarget);

  // Al manejar, la cámara se va colocando sola detrás del rover
  if (Math.abs(driver.state.speed) > 0.2) {
    const off = camera.position.clone().sub(newTarget);
    const cur = Math.atan2(off.x, off.z);
    const fwd = driver.forward;
    const want = Math.atan2(-fwd.x, -fwd.z);
    let d = want - cur;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    off.applyAxisAngle(THREE.Object3D.DEFAULT_UP, d * (1 - Math.exp(-dt * 1.8)));
    camera.position.copy(newTarget).add(off);
  }
  // Que ninguna duna se interponga: si el terreno corta la línea cámara→rover, subir la cámara
  let need = H(camera.position.x, camera.position.z) + 1.2;
  for (let i = 1; i < 10; i++) {
    const t = i / 10;
    const x = camera.position.x + (newTarget.x - camera.position.x) * t;
    const z = camera.position.z + (newTarget.z - camera.position.z) * t;
    const clear = H(x, z) + 0.4; // la línea debe pasar por encima de esto en t
    need = Math.max(need, newTarget.y + (clear - newTarget.y) / (1 - t));
  }
  if (camera.position.y < need) camera.position.y += (need - camera.position.y) * (1 - Math.exp(-dt * 6));

  // La sombra del sol viaja con el rover
  lights.sun.target.position.copy(p);
  lights.sun.position.copy(p).addScaledVector(SUN_DIR, 400);
}

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.22, 0.5, 0.95);
composer.addPass(bloom);
composer.addPass(new OutputPass());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// ?maxdt=1 (lo usa npm run check): en el Chrome sin GPU hay ~2 fps y con el tope normal
// de 0,1 s por frame la simulación iría a cámara lenta.
const MAX_DT = Number(new URLSearchParams(location.search).get('maxdt')) || 0.1;
let last = performance.now();
let readyFrames = 0;
renderer.setAnimationLoop((now) => {
  const dt = Math.min((now - last) / 1000, MAX_DT);
  last = now;
  if (driver) {
    driver.update(dt);
    tracks.update(driver.rearContacts());
    followRover(dt);
    if (++readyFrames === 5) window.__sceneReady = true;
  }
  dust.userData.update(dt, camera);
  moons.userData.phobos.rotation.y += dt * 0.01;
  controls.update();
  composer.render();
});
