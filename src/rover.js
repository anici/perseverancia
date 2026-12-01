import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

// Medidas reales del Perseverance (NASA): 3 m de largo, 2,7 m de ancho, 2,2 m de alto (mástil).
// Se escala por el ancho: es la medida que no cambia con la pose del mástil y del brazo.
const ROVER_WIDTH = 2.7;
const ROVER_RADIUS = 1.5; // para colisiones con rocas
const WHEEL_WIDTH = 0.3;
// Piezas del modelo que son cámaras (las tapas y el cableado no cuentan)
const CAMERA_RE = /cam|watson|lens/i;
const NOT_CAMERA_RE = /cover|wiring|bracket/i;

/** Carga el GLB oficial de la NASA, lo escala a tamaño real y lo apoya en y = 0 (local). */
export async function loadRover(envMap) {
  const draco = new DRACOLoader().setDecoderPath('/draco/');
  const loader = new GLTFLoader().setDRACOLoader(draco);
  const gltf = await loader.loadAsync('/models/perseverance.glb');
  draco.dispose();

  const model = gltf.scene;
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const s = ROVER_WIDTH / size.x;
  model.scale.setScalar(s);
  model.position.set(-center.x * s, -box.min.y * s, -center.z * s);

  const rover = new THREE.Group();
  rover.name = 'Perseverance';
  rover.add(model);
  rover.updateMatrixWorld(true);

  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    if (o.material) {
      // la transmisión (vidrio) del modelo hace que la cubierta parezca una caja transparente
      o.material.transmission = 0;
      if (envMap) {
        o.material.envMap = envMap;
        o.material.envMapIntensity = 0.9;
      }
    }
  });

  // Ruedas: definen dónde tocan el suelo y por dónde van las huellas
  const wheels = model.getObjectByName('Wheels_objs');
  const wb = new THREE.Box3().setFromObject(wheels ?? model);
  const wheelRadius = (wb.max.y - wb.min.y) / 2;
  const geometry = {
    trackX: wb.max.x - WHEEL_WIDTH / 2,
    frontZ: wb.max.z - wheelRadius,
    rearZ: wb.min.z + wheelRadius,
    wheelWidth: WHEEL_WIDTH,
  };

  const L = size.z * s, W = size.x * s, Ht = size.y * s;
  console.log(`[rover] Perseverance a escala real: ${L.toFixed(2)} m largo × ${W.toFixed(2)} m ancho × ${Ht.toFixed(2)} m alto (escala ${s.toFixed(3)})`);

  const cameras = [];
  model.traverse((o) => {
    if (o.name && CAMERA_RE.test(o.name) && !NOT_CAMERA_RE.test(o.name)) cameras.push(o.name);
  });
  console.log('[rover] Piezas que son cámaras:\n' + cameras.map((n) => '  - ' + n).join('\n'));
  window.__roverCameras = cameras;

  return { rover, model, geometry, cameras };
}

/** Conducción con WASD (Shift = más rápido). Pega el rover al terreno y lo inclina según la pendiente. */
export function createDriver(rover, geometry, surfaceHeight, colliders, start, heading, bounds) {
  const keys = new Set();
  const DRIVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight'];
  window.addEventListener('keydown', (e) => {
    if (DRIVE_KEYS.includes(e.code)) { keys.add(e.code); e.preventDefault(); }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  const state = {
    pos: new THREE.Vector3(start.x, surfaceHeight(start.x, start.z), start.z),
    heading,
    speed: 0,
    turn: 0,
    pitch: 0,
    roll: 0,
  };
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();

  function axes() {
    fwd.set(Math.sin(state.heading), 0, Math.cos(state.heading));
    right.set(Math.cos(state.heading), 0, -Math.sin(state.heading)); // eje +X local
  }
  function at(lx, lz) {
    return {
      x: state.pos.x + right.x * lx + fwd.x * lz,
      z: state.pos.z + right.z * lx + fwd.z * lz,
    };
  }
  function blocked(x, z) {
    if (Math.abs(x - bounds.cx) > bounds.half || Math.abs(z - bounds.cz) > bounds.half) return true;
    for (const c of colliders) {
      const dx = x - c.x, dz = z - c.z, rr = c.r + ROVER_RADIUS;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }

  function settle(dt, snap) {
    axes();
    const { trackX, frontZ, rearZ } = geometry;
    const h = (lx, lz) => { const p = at(lx, lz); return surfaceHeight(p.x, p.z); };
    const fl = h(trackX, frontZ), fr = h(-trackX, frontZ);
    const rl = h(trackX, rearZ), rr = h(-trackX, rearZ);
    const pitch = Math.atan2((fl + fr - rl - rr) / 2, frontZ - rearZ);
    const roll = Math.atan2((fl + rl - fr - rr) / 2, 2 * trackX);
    const y = (fl + fr + rl + rr) / 4;
    const k = snap ? 1 : 1 - Math.exp(-dt * 10);
    state.pitch += (pitch - state.pitch) * k;
    state.roll += (roll - state.roll) * k;
    state.pos.y += (y - state.pos.y) * k;
    rover.position.copy(state.pos);
    rover.rotation.set(-state.pitch, state.heading, state.roll, 'YXZ');
  }

  function update(dt) {
    const throttle = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    const steer = (keys.has('KeyA') ? 1 : 0) - (keys.has('KeyD') ? 1 : 0);
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const maxV = boost ? 7 : 3.5;
    const targetV = throttle * maxV * (throttle < 0 ? 0.5 : 1);
    state.speed += (targetV - state.speed) * (1 - Math.exp(-dt * 2.5));
    state.turn += (steer * 0.9 - state.turn) * (1 - Math.exp(-dt * 5));
    state.heading += state.turn * dt;
    axes();
    const nx = state.pos.x + fwd.x * state.speed * dt;
    const nz = state.pos.z + fwd.z * state.speed * dt;
    if (blocked(nx, nz)) state.speed = 0;
    else { state.pos.x = nx; state.pos.z = nz; }
    settle(dt, false);
  }

  /** Puntos de contacto de las ruedas traseras (izquierda, derecha), donde nacen las huellas. */
  function rearContacts() {
    axes();
    return [at(geometry.trackX, geometry.rearZ), at(-geometry.trackX, geometry.rearZ)];
  }

  settle(0, true);
  return { state, update, rearContacts, get forward() { axes(); return fwd; } };
}
