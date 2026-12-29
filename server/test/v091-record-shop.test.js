// filename: server/test/v091-record-shop.test.js
// The see-through record shop must not change where anyone can walk or stand,
// and must stay the same in every browser.
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../../vendor/three.js";
import { World } from "../../js/world.js";
import { getAttraction } from "../../js/attractions.js";
import { RECORD_SHOP } from "../../js/record-shop.js";

globalThis.document ??= {
  createElement: () => {
    const context = new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (prop === "measureText") return (text) => ({ width: String(text).length * 10 });
          if (prop === "createRadialGradient") return () => ({ addColorStop: () => {} });
          return () => {};
        },
        set: () => true,
      },
    );
    return { width: 0, height: 0, getContext: () => context };
  },
};

const build = (month = 5) => new World(new T.Scene(), { touch: true, month });
const world = build();
const { front } = getAttraction(RECORD_SHOP.id);

test("the shop stays solid from the pavement to the roof", () => {
  for (const x of [-4.4, -2, 0.9, 3, 4.4])
    for (const z of [-0.4, -3, -6, -10, -14]) assert.ok(world.physics.solidAt(front.x + x, 1.5, -38.5 + z), `${x}, ${z}`);
  assert.equal(world.physics.solidAt(front.x, 1.5, -37.9), false, "the pavement is clear");
  assert.ok(Math.abs(world.physics.ground(front.x, -44, 30) - 7.29) < 1e-9, "roof height");
});

test("the glass is clear, never hides what is behind it and casts no shadow", () => {
  const glass = world.scene.getObjectByName("shop-glass");
  assert.ok(glass.geometry.attributes.position.count >= 9 * 4);
  assert.equal(glass.material.transparent, true);
  assert.equal(glass.material.depthWrite, false);
  assert.equal(glass.castShadow, false);
});

test("nothing solid-looking stands between the pavement and the shop floor", () => {
  const glass = world.scene.getObjectByName("shop-glass");
  world.scene.updateMatrixWorld(true);
  const meshes = world.scene.children.filter((o) => o.isMesh && !o.isInstancedMesh && o !== glass && o !== world.dome);
  // Through the left window between the displays, the door glass and the right window.
  for (const [x, y] of [[-1.7, 2.0], [0.95, 2.2], [1.95, 2.2]]) {
    const ray = new T.Raycaster(new T.Vector3(front.x + x, 0.15 + y, -37), new T.Vector3(0, 0, -1));
    const [hit] = ray.intersectObjects(meshes, false);
    assert.ok(hit && hit.point.z < -40, `blocked at ${x}: ${hit?.point.z}`);
  }
});

test("snow is kept out of the shop but not off the pavement", () => {
  const inside = new T.Vector3(front.x, 1.5, -42);
  assert.ok(world.dry.containsPoint(inside));
  assert.equal(world.dry.containsPoint(new T.Vector3(front.x, 1.5, -38)), false);
});

test("every browser builds the same shop and town", () => {
  const again = build();
  const shape = (w) => w.scene.children.filter((o) => o.isMesh).map((o) => [o.geometry.attributes.position.count, [...o.geometry.attributes.position.array.slice(0, 60)]]);
  assert.deepEqual(shape(again), shape(world));
});

test("the record turns, and only one sign names the shop", () => {
  const eye = new T.Vector3();
  world.update(1000.1, eye, eye);
  const before = world.record.rotation.y;
  world.update(1000.4, eye, eye);
  assert.notEqual(world.record.rotation.y, before);
  assert.equal(world.signs.filter((s) => s.text === "Grommet's Grooves").length, 1);
  assert.equal(world.signs.some((s) => s.text === "Union Hardware"), false);
});
