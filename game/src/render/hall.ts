/*
  What a hallway has besides the stairs: glass in its mirrors, and on the wall
  across from the stairs either a tall mirror or a fireplace.

  The glass is a real reflection. For every pixel it follows the line of sight
  back into the hallway, to the floor or to a wall, and draws what is there.
*/

import * as THREE from "three";
import { Cells } from "../cells";
import {
  APOTHEM,
  art,
  DOOR_HALF,
  HALL_HALF,
  HALL_LENGTH,
  Rect,
  Side,
  STAIR_X,
  uvOf,
} from "../layout";
import { Builder, unitQuad } from "./builder";
import { inkMaterial } from "./ink";

const { rects, size } = art.walls;
export const HALL_HEIGHT = (HALL_LENGTH * rects.hall[3]) / rects.hall[2];
const X0 = APOTHEM;
const X1 = APOTHEM + HALL_LENGTH;

const atlas = (rect: number[]) => new THREE.Vector4(...uvOf(rect, size));
const wallRects = {
  uHall: { value: atlas(rects.hall) },
  uTall: { value: atlas(rects.mirror) },
  uHearth: { value: atlas(rects.hearth) },
};

/** Where the glass is, as parts of the drawing: left, bottom, right, top. */
export const GLASS: { north: Rect; south: Rect } = {
  north: [0.1, 0.31, 0.225, 0.65],
  south: [0.3, 0.02, 0.7, 0.78],
};

/** Fire in the hearth: 1 is the usual one, more is a blaze. */
export const blaze = { value: 1 };

/** The hall is seen from inside; `x` runs west on the wall to the south. */
const quadOn = (
  b: Builder,
  south: boolean,
  [l, t, r, h]: Rect,
  out: number
) => {
  const z = (HALL_HALF + out) * (south ? 1 : -1);
  const x = (u: number) =>
    south ? X1 - u * HALL_LENGTH : X0 + u * HALL_LENGTH;
  b.quad(
    [
      [x(l), t * HALL_HEIGHT, z],
      [x(r), t * HALL_HEIGHT, z],
      [x(r), h * HALL_HEIGHT, z],
      [x(l), h * HALL_HEIGHT, z],
    ],
    [l, t, r, h],
    { side: south ? Side.HallSouth : Side.HallNorth, texture: south ? 1 : 0 }
  );
};

const wallVertex = String.raw`
  in vec3 aLook;
  in vec2 aStroke;
  uniform vec4 uTall;
  uniform vec4 uHearth;
  out vec2 vUv;

  void main() {
    place(position, aLook.y);
    vec4 rect = iCell.z >= 1.0 ? uHearth : uTall;
    vUv = mix(rect.xy, rect.zw, uv);
    vShade = aLook.z;
    vStroke = aStroke;
  }
`;

const wallFragment = String.raw`
  uniform sampler2D tWalls;
  in vec2 vUv;

  float toStick(vec2 p, vec2 a, vec2 b) {
    vec2 ab = b - a;
    return distance(p, a + ab * clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0));
  }

  /** Metres to the three logs and their ashes, less than 0 on them. */
  float toLogs(vec2 p) {
    return min(
      min(toStick(p, vec2(-0.22, 0.312), vec2(0.176, 0.37)) - 0.056,
          toStick(p, vec2(-0.334, 0.235), vec2(-0.026, 0.196)) - 0.05),
      min(toStick(p, vec2(0.069, 0.207), vec2(0.312, 0.271)) - 0.053,
          toStick(p, vec2(-0.13, 0.14), vec2(0.15, 0.14)) - 0.03));
  }

  bool inMouth(vec2 p) {
    return length((p - vec2(0.0, 0.1)) / vec2(0.56, 0.72)) < 1.0;
  }

  void main() {
    vec4 drawn = texture(tWalls, vUv);
    if (drawn.a < 0.04) discard;
    float ragged = trimEdges();
    vec3 albedo = drawn.rgb / drawn.a;
    vec2 at = vec2(${STAIR_X.toFixed(3)} - vLocal.x, vLocal.y);
    float logs = vCell.z >= 1.0 ? toLogs(at) : 1.0;
    // their cracks glow
    float own = logs < 0.0
      ? smoothstep(0.25, 0.5, albedo.r - albedo.b)
        * (1.0 + 0.35 * sin(uTime * 2.3 + vLocal.x * 21.0))
      : 0.0;
    outColor = finish(ink(albedo, 1.0, own * vCell.w, ragged), cutout(drawn.a));
#ifdef GHOST
    bool front = vCell.z >= 1.0 && vLocal.z > 0.0;
    if (front && inMouth(at)) {
      // nothing between the viewer and the flames, except the logs
      if (logs > 0.0) discard;
      outColor.a = min(1.0, outColor.a * 2.2);
    } else outColor.a *= front && abs(at.x) < 0.98 ? 1.1 : 0.4;
#endif
  }
`;

