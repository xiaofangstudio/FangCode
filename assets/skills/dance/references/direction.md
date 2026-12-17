# Vibe Motion direction guide

## Compose movement in phrases

Pick a short gesture from this recording. A syncopated three-note figure could become a lean, a suspended step, and a landing. Give each performer a different interpretation. A letter might stretch, hover, and snap. A camera might dip, float over a ridge, and slip under a beam. A swarm can inherit that rhythm with a slight delay. Use code to alter phase, amplitude, weight and recovery across performers.

Map the sound to actions with a visible cause. Let the bass set weight and acceleration, a vocal chop articulate a silhouette, and percussion trigger brief secondary actions. Give some attacks a sharp stop or a held pose. Permit movement ahead of the beat so the contact, reveal, or change of direction lands on it.

## Build a varied contact sheet

At the storyboard stage, assign each scene a framing, setting, dominant value, material, movement direction, and exit. Change at least two of these on a major transition. Draw one small thumbnail per setup. Read them out of order. If three adjacent thumbnails are a disk on a plain field, replace at least one with a spatial composition, full-bleed graphic action, or an extreme scale change.

Mix several kinds of performance. These are choices, with no fixed order.

| Stage | Choreography | How to leave |
| --- | --- | --- |
| Elastic print | Compress a custom wordmark under an invisible footfall. Let adjacent letters recover in sequence. | Stretch a letter counter into a physical lens. |
| Graphic percussion | Offset the phases of tiles, hatching, cutouts or a pair of abstract figures. Snap into a beat of perfect alignment. | Extrude the aligned grid into moving architecture. |
| Product studio | Tumble the reference-built phone through light strips. Let an onscreen graphic anticipate the next beat. | Match the live screen to full-frame 2D art. |
| Volumetric stage | Sweep a cloud from a flat mark into a dancing figure, moving fabric, or a split flock. Use a tracking camera to reveal depth. | Shift the points into the walls of a passage. |
| Architectural flight | Dive over a lip, thread through staggered gates and bank toward open air. | Let the last beam wipe across the frame. |
| Kinetic playground | Launch soft forms across spring-loaded keys. Put the camera near the collision plane. | Let a squash frame become a flat colored patch. |
| Extreme macro | Follow a traveling glint along a metallic helix or dive inside a glass solid. | Carry a caustic edge into an ink stroke. |
| Aerial field | Rise above thousands of hinged tiles or a wind-driven surface. Induce a traveling wave. | Flatten the view into a graphic screen print. |

Design at least one transition in each direction between flat graphics and real volume. Keep object-space coordinates when a shape crosses a surface. A burst of hard cuts can carry a rhythm across widely different shots. Hold one projected relationship steady for the eye, then let it go. Change the anchor throughout the film. A contour, horizon, direction, gap or position can each do the job.

## Fly the camera

- Block a path through a real volume. Mark an approach, near pass, change of altitude, bank, and exit. Give the viewer a destination and a stable distant landmark. Put detailed geometry close enough to cross the foreground faster than the middle and far layers.
- Sample a smooth spline by distance. Shape speed separately from the curve. Aim slightly ahead of the camera, anticipate turns with the gaze, roll into lateral acceleration, then level out on the release. Use a transported up vector or a continuous orientation to prevent flips near vertical travel.
- Vary clearance and direction. A low skim into a rising corkscrew feels different from an overhead dive between tall objects. Alternate a long acceleration with a short, sharp braking move. Favor translation over simulated flight by changing field of view.
- Check clearance along the whole path including shutter samples. Inspect for clipped geometry, accidental roll reversals, aliasing, and a vanishing point locked to the center for the entire shot.

## Expose motion deliberately

Begin near a 180-degree shutter for fast 3D action. For frame rate `fps` and shutter angle `a`, exposure time is `a / (360 * fps)` seconds. Shorten it for a sharp product pose or crisp type. Lengthen it selectively for the fastest whip or foreground pass. Keep designed 2D holds clean.

For a custom renderer, evaluate camera, objects, particles, and lighting together at subframe times spread over that exposure. Accumulate in linear light, normalize, then tone map. Start with 8–16 temporal samples on fast shots and raise the count if edges split into copies. Native renderer motion blur or depth-aware velocity blur can also work. Respect occlusion and disocclusion. Never average across a hard cut or blur the whole frame uniformly.

Proof the fastest moment at full resolution and at playback speed. Nearby edges should streak along their trajectories while distant structure stays legible. A settled hero frame should become crisp. Compare a run with the sound muted to check visual continuity, then listen with sound to spot late landings.
