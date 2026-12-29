// filename: js/near-blend.js
// Ordinary see-through blending that also tells the Cinematic renderer "this is
// nearer than whatever is behind it". Without that, a name tag or a flame in
// front of distant hills would be hazed as if it were the hills.

import * as T from "../vendor/three.js";

export function nearBlend(object) {
  const { material } = object;
  Object.assign(material, {
    transparent: true, depthWrite: false, blending: T.CustomBlending,
    blendSrc: T.SrcAlphaFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor,
  });
  // The mark goes in the alpha of Cinematic's own buffer, never the page's canvas.
  object.onBeforeRender = (renderer) => {
    material.blendSrcAlpha = renderer.getRenderTarget() ? T.ZeroFactor : T.OneFactor;
  };
  return object;
}
