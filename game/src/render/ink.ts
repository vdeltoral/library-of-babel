/*
  The drawing style, shared by every material: flat colours lit by lamps, pen
  strokes that thicken as the light fades, and ragged black where it ends.

  Colours are handled as they are stored, without a linear working space. The
  drawings were made to be darkened by multiplication.
*/

import * as THREE from "three";
import {
  CANDLE_Z,
  FLOOR_HEIGHT,
  LAMPS,
  LAMP_HEIGHT,
  PITCH,
  SHAFT_APOTHEM,
  SIDE_NORMALS,
  STAIR_RADIUS,
  STAIR_X,
  STAIR_Z,
} from "../layout";

const glsl = String.raw;
const float = (n: number) => n.toFixed(4);

export const shared = {
  uTime: { value: 0 },
  /** How far each side of a cell stands up, 0 to 1. */
  uUp: { value: new Float32Array(SIDE_NORMALS.length).fill(1) },
  /** The lantern in the librarian's hand: position and strength. */
  uLantern: { value: new THREE.Vector4(0, 1, 0, 1) },
  /** The light of the book that is being looked for. */
  uGoal: { value: new THREE.Vector4(0, 1, 0, 0) },
  /** How far the wall that is being looked at has opened, 0 to 1. */
  uOpen: { value: 0 },
  /** Horizontal unit vectors to the right of the screen and to the camera. */
  uRight: { value: new THREE.Vector3(1, 0, 0) },
  uToward: { value: new THREE.Vector3(0, 0, 1) },
  /** Makes an upright drawing appear at its full height. */
  uStretch: { value: 1 },
  /** Metres along the floor for each metre up a line of sight. */
  uSlope: { value: Math.SQRT2 },
  /** Height of the floor that is in view. */
  uFloor: { value: 0 },
  /** An opening torn in that floor, while the librarian changes level. */
  uHole: { value: new THREE.Vector3(0, 0, 0) },
  /** The visible disc: centre, radius and soft edge, in device pixels. */
  uIris: { value: new THREE.Vector4(0, 0, 9999, 100) },
  /** Device pixels per metre. */
  uScale: { value: 100 },
  uHatch: { value: null as THREE.Texture | null },
  uNoise: { value: null as THREE.Texture | null },
};

