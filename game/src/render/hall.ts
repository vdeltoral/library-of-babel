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

  void main() {
    vec4 drawn = texture(tWalls, vUv);
    if (drawn.a < 0.04) discard;
    float ragged = trimEdges();
    outColor = finish(ink(drawn.rgb / drawn.a, 1.0, 0.0, ragged), cutout(drawn.a));
#ifdef GHOST
    // nothing between the viewer and the flames
    vec2 mouth = (vLocal.xy - vec2(${STAIR_X.toFixed(
      3
    )}, 0.1)) / vec2(0.56, 0.72);
    if (vCell.z >= 1.0 && dot(mouth, mouth) < 1.0) discard;
    outColor.a *= vCell.z >= 1.0 && abs(vLocal.x - ${STAIR_X.toFixed(
      3
    )}) < 0.98 ? 1.1 : 0.4;
#endif
  }
`;

const FLAME_Y = 0.2;
const [, , flameWide, flameTall] = art.props.rects.flame0;
const FLAME_WIDTH = (art.props.heights.flame0 * flameWide) / flameTall;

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

const glassFragment = String.raw`
  uniform sampler2D tWalls;
  uniform sampler2D tFloor;
  uniform sampler2D tBoards;
  uniform sampler2D tProps;
  uniform vec4 uFlame[4];
  uniform vec4 uHall;
  uniform vec4 uTall;
  uniform vec4 uHearth;
  flat in float vSouth;

  const float X0 = ${X0.toFixed(3)};
  const float X1 = ${X1.toFixed(3)};
  const vec2 FLAME = vec2(${FLAME_WIDTH.toFixed(3)}, ${
  art.props.heights.flame0
});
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
        vec2 f = vec2((${STAIR_X.toFixed(3)} - at.x) / FLAME.x + 0.5,
                      (at.y - ${FLAME_Y}) / FLAME.y);
        if (all(greaterThan(f, vec2(0.0))) && all(lessThan(f, vec2(1.0)))) {
          vec4 now = uFlame[int(mod(uTime * 9.0 + vCell.z * 17.0, 4.0))];
          vec4 flame = textureLod(tProps, mix(now.xy, now.zw, f), 1.0);
          if (flame.a > 0.5) {
            albedo = flame.rgb / flame.a;
            own = 1.1 * vCell.w;
          }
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

const embers = art.props.rects.embers;
const EMBER_HEIGHT = art.props.heights.embers;
const EMBER_WIDTH = (EMBER_HEIGHT * embers[2]) / embers[3];

/** Two logs on a stone slab, which the flames stand on. */
const logVertex = String.raw`
  uniform vec4 uLogs;
  out vec2 vUv;

  void main() {
    vec2 p = position.xy * vec2(${EMBER_WIDTH.toFixed(3)}, ${EMBER_HEIGHT});
    place(vec3(${STAIR_X.toFixed(3)} - p.x, 0.04 + p.y, ${(
  HALL_HALF - 0.05
).toFixed(3)}), -1.0);
    if (iCell.z < 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vUv = mix(uLogs.xy, uLogs.zw, position.xy + vec2(0.5, 0.0));
    vShade = 1.0;
    vStroke = p;
  }
`;

const logFragment = String.raw`
  uniform sampler2D tProps;
  in vec2 vUv;

  void main() {
    vec4 drawn = texture(tProps, vUv);
    if (drawn.a < 0.04) discard;
    float ragged = trimEdges();
    vec3 albedo = drawn.rgb / drawn.a;
    // the red in it glows on its own
    float hot = smoothstep(0.25, 0.6, albedo.r - albedo.b)
              * (0.85 + 0.25 * sin(uTime * 2.3 + vUv.x * 60.0));
    outColor = finish(ink(albedo, 1.0, hot * vCell.w, ragged), cutout(drawn.a));
  }
`;

const flamePlace = String.raw`
  uniform float uBlaze;
  const vec4 AWAY = vec4(2.0, 2.0, 2.0, 1.0);
  // only the hall the librarian is in can have a blaze
  float blazeHere() { return abs(iCell.y) < 0.1 ? uBlaze : 1.0; }
`;

const flameVertex =
  flamePlace +
  String.raw`
  uniform vec4 uFlame[4];
  out vec2 vUv;

  void main() {
    int frame = int(mod(uTime * 9.0 + iCell.z * 17.0, 4.0));
    float tall = blazeHere();
    vec2 p = position.xy * vec2(${FLAME_WIDTH.toFixed(
      3
    )} * mix(1.0, tall, 0.4), ${art.props.heights.flame0} * tall);
    place(vec3(${STAIR_X.toFixed(3)} - p.x, ${FLAME_Y} + p.y, ${(
    HALL_HALF - 0.03
  ).toFixed(3)}), -1.0);
    if (iCell.z < 1.0) gl_Position = AWAY;
    vUv = mix(uFlame[frame].xy, uFlame[frame].zw, position.xy + vec2(0.5, 0.0));
    vShade = 1.0;
    vStroke = p;
  }
`;

const flameFragment = String.raw`
  uniform sampler2D tProps;
  in vec2 vUv;

  void main() {
    vec4 drawn = texture(tProps, vUv);
    if (drawn.a < 0.04) discard;
    float ragged = trimEdges();
    outColor = finish(ink(drawn.rgb / drawn.a, 1.0, 1.1 * vCell.w, ragged), cutout(drawn.a));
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
    // sparks that rise and go out
    for (float i = 0.0; i < 9.0; i++) {
      float age = fract(uTime * (0.32 + 0.05 * sin(i * 2.3)) + i * 0.377 + vCell.z);
      float round_ = floor(uTime * (0.32 + 0.05 * sin(i * 2.3)) + i * 0.377 + vCell.z);
      float at = fract(sin(i * 12.99 + round_ * 78.23) * 43758.5) - 0.5;
      vec2 spark = vec2(at * 0.34 + 0.07 * sin(age * 9.0 + i) * age, -0.12 + age * 0.95);
      float size = 0.011 * (1.0 - age * 0.6);
      color += vec3(1.0, 0.56, 0.18) * smoothstep(size, size * 0.3, distance(vUv, spark))
             * (1.0 - age) * vCell.w * (1.0 - outside());
    }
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
        vertex: logVertex,
        fragment: logFragment,
        uniforms: {
          tProps: { value: t.props },
          uLogs: {
            value: new THREE.Vector4(...uvOf(embers, art.props.size)),
          },
        },
        cutout: true,
        side: THREE.DoubleSide,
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