/** The flames stand on the logs of the drawing and stay under its arch. */
const FLAME_Y = 0.17;
const FLAME_HEIGHT = 0.5;
const [, , flameWide, flameTall] = art.props.rects.flame0;
const FLAME_WIDTH = (FLAME_HEIGHT * flameWide) / flameTall;
const MOUTH_WIDTH = 1.14;
const MOUTH_Y = 0.08;
const MOUTH_HEIGHT = 0.62;

/**
 * A few drawings of a fire in no fixed order, and tongues that sway and stretch
 * all the time. `at` is metres from the middle and above the floor.
 */
const fireGlsl = String.raw`
  uniform sampler2D tProps;
  uniform vec4 uFlame[4];

  vec4 fireAt(vec2 at, float tall) {
    float time = uTime + vCell.z * 17.0;
    vec2 f = vec2(at.x / (${FLAME_WIDTH.toFixed(
      3
    )} * mix(1.0, tall, 0.45)) + 0.5,
                  (at.y - ${FLAME_Y}) / (${FLAME_HEIGHT} * tall));
    float high = clamp(f.y, 0.0, 1.0);
    // gusts that climb through the fire
    float gust = textureLod(uNoise, vec2(at.x * 0.22 + 0.3, at.y * 0.55 - time * 0.62), 0.0).b - 0.5;
    f.x += high * (0.55 * gust + 0.055 * sin(time * 6.1 - high * 5.0));
    float reach = textureLod(uNoise, vec2(at.x * 0.45 + time * 0.05, time * 0.41), 0.0).b;
    f.y /= 0.74 + 0.52 * reach;
    if (any(lessThan(f, vec2(0.0))) || any(greaterThan(f, vec2(1.0)))) return vec4(0.0);
    float beat = floor(time * 8.0);
    vec4 now = uFlame[int(4.0 * fract(sin(beat * 12.9898) * 437.585))];
    return textureLod(tProps, mix(now.xy, now.zw, f), 0.0);
  }
`;

const glassVertex = String.raw`
  in vec3 aLook;
  in vec2 aStroke;
  flat out float vSouth;

  void main() {
    place(position, aLook.y);
    vSouth = aLook.x;
    if (aLook.x > 0.5 && iCell.z >= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vShade = 1.0;
    vStroke = aStroke;
  }
`;

