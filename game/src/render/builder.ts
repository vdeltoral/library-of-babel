import * as THREE from "three";
import { Rect } from "../layout";

export type Point = [number, number, number];

/** Collects textured quads into one geometry. */
export class Builder {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  /** texture, side, shade */
  private readonly look: number[] = [];
  /** Metres along the surface, for the pen strokes. */
  private readonly stroke: number[] = [];
  private readonly index: number[] = [];

  /**
   * A quad from its lower left corner, counterclockwise. `uv` gives the texture
   * at the lower left and upper right, or one pair for each corner.
   */
  quad(
    corners: [Point, Point, Point, Point],
    uv: Rect | number[][],
    {
      texture = 0,
      side = -1,
      shade = 1,
    }: { texture?: number; side?: number; shade?: number | number[] } = {}
  ): this {
    const base = this.position.length / 3;
    const [a, b, , d] = corners.map((p) => new THREE.Vector3(...p));
    const right = b.sub(a);
    const up = d.sub(a);
    const normal = right.clone().cross(up).normalize();
    const isRect = (value: Rect | number[][]): value is Rect =>
      typeof value[0] === "number";
    let uvs: number[][];
    if (isRect(uv)) {
      const [u0, v0, u1, v1] = uv;
      uvs = [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
      ];
    } else uvs = uv;
    const flat = Math.abs(normal.y) > 0.7;
    const along = right.clone().normalize();

    corners.forEach((p, i) => {
      this.position.push(...p);
      this.normal.push(normal.x, normal.y, normal.z);
      this.uv.push(...uvs[i]);
      this.look.push(
        texture,
        side,
        typeof shade === "number" ? shade : shade[i]
      );
      this.stroke.push(
        ...(flat ? [p[0], p[2]] : [p[0] * along.x + p[2] * along.z, p[1]])
      );
    });
    this.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    return this;
  }

  build(): THREE.InstancedBufferGeometry {
    const geometry = new THREE.InstancedBufferGeometry();
    const add = (name: string, data: number[], size: number) =>
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
    add("position", this.position, 3);
    add("normal", this.normal, 3);
    add("uv", this.uv, 2);
    add("aLook", this.look, 3);
    add("aStroke", this.stroke, 2);
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** One quad from (-0.5, 0) to (0.5, 1), for things that are placed one by one. */
export function unitQuad(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0],
      3
    )
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}