export const vertexCommon = glsl`
  uniform float uUp[${SIDE_NORMALS.length}];
  uniform vec3 uRight;
  uniform vec3 uToward;
  uniform float uStretch;
  uniform float uTime;

  in vec4 iCell;   // x and y of the cell, a random phase, brightness
  in vec3 iLamps;  // its two lamps and the first lamp of the next room

  out vec3 vWorld;
  out vec3 vLocal;
  out vec2 vStroke;
  out float vShade;
  out float vCut;
  flat out vec4 vCell;
  flat out vec3 vLamps;

  float cutOf(float side) {
    if (side < -0.5) return 99.0;
    return mix(-0.01, 4.4, uUp[int(side + 0.5)]);
  }

  void place(vec3 local, float side) {
    vLocal = local;
    vWorld = local + vec3(iCell.x, iCell.y, 0.0);
    vCell = iCell;
    vLamps = iLamps;
    vCut = cutOf(side) - local.y;
    gl_Position = iCell.w > 0.0
      ? projectionMatrix * viewMatrix * vec4(vWorld, 1.0)
      : vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

export const fragmentCommon = glsl`
  precision highp float;

  uniform float uTime;
  uniform float uScale;
  uniform float uSlope;
  uniform float uFloor;
  uniform vec3 uHole;
  uniform vec3 uToward;
  uniform vec4 uLantern;
  uniform vec4 uGoal;
  uniform float uOpen;
  uniform vec4 uIris;
  uniform sampler2D uHatch;
  uniform sampler2D uNoise;

  in vec3 vWorld;
  in vec3 vLocal;
  in vec2 vStroke;
  in float vShade;
  in float vCut;
  flat in vec4 vCell;
  flat in vec3 vLamps;

  out vec4 outColor;

  const vec3 INK = vec3(0.030, 0.022, 0.020);

  float falloff(vec3 light, float reach) {
    float d = distance(vWorld, light) / reach;
    if (d >= 1.0) return 0.0;
    float k = 1.0 - d * d;
    return k * k;
  }

  float lampLight() {
    vec3 cell = vec3(vCell.x, vCell.y + ${float(LAMP_HEIGHT)}, 0.0);
    vec3 a = cell + vec3(${float(LAMPS[0].x)}, 0.0, ${float(LAMPS[0].z)});
    vec3 b = cell + vec3(${float(LAMPS[1].x)}, 0.0, ${float(LAMPS[1].z)});
    vec3 c = a + vec3(${float(PITCH)}, 0.0, 0.0);
    vec3 candle = vec3(vCell.x + ${float(STAIR_X)}, vCell.y + 1.5, ${float(
  CANDLE_Z - 1.2
)});
    float flame = 0.80 + 0.05 * sin(uTime * 13.0 + vCell.z * 40.0) + 0.04 * sin(uTime * 7.1);
    return falloff(a, 6.4) * vLamps.x + falloff(b, 6.4) * vLamps.y +
           falloff(c, 6.4) * vLamps.z +
           max(falloff(candle, 5.4), falloff(candle - vec3(${float(
             PITCH
           )}, 0.0, 0.0), 5.4)) * flame;
  }

  // the floor below shows through the shaft and the stairwell of this one
  bool throughFloor(vec2 at) {
    float x = at.x - vCell.x;
    x -= ${float(PITCH)} * round(x / ${float(PITCH)});
    if (max(abs(x), abs(x) * 0.5 + abs(at.y) * 0.8660) < ${float(
      SHAFT_APOTHEM
    )})
      return true;
    float s = at.x - vCell.x - ${float(STAIR_X)};
    s -= ${float(PITCH)} * round(s / ${float(PITCH)});
    return length(vec2(s, at.y - (${float(STAIR_Z)}))) < ${float(
  STAIR_RADIUS + 0.03
)};
  }

  // Cut-aways. Returns the ragged noise for the caller to reuse.
  float trimEdges() {
    float ragged = texture(uNoise, vStroke * 0.35 + vCell.z).b;
    if (vCut < (ragged - 0.5) * 0.16) discard;

    // where the line of sight crosses the floor in view
    vec2 sight = vWorld.xz + uToward.xz * (uFloor - vWorld.y) * uSlope;
    bool below = vCell.y < uFloor - 1.0;
    float hole = -1.0;
    if (uHole.z > 0.0)
      hole = uHole.z - distance(sight, uHole.xy)
           + (texture(uNoise, sight * 0.11).b - 0.5) * 1.6;
    if (below ? (hole < 0.0 && !throughFloor(sight)) : hole > 0.0) discard;
    // and a floor further down only through the shaft of the one between
    if (vCell.y < uFloor - ${float(FLOOR_HEIGHT + 1)} &&
        !throughFloor(sight - uToward.xz * ${float(
          FLOOR_HEIGHT
        )} * uSlope)) discard;
    return ragged;
  }

  vec3 ink(vec3 albedo, float facing, float own, float ragged) {
    float lamps = lampLight() * facing;
    float lantern = falloff(uLantern.xyz, 4.6) * uLantern.w * mix(facing, 1.0, 0.4);
    float goal = falloff(uGoal.xyz, 2.6) * uGoal.w;
    float light = (lamps * 1.05 + lantern * 0.72) * vShade * vCell.w;

    // the hand does not draw an even edge
    light *= 0.82 + 0.36 * texture(uNoise, vLocal.xz * 0.045 + vLocal.y * 0.031 + vCell.z).g;
    // bright light stops short of bleaching the paper
    light = 1.12 * (1.0 - exp(-light * 1.25));
    light = max(light, own);

    vec3 dusk = vec3(0.200, 0.222, 0.245) * (0.35 + 0.65 * vShade) * vCell.w;
    vec3 warm = mix(vec3(0.82, 0.60, 0.44), vec3(1.12, 0.98, 0.76),
                    smoothstep(0.10, 0.95, light));
    vec3 color = albedo * (dusk + warm * light * 1.36 + vec3(0.62, 0.80, 0.62) * goal);

    // strokes, from sparse to dense
    float tone = light + goal * 0.8 + 0.05 * vCell.w;
    vec4 pen = texture(uHatch, vStroke * 0.42 + vCell.z);
    float strokes = 1.0;
    strokes *= mix(1.0, pen.r, smoothstep(0.50, 0.30, tone) * 0.55);
    strokes *= mix(1.0, pen.g, smoothstep(0.33, 0.17, tone) * 0.70);
    strokes *= mix(1.0, pen.b, smoothstep(0.20, 0.08, tone) * 0.80);
    color = mix(INK, color, strokes);

    // past the last of the light there is only ink
    float reach = smoothstep(0.0, 0.055, tone - 0.045 + (ragged - 0.5) * 0.09);
    color = mix(INK * 0.55, color, reach);

    return color;
  }

  // 0 in the visible disc, 1 in the dark around it
  float outside() {
    float edge = texture(uNoise, gl_FragCoord.xy / 1100.0).b - 0.5;
    float iris = distance(gl_FragCoord.xy, uIris.xy) + edge * uIris.w * 0.55;
    return smoothstep(uIris.z, uIris.z + uIris.w, iris);
  }

  vec4 finish(vec3 color, float alpha) {
    vec2 at = gl_FragCoord.xy;
    vec3 noise = texture(uNoise, at / 256.0 / max(1.0, uScale / 110.0)).rgb;
    color *= 0.86 + 0.28 * noise.r;

    color = mix(color, INK * 0.4, outside());
    return vec4(color, alpha);
  }

  // A crisp cut-out edge from a filtered alpha channel.
  float cutout(float alpha) {
    return clamp((alpha - 0.5) / max(fwidth(alpha), 0.0001) + 0.5, 0.0, 1.0);
  }
`;

/** The colour of the dark, as `finish` leaves it. */
export const DARK = new THREE.Color(0.012, 0.0088, 0.008);
// colours are written as they are stored
THREE.ColorManagement.enabled = false;

/** A material in the shared style. */
export function inkMaterial(options: {
  vertex: string;
  fragment: string;
  uniforms?: Record<string, THREE.IUniform>;
  cutout?: boolean;
  /** Drawn over the rest: darkens it, or adds light to it. */
  blend?: "darken" | "add";
  side?: THREE.Side;
}): THREE.ShaderMaterial {
  const { blend } = options;
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...shared, ...options.uniforms },
    vertexShader: vertexCommon + options.vertex,
    fragmentShader: fragmentCommon + options.fragment,
    alphaToCoverage: options.cutout ?? false,
    transparent: !!blend,
    depthWrite: !blend,
    side: options.side ?? THREE.FrontSide,
  });
  if (blend) {
    material.blending = THREE.CustomBlending;
    material.blendEquation = THREE.AddEquation;
    material.blendSrc = blend === "add" ? THREE.OneFactor : THREE.ZeroFactor;
    material.blendDst =
      blend === "add" ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  }
  return material;
}