const glassFragment =
  fireGlsl +
  String.raw`
  uniform sampler2D tWalls;
  uniform sampler2D tFloor;
  uniform sampler2D tBoards;
  uniform vec4 uHall;
  uniform vec4 uTall;
  uniform vec4 uHearth;
  flat in float vSouth;

  const float X0 = ${X0.toFixed(3)};
  const float X1 = ${X1.toFixed(3)};
  const float WIDE = ${(2 * HALL_HALF).toFixed(3)};

  vec3 planks(vec3 p) {
    vec3 c = textureLod(tFloor, vec2(p.x / 3.0, -p.z / 3.0 + 0.125), 1.0).rgb;
    return mix(vec3(dot(c, vec3(0.3, 0.6, 0.1))), c, 0.74) * vec3(0.90, 0.88, 0.87);
  }

  void main() {
    float ragged = trimEdges();
    vec3 sight = vec3(-uToward.x * uSlope, -1.0, uToward.z * uSlope);
    float toFloor = vLocal.y;
    float toWall = WIDE / max(abs(sight.z), 0.001);
    float toEnd = ((sight.x > 0.0 ? X1 : X0) - vLocal.x)
                / (abs(sight.x) < 0.001 ? 0.001 : sight.x);

    vec3 at;
    vec3 albedo;
    float shade = 1.0;
    float own = 0.0;
    if (toFloor <= min(toWall, toEnd)) {
      at = vLocal + sight * toFloor;
      albedo = planks(at);
    } else if (toWall < toEnd) {
      at = vLocal + sight * toWall;
      float u = (at.x - X0) / (X1 - X0);
      vec4 rect = vSouth > 0.5 ? uHall : vCell.z >= 1.0 ? uHearth : uTall;
      if (vSouth < 0.5) u = 1.0 - u;
      vec4 drawn = textureLod(tWalls,
        mix(rect.xy, rect.zw, vec2(u, at.y / ${HALL_HEIGHT.toFixed(3)})), 1.0);
      vec3 behind = textureLod(tBoards, at.xy * vec2(0.52, 1.39), 1.0).rgb * 0.35;
      albedo = mix(behind, drawn.rgb / max(drawn.a, 0.01), step(0.5, drawn.a));
      if (vSouth < 0.5 && vCell.z >= 1.0) {
        vec4 flame = fireAt(vec2(${STAIR_X.toFixed(3)} - at.x, at.y), 1.0);
        if (flame.a > 0.5) {
          albedo = flame.rgb / flame.a;
          own = 1.1 * vCell.w;
        }
      }
    } else {
      at = vLocal + sight * toEnd;
      if (abs(at.z) < ${DOOR_HALF.toFixed(2)} && at.y < 2.2) {
        // out through the door
        at = vLocal + sight * toFloor;
        albedo = planks(at);
        shade = 0.7;
      } else albedo = textureLod(tBoards, at.zy * vec2(0.52, 1.39), 1.0).rgb;
    }
    gShift = at - vLocal;
    vec3 color = ink(albedo * shade, 0.95, own, ragged);

    // old silver: cooler, dimmer, with two slanted streaks of light
    color = color * vec3(0.72, 0.80, 0.82) + vec3(0.040, 0.052, 0.058) * vCell.w;
    float slant = (vStroke.x * 1.3 + vStroke.y * 0.8 + ragged * 0.06) / 1.7;
    float streak = smoothstep(0.06, 0.03, abs(fract(slant) - 0.42))
                 + smoothstep(0.02, 0.008, abs(fract(slant) - 0.53));
    color += vec3(0.10, 0.11, 0.10) * streak * vCell.w;
    outColor = finish(color, 1.0);
  }
`;

const flameRects = [0, 1, 2, 3].map(
  (i) =>
    new THREE.Vector4(
      ...uvOf(
        art.props.rects[`flame${i}` as keyof typeof art.props.rects],
        art.props.size
      )
    )
);

const flamePlace = String.raw`
  uniform float uBlaze;
  const vec4 AWAY = vec4(2.0, 2.0, 2.0, 1.0);
  // only the hall the librarian is in can have a blaze
  float blazeHere() { return abs(iCell.y) < 0.1 ? uBlaze : 1.0; }
`;

const flameVertex =
  flamePlace +
  String.raw`
  out vec2 vAt;
  flat out float vTall;

  void main() {
    vAt = vec2(position.x * ${MOUTH_WIDTH}, ${MOUTH_Y} + position.y * ${MOUTH_HEIGHT});
    vTall = blazeHere();
    place(vec3(${STAIR_X.toFixed(3)} - vAt.x, vAt.y, ${(
    HALL_HALF - 0.012
  ).toFixed(3)}), -1.0);
    if (iCell.z < 1.0) gl_Position = AWAY;
    vShade = 1.0;
    vStroke = vAt;
  }
`;

const flameFragment =
  fireGlsl +
  String.raw`
  in vec2 vAt;
  flat in float vTall;

  void main() {
    // nothing leaves the opening of the fireplace
    vec2 arch = vec2(vAt.x / 0.55, max(vAt.y - 0.34, 0.0) / 0.335);
    float inside = 1.0 - length(arch);
    vec4 drawn = fireAt(vAt, vTall);
    float alpha = cutout(drawn.a);
    vec3 albedo = drawn.rgb / max(drawn.a, 0.01);
    float ragged = trimEdges();
    // sparks that rise and go out
    for (float i = 0.0; i < 7.0; i++) {
      float turn = uTime * (0.55 + 0.13 * sin(i * 2.3)) + i * 0.377 + vCell.z;
      float age = fract(turn);
      float side = fract(sin(i * 12.99 + floor(turn) * 78.23) * 43758.5) - 0.5;
      vec2 spark = vec2(side * 0.42 + 0.05 * sin(age * 9.0 + i) * age, 0.3 + age * 0.38);
      float size = 0.0085 * (1.0 - age * 0.7);
      float lit = smoothstep(size, size * 0.5, distance(vAt, spark));
      albedo = mix(albedo, vec3(1.0, 0.66, 0.24), lit);
      alpha = max(alpha, lit);
    }
    if (alpha < 0.04 || inside < 0.0) discard;
    outColor = finish(ink(albedo, 1.0, 1.1 * vCell.w, ragged), alpha);
  }
`;

