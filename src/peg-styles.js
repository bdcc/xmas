// Peg looks. Each has a shape (radius and height pairs, base to tip) and a material.
// Both read the same per-peg light, so drawing and animation do not know the style.
import * as THREE from 'three';

export const PEG_VERTEX = `
  transformed.z -= (1.0 - aPeg.a) * 1.1;
  if (aPeg.a < 0.02) transformed *= 0.0;`;

/** Offset from the nearest hole to a board position. Needs uGrid and uHex. */
export const TO_HOLE = `
  vec2 toHole(vec2 p) {
    float pitch = mix(1.0, 0.8660254, uHex);
    float row = floor((uGrid.y - 1.0) * 0.5 - p.y / pitch);
    vec2 best = vec2(9.0);
    for (int k = 0; k < 2; k++) {
      float r = clamp(row + float(k), 0.0, uGrid.y - 1.0);
      float off = uHex * (mod(r, 2.0) > 0.5 ? 0.25 : -0.25);
      float c = clamp(floor(p.x + uGrid.x * 0.5 - off), 0.0, uGrid.x - 1.0);
      vec2 d = p - vec2(c - (uGrid.x - 1.0) * 0.5 + off, ((uGrid.y - 1.0) * 0.5 - r) * pitch);
      if (dot(d, d) < dot(best, best)) best = d;
    }
    return best;
  }`;

const CLEAR_RADIUS = 0.36, CLEAR_TOP = 1.5;

export const PEG_STYLES = {
  glow: {
    name: 'Glowing',
    profile: [[0.27, -0.25], [0.35, 0.02], [0.36, 0.34], [0.33, 0.54], [0.24, 0.69], [0.12, 0.76], [0, 0.78]],
    aim: 0.45, // height at which the pointer meets the pegs
    material: glowMaterial,
  },
  clear: {
    name: 'Clear plastic',
    // A long rod with a collar near the board, a rounded shoulder and a small nub on the tip.
    profile: [[0.3, -0.25], [0.36, 0.02], [0.36, 0.2], [0.335, 0.24], [0.335, 0.3], [0.36, 0.34], [0.36, 1.26], [0.335, 1.37],
      [0.27, 1.44], [0.19, 1.46], [0.15, 1.47], [0.12, 1.52], [0, 1.54]],
    aim: 0.8,
    material: clearMaterial,
  },
};

function glowMaterial(u) {
  const material = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.18 });
  material.onBeforeCompile = s => {
    s.uniforms.uGlow = u.uGlow;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aPeg;\nvarying vec3 vPeg;\nvarying float vZ;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvPeg = aPeg.rgb; vZ = position.z;${PEG_VERTEX}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uGlow;\nvarying vec3 vPeg;\nvarying float vZ;')
      .replace('#include <color_fragment>', `
        float pegMax = max(max(vPeg.r, vPeg.g), max(vPeg.b, 0.001));
        diffuseColor.rgb = vPeg / pegMax * 0.32;`)
      // Light travels up the peg: hot core at the tip, deeper colour at the rim.
      .replace('#include <emissivemap_fragment>', `
        float facing = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        float core = pow(facing, 2.5);
        float rise = smoothstep(-0.2, 0.7, vZ);
        totalEmissiveRadiance += vPeg * uGlow * (0.22 + 0.25 * rise + 0.85 * core * rise);
        totalEmissiveRadiance += vec3(pegMax) * uGlow * 0.1 * pow(facing, 14.0) * rise;`);
  };
  return material;
}

/** Tinted see-through plastic lit from behind. Each view ray is bent into the peg and
 *  followed through it: it bounces off the inside wall like in a light pipe until it
 *  reaches the lamp at the base, or leaves and sees the light on the board behind.
 *  Pegs do not show each other's exact shape through the plastic, only their light. */
