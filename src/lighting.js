import * as THREE from 'three';

export function createLighting(scene, sunDir) {
  const sun = new THREE.DirectionalLight('#ffc08a', 3.2);
  sun.position.copy(sunDir).multiplyScalar(400);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = sun.shadow.camera;
  // Frustum ajustado alrededor del rover (main.js lo mueve con él): sombras más nítidas
  s.left = -60; s.right = 60; s.top = 60; s.bottom = -60;
  s.near = 10; s.far = 1000;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  sun.shadow.radius = 4;
  scene.add(sun, sun.target);

  const hemi = new THREE.HemisphereLight('#d79a68', '#5a2c16', 0.9);
  scene.add(hemi);
  return { sun, hemi };
}
