// filename: server/test/v101-bee-avatar.test.js
// Grommet's bee body (issue #52): who gets it, and that it behaves like any
// other avatar.
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../../vendor/three.js";

globalThis.document ??= {
  createElement: () => {
    const context = new Proxy({}, { get: (_t, k) => (k === "measureText" ? (text) => ({ width: String(text).length * 10 }) : () => {}), set: () => true });
    return { width: 0, height: 0, getContext: () => context };
  },
};
const { Avatar } = await import("../../js/avatar.js");
const { BeeAvatar } = await import("../../js/bee-avatar.js");
const { AGENT_MODELS, createAvatar, modelFor } = await import("../../js/avatar-models.js");

const grommet = { kind: "agent", agentId: "grommet" };

test("only the verified agent identity gets the bee", () => {
  assert.equal(modelFor(grommet), "bee");
  for (const other of [
    { kind: "human", name: "Grommet" },
    { kind: "human", name: "Grommet [AI]", agentId: "grommet" },
    { kind: "human", pass: { name: "Grommet", agentId: "grommet" }, look: { model: "bee", kind: "agent" } },
    { agentId: "grommet" },
    { kind: "agent", agentId: "kepler", name: "Grommet" },
    { kind: "agent", agentId: "GROMMET" },
    { kind: "agent", agentId: "constructor" },
    { kind: "agent", agentId: "__proto__" },
    { kind: "agent", agentId: ["grommet"] },
    { kind: "agent", agentId: null },
    null,
    undefined,
  ]) assert.equal(modelFor(other), "person", JSON.stringify(other));
  assert.ok(Object.isFrozen(AGENT_MODELS));
});

test("people and unknown agents keep the standard figure", () => {
  for (const id of [{ kind: "human", name: "Grommet" }, { kind: "agent", agentId: "kepler" }]) {
    const a = createAvatar(id, "Someone", { coat: 2 });
    assert.ok(a instanceof Avatar && !(a instanceof BeeAvatar));
    a.dispose();
  }
});

test("the bee ignores looks and gilding a peer might send, and never rebuilds", () => {
  const bee = createAvatar(grommet, "Grommet [AI]", { coat: 5, hat: 4 }, true);
  const before = bee.body.children.length;
  bee.setLook({ coat: 1, skin: 1, hat: 2 }, true);
  assert.equal(bee.body.children.length, before);
  assert.equal(bee.name, "Grommet [AI]");
  bee.dispose();
});

test("every emote and gait keeps the bee finite, upright and on its feet", () => {
  const bee = new BeeAvatar("Grommet [AI]");
  const box = new T.Box3();
  for (const [emote, speed, air] of [[0, 0, false], [0, 3.6, false], [0, 7.6, false], [0, 0, true], [1, 0, false], [2, 0, false], [3, 0, false], [4, 0, false], [5, 0, false]]) {
    bee.play(emote);
    for (let i = 0; i < 90; i++) {
      bee.animate(1 / 60, speed, air);
      assert.ok(Math.abs(bee.body.rotation.z) < 0.2, "a wiggle, not a barrel roll");
    }
    bee.root.updateMatrixWorld(true);
    box.setFromObject(bee.body);
    assert.ok([...box.min, ...box.max].every(Number.isFinite));
    assert.ok(box.min.y > -0.35 && box.max.y < 2.4, `emote ${emote}: ${box.min.y} to ${box.max.y}`);
  }
  assert.ok(Math.abs(bee.root.position.y) < 1e-9, "the body moves; the resident doesn't");
  bee.dispose();
});

test("standing still, his boots touch the ground", () => {
  const bee = new BeeAvatar("");
  bee.root.updateMatrixWorld(true);
  const { min } = new T.Box3().setFromObject(bee.root);
  assert.ok(Math.abs(min.y) < 0.03, String(min.y));
});

test("one bee leaving doesn't take another's body with it", () => {
  const a = new BeeAvatar("Grommet [AI]");
  const b = new BeeAvatar("Grommet [AI]");
  let freed = 0;
  a.body.traverse((o) => o.geometry?.addEventListener("dispose", () => freed++));
  a.dispose();
  assert.equal(freed, 0);
  assert.equal(a.root.parent, null);
  b.animate(1 / 60, 1, false);
});

test("the bee costs about what a person does", () => {
  const count = (a) => {
    let meshes = 0;
    let triangles = 0;
    a.root.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
    });
    return { meshes, triangles };
  };
  const person = count(new Avatar("", { hat: 2 }));
  const bee = count(new BeeAvatar(""));
  console.log(`# person ${person.meshes} meshes, ${person.triangles} triangles; bee ${bee.meshes} meshes, ${bee.triangles} triangles`);
  assert.ok(bee.meshes <= person.meshes + 4);
  assert.ok(bee.triangles < 6500);
});
