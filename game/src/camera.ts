import * as THREE from "three";
import { shared } from "./render/ink";
import { SIDE_NORMALS, Side } from "./layout";

export const ISO = Math.atan(Math.SQRT1_2);
const DISTANCE = 60;

/** An orthographic view: a point to look at, two angles and a scale. */
export class View {
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 160);
  readonly target = new THREE.Vector3();
  /** 0 looks north. It grows as the camera moves to the east. */
  yaw = 0;
  pitch = ISO;
  /** CSS pixels per metre. */
  scale = 90;
  /** Everything nearer to the camera than this, measured from the target, is cut. */
  cut = DISTANCE;
  width = 1;
  height = 1;

  /** Horizontal direction from the target to the camera. */
  toward() {
    return { x: Math.sin(this.yaw), z: Math.cos(this.yaw) };
  }

  apply(): void {
    const { camera, target, yaw, pitch, scale } = this;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const w = this.width / 2 / scale;
    const h = this.height / 2 / scale;
    camera.left = -w;
    camera.right = w;
    camera.top = h;
    camera.bottom = -h;
    camera.near = DISTANCE - this.cut;
    camera.far = DISTANCE * 2;
    camera.position.set(
      target.x + sin * Math.cos(pitch) * DISTANCE,
      target.y + Math.sin(pitch) * DISTANCE,
      target.z + cos * Math.cos(pitch) * DISTANCE
    );
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    shared.uRight.value.set(cos, 0, -sin);
    shared.uToward.value.set(sin, 0, cos);
    shared.uStretch.value = 1 / Math.cos(pitch);
    shared.uSlope.value = 1 / Math.tan(Math.max(pitch, 0.02));
  }

  /** Fold the walls that face away. */
  fold(seconds: number, climbing: boolean): void {
    const { x, z } = this.toward();
    const up = shared.uUp.value;
    SIDE_NORMALS.forEach((normal, side) => {
      const facing = normal.x * x + normal.z * z;
      let goal = facing > -0.08 ? 1 : 0;
      // the alcove goes as one
      const alcove = side === Side.AlcoveEast || side === Side.AlcoveWest;
      if (alcove && z < -0.08) goal = 0;
      if (side === Side.Stairs && climbing) goal = 1;
      const step = 1 - Math.exp(-seconds * 9);
      up[side] += (goal - up[side]) * step;
    });
  }

  /** CSS pixels of a point in the world. */
  project(x: number, y: number, z: number): { x: number; y: number } {
    const p = new THREE.Vector3(x, y, z).project(this.camera);
    return {
      x: ((p.x + 1) / 2) * this.width,
      y: ((1 - p.y) / 2) * this.height,
    };
  }

  private readonly caster = new THREE.Raycaster();

  ray(x: number, y: number): THREE.Ray {
    this.caster.setFromCamera(
      new THREE.Vector2((x / this.width) * 2 - 1, 1 - (y / this.height) * 2),
      this.camera
    );
    return this.caster.ray;
  }
}