const glowVertex =
  flamePlace +
  String.raw`
  out vec2 vUv;

  void main() {
    vUv = (position.xy - vec2(0.0, 0.5)) * 2.0;
    float r = 1.45 * mix(1.0, blazeHere(), 0.6);
    place(vec3(${STAIR_X.toFixed(3)}, 0.6, ${(HALL_HALF - 0.3).toFixed(3)})
          + uRight * vUv.x * r + vec3(0.0, vUv.y * r * uStretch, 0.0) + uToward * 0.3,
          -1.0);
    if (iCell.z < 1.0) gl_Position = AWAY;
    vShade = 1.0;
    vStroke = vUv;
  }
`;

const glowFragment = String.raw`
  in vec2 vUv;

  void main() {
    trimEdges();
    float d = length(vUv);
    if (d >= 1.0) discard;
    // the light jumps with the flames
    float beat = uTime * 9.0 + vCell.z * 17.0;
    float light = 0.72 + 0.4 * texture(uNoise, vec2(floor(beat) * 0.137, 0.31)).r
                + 0.1 * sin(uTime * 13.0 + vCell.z * 40.0);
    float grain = 0.75 + 0.5 * texture(uNoise, gl_FragCoord.xy / 256.0).r;
    float glow = pow(1.0 - d, 2.2) * light * vCell.w * grain * (1.0 - outside());
    vec3 color = vec3(0.72, 0.33, 0.10) * glow * 0.8;
    outColor = vec4(color, 1.0);
  }
`;

export function hallMeshes(
  cells: Cells,
  t: Record<"walls" | "floor" | "boards" | "props", THREE.Texture>
): THREE.Mesh[] {
  const mesh = (
    geometry: THREE.InstancedBufferGeometry,
    material: THREE.Material,
    order = 0
  ) => {
    const m = new THREE.Mesh(geometry, material);
    m.frustumCulled = false;
    m.renderOrder = order;
    return m;
  };
  const wall = new Builder();
  quadOn(wall, true, [0, 0, 1, 1], 0);
  const glass = new Builder();
  quadOn(glass, false, GLASS.north, 0.03);
  quadOn(glass, true, GLASS.south, 0.03);
  const walls = wall.build();
  const panes = glass.build();
  const flame = unitQuad();
  for (const geometry of [walls, panes, flame]) cells.attach(geometry, 1);

  const drawing = {
    vertex: wallVertex,
    fragment: wallFragment,
    uniforms: { ...wallRects, tWalls: { value: t.walls } },
    cutout: true,
    side: THREE.DoubleSide,
  };
  return [
    mesh(walls, inkMaterial(drawing)),
    mesh(walls, inkMaterial({ ...drawing, ghost: true }), 6),
    mesh(
      panes,
      inkMaterial({
        vertex: glassVertex,
        fragment: glassFragment,
        uniforms: {
          ...wallRects,
          tWalls: { value: t.walls },
          tFloor: { value: t.floor },
          tBoards: { value: t.boards },
          tProps: { value: t.props },
          uFlame: { value: flameRects },
        },
      })
    ),
    mesh(
      flame,
      inkMaterial({
        vertex: flameVertex,
        fragment: flameFragment,
        uniforms: {
          tProps: { value: t.props },
          uFlame: { value: flameRects },
          uBlaze: blaze,
        },
        cutout: true,
        side: THREE.DoubleSide,
      })
    ),
    mesh(
      flame,
      inkMaterial({
        vertex: glowVertex,
        fragment: glowFragment,
        uniforms: { uBlaze: blaze },
        blend: "add",
        side: THREE.DoubleSide,
      }),
      5
    ),
  ];
}
