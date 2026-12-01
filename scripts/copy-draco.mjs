// Copia el decodificador Draco de three a public/draco/ (el GLB del rover viene comprimido con Draco).
// Corre automáticamente en `npm install` (postinstall) para que siempre coincida con la versión de three.
import { cpSync } from 'node:fs';

cpSync('node_modules/three/examples/jsm/libs/draco/gltf', 'public/draco', { recursive: true });
console.log('Draco copiado a public/draco/');
