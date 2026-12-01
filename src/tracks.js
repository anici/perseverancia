import * as THREE from 'three';

const TREAD_LEN = 0.8; // metros por repetición del dibujo de la banda (4 garras)

function treadTexture() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(130,0,0)'; // arena compactada
  g.fillRect(0, 0, 32, 64);
  g.strokeStyle = 'rgb(255,0,0)'; // surcos de las garras (grousers), en chevron suave
  g.lineWidth = 5;
  for (let i = 0; i < 4; i++) {
    const y = i * 16 + 8;
    g.beginPath(); g.moveTo(0, y + 3); g.lineTo(16, y - 3); g.lineTo(32, y + 3); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/**
 * Huellas del rover: se "pintan" en una textura (render target) que cubre `size` m alrededor de `center`.
 * El material del terreno la lee y oscurece la arena donde pasaron las ruedas, así las huellas
 * siguen exactamente la superficie y nunca flotan.
 */
export function createTracks(renderer, center, wheelWidth, size = 256, res = 4096) {
  const origin = new THREE.Vector2(center.x - size / 2, center.z - size / 2);
  const rt = new THREE.WebGLRenderTarget(res, res, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  rt.texture.anisotropy = renderer.capabilities.getMaxAnisotropy();

  const prevColor = new THREE.Color();
  renderer.getClearColor(prevColor);
  const prevAlpha = renderer.getClearAlpha();
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.setRenderTarget(null);
  renderer.setClearColor(prevColor, prevAlpha);

  // Escena de "sellos": dos quads (izquierda/derecha) en coordenadas UV del mapa de huellas
  const cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
  const scene = new THREE.Scene();
  const posArr = new Float32Array(8 * 3);
  const uvArr = new Float32Array(8 * 2);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  geo.setIndex([0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7]);
  const mat = new THREE.ShaderMaterial({
    uniforms: { tread: { value: treadTexture() } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tread;
      varying vec2 vUv;
      void main() {
        float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
        float v = texture2D(tread, vUv).r * edge;
        gl_FragColor = vec4(v, v, v, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.MaxEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });
  const stampMesh = new THREE.Mesh(geo, mat);
  stampMesh.frustumCulled = false;
  scene.add(stampMesh);

  const sides = [null, null]; // {x, z, dist} último punto sellado por lado
  const halfW = wheelWidth / 2;

  function writeQuad(k, p0, p1, d0, d1) {
    let dx = p1.x - p0.x, dz = p1.z - p0.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const px = -dz * halfW, pz = dx * halfW;
    // pequeño solape hacia atrás para que no queden huecos al girar
    const ax = p0.x - dx * 0.05, az = p0.z - dz * 0.05;
    const verts = [
      [ax - px, az - pz, 0, d0], [ax + px, az + pz, 1, d0],
      [p1.x - px, p1.z - pz, 0, d1], [p1.x + px, p1.z + pz, 1, d1],
    ];
    verts.forEach(([x, z, u, d], j) => {
      const i = k * 4 + j;
      posArr[i * 3] = (x - origin.x) / size;
      posArr[i * 3 + 1] = (z - origin.y) / size;
      posArr[i * 3 + 2] = 0;
      uvArr[i * 2] = u;
      uvArr[i * 2 + 1] = d / TREAD_LEN;
    });
  }

  /** Llamar cada frame con los puntos de contacto traseros [izq, der]. */
  function update(contacts) {
    let moved = false;
    for (let k = 0; k < 2; k++) {
      const p = contacts[k];
      if (!sides[k]) { sides[k] = { x: p.x, z: p.z, dist: 0 }; continue; }
      if (Math.hypot(p.x - sides[k].x, p.z - sides[k].z) >= 0.12) moved = true;
    }
    if (!moved) return;
    for (let k = 0; k < 2; k++) {
      const p = contacts[k], s = sides[k];
      const step = Math.hypot(p.x - s.x, p.z - s.z);
      if (step < 1e-4) { writeQuad(k, s, s, s.dist, s.dist); continue; } // quad degenerado
      writeQuad(k, s, p, s.dist, s.dist + step);
      s.x = p.x; s.z = p.z; s.dist += step;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.uv.needsUpdate = true;
    const prev = renderer.getRenderTarget();
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev);
    renderer.autoClear = ac;
  }

  /** Inyecta el mapa de huellas en un MeshStandardMaterial (el del terreno). */
  function patch(material) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.trackMap = { value: rt.texture };
      shader.uniforms.trackOrigin = { value: origin };
      shader.uniforms.trackSize = { value: size };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vTrackXZ;')
        .replace('#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvTrackXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>',
          '#include <common>\nuniform sampler2D trackMap;\nuniform vec2 trackOrigin;\nuniform float trackSize;\nvarying vec2 vTrackXZ;')
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
          vec2 tuv = (vTrackXZ - trackOrigin) / trackSize;
          if (all(greaterThan(tuv, vec2(0.0))) && all(lessThan(tuv, vec2(1.0)))) {
            float tr = texture2D(trackMap, tuv).r;
            diffuseColor.rgb *= 1.0 - tr * 0.42;
          }`);
    };
  }

  return { update, patch, origin, size };
}
