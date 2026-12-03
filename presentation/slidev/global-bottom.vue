<!-- Shared SVG definitions for the animated walkthroughs (components/anim/). They live once, in a layer
     that is always shown: a copy inside each slide would resolve `url(#anim-arrow)` to the first copy,
     which sits in a hidden neighbouring slide, so arrowheads and hatching would not draw. -->
<template>
  <svg width="0" height="0" style="position: absolute" aria-hidden="true">
    <defs>
      <marker id="anim-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
        <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
      </marker>
      <pattern id="anim-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="8" stroke="var(--line)" stroke-width="3" />
      </pattern>
    </defs>
  </svg>
</template>