function clearMaterial(u) {
  const material = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04 });
  material.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uGlow: u.uGlow, uLight: u.uLight, uLightSize: u.uLightSize, uScale: u.uScale, uGrid: u.uGrid, uHex: u.uHex });
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aPeg;
        uniform float uScale;
        varying vec3 vPeg, vIn, vRay, vOut;
        varying vec2 vHole;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPeg = aPeg.rgb; vIn = position; vOut = objectNormal; vHole = instanceMatrix[3].xy;
        ${PEG_VERTEX}
        vRay = transformed + instanceMatrix[3].xyz - cameraPosition / uScale;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uGlow;
        uniform sampler2D uLight;
        uniform vec2 uLightSize, uGrid;
        uniform float uHex;
        varying vec3 vPeg, vIn, vRay, vOut;
        varying vec2 vHole;
        ${TO_HOLE}
        const float R = ${CLEAR_RADIUS.toFixed(3)}, TOP = ${CLEAR_TOP.toFixed(3)};
        // x: lamp light reaching the eye, y: distance through the plastic, z: how much of the outside is seen
        vec3 tracePeg(vec3 p, vec3 d, vec3 n, out vec2 seenAt) {
          vec3 q = refract(d, n, 1.0 / 1.49);
          float far = 0.0;
          seenAt = vec2(0.0);
          p.xy *= min(1.0, (R - 0.002) / max(length(p.xy), 0.001));
          for (int k = 0; k < 5; k++) {
            float a = max(dot(q.xy, q.xy), 1e-5), b = dot(p.xy, q.xy), c = dot(p.xy, p.xy) - R * R;
            float wall = (-b + sqrt(max(b * b - a * c, 0.0))) / a;
            float end = q.z < 0.0 ? p.z / -q.z : (TOP - p.z) / max(q.z, 1e-4);
            if (end < wall) {
              far += max(end, 0.0);
              if (q.z >= 0.0) return vec3(0.12, far, 0.0);
              float r = length(p.xy + q.xy * end) / R;
              return vec3(0.22 + 1.7 * exp(-r * r * 5.0) + 0.3 * smoothstep(0.75, 0.95, r), far, 0.0);
            }
            far += wall;
            p += q * wall;
            vec3 inward = vec3(-p.xy / R, 0.0);
            vec3 leave = refract(q, inward, 1.49);
            if (dot(leave, leave) > 0.0) {
              if (leave.z > -0.02) return vec3(0.08, far, 0.0);
              seenAt = p.xy + leave.xy * min(p.z / -leave.z, 6.0);
              return vec3(0.0, far, 1.0);
            }
            q = reflect(q, inward);
          }
          return vec3(0.25, far, 0.0);
        }`)
      .replace('#include <color_fragment>', `
        float pegMax = max(max(vPeg.r, vPeg.g), max(vPeg.b, 0.001));
        vec3 tint = vPeg / pegMax;
        diffuseColor.rgb = tint * 0.05;`)
      .replace('#include <emissivemap_fragment>', `
        vec3 rayIn = normalize(vRay), out3 = normalize(vOut);
        vec2 seenAt;
        vec3 hit = tracePeg(vIn, rayIn, out3, seenAt);
        float graze = pow(1.0 - clamp(-dot(rayIn, out3), 0.0, 1.0), 5.0);
        // Longer paths through the plastic come out deeper in colour.
        vec3 stain = pow(tint * 0.97 + 0.03, vec3(0.75 + hit.y * 0.5));
        vec3 behind = texture2D(uLight, (vHole + seenAt) / uLightSize + 0.5).rgb;
        // The lit holes behind, bent out of shape by the barrel.
        float spot = length(toHole(vHole + seenAt));
        behind *= 0.16 + 1.5 * exp(-spot * spot * 14.0);
        vec3 inside = pegMax * hit.x * stain + behind * hit.z * (0.12 + 0.88 * stain);
        inside += vPeg * (0.07 + 0.3 * exp(-max(vIn.z, 0.0) * 3.0)); // cloudiness, strongest near the lamp
        totalEmissiveRadiance += inside * uGlow * (1.0 - 0.8 * graze);`);
  };
  return material;
}
